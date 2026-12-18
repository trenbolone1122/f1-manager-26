// Volumetric wet-weather F1 spray system (100% procedural WebGL2 instanced sprites).
// Features:
//   - Twin rear-tyre rooster tails, high-energy center Venturi diffuser jet, front-tyre
//     side spray sheets, and long wind-drifted hanging wake clouds.
//   - Physically scaled with standing water & speed (minimal < 80 km/h, massive > 200 km/h)
//     plus sub-frame path interpolation so high-speed plumes stay continuous with zero gaps.
//   - Shared volumetric shading architecture: procedural 6-way directional transmittance
//     mist atlas, velocity-stretched near-source jets, animated curl-noise edge erosion,
//     warning-free hardware scene-depth soft fade, back-to-front O(N) bucket sort,
//     overcast sky + pulsing FIA crimson rain-light internal scatter + night floodlights.
//   - Camera-aware optics: dense visibility-cutting rival spray in cockpit/onboard view,
//     with near-camera fade, coverage cap, and player corridor thinning so chase view
//     never whites out.
// Export: createSpray({ scene, path, cars, quality, night })
//   -> { update(dt, state), setQuality(q), setEnabled(on), dispose(), stats() }
import * as THREE from 'three';
import { extractFocusVelocity } from './rain-motion.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Strictly within gpu.js rain.spray budgets (260 / 800 / 1400 / 2000) and single instanced draw call
const TIER = {
  low:   260,
  med:   680,
  high:  1150,
  ultra: 1400,
};

// ---------------------------------------------------------------------------
// Deterministic procedural 2D/3D noise for volumetric mist texture baking
// ---------------------------------------------------------------------------
function hash3(ix, iy, iz, seed) {
  let n = Math.imul(ix, 374761393)
        + Math.imul(iy, 668265263)
        + Math.imul(iz, 2147483647)
        + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function vnoise3(x, y, z, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz, seed),         n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed),     n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed),     n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed), n111 = hash3(ix + 1, iy + 1, iz + 1, seed);
  const x00 = n000 + (n100 - n000) * ux;
  const x10 = n010 + (n110 - n010) * ux;
  const x01 = n001 + (n101 - n001) * ux;
  const x11 = n011 + (n111 - n011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

function fbm3(x, y, z, seed, oct = 3) {
  let v = 0, a = 0.54, f = 1.0, norm = 0;
  for (let o = 0; o < oct; o++) {
    v += a * vnoise3(x * f, y * f, z * f, seed + o * 23);
    norm += a;
    f *= 2.07;
    a *= 0.48;
  }
  return v / norm;
}

function hash2T(ix, iy, p, seed) {
  const x = ((ix % p) + p) % p;
  const y = ((iy % p) + p) % p;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function vnoise2Tile(x, y, p, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2T(ix, iy, p, seed),     b = hash2T(ix + 1, iy, p, seed);
  const c = hash2T(ix, iy + 1, p, seed), d = hash2T(ix + 1, iy + 1, p, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2Tile(u, v, baseFreq, seed, oct = 4) {
  let val = 0, amp = 0.52, freq = baseFreq, norm = 0;
  for (let o = 0; o < oct; o++) {
    val += amp * vnoise2Tile(u * freq, v * freq, freq, seed + o * 31);
    norm += amp;
    freq *= 2;
    amp *= 0.48;
  }
  return val / norm;
}

// ---------------------------------------------------------------------------
// Shared procedural volumetric mist texture set (baked once per session)
//   - tSprayRLU (256x256, 2x2 tiles): R=+X, G=-X, B=+Y directional transmittance, A=soft mist density
//   - tSprayBDF (256x256, 2x2 tiles): R=-Y transmittance, G=forward/core transmittance, B=wispy veil, A=radial envelope
//   - tSprayCurl (128x128 tileable):  RG=curl warp vector, B=organic mist erosion noise, A=fine streak grain
// ---------------------------------------------------------------------------
let sharedTexSet = null;

function buildSprayTextureSet() {
  if (sharedTexSet) return sharedTexSet;

  const S = 256;
  const H = 128; // 2x2 atlas of 128x128 organic mist puffs
  const rlu = new Uint8Array(S * S * 4);
  const bdf = new Uint8Array(S * S * 4);

  // Soft wispy mist lobes per tile (airy overlapping vapor clouds, zero hard cauliflower balls)
  const tileSeeds = [19, 67, 131, 211];
  const lobes = [];
  for (let t = 0; t < 4; t++) {
    const arr = [];
    const sd = tileSeeds[t];
    for (let k = 0; k < 7; k++) {
      const ang = (k / 7) * Math.PI * 2 + hash3(k, t, 1, sd) * 0.9;
      const rad = k === 0 ? 0.05 : (0.14 + hash3(k, t, 2, sd) * 0.28);
      arr.push({
        cx: Math.cos(ang) * rad,
        cy: Math.sin(ang) * rad,
        cz: (hash3(k, t, 3, sd) - 0.5) * 0.34,
        r:  k === 0 ? 0.66 : (0.40 + hash3(k, t, 4, sd) * 0.24),
        w:  k === 0 ? 0.85 : (0.52 + hash3(k, t, 5, sd) * 0.34),
      });
    }
    lobes.push(arr);
  }

  function sampleMistVolume(x, y, z, tileIdx) {
    const r2 = x * x + y * y + z * z;
    if (r2 >= 1.0) return 0;
    const r = Math.sqrt(r2);
    // Wide feather envelope so sprite edges dissolve long before quad boundary
    const env = 1.0 - sstep(0.10, 0.94, r);
    if (env <= 0.001) return 0;

    const lb = lobes[tileIdx];
    let blob = 0;
    for (let k = 0; k < lb.length; k++) {
      const L = lb[k];
      const dx = x - L.cx, dy = y - L.cy, dz = z - L.cz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / L.r;
      if (d < 1.0) {
        const w = 1.0 - d * d;
        blob = Math.max(blob, w * w * L.w);
      }
    }
    const sd = tileSeeds[tileIdx];
    // Airy fine-grained water mist turbulence
    const nLo = fbm3(x * 2.4 + 3.1, y * 2.4 + 1.7, z * 2.4 + 2.3, sd, 3);
    const nHi = vnoise3(x * 5.8 + 7.2, y * 5.8 + 4.1, z * 5.8 + 6.4, sd + 101);
    const d = env * (0.28 + 0.72 * blob) * clamp(0.28 + 1.02 * nLo + 0.22 * (nHi - 0.5), 0, 1);
    return Math.pow(clamp(d, 0, 1), 1.10);
  }

  // Raymarch directional transmittance along 5 axes inside unit sphere
  const DIRS = [
    [ 1,  0,  0], // +X right
    [-1,  0,  0], // -X left
    [ 0,  1,  0], // +Y up
    [ 0, -1,  0], // -Y down
    [ 0,  0,  1], // +Z front/core
  ];

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const tileIdx = ty * 2 + tx;
      const sd = tileSeeds[tileIdx];
      for (let py = 0; py < H; py++) {
        const v = (py + 0.5) / H;
        const y = (v - 0.5) * 2.0; // -1 bottom .. +1 top
        for (let px = 0; px < H; px++) {
          const u = (px + 0.5) / H;
          const x = (u - 0.5) * 2.0;
          const r = Math.hypot(x, y);
          const env2D = 1.0 - sstep(0.12, 0.92, r);

          // Integrate mist optical depth along view ray through unit sphere
          let colD = 0;
          let wispD = 0;
          let zPeak = 0;
          let maxD = 0;
          if (r < 0.98) {
            const zHalf = Math.sqrt(Math.max(0, 0.98 - r * r));
            const steps = 6;
            const dz = (2 * zHalf) / steps;
            for (let s = 0; s < steps; s++) {
              const z = -zHalf + (s + 0.5) * dz;
              const d = sampleMistVolume(x, y, z, tileIdx);
              colD += d * dz;
              if (d > maxD) { maxD = d; zPeak = z; }
            }
            const fineN = fbm3(x * 4.2 + 5.1, y * 4.2 + 2.9, 0.4, sd + 177, 3);
            wispD = env2D * clamp(0.18 + 1.05 * fineN, 0, 1);
          }

          const density = clamp(1.0 - Math.exp(-colD * 1.45), 0, 1) * env2D;

          // Compute soft 5-axis directional transmittance around zPeak (gentle contrast for luminous water mist)
          const tr = [1, 1, 1, 1, 1];
          if (density > 0.004) {
            for (let di = 0; di < 5; di++) {
              const dir = DIRS[di];
              let od = 0;
              for (let k = 1; k <= 4; k++) {
                const dist = k * 0.24;
                od += sampleMistVolume(
                  x + dir[0] * dist,
                  y + dir[1] * dist,
                  zPeak + dir[2] * dist,
                  tileIdx
                ) * 0.26;
              }
              // Higher transmittance floor (0.48) so water mist stays soft & translucent, never dark cartoon smoke
              tr[di] = 0.48 + 0.52 * Math.exp(-od * 1.18);
            }
          }

          const gx = tx * H + px;
          const gy = ty * H + py;
          const idx = (gy * S + gx) * 4;
          rlu[idx]     = Math.round(clamp(tr[0], 0, 1) * 255);
          rlu[idx + 1] = Math.round(clamp(tr[1], 0, 1) * 255);
          rlu[idx + 2] = Math.round(clamp(tr[2], 0, 1) * 255);
          rlu[idx + 3] = Math.round(clamp(density, 0, 1) * 255);

          bdf[idx]     = Math.round(clamp(tr[3], 0, 1) * 255);
          bdf[idx + 1] = Math.round(clamp(tr[4], 0, 1) * 255);
          bdf[idx + 2] = Math.round(clamp(wispD, 0, 1) * 255);
          bdf[idx + 3] = Math.round(clamp(env2D, 0, 1) * 255);
        }
      }
    }
  }

  // Tileable 128x128 curl displacement + mist erosion + fine droplet streak grain LUT
  const CS = 128;
  const curlData = new Uint8Array(CS * CS * 4);
  const eps = 1.0 / CS;
  for (let py = 0; py < CS; py++) {
    const v = (py + 0.5) / CS;
    for (let px = 0; px < CS; px++) {
      const u = (px + 0.5) / CS;
      const pL = fbm2Tile(u - eps, v, 4, 307, 3);
      const pR = fbm2Tile(u + eps, v, 4, 307, 3);
      const pD = fbm2Tile(u, v - eps, 4, 307, 3);
      const pU = fbm2Tile(u, v + eps, 4, 307, 3);
      const cx = clamp(0.5 + (pU - pD) * 4.2, 0, 1);
      const cy = clamp(0.5 - (pR - pL) * 4.2, 0, 1);
      const erode = fbm2Tile(u, v, 4, 419, 4);
      // Anisotropic fine spray streak grain (higher frequency perpendicular to flow X)
      const streak = fbm2Tile(u * 0.5, v, 8, 523, 3);
      const idx = (py * CS + px) * 4;
      curlData[idx]     = Math.round(cx * 255);
      curlData[idx + 1] = Math.round(cy * 255);
      curlData[idx + 2] = Math.round(clamp(erode, 0, 1) * 255);
      curlData[idx + 3] = Math.round(clamp(streak, 0, 1) * 255);
    }
  }

  const makeTex = (arr, size, wrap) => {
    const tex = new THREE.DataTexture(arr, size, size, THREE.RGBAFormat);
    tex.wrapS = wrap;
    tex.wrapT = wrap;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  sharedTexSet = {
    tSprayRLU:  makeTex(rlu, S, THREE.ClampToEdgeWrapping),
    tSprayBDF:  makeTex(bdf, S, THREE.ClampToEdgeWrapping),
    tSprayCurl: makeTex(curlData, CS, THREE.RepeatWrapping),
  };
  return sharedTexSet;
}

// ---------------------------------------------------------------------------
// Volumetric Mist Shaders (6-way lighting, velocity-stretch, animated curl
// erosion, scene-depth soft fade, rain-light core scatter, night floodlights,
// cockpit vs chase optical protection)
// ---------------------------------------------------------------------------
const SPRAY_VS = /* glsl */`
attribute vec4 aPosSize;  // xyz world center, w diameter (m)
attribute vec4 aAnim;     // x: life 0..1, y: opacity, z: rotRad, w: stretch (1..2.8 along vel axis)
attribute vec4 aFlow;     // x: velAngleRad (screen space), y: redGlow, z: kindFlag (0..3), w: tileSeed + focusFlag*10.0

uniform vec3 uCamRight, uCamUp, uFocus, uSunDir;
uniform vec2 uNearFade;     // x: fadeStart m, y: fadeFull m
uniform vec3 uMaxScreen;    // x: dampStart frac, y: dampFull frac, z: dampStrength
uniform float uClear;       // chase player-corridor thinning (0 in cockpit/free)
uniform float uNightFactor;
uniform float uFloodlight;
uniform float uTime;

varying vec2 vLocalUv;
varying vec2 vTileOff;
varying vec2 vRotCS;
varying float vLife;
varying float vAlpha;
varying float vGlow;
varying float vStreak;
varying float vTileSeed;
varying float vFogDist;
varying float vEyeDepth;
varying float vSize;
varying float vForwardScatter;
varying float vFloodPool;
varying vec3 vSunLocal;
varying vec3 vUpLocal;

void main() {
  vec2 c = position.xy; // -0.5..0.5
  float size = aPosSize.w;
  float life = aAnim.x;
  float stretch = aAnim.w;
  float kind = aFlow.z;

  // Extract focus-car ownership flag packed into aFlow.w (>= 5.0 means player/focus car)
  float isFocusCar = step(5.0, aFlow.w);
  float tileSeed = aFlow.w - isFocusCar * 10.0;

  // Velocity-aligned stretch near emission source, smoothly relaxing into soft billows
  float velAng = aFlow.x;
  float vc = cos(velAng), vs = sin(velAng);
  float streakAmt = clamp((stretch - 1.0) / 1.6, 0.0, 1.0);
  // Slight perpendicular pinch on fast stretched rooster/front spray jets so they read as taut mist ribbons
  float perpScale = mix(1.0, 0.72, streakAmt * (1.0 - smoothstep(0.15, 0.72, life)));
  vec2 sc = vec2(c.x * stretch, c.y * perpScale);
  vec2 worldOff2 = vec2(sc.x * vc - sc.y * vs, sc.x * vs + sc.y * vc);

  vec3 center = aPosSize.xyz;
  vec3 wp = center + (uCamRight * worldOff2.x + uCamUp * worldOff2.y) * size;

  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vec4 mvCenter = viewMatrix * vec4(center, 1.0);
  gl_Position = projectionMatrix * mv;

  float dep = max(-mvCenter.z, 0.05);
  vEyeDepth = max(-mv.z, 0.05);
  vFogDist = dep;
  vSize = size;
  vLife = life;
  vGlow = aFlow.y;
  vStreak = streakAmt;

  // Smooth near-camera fade so particles never pop as hard quads on the lens
  float nearA = smoothstep(uNearFade.x, uNearFade.y, dep);

  // Screen-coverage damp prevents giant close billboards from whiting out chase view
  float screenFrac = (size * projectionMatrix[1][1]) / (2.0 * dep);
  float covDamp = 1.0 - uMaxScreen.z * smoothstep(uMaxScreen.x, uMaxScreen.y, screenFrac);

  float a = aAnim.y * nearA * covDamp;

  // Chase view only: preserve crisp readability of the player car while keeping rival plumes & outer rooster tails bold
  if (uClear > 0.001) {
    vec4 fv = viewMatrix * vec4(uFocus, 1.0);
    float fz = -fv.z;
    if (fz > 1.2) {
      vec4 fc = projectionMatrix * fv;
      vec2 carNdc = fc.xy / max(fc.w, 0.001);
      vec2 curNdc = gl_Position.xy / max(gl_Position.w, 0.001);
      vec2 off = (curNdc - carNdc) * vec2(1.0, 1.35);
      float inFront = (1.0 - smoothstep(fz - 2.4, fz + 0.6, dep))
                    * (1.0 - smoothstep(0.28, 0.88, length(off)));
      // Thin player's own spray directly between chase camera & rear wing more strongly than rivals
      float focusBoost = mix(0.68, 1.0, isFocusCar);
      a *= 1.0 - uClear * focusBoost * inFront;
    }
  }

  vAlpha = a;
  vLocalUv = c + 0.5;
  float tile = floor(fract(tileSeed * 13.37) * 4.0);
  vTileOff = vec2(mod(tile, 2.0), floor(tile * 0.5)) * 0.5;
  vTileSeed = tileSeed;

  // Decoupled internal texture rotation (avoids rotating stretched jet silhouette awkwardly)
  float iRot = aAnim.z;
  vRotCS = vec2(cos(iRot), sin(iRot));

  // Basis projection of sun & world-up into billboard space for 6-way directional transmittance
  vec3 camFwd = normalize(center - cameraPosition);
  vec3 sLocal = vec3(dot(uSunDir, uCamRight), dot(uSunDir, uCamUp), dot(uSunDir, -camFwd));
  vec3 uLocal = vec3(uCamRight.y, uCamUp.y, -camFwd.y);
  // Rotate lighting axes to match internal sprite UV rotation
  float irC = vRotCS.x, irS = vRotCS.y;
  vSunLocal = vec3(sLocal.x * irC + sLocal.y * irS, -sLocal.x * irS + sLocal.y * irC, sLocal.z);
  vUpLocal  = vec3(uLocal.x * irC + uLocal.y * irS, -uLocal.x * irS + uLocal.y * irC, uLocal.z);

  // Mie-like forward scattering along view-to-sun axis
  vForwardScatter = pow(max(dot(camFwd, uSunDir), 0.0), 3.0);

  // Night stadium floodlight overhead pool modulation (~36 m mast spacing along track)
  // Mist higher in the rooster tail / wake rises into the bright halide cones
  float floodWave = 0.5 + 0.5 * cos(center.x * 0.1745) * cos(center.z * 0.1745);
  float plumeLift = clamp(0.62 + 0.38 * smoothstep(0.2, 3.2, center.y - uFocus.y + 0.4), 0.55, 1.15);
  vFloodPool = uNightFactor * (0.34 + 0.66 * pow(floodWave, 1.25)) * plumeLift * clamp(uFloodlight, 0.35, 1.25);
}
`;

const SPRAY_FS = /* glsl */`
uniform sampler2D tSprayRLU;
uniform sampler2D tSprayBDF;
uniform sampler2D tSprayCurl;
uniform sampler2D tSceneDepth;

uniform vec3 uSkyTopCol;
uniform vec3 uSkyHorizCol;
uniform vec3 uGroundCol;
uniform vec3 uSunCol;
uniform vec3 uFogCol;
uniform vec2 uFogRange;     // x: near, y: far
uniform vec2 uDepthInvSize;
uniform vec2 uCamNearFar;
uniform float uHasDepth;
uniform float uAlphaCap;
uniform float uNightFactor;
uniform float uTime;

varying vec2 vLocalUv;
varying vec2 vTileOff;
varying vec2 vRotCS;
varying float vLife;
varying float vAlpha;
varying float vGlow;
varying float vStreak;
varying float vTileSeed;
varying float vFogDist;
varying float vEyeDepth;
varying float vSize;
varying float vForwardScatter;
varying float vFloodPool;
varying vec3 vSunLocal;
varying vec3 vUpLocal;

float linearizeDepth(float d) {
  float zNdc = d * 2.0 - 1.0;
  float n = uCamNearFar.x;
  float f = uCamNearFar.y;
  return (2.0 * n * f) / max(f + n - zNdc * (f - n), 1e-4);
}

void main() {
  if (vAlpha < 0.004) discard;

  // Internal UV rotation around tile center
  vec2 centered = vLocalUv - 0.5;
  vec2 rotUv = vec2(
    centered.x * vRotCS.x - centered.y * vRotCS.y,
    centered.x * vRotCS.y + centered.y * vRotCS.x
  ) + 0.5;

  // Animated curl advection & fine droplet breakup (active even at birth so jets shred into mist, never round blobs)
  vec2 curlUv = rotUv * 1.45 + vec2(vTileSeed * 3.7 + uTime * 0.14, vTileSeed * 5.3 - uTime * 0.11);
  vec4 curlSample = texture2D(tSprayCurl, curlUv);
  vec2 curlDir = (curlSample.rg - 0.5) * 2.0;
  float curlMag = mix(0.068, 0.145, vLife) * (1.0 - 0.35 * vStreak);
  vec2 warpedUv = clamp(rotUv + curlDir * curlMag, 0.02, 0.98);

  vec2 atlasUv = vTileOff + warpedUv * 0.48 + 0.01;
  vec4 rlu = texture2D(tSprayRLU, atlasUv);
  vec4 bdf = texture2D(tSprayBDF, atlasUv);

  float rawDensity = rlu.a;
  float wisp = bdf.b;
  float radialEnv = bdf.a;

  // Fine elongated droplet-streak modulation near fast rooster tails & front spray
  float streakFiber = mix(1.0, 0.68 + 0.58 * curlSample.a, vStreak * (1.0 - vLife * 0.60));

  // Progressive animated-noise edge erosion as mist ages (dissolves into wispy filaments, never hard circles)
  float breakup = mix(curlSample.b, wisp, 0.52);
  float erodeLo = mix(0.08, 0.46, pow(vLife, 1.05));
  float erodeHi = erodeLo + mix(0.32, 0.50, vLife);
  float eroded = smoothstep(erodeLo, erodeHi, rawDensity * (0.58 + 0.68 * breakup) * streakFiber);

  float density = mix(rawDensity * radialEnv, eroded * radialEnv, 0.86);
  float alpha = density * vAlpha;
  if (alpha < 0.004) discard;

  // Hardware scene-depth soft fade against tarmac, barriers, and car bodywork (zero hard sprite clipping)
  if (uHasDepth > 0.5) {
    vec2 screenUv = gl_FragCoord.xy * uDepthInvSize;
    float sceneZ = linearizeDepth(texture2D(tSceneDepth, screenUv).r);
    float diff = sceneZ - vEyeDepth;
    float softDist = clamp(vSize * 0.44, 0.28, 1.85);
    float softFade = smoothstep(0.0, softDist, diff);
    alpha *= softFade;
    if (alpha < 0.004) discard;
  }

  // 6-way directional transmittance evaluation (sun + sky hemisphere + ground bounce)
  vec3 sL = normalize(vSunLocal + vec3(0.0, 0.0001, 0.0));
  vec3 uL = normalize(vUpLocal  + vec3(0.0, 0.0001, 0.0));
  vec3 sW = max(sL, 0.0);
  vec3 sN = max(-sL, 0.0);
  float sSum = max(sW.x + sN.x + sW.y + sN.y + sW.z + sN.z, 0.001);
  float sunTrans = (
    rlu.r * sW.x + rlu.g * sN.x +
    rlu.b * sW.y + bdf.r * sN.y +
    bdf.g * (sW.z + sN.z * 0.85)
  ) / sSum;

  vec3 uW = max(uL, 0.0);
  vec3 uN = max(-uL, 0.0);
  float uSum = max(uW.x + uN.x + uW.y + uN.y + uW.z + uN.z, 0.001);
  float skyTrans = (
    rlu.r * uW.x + rlu.g * uN.x +
    rlu.b * uW.y + bdf.r * uN.y +
    bdf.g * (uW.z + uN.z)
  ) / uSum;

  // Soft overcast sky hemisphere + subtle cool shadow underside + sunlit / silver-rim scatter
  float upMask = clamp(0.42 + 0.58 * skyTrans, 0.0, 1.0);
  vec3 ambient = mix(uGroundCol, mix(uSkyHorizCol, uSkyTopCol, 0.52), upMask);

  // Thin edges transmit more sky light (translucent water mist rim)
  float edgeTrans = 1.0 - density * 0.48;
  float mie = (0.28 + 0.72 * vForwardScatter) * edgeTrans;
  vec3 direct = uSunCol * (sunTrans * 0.62 + mie * 0.42);

  vec3 col = ambient + direct;

  // Night stadium floodlights: overhead cool-white halide shafts + subtle warm asphalt bounce
  if (vFloodPool > 0.004) {
    float topShaft = clamp(0.48 + 0.72 * rlu.b, 0.0, 1.25);
    float btmBounce = clamp(0.35 + 0.55 * bdf.r, 0.0, 1.0);
    vec3 halideKey = vec3(0.76, 0.83, 0.94) * topShaft * (0.70 + 0.45 * edgeTrans);
    vec3 tarmacBounce = vec3(0.24, 0.21, 0.19) * btmBounce * 0.42;
    col += (halideKey + tarmacBounce) * vFloodPool;
  }

  // Pulsing FIA crimson rear rain-light internal scattering (tight ruby core right behind diffuser,
  // anchored strictly to live rear rain-light cone so outer silver-grey wake never tints pink)
  if (vGlow > 0.008) {
    float g = clamp(vGlow, 0.0, 1.45);
    float coreHot = pow(clamp(0.42 + 0.68 * bdf.g, 0.0, 1.15), 1.45) * (0.50 + 0.60 * density);
    float tintMix = clamp(g * 0.44, 0.0, 0.50);
    col = mix(col, col * vec3(1.15, 0.26, 0.22), tintMix);
    vec3 rainLightCol = mix(vec3(1.50, 0.032, 0.010), vec3(2.35, 0.042, 0.012), uNightFactor);
    col += rainLightCol * coreHot * g;
  }

  // Blend smoothly into distance storm fog
  float fogF = smoothstep(uFogRange.x, uFogRange.y, vFogDist) * 0.82;
  col = mix(col, uFogCol, fogF);

  // Camera-mode alpha cap prevents chase whiteout while keeping cockpit mist thick & immersive
  float outA = clamp(alpha, 0.0, uAlphaCap);

  // Output un-premultiplied color through Three.js tone/colorspace hooks, then premultiply
  // cleanly for CustomBlending(One, OneMinusSrcAlpha) on both HDR post RT and direct sRGB low tier
  gl_FragColor = vec4(col, outA);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;
}
`;

export function createSpray({ scene, path = null, cars = null, quality = 'high', night = false } = {}) {
  let curQuality = TIER[quality] ? quality : 'high';
  let enabled = true;
  let emaCpuMs = 0;
  let simTime = 0;
  let gustClock = 0;

  const texSet = buildSprayTextureSet();

  // 1x1 fallback depth texture (bound whenever soft depth is disabled/unavailable)
  const fallbackDepthTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  fallbackDepthTex.needsUpdate = true;

  // WebGL2 hardware depth-snapshot resources (lazy, zero-warning, guarded against MSAA default FBO & low tier)
  const depthProxyTex = new THREE.Texture();
  depthProxyTex.minFilter = THREE.NearestFilter;
  depthProxyTex.magFilter = THREE.NearestFilter;
  depthProxyTex.wrapS = THREE.ClampToEdgeWrapping;
  depthProxyTex.wrapT = THREE.ClampToEdgeWrapping;
  depthProxyTex.generateMipmaps = false;

  let depthSnapGl = null;
  let depthSnapFbo = null;
  let depthSnapGlTex = null;
  let depthSnapW = 0;
  let depthSnapH = 0;
  let depthSnapFmt = 0;
  let depthSnapSrcFbo = null;
  let depthSnapFailed = false;
  let depthSnapChecked = false;
  let softDepthReady = false;

  const sprayMat = new THREE.ShaderMaterial({
    vertexShader: SPRAY_VS,
    fragmentShader: SPRAY_FS,
    uniforms: {
      tSprayRLU:    { value: texSet.tSprayRLU },
      tSprayBDF:    { value: texSet.tSprayBDF },
      tSprayCurl:   { value: texSet.tSprayCurl },
      tSceneDepth:  { value: fallbackDepthTex },
      uCamRight:    { value: new THREE.Vector3(1, 0, 0) },
      uCamUp:       { value: new THREE.Vector3(0, 1, 0) },
      uFocus:       { value: new THREE.Vector3() },
      uSunDir:      { value: new THREE.Vector3(0.35, 0.72, 0.55).normalize() },
      uNearFade:    { value: new THREE.Vector2(2.4, 6.8) },
      uMaxScreen:   { value: new THREE.Vector3(0.22, 0.58, 0.65) },
      uClear:       { value: 0.0 },
      uSkyTopCol:   { value: new THREE.Color(0.52, 0.56, 0.62) },
      uSkyHorizCol: { value: new THREE.Color(0.62, 0.66, 0.71) },
      uGroundCol:   { value: new THREE.Color(0.24, 0.26, 0.29) },
      uSunCol:      { value: new THREE.Color(0.42, 0.45, 0.50) },
      uFogCol:      { value: new THREE.Color(0.55, 0.58, 0.62) },
      uFogRange:    { value: new THREE.Vector2(80, 1200) },
      uDepthInvSize:{ value: new THREE.Vector2(1 / 1280, 1 / 720) },
      uCamNearFar:  { value: new THREE.Vector2(0.5, 9000) },
      uHasDepth:    { value: 0.0 },
      uAlphaCap:    { value: 0.58 },
      uNightFactor: { value: night ? 1.0 : 0.0 },
      uFloodlight:  { value: night ? 0.68 : 0.0 },
      uTime:        { value: 0.0 },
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
    const u = sprayMat && sprayMat.uniforms;
    if (depthSnapFailed || !renderer || !camera || !u || !u.uHasDepth) return;
    if (curQuality === 'low') {
      softDepthReady = false;
      u.uHasDepth.value = 0.0;
      if (u.tSceneDepth) u.tSceneDepth.value = fallbackDepthTex;
      return;
    }
    const gl = renderer.getContext();
    if (!gl || typeof gl.blitFramebuffer !== 'function') {
      depthSnapFailed = true;
      softDepthReady = false;
      u.uHasDepth.value = 0.0;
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
      u.uHasDepth.value = 0.0;
      if (u.tSceneDepth) u.tSceneDepth.value = fallbackDepthTex;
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
      u.uHasDepth.value = 0.0;
      if (u.tSceneDepth) u.tSceneDepth.value = fallbackDepthTex;
      return;
    }

    const prevDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const prevRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);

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
        u.uHasDepth.value = 0.0;
        if (u.tSceneDepth) u.tSceneDepth.value = fallbackDepthTex;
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
      // If the read FBO also carries a stencil attachment, match packed depth-stencil format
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
        u.uHasDepth.value = 0.0;
        if (u.tSceneDepth) u.tSceneDepth.value = fallbackDepthTex;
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
        u.uHasDepth.value = 0.0;
        if (u.tSceneDepth) u.tSceneDepth.value = fallbackDepthTex;
        return;
      }
    }

    softDepthReady = true;
    u.tSceneDepth.value = depthProxyTex;
    u.uDepthInvSize.value.set(1.0 / w, 1.0 / h);
    u.uCamNearFar.value.set(camera.near || 0.5, camera.far || 9000.0);
    u.uHasDepth.value = 1.0;
  }

  // ---------------------------------------------------------------------------
  // Zero-allocation Structure-of-Arrays particle pool & O(N) back-to-front sort
  // Per particle stride = 18 floats:
  //   0..2: x, y, z | 3..5: vx, vy, vz | 6: age | 7: life | 8: s0 | 9: s1
  //   10: alpha | 11: rot | 12: rotVel | 13: stretchMax | 14: kind (0=rooster,1=diffuser,2=front,3=wake)
  //   15: baseGlow | 16: tileSeed | 17: packedCar (carIdx + focusCar*128)
  // ---------------------------------------------------------------------------
  const STRIDE = 18;
  const SORT_BUCKETS = 256;
  let mesh = null;
  let SN = 0;
  let sp = null;
  let aPosSize = null;
  let aAnim = null;
  let aFlow = null;
  let head = 0;
  let liveCount = 0;

  let activeIdx = null;
  let activeDepth = null;
  let sortedIdx = null;
  const bucketCounts = new Int32Array(SORT_BUCKETS);
  const bucketOffsets = new Int32Array(SORT_BUCKETS);

  // Per-car zero-alloc emission & sub-frame path state (up to 64 cars)
  const MAX_CARS = 64;
  const emitAcc = new Float32Array(MAX_CARS);
  const inView = new Uint8Array(MAX_CARS);
  const prevCarX = new Float32Array(MAX_CARS);
  const prevCarY = new Float32Array(MAX_CARS);
  const prevCarZ = new Float32Array(MAX_CARS);
  const prevCarValid = new Uint8Array(MAX_CARS);
  const carTailX = new Float32Array(MAX_CARS);
  const carTailY = new Float32Array(MAX_CARS);
  const carTailZ = new Float32Array(MAX_CARS);
  const carFwdX = new Float32Array(MAX_CARS);
  const carFwdZ = new Float32Array(MAX_CARS);
  const carPulse = new Float32Array(MAX_CARS);
  const carActive = new Uint8Array(MAX_CARS);

  const PA = {};
  const tmpC = new THREE.Color();
  const tmpC2 = new THREE.Color();
  let cachedSun = null;
  let cachedSkyDome = null;
  let lastSceneScan = -10;

  function build() {
    if (mesh) {
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh = null;
    }
    SN = TIER[curQuality] || TIER.high;
    sp = new Float32Array(SN * STRIDE);
    activeIdx = new Int32Array(SN);
    activeDepth = new Float32Array(SN);
    sortedIdx = new Int32Array(SN);

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(
      [-0.5, -0.5, 0,  0.5, -0.5, 0,  0.5, 0.5, 0,  -0.5, 0.5, 0], 3
    ));
    g.setIndex([0, 1, 2, 0, 2, 3]);

    aPosSize = new THREE.InstancedBufferAttribute(new Float32Array(SN * 4), 4);
    aPosSize.setUsage(THREE.DynamicDrawUsage);
    aAnim = new THREE.InstancedBufferAttribute(new Float32Array(SN * 4), 4);
    aAnim.setUsage(THREE.DynamicDrawUsage);
    aFlow = new THREE.InstancedBufferAttribute(new Float32Array(SN * 4), 4);
    aFlow.setUsage(THREE.DynamicDrawUsage);

    g.setAttribute('aPosSize', aPosSize);
    g.setAttribute('aAnim', aAnim);
    g.setAttribute('aFlow', aFlow);
    g.instanceCount = 0;

    mesh = new THREE.Mesh(g, sprayMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 21;
    mesh.visible = false;
    mesh.name = 'spray-plumes';
    mesh.userData.skipMirror = true;
    mesh.onBeforeRender = (renderer, _scn, cam) => {
      if (liveCount > 0 || g.instanceCount > 0) snapshotSceneDepth(renderer, cam);
    };
    scene.add(mesh);
    head = 0;
  }

  function emit(
    x, y, z, vx, vy, vz,
    life, s0, s1, alpha, stretchMax, kind, baseGlow, carIdx, isFocusCar, initAge = 0
  ) {
    const o = head * STRIDE;
    head = (head + 1) % SN;
    sp[o]      = x;
    sp[o + 1]  = y;
    sp[o + 2]  = z;
    sp[o + 3]  = vx;
    sp[o + 4]  = vy;
    sp[o + 5]  = vz;
    sp[o + 6]  = initAge;
    sp[o + 7]  = life;
    sp[o + 8]  = s0;
    sp[o + 9]  = s1;
    sp[o + 10] = alpha;
    sp[o + 11] = Math.random() * 6.2831853;
    sp[o + 12] = (Math.random() - 0.5) * (kind === 3 ? 0.65 : 1.35);
    sp[o + 13] = stretchMax;
    sp[o + 14] = kind;
    sp[o + 15] = baseGlow;
    sp[o + 16] = Math.random();
    sp[o + 17] = (carIdx & 63) + (isFocusCar ? 128 : 0);
  }

  // Physically grounded speed factor: minimal < 80 km/h (22.2 m/s), big > 200 km/h (55.6 m/s)
  function calcSpeedDrive(vMs) {
    if (vMs <= 9.0) return 0;
    const low = sstep(9.0, 22.2, vMs) * 0.11;
    const midT = sstep(22.2, 55.6, vMs);
    const mid = Math.pow(midT, 1.38) * 0.67;
    const hi  = sstep(55.6, 84.5, vMs) * 0.52;
    return low + mid + hi; // ~0.11 at 80 km/h, ~0.20 at 100, ~0.78 at 200, ~1.28 at 300 km/h
  }

  function syncAtmosphere(rainVal) {
    const u = sprayMat && sprayMat.uniforms;
    if (!u) return;

    if (simTime - lastSceneScan > 3.5 || (!cachedSun && !cachedSkyDome)) {
      lastSceneScan = simTime;
      cachedSun = null;
      cachedSkyDome = scene ? scene.getObjectByName('skyDome') : null;
      if (scene) {
        scene.traverse((obj) => {
          if (!cachedSun && obj.isDirectionalLight && obj.intensity > 0.04) cachedSun = obj;
        });
      }
    }

    const skyU = cachedSkyDome && cachedSkyDome.material && cachedSkyDome.material.uniforms;
    if (skyU && skyU.uSunDir && skyU.uSunDir.value) {
      u.uSunDir.value.copy(skyU.uSunDir.value).normalize();
    } else if (cachedSun) {
      u.uSunDir.value.copy(cachedSun.position).normalize();
    }

    const skyNight = (skyU && skyU.uNightFactor) ? clamp(skyU.uNightFactor.value, 0, 1)
      : ((skyU && skyU.uNight) ? clamp(skyU.uNight.value, 0, 1) : (night ? 1 : 0));
    const nightF = Math.max(night ? 1 : 0, skyNight);
    u.uNightFactor.value = nightF;

    const floodProbe = (skyU && skyU.uFloodlightProbe) ? clamp(skyU.uFloodlightProbe.value, 0, 2.0) : (nightF * 0.95);
    u.uFloodlight.value = nightF > 0.05 ? Math.max(floodProbe * 0.72, nightF * 0.68) : 0.0;

    const fog = scene && scene.fog;
    if (fog) {
      u.uFogCol.value.copy(fog.color);
      u.uFogRange.value.set(Math.max(18, fog.near || 40), Math.max(180, fog.far || 900));
    }

    // Calibrate mist palette in linear HDR space so ACES tonemapping yields silver-grey overcast
    // mist by day and moody halide-floodlit mist by night without ever blooming to flat white
    if (nightF > 0.5) {
      u.uSkyTopCol.value.setRGB(0.11, 0.135, 0.19);
      u.uSkyHorizCol.value.setRGB(0.14, 0.16, 0.21);
      u.uGroundCol.value.setRGB(0.045, 0.052, 0.072);
      u.uSunCol.value.setRGB(0.18, 0.20, 0.25);
    } else {
      const stormDim = 1.0 - 0.14 * clamp(rainVal, 0, 1);
      if (skyU && skyU.uAmbientSky && skyU.uAmbientHorizon && skyU.uAmbientGround) {
        u.uSkyTopCol.value.copy(skyU.uAmbientSky.value).multiplyScalar(0.86 * stormDim);
        u.uSkyHorizCol.value.copy(skyU.uAmbientHorizon.value).multiplyScalar(0.90 * stormDim);
        u.uGroundCol.value.copy(skyU.uAmbientGround.value).multiplyScalar(0.76 * stormDim);
      } else {
        u.uSkyTopCol.value.setRGB(0.50 * stormDim, 0.54 * stormDim, 0.60 * stormDim);
        u.uSkyHorizCol.value.setRGB(0.58 * stormDim, 0.61 * stormDim, 0.66 * stormDim);
        u.uGroundCol.value.setRGB(0.24 * stormDim, 0.26 * stormDim, 0.29 * stormDim);
      }
      if (fog) {
        tmpC.copy(fog.color).multiplyScalar(0.78);
        tmpC2.copy(fog.color).multiplyScalar(0.42);
        u.uSkyHorizCol.value.lerp(tmpC, 0.45);
        u.uSkyTopCol.value.lerp(tmpC, 0.35);
        u.uGroundCol.value.lerp(tmpC2, 0.45);
      }
      u.uSunCol.value.setRGB(0.36 * stormDim, 0.38 * stormDim, 0.41 * stormDim);
    }
  }

  function prefillCar(c, carIdx, isFocusCar, waterDrive, near, big, thin, share, rainPulse, windX, windZ) {
    const spdDrive = calcSpeedDrive(c.v);
    const k = waterDrive * spdDrive;
    if (k < 0.025) return;

    const fx = Math.sin(c.h), fz = Math.cos(c.h);
    const rx = fz, rz = -fx;
    const spdNorm = clamp((c.v - 10) / 72, 0, 1);
    const wakeGate = sstep(16.0, 42.0, c.v); // little hanging cloud below 80 km/h

    // 1. Twin rear-tyre rooster tails + central diffuser plume right behind car
    const nRoost = Math.max(4, Math.round(14 * share * near * clamp(0.35 + 0.85 * k, 0.3, 1.35)));
    for (let j = 0; j < nRoost; j++) {
      const t = j / Math.max(1, nRoost);
      const isDiff = (j % 3) === 0;
      const side = (j % 2 === 0) ? 1 : -1;
      const back = (isDiff ? 1.9 : 1.55) + t * (2.6 + 6.4 * spdNorm);
      const lat = isDiff
        ? (Math.random() - 0.5) * (0.48 + t * 0.65)
        : side * (0.78 + t * 0.34 + (Math.random() - 0.5) * 0.18);
      const rise = 0.16 + t * ((isDiff ? 1.55 : 1.18) + (isDiff ? 1.65 : 1.10) * spdNorm) + Math.random() * 0.22;
      const life = (isDiff ? 0.58 : 0.44) + Math.random() * (0.28 + 0.26 * spdNorm);
      const age = t * life * 0.88;
      const op = (0.16 + 0.26 * clamp(k, 0, 1.15)) * near * thin;
      const glow = 0;
      emit(
        c.x - fx * back + rx * lat,
        c.y + rise,
        c.z - fz * back + rz * lat,
        fx * c.v * (0.28 + 0.18 * (1 - t)) + windX * 0.12 + (isDiff ? rx * lat * 0.45 : rx * side * 0.7),
        (isDiff ? 1.85 : 1.32) * (0.4 + 0.75 * spdNorm),
        fz * c.v * (0.28 + 0.18 * (1 - t)) + windZ * 0.12 + (isDiff ? rz * lat * 0.45 : rz * side * 0.7),
        life,
        (isDiff ? 0.48 : 0.38) * big,
        ((isDiff ? 2.15 : 1.65) + 1.35 * spdNorm) * big,
        op,
        isDiff ? 1.95 : 2.15,
        isDiff ? 1 : 0,
        glow,
        carIdx,
        isFocusCar,
        age
      );
    }

    // 2. Front-tyre side spray sheets
    const nFront = Math.max(2, Math.round(4 * near * clamp(0.4 + 0.7 * spdNorm, 0.3, 1.1)));
    for (let side = -1; side <= 1; side += 2) {
      for (let j = 0; j < nFront; j++) {
        const t = j / Math.max(1, nFront);
        const along = 1.48 - t * (2.6 + 1.4 * spdNorm);
        const lat = side * (0.86 + t * (0.42 + 0.35 * spdNorm));
        emit(
          c.x + fx * along + rx * lat,
          c.y + 0.14 + t * (0.36 + 0.26 * spdNorm),
          c.z + fz * along + rz * lat,
          fx * c.v * 0.26 + rx * side * (1.8 + 1.4 * spdNorm) + windX * 0.25,
          0.55 + 0.75 * spdNorm,
          fz * c.v * 0.26 + rz * side * (1.8 + 1.4 * spdNorm) + windZ * 0.25,
          0.32 + Math.random() * 0.18,
          0.28 * big,
          (0.95 + 0.75 * spdNorm) * big,
          (0.13 + 0.20 * clamp(k, 0, 1.15)) * near * thin,
          2.05,
          2,
          0,
          carIdx,
          isFocusCar,
          t * 0.26
        );
      }
    }

    // 3. Long wind-drifted hanging wake cloud along track path
    if (wakeGate > 0.04) {
      const nWake = Math.round(24 * share * near * wakeGate * clamp(0.38 + 0.80 * k, 0.25, 1.35));
      for (let j = 0; j < nWake; j++) {
        const life = 1.55 + Math.random() * (1.15 + 0.95 * spdNorm);
        const age = Math.random() * life * 0.92;
        const back = 3.2 + age * Math.max(c.v * 0.86, 16);
        let px, py, pz;
        const spread = 1.65 + age * (1.45 + 0.85 * spdNorm);
        const off = (Math.random() - 0.5) * spread;
        const nearRed = 0;
        const driftAge = Math.max(0, age - 0.22);
        if (path && c.s != null) {
          path.at(path.wrap(c.s - back), PA);
          const latTot = (c.d || 0) + off;
          px = PA.x + PA.nx * latTot + windX * 0.38 * driftAge;
          py = PA.y + 0.36 + (0.62 + 0.88 * spdNorm) * Math.sqrt(age) + Math.random() * 0.48;
          pz = PA.z + PA.nz * latTot + windZ * 0.38 * driftAge;
        } else {
          px = c.x - fx * back + rx * off + windX * 0.38 * driftAge;
          py = c.y + 0.36 + (0.62 + 0.88 * spdNorm) * Math.sqrt(age) + Math.random() * 0.48;
          pz = c.z - fz * back + rz * off + windZ * 0.38 * driftAge;
        }
        emit(
          px, py, pz,
          windX * 0.48 + rx * off * 0.16,
          0.28 + (0.42 + 0.52 * spdNorm) * Math.random(),
          windZ * 0.48 + rz * off * 0.16,
          life,
          (1.08 + Math.random() * 0.48) * big,
          (2.90 + 2.35 * spdNorm + Math.random() * 0.95) * big,
          (0.12 + 0.22 * clamp(k, 0, 1.22)) * wakeGate * near * thin,
          1.22,
          3,
          nearRed,
          carIdx,
          isFocusCar,
          age
        );
      }
    }
  }

  function update(dt, {
    wet = 0, line = 0, rain = 0,
    windX: inWindX = null, windZ: inWindZ = null,
    camera = null, speed = 1, paused = false, cut = false,
    shot = null, focus = null, carsList = null,
  } = {}) {
    const t0 = performance.now();
    const list = carsList || cars || [];

    // Standing water drive: racing-line water + surface wetness + active rain
    const water = clamp(line * 0.62 + wet * 0.28 + rain * 0.16, 0, 1);
    const waterDrive = sstep(0.05, 0.72, water);

    if (!enabled) {
      if (mesh) mesh.visible = false;
      liveCount = 0;
      return;
    }
    if (waterDrive > 0.01 && !mesh) build();
    if (!mesh || !camera) return;

    const dts = paused ? 0 : Math.min(Math.max(0, dt || 0) * speed, 0.12);
    simTime += dts;
    gustClock += dts;

    // Synchronized wind field matching rain.js gust oscillation (or caller override)
    const gust = 1.0 + 0.24 * Math.sin(gustClock * 0.43) + 0.14 * Math.sin(gustClock * 1.17 + 1.2);
    const windX = (typeof inWindX === 'number') ? inWindX : (1.6 + 4.4 * rain) * gust;
    const windZ = (typeof inWindZ === 'number') ? inWindZ : (-0.8 - 2.0 * rain) * gust;

    // Clear stale sub-frame history on camera cuts
    if (cut) prevCarValid.fill(0);

    // Determine camera mode for cockpit vs chase optical rules
    const st = (shot && shot.type) || '';
    const isOnboard = !!(shot && (shot.onboard || st === 'onboard' || st === 'cockpit' || st === 'tcam' || st === 'hood'));
    const isChase = !isOnboard && (st === 'chase' || (focus && st !== 'free' && st !== 'tv' && st !== 'trackside' && st !== 'heli'));

    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const tanY = Math.tan((camera.fov || 55) * Math.PI / 360);
    const tanX = tanY * (camera.aspect || 1.77);
    const lens = tanY / 0.42;
    const me = camera.matrixWorld.elements;
    const camRx = me[0], camRy = me[1], camRz = me[2];
    const camUx = me[4], camUy = me[5], camUz = me[6];
    const camFx = -me[8], camFy = -me[9], camFz = -me[10];

    carActive.fill(0);

    if (waterDrive > 0.01) {
      let nVis = 0;
      const nCars = Math.min(list.length, MAX_CARS);
      for (let i = 0; i < nCars; i++) {
        const c = list[i];
        inView[i] = 0;
        if (!c || c.hidden || c.out || c.inPit) {
          prevCarValid[i] = 0;
          continue;
        }
        // Track every active moving car's rear rain-light world position & heading for live scatter cone
        const fx = Math.sin(c.h || 0), fz = Math.cos(c.h || 0);
        carTailX[i] = c.x - fx * 2.15;
        carTailY[i] = c.y + 0.58;
        carTailZ[i] = c.z - fz * 2.15;
        carFwdX[i] = fx;
        carFwdZ[i] = fz;
        // Staggered 4 Hz FIA rain-light flash per car (so 22 cars blink organically asynchronously)
        const phase = simTime * 25.13 + i * 1.17;
        carPulse[i] = 0.52 + 0.48 * (Math.sin(phase) > 0 ? 1.0 : 0.22);
        carActive[i] = 1;

        if (Math.abs(c.v || 0) < 8.5) {
          prevCarX[i] = c.x; prevCarY[i] = c.y; prevCarZ[i] = c.z; prevCarValid[i] = 1;
          continue;
        }

        const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz;
        const vz = dx * camFx + dy * camFy + dz * camFz;
        const vx = dx * camRx + dy * camRy + dz * camRz;
        const vy = dx * camUx + dy * camUy + dz * camUz;
        // Include cars slightly behind camera if close (so trailing wake stays continuous)
        if (vz < -22 || Math.abs(vx) > (vz + 42) * tanX * 1.35 + 18 || Math.abs(vy) > (vz + 42) * tanY * 1.40 + 18) {
          prevCarX[i] = c.x; prevCarY[i] = c.y; prevCarZ[i] = c.z; prevCarValid[i] = 1;
          continue;
        }
        if (Math.hypot(dx, dy, dz) * lens > 520) {
          prevCarX[i] = c.x; prevCarY[i] = c.y; prevCarZ[i] = c.z; prevCarValid[i] = 1;
          continue;
        }
        inView[i] = 1;
        nVis++;
      }

      // Fair particle-rate share across visible grid cars (scales gracefully from 1 solo car to 22-car grid)
      const share = clamp(SN / (Math.max(1, nVis) * 62), 0.34, 2.25);

      for (let i = 0; i < nCars; i++) {
        if (!inView[i]) continue;
        const c = list[i];
        const isFocusCar = !!(focus && (c === focus || (c.isPlayer && focus.isPlayer)));
        const dx = c.x - cx, dy = c.y - cy, dz = c.z - cz;
        const dist = Math.hypot(dx, dy, dz);
        const eff = dist * lens;
        const near = clamp(1.25 - eff / 430, 0.24, 1.0);
        const big = clamp(eff / 155, 1.0, 2.15);
        const thin = 1.0 / Math.sqrt(big);

        const rPulse = carPulse[i];

        if (cut) {
          prefillCar(c, i, isFocusCar, waterDrive, near, big, thin, share, rPulse, windX, windZ);
          prevCarX[i] = c.x; prevCarY[i] = c.y; prevCarZ[i] = c.z; prevCarValid[i] = 1;
          continue;
        }

        // Sub-frame path endpoints for zero-gap emission at 200-320 km/h and up to 16x watch mode
        let px0 = c.x, py0 = c.y, pz0 = c.z;
        const maxJump = Math.max(8, 12 * Math.max(1, speed));
        if (prevCarValid[i]) {
          const jx = c.x - prevCarX[i], jy = c.y - prevCarY[i], jz = c.z - prevCarZ[i];
          if (jx * jx + jy * jy + jz * jz < maxJump * maxJump) {
            px0 = prevCarX[i]; py0 = prevCarY[i]; pz0 = prevCarZ[i];
          }
        }
        prevCarX[i] = c.x; prevCarY[i] = c.y; prevCarZ[i] = c.z; prevCarValid[i] = 1;

        if (dts <= 0) continue;

        const carVel = extractFocusVelocity(c);
        const signedV = carVel.valid ? carVel.signedSpeed : (c.v || 0);
        const absV = Math.abs(signedV);
        const moveSign = signedV < -0.5 ? -1 : 1;

        const spdDrive = calcSpeedDrive(absV);
        const k = waterDrive * spdDrive;
        if (k < 0.015) continue;

        const spdNorm = clamp((absV - 10) / 72, 0, 1);
        const wakeGate = sstep(16.0, 42.0, absV); // almost no hanging wake below 80 km/h

        // Distance-traveled emission rate so high-speed plumes stay seamlessly continuous
        const distStep = Math.min(absV * dts, 4.5);
        const baseRate = (0.35 + 1.42 * clamp(k, 0, 1.25)) * distStep * near * share;
        // Boost emission slightly for closest rivals directly ahead of cockpit/chase camera
        const rivalNearBoost = (!isFocusCar && dist < 75) ? 1.25 : 1.0;
        emitAcc[i] += baseRate * rivalNearBoost;
        let n = Math.min(18, Math.floor(emitAcc[i]));
        emitAcc[i] -= n;
        if (emitAcc[i] > 18) emitAcc[i] = 0;

        const fx = Math.sin(c.h || 0) * moveSign, fz = Math.cos(c.h || 0) * moveSign;
        const rx = Math.cos(c.h || 0), rz = -Math.sin(c.h || 0);

        // Per-layer opacity scale: dense obscuring rival spray in cockpit view, controlled for focus car in chase
        const camOpMul = isOnboard
          ? (isFocusCar ? 0.58 : 1.42)
          : (isChase ? (isFocusCar ? 0.72 : 1.04) : 1.18);

        const totalN = n;
        for (let step = 0; step < totalN; step++) {
          // Evenly interpolate emission along sub-frame path between prev pos and current pos
          const subT = (step + Math.random()) / Math.max(1, totalN);
          const bx = px0 + (c.x - px0) * subT;
          const by = py0 + (c.y - py0) * subT;
          const bz = pz0 + (c.z - pz0) * subT;
          const subAge = (1.0 - subT) * dts;

          const rType = Math.random();
          if (rType < 0.30) {
            // 1. Twin rear-tyre rooster tails (fast stretched diagonal mist jets off wet rear tyres)
            const side = Math.random() < 0.5 ? -1 : 1;
            const back = 1.45 + Math.random() * 0.55;
            const lat = side * (0.76 + Math.random() * 0.22);
            const carry = 0.34 + Math.random() * 0.18;
            const up = (1.45 + 3.65 * spdNorm) * (0.45 + 0.55 * waterDrive) * (0.82 + 0.36 * Math.random());
            const outLat = side * (0.65 + 1.10 * spdNorm) * (0.7 + 0.6 * Math.random());
            emit(
              bx - fx * back + rx * lat,
              by + 0.13 + Math.random() * 0.16,
              bz - fz * back + rz * lat,
              fx * absV * carry + rx * outLat + windX * 0.08,
              up,
              fz * absV * carry + rz * outLat + windZ * 0.08,
              0.44 + Math.random() * (0.24 + 0.26 * spdNorm),
              (0.36 + Math.random() * 0.18) * big,
              (1.50 + 1.25 * spdNorm + Math.random() * 0.45) * big,
              (0.14 + 0.27 * clamp(k, 0, 1.24)) * near * thin * camOpMul,
              1.90 + 0.85 * spdNorm,
              0,
              0,
              i,
              isFocusCar,
              subAge
            );
          } else if (rType < 0.54) {
            // 2. Central Venturi diffuser jet (tall central rooster tail lit ruby-red right at exit)
            const back = 1.82 + Math.random() * 0.58;
            const lat = (Math.random() - 0.5) * 0.54;
            const carry = 0.28 + Math.random() * 0.16;
            const up = (1.85 + 4.45 * spdNorm) * (0.48 + 0.52 * waterDrive) * (0.82 + 0.36 * Math.random());
            emit(
              bx - fx * back + rx * lat,
              by + 0.18 + Math.random() * 0.22,
              bz - fz * back + rz * lat,
              fx * absV * carry + rx * lat * 1.05 + windX * 0.10,
              up,
              fz * absV * carry + rz * lat * 1.05 + windZ * 0.10,
              0.58 + Math.random() * (0.34 + 0.34 * spdNorm),
              (0.46 + Math.random() * 0.22) * big,
              (2.05 + 1.65 * spdNorm + Math.random() * 0.55) * big,
              (0.16 + 0.29 * clamp(k, 0, 1.24)) * near * thin * camOpMul,
              1.78 + 0.72 * spdNorm,
              1,
              0,
              i,
              isFocusCar,
              subAge
            );
          } else if (rType < 0.70) {
            // 3. Front-tyre side spray (fine outward-flung mist sheets sweeping past sidepods)
            const side = Math.random() < 0.5 ? -1 : 1;
            const fwd = 1.48 - Math.random() * 0.42;
            const lat = side * (0.84 + Math.random() * 0.16);
            const carry = 0.24 + Math.random() * 0.16;
            const sideKick = side * (1.75 + 2.05 * spdNorm) * (0.75 + 0.5 * Math.random());
            emit(
              bx + fx * fwd + rx * lat,
              by + 0.11 + Math.random() * 0.16,
              bz + fz * fwd + rz * lat,
              fx * absV * carry + rx * sideKick + windX * 0.08,
              (0.62 + 1.35 * spdNorm) * (0.65 + 0.55 * Math.random()),
              fz * absV * carry + rz * sideKick + windZ * 0.08,
              0.28 + Math.random() * 0.22,
              (0.26 + Math.random() * 0.15) * big,
              (0.95 + 0.80 * spdNorm + Math.random() * 0.30) * big,
              (0.14 + 0.24 * clamp(k, 0, 1.20)) * near * thin * camOpMul,
              1.90 + 0.75 * spdNorm,
              2,
              0,
              i,
              isFocusCar,
              subAge
            );
          } else if (wakeGate > 0.04) {
            // 4. Long hanging wake cloud (rises gently in rear-wing upwash, spreads wide, drifts with wind)
            const back = 2.6 + Math.random() * 1.9;
            const lat = (Math.random() - 0.5) * (1.75 + 0.65 * spdNorm);
            const carry = 0.06 + Math.random() * 0.10;
            const wakeLife = 1.55 + Math.random() * (1.10 + 1.15 * spdNorm);
            emit(
              bx - fx * back + rx * lat,
              by + 0.30 + Math.random() * (0.34 + 0.52 * spdNorm),
              bz - fz * back + rz * lat,
              fx * absV * carry + windX * 0.14 + rx * lat * 0.38,
              (0.38 + 1.08 * spdNorm) * (0.5 + 0.7 * Math.random()),
              fz * absV * carry + windZ * 0.14 + rz * lat * 0.38,
              wakeLife,
              (1.02 + Math.random() * 0.48) * big,
              (2.90 + 2.45 * spdNorm + Math.random() * 0.95) * big,
              (0.11 + 0.23 * clamp(k, 0, 1.25)) * wakeGate * near * thin * camOpMul,
              1.18 + 0.24 * spdNorm,
              3,
              0,
              i,
              isFocusCar,
              subAge
            );
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Integrate particle physics & collect live indices for back-to-front sort
    // -------------------------------------------------------------------------
    let live = 0;
    let minD = 1e9, maxD = -1e9;
    const dragRoost = Math.exp(-dts * 2.55);
    const dragDiff  = Math.exp(-dts * 2.10);
    const dragFront = Math.exp(-dts * 3.45);
    const dragWake  = Math.exp(-dts * 0.92);
    const vyDragJet = Math.exp(-dts * 2.05);
    const vyDragWk  = Math.exp(-dts * 1.25);

    for (let i = 0; i < SN; i++) {
      const o = i * STRIDE;
      const life = sp[o + 7];
      if (life <= 0) continue;
      const age = sp[o + 6] + dts;
      if (age >= life) { sp[o + 7] = 0; continue; }
      sp[o + 6] = age;

      const kind = sp[o + 14];
      if (dts > 0) {
        // Fresh rooster tails stay locked behind the wheels/diffuser; older hanging mist drifts smoothly with wind
        const windRamp = sstep(0.18, 1.15, age);
        if (kind === 3) {
          const wGain = 0.58 * windRamp;
          sp[o + 3] = sp[o + 3] * dragWake + windX * wGain * (1.0 - dragWake);
          sp[o + 5] = sp[o + 5] * dragWake + windZ * wGain * (1.0 - dragWake);
          sp[o + 4] = sp[o + 4] * vyDragWk - 0.14 * dts;
        } else {
          const dr = kind === 2 ? dragFront : (kind === 1 ? dragDiff : dragRoost);
          const wGain = 0.30 * windRamp;
          sp[o + 3] = sp[o + 3] * dr + windX * wGain * (1.0 - dr);
          sp[o + 5] = sp[o + 5] * dr + windZ * wGain * (1.0 - dr);
          sp[o + 4] = sp[o + 4] * vyDragJet - (kind === 1 ? 1.10 : 1.65) * dts;
        }
        sp[o]     += sp[o + 3] * dts;
        sp[o + 1] += sp[o + 4] * dts;
        sp[o + 2] += sp[o + 5] * dts;
        // Internal curl rotation slows as plume matures
        sp[o + 11] += sp[o + 12] * dts * (1.0 - 0.55 * (age / life));
      }

      const dx = sp[o] - cx, dy = sp[o + 1] - cy, dz = sp[o + 2] - cz;
      const dep = dx * camFx + dy * camFy + dz * camFz;
      if (dep < -2.0) continue; // cull fully behind camera

      activeIdx[live] = i;
      activeDepth[live] = dep;
      if (dep < minD) minD = dep;
      if (dep > maxD) maxD = dep;
      live++;
    }

    // O(N) back-to-front bucket sort (far -> near) so volumetric alpha composites cleanly
    if (live > 1) {
      bucketCounts.fill(0);
      const invSpan = (maxD - minD) > 1e-4 ? (SORT_BUCKETS - 1) / (maxD - minD) : 0;
      for (let k = 0; k < live; k++) {
        // Flip bucket index so largest depth (farthest) comes first
        const b = (SORT_BUCKETS - 1) - clamp(((activeDepth[k] - minD) * invSpan) | 0, 0, SORT_BUCKETS - 1);
        bucketCounts[b]++;
      }
      let acc = 0;
      for (let b = 0; b < SORT_BUCKETS; b++) {
        bucketOffsets[b] = acc;
        acc += bucketCounts[b];
      }
      for (let k = 0; k < live; k++) {
        const b = (SORT_BUCKETS - 1) - clamp(((activeDepth[k] - minD) * invSpan) | 0, 0, SORT_BUCKETS - 1);
        sortedIdx[bucketOffsets[b]++] = activeIdx[k];
      }
    } else if (live === 1) {
      sortedIdx[0] = activeIdx[0];
    }

    // Pack sorted GPU instance attributes
    const P = aPosSize.array;
    const A = aAnim.array;
    const F = aFlow.array;

    for (let k = 0; k < live; k++) {
      const i = sortedIdx[k];
      const o = i * STRIDE;
      const age = sp[o + 6];
      const life = sp[o + 7];
      const u = age / life;
      const kind = sp[o + 14];

      // Rapid physical-age birth fade-in (32 ms) so jets stay glued right to tyre contact patches & diffuser
      const fadeIn = sstep(0.0, 0.032, age);
      const fadeOut = (1.0 - u) * (1.0 - u * 0.25);
      const op = sp[o + 10] * fadeIn * fadeOut;

      // Nonlinear turbulent expansion (fast near tyre/diffuser exit, mellow swell in hanging wake)
      const size = sp[o + 8] + (sp[o + 9] - sp[o + 8]) * Math.pow(u, kind === 3 ? 0.62 : 0.48);

      // Screen-space velocity tangent angle & stretch factor (streaky at birth, billowy as velocity drops)
      const vx = sp[o + 3], vy = sp[o + 4], vz = sp[o + 5];
      const svx = vx * camRx + vy * camRy + vz * camRz;
      const svy = vx * camUx + vy * camUy + vz * camUz;
      const svLen = Math.hypot(svx, svy);
      const vAng = svLen > 0.25 ? Math.atan2(svy, svx) : 0;
      const speedForeshorten = clamp(svLen / 18.0, 0, 1);
      const stretchDecay = 1.0 - sstep(0.0, 0.58, u);
      const stretch = 1.0 + (sp[o + 13] - 1.0) * speedForeshorten * stretchDecay;

      // Live pulsing crimson FIA rain-light internal scatter: STRICTLY live aft directional cone
      // right behind each car's rear crash structure (0..4.2 m aft, narrow lateral beam) so
      // detached wake puffs NEVER glow pink and the ruby core always hugs the moving rear diffuser
      const packedCar = sp[o + 17] | 0;
      const carIdx = packedCar & 63;
      const isFocusCar = (packedCar >= 128) ? 1 : 0;
      let glow = 0;
      if (carActive[carIdx]) {
        const tx = sp[o] - carTailX[carIdx];
        const ty = sp[o + 1] - carTailY[carIdx];
        const tz = sp[o + 2] - carTailZ[carIdx];
        const cfx = carFwdX[carIdx], cfz = carFwdZ[carIdx];
        const aft = -(tx * cfx + tz * cfz); // positive strictly behind rear rain light
        if (aft > -0.15 && aft < 4.2) {
          const lat = Math.abs(tx * cfz - tz * cfx);
          const coneR = 0.48 + Math.max(0, aft) * 0.13;
          const vRad = Math.abs(ty);
          if (lat < coneR && vRad < coneR * 1.15) {
            const latFade = 1.0 - sstep(coneR * 0.20, coneR, lat);
            const vFade = 1.0 - sstep(coneR * 0.20, coneR * 1.15, vRad);
            const aftFade = (1.0 - sstep(0.45, 4.2, Math.max(0, aft))) * sstep(-0.15, 0.22, aft);
            glow = latFade * vFade * aftFade * 1.18 * carPulse[carIdx];
          }
        }
      }

      const q = k * 4;
      P[q]     = sp[o];
      P[q + 1] = sp[o + 1];
      P[q + 2] = sp[o + 2];
      P[q + 3] = size;

      A[q]     = u;
      A[q + 1] = op;
      A[q + 2] = sp[o + 11];
      A[q + 3] = stretch;

      F[q]     = vAng;
      F[q + 1] = glow;
      F[q + 2] = kind;
      F[q + 3] = sp[o + 16] + (isFocusCar ? 10.0 : 0.0);
    }

    mesh.geometry.instanceCount = live;
    mesh.visible = live > 0;
    liveCount = live;

    if (live > 0) {
      aPosSize.needsUpdate = true;
      aAnim.needsUpdate = true;
      aFlow.needsUpdate = true;

      const u = sprayMat.uniforms;
      u.uCamRight.value.set(camRx, camRy, camRz);
      u.uCamUp.value.set(camUx, camUy, camUz);
      u.uTime.value = simTime;

      syncAtmosphere(rain);

      if (curQuality === 'low') {
        softDepthReady = false;
        u.uHasDepth.value = 0.0;
      }

      // Camera-mode optical configuration:
      // - Cockpit/onboard: rival spray genuinely obscures forward vision (high alpha cap, tight near fade)
      // - Chase: dramatic rooster tails & rival wakes without ever whiting out the screen
      // - Trackside/free: full broadcast spray plumes
      if (isOnboard) {
        u.uNearFade.value.set(0.85, 3.2);
        u.uMaxScreen.value.set(0.42, 0.95, 0.26);
        u.uAlphaCap.value = 0.80;
        u.uClear.value = 0.0;
      } else if (isChase) {
        u.uNearFade.value.set(2.6, 7.2);
        u.uMaxScreen.value.set(0.18, 0.54, 0.68);
        u.uAlphaCap.value = 0.48;
        if (focus) {
          u.uFocus.value.set(focus.x, focus.y + 0.55, focus.z);
          u.uClear.value = 0.84;
        } else {
          u.uClear.value = 0.0;
        }
      } else {
        u.uNearFade.value.set(1.4, 4.4);
        u.uMaxScreen.value.set(0.28, 0.72, 0.42);
        u.uAlphaCap.value = 0.72;
        if (focus && st === 'heli') {
          u.uFocus.value.set(focus.x, focus.y + 0.55, focus.z);
          u.uClear.value = 0.45;
        } else {
          u.uClear.value = 0.0;
        }
      }

      if (focus && !isChase && st !== 'heli') {
        u.uFocus.value.set(focus.x, focus.y + 0.55, focus.z);
      }
    }

    const ms = performance.now() - t0;
    emaCpuMs = emaCpuMs === 0 ? ms : emaCpuMs * 0.85 + ms * 0.15;
  }

  function setQuality(q) {
    if (!TIER[q] || q === curQuality) return;
    curQuality = q;
    if (curQuality === 'low' && sprayMat && sprayMat.uniforms && sprayMat.uniforms.uHasDepth) {
      softDepthReady = false;
      sprayMat.uniforms.uHasDepth.value = 0.0;
      if (sprayMat.uniforms.tSceneDepth) sprayMat.uniforms.tSceneDepth.value = fallbackDepthTex;
    }
    if (mesh) build();
  }

  function dispose() {
    if (mesh) {
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh = null;
    }
    if (depthSnapGl) {
      if (depthSnapFbo) { depthSnapGl.deleteFramebuffer(depthSnapFbo); depthSnapFbo = null; }
      if (depthSnapGlTex) { depthSnapGl.deleteTexture(depthSnapGlTex); depthSnapGlTex = null; }
      depthSnapGl = null;
    }
    depthProxyTex.dispose();
    fallbackDepthTex.dispose();
    sprayMat.dispose();
    liveCount = 0;
  }

  // Eagerly construct the (hidden, 0-instance) spray mesh so scene warmup uploads its textures,
  // compiles its shader, and allocates its scene-depth snapshot FBO behind the loading screen
  // instead of stalling mid-lap when rain starts.
  if (scene) build();

  return {
    update,
    setQuality,
    setEnabled(on) {
      enabled = !!on;
      if (!enabled && mesh) mesh.visible = false;
    },
    dispose,
    stats() {
      return {
        quality: curQuality,
        particles: liveCount,
        maxParticles: SN,
        cpuMs: Math.round(emaCpuMs * 100) / 100,
        softDepth: softDepthReady,
      };
    },
  };
}
