// Procedural 3D modelling kit: tapered tubes, bevelled bars, lathes, extrusions, lofts,
// double-sided thickness shells, baked vertex occlusion & grime passes, LOD-scaled tessellation,
// and shared motorsport structural assemblies (base plates, I-beams, Warren trusses, railings, stairs).
import { FAM, SOLID, CHANNEL, clamp, lerp, outdoor, radianceCode, hash01, srgbByte } from './ids.js';
import { GeoBuilder } from './mesh.js';

// ---- Vector & 4x4 column-major matrix math

export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vmul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
export function vnorm(a, fb = [0, 1, 0]) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [fb[0], fb[1], fb[2]];
}

// Column-major 4x4 transform: translate(x,y,z) * Ry(yaw) * Rx(pitch) * Rz(roll) * scale(sx,sy,sz)
export function place(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx) {
  const cy = Math.cos(yaw), syw = Math.sin(yaw);
  const cx = Math.cos(pitch), sxp = Math.sin(pitch);
  const cz = Math.cos(roll), szr = Math.sin(roll);
  // R = Ry * Rx * Rz
  const r00 = cy * cz + syw * sxp * szr;
  const r10 = cx * szr;
  const r20 = -syw * cz + cy * sxp * szr;
  const r01 = -cy * szr + syw * sxp * cz;
  const r11 = cx * cz;
  const r21 = syw * szr + cy * sxp * cz;
  const r02 = syw * cx;
  const r12 = -sxp;
  const r22 = cy * cx;
  return new Float32Array([
    r00 * sx, r10 * sx, r20 * sx, 0,
    r01 * sy, r11 * sy, r21 * sy, 0,
    r02 * sz, r12 * sz, r22 * sz, 0,
    x, y, z, 1,
  ]);
}

export function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return o;
}

function perpAxis(v) {
  return Math.abs(v[1]) < 0.9 ? vnorm(vcross([0, 1, 0], v)) : vnorm(vcross([1, 0, 0], v));
}

// Ear-clipping triangulation of a simple 2D polygon [[u, v], ...]. Returns triangle index triples.
export function triangulate2D(poly) {
  const n = poly.length;
  if (n < 3) return [];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const ccw = area >= 0;
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(ccw ? i : n - 1 - i);

  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => {
    const d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p);
    return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9;
  };

  const out = [];
  let guard = n * n + 16;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    const m = idx.length;
    for (let i = 0; i < m; i++) {
      const ia = idx[(i + m - 1) % m], ib = idx[i], ic = idx[(i + 1) % m];
      const a = poly[ia], b = poly[ib], c = poly[ic];
      if (cross(a, b, c) <= 1e-10) continue;
      let contains = false;
      for (let j = 0; j < m; j++) {
        const ip = idx[j];
        if (ip === ia || ip === ib || ip === ic) continue;
        if (inTri(poly[ip], a, b, c)) { contains = true; break; }
      }
      if (!contains) {
        out.push(ia, ib, ic);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

// ---- Shared palette (outdoor-safe sRGB)
export const PAL = Object.freeze({
  concrete: [0.64, 0.63, 0.60],
  concreteLight: [0.74, 0.73, 0.70],
  concreteDark: [0.42, 0.42, 0.41],
  steelDark: [0.16, 0.17, 0.19],
  steelMid: [0.34, 0.36, 0.39],
  steelLight: [0.72, 0.74, 0.76],
  white: [0.85, 0.85, 0.83],
  offWhite: [0.78, 0.78, 0.75],
  graphite: [0.11, 0.115, 0.13],
  charcoal: [0.20, 0.21, 0.23],
  galv: [0.76, 0.78, 0.80],
  alu: [0.82, 0.84, 0.86],
  yellowSafety: [0.84, 0.66, 0.10],
  redAccent: [0.74, 0.12, 0.11],
  orangeSafety: [0.84, 0.36, 0.08],
  rubber: [0.10, 0.10, 0.105],
  darkGlass: [0.08, 0.12, 0.16],
  clearGlass: [0.62, 0.74, 0.80],
  rust: [0.24, 0.13, 0.08],
  grime: [0.14, 0.13, 0.11],
  epoxy: [0.36, 0.38, 0.40],
  warmLight: [1.0, 0.91, 0.74],
  coolLight: [0.88, 0.94, 1.0],
  screenBlue: [0.24, 0.56, 0.92],
  screenCyan: [0.35, 0.80, 0.88],
});

export class PropKit {
  constructor(lod = 0, seed = 17, builder = null, nearTess = 1.0) {
    this.lod = lod;
    this.near = lod === 0;
    this.mid = lod <= 1;
    this.far = lod >= 2;
    this.seed = seed | 0;
    this.nearTess = nearTess;
    this.b = builder || new GeoBuilder(lod === 0 ? 1024 : lod === 1 ? 384 : 128);

    this._col = [0.7, 0.7, 0.7];
    this._occ = 1.0;
    this._mat = [SOLID.PAINT, 140, 40, seed & 255];
    this._fam = FAM.SOLID;
  }

  child(seed = this.seed) {
    return new PropKit(this.lod, seed, null, this.nearTess);
  }

  add(sub, mat4 = null) {
    this.b.append(sub.b, mat4);
    return this;
  }

  // Deterministic hash 0..1 scoped to this kit's seed
  h(salt, salt2 = 0) {
    return hash01(this.seed, salt, salt2);
  }

  // Tessellation count scaled cleanly by LOD (full at LOD0, ~55% at LOD1, min at LOD2)
  n(full, min = 3) {
    if (this.lod >= 2) return Math.max(min, Math.min(full, min));
    if (this.lod === 1) return Math.max(min, Math.round(full * 0.58));
    return Math.max(min, Math.round(full * this.nearTess));
  }

  // ---- Material state setters

  occ(v) { this._occ = clamp(v, 0, 1); return this; }

  _set(fam, id, col, p0 = 0, p1 = 0, p2 = this.seed & 255, clampOutdoor = true) {
    this._fam = fam;
    this.b.curFam = fam;
    this._col = clampOutdoor ? outdoor(col) : [col[0], col[1], col[2]];
    this._mat = [id & 255, clamp(Math.round(p0), 0, 255), clamp(Math.round(p1), 0, 255), p2 & 255];
    return this;
  }

  solid(id, col, p0 = 128, p1 = 0, p2 = this.seed & 255) { return this._set(FAM.SOLID, id, col, p0, p1, p2); }
  paint(col, rough = 0.5, wear = 0.2) { return this._set(FAM.SOLID, SOLID.PAINT, col, rough * 255, wear * 255); }
  concrete(col = PAL.concrete, jointDm = 20, wear = 0.35) { return this._set(FAM.SOLID, SOLID.CONCRETE, col, jointDm, wear * 255); }
  steel(col = PAL.steelDark, rough = 0.42, rust = 0.14) { return this._set(FAM.SOLID, SOLID.METAL_PAINTED, col, rough * 255, rust * 255); }
  bare(kind = 2, rough = 0.42, col = PAL.galv) { return this._set(FAM.SOLID, SOLID.METAL_BARE, col, rough * 255, kind); }
  darkGlass(col = PAL.darkGlass, rough = 0.06, tint = 0.65) { return this._set(FAM.SOLID, SOLID.DARK_GLASS, col, rough * 255, tint * 255); }
  plastic(col, rough = 0.38, scuff = 0.25) { return this._set(FAM.SOLID, SOLID.PLASTIC, col, rough * 255, scuff * 255); }
  rubber(col = PAL.rubber, rough = 0.72, pat = 0) { return this._set(FAM.SOLID, SOLID.RUBBER, col, rough * 255, pat); }
  roofing(kind = 1, col = PAL.steelLight, wear = 0.25) { return this._set(FAM.SOLID, SOLID.ROOF, col, kind, wear * 255); }
  fabric(col, pat = 0, altIdx = 0) { return this._set(FAM.SOLID, SOLID.FABRIC, col, pat, altIdx); }
  epoxy(col = PAL.epoxy, gloss = 0.09, wear = 0.32) { return this._set(FAM.SOLID, SOLID.EPOXY, col, gloss * 255, wear * 255); }
  block(col = PAL.offWhite, rough = 0.62, wear = 0.22) { return this._set(FAM.SOLID, SOLID.BLOCK, col, rough * 255, wear * 255); }
  wood(col = [0.46, 0.34, 0.22], rough = 0.55, wear = 0.25) { return this._set(FAM.SOLID, SOLID.WOOD, col, rough * 255, wear * 255); }
  emissive(col, radiance = 4, channel = CHANNEL.ALWAYS) { return this._set(FAM.SOLID, SOLID.EMISSIVE, col, radianceCode(radiance), channel, this.seed & 255, false); }
  lens(col, radiance = 0, channel = CHANNEL.ALWAYS) { return this._set(FAM.SOLID, SOLID.LAMP_LENS, col, radianceCode(radiance), channel, this.seed & 255, false); }
  skin(col) { return this._set(FAM.SOLID, SOLID.SKIN_CLOTH, col, 0, 0); }
  cloth(col, pat = 0) { return this._set(FAM.SOLID, SOLID.SKIN_CLOTH, col, 1, pat); }
  hair(col) { return this._set(FAM.SOLID, SOLID.SKIN_CLOTH, col, 2, 0); }
  glass(col = PAL.clearGlass, opacity = 0.32, rough = 0.06) { return this._set(FAM.GLASS, 0, col, rough * 255, opacity * 255, this.seed & 255, false); }
  facade(style, col, storeyDm = 36, bayDm = 30, seed = this.seed & 255) { return this._set(FAM.FACADE, style, col, storeyDm, bayDm, seed); }
  fenceMesh(col = PAL.galv, pitchMm = 56, cableCm = 55) { return this._set(FAM.FENCE, 0, col, pitchMm, cableCm, this.seed & 255, false); }

  // ---- Vertex emission & marks

  mark() {
    return { v: this.b.count, i: [this.b.idxLen[0], this.b.idxLen[1], this.b.idxLen[2], this.b.idxLen[3]] };
  }

  _v(p, n, u = 0, v = 0, occ = this._occ) {
    const c = this._col, m = this._mat;
    return this.b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], u, v, c[0], c[1], c[2], occ, m[0], m[1], m[2], m[3]);
  }

  tri(a, b, c, uv = null) {
    const n = vnorm(vcross(vsub(b, a), vsub(c, a)));
    const u0 = uv ? uv[0] : 0, v0 = uv ? uv[1] : 0;
    const u1 = uv ? uv[2] : 1, v1 = uv ? uv[3] : 0;
    const u2 = uv ? uv[4] : 0, v2 = uv ? uv[5] : 1;
    const i0 = this._v(a, n, u0, v0);
    const i1 = this._v(b, n, u1, v1);
    const i2 = this._v(c, n, u2, v2);
    this.b.tri(i0, i1, i2, this._fam);
    return this;
  }

  quad(a, b, c, d, uv = null) {
    let n = vcross(vsub(b, a), vsub(c, a));
    if (vdot(n, n) < 1e-12) n = vcross(vsub(c, a), vsub(d, a));
    n = vnorm(n);
    let u0 = 0, v0 = 0, u1 = 1, v1 = 0, u2 = 1, v2 = 1, u3 = 0, v3 = 1;
    if (uv) {
      if (uv.length === 8) {
        [u0, v0, u1, v1, u2, v2, u3, v3] = uv;
      } else {
        u0 = uv[0]; v0 = uv[1]; u1 = uv[2]; v1 = uv[1]; u2 = uv[2]; v2 = uv[3]; u3 = uv[0]; v3 = uv[3];
      }
    }
    const i0 = this._v(a, n, u0, v0);
    const i1 = this._v(b, n, u1, v1);
    const i2 = this._v(c, n, u2, v2);
    const i3 = this._v(d, n, u3, v3);
    this.b.quad(i0, i1, i2, i3, this._fam);
    return this;
  }

  quadFacing(a, b, c, d, desiredN, uv = null) {
    const n = vcross(vsub(b, a), vsub(c, a));
    if (vdot(n, desiredN) < 0) {
      const flippedUv = uv && uv.length === 8 ? [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]] : uv;
      return this.quad(a, d, c, b, flippedUv);
    }
    return this.quad(a, b, c, d, uv);
  }

  panel(center, uAxis, vAxis, w, h, uv = null) {
    const hu = vmul(uAxis, w * 0.5), hv = vmul(vAxis, h * 0.5);
    const a = vsub(vsub(center, hu), hv);
    const b = vsub(vadd(center, hu), hv);
    const c = vadd(vadd(center, hu), hv);
    const d = vadd(vsub(center, hu), hv);
    return this.quad(a, b, c, d, uv || [0, 0, w, 0, w, h, 0, h]);
  }

  // ---- Bevelled bar & box (automatic rolled micro-chamfers at LOD0 preserving crisp face normals)

  bar(p0, p1, w, h, opts = {}) {
    const d = vsub(p1, p0);
    const L = vlen(d);
    if (L < 1e-6) return this;
    const ax = vmul(d, 1 / L);
    let up = opts.up ? vnorm(opts.up) : [0, 1, 0];
    if (Math.abs(vdot(ax, up)) > 0.98) up = [0, 0, 1];
    const rx = vnorm(vcross(up, ax));
    const ry = vnorm(vcross(ax, rx));

    const hw = w * 0.5, hh = h * 0.5;
    const capA = opts.capA !== false;
    const capB = opts.capB !== false;
    const defaultR = this.near ? clamp(Math.min(w, h) * 0.08, 0.0025, 0.012) : 0;
    const r = opts.r !== undefined ? (this.near ? Math.min(opts.r, hw * 0.42, hh * 0.42) : 0) : defaultR;
    const stops = opts.stops && this.mid ? [0, ...opts.stops, 1] : [0, 1];

    // Cross-section profile: 4 flat faces (+ 4 rolled chamfer strips if r > 0)
    // Each entry: [x, y, nx, ny] (split at sharp corners, shared across smooth chamfers)
    const segs = [];
    if (r > 1e-4) {
      const a = hw - r, b = hh - r;
      const d45 = Math.SQRT1_2;
      // Right (+x), Top-right bevel, Top (+y), Top-left bevel, Left (-x), Bot-left bevel, Bot (-y), Bot-right bevel
      segs.push(
        [[hw, -b, 1, 0], [hw, b, 1, 0]],
        [[hw, b, 1, 0], [a, hh, 0, 1], d45],
        [[a, hh, 0, 1], [-a, hh, 0, 1]],
        [[-a, hh, 0, 1], [-hw, b, -1, 0], d45],
        [[-hw, b, -1, 0], [-hw, -b, -1, 0]],
        [[-hw, -b, -1, 0], [-a, -hh, 0, -1], d45],
        [[-a, -hh, 0, -1], [a, -hh, 0, -1]],
        [[a, -hh, 0, -1], [hw, -b, 1, 0], d45],
      );
    } else {
      segs.push(
        [[hw, -hh, 1, 0], [hw, hh, 1, 0]],
        [[hw, hh, 0, 1], [-hw, hh, 0, 1]],
        [[-hw, hh, -1, 0], [-hw, -hh, -1, 0]],
        [[-hw, -hh, 0, -1], [hw, -hh, 0, -1]],
      );
    }

    const pt = (t, lx, ly) => [
      p0[0] + ax[0] * (t * L) + rx[0] * lx + ry[0] * ly,
      p0[1] + ax[1] * (t * L) + rx[1] * lx + ry[1] * ly,
      p0[2] + ax[2] * (t * L) + rx[2] * lx + ry[2] * ly,
    ];
    const nrm = (nx, ny) => [rx[0] * nx + ry[0] * ny, rx[1] * nx + ry[1] * ny, rx[2] * nx + ry[2] * ny];

    let uAcc = 0;
    for (let s = 0; s < segs.length; s++) {
      const [pA, pB] = segs[s];
      const sw = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
      const nA = nrm(pA[2], pA[3]), nB = nrm(pB[2], pB[3]);
      let prev0 = -1, prev1 = -1;
      for (let ti = 0; ti < stops.length; ti++) {
        const t = stops[ti], vCoord = t * L;
        const i0 = this._v(pt(t, pA[0], pA[1]), nA, uAcc, vCoord);
        const i1 = this._v(pt(t, pB[0], pB[1]), nB, uAcc + sw, vCoord);
        if (ti > 0) this.b.quad(prev0, prev1, i1, i0, this._fam);
        prev0 = i0; prev1 = i1;
      }
      uAcc += sw;
    }

    // End caps
    const capLoop = r > 1e-4
      ? [[hw, -hh + r], [hw, hh - r], [hw - r, hh], [-hw + r, hh], [-hw, hh - r], [-hw, -hh + r], [-hw + r, -hh], [hw - r, -hh]]
      : [[hw, -hh], [hw, hh], [-hw, hh], [-hw, -hh]];
    if (capA) {
      const nA = vmul(ax, -1);
      const ids = capLoop.map(([lx, ly]) => this._v(pt(0, lx, ly), nA, lx, ly));
      for (let i = 1; i < ids.length - 1; i++) this.b.tri(ids[0], ids[i + 1], ids[i], this._fam);
    }
    if (capB) {
      const ids = capLoop.map(([lx, ly]) => this._v(pt(1, lx, ly), ax, lx, ly));
      for (let i = 1; i < ids.length - 1; i++) this.b.tri(ids[0], ids[i], ids[i + 1], this._fam);
    }
    return this;
  }

  box(x0, y0, z0, x1, y1, z1, opts = {}) {
    const ax = opts.axis || 'y';
    const cx = 0.5 * (x0 + x1), cy = 0.5 * (y0 + y1), cz = 0.5 * (z0 + z1);
    const sx = Math.abs(x1 - x0), sy = Math.abs(y1 - y0), sz = Math.abs(z1 - z0);
    if (sx < 1e-6 || sy < 1e-6 || sz < 1e-6) return this;
    if (ax === 'x') return this.bar([x0, cy, cz], [x1, cy, cz], sz, sy, { up: [0, 1, 0], ...opts });
    if (ax === 'z') return this.bar([cx, cy, z0], [cx, cy, z1], sx, sy, { up: [0, 1, 0], ...opts });
    return this.bar([cx, y0, cz], [cx, y1, cz], sx, sz, { up: [0, 0, 1], ...opts });
  }

  // ---- Tubes & cylinders (parallel-transported frames with mitred elbow joints)

  tube(pts, radii, segs = 8, opts = {}) {
    const m = pts.length;
    if (m < 2) return this;
    const S = Math.max(3, segs | 0);
    const rad = Array.isArray(radii) ? radii : new Array(m).fill(radii);
    const tangents = [];
    const lens = [0];
    for (let i = 0; i < m; i++) {
      let t;
      if (i === 0) t = vnorm(vsub(pts[1], pts[0]));
      else if (i === m - 1) t = vnorm(vsub(pts[m - 1], pts[m - 2]));
      else t = vnorm(vadd(vnorm(vsub(pts[i], pts[i - 1])), vnorm(vsub(pts[i + 1], pts[i]))));
      tangents.push(t);
      if (i > 0) lens.push(lens[i - 1] + vlen(vsub(pts[i], pts[i - 1])));
    }

    let u = opts.up ? vnorm(vcross(opts.up, tangents[0])) : perpAxis(tangents[0]);
    if (vlen(u) < 0.5) u = perpAxis(tangents[0]);
    let v = vnorm(vcross(tangents[0], u));

    const rings = [];
    for (let i = 0; i < m; i++) {
      const t = tangents[i];
      if (i > 0) {
        // Parallel transport u perpendicular to new tangent
        const d = vdot(u, t);
        u = vnorm(vsub(u, vmul(t, d)), u);
        v = vnorm(vcross(t, u));
      }
      // Mitre scale on interior joints
      let miter = 1;
      if (i > 0 && i < m - 1) {
        const tPrev = vnorm(vsub(pts[i], pts[i - 1]));
        miter = Math.min(1.6, 1 / Math.max(0.45, vdot(t, tPrev)));
      }
      const r = rad[i];
      const ring = [];
      for (let j = 0; j <= S; j++) {
        const a = (j / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const dir = vadd(vmul(u, ca), vmul(v, sa));
        const p = vadd(pts[i], vmul(dir, r * miter));
        ring.push(this._v(p, dir, j / S, lens[i]));
      }
      rings.push(ring);
    }

    for (let i = 0; i < m - 1; i++) {
      const r0 = rings[i], r1 = rings[i + 1];
      for (let j = 0; j < S; j++) this.b.quad(r0[j], r0[j + 1], r1[j + 1], r1[j], this._fam);
    }
    if (opts.capA) {
      const nA = vmul(tangents[0], -1);
      const center = this._v(pts[0], nA, 0.5, 0.5);
      const r0 = rings[0];
      const capIds = [];
      for (let j = 0; j < S; j++) {
        const vi = r0[j];
        capIds.push(this._v([this.b.pos[vi * 3], this.b.pos[vi * 3 + 1], this.b.pos[vi * 3 + 2]], nA, 0, 0));
      }
      for (let j = 0; j < S; j++) this.b.tri(center, capIds[(j + 1) % S], capIds[j], this._fam);
    }
    if (opts.capB) {
      const nB = tangents[m - 1];
      const center = this._v(pts[m - 1], nB, 0.5, 0.5);
      const r1 = rings[m - 1];
      const capIds = [];
      for (let j = 0; j < S; j++) {
        const vi = r1[j];
        capIds.push(this._v([this.b.pos[vi * 3], this.b.pos[vi * 3 + 1], this.b.pos[vi * 3 + 2]], nB, 0, 0));
      }
      for (let j = 0; j < S; j++) this.b.tri(center, capIds[j], capIds[(j + 1) % S], this._fam);
    }
    return this;
  }

  cyl(p0, p1, r0, r1 = r0, segs = 8, opts = {}) {
    const stops = opts.stops && this.mid ? [0, ...opts.stops, 1] : [0, 1];
    const pts = stops.map((t) => [lerp(p0[0], p1[0], t), lerp(p0[1], p1[1], t), lerp(p0[2], p1[2], t)]);
    const rads = stops.map((t) => lerp(r0, r1, t));
    return this.tube(pts, rads, segs, opts);
  }

  // ---- Lathe (solid of revolution along axis; profile = [[along, radius], ...])

  lathe(origin, axis, profile, segs = 10, opts = {}) {
    const ax = vnorm(axis);
    const u = opts.up ? vnorm(vcross(opts.up, ax)) : perpAxis(ax);
    const v = vnorm(vcross(ax, u));
    const S = Math.max(3, segs | 0);
    const m = this.mark();
    const rows = [];
    for (let i = 0; i < profile.length; i++) {
      const [h, r] = profile[i];
      const row = [];
      for (let j = 0; j <= S; j++) {
        const a = (j / S) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const p = [
          origin[0] + ax[0] * h + (u[0] * ca + v[0] * sa) * r,
          origin[1] + ax[1] * h + (u[1] * ca + v[1] * sa) * r,
          origin[2] + ax[2] * h + (u[2] * ca + v[2] * sa) * r,
        ];
        row.push(this._v(p, [u[0] * ca + v[0] * sa, u[1] * ca + v[1] * sa, u[2] * ca + v[2] * sa], j / S, h));
      }
      rows.push(row);
    }
    for (let i = 0; i < rows.length - 1; i++) {
      const r0 = rows[i], r1 = rows[i + 1];
      const rad0 = profile[i][1], rad1 = profile[i + 1][1];
      if (rad0 < 1e-6 && rad1 < 1e-6) continue;
      for (let j = 0; j < S; j++) {
        if (rad0 < 1e-6) this.b.tri(r0[j], r1[j], r1[j + 1], this._fam);
        else if (rad1 < 1e-6) this.b.tri(r0[j], r1[j], r0[j + 1], this._fam);
        else this.b.quad(r0[j], r1[j], r1[j + 1], r0[j + 1], this._fam);
      }
    }
    this.b.computeNormals(m.v, m.i, opts.crease !== undefined ? opts.crease : 48);
    return this;
  }

  // ---- Ellipsoid (sculpted organic shapes: heads, caps, torsos, shoulders)

  ellipsoid(center, rx, ry, rz, segU = 10, segV = 6) {
    const U = Math.max(4, segU | 0), V = Math.max(3, segV | 0);
    const [cx, cy, cz] = center;
    const rings = [];
    for (let j = 0; j <= V; j++) {
      const phi = (j / V) * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ring = [];
      for (let i = 0; i <= U; i++) {
        const th = (i / U) * Math.PI * 2;
        const x = sp * Math.cos(th), y = cp, z = sp * Math.sin(th);
        const n = vnorm([x / Math.max(rx, 1e-4), y / Math.max(ry, 1e-4), z / Math.max(rz, 1e-4)]);
        ring.push(this._v([cx + x * rx, cy + y * ry, cz + z * rz], n, i / U, j / V));
      }
      rings.push(ring);
    }
    for (let j = 0; j < V; j++) {
      const r0 = rings[j], r1 = rings[j + 1];
      for (let i = 0; i < U; i++) {
        if (j === 0) this.b.tri(r0[i], r1[i + 1], r1[i], this._fam);
        else if (j === V - 1) this.b.tri(r0[i], r0[i + 1], r1[i], this._fam);
        else this.b.quad(r0[i], r0[i + 1], r1[i + 1], r1[i], this._fam);
      }
    }
    return this;
  }

  // ---- Extrude 2D polygon along wAxis = uAxis x vAxis by depth

  extrude(poly2D, origin, uAxis, vAxis, depth, opts = {}) {
    const n = poly2D.length;
    if (n < 3) return this;
    const u = vnorm(uAxis), v = vnorm(vAxis), w = vnorm(vcross(u, v));
    const pt = (px, py, pz) => [
      origin[0] + u[0] * px + v[0] * py + w[0] * pz,
      origin[1] + u[1] * px + v[1] * py + w[1] * pz,
      origin[2] + u[2] * px + v[2] * py + w[2] * pz,
    ];
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = poly2D[i], b = poly2D[(i + 1) % n];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const p = area >= 0 ? poly2D : poly2D.slice().reverse();
    const tris = triangulate2D(p);
    const m = this.mark();

    if (opts.capA !== false) {
      const nBack = vmul(w, -1);
      const ids = p.map(([x, y]) => this._v(pt(x, y, 0), nBack, x, y));
      for (let i = 0; i < tris.length; i += 3) this.b.tri(ids[tris[i]], ids[tris[i + 2]], ids[tris[i + 1]], this._fam);
    }
    if (opts.capB !== false) {
      const ids = p.map(([x, y]) => this._v(pt(x, y, depth), w, x, y));
      for (let i = 0; i < tris.length; i += 3) this.b.tri(ids[tris[i]], ids[tris[i + 1]], ids[tris[i + 2]], this._fam);
    }
    // Side walls
    let perim = 0;
    const sideMark = this.mark();
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-7) continue;
      const sn = vnorm(vadd(vmul(u, (b[1] - a[1]) / len), vmul(v, -(b[0] - a[0]) / len)));
      const i0 = this._v(pt(a[0], a[1], 0), sn, perim, 0);
      const i1 = this._v(pt(b[0], b[1], 0), sn, perim + len, 0);
      const i2 = this._v(pt(b[0], b[1], depth), sn, perim + len, depth);
      const i3 = this._v(pt(a[0], a[1], depth), sn, perim, depth);
      this.b.quad(i0, i1, i2, i3, this._fam);
      perim += len;
    }
    if (opts.crease && opts.crease > 0) this.b.computeNormals(sideMark.v, sideMark.i, opts.crease);
    return this;
  }

  // ---- Loft across array of point rings rows[r][c] = [x, y, z]

  loft(rows, opts = {}) {
    const R = rows.length;
    if (R < 2) return this;
    const C = rows[0].length;
    if (C < 2) return this;
    const closed = !!opts.closed;
    const m = this.mark();
    const ids = [];
    for (let r = 0; r < R; r++) {
      const row = [];
      for (let c = 0; c < C; c++) {
        row.push(this._v(rows[r][c], [0, 1, 0], c / Math.max(1, C - (closed ? 0 : 1)), r / (R - 1)));
      }
      ids.push(row);
    }
    const cEnd = closed ? C : C - 1;
    for (let r = 0; r < R - 1; r++) {
      for (let c = 0; c < cEnd; c++) {
        const cn = (c + 1) % C;
        this.b.quad(ids[r][c], ids[r][cn], ids[r + 1][cn], ids[r + 1][c], this._fam);
      }
    }
    this.b.computeNormals(m.v, m.i, opts.crease !== undefined ? opts.crease : 55);
    return this;
  }

  // ---- Solidify thin shell into two-sided geometry with offset back skin + closed rim

  twoSided(mark, backMatFn = null, thickness = 0.008) {
    const v0 = mark.v, v1 = this.b.count;
    if (v1 <= v0) return this;
    const prevCol = this._col, prevMat = this._mat, prevFam = this._fam, prevOcc = this._occ;
    if (backMatFn) backMatFn(this);

    const base = this.b.count;
    const n = v1 - v0;
    this.b._ensureVerts(n);
    const col = this._col, mat = this._mat, occ = this._occ;
    for (let i = 0; i < n; i++) {
      const s = v0 + i, d = base + i;
      const nx = this.b.nrm[s * 3], ny = this.b.nrm[s * 3 + 1], nz = this.b.nrm[s * 3 + 2];
      this.b.pos[d * 3] = this.b.pos[s * 3] - nx * thickness;
      this.b.pos[d * 3 + 1] = this.b.pos[s * 3 + 1] - ny * thickness;
      this.b.pos[d * 3 + 2] = this.b.pos[s * 3 + 2] - nz * thickness;
      this.b.nrm[d * 3] = -nx; this.b.nrm[d * 3 + 1] = -ny; this.b.nrm[d * 3 + 2] = -nz;
      this.b.uv[d * 2] = this.b.uv[s * 2]; this.b.uv[d * 2 + 1] = this.b.uv[s * 2 + 1];
      this.b.col[d * 4] = srgbByte(col[0]); this.b.col[d * 4 + 1] = srgbByte(col[1]);
      this.b.col[d * 4 + 2] = srgbByte(col[2]); this.b.col[d * 4 + 3] = srgbByte(occ);
      for (let q = 0; q < 4; q++) this.b.mat[d * 4 + q] = mat[q] & 255;
    }
    this.b.count += n;

    // Emit flipped triangles for back skin
    const f = this._fam;
    for (let sf = 0; sf < 3; sf++) {
      const i0 = mark.i[sf], i1 = this.b.idxLen[sf];
      if (i1 <= i0) continue;
      const edgeCount = new Map();
      const addEdge = (a, b) => {
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        const prev = edgeCount.get(key);
        if (!prev) edgeCount.set(key, { a, b, count: 1 });
        else prev.count++;
      };
      const trisSnap = this.b.idx[sf].slice(i0, i1);
      for (let k = 0; k < trisSnap.length; k += 3) {
        const a = trisSnap[k], b = trisSnap[k + 1], c = trisSnap[k + 2];
        this.b.tri(base + (a - v0), base + (c - v0), base + (b - v0), f);
        if (thickness > 1e-5) { addEdge(a, b); addEdge(b, c); addEdge(c, a); }
      }
      // Close perimeter rim on boundary edges
      if (thickness > 1e-5) {
        for (const e of edgeCount.values()) {
          if (e.count !== 1) continue;
          const a = e.a, b = e.b, a2 = base + (a - v0), b2 = base + (b - v0);
          const pA = [this.b.pos[a * 3], this.b.pos[a * 3 + 1], this.b.pos[a * 3 + 2]];
          const pB = [this.b.pos[b * 3], this.b.pos[b * 3 + 1], this.b.pos[b * 3 + 2]];
          const pB2 = [this.b.pos[b2 * 3], this.b.pos[b2 * 3 + 1], this.b.pos[b2 * 3 + 2]];
          const pA2 = [this.b.pos[a2 * 3], this.b.pos[a2 * 3 + 1], this.b.pos[a2 * 3 + 2]];
          this.quad(pA, pA2, pB2, pB);
        }
      }
    }

    this._col = prevCol; this._mat = prevMat; this._fam = prevFam; this._occ = prevOcc;
    this.b.curFam = prevFam;
    return this;
  }

  // ---- Fastener bolt (near LOD only)

  bolt(pos, normal = [0, 1, 0], radius = 0.016, height = 0.014) {
    if (!this.near) return this;
    const n = vnorm(normal);
    return this.cyl(pos, vadd(pos, vmul(n, height)), radius, radius * 0.96, 6, { capB: true });
  }

  // ---- Baked vertex occlusion & grime passes

  shade(mark, fn) {
    const pos = this.b.pos, col = this.b.col;
    for (let i = mark.v; i < this.b.count; i++) {
      const f = clamp(fn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), 0, 1);
      col[i * 4 + 3] = Math.round(col[i * 4 + 3] * f);
    }
    return this;
  }

  dim(mark, factor) {
    const col = this.b.col, f = clamp(factor, 0, 1);
    for (let i = mark.v; i < this.b.count; i++) col[i * 4 + 3] = Math.round(col[i * 4 + 3] * f);
    return this;
  }

  ground(mark, height = 0.6, depth = 0.45, y0 = 0) {
    return this.shade(mark, (_x, y) => 1 - depth * clamp(1 - (y - y0) / height, 0, 1));
  }

  under(mark, yTop, reach = 1.4, depth = 0.42) {
    return this.shade(mark, (_x, y) => 1 - depth * clamp(1 - Math.abs(yTop - y) / reach, 0, 1));
  }

  joint(mark, pt, radius = 0.5, depth = 0.35) {
    const [qx, qy, qz] = pt;
    return this.shade(mark, (x, y, z) => 1 - depth * clamp(1 - Math.hypot(x - qx, y - qy, z - qz) / radius, 0, 1));
  }

  grime(mark, fn, tint = PAL.grime) {
    const pos = this.b.pos, col = this.b.col;
    const tr = tint[0] * 255, tg = tint[1] * 255, tb = tint[2] * 255;
    for (let i = mark.v; i < this.b.count; i++) {
      const i4 = i * 4;
      // Do not corrupt exact tint keys
      if ((col[i4] > 250 && col[i4 + 1] < 4 && col[i4 + 2] > 250) || (col[i4] < 4 && col[i4 + 1] > 250 && col[i4 + 2] > 250)) continue;
      const t = clamp(fn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), 0, 1);
      if (t <= 0) continue;
      col[i4] = Math.round(lerp(col[i4], tr, t));
      col[i4 + 1] = Math.round(lerp(col[i4 + 1], tg, t));
      col[i4 + 2] = Math.round(lerp(col[i4 + 2], tb, t));
    }
    return this;
  }
}

// ---- Shared motorsport structural assemblies

export function basePlate(k, x, y, z, size = 0.42, thick = 0.032) {
  const h = size * 0.5;
  k.box(x - h, y, z - h, x + h, y + thick, z + h, { r: 0.004 });
  if (k.near) {
    const o = h * 0.72;
    for (const [dx, dz] of [[-o, -o], [o, -o], [o, o], [-o, o]]) {
      k.bolt([x + dx, y + thick, z + dz], [0, 1, 0], Math.min(0.022, size * 0.055), 0.022);
    }
  }
}

// Real structural I-beam / H-column at LOD0, clean bevelled rectangular section at mid/far.
export function iBeam(k, p0, p1, depth = 0.28, flangeW = 0.16, webT = 0.026, flangeT = 0.03, up = [0, 1, 0]) {
  if (!k.near) {
    return k.bar(p0, p1, flangeW, depth, { up, r: 0 });
  }
  const d = vsub(p1, p0);
  const L = vlen(d);
  if (L < 1e-5) return k;
  const ax = vmul(d, 1 / L);
  let u = vnorm(up);
  if (Math.abs(vdot(ax, u)) > 0.98) u = [0, 0, 1];
  const rx = vnorm(vcross(u, ax));
  const ry = vnorm(vcross(ax, rx));
  const off = (s) => vmul(ry, s);
  const fh = (depth - flangeT) * 0.5;
  // Web
  k.bar(p0, p1, webT, depth - flangeT * 1.6, { up: ry, r: 0.002 });
  // Top & bottom flanges
  k.bar(vadd(p0, off(fh)), vadd(p1, off(fh)), flangeW, flangeT, { up: ry, r: 0.003 });
  k.bar(vadd(p0, off(-fh)), vadd(p1, off(-fh)), flangeW, flangeT, { up: ry, r: 0.003 });
  return k;
}

// Open-web 3D rectangular Warren truss between p0 and p1 with 4 chords and alternating diagonal bracing.
export function warrenTruss(k, p0, p1, width, height, bays, opts = {}) {
  const d = vsub(p1, p0);
  const L = vlen(d);
  if (L < 1e-4) return k;
  const ax = vmul(d, 1 / L);
  const up = opts.up ? vnorm(opts.up) : [0, 1, 0];
  const rx = vnorm(vcross(up, ax));
  const ry = vnorm(vcross(ax, rx));
  const hw = width * 0.5, hh = height * 0.5;
  const cr = opts.chordR || 0.048;
  const wr = opts.webR || 0.028;
  const cSeg = k.n(8, 4);
  const wSeg = k.n(6, 4);

  const at = (t, sx, sy) => [
    p0[0] + ax[0] * (t * L) + rx[0] * (sx * hw) + ry[0] * (sy * hh),
    p0[1] + ax[1] * (t * L) + rx[1] * (sx * hw) + ry[1] * (sy * hh),
    p0[2] + ax[2] * (t * L) + rx[2] * (sx * hw) + ry[2] * (sy * hh),
  ];

  // 4 longitudinal chords
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    if (opts.squareChords || k.far) k.bar(at(0, sx, sy), at(1, sx, sy), cr * 2, cr * 2, { up: ry, r: 0.004 });
    else k.cyl(at(0, sx, sy), at(1, sx, sy), cr, cr, cSeg, { capA: true, capB: true });
  }

  // Far LOD: keep only end frames & every other diagonal to preserve silhouette cheaply
  const step = k.far ? Math.max(1, Math.round(bays / 2)) : 1;
  const nB = Math.max(1, Math.round(bays / step));

  for (let i = 0; i <= nB; i++) {
    const t = i / nB;
    // Vertical & horizontal frame posts (r: 0 keeps high-bay truss tris crisp & lean)
    if (k.mid || i === 0 || i === nB) {
      for (const sx of [-1, 1]) k.bar(at(t, sx, -1), at(t, sx, 1), wr * 1.7, wr * 1.7, { up: ax, r: 0 });
      for (const sy of [-1, 1]) k.bar(at(t, -1, sy), at(t, 1, sy), wr * 1.6, wr * 1.6, { up: ax, r: 0 });
    }
    if (i < nB) {
      const t1 = (i + 1) / nB;
      const flip = i % 2 === 0;
      // Front & rear Warren diagonals
      for (const sx of [-1, 1]) {
        const a = at(t, sx, flip ? -1 : 1), b = at(t1, sx, flip ? 1 : -1);
        k.bar(a, b, wr * 1.65, wr * 1.65, { up: rx, r: 0 });
      }
      // Top & bottom plan diagonals at near LOD
      if (k.near && opts.planBracing !== false) {
        for (const sy of [-1, 1]) {
          k.bar(at(t, flip ? -1 : 1, sy), at(t1, flip ? 1 : -1, sy), wr * 1.35, wr * 1.35, { up: ry, r: 0 });
        }
      }
    }
  }
  return k;
}

// Tubular handrail / glass balustrade run along a 3D polyline pts = [[x,y,z], ...]
export function railingRun(k, pts, h = 1.05, opts = {}) {
  if (k.far || pts.length < 2) return;
  const postGap = opts.postGap || 1.6;
  const railCol = opts.color || PAL.alu;
  const rTop = opts.rTop || 0.026;
  const segs = k.n(8, 4);

  const lift = (f) => pts.map((p) => [p[0], p[1] + h * f, p[2]]);
  if (opts.bare !== false) k.bare(4, 0.32, railCol); else k.steel(railCol, 0.42, 0.12);
  k.occ(1);
  k.tube(lift(1.0), rTop, segs, { capA: true, capB: true });

  if (k.near) {
    const rails = opts.glass ? [0.08] : (opts.rails || [0.52, 0.12]);
    for (const f of rails) k.tube(lift(f), rTop * 0.62, Math.max(4, segs - 2), { capA: true, capB: true });
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const n = Math.max(1, Math.round(l / postGap));
    const startJ = i === 0 ? 0 : 1;
    for (let j = startJ; j <= n; j++) {
      const t = j / n;
      const x = lerp(a[0], b[0], t), y = lerp(a[1], b[1], t), z = lerp(a[2], b[2], t);
      k.cyl([x, y, z], [x, y + h, z], 0.02, 0.02, Math.max(4, segs - 2));
    }
    if (opts.glass && k.mid) {
      const dx = b[0] - a[0], dz = b[2] - a[2], dl = Math.hypot(dx, dz) || 1;
      const nx = -dz / dl * 0.012, nz = dx / dl * 0.012;
      k.glass(opts.glassColor || PAL.clearGlass, opts.glassOpacity ?? 0.34, 0.05).occ(0.95);
      const y0 = 0.09, y1 = h - 0.06;
      const gA = [a[0] + nx, a[1] + y0, a[2] + nz], gB = [b[0] + nx, b[1] + y0, b[2] + nz];
      const gC = [b[0] + nx, b[1] + y1, b[2] + nz], gD = [a[0] + nx, a[1] + y1, a[2] + nz];
      k.quad(gA, gB, gC, gD, [0, 0, l, 0, l, y1 - y0, 0, y1 - y0]);
      if (k.near) {
        const bA = [a[0] - nx, a[1] + y0, a[2] - nz], bB = [b[0] - nx, b[1] + y0, b[2] - nz];
        const bC = [b[0] - nx, b[1] + y1, b[2] - nz], bD = [a[0] - nx, a[1] + y1, a[2] - nz];
        k.quad(bB, bA, bD, bC, [0, 0, l, 0, l, y1 - y0, 0, y1 - y0]);
      }
      if (opts.bare !== false) k.bare(4, 0.32, railCol); else k.steel(railCol, 0.42, 0.12);
    }
  }
}

// Industrial vertical ladder with optional safety hoops (near LOD).
export function ladder(k, x, y0, y1, z, facing = [0, 0, 1], opts = {}) {
  if (!k.mid) return;
  const f = vnorm(facing);
  const side = vnorm(vcross([0, 1, 0], f));
  const hw = (opts.width || 0.42) * 0.5;
  k.bare(2, 0.48, PAL.galv).occ(0.92);
  for (const s of [-1, 1]) {
    const px = x + side[0] * s * hw, pz = z + side[2] * s * hw;
    k.cyl([px, y0, pz], [px, y1, pz], 0.018, 0.018, 5, { capB: true });
  }
  const step = k.near ? 0.32 : 0.64;
  for (let y = y0 + 0.28; y < y1 - 0.15; y += step) {
    const a = [x - side[0] * hw, y, z - side[2] * hw];
    const b = [x + side[0] * hw, y, z + side[2] * hw];
    k.cyl(a, b, 0.011, 0.011, 4);
  }
  if (k.near && opts.cage && y1 - y0 > 3.2) {
    const r = 0.38;
    for (let y = y0 + 2.3; y <= y1 - 0.2; y += 1.15) {
      const hoop = [];
      for (let i = 0; i <= 8; i++) {
        const a = -Math.PI * 0.5 + (i / 8) * Math.PI;
        hoop.push([
          x + f[0] * (r * Math.cos(a) + 0.32) + side[0] * (r * Math.sin(a)),
          y,
          z + f[2] * (r * Math.cos(a) + 0.32) + side[2] * (r * Math.sin(a)),
        ]);
      }
      k.tube(hoop, 0.011, 4);
    }
  }
}

// ---- Appended structural gantry & engineering helpers (additive-only exports)

// Tapered 4-chord open-web steel lattice mast/truss from p0 (w0 x d0) to p1 (w1 x d1)
// with welded node gusset plates & bolt heads at chord/web joints on LOD0.
export function taperedTruss(k, p0, p1, w0, d0, w1, d1, bays, opts = {}) {
  const dir = vsub(p1, p0);
  const L = vlen(dir);
  if (L < 1e-4) return k;
  const ax = vmul(dir, 1 / L);
  const up = opts.up ? vnorm(opts.up) : [0, 0, 1];
  const rx = vnorm(vcross(up, ax));
  const ry = vnorm(vcross(ax, rx));
  const cr0 = opts.chordR0 || opts.chordR || 0.056;
  const cr1 = opts.chordR1 || cr0 * 0.84;
  const wr = opts.webR || 0.028;
  const cSeg = k.n(8, 5);

  const at = (t, sx, sy) => {
    const hw = lerp(w0, w1, t) * 0.5;
    const hd = lerp(d0, d1, t) * 0.5;
    return [
      p0[0] + ax[0] * (t * L) + rx[0] * (sx * hw) + ry[0] * (sy * hd),
      p0[1] + ax[1] * (t * L) + rx[1] * (sx * hw) + ry[1] * (sy * hd),
      p0[2] + ax[2] * (t * L) + rx[2] * (sx * hw) + ry[2] * (sy * hd),
    ];
  };

  // 4 tapered primary corner chords
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      if (opts.squareChords || k.far) {
        k.bar(at(0, sx, sy), at(1, sx, sy), cr0 * 1.9, cr0 * 1.9, { up: ry, r: 0.004 });
      } else {
        k.cyl(at(0, sx, sy), at(1, sx, sy), cr0, cr1, cSeg, { capA: true, capB: true });
      }
    }
  }

  const nB = Math.max(1, k.near ? bays : Math.max(2, Math.round(bays * 0.65)));
  const nodes = opts.nodePlates !== false && k.near;
  for (let i = 0; i <= nB; i++) {
    const t = i / nB;
    // Horizontal batten collar frames around all 4 faces
    if (k.mid || i === 0 || i === nB) {
      for (const sx of [-1, 1]) k.bar(at(t, sx, -1), at(t, sx, 1), wr * 1.65, wr * 1.65, { up: ax, r: 0 });
      for (const sy of [-1, 1]) k.bar(at(t, -1, sy), at(t, 1, sy), wr * 1.65, wr * 1.65, { up: ax, r: 0 });
    }
    // Welded gusset collar plates & bolt nubs at primary truss nodes (LOD0)
    if (nodes && i > 0 && i < nB) {
      const pSz = cr0 * 2.55;
      const pTh = 0.022;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          const nd = at(t, sx, sy);
          k.box(nd[0] - pSz * 0.5, nd[1] - pSz * 0.55, nd[2] - pSz * 0.5, nd[0] + pSz * 0.5, nd[1] + pSz * 0.55, nd[2] + pSz * 0.5, { r: 0 });
          if (opts.bolts !== false && i % 2 === 1) {
            const bx = nd[0] + sx * (pSz * 0.5 + pTh * 0.4);
            k.box(bx - pTh * 0.5, nd[1] - 0.022, nd[2] - 0.022, bx + pTh * 0.5, nd[1] + 0.022, nd[2] + 0.022, { r: 0 });
          }
        }
      }
    }
    if (i < nB) {
      const t1 = (i + 1) / nB;
      const flip = i % 2 === 0;
      // Alternating Warren diagonal web braces on all 4 faces
      for (const sx of [-1, 1]) {
        k.bar(at(t, sx, flip ? -1 : 1), at(t1, sx, flip ? 1 : -1), wr * 1.55, wr * 1.55, { up: rx, r: 0 });
      }
      for (const sy of [-1, 1]) {
        k.bar(at(t, flip ? -1 : 1, sy), at(t1, flip ? 1 : -1, sy), wr * 1.55, wr * 1.55, { up: ry, r: 0 });
      }
    }
  }
  return k;
}

// Structural steel bolted splice / node gusset plate with optional raised hex bolt heads (LOD0).
export function gussetPlate(k, cx, cy, cz, sx, sy, sz, opts = {}) {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  k.box(cx - hx, cy - hy, cz - hz, cx + hx, cy + hy, cz + hz, { r: opts.r ?? 0.004 });
  if (k.near && opts.bolts) {
    const face = opts.boltAxis || 'z';
    const bR = opts.boltR || 0.015;
    const bH = opts.boltH || 0.014;
    const uOff = opts.uOff ?? hx * 0.58;
    const vOff = opts.vOff ?? hy * 0.58;
    for (const su of [-1, 1]) {
      for (const sv of [-1, 1]) {
        if (face === 'z') {
          const bz = cz + (opts.boltSign || 1) * hz;
          k.box(cx + su * uOff - bR, cy + sv * vOff - bR, bz - 0.002, cx + su * uOff + bR, cy + sv * vOff + bR, bz + bH, { r: 0 });
        } else if (face === 'x') {
          const bx = cx + (opts.boltSign || 1) * hx;
          k.box(bx - 0.002, cy + sv * vOff - bR, cz + su * uOff - bR, bx + bH, cy + sv * vOff + bR, cz + su * uOff + bR, { r: 0 });
        } else {
          const by = cy + (opts.boltSign || 1) * hy;
          k.box(cx + su * uOff - bR, by - 0.002, cz + sv * vOff - bR, cx + su * uOff + bR, by + bH, cz + sv * vOff + bR, { r: 0 });
        }
      }
    }
  }
  return k;
}

// Galvanized industrial ladder-style overhead cable tray with side rails, rungs & bundled black cables.
export function cableTray(k, p0, p1, width = 0.24, opts = {}) {
  if (!k.mid) return k;
  const dir = vsub(p1, p0);
  const L = vlen(dir);
  if (L < 1e-4) return k;
  const ax = vmul(dir, 1 / L);
  const up = opts.up ? vnorm(opts.up) : [0, 1, 0];
  const side = vnorm(vcross(up, ax));
  const hw = width * 0.5;
  const railH = opts.railH || 0.065;
  const at = (t, s, u = 0) => [
    p0[0] + ax[0] * (t * L) + side[0] * s + up[0] * u,
    p0[1] + ax[1] * (t * L) + side[1] * s + up[1] * u,
    p0[2] + ax[2] * (t * L) + side[2] * s + up[2] * u,
  ];
  // Side C-channel rails
  k.bare(2, 0.46, PAL.galv).occ(0.84);
  for (const s of [-1, 1]) {
    k.bar(at(0, s * hw, railH * 0.5), at(1, s * hw, railH * 0.5), 0.018, railH, { up, r: 0 });
  }
  // Cross rungs (near LOD)
  if (k.near) {
    const nRungs = Math.max(2, Math.round(L / 0.45));
    for (let i = 0; i <= nRungs; i++) {
      const t = i / nRungs;
      k.bar(at(t, -hw, 0.012), at(t, hw, 0.012), 0.022, 0.014, { up, r: 0 });
    }
  }
  // Bundled matte-black power & fibre conduits nested inside tray
  k.rubber(PAL.rubber, 0.78, 0).occ(0.76);
  const cCount = k.near ? 3 : 1;
  for (let c = 0; c < cCount; c++) {
    const off = cCount === 1 ? 0 : (c - 1) * (hw * 0.52);
    k.cyl(at(0, off, 0.036), at(1, off, 0.036), 0.022, 0.022, k.n(6, 4));
  }
  return k;
}

// Cantilevered overhead LED fascia wash luminaire on twin tubular mounting arms with heatsink housing & lens bar.
export function fasciaWashLight(k, x, y, z, dirZ = 1, opts = {}) {
  if (!k.mid) return k;
  const reach = opts.reach || 0.58;
  const lampW = opts.width || 0.52;
  const drop = opts.drop || 0.08;
  const s = dirZ >= 0 ? 1 : -1;
  const tipZ = z + s * reach;
  // Twin galvanized cantilever mounting arms + mounting collar bracket
  k.bare(2, 0.42, PAL.galv).occ(0.92);
  k.box(x - lampW * 0.36, y - 0.05, z - 0.03, x + lampW * 0.36, y + 0.05, z + 0.03, { r: 0 });
  for (const sx of [-1, 1]) {
    const ax = x + sx * lampW * 0.32;
    k.bar([ax, y, z], [ax, y + drop, tipZ], 0.024, 0.024, { r: 0 });
  }
  // Anodized dark aluminum luminaire body with aiming yoke & rear cooling fins
  k.steel(PAL.graphite, 0.42, 0.08).occ(0.90);
  k.box(x - lampW * 0.5, y + drop - 0.04, tipZ - 0.09, x + lampW * 0.5, y + drop + 0.05, tipZ + 0.09, { r: 0.004 });
  // Emissive LED optic bar facing downward-inward toward the sponsor fascia
  k.lens([0.92, 0.96, 1.0], 0.55, CHANNEL.ALWAYS).occ(1.0);
  k.box(x - lampW * 0.42, y + drop - 0.052, tipZ - 0.045, x + lampW * 0.42, y + drop - 0.036, tipZ + 0.045, { r: 0 });
  return k;
}

