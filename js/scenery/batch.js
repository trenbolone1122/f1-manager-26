// Geometry accumulation: static scenery is merged per (material key, spatial chunk) so a whole circuit is a few
// hundred draw calls at most and three.js frustum culling works per chunk. Owner: track_builder.
import * as THREE from 'three';

export class Buf {
  constructor(spec) {
    this.spec = spec;              // { color:bool, uv:bool, extra:{ name:size } }
    this.pos = []; this.nor = []; this.idx = [];
    this.uv = spec.uv ? [] : null; this.col = spec.color ? [] : null;
    this.ex = {};
    if (spec.extra) for (const k in spec.extra) this.ex[k] = [];
    this.count = 0;
  }
  // returns the vertex index
  v(x, y, z, nx, ny, nz, u, vv, r, g, b) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz);
    if (this.uv) this.uv.push(u || 0, vv || 0);
    if (this.col) this.col.push(r === undefined ? 1 : r, g === undefined ? 1 : g, b === undefined ? 1 : b);
    return this.count++;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  // quad a-b-c-d (perimeter order); winding is fixed so the face normal agrees with the vertex normals
  quad(a, b, c, d) {
    const p = this.pos, n = this.nor;
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    let ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
    let vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
    let cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-10) {   // a and b coincide (tapered strip): use the other triangle
      ux = vx; uy = vy; uz = vz; vx = p[d * 3] - ax; vy = p[d * 3 + 1] - ay; vz = p[d * 3 + 2] - az;
      cx = uy * vz - uz * vy; cy = uz * vx - ux * vz; cz = ux * vy - uy * vx;
    }
    const s = cx * (n[a * 3] + n[c * 3]) + cy * (n[a * 3 + 1] + n[c * 3 + 1]) + cz * (n[a * 3 + 2] + n[c * 3 + 2]);
    if (s >= 0) this.idx.push(a, b, c, a, c, d); else this.idx.push(a, c, b, a, d, c);
  }
}

export class Batch {
  constructor(chunk = 320) { this.chunk = chunk; this.buckets = new Map(); this.specs = {}; }
  define(key, spec) { this.specs[key] = spec; return this; }
  get(key, x, z) {
    const sp = this.specs[key], c = (sp && sp.chunk) || this.chunk, id = key + '|' + Math.floor(x / c) + '|' + Math.floor(z / c);   // spec.chunk: own cell size for that key
    let b = this.buckets.get(id);
    if (!b) { b = new Buf(this.specs[key] || { uv: true, color: false }); b.key = key; this.buckets.set(id, b); }
    return b;
  }
  // materials: { key: Material }, flags: { key: { cast, receive, order } }
  build(group, materials, flags = {}) {
    const stats = { meshes: 0, tris: 0 };
    for (const b of this.buckets.values()) {
      if (!b.idx.length) continue;
      const mat = materials[b.key];
      if (!mat) { console.warn('[track] no material for', b.key); continue; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      if (b.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      if (b.col) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      for (const k in b.ex) g.setAttribute(k, new THREE.Float32BufferAttribute(b.ex[k], b.spec.extra[k]));
      g.setIndex(b.count > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
      g.computeBoundingSphere(); g.computeBoundingBox();
      const m = new THREE.Mesh(g, mat);
      const f = flags[b.key] || {};
      m.castShadow = !!f.cast; m.receiveShadow = f.receive !== false;
      if (f.order !== undefined) m.renderOrder = f.order;
      m.matrixAutoUpdate = false; m.name = b.key;
      group.add(m);
      stats.meshes++; stats.tris += b.idx.length / 3;
    }
    this.buckets.clear();
    return stats;
  }
}

// ---- small helpers shared by the scenery builders

// axis-aligned-in-its-own-frame box: centre (cx, cy, cz), half sizes (hx, hy, hz), rotated by heading h (forward = +hz axis)
// uvFn(face, u, v) optional; faces: 0 +x(left) 1 -x 2 +y 3 -y 4 +z(front) 5 -z
export function addBox(buf, cx, cy, cz, hx, hy, hz, h, opt = {}) {
  const sn = Math.sin(h), cs = Math.cos(h);
  const col = opt.color || [1, 1, 1];
  const uv = opt.uv || [0, 0, 1, 1];           // u0 v0 u1 v1 applied to every side face
  const P = (lx, ly, lz) => [cx + lx * cs + lz * sn, cy + ly, cz - lx * sn + lz * cs];
  const N = (lx, ly, lz) => [lx * cs + lz * sn, ly, -lx * sn + lz * cs];
  const face = (c, n, fi) => {
    if (opt.skip && opt.skip.includes(fi)) return;
    const f = opt.faceUV && opt.faceUV[fi] || uv, k = opt.faceColor && opt.faceColor[fi] || col;
    const nn = N(...n);
    const id = c.map((q, i) => { const p = P(...q); return buf.v(p[0], p[1], p[2], nn[0], nn[1], nn[2], (i === 0 || i === 3) ? f[0] : f[2], i < 2 ? f[1] : f[3], k[0], k[1], k[2]); });
    buf.quad(id[0], id[1], id[2], id[3]);
  };
  face([[hx, -hy, -hz], [hx, -hy, hz], [hx, hy, hz], [hx, hy, -hz]], [1, 0, 0], 0);
  face([[-hx, -hy, hz], [-hx, -hy, -hz], [-hx, hy, -hz], [-hx, hy, hz]], [-1, 0, 0], 1);
  face([[-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz], [-hx, hy, hz]], [0, 1, 0], 2);
  face([[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], [0, -1, 0], 3);
  face([[hx, -hy, hz], [-hx, -hy, hz], [-hx, hy, hz], [hx, hy, hz]], [0, 0, 1], 4);
  face([[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz]], [0, 0, -1], 5);
}

// free quad from four points (perimeter order) with one normal
export function addQuad(buf, p0, p1, p2, p3, n, uv = [0, 0, 1, 1], col = [1, 1, 1]) {
  const a = buf.v(p0[0], p0[1], p0[2], n[0], n[1], n[2], uv[0], uv[1], col[0], col[1], col[2]);
  const b = buf.v(p1[0], p1[1], p1[2], n[0], n[1], n[2], uv[2], uv[1], col[0], col[1], col[2]);
  const c = buf.v(p2[0], p2[1], p2[2], n[0], n[1], n[2], uv[2], uv[3], col[0], col[1], col[2]);
  const d = buf.v(p3[0], p3[1], p3[2], n[0], n[1], n[2], uv[0], uv[3], col[0], col[1], col[2]);
  buf.quad(a, b, c, d);
}

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// tileable-free 2D value noise + fbm for terrain and scatter (deterministic)
function h2(ix, iz, seed) { let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 2147483647); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export function vnoise(x, z, seed = 1) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = h2(ix, iz, seed), b = h2(ix + 1, iz, seed), c = h2(ix, iz + 1, seed), d = h2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
export function fbm(x, z, oct = 4, seed = 1) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let o = 0; o < oct; o++) { s += a * vnoise(x * f, z * f, seed + o * 17); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}
