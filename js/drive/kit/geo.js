// Drive mode geometry kit: the small set of builders every procedural part of the driven car is made from.
//
// A "part" is { p: [x,y,z...], uv: [u,v...], i: [triangle indices], c: [r,g,b...] | null }.
// UVs are in metres along the surface (u round a section, v along it), so one material tiles at the same real size on
// every part. Normals are not stored: geometry() computes them with a crease angle, so a loft is smooth along itself,
// a bevel is smooth round its arc, and a cap or a sharp corner stays hard, without the builders sharing vertices by hand.
//
// Units are metres. Builders return parts whose triangles face outwards (orient() checks the signed volume).
import * as THREE from 'three';

const V3 = THREE.Vector3;
const TAU = Math.PI * 2;
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const V = (x, y, z) => new V3(x, y, z);

export function part() { return { p: [], uv: [], i: [], c: null }; }

// ---------------------------------------------------------------------------------------------------------
// Combining and moving parts
// ---------------------------------------------------------------------------------------------------------
export function merge(...parts) {
  const out = part(), list = parts.flat(Infinity).filter(Boolean);
  const coloured = list.some(q => q.c);
  if (coloured) out.c = [];
  for (const q of list) {
    const b = out.p.length / 3, nv = q.p.length / 3;
    for (let k = 0; k < q.p.length; k++) out.p.push(q.p[k]);
    for (let k = 0; k < nv * 2; k++) out.uv.push(q.uv[k] || 0);
    for (let k = 0; k < q.i.length; k++) out.i.push(b + q.i[k]);
    if (coloured) { if (q.c) for (let k = 0; k < q.c.length; k++) out.c.push(q.c[k]); else for (let k = 0; k < nv * 3; k++) out.c.push(1); }
  }
  return out;
}
const _col = new THREE.Color();
/** Vertex colour for the whole part (linear RGB from a CSS colour or hex number). */
export function tint(q, colour) {
  _col.set(colour); const nv = q.p.length / 3; q.c = new Array(nv * 3);
  for (let k = 0; k < nv; k++) { q.c[k * 3] = _col.r; q.c[k * 3 + 1] = _col.g; q.c[k * 3 + 2] = _col.b; }
  return q;
}
const _v = new V3();
export function xf(q, m) {
  for (let k = 0; k < q.p.length; k += 3) { _v.set(q.p[k], q.p[k + 1], q.p[k + 2]).applyMatrix4(m); q.p[k] = _v.x; q.p[k + 1] = _v.y; q.p[k + 2] = _v.z; }
  if (m.determinant() < 0) flip(q);
  return q;
}
const _m = new THREE.Matrix4(), _e = new THREE.Euler(), _q = new THREE.Quaternion(), _s = new V3(1, 1, 1);
export function move(q, x, y, z) { for (let k = 0; k < q.p.length; k += 3) { q.p[k] += x; q.p[k + 1] += y; q.p[k + 2] += z; } return q; }
/** Rotate (Euler XYZ, radians) then translate. */
export function place(q, x, y, z, rx = 0, ry = 0, rz = 0, order = 'XYZ') {
  _m.compose(_v.set(x, y, z).clone(), _q.setFromEuler(_e.set(rx, ry, rz, order)), _s);
  return xf(q, _m);
}
export function scale(q, sx, sy = sx, sz = sx) {
  for (let k = 0; k < q.p.length; k += 3) { q.p[k] *= sx; q.p[k + 1] *= sy; q.p[k + 2] *= sz; }
  if (sx * sy * sz < 0) flip(q);
  return q;
}
export function flip(q) { for (let t = 0; t < q.i.length; t += 3) { const a = q.i[t + 1]; q.i[t + 1] = q.i[t + 2]; q.i[t + 2] = a; } return q; }
export function clone(q) { return { p: q.p.slice(), uv: q.uv.slice(), i: q.i.slice(), c: q.c ? q.c.slice() : null }; }
/** The same part on the other side of the car (x negated, facing kept outwards). */
export function mirrorX(q) { const o = clone(q); for (let k = 0; k < o.p.length; k += 3) o.p[k] = -o.p[k]; return flip(o); }
export function both(q) { return merge(q, mirrorX(q)); }
/** Makes the triangles face away from the inside of the part (signed volume about its own centre). */
export function orient(q) {
  let cx = 0, cy = 0, cz = 0; const nv = q.p.length / 3;
  for (let k = 0; k < q.p.length; k += 3) { cx += q.p[k]; cy += q.p[k + 1]; cz += q.p[k + 2]; }
  cx /= nv; cy /= nv; cz /= nv;
  let vol = 0;
  for (let t = 0; t < q.i.length; t += 3) {
    const a = q.i[t] * 3, b = q.i[t + 1] * 3, c = q.i[t + 2] * 3;
    const ax = q.p[a] - cx, ay = q.p[a + 1] - cy, az = q.p[a + 2] - cz, bx = q.p[b] - cx, by = q.p[b + 1] - cy, bz = q.p[b + 2] - cz, dx = q.p[c] - cx, dy = q.p[c + 1] - cy, dz = q.p[c + 2] - cz;
    vol += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
  }
  return vol < 0 ? flip(q) : q;
}

// ---------------------------------------------------------------------------------------------------------
// Lofts
// ---------------------------------------------------------------------------------------------------------
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function centroid(r) { let x = 0, y = 0, z = 0; for (const q of r) { x += q[0]; y += q[1]; z += q[2]; } return [x / r.length, y / r.length, z / r.length]; }
/**
 * Skin over a row of rings (each an array of [x,y,z], all the same length).
 * o.closed (default true): the ring wraps round. o.capA / o.capB: close the first / last ring with a fan.
 * o.keep: do not re-orient (for open sheets whose facing the caller has chosen by ring order). o.u0, o.v0: UV offsets.
 */
export function loft(rings, o = {}) {
  const P = part(), nr = rings.length, m = rings[0].length, closed = o.closed !== false, cols = closed ? m + 1 : m;
  const cen = rings.map(centroid);
  let v = o.v0 || 0;
  for (let r = 0; r < nr; r++) {
    if (r) { let d = dist(cen[r], cen[r - 1]); if (d < 1e-5) { d = 0; for (let k = 0; k < m; k++) d += dist(rings[r][k], rings[r - 1][k]); d /= m; } v += d; }
    let u = o.u0 || 0;
    for (let k = 0; k < cols; k++) {
      const q = rings[r][k % m];
      if (k) u += dist(q, rings[r][(k - 1) % m]);
      P.p.push(q[0], q[1], q[2]); P.uv.push(u, v);
    }
  }
  for (let r = 0; r < nr - 1; r++) for (let k = 0; k < cols - 1; k++) {
    const a = r * cols + k, b = a + 1, c = a + cols, d = c + 1;
    P.i.push(a, b, c, b, d, c);
  }
  const cap = (r, rev) => {
    const b = P.p.length / 3, c = cen[r], ring = rings[r];
    P.p.push(c[0], c[1], c[2]); P.uv.push(0, 0);
    // planar UVs in the plane of the ring (two axes from the first spoke and the ring normal)
    const ax = new V3(ring[0][0] - c[0], ring[0][1] - c[1], ring[0][2] - c[2]).normalize();
    const q1 = ring[Math.floor(m / 4) || 1], ay0 = new V3(q1[0] - c[0], q1[1] - c[1], q1[2] - c[2]);
    const nrm = new V3().crossVectors(ax, ay0).normalize(), ay = new V3().crossVectors(nrm, ax);
    for (let k = 0; k < m; k++) { const q = ring[k], dx = q[0] - c[0], dy = q[1] - c[1], dz = q[2] - c[2]; P.p.push(q[0], q[1], q[2]); P.uv.push(dx * ax.x + dy * ax.y + dz * ax.z, dx * ay.x + dy * ay.y + dz * ay.z); }
    for (let k = 0; k < m; k++) { const a = b + 1 + k, d = b + 1 + (k + 1) % m; if (rev) P.i.push(b, d, a); else P.i.push(b, a, d); }
  };
  if (closed && o.capA) cap(0, true);
  if (closed && o.capB) cap(nr - 1, false);
  return o.keep ? P : orient(P);
}

/** Ring of n points: fn(angle, k) -> [x, y, z]. */
export function ring(n, fn) { const r = []; for (let k = 0; k < n; k++) r.push(fn(k / n * TAU, k)); return r; }

/**
 * Tube along a list of points (Vector3). radius: number | [rx, ry] | (t, k) => number | [rx, ry]; rx lies along the
 * frame normal (started from o.ref, default up), ry along the binormal. o.capA/o.capB: flat ends; o.roundA/o.roundB:
 * domed ends (o.dome = segments, default 3). o.twist: (t) => radians, rotation of the section about the path.
 */
export function tube(points, radius, seg = 12, o = {}) {
  const n = points.length, T = [], N = [], B = [];
  for (let k = 0; k < n; k++) {
    const a = points[Math.max(0, k - 1)], b = points[Math.min(n - 1, k + 1)];
    T.push(new V3().subVectors(b, a).normalize());
  }
  const ref = (o.ref || V(0, 1, 0)).clone();
  let nrm = ref.sub(T[0].clone().multiplyScalar(ref.dot(T[0])));
  if (nrm.lengthSq() < 1e-8) nrm = new V3(1, 0, 0).sub(T[0].clone().multiplyScalar(T[0].x));
  nrm.normalize();
  for (let k = 0; k < n; k++) {
    if (k) {            // parallel transport: carry the normal along, removing the part along the new tangent
      nrm = nrm.clone().sub(T[k].clone().multiplyScalar(nrm.dot(T[k])));
      if (nrm.lengthSq() < 1e-10) nrm = N[k - 1].clone(); nrm.normalize();
    }
    N.push(nrm.clone()); B.push(new V3().crossVectors(T[k], nrm).normalize());
  }
  const rad = (t, k) => { const r = typeof radius === 'function' ? radius(t, k) : radius; return Array.isArray(r) ? r : [r, r]; };
  const section = (k, sc, off) => {
    const t = n > 1 ? k / (n - 1) : 0, [rx, ry] = rad(t, k), tw = o.twist ? o.twist(t) : 0, c = points[k];
    const cx = c.x + T[k].x * off, cy = c.y + T[k].y * off, cz = c.z + T[k].z * off;
    return ring(seg, a => {
      const ca = Math.cos(a + tw) * rx * sc, sa = Math.sin(a + tw) * ry * sc;
      return [cx + N[k].x * ca + B[k].x * sa, cy + N[k].y * ca + B[k].y * sa, cz + N[k].z * ca + B[k].z * sa];
    });
  };
  const rings = [], dome = o.dome || 3;
  if (o.roundA) { const [rx, ry] = rad(0, 0), r = Math.min(rx, ry); for (let j = dome; j >= 1; j--) { const a = j / dome * Math.PI / 2; rings.push(section(0, Math.max(0.02, Math.cos(a)), -r * Math.sin(a))); } }
  for (let k = 0; k < n; k++) rings.push(section(k, 1, 0));
  if (o.roundB) { const [rx, ry] = rad(1, n - 1), r = Math.min(rx, ry); for (let j = 1; j <= dome; j++) { const a = j / dome * Math.PI / 2; rings.push(section(n - 1, Math.max(0.02, Math.cos(a)), r * Math.sin(a))); } }
  return loft(rings, { capA: o.capA || o.roundA, capB: o.capB || o.roundB });
}
/** Smooth curve through points (centripetal Catmull-Rom), sampled n times. */
export function curve(pts, n, closed = false) { return new THREE.CatmullRomCurve3(pts, closed, 'centripetal').getPoints(n); }

/** Solid of revolution about +Y: profile is [[radius, y], ...] from one end to the other. */
export function lathe(profile, seg = 24, o = {}) {
  const rings = profile.map(([r, y]) => ring(seg, a => [Math.cos(a) * Math.max(r, 1e-5), y, Math.sin(a) * Math.max(r, 1e-5)]));
  return loft(rings, { capA: o.capA, capB: o.capB });
}
/** Lathe laid along +Z (the usual axis of a knob or a button on a panel that faces -Z or +Z). profile: [[radius, z], ...]. */
export function latheZ(profile, seg = 24, o = {}) {
  const rings = profile.map(([r, z]) => ring(seg, a => [Math.cos(a) * Math.max(r, 1e-5), Math.sin(a) * Math.max(r, 1e-5), z]));
  return loft(rings, { capA: o.capA, capB: o.capB });
}
export function ellipsoid(rx, ry, rz, seg = 12) {
  const rings = [];
  for (let j = 0; j <= seg; j++) { const a = j / seg * Math.PI, s = Math.max(Math.sin(a), 1e-4), c = Math.cos(a); rings.push(ring(seg * 2, b => [rx * s * Math.cos(b), ry * c, rz * s * Math.sin(b)])); }
  return loft(rings);
}
/** Rounded stick from a to b (Vector3) with radii ra, rb. */
export function capsule(a, b, ra, rb = ra, seg = 12, o = {}) {
  return tube([a, a.clone().lerp(b, 0.5), b], t => lerp(ra, rb, t), seg, Object.assign({ roundA: true, roundB: true }, o));
}

// ---------------------------------------------------------------------------------------------------------
// Outlines and extrusions
// ---------------------------------------------------------------------------------------------------------
/** Signed area of a 2D outline (positive = counter-clockwise). */
export function area2(o) { let a = 0; for (let k = 0; k < o.length; k++) { const p = o[k], q = o[(k + 1) % o.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
export function ccw(o) { return area2(o) < 0 ? o.slice().reverse() : o; }
/** Rounded rectangle outline centred on (cx, cy); r may be one radius or [tl, tr, br, bl]. n = points per corner. */
export function roundRect(w, h, r = 0, n = 5, cx = 0, cy = 0) {
  const R = Array.isArray(r) ? r : [r, r, r, r], hw = w / 2, hh = h / 2, out = [];
  const corner = (x, y, rad, a0) => { if (rad <= 1e-6) { out.push([cx + x, cy + y]); return; } const ox = x - Math.sign(x) * rad, oy = y - Math.sign(y) * rad; for (let k = 0; k <= n; k++) { const a = a0 + k / n * Math.PI / 2; out.push([cx + ox + Math.cos(a) * rad, cy + oy + Math.sin(a) * rad]); } };
  corner(hw, hh, R[1], 0); corner(-hw, hh, R[0], Math.PI / 2); corner(-hw, -hh, R[3], Math.PI); corner(hw, -hh, R[2], Math.PI * 1.5);
  return out;
}
export function circle(r, n = 24, cx = 0, cy = 0) { const o = []; for (let k = 0; k < n; k++) { const a = k / n * TAU; o.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } return o; }
/** Rounds the corners of a polygon: radius r (or a per-vertex list), n points per corner. */
export function fillet(poly, r, n = 4) {
  const out = [], m = poly.length;
  for (let k = 0; k < m; k++) {
    const p = poly[k], a = poly[(k + m - 1) % m], b = poly[(k + 1) % m], rad = Array.isArray(r) ? r[k] : r;
    const ax = a[0] - p[0], ay = a[1] - p[1], bx = b[0] - p[0], by = b[1] - p[1], la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    const cosT = clamp((ax * bx + ay * by) / (la * lb), -1, 1), half = Math.acos(cosT) / 2;
    if (!rad || half > Math.PI / 2 - 0.02) { out.push(p); continue; }
    const t = Math.min(rad / Math.tan(half), la * 0.45, lb * 0.45), rr = t * Math.tan(half);
    const p1 = [p[0] + ax / la * t, p[1] + ay / la * t], p2 = [p[0] + bx / lb * t, p[1] + by / lb * t];
    const mx = ax / la + bx / lb, my = ay / la + by / lb, ml = Math.hypot(mx, my) || 1, cd = rr / Math.sin(half);
    const c = [p[0] + mx / ml * cd, p[1] + my / ml * cd];
    let a0 = Math.atan2(p1[1] - c[1], p1[0] - c[0]), a1 = Math.atan2(p2[1] - c[1], p2[0] - c[0]), da = a1 - a0;
    while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
    for (let j = 0; j <= n; j++) { const an = a0 + da * j / n; out.push([c[0] + Math.cos(an) * rr, c[1] + Math.sin(an) * rr]); }
  }
  return out;
}
/** Outline moved inwards by d (mitred, limited at sharp corners). */
export function inset(poly, d) {
  const m = poly.length, out = [];
  for (let k = 0; k < m; k++) {
    const p = poly[k], a = poly[(k + m - 1) % m], b = poly[(k + 1) % m];
    let e1x = p[0] - a[0], e1y = p[1] - a[1], e2x = b[0] - p[0], e2y = b[1] - p[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1; e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
    // inward normal of a counter-clockwise outline is to the left of the edge direction
    let nx = -e1y - e2y, ny = e1x + e2x; const nl = Math.hypot(nx, ny);
    if (nl < 1e-6) { nx = -e1y; ny = e1x; } else { nx /= nl; ny /= nl; }
    const cosH = Math.max(0.4, nx * -e1y + ny * e1x);
    out.push([p[0] + nx * d / cosH, p[1] + ny * d / cosH]);
  }
  return out;
}
/**
 * Extrusion of a 2D outline (in x,y) from z0 to z1, with rounded edges front and back.
 * o.bevel: radius of the edge round (default 0); o.bevelSeg: segments of that round (default 3);
 * o.capA / o.capB (default true): close the z0 / z1 face; o.holes: outlines cut through both faces (walls added).
 */
export function extrude(outline, z0, z1, o = {}) {
  const poly = ccw(outline), b = Math.min(o.bevel || 0, Math.abs(z1 - z0) / 2 - 1e-5), bs = b > 0 ? (o.bevelSeg || 3) : 0;
  const lo = Math.min(z0, z1), hi = Math.max(z0, z1), rings = [];
  const at = (ins, z) => (ins > 1e-7 ? inset(poly, ins) : poly).map(q => [q[0], q[1], z]);
  for (let j = 0; j < bs; j++) { const a = j / bs * Math.PI / 2; rings.push(at(b * (1 - Math.sin(a)), lo + b * (1 - Math.cos(a)))); }
  rings.push(at(0, lo + b)); rings.push(at(0, hi - b));
  for (let j = bs - 1; j >= 0; j--) { const a = j / bs * Math.PI / 2; rings.push(at(b * (1 - Math.sin(a)), hi - b * (1 - Math.cos(a)))); }
  const wall = loft(rings);
  const parts = [wall];
  const face = (z, front) => {
    const pts = (b > 0 ? inset(poly, b) : poly), P = part();
    const contour = pts.map(q => new THREE.Vector2(q[0], q[1])), holes = (o.holes || []).map(h => ccw(h).reverse().map(q => new THREE.Vector2(q[0], q[1])));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes), all = contour.concat(...holes);
    for (const q of all) { P.p.push(q.x, q.y, z); P.uv.push(q.x, q.y); }
    for (const t of tris) { if (front) P.i.push(t[0], t[1], t[2]); else P.i.push(t[0], t[2], t[1]); }
    return P;
  };
  if (o.capA !== false) parts.push(face(lo, false));
  if (o.capB !== false) parts.push(face(hi, true));
  for (const h of o.holes || []) { const hw = loft([ccw(h).map(q => [q[0], q[1], lo]), ccw(h).map(q => [q[0], q[1], hi])], { keep: true }); parts.push(flip(orient(hw))); }
  return merge(parts);
}
/** Box with rounded edges, centred on the origin. r = edge radius. */
export function box(w, h, d, r = 0, n = 3) {
  const rr = Math.min(r, w / 2 - 1e-5, h / 2 - 1e-5, d / 2 - 1e-5);
  return extrude(rr > 0 ? roundRect(w, h, rr, n) : [[w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2], [w / 2, -h / 2]], -d / 2, d / 2, { bevel: Math.max(0, rr), bevelSeg: n });
}
/** Flat sheet with thickness from a row of [x,y,z] stations left and right (a belt, a strap, a flap): two edges, n stations. */
export function strip(left, right, thick = 0.002) {
  const rings = [];
  for (let k = 0; k < left.length; k++) {
    const l = left[k], r = right[k], a = left[Math.max(0, k - 1)], b = left[Math.min(left.length - 1, k + 1)];
    const t = new V3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize(), w = new V3(r[0] - l[0], r[1] - l[1], r[2] - l[2]).normalize();
    const nrm = new V3().crossVectors(w, t).normalize().multiplyScalar(thick / 2);
    rings.push([[l[0] + nrm.x, l[1] + nrm.y, l[2] + nrm.z], [r[0] + nrm.x, r[1] + nrm.y, r[2] + nrm.z], [r[0] - nrm.x, r[1] - nrm.y, r[2] - nrm.z], [l[0] - nrm.x, l[1] - nrm.y, l[2] - nrm.z]]);
  }
  return loft(rings, { capA: true, capB: true });
}

// ---------------------------------------------------------------------------------------------------------
// Part -> BufferGeometry
// ---------------------------------------------------------------------------------------------------------
/**
 * Builds the geometry with crease-angle normals: at each vertex the normals of all faces that meet at that position
 * are averaged if they lie within `crease` degrees of the vertex's own faces, so UV seams and separately built pieces
 * shade as one surface and real edges stay sharp.
 */
export function geometry(q, o = {}) {
  const crease = Math.cos((o.crease == null ? 42 : o.crease) * Math.PI / 180);
  const nv = q.p.length / 3, P = q.p, acc = new Float32Array(nv * 3);
  for (let t = 0; t < q.i.length; t += 3) {
    const a = q.i[t] * 3, b = q.i[t + 1] * 3, c = q.i[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { acc[k] += nx; acc[k + 1] += ny; acc[k + 2] += nz; }
  }
  const own = new Float32Array(nv * 3);
  for (let k = 0; k < nv * 3; k += 3) { const l = Math.hypot(acc[k], acc[k + 1], acc[k + 2]) || 1; own[k] = acc[k] / l; own[k + 1] = acc[k + 1] / l; own[k + 2] = acc[k + 2] / l; }
  const groups = new Map(), S = 1 / (o.weld || 2e-5);
  for (let k = 0; k < nv; k++) { const key = Math.round(P[k * 3] * S) + ',' + Math.round(P[k * 3 + 1] * S) + ',' + Math.round(P[k * 3 + 2] * S); let g = groups.get(key); if (!g) groups.set(key, g = []); g.push(k); }
  const N = new Float32Array(nv * 3);
  for (const g of groups.values()) {
    for (const v of g) {
      let x = 0, y = 0, z = 0; const o3 = v * 3;
      if (g.length === 1) { x = acc[o3]; y = acc[o3 + 1]; z = acc[o3 + 2]; }
      else for (const w of g) { const w3 = w * 3; if (own[o3] * own[w3] + own[o3 + 1] * own[w3 + 1] + own[o3 + 2] * own[w3 + 2] >= crease) { x += acc[w3]; y += acc[w3 + 1]; z += acc[w3 + 2]; } }
      const l = Math.hypot(x, y, z);
      if (l > 1e-20) { N[o3] = x / l; N[o3 + 1] = y / l; N[o3 + 2] = z / l; } else { N[o3] = 0; N[o3 + 1] = 1; N[o3 + 2] = 0; }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(q.uv, 2));
  if (q.c) g.setAttribute('color', new THREE.Float32BufferAttribute(q.c, 3));
  g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(q.i, 1) : new THREE.Uint16BufferAttribute(q.i, 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}
/** Triangle count of a part. */
export const tris = q => q.i.length / 3;
/** A mesh from parts: mesh(material, part, part...). */
export function mesh(material, ...parts) { const m = new THREE.Mesh(geometry(merge(parts)), material); return m; }
/** Scales the UVs of a part (to give one piece a different texture size or direction: sx, sy, swap). */
export function uvScale(q, sx, sy = sx, swap = false) { for (let k = 0; k < q.uv.length; k += 2) { const u = q.uv[k] * sx, v = q.uv[k + 1] * sy; q.uv[k] = swap ? v : u; q.uv[k + 1] = swap ? u : v; } return q; }
/** Replaces the UVs with a flat projection: 0..1 over the box [x0,x1] x [y0,y1] of two chosen axes ('xy', 'xz', 'zy'). */
export function uvPlanar(q, axes, a0, a1, b0, b1, rect = [0, 0, 1, 1]) {
  const ia = 'xyz'.indexOf(axes[0]), ib = 'xyz'.indexOf(axes[1]);
  for (let k = 0, j = 0; k < q.p.length; k += 3, j += 2) { q.uv[j] = rect[0] + rect[2] * (q.p[k + ia] - a0) / (a1 - a0); q.uv[j + 1] = rect[1] + rect[3] * (q.p[k + ib] - b0) / (b1 - b0); }
  return q;
}
