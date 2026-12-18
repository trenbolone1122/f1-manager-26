// Road surface, wet-road planar mirror, puddles, rain ripples, drying line and circuit material upgrades.
// Upgrades track.materials.ground, kerb, paint and concrete in place while keeping
// track.setWeather() uniforms compatible.
import * as THREE from 'three';
import { createPlanarMirror, createRainCover, RAIN_COVER_ONLY_GLSL } from './mirror.js';
import { loadTextureAsync } from '../perf/loaders.js';
import { GROUND_DETAIL_GLSL, groundProfileFor } from '../../scenery/ground-shader.js';

const TEX_BASE = new URL('../../../assets/textures/road/', import.meta.url).href;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

function makeFallbackTex(r = 128, g = 128, b = 128, a = 255) {
  const d = new Uint8Array([r, g, b, a]);
  const t = new THREE.DataTexture(d, 1, 1, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

// Textures read by buildKerbAlbedoTex() via Canvas 2D drawImage must stay raster PNG/JPG.
const ROAD_NO_KTX2 = new Set(['kerb_detail_mask.png', 'concrete_albedo.jpg']);

function loadTex(renderer, file, { srgb = false, aniso = 8, repeat = true } = {}) {
  const wrap = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  return loadTextureAsync(TEX_BASE + file, {
    renderer: renderer && renderer.isWebGLRenderer ? renderer : null,
    srgb,
    flipY: true,
    wrapS: wrap,
    wrapT: wrap,
    anisotropy: aniso,
    preferKtx2: !ROAD_NO_KTX2.has(file),
  });
}

// Build a high-resolution painted concrete kerb albedo for any circuit colour sequence
// using our original kerb detail mask (R=concrete chips, G=tyre scuffs, B=flute & joint AO)
// and concrete albedo.
function buildKerbAlbedoTex(cols, detailImg, concreteImg, aniso) {
  const list = Array.isArray(cols) && cols.length ? cols : ['#c81e1e', '#f2f2f2'];
  const n = list.length;
  const W = 512, blockH = 512, H = blockH * n;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');

  const parseCol = str => {
    const col = new THREE.Color(str);
    const sr = Math.round(Math.pow(clamp(col.r, 0, 1), 1 / 2.2) * 255);
    const sg = Math.round(Math.pow(clamp(col.g, 0, 1), 1 / 2.2) * 255);
    const sb = Math.round(Math.pow(clamp(col.b, 0, 1), 1 / 2.2) * 255);
    return [sr, sg, sb];
  };
  const palette = list.map(parseCol);

  const dCan = document.createElement('canvas');
  dCan.width = W; dCan.height = blockH * 2;
  const dCtx = dCan.getContext('2d');
  dCtx.drawImage(detailImg, 0, 0, W, blockH * 2);
  const dData = dCtx.getImageData(0, 0, W, blockH * 2).data;

  const cCan = document.createElement('canvas');
  cCan.width = W; cCan.height = blockH;
  const cCtx = cCan.getContext('2d');
  cCtx.drawImage(concreteImg, 0, 0, W, blockH);
  const cData = cCtx.getImageData(0, 0, W, blockH).data;

  const out = ctx.createImageData(W, H);
  const od = out.data;

  for (let y = 0; y < H; y++) {
    const bIdx = Math.min(n - 1, Math.floor(y / blockH));
    const base = palette[bIdx];
    const dy = y % (blockH * 2);
    const cy = y % blockH;
    const blkShift = (bIdx % 2 === 0 ? 1.0 : 0.97);
    const rowD = dy * W * 4;
    const rowC = cy * W * 4;
    const rowO = y * W * 4;

    for (let x = 0; x < W; x++) {
      const i4 = x * 4;
      const chip = dData[rowD + i4] / 255;
      const scuff = dData[rowD + i4 + 1] / 255;
      const ao = dData[rowD + i4 + 2] / 255;

      const cr = cData[rowC + i4];
      const cg = cData[rowC + i4 + 1];
      const cb = cData[rowC + i4 + 2];

      const grain = 0.88 + 0.24 * (cr / 255);
      let r = base[0] * grain * blkShift;
      let g = base[1] * grain * blkShift;
      let b = base[2] * grain * blkShift;

      const chipMix = clamp(chip * 1.15, 0, 0.94);
      r = r * (1 - chipMix) + cr * 0.96 * chipMix;
      g = g * (1 - chipMix) + cg * 0.95 * chipMix;
      b = b * (1 - chipMix) + cb * 0.92 * chipMix;

      const scuffMix = clamp(scuff * 0.88, 0, 0.86);
      r = r * (1 - scuffMix) + 26 * scuffMix;
      g = g * (1 - scuffMix) + 26 * scuffMix;
      b = b * (1 - scuffMix) + 28 * scuffMix;

      const shade = 0.45 + 0.55 * ao;
      od[rowO + i4] = clamp(Math.round(r * shade), 0, 255);
      od[rowO + i4 + 1] = clamp(Math.round(g * shade), 0, 255);
      od[rowO + i4 + 2] = clamp(Math.round(b * shade), 0, 255);
      od[rowO + i4 + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = aniso;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// Shared GLSL helpers for rain ripple rings and roughness-blurred planar mirror lookup
const RIPPLE_GLSL = `
vec2 roadHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Multi-ring expanding circular raindrop normal perturbation (3x3 jittered Voronoi neighborhood)
// Returns vec3(normalOffset.x, normalOffset.y, localRingEnergy) for crisp rain-chopped puddle mirrors.
vec3 roadRippleLayer(vec2 p, float t, float density) {
  vec2 g = floor(p);
  vec2 f = fract(p);
  vec2 acc = vec2(0.0);
  float energy = 0.0;
  for (int iy = -1; iy <= 1; iy++) {
    for (int ix = -1; ix <= 1; ix++) {
      vec2 cell = g + vec2(float(ix), float(iy));
      vec2 h = roadHash22(cell);
      float rate = 0.90 + 0.72 * h.x;
      float ph = t * rate + h.y * 11.3;
      float cyc = floor(ph);
      vec2 h2 = roadHash22(cell + cyc * 17.43);
      if (h2.x < density) {
        float age = fract(ph);
        vec2 cPos = vec2(float(ix), float(iy)) + 0.14 + 0.72 * h2;
        vec2 d = f - cPos;
        float dist = length(d) + 1e-4;
        float rad = age * 0.66;
        float dr = dist - rad;
        float env = exp(-dr * dr * 125.0) * smoothstep(0.0, 0.06, age) * pow(1.0 - age, 1.30);
        float wave = cos(dr * 36.0) * env;
        acc += (d / dist) * wave;
        energy += env;
      }
    }
  }
  return vec3(acc, clamp(energy, 0.0, 1.5));
}

// Gentle wind-driven capillary tilt across open standing puddles
vec2 roadBreezeTilt(vec2 xz, float t) {
  float a = sin(xz.x * 3.1 + xz.y * 1.4 - t * 2.2) * cos(xz.y * 2.7 - xz.x * 0.9 - t * 1.6);
  float b = cos(xz.x * 2.3 - xz.y * 3.5 - t * 1.9) * sin(xz.x * 1.6 + xz.y * 2.1 - t * 1.3);
  return vec2(a, b) * 0.0085;
}

vec3 samplePlanarMirror(sampler2D tMir, mat4 mirMat, vec4 mirPlane, float mirFar, vec2 mirTexel, vec3 wPos, vec3 viewDirW, vec2 nOff, float rough, float puddle, float useBlur, float hasMips, float softOn, out float validFade) {
  vec3 planeN = normalize(mirPlane.xyz);
  vec3 dN = vec3(nOff.x, 0.0, nOff.y);
  // Exact reflected-ray normal tilt (naturally yields vertical anisotropic stretch on wet tarmac at grazing angles)
  vec3 dR = -2.0 * dot(viewDirW, dN) * planeN - 2.0 * dot(viewDirW, planeN) * dN;
  float camDist = length(wPos - cameraPosition);
  float distK = clamp(camDist * 0.095, 0.35, 3.6);
  float distortScale = mix(1.95, 0.72, puddle) * distK;
  vec4 mc = mirMat * vec4(wPos + dR * distortScale, 1.0);
  vec2 mUV = mc.xy / max(mc.w, 1e-3);

  // Soft narrow screen-border feather; sky/light fallback takes over seamlessly past edges
  vec2 edge = min(mUV, 1.0-mUV);
  float uvFade = smoothstep(0.001,0.064,edge.x) * smoothstep(0.001,0.064,edge.y)
               * smoothstep(0.01,0.26,mc.w);
  // Distance-scaled elevation tolerance so hills, crests, Eau Rouge/Raidillon and banked turns stay reflective
  float planeErr = abs(dot(mirPlane.xyz, wPos) + mirPlane.w);
  float errStart = 1.8 + camDist * 0.018;
  float errEnd   = 8.5 + camDist * 0.055;
  float elevFade = 1.0 - smoothstep(errStart, errEnd, planeErr);
  // Distance band tracks the live mirror far plane (low/med/high and dynamic budget levels)
  // Reserve room for reflected geometry behind each sample, not just
  // the distance of the asphalt pixel itself. Fade over a broad overlap.
  float farStart = mirFar * 0.37;
  float farEnd   = mirFar * 0.79;
  float distFade = 1.0 - smoothstep(farStart, farEnd, camDist);
  validFade = uvFade * elevFade * distFade;

  if (validFade <= 0.001) return vec3(0.0);

  vec2 uvMin = max(vec2(0.002), mirTexel * 0.5);
  vec2 uvMax = vec2(1.0) - uvMin;
  vec2 cUV = clamp(mUV, uvMin, uvMax);
  float distNorm = clamp((camDist - 6.0) / max(mirFar * 0.72, 55.0), 0.0, 1.0);
  // On mipmapped targets, gently add distance & low-res mip floor so med b1 / high b2 (384x216) never pixelate
  float resFloorMip = smoothstep(0.0020, 0.0028, mirTexel.x) * 0.55;
  float mipBias = hasMips > 0.5 ? clamp(rough * 8.0 + distNorm * 0.65 + resFloorMip, 0.0, 4.8) : 0.0;
  // Implicit gradients on perturbed UVs can bounce across several mip
  // levels as a single ripple passes. Use the surface footprint instead.
  vec3 col = textureLod(tMir, cUV, mipBias).rgb;

  if (hasMips < 0.5 && softOn > 0.5) {
    // Non-mip low-res targets (low budget 0-2, med budget 2, overload):
    // 7-tap rotated 2-ring elliptical kernel scaled by mirror texel size, roughness, and distance.
    // Pairs with the mirror-resolution 2-pass separable Gaussian blur so wet reflections stay smooth, never blocky.
    float roughAmt = clamp((rough - 0.02) / 0.24, 0.0, 1.0);
    float puddleK = mix(1.0, 0.58, puddle);
    vec2 rad = vec2(
      (0.80 + 1.95 * roughAmt + 1.25 * distNorm) * puddleK * mirTexel.x,
      (1.15 + 3.45 * roughAmt + 2.20 * distNorm) * puddleK * mirTexel.y
    );
    // Static screen-space interleaved gradient rotation over one 120-deg symmetry period (zero temporal shimmer)
    float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 2.0943951;
    float ca = cos(ang), sa = sin(ang);
    vec2 d0 = vec2(ca, sa);
    vec2 d1 = vec2(-0.5 * ca - 0.8660254 * sa, 0.8660254 * ca - 0.5 * sa);
    vec2 d2 = vec2(-0.5 * ca + 0.8660254 * sa, -0.8660254 * ca - 0.5 * sa);
    vec2 rIn = rad * 0.48;
    vec3 inSum = texture2D(tMir, clamp(cUV + d0 * rIn, uvMin, uvMax)).rgb
               + texture2D(tMir, clamp(cUV + d1 * rIn, uvMin, uvMax)).rgb
               + texture2D(tMir, clamp(cUV + d2 * rIn, uvMin, uvMax)).rgb;
    vec3 outSum = texture2D(tMir, clamp(cUV - d0 * rad, uvMin, uvMax)).rgb
                + texture2D(tMir, clamp(cUV - d1 * rad, uvMin, uvMax)).rgb
                + texture2D(tMir, clamp(cUV - d2 * rad, uvMin, uvMax)).rgb;
    col = col * 0.24 + inSum * 0.14 + outSum * 0.1133333;
  } else if (useBlur > 0.5) {
    // High tier: roughness-scaled vertically elongated 5-tap blur
    float rBlur = max(rough - 0.04,0.) * 0.014;
    vec2 sX = vec2(rBlur * 0.55, 0.0);
    vec2 sY = vec2(0.0, rBlur * 1.85);
    vec3 c1 = textureLod(tMir, clamp(cUV + sY, uvMin, uvMax), mipBias * 0.85).rgb;
    vec3 c2 = textureLod(tMir, clamp(cUV - sY, uvMin, uvMax), mipBias * 0.85).rgb;
    vec3 c3 = textureLod(tMir, clamp(cUV + sX + sY * 0.45, uvMin, uvMax), mipBias * 0.9).rgb;
    vec3 c4 = textureLod(tMir, clamp(cUV - sX - sY * 0.45, uvMin, uvMax), mipBias * 0.9).rgb;
    col = mix(col, col * 0.32 + (c1 + c2) * 0.21 + (c3 + c4) * 0.13, smoothstep(.035,.075,rough));
  }
  return max(col, vec3(0.0));
}
`;

// Always-available wet reflection fallback (injected right after #include <envmap_physical_pars_fragment>
// so Three.js envMap and textureCubeUV are in scope with zero extra sampler units).
const WET_FALLBACK_GLSL = `
uniform float uMirrorFar;
uniform float uMirrorMips;
uniform vec2 uMirrorTexel;
uniform float uMirrorSoft;
uniform float uProbeInv;
uniform float uFallbackOn;
uniform vec3 uSkyHoriz;
uniform vec3 uSkyZenith;
uniform int uWetLampCount;
uniform vec4 uWetLampPos[8];
uniform vec3 uWetLampCol[8];

vec3 sampleWetEnvFallback(vec3 reflW, float rough, float probeInv, vec3 skyHoriz, vec3 skyZenith, float nightK) {
  vec3 envCol = vec3(0.0);
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
    envCol = textureCubeUV( envMap, reflW, rough ).rgb * probeInv;
  #else
    float elev = clamp(reflW.y, 0.0, 1.0);
    envCol = mix(skyHoriz, skyZenith, smoothstep(0.0, 0.55, elev));
  #endif
  // Subtle daytime horizon match so open-sky fallback aligns smoothly with trackside silhouettes in the planar mirror
  float horizMatch = mix(mix(0.86, 1.0, smoothstep(0.02, 0.22, reflW.y)), 1.0, nightK);
  return max(envCol * horizMatch, vec3(0.0));
}

// Vertically stretched anisotropic specular streaks for overhead stadium floodlights and car rear rain lights
vec3 evalWetLightStreaks(vec3 wPos, vec3 toCamW, vec3 nReflW, float rough, float puddle, int lampCount, vec4 lampPos[8], vec3 lampCol[8]) {
  if (lampCount <= 0) return vec3(0.0);
  vec2 vXZ = vec2(toCamW.x, toCamW.z);
  float vXZLen = length(vXZ);
  vec3 tLong = vXZLen > 1e-4 ? vec3(vXZ.x / vXZLen, 0.0, vXZ.y / vXZLen) : vec3(0.0, 0.0, 1.0);
  vec3 tLat = vec3(-tLong.z, 0.0, tLong.x);
  tLat = normalize(tLat - nReflW * dot(tLat, nReflW));
  tLong = normalize(cross(nReflW, tLat));

  float baseR = clamp(rough, 0.025, 0.50);
  // Tight laterally, elongated longitudinally toward the camera; breaks up on asphalt micro-normal and tightens on puddles
  float aLat  = mix(max(0.020, baseR * 0.28), max(0.013, baseR * 0.34), puddle);
  float aLong = mix(max(0.140, baseR * 1.65), max(0.055, baseR * 1.05), puddle);
  float invALat = 1.0 / aLat;
  float invALong = 1.0 / aLong;
  float normFactor = 1.0 / max(aLat * aLong * 3.14159265, 0.004);

  vec3 sum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= lampCount) break;
    vec3 toL = lampPos[i].xyz - wPos;
    float d2 = dot(toL, toL);
    float atten = 1.0 / (1.0 + d2 * lampPos[i].w);
    if (atten < 0.015) continue;
    float invD = inversesqrt(max(d2, 0.25));
    vec3 lDir = toL * invD;
    float above = smoothstep(-0.02, 0.10, lDir.y);
    if (above <= 0.001) continue;
    vec3 H = normalize(lDir + toCamW);
    float ndh = max(dot(nReflW, H), 0.0);
    float dotLat = dot(tLat, H);
    float dotLong = dot(tLong, H);
    float hLat = dotLat * invALat;
    float hLong = dotLong * invALong;
    float denom = hLat * hLat + hLong * hLong + ndh * ndh;
    float spec = min(normFactor / max(denom * denom, 1e-4), 9.0);
    float bLat = dotLat * 10.5;
    float bLong = dotLong * 2.3;
    float broadDenom = bLat * bLat + bLong * bLong + ndh * ndh;
    float broad = 0.036 / max(broadDenom * broadDenom, 0.09);
    float puddleBreak = mix(0.82, 1.15, puddle);
    sum += lampCol[i] * ((spec * 0.20 * puddleBreak + broad * (0.05 + 0.26 * (1.0 - puddle))) * atten * above);
  }
  return sum / (vec3(1.0) + sum * 0.28);
}
`;

// Upgrade ground material shader in place:
// Strictly 14 custom samplers max (safe under WebGL2 16-unit minimum including envMap + shadowMap).
function upgradeGroundMaterial(mat, tex, { night = false, quality = 'high', coverUniforms = null, arid = false, wetShared = null, scn = null, path = null } = {}) {
  const prevU = mat.userData.uniforms || {};
  const gProf = groundProfileFor(scn, path, quality);
  const u = {
    tA: { value: tex.asphaltAlbedo },
    tAn: { value: tex.asphaltNormal },
    tAr: { value: tex.asphaltRough },
    tA2: { value: tex.asphaltAltAlbedo },
    tN: { value: tex.macro },
    tPud: { value: tex.puddle },
    tS: { value: tex.rubber },
    tCrk: { value: tex.cracks },
    tC: { value: tex.concreteAlbedo },
    tG: { value: tex.grassAlbedo },
    tV: { value: tex.gravelAlbedo },
    tLine: prevU.tLine || { value: tex.fallbackLine },
    tMirror: { value: tex.fallbackBlack },
    tRainCover: coverUniforms ? coverUniforms.tRainCover : { value: tex.fallbackWhite },
    uRainCoverBox: coverUniforms ? coverUniforms.uRainCoverBox : { value: new THREE.Vector4(0, 0, 115, 1 / 160) },
    uRainCoverCfg: coverUniforms ? coverUniforms.uRainCoverCfg : { value: new THREE.Vector2(1 / 88, 0) },
    uPool: prevU.uPool || { value: night ? 1 : 0 },
    uWet: prevU.uWet || { value: 0 },
    uLineWet: prevU.uLineWet || { value: 0 },
    uRain: { value: 0 },
    uLen: prevU.uLen || { value: 1 },
    uTime: { value: 0 },
    uDetailScale: { value: quality === 'low' ? 0.65 : quality === 'med' ? 0.9 : 1.0 },
    uRippleTier: { value: quality === 'low' ? 0.0 : quality === 'med' ? 1.0 : 2.0 },
    uMirrorOn: { value: 0 },
    uMirrorBlur: { value: quality === 'high' ? 1.0 : 0.0 },
    uMirrorMat: { value: new THREE.Matrix4() },
    uMirrorPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
    uArid: { value: arid ? 1 : 0 },
    uReflDebug: { value: 0 },
    uGroundCfg: { value: gProf.uGroundCfg },
    uGroundTint: { value: gProf.uGroundTint },
    uRunoffCfg: { value: gProf.uRunoffCfg },
    uRunoffAlt: { value: gProf.uRunoffAlt },
    ...(wetShared || {}),
  };
  mat.userData.uniforms = u;
  mat.userData.roadUpgraded = true;
  mat.roughness = 0.92;
  mat.metalness = 0.0;
  mat.envMapIntensity = night ? 0.68 : 0.74;
  mat.customProgramCacheKey = () => 'road-pbr-wet-v7';

  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);

    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aW;
attribute vec4 aM;
varying vec3 vW;
varying vec4 vM;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vW = aW;
vM = aM;
vec4 wpRoad = modelMatrix * vec4(position, 1.0);
vWorldPos = wpRoad.xyz;
vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tA, tAn, tAr, tA2, tN, tPud, tS, tCrk, tC, tG, tV, tLine, tMirror;
uniform float uPool, uWet, uLineWet, uRain, uLen, uTime, uDetailScale, uRippleTier, uMirrorOn, uMirrorBlur, uArid, uReflDebug;
uniform mat4 uMirrorMat;
uniform vec4 uMirrorPlane;
varying vec3 vW;
varying vec4 vM;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
${RAIN_COVER_ONLY_GLSL}
${RIPPLE_GLSL}
${GROUND_DETAIL_GLSL}`)
      .replace('#include <envmap_physical_pars_fragment>', `#include <envmap_physical_pars_fragment>
${WET_FALLBACK_GLSL}`)
      .replace('#include <map_fragment>', `
        vec2 gp = vWorldPos.xz;
        vec3 gw = vW / max(1e-4, vW.x + vW.y + vW.z);
        // Arid circuits (desert sand / Gulf coastal): reroute grass verge/terrain channel into warm compacted sand
        float aridVerge = uArid * gw.y;
        if (aridVerge > 0.001) {
          gw.z += aridVerge;
          gw.y = 0.0;
        }
        float viewDist = length(vViewPosition);
        float farF = smoothstep(24.0, 220.0, viewDist);
        float farF2 = smoothstep(95.0, 520.0, viewDist);
        float detailFade = 1.0 - smoothstep(10.0, 88.0, viewDist);
        float closeFade = 1.0 - smoothstep(3.5, 28.0, viewDist);

        // Domain-warped multi-scale macro noise to eliminate repetition over hundreds of metres
        vec2 gpMacroRot = vec2(gp.x * 0.8 - gp.y * 0.6, gp.y * 0.8 + gp.x * 0.6);
        vec3 mac3 = texture2D(tN, gpMacroRot * 0.0014 + 0.57).rgb;
        vec3 mac  = texture2D(tN, gp * 0.0145 + (mac3.rg - 0.5) * 0.85).rgb;
        vec3 mac2 = texture2D(tN, gp * 0.0046 + 0.31 + (mac3.gr - 0.5) * 0.38).rgb;

        // Classify surface sub-type from vertex colour PALETTE
        float vChroma = max(vColor.r, max(vColor.g, vColor.b)) - min(vColor.r, min(vColor.g, vColor.b));
        float paintedRunoff = smoothstep(0.08, 0.22, vChroma);
        float vLum = dot(vColor.rgb, vec3(0.299, 0.587, 0.114));
        float pitMask = smoothstep(1.31, 1.39, vLum) * (1.0 - paintedRunoff) * vM.y;
        float runoffMask = smoothstep(1.16, 1.26, vLum) * (1.0 - pitMask) * (1.0 - paintedRunoff) * vM.y;
        float grooveMask = clamp((0.97 - vLum) / 0.37, 0.0, 1.0) * (1.0 - paintedRunoff) * vM.y;
        float edgeDust = smoothstep(1.03, 1.11, vLum) * (1.0 - runoffMask) * (1.0 - pitMask) * (1.0 - paintedRunoff) * vM.y;
        float trackOnly = vM.y * (1.0 - paintedRunoff) * (1.0 - pitMask);

        vec3 gcol = vec3(0.0);
        vec2 surfNxy = vec2(0.0);
        float surfRough = 0.88;
        float wearK = 0.0;
        float tarMask = 0.0;
        float rubberSheen = 0.0;
        // The half-float line used for drying already follows the actual
        // driven trajectory. Use it in the dry as well, not the centreline.
        float lineD = 0.0;
        if (uLen > 200.0 && vM.y > 0.5 && (gw.x > 0.003 || uWet > 0.0)) {
          lineD = texture2D(tLine, vec2(vM.x / uLen, 0.5)).r;
        }

        if (gw.x > 0.003) {
          const float cRot = 0.7986355;
          const float sRot = 0.6018150;
          vec2 gpRot = vec2(gp.x * cRot - gp.y * sRot, gp.x * sRot + gp.y * cRot);
          vec2 uvA1 = gp * 0.62;
          vec2 uvA2 = gpRot * 0.41 + vec2(0.37, 0.19);

          vec3 col1 = texture2D(tA, uvA1).rgb;
          vec3 col2 = texture2D(tA2, uvA2).rgb;
          float altMix = clamp(smoothstep(0.34, 0.68, mac.r * 0.62 + mac2.b * 0.38) * 0.52 + runoffMask * 0.45, 0.0, 0.88);
          vec3 c = mix(col1, col2, altMix);
          vec3 cFar = mix(texture2D(tA, uvA1, 6.5).rgb, texture2D(tA2, uvA2, 6.5).rgb, altMix);
          c = mix(c, cFar, farF * 0.58);

          vec3 n1 = texture2D(tAn, uvA1).xyz * 2.0 - 1.0;
          vec3 n2r = texture2D(tAn, uvA2 * 0.92 + 0.13).xyz * 2.0 - 1.0;
          vec2 n2xy = vec2(n2r.x * cRot + n2r.y * sRot, -n2r.x * sRot + n2r.y * cRot);
          vec2 nAsph = mix(n1.xy, n2xy, altMix * 0.60);

          float r1 = texture2D(tAr, uvA1).r;
          float r2 = texture2D(tAr, uvA2).r;
          float rAsph = mix(r1, r2, altMix);

          c *= (0.90 + 0.20 * mac.r) * (0.93 + 0.14 * mac2.g) * (0.95 + 0.10 * mac3.b);

          float inside = vM.y;
          float nearF = inside * (1.0 - farF);

          // Resurfacing sections & cold joints
          float h1 = fract(sin(floor(vM.x / 211.0) * 12.9898) * 43758.5453);
          float h2 = fract(sin(floor(vM.x / 337.0 + 0.4) * 78.233) * 43758.5453);
          c *= 1.0 + trackOnly * ((h1 - 0.5) * 0.14 + (h2 - 0.5) * 0.10);
          vec2 jointPx = max(vec2(0.001), fwidth(vM.xz));
          float transDist = abs(fract(vM.x / 211.0 + 0.5) - 0.5) * 211.0;
          float transJoint = (1.0 - smoothstep(0.052, 0.052 + jointPx.x, transDist))
            * min(1.0, 0.14 / jointPx.x);

          float lane = vM.z / 4.3 + 0.5;
          float lh = fract(sin(floor(lane) * 37.71 + floor(vM.x / 337.0 + 0.4) * 5.3) * 2531.7);
          c *= 1.0 + trackOnly * (lh - 0.5) * 0.055;
          // Narrow bitumen seams at the edges of paving passes. Keep the
          // area under the filter bounded as the seam becomes subpixel.
          float seamDist = (0.5 - abs(fract(lane) - 0.5)) * 4.3;
          float longSeam = (1.0 - smoothstep(0.008, 0.026 + jointPx.y, seamDist))
            * min(1.0, 0.038 / jointPx.y);
          c *= 1.0 - nearF * trackOnly * (0.075 + 0.26 * longSeam + 0.25 * transJoint);

          // Fine cracks, milled patches & dark bitumen joints
          vec4 crk = texture2D(tCrk, vec2(vM.z * 0.052 + 0.5, vM.x * 0.021));
          float crkGate = smoothstep(0.48, 0.78, mac2.r * 0.6 + mac.b * 0.4 + runoffMask * 0.35) * trackOnly;
          c *= 1.0 + (crk.g - 0.5) * 0.22 * crkGate;
          float crackDark = crk.r * crkGate * (1.0 - farF * 0.65);
          tarMask = clamp(crk.a * crkGate * (1.0 - farF * 0.65), 0.0, 1.0);
          c = mix(c, c * 0.38, crackDark * 0.68);
          c = mix(c, vec3(0.016, 0.016, 0.018), tarMask * 0.55);
          float seamGroove = (crk.b - 0.5) * 0.9 * crkGate * detailFade;
          nAsph += vec2(seamGroove, seamGroove * 0.5);

          // Rubbered racing groove, braking marks, and off-line rubber marbles
          float signedLine = vM.z - lineD;
          vec3 rubTex = texture2D(tS, vec2(signedLine * 0.175, vM.x * 0.0125)).rgb;
          float brakeMark = clamp(vM.w * rubTex.r * 1.35, 0.0, 1.0) * trackOnly;
          float grooveGrain = grooveMask * (0.40 + 0.60 * rubTex.g) * trackOnly;
          float marbles = edgeDust * rubTex.b * (0.55 + 0.45 * mac.g) * closeFade * trackOnly;
          // Built-up rubber spreads beyond the tyre contact patches. An
          // occasional narrower lock-up stays inside that diffuse band.
          float tyreX = abs(signedLine + (mac.g - 0.5) * 0.44) - 0.81;
          float tyreAA = max(0.012, fwidth(signedLine));
          float tread = 1.0 - smoothstep(0.11, 0.52 + tyreAA, abs(tyreX));
          float trail = (1.0 - smoothstep(0.055, 0.16 + tyreAA,
            abs(tyreX + (mac2.g - 0.5) * 0.76))) * smoothstep(0.39, 0.71, mac.r);
          float load = max(vM.w, grooveMask * 0.42) * trackOnly * step(200.0, uLen);
          float scrub = clamp((tread * (0.19 + rubTex.g * 0.23) + trail * 0.45)
            * load * nearF * (1.0 - runoffMask), 0.0, 0.72);
          c *= 1.0 - scrub;

          wearK = clamp(brakeMark * 0.85 + grooveGrain * 0.45, 0.0, 1.0);
          rubberSheen = clamp(grooveMask * 0.68 + brakeMark * 0.88 + scrub, 0.0, 1.0) * trackOnly;

          c *= 1.0 - 0.54 * brakeMark;
          c *= 1.0 - 0.22 * grooveMask * (rubTex.g - 0.32) * trackOnly;
          c = mix(c, vec3(0.022, 0.022, 0.024), marbles * 0.72);
          nAsph += vec2(marbles * 0.35, -marbles * 0.25);

          nAsph *= 1.0 - 0.34 * rubberSheen;
          nAsph *= 1.0 - 0.45 * tarMask;

          float rFinal = clamp(0.70 + 0.26 * rAsph + (mac.g - 0.5) * 0.08, 0.62, 0.96);
          rFinal = mix(rFinal, rFinal * 0.74, rubberSheen);
          rFinal = mix(rFinal, 0.48, tarMask);
          rFinal = mix(rFinal, clamp(0.64 + 0.22 * rAsph, 0.58, 0.88), paintedRunoff);
          nAsph *= mix(1.0, 0.75, paintedRunoff);

          if (pitMask > 0.004) {
            vec2 uvConc = gp * 0.28;
            vec3 cConc = texture2D(tC, uvConc).rgb * 0.34;
            cConc *= 0.92 + 0.16 * mac.r;
            vec2 jointF = abs(fract(gp / 3.57) - 0.5);
            float jLine = max(smoothstep(0.491, 0.499, jointF.x), smoothstep(0.491, 0.499, jointF.y)) * detailFade;
            cConc *= 1.0 - 0.42 * jLine;
            vec2 nConc = n1.xy * 0.28 + vec2(smoothstep(0.488, 0.499, jointF.x) * sign(fract(gp.x / 3.57) - 0.5),
                                             smoothstep(0.488, 0.499, jointF.y) * sign(fract(gp.y / 3.57) - 0.5)) * 0.55 * detailFade;
            c = mix(c, cConc, pitMask);
            nAsph = mix(nAsph, nConc, pitMask);
            rFinal = mix(rFinal, 0.84 + 0.08 * (mac.b - 0.5), pitMask);
          }

          if (paintedRunoff * vM.y > 0.004) {
            applyPaintedRunoff(c, nAsph, rFinal, vColor.rgb, gp, vM, mac, mac2, paintedRunoff * vM.y, viewDist, farF, rubTex.r * clamp(vM.w + 0.35, 0.0, 1.0));
          }
          if (vM.y < 0.5) {
            vec3 cApron = texture2D(tC, gp * 0.24).rgb * 0.36;
            c = mix(c, cApron, 0.65 * (1.0 - farF2 * 0.45));
            evalUrbanApronGround(c, nAsph, rFinal, vColor.rgb, vWorldPos, vM, normalize(vWorldNorm), viewDist, farF, farF2, mac, mac2, mac3);
          }

          gcol += gw.x * c;
          surfNxy += gw.x * nAsph * (0.86 * uDetailScale);
          surfRough = rFinal;
        }

        vec3 gWorldNorm = normalize(vWorldNorm);
        if (gw.y > 0.003) {
          vec3 cg; vec2 gNxy; float gRough;
          evalGrassGround(gp, vM, gWorldNorm, gw, viewDist, farF, farF2, mac, mac2, mac3, tG, cg, gNxy, gRough);
          gcol += gw.y * cg;
          surfNxy += gw.y * gNxy * uDetailScale;
          if (gw.x <= 0.003) surfRough = gRough;
          else surfRough = mix(surfRough, gRough, gw.y);
        }

        if (gw.z > 0.003) {
          float aridFrac = aridVerge / max(gw.z, 1e-4);
          vec3 cv; vec2 vNxy; float vRough;
          evalGravelSandGround(gp, vM, gWorldNorm, gw, aridFrac, viewDist, farF, farF2, mac, mac2, mac3, tV, cv, vNxy, vRough);
          surfNxy += gw.z * vNxy * uDetailScale;
          gcol += gw.z * cv;
          if (gw.x + gw.y <= 0.003) surfRough = vRough;
          else surfRough = mix(surfRough, vRough, gw.z);
        }

        // Floodlit-island corridor & alternating-mast ground light pools (phase-locked to
        // structures.js / kit/floodlights.js SP=36 alternating sides; 3-mast sum for C-infinity
        // continuity across cell boundaries with soft overlapping pools and zero dark gaps).
        float sIdx0 = floor(vM.x / 36.0);
        float sg0 = step(0.5, fract((sIdx0 + 0.25) * 0.5)) * 2.0 - 1.0;
        float ds0 = vM.x - sIdx0 * 36.0;
        float dd0 = vM.z - sg0 * 3.8;
        float dd1 = vM.z + sg0 * 3.8;
        float ds1 = ds0 - 36.0;
        float ds2 = ds0 + 36.0;
        float p0 = exp(-(ds0 * ds0) / 285.0 - (dd0 * dd0) / 360.0);
        float p1 = exp(-(ds1 * ds1) / 285.0 - (dd1 * dd1) / 360.0);
        float p2 = exp(-(ds2 * ds2) / 285.0 - (dd1 * dd1) / 360.0);
        float mastPool = clamp(p0 + p1 + p2, 0.0, 1.06) / 1.06;
        float poolField = max(mastPool, pitMask * 0.84);
        float poolEnv = (0.84 + 0.16 * smoothstep(0.0, 8.0, viewDist)) * (1.0 - smoothstep(320.0, 680.0, viewDist));
        float latCorridor = vM.y * (1.0 - smoothstep(14.0, 34.0, abs(vM.z)));
        float litZone = max(latCorridor, pitMask * 0.96);
        float poolGain = mix(1.48, 1.14 + 1.18 * poolField, poolEnv);
        vec3 poolTint = mix(vec3(0.90, 0.94, 1.04), vec3(1.06, 1.03, 0.96), mix(0.45, poolField, poolEnv));
        float outerFalloff = 0.12 + 0.26 * exp(-max(vM.x, 0.0) / 24.0);
        float runoffFalloff = 0.28 + 0.44 * exp(-max(abs(vM.z) - 14.0, 0.0) / 22.0);
        float offFalloff = mix(outerFalloff, runoffFalloff, vM.y);
        vec3 nightMod = mix(vec3(offFalloff) * vec3(0.76, 0.84, 1.04), poolTint * poolGain, litZone);
        gcol *= mix(vec3(1.0), nightMod, uPool);
        float sheen = uPool * litZone * gw.x * mix(0.42, 0.24 + 1.28 * poolField, poolEnv);

        // ---- WET ROAD, POROSITY, OVERHEAD COVER, STANDING PUDDLES & RAIN RIPPLES ----
        float wetK = 0.0;
        float puddle = 0.0;
        float localW = 0.0;
        float openSky = 1.0;
        float dryN = 0.5;
        float rippleEnergy = 0.0;
        vec2 rippleN = vec2(0.0);
        float dbgReflW = 0.0;
        float dbgMirB = 0.0;
        float dbgFresnel = 0.0;
        if (uWet + uLineWet + uRain * 0.5 > 0.004) {
          openSky = sampleRainCover(vWorldPos);
          float latOff = abs(vM.z - lineD);
          // Broad racing corridor + sharper twin wheel-track bands (only dries if uLineWet genuinely drops below uWet)
          float onLineBroad = (1.0 - smoothstep(1.15, 3.4, latOff)) * vM.y;
          float twinTracks = (1.0 - smoothstep(0.24, 0.72, abs(latOff - 0.82))) * vM.y;
          float lineWeight = clamp(max(onLineBroad * 0.82, twinTracks), 0.0, 1.0);
          localW = mix(uWet, uLineWet, lineWeight);
          // Underneath bridges/roofs/gantries asphalt stays dry except subtle tyre-tracked carry-in
          float carryIn = 0.16 * smoothstep(0.35, 0.90, localW) * vM.y;
          localW *= mix(carryIn, 1.0, openSky);

          // Multi-scale non-repeating puddle basin field from puddle_mask.png
          vec2 pudRot = vec2(gp.x * 0.62 - gp.y * 0.78, gp.x * 0.78 + gp.y * 0.62);
          // Water depth belongs to the world. Automatic mip selection on a
          // grazing surface averaged basins away in the distance and then
          // re-created them under the car. Hold the drainage field fixed;
          // only the fine shore texture and waves depend on screen footprint.
          // Use the projected length of the pixel on the actual road, not
          // camera range. The same bend can be viewed from a kerb or a crane.
          float footprint = max(length(dFdy(gp)),length(dFdx(gp)));
          float mip = log2(max(1.,footprint*30.));
          vec2 warp = textureLod(tN,gpMacroRot*.0014+.57,3.4).rg;
          vec2 basinUV = gp * 0.022 + (warp - 0.5) * 0.12;
          vec3 pudA = textureLod(tPud,basinUV,max(1.5,mip)).rgb;
          vec3 pudB = textureLod(tPud,pudRot * 0.0065 + 0.41,max(2.2,mip-1.9)).rgb;

          // Continuous wetness response: no on/off threshold holes on damp or light-rain asphalt.
          // Organic porosity modulates film thickness smoothly while 100% of open-sky road stays continuously wet.
          dryN = clamp(mac.g * 0.48 + pudA.r * 0.34 + pudB.b * 0.18, 0.0, 1.0);
          float baseFilm = smoothstep(0.01, 0.16, localW);
          float porousMod = mix(0.78, 1.0, smoothstep(dryN * 0.22, dryN * 0.22 + 0.34, localW));
          wetK = baseFilm * porousMod;

          // Standing puddles collect in drainage low spots: outer camber edges, flat runoff, pit slabs, depressions.
          // Tyre tracks only sweep standing puddle depth, never removing the continuous reflective wet film during rain.
          float edgeBasin = smoothstep(1.9, 5.2, abs(vM.z)) * 0.19 * trackOnly;
          float flatApron = (runoffMask * 0.11 + pitMask * 0.10);
          float dryingLine = clamp((uWet - uLineWet) * 3.0, 0.0, 1.0);
          float tyreSweep = twinTracks * mix(0.14 * (1.0 - smoothstep(0.68, 0.95, uLineWet)), 0.34, dryingLine);
          float basin = pudA.r * 0.54 + pudB.b * 0.32 + pudA.b * 0.14 + edgeBasin + flatApron - tyreSweep;
          float pudThresh = mix(0.86, 0.50, smoothstep(0.24, 0.94, localW));
          float shoreDetail = (pudA.g - 0.5) * 0.15;
          float depthField = basin + shoreDetail - pudThresh;
          float pudDepth = clamp(depthField / .18,0.,1.);
          float shoreWidth = .065 + .103*smoothstep(.045,1.8,footprint);
          puddle = smoothstep(.036-shoreWidth,.036+shoreWidth,depthField)
            * smoothstep(.22,.45,localW)*gw.x*openSky;

          // Physical porosity darkening (deepens colour without crushing daytime tarmac into black)
          float porosity = 0.94 * gw.x + 0.28 * gw.y + 0.78 * gw.z;
          float shoreRim = smoothstep(0.0, 0.18, pudDepth) * (1.0 - smoothstep(0.18, 0.55, pudDepth)) * gw.x * openSky;
          vec3 wetFloor = mix(vec3(0.46), mix(vec3(0.18), vec3(0.34), litZone), uPool);
          gcol *= mix(vec3(1.0), wetFloor + mix(0.32, 0.22, uPool) * gcol, clamp(wetK * porosity * smoothstep(0.02, 0.35, localW), 0.0, 1.0));
          gcol *= 1.0 - puddle * mix(0.14, 0.22, uPool) - shoreRim * 0.10;
          sheen = max(sheen, uPool * vM.y * gw.x * wetK);

          // Water fills stone valleys: wet film keeps broken glistening micro-normal, puddles flatten to liquid mirror
          surfNxy *= 1.0 - wetK * mix(0.22, 0.36, smoothstep(0.15, 0.85, localW)) * gw.x;
          surfNxy *= 1.0 - puddle * 0.96;

          // Two-layer physical-scale concentric raindrop ripples (0.19 m & 0.31 m cells) + gentle puddle breeze tilt
          float rippleFade = (1.0 - smoothstep(6.0, 34.0, viewDist)) * smoothstep(0.04, 0.28, uRain) * openSky;
          float rippleAmp = max(puddle, wetK * smoothstep(0.35, 0.90, localW) * 0.16) * rippleFade * gw.x;
          if (rippleAmp > 0.004) {
            float dens = clamp(0.24 + 0.64 * uRain, 0.0, 0.90);
            if (uRippleTier > 1.5) {
              vec3 r1 = roadRippleLayer(gp * (1.0 / 0.19), uTime * 1.48, dens);
              vec3 r2 = roadRippleLayer(gp * (1.0 / 0.31) + vec2(13.7, 7.1), uTime * 1.84, dens * 0.85);
              rippleN = (r1.xy * 0.64 + r2.xy * 0.44) * rippleAmp * (0.14 + 0.20 * uRain);
              rippleEnergy = clamp((r1.z * 0.65 + r2.z * 0.45) * rippleAmp, 0.0, 1.0);
            } else if (uRippleTier > 0.5) {
              vec3 r1 = roadRippleLayer(gp * (1.0 / 0.22), uTime * 1.52, dens);
              rippleN = r1.xy * rippleAmp * (0.14 + 0.18 * uRain);
              rippleEnergy = clamp(r1.z * rippleAmp, 0.0, 1.0);
            } else {
              vec2 mWarp = (mac.rg - 0.5) * 0.032;
              rippleN = mWarp * rippleAmp;
            }
          }
          if (uRippleTier > 0.5) {
            rippleN += roadBreezeTilt(gp, uTime) * puddle * openSky * (1.0 - farF);
          }
        }

        diffuseColor.rgb *= gcol;
      `)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = surfRough * (1.0 - 0.24 * sheen);
        // Stabilize distant micro-facet specular on dry tarmac so horizon stays clean
        roughnessFactor = mix(roughnessFactor, max(roughnessFactor, 0.84), farF * (1.0 - wetK) * gw.x);
        // Continuous wet roughness: light rain = damp soft-blurred sheen everywhere; heavy rain = slick film + mirror puddles
        if (wetK > 0.001) {
          float wetInt = smoothstep(0.02, 0.88, localW);
          float microVar = (dryN - 0.5) * 0.042 * (1.0 - 0.55 * wetInt);
          float filmRough = mix(0.25, 0.088, wetInt) + microVar;
          filmRough = mix(filmRough, filmRough * 0.82, rubberSheen);
          float puddleRough = 0.022 + 0.016 * rippleEnergy + 0.052 * uRain * openSky;
          float wetTarget = mix(filmRough, puddleRough, puddle);
          roughnessFactor = mix(roughnessFactor, wetTarget, wetK * gw.x);
        }
        roughnessFactor = clamp(roughnessFactor, 0.022, 0.98);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec2 mirPerturbN = vec2(0.0);
        vec3 roadNw = normalize(vWorldNorm);
        vec3 roadTw = normalize(vec3(1.0, 0.0, 0.0) - roadNw * roadNw.x);
        vec3 roadBw = cross(roadTw, roadNw);
        {
          float nAmpRoad = (0.18 + 0.82 * detailFade) * (0.75 + 0.35 * closeFade);
          float nAmp = mix(max(nAmpRoad, 0.78), nAmpRoad, gw.x * vM.y);
          vec2 nPert = surfNxy * nAmp + rippleN;
          mirPerturbN = surfNxy * (0.32 + 0.40 * detailFade) * (1.0 - 0.88 * puddle) + rippleN * 0.82;
          vec3 nWorld = normalize(roadNw + roadTw * nPert.x + roadBw * nPert.y);
          normal = normalize(mat3(viewMatrix) * nWorld);
        }
      `)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        // Dry asphalt dielectric F0 ~0.036; wet film & puddles smoothly ramp F0 and grazing Fresnel (F90 -> 1.0)
        float f0Road = mix(0.036, 0.052, max(rubberSheen * 0.6, tarMask));
        float wetF0 = mix(0.058, 0.094, smoothstep(0.06, 0.85, localW));
        wetF0 = mix(wetF0, 0.115, puddle);
        f0Road = mix(f0Road, wetF0, wetK * gw.x);
        material.specularColor = vec3(f0Road);
        material.specularF90 = mix(0.65, mix(0.96, 1.0, puddle), wetK * gw.x);
      `)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
        if ((wetK > 0.01 || puddle > 0.01) && gw.x > 0.01) {
          vec3 viewDirW = normalize(vWorldPos - cameraPosition);
          float ndv = clamp(dot(roadNw, -viewDirW), 0.0, 1.0);
          float graze = pow(1.0 - ndv, 2.2);
          float wetFactor = clamp(max(puddle, wetK * (0.42 + 0.58 * smoothstep(0.04, 0.72, localW))), 0.0, 1.0);
          float reflWeight = clamp(gw.x * max(puddle * 0.98, wetFactor * (0.58 + 0.42 * graze)), 0.0, 1.0);
          float mirGain = mix(1.08, 1.72, uPool) * mix(1.00, mix(1.14, 1.28, uPool), puddle);

          float mirValid = 0.0;
          vec3 mirCol = vec3(0.0);
          if (uMirrorOn > 0.005) {
            mirCol = samplePlanarMirror(tMirror, uMirrorMat, uMirrorPlane, uMirrorFar, uMirrorTexel, vWorldPos, viewDirW, mirPerturbN, roughnessFactor, puddle, uMirrorBlur, uMirrorMips, uMirrorSoft, mirValid);
          }
          float mirBlend = uMirrorOn * mirValid;

          if (uFallbackOn > 0.5) {
            // Always-available PMREM sky/environment fallback along rippled & roughness-matched reflection ray
            vec3 nReflW = normalize(roadNw + roadTw * mirPerturbN.x + roadBw * mirPerturbN.y);
            vec3 reflW = reflect(viewDirW, nReflW);
            reflW.y = max(reflW.y, 0.02 + 0.04 * (1.0 - ndv));
            reflW = normalize(reflW);
            vec3 fallbackCol = sampleWetEnvFallback(reflW, roughnessFactor, uProbeInv, uSkyHoriz, uSkyZenith, uPool) * mirGain;
            // Vertically stretched highlights of nearby floodlights & car rear rain lights
            vec3 lightStreaks = evalWetLightStreaks(vWorldPos, -viewDirW, nReflW, roughnessFactor, puddle, uWetLampCount, uWetLampPos, uWetLampCol);
            vec3 combinedRefl = mix(fallbackCol, mirCol * mirGain, mirBlend) + lightStreaks * mix(1.0, mix(0.35, 0.55, uPool), mirBlend);
            radiance = mix(radiance, combinedRefl, reflWeight);
            dbgReflW = reflWeight;
          } else {
            radiance = mix(radiance, mirCol * mirGain, reflWeight * mirBlend);
            dbgReflW = reflWeight * mirBlend;
          }
          dbgMirB = mirBlend;
          dbgFresnel = clamp(f0Road + (material.specularF90 - f0Road) * pow(1.0 - ndv, 5.0), 0.0, 1.0);
        }
        #endif
      `)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (uReflDebug > 0.5) {
          if (gw.x < 0.5 || openSky < 0.5) discard;
          gl_FragColor = vec4(clamp(dbgReflW, 0.0, 1.0), clamp(dbgMirB, 0.0, 1.0), clamp(dbgFresnel, 0.0, 1.0), 1.0);
        }
      `);
  };
  mat.needsUpdate = true;
}

// Upgrade painted track markings (edge lines, grid boxes, start/finish chequers, pit boxes)
// with thermoplastic road-paint grit, embossed tarmac aggregate normal, overhead rain-cover
// dryness, porosity wet gloss, always-on fallback reflection + light streaks, and planar mirror.
function upgradePaintMaterial(mat, tex, { night = false, coverUniforms = null, wetShared = null } = {}) {
  const u = {
    tPAlb: { value: tex.paintAlbedo },
    tPNrm: { value: tex.paintNormal },
    tPRgh: { value: tex.paintRough },
    tAn: { value: tex.asphaltNormal },
    tN: { value: tex.macro },
    tS: { value: tex.rubber },
    tMirror: { value: tex.fallbackBlack },
    tRainCover: coverUniforms ? coverUniforms.tRainCover : { value: tex.fallbackWhite },
    uRainCoverBox: coverUniforms ? coverUniforms.uRainCoverBox : { value: new THREE.Vector4(0, 0, 115, 1 / 160) },
    uRainCoverCfg: coverUniforms ? coverUniforms.uRainCoverCfg : { value: new THREE.Vector2(1 / 88, 0) },
    uWet: { value: 0 },
    uPool: { value: night ? 1 : 0 },
    uMirrorOn: { value: 0 },
    uMirrorMat: { value: new THREE.Matrix4() },
    uMirrorPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
    ...(wetShared || {}),
  };
  mat.userData.paintUniforms = u;
  mat.roughness = 0.62;
  mat.metalness = 0.0;
  mat.envMapIntensity = night ? 0.68 : 0.78;
  mat.customProgramCacheKey = () => 'road-paint-pbr-v5';

  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorldPos;
varying vec3 vWorldNorm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vec4 wpPaint = modelMatrix * vec4(position, 1.0);
vWorldPos = wpPaint.xyz;
vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tPAlb, tPNrm, tPRgh, tAn, tN, tS, tMirror;
uniform float uWet, uPool, uMirrorOn;
uniform mat4 uMirrorMat;
uniform vec4 uMirrorPlane;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
${RAIN_COVER_ONLY_GLSL}
${RIPPLE_GLSL}`)
      .replace('#include <envmap_physical_pars_fragment>', `#include <envmap_physical_pars_fragment>
${WET_FALLBACK_GLSL}`)
      .replace('#include <map_fragment>', `
        vec2 gp = vWorldPos.xz;
        float pOpen = sampleRainCover(vWorldPos);
        float pWet = uWet * pOpen;
        float pWetCov = smoothstep(0.01, 0.16, pWet);
        float pDist = length(vViewPosition);
        float pDetail = 1.0 - smoothstep(6.0, 55.0, pDist);
        vec3 pAlb = texture2D(tPAlb, gp * 0.92).rgb;
        vec3 pMac = texture2D(tN, gp * 0.048 + 0.21).rgb;
        float pScuff = texture2D(tS, gp * 0.11).r * smoothstep(0.28, 0.72, pMac.g);
        float pWear = smoothstep(0.58, 0.85, texture2D(tPRgh, gp * 0.92).r) * pDetail;
        vec3 paintTint = pAlb * (0.82 + 0.14 * pMac.r);
        paintTint = mix(paintTint, vec3(0.14, 0.14, 0.15), clamp(pScuff * 0.42 + pWear * 0.26, 0.0, 0.65));
        paintTint *= mix(vec3(1.0), vec3(0.42) + 0.30 * paintTint, pWet * 0.32);
        diffuseColor.rgb *= paintTint;
      `)
      .replace('#include <roughnessmap_fragment>', `
        float pRgh = texture2D(tPRgh, vWorldPos.xz * 0.92).r;
        // Painted lines become continuously slick glossy mirrors from light dampness through heavy rain
        float pTargetRgh = mix(0.21, 0.058, smoothstep(0.04, 0.85, pWet));
        float roughnessFactor = clamp(mix(0.48 + 0.34 * pRgh, pTargetRgh, pWetCov), 0.052, 0.90);
      `)
      .replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        vec2 paintMirN = vec2(0.0);
        vec3 paintNw = normalize(vWorldNorm);
        vec3 paintTw = normalize(vec3(1.0, 0.0, 0.0) - paintNw * paintNw.x);
        vec3 paintBw = cross(paintTw, paintNw);
        {
          vec2 gp = vWorldPos.xz;
          float pDetail = 1.0 - smoothstep(6.0, 60.0, length(vViewPosition));
          vec3 nP = texture2D(tPNrm, gp * 0.92).xyz * 2.0 - 1.0;
          vec3 nA = texture2D(tAn, gp * 0.62).xyz * 2.0 - 1.0;
          vec2 nTot = (nP.xy * 0.50 + nA.xy * 0.68) * (0.25 + 0.75 * pDetail) * (1.0 - 0.62 * pWet);
          paintMirN = nTot * 0.35;
          normal = normalize(mat3(viewMatrix) * normalize(paintNw + paintTw * nTot.x + paintBw * nTot.y));
        }
      `)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.specularColor = vec3(mix(0.04, mix(0.062, 0.095, smoothstep(0.08, 0.85, pWet)), pWetCov));
        material.specularF90 = mix(0.75, 1.0, pWetCov);
      `)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
        if (pWetCov > 0.01) {
          vec3 viewDirW = normalize(vWorldPos - cameraPosition);
          float ndv = clamp(dot(paintNw, -viewDirW), 0.0, 1.0);
          float graze = pow(1.0 - ndv, 2.2);
          float pReflW = clamp(pWetCov * (0.55 + 0.40 * smoothstep(0.04, 0.75, pWet)) * (0.62 + 0.38 * graze), 0.0, 0.92);
          float pGain = mix(1.04, 1.30, uPool);
          float mirValid = 0.0;
          vec3 mirCol = vec3(0.0);
          if (uMirrorOn > 0.005) {
            mirCol = samplePlanarMirror(tMirror, uMirrorMat, uMirrorPlane, uMirrorFar, uMirrorTexel, vWorldPos, viewDirW, paintMirN, roughnessFactor, pWet * 0.5, 0.0, uMirrorMips, uMirrorSoft, mirValid);
          }
          float mirBlend = uMirrorOn * mirValid;
          if (uFallbackOn > 0.5) {
            vec3 nReflW = normalize(paintNw + paintTw * paintMirN.x + paintBw * paintMirN.y);
            vec3 reflW = reflect(viewDirW, nReflW);
            reflW.y = max(reflW.y, 0.02 + 0.04 * (1.0 - ndv));
            reflW = normalize(reflW);
            vec3 fallbackCol = sampleWetEnvFallback(reflW, roughnessFactor, uProbeInv, uSkyHoriz, uSkyZenith, uPool) * pGain;
            vec3 lightStreaks = evalWetLightStreaks(vWorldPos, -viewDirW, nReflW, roughnessFactor, pWet * 0.5, uWetLampCount, uWetLampPos, uWetLampCol);
            vec3 combinedRefl = mix(fallbackCol, mirCol * pGain, mirBlend) + lightStreaks * mix(1.0, 0.35, mirBlend);
            radiance = mix(radiance, combinedRefl, pReflW);
          } else {
            radiance = mix(radiance, mirCol * pGain, pReflW * mirBlend);
          }
        }
        #endif
      `);
  };
  mat.needsUpdate = true;
}

// Upgrade kerbs for overhead rain-cover dryness, porosity darkening, wet gloss,
// always-on fallback reflection + light streaks, and planar mirror reflection.
function upgradeKerbWetShader(mat, tex, { night = false, coverUniforms = null, wetShared = null } = {}) {
  const u = {
    tMirror: { value: tex.fallbackBlack },
    tRainCover: coverUniforms ? coverUniforms.tRainCover : { value: tex.fallbackWhite },
    uRainCoverBox: coverUniforms ? coverUniforms.uRainCoverBox : { value: new THREE.Vector4(0, 0, 115, 1 / 160) },
    uRainCoverCfg: coverUniforms ? coverUniforms.uRainCoverCfg : { value: new THREE.Vector2(1 / 88, 0) },
    uWet: { value: 0 },
    uPool: { value: night ? 1 : 0 },
    uMirrorOn: { value: 0 },
    uMirrorMat: { value: new THREE.Matrix4() },
    uMirrorPlane: { value: new THREE.Vector4(0, 1, 0, 0) },
    ...(wetShared || {}),
  };
  mat.userData.kerbUniforms = u;
  mat.customProgramCacheKey = () => 'road-kerb-wet-v5';

  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorldPos;
varying vec3 vWorldNorm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vec4 wpKerb = modelMatrix * vec4(position, 1.0);
vWorldPos = wpKerb.xyz;
vWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tMirror;
uniform float uWet, uPool, uMirrorOn;
uniform mat4 uMirrorMat;
uniform vec4 uMirrorPlane;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
${RAIN_COVER_ONLY_GLSL}
${RIPPLE_GLSL}`)
      .replace('#include <envmap_physical_pars_fragment>', `#include <envmap_physical_pars_fragment>
${WET_FALLBACK_GLSL}`)
      .replace('#include <map_fragment>', `
        #include <map_fragment>
        float kWet = uWet * sampleRainCover(vWorldPos);
        float kWetCov = smoothstep(0.01, 0.16, kWet);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42) + 0.30 * diffuseColor.rgb, kWet * 0.44);
      `)
      .replace('#include <roughnessmap_fragment>', `
        #include <roughnessmap_fragment>
        // Painted concrete kerbs get continuous glossy water sheen from light dampness through heavy rain
        float kTargetRgh = mix(0.24, 0.075, smoothstep(0.04, 0.85, kWet));
        roughnessFactor = clamp(mix(roughnessFactor, kTargetRgh, kWetCov), 0.068, 0.96);
      `)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.specularColor = vec3(mix(0.04, mix(0.058, 0.090, smoothstep(0.08, 0.85, kWet)), kWetCov));
        material.specularF90 = mix(0.70, 1.0, kWetCov);
      `)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        #if defined( RE_IndirectSpecular )
        if (kWetCov > 0.01) {
          vec3 viewDirW = normalize(vWorldPos - cameraPosition);
          vec3 kerbNw = normalize(vWorldNorm);
          float upFace = smoothstep(0.25, 0.80, kerbNw.y);
          float ndv = clamp(dot(kerbNw, -viewDirW), 0.0, 1.0);
          float graze = pow(1.0 - ndv, 2.2);
          float kReflW = clamp(upFace * kWetCov * (0.50 + 0.42 * smoothstep(0.04, 0.75, kWet)) * (0.60 + 0.40 * graze), 0.0, 0.88);
          float kGain = mix(1.04, 1.28, uPool);
          float mirValid = 0.0;
          vec3 mirCol = vec3(0.0);
          if (uMirrorOn > 0.005) {
            mirCol = samplePlanarMirror(tMirror, uMirrorMat, uMirrorPlane, uMirrorFar, uMirrorTexel, vWorldPos, viewDirW, vec2(0.0), roughnessFactor, kWet * 0.4, 0.0, uMirrorMips, uMirrorSoft, mirValid);
          }
          float mirBlend = uMirrorOn * mirValid;
          if (uFallbackOn > 0.5) {
            vec3 reflW = reflect(viewDirW, kerbNw);
            reflW.y = max(reflW.y, 0.02 + 0.04 * (1.0 - ndv));
            reflW = normalize(reflW);
            vec3 fallbackCol = sampleWetEnvFallback(reflW, roughnessFactor, uProbeInv, uSkyHoriz, uSkyZenith, uPool) * kGain;
            vec3 lightStreaks = evalWetLightStreaks(vWorldPos, -viewDirW, kerbNw, roughnessFactor, kWet * 0.4, uWetLampCount, uWetLampPos, uWetLampCol);
            vec3 combinedRefl = mix(fallbackCol, mirCol * kGain, mirBlend) + lightStreaks * mix(1.0, 0.35, mirBlend);
            radiance = mix(radiance, combinedRefl, kReflW);
          } else {
            radiance = mix(radiance, mirCol * kGain, kReflW * mirBlend);
          }
        }
        #endif
      `);
  };
  mat.needsUpdate = true;
}

export async function createRoadLook({ renderer, scene, track, quality = 'high', sky = null, camera = null, world = null } = {}) {
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  const anisoFor = q => Math.min(maxAniso, q === 'high' ? 16 : q === 'med' ? 8 : 4);
  let curQuality = ['low', 'med', 'high'].includes(quality) ? quality : 'high';
  const aniso = anisoFor(curQuality);
  const baseNight = !!(track && track.env && track.env.isNight);
  const night = baseNight || !!(sky && ((typeof sky.nightFactor === 'number' && sky.nightFactor > 0.5) || sky.preset === 'night'));

  const loader = renderer;
  const owned = [];
  const own = t => { if (t) owned.push(t); return t; };

  const [
    asphaltAlbedo, asphaltNormal, asphaltRough,
    asphaltAltAlbedo,
    macro, puddle, rubber, cracks,
    concreteAlbedo, concreteNormal, concreteRough,
    kerbDetail, kerbNormal, kerbRough,
    paintAlbedo, paintNormal, paintRough,
    gravelAlbedo, grassAlbedo,
  ] = await Promise.all([
    loadTex(loader, 'asphalt_albedo.jpg', { srgb: true, aniso }),
    loadTex(loader, 'asphalt_normal.png', { srgb: false, aniso }),
    loadTex(loader, 'asphalt_roughness.png', { srgb: false, aniso }),
    loadTex(loader, 'asphalt_alt_albedo.jpg', { srgb: true, aniso }),
    loadTex(loader, 'macro_variation.png', { srgb: false, aniso: Math.min(aniso, 4) }),
    loadTex(loader, 'puddle_mask.png', { srgb: false, aniso: Math.min(aniso, 4) }),
    loadTex(loader, 'rubber_marks.png', { srgb: false, aniso: Math.min(aniso, 8) }),
    loadTex(loader, 'cracks_seams.png', { srgb: false, aniso: Math.min(aniso, 8) }),
    loadTex(loader, 'concrete_albedo.jpg', { srgb: true, aniso }),
    loadTex(loader, 'concrete_normal.png', { srgb: false, aniso }),
    loadTex(loader, 'concrete_roughness.png', { srgb: false, aniso }),
    loadTex(loader, 'kerb_detail_mask.png', { srgb: false, aniso: 1 }),
    loadTex(loader, 'kerb_normal.png', { srgb: false, aniso }),
    loadTex(loader, 'kerb_roughness.png', { srgb: false, aniso }),
    loadTex(loader, 'paint_albedo.jpg', { srgb: true, aniso }),
    loadTex(loader, 'paint_normal.png', { srgb: false, aniso }),
    loadTex(loader, 'paint_roughness.png', { srgb: false, aniso }),
    loadTex(loader, 'gravel_albedo.jpg', { srgb: true, aniso }),
    loadTex(loader, 'grass_albedo.jpg', { srgb: true, aniso }),
  ]);

  for (const t of [
    asphaltAlbedo, asphaltNormal, asphaltRough, asphaltAltAlbedo,
    macro, puddle, rubber, cracks,
    concreteAlbedo, concreteNormal, concreteRough,
    kerbDetail, kerbNormal, kerbRough,
    paintAlbedo, paintNormal, paintRough,
    gravelAlbedo, grassAlbedo,
  ]) own(t);

  const fallbackLine = own(makeFallbackTex(0, 0, 0, 255));
  const fallbackBlack = own(makeFallbackTex(0, 0, 0, 255));
  const fallbackWhite = own(makeFallbackTex(255, 255, 255, 255));

  const texSet = {
    asphaltAlbedo, asphaltNormal, asphaltRough, asphaltAltAlbedo,
    macro, puddle, rubber, cracks,
    concreteAlbedo, concreteNormal, concreteRough,
    kerbDetail, kerbNormal, kerbRough,
    paintAlbedo, paintNormal, paintRough,
    gravelAlbedo, grassAlbedo,
    fallbackLine, fallbackBlack, fallbackWhite,
  };

  const mirror = createPlanarMirror({ renderer, track, quality: curQuality });
  const rainCover = createRainCover({ renderer, scene, track, quality: curQuality });
  const coverUniforms = rainCover ? rainCover.uniforms : null;

  // Read optional diagnostic query flags (never active unless explicitly requested)
  const urlParams = typeof location !== 'undefined' && location.search ? new URLSearchParams(location.search) : null;
  let fallbackEnabled = !(urlParams && urlParams.get('roadFallback') === '0');
  let forceMirrorOff = !!(urlParams && urlParams.get('roadMirrorOff') === '1');
  let mirrorSoftFilter = !(urlParams && urlParams.get('roadMirrorSoft') === '0');

  const MAX_WET_LAMPS = 8;
  const wetLampPosArr = Array.from({ length: MAX_WET_LAMPS }, () => new THREE.Vector4(0, 15, 0, 0.0003));
  const wetLampColArr = Array.from({ length: MAX_WET_LAMPS }, () => new THREE.Vector3(0, 0, 0));
  const initMirW = (typeof mirror.width === 'number' && mirror.width > 0) ? mirror.width : 320;
  const initMirH = (typeof mirror.height === 'number' && mirror.height > 0) ? mirror.height : 180;
  const nightZenithCol = new THREE.Color(0x050812);
  const wetShared = {
    uMirrorFar: { value: (typeof mirror.far === 'number' && mirror.far > 0) ? mirror.far : ((mirror.stats && mirror.stats().far) || 280) },
    uMirrorMips: { value: (typeof mirror.mips === 'boolean' ? mirror.mips : !!(mirror.stats && mirror.stats().mips)) ? 1.0 : 0.0 },
    uMirrorTexel: { value: new THREE.Vector2(1 / initMirW, 1 / initMirH) },
    uMirrorSoft: { value: mirrorSoftFilter ? 1.0 : 0.0 },
    uProbeInv: { value: night ? (1.0 / 0.52) : (1.0 / 0.85) },
    uFallbackOn: { value: fallbackEnabled ? 1.0 : 0.0 },
    uSkyHoriz: { value: new THREE.Color(night ? 0x0a0d16 : 0x7b8892) },
    uSkyZenith: { value: new THREE.Color(night ? 0x050812 : 0x52616e) },
    uWetLampCount: { value: 0 },
    uWetLampPos: { value: wetLampPosArr },
    uWetLampCol: { value: wetLampColArr },
  };

  const mats = track && track.materials ? track.materials : {};

  const scn = track && track.scenery ? track.scenery : null;
  const arid = !!(scn && (scn.ground === 'sand' || scn.setting === 'desert' || scn.id === 'yas-marina'));
  if (mats.ground) {
    upgradeGroundMaterial(mats.ground, texSet, { night, quality: curQuality, coverUniforms, arid, wetShared, scn, path: track ? track.path : null });
  }

  let kerbMap = null;
  if (mats.kerb) {
    const kerbCols = (track && track.scenery && track.scenery.kerb) || ['#c81e1e', '#f2f2f2'];
    const nBlocks = Array.isArray(kerbCols) && kerbCols.length ? kerbCols.length : 2;
    kerbMap = own(buildKerbAlbedoTex(kerbCols, kerbDetail.image, concreteAlbedo.image, aniso));
    kerbNormal.repeat.set(1, nBlocks / 2);
    kerbRough.repeat.set(1, nBlocks / 2);
    mats.kerb.map = kerbMap;
    mats.kerb.normalMap = kerbNormal;
    mats.kerb.normalScale = new THREE.Vector2(1.15, 1.15);
    mats.kerb.roughnessMap = kerbRough;
    mats.kerb.roughness = 0.85;
    mats.kerb.envMapIntensity = night ? 0.68 : 0.78;
    upgradeKerbWetShader(mats.kerb, texSet, { night, coverUniforms, wetShared });
  }

  if (mats.paint) {
    upgradePaintMaterial(mats.paint, texSet, { night, coverUniforms, wetShared });
  }

  if (mats.concrete) {
    mats.concrete.normalMap = concreteNormal;
    mats.concrete.normalScale = new THREE.Vector2(0.8, 0.8);
    mats.concrete.roughnessMap = concreteRough;
    mats.concrete.roughness = 0.90;
    mats.concrete.envMapIntensity = night ? 0.5 : 0.6;
    mats.concrete.needsUpdate = true;
  }

  const anisoTexs = [
    asphaltAlbedo, asphaltNormal, asphaltRough, asphaltAltAlbedo,
    concreteAlbedo, concreteNormal, concreteRough,
    kerbMap, kerbNormal, kerbRough,
    paintAlbedo, paintNormal, paintRough,
    gravelAlbedo, grassAlbedo,
  ].filter(Boolean);

  // Lazy floodlight world-position cache (reads floodGlow once mounted by track/props, or propLayout fallback)
  let floodPositions = null;
  let floodSourceChecked = 0;
  // Retain the first excluded light as a moving, continuous blend boundary.
  const bestScores = new Float64Array(7);
  const bestIndices = new Int32Array(7);
  const carScores = new Float64Array(5);
  const carIndices = new Int32Array(5);
  const ramp = THREE.MathUtils.smoothstep;

  function ensureFloodPositions() {
    if (floodPositions && floodPositions.length) return floodPositions;
    if (track && track.group) {
      const pts = track.group.getObjectByName('floodGlow');
      if (pts && pts.geometry && pts.geometry.attributes && pts.geometry.attributes.position) {
        const arr = pts.geometry.attributes.position.array;
        if (arr && arr.length >= 3) {
          floodPositions = arr;
          return floodPositions;
        }
      }
    }
    // Wait up to a few frames for props.js to mount synthetic floodGlow, then fall back to propLayout.structures.floodlights
    if (floodSourceChecked++ < 4) return null;
    const list = track && track.scenery && track.scenery.propLayout && track.scenery.propLayout.structures && track.scenery.propLayout.structures.floodlights;
    if (Array.isArray(list) && list.length) {
      const flat = new Float32Array(list.length * 3);
      for (let i = 0; i < list.length; i++) {
        const p = list[i] && list[i].lampPos;
        if (p) { flat[i * 3] = p[0]; flat[i * 3 + 1] = p[1]; flat[i * 3 + 2] = p[2]; }
      }
      floodPositions = flat;
      return floodPositions;
    }
    return null;
  }

  // Populate up to 8 reflection light sources (nearest visible-ahead floodlight masts + nearby car rear rain lights)
  function gatherWetLights(cam, nightNow, floodStrength, maxWet, time) {
    if (!fallbackEnabled || !cam || maxWet <= 0.015) {
      wetShared.uWetLampCount.value = 0;
      return;
    }
    const ce = cam.matrixWorld.elements;
    const cx = ce[12], cy = ce[13], cz = ce[14];
    let fx = -ce[8], fz = -ce[10];
    const fl = Math.hypot(fx, fz);
    if (fl > 1e-4) { fx /= fl; fz /= fl; } else { fx = 0; fz = -1; }

    let count = 0;
    const maxFlood = floodStrength > 0.05 ? 6 : 0;
    const fp = maxFlood > 0 ? ensureFloodPositions() : null;
    if (fp && fp.length >= 3 && maxFlood > 0) {
      const focusX = cx + fx * 55;
      const focusZ = cz + fz * 55;
      for (let k = 0; k <= maxFlood; k++) { bestScores[k] = 1e14; bestIndices[k] = -1; }
      const n = fp.length;
      for (let i = 0; i < n; i += 3) {
        const lx = fp[i], lz = fp[i + 2];
        const dx = lx - cx, dz = lz - cz;
        const along = dx * fx + dz * fz;
        if (along < -14 || along > 260) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 > 265 * 265) continue;
        const fxDx = lx - focusX, fxDz = lz - focusZ;
        const score = fxDx * fxDx + fxDz * fxDz + 50000 * ramp(4-along,0,18);
        if (score >= bestScores[maxFlood]) continue;
        for (let k = 0; k <= maxFlood; k++) {
          if (score < bestScores[k]) {
            for (let m = maxFlood; m > k; m--) {
              bestScores[m] = bestScores[m - 1];
              bestIndices[m] = bestIndices[m - 1];
            }
            bestScores[k] = score;
            bestIndices[k] = i;
            break;
          }
        }
      }
      const baseGain = (0.36 + 0.54 * nightNow) * floodStrength * ramp(floodStrength,.05,.2);
      const cutoff = Math.min(198,Math.sqrt(bestScores[maxFlood]));
      for (let k = 0; k < maxFlood; k++) {
        const idx = bestIndices[k];
        if (idx < 0) break;
        const gain = baseGain * ramp(cutoff-Math.sqrt(bestScores[k]),0,17);
        wetLampPosArr[count].set(fp[idx], fp[idx + 1], fp[idx + 2], 0.00095);
        wetLampColArr[count].set(0.97 * gain, 0.99 * gain, 1.05 * gain);
        count++;
      }
    }

    // Add nearest active car rear rain lights (2 at night alongside floodlights, up to 4 in daytime rain)
    const cars = world && world.cars;
    const carSlots = Math.min(4, MAX_WET_LAMPS - maxFlood);
    if (cars && cars.length && carSlots > 0 && maxWet > 0.22) {
      for (let k = 0; k <= carSlots; k++) { carScores[k] = 125 * 125; carIndices[k] = -1; }
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c || c.status === 'OUT' || !Number.isFinite(c.x)) continue;
        const h = c.h || 0;
        const rx = c.x - Math.sin(h) * 2.65;
        const rz = c.z - Math.cos(h) * 2.65;
        const dx = rx - cx, dz = rz - cz;
        const along = dx * fx + dz * fz;
        // along > 0.4 automatically includes player rear rain light in chase cam and skips it behind cockpit cam
        if (along < 0.4 || along > 125) continue;
        const d2 = dx * dx + dz * dz + 15625 * ramp(3-along,0,2.6);
        if (d2 >= carScores[carSlots]) continue;
        for (let k = 0; k <= carSlots; k++) {
          if (d2 < carScores[k]) {
            for (let m = carSlots; m > k; m--) {
              carScores[m] = carScores[m - 1];
              carIndices[m] = carIndices[m - 1];
            }
            carScores[k] = d2;
            carIndices[k] = i;
            break;
          }
        }
      }
      const wetFade = clamp((maxWet - 0.22) / 0.30, 0, 1);
      const baseRed = (1.45 + 1.45 * nightNow) * wetFade;
      for (let k = 0; k < carSlots; k++) {
        const ci = carIndices[k];
        if (ci < 0 || count >= MAX_WET_LAMPS) break;
        const c = cars[ci];
        const h = c.h || 0;
        const rx = c.x - Math.sin(h) * 2.65;
        const ry = (c.y || 0) + 0.36;
        const rz = c.z - Math.cos(h) * 2.65;
        const pulse = 0.55 + 0.45 * (Math.sin(time * 25.0 + ci * 1.7) > 0 ? 1.0 : 0.30);
        const rGain = baseRed * pulse * ramp(Math.sqrt(carScores[carSlots])-Math.sqrt(carScores[k]),0,5);
        wetLampPosArr[count].set(rx, ry, rz, 0.055);
        wetLampColArr[count].set(rGain, 0.065 * rGain, 0.045 * rGain);
        count++;
      }
    }

    wetShared.uWetLampCount.value = count;
  }

  let lastWet = 0, lastRain = 0, lastLine = 0, lastNight = night ? 1 : 0, mirrorLive = false;
  const isWetActive = () => Math.max(lastWet, lastLine, lastRain * 0.5) > 0.015;

  function syncMirrorUniforms(active) {
    const mirActive = !forceMirrorOff && active && mirror.ready;
    const mirTex = mirActive ? mirror.texture : fallbackBlack;
    const mirOn = mirActive ? 1.0 : 0.0;
    mirrorLive = mirOn > 0.5;
    const stFar = typeof mirror.far === 'number' && mirror.far > 0
      ? mirror.far
      : ((mirror.stats && mirror.stats().far) || 280);
    const stMips = (typeof mirror.mips === 'boolean' ? mirror.mips : !!(mirror.stats && mirror.stats().mips)) ? 1.0 : 0.0;
    const stW = (typeof mirror.width === 'number' && mirror.width > 0)
      ? mirror.width
      : ((mirror.stats && mirror.stats().size && mirror.stats().size[0]) || 320);
    const stH = (typeof mirror.height === 'number' && mirror.height > 0)
      ? mirror.height
      : ((mirror.stats && mirror.stats().size && mirror.stats().size[1]) || 180);
    wetShared.uMirrorFar.value = stFar;
    wetShared.uMirrorMips.value = stMips;
    wetShared.uMirrorTexel.value.set(1 / stW, 1 / stH);
    wetShared.uMirrorSoft.value = mirrorSoftFilter ? 1.0 : 0.0;
    wetShared.uFallbackOn.value = fallbackEnabled ? 1.0 : 0.0;

    if (mats.ground && mats.ground.userData.uniforms) {
      const u = mats.ground.userData.uniforms;
      u.tMirror.value = mirTex;
      u.uMirrorOn.value = mirOn;
      u.uMirrorMat.value.copy(mirror.matrix);
      u.uMirrorPlane.value.copy(mirror.plane);
    }
    if (mats.paint && mats.paint.userData.paintUniforms) {
      const pu = mats.paint.userData.paintUniforms;
      pu.tMirror.value = mirTex;
      pu.uMirrorOn.value = mirOn;
      pu.uMirrorMat.value.copy(mirror.matrix);
      pu.uMirrorPlane.value.copy(mirror.plane);
    }
    if (mats.kerb && mats.kerb.userData.kerbUniforms) {
      const ku = mats.kerb.userData.kerbUniforms;
      ku.tMirror.value = mirTex;
      ku.uMirrorOn.value = mirOn;
      ku.uMirrorMat.value.copy(mirror.matrix);
      ku.uMirrorPlane.value.copy(mirror.plane);
    }
  }

  function setQuality(q) {
    if (!['low', 'med', 'high'].includes(q) || q === curQuality) return;
    curQuality = q;
    const a = anisoFor(q);
    for (const t of anisoTexs) { t.anisotropy = a; t.needsUpdate = true; }
    mirror.setQuality(q);
    if (rainCover) rainCover.setQuality(q);
    if (mats.ground && mats.ground.userData.uniforms) {
      const u = mats.ground.userData.uniforms;
      u.uDetailScale.value = q === 'low' ? 0.65 : q === 'med' ? 0.9 : 1.0;
      u.uRippleTier.value = q === 'low' ? 0.0 : q === 'med' ? 1.0 : 2.0;
      u.uMirrorBlur.value = q === 'high' ? 1.0 : 0.0;
      if (u.uGroundCfg) u.uGroundCfg.value.x = q === 'low' ? 0.0 : q === 'med' ? 0.7 : 1.0;
    }
    syncMirrorUniforms(isWetActive());
  }

  function setMirrorBudget(level) {
    if (mirror && typeof mirror.setBudget === 'function') mirror.setBudget(level);
    syncMirrorUniforms(isWetActive());
  }

  function setForceMirrorOff(off) {
    forceMirrorOff = !!off;
    syncMirrorUniforms(isWetActive());
  }

  function setFallbackEnabled(on) {
    fallbackEnabled = !!on;
    wetShared.uFallbackOn.value = fallbackEnabled ? 1.0 : 0.0;
  }

  function setMirrorSoftFilter(on) {
    mirrorSoftFilter = !!on;
    wetShared.uMirrorSoft.value = mirrorSoftFilter ? 1.0 : 0.0;
  }

  function update(dt, state = {}) {
    const wet = clamp(state.wet || 0, 0, 1);
    const rain = clamp(state.rain || 0, 0, 1);
    const line = clamp(state.line == null ? wet : state.line, 0, 1);
    const time = state.time || 0;
    const skyNight = sky && typeof sky.nightFactor === 'number' ? sky.nightFactor : (sky && sky.preset === 'night' ? 1 : 0);
    const nightNow = clamp(state.night != null ? state.night : Math.max(baseNight ? 1 : 0, skyNight), 0, 1);
    const duskEnv = (sky && sky.preset === 'dusk') || (track && track.env && track.env.time === 'dusk') ? 0.65 : 0;
    const floodStrength = Math.max(nightNow, duskEnv);
    lastWet = wet; lastRain = rain; lastLine = line; lastNight = nightNow;

    const maxWet = Math.max(wet, line, rain * 0.5);
    const probeScale = sky && sky.ambient && typeof sky.ambient.envIntensity === 'number'
      ? Math.max(0.25, sky.ambient.envIntensity)
      : (nightNow > 0.5 ? 0.52 : 0.85);
    wetShared.uProbeInv.value = 1.0 / probeScale;
    wetShared.uFallbackOn.value = fallbackEnabled ? 1.0 : 0.0;
    if (sky && sky.fog && sky.fog.color) wetShared.uSkyHoriz.value.copy(sky.fog.color);
    if (sky && sky.ambient && sky.ambient.skyColor) {
      wetShared.uSkyZenith.value.copy(sky.ambient.skyColor);
      if (nightNow > 0.01) wetShared.uSkyZenith.value.lerp(nightZenithCol, nightNow * 0.88);
    }

    const activeCam = state.camera || camera;
    gatherWetLights(activeCam, nightNow, floodStrength, maxWet, time);

    if (mats.ground && mats.ground.userData.uniforms) {
      const u = mats.ground.userData.uniforms;
      u.uPool.value = nightNow;
      u.uWet.value = wet;
      u.uLineWet.value = line;
      u.uRain.value = rain;
      u.uTime.value = time;
      mats.ground.envMapIntensity = (0.74 - 0.04 * nightNow) + (0.72 + 0.36 * nightNow) * maxWet;
    }
    if (mats.kerb) {
      const k = Math.max(wet * 0.9, line);
      mats.kerb.roughness = 0.86 - 0.68 * k;
      mats.kerb.envMapIntensity = (0.78 - 0.10 * nightNow) + (0.68 + 0.24 * nightNow) * k;
      mats.kerb.color.setScalar(1.0 - 0.24 * k);
      if (mats.kerb.userData.kerbUniforms) {
        mats.kerb.userData.kerbUniforms.uPool.value = nightNow;
        mats.kerb.userData.kerbUniforms.uWet.value = k;
      }
    }
    if (mats.paint) {
      const p = Math.max(wet, line);
      if (mats.paint.userData.paintUniforms) {
        mats.paint.userData.paintUniforms.uPool.value = nightNow;
        mats.paint.userData.paintUniforms.uWet.value = p;
      }
      mats.paint.envMapIntensity = (0.78 - 0.10 * nightNow) + (0.72 + 0.26 * nightNow) * p;
    }
    if (mats.concrete) {
      mats.concrete.envMapIntensity = 0.60 - 0.12 * nightNow;
    }
    if (maxWet <= 0.015) {
      syncMirrorUniforms(false);
    }
  }

  function disableMirror() {
    syncMirrorUniforms(false);
  }

  function renderMirror(rend, sc, cam, opts = null) {
    const maxWet = Math.max(lastWet, lastLine, lastRain * 0.5);
    if (rainCover && maxWet > 0.01) {
      rainCover.render(rend || renderer, sc || scene, cam || camera);
    }
    if (!mirror.enabled || maxWet <= 0.015 || forceMirrorOff) {
      syncMirrorUniforms(false);
      return;
    }
    const extBefore = opts && typeof opts.beforeRender === 'function' ? opts.beforeRender : null;
    const extAfter = opts && typeof opts.afterRender === 'function' ? opts.afterRender : null;
    const ok = mirror.render(rend || renderer, sc || scene, cam || camera, {
      frameIndex: opts && opts.frameIndex != null ? opts.frameIndex : null,
      // Prevent WebGL2 framebuffer/texture feedback loop during mirror pass
      beforeRender(mirCam) {
        syncMirrorUniforms(false);
        if (extBefore) extBefore(mirCam);
      },
      afterRender(mirCam) {
        if (extAfter) extAfter(mirCam);
        syncMirrorUniforms(true);
      },
    });
    syncMirrorUniforms(ok);
  }

  // On-demand GPU diagnostic helper (lazily allocated only if called by verification tools; zero gameplay cost).
  // Measures the exact fraction of visible open-sky wet asphalt pixels with reflection weight > 0.1.
  let dbgRT = null;
  let dbgBuf = null;
  let dbgMaskMat = null;
  let dbgGroundMeshes = null;
  function measureReflectionCoverage(rend = renderer, sc = scene, cam = camera) {
    if (!rend || !sc || !cam || !mats.ground || !mats.ground.userData.uniforms) return null;
    const W = 320, H = 180;
    if (!dbgRT) {
      dbgRT = new THREE.WebGLRenderTarget(W, H, {
        type: THREE.UnsignedByteType,
        format: THREE.RGBAFormat,
        depthBuffer: true,
        stencilBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });
      dbgBuf = new Uint8Array(W * H * 4);
      dbgMaskMat = new THREE.ShaderMaterial({
        vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'void main(){ gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0); }',
        depthTest: true,
        depthWrite: true,
        transparent: false,
      });
    }
    if (!dbgGroundMeshes) {
      dbgGroundMeshes = [];
      const root = (track && track.group) || sc;
      root.traverse(o => {
        if (o.isMesh && o.material === mats.ground) dbgGroundMeshes.push(o);
      });
    }
    const u = mats.ground.userData.uniforms;
    const gl = rend.getContext();
    const prevTarget = rend.getRenderTarget();
    const prevAutoClear = rend.autoClear;
    const prevTone = rend.toneMapping;
    const prevShadow = rend.shadowMap.enabled;
    const prevXr = rend.xr.enabled;
    const prevClearCol = new THREE.Color();
    rend.getClearColor(prevClearCol);
    const prevClearAlpha = rend.getClearAlpha();
    const prevCamMask = cam.layers.mask;
    const prevNear = cam.near;
    const prevFar = cam.far;
    const prevOverride = sc.overrideMaterial;
    const prevDepthFunc = mats.ground.depthFunc;
    const prevDepthWrite = mats.ground.depthWrite;
    const prevDbg = u.uReflDebug.value;
    const prevNearHidden = [];

    try {
      rend.setRenderTarget(dbgRT);
      rend.autoClear = false;
      rend.toneMapping = THREE.NoToneMapping;
      rend.shadowMap.enabled = false;
      rend.xr.enabled = false;
      rend.setClearColor(0x000000, 0);
      rend.clear(true, true, false);

      // Pass 1: World depth pre-pass (cars, barriers, hills, trees, ground)
      cam.near = 0.5;
      cam.far = 9000;
      cam.updateProjectionMatrix();
      cam.layers.set(0);
      gl.colorMask(false, false, false, false);
      rend.render(sc, cam);
      gl.colorMask(true, true, true, true);
      // Depth-only casters can change the renderer's colour write mask inside
      // pass 1. Retain depth, but never count stray scene colour as wet pixels.
      rend.state.buffers.color.setMask(true);
      rend.clear(true, false, false);

      // Pass 2: Evaluate ground shader debug channels ONLY on depth-visible open-sky wet asphalt
      for (let i = 0; i < dbgGroundMeshes.length; i++) dbgGroundMeshes[i].layers.enable(30);
      u.uReflDebug.value = 1.0;
      mats.ground.depthFunc = THREE.LessEqualDepth;
      mats.ground.depthWrite = false;
      cam.layers.set(30);
      rend.render(sc, cam);

      // Pass 3: Mask out opaque L_NEAR layer (cockpit halo/wheel/tub/nose) so only truly visible pixels count
      const nearLayer = new THREE.Layers();
      nearLayer.set(1);
      let hasNear = false;
      sc.traverse(o => {
        if (!o.isMesh || !o.visible || !o.layers.test(nearLayer)) return;
        const m = o.material;
        const isTrans = Array.isArray(m) ? m.some(x => x && x.transparent) : !!(m && m.transparent);
        if (isTrans) {
          prevNearHidden.push(o);
          o.visible = false;
        } else {
          hasNear = true;
        }
      });
      if (hasNear) {
        rend.clearDepth();
        cam.near = 0.03;
        cam.far = 60;
        cam.updateProjectionMatrix();
        sc.overrideMaterial = dbgMaskMat;
        cam.layers.set(1);
        rend.render(sc, cam);
      }

      rend.readRenderTargetPixels(dbgRT, 0, 0, W, H, dbgBuf);
    } finally {
      for (let i = 0; i < prevNearHidden.length; i++) prevNearHidden[i].visible = true;
      for (let i = 0; i < dbgGroundMeshes.length; i++) dbgGroundMeshes[i].layers.disable(30);
      sc.overrideMaterial = prevOverride;
      u.uReflDebug.value = prevDbg;
      mats.ground.depthFunc = prevDepthFunc;
      mats.ground.depthWrite = prevDepthWrite;
      cam.layers.mask = prevCamMask;
      cam.near = prevNear;
      cam.far = prevFar;
      cam.updateProjectionMatrix();
      gl.colorMask(true, true, true, true);
      rend.setClearColor(prevClearCol, prevClearAlpha);
      rend.toneMapping = prevTone;
      rend.shadowMap.enabled = prevShadow;
      rend.xr.enabled = prevXr;
      rend.autoClear = prevAutoClear;
      rend.setRenderTarget(prevTarget);
    }

    let wetPixels = 0;
    let totalAbove01 = 0;
    let planarAbove01 = 0;
    let fresnelAbove01 = 0;
    let minRefl = 1.0;
    let sumRefl = 0;
    let sumPlanar = 0;
    let sumFresnel = 0;
    for (let i = 0; i < dbgBuf.length; i += 4) {
      if (dbgBuf[i + 3] < 200) continue;
      wetPixels++;
      const rw = dbgBuf[i] / 255;
      const mb = dbgBuf[i + 1] / 255;
      const fr = dbgBuf[i + 2] / 255;
      if (rw > 0.1) totalAbove01++;
      if (mb > 0.1) planarAbove01++;
      if (fr > 0.1) fresnelAbove01++;
      if (rw < minRefl) minRefl = rw;
      sumRefl += rw;
      sumPlanar += mb;
      sumFresnel += fr;
    }
    return {
      wetPixels,
      fracAbove01: wetPixels ? +(totalAbove01 / wetPixels).toFixed(4) : 1.0,
      fracPlanarAbove01: wetPixels ? +(planarAbove01 / wetPixels).toFixed(4) : 0.0,
      fracFresnelAbove01: wetPixels ? +(fresnelAbove01 / wetPixels).toFixed(4) : 0.0,
      minReflWeight: wetPixels ? +minRefl.toFixed(4) : 0,
      meanReflWeight: wetPixels ? +(sumRefl / wetPixels).toFixed(4) : 0,
      meanPlanarBlend: wetPixels ? +(sumPlanar / wetPixels).toFixed(4) : 0,
      meanFresnel: wetPixels ? +(sumFresnel / wetPixels).toFixed(4) : 0,
      mirrorOn: mirrorLive,
      mirrorFar: wetShared.uMirrorFar.value,
      fallbackOn: fallbackEnabled,
      lampCount: wetShared.uWetLampCount.value,
      wet: +lastWet.toFixed(2),
      rain: +lastRain.toFixed(2),
      night: +lastNight.toFixed(2),
    };
  }

  function dispose() {
    mirror.dispose();
    if (rainCover) rainCover.dispose();
    if (dbgRT) { dbgRT.dispose(); dbgRT = null; }
    if (dbgMaskMat) { dbgMaskMat.dispose(); dbgMaskMat = null; }
    for (const t of owned) t.dispose();
    owned.length = 0;
  }

  return {
    update,
    renderMirror,
    disableMirror,
    setMirrorBudget,
    setForceMirrorOff,
    setFallbackEnabled,
    setMirrorSoftFilter,
    measureReflectionCoverage,
    mirrorFrames(maxCount) {
      return {
        redrawCount: mirror.redrawCount || 0,
        lastFrame: mirror.lastRedrawFrame != null ? mirror.lastRedrawFrame : -1,
        active: !!(mirrorLive && mirror.hasRendered),
        frames: mirror.getRedrawFrames ? mirror.getRedrawFrames(maxCount) : [],
      };
    },
    setQuality,
    dispose,
    stats() {
      return {
        quality: curQuality,
        aniso: anisoFor(curQuality),
        wet: Math.round(lastWet * 100) / 100,
        rain: Math.round(lastRain * 100) / 100,
        line: Math.round(lastLine * 100) / 100,
        fallbackOn: fallbackEnabled,
        mirrorSoftFilter,
        forceMirrorOff,
        lampCount: wetShared.uWetLampCount.value,
        mirrorFar: wetShared.uMirrorFar.value,
        mirror: mirror.stats(),
        rainCover: rainCover ? rainCover.stats() : null,
      };
    },
  };
}
