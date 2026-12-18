/**
 * Headless Pit Complex Z-Fighting & Depth-Precision Audit (pure Node, no GPU).
 *
 * Audits every pit-area surface across BOTH renderers (Drive + Watch), ALL 25 circuits,
 * ALL 4 regional pit skins (modern, gulf, heritage, coastal), ALL LODs (0/1/2),
 * ALL quality tiers (high, med, low), Blender GLB + procedural kit + legacy fallback +
 * pit crew branding/dressing + pit lane markings + Livery Studio pit wall stage.
 *
 * Detects pairs of opaque / alpha-tested (depthWrite !== false) triangles whose:
 *   - Geometric normals align within 1.0 deg (same-facing, or opposite-facing when DoubleSide)
 *   - Exact 2D projected overlap area >= 3 cm^2 (0.0003 m^2)
 *   - Minimum plane separation over the overlap polygon < 12 mm near the camera path
 *     (scaled up linearly with distance beyond 15 m for far surfaces)
 *   - Not cleanly layered via polygonOffset + renderOrder or depthWrite: false
 *
 * Usage:
 *   node tests/pit-zfight.mjs                        # full audit (exit 1 on any offender)
 *   node tests/pit-zfight.mjs --report               # full diagnostic report (exit 0)
 *   node tests/pit-zfight.mjs --only spa,monaco      # restrict circuit sweep
 *   node tests/pit-zfight.mjs --verbose              # more example pairs per bucket
 */
globalThis.self = globalThis;

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- Minimal headless Canvas/DOM shim so textures/signs/facades/pitbrands/pitwall run verbatim in Node
function makeCtx2d() {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const imgData = (w, h) => ({
    width: Math.max(1, w | 0),
    height: Math.max(1, h | 0),
    data: new Uint8ClampedArray(Math.max(1, w | 0) * Math.max(1, h | 0) * 4),
  });
  return new Proxy({
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '12px sans-serif',
    textAlign: 'left', textBaseline: 'alphabetic', globalAlpha: 1, globalCompositeOperation: 'source-over',
    shadowColor: 'transparent', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
    lineCap: 'butt', lineJoin: 'miter', imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
    createLinearGradient: () => grad, createRadialGradient: () => grad, createPattern: () => ({}),
    measureText: (t) => ({ width: String(t || '').length * 7 }),
    getImageData: (_x, _y, w, h) => imgData(w, h),
    createImageData: (w, h) => imgData(w, h),
    putImageData: noop,
  }, { get(t, k) { return k in t ? t[k] : noop; } });
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        const cv = { width: 256, height: 256, style: {}, setAttribute: () => {}, getContext: () => makeCtx2d() };
        return cv;
      }
      return { style: {}, setAttribute: () => {}, appendChild: () => {} };
    },
    fonts: { ready: Promise.resolve() },
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {}, location: { search: '' } };
}
if (typeof globalThis.ImageData === 'undefined') {
  globalThis.ImageData = class ImageData {
    constructor(a, b, c) {
      this.width = typeof a === 'number' ? a : b;
      this.height = typeof a === 'number' ? b : c;
      this.data = typeof a === 'number' ? new Uint8ClampedArray(a * b * 4) : a;
    }
  };
}
// Leave Image undefined: the production loader has a headless branch that
// retains the real Blob while omitting colour decoding for geometry audits.
// Block any accidental network fetch while allowing local file:// asset reads if needed
const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const s = String(url || '');
  if (s.startsWith('file://')) {
    const p = fileURLToPath(s);
    if (fs.existsSync(p)) {
      const buf = fs.readFileSync(p);
      return new Response(buf, { headers: { 'Content-Length': String(buf.byteLength) } });
    }
  }
  throw new Error('Offline headless audit: fetch disabled for ' + s);
};

// Dynamic imports after DOM shims
const { CIRCUITS } = await import('../js/circuits/index.js');
const { TEAMS } = await import('../js/data/season.js');
const { buildTrack } = await import('../js/track.js');
const { createProps } = await import('../js/drive/world/props.js');
const { getProceduralKit } = await import('../js/drive/world/kit/index.js');
const { getSkinnedPitPieces, PIT_GEO } = await import('../js/drive/world/kit/pitcomplex.js');
const { sanitizePitGarageGeometry } = await import('../js/drive/world/kit/garage-glb.js');
const { PIT_SKINS, getPitSkinForCircuit } = await import('../js/drive/world/kit/pit-skins.js');
const { FAM } = await import('../js/drive/world/kit/ids.js');
const { PIT_SLOTS } = await import('../js/scenery/pitlayout.js');
const { createPitCrew } = await import('../js/race/pitcrew.js');
const { buildPitWallScene } = await import('../js/stage/pitwall.js');

const args = process.argv.slice(2);
const REPORT_ONLY = args.includes('--report');
const VERBOSE = args.includes('--verbose');
const SKIP_WORLD = args.includes('--prototypes-only');
const WORLD_ONLY = args.includes('--world-only');
const onlyIdx = args.indexOf('--only');
const ONLY_SET = onlyIdx >= 0 && args[onlyIdx + 1]
  ? new Set(args[onlyIdx + 1].split(',').map(s => s.trim()).filter(Boolean))
  : null;

// ---- Detection constants
const COS_1DEG = Math.cos(1.0 * Math.PI / 180); // 0.9998476951563913
const MIN_TRI_AREA = 1e-6;                      // ignore degenerate sliver triangles
const MIN_OVERLAP_AREA = 0.0003;                // 3 cm^2 ("more than a few cm^2")
const BASE_SEP_M = 0.012;                       // 12 mm near camera path
const REF_CAM_DIST = 15.0;                      // linear distance scaling starts above 15 m
const MAX_SEP_M = 0.080;                        // cap far-surface separation threshold

function sepThresholdForDist(dist) {
  if (!Number.isFinite(dist) || dist <= REF_CAM_DIST) return BASE_SEP_M;
  return Math.min(MAX_SEP_M, BASE_SEP_M * (dist / REF_CAM_DIST));
}

// ---- GLB loader helper (exact match to loaders.js dequantizeScene + garage-glb.js bake)
function promotePositionToFloat32(geo) {
  const pos = geo.attributes.position;
  if (!pos) return;
  if (pos.array instanceof Float32Array && !pos.normalized) return;
  const arr = new Float32Array(pos.count * pos.itemSize);
  for (let i = 0; i < pos.count; i++) {
    arr[i * 3] = pos.getX(i);
    arr[i * 3 + 1] = pos.getY(i);
    arr[i * 3 + 2] = pos.getZ(i);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3, false));
}

async function loadGlbParts(relPath, { isEnd = false } = {}) {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(() => ({ name: 'KHR_texture_basisu', loadTexture: async () => null }));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
  gltf.scene.updateMatrixWorld(true);
  let mainGeo = null, emGeo = null;
  const identity = new THREE.Matrix4();
  gltf.scene.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.geometry) return;
    const nm = String(obj.name || '');
    const mn = String((obj.material && obj.material.name) || '');
    const isEm = /emissive/i.test(nm) || /emissive/i.test(mn);
    const geo = obj.geometry.clone();
    promotePositionToFloat32(geo);
    if (!obj.matrixWorld.equals(identity)) geo.applyMatrix4(obj.matrixWorld);
    sanitizePitGarageGeometry(geo, { isEnd, isEmissive: isEm });
    if (isEm) emGeo = geo;
    else mainGeo = geo;
  });
  return { main: mainGeo, emissive: emGeo };
}

const GLB_PACK = {
  lod0: await loadGlbParts('assets/models/parts/pit_garage_bay.glb', { isEnd: false }),
  lod1: await loadGlbParts('assets/models/parts/pit_garage_bay_lod1.glb', { isEnd: false }),
  endBay: await loadGlbParts('assets/models/parts/pit_end_bay.glb', { isEnd: true }),
};

// ---- Section 1: Depth precision analysis (reads actual near/far from source files)
function analyzeDepthPrecision() {
  const driveViewSrc = fs.readFileSync(path.join(ROOT, 'js/drive/view.js'), 'utf8');
  const stageSrc = fs.readFileSync(path.join(ROOT, 'js/race/stage.js'), 'utf8');
  const raceViewSrc = fs.readFileSync(path.join(ROOT, 'js/race/view.js'), 'utf8');
  const directorSrc = fs.readFileSync(path.join(ROOT, 'js/race/director.js'), 'utf8');

  const cams = [];
  // Drive world & near passes
  const dWorldM = driveViewSrc.match(/L_WORLD\);\s*cam\.near\s*=\s*([0-9.]+);\s*cam\.far\s*=\s*([0-9.]+)/);
  if (dWorldM) cams.push({ view: 'Drive (L_WORLD main)', near: +dWorldM[1], far: +dWorldM[2], seesPit: true });
  const dNearM = driveViewSrc.match(/L_NEAR\);\s*cam\.near\s*=\s*([0-9.]+);\s*cam\.far\s*=\s*([0-9.]+)/);
  if (dNearM) cams.push({ view: 'Drive (L_NEAR cockpit only)', near: +dNearM[1], far: +dNearM[2], seesPit: false });

  // Stage default
  const stM = stageSrc.match(/PerspectiveCamera\([^,]+,\s*[^,]+,\s*([0-9.]+),\s*([0-9.]+)\)/);
  const stageFar = stM ? +stM[2] : 9000;
  if (stM) cams.push({ view: 'Stage default (Drive/Watch)', near: +stM[1], far: stageFar, seesPit: true });

  // Race view cockpit two-pass
  const rwWorldM = raceViewSrc.match(/cam\.near\s*=\s*([0-9.]+);\s*\n\s*cam\.far\s*=\s*([0-9.]+);/);
  if (rwWorldM) cams.push({ view: 'Watch cockpit (L_WORLD)', near: +rwWorldM[1], far: +rwWorldM[2], seesPit: true });

  // Watch director setLens calls (group by unique near values + source lines)
  const dirLines = directorSrc.split('\n');
  const nearLines = new Map();
  for (let i = 0; i < dirLines.length; i++) {
    const m = dirLines[i].match(/setLens\([^,]+,\s*([0-9.]+)/);
    if (!m) continue;
    const n = +m[1];
    if (!nearLines.has(n)) nearLines.set(n, []);
    nearLines.get(n).push(i + 1);
  }
  for (const [n, lines] of [...nearLines.entries()].sort((a, b) => a[0] - b[0])) {
    cams.push({
      view: `Watch director (L${lines.join(',L')})`,
      near: n,
      far: stageFar,
      seesPit: true,
    });
  }

  // Exact 24-bit OpenGL/WebGL2 depth step at distance d:
  // z_ndc = (f+n)/(f-n) - 2fn / ((f-n) * d); z_buf = 0.5 * z_ndc + 0.5
  // dz_buf / dd = fn / ((f-n) * d^2)  =>  dd_ulp = ((f-n) * d^2) / (fn * (2^24 - 1))
  const LEVELS_24 = 16777215;
  const dists = [5, 20, 60, 150];
  const rows = [];
  const depthIssues = [];
  for (const c of cams) {
    const ulpMm = {};
    for (const d of dists) {
      const ddM = ((c.far - c.near) * d * d) / (c.near * c.far * LEVELS_24);
      ulpMm[d] = ddM * 1000;
    }
    // At grazing angles, raster depth interpolation + slope precision requires ~8-12 ULP headroom;
    // Flag any pit-viewing camera whose near plane makes 24-bit depth unable to separate 20-50 mm at 60-150 m
    // (i.e. 1 ULP > 2 mm at 60 m or 10*ULP > 20 mm at 60 m or 1 ULP > 10 mm at 150 m)
    const grazing60Mm = ulpMm[60] * 10;
    const grazing150Mm = ulpMm[150] * 10;
    const bad = c.seesPit && (ulpMm[60] > 2.0 || ulpMm[150] > 10.0);
    rows.push({ ...c, ulpMm, grazing60Mm, grazing150Mm, bad });
    if (bad) depthIssues.push({ ...c, ulpMm, grazing60Mm, grazing150Mm });
  }
  return { rows, depthIssues };
}

// ---- Triangle extraction & exact 2D overlap geometry engine

function extractTrianglesFromGeometry(geo, {
  matrix = null,
  part = 'unknown',
  meshName = '',
  doubleSided = false,
  polygonOffset = false,
  poFactor = 0,
  poUnits = 0,
  renderOrder = 0,
  depthWrite = true,
  transparent = false,
  alphaTest = 0,
  camDistFn = null,
  bboxFilter = null,
  maxCorridorDist = 0,
  instId = 0,
  out = [],
}) {
  if (!geo || !geo.attributes || !geo.attributes.position) return out;
  if (!depthWrite) return out;
  if (transparent && !(alphaTest > 0)) return out;

  const pos = geo.attributes.position;
  const idx = geo.index;
  const count = idx ? idx.count : pos.count;
  const e = matrix ? matrix.elements : null;
  // Detect negative-determinant mirror transforms so winding normal stays true outward!
  let flipWinding = false;
  if (e) {
    const det = e[0] * (e[5] * e[10] - e[6] * e[9])
              - e[4] * (e[1] * e[10] - e[2] * e[9])
              + e[8] * (e[1] * e[6] - e[2] * e[5]);
    if (det < 0) flipWinding = true;
  }

  const tx = (x, y, z) => (e ? e[0] * x + e[4] * y + e[8] * z + e[12] : x);
  const ty = (x, y, z) => (e ? e[1] * x + e[5] * y + e[9] * z + e[13] : y);
  const tz = (x, y, z) => (e ? e[2] * x + e[6] * y + e[10] * z + e[14] : z);

  for (let i = 0; i + 2 < count; i += 3) {
    const ia = idx ? idx.getX(i) : i;
    const ib = idx ? idx.getX(i + (flipWinding ? 2 : 1)) : (i + (flipWinding ? 2 : 1));
    const ic = idx ? idx.getX(i + (flipWinding ? 1 : 2)) : (i + (flipWinding ? 1 : 2));

    const ax0 = pos.getX(ia), ay0 = pos.getY(ia), az0 = pos.getZ(ia);
    const bx0 = pos.getX(ib), by0 = pos.getY(ib), bz0 = pos.getZ(ib);
    const cx0 = pos.getX(ic), cy0 = pos.getY(ic), cz0 = pos.getZ(ic);

    const ax = tx(ax0, ay0, az0), ay = ty(ax0, ay0, az0), az = tz(ax0, ay0, az0);
    const bx = tx(bx0, by0, bz0), by = ty(bx0, by0, bz0), bz = tz(bx0, by0, bz0);
    const cx = tx(cx0, cy0, cz0), cy = ty(cx0, cy0, cz0), cz = tz(cx0, cy0, cz0);

    const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx);
    const minY = Math.min(ay, by, cy), maxY = Math.max(ay, by, cy);
    const minZ = Math.min(az, bz, cz), maxZ = Math.max(az, bz, cz);
    if (bboxFilter) {
      if (maxX < bboxFilter.minX || minX > bboxFilter.maxX ||
          maxY < bboxFilter.minY || minY > bboxFilter.maxY ||
          maxZ < bboxFilter.minZ || minZ > bboxFilter.maxZ) continue;
    }

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    const area = 0.5 * len;
    if (area < MIN_TRI_AREA) continue;
    const inv = 1 / len;
    const unx = nx * inv, uny = ny * inv, unz = nz * inv;
    const planeD = unx * ax + uny * ay + unz * az;
    const centX = (ax + bx + cx) / 3;
    const centY = (ay + by + cy) / 3;
    const centZ = (az + bz + cz) / 3;
    const camDist = camDistFn ? camDistFn(centX, centY, centZ) : 5.0;
    if (maxCorridorDist > 0 && camDist > maxCorridorDist) continue;

    out.push({
      ax, ay, az, bx, by, bz, cx, cy, cz,
      nx: unx, ny: uny, nz: unz,
      planeD, area,
      minX, maxX, minY, maxY, minZ, maxZ,
      centX, centY, centZ, camDist,
      part, meshName, doubleSided,
      polygonOffset, poFactor, poUnits, renderOrder, instId,
    });
  }
  return out;
}

// 2D Sutherland-Hodgman clip of polygon `poly` (array of [u,v]) against directed edge A->B (keep left side >= 0)
function clipEdge2D(poly, ax, ay, bx, by) {
  const n = poly.length;
  if (n === 0) return poly;
  const ex = bx - ax, ey = by - ay;
  const out = [];
  let prev = poly[n - 1];
  let prevSide = ex * (prev[1] - ay) - ey * (prev[0] - ax);
  for (let i = 0; i < n; i++) {
    const cur = poly[i];
    const curSide = ex * (cur[1] - ay) - ey * (cur[0] - ax);
    const curIn = curSide >= -1e-9;
    const prevIn = prevSide >= -1e-9;
    if (curIn) {
      if (!prevIn) {
        const denom = prevSide - curSide;
        const t = Math.abs(denom) > 1e-12 ? prevSide / denom : 0;
        out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
      }
      out.push(cur);
    } else if (prevIn) {
      const denom = prevSide - curSide;
      const t = Math.abs(denom) > 1e-12 ? prevSide / denom : 0;
      out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
    }
    prev = cur;
    prevSide = curSide;
  }
  return out;
}

function polyArea2D(poly) {
  const n = poly.length;
  if (n < 3) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) * 0.5;
}

// Check if two triangles are properly layered via polygonOffset + renderOrder.
// Returns { excluded: boolean, poOnly: boolean }
function checkLayering(t1, t2, signedSep1to2) {
  // Same polygonOffset config cannot separate two triangles from each other
  const po1 = t1.polygonOffset && (t1.poFactor < 0 || t1.poUnits < 0);
  const po2 = t2.polygonOffset && (t2.poFactor < 0 || t2.poUnits < 0);
  if (po1 === po2 && t1.poFactor === t2.poFactor && t1.poUnits === t2.poUnits) {
    return { excluded: false, poOnly: false };
  }
  // Determine which triangle has stronger negative depth bias (closer to camera)
  const score1 = po1 ? (t1.poFactor + t1.poUnits) : 0;
  const score2 = po2 ? (t2.poFactor + t2.poUnits) : 0;
  if (score1 === score2) return { excluded: false, poOnly: false };

  const front = score1 < score2 ? t1 : t2;
  const back = score1 < score2 ? t2 : t1;
  // Signed separation of `front` along `back`'s outward normal (must not sit noticeably behind `back`)
  const frontOverBack = score1 < score2 ? -signedSep1to2 : signedSep1to2;
  if (frontOverBack < -0.002) {
    // Biased surface is actually behind the base surface -> still problematic!
    return { excluded: false, poOnly: false };
  }
  if (front.renderOrder > back.renderOrder) {
    return { excluded: true, poOnly: false };
  }
  // Has polygonOffset bias in right direction, but missing explicit renderOrder separation
  return { excluded: false, poOnly: true };
}

function testTrianglePair(t1, t2) {
  const dot = t1.nx * t2.nx + t1.ny * t2.ny + t1.nz * t2.nz;
  let aligned = false;
  if (dot >= COS_1DEG) {
    aligned = true;
  } else if (dot <= -COS_1DEG && (t1.doubleSided || t2.doubleSided)) {
    aligned = true;
  }
  if (!aligned) return null;

  const camDist = Math.min(t1.camDist, t2.camDist);
  const sepThresh = sepThresholdForDist(camDist);

  // Fast AABB reject inflated by sepThresh
  if (t1.maxX + sepThresh < t2.minX || t2.maxX + sepThresh < t1.minX ||
      t1.maxY + sepThresh < t2.minY || t2.maxY + sepThresh < t1.minY ||
      t1.maxZ + sepThresh < t2.minZ || t2.maxZ + sepThresh < t1.minZ) {
    return null;
  }

  // Quick plane-distance reject using all 3 vertices of t2 against plane of t1
  const hA = t1.nx * t2.ax + t1.ny * t2.ay + t1.nz * t2.az - t1.planeD;
  const hB = t1.nx * t2.bx + t1.ny * t2.by + t1.nz * t2.bz - t1.planeD;
  const hC = t1.nx * t2.cx + t1.ny * t2.cy + t1.nz * t2.cz - t1.planeD;
  const minAbsH = (hA >= 0 && hB >= 0 && hC >= 0)
    ? Math.min(hA, hB, hC)
    : (hA <= 0 && hB <= 0 && hC <= 0)
      ? Math.min(-hA, -hB, -hC)
      : 0;
  if (minAbsH >= sepThresh) return null;

  // Orthonormal basis (u, v) on plane of t1 centered at t1.a
  const n1x = t1.nx, n1y = t1.ny, n1z = t1.nz;
  let ux, uy, uz;
  if (Math.abs(n1x) < 0.8) {
    // u = normalize(n1 x (1,0,0)) = (0, n1z, -n1y)
    const l = Math.hypot(n1z, -n1y);
    ux = 0; uy = n1z / l; uz = -n1y / l;
  } else {
    // u = normalize(n1 x (0,1,0)) = (-n1z, 0, n1x)
    const l = Math.hypot(-n1z, n1x);
    ux = -n1z / l; uy = 0; uz = n1x / l;
  }
  const vx = n1y * uz - n1z * uy;
  const vy = n1z * ux - n1x * uz;
  const vz = n1x * uy - n1y * ux;

  const ox = t1.ax, oy = t1.ay, oz = t1.az;
  const proj = (px, py, pz) => {
    const dx = px - ox, dy = py - oy, dz = pz - oz;
    return [dx * ux + dy * uy + dz * uz, dx * vx + dy * vy + dz * vz];
  };

  const p1a = [0, 0];
  const p1b = proj(t1.bx, t1.by, t1.bz);
  const p1c = proj(t1.cx, t1.cy, t1.cz);
  // Ensure CCW orientation of clip triangle p1a->p1b->p1c in (u,v)
  const cross1 = (p1b[0] - p1a[0]) * (p1c[1] - p1a[1]) - (p1b[1] - p1a[1]) * (p1c[0] - p1a[0]);
  const cA = p1a, cB = cross1 >= 0 ? p1b : p1c, cC = cross1 >= 0 ? p1c : p1b;

  let poly = [
    proj(t2.ax, t2.ay, t2.az),
    proj(t2.bx, t2.by, t2.bz),
    proj(t2.cx, t2.cy, t2.cz),
  ];
  poly = clipEdge2D(poly, cA[0], cA[1], cB[0], cB[1]);
  if (poly.length < 3) return null;
  poly = clipEdge2D(poly, cB[0], cB[1], cC[0], cC[1]);
  if (poly.length < 3) return null;
  poly = clipEdge2D(poly, cC[0], cC[1], cA[0], cA[1]);
  if (poly.length < 3) return null;

  const overlapArea = polyArea2D(poly);
  if (overlapArea < MIN_OVERLAP_AREA) return null;

  // Evaluate exact plane separation at every vertex of the overlap polygon
  let minSep = Infinity;
  let signedSum = 0;
  let hasPos = false, hasNeg = false;
  let ovX = 0, ovY = 0, ovZ = 0;
  for (let k = 0; k < poly.length; k++) {
    const u = poly[k][0], v = poly[k][1];
    const px = ox + u * ux + v * vx;
    const py = oy + u * uy + v * vy;
    const pz = oz + u * uz + v * vz;
    ovX += px; ovY += py; ovZ += pz;
    // Point on plane of t2 along line p + s * n1: dot(p + s*n1, n2) = t2.planeD => s = (t2.planeD - dot(p, n2)) / dot(n1, n2)
    const s = (t2.planeD - (px * t2.nx + py * t2.ny + pz * t2.nz)) / dot;
    signedSum += s;
    if (s > 1e-6) hasPos = true;
    else if (s < -1e-6) hasNeg = true;
    const a = Math.abs(s);
    if (a < minSep) minSep = a;
  }
  if (hasPos && hasNeg) minSep = 0; // planes cross inside the overlap polygon!
  if (minSep >= sepThresh) return null;

  const meanSigned = signedSum / poly.length;
  const layering = checkLayering(t1, t2, meanSigned);
  if (layering.excluded) return null;

  const invN = 1 / poly.length;
  return {
    t1, t2,
    minSepMm: minSep * 1000,
    meanSepMm: Math.abs(meanSigned) * 1000,
    threshMm: sepThresh * 1000,
    overlapCm2: overlapArea * 10000,
    angleDeg: Math.acos(Math.min(1, Math.abs(dot))) * 180 / Math.PI,
    pos: [ovX * invN, ovY * invN, ovZ * invN],
    camDist,
    poOnly: layering.poOnly,
  };
}

// Exact Canonical-Cell 3D Spatial Grid + Large-Triangle Hybrid z-fighting search.
// Mathematically 100% exact (zero missed pairs, zero duplicate tests):
// - Pad each triangle AABB by halfPad = MAX_SEP_M * 0.5 + 1e-4; any pair of points
//   within MAX_SEP_M has their midpoint inside BOTH padded AABBs, so they share >= 1 cell.
// - Small triangles (<= 27 cells) are tested in their canonical shared cell
//   (max(ix0), max(iy0), max(iz0)) with zero seen-pair memory.
// - When skipSameInst=true (world sweep, where prototype internals are already audited in
//   Section 2), any cell containing only triangles from a single instId > 0 is skipped in O(1).
function findZFightPairs(tris, { cellSize = 1.5, maxPairs = 50000, skipSameInst = false } = {}) {
  const N = tris.length;
  if (N < 2) return { totalPairs: 0, poOnlyPairs: 0, hits: [] };

  const invCell = 1 / cellSize;
  const halfPad = MAX_SEP_M * 0.5 + 1e-4;
  const cells = new Map();
  const large = [];

  let gMinX = Infinity, gMaxX = -Infinity;
  let gMinY = Infinity, gMaxY = -Infinity;
  let gMinZ = Infinity, gMaxZ = -Infinity;

  const cellKey = (ix, iy, iz) => ((ix + 32768) * 65536 + (iy + 32768)) * 65536 + (iz + 32768);

  for (let i = 0; i < N; i++) {
    const t = tris[i];
    t._id = i;
    const ix0 = Math.floor((t.minX - halfPad) * invCell);
    const ix1 = Math.floor((t.maxX + halfPad) * invCell);
    const iy0 = Math.floor((t.minY - halfPad) * invCell);
    const iy1 = Math.floor((t.maxY + halfPad) * invCell);
    const iz0 = Math.floor((t.minZ - halfPad) * invCell);
    const iz1 = Math.floor((t.maxZ + halfPad) * invCell);
    t._ix0 = ix0; t._ix1 = ix1;
    t._iy0 = iy0; t._iy1 = iy1;
    t._iz0 = iz0; t._iz1 = iz1;

    const span = (ix1 - ix0 + 1) * (iy1 - iy0 + 1) * (iz1 - iz0 + 1);
    if (span > 27) {
      large.push(t);
      continue;
    }
    if (ix0 < gMinX) gMinX = ix0; if (ix1 > gMaxX) gMaxX = ix1;
    if (iy0 < gMinY) gMinY = iy0; if (iy1 > gMaxY) gMaxY = iy1;
    if (iz0 < gMinZ) gMinZ = iz0; if (iz1 > gMaxZ) gMaxZ = iz1;

    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iy = iy0; iy <= iy1; iy++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const k = cellKey(ix, iy, iz);
          let c = cells.get(k);
          if (!c) {
            c = { ix, iy, iz, sameInst: t.instId || 0, list: [t] };
            cells.set(k, c);
          } else {
            if (c.sameInst !== (t.instId || 0)) c.sameInst = -1;
            c.list.push(t);
          }
        }
      }
    }
  }

  const hits = [];
  let totalPairs = 0;
  let poOnlyPairs = 0;
  const record = (hit) => {
    totalPairs++;
    if (hit.poOnly) poOnlyPairs++;
    if (hits.length < maxPairs) hits.push(hit);
  };

  // 1. Small vs Small (canonical shared cell — zero duplicate tests)
  for (const c of cells.values()) {
    if (skipSameInst && c.sameInst > 0) continue;
    const list = c.list;
    const len = list.length;
    if (len < 2) continue;
    const cx = c.ix, cy = c.iy, cz = c.iz;
    for (let a = 0; a < len; a++) {
      const ta = list[a];
      const ax0 = ta._ix0, ay0 = ta._iy0, az0 = ta._iz0;
      const aInst = ta.instId;
      for (let b = a + 1; b < len; b++) {
        const tb = list[b];
        if (skipSameInst && aInst > 0 && aInst === tb.instId) continue;
        // Canonical shared cell check: only test in (max(ix0), max(iy0), max(iz0))
        if ((ax0 > tb._ix0 ? ax0 : tb._ix0) !== cx) continue;
        if ((ay0 > tb._iy0 ? ay0 : tb._iy0) !== cy) continue;
        if ((az0 > tb._iz0 ? az0 : tb._iz0) !== cz) continue;
        if (ta.maxX + MAX_SEP_M < tb.minX || tb.maxX + MAX_SEP_M < ta.minX ||
            ta.maxY + MAX_SEP_M < tb.minY || tb.maxY + MAX_SEP_M < ta.minY ||
            ta.maxZ + MAX_SEP_M < tb.minZ || tb.maxZ + MAX_SEP_M < ta.minZ) continue;
        const hit = testTrianglePair(ta, tb);
        if (hit) record(hit);
      }
    }
  }

  // 2. Large vs Large (sorted by minX sweep)
  const NL = large.length;
  if (NL >= 2) {
    large.sort((a, b) => a.minX - b.minX);
    for (let i = 0; i < NL; i++) {
      const ti = large[i];
      const xLim = ti.maxX + MAX_SEP_M;
      for (let j = i + 1; j < NL; j++) {
        const tj = large[j];
        if (tj.minX > xLim) break;
        if (skipSameInst && ti.instId > 0 && ti.instId === tj.instId) continue;
        if (ti.maxY + MAX_SEP_M < tj.minY || tj.maxY + MAX_SEP_M < ti.minY ||
            ti.maxZ + MAX_SEP_M < tj.minZ || tj.maxZ + MAX_SEP_M < ti.minZ) continue;
        const hit = testTrianglePair(ti, tj);
        if (hit) record(hit);
      }
    }
  }

  // 3. Large vs Small (clamped to occupied grid bounds, deduped via O(1) stamp array)
  if (NL > 0 && cells.size > 0) {
    const stamp = new Uint32Array(N);
    let stampVal = 0;
    for (let i = 0; i < NL; i++) {
      const tl = large[i];
      const ix0 = tl._ix0 < gMinX ? gMinX : tl._ix0;
      const ix1 = tl._ix1 > gMaxX ? gMaxX : tl._ix1;
      const iy0 = tl._iy0 < gMinY ? gMinY : tl._iy0;
      const iy1 = tl._iy1 > gMaxY ? gMaxY : tl._iy1;
      const iz0 = tl._iz0 < gMinZ ? gMinZ : tl._iz0;
      const iz1 = tl._iz1 > gMaxZ ? gMaxZ : tl._iz1;
      if (ix0 > ix1 || iy0 > iy1 || iz0 > iz1) continue;
      stampVal++;
      const lInst = tl.instId;
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iy = iy0; iy <= iy1; iy++) {
          for (let iz = iz0; iz <= iz1; iz++) {
            const c = cells.get(cellKey(ix, iy, iz));
            if (!c) continue;
            if (skipSameInst && lInst > 0 && c.sameInst === lInst) continue;
            const list = c.list;
            for (let k = 0; k < list.length; k++) {
              const ts = list[k];
              if (stamp[ts._id] === stampVal) continue;
              stamp[ts._id] = stampVal;
              if (skipSameInst && lInst > 0 && lInst === ts.instId) continue;
              if (tl.maxX + MAX_SEP_M < ts.minX || ts.maxX + MAX_SEP_M < tl.minX ||
                  tl.maxY + MAX_SEP_M < ts.minY || ts.maxY + MAX_SEP_M < tl.minY ||
                  tl.maxZ + MAX_SEP_M < ts.minZ || ts.maxZ + MAX_SEP_M < tl.minZ) continue;
              const hit = testTrianglePair(tl, ts);
              if (hit) record(hit);
            }
          }
        }
      }
    }
  }

  return { totalPairs, poOnlyPairs, hits };
}

// Helper to summarize hits by part-pair bucket
function summarizeHits(hits) {
  const byBucket = new Map();
  for (const h of hits) {
    const p1 = h.t1.part, p2 = h.t2.part;
    const k = p1 <= p2 ? `${p1} <-> ${p2}` : `${p2} <-> ${p1}`;
    let b = byBucket.get(k);
    if (!b) {
      b = { count: 0, poOnly: 0, worstSepMm: Infinity, maxAreaCm2: 0, examples: [] };
      byBucket.set(k, b);
    }
    b.count++;
    if (h.poOnly) b.poOnly++;
    if (h.minSepMm < b.worstSepMm) b.worstSepMm = h.minSepMm;
    if (h.overlapCm2 > b.maxAreaCm2) b.maxAreaCm2 = h.overlapCm2;
    if (b.examples.length < (VERBOSE ? 6 : 2)) {
      b.examples.push(h);
    } else {
      // Keep the worst (largest area / smallest sep) examples
      let worstIdx = 0;
      for (let k2 = 1; k2 < b.examples.length; k2++) {
        if (b.examples[k2].overlapCm2 < b.examples[worstIdx].overlapCm2) worstIdx = k2;
      }
      if (h.overlapCm2 > b.examples[worstIdx].overlapCm2) b.examples[worstIdx] = h;
    }
  }
  return byBucket;
}

// ---- Material extraction helpers for procedural kit prototypes
function addProtoPrims(tris, proto, lod, {
  partPrefix,
  matrix = null,
  skipSolid = false,
  camDistFn = null,
  instId = 0,
}) {
  const prims = proto && proto.lods && proto.lods[lod];
  if (!prims) return;
  for (const p of prims) {
    const geo = p && (p.geometry || p.geo);
    if (!geo) continue;
    if (skipSolid && p.family === FAM.SOLID) continue;
    // FAM.GLASS and FAM.FENCE have depthWrite: false in shaders.js
    const depthWrite = (p.family !== FAM.GLASS && p.family !== FAM.FENCE);
    const doubleSided = (p.family === FAM.GLASS || p.family === FAM.FENCE);
    const famLabel = p.family === FAM.SOLID ? 'SOLID' : p.family === FAM.FACADE ? 'FACADE' : p.family === FAM.GLASS ? 'GLASS' : 'FENCE';
    extractTrianglesFromGeometry(geo, {
      matrix,
      part: `${partPrefix}:${famLabel}`,
      meshName: `${partPrefix}_L${lod}_${famLabel}`,
      doubleSided,
      depthWrite,
      camDistFn,
      instId,
      out: tris,
    });
  }
}

function addGlbBay(tris, glbEntry, { partPrefix, matrix = null, camDistFn = null, instId = 0 }) {
  if (!glbEntry) return;
  // garage-glb.js constructs fresh MeshStandardMaterial with default FrontSide, depthWrite: true
  if (glbEntry.main) {
    extractTrianglesFromGeometry(glbEntry.main, {
      matrix,
      part: `${partPrefix}:GLB_MAIN`,
      meshName: `${partPrefix}_GLB_Main`,
      doubleSided: false,
      depthWrite: true,
      camDistFn,
      instId,
      out: tris,
    });
  }
  if (glbEntry.emissive) {
    extractTrianglesFromGeometry(glbEntry.emissive, {
      matrix,
      part: `${partPrefix}:GLB_EMIS`,
      meshName: `${partPrefix}_GLB_Emis`,
      doubleSided: false,
      depthWrite: true,
      polygonOffset: true,
      poFactor: -2,
      poUnits: -2,
      camDistFn,
      instId,
      out: tris,
    });
  }
}

// Local-space camera distance for isolated pit prototypes (pit lane runs along X at z = -3.5, y = 1.0)
const protoCamDist = (_x, y, z) => Math.hypot(Math.max(0, y - 1.2), Math.max(0, z + 3.5));
const wallCamDist = (x, y, _z) => Math.hypot(Math.max(0, Math.abs(x) - 0.3), Math.max(0, y - 1.2));

// ---- Section 2: Isolated prototypes across all 4 regional skins × all 3 LODs + seam pairs
function auditPrototypes() {
  const kit = getProceduralKit();
  const skinNames = Object.keys(PIT_SKINS);
  const results = [];

  // 2A. Skinned pit structures: pit_garage_bay (GLB & proc), pit_end_bay (GLB & proc), race_control_tower
  for (const skinName of skinNames) {
    const skin = PIT_SKINS[skinName];
    const skinned = getSkinnedPitPieces(skin);
    for (const lod of [0, 1, 2]) {
      // pit_garage_bay (GLB mode on LOD0/1 + crown; proc on LOD2 + crown; runtime.js skips procedural FACADE/GLASS for GLB bays)
      {
        const tris = [];
        if (lod <= 1) {
          addGlbBay(tris, lod === 0 ? GLB_PACK.lod0 : GLB_PACK.lod1, { partPrefix: 'pit_garage_bay', camDistFn: protoCamDist });
        } else {
          addProtoPrims(tris, skinned.pit_garage_bay, lod, { partPrefix: 'pit_garage_bay', skipSolid: false, camDistFn: protoCamDist });
        }
        addProtoPrims(tris, skinned.pit_bay_skin_crown, lod, { partPrefix: 'pit_bay_skin_crown', camDistFn: protoCamDist });
        const r = findZFightPairs(tris, { cellSize: 0.75 });
        results.push({ label: `proto:pit_garage_bay(GLB)[${skinName},LOD${lod}]`, triCount: tris.length, ...r });
      }
      // pit_garage_bay (procedural fallback + crown)
      if (lod <= 1) {
        const tris = [];
        addProtoPrims(tris, skinned.pit_garage_bay, lod, { partPrefix: 'pit_garage_bay_proc', skipSolid: false, camDistFn: protoCamDist });
        addProtoPrims(tris, skinned.pit_bay_skin_crown, lod, { partPrefix: 'pit_bay_skin_crown', camDistFn: protoCamDist });
        const r = findZFightPairs(tris, { cellSize: 0.75 });
        results.push({ label: `proto:pit_garage_bay(PROC)[${skinName},LOD${lod}]`, triCount: tris.length, ...r });
      }
      // pit_end_bay (GLB mode on LOD0/1 + crown; proc on LOD2 + crown)
      {
        const tris = [];
        if (lod <= 1) {
          addGlbBay(tris, GLB_PACK.endBay, { partPrefix: 'pit_end_bay', camDistFn: protoCamDist });
        } else {
          addProtoPrims(tris, skinned.pit_end_bay, lod, { partPrefix: 'pit_end_bay', skipSolid: false, camDistFn: protoCamDist });
        }
        addProtoPrims(tris, skinned.pit_end_skin_crown, lod, { partPrefix: 'pit_end_skin_crown', camDistFn: protoCamDist });
        const r = findZFightPairs(tris, { cellSize: 0.75 });
        results.push({ label: `proto:pit_end_bay(GLB)[${skinName},LOD${lod}]`, triCount: tris.length, ...r });
      }
      // pit_end_bay (procedural fallback + crown)
      if (lod <= 1) {
        const tris = [];
        addProtoPrims(tris, skinned.pit_end_bay, lod, { partPrefix: 'pit_end_bay_proc', skipSolid: false, camDistFn: protoCamDist });
        addProtoPrims(tris, skinned.pit_end_skin_crown, lod, { partPrefix: 'pit_end_skin_crown', camDistFn: protoCamDist });
        const r = findZFightPairs(tris, { cellSize: 0.75 });
        results.push({ label: `proto:pit_end_bay(PROC)[${skinName},LOD${lod}]`, triCount: tris.length, ...r });
      }
      // race_control_tower
      {
        const tris = [];
        addProtoPrims(tris, skinned.race_control_tower, lod, { partPrefix: 'race_control_tower', camDistFn: protoCamDist });
        const r = findZFightPairs(tris, { cellSize: 0.75 });
        results.push({ label: `proto:race_control_tower[${skinName},LOD${lod}]`, triCount: tris.length, ...r });
      }
    }

    // 2B. Adjacent bay seam test (bay 0 + bay 1 at dx = 17.0, plus bay 0 + end bay at dx = -13.5, plus bay 0 + gantry)
    for (const lod of [0, 1, 2]) {
      const m0 = new THREE.Matrix4();
      const mNext = new THREE.Matrix4().makeTranslation(PIT_GEO.bayW, 0, 0);
      const mEnd = new THREE.Matrix4().makeTranslation(-(PIT_GEO.bayW * 0.5 + 5.0), 0, 0);
      const tris = [];
      for (const [m, tag] of [[m0, 'bay0'], [mNext, 'bay1']]) {
        if (lod <= 1) {
          addGlbBay(tris, lod === 0 ? GLB_PACK.lod0 : GLB_PACK.lod1, { partPrefix: tag, matrix: m, camDistFn: protoCamDist });
        } else {
          addProtoPrims(tris, skinned.pit_garage_bay, lod, { partPrefix: tag, matrix: m, skipSolid: false, camDistFn: protoCamDist });
        }
        addProtoPrims(tris, skinned.pit_bay_skin_crown, lod, { partPrefix: `${tag}_crown`, matrix: m, camDistFn: protoCamDist });
      }
      if (lod <= 1) {
        addGlbBay(tris, GLB_PACK.endBay, { partPrefix: 'endBay', matrix: mEnd, camDistFn: protoCamDist });
      } else {
        addProtoPrims(tris, skinned.pit_end_bay, lod, { partPrefix: 'endBay', matrix: mEnd, skipSolid: false, camDistFn: protoCamDist });
      }
      addProtoPrims(tris, skinned.pit_end_skin_crown, lod, { partPrefix: 'endBay_crown', matrix: mEnd, camDistFn: protoCamDist });
      addProtoPrims(tris, kit.pieces.pit_stop_gantry, lod, { partPrefix: 'pit_stop_gantry', matrix: m0, camDistFn: protoCamDist });

      // Only report CROSS-module hits here (intra-module hits are already counted in 2A!)
      const rAll = findZFightPairs(tris, { cellSize: 0.75 });
      const crossHits = rAll.hits.filter(h => {
        const g1 = h.t1.part.split(':')[0].replace('_crown', '');
        const g2 = h.t2.part.split(':')[0].replace('_crown', '');
        return g1 !== g2;
      });
      results.push({
        label: `seam:bay+neighbor+end+gantry[${skinName},LOD${lod}]`,
        triCount: tris.length,
        totalPairs: crossHits.length,
        poOnlyPairs: crossHits.filter(h => h.poOnly).length,
        hits: crossHits,
      });
    }
  }

  // 2C. Skin-independent pit kit pieces × LOD 0/1/2
  const singlePieces = [
    ['pit_stop_gantry', protoCamDist],
    ['pit_stop_gantry_l', protoCamDist],
    ['pit_wall_stand', wallCamDist],
    ['pit_speed_board_60', wallCamDist],
    ['pit_speed_board_80', wallCamDist],
    ['pit_speed_board_end', wallCamDist],
    ['pit_exit_light', wallCamDist],
    ['pit_marshal_light', wallCamDist],
    ['pit_wall_2m', wallCamDist],
    ['pit_fence_3m', wallCamDist],
  ];
  for (const [name, distFn] of singlePieces) {
    const proto = kit.pieces[name];
    if (!proto) continue;
    for (const lod of [0, 1, 2]) {
      const tris = [];
      addProtoPrims(tris, proto, lod, { partPrefix: name, camDistFn: distFn });
      const r = findZFightPairs(tris, { cellSize: 0.5 });
      results.push({ label: `proto:${name}[LOD${lod}]`, triCount: tris.length, ...r });
    }
  }

  // 2D. Pit wall stand seated on 3 modules of pit_wall_2m + pit_fence_3m (exact runtime placement!)
  // pit_wall_2m local: +X outward, +Y up, +Z along run (L=2m).
  // pit_wall_stand local: +X along lane, +Y up, +Z into pit lane (seated at pitWallD + sg*0.02).
  for (const lod of [0, 1, 2]) {
    const tris = [];
    // 3 wall modules along Z at z = -2, 0, +2 (world X = wall normal, Z = along pit lane)
    for (let k = -1; k <= 1; k++) {
      const mw = new THREE.Matrix4().makeTranslation(0, 0, k * 2.0);
      addProtoPrims(tris, kit.pieces.pit_wall_2m, lod, { partPrefix: `pit_wall_2m_${k}`, matrix: mw, camDistFn: wallCamDist });
    }
    // Stand placed at x = +0.02 (pit lane side), facing +X = stand +Z, stand +X = world -Z (so right-handed!)
    const mStand = new THREE.Matrix4().set(
      0, 0, 1, 0.02,
      0, 1, 0, 0,
      -1, 0, 0, 0,
      0, 0, 0, 1,
    );
    addProtoPrims(tris, kit.pieces.pit_wall_stand, lod, { partPrefix: 'pit_wall_stand', matrix: mStand, camDistFn: wallCamDist });
    const rAll = findZFightPairs(tris, { cellSize: 0.5 });
    const crossHits = rAll.hits.filter(h => h.t1.part.split(':')[0] !== h.t2.part.split(':')[0]);
    results.push({
      label: `seam:pit_wall_2m+pit_wall_stand[LOD${lod}]`,
      triCount: tris.length,
      totalPairs: crossHits.length,
      poOnlyPairs: crossHits.filter(h => h.poOnly).length,
      hits: crossHits,
    });
  }

  return results;
}

// ---- Section 3: Livery Studio Pit Wall Command Stand (js/stage/pitwall.js)
function auditStagePitWall() {
  const results = [];
  const fakeHelpers = {
    drawBrandWithLook: () => {},
    drawTeamMark: () => {},
    drawWebBand: () => {},
    inkOnHex: () => '#ffffff',
    driverById: { ver: { code: 'VER' } },
    createHeadsetObject: null,
  };
  const fakeTv = { id: 'ferrari', name: 'Scuderia Ferrari', code: 'FER', drivers: ['ver'] };
  const fakeSlots = {
    pitWall: 'shell', pitWallCanopy: 'hp', pitWallScreens: 'aws',
    pitWallSide: 'puma', pitBoard: 'rayban',
  };
  const fakeWear = { body: '#dc0000', trim: '#fff200' };
  const fakeLook = { web: null };

  for (const isPhone of [false, true]) {
    const built = buildPitWallScene({}, fakeTv, fakeSlots, fakeWear, fakeLook, { isPhone, includeU11Spots: true }, fakeHelpers);
    built.root.updateMatrixWorld(true);
    const tris = [];
    const studioCamDist = (x, y, z) => Math.hypot(x, y - 1.5, z - 4.0);
    built.root.traverse((o) => {
      if (!o || !o.isMesh || !o.visible || !o.geometry) return;
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!mat || mat.visible === false) return;
      const label = o.name || (mat.name || 'stage_pitwall_mesh');
      if (o.isInstancedMesh) {
        const instM = new THREE.Matrix4();
        const worldM = new THREE.Matrix4();
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, instM);
          worldM.multiplyMatrices(o.matrixWorld, instM);
          extractTrianglesFromGeometry(o.geometry, {
            matrix: worldM,
            part: `stage_pitwall:${label}`,
            meshName: label,
            doubleSided: mat.side === THREE.DoubleSide,
            polygonOffset: !!mat.polygonOffset,
            poFactor: mat.polygonOffsetFactor || 0,
            poUnits: mat.polygonOffsetUnits || 0,
            renderOrder: o.renderOrder || 0,
            depthWrite: mat.depthWrite !== false,
            transparent: !!mat.transparent,
            alphaTest: mat.alphaTest || 0,
            camDistFn: studioCamDist,
            out: tris,
          });
        }
      } else {
        extractTrianglesFromGeometry(o.geometry, {
          matrix: o.matrixWorld,
          part: `stage_pitwall:${label}`,
          meshName: label,
          doubleSided: mat.side === THREE.DoubleSide,
          polygonOffset: !!mat.polygonOffset,
          poFactor: mat.polygonOffsetFactor || 0,
          poUnits: mat.polygonOffsetUnits || 0,
          renderOrder: o.renderOrder || 0,
          depthWrite: mat.depthWrite !== false,
          transparent: !!mat.transparent,
          alphaTest: mat.alphaTest || 0,
          camDistFn: studioCamDist,
          out: tris,
        });
      }
    });
    const r = findZFightPairs(tris, { cellSize: 0.4 });
    results.push({ label: `stage:pitwall[${isPhone ? 'phone' : 'full'}]`, triCount: tris.length, ...r });
    built.dispose();
  }
  return results;
}

// ---- Section 4: Full World Pit Complex across all 25 circuits (Procedural Drive/Watch + Legacy fallback)

// Build synthetic full-partner teams map so pitcrew.js emits ALL pit plates + partner board
function makeFullPartnerTeams() {
  const allSlots = {};
  for (const k of PIT_SLOTS) allSlots[k] = 'pirelli';
  const map = {};
  for (const t of TEAMS) {
    map[t.id] = {
      id: t.id,
      name: t.name,
      short: t.short,
      color: t.color,
      color2: t.color2,
      livery: {
        slots: { ...allSlots },
        boardRows: { top: ['pirelli', 'rolex'], row: ['aramco', 'dhl', 'aws', 'lenovo'] },
      },
    };
  }
  return map;
}
const FULL_TEAMS = makeFullPartnerTeams();

// Compute pit corridor world bounding box + fast distance-to-camera-path sampler
function buildPitCorridorQuery(path) {
  const pit = path.pit;
  const pts = [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const pad = 28;
  const samples = Math.max(24, Math.ceil((pit.zoneLen + 40) / 4));
  for (let i = 0; i <= samples; i++) {
    const o = -20 + ((pit.zoneLen + 40) * i) / samples;
    const s = path.wrap(pit.entryS + o);
    const a = path.at(s);
    const e = path.edge(s);
    const laneD = e.pitLaneD != null ? e.pitLaneD : (pit.sign * (e.halfW + 4.0));
    const lx = a.x + a.nx * laneD, ly = a.y + 1.2, lz = a.z + a.nz * laneD;
    pts.push([lx, ly, lz]);
    // Also include main straight centerline for trackside cameras looking at pit wall
    pts.push([a.x, a.y + 1.2, a.z]);
    const expand = (x, y, z) => {
      if (x - pad < minX) minX = x - pad;
      if (x + pad > maxX) maxX = x + pad;
      if (y - 6 < minY) minY = y - 6;
      if (y + 24 > maxY) maxY = y + 24;
      if (z - pad < minZ) minZ = z - pad;
      if (z + pad > maxZ) maxZ = z + pad;
    };
    expand(lx, a.y, lz);
    const wallD = pit.sign > 0 ? e.wallL : e.wallR;
    expand(a.x + a.nx * wallD, a.y, a.z + a.nz * wallD);
  }
  const bbox = { minX, maxX, minY, maxY, minZ, maxZ };
  const camDistFn = (x, y, z) => {
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dx = x - p[0], dy = y - p[1], dz = z - p[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };
  return { bbox, camDistFn };
}

function collectGroupTriangles(rootGroup, { partPrefix, bbox, camDistFn, out }) {
  if (!rootGroup) return;
  rootGroup.updateMatrixWorld(true);
  rootGroup.traverse((o) => {
    if (!o || !o.visible) return;
    // Check ancestor visibility
    for (let p = o.parent; p; p = p.parent) if (p.visible === false) return;
    if (!o.isMesh || !o.geometry) return;
    const nm = o.name || 'unnamed';
    if (nm === 'sky' || nm === 'hills' || nm === 'water' || nm === 'crowd' || nm === 'trees') return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!mat || mat.visible === false) return;
    if (mat.depthWrite === false) return;
    if (mat.transparent && !(mat.alphaTest > 0)) return;
    // Skip dynamic crew / wheel pools (we audit static pit dressing, pit brands, pit board!)
    if (nm.startsWith('crew') || nm.startsWith('eq') || nm.startsWith('wheel')) return;

    const part = `${partPrefix}:${nm}`;
    if (o.isInstancedMesh) {
      const instM = new THREE.Matrix4();
      const worldM = new THREE.Matrix4();
      const cnt = Math.min(o.count, o.instanceMatrix ? o.instanceMatrix.count : 0);
      for (let i = 0; i < cnt; i++) {
        o.getMatrixAt(i, instM);
        worldM.multiplyMatrices(o.matrixWorld, instM);
        extractTrianglesFromGeometry(o.geometry, {
          matrix: worldM,
          part, meshName: nm,
          doubleSided: mat.side === THREE.DoubleSide,
          polygonOffset: !!mat.polygonOffset,
          poFactor: mat.polygonOffsetFactor || 0,
          poUnits: mat.polygonOffsetUnits || 0,
          renderOrder: o.renderOrder || 0,
          depthWrite: mat.depthWrite !== false,
          transparent: !!mat.transparent,
          alphaTest: mat.alphaTest || 0,
          camDistFn, bboxFilter: bbox, maxCorridorDist: 42, out,
        });
      }
    } else {
      extractTrianglesFromGeometry(o.geometry, {
        matrix: o.matrixWorld,
        part, meshName: nm,
        doubleSided: mat.side === THREE.DoubleSide,
        polygonOffset: !!mat.polygonOffset,
        poFactor: mat.polygonOffsetFactor || 0,
        poUnits: mat.polygonOffsetUnits || 0,
        renderOrder: o.renderOrder || 0,
        depthWrite: mat.depthWrite !== false,
        transparent: !!mat.transparent,
        alphaTest: mat.alphaTest || 0,
        camDistFn, bboxFilter: bbox, maxCorridorDist: 42, out,
      });
    }
  });
}

// Reconstruct world-space triangles of procedural pit props + barriers at LOD0 (with GLB + skin crowns!)
function collectProceduralPropsWorld(track, skin, { bbox, camDistFn, lod = 0, out }) {
  const layout = track && track.scenery && track.scenery.propLayout;
  if (!layout) return;
  const kit = getProceduralKit();
  const skinned = getSkinnedPitPieces(skin);
  const PIT_PIECES = new Set([
    'pit_garage_bay', 'pit_end_bay', 'pit_stop_gantry', 'pit_stop_gantry_l',
    'pit_wall_stand', 'race_control_tower',
    'pit_speed_board_60', 'pit_speed_board_80', 'pit_speed_board_end',
    'pit_exit_light', 'pit_marshal_light', 'start_gantry_tower',
  ]);
  const mat4 = new THREE.Matrix4();
  let nextInstId = 1;

  for (const inst of layout.instances || []) {
    if (!inst || !PIT_PIECES.has(inst.piece) || !inst.matrix) continue;
    mat4.fromArray(inst.matrix);
    // Skip any piece far outside the pit corridor (e.g. marshal light on back straight)
    if (camDistFn(inst.matrix[12], inst.matrix[13], inst.matrix[14]) > 50) continue;

    if (inst.piece === 'pit_garage_bay') {
      const bayId = nextInstId++;
      if (lod <= 1) {
        addGlbBay(out, lod === 0 ? GLB_PACK.lod0 : GLB_PACK.lod1, { partPrefix: 'kit:pit_garage_bay', matrix: mat4, camDistFn, instId: bayId });
      } else {
        addProtoPrims(out, skinned.pit_garage_bay, lod, { partPrefix: 'kit:pit_garage_bay', matrix: mat4, skipSolid: false, camDistFn, instId: bayId });
      }
      addProtoPrims(out, skinned.pit_bay_skin_crown, lod, { partPrefix: 'kit:pit_bay_skin_crown', matrix: mat4, camDistFn, instId: nextInstId++ });
    } else if (inst.piece === 'pit_end_bay') {
      const endId = nextInstId++;
      if (lod <= 1) {
        addGlbBay(out, GLB_PACK.endBay, { partPrefix: 'kit:pit_end_bay', matrix: mat4, camDistFn, instId: endId });
      } else {
        addProtoPrims(out, skinned.pit_end_bay, lod, { partPrefix: 'kit:pit_end_bay', matrix: mat4, skipSolid: false, camDistFn, instId: endId });
      }
      addProtoPrims(out, skinned.pit_end_skin_crown, lod, { partPrefix: 'kit:pit_end_skin_crown', matrix: mat4, camDistFn, instId: nextInstId++ });
    } else if (inst.piece === 'race_control_tower') {
      addProtoPrims(out, skinned.race_control_tower, lod, { partPrefix: 'kit:race_control_tower', matrix: mat4, camDistFn, instId: nextInstId++ });
    } else {
      const proto = kit.pieces[inst.piece];
      if (proto) addProtoPrims(out, proto, lod, { partPrefix: `kit:${inst.piece}`, matrix: mat4, camDistFn, instId: nextInstId++ });
    }
  }

  // Also sample pit-corridor barriers (pit_wall_2m, concrete_wall_2m, etc.) from layout.barriers
  const trackLen = track.path ? track.path.length : 0;
  for (const run of layout.barriers || []) {
    const pieceSpec = run && kit.pieces[run.piece];
    if (!pieceSpec || !run.pts) continue;
    if (run.piece !== 'pit_wall_2m' && run.piece !== 'concrete_wall_2m' && run.piece !== 'pit_fence_3m') continue;
    const pts = run.pts;
    const nPts = pts.length >> 2;
    if (nPts < 2) continue;
    // Quick bbox overlap check on run points
    let rMinX = Infinity, rMaxX = -Infinity, rMinZ = Infinity, rMaxZ = -Infinity;
    for (let i = 0; i < nPts; i++) {
      const px = pts[i << 2], pz = pts[(i << 2) + 2];
      if (px < rMinX) rMinX = px; if (px > rMaxX) rMaxX = px;
      if (pz < rMinZ) rMinZ = pz; if (pz > rMaxZ) rMaxZ = pz;
    }
    if (rMaxX < bbox.minX || rMinX > bbox.maxX || rMaxZ < bbox.minZ || rMinZ > bbox.maxZ) continue;

    const moduleLen = pieceSpec.length;
    const cum = new Float64Array(nPts);
    let total = 0;
    for (let i = 1; i < nPts; i++) {
      const i0 = (i - 1) << 2, i1 = i << 2;
      total += Math.hypot(pts[i1] - pts[i0], pts[i1 + 1] - pts[i0 + 1], pts[i1 + 2] - pts[i0 + 2]);
      cum[i] = total;
    }
    if (total < 0.35) continue;
    const count = Math.max(1, Math.round(total / moduleLen));
    const step = total / count;
    const sg = run.sg;
    let seg = 0;
    const p0 = [0, 0, 0], p1 = [0, 0, 0];
    const sampleAt = (dist, outP) => {
      while (seg < nPts - 2 && cum[seg + 1] < dist) seg++;
      const c0 = cum[seg], c1 = cum[seg + 1];
      const f = c1 > c0 ? (dist - c0) / (c1 - c0) : 0;
      const i0 = seg << 2, i1 = (seg + 1) << 2;
      outP[0] = pts[i0] + (pts[i1] - pts[i0]) * f;
      outP[1] = pts[i0 + 1] + (pts[i1 + 1] - pts[i0 + 1]) * f;
      outP[2] = pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * f;
    };
    for (let k = 0; k < count; k++) {
      sampleAt(k * step, p0);
      sampleAt((k + 1) * step, p1);
      const cx = 0.5 * (p0[0] + p1[0]), cy = 0.5 * (p0[1] + p1[1]), cz = 0.5 * (p0[2] + p1[2]);
      if (cx < bbox.minX || cx > bbox.maxX || cz < bbox.minZ || cz > bbox.maxZ) continue;
      if (camDistFn(cx, cy, cz) > 36) continue;
      const dx = sg > 0 ? (p1[0] - p0[0]) : (p0[0] - p1[0]);
      const dy = sg > 0 ? (p1[1] - p0[1]) : (p0[1] - p1[1]);
      const dz = sg > 0 ? (p1[2] - p0[2]) : (p0[2] - p1[2]);
      const dh = Math.hypot(dx, dz);
      if (dh < 1e-4) continue;
      const xx = dz / dh, xz = -dx / dh;
      const invL = 1 / moduleLen;
      mat4.set(
        xx, 0, dx * invL, cx,
        0,  1, dy * invL, cy,
        xz, 0, dz * invL, cz,
        0,  0, 0,         1,
      );
      addProtoPrims(out, pieceSpec, lod, { partPrefix: `bar:${run.piece}`, matrix: mat4, camDistFn, instId: nextInstId++ });
    }
  }
}

async function auditCircuit(circuit, { quality = 'high' } = {}) {
  const t0 = performance.now();
  const skin = getPitSkinForCircuit(circuit.id);
  const circData = (await import(`../js/circuits/${circuit.id}.js`)).default;
  const track = await buildTrack(circData, { quality, teams: FULL_TEAMS, place: true });
  const t1 = performance.now();
  const { bbox, camDistFn } = buildPitCorridorQuery(track.path);

  // ---- Mode A: Legacy renderer (Watch/Drive without procedural props, look=old)
  const legacyTris = [];
  collectGroupTriangles(track.group, { partPrefix: 'legacy_track', bbox, camDistFn, out: legacyTris });
  const legacyScene = new THREE.Scene();
  const legacyCrew = await createPitCrew({
    scene: legacyScene,
    path: track.path,
    track,
    scn: track.scenery,
    quality,
    teams: FULL_TEAMS,
    cars: [],
    isNight: !!track.scenery.night,
    hasPitKit: false,
  });
  collectGroupTriangles(legacyCrew.group, { partPrefix: 'legacy_crew', bbox, camDistFn, out: legacyTris });
  legacyCrew.dispose();
  const t2 = performance.now();
  if (VERBOSE) console.log(`    [${circuit.id}] buildTrack=${(t1-t0).toFixed(0)}ms legacyCollect=${(t2-t1).toFixed(0)}ms tris=${legacyTris.length}`);
  const legacyRes = findZFightPairs(legacyTris);
  const t3 = performance.now();
  if (VERBOSE) console.log(`    [${circuit.id}] legacySweep=${(t3-t2).toFixed(0)}ms pairs=${legacyRes.totalPairs}`);

  // ---- Mode B: Procedural renderer (Drive & Watch default: strip legacy, mount procedural props + GLB + crowns + pitcrew)
  const procScene = new THREE.Scene();
  const props = await createProps({ scene: procScene, track, quality });
  const t4 = performance.now();
  const procTris = [];
  collectGroupTriangles(track.group, { partPrefix: 'track', bbox, camDistFn, out: procTris });
  // Collect procedural pit props at the quality's primary close LOD (0 for high/med, 1 for low)
  const primaryLod = quality === 'low' ? 1 : 0;
  collectProceduralPropsWorld(track, skin, { bbox, camDistFn, lod: primaryLod, out: procTris });
  const procCrew = await createPitCrew({
    scene: procScene,
    path: track.path,
    track,
    scn: track.scenery,
    quality,
    teams: FULL_TEAMS,
    cars: [],
    isNight: !!track.scenery.night,
    hasPitKit: true,
  });
  collectGroupTriangles(procCrew.group, { partPrefix: 'crew', bbox, camDistFn, out: procTris });
  procCrew.dispose();
  props.dispose();
  track.dispose();
  const t5 = performance.now();
  if (VERBOSE) {
    const byP = new Map();
    for (const t of procTris) byP.set(t.part, (byP.get(t.part) || 0) + 1);
    const top = [...byP.entries()].sort((a,b) => b[1]-a[1]).slice(0, 10).map(([k,v]) => `${k}=${v}`).join(' ');
    console.log(`    [${circuit.id}] createProps=${(t4-t3).toFixed(0)}ms procCollect=${(t5-t4).toFixed(0)}ms tris=${procTris.length} (${top})`);
  }

  const procRes = findZFightPairs(procTris, { skipSameInst: true });
  const t6 = performance.now();
  if (VERBOSE) console.log(`    [${circuit.id}] procSweep=${(t6-t5).toFixed(0)}ms pairs=${procRes.totalPairs}`);

  return {
    id: circuit.id,
    skin: skin.id || skin.name,
    quality,
    proc: { triCount: procTris.length, ...procRes },
    legacy: { triCount: legacyTris.length, ...legacyRes },
  };
}

// ---- Main runner
const tStart = performance.now();
console.log('=== PIT COMPLEX Z-FIGHTING & DEPTH-PRECISION AUDIT ===\n');

// 1. Depth Precision
const depth = analyzeDepthPrecision();
console.log('--- 1. CAMERA DEPTH PRECISION (24-bit WebGL2 depth buffer) ---');
console.log('View                                | Near(m) | Far(m) | ULP@5m   | ULP@20m  | ULP@60m  | ULP@150m | 10x@60m  | Status');
console.log('------------------------------------+---------+--------+----------+----------+----------+----------+----------+-------');
for (const r of depth.rows) {
  const st = !r.seesPit ? 'N/A(near)' : (r.bad ? 'FAIL' : 'OK');
  console.log(
    `${r.view.padEnd(35)} | ${r.near.toFixed(2).padStart(7)} | ${String(r.far).padStart(6)} | ` +
    `${(r.ulpMm[5].toFixed(3) + 'mm').padStart(8)} | ${(r.ulpMm[20].toFixed(3) + 'mm').padStart(8)} | ` +
    `${(r.ulpMm[60].toFixed(2) + 'mm').padStart(8)} | ${(r.ulpMm[150].toFixed(2) + 'mm').padStart(8)} | ` +
    `${(r.grazing60Mm.toFixed(1) + 'mm').padStart(8)} | ${st}`
  );
}
console.log(`Depth precision issues: ${depth.depthIssues.length}\n`);

// 2. Prototypes & Seams
let protoTotal = 0;
if (!WORLD_ONLY) {
  console.log('--- 2. PROTOTYPES & SEAMS (all 4 regional skins x LOD 0/1/2) ---');
  const protoResults = auditPrototypes();
  for (const r of protoResults) {
    protoTotal += r.totalPairs;
    if (r.totalPairs > 0 || VERBOSE) {
      console.log(`  ${r.label.padEnd(54)} tris=${String(r.triCount).padStart(5)}  offenders=${String(r.totalPairs).padStart(4)} (poOnly=${r.poOnlyPairs})`);
      const byB = summarizeHits(r.hits);
      for (const [bucket, info] of [...byB.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, VERBOSE ? 20 : 6)) {
        const ex = info.examples[0];
        const pStr = ex ? `(${ex.pos.map(v => v.toFixed(3)).join(', ')})` : '';
        console.log(`      ${bucket.padEnd(46)} n=${String(info.count).padStart(4)} worstSep=${info.worstSepMm.toFixed(2)}mm maxArea=${info.maxAreaCm2.toFixed(0)}cm2 @ ${pStr}`);
      }
    }
  }
  console.log(`Prototype/seam total offenders: ${protoTotal}\n`);
}

// 3. Livery Studio Pit Wall Stage
let stageTotal = 0;
if (!WORLD_ONLY) {
  console.log('--- 3. LIVERY STUDIO PIT WALL STAGE (js/stage/pitwall.js) ---');
  const stageResults = auditStagePitWall();
  for (const r of stageResults) {
    stageTotal += r.totalPairs;
    console.log(`  ${r.label.padEnd(36)} tris=${String(r.triCount).padStart(6)}  offenders=${String(r.totalPairs).padStart(4)} (poOnly=${r.poOnlyPairs})`);
    const byB = summarizeHits(r.hits);
    for (const [bucket, info] of [...byB.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, VERBOSE ? 12 : 5)) {
      const ex = info.examples[0];
      const pStr = ex ? `(${ex.pos.map(v => v.toFixed(3)).join(', ')})` : '';
      console.log(`      ${bucket.padEnd(46)} n=${String(info.count).padStart(4)} worstSep=${info.worstSepMm.toFixed(2)}mm maxArea=${info.maxAreaCm2.toFixed(0)}cm2 @ ${pStr}`);
    }
  }
  console.log(`Stage pitwall total offenders: ${stageTotal}\n`);
}

// 4. World Circuits (all 25 circuits + med/low tier coverage across all 4 skins)
let worldProcTotal = 0;
let worldLegacyTotal = 0;
if (!SKIP_WORLD) {
  console.log('--- 4. WORLD PIT COMPLEX (all circuits x Procedural Drive/Watch & Legacy Watch) ---');
  const selected = ONLY_SET ? CIRCUITS.filter(c => ONLY_SET.has(c.id)) : CIRCUITS;
  const globalProcBuckets = new Map();
  const globalLegacyBuckets = new Map();

  // Pick 1 representative circuit per regional skin for med & low quality sweeps as well
  const extraQualCircuits = new Set(['silverstone', 'yas-marina', 'spa', 'las-vegas']);

  const mergeBuckets = (dst, hits, circId) => {
    const byB = summarizeHits(hits);
    for (const [k, info] of byB.entries()) {
      let g = dst.get(k);
      if (!g) {
        g = { count: 0, poOnly: 0, circuits: new Set(), worstSepMm: Infinity, maxAreaCm2: 0, example: null };
        dst.set(k, g);
      }
      g.count += info.count;
      g.poOnly += info.poOnly;
      g.circuits.add(circId);
      if (info.worstSepMm < g.worstSepMm) g.worstSepMm = info.worstSepMm;
      if (info.maxAreaCm2 > g.maxAreaCm2) {
        g.maxAreaCm2 = info.maxAreaCm2;
        g.example = { circId, ...info.examples[0] };
      }
    }
  };

  for (const c of selected) {
    const quals = (!ONLY_SET && extraQualCircuits.has(c.id)) ? ['high', 'med', 'low'] : ['high'];
    for (const q of quals) {
      const r = await auditCircuit(c, { quality: q });
      worldProcTotal += r.proc.totalPairs;
      worldLegacyTotal += r.legacy.totalPairs;
      mergeBuckets(globalProcBuckets, r.proc.hits, `${c.id}[${q}]`);
      mergeBuckets(globalLegacyBuckets, r.legacy.hits, `${c.id}[${q}]`);
      console.log(
        `  ${(c.id + ' [' + r.skin + ',' + q + ']').padEnd(32)} ` +
        `PROC=${String(r.proc.totalPairs).padStart(5)} (poOnly=${String(r.proc.poOnlyPairs).padStart(4)}, tris=${String(r.proc.triCount).padStart(6)}) | ` +
        `LEGACY=${String(r.legacy.totalPairs).padStart(5)} (poOnly=${String(r.legacy.poOnlyPairs).padStart(4)}, tris=${String(r.legacy.triCount).padStart(6)})`
      );
    }
  }

  console.log('\n  [Procedural Drive/Watch Top Offending Part-Pairs across audited circuits]');
  for (const [k, g] of [...globalProcBuckets.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 30)) {
    const ex = g.example;
    const pStr = ex ? `${ex.circId} (${ex.pos.map(v => v.toFixed(2)).join(', ')})` : '';
    console.log(`    ${k.padEnd(52)} n=${String(g.count).padStart(6)} poOnly=${String(g.poOnly).padStart(5)} worstSep=${g.worstSepMm.toFixed(2)}mm maxArea=${g.maxAreaCm2.toFixed(0)}cm2 @ ${pStr}`);
  }

  console.log('\n  [Legacy Fallback Top Offending Part-Pairs across audited circuits]');
  for (const [k, g] of [...globalLegacyBuckets.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 20)) {
    const ex = g.example;
    const pStr = ex ? `${ex.circId} (${ex.pos.map(v => v.toFixed(2)).join(', ')})` : '';
    console.log(`    ${k.padEnd(52)} n=${String(g.count).padStart(6)} poOnly=${String(g.poOnly).padStart(5)} worstSep=${g.worstSepMm.toFixed(2)}mm maxArea=${g.maxAreaCm2.toFixed(0)}cm2 @ ${pStr}`);
  }
}

const grandTotal = depth.depthIssues.length + protoTotal + stageTotal + worldProcTotal + worldLegacyTotal;
console.log(`\n=== SUMMARY (${((performance.now() - tStart) / 1000).toFixed(1)}s) ===`);
console.log(`  Depth precision issues : ${depth.depthIssues.length}`);
console.log(`  Prototype + seam pairs : ${protoTotal}`);
console.log(`  Stage pitwall pairs    : ${stageTotal}`);
console.log(`  World Procedural pairs : ${worldProcTotal}`);
console.log(`  World Legacy pairs     : ${worldLegacyTotal}`);
console.log(`  GRAND TOTAL OFFENDERS  : ${grandTotal}`);

if (!REPORT_ONLY && grandTotal > 0) process.exit(1);
