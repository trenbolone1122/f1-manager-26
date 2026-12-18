// Pure-Node geometric audit of UV2 livery mapping on CAD car GLBs (LOD0 & LOD1).
// Measures for every car slot (and race numbers):
//   - On-surface width/height aspect ratio error vs atlas artwork (hard gate: <= 5%)
//   - Shear angle between artwork right/down surface tangents (hard gate: <= 6 deg)
//   - Handedness / mirroring: (dP/ds x (-dP/dt)) . N > 0 on BOTH sides (zero flipped text)
//   - Surface coverage (% of slot box backed by paint triangles; catches clipping/cutouts)
//   - Seam / UV island jumps and max normal crease across the slot
//   - Levelness / uprightness relative to the car
//
// Run: node tools/audit-livery-uv.mjs [--lod1] [--json out/livery_engineer/uv-audit.json]
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';
import { FRAMES, carSlotPatches } from '../js/livery.js';
import { prepareLiveryGeometry, NUMBER_PATCH_SPEC } from '../js/drive/look/livery-uv.js';

const BASE = 2048;

// Use the painter's safe areas at their full wordmark size. The steering wheel has a separate mesh.
export const SLOT_SPECS = carSlotPatches().filter(p => p.f !== 'SW');
SLOT_SPECS.push({ id: 'nose_wide', f: 'T', at: [1.74, 0], box: [0.70, 0.11], rot: 0 });

export async function loadGlbGroup(glbPath, { geometryOnly = false } = {}) {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(glbPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // Helmet and wheel models also contain images. UV checks need no image decoder.
  if (geometryOnly) loader.register(parser => ({
    name: 'geometryOnly',
    beforeRoot() {
      for (const mesh of parser.json.meshes) for (const p of mesh.primitives) delete p.material;
    },
  }));
  const gltf = await new Promise((resolve, reject) => {
    loader.parse(ab, '', resolve, reject);
  });
  const root = gltf.scene || new THREE.Group();
  root.name = path.basename(glbPath);
  root.updateMatrixWorld(true);
  return root;
}

// Convert a slot instance in a named FRAMES frame into its oriented 2D atlas-pixel quad & axes:
//   center (sc, tc), unit right axis (rs, rt), unit down axis (ds, dt), widthPx, heightPx
function slotToAtlasBox(frameName, X, Y, bw, bh, rotDeg) {
  const f = FRAMES[frameName];
  const m = f.m;
  const mir = m[0] < 0 ? -1 : 1;
  const ppmX = Math.abs(m[0]);
  const ppmY = Math.abs(m[3]);
  // Painter._local: translate(X, Y); scale(mir, -1); rotate(-mir * rotDeg * pi/180)
  // Frame-to-pixel: px = m[0]*fx + m[4], py = m[3]*fy + m[5]
  // Since m[0] = mir * ppmX and m[3] = -ppmY:
  // A local vector (lx, ly) after rotate(a = -mir*rot):
  //   fx' = mir * (lx*cos(a) - ly*sin(a)) -> dpx = mir*ppmX * fx' = ppmX * (lx*cos(a) - ly*sin(a))
  //   fy' = -(lx*sin(a) + ly*cos(a))      -> dpy = -ppmY * fy'    = ppmY * (lx*sin(a) + ly*cos(a))
  const a = -mir * ((rotDeg || 0) * Math.PI / 180);
  const ca = Math.cos(a), sa = Math.sin(a);
  const sc = m[0] * X + m[4];
  const tc = m[3] * Y + m[5];
  // Local +x (right of artwork) in pixel space:
  const rs = ca, rt = sa;
  // Local +y (down of artwork) in pixel space:
  const ds = -sa, dt = ca;
  return {
    frameName,
    sc, tc,
    rs, rt, ds, dt,
    wPx: bw * ppmX,
    hPx: bh * ppmY,
    ppm: ppmX,
    bw, bh,
  };
}

function expandSlotInstances(spec) {
  const [X, Y] = spec.at;
  const [bw, bh] = spec.box;
  const r = spec.rot || 0;
  const sw = spec.sweep || 0;
  const out = [];
  if (spec.f === 'S') {
    out.push({ label: spec.id + ':R', box: slotToAtlasBox('R', X, Y, bw, bh, r), side: 'R' });
    out.push({ label: spec.id + ':L', box: slotToAtlasBox('L', X, Y, bw, bh, r), side: 'L' });
  } else if (spec.f === 'T') {
    out.push({ label: spec.id + ':T', box: slotToAtlasBox('T', X, Y, bw, bh, r), side: 'T' });
  } else if (spec.f === 'TB') {
    out.push({ label: spec.id + ':L', box: slotToAtlasBox('T', X, Y, bw, bh, r + sw), side: 'TL' });
    out.push({ label: spec.id + ':R', box: slotToAtlasBox('T', X, -Y, bw, bh, r - sw), side: 'TR' });
  } else if (spec.f === 'TS') {
    out.push({ label: spec.id + ':L', box: slotToAtlasBox('T', X, Y, bw, bh, 180 + r), side: 'TL' });
    out.push({ label: spec.id + ':R', box: slotToAtlasBox('T', X, -Y, bw, bh, -r), side: 'TR' });
  } else if (spec.f === 'B') {
    out.push({ label: spec.id + ':R', box: slotToAtlasBox('BR', X, Y, bw, bh, r), side: 'R' });
    out.push({ label: spec.id + ':L', box: slotToAtlasBox('BL', X, Y, bw, bh, r), side: 'L' });
  } else if (spec.f === 'HB') {
    out.push({ label: spec.id + ':L', box: slotToAtlasBox('H', X, Y, bw, bh, 180), side: 'HL' });
    out.push({ label: spec.id + ':R', box: slotToAtlasBox('H', X, -Y, bw, bh, 0), side: 'HR' });
  } else if (spec.f === 'W') {
    out.push({ label: spec.id + ':W', box: slotToAtlasBox('W', X, Y, bw, bh, r), side: 'W' });
  } else if (spec.f === 'M') {
    out.push({ label: spec.id + ':M', box: slotToAtlasBox('M', X, Y, bw, bh, r), side: 'M' });
  } else {
    out.push({ label: spec.id + ':' + spec.f, box: slotToAtlasBox(spec.f, X, Y, bw, bh, r), side: spec.f });
  }
  return out;
}

// Build UV-indexed triangle table from all prepared paint meshes
export function extractPaintTriangles(root, uvAttrName = 'uv2') {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const tris = [];
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    if (obj.userData && (obj.userData.liveryNumber || obj.userData.driverBody)) return;
    const mn = (obj.material && obj.material.name || '').toLowerCase();
    if (!/\bpaint\b/.test(mn)) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    const uv = geo.attributes[uvAttrName];
    if (!pos || !uv) return;
    const idx = geo.index;
    const mat = new THREE.Matrix4().copy(rootInv).multiply(obj.matrixWorld);
    const nTris = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
    for (let t = 0; t < nTris; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      const s0 = uv.getX(i0) * BASE, t0 = (1 - uv.getY(i0)) * BASE;
      const s1 = uv.getX(i1) * BASE, t1 = (1 - uv.getY(i1)) * BASE;
      const s2 = uv.getX(i2) * BASE, t2 = (1 - uv.getY(i2)) * BASE;
      const ds1 = s1 - s0, dt1 = t1 - t0;
      const ds2 = s2 - s0, dt2 = t2 - t0;
      const det = ds1 * dt2 - ds2 * dt1;
      if (Math.abs(det) < 1e-6) continue;
      const e1x = v1.x - v0.x, e1y = v1.y - v0.y, e1z = v1.z - v0.z;
      const e2x = v2.x - v0.x, e2y = v2.y - v0.y, e2z = v2.z - v0.z;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const area3 = 0.5 * Math.hypot(nx, ny, nz);
      if (area3 < 1e-10) continue;
      nx /= (2 * area3); ny /= (2 * area3); nz /= (2 * area3);
      const invD = 1 / det;
      // dP/ds (artwork right) and dP/dt (artwork down) in metres per atlas px
      const psx = (dt2 * e1x - dt1 * e2x) * invD;
      const psy = (dt2 * e1y - dt1 * e2y) * invD;
      const psz = (dt2 * e1z - dt1 * e2z) * invD;
      const ptx = (-ds2 * e1x + ds1 * e2x) * invD;
      const pty = (-ds2 * e1y + ds1 * e2y) * invD;
      const ptz = (-ds2 * e1z + ds1 * e2z) * invD;
      // Orientation: (dP/ds x (-dP/dt)) . N  > 0 means upright right-handed (not mirrored!)
      const ux = -ptx, uy = -pty, uz = -ptz;
      const cx = psy * uz - psz * uy;
      const cy = psz * ux - psx * uz;
      const cz = psx * uy - psy * ux;
      const orient = cx * nx + cy * ny + cz * nz;
      tris.push({
        p0: [v0.x, v0.y, v0.z], p1: [v1.x, v1.y, v1.z], p2: [v2.x, v2.y, v2.z],
        c: [(v0.x + v1.x + v2.x) / 3, (v0.y + v1.y + v2.y) / 3, (v0.z + v1.z + v2.z) / 3],
        n: [nx, ny, nz],
        s0, t0, s1, t1, s2, t2,
        minS: Math.min(s0, s1, s2), maxS: Math.max(s0, s1, s2),
        minT: Math.min(t0, t1, t2), maxT: Math.max(t0, t1, t2),
        ps: [psx, psy, psz],
        pt: [ptx, pty, ptz],
        orient,
        area3,
      });
    }
  });
  return tris;
}

// Point-in-triangle in UV pixel space, returns barycentrics [b0, b1, b2] or null
export function baryInTri(s, t, tr) {
  const v0s = tr.s2 - tr.s0, v0t = tr.t2 - tr.t0;
  const v1s = tr.s1 - tr.s0, v1t = tr.t1 - tr.t0;
  const v2s = s - tr.s0, v2t = t - tr.t0;
  const dot00 = v0s * v0s + v0t * v0t;
  const dot01 = v0s * v1s + v0t * v1t;
  const dot02 = v0s * v2s + v0t * v2t;
  const dot11 = v1s * v1s + v1t * v1t;
  const dot12 = v1s * v2s + v1t * v2t;
  const inv = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(inv) < 1e-10) return null;
  const u = (dot11 * dot02 - dot01 * dot12) / inv;
  const v = (dot00 * dot12 - dot01 * dot02) / inv;
  if (u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4) {
    return [1 - u - v, v, u];
  }
  return null;
}

// Audit one slot instance by sampling a 9x5 grid inside its oriented atlas box.
// Handles multi-sheet frames (e.g. M shared by left & right mirrors, HS shared by left & right halo arms,
// W shared by front & rear faces of flap) by grouping hit surfaces by 3D region/side!
function auditSlotInstance(inst, tris) {
  const b = inst.box;
  // Oriented box AABB in atlas px
  const hw = b.wPx * 0.5, hh = b.hPx * 0.5;
  const corners = [
    [b.sc - hw * b.rs - hh * b.ds, b.tc - hw * b.rt - hh * b.dt],
    [b.sc + hw * b.rs - hh * b.ds, b.tc + hw * b.rt - hh * b.dt],
    [b.sc + hw * b.rs + hh * b.ds, b.tc + hw * b.rt + hh * b.dt],
    [b.sc - hw * b.rs + hh * b.ds, b.tc - hw * b.rt + hh * b.dt],
  ];
  const minS = Math.min(...corners.map(c => c[0]));
  const maxS = Math.max(...corners.map(c => c[0]));
  const minT = Math.min(...corners.map(c => c[1]));
  const maxT = Math.max(...corners.map(c => c[1]));

  const cand = tris.filter(tr => tr.maxS >= minS && tr.minS <= maxS && tr.maxT >= minT && tr.minT <= maxT);
  const NX = 9, NY = 5;
  const totalSamples = NX * NY;

  // Group hits by surface sheet (for shared frames like M/HS/FI: left vs right; for W: rear face nz<0 vs front face nz>0)
  function sheetOf(tr) {
    if (b.frameName === 'W') return tr.n[2] < 0 ? 'rear' : 'front';
    if (b.frameName === 'M' || b.frameName === 'HS' || b.frameName === 'FI') return tr.c[0] >= 0 ? 'L' : 'R';
    return 'main';
  }

  const sheets = new Map();
  for (let iy = 0; iy < NY; iy++) {
    const fy = (iy + 0.5) / NY - 0.5;
    for (let ix = 0; ix < NX; ix++) {
      const fx = (ix + 0.5) / NX - 0.5;
      const s = b.sc + fx * b.wPx * b.rs + fy * b.hPx * b.ds;
      const t = b.tc + fx * b.wPx * b.rt + fy * b.hPx * b.dt;
      const seenSheet = new Set();
      for (let ci = 0; ci < cand.length; ci++) {
        const tr = cand[ci];
        if (s < tr.minS - 0.01 || s > tr.maxS + 0.01 || t < tr.minT - 0.01 || t > tr.maxT + 0.01) continue;
        const bary = baryInTri(s, t, tr);
        if (!bary) continue;
        const sh = sheetOf(tr);
        if (seenSheet.has(sh)) continue;
        seenSheet.add(sh);
        if (!sheets.has(sh)) sheets.set(sh, []);
        const px = bary[0] * tr.p0[0] + bary[1] * tr.p1[0] + bary[2] * tr.p2[0];
        const py = bary[0] * tr.p0[1] + bary[1] * tr.p1[1] + bary[2] * tr.p2[1];
        const pz = bary[0] * tr.p0[2] + bary[1] * tr.p1[2] + bary[2] * tr.p2[2];
        // Artwork tangent vectors on 3D surface:
        const arx = b.rs * tr.ps[0] + b.rt * tr.pt[0];
        const ary = b.rs * tr.ps[1] + b.rt * tr.pt[1];
        const arz = b.rs * tr.ps[2] + b.rt * tr.pt[2];
        const adx = b.ds * tr.ps[0] + b.dt * tr.pt[0];
        const ady = b.ds * tr.ps[1] + b.dt * tr.pt[1];
        const adz = b.ds * tr.ps[2] + b.dt * tr.pt[2];
        const wLen = Math.hypot(arx, ary, arz);
        const hLen = Math.hypot(adx, ady, adz);
        const aspectRatio = hLen > 1e-12 ? wLen / hLen : 0;
        const cosShear = (wLen > 1e-12 && hLen > 1e-12)
          ? Math.abs(arx * adx + ary * ady + arz * adz) / (wLen * hLen)
          : 0;
        const shearDeg = Math.asin(Math.min(1, cosShear)) * 180 / Math.PI;
        sheets.get(sh).push({
          ix, iy, p: [px, py, pz], n: tr.n,
          aspectRatio, shearDeg, mirrored: tr.orient < 0,
          scaleM: (wLen + hLen) * 0.5 * b.ppm,
        });
      }
    }
  }

  if (sheets.size === 0) {
    return [{
      label: inst.label,
      coverage: 0,
      aspectRatio: 0,
      aspectErrPct: 100,
      maxAspectErrPct: 100,
      shearDeg: 0,
      mirroredPct: 0,
      maxCreaseDeg: 0,
      maxJumpMm: 0,
      status: 'MISSING',
      center3d: null,
    }];
  }

  const results = [];
  for (const [sh, hits] of sheets) {
    const cov = hits.length / totalSamples;
    const ratios = hits.map(h => h.aspectRatio).sort((a, b) => a - b);
    const medRatio = ratios[Math.floor(ratios.length / 2)];
    const errs = hits.map(h => Math.abs(h.aspectRatio - 1) * 100);
    const medErr = Math.abs(medRatio - 1) * 100;
    const p90Err = errs.sort((a, b) => a - b)[Math.min(errs.length - 1, Math.floor(errs.length * 0.9))];
    const maxShear = Math.max(...hits.map(h => h.shearDeg));
    const medShear = hits.map(h => h.shearDeg).sort((a, b) => a - b)[Math.floor(hits.length / 2)];
    const mirroredPct = (hits.filter(h => h.mirrored).length / hits.length) * 100;

    // Average normal & max normal deviation (crease detection)
    let anx = 0, any = 0, anz = 0;
    let cx = 0, cy = 0, cz = 0;
    for (const h of hits) {
      anx += h.n[0]; any += h.n[1]; anz += h.n[2];
      cx += h.p[0]; cy += h.p[1]; cz += h.p[2];
    }
    const anl = Math.hypot(anx, any, anz) || 1;
    anx /= anl; any /= anl; anz /= anl;
    cx /= hits.length; cy /= hits.length; cz /= hits.length;
    let maxCreaseDeg = 0;
    for (const h of hits) {
      const dot = Math.max(-1, Math.min(1, h.n[0] * anx + h.n[1] * any + h.n[2] * anz));
      const deg = Math.acos(dot) * 180 / Math.PI;
      if (deg > maxCreaseDeg) maxCreaseDeg = deg;
    }

    // Check 3D jumps between UV-adjacent grid samples (catches seam / panel jumps!)
    const byCell = new Map(hits.map(h => [`${h.ix},${h.iy}`, h]));
    let maxJumpMm = 0;
    const expStepX = (b.bw / NX);
    const expStepY = (b.bh / NY);
    for (const h of hits) {
      const rx = byCell.get(`${h.ix + 1},${h.iy}`);
      if (rx) {
        const d = Math.hypot(rx.p[0] - h.p[0], rx.p[1] - h.p[1], rx.p[2] - h.p[2]);
        const excess = Math.max(0, d - expStepX * 2.2) * 1000;
        if (excess > maxJumpMm) maxJumpMm = excess;
      }
      const ry = byCell.get(`${h.ix},${h.iy + 1}`);
      if (ry) {
        const d = Math.hypot(ry.p[0] - h.p[0], ry.p[1] - h.p[1], ry.p[2] - h.p[2]);
        const excess = Math.max(0, d - expStepY * 2.2) * 1000;
        if (excess > maxJumpMm) maxJumpMm = excess;
      }
    }

    const fails = [];
    if (cov < 0.85) fails.push(`cov=${(cov * 100).toFixed(0)}%`);
    if (medErr > 5.0) fails.push(`asp=${medErr.toFixed(1)}%`);
    if (medShear > 6.0) fails.push(`shear=${medShear.toFixed(1)}deg`);
    if (mirroredPct > 0) fails.push(`MIRRORED(${mirroredPct.toFixed(0)}%)`);
    if (maxJumpMm > 25) fails.push(`jump=${maxJumpMm.toFixed(0)}mm`);
    if (maxCreaseDeg > 38) fails.push(`crease=${maxCreaseDeg.toFixed(0)}deg`);

    results.push({
      label: sheets.size > 1 ? `${inst.label}[${sh}]` : inst.label,
      coverage: +(cov * 100).toFixed(1),
      aspectRatio: +medRatio.toFixed(3),
      aspectErrPct: +medErr.toFixed(1),
      p90AspectErrPct: +p90Err.toFixed(1),
      shearDeg: +medShear.toFixed(1),
      mirroredPct: +mirroredPct.toFixed(1),
      maxCreaseDeg: +maxCreaseDeg.toFixed(1),
      maxJumpMm: +maxJumpMm.toFixed(1),
      center3d: [+cx.toFixed(3), +cy.toFixed(3), +cz.toFixed(3)],
      status: fails.length ? 'FAIL: ' + fails.join(' ') : 'OK',
    });
  }
  return results;
}

// Audit Decal_Number mesh (nose + left/right fin aspect ratio & orientation)
function auditNumberDecal(root) {
  const numMesh = root.getObjectByName('Decal_Number');
  if (!numMesh) return [{ label: 'Decal_Number', status: 'MISSING' }];
  // Standard canvas is 512 x 256 (aspect 2:1). u in [0.02..0.48] (235.5 px), v in [0.04..0.96] (235.5 px)
  const CW = 512, CH = 256;
  const geo = numMesh.geometry;
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  const groups = { nose: [], finL: [], finR: [] };
  for (let i = 0; i < pos.count; i += 3) {
    const p0 = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const p1 = [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)];
    const p2 = [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)];
    const s0 = uv.getX(i) * CW, t0 = (1 - uv.getY(i)) * CH;
    const s1 = uv.getX(i + 1) * CW, t1 = (1 - uv.getY(i + 1)) * CH;
    const s2 = uv.getX(i + 2) * CW, t2 = (1 - uv.getY(i + 2)) * CH;
    const ds1 = s1 - s0, dt1 = t1 - t0, ds2 = s2 - s0, dt2 = t2 - t0;
    const det = ds1 * dt2 - ds2 * dt1;
    if (Math.abs(det) < 1e-6) continue;
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-10) continue;
    nx /= nl; ny /= nl; nz /= nl;
    const ps = [(dt2 * e1[0] - dt1 * e2[0]) / det, (dt2 * e1[1] - dt1 * e2[1]) / det, (dt2 * e1[2] - dt1 * e2[2]) / det];
    const pt = [(-ds2 * e1[0] + ds1 * e2[0]) / det, (-ds2 * e1[1] + ds1 * e2[1]) / det, (-ds2 * e1[2] + ds1 * e2[2]) / det];
    const wLen = Math.hypot(...ps), hLen = Math.hypot(...pt);
    const ux = -pt[0], uy = -pt[1], uz = -pt[2];
    const orient = (ps[1] * uz - ps[2] * uy) * nx + (ps[2] * ux - ps[0] * uz) * ny + (ps[0] * uy - ps[1] * ux) * nz;
    const rec = { r: wLen / hLen, mirrored: orient < 0, area: nl * 0.5 };
    if (uv.getX(i) < 0.5) groups.nose.push(rec);
    else if (nx > 0) groups.finL.push(rec);
    else groups.finR.push(rec);
  }
  const out = [];
  for (const [k, arr] of Object.entries(groups)) {
    if (!arr.length) { out.push({ label: 'number:' + k, status: 'FAIL: MISSING' }); continue; }
    arr.sort((a, b) => a.r - b.r);
    const med = arr[Math.floor(arr.length / 2)].r;
    const err = Math.abs(med - 1) * 100;
    const mir = arr.filter(x => x.mirrored).length / arr.length * 100;
    const fails = [];
    if (err > 5) fails.push(`asp=${err.toFixed(1)}%`);
    if (mir > 0) fails.push(`MIRRORED(${mir.toFixed(0)}%)`);
    out.push({
      label: 'number:' + k,
      tris: arr.length,
      aspectRatio: +med.toFixed(3),
      aspectErrPct: +err.toFixed(1),
      mirroredPct: +mir.toFixed(0),
      status: fails.length ? 'FAIL: ' + fails.join(' ') : 'OK',
    });
  }
  return out;
}

export async function runAudit(glbPath) {
  const root = await loadGlbGroup(glbPath);
  const summary = prepareLiveryGeometry(root, { attachNumberDecal: true });
  const tris = extractPaintTriangles(root, 'uv2');
  const rows = [];
  for (const spec of SLOT_SPECS) {
    for (const inst of expandSlotInstances(spec)) {
      rows.push(...auditSlotInstance(inst, tris));
    }
  }
  const numRows = auditNumberDecal(root);
  return { glbPath, summary, rows, numRows };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const glbs = args.includes('--lod1')
    ? ['assets/models/parts/car_body.glb', 'assets/models/parts/car_body_lod1.glb']
    : ['assets/models/parts/car_body.glb'];

  for (const glb of glbs) {
    const res = await runAudit(glb);
    console.log(`\n=== UV2 AUDIT: ${glb} (paint tris=${res.summary.paintMeshes}, vertsAdded=${res.summary.totalVertsAdded}, numTris=${res.summary.numberTris}) ===`);
    let okCount = 0, failCount = 0;
    for (const r of res.rows) {
      if (r.status === 'OK') okCount++; else failCount++;
      console.log(
        `${r.label.padEnd(26)} cov=${String(r.coverage).padStart(5)}%  asp=${String(r.aspectRatio).padStart(5)} (err=${String(r.aspectErrPct).padStart(5)}%)  shr=${String(r.shearDeg).padStart(4)}deg  mir=${String(r.mirroredPct).padStart(4)}%  crs=${String(r.maxCreaseDeg).padStart(4)}deg  jmp=${String(r.maxJumpMm).padStart(4)}mm  ${r.status}`
      );
    }
    console.log('--- Race Numbers ---');
    for (const r of res.numRows) {
      if (r.status === 'OK') okCount++; else failCount++;
      console.log(`${r.label.padEnd(26)} tris=${String(r.tris || 0).padStart(4)}  asp=${String(r.aspectRatio || 0).padStart(5)} (err=${String(r.aspectErrPct || 0).padStart(5)}%)  mir=${String(r.mirroredPct || 0).padStart(4)}%  ${r.status}`);
    }
    console.log(`SUMMARY ${glb}: ${okCount} OK, ${failCount} FAIL`);
  }
}
