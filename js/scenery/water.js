// Procedural waterfront system: depth-mapped optical water shader (two-scale anti-aliased wave normals,
// Fresnel sky/cloud reflection, dual-lobe GGX sun glitter, dusk/night harbour light reflections,
// depth-based Beer-Lambert colour and animated surf/quay foam), marching-squares shoreline/quay edges,
// and sculpted procedural watercraft + marina pontoons. 100% procedural, zero external assets.
import * as THREE from 'three';
import { addWatercraft, clearBerth, fitsWater } from './watercraft.js';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const s01 = t => { t = clamp01(t); return t * t * (3 - 2 * t); };

// Per-circuit optical & coastal profile tailored to each real waterfront venue.
function waterProfile(scn) {
  const id = scn.id || '';
  const night = !!scn.night, dusk = !!scn.dusk;
  const base = {
    deep: [0.012, 0.042, 0.088],
    shallow: [0.036, 0.115, 0.135],
    absorb: 3.8,
    waveAmp: 0.42,
    waveScale: 1.0,
    windDir: [0.78, 0.62],
    foamAmt: 0.18,
    surfAmt: 0.04,
    quayAO: 0.34,
    sunGlitter: 1.10,
    nightGlow: night ? 0.85 : dusk ? 0.45 : 0.0,
    nightPalA: [1.0, 0.74, 0.38],
    nightPalB: [0.24, 0.76, 0.96],
    edgeStyle: scn.quay ? 'quay' : 'natural',
    edgeColor: [0.68, 0.66, 0.61],
    copingColor: [0.80, 0.78, 0.73],
    fleet: 'none',
  };

  // --- Inland lakes, rivers, canals & ponds: dark, low-saturation water with subtle soft edges ---
  if (id === 'albert-park') {
    return {
      ...base,
      deep: [0.013, 0.034, 0.028],         // dark Melbourne grey-green lake water
      shallow: [0.036, 0.062, 0.046],      // muted olive-grey shallows
      absorb: 3.8,
      waveAmp: 0.36,
      waveScale: 1.30,
      windDir: [0.65, -0.76],
      foamAmt: 0.12,                       // thin, soft organic waterline edge
      surfAmt: 0.0,
      quayAO: 0.24,
      sunGlitter: 1.05,
      edgeStyle: 'lake',
      edgeColor: [0.34, 0.36, 0.38],       // Melbourne bluestone embankment
      copingColor: [0.64, 0.62, 0.56],
      fleet: 'lake',
    };
  }
  if (id === 'montreal') {
    return {
      ...base,
      deep: [0.012, 0.036, 0.052],         // deep St Lawrence river slate-green/blue
      shallow: [0.036, 0.074, 0.082],      // muted river shallows
      absorb: 3.8,
      waveAmp: 0.46,
      waveScale: 1.18,
      windDir: [0.22, 0.97],               // St Lawrence current flow
      foamAmt: 0.18,
      surfAmt: 0.03,
      quayAO: 0.32,
      sunGlitter: 1.15,
      edgeStyle: 'quay',
      edgeColor: [0.52, 0.52, 0.50],       // St Lawrence limestone riprap / quay
      copingColor: [0.68, 0.67, 0.64],
      fleet: 'river',
    };
  }
  if (id === 'shanghai') {
    return {
      ...base,
      deep: [0.014, 0.036, 0.032],         // dark Jiading marshland & Jade Basin water
      shallow: [0.038, 0.068, 0.054],
      absorb: 3.8,
      waveAmp: 0.30,
      waveScale: 1.35,
      windDir: [0.72, -0.69],
      foamAmt: 0.10,
      surfAmt: 0.0,
      quayAO: 0.26,
      sunGlitter: 1.00,
      edgeStyle: 'lake',
      edgeColor: [0.46, 0.47, 0.48],       // dark Jiading granite embankment
      copingColor: [0.68, 0.69, 0.68],
      fleet: 'none',
    };
  }
  if (id === 'miami') {
    return {
      ...base,
      deep: [0.012, 0.042, 0.062],         // South Florida canal & stadium marina basins
      shallow: [0.034, 0.092, 0.102],
      absorb: 3.9,
      waveAmp: 0.32,
      waveScale: 1.32,
      windDir: [0.85, 0.52],
      foamAmt: 0.12,
      surfAmt: 0.0,
      quayAO: 0.26,
      sunGlitter: 1.15,
      edgeStyle: 'lake',
      edgeColor: [0.64, 0.62, 0.57],       // South Florida limestone seawall
      copingColor: [0.78, 0.76, 0.71],
      fleet: 'none',
    };
  }
  if (id === 'interlagos') {
    return {
      ...base,
      deep: [0.013, 0.032, 0.026],         // dark highland bowl lake (Descida do Lago)
      shallow: [0.036, 0.060, 0.044],
      absorb: 3.8,
      waveAmp: 0.32,
      waveScale: 1.30,
      windDir: [-0.60, 0.80],
      foamAmt: 0.08,
      surfAmt: 0.0,
      quayAO: 0.20,
      sunGlitter: 1.00,
      edgeStyle: 'natural',
      fleet: 'none',
    };
  }
  if (id === 'sepang') {
    return {
      ...base,
      deep: [0.014, 0.035, 0.026],         // tropical lowland drainage ponds
      shallow: [0.038, 0.064, 0.044],
      absorb: 3.9,
      waveAmp: 0.28,
      waveScale: 1.35,
      windDir: [0.55, 0.83],
      foamAmt: 0.08,
      surfAmt: 0.0,
      quayAO: 0.20,
      sunGlitter: 0.95,
      edgeStyle: 'natural',
      fleet: 'none',
    };
  }

  // --- North Sea: cold desaturated steel blue-grey with lively rolling surf ---
  if (id === 'zandvoort') {
    return {
      ...base,
      deep: [0.014, 0.044, 0.064],
      shallow: [0.044, 0.086, 0.082],
      absorb: 3.4,
      waveAmp: 0.82,                       // lively North Sea swell
      waveScale: 0.92,
      windDir: [0.94, 0.34],               // onshore westerly wind
      foamAmt: 0.56,
      surfAmt: 0.72,                       // organic rolling North Sea surf
      quayAO: 0.05,
      sunGlitter: 1.15,
      edgeStyle: 'beach',
      fleet: 'offshore',
    };
  }

  // --- Mediterranean, Persian Gulf, Red Sea, Caspian & Singapore Strait: deeper blue, turquoise only in true shallows ---
  if (id === 'yas-marina') {
    return {
      ...base,
      deep: [0.009, 0.058, 0.165],         // rich Persian Gulf twilight sapphire
      shallow: [0.024, 0.195, 0.255],      // crisp Gulf turquoise along shallow quay ledges
      absorb: 4.0,
      waveAmp: 0.54,
      waveScale: 1.15,
      windDir: [0.55, 0.84],
      foamAmt: 0.18,
      surfAmt: 0.04,
      quayAO: 0.34,
      sunGlitter: 2.05,                    // warm sunset glitter over Yas Bay & marina
      nightGlow: 1.60,                     // W Hotel cyan + warm gold marina quay shimmer
      nightPalA: [1.0, 0.76, 0.34],
      nightPalB: [0.14, 0.90, 1.0],
      edgeStyle: 'marina',
      edgeColor: [0.76, 0.72, 0.64],       // warm Abu Dhabi travertine quay
      copingColor: [0.88, 0.85, 0.78],
      fleet: 'marina',
    };
  }
  if (id === 'monaco') {
    return {
      ...base,
      deep: [0.006, 0.036, 0.118],         // deep Mediterranean sapphire-cobalt
      shallow: [0.022, 0.138, 0.188],      // Riviera turquoise only in true shallows
      absorb: 4.3,
      waveAmp: 0.50,
      waveScale: 1.10,
      windDir: [-0.62, -0.78],
      foamAmt: 0.20,
      surfAmt: 0.06,
      quayAO: 0.38,
      sunGlitter: 1.40,
      edgeStyle: 'quay-trim',
      edgeColor: [0.72, 0.69, 0.62],
      copingColor: [0.84, 0.81, 0.75],
      fleet: 'none',                       // places/monaco.js places Port Hercule yachts
    };
  }
  if (id === 'baku') {
    return {
      ...base,
      deep: [0.009, 0.042, 0.092],         // deep Caspian Sea blue
      shallow: [0.028, 0.125, 0.155],
      absorb: 4.0,
      waveAmp: 0.60,
      waveScale: 1.00,
      windDir: [-0.45, -0.89],
      foamAmt: 0.22,
      surfAmt: 0.10,
      quayAO: 0.30,
      sunGlitter: 1.45,
      edgeStyle: 'quay-trim',
      edgeColor: [0.74, 0.68, 0.58],
      copingColor: [0.85, 0.81, 0.73],
      fleet: 'none',
    };
  }
  if (id === 'jeddah') {
    return {
      ...base,
      deep: [0.007, 0.026, 0.072],         // deep nocturnal Red Sea cobalt
      shallow: [0.018, 0.095, 0.140],      // subtle shallow Red Sea teal
      absorb: 4.0,
      waveAmp: 0.52,
      waveScale: 1.08,
      windDir: [0.86, 0.51],
      foamAmt: 0.22,
      surfAmt: 0.10,
      quayAO: 0.30,
      sunGlitter: 0.24,
      nightGlow: 1.18,                     // corniche floodlights + resort shimmer near shore
      nightPalA: [1.0, 0.78, 0.42],
      nightPalB: [0.22, 0.84, 0.98],
      edgeStyle: 'quay-trim',
      edgeColor: [0.68, 0.65, 0.58],
      copingColor: [0.80, 0.77, 0.70],
      fleet: 'none',
    };
  }
  if (id === 'marina-bay') {
    return {
      ...base,
      deep: [0.008, 0.028, 0.068],         // deep nocturnal Singapore Strait harbour
      shallow: [0.018, 0.075, 0.105],
      absorb: 4.2,
      waveAmp: 0.42,
      waveScale: 1.22,
      windDir: [-0.52, -0.85],
      foamAmt: 0.16,
      surfAmt: 0.04,
      quayAO: 0.34,
      sunGlitter: 0.22,
      nightGlow: 1.30,                     // Singapore skyline & MBS colour shimmer near shore
      nightPalA: [1.0, 0.76, 0.36],
      nightPalB: [0.32, 0.78, 1.0],
      edgeStyle: 'quay-trim',
      edgeColor: [0.64, 0.64, 0.66],
      copingColor: [0.76, 0.76, 0.78],
      fleet: 'none',
    };
  }
  return base;
}

// ------------------------------------------------------------------ shared periodic wave texture (cached per tier)
let _waveTexHigh = null, _waveTexLow = null;

function getWaveTexture(low) {
  if (low && _waveTexLow) return _waveTexLow;
  if (!low && _waveTexHigh) return _waveTexHigh;

  const N = low ? 256 : 512;
  const data = new Uint8Array(N * N * 4);
  const TAU = Math.PI * 2;
  // 18 periodic integer-frequency wave harmonics across 3 scales -> 100% seamless tiling, zero grid pattern
  const waves = [
    [1, 0, 0.22, 0.4], [0, 1, 0.19, 1.9], [1, 1, 0.17, 3.2], [-1, 2, 0.15, 0.7], [2, -1, 0.14, 4.8],
    [2, 2, 0.12, 2.1], [-3, 1, 0.11, 5.4], [1, -3, 0.10, 1.3], [3, 2, 0.085, 3.9], [-2, 4, 0.08, 0.2],
    [4, -2, 0.072, 2.7], [5, 1, 0.062, 4.4], [-4, -3, 0.058, 1.1], [3, -5, 0.050, 5.7], [-6, 2, 0.044, 3.0],
    [5, 5, 0.036, 0.8], [-7, -3, 0.030, 2.3], [6, -6, 0.026, 4.1],
  ];
  // Periodic cellular/fbm foam noise harmonics (higher frequencies for frothy organic surf lace)
  const foams = [
    [3, 2, 0.28, 1.2], [-2, 4, 0.24, 3.7], [5, -3, 0.20, 0.4], [-6, -4, 0.18, 2.9],
    [7, 5, 0.14, 5.1], [-8, 3, 0.12, 1.8], [4, -9, 0.10, 4.2], [-10, -6, 0.08, 0.9],
    [11, -7, 0.065, 3.3], [-9, 11, 0.055, 2.1],
  ];

  let idx = 0;
  for (let iy = 0; iy < N; iy++) {
    const v = (iy / N) * TAU;
    for (let ix = 0; ix < N; ix++) {
      const u = (ix / N) * TAU;
      let h = 0, dhx = 0, dhz = 0;
      for (let k = 0; k < waves.length; k++) {
        const w = waves[k], kx = w[0], kz = w[1], a = w[2], ph = w[3];
        const arg = kx * u + kz * v + ph;
        const s = Math.sin(arg), c = Math.cos(arg);
        // Slightly sharpened trochoidal crests
        h += a * (s + 0.18 * (s * s - 0.5));
        const d = a * c * (1 + 0.36 * s);
        dhx += d * kx;
        dhz += d * kz;
      }
      let fm = 0;
      for (let k = 0; k < foams.length; k++) {
        const f = foams[k];
        const arg = f[0] * u + f[1] * v + f[3];
        fm += f[2] * (0.5 + 0.5 * Math.sin(arg + 0.55 * Math.cos(arg * 0.7 + f[3])));
      }
      const sx = clamp01(dhx * 0.115 + 0.5);
      const sz = clamp01(dhz * 0.115 + 0.5);
      const ht = clamp01(h * 0.42 + 0.5);
      const foam = clamp01((fm - 0.42) * 1.45);
      data[idx++] = Math.round(sx * 255);
      data[idx++] = Math.round(sz * 255);
      data[idx++] = Math.round(ht * 255);
      data[idx++] = Math.round(foam * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = low ? 4 : 8;
  tex.needsUpdate = true;
  if (low) _waveTexLow = tex; else _waveTexHigh = tex;
  return tex;
}

// ------------------------------------------------------------------ build-time depth + shore distance + shore normal map
function buildShoreTexture(terrain, scn, quality) {
  const S = quality === 'low' ? 192 : 384;
  const x0 = terrain.x0, z0 = terrain.z0, spanX = terrain.x1 - x0, spanZ = terrain.z1 - z0;
  const dx = spanX / (S - 1), dz = spanZ / (S - 1);
  const dDiag = Math.hypot(dx, dz);
  const wy = scn.waterY;
  const N = S * S;

  const depthArr = new Float32Array(N);
  const distArr = new Float32Array(N);
  const s = {};
  const INF = 1e6;

  for (let j = 0; j < S; j++) {
    const wz = z0 + j * dz;
    const row = j * S;
    for (let i = 0; i < S; i++) {
      const wx = x0 + i * dx;
      terrain.sample(wx, wz, s);
      const dep = wy - s.y;
      depthArr[row + i] = dep;
      // Seed Euclidean distance transform: 0 on land/waterline, INF in open water
      distArr[row + i] = dep > 0.04 ? INF : 0;
    }
  }

  // Exact 2-pass Chamfer Euclidean Distance Transform (metric metres in world X/Z)
  for (let j = 0; j < S; j++) {
    const row = j * S;
    for (let i = 0; i < S; i++) {
      let v = distArr[row + i];
      if (v === 0) continue;
      if (i > 0) { const c = distArr[row + i - 1] + dx; if (c < v) v = c; }
      if (j > 0) {
        const prev = row - S;
        const c = distArr[prev + i] + dz; if (c < v) v = c;
        if (i > 0) { const c2 = distArr[prev + i - 1] + dDiag; if (c2 < v) v = c2; }
        if (i + 1 < S) { const c3 = distArr[prev + i + 1] + dDiag; if (c3 < v) v = c3; }
      }
      distArr[row + i] = v;
    }
  }
  for (let j = S - 1; j >= 0; j--) {
    const row = j * S;
    for (let i = S - 1; i >= 0; i--) {
      let v = distArr[row + i];
      if (v === 0) continue;
      if (i + 1 < S) { const c = distArr[row + i + 1] + dx; if (c < v) v = c; }
      if (j + 1 < S) {
        const next = row + S;
        const c = distArr[next + i] + dz; if (c < v) v = c;
        if (i + 1 < S) { const c2 = distArr[next + i + 1] + dDiag; if (c2 < v) v = c2; }
        if (i > 0) { const c3 = distArr[next + i - 1] + dDiag; if (c3 < v) v = c3; }
      }
      distArr[row + i] = v;
    }
  }

  // Pack RGBA8: R = depth (0..6m), G = shoreDist (0..80m), B/A = outward shore normal (land -> water)
  const data = new Uint8Array(N * 4);
  let p = 0;
  for (let j = 0; j < S; j++) {
    const jm = j > 0 ? j - 1 : 0, jp = j + 1 < S ? j + 1 : S - 1;
    const row = j * S;
    for (let i = 0; i < S; i++) {
      const im = i > 0 ? i - 1 : 0, ip = i + 1 < S ? i + 1 : S - 1;
      const dep = clamp01(depthArr[row + i] / 6.0);
      const sd = distArr[row + i];
      const sdNorm = clamp01(sd / 80.0);
      // Gradient of shore distance field points from land outward into water
      const gx = (Math.min(distArr[row + ip], 120) - Math.min(distArr[row + im], 120)) / (2 * dx);
      const gz = (Math.min(distArr[jp * S + i], 120) - Math.min(distArr[jm * S + i], 120)) / (2 * dz);
      const gl = Math.hypot(gx, gz);
      const nx = gl > 1e-4 ? gx / gl : 0;
      const nz = gl > 1e-4 ? gz / gl : 1;
      data[p++] = Math.round(dep * 255);
      data[p++] = Math.round(sdNorm * 255);
      data[p++] = Math.round((nx * 0.5 + 0.5) * 255);
      data[p++] = Math.round((nz * 0.5 + 0.5) * 255);
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ graded water mesh (terrain grid + 8.8 km horizon skirt)
function buildWaterGeometry(terrain, wy, low) {
  const x0 = terrain.x0, x1 = terrain.x1, z0 = terrain.z0, z1 = terrain.z1;
  const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
  const seg = low ? 6 : 12;
  const pos = [];
  const idx = [];

  // Inner grid covering [x0..x1] x [z0..z1]
  for (let j = 0; j <= seg; j++) {
    const vz = z0 + (z1 - z0) * (j / seg);
    for (let i = 0; i <= seg; i++) {
      const vx = x0 + (x1 - x0) * (i / seg);
      pos.push(vx, wy, vz);
    }
  }
  const stride = seg + 1;
  for (let j = 0; j < seg; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride + 1, d = a + stride;
      idx.push(a, d, b, b, d, c);
    }
  }

  // Seamless perimeter skirt from terrain box edge out to R = 8800 m (just inside cam.far = 9000 m)
  const R = 8800;
  const ring = [];
  for (let i = 0; i < seg; i++) ring.push(i);
  for (let j = 0; j < seg; j++) ring.push(j * stride + seg);
  for (let i = seg; i > 0; i--) ring.push(seg * stride + i);
  for (let j = seg; j > 0; j--) ring.push(j * stride);

  const outerStart = pos.length / 3;
  for (let k = 0; k < ring.length; k++) {
    const vi = ring[k] * 3;
    const dx = pos[vi] - cx, dz = pos[vi + 2] - cz;
    const len = Math.hypot(dx, dz) || 1;
    pos.push(cx + (dx / len) * R, wy, cz + (dz / len) * R);
  }
  const m = ring.length;
  for (let k = 0; k < m; k++) {
    const kn = (k + 1) % m;
    const i0 = ring[k], i1 = ring[kn], o0 = outerStart + k, o1 = outerStart + kn;
    idx.push(i0, i1, o0, o0, i1, o1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// ------------------------------------------------------------------ optical water GLSL shader (zero dynamic defines -> 0 relinks)
const WATER_VERT = /* glsl */ `
varying vec3 vWorldPos;
varying float vCamDist;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vec4 mv = viewMatrix * wp;
  vCamDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const WATER_FRAG = /* glsl */ `
uniform sampler2D uWaveTex;
uniform sampler2D uShoreMap;
uniform vec4 uShoreBounds;   // x0, z0, 1/(x1-x0), 1/(z1-z0)
uniform float uTime;
uniform float uDetail;       // 1.0 high/med, 0.0 low
uniform float uNight;        // 1.0 night circuits, 0.0 day/dusk
uniform vec3 uDeepColor;
uniform vec3 uShallowColor;
uniform vec4 uOptics;        // absorb, waveAmp, waveScale, sunGlitter
uniform vec4 uCoast;         // foamAmt, surfAmt, quayAO, nightGlow
uniform vec2 uWindDir;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uNightPalA;
uniform vec3 uNightPalB;
uniform vec3 uFogColor;
uniform vec4 uFogParams;     // near, far, density, mode (0 none, 1 linear, 2 exp2)

varying vec3 vWorldPos;
varying float vCamDist;

const float PI = 3.14159265;

float ggxDist(float NoH, float a) {
  float a2 = a * a;
  float d = NoH * NoH * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d + 1e-5);
}

void main() {
  vec2 xz = vWorldPos.xz;
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Sample build-time shore map (clamped smoothly to deep open ocean beyond terrain bounds)
  vec2 suv = (xz - uShoreBounds.xy) * uShoreBounds.zw;
  vec2 edgeD = min(suv, 1.0 - suv);
  float inGrid = smoothstep(-0.02, 0.02, min(edgeD.x, edgeD.y));
  vec4 shore = texture2D(uShoreMap, clamp(suv, vec2(0.002), vec2(0.998)));
  float depth = mix(1.0, shore.r, inGrid);
  float shoreDist = mix(1.0, shore.g, inGrid);
  vec2 shoreN = shore.ba * 2.0 - 1.0;
  float snLen = length(shoreN);
  shoreN = snLen > 0.05 ? shoreN / snLen : uWindDir;

  // Screen-space pixel footprint (metres per pixel) for analytic anti-aliasing -> zero TV/heli shimmer
  float foot = max(length(dFdx(xz)), length(dFdy(xz)));
  foot = clamp(foot, 0.02, 48.0);

  // Two-scale cross-rotated animated wave normals (+ subtle close capillary octave on high/med)
  float wScale = uOptics.z;
  vec2 wDir = uWindDir;
  vec2 wPerp = vec2(-wDir.y, wDir.x);

  // Octave 1: primary swell (~34 m wavelength)
  vec2 p1 = vec2(dot(xz, wDir), dot(xz, wPerp)) * (0.028 * wScale);
  vec4 t1 = texture2D(uWaveTex, p1 + vec2(-uTime * 0.042, uTime * 0.011));
  float aa1 = 1.0 / (1.0 + foot * 0.085);

  // Octave 2: cross wind-ripples rotated 37 deg (~11.5 m wavelength)
  vec2 d2 = vec2(wDir.x * 0.799 - wDir.y * 0.602, wDir.x * 0.602 + wDir.y * 0.799);
  vec2 p2 = vec2(dot(xz, d2), dot(xz, vec2(-d2.y, d2.x))) * (0.084 * wScale);
  vec4 t2 = texture2D(uWaveTex, p2 + vec2(uTime * 0.068, -uTime * 0.036));
  float aa2 = 1.0 / (1.0 + foot * 0.28);

  vec2 slope = (t1.rg * 2.0 - 1.0) * (0.62 * aa1) + (t2.rg * 2.0 - 1.0) * (0.48 * aa2);
  float waveH = t1.b * 0.6 + t2.b * 0.4;
  float foamNoise = t1.a * 0.55 + t2.a * 0.45;

  if (uDetail > 0.5) {
    // Octave 3: fine wind capillary ripples (~4.5 m wavelength), smoothly faded by footprint
    vec2 d3 = vec2(wDir.x * 0.602 + wDir.y * 0.799, -wDir.x * 0.799 + wDir.y * 0.602);
    vec2 p3 = vec2(dot(xz, d3), dot(xz, vec2(-d3.y, d3.x))) * (0.215 * wScale);
    vec4 t3 = texture2D(uWaveTex, p3 + vec2(-uTime * 0.095, -uTime * 0.052));
    float aa3 = 1.0 / (1.0 + foot * 0.72);
    slope += (t3.rg * 2.0 - 1.0) * (0.26 * aa3);
    foamNoise = foamNoise * 0.65 + t3.a * 0.35;
  }

  // Calm ripples slightly inside sheltered shallow water near quays
  float shelter = 0.58 + 0.42 * smoothstep(0.0, 0.22, shoreDist);
  float amp = uOptics.y * shelter;
  // Rotate local wind-frame slope back to world XZ
  vec2 worldSlope = (wDir * slope.x + wPerp * slope.y) * amp;
  vec3 N = normalize(vec3(-worldSlope.x, 1.0, -worldSlope.y));

  // Beer-Lambert depth colour (turquoise/lighter tint confined strictly to true shallows -> deep water offshore)
  float shallowK = exp(-depth * uOptics.x);
  vec3 waterBody = mix(uDeepColor, uShallowColor, shallowK);

  // Subtle sunlit subsurface scattering through thin shallow wave crests only (gated down on night circuits)
  float sunUp = clamp(uSunDir.y * 2.2 + 0.12, 0.0, 1.0) * (1.0 - 0.90 * uNight);
  float backLit = pow(max(dot(V, normalize(vec3(-uSunDir.x, -uSunDir.y * 0.4, -uSunDir.z))), 0.0), 3.0);
  float sss = (0.18 + 0.82 * backLit) * smoothstep(0.55, 0.94, waveH) * sunUp * shallowK * shallowK;
  waterBody += uShallowColor * uSunColor * (sss * 0.12);

  // Physically restrained diffuse volume lighting so overhead heli water reads natural, never neon
  float NoL = max(dot(N, uSunDir), 0.0);
  float troughShade = mix(0.76, 1.14, smoothstep(0.24, 0.86, waveH));
  float nightFloorK = mix(1.0, 0.12, uNight);
  vec3 hemiLit = max(mix(uDeepColor * 0.65, uSkyZenith * 0.60 + uSkyHorizon * 0.25, 0.50), vec3(0.04, 0.06, 0.10) * nightFloorK);
  vec3 diffuse = waterBody * troughShade * (hemiLit * 0.80 + uSunColor * (NoL * 0.64 + 0.08 * sunUp));

  // Quay/seawall ambient occlusion darkening right next to vertical walls
  float quayShadow = 1.0 - uCoast.z * (1.0 - smoothstep(0.0, 0.055, shoreDist));
  diffuse *= quayShadow;

  // Physical Schlick Fresnel (F0 = 0.020 for water) so overhead heli preserves true dark lake/sea albedo
  // while grazing chase views keep rich water body without pale sky washout
  float NoV = max(dot(N, V), 0.025);
  float fresnel = 0.020 + 0.980 * pow(1.0 - NoV, 4.4);
  vec3 R = reflect(-V, N);
  R.y = max(R.y, 0.02);
  float rElev = pow(clamp(R.y + 0.14, 0.0, 1.0), 0.46);
  vec3 richHoriz = mix(uSkyHorizon, max(uSkyZenith * 0.96, vec3(0.04, 0.10, 0.20) * nightFloorK), 0.52);
  vec3 skyRefl = mix(richHoriz, max(uSkyZenith * 0.88, vec3(0.03, 0.06, 0.13) * nightFloorK), rElev);

  // Soft reflected sky clouds & solar horizon aureole so daytime/dusk water reads alive (suppressed at night)
  float sunAlign = max(dot(normalize(vec3(R.x, max(R.y, 0.08), R.z)), uSunDir), 0.0);
  float aureole = pow(sunAlign, 5.5) * (1.0 - rElev * 0.65) * (0.42 + 0.48 * (1.0 - sunUp)) * (1.0 - 0.90 * uNight);
  skyRefl += uSunColor * (aureole * 0.52);
  float cloudWisp = smoothstep(0.48, 0.86, t1.b * 0.7 + t2.b * 0.3) * (1.0 - rElev) * 0.15 * (0.25 + 0.75 * sunUp) * (1.0 - 0.85 * uNight);
  skyRefl = mix(skyRefl, max(richHoriz, uSkyZenith * 1.12), cloudWisp);

  // Dusk-only marina (Yas Marina: nightGlow > 0 & uNight = 0) keeps rich twilight sapphire at grazing angles
  // without washing out into pale dusk-horizon grey; daytime & midnight circuits are completely unchanged.
  float duskMarina = step(0.01, uCoast.w) * (1.0 - uNight);
  skyRefl = mix(skyRefl, skyRefl * vec3(0.42, 0.62, 0.94), 0.68 * duskMarina);

  float reflCap = uNight > 0.5 ? 0.56 : (duskMarina > 0.5 ? 0.34 : (uCoast.w > 1.2 ? 0.68 : 0.48));
  float reflMix = clamp(fresnel * reflCap, 0.025, reflCap);
  vec3 col = mix(diffuse, skyRefl, reflMix);

  // Dual-lobe anti-aliased GGX sun glitter (tight sparkles + broad sunlit water path; restrained at night)
  vec3 H = normalize(V + uSunDir);
  float NoH = max(dot(N, H), 0.0);
  float aCore = sqrt(0.024 * 0.024 + clamp(foot * 0.030, 0.0, 0.24));
  float aBroad = sqrt(0.135 * 0.135 + clamp(foot * 0.055, 0.0, 0.38));
  float specCore = ggxDist(NoH, aCore) * 0.115;
  float specBroad = ggxDist(NoH, aBroad) * 0.21;
  float specVis = smoothstep(-0.04, 0.10, uSunDir.y) * (1.0 - 0.80 * uNight);
  col += uSunColor * (specCore + specBroad) * (0.24 + 0.76 * fresnel) * uOptics.w * specVis;

  // Dusk & night shimmering waterfront / skyline reflection columns near shore (Jeddah, Marina Bay, Yas Marina)
  if (uCoast.w > 0.01) {
    vec2 shoreT = vec2(-shoreN.y, shoreN.x);
    float along = dot(xz, shoreT);
    // Ripple-broken vertical reflection streaks projecting outward from the shoreline
    float rippleShift = (worldSlope.x * shoreT.x + worldSlope.y * shoreT.y) * 22.0;
    float sA = 0.5 + 0.5 * sin((along + rippleShift) * 0.068 + 1.3);
    float sB = 0.5 + 0.5 * sin((along - rippleShift * 1.35) * 0.155 - 2.1);
    float sC = 0.5 + 0.5 * sin((along + rippleShift * 0.65) * 0.029 + 0.4);
    float streakA = pow(sA * 0.62 + sC * 0.38, 2.4);
    float streakB = pow(sB, 3.0) * (0.45 + 0.55 * sC);
    // Ripple glints break the columns horizontally into liquid light ribbons; fade offshore so open sea stays dark
    float glintBreak = smoothstep(0.20, 0.80, waveH + abs(slope.x) * 0.45);
    float shoreDecay = exp(-shoreDist * 2.10) * (0.35 + 0.65 * smoothstep(0.0, 0.035, shoreDist));
    float quayFlood = exp(-shoreDist * 7.5) * 0.36;
    float farHorizonGlow = (1.0 - smoothstep(0.0, 0.42, R.y)) * exp(-shoreDist * 1.45) * 0.06;
    float aaNight = 1.0 / (1.0 + foot * 0.055);
    vec3 nightCol = uNightPalA * (streakA + quayFlood * 0.85) + uNightPalB * (streakB * 0.88 + quayFlood * 0.35);
    float nightGain = mix(0.56, 0.98, duskMarina);
    float nightFres = mix(0.40 + 0.60 * fresnel, 0.22 + 0.78 * fresnel, duskMarina);
    col += nightCol * (shoreDecay * (0.42 + 0.58 * glintBreak) * aaNight + farHorizonGlow)
         * nightFres * uCoast.w * nightGain;
  }

  // Subtle shoreline edge + beach surf rollers (anti-aliased by pixel footprint)
  float foamAA = 1.0 / (1.0 + foot * 0.16);
  // 1) Thin, noise-broken waterline edge (~0.3..1.7 m): whisper on calm lakes, soft lace on coasts
  float lapPulse = 0.5 + 0.5 * sin(uTime * 1.45 - shoreDist * 26.0 + foamNoise * 5.2);
  float lapBand = (1.0 - smoothstep(0.002, 0.018 + 0.006 * lapPulse, shoreDist))
                * smoothstep(0.28, 0.72, foamNoise + 0.18 * (1.0 - smoothstep(0.0, 0.010, shoreDist)));
  // 2) Rolling onshore surf bands (meaningful on Zandvoort beach, gentle at open coasts, 0 on lakes)
  float surfZone = smoothstep(0.010, 0.042, shoreDist) * (1.0 - smoothstep(0.14, 0.42, shoreDist));
  float surfPhase = shoreDist * 34.0 + uTime * 1.35 + (foamNoise - 0.5) * 3.0;
  float surfWave = pow(max(sin(surfPhase), 0.0), 3.4) * smoothstep(0.24, 0.74, foamNoise);
  // 3) Subtle open-sea whitecap flecks on windy venues (Zandvoort)
  float whitecap = smoothstep(0.76, 0.94, waveH * 0.65 + foamNoise * 0.45) * uCoast.y * 0.24 * smoothstep(0.10, 0.38, shoreDist);

  float foamCap = uCoast.y > 0.35 ? 0.78 : 0.42;
  float foam = clamp((lapBand * uCoast.x + surfWave * surfZone * uCoast.y * 1.05 + whitecap) * foamAA, 0.0, foamCap);
  // Blend aerated edge softly with local water body so calm lakes & night coasts never show a bright white stripe
  vec3 rawFoam = (uSkyHorizon * 0.36 + vec3(mix(0.46, 0.09, uNight)) * (0.40 + 0.60 * sunUp) + uSunColor * 0.28) * (0.56 + 0.44 * sunUp)
               + uNightPalA * (uCoast.w * 0.05);
  vec3 foamColor = mix(waterBody * 2.1 + vec3(mix(0.035, 0.008, uNight)), clamp(rawFoam, vec3(mix(0.10, 0.022, uNight)), vec3(0.84)), 0.60 + 0.28 * clamp(uCoast.y, 0.0, 1.0));
  col = mix(col, foamColor, foam);

  // Scene-matched atmospheric fog (supports both linear THREE.Fog and THREE.FogExp2 with zero relinks)
  float fogF = 0.0;
  if (uFogParams.w > 1.5) {
    float fd = uFogParams.z * vCamDist;
    fogF = 1.0 - exp(-fd * fd);
  } else if (uFogParams.w > 0.5) {
    fogF = smoothstep(uFogParams.x, uFogParams.y, vCamDist);
  }
  // Keep clean water colour visible across distant bays by day & dusk; blend smoothly into midnight horizon fog at night
  float fogScale = mix(mix(0.78, 0.52, duskMarina), 0.96, uNight);
  float fogMax = mix(mix(0.86, 0.62, duskMarina), 0.98, uNight);
  col = mix(col, uFogColor, clamp(fogF * fogScale, 0.0, fogMax));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ shoreline / quay / beach groyne builder
function addQuad(buf, a, b, c, d, nx, ny, nz, col) {
  const i0 = buf.v(a[0], a[1], a[2], nx, ny, nz, 0, 0, col[0], col[1], col[2]);
  const i1 = buf.v(b[0], b[1], b[2], nx, ny, nz, 1, 0, col[0], col[1], col[2]);
  const i2 = buf.v(c[0], c[1], c[2], nx, ny, nz, 1, 1, col[0], col[1], col[2]);
  const i3 = buf.v(d[0], d[1], d[2], nx, ny, nz, 0, 1, col[0], col[1], col[2]);
  buf.quad(i0, i1, i2, i3);
}

function addLocalBox(buf, cx, cy, cz, hx, hy, hz, yaw, col) {
  const sn = Math.sin(yaw), cs = Math.cos(yaw);
  const P = (lx, ly, lz) => [cx + lx * cs + lz * sn, cy + ly, cz - lx * sn + lz * cs];
  const N = (lx, ly, lz) => [lx * cs + lz * sn, ly, -lx * sn + lz * cs];
  const v000 = P(-hx, -hy, -hz), v100 = P(hx, -hy, -hz), v101 = P(hx, -hy, hz), v001 = P(-hx, -hy, hz);
  const v010 = P(-hx, hy, -hz), v110 = P(hx, hy, -hz), v111 = P(hx, hy, hz), v011 = P(-hx, hy, hz);
  const nf = N(0, 0, 1), nb = N(0, 0, -1), nr = N(1, 0, 0), nl = N(-1, 0, 0);
  addQuad(buf, v001, v101, v111, v011, nf[0], nf[1], nf[2], col);
  addQuad(buf, v100, v000, v010, v110, nb[0], nb[1], nb[2], col);
  addQuad(buf, v101, v100, v110, v111, nr[0], nr[1], nr[2], col);
  addQuad(buf, v000, v001, v011, v010, nl[0], nl[1], nl[2], col);
  addQuad(buf, v011, v111, v110, v010, 0, 1, 0, [Math.min(1, col[0] * 1.07), Math.min(1, col[1] * 1.07), Math.min(1, col[2] * 1.07)]);
}

// Marching-squares extraction of waterline contour segments (oriented so normal points from land -> water)
function buildShoreEdge(path, terrain, batch, scn, prof, quality) {
  if (prof.edgeStyle === 'natural') return;
  const low = quality === 'low';
  const wy = scn.waterY;
  const bb = path.bbox;
  const pad = prof.edgeStyle === 'beach' ? 680 : 480;
  const minX = Math.max(terrain.x0 + 16, bb.minX - pad);
  const maxX = Math.min(terrain.x1 - 16, bb.maxX + pad);
  const minZ = Math.max(terrain.z0 + 16, bb.minZ - pad);
  const maxZ = Math.min(terrain.z1 - 16, bb.maxZ + pad);

  const step = low ? 18 : 11;
  const nx = Math.max(4, Math.floor((maxX - minX) / step));
  const nz = Math.max(4, Math.floor((maxZ - minZ) / step));
  const dx = (maxX - minX) / nx, dz = (maxZ - minZ) / nz;

  const hGrid = new Float32Array((nx + 1) * (nz + 1));
  const dGrid = new Float32Array((nx + 1) * (nz + 1));
  const tmp = {};
  for (let j = 0; j <= nz; j++) {
    const wz = minZ + j * dz;
    const row = j * (nx + 1);
    for (let i = 0; i <= nx; i++) {
      terrain.sample(minX + i * dx, wz, tmp);
      hGrid[row + i] = tmp.y;
      dGrid[row + i] = tmp.dist;
    }
  }

  const nightScale = scn.night ? 0.42 : scn.dusk ? 0.78 : 1.0;
  const wallCol = prof.edgeColor.map(c => c * nightScale);
  const wetCol = prof.edgeColor.map(c => c * 0.46 * nightScale);
  const capCol = prof.copingColor.map(c => c * nightScale);
  const bollardCol = [0.22 * nightScale, 0.24 * nightScale, 0.27 * nightScale];
  const timberCol = [0.36 * nightScale, 0.30 * nightScale, 0.24 * nightScale];
  const timberWet = [0.18 * nightScale, 0.16 * nightScale, 0.13 * nightScale];

  // Beach style (Zandvoort): weathered Dutch coastal timber beach groynes projecting into the surf!
  if (prof.edgeStyle === 'beach') {
    const placed = [];
    for (let j = 1; j < nz; j++) {
      for (let i = 1; i < nx; i++) {
        const k00 = j * (nx + 1) + i;
        const h00 = hGrid[k00], h10 = hGrid[k00 + 1], h01 = hGrid[k00 + nx + 1];
        if ((h00 > wy) === (h10 > wy) && (h00 > wy) === (h01 > wy)) continue;
        const cx = minX + (i + 0.5) * dx, cz = minZ + (j + 0.5) * dz;
        if (dGrid[k00] < 35) continue;
        let tooClose = false;
        for (let q = 0; q < placed.length; q++) {
          if (Math.hypot(cx - placed[q][0], cz - placed[q][1]) < 210) { tooClose = true; break; }
        }
        if (tooClose) continue;
        placed.push([cx, cz]);
        // Estimate outward sea normal from height gradient (downhill = toward sea)
        const gx = hGrid[k00 + 1] - hGrid[k00 - 1];
        const gz = hGrid[k00 + nx + 1] - hGrid[k00 - nx - 1];
        const gl = Math.hypot(gx, gz) || 1;
        const sx = -gx / gl, sz = -gz / gl;
        const yaw = Math.atan2(sx, sz);
        const buf = batch.get('prop', cx, cz);
        const posts = low ? 5 : 9;
        for (let p = 0; p < posts; p++) {
          const dist = -4 + p * 4.4;
          const px = cx + sx * dist, pz = cz + sz * dist;
          const topH = 1.15 - p * 0.06;
          addLocalBox(buf, px, wy + topH * 0.5 - 0.15, pz, 0.34, topH * 0.5 + 0.35, 0.34, yaw, p > 2 ? timberWet : timberCol);
        }
        // Horizontal timber waling beam joining the groyne pilings
        const gLen = (posts - 1) * 4.4;
        const mx = cx + sx * (gLen * 0.5 - 4), mz = cz + sz * (gLen * 0.5 - 4);
        addLocalBox(buf, mx, wy + 0.52, mz, 0.22, 0.16, gLen * 0.52, yaw, timberCol);
      }
    }
    return;
  }

  // Quay / Marina / Lake seawall edge along the exact waterline contour
  const isLake = prof.edgeStyle === 'lake';
  const isMarina = prof.edgeStyle === 'marina';
  const isTrim = prof.edgeStyle === 'quay-trim';
  const wallHMax = isLake ? 0.95 : isTrim ? 1.35 : 2.05;
  const capW = isLake ? 0.85 : isTrim ? 0.70 : 1.15;
  let segCount = 0;

  // Standard marching-squares edge interpolation helper
  const interp = (ax, az, ah, bx, bz, bh) => {
    const t = Math.abs(bh - ah) > 1e-4 ? clamp01((wy - ah) / (bh - ah)) : 0.5;
    return [ax + (bx - ax) * t, az + (bz - az) * t];
  };

  for (let j = 0; j < nz; j++) {
    const z0 = minZ + j * dz, z1 = z0 + dz;
    const r0 = j * (nx + 1), r1 = r0 + (nx + 1);
    for (let i = 0; i < nx; i++) {
      const h0 = hGrid[r0 + i], h1 = hGrid[r0 + i + 1], h2 = hGrid[r1 + i + 1], h3 = hGrid[r1 + i];
      const mask = (h0 > wy ? 1 : 0) | (h1 > wy ? 2 : 0) | (h2 > wy ? 4 : 0) | (h3 > wy ? 8 : 0);
      if (mask === 0 || mask === 15) continue;
      // Keep well clear of track corridor (d >= 7 m)
      const dMin = Math.min(dGrid[r0 + i], dGrid[r0 + i + 1], dGrid[r1 + i + 1], dGrid[r1 + i]);
      if (dMin < 7) continue;

      const x0 = minX + i * dx, x1 = x0 + dx;
      const e = [];
      if ((h0 > wy) !== (h1 > wy)) e.push(interp(x0, z0, h0, x1, z0, h1));
      if ((h1 > wy) !== (h2 > wy)) e.push(interp(x1, z0, h1, x1, z1, h2));
      if ((h2 > wy) !== (h3 > wy)) e.push(interp(x1, z1, h2, x0, z1, h3));
      if ((h3 > wy) !== (h0 > wy)) e.push(interp(x0, z1, h3, x0, z0, h0));
      if (e.length < 2) continue;

      for (let sIdx = 0; sIdx + 1 < e.length; sIdx += 2) {
        const pA = e[sIdx], pB = e[sIdx + 1];
        const segX = pB[0] - pA[0], segZ = pB[1] - pA[1];
        const len = Math.hypot(segX, segZ);
        if (len < 1.2) continue;
        // Outward normal (toward water): test terrain height on both sides of midpoint
        const mx = (pA[0] + pB[0]) * 0.5, mz = (pA[1] + pB[1]) * 0.5;
        let nxW = -segZ / len, nzW = segX / len;
        terrain.sample(mx + nxW * 3.5, mz + nzW * 3.5, tmp);
        const hPos = tmp.y;
        terrain.sample(mx - nxW * 3.5, mz - nzW * 3.5, tmp);
        const hNeg = tmp.y;
        let a = pA, b = pB;
        if (hPos > hNeg) { nxW = -nxW; nzW = -nzW; a = pB; b = pA; }

        // Landward height determines crisp coping elevation (never rises above road/bank or blocks harbour views!)
        const landY = Math.max(hPos, hNeg);
        const topY = isTrim
          ? Math.min(wy + 0.72, Math.max(wy + 0.22, landY - 0.06))
          : Math.min(wy + wallHMax, Math.max(wy + 0.55, landY + 0.14));
        const wetY = wy + 0.34;
        const baseY = wy - 1.25;
        const buf = batch.get('prop', mx, mz);

        // Extend segment endpoints slightly (0.35 m) so adjacent quay segments overlap seamlessly without cracks
        const tx = (b[0] - a[0]) / len, tz = (b[1] - a[1]) / len;
        const ax = a[0] - tx * 0.35, az = a[1] - tz * 0.35;
        const bx = b[0] + tx * 0.35, bz = b[1] + tz * 0.35;
        // Pull seawall face 0.45 m into water to cover terrain slope seam crisply
        const fx0 = ax + nxW * 0.45, fz0 = az + nzW * 0.45;
        const fx1 = bx + nxW * 0.45, fz1 = bz + nzW * 0.45;
        const bx0 = fx0 - nxW * capW, bz0 = fz0 - nzW * capW;
        const bx1 = fx1 - nxW * capW, bz1 = fz1 - nzW * capW;

        // Wet waterline tidal band (baseY -> wetY)
        addQuad(buf, [fx0, baseY, fz0], [fx1, baseY, fz1], [fx1, wetY, fz1], [fx0, wetY, fz0], nxW, 0, nzW, wetCol);
        // Upper stone/concrete seawall face (wetY -> topY)
        addQuad(buf, [fx0, wetY, fz0], [fx1, wetY, fz1], [fx1, topY, fz1], [fx0, topY, fz0], nxW, 0, nzW, wallCol);
        // Crisp overhanging stone coping ledge on top
        const cx0 = fx0 + nxW * 0.16, cz0 = fz0 + nzW * 0.16;
        const cx1 = fx1 + nxW * 0.16, cz1 = fz1 + nzW * 0.16;
        addQuad(buf, [cx0, topY + 0.16, cz0], [cx1, topY + 0.16, cz1], [bx1, topY + 0.16, bz1], [bx0, topY + 0.16, bz0], 0, 1, 0, capCol);
        addQuad(buf, [cx0, topY - 0.06, cz0], [cx1, topY - 0.06, cz1], [cx1, topY + 0.16, cz1], [cx0, topY + 0.16, cz0], nxW, 0, nzW, capCol);
        // Back skirt anchored into ground so coping never floats on sloped embankments
        addQuad(buf, [bx1, topY - 0.85, bz1], [bx0, topY - 0.85, bz0], [bx0, topY + 0.16, bz0], [bx1, topY + 0.16, bz1], -nxW, 0, -nzW, wallCol);

        // Mooring bollards & subtle warm promenade edge lights on marinas/quays (high/med)
        if (!low && !isLake && !isTrim && segCount % 3 === 0) {
          const bolX = mx - nxW * 0.28, bolZ = mz - nzW * 0.28;
          const yaw = Math.atan2(nxW, nzW);
          addLocalBox(buf, bolX, topY + 0.36, bolZ, 0.16, 0.22, 0.16, yaw, bollardCol);
          addLocalBox(buf, bolX, topY + 0.60, bolZ, 0.23, 0.06, 0.23, yaw, bollardCol);
          if (isMarina && (scn.dusk || scn.night) && segCount % 6 === 0) {
            const eb = batch.get('emis', bolX, bolZ);
            addLocalBox(eb, bolX + nxW * 0.12, topY + 0.06, bolZ + nzW * 0.12, 0.10, 0.08, 1.8, yaw + Math.PI * 0.5, [1.0, 0.82, 0.50]);
          }
        }
        segCount++;
      }
    }
  }
}

// Fleet placements use the same hull and fittings as authored marina berths.
function buildFleet(terrain, batch, scn, prof, quality, { hit, reg, rand, has, stats }) {
  if (scn.yachts === false || prof.fleet === 'none') return;
  const low = quality === 'low';
  const wy = scn.waterY;
  const litNight = !!(scn.night || scn.dusk);
  const t = {};
  const paint = [[.94,.94,.95],[.05,.16,.31],[.63,.088,.049],[.034,.28,.24]];
  const accents = [[.04,.19,.32],[.86,.22,.04],[.69,.045,.038],[.02,.33,.34]];
  const sailboat = (x,z,rot,len) => {
    const i = Math.floor(rand()*paint.length);
    const cloth = rand() < .13 ? [.96,.75,.47] : [.97,.96,.93];
    addWatercraft(batch,stats,{x,y:wy,z,rot,len,quality,sail:true,mirror:rand()<.5,
      hull:paint[i],stripe:accents[i],accent:accents[i],cloth});
  };
  const motorboat = (x,z,rot,len) => {
    const stripe = accents[Math.floor(rand()*accents.length)], pick = rand();
    const hull = pick < .26 ? paint[1] : pick < .4 ? [.19,.24,.29] : paint[0];
    addWatercraft(batch,stats,{x,y:wy,z,rot,len,quality,night:litNight,brightness:litNight ? .68 : 1,hull,stripe});
  };
  const berth = (x,z,rot,len,radius) => {
    if (hit(x,z,radius) || !fitsWater(terrain,scn,x,z,rot,len) || !clearBerth(stats.watercraft,x,z,rot,len)) return false;
    reg({x,z,r:radius});
    return true;
  };

  // Special bespoke Yas Marina superyacht marina with floating teak finger pontoons + Yas Bay anchorage
  if (prof.fleet === 'marina') {
    const dim = litNight ? 0.68 : 1.0;
    const pierCol = [0.76 * dim, 0.72 * dim, 0.64 * dim];
    const teakCol = [0.54 * dim, 0.42 * dim, 0.28 * dim];
    // 3 floating marina piers projecting west from the Yas Marina waterfront promenade (x = 304) into the basin
    const piers = [
      { x0: 300, x1: 184, z: 390 },
      { x0: 302, x1: 162, z: 486 },
      { x0: 294, x1: 144, z: 582 },
    ];
    for (const pr of piers) {
      const len = pr.x0 - pr.x1;
      const mx = (pr.x0 + pr.x1) * 0.5;
      if (hit(mx, pr.z, 18) || hit(pr.x1 + 24, pr.z, 16) || hit(pr.x0 - 24, pr.z, 16)) continue;
      const buf = batch.get('prop', mx, pr.z);
      addLocalBox(buf, mx, wy + 0.34, pr.z, len * 0.5, 0.32, 2.2, 0, pierCol);
      addLocalBox(buf, mx, wy + 0.68, pr.z, len * 0.5 - 0.3, 0.06, 1.8, 0, teakCol);
      if (litNight) {
        const eb = batch.get('emis', mx, pr.z);
        for (let px = pr.x1 + 14; px < pr.x0 - 8; px += 26) {
          addLocalBox(eb, px, wy + 1.05, pr.z, 0.22, 0.24, 0.22, 0, [1.0, 0.84, 0.54]);
        }
      }
      // Berth crisp aligned superyachts along both north and south slips of each pier!
      const spacing = low ? 26 : 19;
      for (const side of [-1, 1]) {
        for (let bx = pr.x0 - 16; bx >= pr.x1 + 10; bx -= spacing) {
          const L = 21 + rand() * 15;
          const bz = pr.z + side * (2.6 + L * 0.52);
          terrain.sample(bx, bz, t);
          if (t.dist < 14 || t.y > wy - 1.1 || scn.water(bx, bz, t.dist) < 0.90) continue;
          const yaw = side > 0 ? (rand() - 0.5) * 0.06 : Math.PI + (rand() - 0.5) * 0.06;
          if (!berth(bx,bz,yaw,L,L*.42)) continue;
          motorboat(bx, bz, yaw, L);
          stats.yachts++;
        }
      }
    }
    // Showcase row of mega-yachts berthed right beside Turns 10-14 inner marina quay (visible from P12/P13/P14/TV4!)
    const showRow = [[268, 636, 0.04, 34], [228, 636, -0.05, 38], [186, 634, 0.02, 32], [142, 626, 0.14, 36], [96, 608, 0.34, 30], [74, 542, 0.85, 32]];
    for (const [bx, bz, yaw, L] of showRow) {
      terrain.sample(bx, bz, t);
      if (t.dist < 13 || t.y > wy - 0.9 || !berth(bx,bz,yaw,L,L*.35)) continue;
      motorboat(bx, bz, yaw, L);
      stats.yachts++;
    }
    // Additional anchored mega-yachts in outer Yas Bay & inner basin pockets (visible from P10/P11/P12!)
    const bayRow = [[165, 818, 0.22, 42], [250, 918, -0.18, 46], [385, 910, 0.12, 38], [72, 792, 0.40, 34], [-115, 650, 0.52, 36], [-290, 560, 0.65, 40]];
    for (const [bx, bz, yaw, L] of bayRow) {
      terrain.sample(bx, bz, t);
      if (t.dist < 16 || t.y > wy - 1.0 || !berth(bx,bz,yaw,L,L*.45)) continue;
      motorboat(bx, bz, yaw, L);
      stats.yachts++;
    }
    const maxExtra = low ? 8 : 18;
    let extra = 0;
    const G = 24;
    for (let z = Math.max(terrain.z0, 320); z < Math.min(terrain.z1, 1180) && extra < maxExtra; z += G) {
      for (let x = Math.max(terrain.x0, -480); x < Math.min(terrain.x1, 560) && extra < maxExtra; x += G) {
        const px = x + (rand() - 0.5) * 14, pz = z + (rand() - 0.5) * 14;
        terrain.sample(px, pz, t);
        if (t.dist < 26 || t.dist > 340 || t.y > wy - 1.5 || scn.water(px, pz, t.dist) < 0.95) continue;
        const L = 24 + rand() * 24;
        const yaw = 0.35 + (rand() - 0.5) * 0.45;
        if (!berth(px,pz,yaw,L,L*.72)) continue;
        motorboat(px,pz,yaw,L);
        stats.yachts++;
        extra++;
      }
    }
    return;
  }

  // Montreal: Olympic Rowing Basin buoy lane markers + St Lawrence sailboats & river cruisers
  if (prof.fleet === 'river') {
    // Signature Bassin Olympique red/white rowing lane buoy lines parallel to Casino straight
    if (!low) {
      const lanes = [-36, -12, 12, 36];
      for (let step = 0; step <= 26; step++) {
        const u = step / 26;
        const cx = -32 + u * 124;
        const cz = -540 + u * 820;
        for (let li = 0; li < lanes.length; li++) {
          const bx = cx + lanes[li], bz = cz - lanes[li] * 0.15;
          terrain.sample(bx, bz, t);
          if (t.dist < 22 || t.y > wy - 1.2 || scn.water(bx, bz, t.dist) < 0.94) continue;
          const buf = batch.get('prop', bx, bz);
          const col = (step + li) % 2 === 0 ? [0.88, 0.20, 0.16] : [0.94, 0.94, 0.92];
          addLocalBox(buf, bx, wy + 0.14, bz, 0.28, 0.18, 0.28, 0, col);
        }
      }
    }
  }

  // Sample the whole water mask before picking berths: the old early exit
  // filled every slot in the first few rows at the north end of each course.
  if (prof.fleet === 'lake' || prof.fleet === 'river') {
    const lake = prof.fleet === 'lake';
    const max = lake ? (low ? 12 : 28) : (low ? 10 : 24), sites = [];
    for (let z = terrain.z0+80; z < terrain.z1-80; z += 40) {
      for (let x = terrain.x0+80; x < terrain.x1-80; x += 40) {
        const px = x + (rand()-.5)*24, pz = z + (rand()-.5)*24;
        terrain.sample(px,pz,t);
        if (t.dist < 34 || t.dist > 300 || t.y > wy-1 || scn.water(px,pz,t.dist) < .96) continue;
        // Keep the Montreal racing lanes clear of anchored cruisers.
        if (!lake && pz > -560 && pz < 300 && Math.abs(px+32-(pz+540)*124/820) < 57) continue;
        const score = 1/(1 + Math.abs(t.dist-60)/120);
        sites.push({x:px,z:pz,score,spacing:1e6});
      }
    }
    for (let i = 0; i < max && sites.length;) {
      let best = 0;
      for (let k = 1; k < sites.length; k++) {
        if (sites[k].spacing*sites[k].score > sites[best].spacing*sites[best].score) best = k;
      }
      const [{x,z}] = sites.splice(best,1);
      const motor = i%4 === 1, L = (lake ? 8.5+rand()*5.5 : 10+rand()*8)*(motor ? 1.28 : 1);
      const rot = Math.atan2(...prof.windDir) + (i%2 ? 1 : -1)*(1+rand()*.9);
      if (!berth(x,z,rot,L,L*1.65)) continue;
      (motor ? motorboat : sailboat)(x,z,rot,L);
      stats.yachts++;
      i++;
      for (const q of sites) q.spacing = Math.min(q.spacing, Math.hypot(x-q.x,z-q.z));
    }
    return;
  }

  // Zandvoort: sparse distant sailboats out past the North Sea surf zone
  if (prof.fleet === 'offshore') {
    const maxBoats = low ? 5 : 13;
    let placed = 0;
    const coastalVistas = [
      [-455, -265, 14.5, 0.45],
      [-395, -455, 16.0, -0.35],
      [-255, -595, 15.5, 0.55],
      [-145, -720, 16.5, -0.25],
      [-740, -10, 15.0, 0.40],
    ];
    for (const [px, pz, L, h] of coastalVistas) {
      if (placed >= maxBoats) break;
      terrain.sample(px, pz, t);
      if (t.dist < 120 || t.y > wy - 1.5 || scn.water(px, pz, t.dist) < 0.95) continue;
      if (!berth(px,pz,h,L,35)) continue;
      sailboat(px, pz, h, L);
      stats.yachts++;
      placed++;
    }
    for (let k = 0; k < 80 && placed < maxBoats; k++) {
      const px = terrain.x0 + 60 + rand() * 340;
      const pz = terrain.z0 + 120 + rand() * (terrain.z1 - terrain.z0 - 240);
      terrain.sample(px, pz, t);
      if (t.dist < 220 || t.y > wy - 2.0 || scn.water(px, pz, t.dist) < 0.98) continue;
      const L = 11 + rand() * 6;
      const h = 0.35 + (rand() - 0.5) * 0.8;
      if (!berth(px,pz,h,L,45)) continue;
      sailboat(px,pz,h,L);
      stats.yachts++;
      placed++;
    }
    return;
  }

  // Fallback for any other circuit with 'yacht' landmark
  if (has(/yacht/)) {
    const max = low ? 18 : 42;
    const G = 20, list = [];
    for (let z = terrain.z0; z < terrain.z1; z += G) {
      for (let x = terrain.x0; x < terrain.x1; x += G) {
        terrain.sample(x, z, t);
        if (t.dist < (scn.quay || 34) || t.dist > 330 || t.y > wy - 1.5) continue;
        if (scn.water(x, z, t.dist) < 0.97) continue;
        list.push([x + (rand() - 0.5) * 8, z + (rand() - 0.5) * 8, t.dist + rand() * 140]);
      }
    }
    list.sort((a, b) => a[2] - b[2]);
    const moor = rand() * Math.PI;
    for (const [x, z] of list) {
      if (stats.yachts >= max) break;
      const L = 18 + rand() * rand() * 34;
      const h = moor + (rand() < 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 0.14;
      if (!berth(x,z,h,L,L*.72)) continue;
      motorboat(x, z, h, L);
      stats.yachts++;
    }
  }
}

// ------------------------------------------------------------------ main entry point called by backdrop.js
export function buildWater(path, terrain, batch, scn, quality, ctx) {
  const { group, own, dyn } = ctx;
  const low = quality === 'low';
  const prof = waterProfile(scn);

  const waveTex = getWaveTexture(low);
  const shoreTex = buildShoreTexture(terrain, scn, quality);
  const geo = buildWaterGeometry(terrain, scn.waterY, low);

  const wLen = Math.hypot(prof.windDir[0], prof.windDir[1]) || 1;
  const uniforms = {
    uWaveTex:     { value: waveTex },
    uShoreMap:    { value: shoreTex },
    uShoreBounds: { value: new THREE.Vector4(terrain.x0, terrain.z0, 1 / Math.max(1, terrain.x1 - terrain.x0), 1 / Math.max(1, terrain.z1 - terrain.z0)) },
    uTime:        { value: 3.7 },
    uDetail:      { value: low ? 0.0 : 1.0 },
    uNight:       { value: scn.night ? 1.0 : 0.0 },
    uDeepColor:   { value: new THREE.Color(...prof.deep) },
    uShallowColor:{ value: new THREE.Color(...prof.shallow) },
    uOptics:      { value: new THREE.Vector4(prof.absorb, prof.waveAmp, prof.waveScale, prof.sunGlitter) },
    uCoast:       { value: new THREE.Vector4(prof.foamAmt, prof.surfAmt, prof.quayAO, prof.nightGlow) },
    uWindDir:     { value: new THREE.Vector2(prof.windDir[0] / wLen, prof.windDir[1] / wLen) },
    uSunDir:      { value: new THREE.Vector3(0.45, scn.night ? 0.12 : scn.dusk ? 0.18 : 0.62, 0.55).normalize() },
    uSunColor:    { value: new THREE.Color(scn.night ? 0.05 : scn.dusk ? 1.35 : 1.15, scn.night ? 0.065 : scn.dusk ? 0.78 : 1.08, scn.night ? 0.10 : scn.dusk ? 0.48 : 0.96) },
    uSkyZenith:   { value: new THREE.Color(scn.night ? 0.005 : scn.dusk ? 0.14 : 0.18, scn.night ? 0.009 : scn.dusk ? 0.20 : 0.38, scn.night ? 0.022 : scn.dusk ? 0.34 : 0.68) },
    uSkyHorizon:  { value: new THREE.Color(scn.night ? 0.015 : scn.dusk ? 0.54 : 0.56, scn.night ? 0.020 : scn.dusk ? 0.38 : 0.69, scn.night ? 0.034 : scn.dusk ? 0.36 : 0.84) },
    uNightPalA:   { value: new THREE.Color(...prof.nightPalA) },
    uNightPalB:   { value: new THREE.Color(...prof.nightPalB) },
    uFogColor:    { value: new THREE.Color(scn.night ? 0.012 : scn.dusk ? 0.46 : 0.62, scn.night ? 0.016 : scn.dusk ? 0.36 : 0.72, scn.night ? 0.030 : scn.dusk ? 0.38 : 0.84) },
    uFogParams:   { value: new THREE.Vector4(200, 3500, 0.00025, 0) },
  };

  // fog: false avoids Three.js shader variant recompiles if scene.fog toggles during warmup or cameras
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    fog: false,
    depthWrite: true,
    depthTest: true,
  });

  const water = new THREE.Mesh(geo, mat);
  water.name = 'water';
  water.frustumCulled = false;

  // Live zero-allocation sync to scene sun, hemisphere sky, and fog in BOTH driven and watched modes
  let cachedSun = null, cachedHemi = null, scannedScene = null;
  const tmpSun = new THREE.Vector3();
  const tmpTgt = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  water.onBeforeRender = (_renderer, scene) => {
    if (!scene) return;
    if (scannedScene !== scene) {
      scannedScene = scene;
      cachedSun = null;
      cachedHemi = null;
      scene.traverse(obj => {
        if (!cachedSun && obj.isDirectionalLight) cachedSun = obj;
        else if (!cachedHemi && obj.isHemisphereLight) cachedHemi = obj;
      });
    }
    if (cachedSun) {
      cachedSun.getWorldPosition(tmpSun);
      if (cachedSun.target) {
        cachedSun.target.getWorldPosition(tmpTgt);
        tmpSun.sub(tmpTgt);
      }
      if (tmpSun.lengthSq() > 1e-4) uniforms.uSunDir.value.copy(tmpSun.normalize());
      const inten = Math.max(0.05, Math.min(3.5, cachedSun.intensity || 0));
      uniforms.uSunColor.value.copy(cachedSun.color).multiplyScalar(inten * (scn.night ? 0.10 : 0.58));
    }
    if (cachedHemi) {
      const hInt = Math.max(0.18, Math.min(2.2, cachedHemi.intensity || 0.7));
      uniforms.uSkyZenith.value.copy(cachedHemi.color).multiplyScalar(hInt * (scn.night ? 0.14 : 0.82));
      if (scene.fog && scene.fog.color) {
        uniforms.uSkyHorizon.value.copy(scene.fog.color);
      } else {
        tmpCol.copy(cachedHemi.color).lerp(cachedHemi.groundColor, 0.35).multiplyScalar(hInt * (scn.night ? 0.18 : 0.9));
        uniforms.uSkyHorizon.value.copy(tmpCol);
      }
    }
    if (scene.fog) {
      uniforms.uFogColor.value.copy(scene.fog.color);
      if ('density' in scene.fog && scene.fog.density != null) {
        uniforms.uFogParams.value.set(0, 1, scene.fog.density, 2);
      } else if ('near' in scene.fog && 'far' in scene.fog) {
        uniforms.uFogParams.value.set(scene.fog.near, scene.fog.far, 0, 1);
      }
    } else {
      uniforms.uFogParams.value.w = 0;
    }
  };

  group.add(water);
  // Note: waveTex is shared & cached across circuits, so only dispose per-circuit geo, mat, shoreTex
  own.push(geo, mat, shoreTex);
  dyn.push(dt => { uniforms.uTime.value = (uniforms.uTime.value + (dt || 0.016)) % 10000; });

  // Build grounded shoreline/quay walls (or Dutch beach groynes) and sculpted fleet into shared batch
  buildShoreEdge(path, terrain, batch, scn, prof, quality);
  buildFleet(terrain, batch, scn, prof, quality, ctx);

  return water;
}
