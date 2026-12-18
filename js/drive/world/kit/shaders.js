// Procedural WebGL2 surface shaders & tiling 256x256 RGBA8 noise generator for Three.js r160.
// Three surface families built on MeshPhysicalMaterial via onBeforeCompile:
//   SOLID  - 15 procedural motorsport/architectural materials (concrete, painted & bare/galv steel,
//            epoxy garage floors, painted blockwork, plastic, rubber, roofing, fabric, wood,
//            dark glass, emissive strips, lamp lenses, and animated crowd skin/cloth/hair)
//   FACADE - analytic per-pixel architectural curtain walls, race-control glazing, ribbed cladding,
//            and street facades with tangent-space parallax 3D interior rooms
//   GLASS  - translucent architectural balustrade & canopy glazing with Fresnel sheen and float ripple
import * as THREE from 'three';
import { FAM, hash01, hashU32 } from './ids.js';

// ---- Pure-JS 256x256 tiling RGBA8 procedural noise texture (R,G fractal; B blue; A Voronoi cell)

export const NOISE_SIZE = 256;

function equalise(field) {
  const n = field.length;
  // Fast 1024-bin histogram CDF rank equalisation (O(n) instead of O(n log n) JS sort)
  const BINS = 1024;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = field[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo || 1;
  const scale = (BINS - 1) / span;
  const hist = new Uint32Array(BINS);
  for (let i = 0; i < n; i++) hist[Math.min(BINS - 1, Math.max(0, ((field[i] - lo) * scale) | 0))]++;
  const cdf = new Float32Array(BINS);
  let acc = 0;
  const inv = 1 / n;
  for (let b = 0; b < BINS; b++) {
    cdf[b] = (acc + hist[b] * 0.5) * inv;
    acc += hist[b];
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = cdf[Math.min(BINS - 1, Math.max(0, ((field[i] - lo) * scale) | 0))];
  return out;
}

function fractalField(size, seed) {
  const out = new Float32Array(size * size);
  let gain = 1;
  for (let o = 0, step = 16; o < 3; o++, step >>= 1, gain *= 0.5) {
    const cells = size / step;
    const gx = new Float32Array(cells * cells);
    const gy = new Float32Array(cells * cells);
    for (let i = 0; i < cells * cells; i++) {
      const a = hash01(i, seed + o * 977, 3) * Math.PI * 2;
      gx[i] = Math.cos(a);
      gy[i] = Math.sin(a);
    }
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    for (let y = 0; y < size; y++) {
      const fy = y / step, y0 = Math.floor(fy), ty = fy - y0, sy = fade(ty);
      const j0 = (y0 % cells) * cells, j1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const fx = x / step, x0 = Math.floor(fx), tx = fx - x0, sx = fade(tx);
        const i0 = x0 % cells, i1 = (x0 + 1) % cells;
        const a = gx[j0 + i0] * tx + gy[j0 + i0] * ty;
        const b = gx[j0 + i1] * (tx - 1) + gy[j0 + i1] * ty;
        const c = gx[j1 + i0] * tx + gy[j1 + i0] * (ty - 1);
        const d = gx[j1 + i1] * (tx - 1) + gy[j1 + i1] * (ty - 1);
        out[y * size + x] += gain * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
  }
  return out;
}

function blurWrapped(src, size) {
  const k = [0.12, 0.23, 0.30, 0.23, 0.12];
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const mask = size - 1;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let t = -2; t <= 2; t++) s += k[t + 2] * src[row + ((x + t) & mask)];
      tmp[row + x] = s;
    }
  }
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let t = -2; t <= 2; t++) s += k[t + 2] * tmp[((y + t) & mask) * size + x];
      out[row + x] = s;
    }
  }
  return out;
}

function blueField(size, seed) {
  let f = new Float32Array(size * size);
  for (let i = 0; i < f.length; i++) f[i] = hash01(i, seed, 71);
  for (let pass = 0; pass < 5; pass++) {
    const low = blurWrapped(f, size);
    for (let i = 0; i < f.length; i++) f[i] -= low[i];
    f = equalise(f);
  }
  return f;
}

function cellField(size, cell, seed) {
  const cells = size / cell;
  const out = new Float32Array(size * size);
  const px = new Float32Array(cells * cells);
  const py = new Float32Array(cells * cells);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      px[j * cells + i] = 0.1 + 0.8 * hash01(i, j, seed);
      py[j * cells + i] = 0.1 + 0.8 * hash01(i, j, seed + 1);
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x + 0.5) / cell, gy = (y + 0.5) / cell;
      const cx = Math.floor(gx), cy = Math.floor(gy);
      let best = 9;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const i = (cx + di + cells) % cells;
          const j = (cy + dj + cells) % cells;
          const dx = cx + di + px[j * cells + i] - gx;
          const dy = cy + dj + py[j * cells + i] - gy;
          const d = dx * dx + dy * dy;
          if (d < best) best = d;
        }
      }
      out[y * size + x] = Math.min(1, Math.sqrt(best));
    }
  }
  return out;
}

let _cachedNoiseData = null;

export function buildNoiseData() {
  if (_cachedNoiseData) return _cachedNoiseData;
  const size = NOISE_SIZE;
  const data = new Uint8Array(size * size * 4);
  const r = equalise(fractalField(size, hashU32(13, 91)));
  const g = equalise(fractalField(size, hashU32(29, 91)));
  const b = blueField(size, 7);
  const a = cellField(size, 8, 149);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.round(r[i] * 255);
    data[i * 4 + 1] = Math.round(g[i] * 255);
    data[i * 4 + 2] = Math.round(b[i] * 255);
    data[i * 4 + 3] = Math.round(a[i] * 255);
  }
  _cachedNoiseData = data;
  return data;
}

export function createNoiseTexture(aniso = 4) {
  const data = buildNoiseData();
  const tex = new THREE.DataTexture(data, NOISE_SIZE, NOISE_SIZE, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

// ---- Shared GLSL3 helper library (hashes, noiseTexGrad, SurfFrame, analytic AA, weathering)

const GLSL_LIB = /* glsl */ `
uniform sampler2D uKitNoise;
uniform float uKitTime;
uniform float uKitNight;
uniform float uKitDusk;
uniform float uKitWet;

const float KIT_NSCALE = 0.0625; // 16 texels per unit feature in 256x256 map

vec3 kitSrgbToLin(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

float kitHash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float kitHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 kitHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

vec4 kitNoiseGrad(vec2 uv, vec2 dux, vec2 duy) {
  return textureGrad(uKitNoise, uv * KIT_NSCALE, dux * KIT_NSCALE, duy * KIT_NSCALE);
}

vec4 kitNoise(vec2 uv) {
  return texture(uKitNoise, uv * KIT_NSCALE);
}

// Analytic anti-aliased threshold & line helpers
float kitAastep(float edge, float x, float w) {
  float hw = max(w * 0.65, 1e-5);
  return smoothstep(edge - hw, edge + hw, x);
}

float kitAaline(float x, float width, float fw) {
  return 1.0 - smoothstep(width * 0.5 - fw * 0.6, width * 0.5 + fw * 0.6, abs(x));
}

// Band-limited periodic pulse train (zero moire at any distance)
float kitPulse(float x, float duty, float fw) {
  float w = max(fw, 1e-5);
  float d = clamp(duty, 0.0, 1.0);
  if (w >= 0.95) return d;
  float f = fract(x);
  float lo = smoothstep(0.0, w, f) - smoothstep(d, d + w, f);
  float wrap = smoothstep(1.0 - w, 1.0, f) * step(1.0 - w, 1.0);
  float v = clamp(lo + wrap * d, 0.0, 1.0);
  return mix(v, d, smoothstep(0.35, 0.85, w));
}

// World-space surface frame aligned to dominant face plane
struct KitFrame {
  vec2 uv;
  vec2 dux;
  vec2 duy;
  vec3 T;
  vec3 B;
  vec3 N;
};

KitFrame kitPlaneFrame(vec3 pos, vec3 nrm) {
  KitFrame f;
  vec3 an = abs(nrm);
  vec3 T, B;
  if (an.y >= an.x && an.y >= an.z) {
    T = vec3(1.0, 0.0, 0.0);
    B = vec3(0.0, 0.0, nrm.y >= 0.0 ? 1.0 : -1.0);
  } else if (an.x >= an.z) {
    T = vec3(0.0, 0.0, nrm.x >= 0.0 ? -1.0 : 1.0);
    B = vec3(0.0, 1.0, 0.0);
  } else {
    T = vec3(nrm.z >= 0.0 ? 1.0 : -1.0, 0.0, 0.0);
    B = vec3(0.0, 1.0, 0.0);
  }
  f.T = normalize(T - nrm * dot(T, nrm));
  f.B = normalize(cross(nrm, f.T));
  f.N = nrm;
  f.uv = vec2(dot(pos, f.T), dot(pos, f.B));
  f.dux = dFdx(f.uv);
  f.duy = dFdy(f.uv);
  return f;
}

KitFrame kitUvFrame(vec3 pos, vec3 nrm, vec2 uv) {
  KitFrame f;
  f.uv = uv;
  f.dux = dFdx(uv);
  f.duy = dFdy(uv);
  vec3 dpx = dFdx(pos);
  vec3 dpy = dFdy(pos);
  float det = f.dux.x * f.duy.y - f.dux.y * f.duy.x;
  vec3 T = (abs(det) > 1e-8) ? (dpx * f.duy.y - dpy * f.dux.y) / det : vec3(1.0, 0.0, 0.0);
  T = T - nrm * dot(T, nrm);
  float tl = length(T);
  if (tl < 1e-5) {
    T = abs(nrm.y) < 0.9 ? cross(vec3(0.0, 1.0, 0.0), nrm) : cross(vec3(1.0, 0.0, 0.0), nrm);
    tl = max(length(T), 1e-5);
  }
  f.T = T / tl;
  f.B = normalize(cross(nrm, f.T));
  // Ensure B points along +v
  vec3 Bref = (abs(det) > 1e-8) ? (dpy * f.dux.x - dpx * f.duy.x) / det : f.B;
  if (dot(f.B, Bref) < 0.0) f.B = -f.B;
  f.N = nrm;
  return f;
}

vec3 kitSlopeNormal(KitFrame f, vec2 slope) {
  return normalize(f.N - f.T * slope.x - f.B * slope.y);
}

// Micro-bump normal from two channels of noise texture gradient
vec2 kitNoiseSlope(vec2 uv, vec2 dux, vec2 duy, float scale, float amp) {
  vec2 eps = max(vec2(0.008 / max(scale, 0.01)), (abs(dux) + abs(duy)) * 0.5);
  float h0 = kitNoiseGrad(uv * scale, dux * scale, duy * scale).r;
  float hx = kitNoiseGrad((uv + vec2(eps.x, 0.0)) * scale, dux * scale, duy * scale).r;
  float hy = kitNoiseGrad((uv + vec2(0.0, eps.y)) * scale, dux * scale, duy * scale).r;
  return vec2(hx - h0, hy - h0) * (amp / max(eps.x, 1e-4)) * 0.012;
}

// Vertical rain / weathering streak mask
float kitDirtStreaks(vec2 uv, vec2 dux, vec2 duy, float density) {
  vec2 sUv = vec2(uv.x * 1.8, uv.y * 0.18);
  vec2 sDx = vec2(dux.x * 1.8, dux.y * 0.18);
  vec2 sDy = vec2(duy.x * 1.8, duy.y * 0.18);
  float n = kitNoiseGrad(sUv, sDx, sDy).r;
  float m = kitNoiseGrad(uv * 0.35 + vec2(3.1, 1.7), dux * 0.35, duy * 0.35).g;
  return smoothstep(0.62 - density * 0.25, 0.92, n * 0.72 + m * 0.28);
}

// Decode radiance byte (0..255) -> linear HDR radiance, kept in natural bloom range
float kitDecodeRad(float byteVal) {
  if (byteVal < 0.5) return 0.0;
  return min(14.0, 0.25 * exp2(byteVal * 0.0625));
}

float kitChannelGain(int ch) {
  if (ch == 0) return 1.0;
  if (ch == 1) return max(uKitNight, uKitDusk * 0.75);
  if (ch == 2) return max(uKitNight, uKitDusk);
  if (ch == 3) return (0.35 + 0.65 * step(0.42, fract(uKitTime * 0.75))) * (0.45 + 0.55 * max(uKitNight, uKitDusk));
  return 1.0;
}

// Resolve instance tint keys (exact magenta -> instA, exact cyan -> instB)
vec3 kitResolveBaseColor(vec3 colSrgb, vec3 instA, vec3 instB) {
  if (colSrgb.r > 0.98 && colSrgb.g < 0.02 && colSrgb.b > 0.98) return instA;
  if (colSrgb.r < 0.02 && colSrgb.g > 0.98 && colSrgb.b > 0.98) return instB;
  return kitSrgbToLin(colSrgb);
}

// Wetness response: darkens porous albedos slightly and tightens roughness
void kitApplyWet(inout vec3 alb, inout float rough, float porosity, float upFace) {
  float w = uKitWet * smoothstep(0.05, 0.85, upFace);
  if (w < 0.005) return;
  alb *= mix(1.0, 1.0 - 0.32 * porosity, w);
  rough = mix(rough, max(0.08, rough * 0.35), w * 0.85);
}
`;

// ---- Vertex shader injection (shared across SOLID, FACADE, GLASS)

function patchVertex(sh, { instanced = true, allowCrowdSway = false } = {}) {
  const instDecl = instanced
    ? `attribute vec4 aInstA;\nattribute vec4 aInstB;`
    : `uniform vec4 uDefTintA;\nuniform vec4 uDefTintB;`;

  const instAssign = instanced
    ? `vInstA = aInstA;\nvInstB = aInstB;`
    : `vInstA = uDefTintA;\nvInstB = uDefTintB;`;

  const swayCode = allowCrowdSway ? /* glsl */ `
    // Subtle per-spectator stadium crowd cheering/sway for SKIN_CLOTH (id 13) driven by aMat.w & vInstB.a
    if (aMat.x > 12.5 && aMat.x < 13.5 && vInstB.a > 0.01) {
      float pSeed = aMat.w * 0.31 + vInstA.a * 17.3;
      float ph = pSeed + uKitTime * (2.0 + fract(pSeed * 0.71) * 1.6);
      float cheer = vInstB.a * (0.45 + 0.55 * step(0.55, fract(pSeed * 1.37)));
      transformed.x += sin(ph) * 0.022 * cheer;
      transformed.y += abs(sin(ph * 1.4)) * 0.026 * cheer;
      transformed.z += cos(ph * 0.8) * 0.012 * cheer;
    }
  ` : '';

  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', /* glsl */ `
      #include <common>
      attribute vec4 aCol;
      attribute vec4 aMat;
      ${instDecl}
      uniform float uKitTime;
      varying vec4 vKitCol;
      varying vec4 vKitMat;
      varying vec4 vInstA;
      varying vec4 vInstB;
      varying vec2 vKitUv;
      varying vec3 vKitWPos;
      varying vec3 vKitWNrm;
      varying vec3 vKitLPos;
      varying vec3 vKitLNrm;
    `)
    .replace('#include <begin_vertex>', /* glsl */ `
      #include <begin_vertex>
      vKitCol = aCol;
      vKitMat = aMat;
      vKitUv = uv;
      ${instAssign}
      ${swayCode}
    `)
    .replace('#include <project_vertex>', /* glsl */ `
      #include <project_vertex>
      vec4 kitWPos = vec4(transformed, 1.0);
      vec3 kitWNrm = objectNormal;
      #ifdef USE_INSTANCING
        kitWPos = instanceMatrix * kitWPos;
        kitWNrm = mat3(instanceMatrix) * kitWNrm;
      #endif
      kitWPos = modelMatrix * kitWPos;
      kitWNrm = normalize(mat3(modelMatrix) * kitWNrm);
      vKitWPos = kitWPos.xyz;
      vKitWNrm = kitWNrm;
      vKitLPos = position;
      vKitLNrm = normalize(objectNormal);
    `);
}

// ---- SOLID procedural fragment shader (all 15 motorsport/architectural materials)

const GLSL_SOLID_EVAL = /* glsl */ `
struct KitSurf {
  vec3 albedo;
  float rough;
  float metal;
  float coat;
  float coatRough;
  float ao;
  vec3 emissive;
  vec3 worldNormal;
};

KitSurf evalSolidSurface(vec3 wPos, vec3 wNrm, vec3 lPos, vec3 lNrm, vec2 uv, vec4 colA, vec4 matB, vec4 instA, vec4 instB) {
  KitSurf s;
  s.albedo = kitResolveBaseColor(colA.rgb, instA.rgb, instB.rgb);
  s.rough = 0.55;
  s.metal = 0.0;
  s.coat = 0.0;
  s.coatRough = 0.1;
  s.ao = clamp(colA.a, 0.08, 1.0);
  s.emissive = vec3(0.0);
  s.worldNormal = wNrm;

  int id = int(matB.x + 0.5);
  float p0 = matB.y / 255.0;
  float p1 = matB.z / 255.0;
  float seed = (matB.w + instA.a * 41.0) * 0.37;
  vec2 seedOff = vec2(kitHash11(seed), kitHash11(seed + 7.13)) * 23.0;

  // Use world-space aligned frame for seamless weathering + local coords for structural joints
  KitFrame f = kitPlaneFrame(wPos + vec3(seedOff.x, 0.0, seedOff.y), wNrm);
  KitFrame lf = kitPlaneFrame(lPos, lNrm);
  float fw = max(length(f.dux), length(f.duy));
  vec4 nLo = kitNoiseGrad(f.uv * 0.22 + seedOff, f.dux * 0.22, f.duy * 0.22);
  vec4 nMd = kitNoiseGrad(f.uv * 1.15 + seedOff * 0.5, f.dux * 1.15, f.duy * 1.15);
  vec4 nHi = kitNoiseGrad(f.uv * 5.2, f.dux * 5.2, f.duy * 5.2);
  float up = wNrm.y;

  if (id == 0) {
    // PAINT
    s.rough = clamp(p0 + (nMd.r - 0.5) * 0.12 + (nLo.g - 0.5) * 0.08, 0.14, 0.92);
    float streaks = kitDirtStreaks(f.uv, f.dux, f.duy, p1) * p1 * (1.0 - abs(up));
    s.albedo *= (0.94 + 0.12 * nLo.r) * (1.0 - streaks * 0.22);
    s.rough = clamp(s.rough + streaks * 0.18, 0.14, 0.96);
    vec2 sl = kitNoiseSlope(f.uv, f.dux, f.duy, 2.8, 0.22 + p1 * 0.2);
    s.worldNormal = kitSlopeNormal(f, sl);
    kitApplyWet(s.albedo, s.rough, 0.35, up);
  } else if (id == 1) {
    // CONCRETE: formwork lift joints, aggregate speckle, tie holes, rain stains, edge wear
    float jointM = matB.y * 0.1;
    s.rough = clamp(0.76 + (nMd.r - 0.5) * 0.16 + (nHi.b - 0.5) * 0.08, 0.56, 0.96);
    float mottling = (nLo.r - 0.5) * 0.16 + (nMd.g - 0.5) * 0.09 + (nHi.b - 0.5) * 0.05;
    s.albedo *= 1.0 + mottling;
    vec2 sl = kitNoiseSlope(f.uv, f.dux, f.duy, 3.6, 0.55) + kitNoiseSlope(f.uv, f.dux, f.duy, 14.0, 0.22);
    if (jointM > 0.25) {
      vec2 jUv = lf.uv / jointM;
      float jFw = max(length(lf.dux), length(lf.duy)) / jointM;
      float jx = kitAaline(fract(jUv.x + 0.5) - 0.5, 0.012 / jointM + 0.004, jFw);
      float jy = kitAaline(fract(jUv.y + 0.5) - 0.5, 0.012 / jointM + 0.004, jFw);
      float joint = max(jx, jy) * (1.0 - smoothstep(0.18, 0.45, jFw));
      // Subtle panel-to-panel tonal shift
      vec2 pid = floor(jUv);
      s.albedo *= 0.94 + 0.12 * kitHash12(pid + seed);
      s.albedo *= 1.0 - joint * 0.34;
      s.ao *= 1.0 - joint * 0.28;
      // Formwork tie-rod cones inside panels
      vec2 tieP = fract(jUv * vec2(1.0, 2.0)) - 0.5;
      float tie = smoothstep(0.032, 0.014, length(tieP)) * (1.0 - abs(up)) * (1.0 - smoothstep(0.08, 0.2, jFw));
      s.albedo *= 1.0 - tie * 0.35;
      s.ao *= 1.0 - tie * 0.3;
    }
    // Fine concrete bug holes via cellular noise A channel
    float pit = smoothstep(0.16, 0.04, nHi.a) * (1.0 - smoothstep(0.02, 0.09, fw));
    s.albedo *= 1.0 - pit * 0.25;
    // Rain staining & ground splash
    float rain = kitDirtStreaks(f.uv, f.dux, f.duy, p1) * p1 * (1.0 - abs(up) * 0.7);
    s.albedo = mix(s.albedo, s.albedo * vec3(0.68, 0.67, 0.64), rain * 0.55);
    // Motorsport barrier tyre-rub scuffs along lower track-facing concrete (activated when wear p1 > 0.62)
    if (p1 > 0.62 && abs(up) < 0.35) {
      float hBand = smoothstep(0.14, 0.34, lPos.y) * (1.0 - smoothstep(0.56, 0.84, lPos.y));
      float scuff = smoothstep(0.54, 0.84, nLo.g * 0.62 + nMd.r * 0.38) * hBand * clamp((p1 - 0.62) * 2.6, 0.0, 1.0);
      s.albedo = mix(s.albedo, vec3(0.055, 0.055, 0.060), scuff * 0.62);
      s.rough = mix(s.rough, 0.62, scuff * 0.45);
    }
    s.worldNormal = kitSlopeNormal(f, sl);
    kitApplyWet(s.albedo, s.rough, 0.72, up);
  } else if (id == 2) {
    // METAL_PAINTED: satin structural steel, subtle mill scale & rust near joints/crevices
    s.metal = 0.22;
    s.rough = clamp(p0 + (nMd.r - 0.5) * 0.12, 0.22, 0.78);
    s.albedo *= 0.95 + 0.10 * nLo.g;
    float rustMask = smoothstep(0.62, 0.88, nMd.r * 0.6 + (1.0 - s.ao) * 0.55) * p1;
    s.albedo = mix(s.albedo, vec3(0.18, 0.075, 0.035), rustMask * 0.68);
    s.rough = mix(s.rough, 0.84, rustMask * 0.7);
    s.metal = mix(s.metal, 0.05, rustMask);
    vec2 sl = kitNoiseSlope(f.uv, f.dux, f.duy, 5.5, 0.18 + rustMask * 0.45);
    s.worldNormal = kitSlopeNormal(f, sl);
    kitApplyWet(s.albedo, s.rough, 0.12, up);
  } else if (id == 3) {
    // METAL_BARE: 0 chrome, 1 brushed alu, 2 hot-dip galv spangle, 3 brass, 4 stainless
    int kind = int(matB.z + 0.5);
    s.metal = 0.92;
    if (kind == 0) {
      s.rough = clamp(0.08 + p0 * 0.15, 0.06, 0.28);
      s.albedo = mix(s.albedo, vec3(0.84, 0.86, 0.88), 0.5);
    } else if (kind == 1) {
      // Brushed aluminium
      float brush = kitNoiseGrad(vec2(f.uv.x * 18.0, f.uv.y * 2.2), vec2(f.dux.x * 18.0, f.dux.y * 2.2), vec2(f.duy.x * 18.0, f.duy.y * 2.2)).b;
      s.rough = clamp(p0 + (brush - 0.5) * 0.14, 0.20, 0.55);
      s.albedo *= 0.94 + 0.12 * nLo.r;
      s.worldNormal = kitSlopeNormal(f, vec2((brush - 0.5) * 0.04, 0.0));
    } else if (kind == 2) {
      // Hot-dip galvanised zinc crystal spangle with matte zinc oxide weathering
      float spangle = kitNoiseGrad(f.uv * 11.0, f.dux * 11.0, f.duy * 11.0).a;
      float crust = smoothstep(0.55, 0.88, nLo.g);
      s.albedo *= 0.84 + 0.28 * spangle;
      s.albedo = mix(s.albedo, vec3(0.52, 0.54, 0.55), crust * 0.32);
      s.rough = clamp(p0 + (spangle - 0.5) * 0.18 + crust * 0.24, 0.24, 0.82);
      s.metal = mix(0.88, 0.55, crust * 0.45);
      s.worldNormal = kitSlopeNormal(f, vec2((spangle - 0.5) * 0.08, (nMd.r - 0.5) * 0.06));
    } else if (kind == 3) {
      s.rough = clamp(p0 + (nMd.r - 0.5) * 0.12, 0.18, 0.55);
      s.albedo *= vec3(1.0, 0.86, 0.56);
    } else {
      // Brushed stainless handrail / trim
      float st = kitNoiseGrad(vec2(f.uv.x * 24.0, f.uv.y * 3.0), f.dux * 12.0, f.duy * 12.0).b;
      s.rough = clamp(p0 + (st - 0.5) * 0.10, 0.16, 0.46);
      s.albedo *= 0.96 + 0.08 * nLo.r;
    }
    kitApplyWet(s.albedo, s.rough, 0.05, up);
  } else if (id == 4) {
    // DARK_GLASS: architectural tinted glazing with subtle float-glass pillow ripple
    s.rough = clamp(0.05 + p0 * 0.12, 0.05, 0.22);
    s.metal = 0.06;
    s.coat = 0.92;
    s.coatRough = 0.05;
    s.albedo *= 0.45;
    vec2 rip = kitNoiseSlope(f.uv, f.dux, f.duy, 0.65, 0.10);
    s.worldNormal = kitSlopeNormal(f, rip);
  } else if (id == 5) {
    // PLASTIC: injection/rotation-moulded HDPE barriers, bucket seats, housings, subtle sun fade & tyre scuffs
    s.rough = clamp(p0 + (nMd.r - 0.5) * 0.14 + (nHi.b - 0.5) * 0.05, 0.20, 0.78);
    s.albedo *= 0.95 + 0.10 * nLo.r;
    s.coat = 0.28 * (1.0 - p1 * 0.55);
    s.coatRough = clamp(s.rough * 0.68, 0.12, 0.55);
    if (p1 > 0.35 && abs(up) < 0.45) {
      float hBand = smoothstep(0.12, 0.30, lPos.y) * (1.0 - smoothstep(0.62, 0.90, lPos.y));
      float scuff = smoothstep(0.58, 0.86, nLo.g * 0.55 + nMd.r * 0.45) * hBand * clamp((p1 - 0.35) * 1.5, 0.0, 1.0);
      s.albedo = mix(s.albedo, vec3(0.06, 0.06, 0.065), scuff * 0.52);
      s.rough = mix(s.rough, 0.72, scuff * 0.5);
    }
    vec2 sl = kitNoiseSlope(f.uv, f.dux, f.duy, 9.0, 0.12);
    s.worldNormal = kitSlopeNormal(f, sl);
    kitApplyWet(s.albedo, s.rough, 0.10, up);
  } else if (id == 6) {
    // RUBBER: tyre stacks, garage work mats, expansion seals
    int pat = int(matB.z + 0.5);
    s.rough = clamp(p0 + (nMd.g - 0.5) * 0.14, 0.52, 0.94);
    s.albedo *= 0.90 + 0.18 * nMd.r;
    vec2 sl = kitNoiseSlope(f.uv, f.dux, f.duy, 8.0, 0.30);
    if (pat == 1 || pat == 2) {
      float freq = pat == 1 ? 22.0 : 8.0;
      float rib = sin(lf.uv.x * freq * 6.28318);
      float fade = 1.0 - smoothstep(0.15, 0.6, fw * freq);
      s.albedo *= 1.0 + rib * 0.08 * fade;
      sl.x += cos(lf.uv.x * freq * 6.28318) * 0.22 * fade;
    } else if (pat == 3) {
      vec2 sp = fract(lf.uv * 16.0) - 0.5;
      float stud = smoothstep(0.32, 0.20, length(sp)) * (1.0 - smoothstep(0.03, 0.10, fw));
      s.albedo *= 1.0 + stud * 0.10;
    }
    s.worldNormal = kitSlopeNormal(f, sl);
    kitApplyWet(s.albedo, s.rough, 0.25, up);
  } else if (id == 7) {
    // ROOF: 0 gravel ballast, 1 standing seam metal, 2 membrane, 3 corrugated rib
    int kind = int(matB.y + 0.5);
    if (kind == 0) {
      s.rough = clamp(0.84 + (nHi.a - 0.5) * 0.14, 0.68, 0.96);
      s.albedo *= 0.82 + 0.34 * nHi.a * (0.85 + 0.3 * nLo.r);
      s.worldNormal = kitSlopeNormal(f, kitNoiseSlope(f.uv, f.dux, f.duy, 12.0, 0.65));
    } else if (kind == 1 || kind == 3) {
      float pitch = kind == 1 ? 0.55 : 0.28;
      float x = lf.uv.x / pitch;
      float rFw = max(length(lf.dux), length(lf.duy)) / pitch;
      float rib = kitPulse(x, kind == 1 ? 0.10 : 0.42, rFw);
      float fade = 1.0 - smoothstep(0.25, 0.75, rFw);
      s.metal = 0.55;
      s.rough = clamp(0.36 + p1 * 0.22 + (nLo.r - 0.5) * 0.12, 0.24, 0.72);
      s.albedo *= (0.90 + 0.16 * nLo.g) * (1.0 - rib * 0.14 * fade);
      s.ao *= 1.0 - rib * 0.12 * fade;
      float dRib = cos(fract(x) * 6.28318) * (kind == 1 ? 0.22 : 0.34) * fade;
      s.worldNormal = kitSlopeNormal(f, vec2(dRib, 0.0));
    } else {
      // Bitumen / TPO roof membrane with 1.5m welded lap seams
      float x = lf.uv.x / 1.5;
      float rFw = max(length(lf.dux), length(lf.duy)) / 1.5;
      float seam = kitAaline(fract(x + 0.5) - 0.5, 0.025, rFw) * (1.0 - smoothstep(0.15, 0.45, rFw));
      s.rough = clamp(0.74 + (nLo.r - 0.5) * 0.16, 0.52, 0.92);
      s.albedo *= (0.90 + 0.20 * nLo.r) * (1.0 - seam * 0.22);
      s.worldNormal = kitSlopeNormal(f, kitNoiseSlope(f.uv, f.dux, f.duy, 2.2, 0.24));
    }
    kitApplyWet(s.albedo, s.rough, 0.45, up);
  } else if (id == 8) {
    // FABRIC: woven canvas / flags / awning with stripes
    int pat = int(matB.y + 0.5);
    float weave = kitNoiseGrad(uv * 28.0, dFdx(uv) * 28.0, dFdy(uv) * 28.0).b;
    s.rough = clamp(0.84 + (weave - 0.5) * 0.10, 0.70, 0.96);
    if (pat == 1 || pat == 2) {
      float freq = pat == 1 ? 2.5 : 6.0;
      float st = kitPulse(uv.x * freq, 0.48, length(dFdx(uv) + dFdy(uv)) * freq);
      s.albedo = mix(s.albedo, instB.rgb, st * 0.85);
    }
    s.albedo *= 0.94 + 0.12 * nMd.r;
    kitApplyWet(s.albedo, s.rough, 0.55, up);
  } else if (id == 9) {
    // EPOXY: glossy poured F1 pit garage resin floor with 3m saw-cuts, rubber tyre marks, mop sheen
    s.rough = clamp(p0 + (nLo.r - 0.5) * 0.08 + (nMd.g - 0.5) * 0.05, 0.06, 0.34);
    s.coat = 0.88;
    s.coatRough = clamp(s.rough * 0.85, 0.05, 0.26);
    vec2 gUv = lf.uv / 3.0;
    float gFw = max(length(lf.dux), length(lf.duy)) / 3.0;
    float jx = kitAaline(fract(gUv.x + 0.5) - 0.5, 0.008, gFw);
    float jy = kitAaline(fract(gUv.y + 0.5) - 0.5, 0.008, gFw);
    float saw = max(jx, jy) * (1.0 - smoothstep(0.15, 0.42, gFw));
    // Tyre rolling tracks down garage centre
    float trackBand = smoothstep(0.95, 0.25, abs(abs(lPos.x) - 0.85)) * smoothstep(0.3, 1.5, lPos.z);
    float rubberMark = trackBand * smoothstep(0.38, 0.78, nMd.r) * p1;
    s.albedo *= 0.96 + 0.08 * nLo.g;
    s.albedo = mix(s.albedo, vec3(0.055, 0.055, 0.058), rubberMark * 0.58);
    s.rough = mix(s.rough, 0.48, rubberMark * 0.55);
    s.albedo *= 1.0 - saw * 0.38;
    s.ao *= 1.0 - saw * 0.25;
    s.worldNormal = kitSlopeNormal(f, kitNoiseSlope(f.uv, f.dux, f.duy, 0.9, 0.06));
  } else if (id == 10) {
    // BLOCK: painted 400x200mm running-bond concrete blockwork (garage walls)
    vec2 buv = lf.uv / vec2(0.40, 0.20);
    float row = floor(buv.y);
    buv.x += mod(row, 2.0) * 0.5;
    vec2 bCell = floor(buv);
    vec2 bFrac = fract(buv) - 0.5;
    float bFw = max(length(lf.dux), length(lf.duy)) / 0.25;
    float mx = kitAaline(abs(bFrac.x) - 0.5, 0.032, bFw);
    float my = kitAaline(abs(bFrac.y) - 0.5, 0.058, bFw);
    float mortar = max(mx, my) * (1.0 - smoothstep(0.22, 0.55, bFw));
    s.albedo *= (0.95 + 0.10 * kitHash12(bCell + seed)) * (1.0 - mortar * 0.24);
    s.ao *= 1.0 - mortar * 0.22;
    s.rough = clamp(p0 + (nMd.r - 0.5) * 0.14 + mortar * 0.16, 0.45, 0.92);
    vec2 sl = kitNoiseSlope(f.uv, f.dux, f.duy, 6.0, 0.32);
    s.worldNormal = kitSlopeNormal(f, sl);
    kitApplyWet(s.albedo, s.rough, 0.5, up);
  } else if (id == 11) {
    // EMISSIVE: LED strips, garage lighting, telemetry displays, aviation beacons
    float gain = kitChannelGain(int(matB.z + 0.5));
    float rad = kitDecodeRad(matB.y) * gain;
    s.rough = 0.22;
    s.ao = 1.0;
    s.emissive = s.albedo * rad;
    s.albedo = mix(s.albedo * 0.22, s.albedo, clamp(gain, 0.15, 1.0));
  } else if (id == 12) {
    // LAMP_LENS: ribbed signal refractor lens (ch == 0/2/3), stadium LED floodlight bank (ch == 1),
    // OR FIA trackside LED signal / marshal light panel (ch == 4)
    int ch = int(matB.z + 0.5);
    float gain = kitChannelGain(ch);
    float rad = kitDecodeRad(matB.y) * gain;
    s.rough = 0.14;
    s.coat = 0.90;
    s.coatRough = 0.06;
    s.ao = 1.0;
    if (ch == 1) {
      // Discrete stadium LED reflector modules framed by dark anodized louver baffles (no flat white slab)
      vec2 fwUv = max(fwidth(uv), vec2(1e-4));
      float cellFw = max(fwUv.x, fwUv.y);
      float farBlur = smoothstep(0.18, 0.72, cellFw);
      vec2 cell = fract(uv) - 0.5;
      float ax = 1.0 - smoothstep(0.35 - fwUv.x, 0.43 + fwUv.x, abs(cell.x));
      float ay = 1.0 - smoothstep(0.32 - fwUv.y, 0.41 + fwUv.y, abs(cell.y));
      float bezel = ax * ay;
      vec2 q = cell * vec2(2.65, 3.05);
      float r2 = dot(q, q);
      float core = exp(-r2 * 1.65);
      float bowl = exp(-r2 * 0.48);
      float optNear = bezel * (0.28 * bowl + 0.92 * core);
      float optProfile = mix(optNear, 0.42, farBlur);
      vec3 lampTint = mix(vec3(1.0, 0.89, 0.70), vec3(1.0, 0.97, 0.92), mix(core, 0.56, farBlur));
      float camDist = length(cameraPosition - wPos);
      float distSoft = 1.0 - 0.36 * smoothstep(85.0, 320.0, camDist);
      s.emissive = s.albedo * lampTint * rad * optProfile * distSoft
        + vec3(0.024, 0.026, 0.032) * gain * (1.0 - bezel) * (1.0 - farBlur);
      s.albedo = mix(vec3(0.05, 0.055, 0.062), s.albedo * 0.42, bezel);
    } else if (ch == 4) {
      // FIA trackside LED marshal / signal pixel matrix: discrete circular LED diodes inside a dark
      // anti-glare louver grid, strongly attenuated in daylight (readable at night), with oblique
      // view-angle falloff so panels never bloom into flat neon squares.
      vec3 ledCol = s.albedo;
      vec2 fwUv = max(fwidth(uv), vec2(1e-4));
      float cellFw = max(fwUv.x, fwUv.y);
      float farBlur = smoothstep(0.18, 0.76, cellFw);
      vec2 cell = fract(uv) - 0.5;
      float r = length(cell * 2.08);
      float dotCore = 1.0 - smoothstep(0.36 - cellFw * 0.50, 0.68 + cellFw * 0.50, r);
      float dotHalo = exp(-r * r * 2.4) * 0.34;
      float pxNear = clamp(dotCore * 0.95 + dotHalo, 0.0, 1.0);
      float pxMask = mix(pxNear, 0.32, farBlur);
      // Slight physical hood/louver view-angle falloff for oblique TV & chase views
      vec3 viewDir = normalize(cameraPosition - wPos);
      float ndv = clamp(dot(normalize(wNrm), viewDir), 0.0, 1.0);
      float angFalloff = mix(0.26, 1.0, pow(ndv, 0.85));
      // Strongly reduced luminance in bright daylight, clean readable LED matrix at dusk/night
      float darkFactor = clamp(max(uKitNight, uKitDusk * 0.72), 0.0, 1.0);
      float dayScale = mix(0.20, 0.68, darkFactor);
      float camDist = length(cameraPosition - wPos);
      float distCalm = 1.0 - 0.24 * smoothstep(55.0, 210.0, camDist);
      s.rough = mix(0.62, 0.18, pxMask);
      s.coat = mix(0.16, 0.72, pxMask);
      s.coatRough = 0.14;
      s.albedo = mix(vec3(0.012, 0.014, 0.016), ledCol * 0.22, pxMask);
      s.emissive = ledCol * rad * pxMask * angFalloff * dayScale * distCalm;
    } else {
      float ribs = 0.85 + 0.15 * sin(uv.x * 38.0);
      s.emissive = s.albedo * rad * ribs;
      s.albedo *= 0.35;
    }
  } else if (id == 13) {
    // SKIN_CLOTH: 3D crowd skin, hair, and varied supporter clothing patterns
    int kind = int(matB.y + 0.5);
    int pat = int(matB.z + 0.5);
    if (kind == 0) {
      // Skin
      s.rough = 0.62;
      s.albedo *= 0.96 + 0.08 * nHi.r;
      if (pat > 0) {
        // The compact head wraps U in radians from the nose and V in metres
        // from the cheek. Fade these small marks before they can shimmer.
        float vis = 1.0 - smoothstep(6.0, 18.0, distance(cameraPosition, wPos));
        vec2 face = vec2(abs(uv.x), uv.y * 10.0);
        vec2 eye = face - vec2(0.41, 0.045);
        float socket = 1.0 - smoothstep(0.09, 0.34, length(eye * vec2(1.0, 1.7)));
        float mouth = 1.0 - smoothstep(0.1, 0.33, length(vec2(face.x, 4.4 * (face.y + 0.43))));
        s.albedo *= 1.0 - vis * (0.54 * socket + 0.37 * mouth);
        if (pat == 2) {
          float lens = 1.0 - smoothstep(0.28, 0.43, length(eye * vec2(1.0, 2.0)));
          float bridge = 1.0 - smoothstep(0.14, 0.24, max(face.x, abs(eye.y - 0.04) * 3.2));
          s.albedo = mix(s.albedo, vec3(0.014, 0.022, 0.033), max(lens, bridge) * vis);
        }
      }
    } else if (kind == 2) {
      // Hair
      s.rough = 0.72;
      s.albedo *= 0.90 + 0.20 * nHi.b;
    } else {
      // Cloth: 0 plain, 1 horizontal racing hoop, 2 vertical stripe, 3 shoulders yoke, 4 denim
      s.rough = 0.84;
      vec3 alt = instB.rgb;
      if (pat == 1) {
        float hoop = smoothstep(0.60, 0.64, lPos.y) * smoothstep(0.84, 0.80, lPos.y);
        s.albedo = mix(s.albedo, alt, hoop * 0.85);
      } else if (pat == 2) {
        float st = kitPulse(lPos.x * 10.0, 0.35, 0.08);
        s.albedo = mix(s.albedo, mix(s.albedo, alt, 0.75), st * 0.65);
      } else if (pat == 3) {
        float yoke = smoothstep(0.88, 0.92, lPos.y);
        s.albedo = mix(s.albedo, alt, yoke * 0.85);
      } else if (pat == 4) {
        s.albedo *= 0.90 + 0.18 * nHi.b;
        s.rough = 0.90;
      }
      s.albedo *= 0.93 + 0.14 * nMd.r;
    }
  } else if (id == 14) {
    // WOOD: architectural timber slats / hospitality decking
    float grain = kitNoiseGrad(vec2(lf.uv.x * 2.2, lf.uv.y * 14.0), vec2(lf.dux.x * 2.2, lf.dux.y * 14.0), vec2(lf.duy.x * 2.2, lf.duy.y * 14.0)).r;
    float plank = kitAaline(fract(lf.uv.y / 0.18 + 0.5) - 0.5, 0.02, max(length(lf.dux), length(lf.duy)) / 0.18);
    s.albedo *= (0.86 + 0.26 * grain) * (1.0 - plank * 0.32);
    s.rough = clamp(p0 + (grain - 0.5) * 0.16, 0.34, 0.84);
    s.worldNormal = kitSlopeNormal(f, vec2(0.0, (grain - 0.5) * 0.10));
    kitApplyWet(s.albedo, s.rough, 0.58, up);
  }

  return s;
}
`;

// ---- FACADE procedural fragment shader (analytic curtain walls + 3D ray-boxed parallax interiors)

const GLSL_FACADE_EVAL = /* glsl */ `
struct KitFac {
  vec3 albedo;
  float rough;
  float metal;
  float coat;
  float coatRough;
  float ao;
  vec3 emissive;
  vec3 worldNormal;
};

// Ray-box 3D interior room through recessed window opening (uv in 0..1 within pane, vt = tangent view ray)
vec3 kitInteriorRoom(vec2 wuv, vec3 vt, vec2 cellId, float seed, int styleKind, out float litGain) {
  float depth = styleKind == 1 ? 1.8 : 2.4;
  vec2 par = (-vt.xy / max(vt.z, 0.16)) * depth;
  vec2 p = wuv;

  // Compute hit t against left/right (x=0,1), floor/ceil (y=0,1), and back wall (z=depth)
  float tx = par.x > 0.0 ? (1.0 - p.x) / max(par.x, 1e-4) : (par.x < 0.0 ? -p.x / min(par.x, -1e-4) : 99.0);
  float ty = par.y > 0.0 ? (1.0 - p.y) / max(par.y, 1e-4) : (par.y < 0.0 ? -p.y / min(par.y, -1e-4) : 99.0);
  float tHit = min(1.0, min(tx, ty));
  vec2 hit = p + par * tHit;

  float rH = kitHash12(cellId + vec2(seed * 0.13, 3.7));
  float rH2 = kitHash12(cellId + vec2(seed * 0.29, 11.1));
  // Hospitality suites & race control are busy and lit even in overcast day, brighter at dusk/night
  float baseOcc = styleKind == 1 ? 0.92 : (styleKind == 0 ? (0.45 + 0.45 * step(0.28, rH)) : step(0.45, rH));
  float nightBoost = mix(0.28, 1.0, max(uKitNight, uKitDusk * 0.8));
  litGain = baseOcc * nightBoost;

  vec3 wallCol = mix(vec3(0.32, 0.30, 0.27), vec3(0.20, 0.22, 0.25), rH2);
  vec3 ceilCol = vec3(0.42, 0.42, 0.40);
  vec3 floorCol = vec3(0.10, 0.10, 0.11);
  vec3 lightTint = styleKind == 1
    ? mix(vec3(0.42, 0.72, 1.0), vec3(0.85, 0.92, 1.0), rH)
    : mix(vec3(1.0, 0.84, 0.60), vec3(0.88, 0.93, 1.0), step(0.74, rH));

  vec3 col;
  if (tHit >= 0.999) {
    // Back wall of lounge / control room
    col = wallCol * (0.45 + 0.55 * hit.y);
    if (styleKind == 1) {
      // Glowing FIA timing / telemetry screen bank on back wall
      float scrX = smoothstep(0.12, 0.15, hit.x) * smoothstep(0.88, 0.85, hit.x);
      float scrY = smoothstep(0.34, 0.37, hit.y) * smoothstep(0.74, 0.71, hit.y);
      float scr = scrX * scrY;
      float bars = 0.55 + 0.45 * sin(hit.y * 42.0 + rH * 6.0);
      vec3 scrCol = mix(vec3(0.18, 0.62, 0.98), vec3(0.95, 0.62, 0.15), step(0.72, fract(hit.x * 4.0 + rH)));
      col = mix(col, scrCol * (1.4 * bars), scr * 0.92);
    } else if (styleKind == 0) {
      // Hospitality bar / lounge silhouette & warm accent wall strip
      float lounge = smoothstep(0.32, 0.28, hit.y) * smoothstep(0.15, 0.20, hit.x) * smoothstep(0.85, 0.80, hit.x);
      float covelight = smoothstep(0.84, 0.90, hit.y) * smoothstep(0.97, 0.93, hit.y);
      col = mix(col, vec3(0.06, 0.06, 0.07), lounge * 0.7);
      col += lightTint * covelight * 1.15;
    }
  } else if (ty < tx) {
    if (par.y > 0.0) {
      // Ceiling with recessed LED troffer / linear light panels
      float gx = smoothstep(0.18, 0.24, hit.x) * smoothstep(0.82, 0.76, hit.x);
      float gz = smoothstep(0.15, 0.22, tHit) * smoothstep(0.85, 0.78, tHit);
      float strip = gx * gz;
      col = mix(ceilCol * 0.55, lightTint * 2.2, strip);
    } else {
      // Floor
      col = floorCol * (0.6 + 0.4 * (1.0 - tHit));
    }
  } else {
    // Side partition wall
    col = wallCol * (0.35 + 0.35 * hit.y) * (1.0 - 0.35 * tHit);
  }

  // Soft depth falloff toward back of room
  col *= mix(1.0, 0.62, tHit * 0.7);
  return col * lightTint * (0.45 + 1.45 * litGain);
}

KitFac evalFacadeSurface(vec3 wPos, vec3 wNrm, vec2 uv, vec4 colA, vec4 matB, vec4 instA, vec4 instB) {
  KitFac s;
  vec3 wallBase = kitResolveBaseColor(colA.rgb, instA.rgb, instB.rgb);
  s.albedo = wallBase;
  s.rough = 0.55;
  s.metal = 0.0;
  s.coat = 0.0;
  s.coatRough = 0.06;
  s.ao = clamp(colA.a, 0.12, 1.0);
  s.emissive = vec3(0.0);
  s.worldNormal = wNrm;

  int styleByte = int(matB.x + 0.5);
  int kind = styleByte >> 4;
  int variant = (styleByte >> 1) & 7;
  bool flag = (styleByte & 1) != 0;

  float storeyH = max(1.2, matB.y * 0.1);
  float bayW = max(0.8, matB.z * 0.1);
  float seed = matB.w + instA.a * 53.0;

  KitFrame f = kitUvFrame(wPos, wNrm, uv);
  vec3 V = normalize(cameraPosition - wPos);
  vec3 vt = vec3(dot(V, f.T), dot(V, f.B), max(dot(V, f.N), 0.06));
  float fwU = max(abs(f.dux.x) + abs(f.duy.x), 1e-4);
  float fwV = max(abs(f.dux.y) + abs(f.duy.y), 1e-4);

  vec4 nLo = kitNoiseGrad(uv * 0.25 + vec2(seed * 0.17, 1.3), f.dux * 0.25, f.duy * 0.25);
  vec4 nMd = kitNoiseGrad(uv * 1.4, f.dux * 1.4, f.duy * 1.4);

  if (kind == 0 || kind == 1) {
    // PIT_CURTAIN (0) & RACE_CONTROL (1): crisp anodized mullions + deep parallax lounge/control rooms
    float bx = uv.x / bayW;
    float fy = uv.y / storeyH;
    vec2 cell = floor(vec2(bx, fy));
    vec2 cf = fract(vec2(bx, fy));
    float fwBx = fwU / bayW;
    float fwFy = fwV / storeyH;

    // Vertical mullions + optional intermediate sub-mullion
    float mThick = kind == 1 ? 0.042 : 0.052;
    float vMul = max(kitAaline(cf.x, mThick, fwBx), kitAaline(cf.x - 1.0, mThick, fwBx));
    if (kind == 0) {
      vMul = max(vMul, kitAaline(cf.x - 0.5, 0.026, fwBx));
    }
    // Horizontal slab spandrel band & upper transom bar
    float spandrelH = kind == 1 ? 0.12 : 0.18;
    float hSpand = 1.0 - kitAastep(spandrelH, cf.y, fwFy);
    float hTop = kitAastep(0.95, cf.y, fwFy);
    float hTrans = kitAaline(cf.y - 0.78, 0.024, fwFy);
    float frameMask = clamp(max(max(vMul, hTrans), max(hSpand, hTop)), 0.0, 1.0);

    // Interior room parallax inside glass opening
    vec2 wuv = clamp(vec2(cf.x, (cf.y - spandrelH) / max(0.95 - spandrelH, 0.1)), 0.0, 1.0);
    float litGain = 0.0;
    vec3 roomCol = kitInteriorRoom(wuv, vt, cell, seed, kind, litGain);

    // Subtle pane-to-pane reflection tilt (architectural glass looks genuinely real!)
    vec2 paneRand = kitHash22(cell + vec2(seed * 0.31, 4.9)) - 0.5;
    vec2 floatRip = kitNoiseSlope(uv, f.dux, f.duy, 0.55, 0.08);
    vec3 glassNrm = kitSlopeNormal(f, paneRand * 0.028 + floatRip);

    // Subtle privacy blind / solar shade variation on select bays
    float blindDrop = (kind == 0 && kitHash12(cell + vec2(seed, 9.2)) > 0.68) ? 0.32 : 0.0;
    float inBlind = step(1.0 - blindDrop, wuv.y);

    vec3 glassTint = kind == 1 ? vec3(0.05, 0.09, 0.12) : vec3(0.06, 0.085, 0.105);
    vec3 glassAlbedo = mix(glassTint, vec3(0.14, 0.15, 0.16), inBlind * 0.65);
    vec3 glassEmis = roomCol * (1.0 - inBlind * 0.72) * (kind == 1 ? 1.05 : 0.75);

    // Mullion & dark composite spandrel surface
    vec3 mulCol = mix(vec3(0.09, 0.095, 0.11), wallBase * 0.45, hSpand * 0.65);
    mulCol *= 0.94 + 0.12 * nLo.r;

    s.albedo = mix(glassAlbedo, mulCol, frameMask);
    s.rough = mix(0.06, mix(0.28, 0.42, hSpand), frameMask);
    s.metal = mix(0.08, mix(0.82, 0.45, hSpand), frameMask);
    s.coat = mix(0.95, 0.0, frameMask);
    s.coatRough = 0.04;
    s.emissive = glassEmis * (1.0 - frameMask);
    s.worldNormal = normalize(mix(glassNrm, f.N, frameMask));
    // Soft contact AO under horizontal transoms & spandrels
    s.ao *= 1.0 - frameMask * 0.12;
  } else if (kind == 2) {
    // PADDOCK_MODERN: architectural precast concrete / composite panels with recessed ribbon windows & louvres
    float bx = uv.x / bayW;
    float fy = uv.y / storeyH;
    vec2 cell = floor(vec2(bx, fy));
    vec2 cf = fract(vec2(bx, fy));
    float fwBx = fwU / bayW;
    float fwFy = fwV / storeyH;

    // Horizontal ribbon window from 0.28..0.78 of storey height
    float inWinY = kitAastep(0.26, cf.y, fwFy) * (1.0 - kitAastep(0.78, cf.y, fwFy));
    float inWinX = kitAastep(0.06, cf.x, fwBx) * (1.0 - kitAastep(0.94, cf.x, fwBx));
    float win = inWinX * inWinY;
    float mullion = kitAaline(cf.x - 0.5, 0.03, fwBx) * win;

    // Horizontal brise-soleil louvre shadow/bars across upper portion of ribbon when flag is set
    float louvre = flag ? kitPulse(cf.y * 12.0, 0.26, fwFy * 12.0) * kitAastep(0.50, cf.y, fwFy) * win : 0.0;
    float glassMask = clamp(win - mullion - louvre, 0.0, 1.0);

    vec2 wuv = clamp(vec2((cf.x - 0.06) / 0.88, (cf.y - 0.26) / 0.52), 0.0, 1.0);
    float litGain = 0.0;
    vec3 roomCol = kitInteriorRoom(wuv, vt, cell, seed, 0, litGain);

    // Precast panel seams on solid masonry portion
    float seamX = max(kitAaline(cf.x, 0.018, fwBx), kitAaline(cf.x - 1.0, 0.018, fwBx));
    float seamY = kitAaline(cf.y, 0.015, fwFy);
    float seam = max(seamX, seamY) * (1.0 - win);
    float streaks = kitDirtStreaks(uv, f.dux, f.duy, 0.35) * (1.0 - win);

    vec3 panelCol = wallBase * (0.93 + 0.14 * kitHash12(cell + seed) * 0.5 + 0.10 * nLo.r);
    panelCol *= (1.0 - seam * 0.32) * (1.0 - streaks * 0.18);
    vec3 frameCol = vec3(0.11, 0.12, 0.13);

    s.albedo = mix(panelCol, vec3(0.06, 0.08, 0.10), glassMask);
    s.albedo = mix(s.albedo, frameCol, clamp(mullion + louvre, 0.0, 1.0));
    s.rough = mix(0.76 + (nMd.r - 0.5) * 0.12, 0.06, glassMask);
    s.rough = mix(s.rough, 0.36, clamp(mullion + louvre, 0.0, 1.0));
    s.metal = mix(0.06, 0.72, clamp(mullion + louvre, 0.0, 1.0));
    s.coat = mix(0.0, 0.9, glassMask);
    s.emissive = roomCol * glassMask * 0.65;
    s.ao *= 1.0 - seam * 0.24 - louvre * 0.22;
    vec2 pSlope = kitNoiseSlope(uv, f.dux, f.duy, 3.2, 0.35) * (1.0 - glassMask);
    s.worldNormal = kitSlopeNormal(f, pSlope);
  } else if (kind == 3) {
    // STADIUM_CLAD: vertical ribbed architectural metal grandstand cladding with panel joints
    float pitch = variant == 1 ? 0.36 : 0.24;
    float x = uv.x / pitch;
    float rFw = fwU / pitch;
    float rib = kitPulse(x, 0.44, rFw);
    float fade = 1.0 - smoothstep(0.28, 0.78, rFw);
    float sheetJoint = kitAaline(fract(uv.y / 3.2 + 0.5) - 0.5, 0.015, fwV / 3.2);
    float streaks = kitDirtStreaks(uv, f.dux, f.duy, 0.35);

    s.albedo = wallBase * (0.92 + 0.14 * nLo.r) * (1.0 - rib * 0.16 * fade) * (1.0 - sheetJoint * 0.28) * (1.0 - streaks * 0.16);
    s.metal = 0.52;
    s.rough = clamp(0.38 + (nMd.r - 0.5) * 0.12 + streaks * 0.16, 0.24, 0.72);
    s.ao *= (1.0 - rib * 0.10 * fade) * (1.0 - sheetJoint * 0.18);
    float dRib = cos(fract(x) * 6.28318) * 0.36 * fade;
    s.worldNormal = kitSlopeNormal(f, vec2(dRib, 0.0));
  } else {
    // STREET_RES (4): stucco / cut stone facade with punched recessed windows, stone sills & warm rooms
    float bx = uv.x / bayW;
    float fy = uv.y / storeyH;
    vec2 cell = floor(vec2(bx, fy));
    vec2 cf = fract(vec2(bx, fy));
    float fwBx = fwU / bayW;
    float fwFy = fwV / storeyH;

    float wx0 = 0.22, wx1 = 0.78, wy0 = 0.24, wy1 = 0.78;
    float inWin = kitAastep(wx0, cf.x, fwBx) * (1.0 - kitAastep(wx1, cf.x, fwBx))
                * kitAastep(wy0, cf.y, fwFy) * (1.0 - kitAastep(wy1, cf.y, fwFy));
    float sill = kitAastep(wx0 - 0.04, cf.x, fwBx) * (1.0 - kitAastep(wx1 + 0.04, cf.x, fwBx))
               * kitAastep(wy0 - 0.06, cf.y, fwFy) * (1.0 - kitAastep(wy0, cf.y, fwFy));
    float mul = (kitAaline(cf.x - 0.5, 0.025, fwBx) + kitAaline(cf.y - 0.54, 0.022, fwFy)) * inWin;
    float glassMask = clamp(inWin - mul, 0.0, 1.0);

    vec2 wuv = clamp(vec2((cf.x - wx0) / (wx1 - wx0), (cf.y - wy0) / (wy1 - wy0)), 0.0, 1.0);
    float litGain = 0.0;
    vec3 roomCol = kitInteriorRoom(wuv, vt, cell, seed, 4, litGain);

    vec3 plaster = wallBase * (0.92 + 0.16 * nLo.r + 0.06 * nMd.g);
    s.albedo = mix(plaster, vec3(0.05, 0.06, 0.08), glassMask);
    s.albedo = mix(s.albedo, wallBase * 1.12, sill * 0.7);
    s.albedo = mix(s.albedo, vec3(0.75, 0.74, 0.71), clamp(mul, 0.0, 1.0));
    s.rough = mix(0.84, 0.07, glassMask);
    s.coat = mix(0.0, 0.85, glassMask);
    s.emissive = roomCol * glassMask * 0.55;
    s.worldNormal = kitSlopeNormal(f, kitNoiseSlope(uv, f.dux, f.duy, 4.0, 0.30) * (1.0 - glassMask));
  }

  kitApplyWet(s.albedo, s.rough, 0.35 * (1.0 - s.coat), 0.25);
  return s;
}
`;

// ---- Material builders

function buildSharedUniforms(noiseTex, { night = false, dusk = false, wet = 0 } = {}) {
  return {
    uKitNoise: { value: noiseTex },
    uKitTime: { value: 0 },
    uKitNight: { value: night ? 1 : 0 },
    uKitDusk: { value: dusk ? 1 : 0 },
    uKitWet: { value: wet },
    uDefTintA: { value: new THREE.Vector4(0.76, 0.14, 0.14, 0.37) },
    uDefTintB: { value: new THREE.Vector4(0.90, 0.86, 0.80, 0.0) },
  };
}

const GLSL_SOLID_EVAL_LOW = /* glsl */ `
struct KitSurf {
  vec3 albedo;
  float rough;
  float metal;
  float coat;
  float coatRough;
  float ao;
  vec3 emissive;
  vec3 worldNormal;
};

KitSurf evalSolidSurfaceLow(vec3 wPos, vec3 wNrm, vec3 lPos, vec2 uv, vec4 colA, vec4 matB, vec4 instA, vec4 instB) {
  KitSurf s;
  s.albedo = kitResolveBaseColor(colA.rgb, instA.rgb, instB.rgb);
  s.rough = 0.55;
  s.metal = 0.0;
  s.coat = 0.0;
  s.coatRough = 0.1;
  s.ao = clamp(colA.a, 0.08, 1.0);
  s.emissive = vec3(0.0);
  s.worldNormal = wNrm;

  int id = int(matB.x + 0.5);
  float p0 = matB.y / 255.0;
  float n0 = kitNoise(wPos.xz * 0.14 + vec2(wPos.y * 0.19)).r - 0.5;
  float up = wNrm.y;

  if (id == 11) {
    float gain = kitChannelGain(int(matB.z + 0.5));
    float rad = kitDecodeRad(matB.y) * gain;
    s.rough = 0.22;
    s.ao = 1.0;
    s.emissive = s.albedo * rad;
    s.albedo = mix(s.albedo * 0.22, s.albedo, clamp(gain, 0.15, 1.0));
  } else if (id == 12) {
    int ch = int(matB.z + 0.5);
    float gain = kitChannelGain(ch);
    float rad = kitDecodeRad(matB.y) * gain;
    s.rough = 0.16;
    s.ao = 1.0;
    if (ch == 1) {
      vec3 lampTint = vec3(1.0, 0.94, 0.84);
      float camDist = length(cameraPosition - wPos);
      float distSoft = 1.0 - 0.36 * smoothstep(85.0, 320.0, camDist);
      s.emissive = s.albedo * lampTint * rad * 0.45 * distSoft;
      s.albedo *= 0.42;
    } else {
      s.emissive = s.albedo * rad;
      s.albedo *= 0.35;
    }
  } else if (id == 2 || id == 3 || id == 4 || id == 8) {
    s.metal = id == 2 ? 0.78 : (id == 8 ? 0.85 : 0.65);
    s.rough = clamp((id == 2 ? 0.34 : 0.42) + n0 * 0.14, 0.18, 0.82);
    s.albedo *= 1.0 + n0 * 0.12;
    kitApplyWet(s.albedo, s.rough, 0.15, up);
  } else if (id == 1 || id == 6 || id == 10) {
    s.rough = clamp(0.78 + n0 * 0.14, 0.55, 0.96);
    s.albedo *= 1.0 + n0 * 0.18;
    kitApplyWet(s.albedo, s.rough, 0.65, up);
  } else if (id == 5 || id == 9) {
    s.rough = clamp(0.68 + n0 * 0.14, 0.42, 0.94);
    s.albedo *= 1.0 + n0 * 0.10;
    kitApplyWet(s.albedo, s.rough, 0.45, up);
  } else if (id == 13) {
    s.rough = 0.80;
    s.albedo *= 1.0 + n0 * 0.10;
    if (matB.z > 4.5) {
      // Seated profiles in the existing low-tier strips. No alpha test or
      // extra texture. Return to the row average below a few pixels per seat.
      vec2 pick = kitHash22(vec2(floor(uv.x), floor(matB.w + 0.5)));
      float fw = max(0.01, fwidth(uv.x) + fwidth(uv.y));
      float x = abs(fract(uv.x) - 0.45 - 0.10 * pick.x);
      float y = uv.y + 0.10 * pick.y;
      float head = 1.0 - kitAastep(0.16, length(vec2(x, y - 0.87)), fw);
      float torso = 1.0 - kitAastep(0.35, length(vec2(x, max(0.0, y - 0.38))), fw);
      vec3 shirt = s.albedo * (0.35 + 2.3 * pick.y);
      shirt = mix(shirt, vec3(0.53, 0.024, 0.018), step(0.88, pick.x));
      vec3 seat = vec3(0.032, 0.043, 0.059);
      vec3 face = vec3(0.50, 0.30, 0.20) * (0.24 + 0.85 * pick.x);
      face = mix(face, shirt * 0.54, kitAastep(0.93, y, fw));
      vec3 person = mix(mix(seat, shirt * (1.0 - x), torso), face, head);
      s.albedo = mix(s.albedo, person, 1.0 - smoothstep(0.16, 0.65, fw));
    }
  } else {
    s.rough = clamp(max(0.20, p0) + n0 * 0.10, 0.18, 0.92);
    s.albedo *= 1.0 + n0 * 0.12;
    kitApplyWet(s.albedo, s.rough, 0.35, up);
  }
  return s;
}
`;

const GLSL_FACADE_EVAL_LOW = /* glsl */ `
struct KitFac {
  vec3 albedo;
  float rough;
  float metal;
  float coat;
  float coatRough;
  float ao;
  vec3 emissive;
  vec3 worldNormal;
};

KitFac evalFacadeSurfaceLow(vec3 wPos, vec3 wNrm, vec2 uv, vec4 colA, vec4 matB, vec4 instA, vec4 instB) {
  KitFac s;
  vec3 wallBase = kitResolveBaseColor(colA.rgb, instA.rgb, instB.rgb);
  s.albedo = wallBase;
  s.rough = 0.52;
  s.metal = 0.0;
  s.coat = 0.0;
  s.coatRough = 0.08;
  s.ao = clamp(colA.a, 0.12, 1.0);
  s.emissive = vec3(0.0);
  s.worldNormal = wNrm;

  int styleByte = int(matB.x + 0.5);
  int kind = styleByte >> 4;
  float storeyH = max(1.2, matB.y * 0.1);
  float bayW = max(0.8, matB.z * 0.1);
  float seed = matB.w + instA.a * 53.0;

  vec2 gridUv = vec2(uv.x / bayW, uv.y / storeyH);
  vec2 cell = floor(gridUv);
  vec2 cf = fract(gridUv);
  float cellFw = length(fwidth(gridUv));
  float nearCell = 1.0 - smoothstep(0.18, 0.55, cellFw);
  float spandrelH = kind == 1 ? 0.12 : (kind == 0 ? 0.18 : 0.24);
  float subMul = (kind == 0 && abs(cf.x - 0.5) < 0.018) ? 1.0 : 0.0;
  float frameMask = (cf.x < 0.05 || cf.x > 0.95 || cf.y < spandrelH || cf.y > 0.94 || subMul > 0.5) ? 1.0 : 0.0;
  float glassMask = 1.0 - frameMask;

  float litChance = kitHash12(cell + vec2(seed * 0.31, 7.1));
  float litOn = mix(0.35, step(kind == 1 ? 0.32 : 0.42, litChance), nearCell);
  float nightMix = max(uKitNight, uKitDusk * 0.72);
  float vertGrad = 0.55 + 0.45 * smoothstep(spandrelH, 0.92, cf.y);
  vec3 lampTint = mix(vec3(0.95, 0.78, 0.56), vec3(0.78, 0.88, 1.00), step(0.68, kitHash12(cell + vec2(3.7, 19.3))));
  vec3 roomEmis = lampTint * litOn * vertGrad * (0.30 + 0.45 * litChance) * (0.02 + 0.62 * nightMix);

  vec3 glassCol = kind == 1 ? vec3(0.05, 0.09, 0.12) : vec3(0.06, 0.085, 0.105);
  vec3 mulCol = mix(vec3(0.10, 0.105, 0.12), wallBase * 0.65, kind >= 2 ? 0.85 : 0.35);
  s.albedo = mix(glassCol, mulCol, frameMask);
  s.rough = mix(0.10, 0.42, frameMask);
  s.metal = mix(0.08, kind < 2 ? 0.65 : 0.18, frameMask);
  s.emissive = roomEmis * glassMask * (kind == 1 ? 0.95 : 0.65);
  return s;
}
`;

function makeSolidMaterial(shared, { instanced = true, envMapIntensity = 0.95, low = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity,
    side: THREE.FrontSide,
  });
  if (low) {
    mat.customProgramCacheKey = () => (instanced ? 'kit-solid-inst-low-v1' : 'kit-solid-mesh-low-v1');
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      patchVertex(sh, { instanced, allowCrowdSway: true });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          varying vec4 vKitCol;
          varying vec4 vKitMat;
          varying vec4 vInstA;
          varying vec4 vInstB;
          varying vec2 vKitUv;
          varying vec3 vKitWPos;
          varying vec3 vKitWNrm;
          varying vec3 vKitLPos;
          varying vec3 vKitLNrm;
          ${GLSL_LIB}
          ${GLSL_SOLID_EVAL_LOW}
        `)
        .replace('#include <color_fragment>', /* glsl */ `
          #include <color_fragment>
          vec3 kitFaceWNrm = normalize(vKitWNrm) * (gl_FrontFacing ? 1.0 : -1.0);
          KitSurf kitSurf = evalSolidSurfaceLow(vKitWPos, kitFaceWNrm, vKitLPos, vKitUv, vKitCol, vKitMat, vInstA, vInstB);
          diffuseColor.rgb = kitSurf.albedo;
        `)
        .replace('#include <roughnessmap_fragment>', /* glsl */ `
          float roughnessFactor = kitSurf.rough;
        `)
        .replace('#include <metalnessmap_fragment>', /* glsl */ `
          float metalnessFactor = kitSurf.metal;
        `)
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          #include <emissivemap_fragment>
          totalEmissiveRadiance += kitSurf.emissive;
        `)
        .replace('#include <aomap_fragment>', /* glsl */ `
          #include <aomap_fragment>
          reflectedLight.indirectDiffuse *= kitSurf.ao;
        `);
    };
    return mat;
  }
  mat.customProgramCacheKey = () => (instanced ? 'kit-solid-inst-v3' : 'kit-solid-mesh-v3');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    patchVertex(sh, { instanced, allowCrowdSway: true });

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec4 vKitCol;
        varying vec4 vKitMat;
        varying vec4 vInstA;
        varying vec4 vInstB;
        varying vec2 vKitUv;
        varying vec3 vKitWPos;
        varying vec3 vKitWNrm;
        varying vec3 vKitLPos;
        varying vec3 vKitLNrm;
        ${GLSL_LIB}
        ${GLSL_SOLID_EVAL}
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 kitFaceWNrm = normalize(vKitWNrm) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 kitFaceLNrm = normalize(vKitLNrm) * (gl_FrontFacing ? 1.0 : -1.0);
        KitSurf kitSurf = evalSolidSurface(vKitWPos, kitFaceWNrm, vKitLPos, kitFaceLNrm, vKitUv, vKitCol, vKitMat, vInstA, vInstB);
        diffuseColor.rgb = kitSurf.albedo;
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        float roughnessFactor = mix(kitSurf.rough, kitSurf.coatRough, kitSurf.coat * 0.45);
      `)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        float metalnessFactor = kitSurf.metal;
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        normal = normalize(mat3(viewMatrix) * kitSurf.worldNormal);
        // Geometric normal-derivative specular AA floor: curbs glint crawling on thin truss chords and Armco rails
        vec3 kitDNdx = dFdx(normal);
        vec3 kitDNdy = dFdy(normal);
        float kitGeomVar = clamp(max(dot(kitDNdx, kitDNdx), dot(kitDNdy, kitDNdy)) * 0.5, 0.0, 0.18);
        roughnessFactor = sqrt(clamp(roughnessFactor * roughnessFactor + kitGeomVar, 0.0, 1.0));
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += kitSurf.emissive;
      `)
      .replace('#include <aomap_fragment>', /* glsl */ `
        #include <aomap_fragment>
        reflectedLight.indirectDiffuse *= kitSurf.ao;
        float kitDotNV = saturate(dot(geometryNormal, geometryViewDir));
        float kitSpecAO = clamp(pow(kitDotNV + kitSurf.ao, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + kitSurf.ao, 0.0, 1.0);
        reflectedLight.indirectSpecular *= kitSpecAO;
      `);
  };
  return mat;
}

function makeFacadeMaterial(shared, { instanced = true, envMapIntensity = 1.15, low = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity,
    side: THREE.FrontSide,
  });
  if (low) {
    mat.customProgramCacheKey = () => (instanced ? 'kit-facade-inst-low-v1' : 'kit-facade-mesh-low-v1');
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      patchVertex(sh, { instanced, allowCrowdSway: false });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          varying vec4 vKitCol;
          varying vec4 vKitMat;
          varying vec4 vInstA;
          varying vec4 vInstB;
          varying vec2 vKitUv;
          varying vec3 vKitWPos;
          varying vec3 vKitWNrm;
          varying vec3 vKitLPos;
          varying vec3 vKitLNrm;
          ${GLSL_LIB}
          ${GLSL_FACADE_EVAL_LOW}
        `)
        .replace('#include <color_fragment>', /* glsl */ `
          #include <color_fragment>
          vec3 kitFaceWNrm = normalize(vKitWNrm) * (gl_FrontFacing ? 1.0 : -1.0);
          KitFac kitFac = evalFacadeSurfaceLow(vKitWPos, kitFaceWNrm, vKitUv, vKitCol, vKitMat, vInstA, vInstB);
          diffuseColor.rgb = kitFac.albedo;
        `)
        .replace('#include <roughnessmap_fragment>', /* glsl */ `
          float roughnessFactor = kitFac.rough;
        `)
        .replace('#include <metalnessmap_fragment>', /* glsl */ `
          float metalnessFactor = kitFac.metal;
        `)
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          #include <emissivemap_fragment>
          totalEmissiveRadiance += kitFac.emissive;
        `)
        .replace('#include <aomap_fragment>', /* glsl */ `
          #include <aomap_fragment>
          reflectedLight.indirectDiffuse *= kitFac.ao;
        `);
    };
    return mat;
  }
  mat.customProgramCacheKey = () => (instanced ? 'kit-facade-inst-v2' : 'kit-facade-mesh-v2');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    patchVertex(sh, { instanced, allowCrowdSway: false });

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec4 vKitCol;
        varying vec4 vKitMat;
        varying vec4 vInstA;
        varying vec4 vInstB;
        varying vec2 vKitUv;
        varying vec3 vKitWPos;
        varying vec3 vKitWNrm;
        varying vec3 vKitLPos;
        varying vec3 vKitLNrm;
        ${GLSL_LIB}
        ${GLSL_FACADE_EVAL}
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 kitFaceWNrm = normalize(vKitWNrm) * (gl_FrontFacing ? 1.0 : -1.0);
        KitFac kitFac = evalFacadeSurface(vKitWPos, kitFaceWNrm, vKitUv, vKitCol, vKitMat, vInstA, vInstB);
        diffuseColor.rgb = kitFac.albedo;
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        float roughnessFactor = mix(kitFac.rough, kitFac.coatRough, kitFac.coat * 0.5);
      `)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        float metalnessFactor = kitFac.metal;
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        normal = normalize(mat3(viewMatrix) * kitFac.worldNormal);
      `)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += kitFac.emissive;
      `)
      .replace('#include <aomap_fragment>', /* glsl */ `
        #include <aomap_fragment>
        reflectedLight.indirectDiffuse *= kitFac.ao;
      `);
  };
  return mat;
}

function makeGlassMaterial(shared, { instanced = true, envMapIntensity = 1.35, low = false } = {}) {
  const mat = low
    ? new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.08,
        metalness: 0.06,
        transparent: true,
        depthWrite: false,
        opacity: 1.0,
        envMapIntensity,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.06,
        metalness: 0.05,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        transparent: true,
        depthWrite: false,
        opacity: 1.0,
        envMapIntensity,
        side: THREE.DoubleSide,
      });
  mat.customProgramCacheKey = () => (low ? (instanced ? 'kit-glass-inst-low-v1' : 'kit-glass-mesh-low-v1') : (instanced ? 'kit-glass-inst-v1' : 'kit-glass-mesh-v1'));
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    patchVertex(sh, { instanced, allowCrowdSway: false });

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec4 vKitCol;
        varying vec4 vKitMat;
        varying vec4 vInstA;
        varying vec4 vInstB;
        varying vec2 vKitUv;
        varying vec3 vKitWPos;
        varying vec3 vKitWNrm;
        varying vec3 vKitLPos;
        varying vec3 vKitLNrm;
        ${GLSL_LIB}
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec3 kitGlassN = normalize(vKitWNrm) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 kitGlassV = normalize(cameraPosition - vKitWPos);
        float kitF = pow(1.0 - clamp(dot(kitGlassN, kitGlassV), 0.0, 1.0), 4.0);
        float kitOp = clamp(vKitMat.z / 255.0 + kitF * 0.52, 0.14, 0.88);
        diffuseColor.rgb = kitSrgbToLin(vKitCol.rgb) * 0.35;
        diffuseColor.a = kitOp;
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        float roughnessFactor = clamp(0.04 + (vKitMat.y / 255.0) * 0.14, 0.04, 0.22);
      `);
  };
  return mat;
}

// ---- FENCE analytic woven galvanized chain-link & wire-rope cutout shader (zero textures, zero moire)

const GLSL_FENCE_MASK = /* glsl */ `
vec4 kitEvalFencePattern(vec2 uv, float pitchM, float cableSpacingM) {
  float p0 = max(pitchM, 0.035);
  vec2 q = uv / p0;
  float d1 = q.x + q.y;
  float d2 = q.x - q.y;
  float fw = max(max(fwidth(d1), fwidth(d2)), 1e-4);

  // Octave cascade with smooth Nyquist average-density blend so mid/far catch fences stay
  // shimmer-free without 1-bit pixel crawling or popping.
  float octF = clamp(log2(max(fw * 2.35, 1.0)), 0.0, 2.0);
  float oct0 = floor(octF);
  float octFrac = fract(octF);
  float sc0 = exp2(-oct0);
  float sc1 = sc0 * 0.5;

  float hw0 = mix(0.092, 0.142, oct0 * 0.5);
  float hw1 = mix(0.092, 0.142, min(2.0, oct0 + 1.0) * 0.5);

  float a1 = abs(fract(d1 * sc0) - 0.5);
  float a2 = abs(fract(d2 * sc0) - 0.5);
  float fw0 = max(fw * sc0, 1e-4);
  float w1_0 = 1.0 - smoothstep(hw0 - fw0 * 0.65, hw0 + fw0 * 0.65, a1);
  float w2_0 = 1.0 - smoothstep(hw0 - fw0 * 0.65, hw0 + fw0 * 0.65, a2);
  float m0 = max(w1_0, w2_0);

  float b1 = abs(fract(d1 * sc1) - 0.5);
  float b2 = abs(fract(d2 * sc1) - 0.5);
  float fw1 = max(fw * sc1, 1e-4);
  float w1_1 = 1.0 - smoothstep(hw1 - fw1 * 0.65, hw1 + fw1 * 0.65, b1);
  float w2_1 = 1.0 - smoothstep(hw1 - fw1 * 0.65, hw1 + fw1 * 0.65, b2);
  float m1 = max(w1_1, w2_1);

  float wireMask = mix(m0, m1, smoothstep(0.15, 0.85, octFrac));
  float nyquistFade = smoothstep(0.25, 1.25, fw);
  // Physical 3.5 mm wire on 50 mm diamond pitch settles near ~8-10% visual coverage beyond Nyquist;
  // keeping average density low avoids a bright frosted-glass veil washing out dark foliage behind the fence.
  wireMask = mix(wireMask, 0.085, nyquistFade);

  float cSp = max(cableSpacingM, 0.30);
  float cy = uv.y / cSp;
  float cFw = max(fwidth(cy), 1e-4);
  float cDist = abs(fract(cy + 0.5) - 0.5);
  float cHw = max(0.015 / cSp, cFw * 0.55);
  float cableMask = (1.0 - smoothstep(cHw * 0.45, cHw * 1.15, cDist)) * (1.0 - smoothstep(0.35, 0.85, cFw));

  float crossKnuckle = w1_0 * w2_0;
  float parity = mod(floor(d1 * sc0) + floor(d2 * sc0), 2.0);
  float shade = 0.86 + 0.18 * (1.0 - min(a1, a2) / max(hw0, 0.05)) - crossKnuckle * (0.12 - 0.10 * parity);
  shade = mix(shade, 0.72, nyquistFade);
  shade = mix(shade, 1.06, cableMask);

  return vec4(max(wireMask, cableMask), clamp(shade, 0.55, 1.15), cableMask, fw);
}
`;

function makeFenceMaterial(shared, { instanced = true, envMapIntensity = 0.48, low = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.62,
    transparent: true,
    depthWrite: false,
    envMapIntensity,
    side: THREE.DoubleSide,
  });
  mat.userData.sightSolid = true;
  if (low) {
    mat.customProgramCacheKey = () => (instanced ? 'kit-fence-inst-low-v1' : 'kit-fence-mesh-low-v1');
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      patchVertex(sh, { instanced, allowCrowdSway: false });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */ `
          #include <common>
          varying vec4 vKitCol;
          varying vec4 vKitMat;
          varying vec4 vInstA;
          varying vec4 vInstB;
          varying vec2 vKitUv;
          varying vec3 vKitWPos;
          varying vec3 vKitWNrm;
          varying vec3 vKitLPos;
          varying vec3 vKitLNrm;
          ${GLSL_LIB}
          ${GLSL_FENCE_MASK}
        `)
        .replace('#include <color_fragment>', /* glsl */ `
          #include <color_fragment>
          float kitFencePitch = max(vKitMat.y, 24.0) * 0.001;
          float kitFenceCable = max(vKitMat.z, 25.0) * 0.01;
          vec4 kitFenceRes = kitEvalFencePattern(vKitUv, kitFencePitch, kitFenceCable);
          float kitFenceCamDist = length(cameraPosition - vKitWPos);
          float kitFenceDistFade = 1.0 - 0.78 * smoothstep(45.0, 150.0, kitFenceCamDist);
          float kitCableFade = 1.0 - 0.55 * smoothstep(65.0, 180.0, kitFenceCamDist);
          float kitFenceAlpha = clamp(max(kitFenceRes.x * kitFenceDistFade * mix(1.0, 0.70, uKitNight), kitFenceRes.z * kitCableFade * mix(1.0, 0.84, uKitNight)), 0.0, 1.0);
          if (kitFenceAlpha < 0.02) discard;
          float kitFenceAa = smoothstep(0.15, 0.85, kitFenceRes.w);
          vec3 kitLinCol = kitSrgbToLin(vKitCol.rgb);
          float kitAaDarken = mix(0.68, 0.24, kitFenceAa) * mix(1.0, 0.25, uKitNight);
          float kitCableDarken = 0.72 * mix(1.0, 0.36, uKitNight);
          diffuseColor.rgb = mix(kitLinCol * kitAaDarken * kitFenceRes.y, kitLinCol * kitCableDarken * kitFenceRes.y, kitFenceRes.z);
          diffuseColor.a = kitFenceAlpha;
        `)
        .replace('#include <roughnessmap_fragment>', /* glsl */ `
          float roughnessFactor = mix(0.50, 0.90, max(kitFenceAa, uKitNight));
        `)
        .replace('#include <metalnessmap_fragment>', /* glsl */ `
          float metalnessFactor = mix(0.55, 0.08, max(kitFenceAa, uKitNight));
        `);
    };
    return mat;
  }
  mat.customProgramCacheKey = () => (instanced ? 'kit-fence-inst-v4' : 'kit-fence-mesh-v4');
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    patchVertex(sh, { instanced, allowCrowdSway: false });

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec4 vKitCol;
        varying vec4 vKitMat;
        varying vec4 vInstA;
        varying vec4 vInstB;
        varying vec2 vKitUv;
        varying vec3 vKitWPos;
        varying vec3 vKitWNrm;
        varying vec3 vKitLPos;
        varying vec3 vKitLNrm;
        ${GLSL_LIB}
        ${GLSL_FENCE_MASK}
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        float kitFencePitch = max(vKitMat.y, 24.0) * 0.001;
        float kitFenceCable = max(vKitMat.z, 25.0) * 0.01;
        vec4 kitFenceRes = kitEvalFencePattern(vKitUv, kitFencePitch, kitFenceCable);
        float kitFenceCamDist = length(cameraPosition - vKitWPos);
        // Fade distant unresolved diamond mesh smoothly while keeping tension cables legible longer
        float kitFenceDistFade = 1.0 - 0.78 * smoothstep(45.0, 150.0, kitFenceCamDist);
        float kitCableFade = 1.0 - 0.55 * smoothstep(65.0, 180.0, kitFenceCamDist);
        // At night gently thin mesh coverage so trackside storefronts and palms read clearly face-on
        float kitNightMesh = mix(1.0, 0.70, uKitNight);
        float kitNightCable = mix(1.0, 0.84, uKitNight);
        float kitFenceAlpha = clamp(max(kitFenceRes.x * kitFenceDistFade * kitNightMesh, kitFenceRes.z * kitCableFade * kitNightCable), 0.0, 1.0);
        if (kitFenceAlpha < 0.01) discard;
        float kitFenceAa = smoothstep(0.15, 0.85, kitFenceRes.w);
        float kitSpangle = kitNoise(vKitWPos.xz * 2.2 + vec2(vKitWPos.y * 1.7)).a * (1.0 - kitFenceAa);
        // Attenuate wire brightness into weathered charcoal-galvanized steel as AA/Nyquist engages;
        // darken further at night so bright floodlights do not produce cool-grey glare on face-on wire.
        float kitAaDarken = mix(0.68, 0.24, kitFenceAa) * mix(1.0, 0.25, uKitNight);
        float kitCableDarken = 0.72 * mix(1.0, 0.36, uKitNight);
        vec3 kitLinCol = kitSrgbToLin(vKitCol.rgb);
        vec3 kitWireBase = kitLinCol * kitAaDarken * (0.86 + 0.22 * kitSpangle) * kitFenceRes.y;
        diffuseColor.rgb = mix(kitWireBase, kitLinCol * kitCableDarken * kitFenceRes.y, kitFenceRes.z);
        diffuseColor.a = kitFenceAlpha;
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        float roughnessFactor = mix(mix(0.42, 0.30, kitFenceRes.z), 0.92, kitFenceAa);
        roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.82), uKitNight);
      `)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        float metalnessFactor = mix(mix(0.62, 0.80, kitFenceRes.z), 0.06, kitFenceAa);
        metalnessFactor = mix(metalnessFactor, 0.08, uKitNight);
      `)
      .replace('#include <normal_fragment_begin>', /* glsl */ `
        #include <normal_fragment_begin>
        // Catch overhead sky/sun specular only on resolved close-up daytime wire strands, not on AA/night veil
        vec3 kitFenceUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        normal = normalize(mix(normal, kitFenceUp, 0.26 * (1.0 - kitFenceAa * 0.85) * (1.0 - uKitNight * 0.85)));
      `);
  };
  return mat;
}

function makeFenceDepthMaterial() {
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'kit-fence-depth-v2';
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        attribute vec4 aMat;
        varying vec2 vFenceUv;
        varying vec2 vFenceParams;
      `)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vFenceUv = uv;
        vFenceParams = vec2(max(aMat.y, 24.0) * 0.001, max(aMat.z, 25.0) * 0.01);
      `);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec2 vFenceUv;
        varying vec2 vFenceParams;
        ${GLSL_FENCE_MASK}
      `)
      .replace('#include <clipping_planes_fragment>', /* glsl */ `
        #include <clipping_planes_fragment>
        if (kitEvalFencePattern(vFenceUv, vFenceParams.x, vFenceParams.y).x < 0.38) discard;
      `);
  };
  return mat;
}

export function createKitMaterials({ instanced = true, night = false, dusk = false, wet = 0, aniso = 4, quality = 'high' } = {}) {
  const low = quality === 'low';
  const noiseTex = createNoiseTexture(aniso);
  const uniforms = buildSharedUniforms(noiseTex, { night, dusk, wet });
  const envScale = night ? 0.72 : dusk ? 0.92 : 1.0;

  const byFamily = [
    makeSolidMaterial(uniforms, { instanced, envMapIntensity: 0.95 * envScale, low }),
    makeFacadeMaterial(uniforms, { instanced, envMapIntensity: 1.20 * envScale, low }),
    makeGlassMaterial(uniforms, { instanced, envMapIntensity: 1.40 * envScale, low }),
    makeFenceMaterial(uniforms, { instanced, envMapIntensity: 0.48 * envScale, low }),
  ];
  const fenceDepth = makeFenceDepthMaterial();
  const depthByFamily = [null, null, null, fenceDepth];

  return {
    uniforms,
    noiseTex,
    byFamily,
    depthByFamily,
    get(family) { return byFamily[family] || byFamily[FAM.SOLID]; },
    getDepth(family) { return depthByFamily[family] || null; },
    setTime(t) { uniforms.uKitTime.value = t; },
    setEnv({ night: n, dusk: d, wet: w } = {}) {
      if (n !== undefined) uniforms.uKitNight.value = typeof n === 'number' ? Math.max(0, Math.min(1, n)) : (n ? 1 : 0);
      if (d !== undefined) uniforms.uKitDusk.value = typeof d === 'number' ? Math.max(0, Math.min(1, d)) : (d ? 1 : 0);
      if (w !== undefined) uniforms.uKitWet.value = Math.max(0, Math.min(1, w));
    },
    setDefaultTint(aRgb, bRgb, seed = 0.37, extra = 0) {
      if (aRgb) uniforms.uDefTintA.value.set(aRgb[0], aRgb[1], aRgb[2], seed);
      if (bRgb) uniforms.uDefTintB.value.set(bRgb[0], bRgb[1], bRgb[2], extra);
    },
    setAniso(a) {
      noiseTex.anisotropy = Math.max(1, a | 0);
      noiseTex.needsUpdate = true;
    },
    dispose() {
      for (const m of byFamily) m.dispose();
      fenceDepth.dispose();
      noiseTex.dispose();
    },
  };
}
