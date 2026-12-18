// Drive-mode physical driving FX:
//   1. Titanium plank bottoming sparks (physics-driven ride-height/plank force + tarmac bounce)
//   2. Per-wheel tyre smoke on braking lock-up & rear traction wheelspin (suppressed when wet)
//   3. Front-hub carbon-carbon brake dust puffs under heavy high-speed braking
//   4. Per-wheel gravel, grass, and kerb dust plumes plus flying gravel stones & turf clods
//   5. Tumbling carbon-fibre & bodywork debris shards + impact spark burst on wall/car contact
//   6. Animated central tailpipe exhaust heat haze & subtle downshift overrun pulse
//
// Interface expected by js/drive/view.js:
//   createDriveFX({ scene, camera, renderer, world, quality, isNight, list, player, track })
//     -> { update(dt, { camera, camName, wet }), event(e), setQuality(q), stats(), dispose() }
import * as THREE from 'three';
import { SPEC_2026 } from './physics/config.js';
import { teamById } from '../data/season.js';

const TIERS = {
  low:  { sparks: 180, puffs: 150, debris: 140, skids: 500 },
  med:  { sparks: 420, puffs: 400, debris: 300, skids: 900 },
  high: { sparks: 760, puffs: 900, debris: 520, skids: 1400 },
};

// Car-local reference coordinates (+Z forward, +X left, +Y up, origin on ground mid-wheelbase)
const WHEEL_POS = [
  { x:  SPEC_2026.trackF * 0.5, y: 0.04, z:  SPEC_2026.a, front: true,  side:  1 }, // 0 FL
  { x: -SPEC_2026.trackF * 0.5, y: 0.04, z:  SPEC_2026.a, front: true,  side: -1 }, // 1 FR
  { x:  SPEC_2026.trackR * 0.5, y: 0.04, z: -SPEC_2026.b, front: false, side:  1 }, // 2 RL
  { x: -SPEC_2026.trackR * 0.5, y: 0.04, z: -SPEC_2026.b, front: false, side: -1 }, // 3 RR
];
const BRAKE_HUB_POS = [
  { x:  0.84, y: 0.36, z:  1.83, side:  1 }, // FL wheel face / brake duct vent
  { x: -0.84, y: 0.36, z:  1.83, side: -1 }, // FR wheel face / brake duct vent
  { x:  0.78, y: 0.36, z: -1.56, side:  1 }, // RL wheel face
  { x: -0.78, y: 0.36, z: -1.56, side: -1 }, // RR wheel face
];
// Central tailpipe exit directly above rear rain-light housing (y=0.315, z=-2.39) and below rear wing pylon
const EXHAUST_LOCAL = { x: 0.0, y: 0.505, z: -2.27 };
// Engine cover / sidepod louvre emitter anchors for dark oily damaged-car smoke
const ENGINE_SMOKE_LOCAL = [
  { x:  0.00, y: 0.72, z: -0.68 }, // airbox / engine cover dorsal spine
  { x:  0.42, y: 0.54, z: -0.45 }, // left radiator louvre
  { x: -0.42, y: 0.54, z: -0.45 }, // right radiator louvre
];

// Puff material profiles:
//   0 = tyre smoke (dense white-grey, silky volumetric forward-scatter, buoyant)
//   1 = carbon brake dust (dark charcoal-graphite, gritty, tight radial burst)
//   2 = gravel dust (warm stony tan/brown-grey, mineral grain, settles slightly)
//   3 = grass & turf mist (olive-green & dark loam soil, organic grain)
//   4 = kerb dust (subtle pale mineral puff)
//   5 = damaged-car oily smoke (thick dark charcoal/soot, buoyant curling plume)
// Debris kinds: 0 = carbon shard, 1 = painted bodywork splinter, 2 = gravel stone, 3 = grass/turf clod

const PF_STRIDE = 24;
const AI_MAX_SLOTS = 24;
const SMOKE_TILE = 64;
const SMOKE_GRID = 4;
const SMOKE_ATLAS_SIZE = SMOKE_TILE * SMOKE_GRID; // 256x256 (16 evolving 3D frames)
const CURL_TEX_SIZE = 128;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function sstep(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
function rand(a, b) { return a + Math.random() * (b - a); }

// ---------------------------------------------------------------------------
// 0. Procedural 6-Way Lit 16-Frame Volumetric Flipbook & Curl-Noise Textures
//    100% original code generated once on CPU at load (cached module-level).
// ---------------------------------------------------------------------------

let cachedSmokeTextures = null;

function hash3u(x, y, z, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647) + Math.imul(seed | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function hash2u(x, y, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicGrad2D(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const dotG = (ix, iy, dx, dy) => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    const a = hash2u(wx, wy, seed) * Math.PI * 2;
    return Math.cos(a) * dx + Math.sin(a) * dy;
  };
  const a = dotG(xi, yi, xf, yf);
  const b = dotG(xi + 1, yi, xf - 1, yf);
  const c = dotG(xi, yi + 1, xf, yf - 1);
  const d = dotG(xi + 1, yi + 1, xf - 1, yf - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.45;
}

function buildSmokeTextureSet() {
  if (cachedSmokeTextures) return cachedSmokeTextures;

  // A) Precompute compact 24^3 periodic 3D cauliflower Worley + fBm volume LUT
  const LN = 24;
  const lut = new Float32Array(LN * LN * LN);
  const makeWorleyPts = (grid, seed) => {
    const pts = new Float32Array(grid * grid * grid * 3);
    for (let z = 0, o = 0; z < grid; z++) {
      for (let y = 0; y < grid; y++) {
        for (let x = 0; x < grid; x++, o += 3) {
          pts[o] = x + hash3u(x, y, z, seed);
          pts[o + 1] = y + hash3u(x, y, z, seed + 17);
          pts[o + 2] = z + hash3u(x, y, z, seed + 41);
        }
      }
    }
    return pts;
  };
  const evalWorley3 = (pts, grid, x, y, z) => {
    const fx = x * grid, fy = y * grid, fz = z * grid;
    const ix = fx | 0, iy = fy | 0, iz = fz | 0;
    let best = 9;
    for (let dz = -1; dz <= 1; dz++) {
      const wz = (iz + dz + grid) % grid;
      const sz = iz + dz - wz - fz;
      for (let dy = -1; dy <= 1; dy++) {
        const wy = (iy + dy + grid) % grid;
        const sy = iy + dy - wy - fy;
        for (let dx = -1; dx <= 1; dx++) {
          const wx = (ix + dx + grid) % grid;
          const o = ((wz * grid + wy) * grid + wx) * 3;
          const px = pts[o] + ix + dx - wx - fx;
          const py = pts[o + 1] + sy;
          const pz = pts[o + 2] + sz;
          const d2 = px * px + py * py + pz * pz;
          if (d2 < best) best = d2;
        }
      }
    }
    return 1.0 - Math.min(1.0, Math.sqrt(best));
  };
  const wp1 = makeWorleyPts(3, 19);
  const wp2 = makeWorleyPts(6, 73);
  const wp3 = makeWorleyPts(4, 137);
  for (let z = 0; z < LN; z++) {
    const fz = z / LN;
    for (let y = 0; y < LN; y++) {
      const fy = y / LN;
      for (let x = 0; x < LN; x++) {
        const fx = x / LN;
        const w1 = evalWorley3(wp1, 3, fx, fy, fz);
        const w2 = evalWorley3(wp2, 6, fx, fy, fz);
        const w3 = evalWorley3(wp3, 4, fx + 0.37, fy + 0.19, fz + 0.53);
        // Smooth turbulent vapor field: soft overlapping billows with airy wispy edges (never hard broccoli florets)
        const softFbm = 0.50 + 0.28 * periodicGrad2D(fx * 3 + fz * 1.5, fy * 3 - fz * 1.2, 3, 557)
                             + 0.16 * periodicGrad2D(fx * 6 - fy * 2.0, fz * 6 + fx * 1.5, 6, 677);
        const billow = w1 * 0.44 + w3 * 0.34 + w2 * 0.22;
        const mixVal = billow * 0.54 + clamp(softFbm, 0, 1) * 0.46;
        lut[(z * LN + y) * LN + x] = clamp(0.18 + mixVal * 0.84, 0, 1);
      }
    }
  }

  const sample3D = (x, y, z) => {
    let gx = (x - Math.floor(x)) * LN;
    let gy = (y - Math.floor(y)) * LN;
    let gz = (z - Math.floor(z)) * LN;
    const x0 = gx | 0, y0 = gy | 0, z0 = gz | 0;
    const x1 = x0 + 1 < LN ? x0 + 1 : 0;
    const y1 = y0 + 1 < LN ? y0 + 1 : 0;
    const z1 = z0 + 1 < LN ? z0 + 1 : 0;
    const fx = gx - x0, fy = gy - y0, fz = gz - z0;
    const row00 = (z0 * LN + y0) * LN;
    const row10 = (z0 * LN + y1) * LN;
    const row01 = (z1 * LN + y0) * LN;
    const row11 = (z1 * LN + y1) * LN;
    const c00 = lut[row00 + x0] + (lut[row00 + x1] - lut[row00 + x0]) * fx;
    const c10 = lut[row10 + x0] + (lut[row10 + x1] - lut[row10 + x0]) * fx;
    const c01 = lut[row01 + x0] + (lut[row01 + x1] - lut[row01 + x0]) * fx;
    const c11 = lut[row11 + x0] + (lut[row11 + x1] - lut[row11 + x0]) * fx;
    return (c00 + (c10 - c00) * fy) * (1 - fz) + (c01 + (c11 - c01) * fy) * fz;
  };

  // B) Bake 4x4 (16-frame) 6-way volumetric directional lightmap flipbook:
  //    tSmokeRLU: R = +X (right), G = -X (left), B = +Y (top/sky), A = integrated alpha
  //    tSmokeBDF: R = -Y (bottom/ground), G = +Z (front), B = -Z (back/rim), A = thickness
  //    Each frame evolves 5 asymmetric swirling billowing lobes strictly inside r <= 0.84
  //    so tile borders have strictly 0 alpha (impossible to show square quad edges).
  const S = SMOKE_ATLAS_SIZE;
  const rluData = new Uint8Array(S * S * 4);
  const bdfData = new Uint8Array(S * S * 4);
  const DIRS = [
    [ 1,  0,  0], // +X right
    [-1,  0,  0], // -X left
    [ 0,  1,  0], // +Y top
    [ 0, -1,  0], // -Y bottom
    [ 0,  0,  1], // +Z front (toward camera)
    [ 0,  0, -1], // -Z back (away from camera / backlit)
  ];
  // 6 broad overlapping turbulent vapor lobes: [cx, cy, cz, rad, swirlSpeed, spreadRate]
  const LOBES = [
    [ 0.00,  0.04,  0.00, 0.62,  0.42, 0.14], // broad silky central body
    [-0.22, -0.04,  0.10, 0.52, -0.62, 0.18], // left turbulent eddy
    [ 0.23,  0.02, -0.09, 0.52,  0.58, 0.17], // right rolling eddy
    [-0.08, -0.18, -0.06, 0.48, -0.44, 0.16], // soft lower trail
    [ 0.12,  0.20,  0.12, 0.46,  0.74, 0.20], // upper rising wisp
    [-0.16,  0.18, -0.12, 0.44, -0.78, 0.19], // opposing shear wisp
  ];
  const lx = new Float32Array(6);
  const ly = new Float32Array(6);
  const lz = new Float32Array(6);
  const lrInv = new Float32Array(6);

  for (let f = 0; f < 16; f++) {
    const ft = f / 15; // 0 (silky cohesive plume core) -> 1 (sheared wispy dispersing cloud)
    const tx = (f % SMOKE_GRID) * SMOKE_TILE;
    const ty = ((f / SMOKE_GRID) | 0) * SMOKE_TILE;

    // Evolve sub-lobe centers along rolling vortex trajectories (staying strictly inside r < 0.86)
    const ca = Math.cos(ft * 0.96);
    const sa = Math.sin(ft * 0.96);
    const advY = ft * 0.52;
    const erodeBase = 0.08 + 0.34 * ft;
    const scaleBias = 0.86 + 0.20 * Math.sin(ft * Math.PI * 0.62);

    for (let k = 0; k < 6; k++) {
      const L = LOBES[k];
      const ang = ft * L[4];
      const cL = Math.cos(ang), sL = Math.sin(ang);
      const ex = (L[0] * cL - L[1] * sL) * (0.84 + ft * L[5]);
      const ey = (L[0] * sL + L[1] * cL) * (0.84 + ft * L[5]) + ft * 0.03;
      const ez = L[2] * (0.88 + ft * 0.18);
      lx[k] = ex;
      ly[k] = ey;
      lz[k] = ez;
      lrInv[k] = 1.0 / (L[3] * scaleBias);
    }

    const evalDensity = (px, py, pz) => {
      const r2 = px * px + py * py + pz * pz;
      if (r2 >= 0.7396) return 0; // r >= 0.86 strictly zero -> guarantees clean tile margin
      // Smooth overlapping Gaussian-like multi-lobe vapor envelope
      let env = 0;
      for (let k = 0; k < 6; k++) {
        const dx = (px - lx[k]) * lrInv[k];
        const dy = (py - ly[k]) * lrInv[k];
        const dz = (pz - lz[k]) * lrInv[k];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 1.0) {
          const t = 1.0 - d2;
          env += t * t * t;
        }
      }
      if (env <= 0.0015) return 0;
      // Wide silky radial feather from r = 0.14 to exact 0 at r = 0.86 (eliminates round cotton-ball rims)
      const r = Math.sqrt(r2);
      const outer = (1.0 - sstep(0.14, 0.86, r)) * (1.0 - 0.28 * r2);
      const shape = Math.min(1.15, env * 0.78) * outer;
      if (shape <= 0.0015) return 0;

      // Swirling advected 3D turbulence carves soft internal filaments & frayed borders
      const sx = (px * ca - pz * sa) * 0.48;
      const sz = (px * sa + pz * ca) * 0.48;
      const sy = (py - advY) * 0.48;
      const billow = sample3D(sx + 0.5, sy + 0.5, sz + 0.5);
      const d = shape * (0.50 + 0.88 * billow) - erodeBase * (1.0 - billow) * 0.52;
      return d > 0 ? d : 0;
    };

    for (let j = 0; j < SMOKE_TILE; j++) {
      const py = ((j + 0.5) / SMOKE_TILE) * 2.0 - 1.0;
      for (let i = 0; i < SMOKE_TILE; i++) {
        const px = ((i + 0.5) / SMOKE_TILE) * 2.0 - 1.0;
        const r2 = px * px + py * py;
        if (r2 >= 0.7396) continue;
        const zMax = Math.sqrt(0.7396 - r2);
        const stepsZ = 5;
        const dz = (2.0 * zMax) / stepsZ;
        let tau = 0, wSum = 0, cz = 0;
        for (let s = 0; s < stepsZ; s++) {
          const pz = -zMax + (s + 0.5) * dz;
          const d = evalDensity(px, py, pz);
          if (d > 0) {
            tau += d * dz;
            wSum += d;
            cz += pz * d;
          }
        }
        if (tau < 0.003) continue;

        // Softer, wider optical-depth ramp so overlapping sprites merge continuously into one fluid plume
        const alpha = 1.0 - Math.exp(-tau * 1.48);
        const midZ = wSum > 1e-4 ? cz / wSum : 0;
        const idx = ((ty + j) * S + (tx + i)) * 4;

        // 6-way directional raymarched optical depth with wide multiple-scattering transmittance falloff
        for (let di = 0; di < 6; di++) {
          const ddx = DIRS[di][0], ddy = DIRS[di][1], ddz = DIRS[di][2];
          const sd = (
            evalDensity(px + ddx * 0.22, py + ddy * 0.22, midZ + ddz * 0.22) +
            evalDensity(px + ddx * 0.48, py + ddy * 0.48, midZ + ddz * 0.48) +
            evalDensity(px + ddx * 0.76, py + ddy * 0.76, midZ + ddz * 0.76)
          ) * 0.20;
          // Wide soft transmittance floor (0.44..1.0) preserves creamy volumetric form without dark cartoon crevices
          const beer = Math.exp(-sd * 1.35);
          const multi = 0.44 + 0.56 * beer;
          const byte = Math.min(255, Math.max(0, (multi * 255 + 0.5) | 0));
          if (di < 3) rluData[idx + di] = byte;
          else bdfData[idx + di - 3] = byte;
        }
        rluData[idx + 3] = Math.min(255, (alpha * 255 + 0.5) | 0);
        bdfData[idx + 3] = Math.min(255, (clamp(tau / 1.55, 0, 1) * 255 + 0.5) | 0);
      }
    }
  }

  const tSmokeRLU = new THREE.DataTexture(rluData, S, S, THREE.RGBAFormat);
  tSmokeRLU.minFilter = THREE.LinearMipmapLinearFilter;
  tSmokeRLU.magFilter = THREE.LinearFilter;
  tSmokeRLU.wrapS = THREE.ClampToEdgeWrapping;
  tSmokeRLU.wrapT = THREE.ClampToEdgeWrapping;
  tSmokeRLU.generateMipmaps = true;
  tSmokeRLU.needsUpdate = true;

  const tSmokeBDF = new THREE.DataTexture(bdfData, S, S, THREE.RGBAFormat);
  tSmokeBDF.minFilter = THREE.LinearMipmapLinearFilter;
  tSmokeBDF.magFilter = THREE.LinearFilter;
  tSmokeBDF.wrapS = THREE.ClampToEdgeWrapping;
  tSmokeBDF.wrapT = THREE.ClampToEdgeWrapping;
  tSmokeBDF.generateMipmaps = true;
  tSmokeBDF.needsUpdate = true;

  // C) Bake 128x128 seamless periodic 2D curl-noise + wispy micro-filament + mineral dust grain
  //    R, G: divergence-free curl displacement (dPsi/dy, -dPsi/dx) mapped into [0..1]
  //    B:    high-frequency wispy turbulent filaments (for close-up smoke detail & edge erosion)
  //    A:    fine dusty particulate grain (for gravel, brake carbon & grass soil mist)
  const CS = CURL_TEX_SIZE;
  const psi = new Float32Array(CS * CS);
  const wisp = new Float32Array(CS * CS);
  const grain = new Float32Array(CS * CS);
  for (let y = 0; y < CS; y++) {
    const v = y / CS;
    for (let x = 0; x < CS; x++) {
      const u = x / CS;
      const i = y * CS + x;
      // Potential field Psi for smooth divergence-free curl
      psi[i] = periodicGrad2D(u * 3, v * 3, 3, 101) * 0.62
             + periodicGrad2D(u * 6, v * 6, 6, 211) * 0.28
             + periodicGrad2D(u * 12, v * 12, 12, 307) * 0.10;
      // Fibrous wispy micro-detail
      const w0 = periodicGrad2D(u * 5, v * 5, 5, 401);
      const w1 = periodicGrad2D(u * 10 + w0 * 0.45, v * 10 - w0 * 0.35, 10, 503);
      const w2 = periodicGrad2D(u * 20, v * 20, 20, 613);
      wisp[i] = clamp(0.50 + w0 * 0.26 + w1 * 0.24 + w2 * 0.14, 0, 1);
      // Gritty mineral particulate grain
      const g0 = periodicGrad2D(u * 16, v * 16, 16, 709);
      const g1 = periodicGrad2D(u * 32, v * 32, 32, 821);
      const specks = hash2u(x, y, 919);
      grain[i] = clamp(0.46 + g0 * 0.24 + g1 * 0.20 + (specks - 0.5) * 0.34, 0, 1);
    }
  }
  const curlData = new Uint8Array(CS * CS * 4);
  for (let y = 0; y < CS; y++) {
    const ym = (y - 1 + CS) % CS;
    const yp = (y + 1) % CS;
    for (let x = 0; x < CS; x++) {
      const xm = (x - 1 + CS) % CS;
      const xp = (x + 1) % CS;
      const dPsiDx = (psi[y * CS + xp] - psi[y * CS + xm]) * (CS * 0.16);
      const dPsiDy = (psi[yp * CS + x] - psi[ym * CS + x]) * (CS * 0.16);
      // Divergence-free curl = (dPsi/dy, -dPsi/dx)
      const cx = clamp(dPsiDy * 0.5 + 0.5, 0, 1);
      const cy = clamp(-dPsiDx * 0.5 + 0.5, 0, 1);
      const o = (y * CS + x) * 4;
      curlData[o]     = (cx * 255 + 0.5) | 0;
      curlData[o + 1] = (cy * 255 + 0.5) | 0;
      curlData[o + 2] = (wisp[y * CS + x] * 255 + 0.5) | 0;
      curlData[o + 3] = (grain[y * CS + x] * 255 + 0.5) | 0;
    }
  }
  const tSmokeCurl = new THREE.DataTexture(curlData, CS, CS, THREE.RGBAFormat);
  tSmokeCurl.minFilter = THREE.LinearMipmapLinearFilter;
  tSmokeCurl.magFilter = THREE.LinearFilter;
  tSmokeCurl.wrapS = THREE.RepeatWrapping;
  tSmokeCurl.wrapT = THREE.RepeatWrapping;
  tSmokeCurl.generateMipmaps = true;
  tSmokeCurl.needsUpdate = true;

  cachedSmokeTextures = { tSmokeRLU, tSmokeBDF, tSmokeCurl };
  return cachedSmokeTextures;
}

// ---------------------------------------------------------------------------
// 1. Titanium Plank & Impact Sparks (Instanced Velocity-Stretched Ribbons)
// ---------------------------------------------------------------------------

const SPARK_VERT = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aVel;
attribute vec3 aMeta; // x = lifeNorm (0..1), y = widthScale, z = brightness

uniform float uExposure;
uniform float uPixelScale;

varying vec2 vUv;
varying float vHeat;
varying float vBright;

void main() {
  if (aMeta.z <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 head = aPos;
  vec3 streak = aVel * uExposure;
  float sLen = length(streak);
  if (sLen > 2.45) {
    streak *= 2.45 / sLen;
    sLen = 2.45;
  } else if (sLen < 0.08) {
    streak = vec3(0.0, 0.08, 0.0);
    sLen = 0.08;
  }
  vec3 tail = head - streak;
  vec3 mid = mix(tail, head, 0.5);

  vec3 toCam = cameraPosition - mid;
  float dist = max(length(toCam), 0.25);
  vec3 viewDir = toCam / dist;
  vec3 axis = streak / sLen;
  vec3 side = cross(axis, viewDir);
  float sideLen = length(side);
  if (sideLen < 0.02) {
    vec3 upRef = abs(viewDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    side = normalize(cross(upRef, viewDir));
  } else {
    side /= sideLen;
  }

  float pixelW = dist * uPixelScale;
  float halfW = max(0.0135 * aMeta.y, 1.65 * pixelW);
  // Taper slightly toward trailing tail for genuine incandescent comet streak
  float taper = mix(0.48, 1.22, position.y);
  vec3 worldPos = mix(tail, head, position.y) + side * (position.x * 2.0 * halfW * taper);

  // Distance attenuation prevents far spark bursts from blooming into solid blobs
  float farDim = clamp(36.0 / max(dist, 4.0), 0.32, 1.0);
  vUv = vec2(position.x + 0.5, position.y);
  vHeat = 1.0 - aMeta.x;
  vBright = aMeta.z * farDim;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const SPARK_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vHeat;
varying float vBright;

void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float core = exp(-pow(1.0 - across, 2.0) * 11.0);
  float halo = across * across;
  // Brightest incandescent tip at leading head (vUv.y -> 1), glowing ember trail toward tail
  float along = smoothstep(0.0, 0.16, vUv.y) * mix(0.32, 1.0, pow(vUv.y, 1.15));

  // Blackbody titanium spark ramp: white-hot leading tip -> fiery amber-orange gold -> deep ember red
  vec3 hotCore = vec3(1.0, 0.96, 0.78);
  vec3 midGold = vec3(1.0, 0.48, 0.07);
  vec3 coolRed = vec3(0.96, 0.19, 0.02);
  vec3 col = mix(coolRed, midGold, smoothstep(0.0, 0.58, vHeat));
  float tipHot = smoothstep(0.58, 1.0, vUv.y) * smoothstep(0.42, 1.0, vHeat);
  col = mix(col, hotCore, tipHot * (0.45 + 0.55 * core));

  float intensity = (core * 2.55 + halo * 0.72) * along * vBright;
  if (intensity < 0.008) discard;

  gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
}
`;

// ---------------------------------------------------------------------------
// 2. Volumetric 6-Way Lit Soft Particulates (Tyre Smoke, Brake Dust,
//    Gravel/Grass Dust, Damaged-Car Oily Smoke)
// ---------------------------------------------------------------------------

const PUFF_VERT = /* glsl */ `
attribute vec4 aPosSize;   // xyz = world pos, w = radius (m)
attribute vec4 aColorOp;   // rgb = albedo tint, w = opacity
attribute vec4 aAnim;      // x = lifeNorm (0..1), y = rot (rad), z = seed (0..1), w = flipbook frame (0..15)
attribute vec4 aStyle;     // x = stretchX (1..1.8), y = curlAmt, z = grainAmt, w = scatterAmt

uniform vec3 uSunDir;
uniform vec2 uNearFade;
uniform float uMaxScreenRad;
uniform float uFogNear;
uniform float uFogFar;
uniform float uNightFactor;
uniform float uFloodlight;
uniform vec3 uCarFocus;
uniform float uChaseThin;

varying vec2 vUv;
varying vec3 vAlbedo;
varying float vAlpha;
varying float vLife;
varying float vSeed;
varying float vFrame;
varying vec3 vStyle;       // x = curlAmt, y = grainAmt, z = scatterAmt
varying vec3 vSunLocal;
varying vec3 vUpLocal;
varying float vCosSun;
varying float vViewZ;
varying float vRadius;
varying float vFogT;
varying float vFloodPool;

void main() {
  float rad = aPosSize.w;
  if (rad <= 0.001 || aColorOp.w <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 center = aPosSize.xyz;
  vec4 centerMv = viewMatrix * vec4(center, 1.0);
  float viewZ = -centerMv.z;
  if (viewZ <= 0.15) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Overdraw control: cap projected screen coverage per puff near the camera
  float screenRad = rad * projectionMatrix[1][1] / max(viewZ, 0.25);
  float capScale = min(1.0, uMaxScreenRad / max(screenRad, 1e-4));
  float effRad = rad * capScale;
  float overdrawAtten = 1.0 - 0.52 * smoothstep(uMaxScreenRad * 0.72, uMaxScreenRad * 1.55, screenRad);

  // Near-camera fade prevents cockpit/chase white-out
  float nearFade = smoothstep(uNearFade.x, uNearFade.y, viewZ);
  if (nearFade * overdrawAtten <= 0.003) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Gentle chase-lens corridor thinning directly between lens and rear wing so car stays readable
  // Only softens puffs very close to the chase lens (more than 1.1m in front of car focus) so
  // plumes right behind tyres and rising above the rear wing remain full-bodied
  float lensThin = 1.0;
  if (uChaseThin > 0.01) {
    vec4 carMv = viewMatrix * vec4(uCarFocus, 1.0);
    float carZ = -carMv.z;
    if (carZ > 1.8 && viewZ < carZ - 1.10) {
      vec4 carClip = projectionMatrix * carMv;
      vec4 ctrClip = projectionMatrix * centerMv;
      vec2 carNdc = carClip.xy / max(carClip.w, 0.001);
      vec2 ctrNdc = ctrClip.xy / max(ctrClip.w, 0.001);
      float inFront = 1.0 - smoothstep(carZ - 2.6, carZ - 1.10, viewZ);
      float centerHit = 1.0 - smoothstep(0.16, 0.48, length(ctrNdc - carNdc));
      lensThin = 1.0 - uChaseThin * inFront * centerHit;
    }
  }

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 toCam    = normalize(cameraPosition - center);

  float c = cos(aAnim.y);
  float s = sin(aAnim.y);
  vec3 rotRight = camRight * c + camUp * s;
  vec3 rotUp    = -camRight * s + camUp * c;

  // Strong velocity-aligned elongation right off the contact patch (thin, fast-shearing ribbon)
  // relaxing gradually into frayed wispy tendrils as airflow drags & disperses the vapour
  float streakLife = 1.0 - clamp(aAnim.x * 1.18, 0.0, 1.0);
  float streakEase = streakLife * sqrt(max(streakLife, 0.0));
  float stretch = 1.0 + max(0.0, aStyle.x - 1.0) * streakEase;
  float perpPinch = mix(1.0, 0.50, clamp((stretch - 1.0) * 0.48, 0.0, 0.72));
  vec3 worldPos = center
    + rotRight * (position.x * effRad * 2.0 * stretch)
    + rotUp    * (position.y * effRad * 2.0 * perpPinch);

  vec4 mv = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mv;

  // Transform world sun & world up into rotated quad tangent frame so 6-way lighting
  // stays locked to world geometry even while each puff spins organically
  vec3 sunDir = normalize(uSunDir);
  vSunLocal = vec3(dot(sunDir, rotRight), dot(sunDir, rotUp), dot(sunDir, toCam));
  vUpLocal  = vec3(dot(vec3(0.0, 1.0, 0.0), rotRight), dot(vec3(0.0, 1.0, 0.0), rotUp), dot(vec3(0.0, 1.0, 0.0), toCam));

  // Scattering cosine: +1 looking straight toward sun through smoke -> peak Mie silver lining
  vCosSun = dot(sunDir, -toCam);

  // Night stadium floodlight overhead pool modulation (~36m mast spacing along circuit)
  float floodWave = 0.5 + 0.5 * cos(center.x * 0.1745) * cos(center.z * 0.1745);
  float heightDim = clamp(1.08 - max(0.0, center.y - cameraPosition.y) * 0.05, 0.38, 1.08);
  vFloodPool = uNightFactor * (0.28 + 0.72 * pow(floodWave, 1.45)) * heightDim * clamp(uFloodlight * 1.15, 0.28, 0.72);

  float fogT = clamp((viewZ - uFogNear) / max(uFogFar - uFogNear, 1.0), 0.0, 1.0);
  vUv = position.xy + 0.5;
  vAlbedo = aColorOp.rgb;
  vAlpha = aColorOp.w * nearFade * overdrawAtten * lensThin * (1.0 - fogT * 0.68);
  vLife = aAnim.x;
  vSeed = aAnim.z;
  vFrame = aAnim.w;
  vStyle = aStyle.yzw;
  vViewZ = viewZ;
  vRadius = effRad;
  vFogT = fogT;
}
`;

const PUFF_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D tSmokeRLU;
uniform sampler2D tSmokeBDF;
uniform sampler2D tSmokeCurl;
uniform sampler2D tSceneDepth;

uniform vec3 uSunRadiance;
uniform vec3 uSkyTopColor;
uniform vec3 uSkyHorizColor;
uniform vec3 uGroundColor;
uniform vec3 uFogColor;
uniform vec2 uDepthInvSize;
uniform vec2 uCamNearFar;
uniform float uHasDepth;
uniform float uTime;
uniform float uNightFactor;

varying vec2 vUv;
varying vec3 vAlbedo;
varying float vAlpha;
varying float vLife;
varying float vSeed;
varying float vFrame;
varying vec3 vStyle;       // x = curlAmt, y = grainAmt, z = scatterAmt
varying vec3 vSunLocal;
varying vec3 vUpLocal;
varying float vCosSun;
varying float vViewZ;
varying float vRadius;
varying float vFogT;
varying float vFloodPool;

vec2 tileUv(float idx, vec2 localUv) {
  float col = mod(idx, 4.0);
  float row = floor(idx * 0.25);
  // Strict inset inside each 64x64 cell prevents bilinear bleed from neighboring frames
  vec2 safe = clamp(localUv, vec2(0.024), vec2(0.976));
  return (vec2(col, row) + safe) * 0.25;
}

void main() {
  if (vAlpha <= 0.002) discard;

  vec2 centered = vUv * 2.0 - 1.0;
  float r = length(centered);
  if (r >= 0.99) discard;

  float curlAmt = vStyle.x;
  float grainAmt = vStyle.y;
  float scatterAmt = vStyle.z;

  // Decouple internal turbulent pattern orientation from velocity-stretch quad axis so adjacent
  // stretched sprites merge into one organic plume without ever repeating the same stamp
  float uvAng = vSeed * 6.2831853 + (vSeed - 0.5) * 1.95 * vLife;
  float uC = cos(uvAng);
  float uS = sin(uvAng);
  vec2 texCentered = vec2(centered.x * uC - centered.y * uS, centered.x * uS + centered.y * uC);
  vec2 texUv = texCentered * 0.5 + 0.5;

  // Animated dual-scale divergence-free curl-noise distortion so plumes shear, churn & shred over life
  vec2 cUv1 = texUv * 1.25 + vec2(vSeed * 7.13 + uTime * 0.055, vSeed * 3.71 - vLife * 0.58);
  vec2 cUv2 = texUv * 2.65 + vec2(-vLife * 0.42 + vSeed * 11.4, vSeed * 5.29 + uTime * 0.095);
  vec4 c1 = texture2D(tSmokeCurl, cUv1);
  vec4 c2 = texture2D(tSmokeCurl, cUv2);
  vec2 curlVec = (c1.rg * 2.0 - 1.0) * 0.64 + (c2.rg * 2.0 - 1.0) * 0.36;

  // Mask curl smoothly to zero near outer rim so warped UVs never clip against quad edges
  float rimGuard = 1.0 - smoothstep(0.42, 0.88, r);
  float warpStr = (0.032 + 0.125 * vLife) * curlAmt * rimGuard;
  vec2 warpedUv = texUv + curlVec * warpStr;

  // Smooth dual-frame flipbook interpolation (16 evolving 3D turbulent frames)
  float fClamp = clamp(vFrame, 0.0, 15.0);
  float f0 = floor(fClamp);
  float f1 = min(f0 + 1.0, 15.0);
  float fBlend = fract(fClamp);

  vec2 uv0 = tileUv(f0, warpedUv);
  vec2 uv1 = tileUv(f1, warpedUv);
  vec4 rlu = mix(texture2D(tSmokeRLU, uv0), texture2D(tSmokeRLU, uv1), fBlend);
  vec4 bdf = mix(texture2D(tSmokeBDF, uv0), texture2D(tSmokeBDF, uv1), fBlend);

  float rawAlpha = rlu.a;
  if (rawAlpha <= 0.004) discard;

  // Micro-filament wispy detail (silky tyre vapour) + gritty mineral grain (gravel/brake/grass)
  float wispDetail = mix(c1.b, c2.b, 0.52);
  float grainDetail = mix(c1.a, c2.a, 0.55);
  float micro = mix(wispDetail, grainDetail, grainAmt);

  // Progressive noise-driven edge erosion as the puff ages: threshold climbs over life so outer
  // silhouettes fray and shear into translucent wispy tendrils rather than fading as round discs
  float softBase = pow(rawAlpha, 1.38);
  float wispField = mix(micro, c2.b, 0.42 * (1.0 - grainAmt));
  float densityField = softBase * (0.50 + 0.76 * wispField) + (wispField - 0.50) * 0.28 * softBase;
  float lifeErode = pow(vLife, 0.96);
  float erodeLo = mix(0.04, 0.62 + 0.16 * curlAmt, lifeErode);
  float erodeHi = min(1.0, erodeLo + mix(0.54, 0.24, vLife));
  float shaped = smoothstep(erodeLo, erodeHi, densityField);
  float outerSafe = 1.0 - smoothstep(0.58, 0.95, r);
  float density = shaped * outerSafe;
  if (density <= 0.003) discard;

  // True soft-particle scene-depth fade against road, kerbs, walls & bodywork
  float depthFade = 1.0;
  if (uHasDepth > 0.5) {
    vec2 dUv = clamp(gl_FragCoord.xy * uDepthInvSize, vec2(0.0005), vec2(0.9995));
    float rawD = texture2D(tSceneDepth, dUv).r;
    if (rawD < 0.99992) {
      float zNdc = rawD * 2.0 - 1.0;
      float sceneZ = (2.0 * uCamNearFar.x * uCamNearFar.y)
        / max(1e-4, uCamNearFar.y + uCamNearFar.x - zNdc * (uCamNearFar.y - uCamNearFar.x));
      float softDist = clamp(vRadius * 0.72, 0.12, 1.15);
      depthFade = smoothstep(0.0, softDist, max(0.0, sceneZ - vViewZ));
    }
  }

  float finalAlpha = clamp(density * vAlpha * depthFade, 0.0, 0.72);
  if (finalAlpha <= 0.0025) discard;

  float thickness = bdf.a;

  // Rotate sun & world-up vectors into decoupled texture UV basis so 6-way shading stays world-locked
  vec3 sunTex = vec3(
    vSunLocal.x * uC - vSunLocal.y * uS,
    vSunLocal.x * uS + vSunLocal.y * uC,
    vSunLocal.z
  );
  vec3 upTex = vec3(
    vUpLocal.x * uC - vUpLocal.y * uS,
    vUpLocal.x * uS + vUpLocal.y * uC,
    vUpLocal.z
  );

  // ---- 6-Way Volumetric Direct Sun Illumination (soft, wide multiple-scattering falloff) ----
  vec3 sw = sunTex * sunTex;
  float sunX = sunTex.x > 0.0 ? rlu.r : rlu.g;
  float sunY = sunTex.y > 0.0 ? rlu.b : bdf.r;
  float sunZ = sunTex.z > 0.0 ? bdf.g : bdf.b;
  float sunTrans = sunX * sw.x + sunY * sw.y + sunZ * sw.z;
  // Wide soft transmittance for airy rubber smoke; deeper absorption retained for matte soot/dust
  float sunSoft = mix(sunTrans, sqrt(max(sunTrans, 0.001)), 0.48 * scatterAmt);
  float sunDirect = mix(sunTrans * sunTrans, sunSoft, 0.74 + 0.22 * scatterAmt);
  // Subtle micro-relief (never grainy/crunchy on tyre smoke)
  float microRelief = mix(0.94 + 0.12 * micro, 0.88 + 0.22 * micro, grainAmt);

  // Henyey-Greenstein Mie forward scattering toward sun (soft warm silver-lined thin wisps)
  float g = 0.52;
  float g2 = g * g;
  float hgDen = max(1.0 + g2 - 2.0 * g * clamp(vCosSun, -1.0, 1.0), 0.11);
  float hg = (1.0 - g2) / (12.5663706 * hgDen * sqrt(hgDen));
  float thinEdge = (1.0 - thickness * 0.45) * mix(bdf.b, sunTrans, 0.45);
  float fwdScatter = clamp(hg * 0.68, 0.0, 1.25) * thinEdge * scatterAmt;

  // ---- 6-Way World-Anchored Sky-Probe & Ground-Bounce Ambient ----
  vec3 uw = upTex * upTex;
  float skyTop = (upTex.y > 0.0 ? rlu.b : bdf.r) * uw.y
               + (upTex.x > 0.0 ? rlu.r : rlu.g) * uw.x
               + (upTex.z > 0.0 ? bdf.g : bdf.b) * uw.z;
  float skyBot = (upTex.y > 0.0 ? bdf.r : rlu.b) * uw.y
               + (upTex.x > 0.0 ? rlu.g : rlu.r) * uw.x
               + (upTex.z > 0.0 ? bdf.b : bdf.g) * uw.z;
  float skySide = 0.5 * (rlu.r + rlu.g);

  // Authentic 6-way self-shadow sculpting so smoke reads as scene-lit vapour instead of flat white blobs
  float shadowFloor = mix(0.36, 0.58, scatterAmt);
  float coreSelfShadow = mix(1.0, shadowFloor + (1.0 - shadowFloor) * skyTop, thickness * mix(0.86, 0.58, scatterAmt));

  vec3 ambLight = uSkyTopColor * (0.30 + 0.70 * skyTop) * 0.56
                + uSkyHorizColor * (0.34 + 0.66 * skySide) * 0.30
                + uGroundColor * (0.28 + 0.72 * skyBot) * 0.22;

  // Night stadium floodlights: overhead cool-halide pool key + subtle warm asphalt bounce (never chalky white)
  vec3 nightFlood = vec3(0.0);
  if (uNightFactor > 0.01) {
    float overhead = 0.08 + 0.92 * pow(skyTop, 1.35);
    float sideRim = 0.14 + 0.86 * (1.0 - thickness * 0.54) * skySide;
    vec3 hmiTop = vec3(0.42, 0.47, 0.56) * overhead;
    vec3 warmBounce = vec3(0.15, 0.12, 0.08) * (0.20 + 0.80 * skyBot);
    nightFlood = (hmiTop + vec3(0.15, 0.18, 0.24) * sideRim * scatterAmt + warmBounce) * vFloodPool;
  }

  float nightShade = mix(1.0, 0.68, uNightFactor);
  vec3 totalLight = (uSunRadiance * (sunDirect * 0.80 + fwdScatter * 0.68) + ambLight + nightFlood)
                  * coreSelfShadow * microRelief * nightShade;

  // Atmospheric temperature split on rubber vapour: cool slate-blue in shade, subtle warm silver edge toward sun
  float dayVapor = scatterAmt * (1.0 - uNightFactor);
  float warmMask = smoothstep(0.24, 0.84, clamp(sunDirect * 0.62 + fwdScatter * 0.60, 0.0, 1.0));
  vec3 shadeTint = mix(vec3(1.0), vec3(0.76, 0.84, 0.98), dayVapor);
  vec3 sunTint   = mix(vec3(1.0), vec3(1.04, 1.00, 0.93), dayVapor);
  vec3 tempTint  = mix(shadeTint, sunTint, warmMask);

  vec3 litCol = vAlbedo * totalLight * tempTint;
  litCol = mix(litCol, uFogColor, vFogT * 0.78);

  // Premultiplied alpha output matches CustomBlending (One, OneMinusSrcAlpha)
  gl_FragColor = vec4(litCol * finalAlpha, finalAlpha);
}
`;

// ---------------------------------------------------------------------------
// 3. Tumbling 3D Solid Debris (Carbon Shards, Painted Splinters, Gravel, Turf)
// ---------------------------------------------------------------------------

function makeShardGeometry() {
  // Asymmetric jagged 6-corner splinter polygon (irregular jagged silhouette for shattered
  // carbon-fibre strips, pebbles, and torn turf clods — never symmetric diamond kites)
  const ring = [
    [ 0.54,  0.03, -0.14],
    [ 0.22,  0.06,  0.48],
    [-0.14,  0.02,  0.58],
    [-0.50,  0.05,  0.12],
    [-0.36, -0.01, -0.44],
    [ 0.18,  0.02, -0.52],
  ];
  const top = [0.04, 0.24, 0.06];
  const bot = [-0.05, -0.20, -0.04];
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    out.push(top[0], top[1], top[2], b[0], b[1], b[2], a[0], a[1], a[2]);
    out.push(bot[0], bot[1], bot[2], a[0], a[1], a[2], b[0], b[1], b[2]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// 4. Exhaust Heat Haze Plume (Animated Thermal Convection Shimmer + Overrun)
// ---------------------------------------------------------------------------

function makeHeatPlumeGeometry() {
  // Crossed 3-fin tapered volumetric plume behind central tailpipe (+Z = 0 at pipe tip, -Z = 1.75 m aft)
  const segs = 14;
  const fins = 3;
  const positions = [];
  const uvs = [];
  const indices = [];
  let vBase = 0;

  for (let f = 0; f < fins; f++) {
    const ang = (f * Math.PI) / fins;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs; // 0 at exhaust exit -> 1 at plume tail
      const z = -t * 1.75;
      const r = 0.055 + t * 0.20 + t * t * 0.09;
      positions.push(ca * -r, sa * -r, z);
      uvs.push(0, t);
      positions.push(ca * r, sa * r, z);
      uvs.push(1, t);
    }
    for (let i = 0; i < segs; i++) {
      const a = vBase + i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    vBase += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const HEAT_VERT = /* glsl */ `
uniform float uTime;
uniform float uBuoyancy;  // stronger upward curl at idle / low speed
uniform float uTurbulence;

varying vec2 vUv;
varying float vFresnel;

void main() {
  float t = uv.y; // 0 at exhaust mouth -> 1 aft
  vec3 p = position;

  // Natural convective rise when stationary/slow, pulled flat into slipstream at high speed
  p.y += (0.04 + uBuoyancy * 0.44) * (t * t);

  // High-frequency turbulent exhaust jet oscillation
  float waveA = sin(t * 18.0 - uTime * 28.0) * 0.026;
  float waveB = cos(t * 31.0 - uTime * 41.0 + 1.7) * 0.014;
  p.x += (waveA + waveB) * t * uTurbulence;
  p.y += (waveA * 0.7 - waveB) * t * uTurbulence;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  // Soft view-angle fade so plume sheets never read as flat cardboard edges
  vec3 viewDir = normalize(-mv.xyz);
  vec3 worldFwd = normalize((modelViewMatrix * vec4(0.0, 0.0, -1.0, 0.0)).xyz);
  vFresnel = 0.35 + 0.65 * (1.0 - abs(dot(viewDir, worldFwd)) * 0.55);
  vUv = uv;

  gl_Position = projectionMatrix * mv;
}
`;

const HEAT_FRAG = /* glsl */ `
uniform float uTime;
uniform float uHeat;      // 0..1 overall thermal shimmer visibility
uniform float uFlowRate;  // convection advection speed
uniform float uOverrun;   // 0..1 brief hot blue-amber exhaust pop on hard downshift
uniform vec3 uSkyTint;

varying vec2 vUv;
varying float vFresnel;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float radial = smoothstep(0.0, 0.82, across);
  float along = smoothstep(0.0, 0.07, vUv.y) * (1.0 - smoothstep(0.18, 1.0, vUv.y));

  // Fine high-frequency mirage refraction bands (anisotropic shear ripples, never solid white steam)
  vec2 q1 = vec2(vUv.x * 7.5 + sin(vUv.y * 12.0 - uTime * 11.0) * 0.45, vUv.y * 14.0 - uTime * uFlowRate);
  vec2 q2 = vec2(vUv.x * 16.0 - 1.7, vUv.y * 28.0 - uTime * (uFlowRate * 1.55));
  float n1 = vnoise(q1);
  float n2 = vnoise(q2);
  // Derivative-like crest sharpness creates optical schlieren / mirage wavelets instead of opaque fog
  float ridge = abs(n1 - n2);
  float caustic = smoothstep(0.16, 0.56, ridge);
  float waveBand = sin((vUv.y * 26.0 - uTime * (uFlowRate * 1.35)) + n1 * 4.5) * 0.5 + 0.5;
  float shimmer = caustic * (0.45 + 0.55 * waveBand) * radial * radial * along * vFresnel * uHeat;

  // Brief downshift overrun blue-amber exhaust flame pop right at the tailpipe lip
  float popEnv = (1.0 - smoothstep(0.01, 0.36, vUv.y)) * pow(radial, 1.8) * uOverrun;
  float popFlicker = 0.65 + 0.35 * vnoise(vec2(vUv.x * 9.0, vUv.y * 14.0 - uTime * 46.0));
  float pop = popEnv * popFlicker;

  float total = shimmer + pop;
  if (total < 0.004) discard;

  // Subtle warm-amber/cool-refractive edge contrast in linear HDR (reads as shimmering hot air, not milky smoke)
  vec3 darkAir = uSkyTint * vec3(0.16, 0.17, 0.20);
  vec3 warmGlint = uSkyTint * vec3(0.68, 0.56, 0.40);
  vec3 hazeCol = mix(darkAir, warmGlint, waveBand * 0.65 + 0.18);
  vec3 flameCol = mix(vec3(2.40, 0.92, 0.16), vec3(0.75, 1.35, 3.10), smoothstep(0.16, 0.0, vUv.y));

  // Keep thermal air shimmer delicate (alpha <= 0.17) while overrun exhaust pop burns crisp HDR orange-blue
  float hazeAlpha = clamp(shimmer * 0.22, 0.0, 0.17);
  float popAlpha = clamp(pop * 0.86, 0.0, 0.90);
  float alpha = clamp(hazeAlpha + popAlpha, 0.0, 0.90);
  vec3 col = mix(hazeCol, flameCol, clamp(popAlpha / max(alpha, 0.001), 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// Main Factory
// ---------------------------------------------------------------------------

export function createDriveFX(ctx = {}) {
  const { scene, world, list, player, track } = ctx;
  const isNight = !!ctx.isNight;
  let curQuality = TIERS[ctx.quality] ? ctx.quality : 'med';

  const group = new THREE.Group();
  group.name = 'drive-fx';
  group.userData.skipMirror = true;
  if (scene) scene.add(group);

  // Max pool sizes built once at high capacity; active tier caps emission & loops cleanly
  const MAX_SPARKS = TIERS.high.sparks;
  const MAX_PUFFS  = TIERS.high.puffs;
  const MAX_DEBRIS = TIERS.high.debris;
  const MAX_SKIDS  = TIERS.high.skids;
  const MAX_SMOKE_COVERAGE = 3.0;

  // Team livery accent colour for painted bodywork splinters on contact
  const playerTeam = player && player.teamId ? teamById[player.teamId] : null;
  const liveryColor = new THREE.Color(playerTeam && playerTeam.color ? playerTeam.color : '#e85d1a');

  // ---- 1. Sparks Pool & Instanced Mesh ----
  // Stride 10: x y z vx vy vz age life groundY widthScale
  const spData = new Float32Array(MAX_SPARKS * 10);
  const spBounce = new Uint8Array(MAX_SPARKS);
  const spPosArr = new Float32Array(MAX_SPARKS * 3);
  const spVelArr = new Float32Array(MAX_SPARKS * 3);
  const spMetaArr = new Float32Array(MAX_SPARKS * 3);
  let spHead = 0;

  const spGeo = new THREE.InstancedBufferGeometry();
  spGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0,
     0.5, 0, 0,
     0.5, 1, 0,
    -0.5, 1, 0,
  ], 3));
  spGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const aSpPos = new THREE.InstancedBufferAttribute(spPosArr, 3);
  const aSpVel = new THREE.InstancedBufferAttribute(spVelArr, 3);
  const aSpMeta = new THREE.InstancedBufferAttribute(spMetaArr, 3);
  aSpPos.setUsage(THREE.DynamicDrawUsage);
  aSpVel.setUsage(THREE.DynamicDrawUsage);
  aSpMeta.setUsage(THREE.DynamicDrawUsage);
  spGeo.setAttribute('aPos', aSpPos);
  spGeo.setAttribute('aVel', aSpVel);
  spGeo.setAttribute('aMeta', aSpMeta);
  spGeo.instanceCount = 0;

  const spMat = new THREE.ShaderMaterial({
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG,
    uniforms: {
      uExposure: { value: 0.036 },
      uPixelScale: { value: 0.0014 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const spMesh = new THREE.Mesh(spGeo, spMat);
  spMesh.name = 'fx-plank-sparks';
  spMesh.frustumCulled = false;
  spMesh.renderOrder = 26;
  spMesh.visible = false;
  spMesh.userData.skipMirror = true;
  group.add(spMesh);

  // ---- 2. Volumetric 6-Way Lit Soft Puff Pool ----
  // Stride 24: x y z vx vy vz age life r0 r1 cr cg cb maxOp rot rotV seed frame0 stretch curl grain scatter buoy drag
  const smokeTex = buildSmokeTextureSet();
  const pfData = new Float32Array(MAX_PUFFS * PF_STRIDE);
  const pfPosSize = new Float32Array(MAX_PUFFS * 4);
  const pfColorOp = new Float32Array(MAX_PUFFS * 4);
  const pfAnim = new Float32Array(MAX_PUFFS * 4);
  const pfStyle = new Float32Array(MAX_PUFFS * 4);
  let pfHead = 0;

  // Preallocated O(N) 16-bit radix sort buffers & trig LUT for fast zero-alloc puff stepping
  const sortIds = new Int32Array(MAX_PUFFS);
  const sortTmp = new Int32Array(MAX_PUFFS);
  const sortKeys = new Uint16Array(MAX_PUFFS);
  const sortTmpKeys = new Uint16Array(MAX_PUFFS);
  const sortRad = new Float32Array(MAX_PUFFS);
  const sortOp = new Float32Array(MAX_PUFFS);
  const sortViewZ = new Float32Array(MAX_PUFFS);
  const radixCount = new Int32Array(256);
  const SIN_LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) SIN_LUT[i] = Math.sin((i * Math.PI * 2) / 256);
  const RAD_TO_LUT = 256 / (Math.PI * 2);

  const pfGeo = new THREE.InstancedBufferGeometry();
  pfGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0,
  ], 3));
  pfGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const aPfPosSize = new THREE.InstancedBufferAttribute(pfPosSize, 4);
  const aPfColorOp = new THREE.InstancedBufferAttribute(pfColorOp, 4);
  const aPfAnim = new THREE.InstancedBufferAttribute(pfAnim, 4);
  const aPfStyle = new THREE.InstancedBufferAttribute(pfStyle, 4);
  aPfPosSize.setUsage(THREE.DynamicDrawUsage);
  aPfColorOp.setUsage(THREE.DynamicDrawUsage);
  aPfAnim.setUsage(THREE.DynamicDrawUsage);
  aPfStyle.setUsage(THREE.DynamicDrawUsage);
  pfGeo.setAttribute('aPosSize', aPfPosSize);
  pfGeo.setAttribute('aColorOp', aPfColorOp);
  pfGeo.setAttribute('aAnim', aPfAnim);
  pfGeo.setAttribute('aStyle', aPfStyle);
  pfGeo.instanceCount = 0;

  // Lightweight 1x1 dummy depth texture placeholder before first WebGL2 depth snapshot
  const fallbackDepthTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  fallbackDepthTex.needsUpdate = true;

  // Self-contained WebGL2 hardware depth snapshot for true soft-particle intersection fade
  // (works seamlessly on MSAA sceneRTMsaa, single-sample sceneRTSingle, and default FBO)
  const depthProxyTex = new THREE.Texture();
  depthProxyTex.isRenderTargetTexture = true;
  depthProxyTex.generateMipmaps = false;
  depthProxyTex.minFilter = THREE.NearestFilter;
  depthProxyTex.magFilter = THREE.NearestFilter;
  let depthSnapFbo = null;
  let depthSnapGlTex = null;
  let depthSnapW = 0;
  let depthSnapH = 0;
  let depthSnapFmt = 0;
  let depthSnapSrcFbo = undefined;
  let depthSnapChecked = false;
  let depthSnapFailed = false;
  let depthSnapGl = null;
  let softDepthReady = false;

  const pfMat = new THREE.ShaderMaterial({
    vertexShader: PUFF_VERT,
    fragmentShader: PUFF_FRAG,
    uniforms: {
      tSmokeRLU: { value: smokeTex.tSmokeRLU },
      tSmokeBDF: { value: smokeTex.tSmokeBDF },
      tSmokeCurl: { value: smokeTex.tSmokeCurl },
      tSceneDepth: { value: fallbackDepthTex },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
      uSunRadiance: { value: new THREE.Color(isNight ? 0.08 : 1.05, isNight ? 0.10 : 1.00, isNight ? 0.15 : 0.92) },
      uSkyTopColor: { value: new THREE.Color(isNight ? 0.04 : 0.38, isNight ? 0.05 : 0.50, isNight ? 0.09 : 0.68) },
      uSkyHorizColor: { value: new THREE.Color(isNight ? 0.05 : 0.52, isNight ? 0.06 : 0.60, isNight ? 0.10 : 0.70) },
      uGroundColor: { value: new THREE.Color(isNight ? 0.03 : 0.16, isNight ? 0.035 : 0.16, isNight ? 0.045 : 0.15) },
      uFogColor: { value: new THREE.Color(isNight ? 0x0b1018 : 0x7e94a8) },
      uFogNear: { value: 60 },
      uFogFar: { value: 900 },
      uNearFade: { value: new THREE.Vector2(1.4, 3.6) },
      uMaxScreenRad: { value: 0.42 },
      uDepthInvSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uCamNearFar: { value: new THREE.Vector2(0.5, 9000.0) },
      uHasDepth: { value: 0.0 },
      uTime: { value: 0.0 },
      uNightFactor: { value: isNight ? 1.0 : 0.0 },
      uFloodlight: { value: isNight ? 0.35 : 0.0 },
      uCarFocus: { value: new THREE.Vector3() },
      uChaseThin: { value: 0.42 },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    side: THREE.FrontSide,
    fog: false,
  });

  function snapshotSceneDepth(renderer, camera) {
    const pu = pfMat && pfMat.uniforms;
    if (depthSnapFailed || !renderer || !camera || !pu || !pu.uHasDepth) return;
    if (curQuality === 'low') {
      softDepthReady = false;
      pu.uHasDepth.value = 0.0;
      fxStats.softDepth = false;
      return;
    }
    const gl = renderer.getContext();
    if (!gl || typeof gl.blitFramebuffer !== 'function') {
      depthSnapFailed = true;
      softDepthReady = false;
      pu.uHasDepth.value = 0.0;
      fxStats.softDepth = false;
      return;
    }
    depthSnapGl = gl;
    const curRT = renderer.getRenderTarget();
    // Never blit DEPTH_BUFFER_BIT out of the default framebuffer (FBO 0) or a depthless RT:
    // WebGL2 does not expose FBO 0's internal depth/stencil format (ANGLE/EGL commonly backs it
    // with packed DEPTH24_STENCIL8 even when stencil:false), causing GL_INVALID_OPERATION on blit.
    // Skip cleanly for this draw without latching depthSnapFailed so offscreen RTs keep soft depth.
    if (!curRT || !curRT.depthBuffer) {
      softDepthReady = false;
      pu.uHasDepth.value = 0.0;
      if (pu.tSceneDepth) pu.tSceneDepth.value = fallbackDepthTex;
      fxStats.softDepth = false;
      return;
    }
    const w = curRT.width;
    const h = curRT.height;
    if (w < 2 || h < 2) return;

    const rtp = renderer.properties.get(curRT);
    const drawFbo = (curRT.samples > 0 && rtp.__webglMultisampledFramebuffer)
      ? rtp.__webglMultisampledFramebuffer
      : rtp.__webglFramebuffer;
    if (!drawFbo || drawFbo === depthSnapFbo) {
      softDepthReady = false;
      pu.uHasDepth.value = 0.0;
      if (pu.tSceneDepth) pu.tSceneDepth.value = fallbackDepthTex;
      fxStats.softDepth = false;
      return;
    }

    const prevDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const prevRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);

    // Detect matching depth internalformat when target dimensions or draw FBO change
    let wantFmt = depthSnapFmt || gl.DEPTH_COMPONENT24;
    if (w !== depthSnapW || h !== depthSnapH || drawFbo !== depthSnapSrcFbo || !depthSnapFbo) {
      const prevRb = gl.getParameter(gl.RENDERBUFFER_BINDING);
      const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D);

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawFbo);
      const attType = gl.getFramebufferAttachmentParameter(
        gl.READ_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE
      );
      if (!attType || attType === gl.NONE) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);
        softDepthReady = false;
        pu.uHasDepth.value = 0.0;
        if (pu.tSceneDepth) pu.tSceneDepth.value = fallbackDepthTex;
        fxStats.softDepth = false;
        return;
      }
      if (attType === gl.RENDERBUFFER) {
        const rb = gl.getFramebufferAttachmentParameter(
          gl.READ_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME
        );
        if (rb) {
          gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
          wantFmt = gl.getRenderbufferParameter(gl.RENDERBUFFER, gl.RENDERBUFFER_INTERNAL_FORMAT) || gl.DEPTH_COMPONENT24;
          gl.bindRenderbuffer(gl.RENDERBUFFER, prevRb);
        }
      } else if (curRT.depthTexture) {
        const dt = curRT.depthTexture;
        if (dt.format === THREE.DepthStencilFormat) {
          wantFmt = dt.type === THREE.FloatType ? gl.DEPTH32F_STENCIL8 : gl.DEPTH24_STENCIL8;
        } else if (dt.type === THREE.FloatType) {
          wantFmt = gl.DEPTH_COMPONENT32F;
        } else if (dt.type === THREE.UnsignedShortType) {
          wantFmt = gl.DEPTH_COMPONENT16;
        } else {
          wantFmt = gl.DEPTH_COMPONENT24;
        }
      } else {
        wantFmt = gl.DEPTH_COMPONENT24;
      }
      const stType = gl.getFramebufferAttachmentParameter(
        gl.READ_FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE
      );
      if (stType && stType !== gl.NONE) {
        if (wantFmt === gl.DEPTH_COMPONENT32F) wantFmt = gl.DEPTH32F_STENCIL8;
        else if (wantFmt !== gl.DEPTH32F_STENCIL8) wantFmt = gl.DEPTH24_STENCIL8;
      }

      if (!depthSnapFbo) depthSnapFbo = gl.createFramebuffer();
      if (!depthSnapGlTex) depthSnapGlTex = gl.createTexture();

      let texFmt = gl.DEPTH_COMPONENT;
      let texType = gl.UNSIGNED_INT;
      let attachPt = gl.DEPTH_ATTACHMENT;
      if (wantFmt === gl.DEPTH24_STENCIL8) {
        texFmt = gl.DEPTH_STENCIL;
        texType = gl.UNSIGNED_INT_24_8;
        attachPt = gl.DEPTH_STENCIL_ATTACHMENT;
      } else if (wantFmt === gl.DEPTH32F_STENCIL8) {
        texFmt = gl.DEPTH_STENCIL;
        texType = gl.FLOAT_32_UNSIGNED_INT_24_8_REV;
        attachPt = gl.DEPTH_STENCIL_ATTACHMENT;
      } else if (wantFmt === gl.DEPTH_COMPONENT32F) {
        texType = gl.FLOAT;
      } else if (wantFmt === gl.DEPTH_COMPONENT16) {
        texType = gl.UNSIGNED_SHORT;
      }

      gl.bindTexture(gl.TEXTURE_2D, depthSnapGlTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, wantFmt, w, h, 0, texFmt, texType, null);
      gl.bindTexture(gl.TEXTURE_2D, prevTex);

      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, depthSnapFbo);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, attachPt, gl.TEXTURE_2D, depthSnapGlTex, 0);
      const status = gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDraw);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);

      if (status !== gl.FRAMEBUFFER_COMPLETE) {
        depthSnapFailed = true;
        softDepthReady = false;
        pu.uHasDepth.value = 0.0;
        if (pu.tSceneDepth) pu.tSceneDepth.value = fallbackDepthTex;
        fxStats.softDepth = false;
        return;
      }

      const tp = renderer.properties.get(depthProxyTex);
      tp.__webglTexture = depthSnapGlTex;
      tp.__webglInit = true;
      depthSnapW = w;
      depthSnapH = h;
      depthSnapFmt = wantFmt;
      depthSnapSrcFbo = drawFbo;
      depthSnapChecked = false;
    }

    // Hardware blit of scene depth into single-sample texture (resolves MSAA cleanly)
    const scissorOn = gl.isEnabled(gl.SCISSOR_TEST);
    if (scissorOn) gl.disable(gl.SCISSOR_TEST);
    if (!depthSnapChecked) while (gl.getError() !== gl.NO_ERROR) { /* drain prior errors once */ }

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, drawFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, depthSnapFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDraw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevRead);
    if (scissorOn) gl.enable(gl.SCISSOR_TEST);

    if (!depthSnapChecked) {
      depthSnapChecked = true;
      if (gl.getError() !== gl.NO_ERROR) {
        depthSnapFailed = true;
        softDepthReady = false;
        pu.uHasDepth.value = 0.0;
        if (pu.tSceneDepth) pu.tSceneDepth.value = fallbackDepthTex;
        fxStats.softDepth = false;
        return;
      }
    }

    if (pu.tSceneDepth) pu.tSceneDepth.value = depthProxyTex;
    if (pu.uDepthInvSize) pu.uDepthInvSize.value.set(1.0 / w, 1.0 / h);
    if (pu.uCamNearFar) pu.uCamNearFar.value.set(camera.near || 0.5, camera.far || 9000.0);
    pu.uHasDepth.value = 1.0;
    softDepthReady = true;
    fxStats.softDepth = true;
  }

  const pfMesh = new THREE.Mesh(pfGeo, pfMat);
  pfMesh.name = 'fx-particulate-puffs';
  pfMesh.frustumCulled = false;
  pfMesh.renderOrder = 16;
  pfMesh.visible = false;
  pfMesh.userData.skipMirror = true;
  pfMesh.onBeforeRender = (renderer, _scene, camera) => {
    if (pfGeo.instanceCount > 0) snapshotSceneDepth(renderer, camera);
  };
  group.add(pfMesh);

  // ---- 3. Tumbling 3D Solid Debris Pool (Carbon Shards, Gravel Stones, Grass Clods) ----
  // Stride 19: x y z vx vy vz rx ry rz avx avy avz sx sy sz age life groundY kind
  const dbData = new Float32Array(MAX_DEBRIS * 19);
  const dbColorR = new Float32Array(MAX_DEBRIS);
  const dbColorG = new Float32Array(MAX_DEBRIS);
  const dbColorB = new Float32Array(MAX_DEBRIS);
  let dbHead = 0;

  const dbGeo = makeShardGeometry();
  const dbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.58,
    metalness: 0.14,
    flatShading: true,
  });
  const dbMesh = new THREE.InstancedMesh(dbGeo, dbMat, MAX_DEBRIS);
  dbMesh.name = 'fx-solid-debris';
  dbMesh.frustumCulled = false;
  dbMesh.castShadow = false;
  dbMesh.receiveShadow = false;
  dbMesh.count = 0;
  dbMesh.visible = false;
  dbMesh.userData.skipMirror = true;
  // Initialize instanceColor buffer once
  const tmpCol = new THREE.Color();
  for (let i = 0; i < MAX_DEBRIS; i++) dbMesh.setColorAt(i, tmpCol.setRGB(0.12, 0.13, 0.15));
  if (dbMesh.instanceColor) dbMesh.instanceColor.needsUpdate = true;
  group.add(dbMesh);

  // ---- 4. Exhaust Heat Haze Plume (Attached to Player Chassis) ----
  const heatGeo = makeHeatPlumeGeometry();
  const heatMat = new THREE.ShaderMaterial({
    vertexShader: HEAT_VERT,
    fragmentShader: HEAT_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uHeat: { value: 0 },
      uBuoyancy: { value: 0.5 },
      uTurbulence: { value: 1.0 },
      uFlowRate: { value: 7.5 },
      uOverrun: { value: 0 },
      uSkyTint: { value: new THREE.Color(isNight ? 0.55 : 0.92, isNight ? 0.58 : 0.94, isNight ? 0.68 : 0.98) },
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
  const heatMesh = new THREE.Mesh(heatGeo, heatMat);
  heatMesh.name = 'fx-exhaust-heat-haze';
  heatMesh.position.set(EXHAUST_LOCAL.x, EXHAUST_LOCAL.y, EXHAUST_LOCAL.z);
  heatMesh.renderOrder = 18;
  heatMesh.frustumCulled = false;
  heatMesh.userData.skipMirror = true;
  heatMesh.userData.worldOnly = true;
  const playerChassis = player && player.car && player.car.group
    ? (player.car.group.getObjectByName('chassis') || player.car.group)
    : null;
  if (playerChassis) playerChassis.add(heatMesh);
  else group.add(heatMesh);

  // ---- 5. Ring-Buffered Tarmac Skid & Crash Scuff Marks (Single Draw Call) ----
  const skidPosArr = new Float32Array(MAX_SKIDS * 4 * 3);
  const skidColArr = new Float32Array(MAX_SKIDS * 4 * 4);
  const skidIdxArr = new Uint16Array(MAX_SKIDS * 6);
  for (let i = 0; i < MAX_SKIDS; i++) {
    const v = i * 4;
    const j = i * 6;
    skidIdxArr[j]     = v;
    skidIdxArr[j + 1] = v + 1;
    skidIdxArr[j + 2] = v + 2;
    skidIdxArr[j + 3] = v;
    skidIdxArr[j + 4] = v + 2;
    skidIdxArr[j + 5] = v + 3;
  }
  const skidGeo = new THREE.BufferGeometry();
  const aSkidPos = new THREE.BufferAttribute(skidPosArr, 3);
  const aSkidCol = new THREE.BufferAttribute(skidColArr, 4);
  aSkidPos.setUsage(THREE.DynamicDrawUsage);
  aSkidCol.setUsage(THREE.DynamicDrawUsage);
  skidGeo.setAttribute('position', aSkidPos);
  skidGeo.setAttribute('color', aSkidCol);
  skidGeo.setIndex(new THREE.BufferAttribute(skidIdxArr, 1));
  skidGeo.setDrawRange(0, 0);
  const skidMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
  });
  const skidMesh = new THREE.Mesh(skidGeo, skidMat);
  skidMesh.name = 'fx-tarmac-skids';
  skidMesh.frustumCulled = false;
  skidMesh.renderOrder = 3;
  skidMesh.visible = false;
  skidMesh.userData.skipMirror = true;
  group.add(skidMesh);
  let skidHead = 0;
  let skidCount = 0;
  let skidDirty = false;
  const skidAnchorX = new Float32Array(4);
  const skidAnchorY = new Float32Array(4);
  const skidAnchorZ = new Float32Array(4);
  const skidAnchorAlpha = new Float32Array(4);
  const skidAnchorValid = new Uint8Array(4);

  // ---- 6. Pooled Impact Flash PointLight (Pre-attached so shaders never recompile mid-lap) ----
  const impactLight = new THREE.PointLight(0xffcf8a, 0, 12, 2.0);
  impactLight.name = 'fx-impact-flash';
  impactLight.castShadow = false;
  impactLight.position.set(0, -100, 0);
  // Attach directly to scene (not skipMirror group) so probe/mirror passes never drop NUM_POINT_LIGHTS to 0.
  (scene || group).add(impactLight);
  let flashIntensity = 0;

  // Preallocated scratch objects (zero per-frame allocations)
  const mDummy = new THREE.Matrix4();
  const vPos = new THREE.Vector3();
  const vScale = new THREE.Vector3();
  const qRot = new THREE.Quaternion();
  const eRot = new THREE.Euler(0, 0, 0, 'YXZ');
  const vCarFwd = new THREE.Vector3();
  const vCarRight = new THREE.Vector3();
  const vCamFwd = new THREE.Vector3();
  const vSunTmp = new THREE.Vector3();
  const cTmpA = new THREE.Color();
  const cTmpB = new THREE.Color();

  // Cached scene light & sky handles for zero-alloc live lighting/wind sync
  let cachedSun = null;
  let cachedHemi = null;
  let cachedSkyDome = null;
  let sceneLookupTried = false;
  let prevWindX = 0;
  let prevWindY = 0;
  let hasPrevWind = false;
  let windVelX = 1.65;
  let windVelZ = 0.72;

  // Per-system fractional emission accumulators & telemetry stats (all typed arrays, zero per-frame allocs)
  const WHEEL_R = [0.355, 0.355, 0.365, 0.365];
  let sparkAcc = 0;
  const smokeAcc = new Float32Array(4);
  const slipHeat = new Float32Array(4);
  const prevWheelX = new Float32Array(4);
  const prevWheelY = new Float32Array(4);
  const prevWheelZ = new Float32Array(4);
  const prevWheelValid = new Uint8Array(4);
  const brakeAcc = new Float32Array(4);
  const surfAcc = new Float32Array(4);
  let dmgAcc = 0;
  let prevPlayerBrk = 0;
  let resetGraceT = 0;
  let aiSparkAcc = 0;
  const aiSmokeAcc = new Float32Array(AI_MAX_SLOTS);
  const aiBrakeAcc = new Float32Array(AI_MAX_SLOTS);
  const aiOffAcc = new Float32Array(AI_MAX_SLOTS);
  const aiDmgAcc = new Float32Array(AI_MAX_SLOTS);
  let overrunFlash = 0;
  let heatClock = 0;
  let simClock = 0;
  let prevHitCount = 0;
  let lastBurstTime = -1;
  let lastScrapeDustTime = -1;
  const fxStats = {
    sparks: 0, puffs: 0, debris: 0, skids: 0, heat: 0,
    flashIntensity: 0, smokeCoverage: 0, quality: curQuality, softDepth: false,
  };

  // ---------------------------------------------------------------------------
  // Spawners
  // ---------------------------------------------------------------------------

  function tierCap() {
    return TIERS[curQuality] || TIERS.med;
  }

  function spawnSpark(x, y, z, vx, vy, vz, life, groundY, widthScale = 1.0, bounced = 0) {
    const cap = tierCap().sparks;
    const idx = spHead % cap;
    spHead = (spHead + 1) % cap;
    const o = idx * 10;
    spData[o] = x;
    spData[o + 1] = y;
    spData[o + 2] = z;
    spData[o + 3] = vx;
    spData[o + 4] = vy;
    spData[o + 5] = vz;
    spData[o + 6] = 0;
    spData[o + 7] = life;
    spData[o + 8] = groundY;
    spData[o + 9] = widthScale;
    spBounce[idx] = bounced ? 1 : 0;
  }

  function stampSkidQuad(x0, y0, z0, x1, y1, z1, halfW, r, g, b, a0, a1) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.04 || len > 5.5) return;
    const inv = 1.0 / len;
    // Perpendicular right vector in XZ plane
    const px = -dz * inv * halfW;
    const pz =  dx * inv * halfW;

    const cap = tierCap().skids;
    const slot = skidHead % cap;
    skidHead = (skidHead + 1) % cap;
    if (skidCount < cap) skidCount++;

    const p = slot * 12;
    const c = slot * 16;
    // Quad vertices: 0=(start-left), 1=(start-right), 2=(end-right), 3=(end-left)
    skidPosArr[p]      = x0 - px; skidPosArr[p + 1]  = y0; skidPosArr[p + 2]  = z0 - pz;
    skidPosArr[p + 3]  = x0 + px; skidPosArr[p + 4]  = y0; skidPosArr[p + 5]  = z0 + pz;
    skidPosArr[p + 6]  = x1 + px; skidPosArr[p + 7]  = y1; skidPosArr[p + 8]  = z1 + pz;
    skidPosArr[p + 9]  = x1 - px; skidPosArr[p + 10] = y1; skidPosArr[p + 11] = z1 - pz;

    skidColArr[c]      = r; skidColArr[c + 1]  = g; skidColArr[c + 2]  = b; skidColArr[c + 3]  = a0;
    skidColArr[c + 4]  = r; skidColArr[c + 5]  = g; skidColArr[c + 6]  = b; skidColArr[c + 7]  = a0;
    skidColArr[c + 8]  = r; skidColArr[c + 9]  = g; skidColArr[c + 10] = b; skidColArr[c + 11] = a1;
    skidColArr[c + 12] = r; skidColArr[c + 13] = g; skidColArr[c + 14] = b; skidColArr[c + 15] = a1;

    skidDirty = true;
    fxStats.skids = skidCount;
  }

  function stampCrashScuff(hx, groundY, hz, bvx, bvz, nx, nz, hasNorm, sev) {
    const vLen = Math.hypot(bvx, bvz);
    let dirX, dirZ;
    if (vLen > 1.5) {
      dirX = bvx / vLen;
      dirZ = bvz / vLen;
    } else if (hasNorm) {
      dirX = -nz;
      dirZ = nx;
    } else {
      dirX = 0;
      dirZ = 1;
    }
    const yMark = groundY + 0.016;
    const count = sev > 0.55 ? 3 : (sev > 0.25 ? 2 : 1);
    for (let k = 0; k < count; k++) {
      const spread = (k - (count - 1) * 0.5) * 0.42;
      const ox = -dirZ * spread + rand(-0.14, 0.14);
      const oz =  dirX * spread + rand(-0.14, 0.14);
      const len = rand(0.95, 2.35) * (0.65 + 0.55 * sev);
      const halfW = rand(0.18, 0.34) * (0.75 + 0.35 * sev);
      const alpha = clamp(0.28 + 0.36 * sev, 0.22, 0.66);
      stampSkidQuad(
        hx + ox - dirX * len * 0.45, yMark, hz + oz - dirZ * len * 0.45,
        hx + ox + dirX * len * 0.55, yMark, hz + oz + dirZ * len * 0.55,
        halfW, 0.035, 0.035, 0.042, alpha * 0.85, alpha * 0.28
      );
    }
  }

  function triggerImpactFlash(hx, hy, hz, normSpd, detached) {
    if (normSpd <= 10.0 && !detached) return;
    const peak = detached
      ? Math.max(9.0, 5.5 + 8.5 * clamp((normSpd - 6.0) / 26.0, 0, 1))
      : (5.5 + 8.5 * clamp((normSpd - 10.0) / 28.0, 0, 1));
    impactLight.position.set(hx, hy + 0.25, hz);
    flashIntensity = Math.min(14.0, Math.max(flashIntensity, peak));
    impactLight.intensity = flashIntensity;
    fxStats.flashIntensity = Math.round(flashIntensity * 100) / 100;
  }

  // Spawn one volumetric 6-way lit puff into the preallocated ring pool
  // Stride 24: x y z vx vy vz age life r0 r1 cr cg cb maxOp rot rotV seed frame0 stretch curl grain scatter buoy drag
  function spawnPuff(
    x, y, z, vx, vy, vz, life, r0, r1, cr, cg, cb, maxOp,
    stretch = 1.0, curlAmt = 0.78, grainAmt = 0.12, scatterAmt = 0.85, buoy = 0.55, dragRate = 1.75
  ) {
    const cap = tierCap().puffs;
    const idx = pfHead % cap;
    pfHead = (pfHead + 1) % cap;
    const o = idx * PF_STRIDE;
    pfData[o] = x;
    pfData[o + 1] = y;
    pfData[o + 2] = z;
    pfData[o + 3] = vx;
    pfData[o + 4] = vy;
    pfData[o + 5] = vz;
    pfData[o + 6] = 0;
    pfData[o + 7] = life;
    pfData[o + 8] = r0;
    pfData[o + 9] = r1;
    pfData[o + 10] = cr;
    pfData[o + 11] = cg;
    pfData[o + 12] = cb;
    pfData[o + 13] = maxOp;
    pfData[o + 14] = Math.random() * Math.PI * 2;
    pfData[o + 15] = rand(-1.35, 1.35);
    pfData[o + 16] = Math.random();
    pfData[o + 17] = Math.random() * 3.5; // start frame in early billowing phase 0..3.5, evolves to 15 over life
    pfData[o + 18] = stretch;
    pfData[o + 19] = curlAmt;
    pfData[o + 20] = grainAmt;
    pfData[o + 21] = scatterAmt;
    pfData[o + 22] = buoy;
    pfData[o + 23] = dragRate;
  }

  function spawnDebris(x, y, z, vx, vy, vz, sx, sy, sz, life, groundY, cr, cg, cb, kind) {
    const cap = tierCap().debris;
    const idx = dbHead % cap;
    dbHead = (dbHead + 1) % cap;
    const o = idx * 19;
    dbData[o] = x;
    dbData[o + 1] = y;
    dbData[o + 2] = z;
    dbData[o + 3] = vx;
    dbData[o + 4] = vy;
    dbData[o + 5] = vz;
    dbData[o + 6] = rand(0, Math.PI * 2);
    dbData[o + 7] = rand(0, Math.PI * 2);
    dbData[o + 8] = rand(0, Math.PI * 2);
    dbData[o + 9] = rand(-18, 18);
    dbData[o + 10] = rand(-18, 18);
    dbData[o + 11] = rand(-18, 18);
    dbData[o + 12] = sx;
    dbData[o + 13] = sy;
    dbData[o + 14] = sz;
    dbData[o + 15] = 0;
    dbData[o + 16] = life;
    dbData[o + 17] = groundY;
    dbData[o + 18] = kind;
    dbColorR[idx] = cr;
    dbColorG[idx] = cg;
    dbColorB[idx] = cb;
  }

  // Transform a car-local point (lx, ly, lz) into world coordinates using heading h
  function localToWorld(carX, carY, carZ, h, lx, ly, lz, out) {
    const sh = Math.sin(h);
    const ch = Math.cos(h);
    // +Z forward = (sh, 0, ch), +X left = (ch, 0, -sh)
    out.x = carX + ch * lx + sh * lz;
    out.y = carY + ly;
    out.z = carZ - sh * lx + ch * lz;
  }

  // ---------------------------------------------------------------------------
  // Event Handler (Wall/Car Contact Carbon Debris + Sparks, Downshift Overrun)
  // ---------------------------------------------------------------------------

  function spawnContactBurst(hx, hy, hz, groundY, bvx, bvz, sev, nx, ny, nz, hasNorm, kind, detached) {
    const tierMul = curQuality === 'high' ? 1.0 : curQuality === 'med' ? 0.65 : 0.35;

    // 1. Shattered carbon-fibre plates & team-livery bodywork splinters
    // Inherit 62-92% of car velocity so shattered shards fly & tumble alongside the chassis
    const shardCount = Math.round((18 + 46 * sev + (detached ? 14 : 0)) * tierMul);
    for (let i = 0; i < shardCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = rand(3.2, 12.5) * (0.55 + 0.65 * sev);
      const kickN = hasNorm ? rand(1.5, 6.5) * (0.5 + 0.5 * sev) : 0;
      const vx = bvx * rand(0.62, 0.92) + Math.cos(ang) * spd + (hasNorm ? nx * kickN : 0);
      const vy = rand(2.6, 9.2) * (0.55 + 0.65 * sev) + (hasNorm ? Math.max(0, ny) * kickN * 0.4 : 0);
      const vz = bvz * rand(0.62, 0.92) + Math.sin(ang) * spd + (hasNorm ? nz * kickN : 0);
      const isPainted = Math.random() < 0.30;
      const base = rand(0.055, 0.185) * (0.75 + 0.40 * sev);
      const longStrip = Math.random() < 0.55;
      const sx = base * (longStrip ? rand(0.45, 0.85) : rand(0.75, 1.30));
      const sy = base * rand(0.08, 0.18);
      const sz = base * (longStrip ? rand(1.35, 2.25) : rand(0.70, 1.25));
      const cr = isPainted ? liveryColor.r : rand(0.05, 0.11);
      const cg = isPainted ? liveryColor.g : rand(0.055, 0.115);
      const cb = isPainted ? liveryColor.b : rand(0.065, 0.13);
      spawnDebris(
        hx + rand(-0.45, 0.45),
        hy + rand(-0.08, 0.45),
        hz + rand(-0.45, 0.45),
        vx, vy, vz,
        sx, sy, sz,
        rand(2.4, 4.6),
        groundY,
        cr, cg, cb,
        isPainted ? 1 : 0
      );
    }

    // 2. Violent metallic/carbon impact spark shower
    const sparkCount = Math.round((28 + 62 * sev) * tierMul);
    for (let i = 0; i < sparkCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = rand(4.5, 16.5) * (0.55 + 0.65 * sev);
      const kickN = hasNorm ? rand(2.0, 8.5) : 0;
      spawnSpark(
        hx + rand(-0.28, 0.28),
        hy + rand(-0.08, 0.34),
        hz + rand(-0.28, 0.28),
        bvx * rand(0.50, 0.86) + Math.cos(ang) * spd + (hasNorm ? nx * kickN : 0),
        rand(1.8, 8.2),
        bvz * rand(0.50, 0.86) + Math.sin(ang) * spd + (hasNorm ? nz * kickN : 0),
        rand(0.32, 0.72),
        groundY,
        rand(1.05, 1.70)
      );
    }

    // 3. Volumetric impact dust / debris-impact burst (tightened so impacts look crisp, not cartoon soot bombs)
    const puffCount = Math.round((5 + 10 * sev) * tierMul);
    for (let i = 0; i < puffCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = rand(1.4, 4.8) * (0.60 + 0.50 * sev);
      const isCar = kind === 'car';
      const oily = isCar && Math.random() < 0.45;
      const dark = oily ? rand(0.10, 0.20) : rand(0.36, 0.50);
      const warm = oily ? 0.98 : 1.04;
      spawnPuff(
        hx + rand(-0.32, 0.32),
        hy + rand(0.02, 0.34),
        hz + rand(-0.32, 0.32),
        bvx * rand(0.36, 0.62) + Math.cos(ang) * spd + (hasNorm ? nx * rand(0.6, 2.6) : 0),
        rand(0.65, 2.20) * (0.65 + 0.42 * sev),
        bvz * rand(0.36, 0.62) + Math.sin(ang) * spd + (hasNorm ? nz * rand(0.6, 2.6) : 0),
        rand(0.85, 1.65),
        rand(0.14, 0.26),
        rand(0.85, 1.55) * (0.80 + 0.34 * sev),
        dark * warm, dark * (oily ? 0.98 : 0.99), dark * (oily ? 1.04 : 0.91),
        clamp(0.24 + 0.26 * sev, 0.22, 0.52),
        1.65,                 // stretch along impact travel
        oily ? 0.88 : 0.72,   // curlAmt
        oily ? 0.28 : 0.82,   // grainAmt
        oily ? 0.32 : 0.48,   // scatterAmt
        oily ? 0.85 : -0.15,  // buoyancy: oily smoke gently lifts, concrete dust settles
        2.15                  // dragRate
      );
    }
    prevHitCount++;
  }

  function event(e) {
    if (!e || !e.type) return;
    if (e.type === 'hit') {
      // Rapier impacts emit both a rich 'contact' event and a legacy 'hit' carrying e.contact;
      // let 'contact' drive the burst so one impact never triggers spawnContactBurst twice.
      if (e.contact) return;
      if ((heatClock - lastBurstTime) <= 0.24) return;
      lastBurstTime = heatClock;
      const strength = clamp(e.strength || 3.0, 1.0, 28.0);
      const sev = clamp((strength - 1.2) / 14.0, 0.22, 1.0);
      const body = world && world.body;
      const hx = e.x != null ? e.x : (body ? body.x : 0);
      const hy = (e.y != null ? e.y : (body ? body.y : 0)) + 0.42;
      const hz = e.z != null ? e.z : (body ? body.z : 0);
      const groundY = e.y != null ? e.y : (body ? body.y : 0);
      const bvx = body ? (body.vx || 0) : 0;
      const bvz = body ? (body.vz || 0) : 0;
      spawnContactBurst(hx, hy, hz, groundY, bvx, bvz, sev, 0, 1, 0, false, e.kind || 'wall', null);
      stampCrashScuff(hx, groundY, hz, bvx, bvz, 0, 0, false, sev);
      triggerImpactFlash(hx, hy, hz, strength * 1.4, false);
    } else if (e.type === 'contact') {
      const body = world && world.body;
      const pt = e.point;
      const nrm = e.normal;
      const hx = pt ? pt[0] : (body ? body.x : 0);
      const hy = pt ? Math.max(pt[1], (body ? body.y : 0) + 0.12) : ((body ? body.y : 0) + 0.38);
      const hz = pt ? pt[2] : (body ? body.z : 0);
      const groundY = body ? (body.y || 0) : Math.max(0, hy - 0.38);
      const bvx = body ? (body.vx || 0) : 0;
      const bvz = body ? (body.vz || 0) : 0;
      const hasNorm = !!(nrm && nrm.length === 3);
      const nx = hasNorm ? nrm[0] : 0;
      const ny = hasNorm ? nrm[1] : 1;
      const nz = hasNorm ? nrm[2] : 0;
      const normSpd = e.speed || 0;
      const scrapeSpd = e.scrapeSpeed || 0;

      // Continuous barrier scrape: crisp sparks + thin fast-shearing concrete/rubber scrape dust
      if (e.scraping && scrapeSpd > 4) {
        const tierMul = curQuality === 'high' ? 1.0 : curQuality === 'med' ? 0.65 : 0.35;
        const sc = Math.max(2, Math.round(clamp(scrapeSpd * 0.35, 2, 14) * tierMul));
        for (let i = 0; i < sc; i++) {
          spawnSpark(
            hx + rand(-0.14, 0.14), hy + rand(-0.08, 0.18), hz + rand(-0.14, 0.14),
            bvx * rand(0.45, 0.80) + nx * rand(1.5, 5.5) + rand(-2.5, 2.5),
            rand(1.2, 5.2),
            bvz * rand(0.45, 0.80) + nz * rand(1.5, 5.5) + rand(-2.5, 2.5),
            rand(0.22, 0.50),
            groundY,
            rand(0.95, 1.50)
          );
        }
        // Thin shearing barrier dust wisps along the wall (never thick crash smoke bombs)
        if ((heatClock - lastScrapeDustTime) > 0.065) {
          lastScrapeDustTime = heatClock;
          const sdNorm = sstep(4, 38, scrapeSpd);
          stampCrashScuff(hx, groundY, hz, bvx, bvz, nx, nz, hasNorm, clamp(0.18 + 0.45 * sdNorm, 0.15, 0.55));
          const dc = Math.max(1, Math.round((1 + 3 * sdNorm) * tierMul));
          for (let i = 0; i < dc; i++) {
            const shade = rand(0.44, 0.58);
            const keep = rand(0.28, 0.42);
            spawnPuff(
              hx + rand(-0.14, 0.14) + (hasNorm ? nx * 0.08 : 0),
              hy + rand(-0.04, 0.22),
              hz + rand(-0.14, 0.14) + (hasNorm ? nz * 0.08 : 0),
              bvx * keep + (hasNorm ? nx * rand(0.4, 1.6) : 0) + rand(-0.4, 0.4),
              rand(0.20, 0.72),
              bvz * keep + (hasNorm ? nz * rand(0.4, 1.6) : 0) + rand(-0.4, 0.4),
              rand(0.48, 0.95),
              rand(0.075, 0.125),
              rand(0.48, 0.88) * (0.78 + 0.32 * sdNorm),
              shade * 1.03, shade * 1.00, shade * 0.94,
              clamp((0.06 + 0.12 * sdNorm), 0.05, 0.18),
              rand(2.60, 3.65),
              0.74,  // curlAmt
              0.52,  // grainAmt (mineral concrete dust + tyre rubber scuff)
              0.55,  // scatterAmt
              0.08,  // gentle settle
              2.55   // fast air drag shear
            );
          }
        }
      }

      // Hard impact burst ONLY for genuine heavy collisions or part detachment (NOT gentle wall scrapes)
      const isHardImpact = normSpd >= 5.5 || (e.damageDelta || 0) > 0.055 || !!e.detached;
      const impSev = clamp((normSpd / 16.0) + ((e.damageDelta || 0) * 2.5) + (e.detached ? 0.45 : 0), 0, 1);
      if (isHardImpact && ((impSev > 0.26 && (heatClock - lastBurstTime) > 0.24) || e.detached)) {
        lastBurstTime = heatClock;
        spawnContactBurst(hx, hy, hz, groundY, bvx, bvz, Math.max(impSev, 0.28), nx, ny, nz, hasNorm, e.kind || 'wall', e.detached);
        stampCrashScuff(hx, groundY, hz, bvx, bvz, nx, nz, hasNorm, Math.max(impSev, 0.30));
      }
      if (normSpd > 10.0 || e.detached) {
        triggerImpactFlash(hx, hy, hz, normSpd, !!e.detached);
      }
    } else if (e.type === 'shift') {
      // Crisp exhaust overrun pulse on aggressive downshift
      if (e.dir < 0) overrunFlash = Math.min(1.0, overrunFlash + 1.0);
    } else if (e.type === 'reset') {
      // Clear stale particles, skid marks, flash light, slip heat, and emission accumulators cleanly on session reset
      spData.fill(0);
      spBounce.fill(0);
      pfData.fill(0);
      dbData.fill(0);
      skidHead = 0;
      skidCount = 0;
      skidDirty = false;
      skidAnchorValid.fill(0);
      skidGeo.setDrawRange(0, 0);
      skidMesh.visible = false;
      flashIntensity = 0;
      impactLight.intensity = 0;
      fxStats.skids = 0;
      fxStats.flashIntensity = 0;
      fxStats.smokeCoverage = 0;
      smokeAcc.fill(0);
      slipHeat.fill(0);
      prevWheelValid.fill(0);
      brakeAcc.fill(0);
      surfAcc.fill(0);
      aiSmokeAcc.fill(0);
      aiBrakeAcc.fill(0);
      aiOffAcc.fill(0);
      aiDmgAcc.fill(0);
      sparkAcc = 0;
      dmgAcc = 0;
      prevPlayerBrk = 0;
      resetGraceT = 0.25;
      spGeo.instanceCount = 0;
      pfGeo.instanceCount = 0;
      dbMesh.count = 0;
      spMesh.visible = false;
      pfMesh.visible = false;
      dbMesh.visible = false;
      overrunFlash = 0;
      lastBurstTime = -1;
      lastScrapeDustTime = -1;
    }
  }

  // ---------------------------------------------------------------------------
  // Per-Frame Emission & Physics Integration
  // ---------------------------------------------------------------------------

  function emitPlayerEffects(dt, wet) {
    const body = world && world.body;
    if (!body || !player || player.hidden || player.out) return;

    const h = body.h || 0;
    const sh = Math.sin(h);
    const ch = Math.cos(h);
    vCarFwd.set(sh, 0, ch);
    vCarRight.set(ch, 0, -sh); // +X left in car frame

    const spd = body.speed || 0;
    const vx = body.vx || 0;
    const vz = body.vz || 0;
    const groundY = body.y || 0;
    const wheels = body.wheels;
    if (resetGraceT > 0) resetGraceT = Math.max(0, resetGraceT - dt);
    // Strong quadratic wet-road smoke suppression: damp tarmac cools rubber dramatically; wet/rain = 0 dry smoke
    const dryRaw = 1.0 - sstep(0.03, 0.28, wet);
    const dryShare = dryRaw * dryRaw;
    const nightAmt = (pfMat && pfMat.uniforms && pfMat.uniforms.uNightFactor) ? pfMat.uniforms.uNightFactor.value : 0;
    const nightOpScale = 1.0 - 0.16 * nightAmt;
    const tierMul = curQuality === 'high' ? 1.0 : curQuality === 'med' ? 0.62 : 0.34;
    const brk = body.brake || 0;
    const thr = body.throttle || 0;
    const brkStomp = Math.max(0, brk - prevPlayerBrk);
    prevPlayerBrk = brk;

    // -----------------------------------------------------------------------
    // A. PLANK BOTTOMING SPARKS (titanium skid block underfloor scraping)
    // -----------------------------------------------------------------------
    const bot = body.bottoming || 0;
    const pForce = body.plankForce || 0;
    const rhFLow = body.rideHeightF != null ? clamp((0.014 - body.rideHeightF) / 0.007, 0, 1) : 0;
    const rhRLow = body.rideHeightR != null ? clamp((0.023 - body.rideHeightR) / 0.013, 0, 1) : 0;
    const kerbScrape = body.onKerb && spd > 36 ? clamp((body.kerbIntensity || 0) * 0.82, 0, 0.90) : 0;
    const highSpdSquat = spd > 56 ? Math.max(rhFLow, rhRLow) * sstep(54, 78, spd) * 0.96 : 0;
    const sparkDrive = Math.max(Math.sqrt(clamp(bot, 0, 1)), clamp(pForce / 3600, 0, 1), kerbScrape, highSpdSquat);

    if (sparkDrive > 0.05 && spd > 22 && dryShare > 0.08) {
      const rate = (120 + 460 * sparkDrive) * sstep(22, 66, spd) * dryShare * tierMul;
      sparkAcc += rate * dt;
      const count = Math.min(36, Math.floor(sparkAcc));
      sparkAcc -= count;

      for (let i = 0; i < count; i++) {
        const frontStrike = rhFLow > rhRLow && Math.random() < 0.25;
        const lz = frontStrike ? rand(0.45, 0.95) : rand(-1.55, -0.82);
        const lx = rand(-0.28, 0.28);
        localToWorld(body.x, groundY, body.z, h, lx, 0.04, lz, vPos);

        const keep = rand(0.24, 0.62);
        const latSpread = rand(-6.8, 6.8) * (0.65 + 0.60 * sparkDrive);
        const svx = vx * keep + ch * latSpread;
        const svy = rand(1.10, 5.40) * (0.60 + 0.65 * sparkDrive);
        const svz = vz * keep - sh * latSpread;

        spawnSpark(
          vPos.x, vPos.y, vPos.z,
          svx, svy, svz,
          rand(0.26, 0.64),
          groundY,
          rand(0.95, 1.65)
        );
      }
    } else {
      sparkAcc = Math.min(sparkAcc, 0.5);
    }

    // -----------------------------------------------------------------------
    // B. PER-WHEEL VOLUMETRIC TYRE SMOKE, CARBON BRAKE DUST & OFF-TRACK PLUMES
    // -----------------------------------------------------------------------
    const invSpd = spd > 0.5 ? (1.0 / spd) : 0;
    const travelX = spd > 0.5 ? (vx * invSpd) : sh;
    const travelZ = spd > 0.5 ? (vz * invSpd) : ch;
    const vHubFwd = body.u != null ? body.u : (vx * sh + vz * ch);

    // Count simultaneously smoking wheels using real physical slip scrub so multi-wheel slides share the cap cleanly
    let activeSmokeWheels = 0;
    for (let i = 0; i < 4; i++) {
      const wh = wheels && wheels[i] ? wheels[i] : null;
      const wSlip = wh ? (wh.slipRatio || 0) : 0;
      const vTread = (wh && wh.omega != null) ? (wh.omega * WHEEL_R[i]) : vHubFwd;
      const vLk = (spd > 6.0 && brk > 0.08) ? Math.max(0, vHubFwd - vTread) : 0;
      const vSp = (i >= 2 && thr > 0.12 && wh && wh.omega > 0) ? Math.max(0, vTread - vHubFwd) : 0;
      const slipA = wh ? Math.abs(wh.slipAngle || 0) : Math.abs(body.slipAngle || 0);
      if ((vLk > 7.0 && -wSlip > 0.22) || (vSp > 7.5 && wSlip > 0.32) || (spd > 8.0 && slipA > 0.16)) activeSmokeWheels++;
    }
    const wheelShare = activeSmokeWheels > 1 ? (1.0 / Math.pow(activeSmokeWheels, 0.28)) : 1.0;

    for (let i = 0; i < 4; i++) {
      const wp = WHEEL_POS[i];
      const wh = wheels && wheels[i] ? wheels[i] : null;
      const surf = wh ? wh.surface : (body.surface || 'track');
      const wx = wh && wh.worldX != null ? wh.worldX : (body.x + ch * wp.x + sh * wp.z);
      const wz = wh && wh.worldZ != null ? wh.worldZ : (body.z - sh * wp.x + ch * wp.z);
      const wy = groundY + 0.05;

      // Track previous contact-patch position for gap-free sub-frame path interpolation at any speed
      let pwx = wx - vx * dt;
      let pwy = wy;
      let pwz = wz - vz * dt;
      if (prevWheelValid[i]) {
        const ddx = wx - prevWheelX[i];
        const ddz = wz - prevWheelZ[i];
        if (ddx * ddx + ddz * ddz < 25.0) {
          pwx = prevWheelX[i];
          pwy = prevWheelY[i];
          pwz = prevWheelZ[i];
        }
      }
      prevWheelX[i] = wx;
      prevWheelY[i] = wy;
      prevWheelZ[i] = wz;
      prevWheelValid[i] = 1;

      // 1) True slip-energy driven thin shearing tyre vapour ribbon at the contact patch
      const wSlip = wh ? (wh.slipRatio || 0) : 0;
      const slipA = wh ? Math.abs(wh.slipAngle || 0) : Math.abs(body.slipAngle || 0);
      const loadN = wh && wh.load != null ? clamp(wh.load / 3200, 0.22, 1.55) : 1.0;
      const vTread = (wh && wh.omega != null) ? (wh.omega * WHEEL_R[i]) : vHubFwd;

      // True physical tread-to-asphalt scrub speeds (m/s):
      // - Lock-up scrub: locked/slow tread sliding over fast asphalt (only under braking & real negative slip)
      // - Wheelspin scrub: actual excess rear tread speed above ground speed (no fake low-speed inflation)
      // - Lateral slide scrub: transverse rubber scrub from genuine slip angle
      const vLockReal = (spd > 6.0 && brk > 0.08) ? Math.max(0, vHubFwd - vTread) : 0;
      const vSpinReal = (i >= 2 && thr > 0.12 && wh && wh.omega > 0) ? Math.max(0, vTread - vHubFwd) : 0;
      const vLatReal = (spd > 8.0 && slipA > 0.16)
        ? (spd * Math.sin(Math.min(slipA, Math.PI * 0.5)) * sstep(0.16, 0.34, slipA))
        : 0;

      const lockEnergy  = sstep(7.0, 44.0, vLockReal) * sstep(0.22, 0.60, -wSlip) * sstep(6.5, 16.0, spd);
      const spinEnergy  = sstep(7.5, 28.0, vSpinReal) * sstep(0.32, 0.85, wSlip);
      const slideEnergy = sstep(5.5, 21.0, vLatReal);

      const onPaved = surf === 'track' || surf === 'asphalt' || surf === 'kerb' || surf === 'pit';
      const rawEnergy = onPaved
        ? clamp(Math.max(lockEnergy, spinEnergy, slideEnergy) * (0.55 + 0.45 * loadN), 0, 1.35)
        : 0;

      // Post-reset settle guard: suppress brief TC-engagement spikes right after R reset unless tyres truly spin hard
      const postResetHold = resetGraceT > 0 && vSpinReal < 15.0 && vLockReal < 10.0;
      const effRaw = postResetHold ? 0 : rawEnergy;

      // Contact-patch thermal inertia: real rubber needs brief sustained scrub energy to vapourise (zero puff on tiny slip)
      const isLock = lockEnergy >= spinEnergy && lockEnergy >= slideEnergy;
      const isSpin = !isLock && spinEnergy >= slideEnergy;
      const tauUp = isLock ? 0.085 : (isSpin ? 0.24 : 0.12);
      const tauDn = 0.14;
      const heatAlpha = effRaw > slipHeat[i]
        ? (1.0 - Math.exp(-dt / tauUp))
        : (1.0 - Math.exp(-dt / tauDn));
      slipHeat[i] = clamp(slipHeat[i] + (effRaw - slipHeat[i]) * heatAlpha, 0, 1.35);

      const slipEnergy = effRaw > 0.06 ? (effRaw * sstep(0.14, 0.48, slipHeat[i])) : 0;

      // Continuous tarmac rubber skid & crash-slide ribbon (single ring-buffered draw call)
      const wDmg = (body.damageState && body.damageState.parts && body.damageState.parts.wheels)
        ? (body.damageState.parts.wheels[i] || 0) : 0;
      const crashScuff = (wDmg > 0.35 && spd > 4.5 && onPaved) ? clamp((wDmg - 0.30) * 0.85, 0, 0.65) : 0;
      const skidIntensity = onPaved ? Math.max(slipEnergy, crashScuff) : 0;
      if (skidIntensity > 0.08 && spd > 3.5 && resetGraceT <= 0) {
        const yMark = groundY + 0.014;
        const aNow = clamp((0.16 + 0.48 * Math.min(1, skidIntensity)) * (0.55 + 0.45 * dryRaw), 0.08, 0.66);
        if (skidAnchorValid[i]) {
          const sdx = wx - skidAnchorX[i];
          const sdz = wz - skidAnchorZ[i];
          const sDist = Math.hypot(sdx, sdz);
          if (sDist >= 0.28 && sDist <= 4.5) {
            const halfW = i < 2 ? 0.155 : 0.190;
            const dark = crashScuff > slipEnergy ? 0.040 : 0.058;
            stampSkidQuad(
              skidAnchorX[i], skidAnchorY[i], skidAnchorZ[i],
              wx, yMark, wz,
              halfW, dark, dark, dark * 1.08, skidAnchorAlpha[i], aNow
            );
            skidAnchorX[i] = wx;
            skidAnchorY[i] = yMark;
            skidAnchorZ[i] = wz;
            skidAnchorAlpha[i] = aNow;
          } else if (sDist > 4.5) {
            skidAnchorX[i] = wx;
            skidAnchorY[i] = yMark;
            skidAnchorZ[i] = wz;
            skidAnchorAlpha[i] = aNow;
          }
        } else {
          skidAnchorX[i] = wx;
          skidAnchorY[i] = yMark;
          skidAnchorZ[i] = wz;
          skidAnchorAlpha[i] = aNow;
          skidAnchorValid[i] = 1;
        }
      } else {
        skidAnchorValid[i] = 0;
      }

      if (slipEnergy > 0.05 && dryShare > 0.01) {
        const eNorm = clamp((slipEnergy - 0.05) / 0.95, 0, 1);
        const eDense = Math.pow(eNorm, 1.35);

        // Distance-paced continuous emission at speed prevents lock-up streams breaking into separate dots;
        // blended with time rate so standing-start wheelspin emits smoothly from 0 km/h
        const stepDist = Math.hypot(wx - pwx, wz - pwz);
        const spacing = isLock ? (0.34 - 0.14 * eNorm) : (0.38 - 0.14 * eNorm);
        const distPuffs = stepDist > 0.02 ? (stepDist / spacing) : 0;
        const timeRate = isSpin ? (44 + 76 * eNorm) : (26 + 52 * eNorm);
        const frameQuota = Math.max(distPuffs, timeRate * dt) * wheelShare * dryShare * tierMul;
        smokeAcc[i] += frameQuota;
        const n = Math.min(18, Math.floor(smokeAcc[i]));
        smokeAcc[i] -= n;

        // Contact-patch origin tucked tightly to the tyre trailing edge
        const patchAft = isSpin ? 0.12 : 0.10;
        const patchOut = wp.side * 0.025;
        const ox = -sh * patchAft + ch * patchOut;
        const oz = -ch * patchAft - sh * patchOut;

        for (let k = 0; k < n; k++) {
          const frac = (k + Math.random()) / Math.max(1, n);
          let baseX = pwx + (wx - pwx) * frac + ox;
          let baseY = pwy + (wy - pwy) * frac;
          let baseZ = pwz + (wz - pwz) * frac + oz;

          let pvx, pvy, pvz, life, r0, r1, op, stretch, dragK, buoyK;
          if (isLock) {
            // Locked tyre: thin continuous fast-shearing vapour ribbon peeling straight off carcass into slipstream
            // Tight keep-velocity variance prevents puffs tearing apart into dotted beads at 250 km/h
            const isCarcassWisp = i < 2 && eNorm > 0.12 && Math.random() < 0.48;
            if (isCarcassWisp) {
              // Upper-tyre shoulder vapour boiling off the top/trailing crown of a locked front tyre and shearing
              // cleanly past front wishbones & mirrors — single-ribbon Beer-Lambert density reads cleanly from T-cam
              baseY = groundY + rand(0.36, 0.70);
              const aftOff = rand(-0.04, 0.18);
              const sideOff = wp.side * rand(-0.14, 0.18);
              baseX = (pwx + (wx - pwx) * frac) - sh * aftOff + ch * sideOff;
              baseZ = (pwz + (wz - pwz) * frac) - ch * aftOff - sh * sideOff;
            }
            const keep = isCarcassWisp ? rand(0.76, 0.88) : rand(0.31, 0.39);
            const outRim = isCarcassWisp
              ? (wp.side * rand(-0.25, 0.48) + rand(-0.16, 0.16))
              : (wp.side * rand(0.06, 0.34) + rand(-0.14, 0.14));
            pvx = vx * keep + ch * outRim;
            pvz = vz * keep - sh * outRim;
            pvy = (isCarcassWisp ? rand(0.28, 0.72) : rand(0.24, 0.62)) * (0.78 + 0.34 * eNorm);
            life = isCarcassWisp ? rand(0.28, 0.50) : rand(0.75, 1.32);
            r0 = isCarcassWisp ? rand(0.11, 0.165) : rand(0.075, 0.115);
            r1 = (isCarcassWisp ? rand(0.42, 0.72) : rand(0.58, 1.06)) * (0.76 + 0.34 * eNorm);
            op = isCarcassWisp
              ? clamp((0.095 + 0.245 * eDense) * dryShare * nightOpScale, 0, 0.32)
              : clamp((0.022 + 0.092 * eDense) * dryShare * nightOpScale, 0, 0.122);
            stretch = isCarcassWisp ? rand(3.35, 4.65) : rand(3.15, 4.45);
            dragK = isCarcassWisp ? 3.10 : 2.65;
            buoyK = rand(0.20, 0.42);
          } else if (isSpin) {
            // Genuine wheelspin: tucked rear-tyre vapour ribbon feeding into diffuser/rear-wing wake (no cartoon V-cones)
            const ejectBack = rand(1.6, 4.4) * (0.65 + 0.40 * eNorm);
            const outRim = wp.side * rand(0.12, 0.52) + rand(-0.20, 0.20);
            const keep = rand(0.20, 0.34);
            pvx = vx * keep - sh * ejectBack + ch * outRim;
            pvz = vz * keep - ch * ejectBack - sh * outRim;
            pvy = rand(0.24, 0.66) * (0.72 + 0.36 * eNorm);
            life = rand(0.82, 1.48);
            r0 = rand(0.080, 0.125);
            r1 = rand(0.68, 1.22) * (0.76 + 0.34 * eNorm);
            op = clamp((0.024 + 0.098 * eDense) * dryShare * nightOpScale, 0, 0.128);
            stretch = rand(2.65, 3.80);
            dragK = 2.40;
            buoyK = rand(0.24, 0.48);
          } else {
            // Lateral slide / spin: fast-shearing thin ribbons peeling off across the sliding tyres
            const keep = rand(0.22, 0.38);
            const shear = rand(1.1, 2.8);
            const outRim = wp.side * rand(0.18, 0.65) + rand(-0.26, 0.26);
            pvx = vx * keep - travelX * shear + ch * outRim;
            pvz = vz * keep - travelZ * shear - sh * outRim;
            pvy = rand(0.28, 0.78) * (0.74 + 0.36 * eNorm);
            life = rand(0.90, 1.62);
            r0 = rand(0.085, 0.135);
            r1 = rand(0.78, 1.42) * (0.76 + 0.34 * eNorm);
            op = clamp((0.025 + 0.105 * eDense) * dryShare * nightOpScale, 0, 0.135);
            stretch = rand(2.40, 3.50);
            dragK = 2.20;
            buoyK = rand(0.28, 0.54);
          }

          // Advance earlier sub-frame puffs along ejection velocity so standing burnouts never clump at one point
          const advDt = (1.0 - frac) * dt;
          const sx = baseX + pvx * advDt + rand(-0.03, 0.03);
          const sy = baseY + Math.max(0, pvy * advDt) + rand(0.0, 0.04);
          const sz = baseZ + pvz * advDt + rand(-0.03, 0.03);

          // Cool-silver rubber vapour albedo (tinted and sculpted by live sun/sky/floodlights, never chalky white)
          const bright = isLock ? rand(0.74, 0.82) : rand(0.71, 0.79);
          spawnPuff(
            sx, sy, sz,
            pvx, pvy, pvz,
            life, r0, r1,
            bright * 0.93, bright * 0.96, bright * 1.02,
            op,
            stretch,
            rand(0.84, 1.00), // strong curl distortion & progressive edge erosion into wisps
            rand(0.03, 0.08), // silky rubber vapour (zero gritty noise)
            rand(0.86, 0.98), // translucent forward scattering + scene-lit self-shadow
            buoyK,
            dragK
          );
        }
      } else {
        smokeAcc[i] = Math.min(smokeAcc[i], 0.35);
      }

      // 2) Carbon brake dust puffs bursting radially out of wheel rim vents under heavy braking
      const discGlow = wh ? (wh.brakeGlow || 0) : (body.brakeGlowMax || 0);
      const hubShare = i < 2 ? 1.0 : 0.22;
      const stompBoost = i < 2 && brkStomp > 0.18 && spd > 18 ? 0.55 : 0;
      const brakeDrive = brk > 0.34 && spd > 10
        ? clamp((((brk - 0.34) / 0.66) * sstep(10, 36, spd) * (0.78 + 0.45 * discGlow) + stompBoost) * hubShare, 0, 1.2)
        : 0;

      if (brakeDrive > 0.12 && dryShare > 0.08) {
        const rate = (28 + 74 * brakeDrive) * dryShare * tierMul;
        brakeAcc[i] += rate * dt;
        const n = Math.min(7, Math.floor(brakeAcc[i]));
        brakeAcc[i] -= n;

        const hp = BRAKE_HUB_POS[i];
        localToWorld(body.x, groundY, body.z, h, hp.x, hp.y, hp.z, vPos);

        for (let k = 0; k < n; k++) {
          const ventOut = hp.side * rand(2.2, 5.0);
          const keep = rand(0.68, 0.88);
          const shade = rand(0.052, 0.092);
          spawnPuff(
            vPos.x + rand(-0.07, 0.07),
            vPos.y + rand(-0.08, 0.08),
            vPos.z + rand(-0.07, 0.07),
            vx * keep + ch * ventOut,
            rand(-0.06, 0.68),
            vz * keep - sh * ventOut,
            rand(0.36, 0.64),
            rand(0.15, 0.24),
            rand(0.52, 0.94),
            shade, shade * 0.99, shade * 1.04,
            clamp((0.50 + 0.32 * brakeDrive) * dryShare, 0, 0.78),
            rand(1.28, 1.60), // fast aerodynamic streak out of rim vent
            0.46,             // crisp fine dust burst
            0.90,             // high gritty carbon-powder grain
            0.22,             // matte soot absorbs light rather than forward-scattering
            0.08,             // near neutral buoyancy
            3.10              // rapid air drag off the hub
          );
        }
      } else {
        brakeAcc[i] = Math.min(brakeAcc[i], 0.4);
      }

      // 3) Off-track gravel dust (warm brown-grey), grass debris mist (earthy green-brown), and kerb dust
      const isGravel = surf === 'gravel';
      const isGrass = surf === 'grass';
      const isKerbDust = surf === 'kerb' && spd > 30 && dryShare > 0.25;
      const offSlipBoost = 1.0 + 0.45 * clamp(Math.abs(wSlip) + slipA, 0, 1.2);
      const offDrive = isGravel
        ? clamp(sstep(2.5, 24, spd) * offSlipBoost, 0, 1.3)
        : isGrass
          ? clamp(sstep(5.0, 32, spd) * 0.95 * offSlipBoost, 0, 1.25)
          : isKerbDust
            ? sstep(30, 66, spd) * 0.36 * dryShare
            : 0;

      if (offDrive > 0.08) {
        const rate = (isGravel ? 62 : isGrass ? 72 : 16) * offDrive * tierMul;
        surfAcc[i] += rate * dt;
        const n = Math.min(8, Math.floor(surfAcc[i]));
        surfAcc[i] -= n;

        const wetDark = 1.0 - 0.40 * wet;
        const airborneScale = 0.28 + 0.72 * dryShare;
        for (let k = 0; k < n; k++) {
          const backPush = -rand(2.4, 7.6) * offDrive;
          const latKick = wp.side * (isGrass ? rand(1.35, 3.85) : rand(0.95, 3.20)) + rand(-1.2, 1.2);
          const keep = isGrass ? rand(0.32, 0.58) : rand(0.24, 0.50);

          if (Math.random() < (isGravel ? 0.96 : isGrass ? 0.94 : 0.72) * airborneScale) {
            let cr, cg, cb, op, r0, r1, life, buoy, grain, scat;
            if (isGravel) {
              // Warm stony tan / ochre-brown-grey mineral dust cloud (distinct from white tyre smoke)
              const tone = rand(0.88, 1.08) * wetDark;
              cr = 0.64 * tone; cg = 0.53 * tone; cb = 0.37 * tone;
              op = clamp((0.50 + 0.32 * offDrive) * airborneScale, 0, 0.80);
              r0 = rand(0.24, 0.36);
              r1 = rand(1.25, 2.20);
              life = rand(1.35, 2.40);
              buoy = -0.18; // heavier mineral silt settles gently
              grain = 0.94;
              scat = 0.54;
            } else if (isGrass) {
              // Rich dark earth-brown soil + olive-green shredded turf spray billowing visibly beside rear tyres
              const earthy = Math.random() < 0.52;
              const tone = rand(0.88, 1.12) * wetDark;
              cr = (earthy ? 0.36 : 0.24) * tone;
              cg = (earthy ? 0.25 : 0.45) * tone;
              cb = (earthy ? 0.12 : 0.13) * tone;
              op = clamp((0.54 + 0.30 * offDrive) * airborneScale, 0, 0.82);
              r0 = rand(0.24, 0.38);
              r1 = rand(1.15, 1.95);
              life = rand(1.15, 2.05);
              buoy = -0.15; // hangs long enough to read clearly behind car in chase & trackside views
              grain = 0.98;
              scat = 0.44;
            } else {
              cr = 0.54 * wetDark; cg = 0.50 * wetDark; cb = 0.44 * wetDark;
              op = clamp((0.18 + 0.16 * offDrive) * dryShare, 0, 0.34);
              r0 = rand(0.16, 0.24);
              r1 = rand(0.52, 0.92);
              life = rand(0.70, 1.25);
              buoy = -0.10;
              grain = 0.80;
              scat = 0.48;
            }
            spawnPuff(
              wx + ch * (wp.side * rand(0.04, 0.24)) + rand(-0.18, 0.18),
              wy + rand(0.05, 0.22),
              wz - sh * (wp.side * rand(0.04, 0.24)) + rand(-0.18, 0.18),
              vx * keep + sh * backPush * 0.36 + ch * latKick,
              rand(1.05, 3.15) * Math.min(offDrive, 1.15),
              vz * keep + ch * backPush * 0.36 - sh * latKick,
              life, r0, r1,
              cr, cg, cb,
              op,
              rand(1.08, 1.38),
              rand(0.60, 0.82),
              grain,
              scat,
              buoy,
              1.68
            );
          }

          // Solid ballistic gravel stones or torn grass/turf clods flung visibly upward in the wake
          if ((isGravel && Math.random() < 0.94) || (isGrass && Math.random() < 0.94)) {
            const pSpd = rand(2.5, 9.2) * (0.45 + 0.65 * Math.min(offDrive, 1.1));
            const px = vx * rand(0.32, 0.62) - sh * pSpd + ch * (wp.side * rand(0.8, 3.2) + rand(-2.2, 2.2));
            const py = rand(2.5, 6.8) * (0.45 + 0.65 * Math.min(offDrive, 1.1));
            const pz = vz * rand(0.32, 0.62) - ch * pSpd - sh * (wp.side * rand(0.8, 3.2) + rand(-2.2, 2.2));
            if (isGravel) {
              const s = rand(0.026, 0.056);
              const stonePick = Math.random();
              const gShade = (stonePick < 0.40 ? rand(0.22, 0.34) : stonePick < 0.80 ? rand(0.54, 0.70) : rand(0.72, 0.84)) * wetDark;
              spawnDebris(
                wx + rand(-0.22, 0.22), wy + rand(0.06, 0.22), wz + rand(-0.22, 0.22),
                px, py, pz,
                s * rand(0.85, 1.30), s * rand(0.65, 1.10), s * rand(0.85, 1.30),
                rand(0.75, 1.55),
                groundY,
                gShade * 1.08, gShade * 0.96, gShade * 0.78,
                2
              );
            } else {
              const isBlade = Math.random() < 0.64;
              const s = rand(0.044, 0.098);
              spawnDebris(
                wx + rand(-0.22, 0.22), wy + rand(0.06, 0.22), wz + rand(-0.22, 0.22),
                px, py, pz,
                isBlade ? s * 0.30 : s * 0.86,
                isBlade ? s * 0.16 : s * 0.62,
                isBlade ? s * 2.15 : s * 0.90,
                rand(0.78, 1.50),
                groundY,
                isBlade ? rand(0.14, 0.27) * wetDark : rand(0.20, 0.30) * wetDark,
                isBlade ? rand(0.40, 0.62) * wetDark : rand(0.14, 0.22) * wetDark,
                isBlade ? rand(0.06, 0.13) * wetDark : rand(0.07, 0.12) * wetDark,
                3
              );
            }
          }
        }
      } else {
        surfAcc[i] = Math.min(surfAcc[i], 0.4);
      }
    }

    // -----------------------------------------------------------------------
    // C. DAMAGED-CAR DARK OILY SMOKE (engine cover & sidepod cooling vents)
    // Emits continuously whenever damage > 0.26 — works even when slow/stopped and in rain
    // -----------------------------------------------------------------------
    const dmg = body.damage || 0;
    if (dmg > 0.26) {
      const dmgSev = clamp((dmg - 0.26) / 0.64, 0.18, 1.0);
      const rate = (26 + 48 * dmgSev) * tierMul;
      dmgAcc += rate * dt;
      const n = Math.min(6, Math.floor(dmgAcc));
      dmgAcc -= n;

      const rainAtten = 1.0 - 0.15 * wet;
      for (let k = 0; k < n; k++) {
        const vent = ENGINE_SMOKE_LOCAL[Math.floor(Math.random() * ENGINE_SMOKE_LOCAL.length)];
        localToWorld(
          body.x, groundY, body.z, h,
          vent.x + rand(-0.14, 0.14),
          vent.y + rand(0.08, 0.26),
          vent.z + rand(-0.18, 0.18),
          vPos
        );

        // Thick oily black-grey thermal column curls briskly upward above the rear wing & streams aft
        const keep = rand(0.38, 0.68);
        const ejectBack = rand(0.6, 2.2);
        const latCurl = rand(-1.45, 1.45);
        const isSteamyOil = Math.random() < 0.22;
        const shade = isSteamyOil ? rand(0.16, 0.24) : rand(0.055, 0.125);
        spawnPuff(
          vPos.x, vPos.y, vPos.z,
          vx * keep - sh * ejectBack + ch * latCurl,
          rand(1.95, 3.65) * (0.78 + 0.42 * dmgSev),
          vz * keep - ch * ejectBack - sh * latCurl,
          rand(2.05, 3.50),
          rand(0.26, 0.40),
          rand(1.60, 2.75) * (0.85 + 0.35 * dmgSev),
          shade * (isSteamyOil ? 1.04 : 0.96),
          shade * 0.98,
          shade * (isSteamyOil ? 1.00 : 1.08),
          clamp((0.66 + 0.28 * dmgSev) * rainAtten, 0.56, 0.90),
          1.06 + 0.22 * sstep(8, 45, spd),
          rand(0.88, 1.00), // billowing oily curls
          rand(0.20, 0.34),
          0.18,             // dense soot absorbs sun rather than glowing white
          rand(1.95, 2.85), // brisk thermal rise clears rear wing against bright sky
          1.35
        );
      }
    } else {
      dmgAcc = Math.min(dmgAcc, 0.4);
    }
  }

  function emitAIEffects(dt, camPos, wet) {
    if (!list || list.length <= 1 || !camPos) return;
    const dryRaw = 1.0 - sstep(0.03, 0.28, wet);
    const dryShare = dryRaw * dryRaw;
    const nightAmt = (pfMat && pfMat.uniforms && pfMat.uniforms.uNightFactor) ? pfMat.uniforms.uNightFactor.value : 0;
    const nightOpScale = 1.0 - 0.16 * nightAmt;
    const tierMul = curQuality === 'high' ? 1.0 : curQuality === 'med' ? 0.55 : 0.28;
    const pathObj = track && track.path && typeof track.path.surface === 'function' ? track.path : null;

    aiSparkAcc += dt * 42 * tierMul;
    const wantSparks = aiSparkAcc >= 1;
    if (wantSparks) aiSparkAcc %= 1;

    const maxCars = Math.min(list.length, AI_MAX_SLOTS);
    const phaseBucket = Math.floor(simClock * 0.85);

    for (let i = 0; i < maxCars; i++) {
      const c = list[i];
      if (!c || c.isPlayer || c.hidden || c.out || c.inPit) continue;
      const dx = c.x - camPos.x;
      const dz = c.z - camPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 135 * 135) continue;

      const distFade = 1.0 - sstep(92 * 92, 135 * 135, distSq);
      const w = c.w;
      const h = c.h || 0;
      const sh = Math.sin(h);
      const ch = Math.cos(h);
      const cvx = (w && w.vx != null) ? w.vx : (sh * (c.v || 0));
      const cvz = (w && w.vz != null) ? w.vz : (ch * (c.v || 0));
      const groundY = c.y || 0;

      if (w) {
        const aiBrk = w.brake || 0;
        const aiThr = w.throttle || 0;
        const aiLock = w.lockup || 0;
        const aiDmg = w.damage || 0;

        // 1) AI lock-up tyre smoke (real lock-ups + occasional heavy-braking inside-front wisp; no fake grid launch clouds)
        if (dryShare > 0.03) {
          const packLockWindow = ((i * 7 + phaseBucket) % 6) === 0;
          const packBrakeLock = (aiBrk > 0.54 && c.v > 24 && packLockWindow)
            ? clamp((aiBrk - 0.50) * 2.2, 0.20, 0.72)
            : 0;
          const aiSmokeDrive = Math.max(
            aiLock > 0.26 && c.v > 12 ? clamp(aiLock, 0.24, 1.0) : 0,
            packBrakeLock
          );

          if (aiSmokeDrive > 0.18) {
            const eNorm = clamp((aiSmokeDrive - 0.18) / 0.82, 0, 1);
            const eDense = Math.pow(eNorm, 1.40);
            aiSmokeAcc[i] += (24 + 48 * eNorm) * dryShare * tierMul * distFade * dt;
            const n = Math.min(6, Math.floor(aiSmokeAcc[i]));
            aiSmokeAcc[i] -= n;
            const side = ((i + phaseBucket) & 1) ? 1 : -1;
            const lz = 1.72;

            for (let k = 0; k < n; k++) {
              const frac = (k + Math.random()) / Math.max(1, n);
              localToWorld(
                c.x - cvx * dt * (1.0 - frac),
                groundY,
                c.z - cvz * dt * (1.0 - frac),
                h,
                side * 0.82 + rand(-0.04, 0.04),
                0.06 + rand(0, 0.04),
                lz + rand(-0.05, 0.05),
                vPos
              );
              const keep = rand(0.28, 0.40);
              const outV = side * rand(0.14, 0.48);
              const bright = rand(0.73, 0.81);
              spawnPuff(
                vPos.x, vPos.y, vPos.z,
                cvx * keep + ch * outV,
                rand(0.22, 0.62),
                cvz * keep - sh * outV,
                rand(0.75, 1.35),
                rand(0.08, 0.12),
                rand(0.62, 1.10),
                bright * 0.93, bright * 0.96, bright * 1.02,
                clamp((0.022 + 0.095 * eDense) * dryShare * distFade * nightOpScale, 0, 0.12),
                rand(2.80, 4.00), 0.88, 0.04, 0.90, 0.30, 2.45
              );
            }
          } else {
            aiSmokeAcc[i] = Math.min(aiSmokeAcc[i], 0.35);
          }

          // 2) AI front carbon brake dust puffs under braking (threshold matched to real ai.js brake range 0.30..0.62)
          if (aiBrk > 0.28 && c.v > 12) {
            const bDrive = clamp((aiBrk - 0.28) / 0.34, 0.18, 1.0) * sstep(12, 32, c.v);
            aiBrakeAcc[i] += (20 + 44 * bDrive) * dryShare * tierMul * distFade * dt;
            const n = Math.min(3, Math.floor(aiBrakeAcc[i]));
            aiBrakeAcc[i] -= n;
            for (let k = 0; k < n; k++) {
              const side = Math.random() < 0.5 ? 1 : -1;
              localToWorld(c.x, groundY, c.z, h, side * 0.72, 0.34, 1.76, vPos);
              const shade = rand(0.055, 0.095);
              spawnPuff(
                vPos.x, vPos.y, vPos.z,
                cvx * rand(0.55, 0.78) + ch * side * rand(1.8, 4.2),
                rand(0.05, 0.58),
                cvz * rand(0.55, 0.78) - sh * side * rand(1.8, 4.2),
                rand(0.36, 0.60),
                0.18, rand(0.56, 0.94),
                shade, shade * 0.99, shade * 1.04,
                clamp((0.46 + 0.28 * bDrive) * dryShare * distFade, 0, 0.72),
                1.38, 0.45, 0.90, 0.22, 0.06, 2.85
              );
            }
          } else {
            aiBrakeAcc[i] = Math.min(aiBrakeAcc[i], 0.35);
          }
        }

        // 3) AI off-track gravel/grass dust plumes
        if (pathObj && c.s != null && c.d != null && c.v > 6) {
          const aiSurf = pathObj.surface(c.s, c.d);
          if (aiSurf === 'gravel' || aiSurf === 'grass') {
            const isGr = aiSurf === 'gravel';
            aiOffAcc[i] += (isGr ? 28 : 22) * sstep(5, 28, c.v) * tierMul * distFade * dt;
            const n = Math.min(3, Math.floor(aiOffAcc[i]));
            aiOffAcc[i] -= n;
            const wetDark = 1.0 - 0.38 * wet;
            const airScale = 0.30 + 0.70 * dryShare;
            for (let k = 0; k < n; k++) {
              const side = Math.random() < 0.5 ? 1 : -1;
              localToWorld(c.x, groundY, c.z, h, side * 0.78, 0.10, -1.55, vPos);
              spawnPuff(
                vPos.x, vPos.y, vPos.z,
                cvx * 0.28 - sh * rand(1.8, 5.0) + ch * side * rand(0.6, 2.0),
                rand(0.75, 2.15),
                cvz * 0.28 - ch * rand(1.8, 5.0) - sh * side * rand(0.6, 2.0),
                rand(1.05, 1.95),
                0.22, rand(1.05, 1.75),
                (isGr ? 0.60 : 0.28) * wetDark,
                (isGr ? 0.51 : 0.36) * wetDark,
                (isGr ? 0.36 : 0.13) * wetDark,
                clamp(0.50 * airScale * distFade, 0, 0.65),
                1.18, 0.70, 0.94, 0.46, -0.24, 1.70
              );
            }
          } else {
            aiOffAcc[i] = Math.min(aiOffAcc[i], 0.35);
          }
        }

        // 4) AI damaged-car dark oily engine smoke
        if (aiDmg > 0.28) {
          const dmgSev = clamp((aiDmg - 0.28) / 0.62, 0.2, 1.0);
          aiDmgAcc[i] += (12 + 24 * dmgSev) * tierMul * distFade * dt;
          const n = Math.min(3, Math.floor(aiDmgAcc[i]));
          aiDmgAcc[i] -= n;
          for (let k = 0; k < n; k++) {
            localToWorld(c.x, groundY, c.z, h, rand(-0.18, 0.18), 0.72, -0.92, vPos);
            const shade = rand(0.055, 0.11);
            spawnPuff(
              vPos.x, vPos.y, vPos.z,
              cvx * 0.35 - sh * 1.6 + rand(-0.5, 0.5),
              rand(1.05, 2.15),
              cvz * 0.35 - ch * 1.6 + rand(-0.5, 0.5),
              rand(1.65, 2.85),
              0.22, rand(1.25, 2.15),
              shade, shade * 0.98, shade * 1.06,
              clamp((0.48 + 0.28 * dmgSev) * distFade, 0, 0.76),
              1.12, 0.92, 0.22, 0.20, 1.30, 1.48
            );
          }
        } else {
          aiDmgAcc[i] = Math.min(aiDmgAcc[i], 0.35);
        }
      }

      // AI bottoming plank sparks at very high speed compression
      if (wantSparks && dryShare > 0.10 && c.v > 75 && Math.random() < 0.24) {
        localToWorld(c.x, groundY, c.z, h, rand(-0.18, 0.18), 0.03, -1.15, vPos);
        const keep = rand(0.40, 0.72);
        const lat = rand(-3.6, 3.6);
        spawnSpark(
          vPos.x, vPos.y, vPos.z,
          sh * c.v * keep + ch * lat,
          rand(0.7, 2.8),
          ch * c.v * keep - sh * lat,
          rand(0.18, 0.42),
          groundY,
          0.95
        );
      }
    }
  }

  function stepSparks(dt, camera) {
    const cap = tierCap().sparks;
    const drag = dt > 0 ? Math.exp(-dt * 2.15) : 1;
    let live = 0;

    for (let i = 0; i < cap; i++) {
      const o = i * 10;
      const life = spData[o + 7];
      if (life <= 0) continue;
      const age = spData[o + 6] + dt;
      if (age >= life) {
        spData[o + 7] = 0;
        continue;
      }
      spData[o + 6] = age;

      if (dt > 0) {
        spData[o + 3] *= drag;
        spData[o + 5] *= drag;
        spData[o + 4] -= 9.81 * dt;
        spData[o] += spData[o + 3] * dt;
        spData[o + 1] += spData[o + 4] * dt;
        spData[o + 2] += spData[o + 5] * dt;

        // Elastic asphalt bounce — iconic signature of real titanium skid sparks
        const floorY = spData[o + 8] + 0.018;
        if (spData[o + 1] < floorY && spData[o + 4] < 0) {
          const hitVy = spData[o + 4];
          spData[o + 1] = floorY;
          spData[o + 4] = -hitVy * (0.50 + 0.24 * ((i * 0.37) % 1));
          spData[o + 3] *= 0.86;
          spData[o + 5] *= 0.86;
          // Secondary bounce splitting: fast first-bounce sparks shatter into 1-2 short micro-sparks
          if (spBounce[i] === 0 && hitVy < -2.5 && live < cap - 3) {
            spBounce[i] = 1;
            const splitN = hitVy < -5.0 ? 2 : 1;
            const sx0 = spData[o], sy0 = floorY + 0.01, sz0 = spData[o + 2];
            const svx = spData[o + 3], svz = spData[o + 5];
            for (let k = 0; k < splitN; k++) {
              const ang = (i * 1.9 + k * 2.7 + heatClock * 11.0);
              const scatter = 1.4 + 2.2 * ((i * 0.29 + k * 0.53) % 1);
              spawnSpark(
                sx0, sy0, sz0,
                svx * 0.65 + Math.cos(ang) * scatter,
                Math.min(5.2, -hitVy * (0.35 + 0.25 * k) + 0.9),
                svz * 0.65 + Math.sin(ang) * scatter,
                rand(0.08, 0.18),
                spData[o + 8],
                rand(0.55, 0.82),
                1
              );
            }
          }
        }
      }

      const u = age / life;
      const bright = Math.pow(1 - u, 1.25) * (isNight ? 2.65 : 2.10);
      const q = live * 3;
      spPosArr[q] = spData[o];
      spPosArr[q + 1] = spData[o + 1];
      spPosArr[q + 2] = spData[o + 2];
      spVelArr[q] = spData[o + 3];
      spVelArr[q + 1] = spData[o + 4];
      spVelArr[q + 2] = spData[o + 5];
      spMetaArr[q] = u;
      spMetaArr[q + 1] = spData[o + 9];
      spMetaArr[q + 2] = bright;
      live++;
    }

    if (camera) {
      const fovRad = ((camera.fov || 56) * Math.PI) / 180;
      const viewH = ctx.renderer && ctx.renderer.domElement ? (ctx.renderer.domElement.height || 720) : 720;
      spMat.uniforms.uPixelScale.value = (2.0 * Math.tan(0.5 * fovRad)) / Math.max(240, viewH);
    }

    spGeo.instanceCount = live;
    spMesh.visible = live > 0;
    if (live > 0) {
      aSpPos.needsUpdate = true;
      aSpVel.needsUpdate = true;
      aSpMeta.needsUpdate = true;
    }
    fxStats.sparks = live;
  }

  // Sync live sun, sky-probe ambient, ground bounce, night floodlight, wind, fog & camera bounds
  function syncSmokeAtmosphere(dt, camera, camName) {
    const pu = pfMat && pfMat.uniforms;
    if (!pu) return;
    if (!sceneLookupTried && scene) {
      cachedSun = scene.getObjectByName('trackSun') || null;
      cachedHemi = scene.getObjectByName('trackHemi') || null;
      cachedSkyDome = scene.getObjectByName('skyDome') || null;
      sceneLookupTried = true;
    }

    const skyU = cachedSkyDome && cachedSkyDome.material && cachedSkyDome.material.uniforms
      ? cachedSkyDome.material.uniforms
      : null;

    // 1) Night factor & floodlight stadium probe
    const nightF = skyU && skyU.uNightFactor ? clamp(skyU.uNightFactor.value, 0, 1) : (isNight ? 1.0 : 0.0);
    const floodProbe = skyU && skyU.uFloodlightProbe ? clamp(skyU.uFloodlightProbe.value, 0, 2.0) : (isNight ? 0.9 : 0.0);
    pu.uNightFactor.value = nightF;
    pu.uFloodlight.value = Math.max(floodProbe * 0.56, nightF * 0.44);

    // 2) Live wind velocity derived from sky cloud drift (gentle ambient breeze across track)
    if (skyU && skyU.uWindOffset && skyU.uWindOffset.value && dt > 1e-4) {
      const wx = skyU.uWindOffset.value.x;
      const wy = skyU.uWindOffset.value.y;
      if (hasPrevWind) {
        const dx = wx - prevWindX;
        const dy = wy - prevWindY;
        if (dx * dx + dy * dy > 1e-10 && dx * dx + dy * dy < 0.04) {
          const inv = 1.0 / Math.hypot(dx, dy);
          // Scale sky drift direction to realistic trackside breeze (1.8..2.6 m/s)
          windVelX = windVelX * 0.92 + (dx * inv * 2.2) * 0.08;
          windVelZ = windVelZ * 0.92 + (dy * inv * 2.2) * 0.08;
        }
      }
      prevWindX = wx;
      prevWindY = wy;
      hasPrevWind = true;
    }

    // 3) Direct sunlight / moonlight vector and radiance
    if (skyU && skyU.uSunDir && skyU.uSunDir.value) {
      vSunTmp.copy(skyU.uSunDir.value);
      if (nightF > 0.65 && skyU.uMoonDir && skyU.uMoonDir.value && skyU.uMoonDir.value.y > 0.05) {
        vSunTmp.lerp(skyU.uMoonDir.value, sstep(0.65, 0.92, nightF));
      }
      if (vSunTmp.lengthSq() > 1e-5) pu.uSunDir.value.copy(vSunTmp).normalize();
    } else if (cachedSun && cachedSun.isDirectionalLight) {
      vSunTmp.copy(cachedSun.position).sub(cachedSun.target.position);
      if (vSunTmp.lengthSq() > 1e-5) pu.uSunDir.value.copy(vSunTmp).normalize();
    }

    if (cachedSun && cachedSun.isDirectionalLight) {
      // Scale directional radiance so daytime puffs peak around luminous ivory (~1.25 linear) without clipping
      const sInt = clamp(cachedSun.intensity, 0.04, 4.2) * (0.44 - 0.14 * nightF);
      pu.uSunRadiance.value.copy(cachedSun.color).multiplyScalar(sInt);
    }

    // 4) Sky-probe top/horizon ambient and grounded bounce
    const hemiInt = cachedHemi && cachedHemi.isLight ? clamp(cachedHemi.intensity, 0.05, 2.2) : (isNight ? 0.25 : 0.90);
    if (cachedHemi && cachedHemi.isLight) {
      cTmpA.copy(cachedHemi.color).multiplyScalar(hemiInt * (0.58 - 0.20 * nightF));
      cTmpB.copy(cachedHemi.groundColor).multiplyScalar(hemiInt * (0.42 - 0.14 * nightF));
    } else {
      cTmpA.setRGB(isNight ? 0.03 : 0.36, isNight ? 0.045 : 0.45, isNight ? 0.08 : 0.62);
      cTmpB.setRGB(isNight ? 0.015 : 0.10, isNight ? 0.018 : 0.10, isNight ? 0.025 : 0.11);
    }

    if (skyU && skyU.uSkyZenith && skyU.uSkyZenith.value && skyU.uSkyMean && skyU.uSkyMean.value) {
      const sz = skyU.uSkyZenith.value;
      const sm = skyU.uSkyMean.value;
      // Blend hemisphere light with real sky-probe zenith/mean radiance (clamped to prevent horizon blowouts)
      const topR = clamp(sz.x * 0.95, 0.008, 0.72);
      const topG = clamp(sz.y * 0.95, 0.012, 0.76);
      const topB = clamp(sz.z * 0.95, 0.020, 0.92);
      const horR = clamp(sm.x * 0.72, 0.014, 0.78);
      const horG = clamp(sm.y * 0.72, 0.018, 0.80);
      const horB = clamp(sm.z * 0.72, 0.028, 0.88);
      pu.uSkyTopColor.value.setRGB(
        cTmpA.r * 0.55 + topR * 0.45,
        cTmpA.g * 0.55 + topG * 0.45,
        cTmpA.b * 0.55 + topB * 0.45
      );
      pu.uSkyHorizColor.value.setRGB(
        cTmpA.r * 0.50 + horR * 0.50,
        cTmpA.g * 0.50 + horG * 0.50,
        cTmpA.b * 0.50 + horB * 0.50
      );
    } else {
      pu.uSkyTopColor.value.copy(cTmpA);
      pu.uSkyHorizColor.value.copy(cTmpA).multiplyScalar(0.95);
    }

    if (skyU && skyU.uAmbientGround && skyU.uAmbientGround.value) {
      const ag = skyU.uAmbientGround.value;
      pu.uGroundColor.value.setRGB(
        cTmpB.r * 0.65 + clamp(ag.x * 0.9, 0.005, 0.25) * 0.35,
        cTmpB.g * 0.65 + clamp(ag.y * 0.9, 0.005, 0.25) * 0.35,
        cTmpB.b * 0.65 + clamp(ag.z * 0.9, 0.005, 0.25) * 0.35
      );
    } else {
      pu.uGroundColor.value.copy(cTmpB);
    }

    // 5) Live fog
    if (scene && scene.fog) {
      pu.uFogColor.value.copy(scene.fog.color);
      pu.uFogNear.value = scene.fog.near != null ? scene.fog.near : 60;
      pu.uFogFar.value = scene.fog.far != null ? scene.fog.far : 900;
    }

    // 6) Camera-mode near-fade, overdraw screen-radius cap, and chase lens corridor clarity
    const isCockpit = camName === 'cockpit' || camName === 'nose';
    const isTcam = camName === 'tcam';
    const isChase = camName === 'chase';
    if (isCockpit) {
      // Fade cleanly before visor (<0.55m) while keeping front-tyre lock-up wisps (~1.9m ahead) clearly visible
      pu.uNearFade.value.set(0.55, 1.35);
      pu.uMaxScreenRad.value = 0.22;
      pu.uChaseThin.value = 0.0;
    } else if (isTcam) {
      // Keep front-tyre lock-up ribbons (~1.2-2.4m ahead of T-cam) fully visible as they shear past front suspension
      pu.uNearFade.value.set(0.46, 1.15);
      pu.uMaxScreenRad.value = 0.36;
      pu.uChaseThin.value = 0.0;
    } else if (isChase) {
      pu.uNearFade.value.set(0.95, 2.65);
      pu.uMaxScreenRad.value = 0.34;
      pu.uChaseThin.value = 0.24;
    } else {
      // Trackside / broadcast / orbit cameras: show full ribbons right down to 0.95m
      pu.uNearFade.value.set(0.95, 2.50);
      pu.uMaxScreenRad.value = 0.40;
      pu.uChaseThin.value = 0.0;
    }

    const body = world && world.body;
    if (body) {
      pu.uCarFocus.value.set(body.x || 0, (body.y || 0) + 0.55, body.z || 0);
    }
    pu.uTime.value = simClock;
  }

  function stepPuffs(dt, camera, camName) {
    const cap = tierCap().puffs;
    if (dt > 0) simClock += dt;

    syncSmokeAtmosphere(dt, camera, camName);

    const body = world && world.body;
    const hasWake = !!(body && (body.speed || 0) > 6 && !player?.hidden);
    const bx = hasWake ? (body.x || 0) : 0;
    const by = hasWake ? (body.y || 0) : 0;
    const bz = hasWake ? (body.z || 0) : 0;
    const bh = hasWake ? (body.h || 0) : 0;
    const bsh = hasWake ? Math.sin(bh) : 0;
    const bch = hasWake ? Math.cos(bh) : 1;
    const bSpd = hasWake ? (body.speed || 0) : 0;
    const wakeStrength = hasWake ? clamp(bSpd / 55.0, 0.15, 1.35) : 0;

    // Camera basis & position for O(N) back-to-front sorting + zero-alloc screen-space velocity stretch
    let camX = 0, camY = 2, camZ = 0;
    let camRightX = 1, camRightY = 0, camRightZ = 0;
    let camUpX = 0, camUpY = 1, camUpZ = 0;
    let fwdX = 0, fwdY = 0, fwdZ = -1;
    if (camera) {
      camX = camera.position.x;
      camY = camera.position.y;
      camZ = camera.position.z;
      const cm = camera.matrixWorld && camera.matrixWorld.elements;
      if (cm) {
        camRightX = cm[0]; camRightY = cm[1]; camRightZ = cm[2];
        camUpX    = cm[4]; camUpY    = cm[5]; camUpZ    = cm[6];
        fwdX      = -cm[8]; fwdY     = -cm[9]; fwdZ     = -cm[10];
      } else {
        camera.getWorldDirection(vCamFwd);
        fwdX = vCamFwd.x; fwdY = vCamFwd.y; fwdZ = vCamFwd.z;
      }
    }

    let live = 0;
    const vyDrag = dt > 0 ? Math.exp(-dt * 1.45) : 1.0;
    const floorY = (body ? (body.y || 0) : 0) - 0.15;
    const curlPhaseBase = simClock * 0.85;

    for (let i = 0; i < cap; i++) {
      const o = i * PF_STRIDE;
      const life = pfData[o + 7];
      if (life <= 0) continue;
      const age = pfData[o + 6] + dt;
      if (age >= life) {
        pfData[o + 7] = 0;
        continue;
      }
      pfData[o + 6] = age;
      const u = age / life;

      if (dt > 0) {
        const kd = dt * pfData[o + 23];
        const drag = 1.0 / (1.0 + kd + 0.5 * kd * kd);
        const buoy = pfData[o + 22];
        const px = pfData[o];
        const py = pfData[o + 1];
        const pz = pfData[o + 2];

        // Relax horizontal air velocity toward ambient trackside wind
        let vx = windVelX + (pfData[o + 3] - windVelX) * drag;
        let vz = windVelZ + (pfData[o + 5] - windVelZ) * drag;
        let vy = pfData[o + 4] * vyDrag + buoy * dt;

        // Aerodynamic rear-wing / diffuser wake vortex behind the player car
        if (hasWake) {
          const rx = px - bx;
          const rz = pz - bz;
          const along = rx * bsh + rz * bch;   // +forward, -aft behind car
          const lat = rx * bch - rz * bsh;     // +left, -right of centerline
          if (along < 1.2 && along > -17.0 && lat > -3.8 && lat < 3.8 && py < by + 3.6) {
            const aftDist = clamp((1.2 - along) * (1.0 / 18.2), 0, 1);
            const aftEnv = 4.0 * aftDist * (1.0 - aftDist); // smooth arch 0->1->0 (matches sin(pi*t))
            const absLat = lat < 0 ? -lat : lat;
            const latEnv = 1.0 - absLat * (1.0 / 3.8);
            const wEnv = aftEnv * latEnv * wakeStrength;
            vy += (2.15 * wEnv) * dt;
            const outSign = lat >= 0 ? 1 : -1;
            const swirlLat = outSign * 1.45 * wEnv * (0.4 + 0.6 * aftDist);
            const suctionFwd = 2.6 * wEnv * (1.0 - aftDist);
            vx += (bsh * suctionFwd + bch * swirlLat) * dt;
            vz += (bch * suctionFwd - bsh * swirlLat) * dt;
          }
        }

        // Divergence-free analytical 3D curl turbulence via L1-cached sine LUT
        const curlK = pfData[o + 19];
        if (curlK > 0.05) {
          const phase = curlPhaseBase + pfData[o + 16] * 6.2831853;
          const sx = px * 0.42 + phase;
          const sy = py * 0.55 + phase * 0.7;
          const sz = pz * 0.42 - phase * 0.8;
          const turbDt = (0.85 + 1.35 * u) * curlK * dt;
          const i1 = ((sz + sy) * RAD_TO_LUT) | 0;
          const i2 = (sy * 1.3 * RAD_TO_LUT) | 0;
          const i3 = ((sx - sz) * RAD_TO_LUT) | 0;
          const i4 = ((sx + sy) * RAD_TO_LUT) | 0;
          vx += (SIN_LUT[i1 & 255] - SIN_LUT[(i2 + 64) & 255]) * turbDt;
          vy += (SIN_LUT[i3 & 255] * 0.55) * turbDt;
          vz += (SIN_LUT[(i4 + 64) & 255] - SIN_LUT[(i2 - 10) & 255]) * turbDt;
        }

        const nx = px + vx * dt;
        let ny = py + vy * dt;
        const nz = pz + vz * dt;

        // Soft floor cushion near ground level so puffs roll across asphalt instead of sinking beneath it
        if (ny < floorY && vy < 0) {
          ny = floorY;
          vy *= -0.15;
        }

        pfData[o] = nx;
        pfData[o + 1] = ny;
        pfData[o + 2] = nz;
        pfData[o + 3] = vx;
        pfData[o + 4] = vy;
        pfData[o + 5] = vz;
        pfData[o + 14] += pfData[o + 15] * (1.0 - 0.55 * u) * dt;
      }

      // Smooth sub-linear expansion: thin streaky source blooming cleanly into wide soft overlapping billows
      const grow = u * 0.42 + Math.sqrt(u) * 0.58;
      const rad = pfData[o + 8] + (pfData[o + 9] - pfData[o + 8]) * grow;

      // Fast physical birth merge (16 ms so front-tyre lock-up wisps read cleanly from onboard T-cam) + long wispy decay
      const fadeIn = sstep(0.0, 0.016, age);
      const tailLin = 1.0 - sstep(0.18, 1.0, u);
      const op = pfData[o + 13] * fadeIn * tailLin * (0.58 + 0.42 * tailLin);
      if (op <= 0.002) continue;

      // Linear camera-forward depth for exact back-to-front sorting + near-camera fade guard
      const dxC = pfData[o] - camX;
      const dyC = pfData[o + 1] - camY;
      const dzC = pfData[o + 2] - camZ;
      const viewZ = dxC * fwdX + dyC * fwdY + dzC * fwdZ;
      if (viewZ < -rad * 1.6) continue;
      const camDist = Math.hypot(dxC, dyC, dzC);
      const nearMul = camera ? sstep(0.7, 2.2, camDist) : 1.0;
      const effOp = op * nearMul;
      if (effOp <= 0.002) continue;

      // 16-bit descending depth key: farthest puffs get smallest key -> emitted first (back-to-front)
      const qDepth = Math.max(0, Math.min(65535, (viewZ * 160.0 + 1024.0) | 0));
      sortIds[live] = i;
      sortKeys[live] = 65535 - qDepth;
      sortRad[i] = rad;
      sortOp[i] = effOp;
      sortViewZ[i] = viewZ;
      live++;
    }

    // O(N) 2-pass 8-bit LSD radix sort (zero allocations, exact back-to-front painter order)
    if (live > 1) {
      radixCount.fill(0);
      for (let i = 0; i < live; i++) radixCount[sortKeys[i] & 255]++;
      let sum = 0;
      for (let b = 0; b < 256; b++) {
        const c = radixCount[b];
        radixCount[b] = sum;
        sum += c;
      }
      for (let i = 0; i < live; i++) {
        const k = sortKeys[i];
        const dst = radixCount[k & 255]++;
        sortTmp[dst] = sortIds[i];
        sortTmpKeys[dst] = k;
      }

      radixCount.fill(0);
      for (let i = 0; i < live; i++) radixCount[(sortTmpKeys[i] >>> 8) & 255]++;
      sum = 0;
      for (let b = 0; b < 256; b++) {
        const c = radixCount[b];
        radixCount[b] = sum;
        sum += c;
      }
      for (let i = 0; i < live; i++) {
        const k = sortTmpKeys[i];
        const dst = radixCount[(k >>> 8) & 255]++;
        sortIds[dst] = sortTmp[i];
      }
    }

    // Front-to-back cumulative screen-coverage overdraw guard: keeps close smoke crisp while
    // throttling redundant deep layers once stacked coverage exceeds MAX_SMOKE_COVERAGE screen areas
    const tanHalfFov = Math.tan((((camera && camera.fov) || 56) * Math.PI) / 360);
    let covAccum = 0;
    for (let s = live - 1; s >= 0; s--) {
      const i = sortIds[s];
      const vz = Math.max(0.45, sortViewZ[i]);
      const rFrac = sortRad[i] / (vz * tanHalfFov);
      const areaFrac = Math.min(1.5, 0.44 * rFrac * rFrac);
      const contrib = areaFrac * clamp(sortOp[i] * 1.4, 0.05, 1.0);
      if (covAccum >= MAX_SMOKE_COVERAGE) {
        const remain = MAX_SMOKE_COVERAGE / (covAccum + contrib);
        sortOp[i] *= clamp(remain * 0.55, 0.0, 0.5);
      } else if (covAccum + contrib > MAX_SMOKE_COVERAGE) {
        const allow = Math.max(0.08, (MAX_SMOKE_COVERAGE - covAccum) / Math.max(1e-4, contrib));
        sortOp[i] *= allow;
      }
      covAccum += contrib;
    }
    fxStats.smokeCoverage = Math.round(Math.min(covAccum, MAX_SMOKE_COVERAGE) * 100) / 100;

    // Pack sorted live puffs into instanced GPU buffers (reusing precomputed rad/op)
    for (let s = 0; s < live; s++) {
      const i = sortIds[s];
      const o = i * PF_STRIDE;
      const u = pfData[o + 6] / pfData[o + 7];
      const f0 = pfData[o + 17];
      const frame = f0 + u * (15.0 - f0);

      // Project puff 3D velocity onto camera plane so fresh puffs stretch smoothly along airflow / tyre velocity
      const baseStretch = pfData[o + 18];
      let orientAng = pfData[o + 14];
      let effStretch = baseStretch;
      if (baseStretch > 1.08) {
        const vx = pfData[o + 3];
        const vy = pfData[o + 4];
        const vz = pfData[o + 5];
        const vLenSq = vx * vx + vy * vy + vz * vz;
        if (vLenSq > 0.09) {
          const vSx = vx * camRightX + vy * camRightY + vz * camRightZ;
          const vSy = vx * camUpX + vy * camUpY + vz * camUpZ;
          const projSq = vSx * vSx + vSy * vSy;
          if (projSq > 0.02) {
            orientAng = Math.atan2(vSy, vSx);
            const foreshort = Math.sqrt(projSq / (vLenSq > projSq ? vLenSq : projSq));
            effStretch = 1.0 + (baseStretch - 1.0) * (0.38 + 0.62 * foreshort);
          } else {
            effStretch = 1.0;
          }
        } else {
          effStretch = 1.0;
        }
      }

      const q = s * 4;
      pfPosSize[q] = pfData[o];
      pfPosSize[q + 1] = pfData[o + 1];
      pfPosSize[q + 2] = pfData[o + 2];
      pfPosSize[q + 3] = sortRad[i];

      pfColorOp[q] = pfData[o + 10];
      pfColorOp[q + 1] = pfData[o + 11];
      pfColorOp[q + 2] = pfData[o + 12];
      pfColorOp[q + 3] = sortOp[i];

      pfAnim[q] = u;
      pfAnim[q + 1] = orientAng;
      pfAnim[q + 2] = pfData[o + 16];
      pfAnim[q + 3] = frame > 15.0 ? 15.0 : frame;

      pfStyle[q] = effStretch;
      pfStyle[q + 1] = pfData[o + 19];
      pfStyle[q + 2] = pfData[o + 20];
      pfStyle[q + 3] = pfData[o + 21];
    }

    pfGeo.instanceCount = live;
    pfMesh.visible = live > 0;
    if (live > 0) {
      aPfPosSize.needsUpdate = true;
      aPfColorOp.needsUpdate = true;
      aPfAnim.needsUpdate = true;
      aPfStyle.needsUpdate = true;
    }
    fxStats.puffs = live;
    const uHasDepth = pfMat && pfMat.uniforms && pfMat.uniforms.uHasDepth;
    fxStats.softDepth = !!(softDepthReady && uHasDepth && uHasDepth.value > 0.5);
  }

  function stepDebris(dt) {
    const cap = tierCap().debris;
    const airDrag = dt > 0 ? Math.exp(-dt * 0.42) : 1;
    let live = 0;

    for (let i = 0; i < cap; i++) {
      const o = i * 19;
      const life = dbData[o + 16];
      if (life <= 0) continue;
      const age = dbData[o + 15] + dt;
      if (age >= life) {
        dbData[o + 16] = 0;
        continue;
      }
      dbData[o + 15] = age;

      if (dt > 0) {
        dbData[o + 3] *= airDrag;
        dbData[o + 5] *= airDrag;
        dbData[o + 4] -= 9.81 * dt;
        dbData[o] += dbData[o + 3] * dt;
        dbData[o + 1] += dbData[o + 4] * dt;
        dbData[o + 2] += dbData[o + 5] * dt;

        dbData[o + 6] += dbData[o + 9] * dt;
        dbData[o + 7] += dbData[o + 10] * dt;
        dbData[o + 8] += dbData[o + 11] * dt;

        // Ground bounce + spin damping so shards skitter realistically across asphalt
        const floorY = dbData[o + 17] + Math.max(dbData[o + 13] * 0.4, 0.012);
        if (dbData[o + 1] < floorY && dbData[o + 4] < 0) {
          dbData[o + 1] = floorY;
          if (Math.abs(dbData[o + 4]) > 0.65) {
            dbData[o + 4] = -dbData[o + 4] * 0.40;
            dbData[o + 3] *= 0.76;
            dbData[o + 5] *= 0.76;
            dbData[o + 9] *= 0.74;
            dbData[o + 10] *= 0.74;
            dbData[o + 11] *= 0.74;
          } else {
            dbData[o + 4] = 0;
            dbData[o + 3] *= Math.exp(-dt * 8.0);
            dbData[o + 5] *= Math.exp(-dt * 8.0);
            dbData[o + 9] *= 0.5;
            dbData[o + 10] *= 0.5;
            dbData[o + 11] *= 0.5;
          }
        }
      }

      // Shrink gracefully during final 18% of lifetime so settled shards vanish cleanly
      const u = age / life;
      const shrink = 1.0 - sstep(0.82, 1.0, u);
      if (shrink <= 0.01) continue;

      vPos.set(dbData[o], dbData[o + 1], dbData[o + 2]);
      eRot.set(dbData[o + 6], dbData[o + 7], dbData[o + 8]);
      qRot.setFromEuler(eRot);
      vScale.set(dbData[o + 12] * shrink, dbData[o + 13] * shrink, dbData[o + 14] * shrink);
      mDummy.compose(vPos, qRot, vScale);
      dbMesh.setMatrixAt(live, mDummy);
      dbMesh.setColorAt(live, tmpCol.setRGB(dbColorR[i], dbColorG[i], dbColorB[i]));
      live++;
    }

    // Also render dynamic physics-simulated crash debris from world.debris[] / body.debris[]
    const physDebris = (world && Array.isArray(world.debris) && world.debris.length)
      ? world.debris
      : (world && world.body && Array.isArray(world.body.debris) ? world.body.debris : null);
    if (physDebris) {
      for (let i = 0; i < physDebris.length && live < MAX_DEBRIS; i++) {
        const d = physDebris[i];
        if (!d || !d.pos || !d.half) continue;
        const maxL = d.maxLife || 1;
        const ageFrac = d.life != null ? clamp(d.life / maxL, 0, 1) : 0;
        // Physics debris life counts upward (0 -> maxLife): appear at full size, shrink only in final 18%
        const shrink = 1.0 - sstep(0.82, 1.0, ageFrac);
        if (shrink <= 0.01) continue;
        vPos.set(d.pos[0], d.pos[1], d.pos[2]);
        if (d.quat && d.quat.length === 4) qRot.set(d.quat[0], d.quat[1], d.quat[2], d.quat[3]);
        else qRot.identity();
        vScale.set(d.half[0] * 2 * shrink, d.half[1] * 2 * shrink, d.half[2] * 2 * shrink);
        mDummy.compose(vPos, qRot, vScale);
        dbMesh.setMatrixAt(live, mDummy);
        const painted = d.part === 'wing' || d.part === 'front_wing' || d.part === 'rear_wing' ||
          d.part === 'body' || d.kind === 'front_wing' || d.kind === 'rear_wing' || d.kind === 'livery';
        if (painted) tmpCol.copy(liveryColor);
        else tmpCol.setRGB(0.08, 0.085, 0.10);
        dbMesh.setColorAt(live, tmpCol);
        live++;
      }
    }

    dbMesh.count = live;
    dbMesh.visible = live > 0;
    if (live > 0) {
      dbMesh.instanceMatrix.needsUpdate = true;
      if (dbMesh.instanceColor) dbMesh.instanceColor.needsUpdate = true;
    }
    fxStats.debris = live;
  }

  function stepHeatHaze(dt, camName, wet) {
    const body = world && world.body;
    const onboard = camName === 'cockpit' || camName === 'tcam' || camName === 'nose';
    if (!body || !player || player.hidden || onboard) {
      heatMesh.visible = false;
      fxStats.heat = 0;
      return;
    }

    overrunFlash = Math.max(0, overrunFlash - dt * 6.5);

    const spd = body.speed || 0;
    const thr = body.throttle || 0;
    const rpm = body.rpm != null ? body.rpm : 0.25;

    // Real exhaust heat haze is strongest at idle / slow corners / hard acceleration,
    // stretching cleanly into a tighter high-speed wake shimmer at 250+ km/h
    const lowSpdBoost = 1.0 - 0.42 * sstep(18, 78, spd);
    const load = clamp(0.40 + 0.45 * thr + 0.28 * rpm, 0.35, 1.15);
    const heat = clamp(load * lowSpdBoost * (1.0 - 0.35 * wet), 0, 1);

    const hu = heatMat.uniforms;
    hu.uTime.value = heatClock;
    hu.uHeat.value = heat;
    hu.uBuoyancy.value = 1.0 - sstep(2, 34, spd);
    hu.uTurbulence.value = 0.72 + 0.65 * thr + 0.35 * sstep(15, 70, spd);
    hu.uFlowRate.value = 5.5 + thr * 11.0 + spd * 0.24;
    hu.uOverrun.value = overrunFlash;
    if (scene && scene.fog) {
      hu.uSkyTint.value.copy(scene.fog.color).lerp(tmpCol.setRGB(1.0, 0.96, 0.88), 0.55);
    }

    // Stretch plume slightly longer with throttle & speed
    const lenScale = 0.78 + 0.38 * thr + 0.28 * sstep(10, 75, spd);
    heatMesh.scale.set(1.0, 1.0, lenScale);
    heatMesh.visible = heat > 0.04 || overrunFlash > 0.02;
    fxStats.heat = Math.round(heat * 100) / 100;
  }

  function stepSkidsAndFlash(dt) {
    if (skidDirty) {
      aSkidPos.needsUpdate = true;
      aSkidCol.needsUpdate = true;
      skidGeo.setDrawRange(0, skidCount * 6);
      skidMesh.visible = skidCount > 0;
      skidDirty = false;
    }
    if (flashIntensity > 0) {
      if (dt > 0) {
        flashIntensity *= Math.exp(-dt / 0.065);
        if (flashIntensity < 0.04) flashIntensity = 0;
      }
      impactLight.intensity = flashIntensity;
      fxStats.flashIntensity = Math.round(flashIntensity * 100) / 100;
    } else if (impactLight.intensity !== 0) {
      impactLight.intensity = 0;
      fxStats.flashIntensity = 0;
    }
  }

  function update(dt, o = {}) {
    const stepDt = Math.max(0, Math.min(0.08, dt || 0));
    heatClock += stepDt;
    const wet = clamp(o.wet || 0, 0, 1);
    const cam = o.camera || ctx.camera;
    const camName = o.camName || 'chase';

    if (stepDt > 0) {
      emitPlayerEffects(stepDt, wet);
      if (cam) emitAIEffects(stepDt, cam.position, wet);
    }

    stepSparks(stepDt, cam);
    stepPuffs(stepDt, cam, camName);
    stepDebris(stepDt);
    stepSkidsAndFlash(stepDt);
    stepHeatHaze(stepDt, camName, wet);
  }

  function setQuality(q) {
    if (!TIERS[q] || q === curQuality) return;
    curQuality = q;
    fxStats.quality = q;
    if (q === 'low') {
      softDepthReady = false;
      const uHasDepth = pfMat && pfMat.uniforms && pfMat.uniforms.uHasDepth;
      if (uHasDepth) uHasDepth.value = 0.0;
      fxStats.softDepth = false;
    }
  }

  function stats() {
    return {
      sparks: fxStats.sparks,
      puffs: fxStats.puffs,
      debris: fxStats.debris,
      skids: fxStats.skids,
      heat: fxStats.heat,
      flashIntensity: fxStats.flashIntensity,
      smokeCoverage: fxStats.smokeCoverage,
      hits: prevHitCount,
      quality: fxStats.quality,
      softDepth: fxStats.softDepth,
    };
  }

  function dispose() {
    group.removeFromParent();
    impactLight.removeFromParent();
    heatMesh.removeFromParent();
    pfMesh.onBeforeRender = null;
    if (depthSnapGl) {
      if (depthSnapFbo) depthSnapGl.deleteFramebuffer(depthSnapFbo);
      if (depthSnapGlTex) depthSnapGl.deleteTexture(depthSnapGlTex);
      depthSnapFbo = null;
      depthSnapGlTex = null;
      depthSnapGl = null;
    }
    fallbackDepthTex.dispose();
    depthProxyTex.dispose();
    spGeo.dispose();
    spMat.dispose();
    pfGeo.dispose();
    pfMat.dispose();
    dbGeo.dispose();
    dbMat.dispose();
    skidGeo.dispose();
    skidMat.dispose();
    heatGeo.dispose();
    heatMat.dispose();
  }

  return { update, event, setQuality, stats, dispose };
}

export default { createDriveFX };
