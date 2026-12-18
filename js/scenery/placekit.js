// Place kit: what a place module (js/scenery/places/<id>.js) builds with. Everything static is merged into a few
// batches that use the circuit's existing materials, so a landmark looks like it belongs to the rest of the scenery
// and costs a handful of draw calls. Documented in docs/PLACES.md. Owner: f1_graphics_engineer.
import * as THREE from 'three';
import { Batch, addBox, mulberry } from './batch.js';
import { addWatercraft, clearBerth, fitsWater } from './watercraft.js';
import { STYLE } from './facades.js';
import { facadeRange, measureWalls } from './elevation.js';
import { addWallBand, streetFront } from './frontages.js';
import { ASHLAR_SPAN, ashlarMaps, canvas, toTex } from './textures.js';
import { POPIN_AUDIT_ON, logPopinEvent } from '../drive/perf/popin-hook.js';

const TAU = Math.PI * 2;
const _c = new THREE.Color();

// ------------------------------------------------------------------------------------------------ reservations
// Footprints claimed by a place. The generic scenery (stands, city blocks, landmarks, trees, boards) stays out.
export function createReserve(path) {
  const CG = 64, cell = new Map(), circles = []; let maxR = 0;
  const occ = [new Uint8Array(path.n), new Uint8Array(path.n)];       // per centreline point and side: 4 = keep clear
  const add = (x, z, r) => {
    const b = { x, z, r }; circles.push(b); if (r > maxR) maxR = r;
    const k = Math.floor(x / CG) + '|' + Math.floor(z / CG); let a = cell.get(k); if (!a) cell.set(k, a = []); a.push(b);
  };
  const hit = (x, z, r = 0) => {
    if (!circles.length) return false;
    const cx = Math.floor(x / CG), cz = Math.floor(z / CG), R = Math.ceil((r + maxR) / CG);
    for (let i = cx - R; i <= cx + R; i++) for (let j = cz - R; j <= cz + R; j++) {
      const a = cell.get(i + '|' + j); if (!a) continue;
      for (const b of a) { const d = r + b.r; if ((b.x - x) * (b.x - x) + (b.z - z) * (b.z - z) < d * d) return true; }
    }
    return false;
  };
  // rectangle w (across heading) by d (along heading): covered with circles
  const addRect = (x, z, w, d, rot = 0, pad = 0) => {
    const sn = Math.sin(rot), cs = Math.cos(rot);
    const cell = Math.max(12, Math.min(24, Math.min(w, d)));
    const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
    const sx = w / nx, sz = d / nz, r = 0.5 * Math.hypot(sx, sz) + pad;
    for (let ix = 0; ix < nx; ix++) {
      const lx = ((ix + 0.5) / nx - 0.5) * w;
      for (let iz = 0; iz < nz; iz++) {
        const lz = ((iz + 0.5) / nz - 0.5) * d;
        add(x + lx * cs + lz * sn, z - lx * sn + lz * cs, r);
      }
    }
  };
  const addPoly = (pts, pad = 0) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    const step = Math.max(8, Math.min(40, Math.max(x1 - x0, z1 - z0) / 14));
    for (let z = z0 + step / 2; z < z1; z += step) for (let x = x0 + step / 2; x < x1; x += step) if (inPoly(pts, x, z)) add(x, z, step * 0.75 + pad);
    for (const p of pts) add(p[0], p[1], step * 0.5 + pad);
  };
  const trackside = (from, to, side = 'both', v = 4) => {
    const L = path.length, span = ((to - from) % L + L) % L || L, c = Math.ceil(span / path.ds);
    for (let q = 0; q <= c; q++) {
      let i = Math.round(path.wrap(from + q * path.ds) / path.ds); if (i >= path.n) i -= path.n;
      if (side !== 'R') occ[0][i] = v; if (side !== 'L') occ[1][i] = v;
    }
  };
  return { circles, occ, add, addRect, addPoly, hit, trackside };
}

export function inPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const zi = pts[i][1], zj = pts[j][1];
    if ((zi > z) !== (zj > z) && x < (pts[j][0] - pts[i][0]) * (z - zi) / (zj - zi) + pts[i][0]) inside = !inside;
  }
  return inside;
}

// ------------------------------------------------------------------------------------------------ the kit
// host: { circuit, path, scn, terrain, quality, specs /* batch specs of track.js */, atlas /* sign atlas */, reserve, env }
export function createKit(host) {
  const { path, scn, terrain, quality, atlas, reserve } = host;
  const group = new THREE.Group(); group.name = 'place:' + host.circuit.id;
  // Draw calls = materials used x grid cells touched, so the far batch uses big cells (a city is a few cells, and on the
  // phone tier one cell per material). kit.setChunk() changes it before anything is built.
  const q0 = (lo, med, hi) => quality === 'low' ? lo : quality === 'med' ? med : hi;
  const far = new Batch(q0(1e6, 2400, 1600)), near = new Batch(q0(640, 480, 320));
  for (const b of [far, near]) Object.assign(b.specs, host.specs || {});
  // the world origin sits in the middle of a far cell (circuits are centred near it), not on a corner where it would split everything four ways
  { const get = far.get.bind(far); far.get = (key, x, z) => get(key, x + far.chunk / 2, z + far.chunk / 2); }
  const t = {}, pr = {}, own = [], dyn = [], objects = [], warnings = [], styles = new Set();
  const rng = mulberry(scn.seed * 13 + 101);
  const night = !!scn.night, NIGHT_DIM = 0.34;
  const stats = { calls: 0, tris: 0, objects: 0, trees: 0, stands: 0, lights: 0, labels: 0, reserved: 0, warnings };
  const MAT = { solid: 'prop', prop: 'prop', metal: 'pk_metal', glass: 'pk_glass', emis: 'emis', light: 'emis', decal: 'paint', paint: 'paint' };
  const q3 = (lo, med, hi) => quality === 'low' ? lo : quality === 'med' ? med : hi;
  const warn = m => { if (warnings.length < 40) warnings.push(m); };

  // colour: '#rrggbb', 0xrrggbb or [r, g, b] (linear). At night everything is dimmed unless lit (floodlit, 0..1) or emissive.
  const rgb = (c, o) => {
    let v;
    if (Array.isArray(c)) v = [c[0], c[1], c[2]]; else { _c.set(c === undefined ? '#c9c9c6' : c); v = [_c.r, _c.g, _c.b]; }
    const k = o && o.mat && (o.mat === 'emis' || o.mat === 'light') ? 1 : night ? NIGHT_DIM + (1 - NIGHT_DIM) * (o && o.lit === true ? 1 : (o && +o.lit) || 0) : 1;
    return k === 1 ? v : [v[0] * k, v[1] * k, v[2] * k];
  };
  const shadeC = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const buf = (o, x, z, key) => (o && o.near ? near : far).get(key || MAT[(o && o.mat) || 'solid'] || 'prop', x, z);
  // The fortress occupies a single static batch, not one draw per wall or tower.
  let stone = null;
  const masonry = () => stone ||= far.define('pk_ashlar', { color: true, uv: true }).get('pk_ashlar', 0, 0);
  // Exact distance from (x, z) to the nearest track wall (negative inside the corridor, 9999 when no track within 120 m).
  // Not terrain.sample().dist: that is the minimum over a terrain cell, and cells are 64 m wide away from the track
  // (more of them on the phone tier), so it called clear ground "at the wall" and hid landmarks on low.
  const gap = (() => {
    const HC = 40, R = 3, n = path.n, ds = path.ds, hash = new Map(), tx = new Float64Array(n), tz = new Float64Array(n), WL = path.lay.wall[0], WR = path.lay.wall[1];
    for (let i = 0; i < n; i++) {
      tx[i] = Math.sin(path.hh[i]); tz[i] = Math.cos(path.hh[i]);
      const key = Math.floor(path.px[i] / HC) * 100003 + Math.floor(path.pz[i] / HC); let a = hash.get(key); if (!a) hash.set(key, a = []); a.push(i);
    }
    return (x, z) => {
      let dmin = 9999; const cx = Math.floor(x / HC), cz = Math.floor(z / HC);
      for (let ix = cx - R; ix <= cx + R; ix++) for (let iz = cz - R; iz <= cz + R; iz++) {
        const a = hash.get(ix * 100003 + iz); if (!a) continue;
        for (let q = 0; q < a.length; q++) {
          const j = a[q], ex = x - path.px[j], ez = z - path.pz[j], al = ex * tx[j] + ez * tz[j], lat = ex * tz[j] - ez * tx[j], abl = lat < 0 ? -lat : lat;
          if ((al < 0 ? -al : al) > ds * 0.8 + abl * 0.14) continue;
          const del = abl - (lat > 0 ? WL[j] : WR[j]); if (del < dmin) dmin = del;
        }
      }
      return dmin;
    };
  })();
  // Share this wall-distance index with street frontage placement. Using
  // terrain-cell minima there loses a whole block on the low geometry tier.
  if (reserve) reserve.trackGap = gap;
  const groundY = (x, z) => terrain.sample(x, z, t).y;
  // lowest and highest ground under a rectangle (centre, corners, edge midpoints)
  const groundRange = (x, z, w, d, rot = 0) => {
    const sn = Math.sin(rot), cs = Math.cos(rot); let lo = Infinity, hi = -Infinity;
    for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const lx = a * w / 2, lz = b * d / 2, y = groundY(x + lx * cs + lz * sn, z - lx * sn + lz * cs);
      if (y < lo) lo = y; if (y > hi) hi = y;
    }
    return { lo, hi };
  };
  const clearOfTrack = (x, z, radius = 0, margin = 2) => {
    if (gap(x, z) < radius * 0.5 + margin) return false;
    if (radius > 0) for (let a = 0; a < 8; a++) if (gap(x + Math.cos(a * 0.7854) * radius, z + Math.sin(a * 0.7854) * radius) < margin) return false;
    return true;
  };
  const checkRect = (what, o, x, z, w, d, rot = 0) => {
    if (o.overTrack) return;
    const sn = Math.sin(rot), cs = Math.cos(rot);
    for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const lx = a * w / 2, lz = b * d / 2;
      if (gap(x + lx * cs + lz * sn, z - lx * sn + lz * cs) < 0.5) { warn(`${what} at ${x.toFixed(0)},${z.toFixed(0)} reaches inside the track walls`); return; }
    }
  };
  const local = (x, y, z, rot) => { const sn = Math.sin(rot), cs = Math.cos(rot); return (lx, ly, lz) => [x + lx * cs + lz * sn, y + ly, z - lx * sn + lz * cs]; };
  const dirOf = rot => { const sn = Math.sin(rot), cs = Math.cos(rot); return (lx, ly, lz) => { const l = Math.hypot(lx, ly, lz) || 1; return [(lx * cs + lz * sn) / l, ly / l, (-lx * sn + lz * cs) / l]; }; };
  // quad from four world points with one normal; winding is fixed by Buf.quad
  const quadW = (b, p, n, c, uv) => {
    const u = uv || [0, 0, 1, 1], id = [b.v(p[0][0], p[0][1], p[0][2], n[0], n[1], n[2], u[0], u[1], c[0], c[1], c[2]), b.v(p[1][0], p[1][1], p[1][2], n[0], n[1], n[2], u[2], u[1], c[0], c[1], c[2]),
      b.v(p[2][0], p[2][1], p[2][2], n[0], n[1], n[2], u[2], u[3], c[0], c[1], c[2]), b.v(p[3][0], p[3][1], p[3][2], n[0], n[1], n[2], u[0], u[3], c[0], c[1], c[2])];
    b.quad(id[0], id[1], id[2], id[3]);
  };
  const triW = (b, p, n, c) => {
    const id = p.map(q => b.v(q[0], q[1], q[2], n[0], n[1], n[2], 0, 0, c[0], c[1], c[2]));
    const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2], vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
    const s = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2];
    if (s >= 0) b.tri(id[0], id[1], id[2]); else b.tri(id[0], id[2], id[1]);
  };
  const faceN = (p0, p1, p2) => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(n[0], n[1], n[2]) || 1; return [n[0] / l, n[1] / l, n[2] / l];
  };
  const P3 = p => p.length === 3 ? p : [p[0], groundY(p[0], p[1]), p[1]];

  const kit = {
    THREE, group, rng, quality, night, q: q3, stats,
    staticTriangles() {
      let n = 0;
      for (const b of [far,near]) for (const bucket of b.buckets.values()) n += bucket.idx.length;
      return n / 3;
    },
    color: (c, o) => rgb(c, o),
    groundY, groundRange, clearOfTrack, trackGap: gap,

    // ------------------------------------------------------------------ reservations
    // keep the generic scenery (stands, city blocks, generic landmarks, trees) off this ground
    reserve(o) { if (o.points) reserve.addPoly(o.points, o.pad || 0); else if (o.w) reserve.addRect(o.x, o.z, o.w, o.d || o.w, o.rot || 0, o.pad || 0); else reserve.add(o.x, o.z, o.r || 10); stats.reserved++; },
    // keep generic trackside objects (stands, boards, marshal posts, street-front buildings) away from the walls between two track distances
    reserveTrackside({ from, to, side = 'both' }) { reserve.trackside(from, to, side); stats.reserved++; },

    // ------------------------------------------------------------------ primitives
    // box: w across, d along the heading `rot`, h high. y = base height (default: lowest ground under it). The box is
    // sunk `sink` metres so it never floats on a slope.
    box(o) {
      const w = o.w, d = o.d === undefined ? o.w : o.d, rot = o.rot || 0;
      const y = o.y !== undefined ? o.y : groundRange(o.x, o.z, w, d, rot).lo, sink = o.y !== undefined ? (o.sink || 0) : (o.sink === undefined ? 2 : o.sink);
      if (o.y === undefined) checkRect('box', o, o.x, o.z, w, d, rot);
      const c = rgb(o.color, o), opt = { color: c, skip: o.bottom ? [] : [3] };
      if (o.topColor) opt.faceColor = { 2: rgb(o.topColor, o) };
      const tiled = o.mat === 'ashlar';
      if (tiled) {
        const sn = Math.sin(rot), cs = Math.cos(rot), t = 1 / ASHLAR_SPAN;
        const u = (o.x * cs - o.z * sn) * t, v = (o.z * cs + o.x * sn) * t;
        const y0 = (y - sink) * t, y1 = (y + o.h) * t, dx = w * t / 2, dz = d * t / 2;
        opt.faceUV = {
          0: [v - dz, y0, v + dz, y1], 1: [v + dz, y0, v - dz, y1],
          4: [u + dx, y0, u - dx, y1], 5: [u - dx, y0, u + dx, y1],
          2: [u - dx, v - dz, u + dx, v + dz],
        };
      }
      addBox(tiled ? masonry() : buf(o, o.x, o.z), o.x, y + (o.h - sink) / 2, o.z, w / 2, (o.h + sink) / 2, d / 2, rot, opt);
      if (o.reserve !== false && !o.near && !o.overTrack && (o.y === undefined || o.reserve === true)) reserve.addRect(o.x, o.z, w, d, rot, 1);
      if (o.h >= 2.2 && Math.max(w, d) >= 3.0 && Math.min(w, d) >= 0.9 && (!o.near || (o.h >= 3.0 && w >= 2.5 && d >= 1.5))) {
        (scn.placeBuildings || (scn.placeBuildings = [])).push({ x: o.x, z: o.z, y0: y - sink, y1: y + o.h, hx: w * 0.5, hz: d * 0.5, rot });
      }
      return { y, top: y + o.h };
    },
    // beam between two points (thin oriented box), for masts, braces, cables, railings
    beam(o) {
      const a = P3(o.from), b = P3(o.to), dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz); if (L < 1e-4) return;
      const th = (o.thick || 0.3) / 2, tw = (o.width || o.thick || 0.3) / 2, c = rgb(o.color, o), bb = buf(o, a[0], a[2]);
      const ax = [dx / L, dy / L, dz / L];
      let ux = [0, 1, 0]; if (Math.abs(ax[1]) > 0.9) ux = [1, 0, 0];
      let s = [ax[1] * ux[2] - ax[2] * ux[1], ax[2] * ux[0] - ax[0] * ux[2], ax[0] * ux[1] - ax[1] * ux[0]]; const sl = Math.hypot(s[0], s[1], s[2]); s = [s[0] / sl, s[1] / sl, s[2] / sl];
      const u = [s[1] * ax[2] - s[2] * ax[1], s[2] * ax[0] - s[0] * ax[2], s[0] * ax[1] - s[1] * ax[0]];
      const pt = (e, i, j) => [e[0] + s[0] * i * tw + u[0] * j * th, e[1] + s[1] * i * tw + u[1] * j * th, e[2] + s[2] * i * tw + u[2] * j * th];
      for (const [n, i0, j0, i1, j1] of [[s, 1, -1, 1, 1], [[-s[0], -s[1], -s[2]], -1, 1, -1, -1], [u, 1, 1, -1, 1], [[-u[0], -u[1], -u[2]], -1, -1, 1, -1]])
        quadW(bb, [pt(a, i0, j0), pt(b, i0, j0), pt(b, i1, j1), pt(a, i1, j1)], n, c);
      if (o.caps) { quadW(bb, [pt(a, -1, -1), pt(a, 1, -1), pt(a, 1, 1), pt(a, -1, 1)], [-ax[0], -ax[1], -ax[2]], c); quadW(bb, [pt(b, -1, -1), pt(b, 1, -1), pt(b, 1, 1), pt(b, -1, 1)], ax, c); }
    },
    // lattice girder between two points: four chords and zigzag bracing
    truss(o) {
      const a = P3(o.from), b = P3(o.to), sz = (o.size || 1.2) / 2, th = o.thick || Math.max(0.08, sz * 0.16), L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const dx = (b[0] - a[0]) / L, dz = (b[2] - a[2]) / L, hl = Math.hypot(dx, dz) || 1, px = -dz / hl, pz = dx / hl;       // horizontal side vector
      const off = (p, i, j) => [p[0] + px * i * sz, p[1] + j * sz, p[2] + pz * i * sz], oo = { ...o, thick: th, width: th };
      for (const [i, j] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) kit.beam({ ...oo, from: off(a, i, j), to: off(b, i, j) });
      const n = Math.max(2, Math.round(L / (sz * 2.4))), at = f => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
      if (quality !== 'low') for (let k = 0; k < n; k++) for (const i of [1, -1]) kit.beam({ ...oo, thick: th * 0.7, width: th * 0.7, from: off(at(k / n), i, k % 2 ? 1 : -1), to: off(at((k + 1) / n), i, k % 2 ? -1 : 1) });
    },
    // cylinder or cone (rTop) standing at (x, z); y = base height
    cylinder(o) {
      const r0 = o.r, r1 = o.rTop === undefined ? o.r : o.rTop, n = o.sides || q3(10, 16, 24), y = o.y !== undefined ? o.y : groundRange(o.x, o.z, r0 * 1.4, r0 * 1.4).lo;
      const tiled = o.mat === 'ashlar', t = tiled ? 1 / ASHLAR_SPAN : 0;
      const sink = o.y !== undefined ? 0 : 2, c = rgb(o.color, o), b = tiled ? masonry() : buf(o, o.x, o.z), sl = (r0 - r1) / (o.h || 1);
      if (o.y === undefined) checkRect('cylinder', o, o.x, o.z, r0 * 1.4, r0 * 1.4);
      const repeats = Math.max(1, Math.round((r0 + r1) * Math.PI * t));
      const ring = (r, yy, ny) => { const id = []; for (let i = 0; i <= n; i++) { const a = i / n * TAU, cx = Math.cos(a), cz = Math.sin(a), l = Math.hypot(1, ny); id.push(b.v(o.x + cx * r, yy, o.z + cz * r, cx / l, ny / l, cz / l, repeats * i / n, yy * t, c[0], c[1], c[2])); } return id; };
      const A = ring(r0, y - sink, sl), B = ring(r1, y + o.h, sl);
      for (let i = 0; i < n; i++) b.quad(A[i], A[i + 1], B[i + 1], B[i]);
      if (o.cap !== false && r1 > 0.01) {
        const cc = o.capColor ? rgb(o.capColor, o) : c, m = b.v(o.x, y + o.h, o.z, 0, 1, 0, 0, 0, cc[0], cc[1], cc[2]), T = [];
        for (let i = 0; i <= n; i++) { const a = i / n * TAU, x = Math.cos(a) * r1, z = Math.sin(a) * r1; T.push(b.v(o.x + x, y + o.h, o.z + z, 0, 1, 0, x * t, z * t, cc[0], cc[1], cc[2])); }
        for (let i = 0; i < n; i++) b.tri(m, T[i + 1], T[i]);
      }
      if (o.reserve !== false && !o.near && !o.overTrack && (o.y === undefined || o.reserve === true)) reserve.add(o.x, o.z, r0 + 1);
      return { y, top: y + o.h };
    },
    // dome / part of an ellipsoid: radius r, height h (default r), from the top down to `cut` (0..1 of the half, 1 = hemisphere; up to 2 = full ball)
    dome(o) {
      const r = o.r, h = o.h === undefined ? r : o.h, n = o.sides || q3(12, 20, 32), m = o.rings || q3(5, 8, 12), cut = o.cut === undefined ? 1 : o.cut;
      const y = o.y !== undefined ? o.y : groundY(o.x, o.z), c = rgb(o.color, o), b = buf(o, o.x, o.z), rows = [];
      for (let j = 0; j <= m; j++) {
        const ph = j / m * cut * Math.PI / 2, sr = Math.sin(ph), cr = Math.cos(ph), id = [];
        for (let i = 0; i <= n; i++) { const a = i / n * TAU, nx = Math.cos(a) * sr / r, ny = cr / h, nz = Math.sin(a) * sr / r, l = Math.hypot(nx, ny, nz) || 1; id.push(b.v(o.x + Math.cos(a) * sr * r, y + cr * h, o.z + Math.sin(a) * sr * r, nx / l, ny / l, nz / l, i / n, j / m, c[0], c[1], c[2])); }
        rows.push(id);
      }
      for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) b.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
      return { y, top: y + h };
    },
    // prism from a ground polygon [[x, z], ...]: walls and a flat roof
    extrude(o) {
      const pts = o.points, n = pts.length; let lo = Infinity, cx = 0, cz = 0;
      for (const p of pts) { lo = Math.min(lo, groundY(p[0], p[1])); cx += p[0] / n; cz += p[1] / n; }
      const y = o.y !== undefined ? o.y : lo, sink = o.y !== undefined ? (o.sink || 0) : 2, c = rgb(o.color, o), b = buf(o, cx, cz), top = y + o.h;
      if (o.y === undefined && !o.overTrack) for (const p of pts) if (gap(p[0], p[1]) < 0.5) { warn(`extrude near ${cx.toFixed(0)},${cz.toFixed(0)} reaches inside the track walls`); break; }
      for (let i = 0; i < n; i++) {
        const p = pts[i], q = pts[(i + 1) % n], nx = q[1] - p[1], nz = -(q[0] - p[0]), l = Math.hypot(nx, nz) || 1;
        // outward normal: flip if it points at the centroid
        const s = ((p[0] + q[0]) / 2 - cx) * nx + ((p[1] + q[1]) / 2 - cz) * nz >= 0 ? 1 : -1, k = 0.86 + 0.14 * Math.abs(nx / l);
        quadW(b, [[p[0], y - sink, p[1]], [q[0], y - sink, q[1]], [q[0], top, q[1]], [p[0], top, p[1]]], [s * nx / l, 0, s * nz / l], shadeC(c, k));
      }
      if (o.cap !== false) {
        const cc = o.topColor ? rgb(o.topColor, o) : c, id = pts.map(p => b.v(p[0], top, p[1], 0, 1, 0, 0, 0, cc[0], cc[1], cc[2]));
        const tri = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []);
        for (const f of tri) { const a = pts[f[0]], bb = pts[f[1]], d = pts[f[2]], cr = (bb[0] - a[0]) * (d[1] - a[1]) - (bb[1] - a[1]) * (d[0] - a[0]); if (cr > 0) b.tri(id[f[0]], id[f[2]], id[f[1]]); else b.tri(id[f[0]], id[f[1]], id[f[2]]); }
      }
      if (o.reserve !== false && !o.near && !o.overTrack && (o.y === undefined || o.reserve === true)) reserve.addPoly(pts, 1);
      return { y, top };
    },
    // roof over a rectangle: kind 'hip' | 'gable' | 'shed' | 'flat'. y = eaves height (required). Ridge runs along the longer side.
    roof(o) {
      const a = o.w / 2 + (o.over || 0.5), bz = (o.d === undefined ? o.w : o.d) / 2 + (o.over || 0.5), rot = o.rot || 0, P = local(o.x, o.y, o.z, rot), N = dirOf(rot), c = rgb(o.color === undefined ? '#b5613c' : o.color, o), b = buf(o, o.x, o.z);
      const kind = o.kind || 'hip', rise = o.rise === undefined ? Math.min(a, bz) * 0.46 : o.rise;
      const f = (pts, n) => { const nn = N(n[0], n[1], n[2]); if (pts.length === 3) triW(b, pts.map(q => P(q[0], q[1], q[2])), nn, c); else quadW(b, pts.map(q => P(q[0], q[1], q[2])), nn, shadeC(c, 0.9 + 0.1 * nn[1])); };
      // A low cockpit can see the underside past the eaves. Close the
      // perimeter with real fascia and a recessed, downward-facing soffit.
      const fascia = Math.min(.17, .045 * Math.min(a,bz));
      const lower = shadeC(c,.46);
      addBox(b,o.x,o.y-fascia*.5,o.z,a,fascia*.5,bz,rot,{color:shadeC(c,.82),faceColor:{3:lower},skip:[2]});
      if (kind === 'flat') { f([[-a, 0, -bz], [a, 0, -bz], [a, 0, bz], [-a, 0, bz]], [0, 1, 0]); return; }
      if (kind === 'shed') {
        f([[-a, 0, -bz], [a, rise, -bz], [a, rise, bz], [-a, 0, bz]], [-rise, 2 * a, 0]);
        f([[a, 0, -bz], [a, rise, -bz], [a, rise, bz], [a, 0, bz]], [1, 0, 0]);
        for (const sign of [-1,1]) f([[-a,0,sign*bz],[a,0,sign*bz],[a,rise,sign*bz]],[0,0,sign]);
        return;
      }
      const la = kind === 'hip' ? (a >= bz ? a - bz : 0) : (a >= bz ? a : 0), lb = kind === 'hip' ? (bz > a ? bz - a : 0) : (bz > a ? bz : 0);
      if (kind === 'hip' && Math.abs(a-bz)<.0001) {
        for (const sign of [-1,1]) {
          f([[sign*a,0,-bz],[sign*a,0,bz],[0,rise,0]],[sign*rise,a,0]);
          f([[-a,0,sign*bz],[a,0,sign*bz],[0,rise,0]],[0,bz,sign*rise]);
        }
      } else if (a >= bz) {
        f([[a, 0, bz], [-a, 0, bz], [-la, rise, 0], [la, rise, 0]], [0, bz, rise]); f([[-a, 0, -bz], [a, 0, -bz], [la, rise, 0], [-la, rise, 0]], [0, bz, -rise]);
        f([[a, 0, -bz], [a, 0, bz], [la, rise, 0]], [rise, (a - la) || 0.001, 0]); f([[-a, 0, bz], [-a, 0, -bz], [-la, rise, 0]], [-rise, (a - la) || 0.001, 0]);
      } else {
        f([[a, 0, -bz], [a, 0, bz], [0, rise, lb], [0, rise, -lb]], [rise, a, 0]); f([[-a, 0, bz], [-a, 0, -bz], [0, rise, -lb], [0, rise, lb]], [-rise, a, 0]);
        f([[a, 0, bz], [-a, 0, bz], [0, rise, lb]], [0, (bz - lb) || 0.001, rise]); f([[-a, 0, -bz], [a, 0, -bz], [0, rise, -lb]], [0, (bz - lb) || 0.001, -rise]);
      }
    },
    // arch standing across the heading: span, rise, thick (radial), depth (along rot). y = foot height.
    arch(o) {
      const n = o.segs || q3(8, 12, 20), span = o.span, rise = o.rise === undefined ? span / 2 : o.rise, th = o.thick || 1, dp = (o.depth || th) / 2, rot = o.rot || 0;
      const y = o.y !== undefined ? o.y : groundY(o.x, o.z), P = local(o.x, y, o.z, rot), N = dirOf(rot), c = rgb(o.color, o), b = buf(o, o.x, o.z);
      const pt = (a, r) => [Math.cos(a) * (span / 2 + r), Math.sin(a) * (rise + r)];
      for (let i = 0; i < n; i++) {
        const a0 = Math.PI * i / n, a1 = Math.PI * (i + 1) / n, o0 = pt(a0, th / 2), o1 = pt(a1, th / 2), i0 = pt(a0, -th / 2), i1 = pt(a1, -th / 2), am = (a0 + a1) / 2;
        quadW(b, [P(o0[0], o0[1], -dp), P(o1[0], o1[1], -dp), P(o1[0], o1[1], dp), P(o0[0], o0[1], dp)], N(Math.cos(am), Math.sin(am), 0), c);
        quadW(b, [P(i0[0], i0[1], -dp), P(i1[0], i1[1], -dp), P(i1[0], i1[1], dp), P(i0[0], i0[1], dp)], N(-Math.cos(am), -Math.sin(am), 0), shadeC(c, 0.7));
        quadW(b, [P(i0[0], i0[1], dp), P(i1[0], i1[1], dp), P(o1[0], o1[1], dp), P(o0[0], o0[1], dp)], N(0, 0, 1), shadeC(c, 0.92));
        quadW(b, [P(i0[0], i0[1], -dp), P(i1[0], i1[1], -dp), P(o1[0], o1[1], -dp), P(o0[0], o0[1], -dp)], N(0, 0, -1), shadeC(c, 0.92));
      }
    },
    // free surface between two polylines of 3D points (same count): curved roofs, sails, canopies, banked walls
    ribbon(o) {
      const A = o.a, B = o.b, n = Math.min(A.length, B.length), c = rgb(o.color, o), c2 = o.under ? rgb(o.under, o) : shadeC(c, 0.45), b = buf(o, A[0][0], A[0][2]);
      for (let i = 0; i < n - 1; i++) {
        const nn = faceN(A[i], A[i + 1], B[i]); if (nn[1] < 0) { nn[0] = -nn[0]; nn[1] = -nn[1]; nn[2] = -nn[2]; }
        quadW(b, [A[i], A[i + 1], B[i + 1], B[i]], nn, c);
        if (o.twoSided !== false) quadW(b, [A[i], A[i + 1], B[i + 1], B[i]], [-nn[0], -nn[1], -nn[2]], c2);
      }
    },
    quad(o) { const p = o.points.map(P3), n = o.normal || faceN(p[0], p[1], p[2]), c = rgb(o.color, o), b = buf(o, p[0][0], p[0][2]); quadW(b, p, n, c); if (o.twoSided) quadW(b, p, [-n[0], -n[1], -n[2]], c); },
    // merge any three.js geometry (TorusGeometry, LatheGeometry, your own): placed with position / rotation / scale
    mesh(o) {
      const g = o.geometry, m = new THREE.Matrix4().compose(new THREE.Vector3(o.x || 0, o.y === undefined ? groundY(o.x || 0, o.z || 0) : o.y, o.z || 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx || 0, o.rot || 0, o.rz || 0, 'YXZ')), new THREE.Vector3().setScalar(1).multiply(o.scale instanceof THREE.Vector3 ? o.scale : new THREE.Vector3(o.sx || o.scale || 1, o.sy || o.scale || 1, o.sz || o.scale || 1)));
      const nm = new THREE.Matrix3().getNormalMatrix(m), pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, c = rgb(o.color, o), b = buf(o, o.x || 0, o.z || 0), v = new THREE.Vector3(), w = new THREE.Vector3(), id = [];
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m); if (nor) w.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); else w.set(0, 1, 0);
        id.push(b.v(v.x, v.y, v.z, w.x, w.y, w.z, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0, c[0], c[1], c[2]));
      }
      const ix = g.index;
      if (ix) for (let i = 0; i < ix.count; i += 3) b.tri(id[ix.getX(i)], id[ix.getX(i + 1)], id[ix.getX(i + 2)]); else for (let i = 0; i < pos.count; i += 3) b.tri(id[i], id[i + 1], id[i + 2]);
      if (o.dispose !== false) g.dispose();
    },

    // ------------------------------------------------------------------ buildings with windows
    // style: 'glass' (curtain wall), 'stucco' (residential, shutters and balconies), 'hotel' (banded tower), 'stone' (old town).
    // w = frontage across the heading, d = depth along it, h = height. color tints the facade tile. roof: 'flat' | 'hip' | 'none'.
    // At night the windows light up by themselves.
    building(o) {
      const style = STYLE[o.style] ? o.style : 'hotel', S = STYLE[style], rot = o.rot || 0; styles.add(style);
      const nw = Math.max(2, Math.round(o.w / S.bay)), nd = Math.max(2, Math.round((o.d === undefined ? o.w : o.d) / S.bay)), floors = Math.max(1, Math.round(o.h / S.floor));
      const w = nw * S.bay, d = nd * S.bay, H = floors * S.floor;
      const gr = o.y !== undefined ? { lo: o.y } : groundRange(o.x, o.z, w, d, rot), y = gr.lo;
      if (o.y === undefined) checkRect('building', o, o.x, o.z, w, d, rot);
      const nightK = night ? (o.lit === true ? 1 : 0.3 + (+o.lit || 0) * 0.7) : 1, col = rgb(o.color === undefined ? '#e2ddd0' : o.color, { lit: true }).map(v => v * nightK);
      const bld = (o.near ? near : far).get('bld_' + style, o.x, o.z), pb = buf({ near: o.near }, o.x, o.z, 'prop');
      const off = [0, 1, 2, 3].map(() => Math.floor(rng() * S.cols) / S.cols);
      if (o.y === undefined && o.plinth !== false) addBox(pb, o.x, y - 2.5, o.z, w / 2 + 0.06, 2.5, d / 2 + 0.06, rot, { color: shadeC(col, 0.55), skip: [2, 3] });
      const range = facadeRange(path,o.x,o.z,w,d,rot);
      const front = streetFront(path, o.x, o.z, w, d, rot, style, quality, false, range);
      const count = measureWalls(scn,'authored',style,o.x,y,o.z,w,d,H,rot,range,front);
      let yb = y, f = 0;
      while (f < floors) {
        const nf = f === 0 ? 1 : Math.min(S.rows - 1, floors - f);
        const base = bld.idx.length, trim = pb.idx.length;
        addWallBand(bld, pb, front, style, o.x, yb, o.z, rot, nw, nd, off, f, nf, floors, col);
        count?.(bld,pb,base,trim,o.x,o.z,w,d);
        yb += nf * S.floor; f += nf;
      }
      const top = y + H, roof = o.roof || 'flat';
      if (roof === 'hip' || roof === 'gable') {
        addBox(pb, o.x, top + 0.18, o.z, w / 2 + 0.35, 0.18, d / 2 + 0.35, rot, { color: shadeC(col, 1.05), skip: [3] });
        kit.roof({ x: o.x, y: top + 0.36, z: o.z, w, d, rot, kind: roof, color: o.roofColor === undefined ? '#b5613c' : o.roofColor, lit: o.lit, near: o.near, over: 0.7 });
      } else if (roof !== 'none') {
        // Deterministic per-building hash (never advances kit.rng so downstream circuit placements stay 100% unchanged!)
        let rh = (Math.imul(Math.round(o.x * 13), 374761393) ^ Math.imul(Math.round(o.z * 17), 668265263) ^ Math.imul(Math.round(w * 7 + d * 11 + H * 3), 1442695041)) >>> 0;
        const r01 = () => { rh = (Math.imul(rh ^ (rh >>> 15), 2246822519) + 3266489917) >>> 0; return (rh >>> 8) / 16777216; };
        const baseDay = rgb(o.roofColor === undefined ? '#8c8c8a' : o.roofColor, { lit: true });
        // Subtle architectural flat-roof material & tone variation across neighbouring buildings (gravel, slate, limestone, EPDM)
        const ROOF_VAR = [[0.94, 0.92, 0.88], [0.82, 0.84, 0.87], [0.74, 0.72, 0.69], [0.88, 0.84, 0.78], [0.66, 0.69, 0.73], [0.86, 0.86, 0.84]];
        const rv = ROOF_VAR[Math.floor(r01() * ROOF_VAR.length)];
        const tone = 0.88 + r01() * 0.22;
        const nScale = night ? 0.16 : 1;
        const mixC = (a, b, t, sc = 1) => [
          Math.min(1, (a[0] * (1 - t) + b[0] * t) * sc),
          Math.min(1, (a[1] * (1 - t) + b[1] * t) * sc),
          Math.min(1, (a[2] * (1 - t) + b[2] * t) * sc),
        ];
        const memC = mixC(baseDay, [baseDay[0] * rv[0], baseDay[1] * rv[1], baseDay[2] * rv[2]], 0.55, 0.80 * tone * nScale);
        const corniceC = mixC(col, baseDay, 0.45, night ? 0.55 : 0.92);
        const paraC = mixC(col, baseDay, 0.35, night ? 0.52 : 0.96);
        const copingC = mixC(paraC, [0.92, 0.91, 0.88], 0.32, night ? 0.45 : 1.04);
        const sn = Math.sin(rot), cs = Math.cos(rot);
        const addRBox = (lx, by, lz, hx, hy, hz, opt) => {
          addBox(pb, o.x + lx * cs + lz * sn, by + hy, o.z - lx * sn + lz * cs, hx, hy, hz, rot, opt);
        };
        const minSide = Math.min(w, d), maxSide = Math.max(w, d);

        if (quality === 'low' || minSide < 6.5 || o.roofDetail === false) {
          // Low tier / narrow tower cap: lightweight recessed slab + single compact mechanical penthouse on medium/large roofs
          addRBox(0, top, 0, w / 2 + 0.24, 0.34, d / 2 + 0.24, { color: corniceC, faceColor: { 2: memC }, skip: [3] });
          if (o.roofDetail !== false && minSide >= 10) {
            const pw = Math.min(5.2, w * 0.22), pd = Math.min(4.6, d * 0.22), ph = Math.min(1.65, minSide * 0.13);
            const sx = r01() < 0.5 ? 1 : -1, sz = r01() < 0.5 ? 1 : -1;
            addRBox(sx * (w * 0.20), top + 0.68, sz * (d * 0.20), pw / 2, ph / 2, pd / 2, { color: shadeC(paraC, 0.88), faceColor: { 2: shadeC(memC, 0.82) }, skip: [3] });
          }
        } else {
          // Med & High tier: architectural cornice deck, 4-sided raised parapet with coping, membrane walkway,
          // off-center mechanical bulkhead, aligned HVAC chillers, and varied skylights / solar panels / roof terraces.
          // Recessed deck sits at yDeck = top + 0.14 so landmark helipads (top + 0.23..0.37) sit cleanly on top with zero z-fight!
          const yDeck = top + 0.14;
          const ow = w / 2 + 0.22, od = d / 2 + 0.22;
          addRBox(0, top - 0.16, 0, ow, 0.15, od, { color: corniceC, faceColor: { 2: memC }, skip: [3] });

          // 4-sided raised perimeter parapet wall with crisp lighter top coping (zero corner overlap!)
          const paraH = 0.72 + r01() * 0.28;
          const pt = Math.min(0.46, minSide * 0.045);
          const pOpt = { color: paraC, faceColor: { 2: copingC }, skip: [3] };
          addRBox(0, yDeck, od - pt / 2, ow, paraH / 2, pt / 2, pOpt);
          addRBox(0, yDeck, -(od - pt / 2), ow, paraH / 2, pt / 2, pOpt);
          if (od > pt) {
            // End faces inside the adjoining coping are never exposed.
            const sideOpt = { ...pOpt, skip: [3, 4, 5] };
            addRBox(ow - pt / 2, yDeck, 0, pt / 2, paraH / 2, od - pt, sideOpt);
            addRBox(-(ow - pt / 2), yDeck, 0, pt / 2, paraH / 2, od - pt, sideOpt);
          }

          // Safe clear interior bounds strictly inside parapet walls
          const iw = ow - pt - 0.85, id = od - pt - 0.85;
          if (iw > 1.8 && id > 1.8) {
            const longX = w >= d;
            const uLong = longX ? iw : id, uCross = longX ? id : iw;
            const ms = r01() < 0.5 ? 1 : -1;
            const csgn = r01() < 0.5 ? 1 : -1;
            const place = (al, cr, by, hAl, hCr, hy, opt) => {
              // Beyond the street elevations, bake low parapet-hidden fittings
              // into the roof plan. Keep bulkheads and the skyline in full relief.
              if (!front && by + 2 * hy < yDeck + 1.15 && opt.skip?.includes(3)) {
                by = yDeck + (by + 2 * hy - yDeck) * 0.10;
                hy = 0;
                opt = { color: opt.faceColor?.[2] || opt.color, skip: [0, 1, 3, 4, 5] };
              }
              if (longX) addRBox(al, by, cr, hAl, hy, hCr, opt);
              else addRBox(cr, by, al, hCr, hy, hAl, opt);
            };
            const unitSideC = night ? [0.09, 0.095, 0.105] : [0.64, 0.67, 0.70];
            const unitDarkC = night ? [0.045, 0.05, 0.06] : [0.22, 0.25, 0.28];
            const frameAluC = night ? [0.11, 0.12, 0.13] : [0.76, 0.79, 0.82];
            const glassSkyC = night ? [0.04, 0.065, 0.10] : [0.14, 0.22, 0.31];
            const solarTopC = night ? [0.035, 0.05, 0.08] : [0.10, 0.15, 0.24];
            const walkMatC = night ? [0.04, 0.045, 0.05] : shadeC(memC, 0.72);

            // Subtle roof maintenance walkway strip + membrane zoning break on medium/large roofs (top + 0.17, clears helipads!)
            if (maxSide >= 12) {
              const wLen = Math.min(uLong * 0.86, maxSide * 0.36);
              place(0, 0, yDeck, wLen, Math.min(0.62, uCross * 0.16), 0.015, { color: walkMatC, skip: [3] });
            }

            // 1. Mechanical half (ms side): off-center stair/lift bulkhead + aligned HVAC chiller cabinets
            const mechLo = Math.max(0.5, uLong * 0.16);
            const mechSpan = uLong - mechLo;
            if (mechSpan > 1.8) {
              const pLen = Math.min(mechSpan * 0.78, Math.max(2.2, maxSide * 0.16), 7.2);
              const pWid = Math.min(uCross * 0.76, Math.max(2.0, minSide * 0.22), 5.8);
              const pH = Math.min(2.15, Math.max(1.25, minSide * 0.11), 1.30 + r01() * 0.85);
              const pAl = ms * (mechLo + mechSpan - pLen / 2);
              const pCr = csgn * Math.max(0, uCross - pWid / 2);
              const bulkC = mixC(paraC, unitSideC, 0.45, 1.0);
              const bulkCapC = shadeC(copingC, 0.94);
              place(pAl, pCr, yDeck, pLen / 2, pWid / 2, pH / 2, { color: bulkC, faceColor: { 2: bulkCapC }, skip: [3] });
              // Dark recessed louver grille strip along inward face of bulkhead
              place(pAl - ms * (pLen / 2 + 0.03), pCr, yDeck + pH * 0.34, 0.04, pWid * 0.34, pH * 0.24, { color: unitDarkC, skip: [3] });

              // Aligned HVAC / chiller units on opposite cross quadrant of mechanical half (strictly clear of bulkhead!)
              const availCr = uCross - (pCr * csgn - pWid / 2 > 0.2 ? 0 : pWid * 0.5);
              const nUnits = maxSide >= 28 ? 3 : 2;
              const uStep = Math.min(2.5, mechSpan / nUnits);
              const uAlHalf = Math.min(0.88, uStep * 0.36);
              const uCrHalf = Math.min(1.05, Math.max(0.55, availCr * 0.28));
              const hvacCr = -csgn * Math.min(uCross - uCrHalf, Math.max(uCrHalf + 0.5, uCross * 0.52));
              if (Math.abs(hvacCr - pCr) > (pWid / 2 + uCrHalf + 0.25)) {
                for (let ui = 0; ui < nUnits; ui++) {
                  const uAl = ms * (mechLo + (ui + 0.5) * (mechSpan / nUnits));
                  const uH = 0.76 + (ui % 2) * 0.18;
                  place(uAl, hvacCr, yDeck, uAlHalf, uCrHalf, uH / 2, { color: unitSideC, faceColor: { 2: unitDarkC }, skip: [3] });
                  if (quality === 'high' && uAlHalf >= 0.65) {
                    // Galvanized exhaust fan shroud collar on top of chiller unit
                    place(uAl, hvacCr, yDeck + uH, uAlHalf * 0.52, uCrHalf * 0.52, 0.09, { color: frameAluC, faceColor: { 2: unitDarkC }, skip: [3] });
                  }
                }
              }
            }

            // 2. Architectural feature half (-ms side): Skylights / Solar Panel Array / Riviera Roof Terrace
            const featLo = Math.max(0.5, uLong * 0.14);
            const featSpan = uLong - featLo;
            if (featSpan > 2.2) {
              const fRoll = r01();
              const isTerrace = (style === 'stucco' || style === 'hotel') && fRoll < 0.30;
              const isSolar = !isTerrace && fRoll < 0.60;
              const fCenter = -ms * (featLo + featSpan * 0.5);

              if (isTerrace) {
                // Warm Mediterranean stone/timber roof terrace deck + dark-green planter curbs
                const tAl = Math.min(featSpan * 0.44, 6.8), tCr = Math.min(uCross * 0.78, 5.8);
                const deckC = night ? [0.06, 0.055, 0.05] : [0.64, 0.56, 0.44];
                const greenC = night ? [0.03, 0.055, 0.03] : [0.16, 0.31, 0.14];
                place(fCenter, 0, yDeck, tAl, tCr, 0.04, { color: deckC, skip: [3] });
                // Twin edge greenery planters framing terrace
                const pThick = Math.min(0.65, tCr * 0.22);
                for (const sgn of [-1, 1]) {
                  place(fCenter, sgn * (tCr - pThick), yDeck + 0.08, tAl * 0.82, pThick * 0.68, 0.28, { color: copingC, faceColor: { 2: greenC }, skip: [3] });
                }
                if (quality === 'high' && tAl >= 2.2) {
                  // Grounded architectural shade pergola (4 corner posts + twin side header beams + cross rafters)
                  const pH = 1.05, pAl = tAl * 0.46, pCr = tCr * 0.56;
                  for (const sa of [-1, 1]) {
                    for (const sc of [-1, 1]) {
                      place(fCenter + sa * pAl, sc * pCr, yDeck + 0.08, 0.09, 0.09, pH / 2, { color: copingC, skip: [3] });
                    }
                    place(fCenter, sa * pCr, yDeck + 0.08 + pH, pAl + 0.12, 0.09, 0.06, { color: copingC, skip: [3] });
                  }
                  for (let bi = -1; bi <= 1; bi++) {
                    place(fCenter + bi * (pAl * 0.85), 0, yDeck + 0.14 + pH, 0.09, pCr + 0.10, 0.055, { color: copingC, skip: [3] });
                  }
                }
              } else if (isSolar) {
                // Clean parallel dark photovoltaic solar panel rows on galvanized frames
                const nRows = Math.min(4, Math.max(2, Math.floor(featSpan / 2.2)));
                const rowGap = featSpan / nRows;
                const pHalfCr = Math.min(uCross * 0.76, 6.2);
                const pHalfAl = Math.min(0.68, rowGap * 0.32);
                for (let ri = 0; ri < nRows; ri++) {
                  const rAl = -ms * (featLo + (ri + 0.5) * rowGap);
                  place(rAl, 0, yDeck, pHalfAl, pHalfCr, 0.18, { color: frameAluC, faceColor: { 2: solarTopC }, skip: [3] });
                }
              } else {
                // Architectural recessed glazed skylight ribbons with anodized aluminum frames & ridge cap
                const nSky = (uCross >= 5.2 && featSpan >= 4.0) ? 2 : 1;
                const sHalfAl = Math.min(featSpan * 0.42, 6.4);
                const sHalfCr = nSky === 2 ? Math.min(uCross * 0.34, 2.2) : Math.min(uCross * 0.54, 2.6);
                for (let si = 0; si < nSky; si++) {
                  const sCr = nSky === 2 ? (si === 0 ? -uCross * 0.46 : uCross * 0.46) : 0;
                  place(fCenter, sCr, yDeck, sHalfAl, sHalfCr, 0.20, { color: frameAluC, faceColor: { 2: glassSkyC }, skip: [3] });
                  // Crisp center ridge mullion bar catching sunlight across skylight glass
                  place(fCenter, sCr, yDeck + 0.40, sHalfAl * 0.96, 0.08, 0.045, { color: frameAluC, skip: [3] });
                }
              }
            }

            // 3. Extra secondary skylight/plant bay on very long roofs (e.g. Fairmont, casino podiums, Suzuka hospitality)
            if (maxSide >= 34 && uCross >= 5.0) {
              const midAl = -ms * (uLong * 0.02);
              const exCr = -csgn * (uCross * 0.52);
              place(midAl, exCr, yDeck, Math.min(3.4, uLong * 0.10), Math.min(1.6, uCross * 0.24), 0.24, { color: frameAluC, faceColor: { 2: glassSkyC }, skip: [3] });
            }
          }
        }
      }
      if (night && H > 110) addBox(buf({ mat: 'emis' }, o.x, o.z), o.x, top + 4.6, o.z, 0.5, 0.5, 0.5, 0, { color: [1, 0.12, 0.08] });
      if (o.reserve !== false && !o.overTrack) reserve.addRect(o.x, o.z, w, d, rot, 1.5);
      const roofPad = (roof === 'hip' || roof === 'gable') ? Math.min(w, d) * 0.28 + 0.9 : (roof !== 'none' ? 1.8 : 0.2);
      (scn.placeBuildings || (scn.placeBuildings = [])).push({
        x: o.x, z: o.z, y0: y - (o.y === undefined && o.plinth !== false ? 2.5 : 0), y1: top + roofPad,
        hx: w * 0.5 + 0.25, hz: d * 0.5 + 0.25, rot,
      });
      return { y, top, w, d, h: H };
    },

    // ------------------------------------------------------------------ signs and lettering
    // board with a real sponsor mark from the trackside sign atlas (logo = key in js/scenery/signs.js BOARDS, for example 'pirelli',
    // 'aramco', 'heineken', 'f1'). A key that is not in the atlas gives a plain panel in `color`. y = bottom edge height.
    sign(o) {
      const rot = o.rot || 0, h = o.h || 1.2, w = o.w || h * (atlas ? atlas.aspect : 4), y = o.y !== undefined ? o.y : groundY(o.x, o.z) + (o.lift === undefined ? 1 : o.lift), P = local(o.x, y, o.z, rot), N = dirOf(rot);
      const name = o.logo && atlas && atlas.has('board:' + o.logo) ? 'board:' + o.logo : o.logo && atlas && atlas.has(o.logo) ? o.logo : null;
      const pts = [P(-w / 2, 0, 0), P(w / 2, 0, 0), P(w / 2, h, 0), P(-w / 2, h, 0)];      // seen from the front, +x is on the viewer's right
      if (name) quadW(buf(o, o.x, o.z, 'sign'), pts, N(0, 0, 1), [1, 1, 1], atlas.uv(name)); else quadW(buf(o, o.x, o.z, 'prop'), pts, N(0, 0, 1), rgb(o.color === undefined ? '#f2f2ef' : o.color, { lit: true }));
      quadW(buf(o, o.x, o.z, 'prop'), [P(-w / 2, 0, -0.06), P(w / 2, 0, -0.06), P(w / 2, h, -0.06), P(-w / 2, h, -0.06)], N(0, 0, -1), rgb('#3a3b3d', o));
      if (o.legs !== false && o.y === undefined) for (const sx of [-1, 1]) kit.beam({ from: [o.x + Math.cos(rot) * sx * (w / 2 - 0.15) - Math.sin(rot) * 0.1, y - (o.lift === undefined ? 1 : o.lift) - 0.4, o.z - Math.sin(rot) * sx * (w / 2 - 0.15) - Math.cos(rot) * 0.1], to: [o.x + Math.cos(rot) * sx * (w / 2 - 0.15) - Math.sin(rot) * 0.1, y, o.z - Math.sin(rot) * sx * (w / 2 - 0.15) - Math.cos(rot) * 0.1], thick: 0.12, color: '#35373b', near: o.near });
      return !!name;
    },
    // lettering on a panel (venue names that are really on the building). Drawn into one shared texture for the place.
    // w = panel width, h = panel height; text is fitted. bg null = transparent letters only. Lights up at night when glow is set.
    label(o) {
      const L = labels(), rot = o.rot || 0, h = o.h || 2, w = o.w || h * 5, cell = L.draw(o.text, w / h, o.color || '#ffffff', o.bg === undefined ? '#1b1b1f' : o.bg, o.font, o.weight);
      const y = o.y !== undefined ? o.y : groundY(o.x, o.z) + 3, P = local(o.x, y, o.z, rot), N = dirOf(rot), b = (o.near ? near : far).get(o.glow ? 'pk_labelglow' : 'pk_label', o.x, o.z);
      quadW(b, [P(-w / 2, 0, 0), P(w / 2, 0, 0), P(w / 2, h, 0), P(-w / 2, h, 0)], N(0, 0, 1), [1, 1, 1], cell);
      if (o.twoSided) quadW(b, [P(w / 2, 0, -0.05), P(-w / 2, 0, -0.05), P(-w / 2, h, -0.05), P(w / 2, h, -0.05)], N(0, 0, -1), [1, 1, 1], cell);
      stats.labels++;
    },

    // ------------------------------------------------------------------ light
    // glowing point (lamp, beacon, bulb). Additive sprite, cheap. size in metres.
    glow(o) { const p = P3(o.at || [o.x, o.y, o.z]); glows.push({ p, c: rgb(o.color === undefined ? '#fff1d8' : o.color, { mat: 'emis' }), size: o.size || 12 }); stats.lights++; },
    // architectural linear light fixture or recessed fascia light between two points (not for building edge outlines)
    lightStrip(o) { kit.beam({ ...o, mat: 'emis', thick: o.thick || 0.3, width: o.width || o.thick || 0.3 }); },
    // floodlight mast: concrete plinth, tapered galvanized shaft, ladder/cabinet, cantilever bracket & multi-pod hooded luminaires
    floodlight(o) {
      const y = o.y !== undefined ? o.y : groundY(o.x, o.z), H = o.h || 30, rot = o.rot || 0, sn = Math.sin(rot), cs = Math.cos(rot);
      const rx = cs, rz = -sn;
      const hw = (o.headW || 3.6) / 2;
      const pb = buf(o, o.x, o.z, 'prop');
      const r0 = Math.max(0.24, H * 0.012), r1 = Math.max(0.14, r0 * 0.56);
      const galvC = rgb('#8a9098', { lit: 0.42 }), midSteel = rgb('#626870', { lit: 0.36 }), darkC = rgb('#262a30', { lit: 0.32 });
      const concC = rgb('#94918c', { lit: 0.22 });
      if (quality === 'low') {
        kit.beam({ from: [o.x, y - 1, o.z], to: [o.x, y + H, o.z], thick: Math.max(0.32, H * 0.014), color: '#787e86', lit: 0.52, near: o.near });
        addBox(pb, o.x + sn * 0.4, y + H + 0.8, o.z + cs * 0.4, hw + 0.12, 0.95, 0.34, rot, { color: darkC });
        addBox(pb, o.x + sn * 0.72, y + H + 1.72, o.z + cs * 0.72, hw + 0.16, 0.08, 0.45, rot, { color: midSteel });
        if (night || scn.dusk) {
          addBox(buf({ mat: 'emis' }, o.x, o.z), o.x + sn * 0.74, y + H + 0.8, o.z + cs * 0.74, hw - 0.12, 0.72, 0.04, rot, { color: [0.95, 0.90, 0.78] });
          kit.glow({ at: [o.x + sn * 1.0, y + H + 0.8, o.z + cs * 1.0], size: o.glow || 14 });
        }
        return;
      }
      // Concrete foundation plinth + galvanized anchor baseplate + lower switchgear cabinet
      addBox(pb, o.x, y + 0.10, o.z, r0 + 0.30, 0.55, r0 + 0.30, rot, { color: concC, skip: [3] });
      addBox(pb, o.x, y + 0.70, o.z, r0 + 0.22, 0.06, r0 + 0.22, rot, { color: midSteel, skip: [3] });
      addBox(pb, o.x - sn * (r0 + 0.22), y + 1.85, o.z - cs * (r0 + 0.22), 0.30, 0.72, 0.18, rot, { color: rgb('#6e747c', { lit: 0.35 }) });
      // Tapered cylindrical galvanized mast + mid splice flange collar
      kit.cylinder({ x: o.x, y: y + 0.72, z: o.z, r: r0, rTop: r1, h: H - 0.72, sides: quality === 'high' ? 12 : 8, color: '#8a9098', lit: 0.42, near: o.near, reserve: false });
      kit.cylinder({ x: o.x, y: y + H * 0.52, z: o.z, r: (r0 + r1) * 0.5 + 0.08, rTop: (r0 + r1) * 0.5 + 0.08, h: 0.12, sides: 10, color: '#626870', lit: 0.38, near: o.near, reserve: false });
      // Rear climbing ladder stiles & top service platform
      const ladZ = -(r0 + 0.20);
      for (const sx of [-0.22, 0.22]) {
        kit.beam({ from: [o.x + rx * sx + sn * ladZ, y + 2.6, o.z + rz * sx + cs * ladZ], to: [o.x + rx * sx + sn * ladZ, y + H - 1.6, o.z + rz * sx + cs * ladZ], thick: 0.05, color: '#787e86', lit: 0.36, near: o.near });
      }
      addBox(pb, o.x - sn * 0.45, y + H - 1.65, o.z - cs * 0.45, 0.75, 0.06, 0.52, rot, { color: darkC });
      // Cantilever davit arm, diagonal knee brace, and twin mounting crossbars
      const reach = Math.min(2.6, Math.max(1.2, H * 0.075));
      kit.beam({ from: [o.x, y + H - 0.15, o.z], to: [o.x + sn * reach, y + H + 0.35, o.z + cs * reach], thick: 0.24, width: 0.26, color: '#8a9098', lit: 0.44, near: o.near });
      kit.beam({ from: [o.x, y + H - 2.6, o.z], to: [o.x + sn * (reach * 0.72), y + H + 0.05, o.z + cs * (reach * 0.72)], thick: 0.14, width: 0.16, color: '#787e86', lit: 0.40, near: o.near });
      const headX = o.x + sn * (reach + 0.18), headZ = o.z + cs * (reach + 0.18), headY = y + H + 0.55;
      for (const dy of [-0.42, 0.42]) {
        addBox(pb, headX - sn * 0.24, headY + dy, headZ - cs * 0.24, hw + 0.18, 0.07, 0.08, rot, { color: galvC });
      }
      // 3 individual hooded die-cast luminaire pods + U-yokes across the crossbar
      const cols = 3, podW = (hw * 2 - 0.36) / cols;
      for (let i = 0; i < cols; i++) {
        const lx = -hw + podW * 0.5 + 0.12 + i * (podW + 0.06);
        const px = headX + rx * lx, pz = headZ + rz * lx;
        // Housing body + glare-hood top visor + side cheeks
        addBox(pb, px, headY, pz, podW * 0.46, 0.78, 0.28, rot, { color: darkC });
        addBox(pb, px + sn * 0.26, headY + 0.80, pz + cs * 0.26, podW * 0.48, 0.06, 0.46, rot, { color: midSteel });
        addBox(pb, px - rx * (podW * 0.47) + sn * 0.16, headY, pz - rz * (podW * 0.47) + cs * 0.16, 0.04, 0.78, 0.36, rot, { color: darkC });
        addBox(pb, px + rx * (podW * 0.47) + sn * 0.16, headY, pz + rz * (podW * 0.47) + cs * 0.16, 0.04, 0.78, 0.36, rot, { color: darkC });
        if (night || scn.dusk) {
          addBox(buf({ mat: 'emis' }, o.x, o.z), px + sn * 0.30, headY, pz + cs * 0.30, podW * 0.40, 0.64, 0.04, rot, { color: [0.98, 0.94, 0.84] });
        }
      }
      if (night || scn.dusk) {
        addBox(buf({ mat: 'emis' }, o.x, o.z), o.x, y + H + 0.65, o.z, 0.08, 0.12, 0.08, 0, { color: [1.0, 0.15, 0.10] });
        kit.glow({ at: [headX + sn * 0.55, headY, headZ + cs * 0.55], size: o.glow || 14 });
      }
    },

    // ------------------------------------------------------------------ ground and water
    // flat coloured patch laid on the ground (car park, plaza, painted area, beach, pool deck): follows the terrain.
    decal(o) {
      const pts = o.points || rectPts(o.x, o.z, o.w, o.d === undefined ? o.w : o.d, o.rot || 0), c = rgb(o.color, o), lift = o.lift === undefined ? 0.06 : o.lift;
      let cx = 0, cz = 0; for (const p of pts) { cx += p[0] / pts.length; cz += p[1] / pts.length; }
      const b = buf({ near: o.near }, cx, cz, 'paint'), tri = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []);
      const id = pts.map(p => b.v(p[0], (o.y !== undefined ? o.y : groundY(p[0], p[1])) + lift, p[1], 0, 1, 0, 0, 0, c[0], c[1], c[2]));
      for (const f of tri) { const a = pts[f[0]], bb = pts[f[1]], d = pts[f[2]], cr = (bb[0] - a[0]) * (d[1] - a[1]) - (bb[1] - a[1]) * (d[0] - a[0]); if (cr > 0) b.tri(id[f[0]], id[f[2]], id[f[1]]); else b.tri(id[f[0]], id[f[1]], id[f[2]]); }
    },
    // flat water inside a polygon (pool, pond, canal, basin). y default: lowest ground on the outline + 0.15. For the sea, a lake
    // or a river that the terrain should dip into, use config.water instead (see docs/PLACES.md).
    water(o) {
      const pts = o.points; let lo = Infinity; for (const p of pts) lo = Math.min(lo, groundY(p[0], p[1]));
      const y = o.y !== undefined ? o.y : lo + 0.15, sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], -p[1]))), g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2);
      const uv = g.attributes.uv, pos = g.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 85, pos.getZ(i) / 85);
      const m = new THREE.Mesh(g, waterMat(o.color)); m.position.y = y; m.receiveShadow = true; m.name = 'place-water'; m.matrixAutoUpdate = false; m.updateMatrix();
      addObject(m, {}); own.push(g);
      return { y };
    },

    // ------------------------------------------------------------------ vegetation (through the circuit's tree system)
    // kind: 'broadleaf' | 'gum' | 'conifer' | 'palm' (or an array to mix). scale multiplies the natural size.
    tree(x, z, kind, scale = 1) { scn.placeTrees.push({ x, z, kind: Array.isArray(kind) ? kind[Math.floor(rng() * kind.length)] : kind, scale }); stats.trees++; },
    trees(o) {
      const n = o.count || Math.round(Math.PI * o.r * o.r / 10000 * (o.perHa || 120));
      for (let i = 0; i < n; i++) { const a = rng() * TAU, r = Math.sqrt(rng()) * o.r; kit.tree(o.x + Math.cos(a) * r, o.z + Math.sin(a) * r, o.kind, (o.scale || 1) * (0.85 + rng() * 0.3)); }
    },
    treeLine(o) {
      const a = o.from, b = o.to, L = Math.hypot(b[0] - a[0], b[1] - a[1]), sp = o.spacing || 9, n = Math.max(1, Math.round(L / sp)), j = o.jitter === undefined ? 1.2 : o.jitter;
      for (let i = 0; i <= n; i++) kit.tree(a[0] + (b[0] - a[0]) * i / n + (rng() - 0.5) * j, a[1] + (b[1] - a[1]) * i / n + (rng() - 0.5) * j, o.kind, (o.scale || 1) * (0.9 + rng() * 0.2));
    },
    treesIn(o) {
      const pts = o.points; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      const n = o.count || Math.round((x1 - x0) * (z1 - z0) / 10000 * (o.perHa || 120));
      for (let i = 0, k = 0; i < n && k < n * 6; k++) { const x = x0 + rng() * (x1 - x0), z = z0 + rng() * (z1 - z0); if (!inPoly(pts, x, z)) continue; kit.tree(x, z, o.kind, (o.scale || 1) * (0.85 + rng() * 0.3)); i++; }
    },

    // ------------------------------------------------------------------ grandstands with crowd (through the circuit's stand builder)
    // free-standing stand: (x, z) = middle of the front row, `facing` = heading the spectators look towards, len along the front,
    // rows of seats, roof true/false. y default = ground at the front.
    grandstand(o) {
      const f = o.facing || 0, bx = -Math.sin(f), bz = -Math.cos(f), rows = o.rows || 16, depth = 1.3 + rows * 0.8 + 0.6;
      const y = o.y !== undefined ? o.y : groundY(o.x, o.z);
      if (!o.overTrack && gap(o.x, o.z) < 1) warn(`grandstand at ${o.x.toFixed(0)},${o.z.toFixed(0)} is inside the track walls`);
      const s = o.s !== undefined ? path.wrap(o.s) : path.project(o.x, o.z, undefined, pr).s;
      scn.placeStands.push({ s, side: 0, sg: 1, dF: 0, len: o.len || 30, rows, roof: !!o.roof, depth, x: o.x, y, z: o.z, tx: -bz, tz: bx, bx, bz, h: f, place: true });
      reserve.addRect(o.x + bx * depth / 2, o.z + bz * depth / 2, o.len || 30, depth, f, 2);
      stats.stands++;
    },
    // stand beside the track at distance s on side 'L' or 'R' (placed and pushed back from the wall by the planner, like the generic ones)
    trackStand(o) { scn.placeTrackStands.push({ s: o.s, side: o.side === 'L' ? 0 : 1, len: o.len || 30, rows: o.rows || 16, roof: !!o.roof }); stats.stands++; },

    // ------------------------------------------------------------------ ready-made pieces
    validBerth(x,z,rot,len) {
      return (!scn.water || fitsWater(terrain,scn,x,z,rot,len)) &&
        clearBerth(stats.watercraft,x,z,rot,len);
    },
    // Waterline origin except for the raised display cradles on Miami's dry dock.
    yacht(o) {
      const {x, z, len = 24, y = scn.waterY, rot = 0} = o;
      const dry = !!o.dry, localWater = scn.id === 'miami' && !dry;
      if (!dry && !localWater && !kit.validBerth(x,z,rot,len)) return null;
      const detail = quality === 'high' && !dry && (gap(x,z) > 110 ||
        (scn.id === 'monaco' && len < 26)) ? 'med' : quality;
      const hull = rgb(o.navy ? '#243550' : (o.hullColor ?? '#f4f4f2'), {lit:1});
      const stripe = rgb(o.stripeColor ?? '#1e2c44', {lit:1});
      return addWatercraft(o.near ? near : far, stats, {
        x, y, z, len, rot, hull, stripe, dry, localWater, quality:detail, pbr:detail !== 'low',
        brightness:night ? NIGHT_DIM + (1-NIGHT_DIM)*(o.lit ?? .55) : 1, night:night || scn.dusk,
      });
    },
    // observation wheel that turns slowly: radius r, `rot` = heading the wheel plane faces. Returns the group.
    wheel(o) {
      const R = o.r || 50, y = o.y !== undefined ? o.y : groundY(o.x, o.z), N = o.cabins || 24, g = new THREE.Group(); g.position.set(o.x, y + R + (o.clear || 6), o.z); g.rotation.y = o.rot || 0;
      const lit = night, rimC = new THREE.Color(o.color || (lit ? '#7fbfff' : '#dcdee6'));
      const mat = lit ? new THREE.MeshBasicMaterial({ color: rimC, toneMapped: false }) : new THREE.MeshStandardMaterial({ color: rimC, roughness: 0.5, metalness: 0.4 });
      const spin = new THREE.Group(); g.add(spin);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(R, R * 0.012 + 0.25, 6, q3(32, 48, 64)), mat); spin.add(rim);
      const pos = []; for (let i = 0; i < N; i++) { const a = i / N * TAU; pos.push(0, 0, 0, Math.cos(a) * R, Math.sin(a) * R, 0); const b = (i + 1) / N * TAU; pos.push(Math.cos(a) * R * 0.93, Math.sin(a) * R * 0.93, 0, Math.cos(b) * R * 0.93, Math.sin(b) * R * 0.93, 0); }
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const lm = new THREE.LineBasicMaterial({ color: lit ? 0x6f8fb8 : 0xb9bcc4, toneMapped: !lit }); spin.add(new THREE.LineSegments(lg, lm));
      const cabG = new THREE.BoxGeometry(R * 0.07, R * 0.07, R * 0.09), cabM = new THREE.MeshStandardMaterial({ color: o.cabinColor || 0xf2f2f2, roughness: 0.4, emissive: lit ? 0xffe2b0 : 0x000000, emissiveIntensity: lit ? 0.9 : 0 });
      const cabs = new THREE.InstancedMesh(cabG, cabM, N), m4 = new THREE.Matrix4();
      for (let i = 0; i < N; i++) { const a = i / N * TAU; m4.makeTranslation(Math.cos(a) * R * 1.035, Math.sin(a) * R * 1.035, 0); cabs.setMatrixAt(i, m4); }
      spin.add(cabs);
      // A-frame legs and hub go into the static batch
      const rot = o.rot || 0, P = local(o.x, y + R + (o.clear || 6), o.z, rot), th = R * 0.03 + 0.4;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) kit.beam({ from: P(0, 0, sz * R * 0.05), to: P(sx * R * 0.42, -R - (o.clear || 6) - 1, sz * R * 0.16), thick: th, color: lit ? '#8a8f9c' : '#e6e7ea', lit: 0.6 });
      kit.beam({ from: P(0, 0, -R * 0.07), to: P(0, 0, R * 0.07), thick: R * 0.07, color: '#c9ccd2', lit: 0.6, caps: true });
      g.name = 'landmark:wheel'; own.push(rim.geometry, lg, cabG, mat, lm, cabM);
      addObject(g, { update: dt => { spin.rotation.z += dt * (o.speed === undefined ? 0.035 : o.speed); } });
      reserve.add(o.x, o.z, R * 0.6);
      return g;
    },

    // ------------------------------------------------------------------ your own objects
    // add any THREE.Object3D (animated or with its own material). Counts towards the draw call budget. opts: { update(dt, camera), far /* hide beyond metres */, dispose[] }
    object(obj, opts = {}) { addObject(obj, opts); return obj; },
    // distance beyond which the place's batched meshes are hidden (default: never on high, 4500 m med, 3000 m low). near-flagged detail: 700 m.
    setCull(farDist, nearDist) { if (farDist) cull.far = farDist; if (nearDist) cull.near = nearDist; },
    // size in metres of the grid cells the static geometry is merged into (far batch, near-flagged detail). Call before building anything.
    setChunk(farSize, nearSize) { if (far.buckets.size || near.buckets.size) { warn('setChunk after geometry was added: ignored'); return; } if (farSize) far.chunk = farSize; if (nearSize) near.chunk = nearSize; },
    warn,
  };

  // ---------------------------------------------------------------------------------------------- internals
  const cull = { far: q3(3000, 4500, Infinity), near: q3(450, 600, 800) };
  const glows = [];
  function rectPts(x, z, w, d, rot) { const sn = Math.sin(rot), cs = Math.cos(rot); return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * w / 2 * cs + b * d / 2 * sn, z - a * w / 2 * sn + b * d / 2 * cs]); }
  function addObject(obj, opts) {
    group.add(obj); objects.push({ obj, far: opts.far || 0, c: null });
    if (opts.update) dyn.push(opts.update);
    if (opts.dispose) own.push(...opts.dispose);
    let n = 0; obj.traverse(m => { if (m.isMesh || m.isLine || m.isPoints) n++; }); stats.objects += n;
  }
  let waterM = null;
  function waterMat(color) {
    if (waterM && !color) return waterM;
    const nm = host.rippleNormal ? host.rippleNormal() : null; if (nm) { nm.repeat.set(1, 1); own.push(nm); dyn.push(dt => { nm.offset.x = (nm.offset.x + dt * 0.006) % 1; nm.offset.y = (nm.offset.y + dt * 0.0035) % 1; }); }
    const m = new THREE.MeshStandardMaterial({ color: color || (night ? 0x060b12 : 0x175f86), roughness: 0.22, metalness: 0.05, normalMap: nm, normalScale: new THREE.Vector2(0.16, 0.16), envMapIntensity: night ? 1.4 : 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    own.push(m); if (!color) waterM = m; return m;
  }
  let lab = null;
  function labels() {
    if (lab) return lab;
    const W = quality === 'low' ? 1024 : 2048, H = W / 2, cv = canvas(W, H), g = cv.getContext('2d'); let x = 0, y = 0, rowH = 0; const seen = new Map();
    lab = {
      canvas: cv, tex: null,
      draw(text, aspect, color, bg, font, weight) {
        const key = [text, aspect.toFixed(2), color, bg, font, weight].join('|'); if (seen.has(key)) return seen.get(key);
        const ch = Math.round(H / 12), cw = Math.min(W, Math.round(ch * aspect));
        if (x + cw > W) { x = 0; y += rowH + 2; rowH = 0; }
        if (y + ch > H) { warn('label atlas is full: ' + text); return [0, 0, 0.001, 0.001]; }
        if (bg) { g.fillStyle = bg; g.fillRect(x, y, cw, ch); }
        g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
        let fs = ch * 0.68; const fam = font || '"Helvetica Neue", Arial, sans-serif'; g.font = `${weight || 700} ${fs}px ${fam}`;
        const m = g.measureText(text).width; if (m > cw * 0.92) { fs *= cw * 0.92 / m; g.font = `${weight || 700} ${fs}px ${fam}`; }
        g.fillText(text, x + cw / 2, y + ch * 0.54);
        const uv = [(x + 1) / W, 1 - (y + ch - 1) / H, (x + cw - 1) / W, 1 - (y + 1) / H];
        x += cw + 2; rowH = Math.max(rowH, ch); seen.set(key, uv); return uv;
      },
    };
    return lab;
  }

  kit.styles = styles;
  // build the meshes. mats / flags are track.js's; the kit adds its own few.
  kit.finish = (mats, flags) => {
    const m = { ...mats }, f = { ...flags, pk_metal: { cast: !night }, pk_glass: { cast: !night }, pk_label: { cast: false, order: 1 }, pk_labelglow: { cast: false, order: 1 } };
    if (stone) {
      const maps = ashlarMaps(quality);
      m.pk_ashlar = new THREE.MeshStandardMaterial({ ...maps, color: new THREE.Color(1.25, 1.25, 1.25), vertexColors: true, roughness: 0.93 });
      f.pk_ashlar = { cast: !night };
      own.push(maps.map, maps.normalMap, m.pk_ashlar);
      stone = null;
    }
    if (lab) {
      lab.tex = toTex(lab.canvas, { repeat: false, aniso: 4 }); own.push(lab.tex);
      m.pk_label = new THREE.MeshStandardMaterial({ map: lab.tex, roughness: 0.6, transparent: true, alphaTest: 0.35, emissive: 0xffffff, emissiveMap: lab.tex, emissiveIntensity: night ? 0.25 : 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      m.pk_labelglow = new THREE.MeshBasicMaterial({ map: lab.tex, transparent: true, alphaTest: 0.35, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      own.push(m.pk_label, m.pk_labelglow);
    }
    const gf = new THREE.Group(), gn = new THREE.Group(); gf.name = 'place-far'; gn.name = 'place-near'; group.add(gf, gn);
    const a = far.build(gf, m, f), b = near.build(gn, m, f);
    kit.chunks = [...gf.children.map(o => ({ obj: o, far: cull.far })), ...gn.children.map(o => ({ obj: o, far: cull.near }))];
    for (const c of kit.chunks) c.c = c.obj.geometry.boundingSphere;
    if (glows.length) {
      // one Points object per size class
      const by = new Map(); for (const g of glows) { const k = Math.round(g.size / 4) * 4 || 4; if (!by.has(k)) by.set(k, []); by.get(k).push(g); }
      for (const [size, list] of by) {
        const g = new THREE.BufferGeometry(), pos = [], col = []; for (const q of list) { pos.push(q.p[0], q.p[1], q.p[2]); col.push(q.c[0], q.c[1], q.c[2]); }
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeBoundingSphere();
        const pm = new THREE.PointsMaterial({ map: host.glowTex || null, size, sizeAttenuation: true, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.9 });
        const pts = new THREE.Points(g, pm); pts.name = 'place-glow'; pts.renderOrder = 6; addObject(pts, {}); own.push(g, pm);
      }
    }
    for (const o of objects) if (o.far && !o.c) { const bx = new THREE.Box3().setFromObject(o.obj), sp = new THREE.Sphere(); bx.getBoundingSphere(sp); o.c = sp; }
    stats.calls = a.meshes + b.meshes + stats.objects; stats.tris = a.tris + b.tris;
    for (const o of objects) o.obj.traverse(q => { const g = q.geometry; if (g && (q.isMesh)) stats.tris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (q.isInstancedMesh ? q.count : 1); });
    stats.tris = Math.round(stats.tris);
    return stats;
  };
  let tick = 0;
  kit.update = (dt, camera) => {
    for (const fn of dyn) fn(dt, camera);
    if (!camera || (tick++ & 7)) return;
    const p = camera.position;
    if (kit.chunks) for (let i = 0; i < kit.chunks.length; i++) {
      const c = kit.chunks[i];
      if (c.far === Infinity) continue;
      const d = c.c.center.distanceTo(p) - c.c.radius;
      const nextVis = d < c.far;
      if (POPIN_AUDIT_ON && nextVis !== c.obj.visible) {
        const g = c.obj.geometry;
        const tris = g ? (g.index ? ((g.index.count / 3) | 0) : (g.attributes && g.attributes.position ? ((g.attributes.position.count / 3) | 0) : 0)) : 0;
        logPopinEvent({
          kind: 'vis_toggle',
          cls: 'place_chunk',
          id: c.obj.name || `place_chunk_${i}`,
          pos: [c.c.center.x, c.c.center.y, c.c.center.z],
          radius: c.c.radius,
          height: Math.min(40, Math.max(4, c.c.radius * 0.65)),
          visBefore: c.obj.visible,
          visAfter: nextVis,
          trisBefore: c.obj.visible ? tris : 0,
          trisAfter: nextVis ? tris : 0,
        });
      }
      c.obj.visible = nextVis;
    }
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i];
      if (o.far && o.c) {
        const nextVis = o.c.center.distanceTo(p) - o.c.radius < o.far;
        if (POPIN_AUDIT_ON && nextVis !== o.obj.visible) {
          logPopinEvent({
            kind: 'vis_toggle',
            cls: 'place_obj',
            id: o.obj.name || `place_obj_${i}`,
            pos: [o.c.center.x, o.c.center.y, o.c.center.z],
            radius: o.c.radius,
            height: Math.min(45, Math.max(4, o.c.radius * 0.8)),
            visBefore: o.obj.visible,
            visAfter: nextVis,
            trisBefore: 0,
            trisAfter: 0,
          });
        }
        o.obj.visible = nextVis;
      }
    }
  };
  kit.dispose = () => {
    group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    for (const o of own) o && o.dispose && o.dispose();
    group.removeFromParent();
  };
  return kit;
}
