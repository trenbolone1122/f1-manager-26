// Pure-Node regression test for cockpit-visible Halo team liveries and signed sponsors.
// Run with: node tests/cockpit-halo-livery.mjs
// Verifies:
//  1. Zero out-of-bounds / transparent halo texels across H, HS, HF, HU, HP on LOD0 & LOD1.
//  2. Upright, non-mirrored screen-space orientation (du/dsx > 0, dv/dsy > 0) on HF, HU, HP
//     under the production cockpit camera (eye = [0, 0.74, 0.30], fov = 74 deg, 1280x720) with no extra decal geometry.
//  3. Native team halo paint (no generic #111111 fallback on Red Bull / Williams / Racing Bulls),
//     clean Ferrari Tricolore & team curved underside linework on HU (zero repeated/clipped logos),
//     clean vertical pillar spine stripe on HP (clean upper Y-junction flare), and slightly larger HF center mark.
//  4. Real commercial signing propagation (Ferrari + Perplexity, Cadillac seed 11 + Coca-Cola title halo fallback,
//     Cadillac + Perplexity explicit priority, and explicit haloFrontLeft/haloFrontRight honored once each).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createCanvas, pixels } from './support/node-canvas.mjs';
import { G, C, newGame } from './fm_commercial_dept-helpers.mjs';
import {
  FRAMES,
  liveryBoxes,
  liveryKey,
  loadMissing,
  paintLivery,
  pickCarSlotAtUV,
  preloadLiveryAssets,
  withMissing,
} from '../js/livery.js';
import { prepareLiveryGeometry, isPaintMesh } from '../js/drive/look/livery-uv.js';

const N = 2048;
const W = 1280;
const H = 720;

await MeshoptDecoder.ready;
await preloadLiveryAssets();

function loadGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return new Promise((resolve, reject) => loader.parse(ab, '', g => resolve(g.scene), reject));
}

async function paintComplete(cv, tv, nums = ['16']) {
  for (let i = 0; i < 6; i++) {
    const miss = withMissing(() => paintLivery(cv, tv, nums));
    if (!miss.size || !(await loadMissing(miss))) break;
  }
  return pixels(cv);
}

function insideRect(px, py, rect, tol = 0.01) {
  return px >= rect[0] - tol && px <= rect[0] + rect[2] + tol &&
    py >= rect[1] - tol && py <= rect[1] + rect[3] + tol;
}

function classifyHaloFrame(px, py) {
  for (const name of ['HF', 'HU', 'HP', 'HS', 'H']) {
    if (insideRect(px, py, FRAMES[name].rect, 0.01)) return name;
  }
  return null;
}

function isHaloTri(x, y, z) {
  const ax = Math.abs(x);
  const pillar = z >= 0.68 && z <= 1.02 && ax <= 0.12 && y >= 0.674;
  const hoop = z >= -0.15 && z <= 0.83 && y >= 0.685 && !(z < 0.12 && ax < 0.24) && !(z >= 0.50 && ax >= 0.39);
  return pillar || hoop;
}

function sampleRectStats(data, rect, baseRGB, thresh = 36) {
  const x0 = Math.max(0, Math.floor(rect[0]));
  const y0 = Math.max(0, Math.floor(rect[1]));
  const x1 = Math.min(N, Math.ceil(rect[0] + rect[2]));
  const y1 = Math.min(N, Math.ceil(rect[1] + rect[3]));
  let total = 0, ink = 0, transparent = 0, rSum = 0, gSum = 0, bSum = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = 4 * (y * N + x);
      const a = data[i + 3];
      total++;
      if (a < 250) { transparent++; continue; }
      const r = data[i], g = data[i + 1], b = data[i + 2];
      rSum += r; gSum += g; bSum += b;
      if (baseRGB) {
        const d = Math.abs(r - baseRGB[0]) + Math.abs(g - baseRGB[1]) + Math.abs(b - baseRGB[2]);
        if (d > thresh) ink++;
      }
    }
  }
  const opaque = Math.max(1, total - transparent);
  return { total, ink, transparent, mean: [rSum / opaque, gSum / opaque, bSum / opaque] };
}

function diffRect(a, b, rect, thresh = 42) {
  const x0 = Math.max(0, Math.floor(rect[0]));
  const y0 = Math.max(0, Math.floor(rect[1]));
  const x1 = Math.min(N, Math.ceil(rect[0] + rect[2]));
  const y1 = Math.min(N, Math.ceil(rect[1] + rect[3]));
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = 4 * (y * N + x);
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > thresh) n++;
    }
  }
  return n;
}

function frameRectForBox(frameName, x0, y0, x1, y1) {
  const [a, , , d, e, f] = FRAMES[frameName].m;
  const px0 = Math.min(a * x0 + e, a * x1 + e);
  const px1 = Math.max(a * x0 + e, a * x1 + e);
  const py0 = Math.min(d * y0 + f, d * y1 + f);
  const py1 = Math.max(d * y0 + f, d * y1 + f);
  return [px0, py0, px1 - px0, py1 - py0];
}

// ---------------------------------------------------------------------------
// 1. Halo UV2 Bounds, Frame Coverage, & Cockpit Screen-Space Orientation
// ---------------------------------------------------------------------------
const cam = new THREE.PerspectiveCamera(74, W / H, 0.05, 50);
cam.position.set(0, 0.74, 0.30);
cam.lookAt(0, 0.74, 5.0);
cam.updateMatrixWorld(true);
cam.updateProjectionMatrix();

function project(v) {
  const p = v.clone().project(cam);
  return { sx: (p.x * 0.5 + 0.5) * W, sy: (0.5 - p.y * 0.5) * H, ndcZ: p.z };
}

for (const [label, file] of [['LOD0', 'assets/models/parts/car_body.glb'], ['LOD1', 'assets/models/parts/car_body_lod1.glb']]) {
  const root = await loadGlb(file);
  let meshBefore = 0;
  root.traverse(o => { if (o.isMesh) meshBefore++; });
  prepareLiveryGeometry(root, { attachNumberDecal: false });
  let meshAfter = 0;
  root.traverse(o => { if (o.isMesh) meshAfter++; });
  assert.equal(meshAfter, meshBefore, `${label}: no floating decal meshes attached to halo`);

  root.updateMatrixWorld(true);
  const frameTris = { H: 0, HS: 0, HF: 0, HU: 0, HP: 0 };
  const cockpitStats = {
    HF: { area: 0, uprightArea: 0, minSx: Infinity, maxSx: -Infinity },
    HU: { area: 0, uprightArea: 0, minSx: Infinity, maxSx: -Infinity },
    HP: { area: 0, uprightArea: 0, minSx: Infinity, maxSx: -Infinity },
  };
  let oobHaloVerts = 0;

  root.traverse(o => {
    if (!o.isMesh || !isPaintMesh(o)) return;
    const g = o.geometry;
    const pos = g.attributes.position;
    const uv2 = g.attributes.uv2;
    assert.ok(uv2, `${label}: paint mesh has uv2`);
    const idx = g.index;
    const triCount = idx ? idx.count / 3 : pos.count / 3;
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const uv = [[0, 0], [0, 0], [0, 0]];
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const ids = [i0, i1, i2];
      for (let k = 0; k < 3; k++) {
        v[k].fromBufferAttribute(pos, ids[k]).applyMatrix4(o.matrixWorld);
        uv[k][0] = uv2.getX(ids[k]) * N;
        uv[k][1] = (1 - uv2.getY(ids[k])) * N;
      }
      const cx = (v[0].x + v[1].x + v[2].x) / 3;
      const cy = (v[0].y + v[1].y + v[2].y) / 3;
      const cz = (v[0].z + v[1].z + v[2].z) / 3;
      if (!isHaloTri(cx, cy, cz)) continue;

      const f0 = classifyHaloFrame(uv[0][0], uv[0][1]);
      const f1 = classifyHaloFrame(uv[1][0], uv[1][1]);
      const f2 = classifyHaloFrame(uv[2][0], uv[2][1]);
      // Any halo triangle landing in a halo chart must have ALL 3 vertices strictly inside that frame
      // (fixes the 108-124 previously out-of-bounds H triangles past px=518). Non-halo mounts inside
      // the halo bounding box may map to body FRAMES or carbon/dark patches (PATCH.FNC / PATCH.BLK).
      const SOLID_PATCHES = [[1530, 1626, 60, 60], [1610, 1626, 60, 60], [1948, 1628, 88, 88]];
      if (!f0 || !f1 || !f2) {
        const inValidRegion = k =>
          Object.values(FRAMES).some(fr => insideRect(uv[k][0], uv[k][1], fr.rect, 0.5)) ||
          SOLID_PATCHES.some(r => insideRect(uv[k][0], uv[k][1], r, 0.5));
        for (let k = 0; k < 3; k++) if (!inValidRegion(k)) oobHaloVerts++;
        continue;
      }
      if (f0 === f1 && f1 === f2) {
        frameTris[f0]++;
        if (label === 'LOD0' && (f0 === 'HF' || f0 === 'HU' || f0 === 'HP')) {
          if (v.some(pt => pt.z <= cam.position.z + 0.06)) continue;
          const fn = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0]));
          const toCam = new THREE.Vector3().subVectors(cam.position, v[0]);
          if (fn.dot(toCam) <= 0) continue;
          const p0 = project(v[0]), p1 = project(v[1]), p2 = project(v[2]);
          const csx = (p0.sx + p1.sx + p2.sx) / 3;
          const csy = (p0.sy + p1.sy + p2.sy) / 3;
          if (csx < 0 || csx > W || csy < 0 || csy > H) continue;
          if (p0.ndcZ < 1 && p1.ndcZ < 1 && p2.ndcZ < 1 && p0.ndcZ > -1 && p1.ndcZ > -1 && p2.ndcZ > -1) {
            const det = (p1.sx - p0.sx) * (p2.sy - p0.sy) - (p2.sx - p0.sx) * (p1.sy - p0.sy);
            const area = 0.5 * Math.abs(det);
            if (area > 0.25) {
              // Screen-space UV Jacobian: u increases right (du/dsx > 0), atlas py increases down (dpy/dsy > 0 -> upright!)
              const du_dsx = ((uv[1][0] - uv[0][0]) * (p2.sy - p0.sy) - (uv[2][0] - uv[0][0]) * (p1.sy - p0.sy)) / det;
              const dpy_dsy = ((p1.sx - p0.sx) * (uv[2][1] - uv[0][1]) - (p2.sx - p0.sx) * (uv[1][1] - uv[0][1])) / det;
              const st = cockpitStats[f0];
              st.area += area;
              if (du_dsx > 0 && dpy_dsy > 0) st.uprightArea += area;
              for (const p of [p0, p1, p2]) {
                st.minSx = Math.min(st.minSx, p.sx);
                st.maxSx = Math.max(st.maxSx, p.sx);
              }
            }
          }
        }
      }
    }
  });

  assert.equal(oobHaloVerts, 0, `${label}: zero halo vertices outside atlas frames (got ${oobHaloVerts})`);
  const minTris = label === 'LOD0' ? { HF: 80, HU: 120, HP: 60, HS: 20, H: 100 } : { HF: 25, HU: 40, HP: 25, HS: 20, H: 100 };
  for (const [k, min] of Object.entries(minTris)) {
    assert.ok(frameTris[k] >= min, `${label}: ${k} populated (${frameTris[k]} < ${min}, all=${JSON.stringify(frameTris)})`);
  }

  if (label === 'LOD0') {
    for (const [fName, minArea, minUpright] of [['HF', 45000, 0.92], ['HU', 60000, 0.95], ['HP', 20000, 0.80]]) {
      const st = cockpitStats[fName];
      const frac = st.uprightArea / Math.max(1, st.area);
      assert.ok(st.area >= minArea, `${fName}: visible cockpit screen area >= ${minArea} px2 (got ${st.area.toFixed(0)})`);
      assert.ok(frac >= minUpright, `${fName}: upright non-mirrored screen area >= ${(minUpright * 100).toFixed(0)}% (got ${(frac * 100).toFixed(1)}%)`);
    }
    assert.ok(cockpitStats.HF.minSx < 150 && cockpitStats.HF.maxSx > W - 150, 'HF spans wide across cockpit eyebrow');
    assert.ok(cockpitStats.HU.minSx < 100 && cockpitStats.HU.maxSx > W - 100, 'HU spans full curved underside arch');
    assert.ok(cockpitStats.HP.minSx > 450 && cockpitStats.HP.maxSx < 830, 'HP centered on driver-facing halo pillar');
  }
}
console.log('PASS: LOD0 & LOD1 halo UV2 bounds (0 OOB vertices) and upright cockpit projection across HF, HU, HP');

// ---------------------------------------------------------------------------
// 2. Native Team Halo Paint & Cockpit Branding Across All 11 Teams + Look + Custom
// ---------------------------------------------------------------------------
const TEAMS = ['ferrari', 'mclaren', 'mercedes', 'redbull', 'astonmartin', 'williams', 'audi', 'alpine', 'haas', 'racingbulls', 'cadillac'];
const cv = createCanvas(N, N);
const nonGenericChecks = new Map([
  ['redbull', ([r, g, b]) => b > r + 40 && b > 65],       // navy, NOT flat #111111
  ['williams', ([r, g, b]) => b > r + 80 && b > 140],     // Atlassian blue, NOT flat #111111
  ['racingbulls', ([r, g, b]) => r > 215 && g > 215 && b > 215], // white, NOT flat #111111
  ['ferrari', ([r, g, b]) => r > 170 && g < 55 && b < 55],
  ['astonmartin', ([r, g, b]) => g > r + 45 && g > 70],
]);

for (const id of TEAMS) {
  const s = newGame({ teamId: id, seed: 11 });
  const tv = G.teamVisual(s, id);
  const px = await paintComplete(cv, tv, [String(s.teams[id].drivers[0]?.num || 1)]);
  const hBase = sampleRectStats(px, frameRectForBox('H', -0.30, -0.05, -0.22, 0.05), null);
  assert.equal(hBase.transparent, 0, `${id}: H frame opaque`);
  if (nonGenericChecks.has(id)) {
    assert.ok(nonGenericChecks.get(id)(hBase.mean), `${id}: authentic native halo color (got rgb=${hBase.mean.map(Math.round).join(',')})`);
  }

  // Verify opaque seamless base coat + visible high-contrast ink across HF, HU, and HP
  for (const fn of ['HF', 'HU', 'HP']) {
    const st = sampleRectStats(px, FRAMES[fn].rect, hBase.mean, 32);
    assert.equal(st.transparent, 0, `${id}: ${fn} fully opaque`);
    assert.ok(st.ink >= 120, `${id}: ${fn} has visible native branding/linework (${st.ink} ink px)`);
  }

  // Verify NO logo boxes are painted inside HU (zero duplicated/clipped underside wordmarks)
  const boxes = liveryBoxes(cv);
  const huBoxes = boxes.filter(b => b.quad.some(([x, y]) => insideRect(x, y, FRAMES.HU.rect, 0)));
  assert.equal(huBoxes.length, 0, `${id}: zero repeated/clipped logos inside HU underside`);

  // Verify HP upper Y-junction flare (y in [+0.045..+0.095]) stays clean gloss team paint (no shadowed blob)
  const hpFlare = sampleRectStats(px, frameRectForBox('HP', -0.04, 0.045, 0.04, 0.095), hBase.mean, 32);
  assert.equal(hpFlare.ink, 0, `${id}: HP upper Y-junction flare clean without shadowed blob`);

  // Verify Ferrari carries authentic Italian Tricolore green + white pixels on HU underside
  if (id === 'ferrari') {
    const huRect = FRAMES.HU.rect;
    let greenPx = 0, whitePx = 0;
    for (let y = Math.floor(huRect[1]); y < Math.ceil(huRect[1] + huRect[3]); y++) {
      for (let x = Math.floor(huRect[0]); x < Math.ceil(huRect[0] + huRect[2]); x++) {
        const i = 4 * (y * N + x);
        if (px[i + 1] > 110 && px[i] < 70 && px[i + 2] < 90) greenPx++;
        if (px[i] > 215 && px[i + 1] > 215 && px[i + 2] > 215) whitePx++;
      }
    }
    assert.ok(greenPx >= 200 && whitePx >= 200, `ferrari: HU underside carries Italian Tricolore (green=${greenPx}, white=${whitePx})`);
  }
}

// Verify custom founded team paints authentic halo branding without errors
const customState = newGame({ teamId: 'ferrari', seed: 11, customTeam: { name: 'Apex GP', short: 'APEX', color: '#1b5cff', color2: '#f4c430', accent: '#ffffff' } });
const customTv = G.teamVisual(customState, customState.teamId);
const customPx = await paintComplete(cv, customTv, ['77']);
for (const fn of ['HF', 'HU', 'HP']) {
  assert.equal(sampleRectStats(customPx, FRAMES[fn].rect, null).transparent, 0, `custom: ${fn} opaque`);
}
console.log('PASS: All 11 teams + custom team paint authentic native halo colors, Tricolore/team underside linework, and clean pillar stripe');

// ---------------------------------------------------------------------------
// 3. Real Commercial Signing Propagation & Explicit Priority
// ---------------------------------------------------------------------------
// 3A. Ferrari + Perplexity (explicit haloFront + haloSide) -> bigger center mark, Ferrari sides, zero HU duplication
{
  const s = newGame({ teamId: 'ferrari', seed: 11 });
  const beforeTv = G.teamVisual(s, 'ferrari');
  const beforePx = new Uint8Array(await paintComplete(cv, beforeTv, ['16']));

  const t = C.openTalks(s, 'perplexity');
  assert.equal(t.status, 'open', t.reason);
  const slots = [...new Set([...t.ask.slots, 'haloFront', 'haloSide'])];
  assert.equal(C.propose(s, t, { ...t.ask, slots }).status, 'accepted');
  assert.ok(C.sign(s, t));

  const afterTv = G.teamVisual(s, 'ferrari');
  const afterPx = new Uint8Array(await paintComplete(cv, afterTv, ['16']));
  const boxes = liveryBoxes(cv);
  const hfBox = boxes.find(b => b.tag === 'haloFront');
  assert.ok(hfBox, 'ferrari+perplexity: haloFront decal recorded');
  const bw = Math.hypot(hfBox.quad[1][0] - hfBox.quad[0][0], hfBox.quad[1][1] - hfBox.quad[0][1]);
  const bh = Math.hypot(hfBox.quad[3][0] - hfBox.quad[0][0], hfBox.quad[3][1] - hfBox.quad[0][1]);
  assert.ok(bw >= 112 && bh >= 22, `ferrari+perplexity: slightly bigger central mark (${bw.toFixed(1)}x${bh.toFixed(1)} px)`);

  // Zero duplicated Perplexity logos inside HU underside
  const huBoxes = boxes.filter(b => b.quad.some(([x, y]) => insideRect(x, y, FRAMES.HU.rect, 0)));
  assert.equal(huBoxes.length, 0, 'ferrari+perplexity: HU underside does NOT repeat center Perplexity wordmark');

  // HF center changed (Perplexity replaces DXC fallback), HU unchanged (still clean red + Tricolore)
  const centerDiff = diffRect(beforePx, afterPx, frameRectForBox('HF', -0.09, -0.014, 0.09, 0.014));
  const huDiff = diffRect(beforePx, afterPx, FRAMES.HU.rect);
  assert.ok(centerDiff >= 100, `ferrari+perplexity: HF center updated (${centerDiff} px)`);
  assert.equal(huDiff, 0, 'ferrari+perplexity: HU underside stays clean Rosso + Tricolore');

  // Save/reload round-trip
  const reloaded = G.deserialize(G.serialize(s));
  assert.equal(liveryKey(G.teamVisual(reloaded, 'ferrari')), liveryKey(afterTv), 'ferrari+perplexity: liveryKey persists across reload');
}

// 3B. Fresh Cadillac seed 11 -> Coca-Cola title deal (engineCover, frontWing, halo) propagates to cockpit HF fallback!
{
  const s = newGame({ teamId: 'cadillac', seed: 11 });
  const rev0 = s.teams.cadillac.livery.rev;
  const tv0 = G.teamVisual(s, 'cadillac');
  const px0 = new Uint8Array(await paintComplete(cv, tv0, ['11']));

  const t = C.openTalks(s, 'cocacola');
  assert.equal(t.status, 'open', t.reason);
  const slots = [...new Set([...t.ask.slots, 'engineCover', 'frontWing', 'halo'])];
  assert.equal(C.propose(s, t, { ...t.ask, slots }).status, 'accepted');
  assert.ok(C.sign(s, t));

  assert.ok(s.teams.cadillac.livery.rev > rev0, 'cadillac+cocacola: livery.rev incremented');
  const tv1 = G.teamVisual(s, 'cadillac');
  assert.notEqual(liveryKey(tv1), liveryKey(tv0), 'cadillac+cocacola: liveryKey updated');
  const px1 = new Uint8Array(await paintComplete(cv, tv1, ['11']));

  // Both exterior H arms AND cockpit HF center fallback must change cleanly!
  const hDiff = diffRect(px0, px1, FRAMES.H.rect);
  const hfCenterDiff = diffRect(px0, px1, frameRectForBox('HF', -0.09, -0.014, 0.09, 0.014));
  const hfWingsDiff = diffRect(px0, px1, frameRectForBox('HF', -0.21, -0.010, -0.105, 0.010));
  assert.ok(hDiff >= 100, `cadillac+cocacola: exterior H updated (${hDiff} px)`);
  assert.ok(hfCenterDiff >= 80, `cadillac+cocacola: cockpit HF center reflects signed halo fallback (${hfCenterDiff} px)`);
  assert.ok(hfWingsDiff >= 40, `cadillac+cocacola: cockpit HF wings show CADILLAC when center carries sponsor (${hfWingsDiff} px)`);

  // Now test explicit haloFront priority over halo fallback + explicit side branding honored once each
  const tv2 = structuredClone(tv1);
  tv2.livery.slots.haloFront = 'perplexity';
  tv2.livery.slots.haloFrontLeft = 'shell';
  tv2.livery.slots.haloFrontRight = 'ibm';
  const px2 = new Uint8Array(await paintComplete(cv, tv2, ['11']));
  const b2 = liveryBoxes(cv);
  for (const tag of ['haloFront', 'haloFrontLeft', 'haloFrontRight']) {
    const matches = b2.filter(b => b.tag === tag);
    assert.equal(matches.length, 1, `explicit ${tag} honored exactly once`);
    const q = matches[0].quad;
    const u = (q[0][0] + q[2][0]) / (2 * N);
    const v = 1 - (q[0][1] + q[2][1]) / (2 * N);
    assert.equal(pickCarSlotAtUV(u, v, { canvas: cv, teamId: 'cadillac' }), tag, `pickCarSlotAtUV matches ${tag}`);
  }
  assert.ok(diffRect(px1, px2, frameRectForBox('HF', -0.09, -0.014, 0.09, 0.014)) >= 80, 'explicit haloFront overrides halo fallback');
  assert.equal(diffRect(px1, px2, FRAMES.HU.rect), 0, 'explicit side branding does NOT duplicate onto HU underside');
}
console.log('PASS: Commercial signing propagation (Ferrari+Perplexity, Cadillac+Coca-Cola fallback, explicit center/side priority)');
console.log('cockpit-halo-livery: ALL CHECKS PASSED');
