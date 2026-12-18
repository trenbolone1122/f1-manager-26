// Indexed geometry builder producing Three.js BufferGeometries partitioned by surface family
// (SOLID, FACADE, GLASS). Vertex attributes:
//   position : Float32 x 3  (local metres)
//   normal   : Float32 x 3  (unit normal)
//   uv       : Float32 x 2  (metres or parametric UV)
//   aCol     : Uint8   x 4  (sRGB albedo RGB + baked vertex occlusion in A, normalized 0..1)
//   aMat     : Uint8   x 4  (material id, p0, p1, p2/seed, raw 0..255)
import * as THREE from 'three';
import { FAM, clamp, srgbByte } from './ids.js';

const FAM_NAMES = ['solid', 'facade', 'glass', 'fence'];
const FAM_COUNT = 4;

function growF32(arr, needed) {
  let cap = arr.length;
  while (cap < needed) cap = cap ? cap * 2 : 1024;
  const next = new Float32Array(cap);
  next.set(arr);
  return next;
}

function growU8(arr, needed) {
  let cap = arr.length;
  while (cap < needed) cap = cap ? cap * 2 : 1024;
  const next = new Uint8Array(cap);
  next.set(arr);
  return next;
}

function growU32(arr, needed) {
  let cap = arr.length;
  while (cap < needed) cap = cap ? cap * 2 : 1024;
  const next = new Uint32Array(cap);
  next.set(arr);
  return next;
}

export class GeoBuilder {
  constructor(initialVerts = 256) {
    const v = Math.max(64, initialVerts | 0);
    this.pos = new Float32Array(v * 3);
    this.nrm = new Float32Array(v * 3);
    this.uv = new Float32Array(v * 2);
    this.col = new Uint8Array(v * 4);
    this.mat = new Uint8Array(v * 4);
    this.count = 0;

    // Separate index buffers per family
    this.idx = [new Uint32Array(v * 3), new Uint32Array(v), new Uint32Array(v), new Uint32Array(v)];
    this.idxLen = [0, 0, 0, 0];
    this.curFam = FAM.SOLID;
  }

  _ensureVerts(n) {
    const need = this.count + n;
    if (need * 3 > this.pos.length) {
      this.pos = growF32(this.pos, need * 3);
      this.nrm = growF32(this.nrm, need * 3);
      this.uv = growF32(this.uv, need * 2);
      this.col = growU8(this.col, need * 4);
      this.mat = growU8(this.mat, need * 4);
    }
  }

  _ensureIdx(fam, n) {
    const need = this.idxLen[fam] + n;
    if (need > this.idx[fam].length) {
      this.idx[fam] = growU32(this.idx[fam], need);
    }
  }

  vertex(px, py, pz, nx, ny, nz, u, v, r, g, b, occ, m0, m1, m2, m3) {
    this._ensureVerts(1);
    const i = this.count++;
    const i3 = i * 3, i2 = i * 2, i4 = i * 4;
    this.pos[i3] = px; this.pos[i3 + 1] = py; this.pos[i3 + 2] = pz;
    this.nrm[i3] = nx; this.nrm[i3 + 1] = ny; this.nrm[i3 + 2] = nz;
    this.uv[i2] = u; this.uv[i2 + 1] = v;
    this.col[i4] = srgbByte(r);
    this.col[i4 + 1] = srgbByte(g);
    this.col[i4 + 2] = srgbByte(b);
    this.col[i4 + 3] = srgbByte(occ);
    this.mat[i4] = m0 & 255;
    this.mat[i4 + 1] = m1 & 255;
    this.mat[i4 + 2] = m2 & 255;
    this.mat[i4 + 3] = m3 & 255;
    return i;
  }

  tri(a, b, c, fam = this.curFam) {
    this._ensureIdx(fam, 3);
    const arr = this.idx[fam];
    const k = this.idxLen[fam];
    arr[k] = a; arr[k + 1] = b; arr[k + 2] = c;
    this.idxLen[fam] = k + 3;
  }

  quad(a, b, c, d, fam = this.curFam) {
    this._ensureIdx(fam, 6);
    const arr = this.idx[fam];
    const k = this.idxLen[fam];
    arr[k] = a; arr[k + 1] = b; arr[k + 2] = c;
    arr[k + 3] = a; arr[k + 4] = c; arr[k + 5] = d;
    this.idxLen[fam] = k + 6;
  }

  // Append another GeoBuilder transformed by a column-major 4x4 matrix (or identity if null).
  append(other, m = null) {
    if (!other || !other.count) return;
    const base = this.count;
    const n = other.count;
    this._ensureVerts(n);

    let detSign = 1;
    if (m) {
      const m0 = m[0], m1 = m[1], m2 = m[2];
      const m4 = m[4], m5 = m[5], m6 = m[6];
      const m8 = m[8], m9 = m[9], m10 = m[10];
      const m12 = m[12], m13 = m[13], m14 = m[14];
      // Cofactor matrix for proper normal transform under non-uniform scale / reflection
      const c0 = m5 * m10 - m6 * m9, c1 = m6 * m8 - m4 * m10, c2 = m4 * m9 - m5 * m8;
      const c4 = m9 * m2 - m10 * m1, c5 = m10 * m0 - m8 * m2, c6 = m8 * m1 - m9 * m0;
      const c8 = m1 * m6 - m2 * m5, c9 = m2 * m4 - m0 * m6, c10 = m0 * m5 - m1 * m4;
      const det = m0 * c0 + m4 * c4 + m8 * c8;
      detSign = det < 0 ? -1 : 1;

      for (let i = 0; i < n; i++) {
        const s3 = i * 3, d3 = (base + i) * 3;
        const px = other.pos[s3], py = other.pos[s3 + 1], pz = other.pos[s3 + 2];
        this.pos[d3] = m0 * px + m4 * py + m8 * pz + m12;
        this.pos[d3 + 1] = m1 * px + m5 * py + m9 * pz + m13;
        this.pos[d3 + 2] = m2 * px + m6 * py + m10 * pz + m14;

        const nx = other.nrm[s3], ny = other.nrm[s3 + 1], nz = other.nrm[s3 + 2];
        let tx = (c0 * nx + c4 * ny + c8 * nz) * detSign;
        let ty = (c1 * nx + c5 * ny + c9 * nz) * detSign;
        let tz = (c2 * nx + c6 * ny + c10 * nz) * detSign;
        const nl = Math.hypot(tx, ty, tz);
        if (nl > 1e-8) { tx /= nl; ty /= nl; tz /= nl; }
        this.nrm[d3] = tx; this.nrm[d3 + 1] = ty; this.nrm[d3 + 2] = tz;
      }
    } else {
      this.pos.set(other.pos.subarray(0, n * 3), base * 3);
      this.nrm.set(other.nrm.subarray(0, n * 3), base * 3);
    }

    this.uv.set(other.uv.subarray(0, n * 2), base * 2);
    this.col.set(other.col.subarray(0, n * 4), base * 4);
    this.mat.set(other.mat.subarray(0, n * 4), base * 4);
    this.count += n;

    for (let f = 0; f < FAM_COUNT; f++) {
      const len = other.idxLen[f];
      if (!len) continue;
      this._ensureIdx(f, len);
      const src = other.idx[f], dst = this.idx[f];
      const off = this.idxLen[f];
      if (detSign > 0) {
        for (let k = 0; k < len; k++) dst[off + k] = src[k] + base;
      } else {
        // Flip triangle winding under reflection
        for (let k = 0; k < len; k += 3) {
          dst[off + k] = src[k] + base;
          dst[off + k + 1] = src[k + 2] + base;
          dst[off + k + 2] = src[k + 1] + base;
        }
      }
      this.idxLen[f] = off + len;
    }
  }

  // Recompute smooth / crease-split normals over a vertex & index mark range.
  // Vertices whose adjacent face normals differ by more than creaseDeg are duplicated cleanly.
  computeNormals(vStart, iStarts, creaseDeg = 45) {
    const cosThr = Math.cos(clamp(creaseDeg, 0, 180) * Math.PI / 180);
    const vCount = this.count - vStart;
    if (vCount <= 0) return;

    // Collect triangles emitted after iStarts across all families
    const tris = []; // { fam, k, a, b, c, nx, ny, nz, area }
    for (let f = 0; f < FAM_COUNT; f++) {
      const s = iStarts[f] || 0, e = this.idxLen[f];
      const arr = this.idx[f];
      for (let k = s; k < e; k += 3) {
        const a = arr[k], b = arr[k + 1], c = arr[k + 2];
        const a3 = a * 3, b3 = b * 3, c3 = c * 3;
        const ux = this.pos[b3] - this.pos[a3], uy = this.pos[b3 + 1] - this.pos[a3 + 1], uz = this.pos[b3 + 2] - this.pos[a3 + 2];
        const vx = this.pos[c3] - this.pos[a3], vy = this.pos[c3 + 1] - this.pos[a3 + 1], vz = this.pos[c3 + 2] - this.pos[a3 + 2];
        const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        const len = Math.hypot(cx, cy, cz);
        if (len < 1e-12) continue;
        tris.push({ fam: f, k, a, b, c, nx: cx / len, ny: cy / len, nz: cz / len, area: len * 0.5 });
      }
    }
    if (!tris.length) return;

    // Build adjacency: vertex -> list of (triIdx, cornerIdx 0..2)
    const adj = new Map();
    for (let ti = 0; ti < tris.length; ti++) {
      const t = tris[ti];
      for (let c = 0; c < 3; c++) {
        const vi = c === 0 ? t.a : c === 1 ? t.b : t.c;
        let list = adj.get(vi);
        if (!list) { list = []; adj.set(vi, list); }
        list.push((ti << 2) | c);
      }
    }

    for (const [vi, refs] of adj.entries()) {
      if (refs.length === 1) {
        const t = tris[refs[0] >> 2];
        this.nrm[vi * 3] = t.nx; this.nrm[vi * 3 + 1] = t.ny; this.nrm[vi * 3 + 2] = t.nz;
        continue;
      }
      // Cluster incident triangles by crease threshold
      const groups = [];
      for (let r = 0; r < refs.length; r++) {
        const ref = refs[r], t = tris[ref >> 2];
        let placed = false;
        for (let g = 0; g < groups.length; g++) {
          const gr = groups[g];
          const dot = gr.rx * t.nx + gr.ry * t.ny + gr.rz * t.nz;
          if (dot >= cosThr) {
            gr.sx += t.nx * t.area; gr.sy += t.ny * t.area; gr.sz += t.nz * t.area;
            gr.refs.push(ref);
            placed = true;
            break;
          }
        }
        if (!placed) {
          groups.push({ rx: t.nx, ry: t.ny, rz: t.nz, sx: t.nx * t.area, sy: t.ny * t.area, sz: t.nz * t.area, refs: [ref] });
        }
      }

      for (let g = 0; g < groups.length; g++) {
        const gr = groups[g];
        let nx = gr.sx, ny = gr.sy, nz = gr.sz;
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-10) { nx /= l; ny /= l; nz /= l; } else { nx = gr.rx; ny = gr.ry; nz = gr.rz; }

        let targetV = vi;
        if (g > 0) {
          this._ensureVerts(1);
          targetV = this.count++;
          this.pos[targetV * 3] = this.pos[vi * 3];
          this.pos[targetV * 3 + 1] = this.pos[vi * 3 + 1];
          this.pos[targetV * 3 + 2] = this.pos[vi * 3 + 2];
          this.uv[targetV * 2] = this.uv[vi * 2];
          this.uv[targetV * 2 + 1] = this.uv[vi * 2 + 1];
          for (let q = 0; q < 4; q++) {
            this.col[targetV * 4 + q] = this.col[vi * 4 + q];
            this.mat[targetV * 4 + q] = this.mat[vi * 4 + q];
          }
          for (let r = 0; r < gr.refs.length; r++) {
            const ref = gr.refs[r], t = tris[ref >> 2], corner = ref & 3;
            this.idx[t.fam][t.k + corner] = targetV;
          }
        }
        this.nrm[targetV * 3] = nx;
        this.nrm[targetV * 3 + 1] = ny;
        this.nrm[targetV * 3 + 2] = nz;
      }
    }
  }

  bounds() {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ], size: [maxX - minX, maxY - minY, maxZ - minZ] };
  }

  // Export one compact BufferGeometry per non-empty surface family.
  // Compacts vertex buffers per family so each draw call uploads only its own vertices.
  toPrimitives() {
    const out = [];
    for (let f = 0; f < FAM_COUNT; f++) {
      const len = this.idxLen[f];
      if (len < 3) continue;
      const srcIdx = this.idx[f];
      const remap = new Int32Array(this.count);
      remap.fill(-1);
      let vc = 0;
      for (let k = 0; k < len; k++) {
        const v = srcIdx[k];
        if (remap[v] < 0) remap[v] = vc++;
      }

      const pos = new Float32Array(vc * 3);
      const nrm = new Float32Array(vc * 3);
      const uv = new Float32Array(vc * 2);
      const col = new Uint8Array(vc * 4);
      const mat = new Uint8Array(vc * 4);
      const idx = vc > 65535 ? new Uint32Array(len) : new Uint16Array(len);

      for (let v = 0; v < this.count; v++) {
        const nv = remap[v];
        if (nv < 0) continue;
        pos[nv * 3] = this.pos[v * 3]; pos[nv * 3 + 1] = this.pos[v * 3 + 1]; pos[nv * 3 + 2] = this.pos[v * 3 + 2];
        nrm[nv * 3] = this.nrm[v * 3]; nrm[nv * 3 + 1] = this.nrm[v * 3 + 1]; nrm[nv * 3 + 2] = this.nrm[v * 3 + 2];
        uv[nv * 2] = this.uv[v * 2]; uv[nv * 2 + 1] = this.uv[v * 2 + 1];
        for (let q = 0; q < 4; q++) {
          col[nv * 4 + q] = this.col[v * 4 + q];
          mat[nv * 4 + q] = this.mat[v * 4 + q];
        }
      }
      for (let k = 0; k < len; k++) idx[k] = remap[srcIdx[k]];

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
      geo.setAttribute('aMat', new THREE.BufferAttribute(mat, 4, false));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      out.push({
        family: f,
        familyName: FAM_NAMES[f],
        geometry: geo,
        verts: vc,
        tris: (len / 3) | 0,
      });
    }
    return out;
  }
}
