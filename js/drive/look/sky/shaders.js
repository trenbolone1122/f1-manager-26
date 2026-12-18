// WebGL2 / GLSL ES 3.00 shaders for the procedural sky:
//   1. SKY_VIEW    - 192x192 two-half atmospheric scattering LUT (Rayleigh + multi-scatter, Mie)
//   2. CLOUD_MARCH - volumetric cumulus raymarcher into an octahedral upper-hemisphere map
//   3. SKY_DOME    - infinite-distance scene sky dome (atmosphere, solar aureole & disc, stars,
//                    phased moon, curved-Earth cirrus, dual-map drifted cumulus, internal lightning,
//                    exponential horizon haze, rain curtains, ground bounce, triangular dither)
//   4. SKY_PROBE   - reflection-probe cubemap renderer (same sky without raw sun disc or stars,
//                    plausible circuit ground bounce & night floodlight banks, scaled by uProbeScale)
import { ATMOSPHERE, HAZE_LOBE } from './atmosphere.js';

const f = (n) => (Number.isInteger(n) ? `${n}.0` : `${n}`);
const v3 = (a) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;
const A = ATMOSPHERE;
const H_ATM_VAL = Math.sqrt(A.topRadius * A.topRadius - A.groundRadius * A.groundRadius);
const SUN_COS_VAL = Math.cos(A.sunAngularRadius);
const MOON_COS_VAL = Math.cos(A.moonAngularRadius);
const MOON_SIN_VAL = Math.sin(A.moonAngularRadius);

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const SKY_DOME_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = position;
  mat4 viewNoTrans = viewMatrix;
  viewNoTrans[3] = vec4(0.0, 0.0, 0.0, 1.0);
  vec4 clip = projectionMatrix * viewNoTrans * vec4(position, 1.0);
  gl_Position = vec4(clip.xy, clip.w * 0.999999, clip.w);
}
`;

export const SKY_PROBE_VERT = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Shared atmosphere geometry, sky-view LUT mapping, phase functions, low-sun colour grading,
// and upper-hemisphere octahedral projection.
const SKY_COMMON_GLSL = /* glsl */ `
const float PI = 3.14159265359;
const float RG = ${f(A.groundRadius)};
const float RT = ${f(A.topRadius)};
const float H_ATM = ${f(H_ATM_VAL)};
const vec3 BETA_R = ${v3(A.rayleigh)};
const float BETA_MS = ${f(A.mieScattering)};
const float BETA_ME = ${f(A.mieScattering + A.mieAbsorption)};
const vec3 BETA_O = ${v3(A.ozone)};
const float HR = ${f(A.rayleighScaleHeight)};
const float HM = ${f(A.mieScaleHeight)};
const float OZONE_C = ${f(A.ozoneCentre)};
const float OZONE_W = ${f(A.ozoneHalfWidth)};
const float MIE_G = ${f(A.mieG)};
const float SKY_VIEW_SPLIT = 0.08;

float skyLuma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float rayleighPhase(float c) {
  return (3.0 / (16.0 * PI)) * (1.0 + c * c);
}

float miePhase(float c) {
  float g2 = MIE_G * MIE_G;
  return (3.0 / (8.0 * PI)) * (1.0 - g2) * (1.0 + c * c) /
         ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * MIE_G * c, 1e-4), 1.5));
}

float hazePhase(float c) {
  return ${f(HAZE_LOBE.scale)} / pow(max(${f(HAZE_LOBE.offset)} - ${f(HAZE_LOBE.slope)} * c, 1e-4), 1.5);
}

float distToTop(float r, float mu) {
  float d = r * r * (mu * mu - 1.0) + RT * RT;
  return max(0.0, -r * mu + sqrt(max(d, 0.0)));
}

float planetShadow(float r, float mu) {
  float hc = -sqrt(max(0.0, 1.0 - (RG * RG) / (r * r)));
  return smoothstep(hc - 0.006, hc + 0.006, mu);
}

vec2 transUv(float r, float mu) {
  float rho = sqrt(max(0.0, r * r - RG * RG));
  float d = distToTop(r, mu);
  float dMin = RT - r;
  float dMax = rho + H_ATM;
  return vec2(clamp((d - dMin) / max(dMax - dMin, 1e-6), 0.0, 1.0), clamp(rho / H_ATM, 0.0, 1.0));
}

vec2 msUv(float h, float mu) {
  return vec2(mu * 0.5 + 0.5, sqrt(clamp(h / (RT - RG), 0.0, 1.0)));
}

vec3 transTo(sampler2D lut, float r, float mu) {
  return texture(lut, transUv(r, mu)).rgb * planetShadow(r, mu);
}

vec2 skyViewUv(vec3 dir, vec3 sunDir) {
  float el = asin(clamp(dir.y, -1.0, 1.0));
  vec2 sH = sunDir.xz;
  float sLen = length(sH);
  sH = sLen > 1e-4 ? sH / sLen : vec2(1.0, 0.0);
  float az = atan(dir.x * sH.y - dir.z * sH.x, dir.x * sH.x + dir.z * sH.y);
  float v = el >= 0.0
    ? SKY_VIEW_SPLIT + (1.0 - SKY_VIEW_SPLIT) * sqrt(el / (0.5 * PI))
    : SKY_VIEW_SPLIT * (1.0 - sqrt(min(-el, 0.5 * PI) / (0.5 * PI)));
  return vec2(az / (2.0 * PI) + 0.5, clamp(v, 0.0, 1.0));
}

void sampleSkyView(sampler2D lut, vec3 dir, vec3 sunDir, out vec3 smoothScat, out vec3 mieScat) {
  vec2 uv = skyViewUv(dir, sunDir);
  float halfU = clamp(uv.x, 0.5 / 192.0, 1.0 - 0.5 / 192.0) * 0.5;
  float v = clamp(uv.y, 0.5 / 192.0, 1.0 - 0.5 / 192.0);
  smoothScat = texture(lut, vec2(halfU, v)).rgb;
  mieScat = texture(lut, vec2(halfU + 0.5, v)).rgb;
}

vec3 gradeSkyColor(vec3 c, float chroma) {
  float l = skyLuma(c);
  return max(vec3(l) + (c - vec3(l)) * chroma, 0.0);
}

// Recombine LUT Rayleigh/multi-scatter and Mie bands with per-pixel solar phase and low-sun grading.
vec3 shadeClearSky(vec3 dir, vec3 sunDir, vec3 smoothScat, vec3 mieScat, float lowSun, float chroma) {
  float cosSun = dot(dir, sunDir);
  vec2 dH = dir.xz;
  vec2 sH = sunDir.xz;
  float cosAz = dot(dH, sH) / max(length(dH) * length(sH), 1e-4);
  float side = smoothstep(-0.35, 0.85, cosAz);
  float low = 1.0 - smoothstep(0.16, 0.72, max(dir.y, 0.0));
  float belt = smoothstep(0.03, 0.13, max(dir.y, 0.0)) * (1.0 - smoothstep(0.16, 0.34, max(dir.y, 0.0)));
  float pM = miePhase(cosSun) + lowSun * hazePhase(cosSun);
  vec3 c = smoothScat * (1.0 - lowSun * (0.24 + 0.28 * side * low)) + mieScat * pM;
  c = gradeSkyColor(c, chroma);
  c.g *= 1.0 - 0.20 * lowSun * low * side;
  c.r *= 1.0 + lowSun * (1.0 - side) * (0.42 * belt + 0.10 * low);
  c.b *= 1.0 - 0.46 * lowSun * low * side;
  c *= 1.0 - 0.26 * lowSun * (1.0 - side) * low;
  return c;
}

// Exact bijective upper-hemisphere octahedral mapping with smooth 1.82x horizon resolution packing.
// Packs elevation y in [0, 1] via ey = y / (OCT_H_PACK + (1 - OCT_H_PACK) * y) so the 0..35 deg
// viewing band gets ~1.8x denser texels with exact machine-precision round-trip inversion.
const float OCT_H_PACK = 0.55;

vec2 hemiOctEncode(vec3 d) {
  float y = max(d.y, 0.0);
  float ey = y / (OCT_H_PACK + (1.0 - OCT_H_PACK) * y);
  float hLen = length(d.xz);
  float rH = sqrt(max(1.0 - ey * ey, 0.0));
  vec2 xz = hLen > 1e-6 ? d.xz * (rH / hLen) : vec2(0.0);
  vec3 p = vec3(xz.x, ey, xz.y);
  p /= max(abs(p.x) + p.y + abs(p.z), 1e-5);
  return vec2(p.x + p.z, p.x - p.z) * 0.5 + 0.5;
}

vec3 hemiOctDecode(vec2 uv) {
  vec2 f2 = uv * 2.0 - 1.0;
  float x = 0.5 * (f2.x + f2.y);
  float z = 0.5 * (f2.x - f2.y);
  float qy = max(1.0 - abs(x) - abs(z), 0.0);
  vec3 q = normalize(vec3(x, qy, z));
  float ey = clamp(q.y, 0.0, 1.0);
  float y = (OCT_H_PACK * ey) / max(1.0 - (1.0 - OCT_H_PACK) * ey, 1e-5);
  float hq = length(q.xz);
  float rH = sqrt(max(1.0 - y * y, 0.0));
  vec2 xz = hq > 1e-6 ? q.xz * (rH / hq) : vec2(0.0);
  return normalize(vec3(xz.x, y, xz.y));
}

vec3 rotateYaw(vec3 d, float cosY, float sinY) {
  return vec3(d.x * cosY - d.z * sinY, d.y, d.x * sinY + d.z * cosY);
}
`;

// ---------------------------------------------------------------------------
// 1. SKY_VIEW LUT PASS (384 x 192 RGBA16F: left half = Rayleigh + multi-scatter, right half = Mie)
// ---------------------------------------------------------------------------
export const SKY_VIEW_FRAG = /* glsl */ `
${SKY_COMMON_GLSL}

uniform sampler2D uTransmittance;
uniform sampler2D uMultiScatter;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uSunScatter;
uniform vec3 uMoonScatter;
uniform float uMieScale;

varying vec2 vUv;

void main() {
  bool isMieHalf = vUv.x >= 0.5;
  float u = fract(vUv.x * 2.0);
  float v = vUv.y;

  float el = v >= SKY_VIEW_SPLIT
    ? pow((v - SKY_VIEW_SPLIT) / (1.0 - SKY_VIEW_SPLIT), 2.0) * (0.5 * PI)
    : -pow(1.0 - v / SKY_VIEW_SPLIT, 2.0) * (0.5 * PI);
  float az = (u - 0.5) * (2.0 * PI);

  vec2 sH = uSunDir.xz;
  float sLen = length(sH);
  sH = sLen > 1e-4 ? sH / sLen : vec2(1.0, 0.0);
  vec2 sR = vec2(sH.y, -sH.x);
  vec2 hDir = sH * cos(az) + sR * sin(az);
  vec3 dir = vec3(hDir.x * cos(el), sin(el), hDir.y * cos(el));

  float r0 = RG + ${f(A.observerAltitude)};
  vec3 viewDir = vec3(dir.x, max(dir.y, 0.0), dir.z);
  float tMax = distToTop(r0, viewDir.y);

  float pRSun = rayleighPhase(dot(dir, uSunDir));
  float pRMoon = rayleighPhase(dot(dir, uMoonDir));
  float pMMoon = miePhase(dot(dir, uMoonDir));

  vec3 smoothAcc = vec3(0.0);
  vec3 mieAcc = vec3(0.0);
  vec3 tr = vec3(1.0);
  float tPrev = 0.0;

  const int STEPS = 32;
  for (int i = 0; i < STEPS; i++) {
    float f1 = float(i + 1) / float(STEPS);
    float tNext = tMax * f1 * f1;
    float dt = tNext - tPrev;
    float t = tPrev + dt * 0.5;
    tPrev = tNext;

    vec3 pos = vec3(0.0, r0, 0.0) + viewDir * t;
    float pr = length(pos);
    float ph = max(pr - RG, 0.0);
    float dR = exp(-ph / HR);
    float dM = exp(-ph / HM) * uMieScale;
    float dO = max(0.0, 1.0 - abs(ph - OZONE_C) / OZONE_W);

    vec3 scaR = BETA_R * dR;
    vec3 scaM = vec3(BETA_MS * dM);
    vec3 ext = scaR + vec3(BETA_ME * dM) + BETA_O * dO;
    vec3 seg = exp(-ext * dt);
    vec3 w = tr * (1.0 - seg) / max(ext, vec3(1e-7));

    float muSun = dot(pos, uSunDir) / pr;
    vec3 tSun = transTo(uTransmittance, pr, muSun);
    vec3 msSun = texture(uMultiScatter, msUv(ph, muSun)).rgb;
    smoothAcc += w * uSunScatter * (scaR * pRSun * tSun + (scaR + scaM) * msSun);
    mieAcc += w * uSunScatter * scaM * tSun;

    if (uMoonScatter.b > 1e-5) {
      float muMoon = dot(pos, uMoonDir) / pr;
      vec3 tMoon = transTo(uTransmittance, pr, muMoon);
      vec3 msMoon = texture(uMultiScatter, msUv(ph, muMoon)).rgb;
      smoothAcc += w * uMoonScatter * ((scaR * pRMoon + scaM * pMMoon) * tMoon + (scaR + scaM) * msMoon);
    }

    tr *= seg;
  }

  gl_FragColor = vec4(isMieHalf ? mieAcc : smoothAcc, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 2. CLOUD_MARCH PASS (volumetric cumulus raymarcher into RGBA16F octahedral hemisphere map)
//    RGB = premultiplied cloud radiance (with aerial perspective), A = opacity (1 - transmittance)
// ---------------------------------------------------------------------------
export const CLOUD_MARCH_FRAG = /* glsl */ `
precision mediump sampler3D;
${SKY_COMMON_GLSL}

uniform sampler2D uSkyView;
uniform sampler2D uSkyNoise;
uniform mediump sampler3D uSkyVolume;

uniform vec3 uSunDir;
uniform vec3 uCloudLightDir;
uniform vec3 uCloudLight;
uniform vec3 uSkyMean;
uniform vec3 uSkyZenith;
uniform vec3 uDeckLight;
uniform vec3 uAmbientGround;
uniform vec3 uFogColor;
uniform vec3 uNightSky;
uniform vec3 uCityGlowColor;
uniform vec2 uCloudOrigin;
uniform vec2 uCloudWind;
uniform vec2 uCloudSeedOffset;
uniform float uCloudCover;
uniform float uCloudBase;
uniform float uCloudTop;
uniform float uCloudExtinction;
uniform float uOvercast;
uniform float uStorm;
uniform float uLowSun;
uniform float uTwilight;
uniform float uSkyChroma;
uniform float uAirFade;
uniform float uCityGlow;
uniform float uDaylight;
uniform float uNightFactor;
uniform float uMarchQuality;

varying vec2 vUv;

const float R_EARTH = 6360000.0;
const float SHAPE_SCALE = 1.0 / 2850.0;
const float DETAIL_SCALE = 1.0 / 760.0;
const mat2 OCT_ROT_A = mat2(0.80, -0.60, 0.60, 0.80);
const mat2 OCT_ROT_B = mat2(-0.52, -0.854, 0.854, -0.52);

// Distance to spherical shell altitude h above observer at sea level.
float shellDist(float dy, float h) {
  return -R_EARTH * dy + sqrt(max(R_EARTH * R_EARTH * dy * dy + 2.0 * R_EARTH * h + h * h, 0.0));
}

// 2D plan-view cloud coverage field with non-axis-aligned octave rotations and synoptic domain warp
// so cloud streets and clusters never exhibit visible tiling across the 60 km sky dome.
vec2 weatherField(vec2 p) {
  vec2 q = p + uCloudSeedOffset;
  vec2 warp = (texture(uSkyNoise, q * (1.0 / 34000.0) + vec2(0.67, 0.19)).ba - 0.5) * 2600.0;
  vec2 qw = q + warp;
  vec2 m = texture(uSkyNoise, qw * (1.0 / 26000.0) + vec2(0.11, 0.27)).rb;
  vec2 c = texture(uSkyNoise, (OCT_ROT_A * qw) * (1.0 / 10400.0) + vec2(0.37, 0.61)).rg;
  vec2 s = texture(uSkyNoise, (OCT_ROT_B * qw) * (1.0 / 4800.0) - vec2(0.23, 0.19)).rg;
  float cov = clamp(m.x * 0.34 + c.x * 0.44 + s.x * 0.22 + (m.y - 0.5) * 0.23, 0.0, 1.0);
  // Organic height diversity: towering cumulus congestus spires beside flatter fair-weather humilis
  float tall = clamp(0.34 + 0.66 * (c.y * 0.58 + m.y * 0.42), 0.22, 1.0);
  return vec2(cov, tall);
}

// Lightweight 2-tap weather coverage query for internal shadow marching (matches macro/cluster layout).
vec2 weatherFieldFast(vec2 p) {
  vec2 q = p + uCloudSeedOffset;
  vec2 m = texture(uSkyNoise, q * (1.0 / 26000.0) + vec2(0.11, 0.27)).rb;
  vec2 c = texture(uSkyNoise, (OCT_ROT_A * q) * (1.0 / 10400.0) + vec2(0.37, 0.61)).rg;
  float cov = clamp(m.x * 0.38 + c.x * 0.62 + (m.y - 0.5) * 0.20, 0.0, 1.0);
  float tall = clamp(0.34 + 0.66 * (c.y * 0.58 + m.y * 0.42), 0.22, 1.0);
  return vec2(cov, tall);
}

// Multi-scale stratocumulus & storm-cell undulation field: dark sagging rain cores,
// rolling wave lanes, and lighter translucent inter-cell fissures.
vec2 stormCellField(vec2 p) {
  vec2 q = p + uCloudSeedOffset;
  vec2 warp = (texture(uSkyNoise, q * (1.0 / 18000.0) + vec2(0.31, 0.77)).ba - 0.5) * 1400.0;
  vec2 qw = q + warp;
  float macro = texture(uSkyNoise, qw * (1.0 / 9200.0) + vec2(0.19, 0.43)).r;
  float med = texture(uSkyNoise, (OCT_ROT_A * qw) * (1.0 / 3400.0) + vec2(0.53, 0.17)).b;
  float billow = texture(uSkyNoise, (OCT_ROT_B * qw) * (1.0 / 1550.0) - vec2(0.27, 0.61)).g;
  // Subtle undulating stratocumulus wave bands break monotony on overcast & storm decks
  float rolls = 0.5 + 0.5 * sin(dot(qw, vec2(0.00050, 0.00031)) + macro * 3.1);
  float core = clamp(macro * 0.44 + med * 0.32 + billow * 0.14 + rolls * 0.10, 0.0, 1.0);
  return vec2(core, billow * 0.72 + rolls * 0.28);
}

// Volumetric cumulus & stratocumulus density + cauliflower relief + wispy margin sculpting.
// Distance-faded fine detail keeps close crowns crisp while preventing far-horizon speckle.
float cloudDensity(vec3 p, float hFrac, float distT, out float relief) {
  vec2 w = weatherField(p.xz);
  float thresh = mix(0.84, 0.22, pow(clamp(uCloudCover, 0.0, 1.0), 0.78));
  float deck = smoothstep(0.45, 0.95, uOvercast);
  float sparseClear = 1.0 - smoothstep(0.22, 0.38, uCloudCover);

  float localCov;
  float baseLift = 0.0;
  if (deck > 0.01) {
    vec2 sc = stormCellField(p.xz);
    float deckField = mix(0.42 + w.x * 0.52 + (sc.y - 0.5) * 0.16, 0.18 + sc.x * 0.90, uStorm * 0.85 + deck * 0.15);
    float deckCov = smoothstep(thresh - 0.08, thresh + 0.34, deckField);
    deckCov = mix(deckCov, clamp(0.40 + sc.x * 0.76, 0.0, 1.0), uStorm * 0.72);
    float fairCov = smoothstep(thresh - 0.10, thresh + 0.22, w.x);
    localCov = mix(fairCov, deckCov, deck);
    baseLift = (1.0 - smoothstep(0.26, 0.74, sc.x)) * mix(0.09, 0.22, uStorm) * deck;
  } else {
    localCov = smoothstep(thresh - 0.10, thresh + 0.22, w.x);
  }
  if (localCov <= 0.002) {
    relief = 0.0;
    return 0.0;
  }

  // Distinct vertical profiles: flatter airy humilis in clear_noon, tall sculpted cumulus in partly_cloudy/golden_hour,
  // deep brooding stratocumulus/cumulonimbus decks in overcast/rain_storm.
  float fairTop = mix(0.42 + 0.58 * w.y, 0.34 + 0.38 * w.y, sparseClear);
  float topCap = mix(fairTop, 1.0, deck * 0.72);
  float hEff = (hFrac - baseLift) / max(topCap - baseLift, 0.22);
  if (hEff <= 0.0 || hEff >= 1.0) {
    relief = 0.0;
    return 0.0;
  }
  float baseShape = smoothstep(0.0, mix(0.11, 0.16, sparseClear), hEff);
  float crownShape = 1.0 - smoothstep(mix(0.44, 0.36, sparseClear), 1.0, hEff);
  float profile = baseShape * crownShape;

  // Wind shear tilts cumulus tops gently downwind for believable atmospheric flow
  vec3 sp = p + vec3(uCloudWind.x * hFrac * 18.0, 0.0, uCloudWind.y * hFrac * 18.0);
  vec2 vol = texture(uSkyVolume, sp * SHAPE_SCALE + vec3(0.0, hFrac * 0.09, 0.0)).rg;

  float baseDensity = localCov * profile;
  float mass = baseDensity - (1.0 - vol.r) * mix(0.55, 0.39, deck);
  if (mass <= 0.002) {
    relief = 0.0;
    return 0.0;
  }

  // Distance-aware 3D Worley turret carving + subtle wind-sheared wispy margin breakup
  float detailFade = 1.0 - smoothstep(13000.0, 36000.0, distT);
  float dCoarse = texture(uSkyVolume, sp * (DETAIL_SCALE * 0.56) + vec3(0.17, 0.31, 0.43)).g;
  float turrets = dCoarse;
  if (detailFade > 0.02) {
    float dMed = texture(uSkyVolume, sp * DETAIL_SCALE + vec3(0.47, 0.19, 0.67)).g;
    if (uMarchQuality > 0.35 && detailFade > 0.22) {
      vec3 spRot = vec3(OCT_ROT_A * sp.xz, sp.y).xzy;
      float dFine = texture(uSkyVolume, spRot * (DETAIL_SCALE * 1.85) + vec3(0.73, 0.59, 0.11)).g;
      turrets = mix(dCoarse, dCoarse * 0.46 + dMed * 0.35 + dFine * 0.19, detailFade);
    } else {
      turrets = mix(dCoarse, dCoarse * 0.58 + dMed * 0.42, detailFade);
    }
  }
  // Soft wind-feathered edge wisps keep silhouettes organic instead of solid foam
  float wisp = texture(uSkyNoise, (OCT_ROT_B * sp.xz) * (1.0 / 1650.0) + vec2(hFrac * 0.35, -hFrac * 0.22)).a;
  float sharpTurrets = smoothstep(0.07, 0.93, turrets * 0.86 + wisp * 0.14);
  relief = (vol.r - 0.5) * 0.54 + (sharpTurrets - 0.5) * (0.95 + 0.28 * detailFade);

  // Carve crisply around crowns and wispy flanks while preserving firm condensation bases
  float edgeCarve = mix(0.37, 0.27, deck) * (0.36 + 0.64 * smoothstep(0.05, 0.54, hEff));
  float dens = mass - (1.0 - sharpTurrets) * edgeCarve * (1.0 - 0.34 * baseDensity);
  return max(dens, 0.0);
}

// Fast 1-octave density query used exclusively inside the shadow raymarch toward the sun/moon.
float cloudDensityFast(vec3 p, float hFrac) {
  vec2 w = weatherFieldFast(p.xz);
  float thresh = mix(0.84, 0.22, pow(clamp(uCloudCover, 0.0, 1.0), 0.78));
  float deck = smoothstep(0.45, 0.95, uOvercast);
  float sparseClear = 1.0 - smoothstep(0.22, 0.38, uCloudCover);
  float localCov;
  float baseLift = 0.0;
  if (deck > 0.01) {
    float sc = texture(uSkyNoise, (p.xz + uCloudSeedOffset) * (1.0 / 9200.0) + vec2(0.19, 0.43)).r;
    float deckField = mix(0.44 + w.x * 0.54, 0.18 + sc * 0.90, uStorm * 0.85 + deck * 0.15);
    float deckCov = smoothstep(thresh - 0.08, thresh + 0.34, deckField);
    deckCov = mix(deckCov, clamp(0.40 + sc * 0.76, 0.0, 1.0), uStorm * 0.72);
    localCov = mix(smoothstep(thresh - 0.10, thresh + 0.22, w.x), deckCov, deck);
    baseLift = (1.0 - smoothstep(0.26, 0.74, sc)) * mix(0.09, 0.22, uStorm) * deck;
  } else {
    localCov = smoothstep(thresh - 0.10, thresh + 0.22, w.x);
  }
  if (localCov <= 0.002) return 0.0;
  float fairTop = mix(0.42 + 0.58 * w.y, 0.34 + 0.38 * w.y, sparseClear);
  float topCap = mix(fairTop, 1.0, deck * 0.72);
  float hEff = (hFrac - baseLift) / max(topCap - baseLift, 0.22);
  if (hEff <= 0.0 || hEff >= 1.0) return 0.0;
  float profile = smoothstep(0.0, mix(0.11, 0.16, sparseClear), hEff) * (1.0 - smoothstep(mix(0.44, 0.36, sparseClear), 1.0, hEff));
  vec3 sp = p + vec3(uCloudWind.x * hFrac * 18.0, 0.0, uCloudWind.y * hFrac * 18.0);
  vec2 vol = texture(uSkyVolume, sp * SHAPE_SCALE + vec3(0.0, hFrac * 0.09, 0.0)).rg;
  float mass = localCov * profile - (1.0 - vol.r) * mix(0.55, 0.39, deck);
  return max(mass - (1.0 - vol.g) * mix(0.32, 0.22, deck), 0.0);
}

// 4*PI-normalized Henyey-Greenstein phase function (integrates consistently with uCloudLight / PI).
float hgPhase4Pi(float cosTheta, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.01), 1.5);
}

// Calibrated 3-octave volumetric multi-scattering + Beer-Powder ridge contrast + backlit silver lining.
float cloudScatter(float tau, float dens, float cosL, float hFrac, float deck) {
  float pBack = hgPhase4Pi(cosL, -0.26);
  float pFwd = min(hgPhase4Pi(cosL, 0.68), 3.6);
  float pSilver = min(hgPhase4Pi(cosL, 0.84), 6.0);
  float p0 = 0.42 * pFwd + 0.58 * pBack;
  float p1 = 0.35 * min(hgPhase4Pi(cosL, 0.35), 2.0) + 0.65;

  // Beer-Powder darkening on optically thin backlit ridges vs luminous crests
  float powder = 1.0 - exp(-max(dens * 16.0, 0.06) * (0.45 + 0.55 * hFrac));
  float powderMod = mix(1.0, 0.72 + 0.36 * powder, (1.0 - deck * 0.78) * smoothstep(-0.35, 0.65, cosL));

  float oct0 = exp(-tau) * (0.48 * p0) * powderMod;
  float silver = exp(-tau * 1.15) * (0.15 * pSilver) * (1.0 - deck * 0.72);
  float oct1 = exp(-tau * 0.32) * (0.32 * p1);
  float oct2 = exp(-tau * 0.085) * 0.11;
  return oct0 + silver + oct1 + oct2;
}

// Interleaved Gradient Noise (low-discrepancy blue-noise-like raymarch jitter, zero blocky banding).
float interleavedGradientNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  if (uCloudCover <= 0.005) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 dir = hemiOctDecode(vUv);
  if (dir.y < 0.001) {
    gl_FragColor = vec4(0.0);
    return;
  }

  float dy = max(dir.y, 0.004);
  float baseH = mix(uCloudBase, uCloudBase * 0.85, uStorm);
  float topH = uCloudTop;
  float thick = max(topH - baseH, 200.0);

  float tEnter = shellDist(dy, baseH);
  float tExit = min(shellDist(dy, topH), 62000.0);
  if (tEnter >= tExit) {
    gl_FragColor = vec4(0.0);
    return;
  }

  // Clear-sky reference colour in this exact view direction (for crisp aerial perspective blend)
  vec3 sSmooth, sMie;
  sampleSkyView(uSkyView, dir, uSunDir, sSmooth, sMie);
  vec3 clearSky = shadeClearSky(dir, uSunDir, sSmooth, sMie, uLowSun, uSkyChroma);

  float cosL = dot(dir, uCloudLightDir);
  float front = smoothstep(-0.25, 0.92, cosL);
  float deck = smoothstep(0.40, 0.95, uOvercast);

  // Quality-scaled raymarch step budget in a single shader program (0 extra compiled programs):
  // low uses 34..24 steps + 4 shadow steps; med uses 46..32 + 5; high uses 60..42 + 6.
  float jitter = interleavedGradientNoise(gl_FragCoord.xy) - 0.5;
  float stepsHoriz = mix(34.0, 60.0, uMarchQuality);
  float stepsZenith = mix(24.0, 42.0, uMarchQuality);
  int maxSteps = int(mix(stepsHoriz, stepsZenith, smoothstep(0.06, 0.65, dy)));
  int shadowSteps = uMarchQuality > 0.75 ? 6 : (uMarchQuality > 0.25 ? 5 : 4);
  float baseStep = (tExit - tEnter) / float(maxSteps);

  vec3 acc = vec3(0.0);
  float tr = 1.0;
  float wDist = 0.0;
  float wSum = 0.0;
  float t = tEnter + (0.5 + 0.45 * jitter) * baseStep * 0.72;

  // Clean cool-azure sky bounce for sunlit cumulus undersides & sculpted silver-slate storm bases
  vec3 coolZenithTint = mix(uSkyMean, uSkyZenith * 1.18 + uSkyMean * 0.36, 0.56);
  vec3 stormUnderTint = uDeckLight * mix(1.0, 0.60, uStorm);
  vec3 lDir = normalize(vec3(uCloudLightDir.x, max(uCloudLightDir.y, 0.09), uCloudLightDir.z));

  for (int i = 0; i < 64; i++) {
    if (t >= tExit || tr < 0.012) break;

    // Tighter steps in the closer half of the cloud shell, gradually wider at long range
    float marchFrac = clamp((t - tEnter) / max(tExit - tEnter, 1.0), 0.0, 1.0);
    float ds = baseStep * mix(0.68, 1.38, marchFrac);

    vec3 pos = vec3(uCloudOrigin.x + dir.x * t, dir.y * t, uCloudOrigin.y + dir.z * t);
    float alt = sqrt(R_EARTH * R_EARTH + 2.0 * R_EARTH * pos.y + dot(pos.xz - uCloudOrigin, pos.xz - uCloudOrigin)) - R_EARTH;
    float hFrac = clamp((alt - baseH) / thick, 0.0, 1.0);

    float relief = 0.0;
    float dens = cloudDensity(pos, hFrac, t, relief);
    if (dens < 0.0015) {
      t += ds * 1.35;
      continue;
    }

    float segExt = dens * uCloudExtinction * ds;
    float segTr = exp(-segExt);

    // Widening optical-depth shadow march toward the sun/moon (strong volumetric self-shadowing)
    float sunTau = 0.0;
    float shadowDist = mix(50.0, 82.0, deck);
    for (int s = 0; s < 6; s++) {
      if (s >= shadowSteps) break;
      vec3 sp = pos + lDir * shadowDist;
      float sAlt = sqrt(R_EARTH * R_EARTH + 2.0 * R_EARTH * sp.y + dot(sp.xz - uCloudOrigin, sp.xz - uCloudOrigin)) - R_EARTH;
      float sh = (sAlt - baseH) / thick;
      if (sh > 1.0 || sh < 0.0) break;
      float sd = cloudDensityFast(sp, sh);
      sunTau += sd * uCloudExtinction * shadowDist * 0.72;
      shadowDist *= 1.82;
    }
    sunTau += deck * (1.0 - hFrac) * mix(1.75, 4.10, uStorm);
    sunTau *= mix(1.0, 0.26, uNightFactor);

    // Calibrated 3-octave multi-scatter + cauliflower ridge contrast and crevice AO
    float scatter = cloudScatter(sunTau, dens, cosL, hFrac, deck);
    float creviceAO = 0.58 + 0.52 * smoothstep(-0.28, 0.26, relief);
    vec3 directLit = uCloudLight * (scatter * creviceAO / PI) * mix(1.0, 0.44, deck * 0.70 + uStorm * 0.30);
    directLit *= mix(1.0, 0.34, uNightFactor);

    // Sculpted vertical sky-bounce shading: crisp cool azure-slate undersides beneath luminous sunlit domes
    float baseShade = mix(0.36 + 0.64 * smoothstep(0.0, 0.62, hFrac), 0.56 + 0.44 * hFrac, deck * 0.62);
    vec3 ambTop = mix(coolZenithTint * 1.04, uDeckLight * 1.32, deck);
    vec3 ambBot = mix(coolZenithTint * 0.60 + uAmbientGround * 0.26, stormUnderTint * 0.64, deck);
    // Subtle cool lavender-indigo shadow tint at golden hour so warm sunlit rims pop dramatically
    if (uLowSun > 0.05) {
      ambBot *= mix(vec3(1.0), vec3(0.86, 0.84, 1.06), uLowSun * (1.0 - deck * 0.7));
    }
    vec3 ambientLit = mix(ambBot, ambTop, smoothstep(0.0, 0.66, hFrac)) * baseShade * (0.72 + 0.38 * creviceAO);

    // Night clouds: luminous moonlit silver-indigo tops + warm city/stadium-lit undersides so
    // clouds read as glowing atmospheric volumes rather than dark smudges over the pit straight
    if (uNightFactor > 0.01) {
      float moonRim = pow(clamp(cosL, 0.0, 1.0), 4.5) * exp(-sunTau * 0.68);
      float topFace = smoothstep(0.05, 0.88, hFrac);
      vec3 nightCloudBase = mix(vec3(0.016, 0.023, 0.042), vec3(0.038, 0.052, 0.086), topFace * 0.58 + 0.42 * front);
      nightCloudBase += vec3(0.075, 0.098, 0.155) * moonRim;
      // Soft stadium bounce illuminates cloud bellies subtly even on open desert circuits
      float stadiumBounce = (1.0 - smoothstep(0.0, 0.62, hFrac)) * (0.55 + 0.45 * creviceAO);
      nightCloudBase += vec3(0.018, 0.021, 0.029) * stadiumBounce;
      ambientLit = mix(ambientLit, nightCloudBase * (0.86 + 0.24 * creviceAO), uNightFactor * 0.90);
    }

    // Circuit & city light-pollution uplighting on nocturnal/dusk cloud undersides
    if (uCityGlow > 0.01) {
      float underGlow = (1.0 - smoothstep(0.0, 0.64, hFrac)) * uCityGlow;
      float nightOrTwil = max(uNightFactor, uTwilight * 0.80);
      ambientLit += uCityGlowColor * (underGlow * nightOrTwil * 0.36 * (0.68 + 0.42 * creviceAO));
    }

    // Clean golden-apricot twilight grazing bounce on low cloud bellies (weighted toward sunset so
    // anti-solar cloud backs stay crisp sapphire-slate instead of muddy uniform purple-brown)
    if (uTwilight > 0.05) {
      float sunSide = pow(clamp(front, 0.0, 1.0), 1.35);
      float underFace = (1.0 - smoothstep(0.0, 0.50, hFrac)) * (0.18 + 0.82 * sunSide);
      ambientLit += vec3(0.42, 0.20, 0.095) * (uTwilight * underFace * (0.55 + 0.45 * creviceAO));
    }

    // Sculpted rolling stratocumulus & storm-cell relief: brooding rain cores vs pearly translucent breaks
    if (uStorm > 0.02 || deck > 0.40) {
      vec2 sc = stormCellField(pos.xz);
      float cellCore = smoothstep(0.20, 0.80, sc.x);
      float billowCrest = smoothstep(0.22, 0.82, sc.y);
      if (uStorm > 0.02) {
        float stormLum = mix(1.52, 0.48, cellCore) * (0.82 + 0.36 * billowCrest);
        vec3 stormTint = mix(vec3(0.98, 1.00, 1.03), vec3(0.83, 0.88, 0.96), cellCore);
        float wStorm = uStorm * (1.0 - 0.32 * hFrac);
        ambientLit *= mix(vec3(1.0), stormTint * stormLum, wStorm);
        directLit *= mix(1.0, 0.24 + 0.38 * (1.0 - cellCore), uStorm);
      } else {
        // Layered rolling stratocumulus lanes with soft silver-pearl luminescence in thin inter-cell breaks
        float ovWeight = (deck - 0.40) / 0.60;
        float ovLum = mix(1.30, 0.72, cellCore) * (0.86 + 0.28 * billowCrest);
        float thinBreak = (1.0 - cellCore) * exp(-sunTau * 0.36);
        ambientLit *= mix(vec3(1.0), vec3(ovLum), ovWeight);
        ambientLit += uDeckLight * vec3(0.22, 0.24, 0.27) * (thinBreak * ovWeight);
      }
    }

    vec3 sampleCol = directLit + ambientLit;

    // Exact analytical integration across segment of constant extinction (matched to t += ds)
    float alpha = 1.0 - segTr;
    acc += tr * sampleCol * alpha;
    wDist += tr * alpha * t;
    wSum += tr * alpha;
    tr *= segTr;
    t += ds;
  }

  float opacity = 1.0 - tr;
  if (opacity < 0.002) {
    gl_FragColor = vec4(0.0);
    return;
  }

  // Distance-weighted aerial perspective (keeps near/mid clouds crisp and dissolves horizon seamlessly)
  float meanDist = wDist / max(wSum, 1e-4);
  float lowElBoost = mix(1.42, 1.0, smoothstep(0.012, 0.18, dy));
  float airTrans = exp(-meanDist * uAirFade * lowElBoost);
  float horizSoft = smoothstep(0.006, 0.095, dy);
  float fadeFactor = mix(airTrans * 0.48, airTrans, horizSoft);
  vec3 cloudRad = acc / opacity;
  vec3 nightFadeSky = uNightSky + uCityGlowColor * (uCityGlow * 0.14 * exp(-max(dy, 0.0) * 7.5));
  vec3 fadeTarget = mix(clearSky + nightFadeSky * uNightFactor, uFogColor * 1.12, max(uStorm, deck * 0.82));
  vec3 faded = mix(fadeTarget, cloudRad, fadeFactor);
  // Smooth horizon alpha roll-off prevents hard boundary seams at dy -> 0; keep night wisps gossamer
  float finalAlpha = opacity * smoothstep(0.004, 0.032, dy) * mix(1.0, 0.38, uNightFactor);

  gl_FragColor = vec4(faded * finalAlpha, finalAlpha);
}
`;

// ---------------------------------------------------------------------------
// 3. SHARED SKY EVALUATION USED BY BOTH SKY_DOME AND SKY_PROBE
// ---------------------------------------------------------------------------
const SKY_EVAL_BODY_GLSL = /* glsl */ `
uniform sampler2D uSkyView;
uniform sampler2D uTransmittance;
uniform sampler2D uSkyNoise;
uniform sampler2D uCloudMapA;
uniform sampler2D uCloudMapB;

uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uCloudLightDir;
uniform vec3 uCirrusLight;
uniform vec3 uSkyZenith;
uniform vec3 uSkyMean;
uniform vec3 uSkyHorizon;
uniform vec3 uDeckLight;
uniform vec3 uNightSky;
uniform vec3 uNightHoriz;
uniform vec3 uCityGlowColor;
uniform vec3 uCityGlowDir;
uniform vec3 uAmbientGround;
uniform vec3 uFogColor;
uniform vec3 uLightningDir;

uniform vec2 uDriftA;
uniform vec2 uDriftB;
uniform vec2 uWindOffset;
uniform vec2 uYawCS;

uniform float uCloudBlend;
uniform float uCloudCover;
uniform float uCloudBase;
uniform float uCloudReprojAlt;
uniform float uCirrus;
uniform float uOvercast;
uniform float uStorm;
uniform float uRain;
uniform float uFogDensity;
uniform float uFogHeight;
uniform float uLowSun;
uniform float uTwilight;
uniform float uSkyChroma;
uniform float uNight;
uniform float uStarStrength;
uniform float uCityGlow;
uniform float uMoonPhase;
uniform float uLightningFlash;
uniform float uTime;
uniform float uAirFade;
uniform float uProbeScale;
uniform float uFloodlightProbe;
uniform float uNightFactor;

const float SUN_COS_RADIUS = ${f(SUN_COS_VAL)};
const float MOON_COS_RADIUS = ${f(MOON_COS_VAL)};
const float MOON_SIN_RADIUS = ${f(MOON_SIN_VAL)};
const float R_EARTH_M = 6360000.0;

// Soft highlight roll-off near solar aureole so bloom gets clean HDR energy without numeric spikes.
vec3 softSolarShoulder(vec3 c, float knee) {
  float m = max(max(c.r, c.g), c.b);
  if (m <= knee) return c;
  float s = knee + (m - knee) / (1.0 + (m - knee) / (knee * 2.2));
  return c * (s / m);
}

// Reproject view direction into cloud map drifted horizontally by driftXZ = windPos - origin
// at the volumetric optical centroid altitude uCloudReprojAlt.
// CLOUD_MARCH_FRAG samples clouds at origin + dir * t, so a cloud currently at windPos + dir * d
// sat at origin + (dir * d + driftXZ) when that map was baked -> add +driftXZ.
vec4 sampleDriftedClouds(sampler2D map, vec3 dir, vec2 driftXZ) {
  if (dir.y < 0.002) return vec4(0.0);
  float h = uCloudReprojAlt;
  float d = -R_EARTH_M * dir.y + sqrt(R_EARTH_M * R_EARTH_M * dir.y * dir.y + 2.0 * R_EARTH_M * h + h * h);
  vec3 p = dir * d + vec3(driftXZ.x, 0.0, driftXZ.y);
  vec3 rDir = normalize(p);
  vec4 c = texture(map, hemiOctEncode(rDir));
  // Some GPU drivers hand back invalid values for empty texels of the float cloud map. Treat those as
  // no cloud, otherwise bloom spreads each one into a black block.
  if (any(isnan(c)) || any(isinf(c))) return vec4(0.0);
  return c;
}

// Curved-Earth high-altitude sheared cirrus streaks (9.2 km) with feathered filaments.
vec4 evalCirrus(vec3 dir) {
  if (uCirrus <= 0.005 || dir.y <= 0.015) return vec4(0.0);
  float h = 9200.0;
  float d = -R_EARTH_M * dir.y + sqrt(R_EARTH_M * R_EARTH_M * dir.y * dir.y + 2.0 * R_EARTH_M * h + h * h);
  vec2 p = dir.xz * d + uWindOffset * 0.45;
  // Anisotropic shear along high-altitude jet stream for authentic feathered mares-tails
  vec2 uv1 = vec2(p.x * 0.000017 + p.y * 0.000006, p.y * 0.000056 - p.x * 0.000015);
  vec2 uv2 = vec2(p.x * 0.000046 - p.y * 0.000016, p.y * 0.000125 + p.x * 0.000028);
  float warp = texture(uSkyNoise, uv1 * 0.52 + vec2(0.21, 0.47)).b;
  float w1 = texture(uSkyNoise, uv1 + vec2(warp * 0.22, -warp * 0.14)).b;
  float w2 = texture(uSkyNoise, uv2 + vec2(w1 * 0.16, 0.11)).a;
  float veil = smoothstep(0.49, 0.84, w1 * 0.64 + w2 * 0.36);
  float strands = smoothstep(0.56, 0.90, w2 * 0.72 + w1 * 0.28);
  float density = (veil * 0.62 + strands * 0.52) * uCirrus;
  float horizonFade = smoothstep(0.02, 0.16, dir.y) * exp(-d * uAirFade * 0.42);
  float alpha = clamp(density * horizonFade * 0.66, 0.0, 0.76);
  if (alpha < 0.002) return vec4(0.0);

  float cosL = dot(dir, uCloudLightDir);
  float phase = 0.42 + 0.58 * pow(clamp(cosL * 0.5 + 0.5, 0.0, 1.0), 2.4) + 0.35 * pow(clamp(cosL, 0.0, 1.0), 8.0);
  vec3 col = uCirrusLight * (phase * 0.42 / PI) + uSkyMean * 0.36;
  return vec4(col, alpha);
}

// Fast-drifting ragged low scud / fractus wisps hanging beneath the storm cloud base (300 m shell).
vec4 evalStormScud(vec3 dir) {
  if (uStorm <= 0.02 || dir.y <= 0.010) return vec4(0.0);
  float h = 300.0;
  float d = -R_EARTH_M * dir.y + sqrt(R_EARTH_M * R_EARTH_M * dir.y * dir.y + 2.0 * R_EARTH_M * h + h * h);
  // Scud races noticeably faster downwind below the main cumulonimbus deck
  vec2 p = dir.xz * d + uWindOffset * 1.85;
  vec2 uv1 = p * 0.00026;
  vec2 uv2 = p * 0.00068 + vec2(0.37, 0.19);
  vec2 uv3 = p * 0.00155 + vec2(0.71, 0.63);
  vec2 warp = vec2(
    texture(uSkyNoise, uv1 * 0.65).r - 0.5,
    texture(uSkyNoise, uv1 * 0.65 + vec2(0.41, 0.29)).g - 0.5
  );
  float macro = texture(uSkyNoise, uv1 + warp * 0.24).r;
  float tear = texture(uSkyNoise, uv2 + warp * 0.34).b;
  float wisp = texture(uSkyNoise, uv3 + vec2(tear * 0.24, -macro * 0.18)).g;
  float raw = macro * 0.50 + tear * 0.34 + wisp * 0.16;
  // Torn hanging patches concentrated under heavy storm cells rather than a continuous sheet
  float dens = smoothstep(0.51, 0.78, raw) * smoothstep(0.32, 0.70, tear);
  float distFade = exp(-d * 0.00016) * smoothstep(0.014, 0.068, dir.y) * (1.0 - smoothstep(0.52, 0.90, dir.y));
  float alpha = clamp(dens * distFade * uStorm * 0.86, 0.0, 0.88);
  if (alpha < 0.003) return vec4(0.0);
  // Darker grey-slate storm scud bellies backlit along ragged thin edges by the bright low horizon band
  float edgeRim = smoothstep(0.51, 0.68, raw) * (1.0 - smoothstep(0.66, 0.84, raw));
  float lowBacklit = (1.0 - smoothstep(0.025, 0.18, dir.y)) * 0.36;
  vec3 darkCore = uDeckLight * vec3(0.45, 0.49, 0.54);
  vec3 litEdge = uFogColor * vec3(1.04, 1.08, 1.12);
  vec3 scudCol = mix(darkCore, litEdge, edgeRim * 0.52 + lowBacklit);
  if (uLightningFlash > 0.005) {
    vec2 dH = normalize(dir.xz + vec2(1e-5));
    float strikeCone = pow(clamp(dot(dH, normalize(uLightningDir.xz + vec2(1e-5))), 0.0, 1.0), 4.5);
    scudCol += vec3(0.46, 0.64, 1.02) * (uLightningFlash * strikeCone * (0.08 + 0.78 * edgeRim));
  }
  return vec4(scudCol, alpha);
}

// Procedural multi-scale twinkle-free, pixel-stable starfield + subtle desert galactic band.
float starHash(ivec3 p) {
  uint n = uint(p.x) * 374761393u + uint(p.y) * 668265263u + uint(p.z) * 2147483647u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return float(n ^ (n >> 16u)) * (1.0 / 4294967296.0);
}

vec3 evalStarLayer(vec3 dir, float grid, float density, float brightness, float pxAng) {
  vec3 gp = dir * grid;
  ivec3 cell = ivec3(floor(gp));
  vec3 local = fract(gp);
  float r = starHash(cell);
  if (r > density) return vec3(0.0);
  // Keep star centers comfortably inside [0.24, 0.76] so Gaussians never clip across cell edges
  vec3 starPos = vec3(
    0.24 + 0.52 * starHash(cell + ivec3(13, 7, 29)),
    0.24 + 0.52 * starHash(cell + ivec3(41, 19, 3)),
    0.24 + 0.52 * starHash(cell + ivec3(5, 53, 17))
  );
  float angDist = length(local - starPos) / grid;
  float rawRad = mix(0.00055, 0.00125, starHash(cell + ivec3(71, 2, 11)));
  // Pixel-footprint clamp keeps stars 100% shimmer-free and twinkle-free during fast motion & camera cuts
  float effRad = max(rawRad, pxAng * 0.95);
  float core = exp(-0.5 * (angDist * angDist) / max(effRad * effRad, 1e-9));
  float energy = pow(rawRad / effRad, 1.25);
  float temp = starHash(cell + ivec3(19, 83, 61));
  vec3 tint = temp < 0.35
    ? mix(vec3(0.72, 0.85, 1.0), vec3(0.95, 0.97, 1.0), temp / 0.35)
    : mix(vec3(0.98, 0.97, 0.94), vec3(1.0, 0.84, 0.64), (temp - 0.35) / 0.65);
  float u = 1.0 - r / density;
  float mag = mix(0.14, 1.0, pow(u, 2.2));
  return tint * (core * energy * mag * brightness);
}

vec3 evalStarsAndGalaxy(vec3 dir) {
  // Compute angular pixel footprint unconditionally before any non-uniform branch
  float pxAng = clamp(length(fwidth(dir)), 0.00075, 0.006);
  float cityMask = clamp(uCityGlow, 0.0, 1.0);
  float horizVis = smoothstep(0.035, 0.22 + 0.14 * cityMask, dir.y);
  float vis = uStarStrength * horizVis * (1.0 - uOvercast * 0.95);
  if (vis <= 0.005) return vec3(0.0);
  vec3 s = evalStarLayer(dir, 72.0,  0.024, 1.75, pxAng)
         + evalStarLayer(dir, 132.0, 0.036, 0.85, pxAng)
         + evalStarLayer(dir, 210.0, 0.042, 0.38, pxAng) * (1.0 - 0.55 * cityMask);
  // Subtle inclined galactic band visible in clear desert night skies, dimmed by urban skyglow
  vec3 galAxis = normalize(vec3(0.32, 0.74, -0.59));
  float band = exp(-abs(dot(dir, galAxis)) * 6.8);
  float dust = texture(uSkyNoise, dir.xz * 1.35 + vec2(0.3, 0.7)).a;
  float darkSkies = 1.0 - 0.68 * cityMask;
  vec3 galaxy = vec3(0.013, 0.017, 0.030) * band * (0.42 + 0.58 * dust) * darkSkies;
  return (s + galaxy) * vis;
}

// Phased lunar disc with procedural maria detail and gentle night halo.
vec3 evalMoon(vec3 dir) {
  if (uMoonDir.y < -0.02 || uStarStrength < 0.05) return vec3(0.0);
  float cosM = dot(dir, uMoonDir);
  float halo = (pow(clamp(cosM, 0.0, 1.0), 34.0) * 0.042 + pow(clamp(cosM, 0.0, 1.0), 150.0) * 0.075) * uStarStrength * (1.0 - uOvercast * 0.85);
  vec3 outC = vec3(0.68, 0.79, 1.0) * halo;
  if (cosM > MOON_COS_RADIUS - 0.0005) {
    float edge = smoothstep(MOON_COS_RADIUS - 0.0004, MOON_COS_RADIUS + 0.0002, cosM);
    vec3 upRef = abs(uMoonDir.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 right = normalize(cross(upRef, uMoonDir));
    vec3 up = cross(uMoonDir, right);
    vec2 disc = vec2(dot(dir, right), dot(dir, up)) / MOON_SIN_RADIUS;
    float r2 = dot(disc, disc);
    if (r2 < 1.0) {
      vec3 normal = normalize(right * disc.x + up * disc.y - uMoonDir * sqrt(max(1.0 - r2, 0.0)));
      float lit = smoothstep(-0.08, 0.14, dot(normal, uSunDir));
      float maria = 0.72 + 0.28 * texture(uSkyNoise, disc * 0.42 + vec2(0.5)).b;
      vec3 moonRad = vec3(0.94, 0.96, 1.0) * maria * (0.06 + 0.94 * lit) * 2.15 * uStarStrength;
      outC += moonRad * edge * (1.0 - uOvercast * 0.9);
    }
  }
  return outC;
}

// Limb-darkened physical solar disc + crisp Mie corona (bloom handles optical glow).
vec3 evalSunDisc(vec3 dir, float cloudTrans) {
  if (uSunDir.y < -0.02) return vec3(0.0);
  float cosS = dot(dir, uSunDir);
  if (cosS < SUN_COS_RADIUS - 0.0006) return vec3(0.0);
  float edge = smoothstep(SUN_COS_RADIUS - 0.0004, SUN_COS_RADIUS + 0.0003, cosS);
  float r0 = RG + ${f(A.observerAltitude)};
  vec3 trSun = transTo(uTransmittance, r0, max(uSunDir.y, 0.0));
  // Subtle solar limb darkening
  float centerFrac = clamp((cosS - SUN_COS_RADIUS) / max(1.0 - SUN_COS_RADIUS, 1e-6), 0.0, 1.0);
  float limb = 0.62 + 0.38 * sqrt(centerFrac);
  // Controlled HDR luminance (strong enough for natural bloom without harsh artifacts)
  vec3 disc = vec3(18.0, 17.6, 16.8) * trSun * limb;
  return disc * edge * cloudTrans * (1.0 - uOvercast * 0.96);
}

// Core sky colour evaluator shared by visible dome and reflection probe.
vec3 evaluateSky(vec3 worldDir, bool includeDiscAndStars) {
  vec3 dir = normalize(rotateYaw(worldDir, uYawCS.x, uYawCS.y));
  float dy = dir.y;

  // Below-horizon ground bounce (visible in reflection probe and below distant horizon seam)
  if (dy < -0.005) {
    float gT = smoothstep(-0.005, -0.35, dy);
    vec3 clearHoriz = mix(uFogColor, uSkyHorizon * 0.65 + uFogColor * 0.35, 0.5);
    vec3 horizCol = mix(clearHoriz, uFogColor, max(uOvercast, uStorm));
    vec3 groundCol = uAmbientGround * 1.15;
    vec3 c = mix(horizCol, groundCol, gT);
    // Subtle road specular reflection hint in the probe's lower hemisphere (deeper shadows at full night)
    if (!includeDiscAndStars && uFloodlightProbe > 0.01) {
      c += vec3(0.018, 0.019, 0.024) * uFloodlightProbe * (1.0 - gT * 0.6) * (1.0 - 0.65 * uNightFactor);
    }
    return c;
  }

  // 1. Analytic atmospheric scattering from SkyView LUT + per-pixel Mie/haze/low-sun grading
  vec3 sSmooth, sMie;
  sampleSkyView(uSkyView, dir, uSunDir, sSmooth, sMie);
  vec3 sky = shadeClearSky(dir, uSunDir, sSmooth, sMie, uLowSun, uSkyChroma);
  sky = softSolarShoulder(sky, 2.8);

  // Rich velvet midnight sky dome gradient (deep indigo zenith -> soft atmospheric horizon glow + lunar dome)
  float nightAmt = max(uNightFactor, uNight);
  if (nightAmt > 0.005) {
    float elevG = clamp(dy, 0.0, 1.0);
    float horizLift = pow(1.0 - elevG, 4.8);
    float midFade = exp(-elevG * 3.8);
    vec3 nightDome = mix(uNightSky, uNightHoriz, horizLift * 0.84 + midFade * 0.16);
    if (uMoonDir.y > 0.0) {
      float cosM = clamp(dot(dir, uMoonDir), 0.0, 1.0);
      float moonDome = pow(cosM, 4.5) * 0.008 + pow(cosM, 26.0) * 0.018;
      nightDome += vec3(0.46, 0.60, 0.88) * (moonDome * (1.0 - uOvercast * 0.80));
    }
    sky += nightDome * nightAmt;
  }

  // Per-circuit city & stadium light-pollution horizon dome (tight glowing horizon hugging the skyline
  // while leaving upper sky deep midnight navy so stars & floodlight beams read crisply)
  if (uCityGlow > 0.005) {
    vec2 dH = normalize(dir.xz + vec2(1e-5));
    float dirBias = mix(1.0, 0.66 + 0.68 * smoothstep(-0.6, 0.95, dot(dH, uCityGlowDir.xy)), uCityGlowDir.z);
    float lowGlow = exp(-max(dy, 0.0) * 11.5) * 0.42;
    float broadDome = exp(-max(dy, 0.0) * 4.4) * 0.095;
    float cloudBounce = 0.78 + 0.36 * uCloudCover;
    sky += uCityGlowColor * (lowGlow + broadDome) * (uCityGlow * dirBias * cloudBounce);
  }

  // Clean Gulf-dusk twilight gradient: luminous golden-apricot sunset horizon fading cleanly into
  // deep cobalt-sapphire twilight zenith + delicate anti-solar Belt of Venus (no muddy brown-violet soup)
  if (uTwilight > 0.005) {
    vec2 dH = normalize(dir.xz + vec2(1e-5));
    vec2 sH = normalize(uSunDir.xz + vec2(1e-5));
    float towardSun = smoothstep(-0.25, 0.95, dot(dH, sH));
    float lowBand = exp(-max(dy, 0.0) * 9.5);
    float midBand = smoothstep(0.01, 0.12, dy) * exp(-max(dy - 0.04, 0.0) * 6.5);
    vec3 sunsetGlow = vec3(0.50, 0.22, 0.095) * lowBand * (0.14 + 0.86 * towardSun);
    vec3 venusBelt = vec3(0.11, 0.078, 0.115) * midBand * (1.0 - 0.65 * towardSun);
    vec3 sapphireZenith = vec3(0.014, 0.032, 0.086) * smoothstep(0.06, 0.55, dy);
    sky += (sunsetGlow + venusBelt + sapphireZenith) * uTwilight;
  }

  // 2. Stars & Moon (rendered before clouds so clouds naturally occlude them)
  if (includeDiscAndStars) {
    sky += evalStarsAndGalaxy(dir);
    sky += evalMoon(dir);
  }

  // 3. High-altitude curved-Earth cirrus
  vec4 cir = evalCirrus(dir);
  sky = mix(sky, cir.rgb, cir.a);

  // 4. Dual-buffered drift-reprojected volumetric cumulus & storm-deck clouds
  float cloudTrans = 1.0;
  if (uCloudCover > 0.005) {
    vec4 clouds = sampleDriftedClouds(uCloudMapA, dir, uDriftA);
    if (uCloudBlend > 0.0005) {
      vec4 cB = sampleDriftedClouds(uCloudMapB, dir, uDriftB);
      clouds = mix(clouds, cB, uCloudBlend);
    }
    cloudTrans = clamp(1.0 - clouds.a, 0.0, 1.0);
    // In full overcast/storm, never let bright clear blue peek cleanly behind thin fissures;
    // instead tint behind-deck sky to cool muted storm upper-stratus light.
    vec3 behindDeck = mix(sky, uDeckLight * vec3(1.18, 1.24, 1.32), max(uStorm * 0.92, smoothstep(0.65, 1.0, uOvercast) * 0.65));
    sky = behindDeck * cloudTrans + clouds.rgb;
  }

  // 4b. Brighter pale silver-grey light band peeking under the low storm base (0..9 deg elevation)
  if (uStorm > 0.01) {
    float az = atan(dir.z, dir.x);
    float azBreak = 0.72 + 0.28 * texture(uSkyNoise, vec2(az * 0.55 + 0.23, 0.31)).r;
    float lowSlot = smoothstep(0.0, 0.020, dy) * exp(-max(dy - 0.020, 0.0) * 16.5);
    vec3 slotCol = uFogColor * vec3(1.42, 1.47, 1.52) * azBreak;
    sky = mix(sky, slotCol, clamp(lowSlot * uStorm * 0.72, 0.0, 0.76));
  }

  // 4c. Distant slanted vertical rain shafts (downpour curtains hanging from dark storm cores to horizon)
  if (uRain > 0.02) {
    float az = atan(dir.z, dir.x);
    float slantAz = az + dy * 0.24 + uTime * 0.003;
    float sWide = texture(uSkyNoise, vec2(slantAz * 1.10, dy * 0.14 + 0.13)).r;
    float sMed = texture(uSkyNoise, vec2(slantAz * 3.35 + 0.41, dy * 0.24 + 0.57)).b;
    float sFine = texture(uSkyNoise, vec2(slantAz * 10.50 - 0.19, dy * 0.42 + 0.21)).g;
    float shaftRaw = sWide * 0.50 + sMed * 0.34 + sFine * 0.16;
    float shaftMask = smoothstep(0.32, 0.72, shaftRaw);
    float shaftVert = (1.0 - smoothstep(0.10, 0.26, dy)) * smoothstep(-0.004, 0.010, dy);
    float shaftAmt = clamp(shaftMask * shaftVert * uRain * 0.82, 0.0, 0.84);
    // Cool mid-grey rain downpour curtains with pale silver mist streaks cutting across the brighter horizon band
    vec3 shaftCol = uFogColor * mix(vec3(0.54, 0.58, 0.63), vec3(0.86, 0.90, 0.94), sFine * 0.65);
    sky = mix(sky, shaftCol, shaftAmt);
  }

  // 4d. Ragged fast-drifting low fractus scud hanging beneath the storm cloud base
  if (uStorm > 0.02) {
    vec4 scud = evalStormScud(dir);
    sky = mix(sky, scud.rgb, scud.a);
    cloudTrans *= 1.0 - scud.a * 0.6;
  }

  // 5. Localized thunderhead sheet illumination (rich electric storm-blue without clipping to white,
  //    so the jagged white bolt & branches pop cleanly against dark backlit storm cells)
  if (uLightningFlash > 0.005) {
    vec2 dH = normalize(dir.xz + vec2(1e-5));
    vec2 lH = normalize(uLightningDir.xz + vec2(1e-5));
    float cosAz = dot(dH, lH);
    float strikeCone = pow(clamp(cosAz, 0.0, 1.0), 5.5);
    float wideCone = pow(clamp(cosAz, 0.0, 1.0), 2.0);
    float hotCore = pow(clamp(cosAz, 0.0, 1.0), 18.0);
    float band = smoothstep(0.02, 0.22, dy) * (1.0 - smoothstep(0.42, 0.88, dy));
    float cloudOcc = 0.22 + 0.78 * (1.0 - cloudTrans);
    // Keep probe IBL kick restrained so foliage/ground stay dramatic storm-dark instead of midday-washed
    float probeDamp = includeDiscAndStars ? 1.0 : 0.28;
    vec3 sheetGlow = vec3(0.24, 0.38, 0.80) * (uLightningFlash * band * (0.02 + 0.14 * wideCone + 0.78 * strikeCone) * cloudOcc * probeDamp);
    vec3 hotPocket = vec3(0.58, 0.78, 1.42) * (uLightningFlash * hotCore * exp(-pow((dy - 0.27) / 0.058, 2.0)) * 1.15 * probeDamp);
    sky += sheetGlow + hotPocket;
  }

  // 6. Crisp limb-darkened solar disc (omitted from reflection probe so IBL stays clean & artifact-free)
  if (includeDiscAndStars) {
    sky += evalSunDisc(dir, cloudTrans);
  }

  // 7. Thin exponential horizon haze (tight to horizon so storm bands, shafts & scud stay crisp above)
  float elev = max(dy, 0.005);
  float tauFog = clamp(uFogDensity * uFogHeight / elev, 0.0, 4.5);
  float fogMix = 1.0 - exp(-tauFog);
  float maxFog = mix(0.65, 0.76, max(uOvercast, uStorm));
  fogMix *= maxFog * (1.0 - smoothstep(0.016, mix(0.18, 0.14, uStorm), dy));
  vec3 hazeCol = uFogColor;
  if (uLightningFlash > 0.005) {
    vec2 dH = normalize(dir.xz + vec2(1e-5));
    vec2 lH = normalize(uLightningDir.xz + vec2(1e-5));
    float hCone = pow(clamp(dot(dH, lH), 0.0, 1.0), 3.5);
    hazeCol = mix(hazeCol, vec3(0.24, 0.34, 0.58), uLightningFlash * (0.04 + 0.22 * hCone));
  }
  sky = mix(sky, hazeCol, clamp(fogMix, 0.0, 0.85));

  // 7b. Blazing jagged multi-forked sky bolt rendered after horizon haze so mist never washes out the plasma core
  if (includeDiscAndStars && uLightningFlash > 0.14 && dy > 0.003 && dy < 0.35) {
    vec2 dH = normalize(dir.xz + vec2(1e-5));
    vec2 lH = normalize(uLightningDir.xz + vec2(1e-5));
    float cosAz = dot(dH, lH);
    if (cosAz > 0.88) {
      float sinAz = dH.x * lH.y - dH.y * lH.x;
      float azAng = asin(clamp(sinAz, -1.0, 1.0));
      // Piecewise sharp zig-zag displacement from multi-frequency noise along altitude
      float j1 = (texture(uSkyNoise, vec2(dy * 2.9 + uLightningDir.x * 1.9, 0.27)).r - 0.5) * 0.046;
      float j2 = (texture(uSkyNoise, vec2(dy * 10.5 + uLightningDir.z * 3.7, 0.63)).b - 0.5) * 0.018;
      float j3 = (texture(uSkyNoise, vec2(dy * 28.0, 0.81)).g - 0.5) * 0.006;
      float mainX = j1 + j2 + j3;
      float mainDist = abs(azAng - mainX);
      float coreW = mix(0.0020, 0.0034, smoothstep(0.0, 0.30, dy));
      float mainCore = exp(-pow(mainDist / coreW, 1.6)) * 24.0;
      float mainHalo = exp(-mainDist / 0.015) * 1.05 + exp(-mainDist / 0.042) * 0.22;

      // Primary left fork branching out at dy = 0.235
      float f1Start = 0.235;
      float f1X = mainX - max(0.0, f1Start - dy) * 0.48 + (texture(uSkyNoise, vec2(dy * 16.0, 0.19)).r - 0.5) * 0.013;
      float f1Dist = abs(azAng - f1X);
      float f1Mask = smoothstep(f1Start + 0.008, f1Start - 0.016, dy) * smoothstep(0.06, 0.105, dy);
      float fork1 = (exp(-pow(f1Dist / (coreW * 0.68), 1.6)) * 14.0 + exp(-f1Dist / 0.010) * 0.55) * f1Mask;

      // Secondary right fork branching out at dy = 0.165
      float f2Start = 0.165;
      float f2X = mainX + max(0.0, f2Start - dy) * 0.42 + (texture(uSkyNoise, vec2(dy * 20.0, 0.73)).b - 0.5) * 0.011;
      float f2Dist = abs(azAng - f2X);
      float f2Mask = smoothstep(f2Start + 0.008, f2Start - 0.015, dy) * smoothstep(0.025, 0.062, dy);
      float fork2 = (exp(-pow(f2Dist / (coreW * 0.60), 1.6)) * 11.0 + exp(-f2Dist / 0.008) * 0.42) * f2Mask;

      float topFade = 1.0 - smoothstep(0.275, 0.345, dy);
      float boltAmp = smoothstep(0.14, 0.80, uLightningFlash) * topFade;
      vec3 coreCol = vec3(1.0, 1.02, 1.25) * (mainCore + fork1 * 0.85 + fork2 * 0.80);
      vec3 haloCol = vec3(0.42, 0.62, 1.45) * (mainHalo + (fork1 + fork2) * 0.08);
      sky += (coreCol + haloCol) * boltAmp;
    }
  }

  // 8. Circuit stadium floodlight banks in the reflection probe only
  //    (keeps the visible dusk/night sky dark and starry while lighting cars & wet road cleanly)
  if (!includeDiscAndStars && uFloodlightProbe > 0.01) {
    float az = atan(dir.z, dir.x);
    // Dusk floodlight banks + soft overhead stadium fill (only when uFloodlightProbe > 0)
    float ringElev = exp(-pow((dy - 0.52) / 0.16, 2.0));
    float banks = pow(max(0.0, cos(az * 4.0 + 0.4)), 12.0) + 0.60 * pow(max(0.0, cos(az * 2.0 - 0.8)), 8.0);
    vec3 duskProbe = vec3(2.35, 2.45, 2.65) * (ringElev * banks)
                   + vec3(0.08, 0.085, 0.105) * smoothstep(0.0, 0.55, dy);

    // Floodlit night probe: very restrained dark-indigo diffuse canopy fill (keeps off-track sand,
    // grass, trees, and unlit facades genuinely dark at night) plus crisp warm-white discrete HDR
    // stadium floodlight bank ribbons so glossy F1 cars & tarmac gleam like a real night broadcast.
    float canopyBand = smoothstep(0.04, 0.34, dy) * (0.58 + 0.42 * smoothstep(0.25, 0.85, dy));
    float hiRing = exp(-pow((dy - 0.66) / 0.050, 2.0));
    float hiBanks = pow(max(0.0, cos(az * 2.0 + 0.35)), 44.0)
                  + 0.85 * pow(max(0.0, cos(az * 2.0 - 1.22)), 44.0);
    float midRing = exp(-pow((dy - 0.34) / 0.044, 2.0));
    float midBanks = pow(max(0.0, cos(az * 3.0 + 0.55)), 54.0);
    float lowRing = exp(-pow((dy - 0.14) / 0.036, 2.0));
    float lowBanks = pow(max(0.0, cos(az * 4.0 + 0.15)), 54.0);
    float zenithSpot = exp(-max(0.0, 1.0 - dy * dy) / 0.022);

    vec3 nightProbe = vec3(7.4, 7.1, 6.6) * (hiRing * hiBanks)
                    + vec3(6.2, 5.9, 5.5) * (midRing * midBanks)
                    + vec3(5.2, 4.8, 4.2) * (lowRing * lowBanks)
                    + vec3(4.4, 4.3, 4.1) * zenithSpot
                    + vec3(0.014, 0.018, 0.030) * canopyBand;

    sky += mix(duskProbe, nightProbe, uNightFactor) * uFloodlightProbe;
  }

  // Smooth horizon seam blend between 0.0 and -0.005
  if (dy < 0.005) {
    float seam = smoothstep(-0.005, 0.005, dy);
    vec3 clearHoriz = mix(uFogColor, uSkyHorizon * 0.65 + uFogColor * 0.35, 0.5);
    vec3 horizRef = mix(clearHoriz, uFogColor, max(uOvercast, uStorm));
    sky = mix(horizRef, sky, seam);
  }

  return max(sky, vec3(0.0));
}
`;

// ---------------------------------------------------------------------------
// 4. SKY_DOME FRAGMENT SHADER (main scene background)
// ---------------------------------------------------------------------------
export const SKY_DOME_FRAG = /* glsl */ `
${SKY_COMMON_GLSL}
${SKY_EVAL_BODY_GLSL}

varying vec3 vWorldDir;

float ditherNoise(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 sky = evaluateSky(vWorldDir, true);

  gl_FragColor = vec4(max(sky, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>

  // Post-sRGB triangular PDF dither eliminates 8-bit quantization banding across clear zenith, dusk, and night skies
  float n1 = ditherNoise(gl_FragCoord.xy);
  float n2 = ditherNoise(gl_FragCoord.xy + vec2(17.0, 53.0));
  gl_FragColor.rgb = max(gl_FragColor.rgb + (n1 - n2) * (0.85 / 255.0), vec3(0.0));
}
`;

// ---------------------------------------------------------------------------
// 5. SKY_PROBE FRAGMENT SHADER (linear HDR cubemap -> PMREM IBL)
// ---------------------------------------------------------------------------
export const SKY_PROBE_FRAG = /* glsl */ `
${SKY_COMMON_GLSL}
${SKY_EVAL_BODY_GLSL}

varying vec3 vWorldDir;

void main() {
  vec3 sky = evaluateSky(vWorldDir, false);
  // Keep daytime/dusk reflection probe firefly-free while letting discrete night stadium HDR banks shine
  sky = min(sky, vec3(mix(6.5, 16.0, uNightFactor)));
  gl_FragColor = vec4(sky * uProbeScale, 1.0);
}
`;

// ---------------------------------------------------------------------------
// 6. INSTANCED VOLUMETRIC FLOODLIGHT PLUMES (1 draw call on high/med, 0 on low)
//    Camera-aligned axial billboard locked to kit_flood_halo heads (aPos/aDir) with
//    a C2-windowed elliptical Gaussian plume that reaches exact 0 well inside the quad.
// ---------------------------------------------------------------------------
export const FLOOD_CONE_VERT = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aDir;
uniform float uConeStrength;

varying vec2 vUv;
varying float vDist;
varying float vSideSin;
varying float vViewUp;
varying float vDrop;

void main() {
  if (uConeStrength <= 0.005) {
    vUv = vec2(0.0);
    vDist = 1e6;
    vSideSin = 0.0;
    vViewUp = 0.0;
    vDrop = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 fwd = normalize(aDir);
  float len = 17.5;
  // Anchor behind luminaire face so the rounded teardrop top wraps softly with no flat top cut
  vec3 p0 = aPos - fwd * 1.2;
  vec3 pm = p0 + fwd * (0.36 * len);
  vec3 toCam = cameraPosition - pm;
  float camDist = length(toCam);
  vec3 viewDir = toCam / max(camDist, 0.001);

  vec3 sideRaw = cross(fwd, viewDir);
  float sideSin = length(sideRaw);
  vec3 refUp = abs(fwd.y) > 0.96 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 side = sideSin > 0.001 ? (sideRaw / sideSin) : normalize(cross(refUp, fwd));

  // True rectangular billboard (constant halfW) so UV interpolation across both triangles
  // has zero trapezoidal diagonal shearing; the fragment shader shapes the soft teardrop.
  float u = position.x;
  float v = clamp(position.y, 0.0, 1.0);
  float halfW = 12.5;
  vec3 wPos = p0 + fwd * (v * len) + side * (u * halfW);

  vUv = vec2(u, v);
  vDist = length(cameraPosition - wPos);
  vSideSin = sideSin;
  vViewUp = abs(viewDir.y);
  vDrop = aPos.y - wPos.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(wPos, 1.0);
}
`;

export const FLOOD_CONE_FRAG = /* glsl */ `
uniform float uConeStrength;
uniform vec3 uConeTint;

varying vec2 vUv;
varying float vDist;
varying float vSideSin;
varying float vViewUp;
varying float vDrop;

void main() {
  if (uConeStrength <= 0.005) discard;
  float u = vUv.x;
  float v = vUv.y;

  // C2 window reaching exact 0 well inside all four quad edges (zero straight border from any camera)
  float winU = smoothstep(0.90, 0.22, abs(u));
  float winV = smoothstep(0.02, 0.22, v) * smoothstep(0.94, 0.28, v);
  float edgeWin = winU * winU * winV * winV;
  if (edgeWin <= 0.0001) discard;

  // True world-meter coordinates (zero diagonal distortion on rectangular quad):
  // xM in [-12.5, +12.5] m across beam, zM in [-1.2, +16.3] m down beam axis
  float xM = u * 12.5;
  float zM = v * 17.5 - 1.2;

  // Smooth elliptical-teardrop Gaussian plume + soft near-head throat + delicate mist skirt
  // (single unified volumetric layer now that kit_flood_beam_core is removed)
  float sigX = mix(2.1, 5.8, smoothstep(-0.5, 13.5, zM));
  vec2 throatEll = vec2(xM / mix(1.6, 3.0, smoothstep(-0.4, 5.2, zM)), (zM - 1.5) / 2.8);
  float throat = 0.58 * exp(-dot(throatEll, throatEll) * 1.55);

  vec2 ell = vec2(xM / sigX, (zM - 4.4) / 5.8);
  float plume = exp(-dot(ell, ell) * 1.38);

  vec2 skirtEll = vec2(xM / (sigX * 1.45), (zM - 6.0) / 6.8);
  float skirt = 0.30 * exp(-dot(skirtEll, skirtEll) * 1.22);

  // Fade out smoothly in mid-air above the track surface so depthTest never cuts a hard road/kerb seam
  float groundFade = smoothstep(13.2, 6.2, vDrop);

  // Physical viewing-angle attenuation (collapses along beam axis; stays soft & natural from helicopter)
  float sideView = smoothstep(0.08, 0.58, vSideSin);
  float overheadSoft = mix(0.50, 1.0, smoothstep(0.92, 0.38, vViewUp));

  float nearFade = smoothstep(5.5, 18.0, vDist);
  float farFade = 1.0 - smoothstep(160.0, 360.0, vDist);

  float alpha = 0.135 * uConeStrength * (throat + plume + skirt) * edgeWin * groundFade * sideView * overheadSoft * nearFade * farFade;
  if (alpha < 0.0006) discard;

  // Warm stadium metal-halide core near head blending into humid atmospheric tint down the shaft
  vec3 col = mix(vec3(1.0, 0.97, 0.90), uConeTint, smoothstep(0.06, 0.72, v));
  gl_FragColor = vec4(col * alpha, 1.0);
}
`;
