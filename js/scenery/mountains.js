// Procedural distant terrain & mountain ranges for all hill, mountain, and desert circuits.
// Replaces low-poly faceted rings with contour-hugging, multi-layered (organic wooded foothills +
// sculpted ridged massifs + transverse buttress spurs & eroded valleys) landforms, smooth welded
// analytic normals, multi-scale rock/canopy micro-relief, regional palettes, and live sky haze.
// Owner: people_engineer.
import * as THREE from 'three';
import { skyConfig } from './environment.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const s01 = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
const smoother = t => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * t * (t * (t * 6 - 15) + 10); };
const lerp = (a, b, t) => a + (b - a) * t;

// ------------------------------------------------------------------ deterministic 2D noise & erosion fBm
function hash2(ix, iz, seed) {
  let n = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

// Smooth C2 quintic value noise in [0, 1]
function vnoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Rotated multi-octave fBm in [0, 1]
function fbm2(x, z, oct, seed, lac = 2.04, gain = 0.5) {
  let sum = 0, amp = 0.5, norm = 0;
  let px = x, pz = z;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(px, pz, seed + i * 31);
    norm += amp;
    const nx = px * 0.8 - pz * 0.6;
    const nz = px * 0.6 + pz * 0.8;
    px = nx * lac + 17.3;
    pz = nz * lac - 11.7;
    amp *= gain;
  }
  return sum / norm;
}

// Musgrave-style ridged multifractal: crisp branching ridgelines, triangular buttresses & concave valleys
function ridgedMF(x, z, oct, seed, lac = 2.08, gain = 0.53, sharp = 1.62) {
  let sum = 0, amp = 0.5, weight = 1.0, norm = 0;
  let px = x, pz = z;
  const sqBlend = clamp(sharp - 1.0, 0, 1);
  for (let i = 0; i < oct; i++) {
    let n = 1.0 - Math.abs(vnoise(px, pz, seed + i * 47) * 2.0 - 1.0);
    n = n * (1.0 - sqBlend + sqBlend * n);
    n *= weight;
    weight = clamp(n * 1.9, 0.12, 1.0);
    sum += n * amp;
    norm += amp;
    const nx = px * 0.8 - pz * 0.6;
    const nz = px * 0.6 + pz * 0.8;
    px = nx * lac + 23.1;
    pz = nz * lac + 7.9;
    amp *= gain;
  }
  return clamp(sum / norm, 0, 1);
}

// Soft billowed hills (rounded domes for Ardennes, Pannonian, foothills, broad massif bases)
function billow2(x, z, oct, seed) {
  let sum = 0, amp = 0.5, norm = 0;
  let px = x, pz = z;
  for (let i = 0; i < oct; i++) {
    const n = vnoise(px, pz, seed + i * 29);
    const b = 1.0 - (1.0 - n) * (1.0 - n);
    sum += amp * b;
    norm += amp;
    const nx = px * 0.8 - pz * 0.6;
    const nz = px * 0.6 + pz * 0.8;
    px = nx * 2.02 + 13.7;
    pz = nz * 2.02 - 19.3;
    amp *= 0.48;
  }
  return sum / norm;
}

// Smooth minimum (for realistic flat-topped desert mesas without crease artifacts)
function smin(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return lerp(b, a, h) - k * h * (1 - h);
}

// Noise-warped sedimentary benching ONLY for flat-bedded mesas & limestone scarps (never uniform rings)
function warpedTerrace(h, stepH, amt, phaseJitter) {
  if (amt <= 0.001 || stepH <= 1) return h;
  const u = (h + phaseJitter * stepH) / stepH;
  const base = Math.floor(u);
  const f = u - base;
  const shaped = f < 0.45 ? f * 0.35 : 0.1575 + s01((f - 0.45) / 0.55) * 0.8425;
  const target = (base + shaped) * stepH - phaseJitter * stepH;
  return lerp(h, target, amt);
}

function smoothstepBand(x, a0, a1, b0, b1) {
  return s01((x - a0) / Math.max(1e-4, a1 - a0)) * (1 - s01((x - b0) / Math.max(1e-4, b1 - b0)));
}

// ------------------------------------------------------------------ shared 256px RGBA tileable geological LUT
// R = smooth fBm (biome patches / treeline undulation / micro height)
// G = ridged rock fractures / diagonal striations
// B = fine canopy stipple / granular rock texture
// A = macro forest clearing / pasture / lichen blotches
let _sharedNoiseTex = null;
function getNoiseLUT() {
  if (_sharedNoiseTex) return _sharedNoiseTex;
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const pHash = (x, y, per, seed) => {
    const wx = ((x % per) + per) % per;
    const wy = ((y % per) + per) % per;
    return hash2(wx, wy, seed);
  };
  const pNoise = (u, v, freq, seed) => {
    const x = u * freq, y = v * freq;
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), vy = fy * fy * (3 - 2 * fy);
    const a = pHash(ix, iy, freq, seed);
    const b = pHash(ix + 1, iy, freq, seed);
    const c = pHash(ix, iy + 1, freq, seed);
    const d = pHash(ix + 1, iy + 1, freq, seed);
    return a + (b - a) * ux + (c - a) * vy + (a - b - c + d) * ux * vy;
  };
  for (let j = 0; j < S; j++) {
    const v = j / S;
    for (let i = 0; i < S; i++) {
      const u = i / S;
      const r = (
        pNoise(u, v, 4, 101) * 0.44 +
        pNoise(u, v, 8, 131) * 0.28 +
        pNoise(u, v, 16, 167) * 0.18 +
        pNoise(u, v, 32, 199) * 0.10
      );
      const g1 = 1 - Math.abs(pNoise(u, v, 6, 223) * 2 - 1);
      const g2 = 1 - Math.abs(pNoise(u, v, 12, 257) * 2 - 1);
      const g3 = 1 - Math.abs(pNoise(u, v, 24, 293) * 2 - 1);
      const g = g1 * g1 * 0.48 + g2 * g2 * 0.34 + g3 * g3 * 0.18;
      const b = (
        pNoise(u, v, 16, 331) * 0.28 +
        pNoise(u, v, 32, 367) * 0.42 +
        pNoise(u, v, 64, 409) * 0.30
      );
      const a = (
        pNoise(u, v, 2, 449) * 0.48 +
        pNoise(u, v, 6, 487) * 0.34 +
        pNoise(u, v, 14, 521) * 0.18
      );
      const k = (j * S + i) * 4;
      data[k]     = clamp(Math.round(r * 255), 0, 255);
      data[k + 1] = clamp(Math.round(g * 255), 0, 255);
      data[k + 2] = clamp(Math.round(b * 255), 0, 255);
      data[k + 3] = clamp(Math.round(a * 255), 0, 255);
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  _sharedNoiseTex = tex;
  return tex;
}

// Match playable terrain edge colour (linear RGB) so inner foothills blend seamlessly off terrain.js
function terrainEdgeColor(scn) {
  if (scn.ground === 'sand') return [0.34, 0.27, 0.17];
  if (scn.ground === 'dry') return [0.215, 0.195, 0.115];
  if (scn.ground === 'urban') return scn.night ? [0.16, 0.14, 0.13] : [0.18, 0.19, 0.17];
  if (scn.setting === 'forest') return [0.052, 0.105, 0.034];
  return [0.072, 0.132, 0.042];
}

// ------------------------------------------------------------------ regional landform & biome profiles
// Note: mountains sit at real terrain boundary rEdge (~1150-2100m) out to outerR (~5000-6300m).
// At D ~ 3800-4600m, a 900m peak subtends ~11-13 deg above the horizon.
// Slope in shader is sin(theta) = length(N.xz) in [0..1]:
//   18 deg = 0.31 | 24 deg = 0.41 | 30 deg = 0.50 | 38 deg = 0.62 | 45 deg = 0.71
const PROFILES = {
  // Styrian Alps (Murtal / Seckauer Tauern / Gleinalpe around Spielberg):
  // Sweeping multi-peak forested Alpine ridges (~850-1150m at 4-5.5km) with deep dark spruce
  // slopes, sunlit alpine Alm pastures, rugged grey gneiss/slate rock ribs & couloirs above
  // treeline, scree aprons, and crisp snow ONLY in highest sheltered summits & north bowls.
  'red-bull-ring': {
    height: 940,
    foothillH: 255,
    span: 4700,
    flatClear: 35,
    ridgeMix: 0.84,
    sharp: 1.66,
    gullyDepth: 0.36,
    strataAmt: 0.0,     // NO horizontal wedding-cake mesh rings
    strataStep: 50,
    strataStyle: 0.10,  // diagonal alpine rock fractures & talus chutes
    mesaCap: 0,
    freqScale: 1.30,    // 4-6 interlocking peaks & wooded spurs across the 1080p viewport
    biasDir: [-0.25, -0.97],
    biasGain: 0.16,
    cFoothill: [0.048, 0.108, 0.032],
    cForest:   [0.015, 0.046, 0.018], // rich deep Austrian spruce-pine
    cScrub:    [0.082, 0.114, 0.038], // alpine Alm pasture & subalpine scrub
    cRockA:    [0.125, 0.132, 0.144], // dark alpine gneiss / slate
    cRockB:    [0.245, 0.238, 0.228], // weathered alpine granite
    cScree:    [0.185, 0.180, 0.172],
    cSnow:     [0.88,  0.91,  0.96],
    treeline:  540, // rich dark Styrian spruce forest blankets lower ~60% of the Alpine flanks
    rockLine:  695,
    snowLine:  795, // light trace snow patches only in highest sheltered summits & north couloirs
    snowWeight: 0.50,
    rockSlope: 0.53, // ~32 deg exposes crisp Alpine crags while forested slopes stay deeply wooded
    strataFreq: 0.022,
    canopyGrain: 0.90,
    hazeScaleH: 235,
    hazeExt: 0.000110,
    hazeStart: 1750,
    hazeMax: 0.54,
    cityGlow: [0, 0, 0],
  },

  // Alpes-Maritimes / Tete de Chien / Mont Agel behind Monaco:
  // Dramatic steep pale Provencal limestone cliff walls rising strictly behind the NW/W/N landward
  // rim of Monte Carlo with dark Riviera cypress/pine terraces, zero bleed into Mediterranean Sea.
  'monaco': {
    height: 920,
    foothillH: 210,
    span: 3600,
    flatClear: 15,
    ridgeMix: 0.86,
    sharp: 1.68,
    gullyDepth: 0.38,
    strataAmt: 0.14,
    strataStep: 46,
    strataStyle: 0.64, // weathered Provencal limestone ledges
    mesaCap: 0,
    freqScale: 1.44, // serrated multi-peak Maritime Alps crags, no smooth bare side bumps
    landwardDir: [-0.82, -0.57],
    landwardMin: -0.22,
    landwardFull: 0.26,
    cFoothill: [0.064, 0.102, 0.042],
    cForest:   [0.024, 0.056, 0.024], // dark Riviera cypress / maritime pine
    cScrub:    [0.136, 0.132, 0.068], // dry Provencal garrigue
    cRockA:    [0.315, 0.288, 0.242], // warm grey-buff Provencal limestone
    cRockB:    [0.505, 0.468, 0.402], // sun-bleached Riviera cliff face
    cScree:    [0.375, 0.345, 0.292],
    cSnow:     [0.82,  0.84,  0.88],
    treeline:  410,
    rockLine:  575,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.40, // steep coastal limestone bluffs while benches keep dark pine/garrigue bands
    strataFreq: 0.034,
    canopyGrain: 0.80,
    hazeScaleH: 270,
    hazeExt: 0.000105,
    hazeStart: 1500,
    hazeMax: 0.48,
    cityGlow: [0, 0, 0],
  },

  // Dry Catalan hills (Montseny / Serra de Marina / Montserrat horizon) around Barcelona:
  // Multi-ridged Catalan mountain chain with serrated sub-crests, deep dark Aleppo-pine/holm-oak
  // groves & ravines interwoven with olive-ochre garrigue scrub and warm Catalan sandstone outcrops.
  'barcelona': {
    height: 685,
    foothillH: 215,
    span: 4350,
    flatClear: 50,
    ridgeMix: 0.86,
    sharp: 1.76,
    gullyDepth: 0.44,
    strataAmt: 0.0,     // NO horizontal wedding-cake mesh rings
    strataStep: 42,
    strataStyle: 0.28,  // warm Catalan sandstone fracture texture
    mesaCap: 0,
    freqScale: 1.68,    // compound multi-peak Catalan range spanning the full horizon
    biasDir: [-0.45, -0.89],
    biasGain: 0.08,
    fieldCfg: [0.36, 0.0022, 0.34, 0.64], // Catalan olive/vineyard terraces & dark holm-oak copses on foothills
    cFoothill: [0.068, 0.104, 0.036],
    cForest:   [0.018, 0.046, 0.018], // deep Catalan holm-oak & Aleppo pine groves
    cScrub:    [0.088, 0.098, 0.038], // rich Mediterranean olive-maquis & garrigue (no pale bare wash)
    cRockA:    [0.155, 0.112, 0.072], // deep Catalan terracotta ochre / sandstone
    cRockB:    [0.258, 0.196, 0.138], // Montserrat warm conglomerate sandstone crags
    cScree:    [0.205, 0.156, 0.106],
    cSnow:     [0.85,  0.86,  0.88],
    treeline:  455,
    rockLine:  590,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.51, // pine & maquis groves climb high through gullies/benches; crags break steep faces
    strataFreq: 0.028,
    canopyGrain: 0.92,
    hazeScaleH: 235,
    hazeExt: 0.000120,
    hazeStart: 1650,
    hazeMax: 0.54,
    cityGlow: [0, 0, 0],
  },

  // Valley of Mexico volcanic basin rim + iconic SE/E Popocatepetl & Iztaccihuatl volcanoes:
  // Clean basin floor around the city skyline, rugged volcanic rim ridges (~650-800m),
  // dramatic snow-dusted volcanic peaks (up to ~1250m) rising behind Reforma in highland haze.
  'mexico-city': {
    height: 760,
    foothillH: 125,
    span: 4700,
    flatClear: 390, // keep Reforma skyline & colonial neighborhoods cleanly on the basin floor
    ridgeMix: 0.78,
    sharp: 1.58,
    gullyDepth: 0.34,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.10,
    mesaCap: 0,
    freqScale: 1.32,
    volcanoes: [
      { dir: [0.74, 0.67],  rFrac: 0.68, angW: 0.16, radW: 0.21, peakH: 640, cone: 1.25 }, // Popocatepetl SE
      { dir: [0.90, 0.43],  rFrac: 0.64, angW: 0.23, radW: 0.21, peakH: 520, cone: 0.94 }, // Iztaccihuatl E-SE
      { dir: [-0.38, 0.92], rFrac: 0.60, angW: 0.23, radW: 0.23, peakH: 360, cone: 0.96 }, // Ajusco SW
      { dir: [-0.88, -0.47],rFrac: 0.64, angW: 0.23, radW: 0.23, peakH: 320, cone: 0.98 }, // Sierra de Guadalupe NW
    ],
    cFoothill: [0.086, 0.106, 0.048],
    cForest:   [0.028, 0.056, 0.026], // high-altitude oyamel fir / pine-oak climbing volcanic flanks
    cScrub:    [0.155, 0.128, 0.070], // dry highland grass
    cRockA:    [0.145, 0.130, 0.122], // dark volcanic basalt / andesite
    cRockB:    [0.240, 0.208, 0.188], // dusty volcanic tuff
    cScree:    [0.198, 0.175, 0.156],
    cSnow:     [0.88,  0.91,  0.96],
    treeline:  480,
    rockLine:  690,
    snowLine:  740, // snowcaps strictly on highest distant volcanic summits
    snowWeight: 0.92,
    rockSlope: 0.45,
    strataFreq: 0.022,
    canopyGrain: 0.78,
    hazeScaleH: 225,
    hazeExt: 0.000145,
    hazeStart: 1750,
    hazeMax: 0.62,
    cityGlow: [0, 0, 0],
  },

  // Suzuka / Mie forested mountain range (Mt. Gozaisho): deeply pleated dark Japanese cedar ridges.
  'suzuka': {
    height: 700,
    foothillH: 185,
    span: 4400,
    flatClear: 60,
    ridgeMix: 0.76,
    sharp: 1.54,
    gullyDepth: 0.34,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.10,
    mesaCap: 0,
    freqScale: 1.38,
    biasDir: [-0.82, -0.57],
    biasGain: 0.18,
    cFoothill: [0.046, 0.098, 0.034],
    cForest:   [0.015, 0.048, 0.022], // deep Japanese sugi cedar / hinoki cypress
    cScrub:    [0.044, 0.084, 0.036],
    cRockA:    [0.138, 0.140, 0.144], // Gozaisho grey granite
    cRockB:    [0.228, 0.222, 0.214],
    cScree:    [0.178, 0.174, 0.166],
    cSnow:     [0.84,  0.88,  0.92],
    treeline:  560,
    rockLine:  690,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.56, // lushly forested Japanese cedar ridges with granite outcrops on steep ravines
    strataFreq: 0.022,
    canopyGrain: 0.92,
    hazeScaleH: 220,
    hazeExt: 0.000130,
    hazeStart: 1650,
    hazeMax: 0.56,
    cityGlow: [0, 0, 0],
  },

  // Ardennes rolling forested ridges at Spa-Francorchamps: interlocking spruce/beech ridges & valleys.
  'spa': {
    height: 455,
    foothillH: 155,
    span: 3900,
    flatClear: 30,
    ridgeMix: 0.34, // compound rolling Ardennes forested ridges (no solitary green egg)
    sharp: 1.24,
    gullyDepth: 0.24,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.05,
    mesaCap: 0,
    freqScale: 1.44,
    cFoothill: [0.042, 0.088, 0.028],
    cForest:   [0.014, 0.042, 0.018], // deep Belgian Ardennes spruce/beech matching foreground pines
    cScrub:    [0.044, 0.080, 0.030],
    cRockA:    [0.120, 0.125, 0.130],
    cRockB:    [0.165, 0.162, 0.155],
    cScree:    [0.140, 0.138, 0.132],
    cSnow:     [0.85,  0.88,  0.92],
    treeline:  520,
    rockLine:  640,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.72, // stays richly forested across rounded slopes
    strataFreq: 0.02,
    canopyGrain: 0.94,
    hazeScaleH: 205,
    hazeExt: 0.000130,
    hazeStart: 1500,
    hazeMax: 0.56,
    cityGlow: [0, 0, 0],
  },

  // Mogyorod / Godollo Pannonian hills at Hungaroring: undulating farmland, hedgerows & wooded ridges.
  'hungaroring': {
    height: 365,
    foothillH: 125,
    span: 3800,
    flatClear: 40,
    ridgeMix: 0.32,
    sharp: 1.20,
    gullyDepth: 0.16,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.05,
    mesaCap: 0,
    freqScale: 1.42,
    fieldCfg: [0.58, 0.0022, 0.58, 0.44], // Pannonian patchwork fields & oak woods
    cFoothill: [0.095, 0.130, 0.044],
    cForest:   [0.030, 0.064, 0.024],
    cScrub:    [0.168, 0.156, 0.064],
    cRockA:    [0.190, 0.168, 0.126],
    cRockB:    [0.245, 0.222, 0.178],
    cScree:    [0.215, 0.195, 0.158],
    cSnow:     [0.85,  0.87,  0.90],
    treeline:  440,
    rockLine:  560,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.72,
    strataFreq: 0.02,
    canopyGrain: 0.80,
    hazeScaleH: 200,
    hazeExt: 0.000140,
    hazeStart: 1450,
    hazeMax: 0.58,
    cityGlow: [0, 0, 0],
  },

  // Las Vegas: Mojave / Spring Mountains & Red Rock flat-topped desert mesas at night with warm Strip uplight.
  'las-vegas': {
    height: 760,
    foothillH: 140,
    span: 4400,
    flatClear: 340, // keep Strip towers cleanly in front on the Mojave valley floor
    ridgeMix: 0.76,
    sharp: 1.56,
    gullyDepth: 0.30,
    strataAmt: 0.24,
    strataStep: 52,
    strataStyle: 0.84, // Mojave Red Rock sedimentary ledges
    mesaCap: 540,      // unmistakable flat-topped tabular Mojave desert mesas (~7-9 deg silhouette)
    freqScale: 1.34,
    biasDir: [-0.85, -0.52],
    biasGain: 0.18,
    cFoothill: [0.250, 0.178, 0.128],
    cForest:   [0.220, 0.152, 0.106],
    cScrub:    [0.285, 0.205, 0.146],
    cRockA:    [0.370, 0.200, 0.140], // Red Rock Canyon sandstone
    cRockB:    [0.475, 0.340, 0.245], // buff Mojave limestone bands
    cScree:    [0.305, 0.228, 0.170],
    cSnow:     [0.82,  0.84,  0.88],
    treeline:  95,
    rockLine:  185,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.34,
    strataFreq: 0.038,
    canopyGrain: 0.34,
    hazeScaleH: 235,
    hazeExt: 0.000125,
    hazeStart: 1650,
    hazeMax: 0.46,
    cityGlow: [0.16, 0.08, 0.10], // subtle warm Strip rim-glow on dark Mojave escarpments (never neon)
  },

  // Sakhir (Bahrain): low wind-sculpted limestone mesas & Jebel ad-Dukhan ridge at night.
  'sakhir': {
    height: 365,
    foothillH: 85,
    span: 4100,
    flatClear: 220,
    ridgeMix: 0.58,
    sharp: 1.42,
    gullyDepth: 0.24,
    strataAmt: 0.20,
    strataStep: 36,
    strataStyle: 0.78,
    mesaCap: 245,
    freqScale: 1.32,
    cFoothill: [0.325, 0.256, 0.176],
    cForest:   [0.300, 0.234, 0.160],
    cScrub:    [0.355, 0.280, 0.194],
    cRockA:    [0.382, 0.296, 0.208],
    cRockB:    [0.480, 0.388, 0.282],
    cScree:    [0.345, 0.272, 0.190],
    cSnow:     [0.82,  0.84,  0.86],
    treeline:  45,
    rockLine:  95,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.34,
    strataFreq: 0.042,
    canopyGrain: 0.26,
    hazeScaleH: 195,
    hazeExt: 0.000140,
    hazeStart: 1400,
    hazeMax: 0.46,
    cityGlow: [0.10, 0.072, 0.042],
  },

  // Lusail (Qatar): broad low desert swells & flat sabkha/limestone horizon rises at night.
  'lusail': {
    height: 310,
    foothillH: 72,
    span: 4000,
    flatClear: 310,
    ridgeMix: 0.48,
    sharp: 1.34,
    gullyDepth: 0.20,
    strataAmt: 0.18,
    strataStep: 32,
    strataStyle: 0.72,
    mesaCap: 205,
    freqScale: 1.30,
    cFoothill: [0.335, 0.270, 0.192],
    cForest:   [0.310, 0.248, 0.174],
    cScrub:    [0.365, 0.292, 0.208],
    cRockA:    [0.390, 0.310, 0.224],
    cRockB:    [0.485, 0.400, 0.295],
    cScree:    [0.350, 0.282, 0.202],
    cSnow:     [0.82,  0.84,  0.86],
    treeline:  40,
    rockLine:  90,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.36,
    strataFreq: 0.040,
    canopyGrain: 0.24,
    hazeScaleH: 190,
    hazeExt: 0.000140,
    hazeStart: 1450,
    hazeMax: 0.46,
    cityGlow: [0.09, 0.065, 0.040],
  },

  // Jeddah: subtle landward-only (eastern inland) Hijaz desert ridge horizon behind the city;
  // Red Sea on the west stays 100% open water.
  'jeddah': {
    height: 440,
    foothillH: 92,
    span: 4100,
    flatClear: 380,
    ridgeMix: 0.66,
    sharp: 1.48,
    gullyDepth: 0.26,
    strataAmt: 0.18,
    strataStep: 40,
    strataStyle: 0.72,
    mesaCap: 315,
    freqScale: 1.34,
    landwardDir: [1.0, 0.0], // strictly east (+X); western Red Sea stays completely open
    landwardMin: 0.08,
    landwardFull: 0.48,
    cFoothill: [0.310, 0.240, 0.174],
    cForest:   [0.285, 0.220, 0.158],
    cScrub:    [0.340, 0.264, 0.194],
    cRockA:    [0.360, 0.266, 0.196],
    cRockB:    [0.460, 0.358, 0.268],
    cScree:    [0.325, 0.252, 0.186],
    cSnow:     [0.82,  0.84,  0.86],
    treeline:  45,
    rockLine:  105,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.35,
    strataFreq: 0.038,
    canopyGrain: 0.26,
    hazeScaleH: 215,
    hazeExt: 0.000135,
    hazeStart: 1550,
    hazeMax: 0.46,
    cityGlow: [0.10, 0.068, 0.045],
  },

  // COTA: low wide Texas Hill Country / Balcones Escarpment limestone-benched hills & live-oak woods.
  'cota': {
    height: 295,
    foothillH: 88,
    span: 3800,
    flatClear: 95,
    ridgeMix: 0.42,
    sharp: 1.28,
    gullyDepth: 0.20,
    strataAmt: 0.14,
    strataStep: 32,
    strataStyle: 0.60,
    mesaCap: 235,
    freqScale: 1.42,
    cFoothill: [0.112, 0.132, 0.052],
    cForest:   [0.036, 0.066, 0.026], // Texas live-oak & Ashe juniper mottes
    cScrub:    [0.176, 0.156, 0.074],
    cRockA:    [0.320, 0.294, 0.236],
    cRockB:    [0.405, 0.374, 0.306],
    cScree:    [0.290, 0.268, 0.214],
    cSnow:     [0.85,  0.87,  0.90],
    treeline:  240,
    rockLine:  330,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.44,
    strataFreq: 0.040,
    canopyGrain: 0.72,
    hazeScaleH: 205,
    hazeExt: 0.000130,
    hazeStart: 1450,
    hazeMax: 0.56,
    cityGlow: [0, 0, 0],
  },

  // Interlagos: Serra do Mar forested horizon escarpment behind Sao Paulo urban rim.
  'interlagos': {
    height: 420,
    foothillH: 112,
    span: 4000,
    flatClear: 320, // keep Paulista skyline & hill blocks cleanly in front
    ridgeMix: 0.54,
    sharp: 1.38,
    gullyDepth: 0.26,
    strataAmt: 0.0,
    strataStep: 45,
    strataStyle: 0.08,
    mesaCap: 0,
    freqScale: 1.44,
    cFoothill: [0.056, 0.102, 0.036],
    cForest:   [0.018, 0.052, 0.022], // Atlantic rainforest canopy
    cScrub:    [0.066, 0.102, 0.042],
    cRockA:    [0.165, 0.155, 0.145],
    cRockB:    [0.225, 0.210, 0.192],
    cScree:    [0.180, 0.170, 0.155],
    cSnow:     [0.85,  0.87,  0.90],
    treeline:  400,
    rockLine:  520,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.56,
    strataFreq: 0.022,
    canopyGrain: 0.84,
    hazeScaleH: 215,
    hazeExt: 0.000145,
    hazeStart: 1500,
    hazeMax: 0.58,
    cityGlow: [0, 0, 0],
  },

  // Sepang: layered humid Malaysian Titiwangsa distant jungle hills.
  'sepang': {
    height: 395,
    foothillH: 115,
    span: 3900,
    flatClear: 100,
    ridgeMix: 0.48,
    sharp: 1.32,
    gullyDepth: 0.24,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.05,
    mesaCap: 0,
    freqScale: 1.44,
    cFoothill: [0.048, 0.110, 0.040],
    cForest:   [0.016, 0.056, 0.028],
    cScrub:    [0.048, 0.094, 0.042],
    cRockA:    [0.145, 0.142, 0.135],
    cRockB:    [0.195, 0.188, 0.175],
    cScree:    [0.165, 0.160, 0.148],
    cSnow:     [0.85,  0.87,  0.90],
    treeline:  420,
    rockLine:  520,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.58,
    strataFreq: 0.02,
    canopyGrain: 0.88,
    hazeScaleH: 200,
    hazeExt: 0.000165,
    hazeStart: 1400,
    hazeMax: 0.62,
    cityGlow: [0, 0, 0],
  },

  // ------------------------------------------------------------------ gentle rolling far horizons
  // Non-mountain circuits: low undulating far countryside / woodland / hedgerow patchwork horizons
  // so the playable terrain never terminates in a dead flat plane (same single mesh & budgets).

  // Silverstone: Northamptonshire rolling English countryside — green pastures, golden wheat,
  // tilled loam, crisp dark hawthorn hedgerows, and scattered oak/beech woodland copses.
  'silverstone': {
    height: 152,
    foothillH: 52,
    span: 4300,
    flatClear: 28,
    ridgeMix: 0.22,
    sharp: 1.15,
    gullyDepth: 0.12,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.0,
    mesaCap: 0,
    freqScale: 1.56,
    fieldCfg: [0.96, 0.0025, 0.88, 0.34],
    cFoothill: [0.068, 0.132, 0.038], // English grazed pasture
    cForest:   [0.017, 0.048, 0.017], // dark hawthorn hedgerows & oak/beech copses
    cScrub:    [0.215, 0.182, 0.070], // golden Northamptonshire summer wheat/barley
    cRockA:    [0.165, 0.124, 0.078], // warm ploughed loam
    cRockB:    [0.195, 0.155, 0.105],
    cScree:    [0.155, 0.122, 0.082],
    cSnow:     [0.85,  0.88,  0.92],
    treeline:  420,
    rockLine:  620,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.82,
    strataFreq: 0.02,
    canopyGrain: 0.84,
    hazeScaleH: 185,
    hazeExt: 0.000145,
    hazeStart: 1550,
    hazeMax: 0.56,
    cityGlow: [0, 0, 0],
  },

  // Monza: Lombardy & Brianza gentle wooded hills and agricultural field/poplar hedgerow patchwork,
  // rising subtly toward the Brianza hills to the North.
  'monza': {
    height: 148,
    foothillH: 50,
    span: 4400,
    flatClear: 32,
    ridgeMix: 0.26,
    sharp: 1.18,
    gullyDepth: 0.14,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.0,
    mesaCap: 0,
    freqScale: 1.50,
    biasDir: [0.0, -1.0], // Brianza rolling hills rise gently to the North
    biasGain: 0.28,
    fieldCfg: [0.88, 0.0024, 0.78, 0.46],
    cFoothill: [0.064, 0.120, 0.038], // Lombardy meadow
    cForest:   [0.018, 0.052, 0.020], // Parco di Monza oak/hornbeam & poplar lines
    cScrub:    [0.190, 0.164, 0.068], // sunlit Brianza grain/maize parcels
    cRockA:    [0.168, 0.132, 0.088], // warm Lombardy tilled earth
    cRockB:    [0.215, 0.180, 0.128],
    cScree:    [0.175, 0.145, 0.102],
    cSnow:     [0.86,  0.89,  0.94],
    treeline:  380,
    rockLine:  560,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.78,
    strataFreq: 0.02,
    canopyGrain: 0.86,
    hazeScaleH: 195,
    hazeExt: 0.000148,
    hazeStart: 1550,
    hazeMax: 0.58,
    cityGlow: [0, 0, 0],
  },

  // Zandvoort (inland side ONLY): rolling Kennemerduinen golden sand dunes & marram grass
  // transitioning inland to coastal Dutch pine woodland & polder meadows; North Sea stays 100% open.
  'zandvoort': {
    height: 158,
    foothillH: 58,
    span: 4100,
    flatClear: 25,
    ridgeMix: 0.32,
    sharp: 1.24,
    gullyDepth: 0.16,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.0,
    mesaCap: 0,
    freqScale: 1.62,
    landwardDir: [0.68, 0.73], // E/SE/S inland Kennemerduinen & Haarlem polders; North Sea W/NW/N open
    landwardMin: -0.25,
    landwardFull: 0.32,
    fieldCfg: [0.80, 0.0028, 0.66, 0.44],
    cFoothill: [0.118, 0.136, 0.060], // coastal marram dune grass & Dutch polder pasture
    cForest:   [0.020, 0.052, 0.022], // Kennemerland dark coastal pine & oak woods
    cScrub:    [0.256, 0.214, 0.116], // sunlit golden coastal dune sand & dry reeds
    cRockA:    [0.295, 0.242, 0.148], // warm North Sea dune sand / sandy loam
    cRockB:    [0.355, 0.298, 0.195],
    cScree:    [0.285, 0.236, 0.145],
    cSnow:     [0.85,  0.88,  0.92],
    treeline:  340,
    rockLine:  520,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.76,
    strataFreq: 0.02,
    canopyGrain: 0.80,
    hazeScaleH: 185,
    hazeExt: 0.000145,
    hazeStart: 1500,
    hazeMax: 0.56,
    cityGlow: [0, 0, 0],
  },

  // Shanghai: low rolling Jiading / Yangtze Delta agricultural greenbelt patchwork & tree-lined canals
  // with subtle misty Sheshan parkland rise to the SW.
  'shanghai': {
    height: 132,
    foothillH: 48,
    span: 4200,
    flatClear: 70,
    ridgeMix: 0.20,
    sharp: 1.15,
    gullyDepth: 0.12,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.0,
    mesaCap: 0,
    freqScale: 1.54,
    biasDir: [-0.62, 0.78],
    biasGain: 0.26, // gentle Sheshan hills SW
    fieldCfg: [0.92, 0.0030, 0.74, 0.42],
    cFoothill: [0.066, 0.118, 0.044], // Yangtze alluvial green parcels
    cForest:   [0.020, 0.054, 0.026], // dark camphor & metasequoia tree belts
    cScrub:    [0.184, 0.168, 0.068], // golden rice/rapeseed fields
    cRockA:    [0.162, 0.132, 0.088], // warm alluvial silt earth
    cRockB:    [0.205, 0.175, 0.128],
    cScree:    [0.168, 0.142, 0.100],
    cSnow:     [0.85,  0.88,  0.92],
    treeline:  360,
    rockLine:  540,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.82,
    strataFreq: 0.02,
    canopyGrain: 0.80,
    hazeScaleH: 185,
    hazeExt: 0.000160,
    hazeStart: 1500,
    hazeMax: 0.62,
    cityGlow: [0, 0, 0],
  },

  // Albert Park: Melbourne rolling suburban parkland & eucalyptus woodland rising softly east
  // toward the misty blue-green Dandenong Ranges.
  'albert-park': {
    height: 132,
    foothillH: 38,
    span: 4200,
    flatClear: 110,
    ridgeMix: 0.24,
    sharp: 1.18,
    gullyDepth: 0.14,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.0,
    mesaCap: 0,
    freqScale: 1.50,
    biasDir: [0.88, 0.47],
    biasGain: 0.36, // misty Dandenong Ranges rising East; low toward Port Phillip Bay W/SW
    fieldCfg: [0.74, 0.0026, 0.56, 0.48],
    cFoothill: [0.066, 0.114, 0.048], // Melbourne green parkland & paddocks
    cForest:   [0.020, 0.054, 0.032], // Australian eucalyptus / blue-gum woodland
    cScrub:    [0.186, 0.162, 0.074], // sunlit dry Victorian grass
    cRockA:    [0.188, 0.138, 0.094], // warm Victorian clay earth
    cRockB:    [0.238, 0.186, 0.136],
    cScree:    [0.192, 0.152, 0.112],
    cSnow:     [0.85,  0.88,  0.92],
    treeline:  380,
    rockLine:  560,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.80,
    strataFreq: 0.02,
    canopyGrain: 0.84,
    hazeScaleH: 195,
    hazeExt: 0.000148,
    hazeStart: 1550,
    hazeMax: 0.58,
    cityGlow: [0, 0, 0],
  },

  // Miami: low subtle South Florida coastal plain — wooded Everglades hammock & parkland patchwork
  // dissolving into humid sky haze so the ground never drops off sharply without looking hilly.
  'miami': {
    height: 84,
    foothillH: 34,
    span: 4000,
    flatClear: 120,
    ridgeMix: 0.12,
    sharp: 1.10,
    gullyDepth: 0.08,
    strataAmt: 0.0,
    strataStep: 50,
    strataStyle: 0.0,
    mesaCap: 0,
    freqScale: 1.56,
    fieldCfg: [0.84, 0.0028, 0.64, 0.50],
    cFoothill: [0.062, 0.124, 0.046], // warm South Florida green turf & glades
    cForest:   [0.018, 0.056, 0.026], // cypress / slash-pine / palm hammock tree belts
    cScrub:    [0.168, 0.162, 0.072], // sunlit coastal sawgrass & parkland clearings
    cRockA:    [0.215, 0.192, 0.140], // pale Florida coral limestone earth
    cRockB:    [0.255, 0.232, 0.182],
    cScree:    [0.210, 0.188, 0.142],
    cSnow:     [0.85,  0.88,  0.92],
    treeline:  320,
    rockLine:  500,
    snowLine:  9999,
    snowWeight: 0.0,
    rockSlope: 0.85,
    strataFreq: 0.02,
    canopyGrain: 0.82,
    hazeScaleH: 175,
    hazeExt: 0.000165,
    hazeStart: 1450,
    hazeMax: 0.62,
    cityGlow: [0, 0, 0],
  },
};

function profileFor(scn) {
  if (PROFILES[scn.id]) return PROFILES[scn.id];
  if (!(scn.mountains > 0.05)) return null;
  const desert = scn.setting === 'desert';
  const k = clamp(scn.mountains, 0.1, 1.0);
  return {
    height: 260 + 700 * k,
    foothillH: 80 + 140 * k,
    span: 3600 + 1000 * k,
    flatClear: 80,
    ridgeMix: desert ? 0.54 : 0.36 + 0.44 * k,
    sharp: 1.48,
    gullyDepth: 0.28,
    strataAmt: desert ? 0.20 : 0.0,
    strataStep: 38,
    strataStyle: desert ? 0.72 : 0.15,
    mesaCap: desert ? (190 + 280 * k) : 0,
    freqScale: 1.22,
    cFoothill: desert ? [0.29, 0.23, 0.16] : [0.064, 0.115, 0.040],
    cForest:   desert ? [0.26, 0.20, 0.14] : [0.020, 0.052, 0.022],
    cScrub:    desert ? [0.32, 0.25, 0.18] : [0.12, 0.14, 0.062],
    cRockA:    desert ? [0.34, 0.26, 0.19] : [0.16, 0.16, 0.16],
    cRockB:    desert ? [0.44, 0.36, 0.26] : [0.28, 0.26, 0.24],
    cScree:    desert ? [0.31, 0.25, 0.18] : [0.21, 0.20, 0.18],
    cSnow:     [0.85, 0.89, 0.94],
    treeline:  desert ? 45 : 340,
    rockLine:  desert ? 95 : 480,
    snowLine:  9999,
    snowWeight: 0,
    rockSlope: desert ? 0.36 : 0.46,
    strataFreq: desert ? 0.042 : 0.024,
    canopyGrain: desert ? 0.26 : 0.78,
    hazeScaleH: 215,
    hazeExt: 0.000130,
    hazeStart: 1550,
    hazeMax: scn.night ? 0.46 : 0.56,
    cityGlow: scn.night ? [0.10, 0.07, 0.045] : [0, 0, 0],
  };
}

// ------------------------------------------------------------------ custom procedural mountain shader
// Single shared program compiled at stage warmup (0 shader links after ready).
const VERT = /* glsl */ `
attribute vec4 aGeo; // x: altAboveFloor (m), y: slopeSin (0..1), z: concavity (gully 0..1), w: radialT (0..1)
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vGeo;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vGeo = aGeo;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D tNoise;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHemiSky;
uniform vec3 uHemiGnd;
uniform vec3 uHazeColor;
uniform vec3 uSkyColor;
uniform vec3 uCenter;
uniform vec3 uCityGlow;
uniform float uNight;
uniform float uFloorY;
uniform float uLowTier;

uniform vec3 uCEdge;
uniform vec3 uCFoothill;
uniform vec3 uCForest;
uniform vec3 uCScrub;
uniform vec3 uCRockA;
uniform vec3 uCRockB;
uniform vec3 uCScree;
uniform vec3 uCSnow;
uniform vec4 uLevels;   // x: treeline, y: rockLine, z: snowLine, w: snowWeight
uniform vec4 uRockCfg;  // x: rockSlope (sin theta), y: strataFreq, z: canopyGrain, w: strataStyle (0=fractured, 1=sedimentary)
uniform vec4 uHazeCfg;  // x: hazeScaleH, y: hazeExt, z: hazeStart, w: hazeMax
uniform vec4 uFieldCfg; // x: fieldMix (0=mountain, >0=countryside patchwork), y: fieldScale, z: hedgeWeight, w: woodlandFrac

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec4 vGeo;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  float alt = max(0.0, vGeo.x);
  // True geometric slope = sin(theta) = length(N.xz): 22 deg = 0.37, 30 deg = 0.50, 45 deg = 0.71
  float geomSlope = clamp(length(N.xz), 0.0, 1.0);
  float slope = max(vGeo.y, geomSlope);
  float gully = clamp(vGeo.z, 0.0, 1.0);
  float radT = vGeo.w;

  // Multi-scale world-space geological LUT taps (macro 1400m, mid 260m, fine 55m, micro 18m)
  vec2 uvMacro = vWorldPos.xz * 0.00072;
  vec4 nMacro = texture2D(tNoise, uvMacro);
  vec2 uvMid = vWorldPos.xz * 0.0038 + nMacro.rg * 0.18;
  vec4 nMid = texture2D(tNoise, uvMid);

  float rockTex = nMid.g;
  float fineGrain = nMid.b;
  float microGrain = nMid.b;
  vec3 gradBump = vec3(0.0);

  if (uLowTier < 0.5) {
    vec2 uvFine = vWorldPos.xz * 0.0185;
    vec4 nFine = texture2D(tNoise, uvFine);
    // High-frequency 18m canopy-crown & rock-crevice stipple (~2-4px crisp detail at 3-4km!)
    vec2 uvMicro = vWorldPos.xz * 0.052 + nMid.rg * 0.08;
    microGrain = texture2D(tNoise, uvMicro).b;
    fineGrain = nFine.b * 0.55 + microGrain * 0.45;

    // Tilted 3D alpine rock fracture & talus chute texture (ZERO horizontal rings!)
    vec2 fracUv = vec2(
      (vWorldPos.x * 0.76 - vWorldPos.z * 0.65) * 0.0030 + vWorldPos.y * 0.0044 + nMacro.r * 0.42,
      (vWorldPos.x * 0.65 + vWorldPos.z * 0.76) * 0.0030 - vWorldPos.y * 0.0032 + nMacro.g * 0.42
    );
    float fracV = texture2D(tNoise, fracUv).g;

    // Noise-warped sedimentary bedding ONLY where uRockCfg.w is high (desert mesas & limestone cliffs)
    vec2 bedUv = vec2(
      (vWorldPos.x * 0.72 + vWorldPos.z * 0.69) * 0.0018 + nMacro.r * 0.45,
      vWorldPos.y * uRockCfg.y + nMacro.a * 1.15 + nMid.r * 0.35
    );
    float bedV = texture2D(tNoise, bedUv).g;
    rockTex = mix(fracV, bedV, uRockCfg.w);

    // Multi-frequency finite-difference micro-normal bump for crisp lit crags & textured conifer slopes
    float hC = rockTex * 0.44 + nFine.g * 0.34 + microGrain * 0.22;
    float hX = texture2D(tNoise, uvMid + vec2(0.015, 0.0)).g * 0.44 +
               texture2D(tNoise, uvFine + vec2(0.022, 0.0)).g * 0.34 +
               texture2D(tNoise, uvMicro + vec2(0.025, 0.0)).b * 0.22;
    float hZ = texture2D(tNoise, uvMid + vec2(0.0, 0.015)).g * 0.44 +
               texture2D(tNoise, uvFine + vec2(0.0, 0.022)).g * 0.34 +
               texture2D(tNoise, uvMicro + vec2(0.0, 0.025)).b * 0.22;
    float hY = texture2D(tNoise, mix(fracUv, bedUv, uRockCfg.w) + vec2(0.0, 0.024)).g;
    gradBump = vec3((hC - hX) * 2.8, (rockTex - hY) * (0.65 + 1.10 * uRockCfg.w), (hC - hZ) * 2.8);
  }

  // Organic altitude boundaries: dark conifer/oak groves finger up sheltered valleys & yield on exposed crags
  float altJit = alt + (nMacro.r - 0.5) * 135.0 + (nMid.r - 0.5) * 65.0 - gully * 72.0;
  float edgeToHill = smoothstep(0.01, 0.14, radT) * smoothstep(4.0, 48.0, alt);
  float footToForest = smoothstep(0.03, 0.22, radT) * smoothstep(14.0, 105.0, alt);
  float forestToScrub = smoothstep(uLevels.x - 85.0, uLevels.x + 80.0, altJit);
  float scrubToRock = smoothstep(uLevels.y - 70.0, uLevels.y + 95.0, altJit);

  // Vegetated flanks: rich dark timber belts & groves interwoven with olive-gold scrub & meadow clearings
  float clearing = smoothstep(0.34, 0.78, nMacro.a * 0.54 + nMid.r * 0.46 - gully * 0.22);
  vec3 deepCanopy = mix(uCForest, mix(uCFoothill, uCScrub, 0.52), clearing * 0.48);
  // Crisp tree-stand mottling & granular needle/oak canopy variation (kills smooth airbrushed slopes)
  float standCluster = smoothstep(0.20, 0.82, nMid.a * 0.48 + fineGrain * 0.52);
  deepCanopy *= mix(0.64, 1.28, standCluster);

  // Upper scrub zone keeps crisp patchy dark pine/holm-oak groves in sheltered hollows, benches & gullies
  float upperGrove = smoothstep(0.30, 0.68, (1.0 - nMacro.a) * 0.40 + nMid.a * 0.36 + fineGrain * 0.18 + gully * 0.34);
  vec3 scrubMix = mix(uCScrub * (0.72 + 0.52 * fineGrain), uCForest * (0.66 + 0.62 * standCluster), upperGrove * 0.78 * clamp(uRockCfg.z, 0.0, 1.0));

  vec3 vegCol = mix(uCEdge, uCFoothill, edgeToHill);
  vegCol = mix(vegCol, deepCanopy, footToForest);
  vegCol = mix(vegCol, scrubMix, forestToScrub * 0.88);
  float vegVar = 1.0 + (microGrain - 0.5) * 0.54 * uRockCfg.z + (nMid.r - 0.5) * 0.28;
  vegCol *= clamp(vegVar, 0.58, 1.42);

  // Fractured / stratified cliff rock albedo
  float rockTone = smoothstep(0.16, 0.86, rockTex * 0.66 + nMacro.g * 0.34);
  vec3 rockCol = mix(uCRockA, uCRockB, rockTone);
  rockCol *= 0.72 + 0.56 * fineGrain;

  // Slope-driven rock exposure + organic vegetation persistence in benches & gullies
  // (prevents bare uniform bald domes on Mediterranean/alpine ranges while keeping arid deserts rocky)
  float slopeRock = smoothstep(uRockCfg.x - 0.08, uRockCfg.x + 0.14, slope + (nMid.g - 0.5) * 0.16);
  float vegPocket = smoothstep(0.24, 0.74, nMacro.a * 0.44 + nMid.r * 0.34 + gully * 0.34)
                  * (1.0 - smoothstep(0.32, 0.58, slope));
  float summitRock = scrubToRock * mix(0.92, 0.24, vegPocket * clamp(uRockCfg.z, 0.0, 1.0));
  float rockMask = clamp(max(slopeRock * smoothstep(32.0, 150.0, alt), summitRock), 0.0, 1.0);

  // Gentle rolling countryside patchwork: fields, pasture, tilled loam, crisp dark hedgerows & woodland copses
  if (uFieldCfg.x > 0.01) {
    vec2 fp = vec2(
      vWorldPos.x * 0.89 - vWorldPos.z * 0.45,
      vWorldPos.x * 0.45 + vWorldPos.z * 0.89
    ) * uFieldCfg.y + (nMacro.rg - 0.5) * 0.44 + (nMid.rg - 0.5) * 0.14;
    float rowId = floor(fp.y * 1.25);
    vec2 pCoord = vec2(fp.x + hash21(vec2(rowId, 7.13)) * 0.68, fp.y * 1.25);
    vec2 cid = floor(pCoord);
    vec2 fl = fract(pCoord);
    float h1 = hash21(cid + vec2(3.7, 11.3));
    float h2 = hash21(cid + vec2(19.1, 5.9));

    vec3 fPasture = mix(uCFoothill, uCEdge, 0.34) * (0.82 + 0.36 * h2);
    vec3 fCrop    = mix(uCScrub, uCFoothill, 0.22) * (0.84 + 0.32 * h2);
    vec3 fClover  = mix(uCFoothill, uCForest, 0.46) * (0.84 + 0.32 * h2);
    vec3 fLoam    = mix(uCRockA, uCScrub, 0.38) * (0.76 + 0.30 * h2);
    vec3 parcelCol = h1 < 0.36 ? fPasture
                   : h1 < 0.64 ? fCrop
                   : h1 < 0.84 ? fClover
                   : fLoam;
    float furrowAxis = h1 > 0.5 ? fl.x : fl.y;
    float furrow = 0.93 + 0.14 * sin(furrowAxis * 37.7 + nMid.b * 3.6);
    parcelCol *= furrow * (0.84 + 0.32 * fineGrain);

    // Crisp dark hawthorn / oak / poplar hedgerows along parcel boundaries
    float edgeD = min(min(fl.x, 1.0 - fl.x), min(fl.y, 1.0 - fl.y));
    float hedgeMask = (1.0 - smoothstep(0.024, 0.092, edgeD)) * uFieldCfg.z * (0.70 + 0.58 * nMid.b);
    vec3 hedgeCol = uCForest * (0.64 + 0.56 * microGrain);
    parcelCol = mix(parcelCol, hedgeCol, clamp(hedgeMask, 0.0, 0.92));

    // Irregular dark woodland copses & tree belts breaking across rolling crests & valleys
    float woodThresh = 1.0 - clamp(uFieldCfg.w, 0.08, 0.82);
    float woodMask = smoothstep(woodThresh - 0.14, woodThresh + 0.18,
                                nMacro.a * 0.54 + nMid.r * 0.34 + gully * 0.22);
    vec3 woodCol = uCForest * (0.62 + 0.70 * standCluster) * (0.82 + 0.36 * microGrain);
    parcelCol = mix(parcelCol, woodCol, woodMask * 0.92);

    float fieldBlend = smoothstep(0.015, 0.15, radT)
                     * (1.0 - smoothstep(155.0, 255.0, alt))
                     * uFieldCfg.x
                     * (1.0 - rockMask * 0.88);
    vegCol = mix(vegCol, parcelCol, fieldBlend);
    gradBump *= (1.0 + max(hedgeMask, woodMask) * fieldBlend * 0.45);
  }

  // Talus scree fans below cliff faces and inside carved alpine gullies
  float screeSlope = smoothstep(uRockCfg.x - 0.16, uRockCfg.x - 0.01, slope) * (1.0 - smoothstep(uRockCfg.x + 0.08, uRockCfg.x + 0.24, slope));
  float screeMask = clamp(screeSlope * (0.58 * gully + 0.38 * smoothstep(uLevels.x * 0.65, uLevels.y, altJit)) * (0.55 + 0.6 * nMid.r), 0.0, 0.76);

  vec3 albedo = mix(vegCol, rockCol, rockMask);
  albedo = mix(albedo, uCScree * (0.80 + 0.40 * fineGrain), screeMask * (1.0 - rockMask * 0.42));

  // Realistic alpine / volcanic snow ONLY where snowWeight > 0:
  // gathers in high north-facing bowls, couloirs & sheltered ridges; sheds cleanly off steep sheer cliffs
  float snowMask = 0.0;
  if (uLevels.w > 0.01) {
    float northBias = clamp(-N.z * 0.5 + 0.5, 0.0, 1.0);
    float snowAlt = alt + (nMacro.r - 0.5) * 75.0 + gully * 115.0 + northBias * 65.0;
    float sAlt = smoothstep(uLevels.z - 55.0, uLevels.z + 90.0, snowAlt);
    float sSlope = 1.0 - smoothstep(0.46, 0.68, slope - gully * 0.18);
    snowMask = clamp(sAlt * sSlope * uLevels.w * (0.60 + 0.58 * nMid.r), 0.0, 1.0);
    albedo = mix(albedo, uCSnow, snowMask);
  }

  // Apply strong micro-normal perturbation (tactile canopy crowns on forest + craggy facets on rock!)
  vec3 Nlit = N;
  if (uLowTier < 0.5) {
    float bumpAmp = mix(0.42 * uRockCfg.z, 0.62, rockMask) * (1.0 - snowMask * 0.70);
    Nlit = normalize(N + gradBump * bumpAmp);
  }

  // Deep valley & gully ambient occlusion
  float ao = clamp(1.0 - gully * 0.56 - slope * 0.08, 0.32, 1.0);

  // Sculpted sunlit vs cool-blue shaded-flank lighting (chiaroscuro across alpine ridges & ravines)
  float ndlRaw = dot(Nlit, uSunDir);
  float wrap = mix(0.08, 0.0, rockMask);
  float diff = clamp((ndlRaw + wrap) / (1.0 + wrap), 0.0, 1.0);
  float leeShadow = smoothstep(-0.32, 0.18, dot(N, uSunDir));
  diff *= (0.28 + 0.72 * leeShadow);

  vec3 viewVec = vWorldPos - cameraPosition;
  float dist = length(viewVec);
  vec3 viewDir = viewVec / max(dist, 1.0);

  vec3 hemi = mix(uHemiGnd, uHemiSky, clamp(Nlit.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 lit;
  if (uNight < 0.5) {
    vec3 directLight = uSunColor * (diff * 1.24);
    vec3 skyFill = mix(hemi, uSkyColor, 0.50) * (0.28 * ao);
    lit = albedo * (directLight + skyFill);
    lit += uSunColor * snowMask * diff * 0.14;
  } else {
    // Night: moody dark desert/mountain silhouettes catching subtle moonlight rim + faint warm city horizon bounce
    vec3 moonDir = normalize(vec3(-uSunDir.x, 0.44, -uSunDir.z));
    float mDiff = clamp(dot(Nlit, moonDir), 0.0, 1.0);
    float crestRim = smoothstep(0.18, 0.72, Nlit.y) * smoothstep(45.0, 240.0, alt);
    vec3 baseNight = albedo * (hemi * (0.055 * ao) + vec3(0.034, 0.042, 0.068) * (mDiff + crestRim * 0.40));
    vec2 toCenter = normalize(uCenter.xz - vWorldPos.xz + vec2(1e-4));
    float faceCenter = clamp(dot(Nlit.xz, toCenter) * 0.76 + 0.24, 0.0, 1.0);
    float lowFlank = exp(-alt / 220.0);
    vec3 glow = uCityGlow * albedo * (0.62 * faceCenter * lowFlank * (0.68 + 0.32 * rockTone));
    lit = baseNight + glow;
  }

  // Height-stratified aerial perspective synchronized live with sky.js / environment.js:
  // Soft atmospheric blue haze pools in valleys & distant peaks while sunlit ridges retain sculpted depth.
  float hEff = max(0.0, vWorldPos.y - uFloorY);
  float valleyMist = exp(-hEff / max(50.0, uHazeCfg.x));
  float dEff = max(0.0, dist - uHazeCfg.z);
  float optical = dEff * uHazeCfg.y * (0.44 + 0.76 * valleyMist);
  float hazeAmt = clamp(1.0 - exp(-optical), 0.0, uHazeCfg.w);
  hazeAmt = max(hazeAmt, smoothstep(0.88, 1.0, radT) * uHazeCfg.w);

  float elevMix = clamp(viewDir.y * 4.2, 0.0, 0.44);
  vec3 aerialCol = mix(uHazeColor, mix(uHazeColor, uSkyColor, 0.62), elevMix * (1.0 - uNight * 0.7));
  if (uNight < 0.5) {
    float sunAlign = pow(max(dot(viewDir, uSunDir), 0.0), 4.0);
    aerialCol += uSunColor * sunAlign * 0.10 * (1.0 - elevMix);
  }

  vec3 finalCol = mix(lit, aerialCol, hazeAmt);
  gl_FragColor = vec4(finalCol, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ------------------------------------------------------------------ heightfield synthesis
function makeEvaluator(prof, scn, span) {
  const seed = (scn.seed || 17) * 13 + 7;
  const freq = prof.freqScale || 1.0;
  const ridgeMix = prof.ridgeMix;
  const sharp = prof.sharp;
  const gullyDepth = prof.gullyDepth;
  const strataAmt = prof.strataAmt;
  const strataStep = prof.strataStep;
  const mesaCap = prof.mesaCap;
  const hasBias = !!prof.biasDir;
  const bdx = hasBias ? prof.biasDir[0] : 0;
  const bdz = hasBias ? prof.biasDir[1] : 0;
  const bGain = prof.biasGain || 0;
  const hasLand = !!prof.landwardDir;
  const ldx = hasLand ? prof.landwardDir[0] : 0;
  const ldz = hasLand ? prof.landwardDir[1] : 0;
  const lMin = prof.landwardMin ?? -0.1;
  const lFull = prof.landwardFull ?? 0.4;
  const volcanoes = prof.volcanoes || null;

  return function evalHeight(x, z, dx, dz, radT, isLow) {
    let wet = 1.0;
    if (scn.water) {
      const w = scn.water(x, z, 9999);
      if (w > 0.001) wet = 1.0 - s01(w * 2.2);
    }
    if (hasLand) {
      const d = dx * ldx + dz * ldz;
      wet *= s01((d - lMin) / Math.max(0.05, lFull - lMin));
    }
    if (wet <= 0.001) return { h: -14, gully: 0, wet: 0 };

    const clearFrac = clamp((prof.flatClear || 50) / Math.max(400, span), 0.006, 0.22);
    const riseT = clamp((radT - clearFrac) / (1.0 - clearFrac), 0, 1);
    const backFade = 1.0 - smoother(clamp((radT - 0.84) / 0.16, 0, 1));
    if (riseT <= 0.0005 || backFade <= 0.0005) return { h: 0, gully: 0, wet };

    // Tectonic scale (~950-1100m primary ridge wavelength at real 3.5-5km range -> 3-5 peaks across screen!)
    const sx = x * 0.00086 * freq;
    const sz = z * 0.00086 * freq;
    let wx = sx, wz = sz;
    if (!isLow) {
      const w1x = fbm2(sx * 0.56 + 3.1, sz * 0.56 - 5.4, 2, seed + 19) - 0.5;
      const w1z = fbm2(sx * 0.56 - 8.7, sz * 0.56 + 4.2, 2, seed + 41) - 0.5;
      wx += w1x * 0.82;
      wz += w1z * 0.82;
    }

    // Connected range-chain envelope: prominent peaks separated by passes, NEVER an isolated solitary blob
    const macro = fbm2(wx * 0.50 + 11.2, wz * 0.50 - 7.8, isLow ? 2 : 3, seed + 7);
    const massif = 0.58 + 0.44 * smoother(clamp((macro - 0.16) / 0.66, 0, 1));

    let dirGain = 1.0;
    if (hasBias) {
      dirGain = 1.0 + bGain * (dx * bdx + dz * bdz);
    }

    // Layer 1: Organic advancing & receding wooded foothill spurs (multi-octave — ZERO flat berm or lone lump)
    const footRamp = smoother(clamp(riseT * 2.1, 0, 1));
    const bShape = billow2(wx * 0.72 - 6.3, wz * 0.72 + 9.1, isLow ? 2 : 3, seed + 211);
    const bMid = isLow ? bShape : billow2(wx * 1.68 + 8.4, wz * 1.68 - 4.9, 2, seed + 557);
    const footSpur = isLow ? bShape : (bShape * 0.44 + bMid * 0.18 + ridgedMF(wx * 1.12 + 5.1, wz * 1.12 - 3.7, 2, seed + 613, 2.05, 0.5, 1.42) * 0.38);
    const footPatch = smoother(clamp((footSpur - 0.16) / 0.72, 0, 1));
    const footPart = prof.foothillH * footRamp * (0.04 + 0.96 * footPatch) * (0.78 + 0.22 * dirGain);

    // Layer 2: Compound multi-peak main range (branching primary ridges + buttress spurs + serrated sub-crests)
    const mainRamp = smoother(clamp((riseT - 0.10) / 0.46, 0, 1));
    const rShape = ridgedMF(wx * 0.96, wz * 0.96, isLow ? 2 : 4, seed + 103, 2.08, 0.53, isLow ? 1.18 : sharp);
    const spur = isLow ? 0.5 : ridgedMF(wx * 2.05 + 4.7, wz * 2.05 - 8.3, 3, seed + 419, 2.10, 0.52, 1.54);
    const subCrest = isLow ? 0.5 : ridgedMF(wx * 3.55 - 9.1, wz * 3.55 + 5.7, 2, seed + 727, 2.06, 0.50, 1.60);
    const ridgeCombined = rShape * 0.54 + spur * 0.28 + subCrest * 0.18;

    // Erosion-like branching couloir & ravine carving along sunlit/shaded flanks
    let gully = 0;
    let erodedRidge = ridgeCombined;
    if (!isLow && gullyDepth > 0.01) {
      const gx = wx * 2.15 + (bShape - 0.5) * 0.55;
      const gz = wz * 2.15 - (rShape - 0.5) * 0.55;
      const dr = ridgedMF(gx, gz, 2, seed + 307, 2.14, 0.50, 1.78);
      const chan = s01((0.48 - dr) / 0.42);
      const flankMask = smoothstepBand(ridgeCombined, 0.14, 0.34, 0.84, 0.98);
      gully = chan * flankMask;
      erodedRidge = Math.max(0.04, ridgeCombined - gully * gullyDepth * 0.38);
    }

    // Blend compound rolling ridges (Spa/Hungaroring/countryside) vs sculpted alpine chains (RBR/Barcelona/Monaco)
    // Additive shoulder base avoids multiplying two low-frequency blobs into a single isolated dome.
    const softDome = 0.22 + 0.42 * bShape + 0.24 * bMid + 0.12 * spur;
    const alpineSculpt = 0.16 + 0.70 * erodedRidge + 0.16 * bMid;
    const landform = lerp(softDome, alpineSculpt, isLow ? ridgeMix * 0.55 : ridgeMix);
    const mainPart = prof.height * mainRamp * massif * dirGain * landform;

    // Organic overlapping depth: front wooded ridges rise cleanly in front of distant alpine peaks
    let h = Math.max(footPart, footPart * 0.35 + mainPart);

    // Iconic distant volcanic cones (Mexico City Popocatepetl / Iztaccihuatl / Ajusco / Guadalupe)
    if (volcanoes) {
      for (let vi = 0; vi < volcanoes.length; vi++) {
        const v = volcanoes[vi];
        const dotD = dx * v.dir[0] + dz * v.dir[1];
        const angD = Math.acos(clamp(dotD, -1, 1));
        const aW = Math.exp(-(angD * angD) / (2 * v.angW * v.angW));
        if (aW < 0.002) continue;
        const rD = radT - v.rFrac;
        const rW = Math.exp(-(rD * rD) / (2 * v.radW * v.radW));
        const profile = Math.pow(aW * rW, v.cone || 1.0);
        const barranca = isLow ? 1.0 : (0.88 + 0.22 * ridgedMF(wx * 1.9 + vi * 7, wz * 1.9, 2, seed + 509 + vi * 23, 2.1, 0.5, 1.45));
        h += v.peakH * profile * barranca * backFade;
      }
    }

    // Tabular desert mesa capping & noise-warped sedimentary benching (ONLY where real)
    if (mesaCap > 0) {
      h = smin(h, mesaCap * (0.84 + 0.24 * macro), 68);
    }
    if (!isLow && strataAmt > 0.01) {
      const phaseJit = (macro - 0.5) * 1.4 + (bShape - 0.5) * 0.6;
      h = warpedTerrace(h, strataStep, strataAmt * mainRamp, phaseJit);
    }

    h *= backFade * wet;
    return { h, gully: clamp(gully * mainRamp * wet, 0, 1), wet };
  };
}

// ------------------------------------------------------------------ main builder
export function buildMountains({ scn, terrain, quality, group, own, stats }) {
  const prof = profileFor(scn);
  if (!prof) return null;

  const isLow = quality === 'low';
  const isMed = quality === 'med';

  const tcx = (terrain.x0 + terrain.x1) * 0.5;
  const tcz = (terrain.z0 + terrain.z1) * 0.5;
  const hx = Math.max(200, (terrain.x1 - terrain.x0) * 0.5);
  const hz = Math.max(200, (terrain.z1 - terrain.z0) * 0.5);
  const maxHalf = Math.max(hx, hz);

  // Exact terrain-rectangle boundary contour at inner skirt (t=0) morphing smoothly to a circular
  // outer horizon (t=1): zero cardinal or corner gap, zero intrusion or z-fighting anywhere inside
  // [terrain.x0..x1] x [terrain.z0..z1] on any circuit regardless of aspect ratio or size.
  const rEdgeFn = (dx, dz) => {
    const rx = Math.abs(dx) > 1e-6 ? hx / Math.abs(dx) : 1e9;
    const rz = Math.abs(dz) > 1e-6 ? hz / Math.abs(dz) : 1e9;
    return Math.min(rx, rz);
  };

  // Safely inside camera.far (9000 m) even from farthest track corner
  const maxSafeOuter = Math.min(7350, 8600 - maxHalf);
  const maxCorner = Math.hypot(hx, hz);
  const outerR = Math.min(maxSafeOuter, Math.max(maxCorner + 1400, maxHalf + prof.span));
  const span = Math.max(1400, outerR - Math.min(hx, hz));

  // Adaptive radial grid:
  // low:  120 x 5  =   960 tris (strictly <= legacy 960 tris; zero heavier cost on phones)
  // med:  320 x 22 = 13,440 tris
  // high: 512 x 36 = 35,840 tris (~0.7 deg angular spacing, silky silhouettes in TV/heli/driven)
  const N = isLow ? 120 : isMed ? 320 : 512;
  const rows = isLow
    ? [0.0, 0.14, 0.38, 0.68, 1.0]
    : isMed
      ? [0.0, 0.016, 0.036, 0.062, 0.095, 0.132, 0.175, 0.222, 0.274, 0.330, 0.390, 0.452, 0.516, 0.580, 0.644, 0.706, 0.766, 0.822, 0.875, 0.922, 0.965, 1.0]
      : [
        0.0, 0.010, 0.022, 0.038, 0.056, 0.078, 0.102, 0.128, 0.156, 0.186,
        0.218, 0.252, 0.288, 0.324, 0.362, 0.400, 0.438, 0.478, 0.518, 0.558,
        0.598, 0.638, 0.678, 0.718, 0.756, 0.794, 0.830, 0.864, 0.896, 0.924,
        0.948, 0.968, 0.982, 0.992, 0.997, 1.0,
      ];
  const R = rows.length;

  const evalH = makeEvaluator(prof, scn, span);
  const baseY = terrain.borderY;
  const hasFarShape = typeof scn.farShape === 'function';
  const hasWater = typeof scn.water === 'function';
  const waterBed = (scn.waterY ?? -2) - 8;

  const vx = new Float32Array(N * R);
  const vy = new Float32Array(N * R);
  const vz = new Float32Array(N * R);
  const vAlt = new Float32Array(N * R);
  const vGully = new Float32Array(N * R);

  for (let a = 0; a < N; a++) {
    const an = (a / N) * TAU;
    const dx = Math.cos(an);
    const dz = Math.sin(an);
    const rEdge = rEdgeFn(dx, dz);
    const localSpan = Math.max(900, outerR - rEdge);

    const bx = tcx + dx * rEdge;
    const bz = tcz + dz * rEdge;
    const borderWet = hasWater && scn.water(bx, bz, 9999) > 0.5;
    const edgeFloor = borderWet ? waterBed : baseY + (hasFarShape ? scn.farShape(bx, bz, 9999) : 0);

    for (let j = 0; j < R; j++) {
      const t = rows[j];
      const rr = j === 0 ? Math.max(120, rEdge - 36) : rEdge + t * localSpan;
      const x = tcx + dx * rr;
      const z = tcz + dz * rr;
      const k = a * R + j;

      let y, alt = 0, gully = 0;
      const ptWet = hasWater && scn.water(x, z, 9999) > 0.08;
      if (j === 0) {
        const j0Floor = borderWet ? waterBed : baseY + (hasFarShape ? scn.farShape(x, z, 9999) : 0);
        y = (borderWet || ptWet) ? waterBed - 10 : Math.min(edgeFloor, j0Floor) - 2.6;
      } else if (j === R - 1) {
        y = baseY - 45;
      } else if (ptWet) {
        y = waterBed - 10;
      } else {
        const res = evalH(x, z, dx, dz, t, isLow);
        const floorY = edgeFloor + (baseY - edgeFloor) * smoother(clamp((t - 0.15) / 0.65, 0, 1)) * (hasFarShape ? 0.15 : 1.0);
        if (res.wet <= 0.001) {
          y = waterBed - 10;
          alt = 0;
        } else {
          const skirtDip = j === 1 ? -0.15 : 0;
          y = floorY + res.h + skirtDip;
          alt = Math.max(0, y - baseY);
          gully = res.gully;
        }
      }

      vx[k] = x; vy[k] = y; vz[k] = z;
      vAlt[k] = alt; vGully[k] = gully;
    }
  }

  // Seam-welded central-difference smooth normals + true sin(theta) slope + discrete Laplacian concavity
  const VCOUNT = (N + 1) * R;
  const pos = new Float32Array(VCOUNT * 3);
  const nor = new Float32Array(VCOUNT * 3);
  const geoAttr = new Float32Array(VCOUNT * 4);

  for (let a = 0; a < N; a++) {
    const aPrev = (a + N - 1) % N;
    const aNext = (a + 1) % N;
    for (let j = 0; j < R; j++) {
      const jPrev = j > 0 ? j - 1 : 0;
      const jNext = j < R - 1 ? j + 1 : R - 1;
      const k = a * R + j;
      const kpA = aPrev * R + j;
      const knA = aNext * R + j;
      const kpR = a * R + jPrev;
      const knR = a * R + jNext;

      const tax = vx[knA] - vx[kpA];
      const tay = vy[knA] - vy[kpA];
      const taz = vz[knA] - vz[kpA];

      const trx = vx[knR] - vx[kpR];
      const try_ = vy[knR] - vy[kpR];
      const trz = vz[knR] - vz[kpR];

      let nx = tay * trz - taz * try_;
      let ny = taz * trx - tax * trz;
      let nz = tax * try_ - tay * trx;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const avgY = 0.25 * (vy[kpA] + vy[knA] + vy[kpR] + vy[knR]);
      const lap = (avgY - vy[k]) / 24.0;
      const concav = clamp(vGully[k] * 0.78 + clamp(lap, 0, 1) * 0.45, 0, 1);
      const slopeSin = clamp(Math.hypot(nx, nz), 0, 1);

      const p3 = k * 3;
      pos[p3] = vx[k]; pos[p3 + 1] = vy[k]; pos[p3 + 2] = vz[k];
      nor[p3] = nx; nor[p3 + 1] = ny; nor[p3 + 2] = nz;
      const p4 = k * 4;
      geoAttr[p4] = vAlt[k]; geoAttr[p4 + 1] = slopeSin; geoAttr[p4 + 2] = concav; geoAttr[p4 + 3] = rows[j];
    }
  }

  for (let j = 0; j < R; j++) {
    const src = j;
    const dst = N * R + j;
    pos[dst * 3] = pos[src * 3]; pos[dst * 3 + 1] = pos[src * 3 + 1]; pos[dst * 3 + 2] = pos[src * 3 + 2];
    nor[dst * 3] = nor[src * 3]; nor[dst * 3 + 1] = nor[src * 3 + 1]; nor[dst * 3 + 2] = nor[src * 3 + 2];
    geoAttr[dst * 4] = geoAttr[src * 4]; geoAttr[dst * 4 + 1] = geoAttr[src * 4 + 1];
    geoAttr[dst * 4 + 2] = geoAttr[src * 4 + 2]; geoAttr[dst * 4 + 3] = geoAttr[src * 4 + 3];
  }

  const triCount = N * (R - 1) * 2;
  const idx = VCOUNT > 65535 ? new Uint32Array(triCount * 3) : new Uint16Array(triCount * 3);
  let ptr = 0;
  for (let a = 0; a < N; a++) {
    for (let j = 0; j < R - 1; j++) {
      const i0 = a * R + j;
      const i1 = (a + 1) * R + j;
      idx[ptr++] = i0; idx[ptr++] = i1;     idx[ptr++] = i0 + 1;
      idx[ptr++] = i1; idx[ptr++] = i1 + 1; idx[ptr++] = i0 + 1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aGeo', new THREE.BufferAttribute(geoAttr, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();

  const cfg = skyConfig(scn);
  const el = (cfg.elev || 42) * Math.PI / 180;
  const az = scn.sunAzimuth || 0.7;
  const initSunDir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
  const isNight = !!scn.night;

  const v3 = a => new THREE.Vector3(a[0], a[1], a[2]);
  const uniforms = {
    tNoise:     { value: getNoiseLUT() },
    uSunDir:    { value: initSunDir },
    uSunColor:  { value: v3(cfg.sun).multiplyScalar(Math.min(2.8, (cfg.sunI || 3.2) * 0.56)) },
    uHemiSky:   { value: v3(cfg.hemiSky) },
    uHemiGnd:   { value: v3(cfg.hemiGnd) },
    uHazeColor: { value: v3(cfg.haze) },
    uSkyColor:  { value: v3(cfg.mid || cfg.horizon) },
    uCenter:    { value: new THREE.Vector3(tcx, baseY, tcz) },
    uCityGlow:  { value: v3(prof.cityGlow || [0, 0, 0]) },
    uNight:     { value: isNight ? 1.0 : 0.0 },
    uFloorY:    { value: baseY },
    uLowTier:   { value: isLow ? 1.0 : 0.0 },
    uCEdge:     { value: v3(terrainEdgeColor(scn)) },
    uCFoothill: { value: v3(prof.cFoothill) },
    uCForest:   { value: v3(prof.cForest) },
    uCScrub:    { value: v3(prof.cScrub) },
    uCRockA:    { value: v3(prof.cRockA) },
    uCRockB:    { value: v3(prof.cRockB) },
    uCScree:    { value: v3(prof.cScree) },
    uCSnow:     { value: v3(prof.cSnow) },
    uLevels:    { value: new THREE.Vector4(prof.treeline, prof.rockLine, prof.snowLine, prof.snowWeight) },
    uRockCfg:   { value: new THREE.Vector4(prof.rockSlope, prof.strataFreq, prof.canopyGrain, prof.strataStyle ?? 0.2) },
    uHazeCfg:   { value: new THREE.Vector4(prof.hazeScaleH, prof.hazeExt, prof.hazeStart, prof.hazeMax) },
    uFieldCfg:  { value: new THREE.Vector4(...(prof.fieldCfg || [0, 0.0025, 0, 0])) },
  };

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: true,
    depthWrite: true,
    depthTest: true,
  });

  const hills = new THREE.Mesh(geo, mat);
  hills.name = 'hills';
  hills.matrixAutoUpdate = false;
  hills.frustumCulled = false;

  let cachedSun = null;
  let cachedHemi = null;
  let cachedScene = null;
  const _tmpDir = new THREE.Vector3();

  hills.onBeforeRender = (_renderer, scene) => {
    if (!scene) return;
    if (scene !== cachedScene) {
      cachedScene = scene;
      cachedSun = scene.getObjectByName('trackSun') || null;
      cachedHemi = scene.getObjectByName('trackHemi') || null;
    }
    if (scene.fog && scene.fog.color) {
      const fc = scene.fog.color;
      uniforms.uHazeColor.value.set(fc.r, fc.g, fc.b);
    }
    if (cachedSun && cachedSun.isDirectionalLight) {
      _tmpDir.copy(cachedSun.position);
      if (cachedSun.target) _tmpDir.sub(cachedSun.target.position);
      const dLen = _tmpDir.length();
      if (dLen > 0.001) uniforms.uSunDir.value.copy(_tmpDir).divideScalar(dLen);
      const sc = cachedSun.color;
      const si = clamp(cachedSun.intensity * 0.48, 0.30, 2.95);
      uniforms.uSunColor.value.set(sc.r * si, sc.g * si, sc.b * si);
    }
    if (cachedHemi && cachedHemi.isLight) {
      const hc = cachedHemi.color;
      const hg = cachedHemi.groundColor;
      const hi = clamp(cachedHemi.intensity * 1.15, 0.38, 1.85);
      if (hc) {
        uniforms.uHemiSky.value.set(hc.r * hi, hc.g * hi, hc.b * hi);
        uniforms.uSkyColor.value.set(
          lerp(uniforms.uHazeColor.value.x, hc.r * 0.92, 0.55),
          lerp(uniforms.uHazeColor.value.y, hc.g * 0.96, 0.55),
          lerp(uniforms.uHazeColor.value.z, hc.b * 1.08, 0.55),
        );
      }
      if (hg) uniforms.uHemiGnd.value.set(hg.r * hi, hg.g * hi, hg.b * hi);
    }
  };

  group.add(hills);
  own.push(geo, mat);
  stats.hillsTris = triCount;
  return hills;
}
