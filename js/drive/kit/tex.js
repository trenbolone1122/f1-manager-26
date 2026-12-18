// Drive mode surface kit: procedural material maps, computed pixel by pixel (no image files, no canvas), so they are
// the same on every machine and can be checked in Node. Each generator returns plain images
// { w, h, data: Uint8Array RGBA } for base colour, normal, roughness (and where it matters the fibre direction);
// texture() wraps one for Three.js. Sizes are powers of two and every pattern tiles.
//
// The carbon tow has a rounded profile with a crown along the float and fibre streaks along the tow; weave and leather
// are height fields turned into normals.
import * as THREE from 'three';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fract = v => v - Math.floor(v);
const mod = (a, n) => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------------------
// Noise (all tileable with an integer period)
// ---------------------------------------------------------------------------------------------------------
export function hash2(x, y, seed = 0) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 1274126177; h = (h ^ (h >>> 13)) * 1274126177; h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** Value noise, period (px, py) in lattice cells. */
export function vnoise(x, y, px, py, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const x0 = mod(xi, px), x1 = mod(xi + 1, px), y0 = mod(yi, py), y1 = mod(yi + 1, py);
  return lerp(lerp(hash2(x0, y0, seed), hash2(x1, y0, seed), ux), lerp(hash2(x0, y1, seed), hash2(x1, y1, seed), ux), uy);
}
/** Fractal noise over the unit tile: u, v in 0..1, base cells per tile, octaves. Returns 0..1. */
export function fbm(u, v, cells = 4, oct = 4, seed = 0, gain = 0.5) {
  let a = 0.5, s = 0, n = 0, c = cells;
  for (let k = 0; k < oct; k++) { s += a * vnoise(u * c, v * c, c, c, seed + k * 17); n += a; a *= gain; c *= 2; }
  return s / n;
}
/** Cellular noise over the unit tile: distance to the nearest of one jittered point per cell (0 at a point). Returns [d1, d2, cellHash]. */
export function worley(u, v, cells, seed = 0, jitter = 0.9) {
  const x = u * cells, y = v * cells, xi = Math.floor(x), yi = Math.floor(y);
  let d1 = 9, d2 = 9, id = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = xi + dx, cy = yi + dy, hx = mod(cx, cells), hy = mod(cy, cells);
    const px = cx + 0.5 + (hash2(hx, hy, seed) - 0.5) * jitter, py = cy + 0.5 + (hash2(hx, hy, seed + 7) - 0.5) * jitter;
    const d = Math.hypot(px - x, py - y);
    if (d < d1) { d2 = d1; d1 = d; id = hash2(hx, hy, seed + 13); } else if (d < d2) d2 = d;
  }
  return [d1, d2, id];
}

// ---------------------------------------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------------------------------------
export function image(w, h) { return { w, h, data: new Uint8Array(w * h * 4) }; }
/** Fills an image: fn(u, v, x, y) -> [r, g, b] or [r, g, b, a] in 0..1 (written as given: the caller decides the colour space). */
export function bake(w, h, fn) {
  const img = image(w, h), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn((x + 0.5) / w, (y + 0.5) / h, x, y), o = (y * w + x) * 4;
    d[o] = clamp(c[0], 0, 1) * 255 + 0.5; d[o + 1] = clamp(c[1], 0, 1) * 255 + 0.5; d[o + 2] = clamp(c[2], 0, 1) * 255 + 0.5; d[o + 3] = c.length > 3 ? clamp(c[3], 0, 1) * 255 + 0.5 : 255;
  }
  return img;
}
/** Height field (Float32Array, any range) of a tile: fn(u, v, x, y) -> height. */
export function field(w, h, fn) { const f = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[y * w + x] = fn((x + 0.5) / w, (y + 0.5) / h, x, y); return f; }
/**
 * Tangent-space normal map of a tileable height field. strength = height in texels per unit of height.
 * +green = the surface leans towards +v (the OpenGL convention Three.js expects; DataTexture row 0 is v = 0).
 */
export function normalMap(f, w, h, strength = 1) {
  const img = image(w, h), d = img.data, at = (x, y) => f[mod(y, h) * w + mod(x, w)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Sobel: smoother than central differences, keeps fine weaves from aliasing
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / 8;
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / 8;
    let nx = -dx * strength, ny = -dy * strength, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const o = (y * w + x) * 4;
    d[o] = (nx * 0.5 + 0.5) * 255 + 0.5; d[o + 1] = (ny * 0.5 + 0.5) * 255 + 0.5; d[o + 2] = (nz * 0.5 + 0.5) * 255 + 0.5; d[o + 3] = 255;
  }
  return img;
}
const srgb = v => v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
/** Linear reflectance (0..1) -> sRGB byte fraction, for base colour maps written from physical values. */
export const toSRGB = (r, g, b) => [srgb(clamp(r, 0, 1)), srgb(clamp(g, 0, 1)), srgb(clamp(b, 0, 1))];

/**
 * Three.js texture of an image. kind: 'color' (sRGB) | 'data' (normal, roughness, direction).
 * size: metres covered by one tile (the geometry kit writes UVs in metres), or [su, sv].
 */
export function texture(img, kind = 'data', size = 1, aniso = 8) {
  const t = new THREE.DataTexture(img.data, img.w, img.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  const s = Array.isArray(size) ? size : [size, size];
  t.repeat.set(1 / s[0], 1 / s[1]);
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------------------------------------------
// Carbon fibre, 2x2 twill
// ---------------------------------------------------------------------------------------------------------
/**
 * One tile is 8 x 8 tows (two repeats of the twill). Returns { color, normal, rough, dir, tows }:
 * rough has roughness in G (Three.js reads G) and the same in R, B for inspection; dir is the fibre direction for the
 * anisotropy map (R,G = direction, B = strength). o.px = texels per tow (default 32), o.depth = relief strength.
 */
export function carbonTwill(o = {}) {
  const px = o.px || 32, T = 8, W = px * T, H = W, depth = o.depth == null ? 1 : o.depth, seed = o.seed || 0;
  // which family is on top in cell (i, j): warp (runs along v) when (i - j) mod 4 is 0 or 1
  const warpTop = (i, j) => mod(i - j, 4) < 2;
  const hgt = new Float32Array(W * H), fam = new Uint8Array(W * H), streak = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const tx = x / px, ty = y / px, i = Math.floor(tx), j = Math.floor(ty), fx = tx - i, fy = ty - j, top = warpTop(i, j);
    // a = across the tow (-1..1), s = position along the two-cell float (0..1)
    let a, s, tow, along;
    if (top) { a = fx * 2 - 1; const start = mod(i - 1, 4); s = (mod(j - start, 4) + fy) / 2; tow = mod(i, T); along = y; }
    else { a = fy * 2 - 1; const start = mod(j + 2, 4); s = (mod(i - start, 4) + fx) / 2; tow = mod(j, T) + 31; along = x; }
    s = clamp(s, 0, 1);
    const across = Math.sqrt(Math.max(0, 1 - a * a * 0.93));            // flattened elliptical tow section
    const crown = Math.pow(Math.sin(Math.PI * s), 0.42);                 // rises out of the weave, runs flat, dives back in
    const gap = sstep(1.0, 0.86, Math.abs(a));                           // resin channel between neighbouring tows
    // filaments: thin streaks that run the length of the tow, a few of them slightly wavy
    const fil = Math.floor((a * 0.5 + 0.5) * px * 0.9);
    const st = hash2(fil, tow, seed + 3) * 0.7 + 0.3 * vnoise((a * 0.5 + 0.5) * px * 0.45, along / px * 1.5, 1e6, T * 3 / 2 | 0 || 1, seed + tow);
    const k = y * W + x;
    hgt[k] = (0.18 + 0.82 * across * (0.35 + 0.65 * crown)) * gap + 0.035 * (st - 0.5);
    fam[k] = top ? 1 : 0; streak[k] = st;
  }
  const color = image(W, H), rough = image(W, H), dir = image(W, H);
  for (let k = 0; k < W * H; k++) {
    const h = hgt[k], st = streak[k], o4 = k * 4, w = fam[k];
    // carbon is close to black; the weave reads from the highlight, so the base colour only carries the resin
    // channels (a touch darker) and the filament streaks
    const base = (0.022 + 0.022 * st) * (0.55 + 0.45 * sstep(0.1, 0.55, h)) * (w ? 1.0 : 0.93);
    const c = toSRGB(base, base * 1.01, base * 1.04);
    color.data[o4] = c[0] * 255; color.data[o4 + 1] = c[1] * 255; color.data[o4 + 2] = c[2] * 255; color.data[o4 + 3] = 255;
    const r = clamp(0.34 + 0.2 * (1 - sstep(0.15, 0.6, h)) + 0.1 * (st - 0.5), 0.05, 1) * 255;
    rough.data[o4] = r; rough.data[o4 + 1] = r; rough.data[o4 + 2] = r; rough.data[o4 + 3] = 255;
    dir.data[o4] = w ? 128 : 255; dir.data[o4 + 1] = w ? 255 : 128; dir.data[o4 + 2] = 255 * sstep(0.2, 0.6, h); dir.data[o4 + 3] = 255;
  }
  return { color, normal: normalMap(hgt, W, H, px * 0.11 * depth), rough, dir, w: W, h: H, tows: T };
}

// ---------------------------------------------------------------------------------------------------------
// Woven cloth (race suit, glove fabric, belt backing): plain weave with yarn twist, plus soft creases
// ---------------------------------------------------------------------------------------------------------
/** o.threads = threads across the tile (default 32), o.px texels per thread (default 8), o.crease 0..1, o.rgb linear base colour. */
export function cloth(o = {}) {
  const n = o.threads || 32, px = o.px || 8, W = n * px, H = W, seed = o.seed || 0, rgb = o.rgb || [0.5, 0.5, 0.5], crease = o.crease == null ? 0.5 : o.crease;
  const hgt = field(W, H, (u, v, x, y) => {
    const tx = x / px, ty = y / px, i = Math.floor(tx), j = Math.floor(ty), fx = tx - i, fy = ty - j, warp = mod(i + j, 2) === 0;
    const a = (warp ? fx : fy) * 2 - 1, s = warp ? fy : fx;
    const yarn = Math.sqrt(Math.max(0, 1 - a * a)) * (0.55 + 0.45 * Math.sin(Math.PI * s));
    const twist = 0.08 * Math.sin((s * 3 + a * 1.2 + (warp ? i : j) * 0.37) * Math.PI * 2);
    const big = crease * 1.6 * (fbm(u, v, 3, 3, seed + 5) - 0.5) + crease * 0.5 * (fbm(u, v, 9, 2, seed + 9) - 0.5);
    return yarn * 0.9 + twist + big;
  });
  const color = bake(W, H, (u, v, x, y) => {
    const h = hgt[y * W + x], m = 0.84 + 0.16 * sstep(0.1, 0.9, h) + 0.05 * (fbm(u, v, 6, 3, seed + 21) - 0.5);
    return toSRGB(rgb[0] * m, rgb[1] * m, rgb[2] * m);
  });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.82 + 0.14 * (1 - sstep(0.2, 0.9, hgt[y * W + x])); return [r, r, r]; });
  return { color, normal: normalMap(hgt, W, H, px * 0.22), rough, w: W, h: H };
}

// ---------------------------------------------------------------------------------------------------------
// Moulded grip rubber / silicone: shallow pebble grain
// ---------------------------------------------------------------------------------------------------------
export function pebble(o = {}) {
  const W = o.size || 256, H = W, cells = o.cells || 44, seed = o.seed || 0, rgb = o.rgb || [0.018, 0.018, 0.02];
  const hgt = field(W, H, (u, v) => {
    const [d1, d2] = worley(u, v, cells, seed, 0.85);
    return sstep(0.0, 0.42, d2 - d1) * 0.8 + 0.2 * fbm(u, v, 24, 2, seed + 3);     // raised pads with narrow valleys between them
  });
  const color = bake(W, H, (u, v, x, y) => { const m = 0.8 + 0.3 * hgt[y * W + x]; return toSRGB(rgb[0] * m, rgb[1] * m, rgb[2] * m); });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.78 - 0.2 * hgt[y * W + x] + 0.08 * fbm(u, v, 5, 3, seed + 8); return [r, r, r]; });
  return { color, normal: normalMap(hgt, W, H, (o.depth || 1) * 2.2), rough, w: W, h: H };
}

// ---------------------------------------------------------------------------------------------------------
// Suede / Alcantara (headrest covers, wheel inserts): short nap with brushed patches
// ---------------------------------------------------------------------------------------------------------
export function suede(o = {}) {
  const W = o.size || 256, H = W, seed = o.seed || 0, rgb = o.rgb || [0.03, 0.03, 0.032];
  const hgt = field(W, H, (u, v, x, y) => 0.55 * hash2(x, y, seed) + 0.45 * fbm(u, v, 64, 2, seed + 2));
  const nap = field(W, H, (u, v) => fbm(u, v, 5, 3, seed + 11));
  const color = bake(W, H, (u, v, x, y) => { const k = y * W + x, m = 0.72 + 0.4 * nap[k] + 0.18 * (hgt[k] - 0.5); return toSRGB(rgb[0] * m, rgb[1] * m, rgb[2] * m); });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.9 + 0.08 * (nap[y * W + x] - 0.5); return [r, r, r]; });
  return { color, normal: normalMap(hgt, W, H, 0.9), rough, w: W, h: H };
}

// ---------------------------------------------------------------------------------------------------------
// Harness webbing: 2/2 herringbone twill running along v, selvedge ribs at both edges. One tile = the belt width in u.
// ---------------------------------------------------------------------------------------------------------
export function webbing(o = {}) {
  const W = o.w || 256, H = o.h || 256, seed = o.seed || 0, rgb = o.rgb || [0.03, 0.03, 0.035], ribs = o.ribs || 24, rows = o.rows || 40;
  const hgt = field(W, H, (u, v) => {
    const x = u * ribs, zig = Math.abs(fract(x / 6) * 2 - 1) * 3;                    // the diagonal reverses every three ribs
    const d = fract(v * rows + zig);                                                // twill line
    const yarn = Math.sqrt(Math.max(0, 1 - Math.pow(fract(x) * 2 - 1, 2)));
    const edge = Math.min(u, 1 - u), sel = sstep(0.05, 0.02, edge);                 // selvedge: tighter, raised
    return yarn * (0.55 + 0.45 * Math.sin(Math.PI * d)) * (1 - 0.5 * sel) + sel * (0.75 + 0.25 * Math.sin(v * rows * 4 * Math.PI)) + 0.05 * (hash2(u * W, v * H, seed) - 0.5);
  });
  const color = bake(W, H, (u, v, x, y) => { const m = 0.7 + 0.45 * hgt[y * W + x]; return toSRGB(rgb[0] * m, rgb[1] * m, rgb[2] * m); });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.62 + 0.25 * (1 - hgt[y * W + x]); return [r, r, r]; });
  return { color, normal: normalMap(hgt, W, H, 2.6), rough, w: W, h: H };
}

// ---------------------------------------------------------------------------------------------------------
// Fine moulded plastic grain (button housings, bezels) and brushed or bead-blasted metal
// ---------------------------------------------------------------------------------------------------------
export function grain(o = {}) {
  const W = o.size || 128, H = W, seed = o.seed || 0;
  const hgt = field(W, H, (u, v, x, y) => 0.6 * fbm(u, v, 32, 3, seed) + 0.4 * hash2(x, y, seed + 1));
  const rough = bake(W, H, (u, v, x, y) => { const r = (o.rough == null ? 0.55 : o.rough) + 0.12 * (hgt[y * W + x] - 0.5); return [r, r, r]; });
  return { normal: normalMap(hgt, W, H, o.depth == null ? 0.7 : o.depth), rough, w: W, h: H };
}
/** Brushed metal: streaks along u (lathe-turned or linished). */
export function brushed(o = {}) {
  const W = o.size || 256, H = W, seed = o.seed || 0;
  const hgt = field(W, H, (u, v, x, y) => 0.7 * vnoise(u * 3, y * 0.9, 3, H, seed) + 0.3 * vnoise(u * 12, y * 0.45, 12, H / 2 | 0, seed + 4));
  const rough = bake(W, H, (u, v, x, y) => { const r = (o.rough == null ? 0.32 : o.rough) + 0.2 * (hgt[y * W + x] - 0.5); return [r, r, r]; });
  const dir = bake(W, H, () => [1, 0.5, 1]);
  return { normal: normalMap(hgt, W, H, 0.5), rough, dir, w: W, h: H };
}
/** Diamond knurl (rotary knob skirts, quick-release collar). One tile = n diamonds. */
export function knurl(o = {}) {
  const W = o.size || 128, H = W, n = o.n || 8;
  const hgt = field(W, H, (u, v) => {
    const a = fract((u + v) * n), b = fract((u - v) * n);
    return Math.min(1 - Math.abs(a * 2 - 1), 1 - Math.abs(b * 2 - 1));              // pyramids between two sets of grooves
  });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.42 + 0.2 * (1 - hgt[y * W + x]); return [r, r, r]; });
  return { normal: normalMap(hgt, W, H, 3.0), rough, w: W, h: H };
}
/** Closed-cell foam / padding skin: soft orange-peel with pores. */
export function foam(o = {}) {
  const W = o.size || 256, H = W, seed = o.seed || 0, rgb = o.rgb || [0.03, 0.03, 0.03];
  const hgt = field(W, H, (u, v) => { const [d1] = worley(u, v, 56, seed, 1); return 0.6 * fbm(u, v, 20, 3, seed + 2) + 0.4 * sstep(0.05, 0.35, d1); });
  const color = bake(W, H, (u, v, x, y) => { const m = 0.8 + 0.3 * hgt[y * W + x] + 0.1 * (fbm(u, v, 4, 3, seed + 6) - 0.5); return toSRGB(rgb[0] * m, rgb[1] * m, rgb[2] * m); });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.86 + 0.1 * (1 - hgt[y * W + x]); return [r, r, r]; });
  return { color, normal: normalMap(hgt, W, H, 1.3), rough, w: W, h: H };
}
/** Leather (glove palm, seat edge trim): pebbled cells with fine creases. */
export function leather(o = {}) {
  const W = o.size || 256, H = W, seed = o.seed || 0, rgb = o.rgb || [0.04, 0.04, 0.045];
  const hgt = field(W, H, (u, v) => {
    const [d1, d2] = worley(u, v, 26, seed, 0.95), [e1, e2] = worley(u, v, 61, seed + 5, 0.95);
    return 0.62 * sstep(0.02, 0.32, d2 - d1) + 0.26 * sstep(0.02, 0.3, e2 - e1) + 0.12 * fbm(u, v, 10, 3, seed + 9);
  });
  const color = bake(W, H, (u, v, x, y) => { const m = 0.74 + 0.36 * hgt[y * W + x]; return toSRGB(rgb[0] * m, rgb[1] * m, rgb[2] * m); });
  const rough = bake(W, H, (u, v, x, y) => { const r = 0.56 + 0.26 * (1 - hgt[y * W + x]); return [r, r, r]; });
  return { color, normal: normalMap(hgt, W, H, 1.9), rough, w: W, h: H };
}
