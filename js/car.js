// F1 26 car: procedural 2026-regulation Formula 1 car (Three.js 0.160), three LODs, shared geometry, per-team livery atlas.
// Owner: car_modeler. Contract: see CONTRACT.md ("Car").
// Car local frame: +Z forward, +X left, +Y up, origin on the ground under the middle of the wheelbase.
import * as THREE from 'three';
import { teamById, driverById } from './data/season.js';
import { frameUV, gloveUV, GLOVE_PLAIN, getLivery, preloadLiveryAssets, getWheelMaterials, acquireWheels, releaseWheels, WHEEL_UV, holdHue, HALO_RING, haloFrontFaces, WHEEL_TOP } from './livery.js';
import { createHelmet, preloadHelmetAssets } from './helmet.js';
import { resolveSlots, lookOf, paintOf } from './livery-slots.js';
import { loadVehicleAssets, isVehicleReady, createVehicle } from './drive/vehicle.js';

// ---------------------------------------------------------------------------------------------------------
// Dimensions (2026 technical regulations: 3400 mm wheelbase, 1900 mm wide, 18 inch rims, narrower tyres)
// ---------------------------------------------------------------------------------------------------------
const WB = 3.4, AX_F = WB / 2, AX_R = -WB / 2;
const TYRE = {
  f: { w: 0.280, R: 0.3525, x: 0.95 - 0.140 },
  r: { w: 0.375, R: 0.360, x: 0.95 - 0.1875 },
};
const R_RIM = 0.2286;
export const CAR_DIMS = { length: 5.50, width: 1.90, wheelbase: WB, track: TYRE.f.x * 2, trackRear: TYRE.r.x * 2, height: 1.05, wheelRadiusFront: TYRE.f.R, wheelRadiusRear: TYRE.r.R };
const HELMET_POS = [0, 0.700, 0.12];

// ---------------------------------------------------------------------------------------------------------
// Small geometry toolkit. A "part" is { p:[xyz...], n:[xyz...], i:[tri indices], p2?:[xyz...] (morph target) }.
// ---------------------------------------------------------------------------------------------------------
function pchip(xs, ys) {
  const n = xs.length, h = [], d = [], m = new Array(n);
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  return x => {
    if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (x > xs[i + 1]) i++;
    const t = (x - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1];
  };
}
/** Interpolates rows of numbers [x, v1, v2, ...] (x ascending) column by column. Returns f(x) -> [v1, v2, ...]. */
function table(rows) {
  const xs = rows.map(r => r[0]); const fs = [];
  for (let c = 1; c < rows[0].length; c++) fs.push(pchip(xs, rows.map(r => r[c])));
  return x => fs.map(f => f(x));
}
/** Closed smooth ring through a corner polygon: every corner is split in two control points (rho = corner radius factor), periodic cubic B-spline. */
function ringFromCorners(corners, rho, M) {
  const nc = corners.length, ctrl = [];
  for (let i = 0; i < nc; i++) {
    const c = corners[i], a = corners[(i + nc - 1) % nc], b = corners[(i + 1) % nc];
    const r = Array.isArray(rho) ? rho[i] : rho;
    ctrl.push([c[0] + (a[0] - c[0]) * r, c[1] + (a[1] - c[1]) * r], [c[0] + (b[0] - c[0]) * r, c[1] + (b[1] - c[1]) * r]);
  }
  const n = ctrl.length, out = [];
  for (let k = 0; k < n; k++) {
    const p0 = ctrl[(k + n - 1) % n], p1 = ctrl[k], p2 = ctrl[(k + 1) % n], p3 = ctrl[(k + 2) % n];
    for (let j = 0; j < M; j++) {
      const t = j / M, t2 = t * t, t3 = t2 * t;
      const b0 = (1 - 3 * t + 3 * t2 - t3) / 6, b1 = (4 - 6 * t2 + 3 * t3) / 6, b2 = (1 + 3 * t + 3 * t2 - 3 * t3) / 6, b3 = t3 / 6;
      out.push([b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0], b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1]]);
    }
  }
  return out;
}
function fixWinding(part) {
  const p = part.p, n = part.n, ix = part.i;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const sx = n[a] + n[b] + n[c], sy = n[a + 1] + n[b + 1] + n[c + 1], sz = n[a + 2] + n[b + 2] + n[c + 2];
    if (gx * sx + gy * sy + gz * sz < 0) { const k = ix[t + 1]; ix[t + 1] = ix[t + 2]; ix[t + 2] = k; }
  }
  return part;
}
/** Lofts closed (or open) rings of [x,y,z] into a smooth skin. o: { open, capA, capB, rings2 (morph target rings) } */
function loft(rings, o = {}) {
  const R = rings.length, N = rings[0].length, part = { p: [], n: [], i: [] };
  const wrap = !o.open;
  for (let i = 0; i < R; i++) for (let j = 0; j < N; j++) { const q = rings[i][j]; part.p.push(q[0], q[1], q[2]); }
  if (o.rings2) { part.p2 = []; for (let i = 0; i < R; i++) for (let j = 0; j < N; j++) { const q = o.rings2[i][j]; part.p2.push(q[0], q[1], q[2]); } }
  const P = (i, j) => rings[Math.max(0, Math.min(R - 1, i))][wrap ? (j + N) % N : Math.max(0, Math.min(N - 1, j))];
  const cen = rings.map(r => { let x = 0, y = 0, z = 0; for (const q of r) { x += q[0]; y += q[1]; z += q[2]; } return [x / N, y / N, z / N]; });
  let orient = 0; const nn = new Float32Array(R * N * 3);
  for (let i = 0; i < R; i++) for (let j = 0; j < N; j++) {
    const a = P(i, j + 1), b = P(i, j - 1), c = P(i + 1, j), d = P(i - 1, j);
    const ux = a[0] - b[0], uy = a[1] - b[1], uz = a[2] - b[2], vx = c[0] - d[0], vy = c[1] - d[1], vz = c[2] - d[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz);
    const k = (i * N + j) * 3;
    if (l > 1e-10) { nx /= l; ny /= l; nz /= l; const q = rings[i][j]; orient += nx * (q[0] - cen[i][0]) + ny * (q[1] - cen[i][1]) + nz * (q[2] - cen[i][2]); }
    else { nx = ny = nz = 0; }
    nn[k] = nx; nn[k + 1] = ny; nn[k + 2] = nz;
  }
  const s = orient < 0 ? -1 : 1;
  for (let i = 0; i < R; i++) for (let j = 0; j < N; j++) {
    const k = (i * N + j) * 3;
    if (nn[k] === 0 && nn[k + 1] === 0 && nn[k + 2] === 0) {               // degenerate (collapsed ring): borrow from the neighbour station or point away from the ring centre
      const i2 = i === 0 ? 1 : i - 1, k2 = (i2 * N + j) * 3;
      if (nn[k2] || nn[k2 + 1] || nn[k2 + 2]) { nn[k] = nn[k2] * s; nn[k + 1] = nn[k2 + 1] * s; nn[k + 2] = nn[k2 + 2] * s; }
      else { nn[k + 1] = 1; }
      part.n.push(nn[k] * s, nn[k + 1] * s, nn[k + 2] * s);
    } else part.n.push(nn[k] * s, nn[k + 1] * s, nn[k + 2] * s);
  }
  const jMax = wrap ? N : N - 1;
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < jMax; j++) {
    const a = i * N + j, b = i * N + (j + 1) % N, c = (i + 1) * N + j, d = (i + 1) * N + (j + 1) % N;
    part.i.push(a, c, b, b, c, d);
  }
  const cap = (ri, sign) => {
    const base = part.p.length / 3, r = rings[ri], c = cen[ri];
    // flat normal from the loft direction
    const o2 = rings[ri === 0 ? 1 : R - 2], c2 = [0, 0, 0]; for (const q of o2) { c2[0] += q[0] / N; c2[1] += q[1] / N; c2[2] += q[2] / N; }
    let nx = c[0] - c2[0], ny = c[1] - c2[1], nz = c[2] - c2[2]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    part.p.push(c[0], c[1], c[2]); part.n.push(nx, ny, nz);
    if (part.p2) { const r2 = o.rings2[ri]; let x = 0, y = 0, z = 0; for (const q of r2) { x += q[0] / N; y += q[1] / N; z += q[2] / N; } part.p2.push(x, y, z); }
    for (let j = 0; j < N; j++) { part.p.push(r[j][0], r[j][1], r[j][2]); part.n.push(nx, ny, nz); if (part.p2) { const q = o.rings2[ri][j]; part.p2.push(q[0], q[1], q[2]); } }
    for (let j = 0; j < N; j++) part.i.push(base, base + 1 + j, base + 1 + (j + 1) % N);
    void sign;
  };
  if (o.capA) cap(0); if (o.capB) cap(R - 1);
  return fixWinding(part);
}
/** Extruded flat plate. outline: [[u,v],...] in the plane, map(u,v,w) -> [x,y,z] with w = -t/2..t/2 across the thickness. */
function plate(outline, thick, map) {
  const part = { p: [], n: [], i: [] };
  const tris = THREE.ShapeUtils.triangulateShape(outline.map(q => new THREE.Vector2(q[0], q[1])), []);
  const o0 = map(0, 0, 0), o1 = map(0, 0, 1); const nw = [o1[0] - o0[0], o1[1] - o0[1], o1[2] - o0[2]];
  for (const side of [1, -1]) {
    const base = part.p.length / 3;
    for (const q of outline) { const v = map(q[0], q[1], side * thick / 2); part.p.push(v[0], v[1], v[2]); part.n.push(nw[0] * side, nw[1] * side, nw[2] * side); }
    for (const t of tris) part.i.push(base + t[0], base + t[1], base + t[2]);
  }
  const N = outline.length;
  for (let j = 0; j < N; j++) {
    const a = outline[j], b = outline[(j + 1) % N];
    const A0 = map(a[0], a[1], -thick / 2), A1 = map(a[0], a[1], thick / 2), B0 = map(b[0], b[1], -thick / 2), B1 = map(b[0], b[1], thick / 2);
    const ex = B0[0] - A0[0], ey = B0[1] - A0[1], ez = B0[2] - A0[2];
    let nx = ey * nw[2] - ez * nw[1], ny = ez * nw[0] - ex * nw[2], nz = ex * nw[1] - ey * nw[0]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    // make it point away from the outline centre
    const base = part.p.length / 3;
    for (const v of [A0, A1, B0, B1]) { part.p.push(v[0], v[1], v[2]); part.n.push(nx, ny, nz); }
    part.i.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  // edge normals: flip those that point inwards
  let cx = 0, cy = 0, cz = 0; const nv = part.p.length / 3; for (let k = 0; k < nv; k++) { cx += part.p[k * 3] / nv; cy += part.p[k * 3 + 1] / nv; cz += part.p[k * 3 + 2] / nv; }
  for (let k = 2 * N; k < nv; k++) { const d = (part.p[k * 3] - cx) * part.n[k * 3] + (part.p[k * 3 + 1] - cy) * part.n[k * 3 + 1] + (part.p[k * 3 + 2] - cz) * part.n[k * 3 + 2]; if (d < 0) { part.n[k * 3] *= -1; part.n[k * 3 + 1] *= -1; part.n[k * 3 + 2] *= -1; } }
  return fixWinding(part);
}
function box(cx, cy, cz, sx, sy, sz, rotY = 0, rotX = 0) {
  const part = { p: [], n: [], i: [] }; const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const faces = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const cy_ = Math.cos(rotY), sy_ = Math.sin(rotY), cx_ = Math.cos(rotX), sx_ = Math.sin(rotX);
  const rot = (x, y, z) => { const y1 = y * cx_ - z * sx_, z1 = y * sx_ + z * cx_; return [x * cy_ + z1 * sy_, y1, -x * sy_ + z1 * cy_]; };
  for (const f of faces) {
    const u = f[0] ? [0, 1, 0] : [1, 0, 0], v = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
    const base = part.p.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const q = rot((f[0] + u[0] * a + v[0] * b) * hx, (f[1] + u[1] * a + v[1] * b) * hy, (f[2] + u[2] * a + v[2] * b) * hz);
      const nq = rot(f[0], f[1], f[2]);
      part.p.push(cx + q[0], cy + q[1], cz + q[2]); part.n.push(nq[0], nq[1], nq[2]);
    }
    part.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return fixWinding(part);
}
const V = (a, b, c) => new THREE.Vector3(a, b, c);
/** Tube with an elliptical section swept along points. rad(t) -> [rWide, rThin]; ref = direction of the wide axis. */
function tube(points, rad, seg, ref = V(0, 1, 0), o = {}) {
  const rings = [], n = points.length, T = new THREE.Vector3(), W = new THREE.Vector3(), B = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
    T.subVectors(b, a).normalize();
    W.copy(ref).addScaledVector(T, -ref.dot(T)); if (W.lengthSq() < 1e-8) W.set(1, 0, 0).addScaledVector(T, -T.x); W.normalize();
    B.crossVectors(T, W).normalize();
    const r = typeof rad === 'function' ? rad(i / (n - 1)) : rad, ring = [];
    for (let j = 0; j < seg; j++) {
      const a2 = j / seg * Math.PI * 2, cw = Math.cos(a2) * r[0], ct = Math.sin(a2) * r[1], p = points[i];
      ring.push([p.x + W.x * cw + B.x * ct, p.y + W.y * cw + B.y * ct, p.z + W.z * cw + B.z * ct]);
    }
    rings.push(ring);
  }
  return loft(rings, { capA: o.capA, capB: o.capB });
}
/** Surface of revolution around the X axis. profile: [[a (axial x), r], ...]. uv(k, j) optional -> [u, v]. */
function latheX(profile, seg, uvFn) {
  const part = { p: [], n: [], i: [], uv: uvFn ? [] : null }, K = profile.length;
  for (let k = 0; k < K; k++) {
    const a = profile[Math.max(0, k - 1)], b = profile[Math.min(K - 1, k + 1)];
    let ta = b[0] - a[0], tr = b[1] - a[1]; const l = Math.hypot(ta, tr) || 1; ta /= l; tr /= l;
    const na = -tr, nr = ta;                                                    // outward when the profile runs with increasing a on the outside
    for (let j = 0; j <= seg; j++) {
      const ang = j / seg * Math.PI * 2, c = Math.cos(ang), s = Math.sin(ang), r = profile[k][1];
      part.p.push(profile[k][0], r * c, r * s); part.n.push(na, nr * c, nr * s);
      if (uvFn) { const q = uvFn(k, j / seg); part.uv.push(q[0], q[1]); }
    }
  }
  for (let k = 0; k < K - 1; k++) for (let j = 0; j < seg; j++) {
    const a = k * (seg + 1) + j, b = a + 1, c = a + seg + 1, d = c + 1;
    part.i.push(a, c, b, b, c, d);
  }
  return part;
}
function mirrorX(part) {
  const q = { p: part.p.slice(), n: part.n.slice(), i: part.i.slice() };
  for (let k = 0; k < q.p.length; k += 3) { q.p[k] = -q.p[k]; q.n[k] = -q.n[k]; }
  if (part.p2) { q.p2 = part.p2.slice(); for (let k = 0; k < q.p2.length; k += 3) q.p2[k] = -q.p2[k]; }
  if (part.uv) q.uv = part.uv.slice();
  for (let t = 0; t < q.i.length; t += 3) { const k = q.i[t + 1]; q.i[t + 1] = q.i[t + 2]; q.i[t + 2] = k; }
  return q;
}
function flipNormals(part) { for (let k = 0; k < part.n.length; k++) part.n[k] = -part.n[k]; for (let t = 0; t < part.i.length; t += 3) { const k = part.i[t + 1]; part.i[t + 1] = part.i[t + 2]; part.i[t + 2] = k; } return part; }
function transform(part, m4) {
  const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m4);
  for (let k = 0; k < part.p.length; k += 3) {
    v.set(part.p[k], part.p[k + 1], part.p[k + 2]).applyMatrix4(m4); part.p[k] = v.x; part.p[k + 1] = v.y; part.p[k + 2] = v.z;
    v.set(part.n[k], part.n[k + 1], part.n[k + 2]).applyMatrix3(nm).normalize(); part.n[k] = v.x; part.n[k + 1] = v.y; part.n[k + 2] = v.z;
  }
  return part;
}

// ---- sinks: accumulate parts into one buffer per material ----
class Sink {
  constructor(kind) { this.kind = kind; this.p = []; this.n = []; this.uv = []; this.c = []; this.i = []; this.p2 = null; }
  get tris() { return this.i.length / 3; }
}
const AUTO = (nx, ny, nz, cx) => ny > 0.55 ? 'T' : ((nx > 0.04 || (nx >= -0.04 && cx > 0)) ? 'L' : 'R');
// sidepods: the outboard shoulder keeps the side artwork further up, so a sponsor logo on the flank is not cut where the skin rolls over
const POD_CHART = (nx, ny, nz, cx) => (ny > 0.8 || (ny > 0.55 && nx * (cx > 0 ? 1 : -1) <= 0.04)) ? 'T' : AUTO(Math.abs(nx) > 0.04 ? nx : (cx > 0 ? 1 : -1), 0, nz, cx);
// nose cone (ahead of the front axle line) and engine cover with the airbox (behind the cockpit): the rounded shoulders keep the side
// artwork, so a partner logo on the nose flank or on the airbox is not cut where the skin rolls over towards the top
// the tail under the rear wing takes its top from the side artwork too: the main plane above it has those texels of the top view
// (slot rearWingMain), and a slice of that logo must not show again on the crash structure
const SPINE_CHART = (nx, ny, nz, cx, cy, cz) => (cz < -1.80 && ny > 0.55) ? ((nx > 0.001 || (nx >= -0.001 && cx > 0)) ? 'L' : 'R') : ((((cz > 1.95 && cz < 2.62) || cz < -0.36) && ny > 0.55 && ny <= 0.82 && Math.abs(nx) > 0.3) ? (nx > 0 ? 'L' : 'R') : AUTO(nx, ny, nz, cx));
// endplates: the outer face carries the side artwork, the inner face is plain paint (otherwise the far plate would show the logo a second time)
// (the front wing plates since update 11: their inner face has a frame of its own, FI, plain paint until fwEndplateInner is sold)
const innerPlain = (sgn, pre) => (nx, ny, nz, cx) => (nx * sgn < -0.5 ? (pre === 'FW' ? 'FI' : pre + (sgn > 0 ? 'L' : 'R')) : AUTO(nx, ny, nz, cx));
// halo ring: the outward flank of each arm along the cockpit has the straightened frame HS (slot haloSide), the face of the front hoop
// towards the driver the straightened frame HF (update 16: slots haloFront, haloFrontLeft, haloFrontRight), the rest stays in the top view H
const HALO_CHART = (nx, ny, nz, cx, cy, cz) => (cz < 0.62 && Math.abs(cx) > 0.2 && nx * (cx > 0 ? 1 : -1) > 0.55) ? 'HS' : haloFrontFaces(nx, ny, nz, cx, cy, cz) ? 'HF' : 'H';
const _uv = [0, 0];
/** Adds a part to a livery sink. chart: frame name or function(face normal, centroid) -> frame name. Vertices are split per chart. */
function emitPaint(sink, part, chart = AUTO) {
  const p = part.p, n = part.n, ix = part.i, remap = new Map(), fn = typeof chart === 'function' ? chart : null;
  const morph = sink.p2 != null;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    let frame = chart;
    if (fn) {
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      let gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx; const l = Math.hypot(gx, gy, gz);
      if (l < 1e-12) continue;
      gx /= l; gy /= l; gz /= l;
      frame = fn(gx, gy, gz, (p[a] + p[b] + p[c]) / 3, (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3);
    }
    for (let k = 0; k < 3; k++) {
      const vi = ix[t + k], key = vi + '|' + frame; let ni = remap.get(key);
      if (ni === undefined) {
        ni = sink.p.length / 3; remap.set(key, ni);
        const o = vi * 3; sink.p.push(p[o], p[o + 1], p[o + 2]); sink.n.push(n[o], n[o + 1], n[o + 2]);
        if (frame.charCodeAt(1) === 45) frameUV(frame[0], -p[o], p[o + 1], p[o + 2], _uv);      // 'W-': same artwork read from the other face (x negated so it is not mirrored)
        else frameUV(frame, p[o], p[o + 1], p[o + 2], _uv);
        sink.uv.push(_uv[0], _uv[1]);
        if (morph) { const s = part.p2 || p; sink.p2.push(s[o], s[o + 1], s[o + 2]); }
      }
      sink.i.push(ni);
    }
  }
}
const _col = new THREE.Color();
/** Adds a part to a vertex-colour sink (carbon, metal, rubber bits). */
function emitMisc(sink, part, color) {
  _col.set(color); const base = sink.p.length / 3;
  for (let k = 0; k < part.p.length; k += 3) { sink.p.push(part.p[k], part.p[k + 1], part.p[k + 2]); sink.n.push(part.n[k], part.n[k + 1], part.n[k + 2]); sink.c.push(_col.r, _col.g, _col.b); }
  for (const v of part.i) sink.i.push(base + v);
}
/** Adds a part that already carries its own uv (wheels). */
function emitUV(sink, part, uvConst) {
  const base = sink.p.length / 3;
  for (let k = 0; k < part.p.length; k += 3) { sink.p.push(part.p[k], part.p[k + 1], part.p[k + 2]); sink.n.push(part.n[k], part.n[k + 1], part.n[k + 2]); }
  const nv = part.p.length / 3;
  for (let k = 0; k < nv; k++) { if (part.uv) sink.uv.push(part.uv[k * 2], 1 - part.uv[k * 2 + 1]); else sink.uv.push(uvConst[0], 1 - uvConst[1]); }
  for (const v of part.i) sink.i.push(base + v);
}
function toGeometry(sink) {
  const g = new THREE.BufferGeometry(), nv = sink.p.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(sink.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(sink.n, 3));
  if (sink.uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(sink.uv, 2));
  if (sink.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(sink.c, 3));
  g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(sink.i, 1) : new THREE.Uint16BufferAttribute(sink.i, 1));
  if (sink.p2) { g.morphAttributes.position = [new THREE.Float32BufferAttribute(sink.p2, 3)]; g.morphTargetsRelative = false; }
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

// ---------------------------------------------------------------------------------------------------------
// Body definition
// ---------------------------------------------------------------------------------------------------------
// Central body (nose, monocoque with the cockpit tub, roll hoop / airbox, engine cover, gearbox, crash structure).
// Columns: z | bottom corner (x,y) | belt = widest point (x,y) | top corner (x,y) | inner top point (x,y) | corner radius factor
const SPINE = [
  [-2.32, 0.035, 0.255, 0.045, 0.310, 0.032, 0.362, 0.014, 0.372, 0.40],
  [-2.02, 0.075, 0.160, 0.090, 0.290, 0.045, 0.430, 0.020, 0.445, 0.40],
  [-1.70, 0.125, 0.090, 0.150, 0.310, 0.052, 0.575, 0.025, 0.595, 0.40],
  [-1.30, 0.190, 0.075, 0.215, 0.350, 0.066, 0.725, 0.030, 0.750, 0.40],
  [-0.90, 0.240, 0.070, 0.265, 0.390, 0.082, 0.855, 0.036, 0.882, 0.40],
  [-0.50, 0.270, 0.065, 0.295, 0.410, 0.096, 0.940, 0.042, 0.970, 0.38],
  [-0.26, 0.270, 0.065, 0.305, 0.410, 0.108, 0.962, 0.048, 0.995, 0.36],
  [-0.17, 0.270, 0.065, 0.315, 0.400, 0.145, 0.890, 0.065, 0.935, 0.34],
  [-0.14, 0.270, 0.065, 0.320, 0.395, 0.205, 0.830, 0.090, 0.870, 0.30],
  [-0.10, 0.270, 0.065, 0.325, 0.390, 0.258, 0.748, 0.150, 0.520, 0.25],
  [0.05, 0.270, 0.065, 0.330, 0.380, 0.282, 0.705, 0.205, 0.440, 0.22],
  [0.40, 0.270, 0.065, 0.330, 0.370, 0.282, 0.668, 0.212, 0.420, 0.22],
  [0.78, 0.258, 0.073, 0.312, 0.370, 0.270, 0.654, 0.205, 0.450, 0.22],
  [0.82, 0.255, 0.075, 0.310, 0.370, 0.262, 0.650, 0.130, 0.668, 0.26],
  [0.95, 0.230, 0.090, 0.290, 0.370, 0.245, 0.640, 0.120, 0.660, 0.32],
  [1.30, 0.175, 0.190, 0.250, 0.390, 0.215, 0.600, 0.110, 0.622, 0.38],
  [1.70, 0.150, 0.250, 0.225, 0.385, 0.195, 0.528, 0.100, 0.550, 0.40],
  [2.10, 0.135, 0.205, 0.195, 0.310, 0.170, 0.425, 0.088, 0.443, 0.40],
  [2.50, 0.125, 0.165, 0.170, 0.235, 0.150, 0.318, 0.078, 0.332, 0.40],
  [2.82, 0.115, 0.150, 0.150, 0.190, 0.132, 0.245, 0.068, 0.256, 0.40],
  [2.95, 0.085, 0.155, 0.112, 0.184, 0.100, 0.218, 0.050, 0.226, 0.45],
  [3.00, 0.035, 0.170, 0.050, 0.186, 0.045, 0.203, 0.020, 0.207, 0.45],
];
// Sidepod (car-left; mirrored). Columns: z | inner x | bottom y at inner | bottom-outer (x,y) | belt-outer (x,y) | top-outer (x,y) | top y at inner | radius factor
const SIDEPOD = [
  [-1.72, 0.07, 0.10, 0.13, 0.10, 0.165, 0.125, 0.145, 0.155, 0.20, 0.40],
  [-1.50, 0.10, 0.08, 0.24, 0.085, 0.300, 0.150, 0.255, 0.215, 0.30, 0.40],
  [-1.20, 0.14, 0.075, 0.36, 0.080, 0.480, 0.190, 0.400, 0.295, 0.40, 0.40],
  [-0.80, 0.18, 0.075, 0.47, 0.080, 0.640, 0.240, 0.550, 0.405, 0.50, 0.38],
  [-0.30, 0.20, 0.080, 0.50, 0.100, 0.700, 0.300, 0.620, 0.505, 0.57, 0.36],
  [0.20, 0.22, 0.200, 0.52, 0.205, 0.690, 0.370, 0.630, 0.560, 0.59, 0.34],
  [0.55, 0.24, 0.290, 0.52, 0.280, 0.645, 0.405, 0.600, 0.560, 0.585, 0.30],
  [0.66, 0.26, 0.335, 0.50, 0.320, 0.605, 0.410, 0.565, 0.540, 0.565, 0.28],
];
// Floor half width by z (top view outline), then the diffuser kick
const FLOOR = [
  [-2.08, 0.50], [-1.72, 0.52], [-1.38, 0.55], [-1.30, 0.72], [-0.90, 0.775], [0.55, 0.765], [0.95, 0.62], [1.02, 0.30], [1.08, 0.15], [1.62, 0.09],
];

function zStations(keys, step) {
  const zs = [];
  for (let k = 0; k < keys.length - 1; k++) {
    const a = keys[k], b = keys[k + 1], n = Math.max(1, Math.round((b - a) / step));
    for (let j = 0; j < n; j++) zs.push(a + (b - a) * j / n);
  }
  zs.push(keys[keys.length - 1]);
  return zs;
}
function spineRing(v, M) {
  const [wb, yb, w, ym, wt, yt, wd, yd, rho] = v;
  return ringFromCorners([[wb, yb], [w, ym], [wt, yt], [wd, yd], [-wd, yd], [-wt, yt], [-w, ym], [-wb, yb]], rho, M);
}
function buildSpine(D) {
  const f = table(SPINE), zs = zStations(SPINE.map(r => r[0]), D.zStep);
  const rings = zs.map(z => spineRing(f(z), D.ringM).map(q => [q[0], q[1], z]));
  return loft(rings, { capA: true, capB: true });
}
function sidepodRing(v, M, z) {
  const [xi, ybi, xbo, ybo, xo, ym, xto, yt, yti, rho] = v;
  return ringFromCorners([[xi, ybi], [xbo, ybo], [xo, ym], [xto, yt], [xi, yti]], [0.12, rho, rho, rho, 0.12], M).map(q => [q[0], q[1], z]);
}
function buildSidepod(D) {
  const f = table(SIDEPOD), zs = zStations(SIDEPOD.map(r => r[0]), D.zStep * 1.2);
  const rings = zs.map(z => sidepodRing(f(z), D.ringM, z));
  // inlet lip: shrink the mouth a little so the recess reads
  const last = rings[rings.length - 1]; let cx = 0, cy = 0; for (const q of last) { cx += q[0] / last.length; cy += q[1] / last.length; }
  const lip = last.map(q => [cx + (q[0] - cx) * 0.86, cy + (q[1] - cy) * 0.80, q[2] + 0.004]);
  rings.push(lip);
  const skin = loft(rings, { capA: true });
  const mouth = [lip.map(q => [q[0], q[1], q[2] - 0.001]), lip.map(q => [cx + (q[0] - cx) * 0.9, cy + (q[1] - cy) * 0.9, q[2] - 0.10])];
  const recess = flipNormals(loft(mouth, { capB: true }));
  return { skin, recess };
}

// airfoil ring in the (z,y) plane at span position x. le=[z,y] leading edge, chord, alpha (rad, trailing edge up), thickness and camber ratios
function airfoil(x, le, chord, alpha, th, cam, N) {
  const ring = [], h = N / 2, ca = Math.cos(alpha), sa = Math.sin(alpha);
  const pt = (s, sgn) => {
    const t = th * chord * (1.5 * Math.sqrt(s) * (1 - s) + 0.10 * (1 - s) + 0.035), c = -cam * chord * 4 * s * (1 - s), hh = c + sgn * t, cc = s * chord;
    return [x, le[1] + cc * sa + hh * ca, le[0] - cc * ca + hh * sa];
  };
  for (let k = 0; k < h; k++) ring.push(pt(1 - k / h, 1));
  for (let k = 0; k < h; k++) ring.push(pt(k / h, -1));
  return ring;
}
const lerp = (a, b, t) => a + (b - a) * t;

// Front wing geometry description (2026: narrower, three elements, the two flaps move)
const FW = { half: 0.895, zc: 2.93, sweep: 0.34 };
function fwLE(x) { const t = Math.abs(x) / FW.half; return FW.zc - FW.sweep * (0.25 * t + 0.75 * t * t); }
function buildFrontWing(D, sinks) {
  const N = D.foilN, xs = D.spanF;
  // main plane (static)
  const main = xs.map(x => { const t = Math.abs(x) / FW.half; return airfoil(x, [fwLE(x), 0.068 + 0.012 * t], 0.235, 0.05 + 0.05 * t, 0.07, 0.05, N); });
  emitPaint(sinks.paint, loft(main, { capA: true, capB: true }));
  // two flaps per side (active)
  const flap = (sgn, e) => {
    const st = D.flapSpan.map(u => sgn * lerp(0.135, FW.half - 0.012, u));
    const mk = (open) => st.map(x => {
      const t = Math.abs(x) / FW.half, taper = 1 - 0.38 * t * t;
      if (e === 0) return airfoil(x, [fwLE(x) - 0.185, 0.098 + 0.012 * t + (open ? 0.004 : 0)], 0.165, (open ? 0.07 : 0.33) * taper + 0.03, 0.06, 0.07, N);
      return airfoil(x, [fwLE(x) - 0.325 - (open ? 0.012 : 0), (open ? 0.118 : 0.150) + 0.012 * t], 0.150, (open ? 0.08 : 0.52) * taper + 0.03, 0.06, 0.07, N);
    });
    return loft(mk(false), { capA: true, capB: true, rings2: mk(true) });
  };
  for (const sgn of [1, -1]) for (const e of [0, 1]) emitPaint(sinks.flap, flap(sgn, e));
  // endplates, footplates, dive planes
  const ep = [[2.665, 0.03], [2.665, 0.15], [2.60, 0.235], [2.46, 0.285], [2.13, 0.300], [2.095, 0.26], [2.095, 0.03]];
  for (const sgn of [1, -1]) {
    emitPaint(sinks.paint, plate(ep, 0.012, (u, v, w) => [sgn * (FW.half + 0.006) + w, v, u]), innerPlain(sgn, 'FW'));
    emitPaint(sinks.paint, box(sgn * (FW.half + 0.030), 0.036, 2.38, 0.07, 0.012, 0.56), sgn > 0 ? 'L' : 'R');
    if (D.level === 0) emitPaint(sinks.paint, plate([[2.60, 0], [2.30, 0], [2.26, 0.055], [2.52, 0.055]], 0.008, (u, v, w) => [sgn * (FW.half + 0.012 + v), 0.075 + v * 0.5 + w, u]), sgn > 0 ? 'FWL' : 'FWR');   // plain endplate paint: a side projection would smear the endplate logo across it
    // nose pylons
    emitPaint(sinks.paint, plate([[2.88, 0.085], [2.88, 0.165], [2.66, 0.185], [2.70, 0.10]], 0.016, (u, v, w) => [sgn * 0.085 + w, v, u]));
  }
}

// Rear wing (2026: three elements, no beam wing; the two upper flaps open in Straight Mode)
const RW = { half: 0.525, top: 0.925 };
function buildRearWing(D, sinks) {
  const N = D.foilN, xs = D.spanR;
  const main = xs.map(x => { const t = Math.abs(x) / RW.half, dip = 0.035 * (1 - t * t * t); return airfoil(x, [-1.995, 0.745 - dip], 0.27, 0.16 + 0.10 * (1 - t), 0.07, 0.10, N); });
  emitPaint(sinks.paint, loft(main, { capA: true, capB: true }), (nx, ny) => (ny > -0.2 ? 'T' : 'W'));
  const flap = (e) => {
    const mk = (open) => xs.map(x => {
      const t = Math.abs(x) / RW.half;
      if (e === 0) return open ? airfoil(x, [-2.215, 0.868 - 0.004 * (1 - t)], 0.165, 0.06, 0.055, 0.05, N) : airfoil(x, [-2.225, 0.795 - 0.012 * (1 - t)], 0.165, 0.62, 0.055, 0.08, N);
      return open ? airfoil(x, [-2.375, 0.884], 0.125, 0.07, 0.055, 0.05, N) : airfoil(x, [-2.372, 0.862], 0.125, 0.98, 0.055, 0.07, N);
    });
    return loft(mk(false), { capA: true, capB: true, rings2: mk(true) });
  };
  // rear faces show the wing artwork as painted (seen from behind); the upper/front faces show the same artwork un-mirrored for cameras ahead of the wing
  for (const e of [0, 1]) emitPaint(sinks.flap, flap(e), (nx, ny, nz) => (ny + nz > 0.05 ? 'W-' : 'W'));
  // gurney on the top flap
  // endplates
  const ep = [[-1.975, 0.60], [-1.935, 0.925], [-2.475, 0.925], [-2.530, 0.885], [-2.530, 0.50], [-2.490, 0.345], [-2.30, 0.320], [-2.18, 0.40], [-2.05, 0.56]];
  for (const sgn of [1, -1]) emitPaint(sinks.paint, plate(ep, 0.014, (u, v, w) => [sgn * (RW.half + 0.007) + w, v, u]), innerPlain(sgn, 'RW'));
  // swan-neck pylon
  emitPaint(sinks.paint, plate([[-1.86, 0.40], [-2.00, 0.40], [-2.16, 0.735], [-2.05, 0.735]], 0.02, (u, v, w) => [w, v, u]));
}

function buildHalo(D, sinks) {
  // ring: an aero section wider than it is tall, so it reads as a slim band from the cockpit; the pillar is a thin blade
  const half = HALO_RING.map(p => V(p[0], p[1], p[2]));      // the centre line lives in js/livery.js, which maps the front hoop from it
  const pts = half.concat(half.slice(0, -1).reverse().map(p => V(-p.x, p.y, p.z)));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const path = curve.getPoints(D.haloN);
  emitPaint(sinks.paint, tube(path, t => { const k = Math.abs(t - 0.5) * 2; return [lerp(0.0205, 0.028, k), lerp(0.034, 0.030, k)]; }, D.tubeSeg, V(0, 1, 0), { capA: true, capB: true }), HALO_CHART);
  const pil = [V(0, 0.874, 0.792), V(0, 0.815, 0.865), V(0, 0.73, 0.94), V(0, 0.645, 1.01)];
  emitPaint(sinks.paint, tube(new THREE.CatmullRomCurve3(pil).getPoints(Math.max(3, D.haloN / 4 | 0)), t => [lerp(0.030, 0.055, t), lerp(0.0095, 0.012, t)], D.tubeSeg, V(0, 0.5, 1), { capA: true }), 'H');
}

function strut(a, b, wide, thin, seg, ref = V(0, 0, 1)) {
  return tube([a, a.clone().lerp(b, 0.5), b], [wide, thin], seg, ref);
}
const CARBON = '#111113', CARBON_L = '#19191c', METAL = '#7d8088';
function buildSuspension(D, sinks) {
  const S = sinks.misc, seg = D.strutSeg;
  const arms = [
    // front: upper wishbone, lower wishbone, pushrod, track rod
    [V(0.665, 0.505, 1.70), V(0.150, 0.500, 2.02)], [V(0.665, 0.505, 1.70), V(0.195, 0.530, 1.34)],
    [V(0.665, 0.215, 1.70), V(0.115, 0.265, 2.00)], [V(0.665, 0.215, 1.70), V(0.170, 0.215, 1.36)],
    [V(0.640, 0.235, 1.70), V(0.175, 0.535, 1.60)],
    // rear: upper, lower, pull rod
    [V(0.585, 0.500, -1.70), V(0.160, 0.470, -1.32)], [V(0.585, 0.500, -1.70), V(0.085, 0.420, -2.00)],
    [V(0.585, 0.205, -1.70), V(0.175, 0.180, -1.30)], [V(0.585, 0.205, -1.70), V(0.075, 0.215, -2.02)],
    [V(0.570, 0.480, -1.70), V(0.150, 0.215, -1.50)],
  ];
  if (D.level === 0) arms.push([V(0.650, 0.360, 1.83), V(0.150, 0.420, 1.88)], [V(0.575, 0.36, -1.84), V(0.09, 0.34, -1.92)]);
  for (const [a, b] of arms) for (const sgn of [1, -1]) {
    const part = strut(V(a.x * sgn, a.y, a.z), V(b.x * sgn, b.y, b.z), 0.034, 0.008, seg);
    emitMisc(S, part, CARBON);
  }
  // driveshafts
  for (const sgn of [1, -1]) emitMisc(S, tube([V(sgn * 0.60, 0.36, -1.70), V(sgn * 0.10, 0.335, -1.70)], [0.02, 0.02], Math.max(5, seg)), '#2a2a2e');
}

function buildFloor(D, sinks) {
  const S = sinks.misc;
  const hw = pchipPairs(FLOOR);
  const zs = zStations(FLOOR.map(r => r[0]), 0.25);
  const rings = zs.map(z => {
    const w = hw(z), kick = z < -1.72 ? Math.pow((-1.72 - z) / 0.36, 1.35) * 0.215 : 0;
    const y0 = 0.046 + kick, y1 = 0.078 + kick;
    return ringFromCorners([[w, y0], [w, y1], [-w, y1], [-w, y0]], 0.06, 1).map(q => [q[0], q[1], z]);
  });
  emitMisc(S, loft(rings, { capA: true, capB: true }), CARBON);
  // plank
  emitMisc(S, box(0, 0.039, -0.1, 0.30, 0.012, 3.0), '#3b2c1f');
  if (D.level > 1) return;
  // diffuser strakes and side walls
  for (const x of [-0.5, -0.27, 0.27, 0.5]) emitMisc(S, plate([[-1.74, 0.05], [-2.08, 0.05], [-2.08, 0.27], [-1.80, 0.09]], 0.008, (u, v, w) => [x + w, v, u]), CARBON_L);
  // raised floor edge with a cut, both sides
  for (const sgn of [1, -1]) {
    emitMisc(S, plate([[0.50, 0], [-0.95, 0], [-0.95, 0.03], [0.35, 0.03]], 0.006, (u, v, w) => [sgn * (0.772 + v * 0.3), 0.082 + v * 1.4 + w, u]), CARBON_L);
    // in-washing floor boards behind the front wheels (2026)
    if (D.level === 0) {
      for (let k = 0; k < 3; k++) {
        const x0 = 0.36 + k * 0.11;
        const fence = plate([[1.04, 0.075], [0.82, 0.075], [0.80, 0.14 + k * 0.022], [0.96, 0.19 + k * 0.022], [1.05, 0.15]], 0.006, (u, v, w) => [sgn * (x0 + (1.04 - u) * 0.22 + w), v, u]);
        // the outer face of the outermost fence is a sponsor position (slot bargeboard): it reads its own patch of the atlas
        if (k === 2) emitPaint(sinks.paint, fence, nx => (nx * sgn > 0.5 ? (sgn > 0 ? 'BL' : 'BR') : 'FNC'));
        else emitMisc(S, fence, CARBON_L);
      }
    }
  }
}
function pchipPairs(rows) { return pchip(rows.map(r => r[0]), rows.map(r => r[1])); }

function ellipsoid(cx, cy, cz, rx, ry, rz, seg) {
  const rings = [];
  for (let i = 1; i < seg; i++) { const a = i / seg * Math.PI, ring = []; for (let j = 0; j < seg * 2; j++) { const b = j / (seg * 2) * Math.PI * 2; ring.push([cx + rx * Math.sin(a) * Math.cos(b), cy + ry * Math.cos(a), cz + rz * Math.sin(a) * Math.sin(b)]); } rings.push(ring); }
  return loft(rings, { capA: true, capB: true });
}

function buildDetails(D, sinks) {
  const S = sinks.misc, P = sinks.paint;
  // engine cover shark fin
  emitPaint(P, plate([[-0.42, 0.955], [-1.80, 0.835], [-1.865, 0.60], [-1.30, 0.735], [-0.90, 0.865], [-0.50, 0.95]], 0.014, (u, v, w) => [w, v, u]));
  // airbox inlet (dark), T-cam is a separate mesh
  { const part = { p: [], n: [], i: [] }, c = [0, 0.925, -0.165], n = [0, 0.42, 0.907], N = 14;
    part.p.push(c[0], c[1], c[2]); part.n.push(n[0], n[1], n[2]);
    for (let j = 0; j < N; j++) { const a = j / N * Math.PI * 2, u = Math.cos(a) * 0.082, v = Math.sin(a) * 0.050; part.p.push(u, c[1] + v * 0.907 + (Math.abs(u) > 0.05 ? -0.012 : 0), c[2] - v * 0.42 - Math.abs(u) * 0.25); part.n.push(n[0], n[1], n[2]); }
    for (let j = 0; j < N; j++) part.i.push(0, 1 + j, 1 + (j + 1) % N);
    emitMisc(S, fixWinding(part), '#050506'); }
  // mirrors with stalks (beside the front of the cockpit, in the driver's field of view)
  for (const sgn of [1, -1]) {
    const mx = sgn * 0.452, my = 0.712, mz = 0.80;
    // the housing faces forward: its front is painted from the mirror frame of the atlas (sponsor slot "mirror"), the rest from the side view
    emitPaint(P, ellipsoid(mx, my, mz, 0.080, 0.036, 0.036, D.level === 0 ? 7 : 4), (nx, ny, nz) => nz > -0.12 ? 'M' : (sgn > 0 ? 'L' : 'R'));
    if (D.level === 0) {
      emitMisc(S, box(mx, my, mz - 0.031, 0.136, 0.052, 0.006), '#05070a');                     // bezel
      emitMisc(S, box(mx, my + 0.008, mz - 0.034, 0.124, 0.024, 0.004), '#9db6cc');             // glass: sky half
      emitMisc(S, box(mx, my - 0.013, mz - 0.034, 0.124, 0.018, 0.004), '#3d4650');             // glass: track half
      emitMisc(S, strut(V(sgn * 0.405, 0.695, mz), V(sgn * 0.30, 0.648, mz + 0.02), 0.02, 0.006, 6), CARBON);
      emitMisc(S, strut(V(sgn * 0.475, 0.682, mz), V(sgn * 0.52, 0.56, mz - 0.06), 0.016, 0.005, 6), CARBON);
    }
  }
  if (D.level === 0) {
    // nose camera pods, pitot, antennas, rear light housing, exhaust
    for (const sgn of [1, -1]) emitMisc(S, box(sgn * 0.185, 0.43, 2.0, 0.05, 0.022, 0.10), '#0a0a0b');
    emitMisc(S, tube([V(0, 0.60, 1.25), V(0, 0.68, 1.25)], [0.004, 0.004], 5), '#888');
    emitMisc(S, tube([V(0, 0.985, -0.42), V(0, 1.06, -0.47)], [0.003, 0.003], 5), '#222');
    emitMisc(S, tube([V(0, 0.385, -2.02), V(0, 0.40, -2.20)], [0.052, 0.052], 10, V(0, 1, 0), { capB: true }), '#2c2622');
    emitMisc(S, box(0, 0.31, -2.325, 0.06, 0.085, 0.014), '#3a0508');
  }
  // sidepod inlet recess is emitted by the sidepod builder; brake duct scoops
  for (const sgn of [1, -1]) {
    emitMisc(S, box(sgn * 0.635, 0.36, 1.80, 0.05, 0.20, 0.16), CARBON);
    emitMisc(S, box(sgn * 0.555, 0.36, -1.60, 0.04, 0.20, 0.16), CARBON);
  }
}

function buildDriver(D, sinks) {
  const P = sinks.paint;
  // shoulders / torso inside the tub (suit colour patch of the livery atlas)
  emitPaint(P, ellipsoid(0, 0.585, 0.17, 0.200, 0.085, 0.13, D.level === 0 ? 6 : 4), 'SUIT');
  if (D.level > 0) return;
  // upper arms down to the elbows; forearms and gloves follow the steering wheel (see armsPart)
  for (const sgn of [1, -1]) {
    emitPaint(P, tube([V(sgn * 0.165, 0.605, 0.17), V(sgn * 0.205, 0.575, 0.235), ELBOW(sgn)], t => { const r = lerp(0.052, 0.050, t); return [r, r * 0.92]; }, 10), 'SUIT');
    emitPaint(P, ellipsoid(sgn * 0.165, 0.605, 0.17, 0.057, 0.054, 0.057, 6), 'SUIT');                          // shoulder
    { const E = ELBOW(sgn); emitPaint(P, ellipsoid(E.x, E.y, E.z, 0.052, 0.048, 0.052, 6), 'SUIT'); }           // elbow
  }
  // seat belts
  for (const sgn of [1, -1]) emitMisc(sinks.misc, box(sgn * 0.085, 0.665, 0.20, 0.045, 0.012, 0.10, 0, 0.2), '#0d0d0e');
}

// Steering wheel placement in the chassis and its rake (the wheel face looks back and up at the driver).
const STEER_POS = [0, 0.602, 0.632], STEER_TILT = -0.30;
// Direction the gloves partner faces, in the wheel frame as [y, z] (unit): 30 degrees above the line from the wheel to the driver.
const GLOVE_AXIS = [0.5, -0.866];
const ELBOW = sgn => V(sgn * 0.232, 0.538, 0.290);
// Steering wheel angles (rad, rotation about the column) of the forearm/glove morph targets; the base pose is straight ahead.
const ARM_KNOTS = [-2.2, -1.467, -0.733, 0, 0.733, 1.467, 2.2];

function cyl(x, y, z0, z1, r, seg = 10) { return tube([V(x, y, z0), V(x, y, z1)], [r, r], seg, V(0, 1, 0), { capB: true }); }
// F1 steering wheel, built around the origin: +x driver's left, +y up the face, -z towards the driver (the group is placed, raked and turned by the car)
function buildSteering() {
  const S = new Sink('misc'), F = -0.012, CF = '#0b0b0d', RUB = '#202024', OFF = '#17181c';
  // top deck (update 16): the housing runs back over the paddles, and its top carries the partner of the slot steeringWheel
  emitMisc(S, box(0, 0.0572, WHEEL_TOP.z, WHEEL_TOP.w + 0.008, 0.0056, WHEEL_TOP.d + 0.004), CF);
  // carbon body with chamfered corners
  emitMisc(S, plate([[-0.064, 0.060], [0.064, 0.060], [0.090, 0.044], [0.095, -0.028], [0.072, -0.064], [-0.072, -0.064], [-0.095, -0.028], [-0.090, 0.044]], 0.024, (u, v, w) => [u, v, w]), CF);
  // open grips: rubber loops from the top corners round to the bottom corners
  for (const sgn of [1, -1]) {
    const loop = new THREE.CatmullRomCurve3([V(sgn * 0.078, 0.050, 0), V(sgn * 0.116, 0.058, 0), V(sgn * 0.138, 0.034, 0), V(sgn * 0.142, -0.010, 0), V(sgn * 0.131, -0.050, 0), V(sgn * 0.102, -0.068, 0), V(sgn * 0.072, -0.056, 0)]).getPoints(12);
    emitMisc(S, tube(loop, [0.0165, 0.0135], 8, V(0, 0, 1)), RUB);
    // shift and clutch paddles behind the rim
    emitMisc(S, box(sgn * 0.108, 0.018, 0.026, 0.092, 0.050, 0.004, sgn * 0.12), CF);
    emitMisc(S, box(sgn * 0.092, -0.040, 0.030, 0.070, 0.026, 0.004, sgn * 0.10), '#141416');
  }
  // display: bezel, screen and a few readouts
  emitMisc(S, box(0, 0.012, F - 0.002, 0.106, 0.066, 0.004), '#040405');
  emitMisc(S, box(0, 0.012, F - 0.0045, 0.096, 0.056, 0.002), '#0b1c2e');
  const Z = F - 0.0062, on = (x, y, w, h, c) => emitMisc(S, box(x, y, Z, w, h, 0.0012), c);
  on(0, 0.034, 0.086, 0.004, '#8a3df0');                                         // delta strip
  on(-0.006, 0.012, 0.009, 0.026, '#f4f6f8'); on(0.006, 0.012, 0.009, 0.026, '#f4f6f8');   // gear readout block
  for (const sgn of [1, -1]) {
    on(sgn * 0.033, 0.022, 0.022, 0.005, '#d7dde4'); on(sgn * 0.033, 0.013, 0.022, 0.005, '#7f93a8'); on(sgn * 0.033, 0.004, 0.022, 0.005, '#7f93a8');
    on(sgn * 0.036, -0.009, 0.010, 0.007, '#2ee06a'); on(sgn * 0.024, -0.009, 0.010, 0.007, sgn > 0 ? '#2ee06a' : '#f0c020');
  }
  // shift lights along the top edge (green, red, blue; the last few unlit)
  for (let k = 0; k < 15; k++) {
    const c = k > 10 ? OFF : k < 5 ? '#27e85c' : k < 10 ? '#ff2a2a' : '#3f6dff';
    emitMisc(S, box(0.049 - k * 0.007, 0.0525, F - 0.0015, 0.0052, 0.0052, 0.003), c);
  }
  // rotary dials along the bottom, thumb rotaries beside the display
  [[-0.046, -0.041, '#e9e9ea'], [0, -0.046, '#f0c020'], [0.046, -0.041, '#e9e9ea']].forEach(([x, y, c]) => {
    emitMisc(S, cyl(x, y, F, F - 0.011, 0.0135), '#1b1b1f');
    emitMisc(S, cyl(x, y, F - 0.011, F - 0.016, 0.0085), c);
    emitMisc(S, box(x, y + 0.008, F - 0.0165, 0.003, 0.008, 0.002), '#101012');
  });
  for (const sgn of [1, -1]) { emitMisc(S, cyl(sgn * 0.078, -0.012, F, F - 0.009, 0.0105), '#1b1b1f'); emitMisc(S, cyl(sgn * 0.078, -0.012, F - 0.009, F - 0.013, 0.0068), sgn > 0 ? '#d42a2a' : '#2a62d4'); }
  // push buttons
  [[0.066, 0.040, '#2ee06a'], [0.080, 0.022, '#f0c020'], [0.064, 0.016, '#f2f2f2'], [0.060, -0.034, '#ff7a1a'],
   [-0.066, 0.040, '#e03a2e'], [-0.080, 0.022, '#2e7ae0'], [-0.064, 0.016, '#b04ae0'], [-0.060, -0.034, '#20c8d0']].forEach(([x, y, c]) => {
    emitMisc(S, cyl(x, y, F, F - 0.0055, 0.0062, 8), c);
  });
  // quick release and column
  emitMisc(S, cyl(0, 0, 0.012, 0.040, 0.030), '#b8962e');
  emitMisc(S, tube([V(0, 0, 0.040), V(0, 0, 0.13)], [0.021, 0.021], 8), '#0c0c0d');
  return toGeometry(S);
}
// The face of the wheel's top deck, drawn from the livery atlas (frame SW): plain carbon until the slot steeringWheel is sold.
function buildSteeringTop() {
  const S = new Sink('paint'), hw = WHEEL_TOP.w / 2, hd = WHEEL_TOP.d / 2, y = WHEEL_TOP.y, z = WHEEL_TOP.z;
  emitPaint(S, { p: [-hw, y, z - hd, hw, y, z - hd, hw, y, z + hd, -hw, y, z + hd], n: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], i: [0, 2, 1, 0, 3, 2] }, 'SW');
  return toGeometry(S);
}

// Forearms and gloves for one steering wheel angle. Every pose has the same vertex order, so the poses can be morph targets.
function armsPart(phi) {
  const M = new THREE.Matrix4().makeTranslation(STEER_POS[0], STEER_POS[1], STEER_POS[2]).multiply(new THREE.Matrix4().makeRotationX(STEER_TILT)).multiply(new THREE.Matrix4().makeRotationZ(phi));
  const out = { p: [], n: [], uv: [], i: [] }, q = [0, 0];
  const add = (part, patch) => {
    if (patch === 'SUIT2') gloveUV(GLOVE_PLAIN, GLOVE_PLAIN, q); else frameUV(patch, 0, 0, 0, q);
    const b = out.p.length / 3;
    for (let k = 0; k < part.p.length; k++) { out.p.push(part.p[k]); out.n.push(part.n[k]); }
    for (let k = 0; k < part.p.length / 3; k++) out.uv.push(q[0], q[1]);
    for (const v of part.i) out.i.push(b + v);
  };
  // back of the hand: UVs across the glove patch, projected along GLOVE_AXIS (wheel frame: towards the driver and up, which is
  // where the onboard camera sits), so the gloves partner sits on the knuckle side of the hand and faces the camera
  const addBack = (part, cx, cy, cz) => {
    const b = out.p.length / 3, nv = part.p.length / 3, [ay, az] = GLOVE_AXIS;
    for (let k = 0; k < nv; k++) {
      let u = -(part.p[k * 3] - cx), v = (part.p[k * 3 + 1] - cy) * -az + (part.p[k * 3 + 2] - cz) * ay;
      if (part.n[k * 3 + 1] * ay + part.n[k * 3 + 2] * az < 0.25) { const l = Math.hypot(u, v) || 1; u *= GLOVE_PLAIN * 1.5 / l; v *= GLOVE_PLAIN * 1.5 / l; }   // palm side and rim: plain glove
      gloveUV(u, v, q); out.uv.push(q[0], q[1]);
    }
    transform(part, M);   // in place
    for (let k = 0; k < part.p.length; k++) { out.p.push(part.p[k]); out.n.push(part.n[k]); }
    for (const v of part.i) out.i.push(b + v);
  };
  for (const sgn of [1, -1]) {
    // the wrist comes up to the heel of the hand from below, so the back of the hand is clear of the forearm
    const E = ELBOW(sgn), W = V(sgn * 0.140, -0.056, -0.040).applyMatrix4(M), K = V(sgn * 0.139, -0.022, -0.022).applyMatrix4(M);
    const mid = E.clone().lerp(W, 0.55); mid.y -= 0.008;
    add(tube([E, E.clone().lerp(mid, 0.55), mid, W, K], t => { const r = lerp(0.045, 0.030, Math.min(1, t * 1.25)); return [r, r * 0.9]; }, 8, V(0, 1, 0)), 'SUIT');
    add(tube([mid.clone().lerp(W, 0.62), W, K], [0.0335, 0.031], 8, V(0, 1, 0)), 'SUIT2');             // glove cuff over the wrist
    add(transform(ellipsoid(sgn * 0.140, -0.004, -0.012, 0.030, 0.046, 0.034, 9), M), 'SUIT2');       // fist round the grip
    add(transform(ellipsoid(sgn * 0.113, 0.036, -0.024, 0.029, 0.012, 0.012, 6), M), 'SUIT2');        // thumb over the top
    addBack(ellipsoid(sgn * 0.141, 0.000, -0.034, 0.036, 0.048, 0.029, 9), sgn * 0.141, 0.000, -0.034);   // back of the hand, with the gloves partner
    for (let k = 0; k < 4; k++) add(transform(ellipsoid(sgn * 0.171, 0.026 - k * 0.019, -0.026, 0.011, 0.0088, 0.013, 5), M), 'SUIT2');   // fingers round the outside of the grip
  }
  return out;
}
// Normals for a morph target: area weighted face normals of the target pose, shared by vertices that were one smooth vertex in the base pose.
function targetNormals(p2, n, idx) {
  const nv = p2.length / 3, acc = new Map(), keys = new Array(nv), q = (v, s) => Math.round(v * s);
  for (let v = 0; v < nv; v++) {
    const o = v * 3, k = q(p2[o], 2e4) + ',' + q(p2[o + 1], 2e4) + ',' + q(p2[o + 2], 2e4) + '|' + q(n[o], 40) + ',' + q(n[o + 1], 40) + ',' + q(n[o + 2], 40);
    keys[v] = k; if (!acc.has(k)) acc.set(k, [0, 0, 0]);
  }
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = p2[b] - p2[a], uy = p2[b + 1] - p2[a + 1], uz = p2[b + 2] - p2[a + 2], vx = p2[c] - p2[a], vy = p2[c + 1] - p2[a + 1], vz = p2[c + 2] - p2[a + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    for (const v of [idx[t], idx[t + 1], idx[t + 2]]) { const s = acc.get(keys[v]); s[0] += fx; s[1] += fy; s[2] += fz; }
  }
  const out = new Array(p2.length);
  for (let v = 0; v < nv; v++) {
    const o = v * 3, s = acc.get(keys[v]), l = Math.hypot(s[0], s[1], s[2]);
    if (l > 1e-12) { out[o] = s[0] / l; out[o + 1] = s[1] / l; out[o + 2] = s[2] / l; } else { out[o] = n[o]; out[o + 1] = n[o + 1]; out[o + 2] = n[o + 2]; }
  }
  return out;
}
// Flap geometry plus the driver's forearms. Morph target 0 = Straight Mode flaps, targets 1.. = arm poses (see ARM_KNOTS).
function flapGeometry(flap, noArms = false) {
  const none = { p: [], n: [], uv: [], i: [] };
  const base = noArms ? none : armsPart(0), poses = ARM_KNOTS.filter(a => a !== 0).map(a => noArms ? none : armsPart(a)), nf = flap.p.length / 3, F32 = a => new THREE.Float32BufferAttribute(a, 3);
  const g = new THREE.BufferGeometry(), N = flap.n.concat(base.n);
  g.setAttribute('position', F32(flap.p.concat(base.p))); g.setAttribute('normal', F32(N));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(flap.uv.concat(base.uv), 2));
  const idx = flap.i.concat(base.i.map(v => v + nf));
  g.setIndex((nf + base.p.length / 3) > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.morphAttributes.position = [F32(flap.p2.concat(base.p)), ...poses.map(q => F32(flap.p.concat(q.p)))];
  g.morphAttributes.normal = [F32(targetNormals(flap.p2, flap.n, flap.i).concat(base.n)), ...poses.map(q => F32(flap.n.concat(q.n)))];
  g.morphTargetsRelative = false;
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
/** Morph influences 1..6 of the flap mesh for a steering wheel angle (piecewise linear between the knots). */
function armWeights(phi, inf) {
  const K = ARM_KNOTS, n = K.length; for (let k = 1; k < n; k++) inf[k] = 0;
  phi = Math.max(K[0], Math.min(K[n - 1], phi));
  let j = 0; while (j < n - 2 && phi > K[j + 1]) j++;
  const t = (phi - K[j]) / (K[j + 1] - K[j]), slot = k => K[k] === 0 ? 0 : k < 3 ? k + 1 : k;
  if (slot(j)) inf[slot(j)] = 1 - t; if (slot(j + 1)) inf[slot(j + 1)] = t;
}

// ---- wheels ----
function rectUV(rect, u, v) { return [rect[0] + rect[2] * u, rect[1] + rect[3] * v]; }
function buildWheel(spec, seg, mode /* 'sharp' | 'blur' | 'mid' */) {
  const S = new Sink('wheel'), w = spec.w, R = spec.R, h = w / 2, Rb = R_RIM + 0.004;
  const sw = WHEEL_UV.sidewall, tr = WHEEL_UV.tread, rm = WHEEL_UV.rim;
  const sideH = R - Rb;
  // tyre: inner bead -> inner sidewall -> tread -> outer sidewall -> outer bead
  const prof = mode === 'mid'
    ? [[-h + 0.012, Rb], [-h, Rb + sideH * 0.5], [-h + 0.035, R - 0.006], [0, R], [h - 0.035, R - 0.006], [h, Rb + sideH * 0.5], [h - 0.012, Rb]]
    : [[-h + 0.016, Rb - 0.004], [-h + 0.004, Rb + 0.012], [-h, Rb + sideH * 0.45], [-h + 0.006, R - 0.036], [-h + 0.022, R - 0.014], [-h + 0.05, R - 0.003], [-h * 0.5, R], [0, R + 0.001], [h * 0.5, R], [h - 0.05, R - 0.003], [h - 0.022, R - 0.014], [h - 0.006, R - 0.036], [h, Rb + sideH * 0.45], [h - 0.004, Rb + 0.012], [h - 0.016, Rb - 0.004]];
  const K = prof.length;
  const tyre = latheX(prof, seg, (k, u) => {
    const [a, r] = prof[k];
    const onTread = r > R - 0.02;
    if (onTread) return rectUV(tr, u * 2, 0.5 + a / w * 0.96);
    return rectUV(sw, a > 0 ? u : 1 - u, Math.min(1, Math.max(0, (r - Rb + 0.004) / (sideH - 0.012))));
  });
  void K;
  emitUV(S, fixWinding(tyre));
  // rim: lip, barrel (outer), then either spokes or a dish
  const ao = h - 0.016;
  const lip = latheX([[ao, Rb - 0.004], [ao + 0.004, Rb - 0.012], [ao - 0.004, Rb - 0.020], [ao - 0.085, Rb - 0.026]], seg);
  emitUV(S, fixWinding(lip), WHEEL_UV.lip);
  const aFace = h - 0.085, aHub = h - 0.045;
  {
    // wheel cover (2026 cars keep a flat aero cover): polar strip of the wheel map, sharp or motion-blurred by material
    const dp = [[aFace + 0.050, Rb - 0.026], [aFace + 0.046, Rb - 0.040], [aFace + 0.030, Rb - 0.075], [aHub - 0.008, 0.085], [aHub + 0.004, 0.060], [aHub + 0.016, 0.050], [aHub + 0.020, 0.0]];
    const dish = latheX(dp, seg, (k, u) => rectUV(rm, u, Math.min(0.985, Math.max(0.015, dp[k][1] / (Rb - 0.026)))));
    for (let k = 0; k < dish.n.length; k += 3) if (dish.n[k] < 0) { dish.n[k] *= -1; dish.n[k + 1] *= -1; dish.n[k + 2] *= -1; }
    emitUV(S, fixWinding(dish));
  }
  // inner side: brake drum (cake tin) closing the wheel from the car side
  const ai = -h - 0.006;
  const drum = latheX([[h - 0.13, 0.205], [ai, 0.205], [ai, 0.0]], Math.max(10, seg / 2 | 0));
  for (let k = 0; k < drum.n.length; k++) drum.n[k] = -drum.n[k];
  emitUV(S, fixWinding(drum), WHEEL_UV.dark);
  if (mode !== 'mid') {
    const inner = latheX([[-h + 0.016, Rb - 0.004], [-h + 0.02, 0.205]], seg); for (let k = 0; k < inner.n.length; k += 3) { inner.n[k] = -1; inner.n[k + 1] = 0; inner.n[k + 2] = 0; }
    emitUV(S, fixWinding(inner), WHEEL_UV.dark);
  }
  return toGeometry(S);
}

// ---------------------------------------------------------------------------------------------------------
// LOD descriptions and the shared geometry cache
// ---------------------------------------------------------------------------------------------------------
const span = (half, n) => { const a = []; for (let i = -n; i <= n; i++) a.push(half * Math.sign(i) * Math.pow(Math.abs(i) / n, 0.85)); return a; };
const LODS = [
  { level: 0, zStep: 0.085, ringM: 3, foilN: 14, spanF: span(FW.half, 7), spanR: span(RW.half, 3), flapSpan: [0, 0.2, 0.4, 0.6, 0.8, 1], haloN: 30, tubeSeg: 10, strutSeg: 6, wheelSeg: 36 },
  { level: 1, zStep: 0.20, ringM: 2, foilN: 8, spanF: span(FW.half, 3), spanR: span(RW.half, 1), flapSpan: [0, 0.5, 1], haloN: 12, tubeSeg: 6, strutSeg: 4, wheelSeg: 18 },
  { level: 2, zStep: 0.6, ringM: 1, foilN: 4, spanF: span(FW.half, 1), spanR: span(RW.half, 1), flapSpan: [0, 1], haloN: 6, tubeSeg: 4, strutSeg: 3, wheelSeg: 8 },
];
const GEO = { sets: [null, null, null], drive: null, refs: 0, steer: null, steerTop: null, light: null, shadow: null, shadowTex: null, shadowMat: null, miscMat: null, lightMat: null };

const TCAM_BOXES = [[0, 1.012, -0.30, 0.050, 0.040, 0.20], [0, 1.036, -0.30, 0.16, 0.012, 0.07], [0, 1.004, -0.195, 0.03, 0.03, 0.012]];   // T-cam pod on the roll hoop
// drive = true: the car the player drives (js/drive). The primitive driver body and arms are left out; js/drive/cockpit builds the interior.
function buildLOD(level, drive = false) {
  const D = LODS[level];
  const sinks = { paint: new Sink('paint'), flap: new Sink('paint'), misc: new Sink('misc') };
  sinks.flap.p2 = [];
  emitPaint(sinks.paint, buildSpine(D), SPINE_CHART);
  const pod = buildSidepod(D);
  emitPaint(sinks.paint, pod.skin, POD_CHART); emitPaint(sinks.paint, mirrorX(pod.skin), POD_CHART);
  if (level < 2) { emitMisc(sinks.misc, pod.recess, '#040405'); emitMisc(sinks.misc, mirrorX(pod.recess), '#040405'); }
  buildFrontWing(D, sinks); buildRearWing(D, sinks); buildHalo(D, sinks);
  buildFloor(D, sinks); buildDetails(D, sinks); if (!drive) buildDriver(D, sinks);
  if (level < 2) buildSuspension(D, sinks);
  const out = { level };
  if (level === 0) {
    out.paint = toGeometry(sinks.paint); out.flap = flapGeometry(sinks.flap, drive);
    const withTcam = col => { const m = sinks.misc, S = new Sink('misc'); S.p = m.p.slice(); S.n = m.n.slice(); S.c = m.c.slice(); S.i = m.i.slice(); for (const b of TCAM_BOXES) emitMisc(S, box(...b), col); return toGeometry(S); };
    out.misc = withTcam('#0b0b0c'); out.misc2 = withTcam('#f2e400');
    out.wheelF = { mid: buildWheel(TYRE.f, D.wheelSeg, 'sharp') }; out.wheelR = { mid: buildWheel(TYRE.r, D.wheelSeg, 'sharp') };
  } else if (level === 1) {
    // flaps are baked into the body (corner mode)
    const s = sinks.paint, f = sinks.flap, base = s.p.length / 3;
    for (let k = 0; k < f.p.length; k++) { s.p.push(f.p[k]); s.n.push(f.n[k]); }
    for (let k = 0; k < f.uv.length; k++) s.uv.push(f.uv[k]);
    for (const v of f.i) s.i.push(base + v);
    out.paint = toGeometry(s); out.misc = toGeometry(sinks.misc);
    out.wheelF = { mid: buildWheel(TYRE.f, D.wheelSeg, 'mid') }; out.wheelR = { mid: buildWheel(TYRE.r, D.wheelSeg, 'mid') };
  } else {
    // far: one mesh. flaps, floor and wheels merged into the livery mesh (dark parts use the black patch of the atlas)
    const s = sinks.paint, f = sinks.flap, base = s.p.length / 3;
    for (let k = 0; k < f.p.length; k++) { s.p.push(f.p[k]); s.n.push(f.n[k]); }
    for (let k = 0; k < f.uv.length; k++) s.uv.push(f.uv[k]);
    for (const v of f.i) s.i.push(base + v);
    const m = sinks.misc; emitPaint(s, { p: m.p, n: m.n, i: m.i }, 'BLK');
    for (const [spec, z] of [[TYRE.f, AX_F], [TYRE.r, AX_R]]) for (const sgn of [1, -1]) {
      const cyl = latheX([[-spec.w / 2, 0.0], [-spec.w / 2, spec.R], [spec.w / 2, spec.R], [spec.w / 2, 0.0]], D.wheelSeg);
      // flat shaded caps are fine at this distance
      transform(cyl, new THREE.Matrix4().makeTranslation(sgn * spec.x, spec.R, z));
      for (let k = 0; k < cyl.p.length; k += 3) { const dx = cyl.p[k] - sgn * spec.x, dy = cyl.p[k + 1] - spec.R, dz = cyl.p[k + 2] - z, l = Math.hypot(dy, dz); if (l > 0.01 && Math.abs(Math.abs(dx) - spec.w / 2) < 1e-6 && false) void 0; }
      emitPaint(s, fixWinding(cyl), 'BLK');
    }
    out.paint = toGeometry(s);
  }
  out.tris = (out.paint.index.count + (out.flap ? out.flap.index.count : 0) + (out.misc ? out.misc.index.count : 0)) / 3;
  return out;
}
function geoSet(level, drive = false) {
  if (drive && level === 0) { if (!GEO.drive) GEO.drive = buildLOD(0, true); return GEO.drive; }
  if (!GEO.sets[level]) GEO.sets[level] = buildLOD(level); return GEO.sets[level];
}

function sharedBits() {
  if (GEO.steer) return;
  GEO.steer = buildSteering(); GEO.steerTop = buildSteeringTop();
  { const S = new Sink('misc');                                                   // rear rain light + endplate lights
    emitMisc(S, box(0, 0.31, -2.334, 0.052, 0.075, 0.006), '#ffffff');
    for (const sgn of [1, -1]) emitMisc(S, box(sgn * (RW.half + 0.007), 0.66, -2.534, 0.012, 0.16, 0.006), '#ffffff');
    GEO.light = toGeometry(S); }
  // contact shadow: one quad per car. A wide soft pool, a dark core under the floor and near-black patches under the four
  // tyres that reach a little past the tread, so the car reads as sitting on the road from every camera, with or without
  // the cast sun shadow. Canvas x = car x, canvas y runs from the rear (top) to the nose (bottom).
  const SW = 3.3, SL = 7.3, CW = 128, CH = 256, cv = document.createElement('canvas'); cv.width = CW; cv.height = CH; const c = cv.getContext('2d');
  // alpha is computed per pixel (no canvas filters or shadow tricks, so every browser draws the same thing)
  const img = c.createImageData(CW, CH), keep = new Float32Array(CW * CH).fill(1), ss = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  // soft-edged rectangle in metres: full strength inside, fading over `blur` metres either side of each edge
  const soft = (x0, x1, z0, z1, blur, a) => { for (let py = 0; py < CH; py++) { const z = (py + 0.5) / CH * SL - SL / 2, fz = ss((z - z0) / blur * 0.5 + 0.5) * ss((z1 - z) / blur * 0.5 + 0.5); if (fz <= 0) continue; for (let px = 0; px < CW; px++) { const x = (px + 0.5) / CW * SW - SW / 2, f = fz * ss((x - x0) / blur * 0.5 + 0.5) * ss((x1 - x) / blur * 0.5 + 0.5); if (f > 0) keep[py * CW + px] *= 1 - a * f; } } };
  const pool = (rx, rz, a) => { for (let py = 0; py < CH; py++) for (let px = 0; px < CW; px++) { const x = ((px + 0.5) / CW * SW - SW / 2) / rx, z = ((py + 0.5) / CH * SL - SL / 2) / rz, f = ss(1 - Math.sqrt(x * x + z * z)); if (f > 0) keep[py * CW + px] *= 1 - a * f; } };
  pool(1.65, 3.65, 0.5);
  soft(-0.86, 0.86, -2.95, 2.8, 0.5, 0.72);                         // floor and wings (the rear edge is what the chase camera sees)
  soft(-0.5, 0.5, -2.0, 1.7, 0.3, 0.45);                            // plank: darkest in the middle
  for (const [ax, t] of [[AX_F, TYRE.f], [AX_R, TYRE.r]]) for (const sg of [1, -1]) {
    soft(sg * t.x - t.w / 2 - 0.06, sg * t.x + t.w / 2 + 0.06, ax - t.R * 1.3, ax + t.R * 1.3, 0.36, 0.86);
    soft(sg * t.x - t.w / 2, sg * t.x + t.w / 2, ax - t.R * 0.7, ax + t.R * 0.7, 0.1, 0.9);     // contact patch
  }
  for (let i = 0; i < keep.length; i++) img.data[i * 4 + 3] = Math.round(255 * (1 - keep[i]));
  c.putImageData(img, 0, 0);
  GEO.shadowTex = new THREE.CanvasTexture(cv);
  GEO.shadow = new THREE.PlaneGeometry(SW, SL); GEO.shadow.rotateX(-Math.PI / 2);
  GEO.shadowMat = new THREE.MeshBasicMaterial({ map: GEO.shadowTex, transparent: true, depthWrite: false, color: 0x000000, opacity: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false, fog: false, name: 'car-contact-shadow' });
  GEO.miscMat = holdHue(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05, envMapIntensity: 0.45, name: 'car-misc' }));
  GEO.lightMat = new THREE.MeshBasicMaterial({ color: 0xff1522, toneMapped: false, name: 'car-rainlight' });
}
function disposeShared() {
  for (const s of GEO.sets) { if (!s) continue; for (const k of ['paint', 'flap', 'misc', 'misc2']) if (s[k]) s[k].dispose(); for (const k of ['wheelF', 'wheelR']) if (s[k]) for (const g of Object.values(s[k])) g.dispose(); }
  GEO.sets = [null, null, null];
  if (GEO.drive) { for (const k of ['paint', 'flap', 'misc', 'misc2']) if (GEO.drive[k]) GEO.drive[k].dispose(); for (const k of ['wheelF', 'wheelR']) for (const g of Object.values(GEO.drive[k])) g.dispose(); GEO.drive = null; }
  for (const k of ['steer', 'steerTop', 'light', 'shadow', 'shadowTex', 'shadowMat', 'miscMat', 'lightMat']) { if (GEO[k]) { GEO[k].dispose(); GEO[k] = null; } }
}

// ---------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------
/**
 * Loads CAD car assets, logo files, and fonts used by the liveries and helmets.
 * opts: { mode: 'showroom' | 'full', renderer } — 'showroom' loads only LOD0+LOD1 car & driver (no race world).
 */
export function preloadCarAssets(opts = {}) {
  return Promise.all([
    preloadLiveryAssets(),
    preloadHelmetAssets(),
    loadVehicleAssets(opts).catch(() => false),
  ]).then(() => undefined);
}

/** True once the CAD car GLB prototypes are loaded and createCar() will return the CAD car. */
export function isCadCarReady() { return isVehicleReady(); }

/** Triangle counts per LOD of the shared geometry (for reports and budgets). */
export function carStats() {
  const out = [];
  for (let l = 0; l < 3; l++) {
    const s = geoSet(l); let t = s.tris;
    if (s.wheelF) { const f = Object.values(s.wheelF)[0], r = Object.values(s.wheelR)[0]; t += (f.index.count + r.index.count) / 3 * 2; }
    out.push({ lod: l, triangles: Math.round(t) });
  }
  return out;
}

/**
 * Unified car factory used by Showroom, Livery Editor, Watched Race, and Drive views.
 * Returns the modelled CAD car (GLB) whenever CAD assets are loaded; the procedural car is
 * used strictly as a load-failure fallback (or when opts.procedural === true / opts.car === 'old').
 */
export function createCar(opts = {}) {
  const o = opts || {};
  const wantProcedural = o.procedural === true || o.car === 'old';
  if (!wantProcedural && isVehicleReady()) {
    const team = o.team || teamById[o.teamId] || teamById[(o.driver || driverById[o.driverId] || {}).team]
      || { id: o.teamId || 'custom', name: 'Custom', short: 'Custom', color: '#888888', color2: '#111111', drivers: [] };
    let driver = o.driver || driverById[o.driverId] || { id: o.driverId || 'custom', code: 'DRV', num: '', team: team.id, helmet: { base: team.color, accent: '#ffffff', accent2: '#111111' } };
    if (driver && !driver.team) driver = Object.assign({}, driver, { team: team.id });
    return createVehicle({
      team,
      driver,
      teamId: team.id,
      driverId: driver.id,
      quality: o.quality || 'high',
      player: !!(o.player || o.drive),
      hero: !!o.hero,
      sunShadow: o.sunShadow !== false,
      includeDriver: o.includeDriver,
      compound: o.compound,
      renderer: o.renderer || null,
    });
  }
  return createProceduralCar(o);
}

// sunShadow: false = this car casts no shadow-map shadow (floodlit night races: the contact shadow carries it)
function createProceduralCar({ teamId, driverId, quality = 'high', team, driver, hero = false, sunShadow = true, player = false, drive = false } = {}) {
  team = team || teamById[teamId] || teamById[(driver || driverById[driverId] || {}).team] || { id: teamId || 'custom', name: 'Custom', short: 'Custom', color: '#888888', color2: '#111111', drivers: [] };
  driver = driver || driverById[driverId] || { id: driverId || 'custom', code: 'DRV', num: '', team: team.id, helmet: { base: team.color, accent: '#ffffff', accent2: '#111111' } };   // nobody signed yet (a team being founded): no race number
  const low = quality === 'low';
  sharedBits(); GEO.refs++; acquireWheels();
  const carNumber = driver.num != null ? driver.num : '';
  let livery = getLivery(team, { quality, number: carNumber, hero, player });
  const bodies = [];                  // [mesh, material kind] of every livery-painted mesh, so setLivery() can swap the paint
  const second = Array.isArray(team.drivers) && team.drivers.indexOf(driver.id) === 1;

  const group = new THREE.Group(); group.name = 'car-' + (driver.code || driver.id);
  const chassis = new THREE.Group(); chassis.name = 'chassis'; group.add(chassis);
  const lodGroups = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  const lodChassis = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  lodGroups.forEach((g, i) => { g.name = 'lod' + i; group.add(g); chassis.add(lodChassis[i]); });
  const built = [false, false, false];
  const wheels = [[], [], []];        // per LOD: [{ root, spin, sharp, blur, front, sgn, R }]
  let flapMesh = null, steerGroup = null, helmet0 = null, helmet1 = null, helmet2 = null, lightMesh = null;
  const helmets = [];
  // Alpine pink, Racing Bulls and Cadillac white; everyone else bare carbon. A look brings its own covers (Gucci Racing Alpine: bare carbon)
  const wheelLook = t => { const lk = t && paintOf(t) === 'look' ? lookOf(t) : null; return lk ? (lk.wheels || {}) : null; };
  const coverOf = t => { const w = wheelLook(t); return w ? (w.cover || null) : ((t && t.livery && t.livery.areas && t.livery.areas.wheelCovers) || null); };
  const ringOf = t => { const w = wheelLook(t); return (w && w.ring) || null; };                              // thin ring at the edge of the cover (gold on the Gucci car)
  const coverBrandOf = t => { try { return resolveSlots(t || {}).wheelCover || null; } catch (e) { return null; } };   // partner on the wheel covers (slot wheelCover)
  let coverCol = coverOf(team), coverBrand = coverBrandOf(team), coverRing = ringOf(team);
  let compound = 'M', wheelMats = getWheelMaterials(compound, coverCol, coverBrand, coverRing);
  const state = { steer: 0, speed: 0, throttle: 0, brake: 0, aero: 'corner', compound: 'M', gear: 1, rainLight: false, flash: false };
  let aeroT = 0, spin = 0, steerVis = 0, tLight = 0, pitch = 0, roll = 0, lod = -1, blurOn = false, lastSpeed = 0;

  let sunOn = !!sunShadow;
  const mesh = (geo, mat, parent, shadow) => { const m = new THREE.Mesh(geo, mat); m.userData.caster = !!shadow && !low; m.castShadow = m.userData.caster && sunOn; m.receiveShadow = false; parent.add(m); return m; };
  // cast sun shadow on or off (off inside tunnels and under floodlights, where the contact shadow is the whole shadow)
  function setSunShadow(on) { on = !!on; if (on === sunOn) return; sunOn = on; group.traverse(o => { if (o.isMesh && o.userData.caster) o.castShadow = on; }); }
  const WHEEL_POS = [[TYRE.f, AX_F, 1], [TYRE.f, AX_F, -1], [TYRE.r, AX_R, 1], [TYRE.r, AX_R, -1]];

  function build(level) {
    if (built[level]) return; built[level] = true;
    const G = geoSet(level, drive), g = lodGroups[level], c = lodChassis[level];
    if (level === 0) {
      const b0 = mesh(G.paint, livery.material('physical'), c, true); b0.name = 'body'; bodies.push([b0, 'physical']);
      flapMesh = mesh(G.flap, livery.material('physical'), c, true); flapMesh.name = 'flaps'; bodies.push([flapMesh, 'physical']); flapMesh.morphTargetInfluences = [aeroT, 0, 0, 0, 0, 0, 0];
      mesh(second ? G.misc2 : G.misc, GEO.miscMat, c, false).name = 'misc';
      steerGroup = new THREE.Group(); steerGroup.position.set(STEER_POS[0], STEER_POS[1], STEER_POS[2]); steerGroup.rotation.order = 'XZY'; steerGroup.rotation.x = STEER_TILT; c.add(steerGroup);
      mesh(GEO.steer, GEO.miscMat, steerGroup, false).name = 'steering';
      { const st = mesh(GEO.steerTop, livery.material('physical'), steerGroup, false); st.name = 'steering-top'; bodies.push([st, 'physical']); }
      if (drive) steerGroup.visible = false;       // the drive cockpit has its own wheel
      helmet0 = createHelmet(driver, { detail: hero ? 'hero' : 'car', quality, team }); helmet0.position.set(HELMET_POS[0], HELMET_POS[1], HELMET_POS[2]); c.add(helmet0); helmets.push(helmet0);
      lightMesh = mesh(GEO.light, GEO.lightMat, c, false); lightMesh.name = 'rainlight'; lightMesh.visible = false;
    } else if (level === 1) {
      const b1 = mesh(G.paint, livery.material('standard'), c, true); b1.name = 'body'; bodies.push([b1, 'standard']);
      mesh(G.misc, GEO.miscMat, c, false).name = 'misc';
      helmet1 = createHelmet(driver, { detail: 'car', quality, lod: 1, team }); helmet1.position.set(HELMET_POS[0], HELMET_POS[1], HELMET_POS[2]); c.add(helmet1); helmets.push(helmet1);
    } else {
      const b2 = mesh(G.paint, livery.material('far'), c, false); b2.name = 'body'; bodies.push([b2, 'far']);
      helmet2 = createHelmet(driver, { detail: 'car', quality, lod: 2, team }); helmet2.position.set(HELMET_POS[0], HELMET_POS[1], HELMET_POS[2]); c.add(helmet2); helmets.push(helmet2);
    }
    if (level < 2) {
      for (const [spec, z, sgn] of WHEEL_POS) {
        const root = new THREE.Group(); root.position.set(sgn * spec.x, spec.R, z); if (sgn < 0) root.rotation.y = Math.PI;
        const front = spec === TYRE.f, set = front ? G.wheelF : G.wheelR;
        const w = { root, front, sgn, R: spec.R, sharp: null, blur: null };
        w.sharp = mesh(set.mid, wheelMats.sharp, root, true);
        g.add(root); wheels[level].push(w);
      }
    }
  }

  // contact shadow under the car
  const shadow = new THREE.Mesh(GEO.shadow, GEO.shadowMat); shadow.position.y = 0.012; shadow.renderOrder = 1; shadow.name = 'contact-shadow'; group.add(shadow);

  // camera mounts. Convention: a camera that copies the anchor's world matrix looks along the anchor's local -Z (Three.js camera convention), already aimed.
  const anchors = {};
  const anchor = (name, pos, pitchDown, fov) => { const o = new THREE.Object3D(); o.name = 'anchor-' + name; o.position.set(pos[0], pos[1], pos[2]); o.rotation.order = 'YXZ'; o.rotation.y = Math.PI; o.rotation.x = -pitchDown; o.userData.fov = fov; group.add(o); anchors[name] = o; };
  anchor('chase', [0, 1.28, -4.7], 0.10, 56);
  anchor('tcam', [0, 1.085, -0.185], 0.43, 68);   // at the lens on the front of the T-cam pod; pitched so the helmet crown sits above a bottom HUD bar
  anchor('cockpit', [0, 0.764, 0.375], 0.19, 76);  // driver's eye, just ahead of the visor
  anchor('nose', [0, 0.50, 1.95], 0.03, 78);

  const baseLevel = low ? 1 : 0;
  function setLOD(level) {
    level = Math.max(baseLevel, Math.min(2, level | 0));
    if (level === lod) return; lod = level; build(level);
    for (let i = 0; i < 3; i++) { lodGroups[i].visible = i === level; lodChassis[i].visible = i === level; }
    shadow.visible = level < 2;   // far cars: the dark floor already sits on the ground
    applyWheels(true);
  }
  function applyWheels(force) {
    const ws = wheels[lod]; if (!ws || !ws.length) return;
    const fast = Math.abs(state.speed) > 14;
    if (force || fast !== blurOn) {
      blurOn = fast;
      for (const lv of [0, 1]) for (const w of wheels[lv]) w.sharp.material = fast ? wheelMats.blur : wheelMats.sharp;
    }
  }

  function setState(s) {
    if (!s) return;
    if (s.steer != null) state.steer = s.steer; if (s.speed != null) state.speed = s.speed; if (s.throttle != null) state.throttle = s.throttle; if (s.brake != null) state.brake = s.brake;
    if (s.aero != null) state.aero = s.aero; if (s.gear != null) state.gear = s.gear; if (s.rainLight != null) state.rainLight = !!s.rainLight; if (s.flash != null) state.flash = !!s.flash;
    if (s.compound != null && s.compound !== compound) { compound = s.compound; state.compound = compound; wheelMats = getWheelMaterials(compound, coverCol, coverBrand, coverRing); applyWheels(true); }
  }

  function update(dt) {
    dt = Math.min(0.1, Math.max(0, dt || 0));
    // active aero: flaps flatten in Straight Mode
    const target = state.aero === 'straight' ? 1 : 0;
    if (aeroT !== target) { aeroT += Math.sign(target - aeroT) * Math.min(Math.abs(target - aeroT), dt / 0.22); if (flapMesh) flapMesh.morphTargetInfluences[0] = aeroT * aeroT * (3 - 2 * aeroT); }
    // wheels
    const v = state.speed; applyWheels(false);
    // above the blur threshold the dish turns slowly (the eye cannot follow the real rate at 60 Hz anyway)
    const vis = blurOn ? Math.sign(v) * (3 + Math.min(9, Math.abs(v) * 0.05)) : v / 0.356;
    spin = (spin + vis * dt) % (Math.PI * 2);
    steerVis += (state.steer - steerVis) * Math.min(1, dt * 18);
    const ws = wheels[lod];
    if (ws) for (const w of ws) {
      if (w.front) w.root.rotation.y = (w.sgn < 0 ? Math.PI : 0) + steerVis;
      w.sharp.rotation.x = spin * w.sgn;
    }
    if (lod === 0) {
      if (steerGroup) { steerGroup.rotation.z = -Math.max(-1.5, Math.min(1.5, steerVis * 4.6)); if (flapMesh) armWeights(steerGroup.rotation.z, flapMesh.morphTargetInfluences); }
      if (helmet0) { helmet0.rotation.y = steerVis * 0.9; helmet0.rotation.z = -steerVis * Math.min(1, Math.abs(v) / 60) * 0.5; }
    }
    // body attitude: dive under braking, squat on throttle, roll in corners
    const acc = dt > 0 ? (v - lastSpeed) / dt : 0; lastSpeed = v;
    const tp = Math.max(-0.012, Math.min(0.012, -acc * 0.00035)), trl = Math.max(-0.014, Math.min(0.014, steerVis * v * v * 0.00004));
    pitch += (tp - pitch) * Math.min(1, dt * 6); roll += (trl - roll) * Math.min(1, dt * 6);
    chassis.rotation.x = pitch; chassis.rotation.z = -roll;
    // rain light / harvesting flash (4 Hz)
    if (lightMesh) {
      if (state.rainLight || state.flash) { tLight += dt; lightMesh.visible = (tLight * 4 % 1) < 0.5; }
      else if (lightMesh.visible) { lightMesh.visible = false; tLight = 0; }
    }
  }

  /**
   * Repaints this car for a changed team visual (new sponsor in a slot, new colours or design, between seasons).
   * Cheap when nothing changed. The old atlas is released. Helmets follow (visor strip and side logos).
   */
  function setLivery(teamVisual) {
    if (!teamVisual) return false;
    const next = getLivery(teamVisual, { quality, number: carNumber, hero, player });
    const same = next.key === livery.key;
    team = teamVisual;
    if (same) next.release();
    else { for (const [m, kind] of bodies) m.material = next.material(kind); const old = livery; livery = next; old.release(); }
    const cc = coverOf(team), cb = coverBrandOf(team), cr = ringOf(team);
    if (cc !== coverCol || cb !== coverBrand || cr !== coverRing) { coverCol = cc; coverBrand = cb; coverRing = cr; wheelMats = getWheelMaterials(compound, coverCol, coverBrand, coverRing); applyWheels(true); }
    const swap = (h, opts) => {
      if (!h) return h;
      const n = createHelmet(driver, Object.assign({ quality, team }, opts));
      if (n.userData.skinKey && n.userData.skinKey === h.userData.skinKey) { n.userData.dispose(); return h; }
      n.position.copy(h.position); n.rotation.copy(h.rotation); n.visible = h.visible;
      const par = h.parent; const k = helmets.indexOf(h); if (k >= 0) helmets[k] = n;
      h.userData.dispose(); if (par) par.add(n);
      return n;
    };
    helmet0 = swap(helmet0, { detail: hero ? 'hero' : 'car' }); helmet1 = swap(helmet1, { detail: 'car', lod: 1 }); helmet2 = swap(helmet2, { detail: 'car', lod: 2 });
    return !same;
  }

  function dispose() {
    if (group.parent) group.parent.remove(group);
    for (const h of helmets) if (h.userData && h.userData.dispose) h.userData.dispose();
    livery.release(); releaseWheels();
    if (--GEO.refs <= 0) { GEO.refs = 0; disposeShared(); }
    group.clear();
  }

  setLOD(baseLevel);
  update(0);
  return {
    group, anchors, setState, update, setLOD, setSunShadow, dims: Object.assign({}, CAR_DIMS), dispose,
    // extras (not in the contract, safe to ignore)
    setLivery, setCockpitActive() {}, get team() { return team; }, driver, get lod() { return lod; }, helmet: () => helmet0 || helmet1 || helmet2,
    // drive mode: where the cockpit attaches (the chassis group carries dive and roll) and the paint it can borrow
    chassis, drive, steering: { pos: STEER_POS.slice(), tilt: STEER_TILT }, helmetPos: HELMET_POS.slice(), liveryMaterial: kind => livery.material(kind), get steerVis() { return steerVis; },
    /** Resolves when the livery atlas has all its logo files painted in. */
    get ready() { return livery.ready || Promise.resolve(true); },
  };
}
