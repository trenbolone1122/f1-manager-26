// Shared procedural off-track ground & painted run-off shading for both watched-race (textures.js)
// and driven-game (drive/look/road.js) pipelines. Original procedural GLSL — zero extra texture
// sampler units, quality-gated so low/phone tier stays <= baseline GPU cost.
import * as THREE from 'three';

// Per-circuit ground biome & painted run-off visual profiles (pure rendering hints; zero effect on physics/colliders).
// biome: 0 = lush/temperate park grass, 1 = dry/warm hill grass, 2 = coastal sand dunes + marram, 3 = arid desert sand, 4 = urban concrete/plaza
// soil: RGB tint for worn verge dirt, steep hillside soil/scree, and dry-patch earth
// arid: 0..1 macro dry/parched grass exposure
// service: 1 = perimeter marshal/service road outside permanent circuit walls, 0 = none (tight street corridors)
// runoffPattern: 0 = subtle high-grip wear, 1 = angled FIA stripes, 2 = tricolour red/white/blue stripes (COTA), 3 = crimson/slate abrasive bands (Spa)
// runoffAlt: secondary paint RGB in linear-ish multiplier space (balanced against asphalt base ~0.28..0.34)
const PROFILES = {
  'albert-park':   { biome: 0, soil: [0.46, 0.39, 0.27], arid: 0.26, service: 0, runoffPattern: 0, stripeScale: 0.34, runoffAlt: [0.22, 0.24, 0.25] },
  'shanghai':      { biome: 0, soil: [0.45, 0.38, 0.28], arid: 0.28, service: 1, runoffPattern: 1, stripeScale: 0.32, runoffAlt: [0.36, 0.38, 0.41] },
  'suzuka':        { biome: 0, soil: [0.42, 0.36, 0.26], arid: 0.22, service: 1, runoffPattern: 0, stripeScale: 0.35, runoffAlt: [0.26, 0.27, 0.28] },
  'miami':         { biome: 0, soil: [0.54, 0.46, 0.33], arid: 0.24, service: 0, runoffPattern: 1, stripeScale: 0.30, runoffAlt: [0.16, 0.44, 0.56] },
  'montreal':      { biome: 0, soil: [0.43, 0.37, 0.27], arid: 0.20, service: 0, runoffPattern: 0, stripeScale: 0.34, runoffAlt: [0.24, 0.25, 0.26] },
  'monaco':        { biome: 4, soil: [0.52, 0.47, 0.39], arid: 0.22, service: 0, runoffPattern: 0, stripeScale: 0.34, urbanStyle: 0.5, runoffAlt: [0.30, 0.30, 0.30] },
  'barcelona':     { biome: 1, soil: [0.60, 0.44, 0.29], arid: 0.62, service: 1, runoffPattern: 1, stripeScale: 0.34, runoffAlt: [0.34, 0.33, 0.32] },
  'red-bull-ring': { biome: 0, soil: [0.44, 0.38, 0.28], arid: 0.18, service: 1, runoffPattern: 1, stripeScale: 0.34, runoffAlt: [0.76, 0.75, 0.72] },
  'silverstone':   { biome: 0, soil: [0.42, 0.38, 0.28], arid: 0.22, service: 1, runoffPattern: 1, stripeScale: 0.35, runoffAlt: [0.34, 0.36, 0.38] },
  'spa':           { biome: 0, soil: [0.38, 0.33, 0.25], arid: 0.16, service: 1, runoffPattern: 3, stripeScale: 0.32, runoffAlt: [0.28, 0.25, 0.22] },
  'hungaroring':   { biome: 1, soil: [0.58, 0.48, 0.33], arid: 0.58, service: 1, runoffPattern: 1, stripeScale: 0.34, runoffAlt: [0.34, 0.34, 0.33] },
  'zandvoort':     { biome: 2, soil: [0.76, 0.67, 0.49], arid: 0.78, service: 1, runoffPattern: 0, stripeScale: 0.34, runoffAlt: [0.32, 0.30, 0.28] },
  'monza':         { biome: 0, soil: [0.44, 0.38, 0.27], arid: 0.24, service: 1, runoffPattern: 0, stripeScale: 0.34, runoffAlt: [0.26, 0.27, 0.26] },
  'madring':       { biome: 4, soil: [0.58, 0.49, 0.36], arid: 0.45, service: 0, runoffPattern: 0, stripeScale: 0.34, urbanStyle: 1.0, runoffAlt: [0.32, 0.31, 0.30] },
  'baku':          { biome: 4, soil: [0.56, 0.49, 0.38], arid: 0.40, service: 0, runoffPattern: 0, stripeScale: 0.34, urbanStyle: 0.0, runoffAlt: [0.32, 0.31, 0.29] },
  'sepang':        { biome: 0, soil: [0.52, 0.35, 0.22], arid: 0.24, service: 1, runoffPattern: 0, stripeScale: 0.34, runoffAlt: [0.28, 0.29, 0.30] },
  'marina-bay':    { biome: 4, soil: [0.46, 0.42, 0.34], arid: 0.20, service: 0, runoffPattern: 0, stripeScale: 0.34, urbanStyle: 3.0, runoffAlt: [0.30, 0.31, 0.32] },
  'cota':          { biome: 1, soil: [0.64, 0.56, 0.40], arid: 0.64, service: 1, runoffPattern: 2, stripeScale: 0.26, runoffAlt: [0.16, 0.31, 0.58] },
  'mexico-city':   { biome: 1, soil: [0.54, 0.46, 0.34], arid: 0.46, service: 1, runoffPattern: 1, stripeScale: 0.34, runoffAlt: [0.32, 0.33, 0.34] },
  'interlagos':    { biome: 0, soil: [0.55, 0.34, 0.22], arid: 0.30, service: 1, runoffPattern: 1, stripeScale: 0.34, runoffAlt: [0.68, 0.69, 0.66] },
  'las-vegas':     { biome: 4, soil: [0.62, 0.52, 0.39], arid: 0.55, service: 0, runoffPattern: 0, stripeScale: 0.34, urbanStyle: 2.0, runoffAlt: [0.30, 0.30, 0.31] },
  'lusail':        { biome: 3, soil: [0.70, 0.59, 0.43], arid: 0.92, service: 1, runoffPattern: 1, stripeScale: 0.30, runoffAlt: [0.76, 0.72, 0.64] },
  'yas-marina':    { biome: 3, soil: [0.72, 0.61, 0.45], arid: 0.88, service: 1, runoffPattern: 1, stripeScale: 0.30, runoffAlt: [0.14, 0.36, 0.50] },
  'sakhir':        { biome: 3, soil: [0.68, 0.57, 0.41], arid: 0.94, service: 1, runoffPattern: 1, stripeScale: 0.30, runoffAlt: [0.76, 0.72, 0.64] },
  'jeddah':        { biome: 4, soil: [0.68, 0.58, 0.43], arid: 0.65, service: 0, runoffPattern: 0, stripeScale: 0.34, urbanStyle: 4.0, runoffAlt: [0.34, 0.33, 0.31] },
};

export function groundProfileFor(scn = null, path = null, quality = 'high') {
  const id = scn && scn.id ? scn.id : '';
  const base = PROFILES[id] || {
    biome: scn && scn.ground === 'sand' ? 3 : scn && scn.ground === 'urban' ? 4 : scn && scn.ground === 'dry' ? 1 : 0,
    soil: [0.46, 0.40, 0.29],
    arid: 0.26,
    service: scn && !scn.walls ? 1 : 0,
    runoffPattern: 0,
    stripeScale: 0.34,
    urbanStyle: 0.0,
    runoffAlt: [0.28, 0.29, 0.30],
  };
  const detail = quality === 'low' ? 0.0 : quality === 'med' ? 0.7 : 1.0;
  const h0 = path && typeof path.at === 'function' ? path.at(0).h : 0.35;
  const seed = scn && typeof scn.seed === 'number' ? (scn.seed % 997) * 0.01 : 1.37;
  const uStyle = typeof base.urbanStyle === 'number' ? base.urbanStyle : 0.0;
  return {
    uGroundCfg: new THREE.Vector4(detail, base.biome, h0, base.service),
    uGroundTint: new THREE.Vector4(base.soil[0], base.soil[1], base.soil[2], base.arid),
    uRunoffCfg: new THREE.Vector4(base.runoffPattern, base.stripeScale, uStyle, seed),
    uRunoffAlt: new THREE.Vector3(base.runoffAlt[0], base.runoffAlt[1], base.runoffAlt[2]),
  };
}

// Shared GLSL helpers injected into both textures.js (watched race) and drive/look/road.js (driven game).
// Uses ZERO extra sampler2D uniforms — relies exclusively on already-bound tG, tV, tN, tA, tS (and tC where present).
export const GROUND_DETAIL_GLSL = `
uniform vec4 uGroundCfg;   // x=detail(0 low, 0.7 med, 1 high), y=biome(0 lush,1 dry,2 dunes,3 desert,4 urban), z=mowAngle, w=serviceRoad
uniform vec4 uGroundTint;  // rgb=soil/dry earth tint, a=aridStrength
uniform vec4 uRunoffCfg;   // x=pattern(0 none,1 FIA diag,2 COTA RWB,3 Spa crimson/slate), y=stripeScale, z=urbanStyle(0..4), w=seed
uniform vec3 uRunoffAlt;   // secondary painted run-off stripe colour

float gHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 gHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Smooth value noise + analytical gradient (xy = dN/dp, z = N in 0..1)
vec3 gNoiseGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = gHash21(i);
  float b = gHash21(i + vec2(1.0, 0.0));
  float c = gHash21(i + vec2(0.0, 1.0));
  float d = gHash21(i + vec2(1.0, 1.0));
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;
  float val = a + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
  vec2 grad = du * vec2(k1 + k3 * u.y, k2 + k3 * u.x);
  return vec3(grad, val);
}

vec2 gRot37(vec2 p) {
  return vec2(p.x * 0.7986355 - p.y * 0.6018150, p.x * 0.6018150 + p.y * 0.7986355);
}

// Screen-space derivative anti-aliasing width for periodic stripes (eliminates grazing moire & shimmer)
float gStripeAA(float phase, float minW, float maxW) {
  float fw = fwidth(phase);
  return clamp(max(minW, fw * 1.15), minW, maxW);
}

// Off-track painted run-off aprons: transforms flat vertex-tinted asphalt into weathered FIA high-grip
// striped aprons (Miami, Yas Marina, Spa, COTA, Shanghai, Sakhir, Lusail, etc.) with real aggregate grit & rubber wear.
void applyPaintedRunoff(
  inout vec3 c,
  inout vec2 nAsph,
  inout float rFinal,
  vec3 vColRgb,
  vec2 gp,
  vec4 vM,
  vec3 mac,
  vec3 mac2,
  float paintedMask,
  float viewDist,
  float farF,
  float wearSample
) {
  if (paintedMask < 0.004) return;
  float detail = uGroundCfg.x;
  float pat = uRunoffCfg.x;
  float sc = max(uRunoffCfg.y, 0.15);
  float inside = vM.y;

  // Tame extreme raw vertex RGB (e.g. legacy neon cyan/salmon) into realistic sunlit acrylic FIA paint
  float lum = dot(vColRgb, vec3(0.299, 0.587, 0.114));
  vec3 basePaint = mix(vec3(lum), vColRgb, 0.78);
  basePaint = basePaint / (vec3(1.0) + max(basePaint - vec3(1.15), vec3(0.0)) * 0.55);

  // Asphalt aggregate luminance drives subtle painted-over stone grain
  float asphL = clamp(dot(c, vec3(0.30, 0.56, 0.14)), 0.06, 0.65);
  float grainVar = 0.84 + 0.34 * clamp((asphL - 0.14) / 0.24, 0.0, 1.0);

  vec3 paintCol = basePaint;
  float stripeEdge = 0.0;
  float borderWhite = 0.0;

  if (detail > 0.2 && inside > 0.5 && pat > 0.5) {
    float sCoord = vM.x;
    float dAbs = abs(vM.z);

    if (pat < 1.5) {
      // Pattern 1: angled FIA high-grip diagonal stripes (Miami, Yas Marina, Shanghai, Sakhir, Lusail, etc.)
      float diag = (sCoord * 0.58 + dAbs * 0.82) * sc;
      float aa = gStripeAA(diag * 3.14159265, 0.035, 0.36);
      float sWave = sin(diag * 3.14159265);
      float band = smoothstep(-aa, aa, sWave);
      // Secondary band uses uRunoffAlt, boosted slightly to match base asphalt modulation
      vec3 altTint = uRunoffAlt * 2.15;
      paintCol = mix(altTint, basePaint, band);
      stripeEdge = 1.0 - abs(band * 2.0 - 1.0);
    } else if (pat < 2.5) {
      // Pattern 2: COTA bold red / off-white / navy-blue patriotic apron stripes
      float diag = (sCoord * 0.42 + dAbs * 0.91) * sc;
      float aa = gStripeAA(diag, 0.035, 0.30);
      float cyc = fract(diag * 0.3333333);
      float w1 = smoothstep(0.0, aa * 0.35, cyc) * (1.0 - smoothstep(0.333 - aa * 0.35, 0.333 + aa * 0.35, cyc));
      float w2 = smoothstep(0.333 - aa * 0.35, 0.333 + aa * 0.35, cyc) * (1.0 - smoothstep(0.666 - aa * 0.35, 0.666 + aa * 0.35, cyc));
      float w3 = clamp(1.0 - w1 - w2, 0.0, 1.0);
      vec3 colRed   = vec3(1.68, 0.34, 0.30);
      vec3 colWhite = vec3(1.72, 1.69, 1.62);
      vec3 colBlue  = uRunoffAlt * 2.45;
      paintCol = colRed * w1 + colWhite * w2 + colBlue * w3;
      stripeEdge = clamp((1.0 - max(w1, max(w2, w3))) * 2.5, 0.0, 1.0);
    } else {
      // Pattern 3: Spa weathered crimson & warm charcoal-ochre abrasive bands (no salmon slab)
      float diag = (sCoord * 0.65 - dAbs * 0.76) * sc;
      float aa = gStripeAA(diag * 3.14159265, 0.035, 0.36);
      float band = smoothstep(-aa, aa, sin(diag * 3.14159265));
      vec3 colRed = vec3(1.42, 0.36, 0.30);
      vec3 colSlate = uRunoffAlt * 2.25;
      paintCol = mix(colSlate, colRed, band);
      stripeEdge = 1.0 - abs(band * 2.0 - 1.0);
    }

    // Thin crisp off-white keyline along inner apron boundary (where paintedMask transitions 0.18..0.55)
    borderWhite = smoothstep(0.14, 0.32, paintedMask) * (1.0 - smoothstep(0.42, 0.64, paintedMask));
    paintCol = mix(paintCol, vec3(1.58, 1.56, 1.50), borderWhite * 0.65);
  }

  // Paint weathering: subtle aggregate breakthrough, macro fading, and stray dark tyre lock-up arcs
  float paintFade = (0.86 + 0.24 * mac.g) * (0.91 + 0.18 * mac2.r);
  float scuff = clamp(wearSample * (0.35 + 0.65 * mac.r) * (1.0 - farF * 0.5), 0.0, 0.65);
  // Compute final painted asphalt colour in the space BEFORE diffuseColor *= vColor (so divide out vColRgb safely)
  vec3 safeV = max(vColRgb, vec3(0.06));
  vec3 targetC = vec3(asphL * 0.95) * (paintCol / safeV) * grainVar * paintFade;
  targetC = mix(targetC, c * (0.52 / safeV), scuff * 0.58);

  // Soft edge wear where paintedMask fades into dark run-off tarmac (eliminates MS-Paint razor edge)
  float edgeNoise = (mac.r - 0.5) * 0.16;
  float blendK = smoothstep(0.06, 0.72, paintedMask + edgeNoise * (1.0 - farF * 0.6));
  c = mix(c, targetC, blendK);
  nAsph = mix(nAsph, nAsph * 0.82 + vec2(stripeEdge * 0.06), blendK);
  rFinal = mix(rFinal, clamp(0.68 + 0.18 * mac.b - 0.08 * scuff, 0.54, 0.90), blendK);
}

// Multi-scale grass & meadow (both inside barriers and across open terrain out to the horizon).
// Includes mowing stripes, biome colour variation, verge dirt transitions, steep hillside soil,
// perimeter marshal service roads, coastal marram dunes, and two-scale normal perturbation.
void evalGrassGround(
  vec2 gp,
  vec4 vM,
  vec3 wNorm,
  vec3 gw,
  float viewDist,
  float farF,
  float farF2,
  vec3 mac,
  vec3 mac2,
  vec3 mac3,
  sampler2D tG,
  out vec3 outCol,
  out vec2 outNxy,
  out float outRough
) {
  float detail = uGroundCfg.x;
  float biome = uGroundCfg.y;
  float mowAng = uGroundCfg.z;
  float hasSvc = uGroundCfg.w;
  vec3 soilCol = uGroundTint.rgb;
  vec3 soilLin = soilCol * soilCol;
  float aridK = uGroundTint.a;

  vec2 uvG1 = (gp + (mac.rg - 0.5) * 2.2) * 0.25;
  vec3 cg1 = texture2D(tG, uvG1).rgb;

  // Low/phone fast path: minimal texture fetches + cheap band-limited micro-turf grain so low tier never looks flat
  if (detail < 0.25) {
    vec3 gAvg = texture2D(tG, uvG1, 6.5).rgb;
    vec3 c = mix(cg1, gAvg, farF * 0.55);
    float luma = dot(c, vec3(0.30, 0.56, 0.14));
    c = mix(c, vec3(luma) * vec3(0.93, 1.01, 0.90), 0.24);
    float fDxL = length(dFdx(gp));
    float fDyL = length(dFdy(gp));
    float footL = clamp(min(fDxL, fDyL) * 0.78 + max(fDxL, fDyL) * 0.22, viewDist * 0.0006, viewDist * 0.10);
    float bMicroL = (1.0 - smoothstep(0.055, 0.22, footL)) * (1.0 - smoothstep(18.0, 48.0, viewDist));
    vec3 ngL = bMicroL > 0.005 ? gNoiseGrad(gp * 8.2 + (mac.rg - 0.5) * 1.6) : vec3(0.0, 0.0, 0.5);
    float microL = (ngL.z - 0.5) * 0.52 * bMicroL;
    c *= 1.0 + microL;
    float dryMaskL = clamp(mac2.r * (0.34 + 0.55 * aridK), 0.0, 0.85) * mix(1.0, 0.30, vM.y * (1.0 - aridK));
    c = mix(c, c * vec3(1.14, 1.03, 0.76), dryMaskL);
    c *= (0.88 + 0.24 * mac.g) * (0.91 + 0.18 * mac3.b);
    float mowIn = smoothstep(-0.18, 0.18, sin(vM.x * 0.5236));
    c *= 1.0 + vM.y * (mowIn - 0.5) * 0.11;
    outCol = c;
    outNxy = ngL.xy * (0.32 * bMicroL);
    outRough = clamp(0.88 - microL * 0.24, 0.72, 0.96);
    return;
  }

  // Two-scale rotated grass albedo + far landscape tapestry (never flattens to constant gAvg at TV/Heli)
  vec2 gpR = gRot37(gp);
  vec2 gpR2 = vec2(gp.x * 0.4848096 - gp.y * 0.8746197, gp.x * 0.8746197 + gp.y * 0.4848096); // 61 deg prime rotation
  vec2 uvG2 = gpR * 0.054 + vec2(0.13, 0.27) + (mac2.rg - 0.5) * 0.52;
  vec3 cg2 = texture2D(tG, uvG2).rgb;
  vec3 cg2Far = texture2D(tG, uvG2 * 0.37 + 0.19, 3.0).rgb;
  vec3 cgMid = mix(cg2, cg2Far, farF2 * 0.72);
  vec3 cg = mix(cg1, cgMid, 0.34 + 0.48 * farF);

  // Screen-space pixel footprint band-limiting (strongly anisotropy-aware so 2..15 m chase grazing keeps razor-crisp fine grain)
  float fDx = length(dFdx(gp));
  float fDy = length(dFdy(gp));
  float foot = clamp(min(fDx, fDy) * 0.78 + max(fDx, fDy) * 0.22, viewDist * 0.0005, viewDist * 0.08);
  float bMicro2 = (1.0 - smoothstep(0.026, 0.095, foot)) * (1.0 - smoothstep(14.0, 32.0, viewDist));
  float bMicro1 = (1.0 - smoothstep(0.062, 0.21, foot)) * (1.0 - smoothstep(26.0, 58.0, viewDist));
  float bMid    = (1.0 - smoothstep(0.13, 0.38, foot)) * (1.0 - smoothstep(38.0, 86.0, viewDist));
  float bFine   = (1.0 - smoothstep(0.24, 0.68, foot)) * (1.0 - smoothstep(52.0, 120.0, viewDist));
  float bTuft   = (1.0 - smoothstep(0.45, 1.25, foot)) * (1.0 - smoothstep(75.0, 185.0, viewDist));
  float bClump  = (1.0 - smoothstep(1.10, 3.20, foot)) * (1.0 - smoothstep(130.0, 340.0, viewDist));
  float closeF  = 1.0 - smoothstep(4.0, 44.0, viewDist);
  float medF    = 1.0 - smoothstep(35.0, 280.0, viewDist);

  // Trackside anisotropic mown-turf grain (stays crisp across 12..90 m chase grazing angles with zero shimmer)
  vec2 rowCoord = vec2(vM.x * 0.21, vM.z * 1.48);
  float rowFoot = min(length(dFdx(rowCoord)), length(dFdy(rowCoord))) * 0.72 + max(length(dFdx(rowCoord)), length(dFdy(rowCoord))) * 0.28;
  float bRow = vM.y * (1.0 - smoothstep(0.32, 0.96, rowFoot)) * (1.0 - smoothstep(75.0, 150.0, viewDist));

  // Multi-scale non-tiling analytical turf noise & gradients: 3.4 cm blade thatch, 8 cm turf grain, 19 cm weave (2..15 m hero!), 48 cm tufts, clumps
  vec3 ngMicro1 = bMicro1 > 0.004 ? gNoiseGrad(gp * 12.6 + (mac.rg - 0.5) * 2.4) : vec3(0.0, 0.0, 0.5);
  vec3 ngMicro2 = bMicro2 > 0.004 ? gNoiseGrad(gpR * 29.0 + ngMicro1.xy * 0.46) : vec3(0.0, 0.0, 0.5);
  vec3 ngMid    = bMid    > 0.004 ? gNoiseGrad(gpR2 * 5.2 + (mac2.rg - 0.5) * 1.8) : vec3(0.0, 0.0, 0.5);
  vec3 ngFine   = gNoiseGrad(gp * 2.15 + (mac.rg - 0.5) * 1.4);
  vec3 ngTuft   = gNoiseGrad(gpR * 0.76 + mac.rg * 0.95);
  vec3 ngClump  = gNoiseGrad(gp * 0.24 + mac2.rg * 0.85);
  vec3 ngRow    = bRow > 0.004 ? gNoiseGrad(rowCoord + (mac.rg - 0.5) * 0.65) : vec3(0.0, 0.0, 0.5);

  // De-neonize raw grass into broadcast-natural European olive-emerald turf (harmonized with forest canopy)
  float luma = dot(cg, vec3(0.30, 0.56, 0.14));
  cg = mix(cg, vec3(luma) * vec3(0.93, 1.01, 0.90), 0.26);

  // Crisp high-frequency blade-thatch & 2..15 m turf-grain albedo breakup (zero mean shift so near/far brightness stays locked)
  float microVal = (ngMicro1.z - 0.5) * 0.62 * bMicro1
                 + (ngMicro2.z - 0.5) * 0.68 * bMicro2
                 + (ngMid.z    - 0.5) * 0.54 * bMid;
  float tuftVal  = microVal
                 + (ngFine.z  - 0.5) * 0.34 * bFine
                 + (ngTuft.z  - 0.5) * 0.28 * bTuft
                 + (ngClump.z - 0.5) * 0.20 * bClump
                 + (ngRow.z   - 0.5) * 0.28 * bRow;
  cg *= 1.0 + clamp(tuftVal * 0.84, -0.42, 0.42);
  // Subtle micro chroma: shaded thatch hollows cool deep olive, sunlit blade tips fresh olive-green (zero pale washout)
  cg *= mix(vec3(0.91, 0.98, 0.93), vec3(1.04, 1.02, 0.92), clamp(0.5 + tuftVal * 1.05, 0.0, 1.0));

  // Large-scale subtle organic variation (~110..280 m domain-warped sweeps; never blotchy or regular from TV tower)
  vec3 patchN = gNoiseGrad(gpR * 0.0095 + (mac3.rg - 0.5) * 1.35 + vec2(uRunoffCfg.w, -uRunoffCfg.w * 0.7));
  vec3 fieldN = gNoiseGrad(gp * 0.0036 + (mac2.gr - 0.5) * 0.85 + vec2(3.1, 7.4));
  float dryPatch = smoothstep(0.32, 0.84, mac2.r * 0.42 + patchN.z * 0.34 + fieldN.z * 0.24);
  float dryZoneK = mix(1.0, 0.28, vM.y * (1.0 - aridK));
  vec3 warmDry = mix(cg * vec3(1.16, 1.05, 0.74), soilLin * (0.40 + 0.34 * cg.g), aridK * 0.44);
  cg = mix(cg, warmDry, dryPatch * dryZoneK * (0.28 + 0.50 * aridK));
  // Gentle damp lush sweeps in low/moist zones
  float lushPatch = smoothstep(0.48, 0.84, mac.g * 0.44 + (1.0 - patchN.z) * 0.56) * (1.0 - aridK * 0.65);
  cg = mix(cg, cg * vec3(0.84, 0.93, 0.83), lushPatch * 0.30);
  cg *= (0.89 + 0.22 * mac.g) * (0.91 + 0.18 * mac3.b) * (0.92 + 0.16 * fieldN.z);

  // Band-limited multi-scale analytical normal perturbation (crisp 3.4 cm..20 cm turf grain at 2..15 m + mid relief)
  vec2 gMicro2W = vec2(ngMicro2.x * 0.7986355 + ngMicro2.y * 0.6018150, -ngMicro2.x * 0.6018150 + ngMicro2.y * 0.7986355);
  vec2 gMidW    = vec2(ngMid.x * 0.4848096 + ngMid.y * 0.8746197, -ngMid.x * 0.8746197 + ngMid.y * 0.4848096);
  vec2 gTuftW   = vec2(ngTuft.x * 0.7986355 + ngTuft.y * 0.6018150, -ngTuft.x * 0.6018150 + ngTuft.y * 0.7986355);
  vec2 nGrass = ngMicro1.xy * (0.54 * bMicro1)
              + gMicro2W * (0.50 * bMicro2)
              + gMidW * (0.46 * bMid)
              + ngFine.xy * (0.34 * bFine)
              + gTuftW * (0.30 * bTuft)
              + ngClump.xy * (0.20 * bClump)
              + ngRow.xy * (0.30 * bRow)
              + patchN.xy * (0.06 * medF);

  // Steep hillside slope factor (used to suppress mowing stripes & service roads on embankments and expose cut-bank earth)
  float slopeK = clamp((0.948 - wNorm.y) / 0.16, 0.0, 1.0);

  // Mowing stripes: inside barriers along track station s, AND outside barriers on flat manicured infield/park zones
  float mowWeight = biome < 1.5 ? (1.0 - aridK * 0.30) : 0.0;
  float mowDirSign = 0.0;
  if (mowWeight > 0.01) {
    float mowPhaseIn = vM.x * 0.5236;
    float aaIn = gStripeAA(mowPhaseIn, 0.14, 0.56);
    float mowIn = smoothstep(-aaIn, aaIn, sin(mowPhaseIn)) * 2.0 - 1.0;
    // Outside barriers: circuit-aligned manicured infield/paddock blocks (dTrack = vM.x when vM.y < 0.5)
    float dOut = vM.x;
    float csM = cos(mowAng), snM = sin(mowAng);
    vec2 mp = vec2(gp.x * csM - gp.y * snM, gp.x * snM + gp.y * csM);
    // Alternate stripe direction per ~90 m field block so aerial shots read like real maintained park sections
    vec2 blkId = floor(mp / 92.0);
    float blkH = gHash21(blkId + uRunoffCfg.w);
    float mowCoord = blkH > 0.5 ? mp.x : mp.y;
    float mowPhaseOut = mowCoord * 0.4488;
    float aaOut = gStripeAA(mowPhaseOut, 0.16, 0.56);
    float mowOutRaw = smoothstep(-aaOut, aaOut, sin(mowPhaseOut)) * 2.0 - 1.0; // 7 m mower passes
    float flatMow = smoothstep(0.9935, 0.9992, wNorm.y);
    float outfieldMask = (1.0 - smoothstep(32.0, 88.0, dOut)) * smoothstep(0.08, 0.35, blkH) * (1.0 - vM.y) * flatMow;
    float mowFadeFar = 1.0 - smoothstep(260.0, 720.0, viewDist);
    // Subtle realistic broadcast mower bands (never high-contrast stripes from TV tower)
    float mowAmt = (vM.y * mowIn * 0.115 + outfieldMask * mowOutRaw * 0.085) * mowWeight * mowFadeFar;
    cg *= 1.0 + mowAmt;
    // Subtle directional blade-lay hue shift
    float layHue = clamp((vM.y * mowIn + outfieldMask * mowOutRaw * 0.72) * mowWeight * mowFadeFar, -1.0, 1.0);
    cg *= mix(vec3(0.976, 0.998, 0.990), vec3(1.022, 1.008, 0.962), 0.5 + 0.5 * layHue);
    // Directional blade lay tilts grazing reflection & sun catchlight per pass
    mowDirSign = (vM.y * mowIn + outfieldMask * mowOutRaw) * mowWeight * (0.45 + 0.55 * medF);
    nGrass += vec2(csM, snM) * (mowDirSign * 0.14);
  }

  // Fine-grained turf roughness breakup (matte soil hollows 0.94 vs waxy leaf flecks 0.68) + Toksvig anti-shimmer
  float sheenMask = clamp(0.50 + 0.24 * mowDirSign + 0.42 * microVal + 0.22 * (ngTuft.z - 0.5) * bTuft + 0.20 * (ngRow.z - 0.5) * bRow, 0.0, 1.0);
  float lushFactor = (1.0 - aridK * 0.60) * (1.0 - dryPatch * 0.50);
  float baseRough = mix(0.94, 0.66, sheenMask * (0.38 + 0.62 * lushFactor));
  float toksvig = (1.0 - bMicro2) * 0.02 + (1.0 - bMicro1) * 0.03 + (1.0 - bMid) * 0.03 + (1.0 - bFine) * 0.03 + (1.0 - bTuft) * 0.04 + (1.0 - bClump) * 0.04;
  float rough = clamp(baseRough + toksvig, 0.66, 0.96);

  // Coastal dune / marram grass mode (Zandvoort): golden beach sand showing through clumpy sage-olive marram tussocks
  if (biome > 1.5 && biome < 2.5) {
    float tuft = smoothstep(0.32, 0.72, mac.g * 0.46 + ngClump.z * 0.34 + patchN.z * 0.20);
    float ripPhase = gp.x * 2.8 + gp.y * 1.1 + (mac.r - 0.5) * 4.5;
    float rip = sin(ripPhase);
    vec3 duneSand = vec3(0.56, 0.49, 0.36) * (0.90 + 0.20 * mac2.g) * (0.93 + 0.07 * rip);
    vec3 marram = cg * vec3(0.86, 0.90, 0.72);
    cg = mix(duneSand, marram, tuft * 0.68);
    nGrass = mix(vec2(cos(ripPhase) * 0.22 * bFine, cos(ripPhase) * 0.08 * bFine), nGrass * 1.15, tuft);
    rough = mix(0.88, 0.94, tuft);
  }

  // Verge dirt/wear transition right at tarmac/kerb edge & gravel edge (eliminates razor-cut billiard cloth edge)
  float edgeTarmac = clamp(gw.x * gw.y * 4.0, 0.0, 1.0);
  float edgeGravel = clamp(gw.z * gw.y * 4.0, 0.0, 1.0);
  float vergeWear = clamp(max(edgeTarmac, edgeGravel * 0.88) * (0.68 + 0.55 * mac.r), 0.0, 1.0);
  vec3 dirtVerge = soilLin * (0.26 + 0.20 * mac.r + 0.08 * ngFine.z);
  cg = mix(cg, dirtVerge, vergeWear * 0.74);
  nGrass += ngFine.xy * (0.28 * vergeWear * bFine);
  rough = mix(rough, 0.93, vergeWear * 0.65);

  // Steep hillside cut-bank soil/scree exposure (Suzuka, Spa, Red Bull Ring, Interlagos, Barcelona, Hungaroring)
  float bankSoil = smoothstep(0.18, 0.78, slopeK + (mac.r - 0.5) * 0.30);
  cg = mix(cg, soilLin * (0.32 + 0.22 * mac2.r + 0.12 * ngClump.z), bankSoil * 0.54);
  nGrass += ngClump.xy * (0.28 * bankSoil * medF);
  rough = mix(rough, 0.93, bankSoil * 0.70);

  // Trackside barrier-base contact AO & unmown verge edge (vM.w carries wallProx 0..1 from ribbon.js)
  if (vM.y > 0.5 && vM.w > 0.004) {
    float wp = clamp(vM.w, 0.0, 1.0);
    float aoNoise = 0.84 + 0.30 * mac.r;
    float contactAO = pow(wp, 1.6) * 0.44 + wp * 0.14;
    cg = mix(cg, cg * vec3(0.76, 0.82, 0.74), wp * 0.40);
    cg = mix(cg, dirtVerge * 0.68, pow(wp, 2.2) * (0.28 + 0.20 * mac.r));
    cg *= 1.0 - clamp(contactAO * aoNoise, 0.0, 0.56);
    rough = mix(rough, 0.94, wp * 0.70);
  }

  // Outside barriers (vM.y < 0.5): dark barrier-foot contact crease + subtle earth shoulder + slope-gated marshal service road
  if (vM.y < 0.5) {
    float dOut = vM.x;
    // Contact occlusion crease right behind the barrier footing (0..2.5 m)
    float wallShadow = (1.0 - smoothstep(0.0, 2.5, dOut)) * (0.82 + 0.32 * mac.r);
    cg *= 1.0 - clamp(wallShadow * 0.42, 0.0, 0.48);
    // Subtle worn earth shoulder behind the barrier
    float wallFoot = (1.0 - smoothstep(0.0, 3.8, dOut)) * (0.50 + 0.45 * mac.r);
    cg = mix(cg, dirtVerge * 0.78, wallFoot * 0.44);
    rough = mix(rough, 0.94, wallShadow * 0.65);

    // Compacted perimeter marshal / service road (dOut ~ 8.5..13.0 m on permanent circuits; fades off steep mounds)
    if (hasSvc > 0.5) {
      float flatRoad = 1.0 - smoothstep(0.16, 0.52, slopeK);
      float rdDist = abs(dOut - 10.6);
      float rdBody = 1.0 - smoothstep(1.6, 2.35, rdDist);
      float rdShoulder = (1.0 - smoothstep(1.9, 3.6, rdDist)) * (1.0 - rdBody);
      // Organic gate breaks so service road looks integrated with access tracks & terrain
      float rdGate = smoothstep(0.18, 0.42, mac3.g * 0.7 + fieldN.z * 0.3);
      float rdM = rdBody * rdGate * flatRoad;
      float shM = rdShoulder * rdGate * flatRoad;
      // Twin compacted vehicle tyre tracks down the service road
      float tdt = abs(rdDist - 0.75) * 2.6;
      float twinTrack = exp(-(tdt * tdt));
      vec3 svcCol = mix(vec3(0.088, 0.089, 0.086), soilLin * 0.34, 0.28 + 0.36 * aridK);
      svcCol *= (0.86 + 0.24 * mac.r) * (1.0 - 0.18 * twinTrack);
      cg = mix(cg, dirtVerge * 0.88, shM * 0.56);
      cg = mix(cg, svcCol, rdM * 0.88);
      nGrass = mix(nGrass, ngFine.xy * 0.12 * closeF, rdM);
      rough = mix(rough, 0.84, rdM);
    }

    // Damp darkened shoreline bank near water (vM.z carries shore proximity 0..1)
    if (vM.z > 0.01) {
      float sh = clamp(vM.z, 0.0, 1.0);
      cg = mix(cg, dirtVerge * 0.64, sh * 0.62);
      rough = mix(rough, 0.58, sh * 0.55);
    }
  }

  outCol = cg;
  outNxy = clamp(nGrass * detail, vec2(-0.74), vec2(0.74));
  outRough = rough;
}

// Multi-scale gravel traps (stone grain, deep raked furrows, curved twin-wheel tyre ruts)
// AND desert/coastal dune sand (two-scale wind ripples, rocky crust scatter, perimeter tracks).
void evalGravelSandGround(
  vec2 gp,
  vec4 vM,
  vec3 wNorm,
  vec3 gw,
  float aridFrac,
  float viewDist,
  float farF,
  float farF2,
  vec3 mac,
  vec3 mac2,
  vec3 mac3,
  sampler2D tV,
  out vec3 outCol,
  out vec2 outNxy,
  out float outRough
) {
  float detail = uGroundCfg.x;
  float biome = uGroundCfg.y;
  float hasSvc = uGroundCfg.w;
  vec3 soilCol = uGroundTint.rgb;
  // Desert/dune sand when outside barriers on desert/dune circuits, or on arid verge override
  float isDesert = max(aridFrac, (1.0 - vM.y) * smoothstep(1.5, 2.5, biome));
  float isDuneCoast = (1.0 - vM.y) * smoothstep(1.5, 2.0, biome) * (1.0 - smoothstep(2.2, 2.8, biome));

  vec2 uvV1 = gp * mix(0.56, 0.30, isDesert);
  vec3 cv1 = texture2D(tV, uvV1).rgb;

  // Low/phone fast path: 1-tap gravel/sand with improved rake/dune contrast, <= baseline cost
  if (detail < 0.25) {
    vec3 c = mix(cv1, texture2D(tV, uvV1, 4.5).rgb, farF * 0.55);
    float rake = mix(0.92 + 0.08 * sin(vM.z * 8.2 + mac.r * 2.4), 0.94 + 0.06 * sin(gp.x * 0.25 + gp.y * 0.14 + mac.r * 3.0), isDesert);
    c *= (0.84 + 0.30 * mac.r) * rake;
    if (aridFrac > 0.01) c *= mix(vec3(1.0), vec3(1.12, 0.98, 0.78), aridFrac);
    outCol = c;
    outNxy = vec2(0.0);
    outRough = 0.92;
    return;
  }

  float closeF = 1.0 - smoothstep(4.5, 44.0, viewDist);
  float medF = 1.0 - smoothstep(35.0, 280.0, viewDist);
  vec2 gpR = gRot37(gp);

  // Two-scale anti-tiling pebble/sand texture (keeps crisp grain at TV/Heli instead of lod 6-8 putty!)
  vec2 uvV2 = gpR * mix(0.17, 0.085, isDesert) + vec2(0.23, 0.41);
  vec3 cv2 = texture2D(tV, uvV2).rgb;
  vec3 cvFar = texture2D(tV, uvV2 * 0.45 + 0.11, 2.2).rgb;
  vec3 cv = mix(cv1, mix(cv2, cvFar, farF2 * 0.65), 0.32 + 0.44 * farF);

  vec3 nGrain = gNoiseGrad(gp * mix(3.8, 2.1, isDesert));
  vec3 nMed   = gNoiseGrad(gpR * 0.32 + mac.rg * 0.8);
  vec2 nOut = vec2(0.0);
  float rough = 0.93;

  if (isDesert < 0.5) {
    // ---- GRAVEL TRAP: multi-tone river pebbles + two-scale raked furrows + curved twin-wheel tyre ruts ----
    // Crisp mineral speckle so pebbles visibly read at both close chase and elevated TV angles
    float speck = gHash21(floor(gp * 6.5));
    float stoneTone = 0.78 + 0.42 * nGrain.z + (speck - 0.5) * 0.30 * closeF;
    cv *= stoneTone;
    // Slight warm/cool mineral variation between stones
    cv = mix(cv, cv * vec3(0.88, 0.93, 1.05), smoothstep(0.52, 0.84, nMed.z) * 0.34);
    cv *= (0.84 + 0.32 * mac.r) * (0.90 + 0.20 * mac2.g);

    // Two-scale raked furrows parallel to track: 0.85 m tine furrows (chase/TV) + 2.4 m tractor-rake passes (TV/heli)
    float rakeFade = 1.0 - smoothstep(180.0, 520.0, viewDist);
    float rPhase = vM.z * 7.4 + (mac.r - 0.5) * 2.0 + (nMed.z - 0.5) * 0.5;
    float rBroad = vM.z * 2.6 + (mac2.r - 0.5) * 1.4;
    float rSin = sin(rPhase);
    float rCos = cos(rPhase);
    float rakeShade = 1.0 + (rSin * 0.20 * (0.45 + 0.55 * medF) + sin(rBroad) * 0.11) * rakeFade;
    vec2 rakeN = vec2(rCos, rCos * 0.35) * (0.46 * (0.40 + 0.60 * medF) * rakeFade);

    // Deterministic curved twin-wheel tyre ruts running through ~55% of gravel trap lengths
    float cellId = floor(vM.x / 56.0);
    float cellR = gHash21(vec2(cellId, sign(vM.z) * 13.7 + uRunoffCfg.w));
    float rutMask = 0.0;
    float rutLip = 0.0;
    if (vM.y > 0.5 && cellR < 0.58) {
      float locS = fract(vM.x / 56.0); // 0..1 along this 56 m section
      float dAbs = abs(vM.z);
      // Curved trajectory entering around d=10..15 m and arcing deeper into trap by +5..13 m
      float entryD = 10.0 + 5.0 * gHash21(vec2(cellId + 7.1, 2.3));
      float arc = sin(locS * 3.14159265);
      float rutCenter = entryD + arc * (5.0 + 8.0 * fract(cellR * 17.3));
      float dToRut = abs(dAbs - rutCenter);
      // Twin tyres spaced 1.7 m apart (0.85 m half-track)
      float tPair = abs(dToRut - 0.85);
      float envS = smoothstep(0.05, 0.22, locS) * (1.0 - smoothstep(0.78, 0.95, locS));
      rutMask = (1.0 - smoothstep(0.20, 0.46, tPair)) * envS;
      rutLip = smoothstep(0.32, 0.52, tPair) * (1.0 - smoothstep(0.52, 0.84, tPair)) * envS;
    }

    // Inside tyre ruts: rakes are churned away and deeper damp under-pebbles darken the groove
    cv *= mix(rakeShade, 0.60, rutMask);
    cv *= 1.0 + rutLip * 0.16;
    nOut = mix(rakeN, vec2(0.0), rutMask * 0.85) + nGrain.xy * (0.44 * closeF) + nMed.xy * (0.18 * medF);
    nOut += vec2(rutLip * 0.34, -rutMask * 0.26) * medF;

    // Subtle recessed edge shadow where gravel meets asphalt/grass
    float edgeLip = clamp(gw.z * (gw.x + gw.y) * 4.0, 0.0, 1.0);
    cv *= 1.0 - 0.24 * edgeLip;
    rough = mix(0.94, 0.82, rutMask * 0.65);
  } else {
    // ---- DESERT & COASTAL DUNE SAND: two-scale wind ripples + rock/shale scatter + caliche streaks ----
    // Wind direction per circuit
    float wAng = uGroundCfg.z + 0.72;
    vec2 wDir = vec2(cos(wAng), sin(wAng));
    vec2 wPerp = vec2(-wDir.y, wDir.x);
    float alongW = dot(gp, wDir);
    float crossW = dot(gp, wPerp);

    // Fine aeolian wind ripples (0.62 m wavelength, gently meandering)
    float fineRipPhase = alongW * 10.1 + sin(crossW * 0.42 + mac.r * 5.2) * 2.4 + mac.g * 3.1;
    float fineRip = sin(fineRipPhase);
    float fineRipSlope = cos(fineRipPhase);

    // Macro sweeping desert dune sheets (24 m wavelength, visible from 500 m heli!)
    float macroRipPhase = alongW * 0.26 + (mac2.r - 0.5) * 4.5 + sin(crossW * 0.045) * 1.8;
    float macroRip = sin(macroRipPhase);
    float macroRipSlope = cos(macroRipPhase);

    // Desert shale / rocky gravel scatter patches + pale alkali caliche flats
    float rockPatch = smoothstep(0.56, 0.82, mac2.r * 0.56 + mac.b * 0.26 + nMed.z * 0.18) * (1.0 - isDuneCoast * 0.75);
    float caliche = smoothstep(0.64, 0.88, mac3.b * 0.62 + (1.0 - mac.g) * 0.38) * (1.0 - isDuneCoast);
    float steepRock = clamp((0.975 - wNorm.y) / 0.12, 0.0, 1.0);
    rockPatch = clamp(rockPatch + steepRock * 0.55, 0.0, 1.0);

    // Base sand albedo modulation
    cv *= (0.84 + 0.32 * mac.r) * (0.86 + 0.28 * mac2.g) * (0.88 + 0.24 * mac3.b);
    cv *= 1.0 + fineRip * 0.105 * closeF + macroRip * 0.145 * (1.0 - farF2 * 0.28);

    // Blend desert rocky gravel crust (darker cooler brown-grey pebbles) and pale alkali salt streaks
    vec3 rockCol = soilCol * vec3(0.50, 0.48, 0.44) * (0.74 + 0.50 * nGrain.z);
    vec3 saltCol = soilCol * vec3(1.10, 1.05, 0.96);
    cv = mix(cv, rockCol, rockPatch * 0.64);
    cv = mix(cv, saltCol, caliche * 0.34);

    // Coastal Dutch sand dunes (Zandvoort): bright warm beach sand with scattered marram tussocks
    if (isDuneCoast > 0.05) {
      float marram = smoothstep(0.42, 0.74, mac.g * 0.48 + nMed.z * 0.34 + mac2.b * 0.18);
      vec3 coastalSand = cv * vec3(1.05, 1.01, 0.90);
      vec3 marramCol = vec3(0.26, 0.33, 0.18) * (0.78 + 0.42 * nGrain.z);
      cv = mix(cv, mix(coastalSand, marramCol, marram * 0.55), isDuneCoast);
    }

    // Arid trackside verge tint match (desert strips inside barriers)
    if (aridFrac > 0.01) {
      cv *= mix(vec3(1.0), vec3(1.10, 0.97, 0.78), aridFrac);
    }

    // Compacted perimeter desert track outside walls (dTrack = vM.x when vM.y < 0.5)
    if (vM.y < 0.5 && hasSvc > 0.5) {
      float dOut = vM.x;
      float wallFoot = (1.0 - smoothstep(0.0, 4.5, dOut)) * 0.22;
      cv *= 1.0 - wallFoot;
      float rdDist = abs(dOut - 11.5);
      float rdM = (1.0 - smoothstep(1.8, 2.8, rdDist)) * smoothstep(0.22, 0.48, mac3.g);
      vec3 svcCol = soilCol * vec3(0.46, 0.45, 0.42) * (0.88 + 0.22 * mac.r);
      cv = mix(cv, svcCol, rdM * 0.72);
    }

    // Damp shore darkening near water
    if (vM.y < 0.5 && vM.z > 0.01) {
      float sh = clamp(vM.z, 0.0, 1.0);
      cv *= 1.0 - 0.38 * sh;
      rough = mix(rough, 0.52, sh * 0.65);
    }

    nOut = wDir * (fineRipSlope * 0.26 * closeF + macroRipSlope * 0.24 * (0.35 + 0.65 * medF))
         + nGrain.xy * (0.24 * closeF * (0.6 + 0.8 * rockPatch))
         + nMed.xy * (0.16 * medF);
    rough = mix(rough, 0.96, rockPatch * 0.5);
  }

  // Trackside barrier-base contact AO on gravel traps & desert sand verges (vM.w carries wallProx 0..1)
  if (vM.y > 0.5 && vM.w > 0.004) {
    float wp = clamp(vM.w, 0.0, 1.0);
    float aoNoise = 0.85 + 0.28 * mac.r;
    float contactAO = pow(wp, 1.65) * 0.38 + wp * 0.11;
    cv *= 1.0 - clamp(contactAO * aoNoise, 0.0, 0.48);
    rough = mix(rough, 0.96, wp * 0.50);
  }

  outCol = cv;
  outNxy = clamp(nOut * detail, vec2(-0.55), vec2(0.55));
  outRough = rough;
}

// Urban open-terrain city ground: procedural street/avenue grid with rounded kerbs, lane paint,
// zebra crosswalks, sidewalks with flagstone joints, plaza paving bands, tree-pit & pocket-park
// planter squares, surface parking bays, storm drains, manholes & utility patches.
// Applies strictly where gw.x > 0 && vM.y < 0.5 (never touches racing tarmac or inside-barrier run-off).
void evalUrbanApronGround(
  inout vec3 c,
  inout vec2 nAsph,
  inout float rFinal,
  vec3 vColRgb,
  vec3 wp,
  vec4 vM,
  vec3 wNorm,
  float viewDist,
  float farF,
  float farF2,
  vec3 mac,
  vec3 mac2,
  vec3 mac3
) {
  if (vM.y > 0.5) return; // strictly open terrain outside track walls
  vec2 gp = wp.xz;
  float detail = uGroundCfg.x;
  float isCity = smoothstep(3.5, 4.5, uGroundCfg.y);
  float cliffK = smoothstep(0.991, 0.956, wNorm.y) * smoothstep(2.0, 5.5, wp.y);

  // Detect warm sand lots tagged by places/jeddah.js (warm tan vertex tint where R >> B)
  float warmth = clamp((vColRgb.r - vColRgb.b * 1.24) / max(vColRgb.r, 0.2), 0.0, 1.0);
  float sandLot = smoothstep(0.08, 0.22, warmth) * isCity * (1.0 - cliffK);

  float ang = uGroundCfg.z;
  float csA = cos(ang), snA = sin(ang);
  vec2 ap = vec2(gp.x * csA - gp.y * snA, gp.x * snA + gp.y * csA);

  // Normalize Monaco's brighter daytime vertex tint (~2.30) without undoing night distance falloff
  float vLum = dot(vColRgb, vec3(0.30, 0.56, 0.14));
  float vScale = mix(1.0, 0.80, smoothstep(2.02, 2.28, vLum));
  float nightDim = mix(1.0, 0.62, uPool);

  // Low/phone fast path: ultra-cheap macro city street/block differentiation, zero fwidth or normals
  if (detail < 0.25) {
    if (isCity > 0.5) {
      vec2 bpL = vec2(68.0, 54.0);
      vec2 qL = abs(mod(ap, bpL) - bpL * 0.5);
      float inRdL = max(step(bpL.x * 0.5 - 5.6, qL.x), step(bpL.y * 0.5 - 5.2, qL.y));
      float bhL = gHash21(floor(ap / bpL) + uRunoffCfg.w);
      vec3 blkColL = mix(vec3(0.18, 0.175, 0.168), vec3(0.22, 0.21, 0.19), step(0.55, bhL));
      vec3 cityL = mix(blkColL, vec3(0.085, 0.087, 0.092), inRdL) * (0.92 + 0.16 * mac.r) * vScale * nightDim;
      c = mix(cityL, c, max(sandLot, cliffK));
    } else {
      vec2 cell = floor(gp / 6.0);
      float ch = gHash21(cell);
      c *= 0.93 + 0.14 * ch;
    }
    if (cliffK > 0.01) c = mix(c, c * vec3(0.92, 0.87, 0.78) * (0.88 + 0.24 * mac.r), cliffK);
    return;
  }

  float closeF = 1.0 - smoothstep(6.0, 58.0, viewDist);
  float medF = 1.0 - smoothstep(45.0, 320.0, viewDist);
  float dOut = vM.x;
  float shoreWet = vM.z > 0.01 ? clamp(vM.z, 0.0, 1.0) : 0.0;
  float wallGrime = (1.0 - smoothstep(0.0, 4.5, dOut)) * (0.20 + 0.12 * mac.g);

  // Non-urban circuits (quay/paddock aprons on Albert Park, Montreal, Shanghai, Miami, Yas Marina):
  // keep clean poured-concrete architectural slab apron without imposing city street grids.
  if (isCity < 0.5) {
    vec2 slabUV = ap / 6.0;
    vec2 slabId = floor(slabUV);
    vec2 slabF = fract(slabUV);
    float slabH = gHash21(slabId + uRunoffCfg.w);
    vec2 edgeD = min(slabF, 1.0 - slabF);
    float jW = clamp(0.016 + viewDist * 0.00032, 0.016, 0.090);
    float joint6 = max(1.0 - smoothstep(0.0, jW, edgeD.x), 1.0 - smoothstep(0.0, jW, edgeD.y)) * (1.0 - farF2 * 0.40) * (1.0 - cliffK);
    vec3 concApron = c * vec3(1.16, 1.15, 1.11) * (0.86 + 0.26 * slabH) * (0.92 + 0.16 * mac3.b);
    concApron *= 1.0 - joint6 * 0.44 - wallGrime;
    if (shoreWet > 0.0) concApron *= 1.0 - 0.28 * shoreWet;
    c = concApron;
    rFinal = clamp(0.84 + (slabH - 0.5) * 0.10, 0.54, 0.96);
    if (shoreWet > 0.0) rFinal = mix(rFinal, 0.54, shoreWet * 0.5);
    return;
  }

  // Screen-space footprint in city coordinates (metres per pixel along grazing axis) for strict anti-shimmer
  float px = max(length(dFdx(ap)), length(dFdy(ap)));
  float aaCurb = max(0.045, px * 1.15);
  float aaFine = max(0.032, px * 1.15);

  // Inherit real canvas aggregate micro-grit from incoming c without letting pipeline c-scale drift
  float baseGrit = clamp(dot(c, vec3(0.30, 0.56, 0.14)) / 0.27, 0.72, 1.32);
  float uStyle = uRunoffCfg.z; // 0=Baku, 0.5=Monaco, 1=Madring, 2=Las Vegas, 3=Marina Bay, 4=Jeddah
  float useYellow = smoothstep(1.5, 2.0, uStyle) * (1.0 - smoothstep(2.4, 2.8, uStyle)) + smoothstep(3.5, 4.0, uStyle); // Las Vegas & Jeddah

  // Per-city architectural stone & concrete palette (balanced in pre-vColor space)
  vec3 stoneWarm = vec3(1.06, 1.01, 0.91);
  if (uStyle > 0.75 && uStyle < 1.5) stoneWarm = vec3(1.02, 1.00, 0.96);      // Madring granite/limestone
  else if (uStyle >= 1.5 && uStyle < 2.5) stoneWarm = vec3(1.07, 1.00, 0.90); // Las Vegas resort travertine
  else if (uStyle >= 2.5 && uStyle < 3.5) stoneWarm = vec3(0.95, 0.98, 1.00); // Marina Bay tropical granite
  else if (uStyle >= 3.5) stoneWarm = vec3(1.10, 1.03, 0.89);                 // Jeddah Corniche sandstone/limestone

  // Asymmetric city block grid (68 m x 54 m) with alternating wide avenues and secondary streets
  vec2 blkP = vec2(68.0, 54.0);
  vec2 blkId = floor(ap / blkP);
  vec2 blkC = (blkId + 0.5) * blkP;
  vec2 q = ap - blkC;
  vec2 aq = abs(q);

  // Nearest street centerline indices — continuous across both halves of every street & intersection
  float nearX = floor(ap.x / blkP.x + 0.5);
  float nearY = floor(ap.y / blkP.y + 0.5);
  float isAveX = step(0.5, mod(abs(nearX), 2.0));
  float isAveY = step(0.5, mod(abs(nearY), 3.0));
  float roadHalfX = mix(4.8, 6.8, isAveX); // 9.6 m two-lane street vs 13.6 m four-lane avenue
  float roadHalfY = mix(4.6, 6.0, isAveY); // 9.2 m cross street vs 12.0 m cross boulevard

  // Exact rounded-rectangle SDF for each city block's raised curb (3.6 m corner radius)
  float cornerR = 3.6;
  vec2 blockHalf = blkP * 0.5 - vec2(roadHalfX, roadHalfY);
  vec2 dVec = aq - (blockHalf - vec2(cornerR));
  float sdfCurb = length(max(dVec, 0.0)) + min(max(dVec.x, dVec.y), 0.0) - cornerR;

  // Waterfront promenade mask: near water edges favour continuous stone quay plaza rather than cutting roads into water
  float quayProm = smoothstep(0.32, 0.72, shoreWet);
  float sdfEff = mix(sdfCurb, -6.0, quayProm);

  // Smooth band-limited zone masks
  float inStreet = smoothstep(-aaCurb, aaCurb, sdfEff);
  float onKerb = smoothstep(-0.44 - aaCurb, -0.44 + aaCurb, sdfEff) * (1.0 - inStreet);
  float onSidewalk = smoothstep(-4.35 - aaCurb, -4.35 + aaCurb, sdfEff) * (1.0 - smoothstep(-0.44 - aaCurb, -0.44 + aaCurb, sdfEff));
  float inInterior = 1.0 - smoothstep(-4.35 - aaCurb, -4.35 + aaCurb, sdfEff);

  // Micro surface grain & weathering noise (reused across all zones)
  vec3 stainN = gNoiseGrad(ap * 0.22 + mac.rg * 1.4);
  vec3 fineN = gNoiseGrad(ap * 1.9 + mac2.rg * 1.1);
  float microGrit = 1.0 + (fineN.z - 0.5) * 0.14 * closeF;
  float macroVar = 0.90 + 0.20 * mac3.b;

  // ---- 1. CITY STREETS & INTERSECTIONS (dark asphalt, lane paint, crosswalks, drains, manholes, patches) ----
  float dxRoad = abs(ap.x - nearX * blkP.x);
  float dyRoad = abs(ap.y - nearY * blkP.y);
  float inXRun = smoothstep(roadHalfY + 0.6, roadHalfY + 1.2, dyRoad) * (1.0 - smoothstep(roadHalfX - 0.2, roadHalfX + 0.2, dxRoad));
  float inYRun = smoothstep(roadHalfX + 0.6, roadHalfX + 1.2, dxRoad) * (1.0 - smoothstep(roadHalfY - 0.2, roadHalfY + 0.2, dyRoad));

  // Base city street asphalt (distinctly dark tarmac with driven tyre tracks & aggregate grain)
  vec3 roadCol = vec3(0.080, 0.082, 0.088) * baseGrit * (0.90 + 0.20 * mac.r) * macroVar * microGrit;
  float roadRough = 0.78 + (mac.b - 0.5) * 0.08;
  vec2 roadN = stainN.xy * (0.08 * closeF) + fineN.xy * (0.10 * closeF);

  // Longitudinal tyre-track wear bands down driving lanes
  float laneOffX = min(abs(dxRoad - 1.8), abs(dxRoad - 4.9));
  float laneOffY = min(abs(dyRoad - 1.8), abs(dyRoad - 4.4));
  float tyreTrack = max(
    (1.0 - smoothstep(0.35, 1.25, laneOffX)) * inXRun,
    (1.0 - smoothstep(0.35, 1.25, laneOffY)) * inYRun
  );
  roadCol *= 1.0 - 0.12 * tyreTrack;
  roadRough -= 0.06 * tyreTrack;

  // Rectangular asphalt utility / trench repair patches with darker tar-sealed borders
  vec2 patchCell = floor(ap / vec2(15.0, 9.0));
  float pHash = gHash21(patchCell + 11.3 + uRunoffCfg.w);
  if (pHash > 0.74) {
    vec2 pF = fract(ap / vec2(15.0, 9.0)) - 0.5;
    vec2 pSz = vec2(0.18 + 0.18 * fract(pHash * 17.3), 0.20 + 0.18 * fract(pHash * 31.7));
    vec2 pD = abs(pF) - pSz;
    float pSdf = max(pD.x, pD.y);
    float pIn = 1.0 - smoothstep(-0.02, 0.02 + px * 0.08, pSdf);
    float pSeam = (1.0 - smoothstep(0.0, 0.028 + px * 0.05, abs(pSdf))) * (1.0 - smoothstep(0.20, 0.75, px));
    roadCol = mix(roadCol, roadCol * (0.72 + 0.10 * fract(pHash * 7.1)), pIn * 0.85);
    roadCol *= 1.0 - pSeam * 0.42;
    roadRough = mix(roadRough, 0.68, pIn * 0.6);
  }

  // Street gutter shadow trough right along the curb + recessed cast-iron storm-drain grates every 13.5 m
  float gutterMask = (1.0 - smoothstep(0.0, 0.62 + px * 0.4, sdfEff)) * inStreet;
  roadCol *= 1.0 - gutterMask * 0.34;
  float drainFade = 1.0 - smoothstep(0.10, 0.44, px);
  if (drainFade > 0.01 && inStreet > 0.05) {
    float straightSide = step(dVec.x, -1.8) * step(0.0, dVec.y + 4.5) + step(dVec.y, -1.8) * step(0.0, dVec.x + 4.5);
    float alongG = (aq.x > aq.y) ? ap.y : ap.x;
    float drainU = abs(fract(alongG / 13.5) - 0.5) * 13.5;
    float inDrain = (1.0 - smoothstep(0.38, 0.46 + aaFine, drainU))
                  * (1.0 - smoothstep(0.10, 0.14 + aaFine, abs(sdfEff - 0.32)))
                  * clamp(straightSide, 0.0, 1.0) * drainFade;
    float grateBars = 0.55 + 0.45 * smoothstep(-0.2, 0.2, sin(alongG * 34.0)) * (1.0 - smoothstep(0.04, 0.14, px));
    roadCol = mix(roadCol, vec3(0.045, 0.048, 0.052) * grateBars, inDrain * 0.92);
    roadRough = mix(roadRough, 0.48, inDrain * 0.85);
  }

  // Circular cast-iron manhole covers offset along straight lanes (every 27 m)
  if (drainFade > 0.01 && inStreet > 0.05) {
    vec2 mhX = vec2(dxRoad - 1.95, (fract(ap.y / 27.0) - 0.5) * 27.0);
    vec2 mhY = vec2(dyRoad - 1.85, (fract(ap.x / 27.0 + 0.37) - 0.5) * 27.0);
    float dMh = min(mix(9.0, length(mhX), inXRun), mix(9.0, length(mhY), inYRun));
    float inMh = (1.0 - smoothstep(0.42, 0.46 + aaFine, dMh)) * drainFade;
    float rimMh = (1.0 - smoothstep(0.03, 0.06 + aaFine, abs(dMh - 0.42))) * drainFade;
    roadCol = mix(roadCol, vec3(0.072, 0.075, 0.080) * (0.90 + 0.20 * fineN.z), inMh * 0.85);
    roadCol *= 1.0 - rimMh * 0.40;
    roadRough = mix(roadRough, 0.50, inMh * 0.80);
  }

  // Band-limited road paint: centerlines, dashed lane dividers, edge lines, stop bars & zebra crosswalks
  float paintFade = 1.0 - smoothstep(0.20, 0.90, px);
  float cwBarFade = 1.0 - smoothstep(0.30, 0.78, px);
  float whitePaint = 0.0;
  float yellowPaint = 0.0;

  // Helper energy-conserving line thickness for lane paint
  float lw14 = max(0.075, px * 0.55);
  float lw14E = clamp(0.075 / lw14, 0.0, 1.0) * paintFade;

  // X-street lane markings (beyond crosswalks)
  float xRoadClear = smoothstep(roadHalfY + 5.1, roadHalfY + 5.7, dyRoad) * inXRun;
  if (xRoadClear > 0.01) {
    float dashX = smoothstep(0.36, 0.40, abs(fract(ap.y / 8.0) - 0.5)); // 3.2 m dash / 4.8 m gap
    if (isAveX > 0.5) {
      float dblC = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dxRoad - 0.16))) * lw14E;
      float laneD = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dxRoad - 3.35))) * dashX * lw14E;
      float edgeL = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dxRoad - (roadHalfX - 0.68)))) * lw14E * 0.75;
      yellowPaint = max(yellowPaint, dblC * useYellow * xRoadClear);
      whitePaint = max(whitePaint, max(dblC * (1.0 - useYellow), max(laneD, edgeL)) * xRoadClear);
    } else {
      float ctrD = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, dxRoad)) * dashX * lw14E;
      float edgeL = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dxRoad - (roadHalfX - 0.62)))) * lw14E * 0.65;
      yellowPaint = max(yellowPaint, ctrD * useYellow * xRoadClear);
      whitePaint = max(whitePaint, max(ctrD * (1.0 - useYellow), edgeL) * xRoadClear);
    }
  }

  // Y-street lane markings (beyond crosswalks)
  float yRoadClear = smoothstep(roadHalfX + 5.1, roadHalfX + 5.7, dxRoad) * inYRun;
  if (yRoadClear > 0.01) {
    float dashY = smoothstep(0.36, 0.40, abs(fract(ap.x / 8.0) - 0.5));
    if (isAveY > 0.5) {
      float dblC = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dyRoad - 0.16))) * lw14E;
      float laneD = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dyRoad - 3.05))) * dashY * lw14E;
      float edgeL = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dyRoad - (roadHalfY - 0.65)))) * lw14E * 0.75;
      yellowPaint = max(yellowPaint, dblC * useYellow * yRoadClear);
      whitePaint = max(whitePaint, max(dblC * (1.0 - useYellow), max(laneD, edgeL)) * yRoadClear);
    } else {
      float ctrD = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, dyRoad)) * dashY * lw14E;
      float edgeL = (1.0 - smoothstep(lw14 - aaFine * 0.5, lw14 + aaFine, abs(dyRoad - (roadHalfY - 0.60)))) * lw14E * 0.65;
      yellowPaint = max(yellowPaint, ctrD * useYellow * yRoadClear);
      whitePaint = max(whitePaint, max(ctrD * (1.0 - useYellow), edgeL) * yRoadClear);
    }
  }

  // Zebra pedestrian crosswalks & stop bars at all 4 intersection approaches (pre-filtered so zero heli shimmer!)
  float cwXBand = smoothstep(roadHalfY + 0.9, roadHalfY + 1.15, dyRoad) * (1.0 - smoothstep(roadHalfY + 3.85, roadHalfY + 4.10, dyRoad))
                * (1.0 - smoothstep(roadHalfX - 0.95, roadHalfX - 0.65, dxRoad));
  float cwYBand = smoothstep(roadHalfX + 0.9, roadHalfX + 1.15, dxRoad) * (1.0 - smoothstep(roadHalfX + 3.85, roadHalfX + 4.10, dxRoad))
                * (1.0 - smoothstep(roadHalfY - 0.95, roadHalfY - 0.65, dyRoad));
  float zebraX = mix(0.46, smoothstep(0.24 - aaFine * 0.3, 0.28 + aaFine * 0.3, abs(fract(ap.x / 1.12) - 0.5)), cwBarFade);
  float zebraY = mix(0.46, smoothstep(0.24 - aaFine * 0.3, 0.28 + aaFine * 0.3, abs(fract(ap.y / 1.12) - 0.5)), cwBarFade);
  float stopX = (1.0 - smoothstep(0.20, 0.26 + aaFine, abs(dyRoad - (roadHalfY + 4.75))))
              * (1.0 - smoothstep(roadHalfX - 0.85, roadHalfX - 0.55, dxRoad)) * (1.0 - smoothstep(0.40, 1.35, px));
  float stopY = (1.0 - smoothstep(0.20, 0.26 + aaFine, abs(dxRoad - (roadHalfX + 4.75))))
              * (1.0 - smoothstep(roadHalfY - 0.85, roadHalfY - 0.55, dyRoad)) * (1.0 - smoothstep(0.40, 1.35, px));
  whitePaint = max(whitePaint, max(max(cwXBand * zebraX, cwYBand * zebraY) * (1.0 - farF2 * 0.25), max(stopX, stopY) * 0.85));

  // Weather paint gently with asphalt aggregate so markings look painted on tarmac, not floating decals
  float paintWear = 0.80 + 0.20 * clamp(mac.g * 1.15, 0.0, 1.0);
  vec3 wPaintCol = vec3(0.36, 0.355, 0.34) * paintWear;
  vec3 yPaintCol = vec3(0.39, 0.285, 0.072) * paintWear;
  roadCol = mix(roadCol, wPaintCol, clamp(whitePaint * 0.88, 0.0, 0.88));
  roadCol = mix(roadCol, yPaintCol, clamp(yellowPaint * 0.90, 0.0, 0.90));
  roadRough = mix(roadRough, 0.70, clamp(max(whitePaint, yellowPaint), 0.0, 1.0) * 0.7);

  // ---- 2. RAISED KERBSTONE BORDER & PEDESTRIAN SIDEWALKS WITH PAVING JOINTS + TREE-PIT SQUARES ----
  float kerbAlong = (aq.x > aq.y) ? ap.y : ap.x;
  float kerbJointFade = 1.0 - smoothstep(0.08, 0.35, px);
  float kerbJoint = (1.0 - smoothstep(0.02, 0.05 + aaFine, abs(fract(kerbAlong / 1.15) - 0.5) * 1.15)) * kerbJointFade;
  vec3 kerbCol = vec3(0.255, 0.248, 0.236) * stoneWarm * baseGrit * macroVar * (1.0 - kerbJoint * 0.34);

  // Sidewalk staggered flagstone/concrete paving (1.6 m slabs, crisp band-limited joints)
  float swJointFade = 1.0 - smoothstep(0.11, 0.46, px);
  vec2 swCell = ap / 1.6;
  vec2 swId = floor(swCell);
  vec2 swF = fract(swCell);
  float swH = gHash21(swId + 7.1);
  vec2 swEdge = min(swF, 1.0 - swF) * 1.6;
  float swJoint = max(1.0 - smoothstep(0.022, 0.052 + aaFine, swEdge.x), 1.0 - smoothstep(0.022, 0.052 + aaFine, swEdge.y)) * swJointFade;
  vec3 swCol = vec3(0.205, 0.200, 0.192) * stoneWarm * baseGrit * (0.90 + 0.18 * swH) * macroVar * microGrit;
  swCol *= 1.0 - swJoint * 0.36;
  // Subtle inner building-line expansion groove at sidewalk inner edge
  float innerGroove = (1.0 - smoothstep(0.03, 0.08 + aaFine, abs(sdfEff + 4.30))) * (1.0 - smoothstep(0.22, 0.85, px));
  swCol *= 1.0 - innerGroove * 0.28;
  float swRough = 0.84 + (swH - 0.5) * 0.08;

  // Sidewalk boulevard tree-pit grates (1.8 m x 1.8 m spaced every 12.5 m along straight sidewalks)
  float onStraightSW = step(dVec.x, -3.2) * step(0.0, dVec.y + 4.6) + step(dVec.y, -3.2) * step(0.0, dVec.x + 4.6);
  float swPitU = abs(fract(kerbAlong / 12.5 + 0.5) - 0.5) * 12.5;
  float swPitV = abs(sdfEff + 1.85);
  float swPitBox = max(swPitU, swPitV);
  float swPitValid = clamp(onStraightSW, 0.0, 1.0) * onSidewalk * (1.0 - quayProm);
  float swPitCoping = (1.0 - smoothstep(0.92 - aaCurb, 0.92 + aaCurb, swPitBox)) * swPitValid;
  float swPitSoil = (1.0 - smoothstep(0.70 - aaCurb, 0.70 + aaCurb, swPitBox)) * swPitValid;
  vec3 copingCol = vec3(0.248, 0.240, 0.228) * stoneWarm * baseGrit;
  vec3 soilCol = vec3(0.072, 0.064, 0.054) * (0.82 + 0.36 * fineN.z) * (0.88 + 0.24 * mac.r);
  // Slotted cast-iron tree grate over muted soil (architectural look, never flat brown boxes from heli)
  float grateFade = 1.0 - smoothstep(0.06, 0.28, px);
  float grateRing = (1.0 - smoothstep(0.03, 0.07 + aaFine, abs(length(vec2(swPitU, swPitV)) - 0.36))) * grateFade;
  float grateSlats = (0.5 + 0.5 * smoothstep(-0.15, 0.15, sin(swPitU * 26.0))) * grateFade;
  vec3 grateIron = vec3(0.095, 0.098, 0.104) * baseGrit;
  vec3 pitBedCol = mix(mix(soilCol, grateIron, 0.42 + 0.28 * grateSlats), grateIron * 1.15, grateRing * 0.75);
  swCol = mix(swCol, copingCol, swPitCoping);
  swCol = mix(swCol, pitBedCol, swPitSoil);
  swRough = mix(swRough, 0.88, swPitSoil);

  // ---- 3. CITY BLOCK INTERIORS (plaza paving bands, pocket-park planter beds, parking bays, civic bays) ----
  float blkH = gHash21(blkId + uRunoffCfg.w);
  // Adjust block mix slightly per city: Marina Bay/Baku more lush plazas & parks, Las Vegas/Madring/Jeddah more plazas & parking
  float parkBias = (uStyle >= 2.5 && uStyle < 3.5) ? 0.12 : (uStyle < 0.75 ? 0.06 : 0.0);
  vec3 intCol = vec3(0.19, 0.185, 0.178);
  float intRough = 0.84;
  vec2 intN = fineN.xy * (0.09 * closeF);

  if (quayProm > 0.35 || blkH >= 0.64 - parkBias * 0.3) {
    // TYPE A: Architectural Plaza / Waterfront Promenade with bold alternating stone paving bands + recessed tree grates
    float bandAxis = (fract(blkH * 19.7) > 0.5) ? ap.x : ap.y;
    float crossAxis = (fract(blkH * 19.7) > 0.5) ? ap.y : ap.x;
    float bandMod = fract(bandAxis / 4.4);
    float aaB = min(0.08, aaCurb * 0.22);
    float bandDark = smoothstep(0.76 - aaB, 0.78 + aaB, bandMod)
                   * (1.0 - smoothstep(0.96 - aaB, 0.98 + aaB, bandMod));
    float bandFade = 1.0 - smoothstep(0.55, 2.2, px);
    bandDark = mix(0.20, bandDark, bandFade);

    // Running-bond 2.2 m ashlar plaza flagstones
    float pJointFade = 1.0 - smoothstep(0.12, 0.52, px);
    float rowIdx = floor(bandAxis / 2.2);
    vec2 pUV = vec2(bandAxis / 2.2, crossAxis / 2.2 + mod(rowIdx, 2.0) * 0.5);
    vec2 pId = floor(pUV);
    vec2 pF = fract(pUV);
    float pH = gHash21(pId + 3.9);
    vec2 pE = min(pF, 1.0 - pF) * 2.2;
    float pJoint = max(1.0 - smoothstep(0.024, 0.056 + aaFine, pE.x), 1.0 - smoothstep(0.024, 0.056 + aaFine, pE.y)) * pJointFade;

    vec3 lightStone = vec3(0.242, 0.230, 0.208) * stoneWarm * baseGrit * (0.91 + 0.18 * pH) * macroVar * microGrit;
    vec3 darkStone = vec3(0.126, 0.125, 0.127) * baseGrit * (0.92 + 0.16 * pH) * macroVar * microGrit;
    intCol = mix(lightStone, darkStone, bandDark * 0.90);
    intCol *= 1.0 - pJoint * 0.34;
    intRough = mix(0.80, 0.74, bandDark);

    // Architectural stone-framed plaza planter wells & tree grates on 14.0 m cadence (subtle, grounds courtyard trees)
    if (quayProm < 0.5) {
      vec2 plCell = floor(ap / 14.0);
      float plHash = gHash21(plCell + 23.1);
      vec2 plP = abs(fract(ap / 14.0) - 0.5) * 14.0;
      float plBox = max(plP.x, plP.y);
      float hasPl = step(0.66, plHash);
      float plCoping = (1.0 - smoothstep(1.12 - aaCurb, 1.12 + aaCurb, plBox)) * hasPl;
      float plBed = (1.0 - smoothstep(0.86 - aaCurb, 0.86 + aaCurb, plBox)) * hasPl;
      vec3 mutedShrub = vec3(0.078, 0.102, 0.062) * (0.85 + 0.30 * mac.g);
      vec3 plFill = mix(mix(soilCol, grateIron, 0.45), mutedShrub, step(0.80, plHash) * 0.72);
      intCol = mix(intCol, copingCol * 1.02, plCoping);
      intCol = mix(intCol, plFill, plBed);
      intRough = mix(intRough, 0.90, plBed);
    }
  } else if (blkH >= 0.40 - parkBias) {
    // TYPE B: Landscaped Urban Pocket Park / Tree Planter Courtyard (stone-curbed planted beds + paved cross-paths)
    float crossPath = max(1.0 - smoothstep(2.4 - aaCurb, 2.4 + aaCurb, aq.x), 1.0 - smoothstep(2.4 - aaCurb, 2.4 + aaCurb, aq.y));
    float bedEdge = min(aq.x - 2.4, aq.y - 2.4);
    float innerRim = 1.0 - smoothstep(0.0, 0.42 + aaCurb, max(-sdfEff - 4.35, 0.0));
    float bedCoping = max(innerRim, (1.0 - smoothstep(0.0, 0.40 + aaCurb, abs(bedEdge))) * (1.0 - crossPath));
    float inBed = smoothstep(0.32 - aaCurb, 0.32 + aaCurb, bedEdge) * (1.0 - smoothstep(-4.75 - aaCurb, -4.75 + aaCurb, sdfEff));

    // Clipped urban park turf + darker bark/mulch ring near stone edges so trees feel genuinely planted
    float mulchRim = (1.0 - smoothstep(0.35, 1.85, bedEdge)) + (1.0 - smoothstep(4.75, 6.2, -sdfEff));
    vec3 parkGrass = vec3(0.066, 0.104, 0.048) * (0.78 + 0.42 * mac.g) * (0.86 + 0.28 * fineN.z);
    // Slightly drier olive turf in arid cities (Las Vegas, Jeddah, Madring)
    parkGrass = mix(parkGrass, vec3(0.088, 0.096, 0.052) * (0.80 + 0.38 * mac.g), clamp(uGroundTint.a * 0.7, 0.0, 0.7));
    vec3 bedCol = mix(parkGrass, soilCol * 1.15, clamp(mulchRim * 0.65 + smoothstep(0.62, 0.88, stainN.z) * 0.35, 0.0, 0.85));

    vec3 pathCol = vec3(0.222, 0.214, 0.198) * stoneWarm * baseGrit * macroVar * microGrit;
    intCol = mix(pathCol, bedCol, inBed);
    intCol = mix(intCol, copingCol, clamp(bedCoping * 0.85, 0.0, 0.85));
    intRough = mix(0.83, 0.95, inBed);
  } else if (blkH >= 0.18) {
    // TYPE C: Urban Surface Parking Lot / Parking Bays (tarmac lot, painted stalls, aisles, wheel stops, planter islands)
    float lotInner = 1.0 - smoothstep(-4.85 - aaCurb, -4.85 + aaCurb, sdfEff);
    vec3 lotTarmac = vec3(0.094, 0.096, 0.102) * baseGrit * (0.90 + 0.20 * mac.r) * macroVar * microGrit;

    // 15.6 m bay modules: 5.2 m stall + 5.2 m driving aisle + 5.2 m stall; stalls 2.7 m wide
    float modY = mod(q.y + 39.0, 15.6);
    float inStallRow = smoothstep(2.45 - aaCurb, 2.75 + aaCurb, abs(modY - 7.8)); // 0 in central 5.2m aisle, 1 in stall rows
    float stallX = abs(fract(q.x / 2.7) - 0.5) * 2.7;
    float pLineW = max(0.068, px * 0.55);
    float pLineE = clamp(0.068 / pLineW, 0.0, 1.0) * (1.0 - smoothstep(0.18, 0.74, px));
    float stallStripe = (1.0 - smoothstep(pLineW - aaFine * 0.5, pLineW + aaFine, stallX)) * inStallRow * pLineE;
    float spineStripe = (1.0 - smoothstep(pLineW - aaFine * 0.5, pLineW + aaFine, abs(modY - 0.05))) * pLineE;
    float spineStripe2 = (1.0 - smoothstep(pLineW - aaFine * 0.5, pLineW + aaFine, abs(modY - 15.55))) * pLineE;
    // Concrete wheel-stop bumper bars inside each stall
    float wheelStop = (1.0 - smoothstep(0.11, 0.16 + aaFine, abs(abs(modY - 7.8) - 6.65)))
                    * smoothstep(0.45, 0.65, stallX) * (1.0 - smoothstep(0.14, 0.48, px));
    // Subtle oil drips in stall centers
    float stallHash = gHash21(vec2(floor(q.x / 2.7), floor((q.y + 39.0) / 7.8)) + blkId * 3.1);
    float oilDrip = (1.0 - smoothstep(0.25, 0.95, length(vec2(stallX - 1.35, abs(modY - 7.8) - 5.4))))
                  * step(0.55, stallHash) * inStallRow;

    // Curbed landscaped tree-planter islands at every 6th stall end-cap
    float islandX = abs(fract(q.x / 16.2 + 0.5) - 0.5) * 16.2;
    float inIsland = (1.0 - smoothstep(1.30 - aaCurb, 1.30 + aaCurb, islandX)) * inStallRow * lotInner;
    float inIslandSoil = (1.0 - smoothstep(0.95 - aaCurb, 0.95 + aaCurb, islandX))
                       * smoothstep(3.15 - aaCurb, 3.15 + aaCurb, abs(modY - 7.8)) * lotInner;

    lotTarmac *= 1.0 - oilDrip * 0.24;
    vec3 bayPaintCol = mix(wPaintCol, yPaintCol, useYellow * 0.5);
    lotTarmac = mix(lotTarmac, bayPaintCol, clamp(max(stallStripe, max(spineStripe, spineStripe2)) * 0.84, 0.0, 0.84));
    lotTarmac = mix(lotTarmac, copingCol * 0.92, wheelStop * 0.80);
    lotTarmac = mix(lotTarmac, copingCol, inIsland);
    lotTarmac = mix(lotTarmac, soilCol * 1.05, inIslandSoil);

    intCol = mix(copingCol, lotTarmac, lotInner);
    intRough = mix(0.80, 0.95, inIslandSoil);
  } else {
    // TYPE D: Civic Architectural Concrete Forecourt (6 m + 18 m expansion bays, service access markings, courtyard planters)
    vec2 sUV = ap / 6.0;
    vec2 sId = floor(sUV);
    vec2 sF = fract(sUV);
    float sH = gHash21(sId + uRunoffCfg.w);
    vec2 sE = min(sF, 1.0 - sF) * 6.0;
    float j6 = max(1.0 - smoothstep(0.03, 0.08 + aaFine, sE.x), 1.0 - smoothstep(0.03, 0.08 + aaFine, sE.y)) * (1.0 - smoothstep(0.24, 0.95, px));
    vec2 b18F = fract(ap / 18.0);
    vec2 b18E = min(b18F, 1.0 - b18F) * 18.0;
    float j18 = max(1.0 - smoothstep(0.04, 0.10 + aaFine, b18E.x), 1.0 - smoothstep(0.04, 0.10 + aaFine, b18E.y)) * (1.0 - farF2 * 0.25);

    intCol = vec3(0.186, 0.183, 0.176) * stoneWarm * baseGrit * (0.88 + 0.24 * sH) * macroVar * microGrit;
    intCol *= 1.0 - max(j6 * 0.36, j18 * 0.48);
    // Scattered architectural tree-grate wells on 14 m cadence so courtyard trees sit in framed grates
    vec2 cpCell = floor(ap / 14.0);
    float cpHash = gHash21(cpCell + 41.7);
    vec2 cpP = abs(fract(ap / 14.0) - 0.5) * 14.0;
    float cpBox = max(cpP.x, cpP.y);
    float hasCp = step(0.72, cpHash);
    float cpBed = (1.0 - smoothstep(0.84 - aaCurb, 0.84 + aaCurb, cpBox)) * hasCp;
    intCol = mix(intCol, copingCol, (1.0 - smoothstep(1.08 - aaCurb, 1.08 + aaCurb, cpBox)) * hasCp);
    intCol = mix(intCol, mix(soilCol, grateIron, 0.48), cpBed);
    intRough = mix(0.84 + (sH - 0.5) * 0.10, 0.88, cpBed);
  }

  // ---- 4. COMPOSITE STREETS + KERBS + SIDEWALKS + BLOCK INTERIORS ----
  vec3 cityCol = mix(intCol, swCol, onSidewalk);
  cityCol = mix(cityCol, kerbCol, onKerb);
  cityCol = mix(cityCol, roadCol, inStreet);

  // Subtle ambient oil/drainage staining & barrier-footing contact grime
  float oilStain = smoothstep(0.68, 0.92, mac.r * 0.52 + stainN.z * 0.48) * 0.16 * (1.0 - cliffK);
  cityCol *= 1.0 - oilStain - wallGrime;

  // Apply Monaco vertex-luminance normalization & night-circuit dimming + subtle warm streetlight pools
  cityCol *= vScale * nightDim;
  if (uPool > 0.01) {
    // Soft pools of warm urban street-lamp spill spaced every 22 m along streets/sidewalks (never neon!)
    float lampPhase = fract(kerbAlong / 22.0) - 0.5;
    float dLamp = length(vec2(lampPhase * 22.0, sdfEff + 0.6));
    float lampPool = exp(-dLamp * dLamp / 48.0) * (1.0 - quayProm * 0.5);
    // Keep road markings slightly crisper under city skyglow without glowing
    float paintBoost = max(whitePaint, yellowPaint) * inStreet * 0.28;
    cityCol *= (1.0 + uPool * (lampPool * vec3(0.54, 0.38, 0.16) + paintBoost));
  }

  // Curb chamfer & paving normals (rotated cleanly back to world XZ and band-limited by px)
  float curbNormFade = 1.0 - smoothstep(0.35, 2.2, px);
  vec2 curbGrad = normalize(max(dVec, vec2(0.001)) * sign(q) + vec2(1e-4));
  vec2 curbSlopeA = curbGrad * (1.0 - smoothstep(0.0, 0.45 + aaCurb, abs(sdfEff))) * (0.34 * curbNormFade * (1.0 - cliffK));
  vec2 citySlopeA = mix(intN, fineN.xy * (0.10 * closeF), onSidewalk);
  citySlopeA = mix(citySlopeA, roadN, inStreet) + curbSlopeA;
  vec2 jSlopeW = vec2(citySlopeA.x * csA + citySlopeA.y * snA, -citySlopeA.x * snA + citySlopeA.y * csA);

  float cityRough = mix(intRough, swRough, onSidewalk);
  cityRough = mix(cityRough, 0.80, onKerb);
  cityRough = mix(cityRough, roadRough, inStreet);
  // Toksvig-like roughness stabilization at grazing/far views to kill residual specular shimmer
  cityRough = mix(cityRough, max(cityRough, 0.84), smoothstep(0.32, 1.35, px));

  // Steep urban hillsides & cliffs (e.g. Monaco Rock & Monte Carlo escarpment): 3D stratified Riviera limestone + scrub
  if (cliffK > 0.01) {
    float steep = clamp((0.975 - wNorm.y) / 0.35, 0.0, 1.0);
    vec2 wallP = vec2(gp.x * 0.78 - gp.y * 0.62, wp.y * 1.15);
    vec2 rockP = mix(gp, wallP, steep * 0.75);
    vec3 strata = gNoiseGrad(rockP * 0.36 + mac.rg * 1.4);
    vec3 crag = gNoiseGrad(rockP * 1.45 + mac2.rg * 1.1 + vec2(3.7, -2.1));
    float ledges = 0.5 + 0.5 * sin(wp.y * 0.92 + strata.z * 3.8 + mac.r * 2.4);
    vec3 limeRock = c * vec3(0.94, 0.87, 0.75) * (0.56 + 0.54 * strata.z) * (0.74 + 0.34 * ledges) * (0.84 + 0.30 * crag.z);
    float crevice = smoothstep(0.58, 0.88, 1.0 - ledges * 0.58 - crag.z * 0.42);
    limeRock *= 1.0 - 0.48 * crevice;
    float scrub = smoothstep(0.50, 0.76, mac.g * 0.54 + strata.z * 0.46) * smoothstep(0.68, 0.94, wNorm.y);
    vec3 scrubCol = c * vec3(0.40, 0.56, 0.26) * (0.80 + 0.38 * crag.z);
    vec3 cliffCol = mix(limeRock, scrubCol, scrub * 0.68) * (1.0 - wallGrime * 0.85);
    vec2 cliffN = strata.xy * (0.34 * medF) + crag.xy * (0.32 * closeF);
    cityCol = mix(cityCol, cliffCol, cliffK);
    jSlopeW = mix(jSlopeW, cliffN, cliffK);
    cityRough = mix(cityRough, 0.92, cliffK);
  }

  // Bare desert sand lots (e.g. Jeddah east lots): swap urban grid for wind-rippled compact sand
  if (sandLot > 0.01) {
    float rip = sin(gp.x * 0.32 + gp.y * 0.18 + mac.r * 3.8);
    vec3 sandN = gNoiseGrad(gp * 1.6);
    vec3 lotSand = c * vec3(1.08, 1.02, 0.88) * (0.86 + 0.26 * mac.r) * (0.92 + 0.08 * rip) * (0.90 + 0.20 * sandN.z);
    cityCol = mix(cityCol, lotSand, sandLot);
    jSlopeW = mix(jSlopeW, sandN.xy * 0.22 * closeF, sandLot);
    cityRough = mix(cityRough, 0.92, sandLot);
  }

  // Shoreline damp darkening where vM.z > 0
  if (shoreWet > 0.0) {
    cityCol *= 1.0 - 0.28 * shoreWet;
  }

  c = cityCol;
  nAsph = mix(nAsph * 0.32, nAsph * 0.55, inStreet) * (1.0 - cliffK * 0.65) + jSlopeW * detail;
  rFinal = clamp(cityRough - oilStain * 0.20, 0.46, 0.96);
  if (shoreWet > 0.0) rFinal = mix(rFinal, 0.54, shoreWet * 0.5);
}
`;

// Shared grass-to-ground colour, mowing-stripe, night-floodlight & wetness matcher used by
// js/drive/world/flora/grass.js so 3D grass blades hand over invisibly to evalGrassGround at any distance.
export const GRASS_FIELD_MATCH_GLSL = /* glsl */ `
uniform vec4 uGroundCfg;
uniform vec4 uGroundTint;
uniform vec4 uRunoffCfg;

float gfHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float gfNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = gfHash21(i);
  float b = gfHash21(i + vec2(1.0, 0.0));
  float c = gfHash21(i + vec2(0.0, 1.0));
  float d = gfHash21(i + vec2(1.0, 1.0));
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

vec2 gfRot37(vec2 p) {
  return vec2(p.x * 0.7986355 - p.y * 0.6018150, p.x * 0.6018150 + p.y * 0.7986355);
}

// Mirrors evalGrassGround() macro variation, dry/damp patches, mowing stripes, Zandvoort marram,
// cut-bank soil, and barrier AO so 3D blade roots match the exact linear albedo and roughness underneath.
void evalGrassFieldMatch(
  vec2 gp,
  vec4 vM,
  vec3 wNorm,
  float viewDist,
  sampler2D tN,
  sampler2D tG,
  out vec3 outCol,
  out float outMowSign,
  out float outDryPatch,
  out float outRough
) {
  float detail = uGroundCfg.x;
  float biome = uGroundCfg.y;
  float mowAng = uGroundCfg.z;
  vec3 soilCol = uGroundTint.rgb;
  vec3 soilLin = soilCol * soilCol;
  float aridK = uGroundTint.a;

  float farF = smoothstep(24.0, 220.0, viewDist);
  float farF2 = smoothstep(95.0, 520.0, viewDist);

  // Match road.js / textures.js domain-warped macro noise fields
  vec2 gpMacroRot = vec2(gp.x * 0.8 - gp.y * 0.6, gp.y * 0.8 + gp.x * 0.6);
  vec3 mac3 = texture2D(tN, gpMacroRot * 0.0014 + 0.57).rgb;
  vec3 mac  = texture2D(tN, gp * 0.0145 + (mac3.rg - 0.5) * 0.85).rgb;
  vec3 mac2 = texture2D(tN, gp * 0.0046 + 0.31 + (mac3.gr - 0.5) * 0.38).rgb;

  vec2 uvG1 = (gp + (mac.rg - 0.5) * 2.2) * 0.25;
  vec3 cg1 = texture2D(tG, uvG1, 2.0).rgb;

  outMowSign = 0.0;
  outDryPatch = 0.0;
  if (detail < 0.25) {
    vec3 gAvg = texture2D(tG, uvG1, 6.5).rgb;
    vec3 c = mix(cg1, gAvg, 0.35 + farF * 0.45);
    float luma = dot(c, vec3(0.30, 0.56, 0.14));
    c = mix(c, vec3(luma) * vec3(0.93, 1.01, 0.90), 0.24);
    float dryMaskL = clamp(mac2.r * (0.34 + 0.55 * aridK), 0.0, 0.85) * mix(1.0, 0.30, vM.y * (1.0 - aridK));
    c = mix(c, c * vec3(1.14, 1.03, 0.76), dryMaskL);
    c *= (0.88 + 0.24 * mac.g) * (0.91 + 0.18 * mac3.b);
    float mowIn = smoothstep(-0.18, 0.18, sin(vM.x * 0.5236));
    c *= 1.0 + vM.y * (mowIn - 0.5) * 0.11;
    outMowSign = vM.y * (mowIn * 2.0 - 1.0);
    outDryPatch = dryMaskL;
    outCol = c;
    outRough = 0.88;
    return;
  }

  vec2 gpR = gfRot37(gp);
  vec2 uvG2 = gpR * 0.054 + vec2(0.13, 0.27) + (mac2.rg - 0.5) * 0.52;
  vec3 cg2 = texture2D(tG, uvG2, 1.5).rgb;
  vec3 cg2Far = texture2D(tG, uvG2 * 0.37 + 0.19, 3.5).rgb;
  vec3 cgMid = mix(cg2, cg2Far, farF2 * 0.72);
  vec3 cg = mix(cg1, cgMid, 0.34 + 0.48 * farF);

  float luma = dot(cg, vec3(0.30, 0.56, 0.14));
  cg = mix(cg, vec3(luma) * vec3(0.93, 1.01, 0.90), 0.26);
  // Match exact mean chroma from evalGrassGround's symmetric micro/tuft chroma blend: mix((0.91,0.98,0.93),(1.04,1.02,0.92),0.5)
  cg *= vec3(0.975, 1.00, 0.925);

  float patchZ = gfNoise(gpR * 0.0095 + (mac3.rg - 0.5) * 1.35 + vec2(uRunoffCfg.w, -uRunoffCfg.w * 0.7));
  float fieldZ = gfNoise(gp * 0.0036 + (mac2.gr - 0.5) * 0.85 + vec2(3.1, 7.4));
  float dryPatch = smoothstep(0.32, 0.84, mac2.r * 0.42 + patchZ * 0.34 + fieldZ * 0.24);
  float dryZoneK = mix(1.0, 0.28, vM.y * (1.0 - aridK));
  vec3 warmDry = mix(cg * vec3(1.16, 1.05, 0.74), soilLin * (0.40 + 0.34 * cg.g), aridK * 0.44);
  cg = mix(cg, warmDry, dryPatch * dryZoneK * (0.28 + 0.50 * aridK));
  outDryPatch = dryPatch * dryZoneK;

  float lushPatch = smoothstep(0.48, 0.84, mac.g * 0.44 + (1.0 - patchZ) * 0.56) * (1.0 - aridK * 0.65);
  cg = mix(cg, cg * vec3(0.84, 0.93, 0.83), lushPatch * 0.30);
  cg *= (0.89 + 0.22 * mac.g) * (0.91 + 0.18 * mac3.b) * (0.92 + 0.16 * fieldZ);

  float slopeK = clamp((0.948 - wNorm.y) / 0.16, 0.0, 1.0);

  float mowWeight = biome < 1.5 ? (1.0 - aridK * 0.30) : 0.0;
  float mowDirSign = 0.0;
  if (mowWeight > 0.01) {
    float mowPhaseIn = vM.x * 0.5236;
    float mowIn = smoothstep(-0.22, 0.22, sin(mowPhaseIn)) * 2.0 - 1.0;
    float dOut = vM.x;
    float csM = cos(mowAng), snM = sin(mowAng);
    vec2 mp = vec2(gp.x * csM - gp.y * snM, gp.x * snM + gp.y * csM);
    vec2 blkId = floor(mp / 92.0);
    float blkH = gfHash21(blkId + uRunoffCfg.w);
    float mowCoord = blkH > 0.5 ? mp.x : mp.y;
    float mowPhaseOut = mowCoord * 0.4488;
    float mowOutRaw = smoothstep(-0.24, 0.24, sin(mowPhaseOut)) * 2.0 - 1.0;
    float flatMow = smoothstep(0.9935, 0.9992, wNorm.y);
    float outfieldMask = (1.0 - smoothstep(32.0, 88.0, dOut)) * smoothstep(0.08, 0.35, blkH) * (1.0 - vM.y) * flatMow;
    float mowFadeFar = 1.0 - smoothstep(260.0, 720.0, viewDist);
    float mowAmt = (vM.y * mowIn * 0.115 + outfieldMask * mowOutRaw * 0.085) * mowWeight * mowFadeFar;
    cg *= 1.0 + mowAmt;
    float layHue = clamp((vM.y * mowIn + outfieldMask * mowOutRaw * 0.72) * mowWeight * mowFadeFar, -1.0, 1.0);
    cg *= mix(vec3(0.976, 0.998, 0.990), vec3(1.022, 1.008, 0.962), 0.5 + 0.5 * layHue);
    mowDirSign = (vM.y * mowIn + outfieldMask * mowOutRaw) * mowWeight;
  }
  outMowSign = mowDirSign;

  float sheenMask = clamp(0.50 + 0.24 * mowDirSign, 0.0, 1.0);
  float lushFactor = (1.0 - aridK * 0.60) * (1.0 - dryPatch * 0.50);
  float rough = clamp(mix(0.94, 0.66, sheenMask * (0.38 + 0.62 * lushFactor)) + 0.06, 0.74, 0.95);

  if (biome > 1.5 && biome < 2.5) {
    float clumpZ = gfNoise(gp * 0.30 + mac2.rg * 0.70);
    float tuft = smoothstep(0.32, 0.72, mac.g * 0.46 + clumpZ * 0.34 + patchZ * 0.20);
    vec3 duneSand = vec3(0.56, 0.49, 0.36) * (0.90 + 0.20 * mac2.g);
    vec3 marram = cg * vec3(0.86, 0.90, 0.72);
    cg = mix(duneSand, marram, clamp(tuft * 0.68 + 0.18, 0.0, 1.0));
    rough = mix(0.88, 0.94, tuft);
  }

  float bankSoil = smoothstep(0.18, 0.78, slopeK + (mac.r - 0.5) * 0.30);
  cg = mix(cg, soilLin * (0.36 + 0.20 * mac2.r), bankSoil * 0.34);

  if (vM.y > 0.5 && vM.w > 0.004) {
    float wp = clamp(vM.w, 0.0, 1.0);
    float aoNoise = 0.84 + 0.30 * mac.r;
    float contactAO = pow(wp, 1.6) * 0.44 + wp * 0.14;
    cg = mix(cg, cg * vec3(0.76, 0.82, 0.74), wp * 0.40);
    cg *= 1.0 - clamp(contactAO * aoNoise, 0.0, 0.56);
    rough = mix(rough, 0.94, wp * 0.70);
  } else if (vM.y < 0.5) {
    float dOut = vM.x;
    float wallShadow = (1.0 - smoothstep(0.0, 2.5, dOut)) * (0.82 + 0.32 * mac.r);
    cg *= 1.0 - clamp(wallShadow * 0.42, 0.0, 0.48);
    if (vM.z > 0.01) {
      float sh = clamp(vM.z, 0.0, 1.0);
      cg *= 1.0 - sh * 0.26;
      rough = mix(rough, 0.62, sh * 0.45);
    }
  }

  outCol = cg;
  outRough = rough;
}

// Mirrors road.js night floodlight corridor & rain wetness darkening on grass (gw.y = 1).
void evalGrassNightAndWet(
  inout vec3 col,
  vec4 vM,
  float viewDist,
  float uPool,
  float uWet,
  out float outWetK
) {
  if (uPool > 0.002) {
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
    float poolEnv = (0.84 + 0.16 * smoothstep(0.0, 8.0, viewDist)) * (1.0 - smoothstep(320.0, 680.0, viewDist));
    float latCorridor = vM.y * (1.0 - smoothstep(14.0, 34.0, abs(vM.z)));
    float poolGain = mix(1.48, 1.14 + 1.18 * mastPool, poolEnv);
    vec3 poolTint = mix(vec3(0.90, 0.94, 1.04), vec3(1.06, 1.03, 0.96), mix(0.45, mastPool, poolEnv));
    float outerFalloff = 0.12 + 0.26 * exp(-max(vM.x, 0.0) / 24.0);
    float runoffFalloff = 0.28 + 0.44 * exp(-max(abs(vM.z) - 14.0, 0.0) / 22.0);
    float offFalloff = mix(outerFalloff, runoffFalloff, vM.y);
    vec3 nightMod = mix(vec3(offFalloff) * vec3(0.76, 0.84, 1.04), poolTint * poolGain, latCorridor);
    col *= mix(vec3(1.0), nightMod, uPool);
  }
  outWetK = 0.0;
  if (uWet > 0.004) {
    float wetAmt = smoothstep(0.01, 0.35, uWet);
    outWetK = wetAmt;
    vec3 wetFloor = mix(vec3(0.46), vec3(0.24), uPool);
    col *= mix(vec3(1.0), wetFloor + mix(0.32, 0.22, uPool) * col, clamp(wetAmt * 0.28, 0.0, 0.45));
  }
}
`;

