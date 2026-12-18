/**
 * 25-Circuit Solidity & Invisible-Wall Headless Audit (Real Rapier + Full World Geometry).
 *
 * For every one of the 25 circuits:
 *   1. Builds the full live Three.js world (`buildTrack` + `createProps` + `createNature` +
 *      `buildSceneryFallbackSolids`) wired into a real Rapier `createWorld`.
 *   2. Computes the exact continuous reachable footprint envelope via exact segment projection
 *      (inside outermost barriers wallL/wallR, including run-off, pit lane, and open pit garage bays).
 *   3. Audits BOTH directions:
 *      A. Visible solid geometry (`track.group` incl. facades & `places/*.js`, procedural `props`
 *         instances & barriers & floodlights, `nature` trees & solid planters/hedges) inside the
 *         reachable envelope that has NO Rapier collider.
 *      B. Rapier colliders inside/bounding the reachable envelope that have NO visible solid mesh
 *         (invisible walls, pit-garage wall blockers, mismatched sausage kerbs, backing-box road
 *         protrusions, phantom props/floodlights).
 *      C. Tunnel roofs, `PIECE_COLLIDERS` coverage, and `rapier-world.js` dormancy check.
 *
 * Usage:
 *   node tests/solidity-audit.mjs                # audit all 25 circuits (exit 1 on any issue)
 *   node tests/solidity-audit.mjs --report       # full diagnostic dump without failing exit code
 *   node tests/solidity-audit.mjs --verbose --only spa,shanghai
 */
import * as THREE from 'three';

// ---- Minimal headless Canvas/DOM shim so textures/signs/facades/places run verbatim in Node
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
    shadowColor: 'transparent', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, lineCap: 'butt', lineJoin: 'miter',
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
      if (tag === 'canvas') return { width: 256, height: 256, getContext: () => makeCtx2d(), style: {}, setAttribute: () => {} };
      return { style: {}, setAttribute: () => {}, appendChild: () => {} };
    },
    fonts: { ready: Promise.resolve() },
  };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} };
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

import { CIRCUITS } from '../js/circuits/index.js';
import { createWorld, initRapier } from '../js/drive/world.js';
import { buildTrack } from '../js/track.js';
import { createProps } from '../js/drive/world/props.js';
import { createNature } from '../js/drive/world/nature.js';
import { buildSceneryFallbackSolids } from '../js/drive/physics/track-solids.js';
import { PIECE_COLLIDERS } from '../js/drive/world/kit/colliders.js';
import { getProceduralKit } from '../js/drive/world/kit/index.js';
import { preloadPitGarageGlb } from '../js/drive/world/kit/garage-glb.js';
import { PIT_GEO } from '../js/drive/world/kit/pitcomplex.js';
import { readFile } from 'node:fs/promises';

// Use the production garage geometry, not the download-error fallback. The
// Node fetch implementation cannot read local file URLs on its own.
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith('file:')) return nativeFetch(url, options);
  return new Response(await readFile(new URL(url)));
};

const args = process.argv.slice(2);
const REPORT_ONLY = args.includes('--report');
const VERBOSE = args.includes('--verbose');
const FORCE_FALLBACK = args.includes('--fallback');
const onlyIdx = args.indexOf('--only');
const ONLY_SET = onlyIdx >= 0 && args[onlyIdx + 1]
  ? new Set(args[onlyIdx + 1].split(',').map(s => s.trim()).filter(Boolean))
  : null;

const NON_SOLID_MESH_NAMES = new Set([
  'ground', 'paint', 'kerb', 'hills', 'water', 'sky',
  'pitApronLightPools', 'night-facade-wash', 'night-arch-glow', 'night-sign-panels',
  'crowd', 'floodGlow',
]);

// ---- Exact continuous-segment projection onto track centerline + reachable envelope
function buildTrackEnvelope(path, scn) {
  const stepM = 2.0;
  const n = Math.max(100, Math.round(path.length / stepM));
  const ds = path.length / n;
  const CELL = 24;
  const grid = new Map();
  const stations = new Array(n);
  const pb = scn && scn.pitBuilding;
  const pit = path.pit;

  for (let i = 0; i < n; i++) {
    const s = i * ds;
    const a = path.at(s, {});
    const e = path.edge(s, {});
    let openPitL = false, openPitR = false;
    if (pb && pit && pit.zoneLen > 0 && e.pitLaneD !== null) {
      const o = path.wrap(s - pit.entryS);
      if (o > pb.o0 + 4.0 && o < pb.o1 - 0.5) {
        if (e.pitLaneD > 0) openPitL = true;
        else openPitR = true;
      }
    }
    stations[i] = {
      i, s, x: a.x, y: a.y, z: a.z, nx: a.nx, nz: a.nz, tx: a.tx, tz: a.tz,
      halfW: e.halfW, wallL: e.wallL, wallR: e.wallR,
      openPitL, openPitR,
      reachL: openPitL ? e.wallL + (PIT_GEO.garageDepth - 0.8) : e.wallL,
      reachR: openPitR ? e.wallR + (PIT_GEO.garageDepth - 0.8) : e.wallR,
    };
  }

  // Build segments [i -> (i+1)%n] in 2D spatial grid
  const segs = new Array(n);
  for (let i = 0; i < n; i++) {
    const A = stations[i], B = stations[(i + 1) % n];
    const dx = B.x - A.x, dz = B.z - A.z;
    const len2 = dx * dx + dz * dz || 1e-6;
    const len = Math.sqrt(len2);
    const seg = { A, B, dx, dz, len2, len, mx: 0.5 * (A.x + B.x), mz: 0.5 * (A.z + B.z) };
    segs[i] = seg;
    const cx = Math.floor(seg.mx / CELL), cz = Math.floor(seg.mz / CELL);
    const key = `${cx},${cz}`;
    let arr = grid.get(key);
    if (!arr) { arr = []; grid.set(key, arr); }
    arr.push(seg);
  }

  // Each mesh sends thousands of points in the same cell. Reuse the exact
  // 9x9 candidate sequence (including its tie-break order) across all of them.
  const neighbourhood = new Map();
  function nearby(cx, cz) {
    const key = cx + ',' + cz;
    let cells = neighbourhood.get(key);
    if (cells) return cells;
    cells = [];
    for (let gx = cx - 4; gx <= cx + 4; gx++) {
      for (let gz = cz - 4; gz <= cz + 4; gz++) {
        const arr = grid.get(gx + ',' + gz);
        if (arr) cells.push(arr);
      }
    }
    neighbourhood.set(key, cells);
    return cells;
  }
  function queryPoint(x, y, z) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    let best = null;
    let bestDist2 = 1e18;
    for (const arr of nearby(cx, cz)) {
        for (let i = 0; i < arr.length; i++) {
          const seg = arr[i];
          const A = seg.A, B = seg.B;
          let t = ((x - A.x) * seg.dx + (z - A.z) * seg.dz) / seg.len2;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const px = A.x + seg.dx * t;
          const py = A.y + (B.y - A.y) * t;
          const pz = A.z + seg.dz * t;
          const dy = y - py;
          if (Math.abs(dy) > 7.0) continue; // separate bridge/overpass elevation
          const ex = x - px, ez = z - pz;
          const d2 = ex * ex + ez * ez;
          if (d2 < bestDist2) {
            bestDist2 = d2;
            const nx = A.nx + (B.nx - A.nx) * t;
            const nz = A.nz + (B.nz - A.nz) * t;
            const dotN = ex * nx + ez * nz;
            const d = (dotN >= 0 ? 1 : -1) * Math.sqrt(d2);
            const wallL = A.wallL + (B.wallL - A.wallL) * t;
            const wallR = A.wallR + (B.wallR - A.wallR) * t;
            const reachL = A.reachL + (B.reachL - A.reachL) * t;
            const reachR = A.reachR + (B.reachR - A.reachR) * t;
            const halfW = A.halfW + (B.halfW - A.halfW) * t;
            const wallLim = d >= 0 ? wallL : wallR;
            const reachLim = d >= 0 ? reachL : reachR;
            const openPit = d >= 0 ? (A.openPitL && B.openPitL) : (A.openPitR && B.openPitR);
            best = {
              s: A.s + ds * t,
              yRoad: py,
              yRel: dy,
              d,
              halfW,
              wallLim,
              reachLim,
              insideWall: wallLim - Math.abs(d),
              insideReach: reachLim - Math.abs(d),
              openPit,
            };
          }
        }
    }
    return best;
  }

  return { stations, queryPoint };
}

// ---- Exact point-to-solid distance & spatial hash
function invRotateVec(qx, qy, qz, qw, vx, vy, vz) {
  const ix = -qx, iy = -qy, iz = -qz, iw = qw;
  const tx = 2 * (iy * vz - iz * vy);
  const ty = 2 * (iz * vx - ix * vz);
  const tz = 2 * (ix * vy - iy * vx);
  return [
    vx + iw * tx + (iy * tz - iz * ty),
    vy + iw * ty + (iz * tx - ix * tz),
    vz + iw * tz + (ix * ty - iy * tx),
  ];
}

function rotateVec(qx, qy, qz, qw, vx, vy, vz) {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

function distPointToBox(px, py, pz, s) {
  const dx = px - s.pos[0], dy = py - s.pos[1], dz = pz - s.pos[2];
  const [lx, ly, lz] = invRotateVec(s.quat[0], s.quat[1], s.quat[2], s.quat[3], dx, dy, dz);
  const ox = Math.max(0, Math.abs(lx) - s.half[0]);
  const oy = Math.max(0, Math.abs(ly) - s.half[1]);
  const oz = Math.max(0, Math.abs(lz) - s.half[2]);
  if (ox === 0 && oy === 0 && oz === 0) {
    return -Math.min(s.half[0] - Math.abs(lx), s.half[1] - Math.abs(ly), s.half[2] - Math.abs(lz));
  }
  return Math.hypot(ox, oy, oz);
}

function distPointToCyl(px, py, pz, s) {
  const dx = px - s.pos[0], dy = py - s.pos[1], dz = pz - s.pos[2];
  const [lx, ly, lz] = invRotateVec(s.quat[0], s.quat[1], s.quat[2], s.quat[3], dx, dy, dz);
  const dr = Math.max(0, Math.hypot(lx, lz) - s.r);
  const hy = s.h * 0.5;
  const oy = Math.max(0, Math.abs(ly) - hy);
  if (dr === 0 && oy === 0) return -Math.min(s.r - Math.hypot(lx, lz), hy - Math.abs(ly));
  return Math.hypot(dr, oy);
}

function distPointToTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return Math.hypot(apx, apy, apz);
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return Math.hypot(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return Math.hypot(px - (ax + v * abx), py - (ay + v * aby), pz - (az + v * abz));
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return Math.hypot(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return Math.hypot(px - (ax + w * acx), py - (ay + w * acy), pz - (az + w * acz));
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return Math.hypot(px - (bx + w * (cx - bx)), py - (by + w * (cy - by)), pz - (bz + w * (cz - bz)));
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return Math.hypot(
    px - (ax + abx * v + acx * w),
    py - (ay + aby * v + acy * w),
    pz - (az + abz * v + acz * w),
  );
}

function buildSolidHash(solidsList) {
  const CELL = 16;
  const boxes = new Map();
  const tris = new Map();
  const put = (map, cx, cz, item) => {
    const k = `${cx},${cz}`;
    let a = map.get(k);
    if (!a) { a = []; map.set(k, a); }
    a.push(item);
  };
  for (let i = 0; i < solidsList.length; i++) {
    const s = solidsList[i];
    if (!s || s.kind === 'terrain' || s.kind === 'kerb') continue;
    if (s.shape === 'box' || s.shape === 'cylinder' || s.shape === 'capsule') {
      const ext = s.shape === 'box' ? Math.hypot(s.half[0], s.half[2]) : (s.r || 1);
      const minX = Math.floor((s.pos[0] - ext) / CELL);
      const maxX = Math.floor((s.pos[0] + ext) / CELL);
      const minZ = Math.floor((s.pos[2] - ext) / CELL);
      const maxZ = Math.floor((s.pos[2] + ext) / CELL);
      for (let cx = minX; cx <= maxX; cx++) {
        for (let cz = minZ; cz <= maxZ; cz++) put(boxes, cx, cz, s);
      }
    } else if (s.shape === 'trimesh' && s.positions && s.indices) {
      const P = s.positions, I = s.indices;
      for (let t = 0; t < I.length; t += 3) {
        const ia = I[t] * 3, ib = I[t + 1] * 3, ic = I[t + 2] * 3;
        const ax = P[ia], ay = P[ia + 1], az = P[ia + 2];
        const bx = P[ib], by = P[ib + 1], bz = P[ib + 2];
        const cx = P[ic], cy = P[ic + 1], cz = P[ic + 2];
        const tri = { ax, ay, az, bx, by, bz, cx, cy, cz, s };
        const minX = Math.floor(Math.min(ax, bx, cx) / CELL);
        const maxX = Math.floor(Math.max(ax, bx, cx) / CELL);
        const minZ = Math.floor(Math.min(az, bz, cz) / CELL);
        const maxZ = Math.floor(Math.max(az, bz, cz) / CELL);
        for (let gx = minX; gx <= maxX; gx++) {
          for (let gz = minZ; gz <= maxZ; gz++) put(tris, gx, gz, tri);
        }
      }
    }
  }
  function nearestSolid(px, py, pz) {
    const gx = Math.floor(px / CELL), gz = Math.floor(pz / CELL);
    let bestDist = 1e9, bestSolid = null;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const k = `${gx + dx},${gz + dz}`;
        const bl = boxes.get(k);
        if (bl) {
          for (let i = 0; i < bl.length; i++) {
            const s = bl[i];
            const d = s.shape === 'box' ? distPointToBox(px, py, pz, s) : distPointToCyl(px, py, pz, s);
            if (d < bestDist) { bestDist = d; bestSolid = s; }
          }
        }
        const tl = tris.get(k);
        if (tl) {
          for (let i = 0; i < tl.length; i++) {
            const tr = tl[i];
            const d = distPointToTri(px, py, pz, tr.ax, tr.ay, tr.az, tr.bx, tr.by, tr.bz, tr.cx, tr.cy, tr.cz);
            if (d < bestDist) { bestDist = d; bestSolid = tr.s; }
          }
        }
      }
    }
    return { dist: bestDist, solid: bestSolid };
  }
  return { nearestSolid };
}

function createVisiblePointHash(cellSize = 2.0) {
  const map = new Map();
  const add = (x, y, z, src) => {
    const gx = Math.floor(x / cellSize), gz = Math.floor(z / cellSize);
    const k = `${gx},${gz}`;
    let a = map.get(k);
    if (!a) { a = []; map.set(k, a); }
    for (let i = 0; i < a.length; i++) {
      const p = a[i];
      const dx = p[0] - x, dy = p[1] - y, dz = p[2] - z;
      if (dx * dx + dy * dy + dz * dz < 0.12) return;
    }
    a.push([x, y, z, src]);
  };
  const nearestDist = (x, y, z, radiusCells = 2, yTol = 1.6) => {
    const gx = Math.floor(x / cellSize), gz = Math.floor(z / cellSize);
    let best2 = 1e18;
    for (let dx = -radiusCells; dx <= radiusCells; dx++) {
      for (let dz = -radiusCells; dz <= radiusCells; dz++) {
        const a = map.get(`${gx + dx},${gz + dz}`);
        if (!a) continue;
        for (let i = 0; i < a.length; i++) {
          const p = a[i];
          if (Math.abs(p[1] - y) > yTol) continue;
          const d2 = (p[0] - x) ** 2 + (p[2] - z) ** 2;
          if (d2 < best2) best2 = d2;
        }
      }
    }
    return best2 < 1e17 ? Math.sqrt(best2) : 1e9;
  };
  return { add, nearestDist };
}

function sampleMeshTriangles(mesh, cb) {
  const geo = mesh.geometry;
  if (!geo || !geo.attributes || !geo.attributes.position) return;
  const pos = geo.attributes.position;
  const idx = geo.index;
  const e = mesh.matrixWorld.elements;
  const xform = (ix) => {
    const vx = pos.getX(ix), vy = pos.getY(ix), vz = pos.getZ(ix);
    return [
      e[0] * vx + e[4] * vy + e[8] * vz + e[12],
      e[1] * vx + e[5] * vy + e[9] * vz + e[13],
      e[2] * vx + e[6] * vy + e[10] * vz + e[14],
    ];
  };
  const nTri = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  for (let t = 0; t < nTri; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const a = xform(i0), b = xform(i1), c = xform(i2);
    const maxL = Math.max(
      Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
      Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]),
      Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]),
    );
    if (maxL < 1e-4) continue;
    const steps = Math.min(8, Math.max(1, Math.ceil(maxL / 1.5)));
    if (steps === 1) {
      cb((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3);
    } else {
      for (let u = 0; u <= steps; u++) {
        for (let v = 0; v <= steps - u; v++) {
          const fu = u / steps, fv = v / steps, fw = 1 - fu - fv;
          cb(
            a[0] * fw + b[0] * fu + c[0] * fv,
            a[1] * fw + b[1] * fu + c[1] * fv,
            a[2] * fw + b[2] * fu + c[2] * fv,
          );
        }
      }
    }
  }
}

function sampleKitPrims(prims, mat16, cb) {
  if (!prims || !prims.length) return;
  const m = mat16;
  for (let p = 0; p < prims.length; p++) {
    const geo = prims[p] && (prims[p].geo || prims[p].geometry);
    if (!geo || !geo.attributes || !geo.attributes.position) continue;
    const pos = geo.attributes.position;
    const idx = geo.index;
    const nTri = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const xf = (ix) => {
      const vx = pos.getX(ix), vy = pos.getY(ix), vz = pos.getZ(ix);
      return [
        m[0] * vx + m[4] * vy + m[8] * vz + m[12],
        m[1] * vx + m[5] * vy + m[9] * vz + m[13],
        m[2] * vx + m[6] * vy + m[10] * vz + m[14],
        vx,
        vy,
        vz,
      ];
    };
    for (let t = 0; t < nTri; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const a = xf(i0), b = xf(i1), c = xf(i2);
      const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
      const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const nyUnit = ny / nLen;
      const maxL = Math.max(
        Math.hypot(abx, aby, abz),
        Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]),
        Math.hypot(acx, acy, acz),
      );
      const steps = Math.min(6, Math.max(1, Math.ceil(maxL / 2.0)));
      if (steps === 1) {
        cb(
          (a[0] + b[0] + c[0]) / 3,
          (a[1] + b[1] + c[1]) / 3,
          (a[2] + b[2] + c[2]) / 3,
          (a[3] + b[3] + c[3]) / 3,
          (a[4] + b[4] + c[4]) / 3,
          (a[5] + b[5] + c[5]) / 3,
          nyUnit,
        );
      } else {
        for (let u = 0; u <= steps; u++) {
          for (let v = 0; v <= steps - u; v++) {
            const fu = u / steps, fv = v / steps, fw = 1 - fu - fv;
            cb(
              a[0] * fw + b[0] * fu + c[0] * fv,
              a[1] * fw + b[1] * fu + c[1] * fv,
              a[2] * fw + b[2] * fu + c[2] * fv,
              a[3] * fw + b[3] * fu + c[3] * fv,
              a[4] * fw + b[4] * fu + c[4] * fv,
              a[5] * fw + b[5] * fu + c[5] * fv,
              nyUnit,
            );
          }
        }
      }
    }
  }
}

function sampleKitInstance(pieceSpec, mat16, cb, useLod0 = false) {
  if (!pieceSpec || !pieceSpec.lods || !pieceSpec.lods.length) return;
  const lod = useLod0 ? pieceSpec.lods[0] : pieceSpec.lods[pieceSpec.lods.length - 1];
  const prims = lod && lod.prims ? lod.prims : (Array.isArray(lod) ? lod : []);
  sampleKitPrims(prims, mat16, cb);
}

// Specific local-space exemptions for pit_garage_bay (never general height exemptions):
//  1) Concrete floor, apron, drain grate & prop contact pads (localY <= 0.14) plus the drivable
//     car-bay epoxy/rubber service mats & painted alignment markings (js/pitfloor.js MAT_Y = 0.161,
//     stratified up to 0.175 in garage-glb.js, spanning |x| in [2.40, 5.90], z in [0.74, 6.55]).
//  2) Overhead suspended pneumatic wheel-gun drops hanging from ceiling hose reels above car clearance
//     (build_pitgarage.py:870-883, |x| in [2.98, 5.26], z in [0.90, 4.12], localY >= 1.95).
function isPitGarageExemptSample(localX, localY, localZ) {
  if (localY <= 0.14) return true;
  const ax = Math.abs(localX);
  if (localY <= 0.18 && ax >= 2.40 && ax <= 5.90 && localZ >= 0.74 && localZ <= 6.55) return true;
  if (localY >= 1.95 && ax >= 2.98 && ax <= 5.26 && localZ >= 0.90 && localZ <= 4.12) return true;
  return false;
}

// Verify every pit_garage_bay collider box has corresponding visible geometry in the given LOD0 prims
// (prevents invisible obstacles in both GLB production mode and procedural fallback mode).
function findInvisibleGarageColliders(prims) {
  const idMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const cols = [];
  PIECE_COLLIDERS.pit_garage_bay(cols, { sx: 1, sy: 1, sz: 1, tx: 0, ty: 0, tz: 0, m: idMat, quat: [0, 0, 0, 1] }, 'pit_garage_bay');
  const localVis = createVisiblePointHash(0.75);
  sampleKitPrims(prims, idMat, (x, y, z) => { localVis.add(x, y, z, 'bay'); });
  const missing = [];
  for (const s of cols) {
    if (s.shape !== 'box') continue;
    const [cx, cy, cz] = s.pos;
    const [hx, hy, hz] = s.half;
    const probeY = Math.max(0.25, Math.min(cy, 1.50));
    if (cy - hy > 2.2) continue; // overhead upper storey checked at its own center
    let seen = false;
    for (const dx of [-hx, 0, hx]) {
      for (const dz of [-hz, 0, hz]) {
        if (localVis.nearestDist(cx + dx, probeY, cz + dz, 1, 0.85) <= 0.45) { seen = true; break; }
      }
      if (seen) break;
    }
    if (!seen) missing.push(s.id);
  }
  return missing;
}

// ---- Main 25-circuit audit
await initRapier();
const kit = getProceduralKit();
const garageGlb = FORCE_FALLBACK ? null : await preloadPitGarageGlb(null);
if (!FORCE_FALLBACK && !(garageGlb && garageGlb.lod0 && garageGlb.lod0.main && garageGlb.endBay && garageGlb.endBay.main)) {
  throw new Error('pit_garage_bay / pit_end_bay production GLB failed to load in solidity-audit');
}
const garageGlbLod0Prims = garageGlb
  ? [garageGlb.lod0.main, garageGlb.lod0.emissive].filter(Boolean)
  : null;
const garageGlbEndPrims = garageGlb
  ? [garageGlb.endBay.main, garageGlb.endBay.emissive].filter(Boolean)
  : null;
const fbLod0 = kit.pieces.pit_garage_bay && kit.pieces.pit_garage_bay.lods && kit.pieces.pit_garage_bay.lods[0];
const garageFallbackLod0Prims = fbLod0 && fbLod0.prims ? fbLod0.prims : (Array.isArray(fbLod0) ? fbLod0 : []);

// Bidirectional parity check: every pit_garage_bay ground-level collider must have visible geometry
// in BOTH the production GLB and the procedural fallback (prevents invisible obstacles in either mode).
const invisGlbCols = garageGlbLod0Prims ? findInvisibleGarageColliders(garageGlbLod0Prims) : [];
const invisFbCols = findInvisibleGarageColliders(garageFallbackLod0Prims);
if (invisGlbCols.length || invisFbCols.length) {
  throw new Error(
    `Invisible pit_garage_bay colliders detected — GLB: [${invisGlbCols.join(', ')}], fallback: [${invisFbCols.join(', ')}]`,
  );
}

const circuits = ONLY_SET ? CIRCUITS.filter(c => ONLY_SET.has(c.id)) : CIRCUITS;

const summary = [];
const totals = {
  missClusters: 0,
  kitMiss: 0,
  invisSolids: 0,
  pitBlock: 0,
  sausageMis: 0,
  backProtr: 0,
  missPlanters: 0,
  plantersNear: 0,
  treesInWall: 0,
  floodInWall: 0,
  missPieces: 0,
  tunnelGap: 0,
};

for (const circ of circuits) {
  const t0 = performance.now();
  const world = createWorld({ circuitId: circ.id, mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  const scene = new THREE.Scene();
  const track = await buildTrack(world.track.circuit, { quality: 'high', renderer: null, place: true });
  scene.add(track.group);
  const scn = track.scenery || {};
  const sky = {
    preset: scn.night ? 'night' : scn.dusk ? 'dusk' : 'partly_cloudy',
    nightFactor: scn.night ? 1 : 0,
    dusk: !!scn.dusk,
  };
  const props = await createProps({ renderer: null, scene, track, quality: 'high', sky, world });
  const nature = await createNature({ renderer: null, scene, track, quality: 'high', sky, world });
  const existingTags = new Set(world.solids.list().map(s => s.tag));
  const fb = buildSceneryFallbackSolids(scn, world.path, existingTags);
  if (fb.length) world.solids.add(fb, { tag: 'scenery_fallback' });

  const allSolids = world.solids.list();
  const env = buildTrackEnvelope(world.path, scn);
  const solidHash = buildSolidHash(allSolids);
  const visHash = createVisiblePointHash(2.0);
  const visSausagePts = createVisiblePointHash(2.0);
  const missingClusters = new Map();

  const recordMissing = (tagName, x, y, z, q, ns) => {
    const cx = Math.floor(x / 3.0), cz = Math.floor(z / 3.0);
    const ck = `${tagName}|${cx},${cz}`;
    const prev = missingClusters.get(ck);
    if (!prev || q.insideReach > prev.insideReach) {
      missingClusters.set(ck, {
        mesh: tagName,
        count: (prev ? prev.count : 0) + 1,
        s: Math.round(q.s),
        d: +q.d.toFixed(2),
        wallLim: +q.wallLim.toFixed(2),
        reachLim: +q.reachLim.toFixed(2),
        insideReach: +q.insideReach.toFixed(2),
        yRel: +q.yRel.toFixed(2),
        x: +x.toFixed(1), y: +y.toFixed(1), z: +z.toFixed(1),
        nearestDist: +ns.dist.toFixed(2),
        nearestId: ns.solid ? `${ns.solid.tag}:${ns.solid.id || ns.solid.kind}` : 'none',
        openPit: q.openPit,
      });
    } else {
      prev.count++;
    }
  };

  // 1. Walk visible `track.group` meshes
  track.group.updateMatrixWorld(true);
  track.group.traverse(obj => {
    if (!obj.isMesh) return;
    let vis = true;
    for (let p = obj; p; p = p.parent) if (!p.visible) { vis = false; break; }
    if (!vis) return;
    const mName = obj.name || '(unnamed)';

    if (mName === 'kerb') {
      sampleMeshTriangles(obj, (x, y, z) => {
        const q = env.queryPoint(x, y, z);
        if (q && q.yRel > 0.042 && q.yRel < 0.25 && Math.abs(q.d) > q.halfW + 0.3) {
          visSausagePts.add(x, y, z, 'sausage');
        }
      });
      return;
    }

    if (NON_SOLID_MESH_NAMES.has(mName)) return;
    const isEmis = (mName === 'emis');
    const parentName = obj.parent && obj.parent.name ? obj.parent.name : '';
    const tagName = parentName && parentName !== `track:${circ.id}` ? `${parentName}/${mName}` : mName;

    sampleMeshTriangles(obj, (x, y, z) => {
      const q = env.queryPoint(x, y, z);
      if (!q) return;
      if (mName === 'prop' && q.yRel >= 0.025 && q.yRel <= 0.22 && Math.abs(q.d) > q.halfW + 0.3) {
        visSausagePts.add(x, y, z, 'sausage');
      }
      if (q.yRel >= -0.3 && q.yRel <= 4.5 && q.insideReach > -8.0) {
        visHash.add(x, y, z, tagName);
      }
      if (isEmis) return;
      if (q.yRel < 0.16 || q.yRel > 2.10) return;
      if (q.insideReach < 0.15) return;
      const ns = solidHash.nearestSolid(x, y, z);
      if (ns.dist > 0.45) recordMissing(tagName, x, y, z, q, ns);
    });
  });

  // 2. Procedural `props` instances + check visible geometry inside reachable area against solidHash
  const layout = scn.propLayout || {};
  const missingPieces = new Set();
  const kitMissing = new Map();
  const instances = layout.instances || [];
  const auditKitSample = (pieceLabel, isCrowd, isGarage, addToVisHash) => (x, y, z, localX, localY, localZ) => {
    const q = env.queryPoint(x, y, z);
    if (!q) return;
    if (addToVisHash && q.yRel >= -0.5 && q.yRel <= 5.0 && q.insideReach > -8.0) {
      visHash.add(x, y, z, `kit:${pieceLabel}`);
    }
    if (isCrowd) return;
    // Only exempt actual concrete floor/apron/pads, actual drivable car-bay floor mats, and actual
    // ceiling-hung wheel-gun drops on pit_garage_bay (never a general height exemption).
    if (isGarage && isPitGarageExemptSample(localX, localY, localZ)) return;
    if (q.yRel >= 0.20 && q.yRel <= 2.05 && q.insideReach > 0.25) {
      const ns = solidHash.nearestSolid(x, y, z);
      if (ns.dist > 0.55) {
        const ck = `${pieceLabel}|${Math.floor(x / 3)},${Math.floor(z / 3)}`;
        if (!kitMissing.has(ck)) {
          kitMissing.set(ck, {
            piece: pieceLabel, s: Math.round(q.s), d: +q.d.toFixed(2),
            wallLim: +q.wallLim.toFixed(2), insideReach: +q.insideReach.toFixed(2),
            yRel: +q.yRel.toFixed(2),
            localX: +localX.toFixed(2), localY: +localY.toFixed(2), localZ: +localZ.toFixed(2),
            nearestDist: +ns.dist.toFixed(2),
            nearestId: ns.solid ? `${ns.solid.tag}:${ns.solid.id || ns.solid.kind}` : 'none',
          });
        }
      }
    }
  };
  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    if (!inst || !inst.piece) continue;
    if (!(inst.piece in PIECE_COLLIDERS)) missingPieces.add(inst.piece);
    const pSpec = kit.pieces[inst.piece];
    if (pSpec && inst.matrix) {
      const isCrowd = inst.piece === 'crowd_block_a' || inst.piece === 'crowd_block_b';
      const isGarage = inst.piece === 'pit_garage_bay';
      const isEndBay = inst.piece === 'pit_end_bay';
      const glbPrims = !FORCE_FALLBACK
        ? (isGarage ? garageGlbLod0Prims : (isEndBay ? garageGlbEndPrims : null))
        : null;
      if (glbPrims) {
        // Production path: audit real GLB geometry (and populate visHash from it),
        // then also audit the procedural fallback LOD0 so fallback stays collider-covered.
        sampleKitPrims(glbPrims, inst.matrix, auditKitSample(inst.piece, false, isGarage, true));
        sampleKitInstance(pSpec, inst.matrix, auditKitSample(`${inst.piece}:fallback`, false, isGarage, false), true);
      } else {
        sampleKitInstance(pSpec, inst.matrix, auditKitSample(inst.piece, isCrowd, isGarage, true), isGarage || isEndBay);
      }
    }
  }

  // Barrier runs
  const visBarrierHash = createVisiblePointHash(2.0);
  const barrierRuns = layout.barriers || [];
  for (let r = 0; r < barrierRuns.length; r++) {
    const run = barrierRuns[r];
    const pts = run && run.pts;
    const nPts = pts ? (pts.length >> 2) : 0;
    for (let k = 0; k < nPts - 1; k++) {
      const i0 = k << 2, i1 = (k + 1) << 2;
      const x0 = pts[i0], y0 = pts[i0 + 1], z0 = pts[i0 + 2];
      const x1 = pts[i1], y1 = pts[i1 + 1], z1 = pts[i1 + 2];
      const len = Math.hypot(x1 - x0, z1 - z0);
      const steps = Math.max(1, Math.ceil(len / 1.0));
      for (let st = 0; st <= steps; st++) {
        const f = st / steps;
        const px = x0 + (x1 - x0) * f;
        const py = y0 + (y1 - y0) * f + 0.5;
        const pz = z0 + (z1 - z0) * f;
        visHash.add(px, py, pz, `barrier:${run.piece}`);
        visBarrierHash.add(px, py, pz, run.piece);
      }
    }
  }

  // Active floodlights (night/dusk circuits) from sLayout.floodlights
  const floodActive = !!(scn.night || scn.dusk);
  const sFloods = (layout.structures && layout.structures.floodlights) || [];
  let floodInWall = 0;
  const floodInWallList = [];
  if (floodActive) {
    for (let i = 0; i < sFloods.length; i++) {
      const fl = sFloods[i];
      if (!fl || fl.roofMount) continue;
      if (fl.x != null && fl.z != null) {
        for (let yy = 0.0; yy <= 5.0; yy += 1.0) visHash.add(fl.x, (fl.y || 0) + yy, fl.z, 'floodlight_mast');
        const q = env.queryPoint(fl.x, (fl.y || 0) + 1.0, fl.z);
        if (q && q.insideReach > 0.25) {
          floodInWall++;
          floodInWallList.push({ s: Math.round(q.s), d: +q.d.toFixed(2), wallLim: +q.wallLim.toFixed(2), inside: +q.insideReach.toFixed(2) });
        }
      }
    }
  }

  // 3. Nature trees + extraBushes (incl. bush_planter_bed & hedge_clipped)
  const trees = nature.getTreePlacements ? nature.getTreePlacements() : [];
  let treesInsideWall = 0;
  const treesInsideList = [];
  for (let i = 0; i < trees.length; i++) {
    const tr = trees[i];
    visHash.add(tr.x, tr.y + 1.0, tr.z, `tree:${tr.sp}`);
    const q = env.queryPoint(tr.x, tr.y + 1.0, tr.z);
    if (q && q.insideReach > 0.35) {
      treesInsideWall++;
      const ns = solidHash.nearestSolid(tr.x, tr.y + 1.0, tr.z);
      treesInsideList.push({ sp: tr.sp, s: Math.round(q.s), d: +q.d.toFixed(1), wallLim: +q.wallLim.toFixed(1), hasCol: ns.dist < 0.8 });
    }
  }

  const vegData = track.group.userData && track.group.userData.vegetation;
  const extraBushes = (vegData && vegData.extraBushes) || [];
  let missingPlanters = 0;
  let plantersReachable = 0;
  const planterSample = [];
  for (let i = 0; i < extraBushes.length; i++) {
    const eb = extraBushes[i];
    if (eb.sp === 'hedge_clipped' || eb.sp === 'bush_planter_bed') {
      visHash.add(eb.x, (eb.y || 0) + 0.5, eb.z, `bush:${eb.sp}`);
    }
    if (eb.sp === 'bush_planter_bed') {
      const q = env.queryPoint(eb.x, (eb.y || 0) + 0.35, eb.z);
      const ns = solidHash.nearestSolid(eb.x, (eb.y || 0) + 0.35, eb.z);
      if (ns.dist > 0.5) {
        missingPlanters++;
        if (q && q.insideReach > -2.5) {
          plantersReachable++;
          if (planterSample.length < 4) {
            planterSample.push({ s: Math.round(q.s), d: +q.d.toFixed(1), wallLim: +q.wallLim.toFixed(1), inside: +q.insideReach.toFixed(1), dist: eb.dist });
          }
        }
      }
    }
  }

  // 4. Part 1B: Invisible Walls / Phantom Colliders check
  const invisibleSolids = [];
  const pitWallBlockers = [];
  const sausageMismatch = [];
  const backingProtrusions = [];

  for (let i = 0; i < allSolids.length; i++) {
    const s = allSolids[i];
    if (!s || s.kind === 'terrain' || s.kind === 'kerb') continue;

    if (s.shape === 'trimesh' && (s.id?.startsWith('wall_L_ribbon') || s.id?.startsWith('wall_R_ribbon') || s.tag === 'track-pit-front')) {
      const P = s.positions;
      const nVerts = P.length / 3;
      for (let v = 0; v < nVerts; v += 2) {
        const vx = P[v * 3], vy = P[v * 3 + 1] + 2.5, vz = P[v * 3 + 2];
        const q = env.queryPoint(vx, vy, vz);
        if (!q) continue;
        const bd = visBarrierHash.nearestDist(vx, vy, vz, 2, 2.5);
        const vd = visHash.nearestDist(vx, vy, vz, 2, 2.5);
        if (bd > 1.8 && vd > 1.8) {
          pitWallBlockers.push({ id: s.id, s: Math.round(q.s), d: +q.d.toFixed(1), openPit: q.openPit, bd: +bd.toFixed(1) });
        }
      }
      continue;
    }
    if (s.shape === 'trimesh') continue;

    if (s.kind === 'sausage_kerb') {
      const vd = visSausagePts.nearestDist(s.pos[0], s.pos[1] + 0.04, s.pos[2], 2, 0.5);
      if (vd > 1.6) {
        const q = env.queryPoint(s.pos[0], s.pos[1], s.pos[2]);
        sausageMismatch.push({ id: s.id, s: q ? Math.round(q.s) : -1, d: q ? +q.d.toFixed(1) : 0, visDist: +vd.toFixed(1) });
      }
      continue;
    }

    const halfY = s.shape === 'box' ? s.half[1] : (s.h * 0.5);
    const qCenter = env.queryPoint(s.pos[0], s.pos[1], s.pos[2]);
    if (!qCenter) continue;
    const yMinRel = (s.pos[1] - halfY) - qCenter.yRoad;
    const yMaxRel = (s.pos[1] + halfY) - qCenter.yRoad;
    if (yMinRel > 2.25 || yMaxRel < 0.10) continue;

    const horizExt = s.shape === 'box' ? Math.hypot(s.half[0], s.half[2]) : (s.r || 0.3);
    if (qCenter.insideReach + horizExt < -0.25) continue;

    if (s.tag === 'track' && (s.id?.startsWith('wall_L_') || s.id?.startsWith('wall_R_'))) {
      const corners = [
        [-s.half[0], 0, -s.half[2]], [s.half[0], 0, -s.half[2]],
        [-s.half[0], 0,  s.half[2]], [s.half[0], 0,  s.half[2]],
        [0, 0, 0],
      ];
      let blockedOpenPit = false;
      let maxProtrude = 0;
      for (const [lx, ly, lz] of corners) {
        const [rx, _ry, rz] = rotateVec(s.quat[0], s.quat[1], s.quat[2], s.quat[3], lx, ly, lz);
        const wx = s.pos[0] + rx, wy = qCenter.yRoad + 0.6, wz = s.pos[2] + rz;
        const qc = env.queryPoint(wx, wy, wz);
        if (!qc) continue;
        if (qc.openPit && qc.insideWall > -0.6 && visBarrierHash.nearestDist(wx, wy, wz, 2, 2.5) > 1.8) {
          blockedOpenPit = true;
        }
        if (!qc.openPit && qc.insideWall > 0.35) {
          maxProtrude = Math.max(maxProtrude, qc.insideWall);
        }
      }
      if (blockedOpenPit) {
        pitWallBlockers.push({ id: s.id, s: Math.round(qCenter.s), d: +qCenter.d.toFixed(1), openPit: true, box: true });
      }
      if (maxProtrude > 0.35) {
        backingProtrusions.push({ id: s.id, s: Math.round(qCenter.s), protrude: +maxProtrude.toFixed(2) });
      }
      continue;
    }

    if (s.tag === 'track' && s.id?.startsWith('pitwall')) continue;

    // Daytime floodlight collider leak check
    if (s.tag === 'props-floodlights' && !floodActive) {
      invisibleSolids.push({ tag: s.tag, id: s.id, kind: s.kind, reason: 'daytime_floodlight' });
      continue;
    }

    const checkY = qCenter.yRoad + Math.max(0.25, Math.min(1.5, 0.5 * (Math.max(0, yMinRel) + Math.min(2.0, yMaxRel))));
    let minVisDist = visHash.nearestDist(s.pos[0], checkY, s.pos[2], 2, 2.2);
    if (s.shape === 'box' && minVisDist > 0.9) {
      const probes = [[s.half[0], 0, 0], [-s.half[0], 0, 0], [0, 0, s.half[2]], [0, 0, -s.half[2]]];
      for (const [lx, ly, lz] of probes) {
        const [rx, _ry, rz] = rotateVec(s.quat[0], s.quat[1], s.quat[2], s.quat[3], lx, ly, lz);
        const d = visHash.nearestDist(s.pos[0] + rx, checkY, s.pos[2] + rz, 2, 2.2);
        if (d < minVisDist) minVisDist = d;
      }
    }
    if (minVisDist > 1.35) {
      invisibleSolids.push({
        tag: s.tag, id: s.id || s.kind, kind: s.kind,
        s: Math.round(qCenter.s), d: +qCenter.d.toFixed(1),
        wallLim: +qCenter.wallLim.toFixed(1), insideReach: +qCenter.insideReach.toFixed(1),
        visDist: minVisDist > 100 ? 'INF' : +minVisDist.toFixed(1),
      });
    }
  }

  const missByMesh = {};
  for (const c of missingClusters.values()) missByMesh[c.mesh] = (missByMesh[c.mesh] || 0) + 1;
  const kitByPiece = {};
  for (const c of kitMissing.values()) kitByPiece[c.piece] = (kitByPiece[c.piece] || 0) + 1;

  const tunnelCount = Array.isArray(scn.tunnels) ? scn.tunnels.length : 0;
  const tunnelRoofSolids = allSolids.filter(s => s.id && s.id.startsWith('tunnel_roof_')).length;

  const row = {
    id: circ.id,
    night: scn.night ? 'N' : scn.dusk ? 'D' : '.',
    solids: allSolids.length,
    missClusters: missingClusters.size,
    kitMiss: kitMissing.size,
    invisSolids: invisibleSolids.length,
    pitBlock: pitWallBlockers.length,
    sausageMis: sausageMismatch.length,
    backProtr: backingProtrusions.length,
    missPlanters: missingPlanters,
    plantersNear: plantersReachable,
    treesInWall: treesInsideWall,
    floodInWall,
    missPieces: missingPieces.size,
    tunnelGap: tunnelCount > 0 && tunnelRoofSolids === 0 ? tunnelCount : 0,
    ms: Math.round(performance.now() - t0),
  };
  summary.push(row);
  for (const k of Object.keys(totals)) totals[k] += row[k];

  const notes = [
    ...Object.entries(missByMesh).map(([k, v]) => `${k}:${v}`),
    ...Object.entries(kitByPiece).map(([k, v]) => `kit/${k}:${v}`),
  ].join(' ');

  console.log(
    `${row.id.padEnd(14)} ${row.night} sol=${String(row.solids).padStart(5)} ` +
    `miss=${String(row.missClusters).padStart(2)} kitM=${String(row.kitMiss).padStart(2)} inv=${String(row.invisSolids).padStart(2)} ` +
    `pitBlk=${String(row.pitBlock).padStart(2)} saus=${String(row.sausageMis).padStart(2)} ` +
    `protr=${String(row.backProtr).padStart(2)} plnt=${String(row.missPlanters).padStart(3)}(${row.plantersNear}) ` +
    `trIn=${row.treesInWall} flIn=${row.floodInWall} tun=${row.tunnelGap} ` +
    `(${row.ms}ms) ${notes ? '[' + notes + ']' : ''}`
  );
  if (VERBOSE) {
    if (missingClusters.size) console.log('   MISSING:', JSON.stringify([...missingClusters.values()].slice(0, 6)));
    if (kitMissing.size) console.log('   KIT_MISS:', JSON.stringify([...kitMissing.values()].slice(0, 6)));
    if (invisibleSolids.length) console.log('   INVISIBLE:', JSON.stringify(invisibleSolids.slice(0, 6)));
    if (pitWallBlockers.length) console.log('   PIT_BLK:', JSON.stringify(pitWallBlockers.slice(0, 6)));
    if (backingProtrusions.length) console.log('   PROTRUDE:', JSON.stringify(backingProtrusions.slice(0, 6)));
    if (planterSample.length) console.log('   PLANTERS:', JSON.stringify(planterSample));
    if (treesInsideList.length) console.log('   TREES_IN:', JSON.stringify(treesInsideList.slice(0, 8)));
    if (floodInWallList.length) console.log('   FLOOD_IN:', JSON.stringify(floodInWallList.slice(0, 4)));
  }

  if (nature && nature.dispose) nature.dispose();
  if (props && props.dispose) props.dispose();
  track.dispose();
  world.dispose();
}

console.log('\n=== TOTALS ACROSS ' + summary.length + ' CIRCUITS ===');
console.log(totals);
if (
  !REPORT_ONLY &&
  (totals.missClusters > 0 || totals.kitMiss > 0 || totals.invisSolids > 0 ||
   totals.pitBlock > 0 || totals.sausageMis > 0 || totals.backProtr > 0 ||
   totals.missPlanters > 0 || totals.missPieces > 0 || totals.tunnelGap > 0)
) {
  process.exitCode = 1;
}
