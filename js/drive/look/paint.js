// Physically based automotive paint shader for Formula 1 bodywork (Three.js r160, WebGL2).
//
// Single compiled WebGLProgram shared across all teams, finishes and quality tiers:
//   - Base colour under the clearcoat comes from either:
//       (a) a per-team sRGB livery atlas texture sampled via an extra UV attribute (uv2 / liveryUv) or UV0, OR
//       (b) flat team colours (uColor1 fallback)
//   - Multi-layer clearcoat optical response (pigment angular flop + outer lacquer coat)
//   - Distance-fading metallic micro-flake normal perturbation (object-space metric triplanar)
//   - Subtle clearcoat orange-peel micro-waviness (fading with distance)
//   - Baked UV1 ambient occlusion applied to indirect diffuse, crevice direct diffuse, indirect specular and clearcoat
//   - Wet-surface response: porosity darkening, tight wet clearcoat film, water beading normals and speed-stretched rain streaks
//   - Satin carbon only on the mechanical parts that share the body batch
//   - Analytic car-local bodywork damage (scuffed clearcoat, chipped primer rim, exposed dark carbon, tyre-mark smears, wing droop/tilt)
//   - Hitch-free runtime quality/feature/damage switching purely via uniforms (zero shader recompiles)
import * as THREE from 'three';
import { createDamageUniforms, DAMAGE_VERTEX_GLSL, DAMAGE_FRAGMENT_GLSL } from './damage.js';
import { frameUV } from '../../livery.js';

export const PAINT_FINISHES = ['gloss', 'metallic', 'pearl', 'satin', 'matte'];

// Physical finish presets (all uniform-driven so every team & finish shares one shader program).
export const FINISH_PRESETS = {
  gloss: {
    roughness: 0.23, metalness: 0.10, clearcoat: 1.0, clearcoatRoughness: 0.022,
    flakeStrength: 0.08, flakeScale: 28.0, flakeSparkle: 0.22,
    orangePeel: 0.019, flopDarken: 0.26, pearlStrength: 0.0, ior: 1.54,
  },
  metallic: {
    roughness: 0.26, metalness: 0.64, clearcoat: 1.0, clearcoatRoughness: 0.026,
    flakeStrength: 0.30, flakeScale: 28.0, flakeSparkle: 0.68,
    orangePeel: 0.020, flopDarken: 0.36, pearlStrength: 0.08, ior: 1.55,
  },
  pearl: {
    roughness: 0.24, metalness: 0.34, clearcoat: 1.0, clearcoatRoughness: 0.025,
    flakeStrength: 0.20, flakeScale: 36.0, flakeSparkle: 0.44,
    orangePeel: 0.016, flopDarken: 0.28, pearlStrength: 0.44, ior: 1.56,
  },
  satin: {
    roughness: 0.38, metalness: 0.16, clearcoat: 0.64, clearcoatRoughness: 0.20,
    flakeStrength: 0.08, flakeScale: 30.0, flakeSparkle: 0.14,
    orangePeel: 0.010, flopDarken: 0.22, pearlStrength: 0.0, ior: 1.48,
  },
  matte: {
    roughness: 0.54, metalness: 0.06, clearcoat: 0.18, clearcoatRoughness: 0.38,
    flakeStrength: 0.04, flakeScale: 32.0, flakeSparkle: 0.06,
    orangePeel: 0.005, flopDarken: 0.16, pearlStrength: 0.0, ior: 1.44,
  },
};

function makeSolidTex(r, g, b, a, srgb = false) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

let FALLBACKS = null;
function getFallbacks() {
  if (FALLBACKS) return FALLBACKS;
  FALLBACKS = {
    white: makeSolidTex(255, 255, 255, 255, false),
    whiteSrgb: makeSolidTex(255, 255, 255, 255, true),
    flatNormal: makeSolidTex(128, 128, 255, 0, false),
  };
  return FALLBACKS;
}

const VERT_PARS = /* glsl */ `
#ifndef USE_UV2
attribute vec2 uv2;
#endif
uniform float uLiveryUvMode; // 0.0 = sample map via vMapUv (respects map.channel, e.g. ch 2 -> uv2), 1.0 = force uv2 directly
uniform vec3 uCarPosScale;   // mesh-local to car-local metres scale (2.697 on Body_shell, 1.0 on baked LOD3/fallback)
uniform vec3 uCarPosOffset;  // mesh-local to car-local metres translation
uniform vec4 uDamageWing;    // x: frontDroop, y: frontTilt, z: rearDroop, w: rearTilt

varying vec3 vLookLocalPos;
varying vec3 vLookCarPos;
varying vec3 vLookLocalNormal;
varying vec3 vLookAxisX;
varying vec3 vLookAxisY;
varying vec3 vLookAxisZ;
varying vec2 vLookLiveryUv;
` + DAMAGE_VERTEX_GLSL;

const VERT_BEGIN = /* glsl */ `
#include <begin_vertex>
vec3 lookCarPos0 = position * uCarPosScale + uCarPosOffset;
vec3 lookWingDisp = evalDamageWingDeform( lookCarPos0, uDamageWing );
transformed += lookWingDisp / max( abs( uCarPosScale ), vec3( 1e-4 ) );
vLookCarPos = lookCarPos0 + lookWingDisp;
`;

const VERT_BODY = /* glsl */ `
vLookLocalPos = position;
vLookLocalNormal = normalize( normal );
vLookAxisX = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
vLookAxisY = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
vLookAxisZ = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
#ifdef USE_MAP
  vLookLiveryUv = mix( vMapUv, uv2, uLiveryUvMode );
#else
  vLookLiveryUv = uv2;
#endif
`;

// Shared GLSL ES 1.00 procedural sessile water beads + active-rain running streaks (paint, visor, mirrors).
// Two-scale metric beads (~20 mm primary, ~8.5 mm fine) fading cleanly with pixel footprint width (no shimmer),
// convex spherical-cap dome normals (-q/r * 0.55 * inversesqrt(max(1 - d^2, 0.12))), plus gravity/airflow
// running droplet heads & breaking rivulets on steep surfaces when uRain > 0.02.
export const WATER_BEADS_GLSL = /* glsl */ `
vec2 wbHash22( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.xx + p3.yz ) * p3.zy );
}

vec4 wbHash42( vec2 p ) {
  vec4 p4 = fract( vec4( p.xyxy ) * vec4( 0.1031, 0.1030, 0.0973, 0.1099 ) );
  p4 += dot( p4, p4.wzxy + 33.33 );
  return fract( ( p4.xxyz + p4.yzzw ) * p4.zywx );
}

vec3 wbBeadLayer( vec2 p, float cellSize, float coverage, float rollClock, float pxW ) {
  float fade = 1.0 - smoothstep( cellSize * 0.18, cellSize * 0.56, pxW );
  if ( fade <= 0.005 || coverage <= 0.005 ) return vec3( 0.0 );
  vec2 g = p / cellSize;
  vec2 id = floor( g );
  vec2 f = fract( g ) - 0.5;
  vec4 h = wbHash42( id );
  float rollCycle = rollClock * ( 0.055 + 0.055 * h.x );
  float gen = floor( rollCycle );
  float life = fract( rollCycle + h.w );
  vec4 hGen = ( gen > 0.5 ) ? wbHash42( id + vec2( gen * 17.3, gen * 31.7 ) ) : h;
  float present = smoothstep( 1.0 - coverage, 1.0 - coverage + 0.24, hGen.w );
  float lifeEnv = ( rollClock > 0.001 ) ? smoothstep( 0.0, 0.12, life ) * ( 1.0 - smoothstep( 0.88, 1.0, life ) * 0.55 ) : 1.0;
  vec2 center = ( hGen.xy - 0.5 ) * 0.50;
  float r = mix( 0.11, 0.28, hGen.z ) * ( 0.70 + 0.30 * sqrt( clamp( coverage, 0.0, 1.0 ) ) );
  vec2 q = f - center;
  float d = length( q ) / max( r, 1e-4 );
  if ( d >= 1.0 ) return vec3( 0.0 );
  float mask = ( 1.0 - smoothstep( 0.80, 1.0, d ) ) * present * lifeEnv * fade;
  vec2 dn = ( -q / max( r, 1e-4 ) ) * 0.46 * inversesqrt( max( 1.0 - d * d, 0.12 ) ) * mask;
  return vec3( dn, mask );
}

vec3 wbRainStreaks( vec2 p, float rain, float phase, float flowDir, float pxW ) {
  float rainOn = smoothstep( 0.02, 0.24, rain );
  float fade = ( 1.0 - smoothstep( 0.0045, 0.016, pxW ) ) * rainOn;
  if ( fade <= 0.005 ) return vec3( 0.0 );
  float colW = 0.024;
  float colL = 0.26;
  float colIdx = floor( p.x / colW );
  vec2 h = wbHash22( vec2( colIdx, 19.7 ) );
  float activeCol = smoothstep( 0.82 - 0.52 * rain, 0.94 - 0.52 * rain, h.x );
  if ( activeCol <= 0.005 ) return vec3( 0.0 );

  // Constant per-column multiplier times CPU-integrated phase -> zero braking reversal
  float colRate = mix( 0.32, 0.78, h.y );
  float flowY = p.y / colL + phase * colRate + h.x * 9.7;
  float segId = floor( flowY );
  float s = fract( flowY );
  float revSign = ( flowDir < 0.0 ) ? -1.0 : 1.0;
  float sDir = ( flowDir < 0.0 ) ? ( 1.0 - s ) : s;
  vec2 hs = wbHash22( vec2( colIdx, segId * 3.17 ) );

  float localX = fract( p.x / colW ) - 0.5;
  float wiggle = sin( p.y * 34.0 + h.y * 6.2831 + segId * 2.1 ) * 0.15 + ( hs.x - 0.5 ) * 0.24;
  float dx = localX - wiggle;

  vec2 qHead = vec2( dx / 0.16, ( sDir - 0.14 ) / 0.044 );
  float dHead = length( qHead );
  float headMask = ( 1.0 - smoothstep( 0.80, 1.0, dHead ) ) * activeCol * fade;
  vec2 qNorm = vec2( qHead.x, qHead.y * revSign );
  vec2 dnHead = ( dHead < 1.0 )
    ? ( -qNorm * 0.55 * inversesqrt( max( 1.0 - dHead * dHead, 0.12 ) ) ) * headMask
    : vec2( 0.0 );

  float tailT = clamp( ( sDir - 0.14 ) / 0.68, 0.0, 1.0 );
  float inTail = smoothstep( 0.12, 0.16, sDir ) * ( 1.0 - smoothstep( 0.62, 0.84, sDir ) );
  float halfW = mix( 0.058, 0.022, tailT );
  float trailBreak = smoothstep( 0.24, 0.62, sin( p.y * 170.0 + hs.y * 41.0 ) * 0.5 + 0.5 );
  float dTrail = abs( dx ) / max( halfW, 1e-4 );
  float trailMask = ( 1.0 - smoothstep( 0.65, 1.0, dTrail ) ) * inTail * mix( 0.28, 1.0, trailBreak ) * activeCol * fade * 0.78;
  vec2 dnTrail = vec2( -sign( dx ) * min( dTrail, 1.0 ) * 0.34, 0.0 ) * trailMask;

  float mask = clamp( max( headMask, trailMask ), 0.0, 1.0 );
  return vec3( dnHead + dnTrail * ( 1.0 - headMask ), mask );
}

vec4 evalCarWaterBeads( vec3 objPos, vec3 objN, float wet, float rain, vec4 waterMotion, float speed ) {
  float w = clamp( wet, 0.0, 1.0 );
  float r = clamp( rain, 0.0, 1.0 );
  float effWet = max( w, r * 0.85 );
  if ( effWet <= 0.005 ) return vec4( 0.0 );

  float surfMask = smoothstep( -0.35, 0.05, objN.y );
  if ( surfMask <= 0.005 ) return vec4( 0.0 );

  float pxW = max( length( dFdx( objPos ) ), length( dFdy( objPos ) ) );
  float gravPhase = waterMotion.x;
  float aeroPhase = waterMotion.y;
  float rollClock = waterMotion.z;
  float flowDir = waterMotion.w;
  float absSpeed = abs( speed );
  float aeroW = smoothstep( 4.0, 26.0, absSpeed ) * abs( flowDir );
  float gravW = mix( 1.0, 0.25, aeroW );

  float covPrimary = clamp( effWet * 0.62, 0.0, 0.68 );
  float covFine = clamp( effWet * 0.56, 0.0, 0.62 );

  float upW = smoothstep( 0.58, 0.80, abs( objN.y ) );
  float sideW = 1.0 - upW;
  vec3 deltaN = vec3( 0.0 );
  float mask = 0.0;

  if ( upW > 0.005 ) {
    vec2 pTop = objPos.xz;
    vec3 b1 = wbBeadLayer( pTop, 0.021, covPrimary, rollClock, pxW );
    vec3 b2 = wbBeadLayer( pTop + vec2( 0.137, 0.293 ), 0.0086, covFine, rollClock * 1.15, pxW );
    vec2 dn = b1.xy + b2.xy * ( 1.0 - b1.z * 0.85 );
    float m = clamp( max( b1.z, b2.z ), 0.0, 1.0 );
    if ( r > 0.02 && aeroW > 0.01 ) {
      // Airflow sweeps top-surface droplets backward (-Z) from nose toward rear wing (flips only in reverse)
      vec3 stTop = wbRainStreaks( pTop, r, aeroPhase, flowDir, pxW );
      float stMask = stTop.z * aeroW;
      dn = mix( dn, stTop.xy, stMask );
      m = max( m, stMask );
    }
    deltaN += vec3( -dn.x, 0.0, -dn.y ) * upW;
    mask = max( mask, m * upW );
  }

  if ( sideW > 0.005 ) {
    float xDominant = step( abs( objN.z ), abs( objN.x ) );
    float sx = ( objN.x >= 0.0 ) ? 1.0 : -1.0;
    float sz = ( objN.z >= 0.0 ) ? 1.0 : -1.0;
    vec3 T = mix( vec3( sz, 0.0, 0.0 ), vec3( 0.0, 0.0, -sx ), xDominant );
    vec3 B = vec3( 0.0, 1.0, 0.0 );
    vec2 pSide = vec2( dot( objPos, T ), objPos.y );

    vec3 b1 = wbBeadLayer( pSide, 0.020, covPrimary * 0.92, rollClock, pxW );
    vec3 b2 = wbBeadLayer( pSide + vec2( 0.211, 0.173 ), 0.0085, covFine * 0.88, rollClock * 1.15, pxW );
    vec2 dn = b1.xy + b2.xy * ( 1.0 - b1.z * 0.85 );
    float m = clamp( max( b1.z, b2.z ), 0.0, 1.0 );
    vec3 sideDeltaN = -T * dn.x - B * dn.y;

    float steep = clamp( 1.0 - abs( objN.y ), 0.0, 1.0 );
    float steepGate = smoothstep( 0.15, 0.45, steep );
    if ( r > 0.02 && steep > 0.15 ) {
      // Fixed-axis gravity streaks running straight down (-Y)
      if ( gravW > 0.02 ) {
        vec3 stG = wbRainStreaks( pSide, r, gravPhase, 1.0, pxW );
        float gMask = stG.z * steepGate * gravW;
        sideDeltaN = mix( sideDeltaN, -T * stG.x - B * stG.y, gMask );
        m = max( m, gMask );
      }
      // Fixed-axis airflow streaks: no global-origin rotation drift under braking
      if ( aeroW > 0.01 ) {
        if ( xDominant > 0.5 ) {
          // Side panels: rearward (-Z) and slightly down (-Y)
          vec3 uAero = vec3( 0.0, -0.34, -0.94 );
          vec3 uCross = vec3( 0.0, 0.94, -0.34 );
          vec2 pAero = vec2( dot( objPos, uCross ), dot( objPos, -uAero ) );
          vec3 stA = wbRainStreaks( pAero, r, aeroPhase, flowDir, pxW );
          float aMask = stA.z * steepGate * aeroW;
          sideDeltaN = mix( sideDeltaN, -uCross * stA.x + uAero * stA.y, aMask );
          m = max( m, aMask );
        } else {
          // Front-facing visor / mirror housing (+Z normal): airflow sweeps UP (+Y) over dome
          float frontUp = ( objN.z >= 0.0 ) ? -1.0 : 1.0;
          vec2 pAero = vec2( pSide.x, objPos.y * frontUp );
          vec3 stA = wbRainStreaks( pAero, r, aeroPhase, flowDir, pxW );
          float aMask = stA.z * steepGate * aeroW;
          sideDeltaN = mix( sideDeltaN, -T * stA.x - B * ( stA.y * frontUp ), aMask );
          m = max( m, aMask );
        }
      }
    }

    deltaN += sideDeltaN * sideW;
    mask = max( mask, m * sideW );
  }

  return vec4( deltaN * surfMask, clamp( mask * surfMask, 0.0, 1.0 ) );
}
`;

const FRAG_PARS = /* glsl */ `
uniform sampler2D uFlakeNormal;
uniform sampler2D uOrangePeel;
uniform sampler2D uRainBeads;
uniform vec3 uColor1;
uniform vec3 uPearlShift;
uniform vec4 uPaintParams;   // x: roughness, y: metalness, z: clearcoat, w: clearcoatRoughness
uniform vec4 uMicroParams;   // x: flakeStrength, y: flakeScale, z: flakeSparkle, w: orangePeel
uniform vec4 uOpticsParams;  // x: flopDarken, y: pearlStrength, z: useLiveryMap (0 or 1), w: featureFlags
uniform float uWet;
uniform float uRain;
uniform float uTime;
uniform float uSpeed;
uniform vec4 uWaterMotion;   // x: gravPhase, y: aeroPhase, z: rollClock, w: flowDir
uniform float uQuality;      // 0 = low, 1 = med, 2 = high
uniform float uFlakeEnable;  // 0 or 1 runtime toggle
uniform float uPeelEnable;   // 0 or 1 runtime toggle
uniform vec4 uDamageSpots[4];  // xyz: car-local metres, w: radius
uniform vec4 uDamageParams[4]; // x: depth, y: scuff, z: kind (1 wall, 2 tyre, 3 car), w: zAspect
uniform vec4 uDamageMeta;      // x: activeStrength, y: frontDmg, z: rearDmg, w: bodyDmg

varying vec3 vLookLocalPos;
varying vec3 vLookCarPos;
varying vec3 vLookLocalNormal;
varying vec3 vLookAxisX;
varying vec3 vLookAxisY;
varying vec3 vLookAxisZ;
varying vec2 vLookLiveryUv;
` + WATER_BEADS_GLSL + DAMAGE_FRAGMENT_GLSL + /* glsl */ `

vec3 lookTriWeights( vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  return w / max( 1e-4, w.x + w.y + w.z );
}

// Samples a tangent-space normal map in local-space triplanar metres and returns (localDeltaNormal, alphaAvg).
vec4 lookTriNormal( sampler2D tex, vec3 pos, vec3 n, vec3 w, float scale ) {
  vec3 s = sign( n );
  s = mix( vec3( 1.0 ), s, step( vec3( 0.001 ), abs( s ) ) );
  vec4 tX = w.x > 0.02 ? texture2D( tex, pos.zy * scale ) : vec4( 0.5, 0.5, 1.0, 0.0 );
  vec4 tY = w.y > 0.02 ? texture2D( tex, pos.xz * scale ) : vec4( 0.5, 0.5, 1.0, 0.0 );
  vec4 tZ = w.z > 0.02 ? texture2D( tex, pos.xy * scale ) : vec4( 0.5, 0.5, 1.0, 0.0 );
  vec2 dX = tX.xy * 2.0 - 1.0;
  vec2 dY = tY.xy * 2.0 - 1.0;
  vec2 dZ = tZ.xy * 2.0 - 1.0;
  vec3 pX = vec3( 0.0, dX.y, dX.x * s.x );
  vec3 pY = vec3( dY.x, 0.0, dY.y * s.y );
  vec3 pZ = vec3( dZ.x * s.z, dZ.y, 0.0 );
  vec3 dLocal = pX * w.x + pY * w.y + pZ * w.z;
  dLocal -= n * dot( dLocal, n );
  float a = tX.a * w.x + tY.a * w.y + tZ.a * w.z;
  return vec4( dLocal, a );
}

vec3 lookLocalToView( vec3 dLocal ) {
  return vLookAxisX * dLocal.x + vLookAxisY * dLocal.y + vLookAxisZ * dLocal.z;
}
`;

// Replaces #include <map_fragment> so the sRGB livery texture is sampled through vLookLiveryUv (UV2 or UV0),
// falling back cleanly to uColor1 when uOpticsParams.z == 0.0.
const [CARBON_U, CARBON_V] = frameUV('BLK', 0, 0, 0, []);
const FRAG_MAP = /* glsl */ `
float lookFaceSign = gl_FrontFacing ? 1.0 : -1.0;
vec3 lookLN = normalize( vLookLocalNormal ) * lookFaceSign;
vec3 lookW = lookTriWeights( lookLN );
float lookDist = length( vViewPosition );
float lookFlakeFade = 1.0 - smoothstep( 2.8, 13.5, lookDist );
float lookPeelFade = 1.0 - smoothstep( 1.6, 8.5, lookDist );
float lookWet = clamp( uWet, 0.0, 1.0 );
float lookRain = clamp( uRain, 0.0, 1.0 );
float lookSparkle = 0.0;
float lookDecalAtten = 1.0;
float lookBareCarbon = 0.0;
vec4 lookWater = ( max( lookWet, lookRain ) > 0.005 && uQuality > 0.5 )
  ? evalCarWaterBeads( vLookLocalPos, lookLN, lookWet, lookRain, uWaterMotion, uSpeed )
  : vec4( 0.0 );
float lookWaterMask = lookWater.w;
BodyworkDamage lookDmg = evalBodyworkDamage( vLookCarPos, lookLN, uDamageSpots, uDamageParams, uDamageMeta );

{
  vec3 baseCol = uColor1;
  #ifdef USE_MAP
  if ( uOpticsParams.z > 0.5 ) {
    vec4 texCol = texture2D( map, vLookLiveryUv );
    baseCol = mix( uColor1, texCol.rgb, texCol.a );
    // Keep bright low-saturation decal/number lettering crisp by dialing flake perturbation slightly on pure whites
    float maxC = max( baseCol.r, max( baseCol.g, baseCol.b ) );
    float minC = min( baseCol.r, min( baseCol.g, baseCol.b ) );
    float sat = ( maxC - minC ) / max( 1e-4, maxC );
    float isBrightNeutral = smoothstep( 0.65, 0.88, minC ) * ( 1.0 - smoothstep( 0.08, 0.25, sat ) );
    lookDecalAtten = mix( 1.0, 0.35, isBrightNeutral );

    // Only the dedicated mechanical swatch is carbon. Black lacquer and
    // dark decals must keep the team's finish, including on both wings.
    vec2 swatch = abs( vLookLiveryUv - vec2( ${CARBON_U}, ${CARBON_V} ) );
    lookBareCarbon = 1.0 - step( 0.001, max( swatch.x, swatch.y ) );
  }
  #endif

  // Viewing angle for multi-layer automotive lacquer colour flop (deep rich pigment at grazing angles)
  vec3 lookViewDir = normalize( vViewPosition );
  float lookNdotV = clamp( dot( normalize( vNormal ) * lookFaceSign, lookViewDir ), 0.0, 1.0 );
  float lookFres = pow( 1.0 - lookNdotV, 2.2 );

  float flop = uOpticsParams.x * mix( 0.55, 1.0, lookDecalAtten ) * ( 1.0 - lookBareCarbon );
  vec3 paintCol = baseCol * mix( 1.0 + flop * 0.12, 1.0 - flop * 0.58, pow( 1.0 - lookNdotV, 1.35 ) );

  // Pearlescent mica angular colour shift (painted panels only)
  if ( uOpticsParams.y > 0.005 && lookBareCarbon < 0.99 ) {
    paintCol = mix( paintCol, mix( paintCol * 0.52, uPearlShift, 0.60 ), lookFres * uOpticsParams.y * lookDecalAtten * ( 1.0 - lookBareCarbon ) );
  }

  // Subtle satin 2x2 carbon weave & neutral charcoal floor on bare-carbon wing/endplate/floor zones
  if ( lookBareCarbon > 0.01 ) {
    float bcTwill = dmgCarbonTwill( vLookCarPos, lookLN );
    vec3 bcCharcoal = max( baseCol, vec3( 0.0085, 0.0090, 0.0098 ) ) * mix( 0.80, 1.24, bcTwill );
    paintCol = mix( paintCol, bcCharcoal, lookBareCarbon );
  }

  // Analytic bodywork damage blending (zero cost on undamaged cars via uDamageMeta.x gate)
  if ( uDamageMeta.x > 0.005 ) {
    // 1. Abraded / micro-scratched clearcoat haze (linear-space calibrated: dulls paint, tight linear scratches)
    float paintLum = dot( paintCol, vec3( 0.2126, 0.7152, 0.0722 ) );
    vec3 hazeCol = mix( paintCol * 0.78, vec3( paintLum * 0.72 + 0.045 ), 0.52 );
    paintCol = mix( paintCol, hazeCol, clamp( lookDmg.scuff * 0.22 * ( 1.0 - lookBareCarbon * 0.75 ) + lookDmg.scratches * 0.28, 0.0, 0.44 ) );

    // 2. Concrete / Armco barrier fine graze streaks (kind 1, clearly legible on shallow scrapes & endplates)
    if ( lookDmg.graze > 0.005 ) {
      vec3 grazeCol = mix( vec3( 0.22, 0.225, 0.235 ), vec3( 0.11, 0.115, 0.125 ), lookBareCarbon );
      paintCol = mix( paintCol, grazeCol, clamp( lookDmg.graze * 0.56, 0.0, 0.62 ) );
    }

    // 3. Stretched dark tyre-mark rubber smears (kind 2 tyre barrier / kind 3 wheel-to-wheel contact)
    if ( lookDmg.rubber > 0.005 ) {
      vec3 rubberCol = vec3( 0.007, 0.0075, 0.0085 );
      paintCol = mix( paintCol, rubberCol, clamp( lookDmg.rubber * 0.90, 0.0, 0.92 ) );
    }

    // 4. Tight chipped lacquer-to-primer fracture lip around exposed carbon (suppressed on bare carbon wings)
    if ( lookDmg.rim > 0.005 ) {
      vec3 primerCol = mix( vec3( 0.14, 0.145, 0.155 ), vec3( 0.062, 0.065, 0.072 ), lookBareCarbon );
      paintCol = mix( paintCol, primerCol, clamp( lookDmg.rim * mix( 0.62, 0.30, lookBareCarbon ), 0.0, 0.65 ) );
    }

    // 5. Exposed dark woven 2x2 twill raw carbon-fibre core (and gritty dark frayed resin splinters on bare carbon wings)
    if ( lookDmg.carbon > 0.005 ) {
      float cfTwill = dmgCarbonTwill( vLookCarPos, lookLN );
      vec3 exposedCarbon = mix( vec3( 0.008, 0.009, 0.011 ), vec3( 0.038, 0.041, 0.047 ), cfTwill );
      vec3 frayedCarbon = mix( vec3( 0.018, 0.020, 0.023 ), vec3( 0.064, 0.068, 0.075 ), cfTwill );
      exposedCarbon = mix( exposedCarbon, frayedCarbon, lookBareCarbon * 0.85 );
      paintCol = mix( paintCol, exposedCarbon, clamp( lookDmg.carbon, 0.0, 1.0 ) );
    }
  }

  // Localized water-bead darkening + very subtle ambient dampness between beads (waxed finish stays intact)
  float beadDarken = mix( 0.10, 0.22, clamp( uPaintParams.x, 0.0, 1.0 ) );
  paintCol *= mix( 1.0 - lookWet * 0.05, 1.0 - beadDarken, lookWaterMask );

  diffuseColor.rgb *= paintCol;
}
`;

// Inject right after #include <roughnessmap_fragment>
// Roughness drops ONLY on bead & streak footprints (0.045); bare carbon and scuffed/damaged areas stay satin/rough.
const FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  float r = mix( uPaintParams.x, 0.58, lookBareCarbon );
  if ( uDamageMeta.x > 0.005 ) {
    r = mix( r, max( r, 0.64 ), clamp( lookDmg.scuff * 0.88 + lookDmg.scratches * 0.30, 0.0, 1.0 ) );
    r = mix( r, 0.76, clamp( lookDmg.carbon, 0.0, 1.0 ) );
    r = mix( r, 0.88, clamp( lookDmg.rubber, 0.0, 1.0 ) );
  }
  float wetDrop = lookWaterMask * ( 1.0 - clamp( max( lookDmg.carbon, lookDmg.rubber ) * 0.70, 0.0, 0.70 ) );
  r = mix( r, 0.045, wetDrop );
  roughnessFactor = clamp( r, 0.04, 1.0 );
}
`;

// Inject right after #include <metalnessmap_fragment>
const FRAG_METAL = /* glsl */ `
#include <metalnessmap_fragment>
{
  float m = uPaintParams.y * mix( 0.45, 1.0, lookDecalAtten ) * ( 1.0 - lookBareCarbon );
  if ( uDamageMeta.x > 0.005 ) {
    m *= ( 1.0 - clamp( lookDmg.carbon + lookDmg.rubber + lookDmg.scuff * 0.55, 0.0, 1.0 ) );
    m = clamp( m + lookDmg.graze * 0.26, 0.0, 1.0 );
  }
  metalnessFactor = clamp( m, 0.0, 1.0 );
}
`;

// Inject right after #include <normal_fragment_maps> (base pigment coat normal: metallic micro-flake + impact dent relief)
const FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
{
  float dmgNoFlake = 1.0 - clamp( lookBareCarbon + lookDmg.carbon + lookDmg.rubber + lookDmg.scuff * 0.65, 0.0, 1.0 );
  float flakeW = uMicroParams.x * lookFlakeFade * lookDecalAtten * uFlakeEnable * step( 0.5, uQuality ) * dmgNoFlake;
  if ( flakeW > 0.003 ) {
    vec4 fl = lookTriNormal( uFlakeNormal, vLookLocalPos, lookLN, lookW, uMicroParams.y );
    normal = normalize( normal + lookLocalToView( fl.xyz * flakeW ) );
    lookSparkle = fl.w * lookFlakeFade * uMicroParams.z * lookDecalAtten * uFlakeEnable * dmgNoFlake;
    if ( lookSparkle > 0.003 ) {
      diffuseColor.rgb *= 1.0 + ( lookSparkle - 0.5 * uMicroParams.z * lookFlakeFade ) * 0.14;
    }
  }
  if ( uDamageMeta.x > 0.005 && dot( lookDmg.normalDelta, lookDmg.normalDelta ) > 1e-7 ) {
    normal = normalize( normal + lookLocalToView( lookDmg.normalDelta ) );
  }
}
`;

// Inject right after #include <clearcoat_normal_fragment_maps> (outer lacquer: orange peel + water beads + damage scuffs)
const FRAG_COAT_NORMAL = /* glsl */ `
#include <clearcoat_normal_fragment_maps>
#ifdef USE_CLEARCOAT
{
  vec3 coatDeltaLocal = vec3( 0.0 );
  float peelKeep = 1.0 - clamp( lookBareCarbon + lookDmg.carbon + lookDmg.rubber, 0.0, 1.0 );
  float peelW = uMicroParams.w * lookPeelFade * uPeelEnable * step( 0.5, uQuality ) * peelKeep;
  if ( peelW > 0.001 ) {
    vec4 op = lookTriNormal( uOrangePeel, vLookLocalPos, lookLN, lookW, 18.0 );
    coatDeltaLocal += op.xyz * peelW * ( 1.0 - lookWaterMask * 0.85 );
  }
  if ( uDamageMeta.x > 0.005 && lookDmg.scuff > 0.01 ) {
    coatDeltaLocal += lookDmg.normalDelta * 0.55;
  }
  if ( lookWaterMask > 0.005 ) {
    coatDeltaLocal += lookWater.xyz;
  }
  if ( dot( coatDeltaLocal, coatDeltaLocal ) > 1e-8 ) {
    clearcoatNormal = normalize( clearcoatNormal + lookLocalToView( coatDeltaLocal ) );
  }
}
#endif
`;

// Inject right after #include <lights_physical_fragment> to apply finish clearcoat, satin bare carbon & damage abrasion
const FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
{
  float cc = mix( uPaintParams.z, 0.05, lookBareCarbon );
  float ccr = mix( uPaintParams.w, 0.48, lookBareCarbon );
  if ( uDamageMeta.x > 0.005 ) {
    cc *= ( 1.0 - clamp( lookDmg.scuff * 0.74, 0.0, 0.78 ) );
    ccr = mix( ccr, 0.58, clamp( lookDmg.scuff * 0.88, 0.0, 1.0 ) );
    float strip = clamp( max( lookDmg.carbon, lookDmg.rubber * 0.92 ), 0.0, 1.0 );
    cc *= ( 1.0 - strip );
    ccr = mix( ccr, 0.74, strip );
  }
  float wetGloss = lookWaterMask * ( 1.0 - clamp( max( lookDmg.carbon, lookDmg.rubber ) * 0.65, 0.0, 0.65 ) );
  cc = mix( cc, 1.0, wetGloss );
  ccr = mix( ccr, 0.026, wetGloss );
  material.clearcoat = clamp( cc, 0.0, 1.0 );
  material.clearcoatRoughness = clamp( ccr + geometryRoughness * 0.85, 0.024, 1.0 );

  // Suppress mirror-like grazing horizon washout on bare-carbon wings/endplates & exposed damaged carbon/rubber
  float matteSuppress = clamp( max( lookBareCarbon, max( lookDmg.carbon, lookDmg.rubber ) ), 0.0, 1.0 ) * ( 1.0 - wetGloss * 0.82 );
  material.clearcoatF90 = mix( 1.0, 0.18, matteSuppress );
  material.specularF90 = mix( material.specularF90, 0.30, matteSuppress );
  material.specularColor *= mix( 1.0, 0.48, matteSuppress );
}
#endif
`;

// Enhanced baked UV1 AO: indirect diffuse + subtle crevice direct diffuse + Lagarde specular & clearcoat occlusion.
const FRAG_AOMAP = /* glsl */ `
#ifdef USE_AOMAP
  float rawAo = max( texture2D( aoMap, vAoMapUv ).r, 0.14 );
  float ambientOcclusion = ( rawAo - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  reflectedLight.directDiffuse *= mix( 1.0, ambientOcclusion, 0.28 );
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
  #if defined( USE_CLEARCOAT )
    float dotNVc = saturate( dot( clearcoatNormal, geometryViewDir ) );
    clearcoatSpecularIndirect *= computeSpecularOcclusion( dotNVc, ambientOcclusion, material.clearcoatRoughness );
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
#endif
`;

function derivePearlShift(hex) {
  const c = new THREE.Color(hex || '#ffffff');
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return new THREE.Color().setHSL(
    (hsl.h + 0.075) % 1.0,
    Math.min(1, hsl.s * 0.9 + 0.12),
    Math.min(0.85, hsl.l * 1.15 + 0.14)
  );
}

export function resolveFinish(finish) {
  const f = typeof finish === 'string' ? finish.toLowerCase() : 'gloss';
  return FINISH_PRESETS[f] ? f : 'gloss';
}

export function applyFinishToUniforms(uniforms, finishName) {
  const name = resolveFinish(finishName);
  const p = FINISH_PRESETS[name];
  uniforms.uPaintParams.value.set(p.roughness, p.metalness, p.clearcoat, p.clearcoatRoughness);
  uniforms.uMicroParams.value.set(p.flakeStrength, p.flakeScale, p.flakeSparkle, p.orangePeel);
  uniforms.uOpticsParams.value.x = p.flopDarken;
  uniforms.uOpticsParams.value.y = p.pearlStrength;
  return name;
}

export function updatePaintTeam(mat, team = {}, { isSecondary = false, isAccent = false } = {}) {
  const u = mat && mat.userData && mat.userData.paintUniforms;
  if (!u) return;
  const c1 = isAccent ? (team.accent || team.color2 || team.color || '#ffffff')
    : isSecondary ? (team.color2 || '#14161c')
    : (team.color || '#e01420');
  u.uColor1.value.set(c1);
  u.uPearlShift.value.copy(team.pearlShift ? new THREE.Color(team.pearlShift) : derivePearlShift(c1));
  if (team.finish) applyFinishToUniforms(u, team.finish);
}

export function setPaintLivery(mat, liveryMap = null, { useUv2 = false } = {}) {
  const fb = getFallbacks();
  const u = mat && mat.userData && mat.userData.paintUniforms;
  if (!u) return;
  if (liveryMap) {
    if (liveryMap.colorSpace !== THREE.SRGBColorSpace) liveryMap.colorSpace = THREE.SRGBColorSpace;
    mat.map = liveryMap;
    u.uOpticsParams.value.z = 1.0;
    u.uLiveryUvMode.value = useUv2 ? 1.0 : 0.0;
  } else {
    mat.map = fb.whiteSrgb;
    u.uOpticsParams.value.z = 0.0;
    u.uLiveryUvMode.value = 0.0;
  }
  mat.needsUpdate = false; // texture uniform swap only; zero shader recompile
}

export function setPaintFinish(mat, finishName) {
  const u = mat && mat.userData && mat.userData.paintUniforms;
  if (!u) return 'gloss';
  const f = applyFinishToUniforms(u, finishName);
  mat.userData.finish = f;
  return f;
}

/**
 * Creates a physically based car paint MeshPhysicalMaterial sharing ONE compiled WebGLProgram across
 * all teams, liveries, finishes and quality tiers.
 */
export function createPaintMaterial({
  team = {},
  finish,
  liveryMap = null,
  useUv2 = false,
  ao = null,
  sharedMaps = {},
  wetUniform = { value: 0 },
  rainUniform = { value: 0 },
  timeUniform = { value: 0 },
  speedUniform = { value: 0 },
  waterMotionUniform = { value: new THREE.Vector4(0, 0, 0, 0) },
  qualityUniform = { value: 2 },
  flakeEnableUniform = { value: 1 },
  peelEnableUniform = { value: 1 },
  damageUniforms = null,
  isSecondary = false,
  isAccent = false,
  name = 'look-paint',
} = {}) {
  const fb = getFallbacks();
  const finishName = resolveFinish(finish || team.finish || 'gloss');
  const preset = FINISH_PRESETS[finishName];
  const dmg = damageUniforms || createDamageUniforms(THREE.Vector4);

  const aoTex = ao || fb.white;
  if (ao && ao.channel === 0 && !(ao.userData && ao.userData.useUv0)) ao.channel = 1;

  if (liveryMap && liveryMap.colorSpace !== THREE.SRGBColorSpace) {
    liveryMap.colorSpace = THREE.SRGBColorSpace;
  }

  const mat = new THREE.MeshPhysicalMaterial({
    name,
    color: 0xffffff,
    map: liveryMap || fb.whiteSrgb,     // always bound so USE_MAP & vMapUv are constant across all teams
    aoMap: aoTex,                       // always bound so USE_AOMAP is constant across all teams
    aoMapIntensity: ao ? 0.85 : 0.0,
    roughness: preset.roughness,
    metalness: preset.metalness,
    clearcoat: 1.0,                     // always active so USE_CLEARCOAT is constant; modulated by uPaintParams.z
    clearcoatRoughness: preset.clearcoatRoughness,
    ior: preset.ior,
    reflectivity: 0.42,
    specularIntensity: 0.78,
    envMapIntensity: 1.05,
    side: THREE.DoubleSide,
    shadowSide: THREE.FrontSide,
  });

  const uniforms = {
    uFlakeNormal: { value: sharedMaps.flakeNormal || fb.flatNormal },
    uOrangePeel: { value: sharedMaps.orangePeel || fb.flatNormal },
    uRainBeads: { value: sharedMaps.rainBeads || fb.flatNormal },
    uColor1: { value: new THREE.Color('#e01420') },
    uPearlShift: { value: new THREE.Color('#ff8866') },
    uPaintParams: { value: new THREE.Vector4(preset.roughness, preset.metalness, preset.clearcoat, preset.clearcoatRoughness) },
    uMicroParams: { value: new THREE.Vector4(preset.flakeStrength, preset.flakeScale, preset.flakeSparkle, preset.orangePeel) },
    uOpticsParams: { value: new THREE.Vector4(preset.flopDarken, preset.pearlStrength, liveryMap ? 1.0 : 0.0, 0.0) },
    uLiveryUvMode: { value: liveryMap && useUv2 ? 1.0 : 0.0 },
    uCarPosScale: { value: new THREE.Vector3(1, 1, 1) },
    uCarPosOffset: { value: new THREE.Vector3(0, 0, 0) },
    uDamageSpots: dmg.uDamageSpots,
    uDamageParams: dmg.uDamageParams,
    uDamageMeta: dmg.uDamageMeta,
    uDamageWing: dmg.uDamageWing,
    uWet: wetUniform,
    uRain: rainUniform,
    uTime: timeUniform,
    uSpeed: speedUniform,
    uWaterMotion: waterMotionUniform,
    uQuality: qualityUniform,
    uFlakeEnable: flakeEnableUniform,
    uPeelEnable: peelEnableUniform,
  };

  mat.userData.paintUniforms = uniforms;
  mat.userData.damageUniforms = dmg;
  mat.userData.finish = finishName;
  mat.userData.role = isAccent ? 'paint_accent' : isSecondary ? 'paint_b' : 'paint';
  updatePaintTeam(mat, team, { isSecondary, isAccent });

  // Single program cache key across ALL teams, finishes, quality tiers, intact and damaged cars.
  mat.customProgramCacheKey = () => 'f1-car-paint-v5';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <begin_vertex>', VERT_BEGIN)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n' + VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <map_fragment>', FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
      .replace('#include <metalnessmap_fragment>', FRAG_METAL)
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
      .replace('#include <clearcoat_normal_fragment_maps>', FRAG_COAT_NORMAL)
      .replace('#include <lights_physical_fragment>', FRAG_PHYS)
      .replace('#include <aomap_fragment>', FRAG_AOMAP);
  };

  // Preserve live uniform references across Three.js Material.clone() (e.g. stage.js wrapCockpitDownClamp
  // on the driven player car and cockpit/tub.js) so JSON-cloning userData never detaches uCarPosScale,
  // uDamage*, or uWaterMotion from the compiled shader closure.
  const baseClone = mat.clone;
  mat.clone = function clonePaintMaterial() {
    const savedUd = this.userData;
    this.userData = {};
    const copy = baseClone.call(this);
    this.userData = savedUd;
    copy.userData = Object.assign({}, savedUd);
    copy.onBeforeCompile = this.onBeforeCompile;
    copy.customProgramCacheKey = this.customProgramCacheKey;
    copy.clone = mat.clone;
    return copy;
  };

  return mat;
}

export function disposePaintFallbacks() {
  if (!FALLBACKS) return;
  for (const t of Object.values(FALLBACKS)) t.dispose();
  FALLBACKS = null;
}
