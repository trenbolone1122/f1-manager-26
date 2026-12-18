// Deterministic periodic 2D and 3D noise textures built once on CPU at load.
// Used for volumetric cumulus shapes, cauliflower turret erosion, cirrus streaks,
// storm mottling, and lunar surface detail. Zero external images or Math.random calls.

export const SKY_NOISE_SIZE = 256;
export const SKY_VOLUME_SIZE = 48;

// Deterministic 32-bit integer lattice hash (Murmur-style finalizer).
export function hashInts(a, b, seed) {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(seed | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

const TAU_OVER_U32 = (Math.PI * 2) / 4294967296;
const INV_65536 = 1 / 65536;
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// Precompute periodic 2D gradient table (period+1)^2 so pixel loops avoid cos/sin/hash/mod.
function makeGradTable2D(period, seed) {
  const s = period + 1;
  const gx = new Float32Array(s * s);
  const gy = new Float32Array(s * s);
  for (let iy = 0; iy < period; iy++) {
    const row = iy * s;
    for (let ix = 0; ix < period; ix++) {
      const ang = hashInts(ix, iy, seed) * TAU_OVER_U32;
      gx[row + ix] = Math.cos(ang);
      gy[row + ix] = Math.sin(ang);
    }
    gx[row + period] = gx[row];
    gy[row + period] = gy[row];
  }
  const lastRow = period * s;
  for (let ix = 0; ix <= period; ix++) {
    gx[lastRow + ix] = gx[ix];
    gy[lastRow + ix] = gy[ix];
  }
  return { gx, gy, s };
}

function sampleGrad2D(tbl, x, y) {
  const xi = x | 0;
  const yi = y | 0;
  const xf = x - xi;
  const yf = y - yi;
  const u = fade(xf);
  const v = fade(yf);
  const { gx, gy, s } = tbl;
  const i00 = yi * s + xi;
  const i10 = i00 + 1;
  const i01 = i00 + s;
  const i11 = i01 + 1;
  const xf1 = xf - 1;
  const yf1 = yf - 1;
  const a = gx[i00] * xf + gy[i00] * yf;
  const b = gx[i10] * xf1 + gy[i10] * yf;
  const c = gx[i01] * xf + gy[i01] * yf1;
  const d = gx[i11] * xf1 + gy[i11] * yf1;
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
}

// Precompute padded (period+2)^2 periodic Worley 2D cell point coordinates.
function makeCellTable2D(period, seed) {
  const s = period + 2;
  const px = new Float32Array(s * s);
  const py = new Float32Array(s * s);
  for (let j = -1; j <= period; j++) {
    const wj = j < 0 ? period - 1 : (j >= period ? 0 : j);
    const row = (j + 1) * s;
    for (let i = -1; i <= period; i++) {
      const wi = i < 0 ? period - 1 : (i >= period ? 0 : i);
      const h = hashInts(wi, wj, seed);
      px[row + i + 1] = i + (h & 0xffff) * INV_65536;
      py[row + i + 1] = j + (h >>> 16) * INV_65536;
    }
  }
  return { px, py, s };
}

function sampleCell2D(tbl, x, y) {
  const xi = x | 0;
  const yi = y | 0;
  const { px, py, s } = tbl;
  const r0 = yi * s + xi;
  const r1 = r0 + s;
  const r2 = r1 + s;
  let best = 4;
  let dx, dy, d;
  dx = px[r0] - x; dy = py[r0] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r0 + 1] - x; dy = py[r0 + 1] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r0 + 2] - x; dy = py[r0 + 2] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r1] - x; dy = py[r1] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r1 + 1] - x; dy = py[r1 + 1] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r1 + 2] - x; dy = py[r1 + 2] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r2] - x; dy = py[r2] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r2 + 1] - x; dy = py[r2 + 1] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  dx = px[r2 + 2] - x; dy = py[r2 + 2] - y; d = dx * dx + dy * dy; if (d < best) best = d;
  return 1 - Math.min(Math.sqrt(best), 1);
}

function makeOctaveSet2D(builder, period, seed, count) {
  const tables = new Array(count);
  const periods = new Float64Array(count);
  const weights = new Float64Array(count);
  let amp = 0.5;
  let norm = 0;
  let p = period;
  for (let o = 0; o < count; o++) {
    tables[o] = builder(p, seed + o * 17);
    periods[o] = p;
    weights[o] = amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  const invNorm = 1 / norm;
  for (let o = 0; o < count; o++) weights[o] *= invNorm;
  return { tables, periods, weights, count };
}

function sampleOctaves2D(set, sampler, u, v) {
  const { tables, periods, weights, count } = set;
  let sum = 0;
  for (let o = 0; o < count; o++) {
    const p = periods[o];
    sum += weights[o] * sampler(tables[o], u * p, v * p);
  }
  return sum;
}

// Tileable RGBA8 weather and detail texture:
//   R: cumulus plan-view billow field (gradient noise inflated by cellular puffs)
//   G: fine 3-octave cellular Worley erosion
//   B: medium-scale smooth gradient noise (cirrus streaks, synoptic lanes, storm bellies)
//   A: fine gradient noise (wisps and subtle galactic dust)
export function buildSkyNoise(size = SKY_NOISE_SIZE) {
  const n = size * size;
  const ch0 = new Float32Array(n);
  const ch1 = new Float32Array(n);
  const ch2 = new Float32Array(n);
  const ch3 = new Float32Array(n);

  const gBillow = makeOctaveSet2D(makeGradTable2D, 4, 101, 4);
  const cBillow = makeOctaveSet2D(makeCellTable2D, 5, 211, 3);
  const cFine = makeOctaveSet2D(makeCellTable2D, 14, 307, 3);
  const gCirrus = makeOctaveSet2D(makeGradTable2D, 6, 401, 4);
  const gWisp = makeOctaveSet2D(makeGradTable2D, 20, 503, 3);

  const invSize = 1 / size;
  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const i = row + x;
      const billow = sampleOctaves2D(gBillow, sampleGrad2D, u, v) * 0.5 + 0.5;
      const cells = sampleOctaves2D(cBillow, sampleCell2D, u, v);
      ch0[i] = billow * 0.62 + cells * 0.38 + (cells - 0.5) * billow * 0.3;
      ch1[i] = sampleOctaves2D(cFine, sampleCell2D, u, v);
      ch2[i] = sampleOctaves2D(gCirrus, sampleGrad2D, u, v);
      ch3[i] = sampleOctaves2D(gWisp, sampleGrad2D, u, v);
    }
  }

  const ch = [ch0, ch1, ch2, ch3];
  const data = new Uint8Array(n * 4);
  for (let c = 0; c < 4; c++) {
    let lo = Infinity;
    let hi = -Infinity;
    const a = ch[c];
    for (let i = 0; i < n; i++) {
      const val = a[i];
      if (val < lo) lo = val;
      if (val > hi) hi = val;
    }
    const s = 255 / Math.max(hi - lo, 1e-6);
    for (let i = 0; i < n; i++) {
      data[i * 4 + c] = Math.max(0, Math.min(255, Math.round((a[i] - lo) * s)));
    }
  }
  return data;
}

// Precomputed padded (period+2)^3 3D Worley cell coordinates so the 27-neighbor search uses
// zero modulo wraps and linear pointer offsets.
function makeCellField3D(period, seed) {
  const s = period + 2;
  const s2 = s * s;
  const px = new Float32Array(s * s2);
  const py = new Float32Array(s * s2);
  const pz = new Float32Array(s * s2);
  for (let k = -1; k <= period; k++) {
    const wk = k < 0 ? period - 1 : (k >= period ? 0 : k);
    const zOff = (k + 1) * s2;
    for (let j = -1; j <= period; j++) {
      const wj = j < 0 ? period - 1 : (j >= period ? 0 : j);
      const yOff = zOff + (j + 1) * s;
      const j131 = wj * 131;
      for (let i = -1; i <= period; i++) {
        const wi = i < 0 ? period - 1 : (i >= period ? 0 : i);
        const h = hashInts(wi + j131, wk, seed);
        const g = hashInts(h, 77, seed);
        const o = yOff + i + 1;
        px[o] = i + (h & 0xffff) * INV_65536;
        py[o] = j + (h >>> 16) * INV_65536;
        pz[o] = k + (g & 0xffff) * INV_65536;
      }
    }
  }
  return { px, py, pz, s, s2 };
}

function sampleCell3D(tbl, x, y, z) {
  const xi = x | 0;
  const yi = y | 0;
  const zi = z | 0;
  const { px, py, pz, s, s2 } = tbl;
  let best = 4;
  let zBase = zi * s2 + yi * s + xi;
  for (let c = 0; c < 3; c++, zBase += s2) {
    let row = zBase;
    for (let b = 0; b < 3; b++, row += s) {
      let dx = px[row] - x, dy = py[row] - y, dz = pz[row] - z;
      let d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
      const r1 = row + 1;
      dx = px[r1] - x; dy = py[r1] - y; dz = pz[r1] - z;
      d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
      const r2 = row + 2;
      dx = px[r2] - x; dy = py[r2] - y; dz = pz[r2] - z;
      d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
  }
  return 1 - Math.min(Math.sqrt(best), 1);
}

const GRAD3_X = new Int8Array([-1, 1, -1, 1, -1, 1, -1, 1, 0, 0, 0, 0]);
const GRAD3_Y = new Int8Array([-1, -1, 1, 1, 0, 0, 0, 0, -1, 1, -1, 1]);
const GRAD3_Z = new Int8Array([0, 0, 0, 0, -1, -1, 1, 1, -1, -1, 1, 1]);

function makeGradTable3D(period, seed) {
  const s = period + 1;
  const s2 = s * s;
  const gx = new Int8Array(s * s2);
  const gy = new Int8Array(s * s2);
  const gz = new Int8Array(s * s2);
  for (let k = 0; k <= period; k++) {
    const wk = k === period ? 0 : k;
    const zOff = k * s2;
    for (let j = 0; j <= period; j++) {
      const wj = j === period ? 0 : j;
      const yOff = zOff + j * s;
      const j131 = wj * 131;
      for (let i = 0; i <= period; i++) {
        const wi = i === period ? 0 : i;
        const e = hashInts(wi + j131, wk, seed) % 12;
        const o = yOff + i;
        gx[o] = GRAD3_X[e];
        gy[o] = GRAD3_Y[e];
        gz[o] = GRAD3_Z[e];
      }
    }
  }
  return { gx, gy, gz, s, s2 };
}

function sampleGrad3D(tbl, x, y, z) {
  const xi = x | 0;
  const yi = y | 0;
  const zi = z | 0;
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const xf1 = xf - 1;
  const yf1 = yf - 1;
  const zf1 = zf - 1;
  const u = fade(xf);
  const v = fade(yf);
  const w = fade(zf);
  const { gx, gy, gz, s, s2 } = tbl;
  const i000 = zi * s2 + yi * s + xi;
  const i100 = i000 + 1;
  const i010 = i000 + s;
  const i110 = i010 + 1;
  const i001 = i000 + s2;
  const i101 = i001 + 1;
  const i011 = i001 + s;
  const i111 = i011 + 1;
  const c000 = gx[i000] * xf + gy[i000] * yf + gz[i000] * zf;
  const c100 = gx[i100] * xf1 + gy[i100] * yf + gz[i100] * zf;
  const c010 = gx[i010] * xf + gy[i010] * yf1 + gz[i010] * zf;
  const c110 = gx[i110] * xf1 + gy[i110] * yf1 + gz[i110] * zf;
  const c001 = gx[i001] * xf + gy[i001] * yf + gz[i001] * zf1;
  const c101 = gx[i101] * xf1 + gy[i101] * yf + gz[i101] * zf1;
  const c011 = gx[i011] * xf + gy[i011] * yf1 + gz[i011] * zf1;
  const c111 = gx[i111] * xf1 + gy[i111] * yf1 + gz[i111] * zf1;
  const x00 = c000 + (c100 - c000) * u;
  const x10 = c010 + (c110 - c010) * u;
  const x01 = c001 + (c101 - c001) * u;
  const x11 = c011 + (c111 - c011) * u;
  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;
  return (y0 + (y1 - y0) * w) * 0.95;
}

// Tileable 3D volume texture (size^3 x RG8):
//   R: billowing cumulus body (3D Perlin swelled by 3-octave Worley cell lobes)
//   G: fine 3-octave 3D Worley turrets that carve cauliflower edges and crevices
export function buildSkyVolume(size = SKY_VOLUME_SIZE) {
  const n = size * size * size;
  const shape = new Float32Array(n);
  const detail = new Float32Array(n);

  const c0 = makeCellField3D(3, 601);
  const c1 = makeCellField3D(6, 602);
  const c2 = makeCellField3D(12, 603);
  const f0 = makeCellField3D(4, 701);
  const f1 = makeCellField3D(8, 702);
  const f2 = makeCellField3D(16, 703);
  const g0 = makeGradTable3D(3, 611);
  const g1 = makeGradTable3D(6, 612);
  const g2 = makeGradTable3D(12, 613);

  const invSize = 1 / size;
  for (let z = 0, i = 0; z < size; z++) {
    const w = z * invSize;
    const w3 = w * 3, w6 = w * 6, w12 = w * 12;
    const w4 = w * 4, w8 = w * 8, w16 = w * 16;
    for (let y = 0; y < size; y++) {
      const v = y * invSize;
      const v3 = v * 3, v6 = v * 6, v12 = v * 12;
      const v4 = v * 4, v8 = v * 8, v16 = v * 16;
      for (let x = 0; x < size; x++, i++) {
        const u = x * invSize;
        const u3 = u * 3, u6 = u * 6, u12 = u * 12;
        const u4 = u * 4, u8 = u * 8, u16 = u * 16;
        const smooth =
          0.5 +
          0.5 *
            (0.6 * sampleGrad3D(g0, u3, v3, w3) +
              0.3 * sampleGrad3D(g1, u6, v6, w6) +
              0.1 * sampleGrad3D(g2, u12, v12, w12));
        const puffs =
          0.57 * sampleCell3D(c0, u3, v3, w3) +
          0.29 * sampleCell3D(c1, u6, v6, w6) +
          0.14 * sampleCell3D(c2, u12, v12, w12);
        shape[i] = smooth + (1 - smooth) * puffs * 0.9 - (1 - puffs) * 0.25;
        detail[i] =
          0.57 * sampleCell3D(f0, u4, v4, w4) +
          0.29 * sampleCell3D(f1, u8, v8, w8) +
          0.14 * sampleCell3D(f2, u16, v16, w16);
      }
    }
  }

  // Percentile-stretch (2nd..98th) so the cloud shader uses the full 0..1 carving range.
  const data = new Uint8Array(n * 2);
  const sorted = new Float32Array(n);
  const fields = [shape, detail];
  for (let c = 0; c < 2; c++) {
    const a = fields[c];
    sorted.set(a);
    sorted.sort();
    const lo = sorted[Math.floor(n * 0.02)];
    const hi = sorted[Math.floor(n * 0.98)];
    const s = 255 / Math.max(hi - lo, 1e-6);
    for (let i = 0; i < n; i++) {
      data[i * 2 + c] = Math.max(0, Math.min(255, Math.round((a[i] - lo) * s)));
    }
  }
  return data;
}

let cachedNoise = null;
let cachedVolume = null;

export function getSkyNoiseData() {
  if (!cachedNoise) cachedNoise = buildSkyNoise(SKY_NOISE_SIZE);
  return cachedNoise;
}

export function getSkyVolumeData() {
  if (!cachedVolume) cachedVolume = buildSkyVolume(SKY_VOLUME_SIZE);
  return cachedVolume;
}
