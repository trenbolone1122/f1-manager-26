// Runtime car material library for Formula 1 cars (Three.js r160, WebGL2).
//
// Maps every Blender / runtime material role onto physically based materials, sharing team and global
// materials across all cars on track (22-car grid) and sharing one compiled paint shader program across
// all teams and paint finishes.
import * as THREE from 'three';
import {
  carbonTwill, cloth, pebble, suede, webbing, grain, brushed, foam, texture as kitTexture,
} from '../kit/tex.js';
import {
  createPaintMaterial, updatePaintTeam, setPaintFinish, setPaintLivery, resolveFinish, WATER_BEADS_GLSL,
} from './paint.js';
import {
  createCarWaterBeadsState, stepCarWaterBeadsState,
} from './rain-motion.js';
import {
  createDamageUniforms, packDamageState, DAMAGE_VERTEX_GLSL,
} from './damage.js';
import { loadTextureAsync } from '../perf/loaders.js';

export const COMPOUND_COLORS = {
  S: '#e6161f',
  M: '#f2c400',
  H: '#f0f3f8',
  I: '#18c24c',
  W: '#197cf2',
};

export const MATERIAL_ROLES = [
  'paint', 'paint_b', 'paint_accent', 'carbon', 'carbon_matte',
  'metal', 'metal_dark', 'titanium', 'gold', 'plastic', 'rubber',
  'tyre', 'tyre_band', 'rim', 'wheel_cover', 'brake_disc', 'caliper',
  'glass', 'mirror_glass', 'light_rain', 'led',
  'suit', 'suit_b', 'glove', 'helmet', 'visor', 'belt', 'foam', 'decal',
];

const LOOK_TEX_BASE = new URL('../../../assets/textures/look/', import.meta.url).href;
const CAR_TEX_BASE = new URL('../../../assets/textures/car/', import.meta.url).href;

function makeSolid(r, g, b, a, srgb = false) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// Normalizes raw Blender / GLB material names (e.g. "paint.001", "Mat_carbon_matte") to a canonical role.
export function normalizeRole(rawName, meshName = '') {
  const clean = s => String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\.\d+$/, '')
    .replace(/_lod\d+$/, '')
    .replace(/^(mat_|m_|f1_|car[-_])/, '')
    .replace(/[-\s]+/g, '_');

  const n = clean(rawName);
  if (MATERIAL_ROLES.includes(n)) return n;

  // Common aliases from GLBs or stand-in meshes
  const aliases = {
    body: 'paint',
    livery: 'paint',
    chassis: 'paint',
    flaps: 'paint',
    steering_top: 'paint',
    paint_primary: 'paint',
    paint_secondary: 'paint_b',
    paint_2: 'paint_b',
    accent: 'paint_accent',
    carbon_gloss: 'carbon',
    carbon_fibre: 'carbon',
    carbon_fiber: 'carbon',
    carbon_raw: 'carbon_matte',
    cf_gloss: 'carbon',
    cf_matte: 'carbon_matte',
    tire: 'tyre',
    tire_band: 'tyre_band',
    tyre_stripe: 'tyre_band',
    tire_stripe: 'tyre_band',
    wheel: 'tyre',
    wheel_rim: 'rim',
    cover: 'wheel_cover',
    brake: 'brake_disc',
    rotor: 'brake_disc',
    brake_rotor: 'brake_disc',
    brake_caliper: 'caliper',
    rainlight: 'light_rain',
    rain_light: 'light_rain',
    rear_light: 'light_rain',
    mirror: 'mirror_glass',
    exhaust: 'titanium',
    foil: 'gold',
    gold_foil: 'gold',
    chrome: 'metal',
    steel: 'metal',
    aluminium: 'metal',
    aluminum: 'metal',
    harness: 'belt',
    headrest: 'foam',
    number: 'decal',
    sticker: 'decal',
  };
  if (aliases[n]) return aliases[n];

  // Check substring matches for prefixed names like "f1_carbon_matte_floor"
  for (const role of [
    'carbon_matte', 'metal_dark', 'paint_accent', 'paint_b', 'tyre_band', 'wheel_cover',
    'brake_disc', 'mirror_glass', 'light_rain', 'suit_b',
    'carbon', 'paint', 'titanium', 'caliper', 'helmet', 'visor', 'rubber',
    'plastic', 'tyre', 'metal', 'glass', 'glove', 'gold', 'suit', 'belt',
    'foam', 'rim', 'led', 'decal',
  ]) {
    if (n.includes(role)) return role;
  }

  // Fallback on mesh name for stand-in meshes
  const mn = clean(meshName);
  if (mn === 'contact_shadow' || n === 'contact_shadow') return null;
  if (mn === 'misc' || n === 'misc') return 'carbon_misc';
  if (mn === 'steering') return 'carbon_matte';
  if (mn === 'body' || mn === 'flaps' || mn === 'steering_top') return 'paint';
  if (mn === 'rainlight') return 'light_rain';
  if (aliases[mn]) return aliases[mn];

  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Carbon fibre shader (object-space metric 2x2 twill weave, 2 mm tow, anisotropic warp/weft shimmer + wet)
// ---------------------------------------------------------------------------------------------------------
const CARBON_VERT_PARS = /* glsl */ `
uniform vec3 uCarPosScale;
uniform vec3 uCarPosOffset;
uniform vec4 uDamageWing;
varying vec3 vCfLocalPos;
varying vec3 vCfLocalNorm;
varying vec3 vCfAxisX;
varying vec3 vCfAxisY;
varying vec3 vCfAxisZ;
` + DAMAGE_VERTEX_GLSL;

const CARBON_VERT_BODY = /* glsl */ `
vec3 cfCarPos0 = position * uCarPosScale + uCarPosOffset;
vec3 cfWingDisp = evalDamageWingDeform( cfCarPos0, uDamageWing );
transformed += cfWingDisp / max( abs( uCarPosScale ), vec3( 1e-4 ) );
vCfLocalPos = position;
vCfLocalNorm = normalize( normal );
vCfAxisX = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
vCfAxisY = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
vCfAxisZ = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
`;

const CARBON_FRAG_PARS = /* glsl */ `
uniform sampler2D uCfColor;
uniform sampler2D uCfNormal;
uniform sampler2D uCfRough;
uniform sampler2D uCfDir;
uniform vec4 uCfParams;   // x: scale (tiles/m), y: normalStrength, z: baseClearcoat, w: baseCoatRough
uniform vec4 uCfLook;     // x: anisoStrength, y: roughMin, z: roughMax, w: keepVertexColor
uniform float uWet;

varying vec3 vCfLocalPos;
varying vec3 vCfLocalNorm;
varying vec3 vCfAxisX;
varying vec3 vCfAxisY;
varying vec3 vCfAxisZ;

vec3 cfTriW( vec3 n ) {
  vec3 w = pow( abs( n ), vec3( 4.0 ) );
  return w / max( 1e-4, w.x + w.y + w.z );
}

vec4 cfTriSample( sampler2D tex, vec3 p, vec3 w, float s ) {
  vec4 a = w.x > 0.02 ? texture2D( tex, p.zy * s ) : vec4( 0.0 );
  vec4 b = w.y > 0.02 ? texture2D( tex, p.xz * s ) : vec4( 0.0 );
  vec4 c = w.z > 0.02 ? texture2D( tex, p.xy * s ) : vec4( 0.0 );
  return a * w.x + b * w.y + c * w.z;
}

vec3 cfTriNormalLocal( sampler2D tex, vec3 p, vec3 n, vec3 w, float s ) {
  vec3 sg = sign( n );
  sg = mix( vec3( 1.0 ), sg, step( vec3( 0.001 ), abs( sg ) ) );
  vec2 dX = w.x > 0.02 ? ( texture2D( tex, p.zy * s ).xy * 2.0 - 1.0 ) : vec2( 0.0 );
  vec2 dY = w.y > 0.02 ? ( texture2D( tex, p.xz * s ).xy * 2.0 - 1.0 ) : vec2( 0.0 );
  vec2 dZ = w.z > 0.02 ? ( texture2D( tex, p.xy * s ).xy * 2.0 - 1.0 ) : vec2( 0.0 );
  vec3 d = vec3( 0.0, dX.y, dX.x * sg.x ) * w.x
         + vec3( dY.x, 0.0, dY.y * sg.y ) * w.y
         + vec3( dZ.x * sg.z, dZ.y, 0.0 ) * w.z;
  return d - n * dot( d, n );
}
`;

const CARBON_FRAG_MAP = /* glsl */ `
#include <map_fragment>
float cfFaceSign = gl_FrontFacing ? 1.0 : -1.0;
vec3 cfLN = normalize( vCfLocalNorm ) * cfFaceSign;
vec3 cfW = cfTriW( cfLN );
float cfScale = uCfParams.x;
float cfDist = length( vViewPosition );
float cfDetail = 1.0 - smoothstep( 2.8, 15.0, cfDist );
// sharedMaps.carbonColor is uploaded as SRGB8_ALPHA8 so WebGL2 already decodes it to linear (~0.014..0.036)
vec3 cfColRaw = cfTriSample( uCfColor, vCfLocalPos, cfW, cfScale ).rgb;
vec3 cfCol = cfColRaw * 0.72;
vec4 cfDirSample = cfTriSample( uCfDir, vCfLocalPos, cfW, cfScale );
float cfRoughSample = cfTriSample( uCfRough, vCfLocalPos, cfW, cfScale ).g;
float cfWet = clamp( uWet, 0.0, 1.0 );

// Alternating warp/weft anisotropic glint based on viewing angle against the local tow axis
vec3 cfViewDir = normalize( vViewPosition );
vec3 cfAxisA = normalize( cross( abs( cfLN.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ), cfLN ) );
vec3 cfAxisB = cross( cfLN, cfAxisA );
vec3 cfTowLocal = normalize( mix( cfAxisA, cfAxisB, step( 0.5, cfDirSample.g ) ) );
vec3 cfTowView = normalize( vCfAxisX * cfTowLocal.x + vCfAxisY * cfTowLocal.y + vCfAxisZ * cfTowLocal.z );
float cfAniso = 1.0 - abs( dot( cfTowView, cfViewDir ) );
float cfShimmer = mix( 0.65, 1.85, pow( cfAniso, 2.2 ) ) * mix( 1.0, 0.80 + 0.40 * cfDirSample.b, cfDetail );

vec3 cfBase = cfCol * mix( 1.0, cfShimmer, uCfLook.x * ( 0.45 + 0.55 * cfDetail ) );
cfBase *= 1.0 - cfWet * 0.30;

if ( uCfLook.w > 0.5 ) {
  // Stand-in vertex-coloured misc: apply twill weave modulation to dark carbon parts, leave bright coloured bits intact
  float lum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
  float isDark = 1.0 - smoothstep( 0.08, 0.26, lum );
  diffuseColor.rgb = mix( diffuseColor.rgb * ( 1.0 - cfWet * 0.14 ), mix( diffuseColor.rgb, cfBase * 1.15, 0.85 ), isDark );
} else {
  diffuseColor.rgb = cfBase;
}
`;

const CARBON_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  float r = mix( uCfLook.y, uCfLook.z, cfRoughSample );
  r = mix( r, min( r, 0.16 ), cfWet * 0.75 );
  roughnessFactor = clamp( r, 0.05, 1.0 );
}
`;

const CARBON_FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
if ( cfDetail > 0.01 ) {
  vec3 dL = cfTriNormalLocal( uCfNormal, vCfLocalPos, cfLN, cfW, cfScale );
  vec3 dV = vCfAxisX * dL.x + vCfAxisY * dL.y + vCfAxisZ * dL.z;
  normal = normalize( normal + dV * ( uCfParams.y * cfDetail ) );
}
`;

const CARBON_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
{
  float cc = mix( uCfParams.z, 0.88, cfWet * 0.85 );
  float ccr = mix( uCfParams.w, 0.042, cfWet * 0.82 );
  material.clearcoat = clamp( cc, 0.0, 1.0 );
  material.clearcoatRoughness = clamp( ccr + geometryRoughness * 0.85, 0.040, 1.0 );
  material.clearcoatF90 = mix( 0.20, 0.90, cfWet * 0.85 );
}
#endif
// Anisotropic warp/weft micro-specular modulation so 2x2 twill catches directional sun shimmer at close range
float cfSpecAniso = mix( 0.72, 1.38, pow( cfAniso, 1.8 ) * ( 0.35 + 0.65 * cfDetail ) );
material.specularColor *= cfSpecAniso * mix( 0.68, 1.0, cfWet * 0.80 );
// Keep grazing Fresnel calm & satin on dry woven carbon so green/sky horizons never wash bare carbon teal
material.specularF90 = mix( material.specularF90 * 0.38, 0.86, cfWet * 0.80 );
`;

function createCarbonMaterial({
  matte = false,
  vertexColors = false,
  sharedMaps,
  wetUniform,
  damageUniforms = null,
  ao = null,
  normalMap = null,
  normalScale = 0.42,
  name = 'look-carbon',
} = {}) {
  if (ao && ao.channel === 0 && !(ao.userData && ao.userData.useUv0)) ao.channel = 1;
  const dmg = damageUniforms || createDamageUniforms(THREE.Vector4);
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    color: 0xffffff,
    vertexColors,
    aoMap: ao || sharedMaps.white,
    aoMapIntensity: ao ? 0.78 : 0.0,
    normalMap: normalMap || null,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughness: matte ? 0.70 : 0.56,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: matte ? 0.58 : 0.46,
    ior: matte ? 1.34 : 1.38,
    reflectivity: matte ? 0.22 : 0.28,
    specularIntensity: matte ? 0.24 : 0.34,
    specularColor: new THREE.Color('#c2c6ce'),
    envMapIntensity: matte ? 0.24 : 0.30,
    side: THREE.DoubleSide,
    shadowSide: THREE.FrontSide,
  });

  // 8 tows per tile * 2 mm per tow = 16 mm tile -> 62.5 tiles/metre
  const uniforms = {
    uCfColor: { value: sharedMaps.carbonColor },
    uCfNormal: { value: sharedMaps.carbonNormal },
    uCfRough: { value: sharedMaps.carbonRough },
    uCfDir: { value: sharedMaps.carbonDir },
    uCfParams: { value: new THREE.Vector4(62.5, matte ? 0.62 : 0.52, matte ? 0.0 : 0.05, matte ? 0.58 : 0.46) },
    uCfLook: { value: new THREE.Vector4(matte ? 0.56 : 0.82, matte ? 0.60 : 0.48, matte ? 0.82 : 0.68, vertexColors ? 1.0 : 0.0) },
    uCarPosScale: { value: new THREE.Vector3(1, 1, 1) },
    uCarPosOffset: { value: new THREE.Vector3(0, 0, 0) },
    uDamageWing: dmg.uDamageWing,
    uWet: wetUniform,
  };

  mat.userData.carbonUniforms = uniforms;
  mat.userData.damageUniforms = dmg;
  mat.userData.role = vertexColors ? 'carbon_misc' : (matte ? 'carbon_matte' : 'carbon');
  const key = 'f1-carbon-v3-' + (vertexColors ? 'vc' : 'std') + (normalMap ? '-nm' : '');
  mat.customProgramCacheKey = () => key;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + CARBON_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + CARBON_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + CARBON_FRAG_PARS)
      .replace('#include <map_fragment>', CARBON_FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', CARBON_FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', CARBON_FRAG_NORMAL)
      .replace('#include <lights_physical_fragment>', CARBON_FRAG_PHYS);
  };
  // Preserve live uniform references across Material.clone() (e.g. stage.js wrapCockpitDownClamp, tub.js)
  const baseClone = mat.clone;
  mat.clone = function cloneCarbonMaterial() {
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

// ---------------------------------------------------------------------------------------------------------
// Racing tyre rubber shader (procedural fallback: tread vs sidewall, wear/flat-spot, slick/inter/wet, wet film)
// ---------------------------------------------------------------------------------------------------------
const RUBBER_ENV_CLAMP_GLSL = /* glsl */ `
vec3 rubberClampEnv( vec3 c, float knee, float cap ) {
  float lum = max( max( c.r, c.g ), c.b );
  if ( lum <= knee || lum <= 0.0001 ) return c;
  float over = lum - knee;
  float span = max( cap - knee, 0.001 );
  float mapped = knee + span * ( over / ( over + span ) );
  return c * ( mapped / lum );
}
`;

const TYRE_VERT_PARS = /* glsl */ `
varying vec3 vTyreLocalPos;
varying vec3 vTyreLocalNorm;
varying vec3 vTyreAxisX;
varying vec3 vTyreAxisY;
varying vec3 vTyreAxisZ;
`;

const TYRE_VERT_BODY = /* glsl */ `
vTyreLocalPos = position;
vTyreLocalNorm = normalize( normal );
vTyreAxisX = normalize( normalMatrix * vec3( 1.0, 0.0, 0.0 ) );
vTyreAxisY = normalize( normalMatrix * vec3( 0.0, 1.0, 0.0 ) );
vTyreAxisZ = normalize( normalMatrix * vec3( 0.0, 0.0, 1.0 ) );
`;

const TYRE_FRAG_PARS = /* glsl */ `
uniform sampler2D uTreadNormal;
uniform float uTreadMode;  // 0 = slick, 1 = inter, 2 = full wet
uniform float uWet;
uniform float uWear;
uniform float uFlatSpot;

varying vec3 vTyreLocalPos;
varying vec3 vTyreLocalNorm;
varying vec3 vTyreAxisX;
varying vec3 vTyreAxisY;
varying vec3 vTyreAxisZ;
` + RUBBER_ENV_CLAMP_GLSL;

const TYRE_FRAG_MAP = /* glsl */ `
#include <map_fragment>
float tFaceSign = gl_FrontFacing ? 1.0 : -1.0;
vec3 tLN = normalize( vTyreLocalNorm ) * tFaceSign;
float tSidewall = smoothstep( 0.36, 0.72, abs( tLN.x ) );
float tDist = length( vViewPosition );
float tFade = 1.0 - smoothstep( 4.0, 20.0, tDist );
float tWet = clamp( uWet, 0.0, 1.0 );
float tWear = clamp( uWear, 0.0, 1.0 );
float tFlat = clamp( uFlatSpot, 0.0, 1.0 );
float tNewSheen = 1.0 - smoothstep( 0.0, 0.16, tWear );
float tTreadDepth = mix( 1.0, 0.20, smoothstep( 0.04, 0.98, tWear ) );

// Cylindrical UV for tread (locked to local wheel geometry spinning around X)
float tAngle = atan( vTyreLocalPos.y, vTyreLocalPos.z );
float tU01 = fract( tAngle / 6.2831853 + 0.5 );
float tU = tU01 * ( uTreadMode > 0.5 ? 10.0 : 12.0 );
float tV = clamp( vTyreLocalPos.x / 0.36 + 0.5, 0.02, 0.98 );
vec4 tTex = texture2D( uTreadNormal, vec2( tU, tV ) );
float tGrooveRaw = mix( 1.0, tTex.a, 1.0 - tSidewall );
float tGroove = mix( 1.0, tGrooveRaw, uTreadMode > 0.5 ? tTreadDepth : 1.0 );

// Lock-up flat spot patch (rotates with wheel geometry)
float tFlatMask = 0.0;
if ( tFlat > 0.005 && tSidewall < 0.5 ) {
  float duF = abs( fract( tU01 - 0.18 + 0.5 ) - 0.5 );
  float wF = 0.045 + 0.032 * tFlat;
  tFlatMask = ( 1.0 - smoothstep( wF * 0.55, wF, duF ) )
    * ( 1.0 - smoothstep( 0.28, 0.44, abs( tV - 0.5 ) ) )
    * smoothstep( 0.04, 0.65, tFlat ) * ( 1.0 - tSidewall );
}

// Sidewall molded concentric ribs
float tRad = length( vTyreLocalPos.yz );
float tRib = sin( tRad * 260.0 ) * 0.5 + 0.5;
float tSideTone = mix( 0.94, 1.04, tRib );

// Deep carbon-black vulcanized racing rubber when new, greyer scrubbed/worn rubber as wear rises
vec3 treadCol = vec3( 0.009, 0.0095, 0.0105 ) * mix( 0.30, 1.12, tGroove );
float tContact = 1.0 - smoothstep( 0.26, 0.44, abs( tV - 0.5 ) );
treadCol += vec3( 0.044, 0.043, 0.041 ) * smoothstep( 0.20, 1.0, tWear ) * ( 0.35 + 0.65 * tContact );
treadCol += vec3( 0.088, 0.086, 0.083 ) * tFlatMask;
vec3 sideCol = ( vec3( 0.014, 0.0148, 0.0165 ) + vec3( 0.012 ) * smoothstep( 0.25, 1.0, tWear ) ) * tSideTone;
vec3 tyreCol = mix( treadCol, sideCol, tSidewall );
// Wet rubber darkens strongly (water film traps internal diffuse scatter)
tyreCol *= mix( 1.0, 0.34, tWet );
diffuseColor.rgb = tyreCol;
`;

const TYRE_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  float treadNew = mix( 0.86, uTreadMode > 0.5 ? 0.48 : 0.38, tGroove );
  float treadUsed = mix( 0.92, 0.84, tGroove );
  float treadR = mix( treadUsed, treadNew, tNewSheen );
  treadR = mix( treadR, 0.95, tFlatMask );
  float sideR = mix( 0.66, 0.80, tWear );
  float r = mix( treadR, sideR, tSidewall );
  // Base rubber underneath the water film stays moderately rough (tight gloss lives on the clearcoat wet film)
  float wetR = mix( mix( 0.76, mix( 0.44, 0.56, tWear ), tGroove ), 0.48, tSidewall );
  r = mix( r, min( r, wetR ), tWet * 0.85 );
  roughnessFactor = clamp( r, 0.28, 0.96 );
}
`;

const TYRE_FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
if ( tFade > 0.01 ) {
  vec2 td = tTex.xy * 2.0 - 1.0;
  // Build local cylinder tangent basis (tangent around circumference, bitangent along X axle)
  vec3 circT = normalize( vec3( 0.0, vTyreLocalPos.z, -vTyreLocalPos.y ) );
  vec3 axB = vec3( 1.0, 0.0, 0.0 );
  float baseStr = uTreadMode > 1.5 ? 1.12 : ( uTreadMode > 0.5 ? 0.92 : 0.40 );
  float treadStr = baseStr * ( uTreadMode > 0.5 ? tTreadDepth : mix( 0.55, 1.15, tWear ) )
    * ( 1.0 - tFlatMask * 0.85 ) * ( 1.0 - tSidewall ) * ( 1.0 - tWet * 0.12 ) * tFade;
  vec3 dLocal = ( circT * td.x + axB * td.y ) * treadStr;
  // Subtle concentric radial sidewall ribbing
  if ( tSidewall > 0.05 ) {
    vec3 radDir = normalize( vec3( 0.0, vTyreLocalPos.y, vTyreLocalPos.z ) );
    float ribSlope = cos( tRad * 260.0 ) * 0.045 * tSidewall * tFade;
    dLocal += radDir * ribSlope;
  }
  dLocal -= tLN * dot( dLocal, tLN );
  vec3 dView = vTyreAxisX * dLocal.x + vTyreAxisY * dLocal.y + vTyreAxisZ * dLocal.z;
  normal = normalize( normal + dView );
}
`;

const TYRE_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
{
  // Dielectric rubber F0 ~0.04 dry; subdued water-to-rubber base interface when wet so clearcoat carries the wet gleam
  material.specularColor = mix( vec3( 0.04 ), vec3( 0.014 ), tWet );
  material.specularF90 = mix( 0.38, 0.24, tWet );
  #ifdef USE_SHEEN
    material.sheenColor *= ( 1.0 - tWet * 0.92 );
  #endif
  #ifdef USE_CLEARCOAT
    float tGrooveDepth = ( 1.0 - tGroove ) * ( 1.0 - tSidewall );
    float dryCoat = mix( 0.02, 0.18, tNewSheen * ( 1.0 - tSidewall ) ) * ( 1.0 - tFlatMask );
    float dryCoatR = mix( 0.54, 0.28, tNewSheen * ( 1.0 - tSidewall ) );
    float wetCoat = mix( mix( 0.56, 0.12, tGrooveDepth ), 0.42, tSidewall ) * ( 1.0 - tFlatMask * 0.45 );
    float wetCoatR = mix( 0.095, 0.155, tWear * 0.5 + tGrooveDepth * 0.5 );
    material.clearcoat = clamp( mix( dryCoat, wetCoat, tWet ), 0.0, 0.66 );
    material.clearcoatRoughness = clamp( mix( dryCoatR, wetCoatR, tWet ) + geometryRoughness * 0.70, 0.075, 1.0 );
    material.clearcoatF0 = vec3( 0.036 );
    material.clearcoatF90 = mix( 0.28, 0.46, tWet );
  #endif
}
`;

const TYRE_FRAG_ENV = /* glsl */ `
#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
{
  iblIrradiance = rubberClampEnv( iblIrradiance, 0.28, mix( 0.58, 0.34, tWet ) );
}
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
{
  float tGrooveOcc = mix( 1.0, 0.28, ( 1.0 - tGroove ) * ( 1.0 - tSidewall ) );
  radiance = rubberClampEnv( radiance, 0.18, mix( 0.40, 0.32, tWet ) ) * tGrooveOcc;
  #ifdef USE_CLEARCOAT
    clearcoatRadiance = rubberClampEnv( clearcoatRadiance, mix( 0.26, 0.44, tWet ), mix( 0.52, 0.92, tWet ) )
      * mix( 1.0, 0.38, ( 1.0 - tGroove ) * ( 1.0 - tSidewall ) );
  #endif
}
#endif
`;

function createTyreMaterial({
  sharedMaps, wetUniform, treadUniform, treadModeUniform,
  wearUniform = { value: 0 }, flatSpotUniform = { value: 0 }, name = 'look-tyre',
}) {
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    color: 0xffffff,
    roughness: 0.66,
    metalness: 0.0,
    sheen: 0.10,
    sheenColor: new THREE.Color(0x181a20),
    sheenRoughness: 0.72,
    clearcoat: 0.12,
    clearcoatRoughness: 0.36,
    ior: 1.50,
    envMapIntensity: 0.36,
    side: THREE.DoubleSide,
    shadowSide: THREE.FrontSide,
  });

  const uniforms = {
    uTreadNormal: treadUniform,
    uTreadMode: treadModeUniform,
    uWet: wetUniform,
    uWear: wearUniform,
    uFlatSpot: flatSpotUniform,
  };
  mat.userData.tyreUniforms = uniforms;
  mat.userData.role = 'tyre';
  mat.customProgramCacheKey = () => 'f1-tyre-v3';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + TYRE_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + TYRE_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + TYRE_FRAG_PARS)
      .replace('#include <map_fragment>', TYRE_FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', TYRE_FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', TYRE_FRAG_NORMAL)
      .replace('#include <lights_physical_fragment>', TYRE_FRAG_PHYS)
      .replace('#include <lights_fragment_maps>', TYRE_FRAG_ENV);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Baked-atlas F1 tyre shader (assets/textures/car/tyre_*.png on UV0 + wear, graining, marbles, flat-spot,
// Inter/Wet groove cavity depth & wear loss, inner-sidewall compound markings, and wet hydro-film)
// ---------------------------------------------------------------------------------------------------------
const BAKED_TYRE_FRAG_PARS = /* glsl */ `
uniform float uWet;
uniform float uWear;
uniform float uFlatSpot;
uniform float uTreadMode;      // 0 = slick, 1 = inter, 2 = full wet
uniform vec3 uCompoundColor;

float btHash21( vec2 p ) {
  p = fract( p * vec2( 234.34, 435.345 ) );
  p += dot( p, p + 34.23 );
  return fract( p.x * p.y );
}

float btNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( btHash21( i ), btHash21( i + vec2( 1.0, 0.0 ) ), u.x ),
    mix( btHash21( i + vec2( 0.0, 1.0 ) ), btHash21( i + vec2( 1.0, 1.0 ) ), u.x ),
    u.y
  );
}

// Periodic circumferential value noise (wraps seamlessly across u = 0..1)
float btNoisePeriodicU( float u, float v, float freqU, float freqV ) {
  float pu = fract( u ) * freqU;
  float pv = v * freqV;
  float i0 = floor( pu );
  float i1 = mod( i0 + 1.0, freqU );
  float j0 = floor( pv );
  float fx = fract( pu );
  float fy = fract( pv );
  fx = fx * fx * ( 3.0 - 2.0 * fx );
  fy = fy * fy * ( 3.0 - 2.0 * fy );
  return mix(
    mix( btHash21( vec2( i0, j0 ) ), btHash21( vec2( i1, j0 ) ), fx ),
    mix( btHash21( vec2( i0, j0 + 1.0 ) ), btHash21( vec2( i1, j0 + 1.0 ) ), fx ),
    fy
  );
}

// Analytical tread groove cavity mask aligned with tyre_inter_normal.png (n=36) and tyre_wet_normal.png (n=30)
float btGrooveMask( float u, float vt, float mode ) {
  float avt = abs( vt );
  if ( mode > 1.5 ) {
    float n = 30.0;
    float sidePh = vt >= 0.0 ? 0.0 : ( 0.50 / n );
    float wc1 = 1.0 - smoothstep( 0.026, 0.044, abs( avt - 0.16 ) );
    float wc2 = 1.0 - smoothstep( 0.022, 0.038, abs( avt - 0.52 ) );
    float wZig = 0.015 * sin( u * n * 6.2831853 );
    float wc0 = ( 1.0 - smoothstep( 0.012, 0.026, abs( vt - wZig ) ) ) * 0.85;
    float sweep = 0.028 * avt + 0.024 * pow( max( avt, 0.0001 ), 1.7 );
    float ph1 = fract( ( u + sweep + sidePh ) * n );
    float d1 = min( ph1, 1.0 - ph1 );
    float wg = 0.145 + 0.045 * avt;
    float gwMain = ( 1.0 - smoothstep( wg * 0.62, wg * 1.12, d1 ) )
      * smoothstep( 0.03, 0.08, avt ) * ( 1.0 - smoothstep( 0.94, 1.01, avt ) );
    float ph2 = fract( ( u + sweep + sidePh + 0.5 / n ) * n );
    float d2 = min( ph2, 1.0 - ph2 );
    float gwSub = ( 1.0 - smoothstep( 0.065, 0.11, d2 ) )
      * smoothstep( 0.53, 0.60, avt ) * ( 1.0 - smoothstep( 0.94, 1.01, avt ) ) * 0.90;
    return clamp( max( max( max( wc0, wc1 ), wc2 * 0.92 ), max( gwMain, gwSub ) ), 0.0, 1.0 );
  }
  float n = 36.0;
  float sidePh = vt >= 0.0 ? 0.0 : ( 0.35 / n );
  float c1 = 1.0 - smoothstep( 0.018, 0.032, abs( avt - 0.11 ) );
  float c2 = 1.0 - smoothstep( 0.012, 0.024, abs( avt - 0.46 ) );
  float sweep = 0.019 * avt + 0.015 * pow( max( avt, 0.0001 ), 1.8 );
  float ph1 = fract( ( u + sweep + sidePh ) * n );
  float d1 = min( ph1, 1.0 - ph1 );
  float wm = 0.095 + 0.035 * avt;
  float gMain = ( 1.0 - smoothstep( wm * 0.65, wm * 1.15, d1 ) )
    * smoothstep( 0.10, 0.15, avt ) * ( 1.0 - smoothstep( 0.92, 0.99, avt ) );
  float phC = fract( ( u + 0.014 * avt + sidePh ) * n );
  float dC = min( phC, 1.0 - phC );
  float gCenter = ( 1.0 - smoothstep( 0.055, 0.10, dC ) )
    * ( 1.0 - smoothstep( 0.08, 0.12, avt ) ) * 0.72;
  float phS = fract( ( u + sweep + sidePh + 0.5 / n ) * n );
  float dS = min( phS, 1.0 - phS );
  float gSub = ( 1.0 - smoothstep( 0.045, 0.09, dS ) )
    * smoothstep( 0.45, 0.52, avt ) * ( 1.0 - smoothstep( 0.92, 0.99, avt ) ) * 0.80;
  return clamp( max( max( max( c1 * 0.95, c2 * 0.75 ), gMain ), max( gCenter, gSub ) ), 0.0, 1.0 );
}
` + RUBBER_ENV_CLAMP_GLSL;

const BAKED_TYRE_FRAG_MAP = /* glsl */ `
#include <map_fragment>
float btWet = clamp( uWet, 0.0, 1.0 );
float btWear = clamp( uWear, 0.0, 1.0 );
float btFlat = clamp( uFlatSpot, 0.0, 1.0 );
vec2 btUv = vec2( 0.25, 0.25 );
#ifdef USE_MAP
  btUv = vMapUv;
#endif
float btIsTread = 1.0 - smoothstep( 0.482, 0.502, btUv.y );
float btIsInner = smoothstep( 0.498, 0.515, btUv.y ) * smoothstep( 0.498, 0.515, btUv.x );
float btNewSheen = 1.0 - smoothstep( 0.0, 0.16, btWear );
float btScrub = smoothstep( 0.06, 0.30, btWear );
float btWorn = smoothstep( 0.20, 1.0, btWear );
float btTreadDepth = mix( 1.0, 0.16, smoothstep( 0.04, 0.98, btWear ) );

float btGroove = 0.0;
float btGrain = 0.0;
float btMarbles = 0.0;
float btFlatMask = 0.0;
float btInnerBand = 0.0;

// Deep jet-black vulcanized rubber when brand new (uWear=0), preserving baked sidewall & tread detail
vec3 btCol = max( diffuseColor.rgb, vec3( 0.0030 ) ) * mix( 1.10, 1.38, btScrub ) + vec3( mix( 0.0018, 0.0038, btScrub ) );

if ( btIsTread > 0.01 ) {
  float btVt = ( 0.25 - btUv.y ) / 0.23;
  float btAvt = abs( btVt );
  float btContact = 1.0 - smoothstep( 0.48, 0.80, btAvt );

  // Fresh factory mold release center seam (fades out once tyre is scrubbed in)
  if ( btNewSheen > 0.01 ) {
    float moldSeam = exp( -pow( btAvt / 0.012, 2.0 ) ) * btNewSheen * ( 1.0 - step( 0.5, uTreadMode ) );
    btCol += vec3( 0.007 ) * moldSeam;
  }

  // Inter / Full Wet groove cavity occlusion & raised block contrast (thins out as tread wears)
  if ( uTreadMode > 0.5 ) {
    float gRaw = btGrooveMask( btUv.x, btVt, uTreadMode );
    btGroove = gRaw * btTreadDepth;
    // Deep shadowed drainage cavities + slightly brighter crisp block tops so tread reads clearly at chase range
    float blockLift = mix( 1.26, 1.04, btWorn );
    float cavityShade = mix( 1.0, 0.18, btGroove );
    btCol *= mix( blockLift, cavityShade, smoothstep( 0.05, 0.45, gRaw ) );
  }

  // Progressive wear: greyer abraded contact patch, circumferential graining band, and shoulder rubber pickup/marbles
  if ( btWear > 0.02 ) {
    float streakN = btNoisePeriodicU( btUv.x, btVt * 0.5 + 0.5, 16.0, 22.0 );
    float fineN = btNoisePeriodicU( btUv.x, btVt * 0.5 + 0.5, 64.0, 44.0 );

    // Greyer abraded contact rubber as wear climbs from scrubbed -> mid -> worn
    float wearSurface = ( btScrub * 0.18 + btWorn * 0.82 ) * ( 0.28 + 0.72 * btContact );
    float greyLift = wearSurface * ( 0.044 + 0.020 * ( streakN - 0.35 ) );
    btCol += vec3( 1.03, 1.00, 0.96 ) * greyLift * ( 1.0 - btGroove * 0.72 );

    // Graining band: ribbed diagonal/circumferential tearing ripples across loaded lateral band
    float grainZone = smoothstep( 0.12, 0.30, btAvt ) * ( 1.0 - smoothstep( 0.62, 0.80, btAvt ) );
    float camberBias = mix( 0.78, 1.18, smoothstep( 0.15, -0.35, btVt ) );
    float grainWave = 0.5 + 0.5 * sin( btUv.x * 201.06 + btVt * 22.0 + streakN * 5.2 );
    float grainRipples = smoothstep( 0.36, 0.86, grainWave * ( 0.55 + 0.45 * fineN ) );
    btGrain = grainZone * camberBias * grainRipples * smoothstep( 0.28, 0.96, btWear ) * ( 1.0 - btGroove * 0.65 );
    btCol += vec3( 0.042, 0.041, 0.039 ) * btGrain;

    // Picked-up rubber marbles / clag accumulated along the off-line shoulder edges
    float pickupZone = smoothstep( 0.58, 0.72, btAvt ) * ( 1.0 - smoothstep( 0.89, 0.98, btAvt ) );
    float mCoarse = btNoisePeriodicU( btUv.x, btVt * 0.5 + 0.5, 72.0, 34.0 );
    float mFine = btNoisePeriodicU( btUv.x + 0.37, btVt * 0.5 + 0.5, 144.0, 68.0 );
    float mBlob = smoothstep( 0.56, 0.78, mCoarse * 0.62 + mFine * 0.38 );
    btMarbles = pickupZone * mBlob * smoothstep( 0.32, 0.95, btWear );
    // Clag chunks have dusty grey highlights around charred dark cores
    vec3 marbleCol = mix( vec3( 0.012, 0.012, 0.013 ), vec3( 0.088, 0.085, 0.081 ), smoothstep( 0.25, 0.85, mFine ) );
    btCol = mix( btCol, marbleCol, btMarbles * 0.88 );
  }

  // Lock-up flat spot: pale chalky scuffed patch with longitudinal skid streaks at fixed wheel angle
  if ( btFlat > 0.005 ) {
    float duF = abs( fract( btUv.x - 0.18 + 0.5 ) - 0.5 );
    float edgeJitter = ( btNoisePeriodicU( btUv.x, btVt * 0.5 + 0.5, 32.0, 24.0 ) - 0.5 ) * 0.016;
    float wF = 0.046 + 0.034 * btFlat;
    float patchU = 1.0 - smoothstep( wF * 0.52, wF, duF + edgeJitter );
    float patchV = 1.0 - smoothstep( 0.56, 0.82, btAvt );
    float fsStrength = smoothstep( 0.04, 0.65, btFlat );
    btFlatMask = patchU * patchV * fsStrength;
    // Heat-scorched dark perimeter halo right outside the scuffed patch
    float haloU = ( 1.0 - smoothstep( wF * 0.90, wF * 1.38, duF + edgeJitter ) ) * ( 1.0 - patchU );
    btCol *= 1.0 - haloU * patchV * fsStrength * 0.42;
    // Longitudinal abrasion streaks inside the locked patch
    float skidStreaks = btNoisePeriodicU( btUv.x, btVt * 0.5 + 0.5, 16.0, 84.0 );
    vec3 flatCol = vec3( 0.095, 0.093, 0.090 ) * ( 0.78 + 0.44 * skidStreaks );
    btCol = mix( btCol, flatCol, btFlatMask * 0.92 );
  }
} else {
  // Sidewall rubber subtly dusts/fades as tyre ages
  btCol += vec3( 0.014, 0.014, 0.015 ) * btWorn;

  // Inner sidewall compound markings (bold twin arcs + continuous inner pinstripe ring) so
  // every compound stays unmistakably readable from rear chase distance & cockpit mirrors
  if ( btIsInner > 0.5 ) {
    vec2 swD = btUv - vec2( 0.75, 0.75 );
    float swR = length( swD );
    float swAng = atan( swD.y, swD.x );
    float arcRadial = smoothstep( 0.178, 0.183, swR ) * ( 1.0 - smoothstep( 0.207, 0.212, swR ) );
    float arcAngular = 1.0 - smoothstep( 0.82, 0.88, abs( sin( swAng ) ) );
    float pinRing = smoothstep( 0.165, 0.169, swR ) * ( 1.0 - smoothstep( 0.173, 0.177, swR ) );
    float rawBand = clamp( max( arcRadial * arcAngular, pinRing * 0.92 ), 0.0, 1.0 );
    if ( rawBand > 0.01 ) {
      float swScuff = btNoise2( vec2( swAng * 14.0, swR * 220.0 ) );
      float scuffFade = 1.0 - btWorn * ( 0.14 + 0.22 * smoothstep( 0.45, 0.85, swScuff ) );
      btInnerBand = rawBand * scuffFade;
      float bandLum = dot( uCompoundColor, vec3( 0.299, 0.587, 0.114 ) );
      vec3 agedBand = mix( uCompoundColor, vec3( bandLum * 0.68 + 0.035 ), btWorn * 0.34 ) * mix( 1.0, 0.76, btWorn );
      btCol = mix( btCol, agedBand, btInnerBand );
    }
  }
}

// Wet weather: water film strongly darkens diffuse rubber while keeping inner compound markings vivid
btCol *= mix( 1.0, 0.34, btWet * ( 1.0 - btInnerBand * 0.76 ) );
diffuseColor.rgb = btCol;
`;

const BAKED_TYRE_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  float r = roughnessFactor;
  if ( btIsTread > 0.01 ) {
    // New tyre = slight factory mold sheen (0.38..0.50); scrubbed = velvet matte (0.74); worn/grained/marbles = chalky matte (0.88..0.95)
    float rNew = mix( 0.38, 0.50, clamp( r, 0.0, 1.0 ) );
    float rScrubbed = mix( 0.68, 0.82, clamp( r, 0.0, 1.0 ) );
    float rWorn = mix( 0.80, 0.92, clamp( r, 0.0, 1.0 ) );
    r = mix( rNew, rScrubbed, btScrub );
    r = mix( r, rWorn, btWorn );
    // Inter/Wet groove cavities stay dark & matte while fresh tread blocks catch light
    if ( uTreadMode > 0.5 ) {
      r = mix( r * mix( 0.86, 1.0, btWorn ), 0.94, btGroove );
    }
    r = mix( r, 0.93, btGrain * 0.75 );
    r = mix( r, 0.95, btMarbles * 0.85 );
    r = mix( r, 0.96, btFlatMask );
  } else {
    // Sidewall matte vulcanized rubber (crisp compound paint slightly smoother when new)
    r = mix( r, min( r + 0.10, 0.94 ), btWorn );
    r = mix( r, mix( 0.36, 0.72, btWear ), btInnerBand );
  }
  // Base rubber underneath the wet water film stays moderately rough (never mirror-smooth on the
  // high-frequency normal layer, preventing speckled grey-stone probe reflection; tight wet gloss
  // comes solely from the smooth clearcoat water film).
  float rWetTarget = btIsTread > 0.01
    ? mix( mix( 0.44, 0.56, btWorn ), 0.76, btGroove )
    : mix( 0.48, 0.34, btInnerBand );
  r = mix( r, min( r, rWetTarget ), btWet * 0.85 );
  roughnessFactor = clamp( r, 0.28, 0.96 );
}
`;

const BAKED_TYRE_FRAG_NORMAL = /* glsl */ `
vec3 btGeomNormal = normal;
#include <normal_fragment_maps>
{
  if ( btIsTread > 0.01 ) {
    // Slick: smooth molded new surface -> sculpted graining & marbles emerging with wear.
    // Inter/Wet: deep crisp grooves when new -> shallow worn tread at wear = 1.
    // Flat spot shaves tread nearly flat inside the locked patch.
    float btNormAmt = uTreadMode > 0.5
      ? mix( 1.00, 0.20, smoothstep( 0.04, 0.98, btWear ) )
      : mix( 0.46, 1.12, smoothstep( 0.02, 0.88, btWear ) );
    btNormAmt *= ( 1.0 - btFlatMask * 0.86 ) * ( 1.0 - btWet * 0.12 );
    normal = normalize( mix( btGeomNormal, normal, clamp( btNormAmt, 0.10, 1.15 ) ) );
  } else {
    // Crisp molded sidewall lettering when new, subtly softer as tyre wears
    float swNormAmt = mix( 1.0, 0.72, btWorn ) * ( 1.0 - btWet * 0.10 );
    normal = normalize( mix( btGeomNormal, normal, swNormAmt ) );
  }
}
`;

const BAKED_TYRE_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
{
  // Dielectric rubber F0 = 0.04 dry; subdued water-to-rubber base interface when wet so clearcoat carries the wet gloss
  // without double-reflecting bright floodlit probes across high-frequency tread micro-normals.
  material.specularColor = mix( vec3( 0.04 ), vec3( 0.014 ), btWet * ( 1.0 - btInnerBand * 0.45 ) );
  material.specularF90 = mix( 0.38, 0.24, btWet * ( 1.0 - btInnerBand * 0.35 ) );
  #ifdef USE_SHEEN
    // Dry rubber dust sheen disappears under a water film
    material.sheenColor *= ( 1.0 - btWet * 0.92 );
  #endif
  #ifdef USE_CLEARCOAT
    float dryCoat = mix( 0.02, 0.18, btNewSheen * btIsTread );
    dryCoat = max( dryCoat, btInnerBand * mix( 0.20, 0.04, btWear ) );
    dryCoat *= ( 1.0 - btFlatMask );
    float dryCoatR = mix( 0.54, 0.28, btNewSheen * btIsTread );
    // Tight glossy water film on tread blocks & sidewall, staying suppressed inside deep drainage grooves
    float wetCoat = mix( 0.56, 0.12, btGroove * btIsTread );
    wetCoat = mix( wetCoat, 0.42, ( 1.0 - btIsTread ) * ( 1.0 - btInnerBand ) );
    wetCoat *= ( 1.0 - btFlatMask * 0.45 );
    float wetCoatR = mix( 0.095, 0.155, btWorn * 0.5 + btGroove * btIsTread * 0.5 );
    material.clearcoat = clamp( mix( dryCoat, wetCoat, btWet ), 0.0, 0.66 );
    material.clearcoatRoughness = clamp( mix( dryCoatR, wetCoatR, btWet ) + geometryRoughness * 0.70, 0.075, 1.0 );
    material.clearcoatF0 = vec3( 0.036 );
    material.clearcoatF90 = mix( 0.28, 0.46, btWet );
  #endif
}
`;

const BAKED_TYRE_FRAG_ENV = /* glsl */ `
#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
{
  // Strictly clamp diffuse IBL on rubber so bright night floodlight probes never lift dark rubber
  iblIrradiance = rubberClampEnv( iblIrradiance, 0.28, mix( 0.58, 0.34, btWet ) );
}
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
{
  // Clamp base-layer environment radiance strictly so wet curved shoulders stay near-black under floodlights;
  // deep Inter/Wet drainage grooves further occlude indirect specular.
  float btCavOcc = mix( 1.0, 0.28, btGroove * btIsTread );
  radiance = rubberClampEnv( radiance, 0.18, mix( 0.40, 0.32, btWet ) ) * btCavOcc;
  #ifdef USE_CLEARCOAT
    // Wet-film clearcoat allows crisp tight glossy highlights while capping broad probe wash
    clearcoatRadiance = rubberClampEnv( clearcoatRadiance, mix( 0.26, 0.44, btWet ), mix( 0.52, 0.92, btWet ) )
      * mix( 1.0, 0.38, btGroove * btIsTread );
  #endif
}
#endif
`;

function createBakedTyreMaterial({
  sharedMaps, wetUniform,
  wearUniform = { value: 0 },
  flatSpotUniform = { value: 0 },
  treadModeUniform = { value: 0 },
  compoundColorUniform = { value: new THREE.Color(COMPOUND_COLORS.S) },
  name = 'look-tyre-baked',
}) {
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    color: 0xffffff,
    map: sharedMaps.carTyreAlbedo,
    normalMap: sharedMaps.carTyreNormal,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: sharedMaps.carTyreRough,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.10,
    sheenColor: new THREE.Color('#181a20'),
    sheenRoughness: 0.72,
    ior: 1.50,
    clearcoat: 0.16,
    clearcoatRoughness: 0.36,
    envMapIntensity: 0.36,
    side: THREE.DoubleSide,
    shadowSide: THREE.FrontSide,
  });

  const uniforms = {
    uWet: wetUniform,
    uWear: wearUniform,
    uFlatSpot: flatSpotUniform,
    uTreadMode: treadModeUniform,
    uCompoundColor: compoundColorUniform,
  };
  mat.userData.tyreUniforms = uniforms;
  mat.userData.role = 'tyre';
  mat.customProgramCacheKey = () => 'f1-tyre-baked-v3';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BAKED_TYRE_FRAG_PARS)
      .replace('#include <map_fragment>', BAKED_TYRE_FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', BAKED_TYRE_FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', BAKED_TYRE_FRAG_NORMAL)
      .replace('#include <lights_physical_fragment>', BAKED_TYRE_FRAG_PHYS)
      .replace('#include <lights_fragment_maps>', BAKED_TYRE_FRAG_ENV);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Compound sidewall band shader (alpha-masked tyre_band.png & solid fallback; vivid new -> faded/scuffed worn)
// ---------------------------------------------------------------------------------------------------------
const TYRE_BAND_FRAG_PARS = /* glsl */ `
uniform vec3 uCompoundColor;
uniform float uWear;
uniform float uWet;

float tbHash21( vec2 p ) {
  p = fract( p * vec2( 127.1, 311.7 ) );
  p += dot( p, p + 34.5 );
  return fract( p.x * p.y );
}

float tbNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( tbHash21( i ), tbHash21( i + vec2( 1.0, 0.0 ) ), u.x ),
    mix( tbHash21( i + vec2( 0.0, 1.0 ) ), tbHash21( i + vec2( 1.0, 1.0 ) ), u.x ),
    u.y
  );
}
` + RUBBER_ENV_CLAMP_GLSL;

const TYRE_BAND_FRAG_MAP = /* glsl */ `
#include <map_fragment>
float tbWear = clamp( uWear, 0.0, 1.0 );
float tbWet = clamp( uWet, 0.0, 1.0 );
float tbWorn = smoothstep( 0.16, 1.0, tbWear );
vec3 tbCol = uCompoundColor;
float tbLum = dot( tbCol, vec3( 0.299, 0.587, 0.114 ) );
// Crisp vivid paint when new (wear=0); rubber-dusted, slightly scuffed & faded when worn (wear->1)
vec3 tbAged = mix( tbCol, vec3( tbLum * 0.72 + 0.035 ), tbWorn * 0.34 ) * mix( 1.0, 0.76, tbWorn );
float tbScuff = 0.0;
#ifdef USE_MAP
  if ( tbWorn > 0.01 ) {
    float n1 = tbNoise2( vec2( vMapUv.x * 18.0, vMapUv.y * 56.0 ) );
    float n2 = tbNoise2( vec2( vMapUv.x * 46.0 + 3.1, vMapUv.y * 120.0 ) );
    tbScuff = smoothstep( 0.52, 0.86, n1 * 0.65 + n2 * 0.35 ) * tbWorn;
    // Circumferential kerb/rubber scuff marks dull and lightly chip paint edges while keeping compound clear
    tbAged = mix( tbAged, vec3( 0.035, 0.036, 0.039 ), tbScuff * 0.42 );
    diffuseColor.a *= ( 1.0 - tbScuff * 0.26 );
  }
#endif
diffuseColor.rgb *= tbAged;
`;

const TYRE_BAND_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  float r = mix( 0.34, 0.74, tbWear );
  r = mix( r, 0.30, tbWet * 0.80 );
  roughnessFactor = clamp( r, 0.22, 0.94 );
}
`;

const TYRE_BAND_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
{
  material.specularColor = mix( vec3( 0.04 ), vec3( 0.018 ), tbWet );
  material.specularF90 = mix( 0.42, 0.28, tbWet );
  #ifdef USE_SHEEN
    material.sheenColor *= ( 1.0 - tbWet * 0.92 );
  #endif
  #ifdef USE_CLEARCOAT
    float dryCc = mix( 0.20, 0.04, tbWear );
    float dryCcr = mix( 0.30, 0.54, tbWear );
    material.clearcoat = clamp( mix( dryCc, 0.56, tbWet * 0.90 ), 0.0, 0.65 );
    material.clearcoatRoughness = clamp( mix( dryCcr, 0.10, tbWet * 0.90 ) + geometryRoughness * 0.70, 0.075, 1.0 );
    material.clearcoatF0 = vec3( 0.036 );
    material.clearcoatF90 = mix( 0.30, 0.48, tbWet );
  #endif
}
`;

const TYRE_BAND_FRAG_ENV = /* glsl */ `
#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
{
  iblIrradiance = rubberClampEnv( iblIrradiance, 0.34, 0.70 );
}
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
{
  radiance = rubberClampEnv( radiance, 0.22, 0.48 );
  #ifdef USE_CLEARCOAT
    clearcoatRadiance = rubberClampEnv( clearcoatRadiance, 0.42, 0.95 );
  #endif
}
#endif
`;

function createTyreBandMaterial({
  sharedMaps, wetUniform,
  wearUniform = { value: 0 },
  compoundColorUniform = { value: new THREE.Color(COMPOUND_COLORS.S) },
  solid = false,
  name = solid ? 'look-tyre-band-solid' : 'look-tyre-band',
}) {
  const opts = solid ? {
    name,
    color: 0xffffff,
    roughness: 0.40,
    metalness: 0.0,
    ior: 1.50,
    clearcoat: 0.20,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.48,
    side: THREE.DoubleSide,
  } : {
    name,
    color: 0xffffff,
    map: sharedMaps.carTyreBand,
    transparent: true,
    // The marking is a thin decal over opaque rubber. Depth testing already
    // hides the far side. Keep both windings without resubmitting each band
    // and switching material programs twice per wheel, per camera.
    forceSinglePass: true,
    alphaTest: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    roughness: 0.36,
    metalness: 0.0,
    ior: 1.50,
    sheen: 0.08,
    sheenColor: new THREE.Color('#1c1e24'),
    sheenRoughness: 0.70,
    clearcoat: 0.20,
    clearcoatRoughness: 0.30,
    envMapIntensity: 0.48,
    side: THREE.DoubleSide,
  };
  const mat = new THREE.MeshPhysicalMaterial(opts);
  const uniforms = {
    uCompoundColor: compoundColorUniform,
    uWear: wearUniform,
    uWet: wetUniform,
  };
  mat.userData.tyreBandUniforms = uniforms;
  mat.userData.role = 'tyre_band';
  mat.customProgramCacheKey = () => (solid ? 'f1-tyre-band-solid-v3' : 'f1-tyre-band-v3');
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + TYRE_BAND_FRAG_PARS)
      .replace('#include <map_fragment>', TYRE_BAND_FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', TYRE_BAND_FRAG_ROUGH)
      .replace('#include <lights_physical_fragment>', TYRE_BAND_FRAG_PHYS)
      .replace('#include <lights_fragment_maps>', TYRE_BAND_FRAG_ENV);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Baked carbon-carbon brake disc shader (assets/textures/car/brake_disc_*.png + swept blackbody HDR glow)
// ---------------------------------------------------------------------------------------------------------
const BAKED_BRAKE_FRAG_PARS = /* glsl */ `
uniform float uBrakeHeat;

vec3 brakeBlackbodyBaked( float t ) {
  vec3 c0 = vec3( 0.0 );
  vec3 c1 = vec3( 1.45, 0.040, 0.004 );
  vec3 c2 = vec3( 5.60, 0.72, 0.032 );
  vec3 c3 = vec3( 12.2, 4.35, 0.58 );
  vec3 col = mix( c0, c1, smoothstep( 0.04, 0.32, t ) );
  col = mix( col, c2, smoothstep( 0.32, 0.66, t ) );
  col = mix( col, c3, smoothstep( 0.66, 1.00, t ) );
  return col;
}
`;

const BAKED_BRAKE_FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
{
  float h = clamp( uBrakeHeat, 0.0, 1.0 );
  if ( h > 0.002 ) {
    vec2 dUv = vMapUv - vec2( 0.5 );
    float r = length( dUv ) * 2.0;
    // Swept carbon-carbon friction track annulus: peak heat in pad core, cooling crimson toward outer rim & inner bell
    float swept = smoothstep( 0.44, 0.58, r ) * ( 1.0 - smoothstep( 0.86, 0.992, r ) * 0.58 );
    float padPeak = 0.68 + 0.36 * exp( -pow( ( r - 0.73 ) / 0.13, 2.0 ) );
    // Derive ventilation-hole / slot mask directly from baked brake_disc_albedo luminance
    float albLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
    float holeSolid = smoothstep( 0.007, 0.024, albLum );
    float localHeat = clamp( h * swept * padPeak * mix( 0.10, 1.0, holeSolid ), 0.0, 1.0 );
    totalEmissiveRadiance += brakeBlackbodyBaked( localHeat );
  }
}
`;

function createBakedBrakeDiscMaterial({ sharedMaps, brakeUniform, name = 'look-brake-disc-baked' }) {
  const mat = new THREE.MeshStandardMaterial({
    name,
    color: 0xffffff,
    map: sharedMaps.carBrakeAlbedo,
    normalMap: sharedMaps.carBrakeNormal,
    normalScale: new THREE.Vector2(1.30, 1.30),
    roughnessMap: sharedMaps.carBrakeRough,
    roughness: 0.88,
    metalness: 0.44,
    envMapIntensity: 1.18,
    side: THREE.DoubleSide,
  });
  const uniforms = { uBrakeHeat: brakeUniform };
  mat.userData.brakeUniforms = uniforms;
  mat.userData.role = 'brake_disc';
  mat.customProgramCacheKey = () => 'f1-brake-disc-baked-v1';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BAKED_BRAKE_FRAG_PARS)
      .replace('#include <emissivemap_fragment>', BAKED_BRAKE_FRAG_EMISSIVE);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Carbon-carbon ventilated brake disc shader (procedural fallback for stand-in meshes without baked atlas)
// ---------------------------------------------------------------------------------------------------------
const BRAKE_FRAG_PARS = /* glsl */ `
uniform sampler2D uBrakeMap;
uniform float uBrakeHeat;

vec3 brakeBlackbody( float t ) {
  // Physically inspired cherry -> crimson-orange -> incandescent amber-white HDR glow
  vec3 c0 = vec3( 0.0 );
  vec3 c1 = vec3( 1.35, 0.035, 0.004 );
  vec3 c2 = vec3( 5.20, 0.68, 0.03 );
  vec3 c3 = vec3( 11.5, 4.10, 0.55 );
  vec3 col = mix( c0, c1, smoothstep( 0.05, 0.34, t ) );
  col = mix( col, c2, smoothstep( 0.34, 0.68, t ) );
  col = mix( col, c3, smoothstep( 0.68, 1.00, t ) );
  return col;
}
`;

const BRAKE_FRAG_MAP = /* glsl */ `
#include <map_fragment>
vec4 bd = texture2D( uBrakeMap, vMapUv );
// bd.r = swept heat profile, bd.g = hole mask (1 = solid, 0 = hole), bd.b = concentric grooves
float grooveTone = mix( 0.72, 1.24, bd.b );
vec3 coldRotor = vec3( 0.13, 0.135, 0.148 ) * grooveTone;
vec3 bellCol = vec3( 0.075, 0.078, 0.086 );
vec3 discCol = mix( bellCol, coldRotor, smoothstep( 0.05, 0.35, bd.r ) );
// Cross-drilled ventilation holes stay deeply dark
discCol = mix( vec3( 0.008, 0.008, 0.010 ), discCol, bd.g );
diffuseColor.rgb = discCol;
`;

const BRAKE_FRAG_ROUGH = /* glsl */ `
#include <roughnessmap_fragment>
{
  float r = mix( 0.85, mix( 0.34, 0.48, 1.0 - bd.b ), bd.g );
  roughnessFactor = clamp( r, 0.18, 0.92 );
}
`;

const BRAKE_FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
{
  float h = clamp( uBrakeHeat, 0.0, 1.0 );
  // Swept band heats strongest; holes stay cooler/darker so ventilation pattern pops against the glow
  float localHeat = h * bd.r * mix( 0.18, 1.0, bd.g ) * mix( 0.86, 1.12, bd.b );
  totalEmissiveRadiance += brakeBlackbody( clamp( localHeat, 0.0, 1.0 ) );
}
`;

function createBrakeDiscMaterial({ sharedMaps, brakeUniform, name = 'look-brake-disc' }) {
  const mat = new THREE.MeshStandardMaterial({
    name,
    color: 0xffffff,
    map: sharedMaps.brakeDisc, // ensures USE_MAP + vMapUv are active
    roughness: 0.40,
    metalness: 0.48,
    envMapIntensity: 1.2,
  });
  const uniforms = {
    uBrakeMap: { value: sharedMaps.brakeDisc },
    uBrakeHeat: brakeUniform,
  };
  mat.userData.brakeUniforms = uniforms;
  mat.userData.role = 'brake_disc';
  mat.customProgramCacheKey = () => 'f1-brake-disc-v1';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BRAKE_FRAG_PARS)
      .replace('#include <map_fragment>', BRAKE_FRAG_MAP)
      .replace('#include <roughnessmap_fragment>', BRAKE_FRAG_ROUGH)
      .replace('#include <emissivemap_fragment>', BRAKE_FRAG_EMISSIVE);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Procedural sessile water beads + running rain streaks on smooth optics (visor & wing mirror glass)
// ---------------------------------------------------------------------------------------------------------
const SMOOTH_WB_VERT_PARS = /* glsl */ `
varying vec3 vWbLocalPos;
varying vec3 vWbLocalNormal;
varying vec3 vWbAxisX;
varying vec3 vWbAxisY;
varying vec3 vWbAxisZ;
`;

const SMOOTH_WB_VERT_BODY = /* glsl */ `
vWbLocalPos = position;
vWbLocalNormal = normal;
mat3 wbMv3 = mat3( modelViewMatrix );
vWbAxisX = normalize( wbMv3[ 0 ] );
vWbAxisY = normalize( wbMv3[ 1 ] );
vWbAxisZ = normalize( wbMv3[ 2 ] );
`;

const SMOOTH_WB_FRAG_PARS = /* glsl */ `
uniform float uWet;
uniform float uRain;
uniform float uTime;
uniform float uSpeed;
uniform vec4 uWaterMotion;
uniform float uQuality;
varying vec3 vWbLocalPos;
varying vec3 vWbLocalNormal;
varying vec3 vWbAxisX;
varying vec3 vWbAxisY;
varying vec3 vWbAxisZ;
` + WATER_BEADS_GLSL + /* glsl */ `
vec3 wbLocalToView( vec3 dLocal ) {
  return vWbAxisX * dLocal.x + vWbAxisY * dLocal.y + vWbAxisZ * dLocal.z;
}
`;

const SMOOTH_WB_FRAG_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
float wbFaceSign = gl_FrontFacing ? 1.0 : -1.0;
vec3 wbLN = normalize( vWbLocalNormal ) * wbFaceSign;
vec4 wbEval = ( max( clamp( uWet, 0.0, 1.0 ), clamp( uRain, 0.0, 1.0 ) ) > 0.005 && uQuality > 0.5 )
  ? evalCarWaterBeads( vWbLocalPos, wbLN, uWet, uRain, uWaterMotion, uSpeed )
  : vec4( 0.0 );
if ( wbEval.w > 0.005 ) {
  normal = normalize( normal + wbLocalToView( wbEval.xyz * 0.85 ) );
}
`;

const SMOOTH_WB_FRAG_COAT_NORMAL = /* glsl */ `
#include <clearcoat_normal_fragment_maps>
#ifdef USE_CLEARCOAT
if ( wbEval.w > 0.005 ) {
  clearcoatNormal = normalize( clearcoatNormal + wbLocalToView( wbEval.xyz ) );
}
#endif
`;

const SMOOTH_WB_FRAG_PHYS = /* glsl */ `
#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
if ( wbEval.w > 0.005 ) {
  material.clearcoat = mix( material.clearcoat, 1.0, wbEval.w );
  material.clearcoatRoughness = clamp( mix( material.clearcoatRoughness, 0.024, wbEval.w ) + geometryRoughness * 0.75, 0.02, 1.0 );
}
#endif
`;

function attachWaterBeads(mat, { wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform, qualityUniform, key }) {
  const uniforms = {
    uWet: wetUniform,
    uRain: rainUniform,
    uTime: timeUniform,
    uSpeed: speedUniform,
    uWaterMotion: waterMotionUniform || { value: new THREE.Vector4(0, 0, 0, 0) },
    uQuality: qualityUniform,
  };
  mat.userData.waterBeadUniforms = uniforms;
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + SMOOTH_WB_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SMOOTH_WB_VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + SMOOTH_WB_FRAG_PARS)
      .replace('#include <normal_fragment_maps>', SMOOTH_WB_FRAG_NORMAL)
      .replace('#include <clearcoat_normal_fragment_maps>', SMOOTH_WB_FRAG_COAT_NORMAL)
      .replace('#include <lights_physical_fragment>', SMOOTH_WB_FRAG_PHYS);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------------------
// Module-scoped ref-counted texture bank (shared across all teams / 22-car grids per renderer + aniso)
// Eliminates ~1 GB of duplicated GPU texture VRAM when vehicle.js creates one look per team.
// ---------------------------------------------------------------------------------------------------------
const _sharedMapCache = new WeakMap();
const _NULL_RENDERER = {};

const LOOK_TEX_SPECS = [
  ['flakeNormal', 'flake_normal.png', true],
  ['orangePeel', 'orange_peel_normal.png', true],
  ['rainBeads', 'rain_beads_normal.png', true],
  ['goldFoil', 'gold_foil_normal.png', true],
];

// Procedural fallback maps only needed when stand-in js/car.js geometry (without car_wheels.glb) is used.
const LAZY_LOOK_TEX_SPECS = {
  tyreSlick: ['tyre_slick_normal.png', true],
  tyreInter: ['tyre_inter_normal.png', true],
  tyreWet: ['tyre_wet_normal.png', true],
  brakeDisc: ['brake_disc.png', false],
};

function downsampleImageToCanvas(img, maxDim) {
  if (!img || !maxDim || typeof document === 'undefined') return img;
  const w = img.naturalWidth || img.width || 0;
  const h = img.naturalHeight || img.height || 0;
  if (w <= maxDim && h <= maxDim) return img;
  const scale = maxDim / Math.max(w, h);
  const nw = Math.max(4, Math.round(w * scale));
  const nh = Math.max(4, Math.round(h * scale));
  const cv = document.createElement('canvas');
  cv.width = nw;
  cv.height = nh;
  const ctx = cv.getContext('2d');
  if (!ctx) return img;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, nw, nh);
  return cv;
}

const EAGER_CAR_TEX_SPECS = [
  ['carTyreAlbedo', 'tyre_albedo.png', { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: true, flipY: false }],
  ['carTyreNormal', 'tyre_normal.png', { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  ['carTyreRough', 'tyre_rough.png', { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  ['carTyreBand', 'tyre_band.png', { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: true, flipY: false }],
  ['carWheelNormal', 'wheel_normal.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  ['carWheelRough', 'wheel_rough.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  ['carBrakeAlbedo', 'brake_disc_albedo.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: true, flipY: false }],
  ['carBrakeNormal', 'brake_disc_normal.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  ['carBrakeRough', 'brake_disc_rough.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
];

// Conditional 2048x2048 maps (~21.3 MB VRAM each) loaded once on first actual use (wet/inter tyres, UV1 AO).
const LAZY_CAR_TEX_SPECS = {
  carTyreInterNormal: ['tyre_inter_normal.png', { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  carTyreWetNormal: ['tyre_wet_normal.png', { wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false }],
  carAeroAo: ['aero_ao.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false, channel: 1 }],
  carBodyAo: ['body_ao.png', { wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping, srgb: false, flipY: false, channel: 1 }],
};

function acquireSharedMapBank(renderer, q, aniso) {
  const owner = renderer || _NULL_RENDERER;
  let byKey = _sharedMapCache.get(owner);
  if (!byKey) {
    byKey = new Map();
    _sharedMapCache.set(owner, byKey);
  }
  const tierBucket = q === 'low' ? 'low' : q === 'med' ? 'med' : 'high';
  const maxCarTexDim = tierBucket === 'low' ? 512 : tierBucket === 'med' ? 1024 : 0;
  const maxLookTexDim = tierBucket === 'low' ? 256 : 0;
  const bankKey = `${tierBucket}|${aniso}`;
  const existing = byKey.get(bankKey);
  if (existing && !existing.disposed) {
    existing.refs++;
    return existing;
  }

  const textures = [];
  const trackTex = t => { if (t) textures.push(t); return t; };

  // Procedural maps from js/drive/kit/tex.js (synchronous, deterministic, zero network dependency)
  const cfPx = tierBucket === 'low' ? 16 : 32;
  const cf = carbonTwill({ px: cfPx, depth: 1.05 });
  const br = brushed({ size: tierBucket === 'low' ? 128 : 256, rough: 0.28 });
  const pb = pebble({ size: tierBucket === 'low' ? 128 : 256, cells: 44 });
  const gr = grain({ size: tierBucket === 'low' ? 64 : 128, rough: 0.56, depth: 0.8 });
  const cl = cloth({ threads: 28, px: tierBucket === 'low' ? 4 : 8, rgb: [0.55, 0.55, 0.55] });
  const sd = suede({ size: tierBucket === 'low' ? 128 : 256, rgb: [0.06, 0.06, 0.065] });
  const wb = webbing({ w: tierBucket === 'low' ? 64 : 128, h: tierBucket === 'low' ? 64 : 128, rgb: [0.06, 0.06, 0.07] });
  const fm = foam({ size: tierBucket === 'low' ? 64 : 128, rgb: [0.04, 0.04, 0.045] });

  const maps = {
    white: trackTex(makeSolid(255, 255, 255, 255, false)),
    flatNormal: trackTex(makeSolid(128, 128, 255, 255, false)),
    carbonColor: trackTex(kitTexture(cf.color, 'color', 1, aniso)),
    carbonNormal: trackTex(kitTexture(cf.normal, 'data', 1, aniso)),
    carbonRough: trackTex(kitTexture(cf.rough, 'data', 1, aniso)),
    carbonDir: trackTex(kitTexture(cf.dir, 'data', 1, aniso)),
    brushedNormal: trackTex(kitTexture(br.normal, 'data', 0.14, aniso)),
    brushedRough: trackTex(kitTexture(br.rough, 'data', 0.14, aniso)),
    pebbleNormal: trackTex(kitTexture(pb.normal, 'data', 0.08, aniso)),
    pebbleRough: trackTex(kitTexture(pb.rough, 'data', 0.08, aniso)),
    grainNormal: trackTex(kitTexture(gr.normal, 'data', 0.06, aniso)),
    grainRough: trackTex(kitTexture(gr.rough, 'data', 0.06, aniso)),
    clothNormal: trackTex(kitTexture(cl.normal, 'data', 0.09, aniso)),
    clothRough: trackTex(kitTexture(cl.rough, 'data', 0.09, aniso)),
    suedeNormal: trackTex(kitTexture(sd.normal, 'data', 0.08, aniso)),
    suedeRough: trackTex(kitTexture(sd.rough, 'data', 0.08, aniso)),
    webbingColor: trackTex(kitTexture(wb.color, 'color', 0.06, aniso)),
    webbingNormal: trackTex(kitTexture(wb.normal, 'data', 0.06, aniso)),
    webbingRough: trackTex(kitTexture(wb.rough, 'data', 0.06, aniso)),
    foamNormal: trackTex(kitTexture(fm.normal, 'data', 0.08, aniso)),
    foamRough: trackTex(kitTexture(fm.rough, 'data', 0.08, aniso)),
    // PNG maps loaded from assets/textures/look/
    flakeNormal: null,
    orangePeel: null,
    rainBeads: null,
    tyreSlick: null,
    tyreInter: null,
    tyreWet: null,
    brakeDisc: null,
    goldFoil: null,
    // Baked car part textures from assets/textures/car/ (glTF flipY = false)
    carTyreAlbedo: null,
    carTyreNormal: null,
    carTyreInterNormal: null,
    carTyreWetNormal: null,
    carTyreRough: null,
    carTyreBand: null,
    carWheelNormal: null,
    carWheelRough: null,
    carBrakeAlbedo: null,
    carBrakeNormal: null,
    carBrakeRough: null,
    carAeroAo: null,
    carBodyAo: null,
  };

  const onSwap = new Set();
  const bank = {
    owner,
    bankKey,
    tierBucket,
    maxCarTexDim,
    maps,
    textures,
    onSwap,
    ready: null,
    ensureCarTex: null,
    ensureLookTex: null,
    refs: 1,
    disposed: false,
  };

  const loadTex = (key, base, file, {
    wrapS = THREE.RepeatWrapping,
    wrapT = THREE.RepeatWrapping,
    srgb = false,
    flipY = true,
    channel = 0,
    maxDim = 0,
  } = {}) => {
    const isNormal = /normal|peel|beads|foil|flake/i.test(file);
    const placeholder = makeSolid(
      isNormal ? 128 : 255,
      isNormal ? 128 : 255,
      255,
      255,
      srgb
    );
    placeholder.wrapS = wrapS;
    placeholder.wrapT = wrapT;
    placeholder.flipY = flipY;
    placeholder.channel = channel;
    placeholder.anisotropy = aniso;
    trackTex(placeholder);

    const ready = loadTextureAsync(base + file, {
      renderer: renderer && renderer.isWebGLRenderer ? renderer : null,
      wrapS,
      wrapT,
      srgb,
      flipY,
      channel,
      anisotropy: aniso,
      maxDim,
    }).then((realTex) => {
      if (bank.disposed) {
        realTex.dispose();
        return placeholder;
      }
      realTex.userData._loaded = true;
      maps[key] = realTex;
      trackTex(realTex);
      for (const fn of onSwap) fn(key, placeholder, realTex);
      return realTex;
    }).catch(() => {
      placeholder.userData._failed = true;
      return placeholder;
    });
    return { tex: placeholder, ready };
  };

  const readyPromises = [];
  for (const [key, file, rep] of LOOK_TEX_SPECS) {
    const wrap = rep ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    const r = loadTex(key, LOOK_TEX_BASE, file, { wrapS: wrap, wrapT: wrap, srgb: false, flipY: true, maxDim: maxLookTexDim });
    maps[key] = r.tex;
    readyPromises.push(r.ready);
  }
  for (const [key, file, opts] of EAGER_CAR_TEX_SPECS) {
    const r = loadTex(key, CAR_TEX_BASE, file, { ...opts, maxDim: maxCarTexDim });
    maps[key] = r.tex;
    readyPromises.push(r.ready);
  }

  const lazyPromises = new Map();
  const ensureCarTex = (key) => {
    if (maps[key]) return { tex: maps[key], ready: lazyPromises.get(key) || Promise.resolve(maps[key]) };
    const spec = LAZY_CAR_TEX_SPECS[key];
    if (!spec) return { tex: null, ready: Promise.resolve(null) };
    const r = loadTex(key, CAR_TEX_BASE, spec[0], { ...spec[1], maxDim: maxCarTexDim });
    maps[key] = r.tex;
    lazyPromises.set(key, r.ready);
    return r;
  };
  const ensureLookTex = (key) => {
    if (maps[key]) return { tex: maps[key], ready: lazyPromises.get(key) || Promise.resolve(maps[key]) };
    const spec = LAZY_LOOK_TEX_SPECS[key];
    if (!spec) return { tex: null, ready: Promise.resolve(null) };
    const wrap = spec[1] ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    const r = loadTex(key, LOOK_TEX_BASE, spec[0], { wrapS: wrap, wrapT: wrap, srgb: false, flipY: true, maxDim: maxLookTexDim });
    maps[key] = r.tex;
    lazyPromises.set(key, r.ready);
    return r;
  };

  bank.ready = Promise.all(readyPromises).then(() => true);
  bank.ensureCarTex = ensureCarTex;
  bank.ensureLookTex = ensureLookTex;
  byKey.set(bankKey, bank);
  return bank;
}

function releaseSharedMapBank(bank) {
  if (!bank || bank.disposed) return;
  bank.refs--;
  if (bank.refs > 0) return;
  bank.disposed = true;
  const byKey = _sharedMapCache.get(bank.owner);
  if (byKey && byKey.get(bank.bankKey) === bank) {
    byKey.delete(bank.bankKey);
  }
  for (const t of bank.textures) t.dispose();
  bank.textures.length = 0;
}

// Preload and upload lazy inter/wet tyre normal maps behind the loading screen so mid-lap rain or pit swaps never hitch.
export async function preloadTyreMaps(renderer) {
  const owner = renderer || _NULL_RENDERER;
  const byKey = _sharedMapCache.get(owner);
  if (!byKey || byKey.size === 0) return 0;
  const jobs = [];
  const texList = [];
  for (const bank of byKey.values()) {
    if (!bank || bank.disposed) continue;
    for (const k of ['carTyreInterNormal', 'carTyreWetNormal']) {
      const r = bank.ensureCarTex(k);
      if (r && r.tex) { texList.push(r.tex); jobs.push(r.ready); }
    }
    for (const k of ['tyreSlick', 'tyreInter', 'tyreWet']) {
      const r = bank.ensureLookTex(k);
      if (r && r.tex) { texList.push(r.tex); jobs.push(r.ready); }
    }
  }
  await Promise.all(jobs);
  if (renderer && typeof renderer.initTexture === 'function') {
    for (let i = 0; i < texList.length; i++) {
      try { renderer.initTexture(texList[i]); } catch (_) { /* ignore */ }
    }
  }
  return texList.length;
}

// ---------------------------------------------------------------------------------------------------------
// Main factory: createCarLook({ renderer, quality, anisotropy })
// ---------------------------------------------------------------------------------------------------------
export function createCarLook({ renderer = null, quality = 'high', anisotropy } = {}) {
  const q = quality === 'low' ? 'low' : quality === 'med' ? 'med' : 'high';
  const maxAniso = renderer ? renderer.capabilities.getMaxAnisotropy() : 8;
  const aniso = Math.min(maxAniso, anisotropy != null ? anisotropy : (q === 'low' ? 2 : q === 'med' ? 4 : 8));

  const mapBank = acquireSharedMapBank(renderer, q, aniso);
  const sharedMaps = mapBank.maps;
  const ready = mapBank.ready;

  // Shared live state uniforms (runtime-mutable with zero shader recompile)
  const qNumInit = q === 'low' ? 0 : q === 'med' ? 1 : 2;
  let currentQuality = q;
  const wetUniform = { value: 0 };
  const rainUniform = { value: 0 };
  const timeUniform = { value: 0 };
  const speedUniform = { value: 0 };
  const waterMotionUniform = { value: new THREE.Vector4(0, 0, 0, 0) };
  const waterBeadState = createCarWaterBeadsState();
  const brakeUniform = { value: 0 };
  const qualityUniform = { value: qNumInit };
  const flakeEnableUniform = { value: q === 'low' ? 0 : 1 };
  const peelEnableUniform = { value: q === 'low' ? 0 : 1 };
  const treadUniform = { value: sharedMaps.flatNormal };
  const treadModeUniform = { value: 0 };
  const globalWearUniform = { value: 0 };
  const globalFlatSpotUniform = { value: 0 };
  const globalCompoundColorUniform = { value: new THREE.Color(COMPOUND_COLORS.S) };

  let currentCompound = 'S';
  let rainLightOn = false;
  let rainLightFlash = false;
  let rainLightClock = 0;

  // Global shared role materials (created once, reused across all 22 cars on track)
  const globalMats = new Map();
  const globalAoMats = new Map();   // `${role}|${ao.uuid}` -> shared AO-bound clone
  const teamMats = new Map();       // teamKey -> { paint, paint_b, paint_accent, suit, suit_b, helmet }
  const boundTyreSets = new Set();  // per-car tyre material sets (player: 4 corners; rival: 1 shared set)
  const boundDamageSets = new Set(); // per-car damage uniform bags (zero teammate cross-bleed)
  const boundPaintSets = new Set();  // per-car paint material sets sharing the single compiled paint program
  const ownedMaterials = new Set();
  const trackMat = m => { ownedMaterials.add(m); return m; };
  const tmpRootInv = new THREE.Matrix4();
  const tmpRelMat = new THREE.Matrix4();
  const tmpRelPos = new THREE.Vector3();
  const tmpRelQuat = new THREE.Quaternion();
  const tmpRelScale = new THREE.Vector3();

  const TEX_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap', 'bumpMap', 'clearcoatNormalMap'];
  const UNIFORM_BAGS = ['paintUniforms', 'tyreUniforms', 'brakeUniforms', 'carbonUniforms'];
  const onMapSwap = (_key, oldTex, newTex) => {
    if (treadUniform.value === oldTex) treadUniform.value = newTex;
    for (const m of ownedMaterials) {
      let dirty = false;
      for (const slot of TEX_SLOTS) {
        if (m[slot] === oldTex) {
          m[slot] = newTex;
          dirty = true;
        }
      }
      const ud = m.userData;
      if (ud) {
        for (const bagKey of UNIFORM_BAGS) {
          const bag = ud[bagKey];
          if (!bag) continue;
          for (const u of Object.values(bag)) {
            if (u && u.value === oldTex) u.value = newTex;
          }
        }
      }
      if (dirty) m.needsUpdate = true;
    }
  };
  if (mapBank.onSwap) mapBank.onSwap.add(onMapSwap);

  function buildGlobalMaterials() {
    globalMats.set('carbon', trackMat(createCarbonMaterial({ matte: false, sharedMaps, wetUniform, name: 'look-carbon' })));
    globalMats.set('carbon_matte', trackMat(createCarbonMaterial({ matte: true, sharedMaps, wetUniform, name: 'look-carbon-matte' })));
    globalMats.set('carbon_misc', trackMat(createCarbonMaterial({ matte: false, vertexColors: true, sharedMaps, wetUniform, name: 'look-carbon-misc' })));

    // Baked wheel-atlas materials (primary path for car_wheels.glb LOD0/1/2/3)
    globalMats.set('tyre', trackMat(createBakedTyreMaterial({
      sharedMaps, wetUniform,
      wearUniform: globalWearUniform,
      flatSpotUniform: globalFlatSpotUniform,
      treadModeUniform,
      compoundColorUniform: globalCompoundColorUniform,
      name: 'look-tyre-baked',
    })));
    // Procedural cylindrical fallback (for stand-in js/car.js wheels without baked UVs)
    globalMats.set('tyre_proc', trackMat(createTyreMaterial({
      sharedMaps, wetUniform, treadUniform, treadModeUniform,
      wearUniform: globalWearUniform,
      flatSpotUniform: globalFlatSpotUniform,
      name: 'look-tyre-proc',
    })));

    // Alpha-masked compound double-arc + FORMULA GP sidewall lettering (tyre_band.png)
    globalMats.set('tyre_band', trackMat(createTyreBandMaterial({
      sharedMaps, wetUniform,
      wearUniform: globalWearUniform,
      compoundColorUniform: globalCompoundColorUniform,
      solid: false,
      name: 'look-tyre-band',
    })));

    // Solid fallback band for stand-in car geometry without tyre_band.png UVs
    globalMats.set('tyre_band_solid', trackMat(createTyreBandMaterial({
      sharedMaps, wetUniform,
      wearUniform: globalWearUniform,
      compoundColorUniform: globalCompoundColorUniform,
      solid: true,
      name: 'look-tyre-band-solid',
    })));

    const rimMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-rim',
      color: new THREE.Color('#1c2027'),
      metalness: 0.92,
      roughness: 0.82,
      normalMap: sharedMaps.carWheelNormal,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: sharedMaps.carWheelRough,
      envMapIntensity: 1.28,
      side: THREE.DoubleSide,
    }));
    rimMat.userData.role = 'rim';
    globalMats.set('rim', rimMat);

    const rimProcMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-rim-proc',
      color: new THREE.Color('#181b21'),
      metalness: 0.90,
      roughness: 0.24,
      normalMap: sharedMaps.brushedNormal,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: sharedMaps.brushedRough,
      envMapIntensity: 1.2,
      side: THREE.DoubleSide,
    }));
    rimProcMat.userData.role = 'rim';
    globalMats.set('rim_proc', rimProcMat);

    const coverMat = trackMat(createCarbonMaterial({
      matte: false,
      sharedMaps,
      wetUniform,
      normalMap: sharedMaps.carWheelNormal,
      normalScale: 0.46,
      name: 'look-wheel-cover',
    }));
    coverMat.specularIntensity = 0.34;
    coverMat.envMapIntensity = 0.30;
    coverMat.userData.carbonUniforms.uCfParams.value.set(58.0, 0.40, 0.05, 0.48);
    coverMat.userData.carbonUniforms.uCfLook.value.set(0.62, 0.48, 0.66, 0.0);
    coverMat.userData.role = 'wheel_cover';
    globalMats.set('wheel_cover', coverMat);

    const coverProcMat = trackMat(createCarbonMaterial({ matte: false, sharedMaps, wetUniform, name: 'look-wheel-cover-proc' }));
    coverProcMat.specularIntensity = 0.34;
    coverProcMat.envMapIntensity = 0.30;
    coverProcMat.userData.carbonUniforms.uCfParams.value.set(58.0, 0.40, 0.05, 0.48);
    coverProcMat.userData.carbonUniforms.uCfLook.value.set(0.62, 0.48, 0.66, 0.0);
    coverProcMat.userData.role = 'wheel_cover';
    globalMats.set('wheel_cover_proc', coverProcMat);

    globalMats.set('brake_disc', trackMat(createBakedBrakeDiscMaterial({
      sharedMaps, brakeUniform, name: 'look-brake-disc-baked',
    })));
    globalMats.set('brake_disc_proc', trackMat(createBrakeDiscMaterial({
      sharedMaps, brakeUniform, name: 'look-brake-disc-proc',
    })));

    const caliperMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-caliper',
      color: new THREE.Color('#7a828c'),
      metalness: 0.90,
      roughness: 0.26,
      clearcoat: 0.35,
      clearcoatRoughness: 0.18,
      normalMap: sharedMaps.brushedNormal,
      normalScale: new THREE.Vector2(0.24, 0.24),
      envMapIntensity: 1.15,
      side: THREE.DoubleSide,
    }));
    caliperMat.userData.role = 'caliper';
    globalMats.set('caliper', caliperMat);

    const metalMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-metal',
      color: new THREE.Color('#a4aab4'),
      metalness: 0.94,
      roughness: 0.22,
      normalMap: sharedMaps.brushedNormal,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: sharedMaps.brushedRough,
      envMapIntensity: 1.25,
      side: THREE.DoubleSide,
    }));
    metalMat.userData.role = 'metal';
    globalMats.set('metal', metalMat);

    const metalDarkMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-metal-dark',
      color: new THREE.Color('#2c3038'),
      metalness: 0.88,
      roughness: 0.32,
      normalMap: sharedMaps.brushedNormal,
      normalScale: new THREE.Vector2(0.24, 0.24),
      roughnessMap: sharedMaps.brushedRough,
      envMapIntensity: 1.0,
      side: THREE.DoubleSide,
    }));
    metalDarkMat.userData.role = 'metal_dark';
    globalMats.set('metal_dark', metalDarkMat);

    const tiMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-titanium',
      color: new THREE.Color('#968878'),
      metalness: 0.94,
      roughness: 0.24,
      iridescence: 0.42,
      iridescenceIOR: 1.85,
      iridescenceThicknessRange: [180, 420],
      normalMap: sharedMaps.brushedNormal,
      normalScale: new THREE.Vector2(0.22, 0.22),
      envMapIntensity: 1.25,
      side: THREE.DoubleSide,
    }));
    tiMat.userData.role = 'titanium';
    globalMats.set('titanium', tiMat);

    const goldMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-gold',
      color: new THREE.Color('#e6b232'),
      metalness: 0.96,
      roughness: 0.20,
      normalMap: sharedMaps.goldFoil,
      normalScale: new THREE.Vector2(0.65, 0.65),
      envMapIntensity: 1.35,
      side: THREE.DoubleSide,
    }));
    goldMat.userData.role = 'gold';
    globalMats.set('gold', goldMat);

    const plasticMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-plastic',
      color: new THREE.Color('#14161b'),
      roughness: 0.48,
      metalness: 0.0,
      clearcoat: 0.16,
      clearcoatRoughness: 0.36,
      normalMap: sharedMaps.pebbleNormal,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughnessMap: sharedMaps.pebbleRough,
      envMapIntensity: 0.92,
      side: THREE.DoubleSide,
    }));
    plasticMat.userData.role = 'plastic';
    globalMats.set('plastic', plasticMat);

    const rubberMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-rubber',
      color: new THREE.Color('#0e0f12'),
      roughness: 0.80,
      metalness: 0.0,
      ior: 1.50,
      sheen: 0.08,
      sheenColor: new THREE.Color('#181a20'),
      sheenRoughness: 0.72,
      clearcoat: 0.0,
      clearcoatRoughness: 0.13,
      normalMap: sharedMaps.grainNormal,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: sharedMaps.grainRough,
      envMapIntensity: 0.34,
    }));
    rubberMat.customProgramCacheKey = () => 'f1-rubber-v1';
    rubberMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWet = wetUniform;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uWet;\n' + RUBBER_ENV_CLAMP_GLSL)
        .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.rgb *= mix( 1.0, 0.36, clamp( uWet, 0.0, 1.0 ) );`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
{
  float rWet = clamp( uWet, 0.0, 1.0 );
  material.specularColor = mix( vec3( 0.04 ), vec3( 0.014 ), rWet );
  material.specularF90 = mix( 0.38, 0.24, rWet );
  #ifdef USE_SHEEN
    material.sheenColor *= ( 1.0 - rWet * 0.92 );
  #endif
  #ifdef USE_CLEARCOAT
    material.clearcoatF0 = vec3( 0.036 );
    material.clearcoatF90 = mix( 0.28, 0.46, rWet );
  #endif
}`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( STANDARD ) && defined( ENVMAP_TYPE_CUBE_UV )
  iblIrradiance = rubberClampEnv( iblIrradiance, 0.28, mix( 0.58, 0.34, clamp( uWet, 0.0, 1.0 ) ) );
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance = rubberClampEnv( radiance, 0.18, mix( 0.40, 0.32, clamp( uWet, 0.0, 1.0 ) ) );
  #ifdef USE_CLEARCOAT
    clearcoatRadiance = rubberClampEnv( clearcoatRadiance, 0.38, 0.88 );
  #endif
#endif`);
    };
    rubberMat.userData.role = 'rubber';
    globalMats.set('rubber', rubberMat);

    const glassMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-glass',
      color: new THREE.Color('#d8e4ec'),
      roughness: 0.04,
      metalness: 0.0,
      transparent: true,
      opacity: 0.26,
      ior: 1.52,
      reflectivity: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      depthWrite: false,
      envMapIntensity: 1.85,
    }));
    glassMat.userData.role = 'glass';
    globalMats.set('glass', glassMat);

    const mirrorMat = trackMat(attachWaterBeads(new THREE.MeshPhysicalMaterial({
      name: 'look-mirror-glass',
      color: new THREE.Color('#dde5ee'),
      metalness: 1.0,
      roughness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.65,
      side: THREE.DoubleSide,
    }), { wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform, qualityUniform, key: 'f1-mirror-wb-v2' }));
    mirrorMat.userData.role = 'mirror_glass';
    globalMats.set('mirror_glass', mirrorMat);

    const rainLightMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-light-rain',
      color: new THREE.Color('#220102'),
      roughness: 0.14,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      emissive: new THREE.Color('#ff0000'),
      emissiveIntensity: 0.0,
      envMapIntensity: 1.25,
      side: THREE.DoubleSide,
    }));
    rainLightMat.userData.role = 'light_rain';
    globalMats.set('light_rain', rainLightMat);

    const ledMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-led',
      color: new THREE.Color('#16181c'),
      roughness: 0.22,
      metalness: 0.1,
      emissive: new THREE.Color('#22ff66'),
      emissiveIntensity: 2.8,
    }));
    ledMat.userData.role = 'led';
    globalMats.set('led', ledMat);

    const gloveMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-glove',
      color: new THREE.Color('#1c1e24'),
      roughness: 0.88,
      metalness: 0.0,
      sheen: 0.32,
      sheenColor: new THREE.Color('#484c56'),
      sheenRoughness: 0.72,
      normalMap: sharedMaps.suedeNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: sharedMaps.suedeRough,
    }));
    gloveMat.userData.role = 'glove';
    globalMats.set('glove', gloveMat);

    const visorMat = trackMat(attachWaterBeads(new THREE.MeshPhysicalMaterial({
      name: 'look-visor',
      color: new THREE.Color('#090b12'),
      roughness: 0.03,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      ior: 1.58,
      reflectivity: 1.0,
      iridescence: 0.72,
      iridescenceIOR: 1.42,
      iridescenceThicknessRange: [260, 480],
      envMapIntensity: 2.0,
    }), { wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform, qualityUniform, key: 'f1-visor-wb-v2' }));
    visorMat.userData.role = 'visor';
    globalMats.set('visor', visorMat);

    const beltMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-belt',
      color: new THREE.Color('#ffffff'),
      map: sharedMaps.webbingColor,
      normalMap: sharedMaps.webbingNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: sharedMaps.webbingRough,
      roughness: 0.82,
      metalness: 0.0,
    }));
    beltMat.userData.role = 'belt';
    globalMats.set('belt', beltMat);

    const foamMat = trackMat(new THREE.MeshStandardMaterial({
      name: 'look-foam',
      color: new THREE.Color('#18191d'),
      normalMap: sharedMaps.foamNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: sharedMaps.foamRough,
      roughness: 0.92,
      metalness: 0.0,
    }));
    foamMat.userData.role = 'foam';
    globalMats.set('foam', foamMat);

    const decalMat = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-decal',
      color: new THREE.Color('#f4f4f4'),
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 0.78,
      clearcoatRoughness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      transparent: true,
      envMapIntensity: 1.3,
    }));
    decalMat.userData.role = 'decal';
    globalMats.set('decal', decalMat);
  }
  buildGlobalMaterials();

  function teamCacheKey(team, liveryMap, useUv2, ao, finish) {
    const c1 = (team && team.color) || '#e01420';
    const c2 = (team && team.color2) || '#14161c';
    const ac = (team && team.accent) || '#f5c81a';
    const fn = resolveFinish(finish || (team && team.finish) || 'gloss');
    const lm = liveryMap ? liveryMap.uuid : 'none';
    const am = ao ? ao.uuid : 'none';
    return `${c1}|${c2}|${ac}|${fn}|${lm}|${useUv2 ? 1 : 0}|${am}`;
  }

  function getTeamSet(team = {}, { liveryMap = null, useUv2 = false, ao = null, finish = null } = {}) {
    const key = teamCacheKey(team, liveryMap, useUv2, ao, finish);
    if (teamMats.has(key)) return teamMats.get(key);

    const effTeam = {
      color: team.color || '#e01420',
      color2: team.color2 || '#14161c',
      accent: team.accent || '#f5c81a',
      finish: resolveFinish(finish || team.finish || 'gloss'),
      pearlShift: team.pearlShift || null,
    };

    const paint = trackMat(createPaintMaterial({
      team: effTeam, finish: effTeam.finish, liveryMap, useUv2, ao,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform,
      name: 'look-paint',
    }));
    const paintB = trackMat(createPaintMaterial({
      team: effTeam, finish: effTeam.finish, liveryMap: null, useUv2: false, ao,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform,
      isSecondary: true, name: 'look-paint-b',
    }));
    paintB.userData.role = 'paint_b';
    const paintAccent = trackMat(createPaintMaterial({
      team: effTeam, finish: effTeam.finish, liveryMap: null, useUv2: false, ao,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform,
      isAccent: true, name: 'look-paint-accent',
    }));
    paintAccent.userData.role = 'paint_accent';
    const helmet = trackMat(createPaintMaterial({
      team: { color: effTeam.accent, color2: effTeam.color, accent: '#ffffff', finish: 'gloss' },
      finish: 'gloss', liveryMap: null, useUv2: false, ao: null,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform,
      name: 'look-helmet',
    }));
    helmet.userData.role = 'helmet';

    const suit = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-suit',
      color: new THREE.Color(effTeam.color).multiplyScalar(0.85),
      roughness: 0.86,
      metalness: 0.0,
      sheen: 0.36,
      sheenColor: new THREE.Color(effTeam.color).lerp(new THREE.Color('#ffffff'), 0.4),
      sheenRoughness: 0.74,
      normalMap: sharedMaps.clothNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: sharedMaps.clothRough,
    }));
    suit.userData.role = 'suit';

    const suitB = trackMat(new THREE.MeshPhysicalMaterial({
      name: 'look-suit-b',
      color: new THREE.Color(effTeam.color2).multiplyScalar(0.9),
      roughness: 0.88,
      metalness: 0.0,
      sheen: 0.30,
      sheenColor: new THREE.Color('#4a4e58'),
      sheenRoughness: 0.76,
      normalMap: sharedMaps.clothNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: sharedMaps.clothRough,
    }));
    suitB.userData.role = 'suit_b';

    const set = { paint, paint_b: paintB, paint_accent: paintAccent, helmet, suit, suit_b: suitB };
    teamMats.set(key, set);
    return set;
  }

  // Per-car paint set sharing all textures and the single compiled paint WebGLProgram, while keeping
  // damage uniforms isolated per car so teammates on the same team look never bleed damage onto each other.
  function createPerCarPaintSet(baseTeamSet, team = {}, {
    liveryMap = null, useUv2 = false, ao = null, finish = null, damageUniforms = null,
  } = {}) {
    const effTeam = {
      color: team.color || '#e01420',
      color2: team.color2 || '#14161c',
      accent: team.accent || '#f5c81a',
      finish: resolveFinish(finish || team.finish || 'gloss'),
      pearlShift: team.pearlShift || null,
    };
    const paint = trackMat(createPaintMaterial({
      team: effTeam, finish: effTeam.finish, liveryMap, useUv2, ao,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform, damageUniforms,
      name: 'look-paint',
    }));
    const paintB = trackMat(createPaintMaterial({
      team: effTeam, finish: effTeam.finish, liveryMap: null, useUv2: false, ao,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform, damageUniforms,
      isSecondary: true, name: 'look-paint-b',
    }));
    paintB.userData.role = 'paint_b';
    const paintAccent = trackMat(createPaintMaterial({
      team: effTeam, finish: effTeam.finish, liveryMap: null, useUv2: false, ao,
      sharedMaps, wetUniform, rainUniform, timeUniform, speedUniform, waterMotionUniform,
      qualityUniform, flakeEnableUniform, peelEnableUniform, damageUniforms,
      isAccent: true, name: 'look-paint-accent',
    }));
    paintAccent.userData.role = 'paint_accent';
    const set = {
      paint,
      paint_b: paintB,
      paint_accent: paintAccent,
      helmet: baseTeamSet.helmet,
      suit: baseTeamSet.suit,
      suit_b: baseTeamSet.suit_b,
    };
    boundPaintSets.add(set);
    return set;
  }

  function clamp01(v) {
    const n = Number(v);
    if (!(n >= 0)) return 0;
    return n > 1 ? 1 : n;
  }

  // Zero-allocation parser for scalar, [front, rear], [fl, fr, rl, rr], or {fl,fr,rl,rr}/{front,rear}
  function parseCornerValues(input, out) {
    if (input == null) return false;
    if (typeof input === 'number') {
      const v = clamp01(input);
      out[0] = v; out[1] = v; out[2] = v; out[3] = v;
      return true;
    }
    if (Array.isArray(input) || ArrayBuffer.isView(input)) {
      const len = input.length;
      if (len >= 4) {
        out[0] = clamp01(input[0]);
        out[1] = clamp01(input[1]);
        out[2] = clamp01(input[2]);
        out[3] = clamp01(input[3]);
        return true;
      }
      if (len === 2) {
        const f = clamp01(input[0]);
        const r = clamp01(input[1]);
        out[0] = f; out[1] = f; out[2] = r; out[3] = r;
        return true;
      }
      if (len === 1) {
        const v = clamp01(input[0]);
        out[0] = v; out[1] = v; out[2] = v; out[3] = v;
        return true;
      }
      return false;
    }
    if (typeof input === 'object') {
      if (input.fl != null || input.fr != null || input.rl != null || input.rr != null) {
        if (input.fl != null) out[0] = clamp01(input.fl);
        if (input.fr != null) out[1] = clamp01(input.fr);
        if (input.rl != null) out[2] = clamp01(input.rl);
        if (input.rr != null) out[3] = clamp01(input.rr);
        return true;
      }
      if (input.front != null || input.rear != null) {
        if (input.front != null) { const f = clamp01(input.front); out[0] = f; out[1] = f; }
        if (input.rear != null) { const r = clamp01(input.rear); out[2] = r; out[3] = r; }
        return true;
      }
    }
    return false;
  }

  function cornerIndexFromMesh(obj) {
    let cur = obj;
    for (let depth = 0; depth < 4 && cur; depth++) {
      const nm = cur.name || '';
      if (/(?:^|_)FL(?:\b|_|$)/i.test(nm)) return 0;
      if (/(?:^|_)FR(?:\b|_|$)/i.test(nm)) return 1;
      if (/(?:^|_)RL(?:\b|_|$)/i.test(nm)) return 2;
      if (/(?:^|_)RR(?:\b|_|$)/i.test(nm)) return 3;
      cur = cur.parent;
    }
    return -1;
  }

  const CORNER_TAGS = ['fl', 'fr', 'rl', 'rr'];

  function createCarTyreSet({ perWheel = false, initialCompound = currentCompound } = {}) {
    const count = perWheel ? 4 : 1;
    const compoundColorUniform = { value: new THREE.Color(COMPOUND_COLORS[initialCompound] || COMPOUND_COLORS.S) };
    const setTreadModeUniform = { value: initialCompound === 'W' ? 2 : initialCompound === 'I' ? 1 : 0 };
    const setTreadUniform = { value: sharedMaps.flatNormal };
    const wearUniforms = [];
    const flatSpotUniforms = [];
    const bakedTyres = [];
    const tyreBands = [];
    const procTyres = [];
    const solidBands = [];
    for (let i = 0; i < count; i++) {
      const wU = { value: 0 };
      const fU = { value: 0 };
      wearUniforms.push(wU);
      flatSpotUniforms.push(fU);
      const tag = perWheel ? CORNER_TAGS[i] : 'car';
      bakedTyres.push(trackMat(createBakedTyreMaterial({
        sharedMaps, wetUniform,
        wearUniform: wU,
        flatSpotUniform: fU,
        treadModeUniform: setTreadModeUniform,
        compoundColorUniform,
        name: `look-tyre-baked-${tag}`,
      })));
      tyreBands.push(trackMat(createTyreBandMaterial({
        sharedMaps, wetUniform,
        wearUniform: wU,
        compoundColorUniform,
        solid: false,
        name: `look-tyre-band-${tag}`,
      })));
    }

    const wearBuf = new Float32Array(4);
    const flatBuf = new Float32Array(4);
    let compound = '';

    function getProcTyre(idx) {
      const slot = perWheel ? (idx >= 0 && idx < 4 ? idx : 0) : 0;
      if (!procTyres[slot]) {
        const tag = perWheel ? CORNER_TAGS[slot] : 'car';
        const key = compound === 'W' ? 'tyreWet' : compound === 'I' ? 'tyreInter' : 'tyreSlick';
        setTreadUniform.value = mapBank.ensureLookTex(key).tex || sharedMaps.flatNormal;
        procTyres[slot] = trackMat(createTyreMaterial({
          sharedMaps, wetUniform,
          treadUniform: setTreadUniform,
          treadModeUniform: setTreadModeUniform,
          wearUniform: wearUniforms[slot],
          flatSpotUniform: flatSpotUniforms[slot],
          name: `look-tyre-proc-${tag}`,
        }));
      }
      return procTyres[slot];
    }

    function getSolidBand(idx) {
      const slot = perWheel ? (idx >= 0 && idx < 4 ? idx : 0) : 0;
      if (!solidBands[slot]) {
        const tag = perWheel ? CORNER_TAGS[slot] : 'car';
        solidBands[slot] = trackMat(createTyreBandMaterial({
          sharedMaps, wetUniform,
          wearUniform: wearUniforms[slot],
          compoundColorUniform,
          solid: true,
          name: `look-tyre-band-solid-${tag}`,
        }));
      }
      return solidBands[slot];
    }

    function applyNormalMap(tex, scale) {
      for (let i = 0; i < bakedTyres.length; i++) {
        bakedTyres[i].normalMap = tex;
        bakedTyres[i].normalScale.set(scale, scale);
      }
    }

    function setSetCompound(code) {
      const c = String(code || 'S').toUpperCase();
      const key = COMPOUND_COLORS[c] ? c : 'S';
      if (key === compound) return compound;
      compound = key;
      compoundColorUniform.value.set(COMPOUND_COLORS[key]);
      if (key === 'W') {
        if (procTyres.length > 0 || sharedMaps.tyreWet) {
          setTreadUniform.value = mapBank.ensureLookTex('tyreWet').tex || sharedMaps.flatNormal;
        }
        setTreadModeUniform.value = 2;
        const { tex, ready: texReady } = mapBank.ensureCarTex('carTyreWetNormal');
        if (tex && tex.userData && tex.userData._loaded) {
          applyNormalMap(tex, 1.55);
        } else if (tex) {
          texReady.then(() => {
            if (!disposed && compound === 'W' && !tex.userData._failed) {
              applyNormalMap(tex, 1.55);
            }
          });
        }
      } else if (key === 'I') {
        if (procTyres.length > 0 || sharedMaps.tyreInter) {
          setTreadUniform.value = mapBank.ensureLookTex('tyreInter').tex || sharedMaps.flatNormal;
        }
        setTreadModeUniform.value = 1;
        const { tex, ready: texReady } = mapBank.ensureCarTex('carTyreInterNormal');
        if (tex && tex.userData && tex.userData._loaded) {
          applyNormalMap(tex, 1.45);
        } else if (tex) {
          texReady.then(() => {
            if (!disposed && compound === 'I' && !tex.userData._failed) {
              applyNormalMap(tex, 1.45);
            }
          });
        }
      } else {
        if (procTyres.length > 0 || sharedMaps.tyreSlick) {
          setTreadUniform.value = mapBank.ensureLookTex('tyreSlick').tex || sharedMaps.flatNormal;
        }
        setTreadModeUniform.value = 0;
        applyNormalMap(sharedMaps.carTyreNormal, 1.35);
      }
      return compound;
    }

    function setSetWear(wearIn, flatSpotIn) {
      const wOk = parseCornerValues(wearIn, wearBuf);
      const fOk = parseCornerValues(flatSpotIn, flatBuf);
      if (perWheel) {
        if (wOk) {
          for (let i = 0; i < 4; i++) {
            if (Math.abs(wearUniforms[i].value - wearBuf[i]) > 1e-4) wearUniforms[i].value = wearBuf[i];
          }
        }
        if (fOk) {
          for (let i = 0; i < 4; i++) {
            if (Math.abs(flatSpotUniforms[i].value - flatBuf[i]) > 1e-4) flatSpotUniforms[i].value = flatBuf[i];
          }
        }
      } else {
        if (wOk) {
          const avgW = (wearBuf[0] + wearBuf[1] + wearBuf[2] + wearBuf[3]) * 0.25;
          if (Math.abs(wearUniforms[0].value - avgW) > 1e-4) wearUniforms[0].value = avgW;
        }
        if (fOk) {
          let maxF = flatBuf[0];
          if (flatBuf[1] > maxF) maxF = flatBuf[1];
          if (flatBuf[2] > maxF) maxF = flatBuf[2];
          if (flatBuf[3] > maxF) maxF = flatBuf[3];
          if (Math.abs(flatSpotUniforms[0].value - maxF) > 1e-4) flatSpotUniforms[0].value = maxF;
        }
      }
    }

    setSetCompound(initialCompound);

    return {
      perWheel,
      getCompound: () => compound,
      setCompound: setSetCompound,
      setTyreWear: setSetWear,
      resolve(role, bakedWheel, cornerIdx) {
        // For merged batches (cornerIdx === -1) on a per-wheel car (e.g. player mirror proxy), bind rear-left slot
        const slot = perWheel ? (cornerIdx >= 0 && cornerIdx < 4 ? cornerIdx : 2) : 0;
        if (role === 'tyre') return bakedWheel ? bakedTyres[slot] : getProcTyre(slot);
        if (role === 'tyre_band') return bakedWheel ? tyreBands[slot] : getSolidBand(slot);
        return null;
      },
    };
  }

  function isBakedWheelMesh(obj, srcMat) {
    const nm = (obj && obj.name) || '';
    if (/^Batch_mirror_dark$/i.test(nm)) return false;
    if (srcMat && srcMat.userData && srcMat.userData.textures) return true;
    if (srcMat && (srcMat.normalMap || srcMat.map)) return true;
    const hasUv0 = !!(obj && obj.geometry && obj.geometry.getAttribute('uv'));
    return hasUv0 && /^(Tyre|TyreBand|WheelCover|Rim|BrakeDisc)_|^Batch_(lod\d+|mirror)_(tyre|tyre_band|rim|wheel_cover|brake_disc)/i.test(nm);
  }

  function resolveAutoAo(obj, hasUv1, explicitAo) {
    if (explicitAo) {
      return (hasUv1 || (explicitAo.userData && explicitAo.userData.useUv0)) ? explicitAo : null;
    }
    if (!hasUv1) return null;
    const nm = (obj && obj.name) || '';
    if (/^(FrontWing|RearWing|FlapFront|FlapRear|Halo|Mirror|Details_|Light_)/i.test(nm)) {
      return mapBank.ensureCarTex('carAeroAo').tex;
    }
    if (/^Body_shell$/i.test(nm)) {
      return mapBank.ensureCarTex('carBodyAo').tex;
    }
    return null;
  }

  function getGlobalMatWithAo(role, aoTex) {
    if (!aoTex) return globalMats.get(role) || null;
    const key = `${role}|${aoTex.uuid}`;
    if (globalAoMats.has(key)) return globalAoMats.get(key);
    if (role === 'carbon' || role === 'carbon_matte') {
      const m = trackMat(createCarbonMaterial({
        matte: role === 'carbon_matte',
        sharedMaps,
        wetUniform,
        ao: aoTex,
        name: `look-${role}-ao`,
      }));
      globalAoMats.set(key, m);
      return m;
    }
    const base = globalMats.get(role);
    if (!base) return null;
    if (role === 'plastic' || role === 'titanium' || role === 'metal' || role === 'metal_dark') {
      const savedUd = base.userData;
      base.userData = {};
      const m = trackMat(base.clone());
      base.userData = savedUd;
      m.aoMap = aoTex;
      m.aoMapIntensity = 0.76;
      m.userData = { ...savedUd };
      globalAoMats.set(key, m);
      return m;
    }
    return base;
  }

  function resolveMaterialForRole(role, teamSet, { bakedWheel = true, aoTex = null, tyreSet = null, cornerIdx = -1 } = {}) {
    if (!role) return null;
    if (teamSet[role]) return teamSet[role];
    if (tyreSet && (role === 'tyre' || role === 'tyre_band')) {
      const rep = tyreSet.resolve(role, bakedWheel, cornerIdx);
      if (rep) return rep;
    }
    if (!bakedWheel) {
      if (role === 'tyre') {
        const key = currentCompound === 'W' ? 'tyreWet' : currentCompound === 'I' ? 'tyreInter' : 'tyreSlick';
        treadUniform.value = mapBank.ensureLookTex(key).tex || sharedMaps.flatNormal;
        return globalMats.get('tyre_proc');
      }
      if (role === 'tyre_band') return globalMats.get('tyre_band_solid');
      if (role === 'rim') return globalMats.get('rim_proc');
      if (role === 'wheel_cover') return globalMats.get('wheel_cover_proc');
      if (role === 'brake_disc') {
        const m = globalMats.get('brake_disc_proc');
        if (m && m.userData && m.userData.brakeUniforms) {
          m.userData.brakeUniforms.uBrakeTex.value = mapBank.ensureLookTex('brakeDisc').tex || sharedMaps.white;
        }
        return m;
      }
    }
    if (aoTex) return getGlobalMatWithAo(role, aoTex);
    if (globalMats.has(role)) return globalMats.get(role);
    return null;
  }

  // Ensures any paint mesh with an extra livery UV attribute aliases it to 'uv2' (zero-copy)
  // so every team and mesh shares one compiled paint shader program.
  function bindLiveryUvAttribute(root, liveryUvAttr) {
    if (!root) return false;
    let foundExtra = false;
    const candidates = liveryUvAttr
      ? [liveryUvAttr]
      : ['uv2', 'aLiveryUv', 'liveryUv', 'uvLivery'];

    root.traverse(obj => {
      if (!obj.isMesh || !obj.geometry) return;
      const geo = obj.geometry;
      if (liveryUvAttr === 'uv') return;
      for (const attrName of candidates) {
        if (attrName === 'uv') continue;
        const attr = geo.getAttribute(attrName);
        if (attr) {
          if (attrName !== 'uv2' && geo.getAttribute('uv2') !== attr) {
            geo.setAttribute('uv2', attr);
          }
          foundExtra = true;
          break;
        }
      }
    });
    return foundExtra;
  }

  function apply(root, opts = {}) {
    const {
      team = {},
      number = null,
      liveryMap: rawLiveryMap = null,
      livery = null,
      liveryTex = null,
      liveryUvAttr = null,
      ao = null,
      finish = null,
      player = null,
      perWheel = null,
      compound = null,
      tyreWear = null,
      tyreFlatSpot = null,
      damage = null,
    } = opts;
    const liveryMap = rawLiveryMap || livery || liveryTex || null;
    const hasExtraUv = liveryMap ? bindLiveryUvAttribute(root, liveryUvAttr) : false;
    // When liveryMap already uses Three.js UV channel 2 (e.g. livery.js), vMapUv reads uv2 directly
    const mapUsesChannel2 = !!(liveryMap && liveryMap.channel === 2);
    const useUv2 = !!(liveryMap && hasExtraUv && !mapUsesChannel2 && liveryUvAttr !== 'uv');
    const baseTeamSet = getTeamSet(team, { liveryMap, useUv2, ao, finish });
    const carDamageUniforms = createDamageUniforms(THREE.Vector4);
    boundDamageSets.add(carDamageUniforms);
    if (damage != null) packDamageState(damage, carDamageUniforms);

    const teamSet = createPerCarPaintSet(baseTeamSet, team, {
      liveryMap, useUv2, ao, finish, damageUniforms: carDamageUniforms,
    });
    const teamSetNoAo = ao
      ? createPerCarPaintSet(baseTeamSet, team, {
          liveryMap, useUv2, ao: null, finish, damageUniforms: carDamageUniforms,
        })
      : teamSet;
    const perAoSets = new Map();
    if (ao) perAoSets.set(ao.uuid, teamSet);
    const activeSets = new Set([teamSet, teamSetNoAo]);
    const getSetForAo = (meshAo) => {
      if (!meshAo) return teamSetNoAo;
      if (meshAo === ao) return teamSet;
      let ts = perAoSets.get(meshAo.uuid);
      if (!ts) {
        ts = createPerCarPaintSet(baseTeamSet, team, {
          liveryMap, useUv2, ao: meshAo, finish, damageUniforms: carDamageUniforms,
        });
        perAoSets.set(meshAo.uuid, ts);
        activeSets.add(ts);
      }
      return ts;
    };

    // Per-car body carbon materials sharing the single compiled carbon program so wing droop stays watertight
    const bodyCarbonByKey = new Map();
    const getBodyCarbonMat = (role, meshAo) => {
      const k = `${role}|${meshAo ? meshAo.uuid : 'none'}`;
      let cm = bodyCarbonByKey.get(k);
      if (!cm) {
        cm = trackMat(createCarbonMaterial({
          matte: role === 'carbon_matte',
          sharedMaps,
          wetUniform,
          damageUniforms: carDamageUniforms,
          ao: meshAo || null,
          name: role === 'carbon_matte' ? 'look-body-carbon-matte' : 'look-body-carbon',
        }));
        bodyCarbonByKey.set(k, cm);
      }
      return cm;
    };

    const replaced = [];

    if (!root) {
      return {
        teamSet,
        replaced,
        setCompound: () => currentCompound,
        setTyreWear: () => {},
        setDamage: ds => packDamageState(ds, carDamageUniforms),
      };
    }

    // Per-car tyre materials (4 corners on player/single-car views; 1 shared set per rival across LOD0/1/2/3 + mirror proxy)
    const usePerWheel = perWheel != null
      ? !!perWheel
      : (player != null ? !!player : !root.getObjectByName('StaticBatch_lod3'));
    const carTyreSet = createCarTyreSet({
      perWheel: usePerWheel,
      initialCompound: compound != null ? compound : currentCompound,
    });
    if (tyreWear != null || tyreFlatSpot != null) {
      carTyreSet.setTyreWear(tyreWear, tyreFlatSpot);
    }
    boundTyreSets.add(carTyreSet);

    // Precompute each mesh's static transform relative to car root so car-local damage spots align across
    // quantized Body_shell (LOD0/1/2), baked StaticBatch_lod3 (LOD3), mirror proxy, and procedural fallback.
    root.updateMatrixWorld(true);
    tmpRootInv.copy(root.matrixWorld).invert();

    const setVec3Uniform = (u, x, y, z) => {
      const v = u && u.value;
      if (!v) return;
      if (typeof v.set === 'function') v.set(x, y, z);
      else { v.x = x; v.y = y; v.z = z; }
    };

    const bindCarSpaceMesh = (obj, mats, preferInit) => {
      tmpRelMat.multiplyMatrices(tmpRootInv, obj.matrixWorld);
      tmpRelMat.decompose(tmpRelPos, tmpRelQuat, tmpRelScale);
      const sx = tmpRelScale.x, sy = tmpRelScale.y, sz = tmpRelScale.z;
      const ox = tmpRelPos.x, oy = tmpRelPos.y, oz = tmpRelPos.z;
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        const ud = m && m.userData;
        const bag = ud && (ud.paintUniforms || ud.carbonUniforms);
        if (bag && bag.uCarPosScale && bag.uCarPosOffset && (preferInit || !ud._carPosInit)) {
          setVec3Uniform(bag.uCarPosScale, sx, sy, sz);
          setVec3Uniform(bag.uCarPosOffset, ox, oy, oz);
          ud._carPosInit = true;
        }
      }
      const prevOnBeforeRender = obj.onBeforeRender;
      obj.onBeforeRender = function bindCarLocalUniforms(r, s, c, g, m, grp) {
        if (prevOnBeforeRender && prevOnBeforeRender !== bindCarLocalUniforms) {
          prevOnBeforeRender.call(this, r, s, c, g, m, grp);
        }
        const ud = m && m.userData;
        const bag = ud && (ud.paintUniforms || ud.carbonUniforms);
        if (bag && bag.uCarPosScale && bag.uCarPosOffset) {
          setVec3Uniform(bag.uCarPosScale, sx, sy, sz);
          setVec3Uniform(bag.uCarPosOffset, ox, oy, oz);
        }
      };
    };

    const isBodyShellMesh = (obj) => {
      const n = obj.name || '';
      const pn = (obj.parent && obj.parent.name) || '';
      return /^Body_shell\b|^StaticBatch_lod3\b/i.test(n) || /^Body_shell\b/i.test(pn);
    };

    root.traverse(obj => {
      if (!obj.isMesh) return;
      const objName = obj.name || '';
      // Merged mirror proxy dark bucket combines carbon/floor/wings/halo/tyres (mixed UVs);
      // keep it dark carbon_matte rather than the baked tyre atlas so no compound stripe leaks onto chassis parts.
      if (/^Batch_mirror_dark$/i.test(objName)) {
        const rep = globalMats.get('carbon_matte');
        if (rep) {
          obj.material = rep;
          replaced.push({ mesh: obj, role: 'carbon_matte', material: rep });
        }
        return;
      }
      const mat = obj.material;
      const hasUv1 = !!(obj.geometry && obj.geometry.getAttribute('uv1'));
      const meshAo = resolveAutoAo(obj, hasUv1, ao);
      const activeTeamSet = getSetForAo(meshAo);
      const cornerIdx = cornerIndexFromMesh(obj);
      const bodyShell = isBodyShellMesh(obj);
      const carSpaceMats = [];
      if (Array.isArray(mat)) {
        const next = mat.map(m => {
          const role = normalizeRole(m && m.name, objName);
          if (role === 'decal' && m && m.map) return m;
          const bakedWheel = isBakedWheelMesh(obj, m);
          const rep = (bodyShell && (role === 'carbon' || role === 'carbon_matte'))
            ? getBodyCarbonMat(role, meshAo)
            : resolveMaterialForRole(role, activeTeamSet, {
                bakedWheel, aoTex: meshAo, tyreSet: carTyreSet, cornerIdx,
              });
          if (rep) {
            replaced.push({ mesh: obj, role, material: rep });
            if (role === 'paint' || role === 'paint_b' || role === 'paint_accent'
                || (bodyShell && (role === 'carbon' || role === 'carbon_matte'))) {
              carSpaceMats.push(rep);
            }
            return rep;
          }
          return m;
        });
        obj.material = next;
      } else {
        const explicitRole = obj.userData && obj.userData.role;
        const role = explicitRole || normalizeRole(mat && mat.name, objName);
        if (role === null) return; // e.g. contact-shadow left untouched
        if (role === 'decal' && mat && mat.map) return; // preserve textured cockpit/driver safety decals
        const bakedWheel = isBakedWheelMesh(obj, mat);
        const rep = (bodyShell && (role === 'carbon' || role === 'carbon_matte'))
          ? getBodyCarbonMat(role, meshAo)
          : resolveMaterialForRole(role, activeTeamSet, {
              bakedWheel, aoTex: meshAo, tyreSet: carTyreSet, cornerIdx,
            });
        if (rep) {
          obj.material = rep;
          replaced.push({ mesh: obj, role, material: rep });
          if (role === 'paint' || role === 'paint_b' || role === 'paint_accent'
              || (bodyShell && (role === 'carbon' || role === 'carbon_matte'))) {
            carSpaceMats.push(rep);
          }
        }
      }
      if (carSpaceMats.length > 0) {
        bindCarSpaceMesh(obj, carSpaceMats, /^Body_shell\b/i.test(objName) || /^Body_shell\b/i.test((obj.parent && obj.parent.name) || ''));
      }
      // Enable shadows cleanly on all opaque car geometry (never on contact shadows, glass, decals, or transparent tyre_band)
      const r = obj.material && obj.material.userData && obj.material.userData.role;
      const isMirrorBatch = /^Batch_mirror_/i.test(objName);
      if (r && r !== 'glass' && r !== 'decal' && r !== 'tyre_band' && objName !== 'contact-shadow' && !isMirrorBatch) {
        obj.castShadow = currentQuality !== 'low';
        obj.receiveShadow = true;
      } else if (r === 'tyre_band') {
        obj.castShadow = false;
        obj.receiveShadow = !isMirrorBatch;
      }
    });

    const setsToUpdate = Array.from(activeSets);
    void number;
    return {
      teamSet,
      replaced,
      setTeam: nextTeam => {
        for (const ts of setsToUpdate) {
          updatePaintTeam(ts.paint, nextTeam);
          updatePaintTeam(ts.paint_b, nextTeam, { isSecondary: true });
          updatePaintTeam(ts.paint_accent, nextTeam, { isAccent: true });
        }
      },
      setLivery: (nextMap, nextOpts = {}) => {
        const extra = nextMap ? bindLiveryUvAttribute(root, nextOpts.liveryUvAttr || liveryUvAttr) : false;
        const uv2 = !!(nextMap && extra && (nextOpts.liveryUvAttr || liveryUvAttr) !== 'uv');
        for (const ts of setsToUpdate) setPaintLivery(ts.paint, nextMap, { useUv2: uv2 });
      },
      setFinish: nextFinish => {
        for (const ts of setsToUpdate) {
          setPaintFinish(ts.paint, nextFinish);
          setPaintFinish(ts.paint_b, nextFinish);
          setPaintFinish(ts.paint_accent, nextFinish);
        }
      },
      setCompound: nextCode => carTyreSet.setCompound(nextCode),
      setTyreWear: (nextWear, nextFlatSpot) => carTyreSet.setTyreWear(nextWear, nextFlatSpot),
      setDamage: ds => packDamageState(ds, carDamageUniforms),
    };
  }

  function setQuality(nextQ) {
    const norm = nextQ === 'low' ? 'low' : nextQ === 'med' ? 'med' : 'high';
    currentQuality = norm;
    qualityUniform.value = norm === 'low' ? 0 : norm === 'med' ? 1 : 2;
    flakeEnableUniform.value = norm === 'low' ? 0 : 1;
    peelEnableUniform.value = norm === 'low' ? 0 : 1;
    return currentQuality;
  }

  function setFlake(on) {
    flakeEnableUniform.value = on ? 1 : 0;
  }

  function setOrangePeel(on) {
    peelEnableUniform.value = on ? 1 : 0;
  }

  // Compiles every car material shader program up front against the active renderer/scene lighting so
  // first-frame rendering and dynamic car spawning are hitch-free.
  function precompile(targetRenderer = renderer, referenceScene = null, referenceCamera = null) {
    if (!targetRenderer) return;
    const warmScene = new THREE.Scene();
    if (referenceScene) {
      warmScene.environment = referenceScene.environment;
      warmScene.fog = referenceScene.fog;
      referenceScene.traverse(o => {
        if (o.isLight) warmScene.add(o.clone());
      });
    }
    if (warmScene.children.length === 0) {
      warmScene.add(new THREE.DirectionalLight(0xffffff, 2.5));
      warmScene.add(new THREE.HemisphereLight(0xaac8ff, 0x222222, 0.5));
    }
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    tri.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
    tri.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
    tri.setAttribute('uv2', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
    tri.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1]), 3));

    // Ensure at least one default team set exists so paint/suit/helmet programs compile up front
    if (teamMats.size === 0) getTeamSet({ color: '#dc0000', color2: '#14161c', accent: '#ffffff' });
    const matsToCompile = new Set(globalMats.values());
    const firstTeam = teamMats.values().next().value;
    if (firstTeam) for (const m of Object.values(firstTeam)) matsToCompile.add(m);
    for (const m of matsToCompile) {
      const mesh = new THREE.Mesh(tri, m);
      mesh.frustumCulled = false;
      warmScene.add(mesh);
    }
    const cam = referenceCamera || new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    cam.position.set(0, 0, 3);
    cam.lookAt(0, 0, 0);
    targetRenderer.compile(warmScene, cam);
    tri.dispose();
  }

  function setBrake(v) {
    brakeUniform.value = Math.max(0, Math.min(1, Number(v) || 0));
  }

  function syncRainLight(lit) {
    const m = globalMats.get('light_rain');
    if (!m) return;
    m.emissiveIntensity = lit ? 2.4 : 0.0;
    m.color.set(lit ? '#420204' : '#220102');
  }

  function setRainLight(on, opts = {}) {
    rainLightOn = !!on;
    rainLightFlash = opts && opts.flash != null ? !!opts.flash : false;
    if (!rainLightOn) {
      rainLightClock = 0;
      syncRainLight(false);
    } else if (!rainLightFlash) {
      syncRainLight(true);
    }
  }

  function setWet(w) {
    const wet = Math.max(0, Math.min(1, Number(w) || 0));
    wetUniform.value = wet;
    // Subtly tighten sheen on non-shader-custom rubber/plastic materials
    // (tyre & tyre_band materials all read wetUniform directly in their shared shader programs)
    const rubber = globalMats.get('rubber');
    if (rubber) {
      rubber.roughness = 0.80 - wet * 0.26;
      rubber.clearcoat = wet * 0.44;
      rubber.sheen = 0.08 * (1 - wet * 0.9);
    }
    const plastic = globalMats.get('plastic');
    if (plastic) {
      plastic.roughness = 0.48 - wet * 0.28;
      plastic.clearcoat = 0.16 + wet * 0.74;
    }
    for (const m of globalAoMats.values()) {
      if (m.userData && m.userData.role === 'plastic') {
        m.roughness = 0.48 - wet * 0.28;
        m.clearcoat = 0.16 + wet * 0.74;
      }
    }
  }

  function setRain(r) {
    const rain = Math.max(0, Math.min(1, Number(r) || 0));
    rainUniform.value = rain;
    return rain;
  }

  const globalWearBuf = new Float32Array(4);
  const globalFlatBuf = new Float32Array(4);

  function setTyreWear(wear, flatSpot) {
    if (parseCornerValues(wear, globalWearBuf)) {
      const avgW = (globalWearBuf[0] + globalWearBuf[1] + globalWearBuf[2] + globalWearBuf[3]) * 0.25;
      if (Math.abs(globalWearUniform.value - avgW) > 1e-4) globalWearUniform.value = avgW;
    }
    if (parseCornerValues(flatSpot, globalFlatBuf)) {
      let maxF = globalFlatBuf[0];
      if (globalFlatBuf[1] > maxF) maxF = globalFlatBuf[1];
      if (globalFlatBuf[2] > maxF) maxF = globalFlatBuf[2];
      if (globalFlatBuf[3] > maxF) maxF = globalFlatBuf[3];
      if (Math.abs(globalFlatSpotUniform.value - maxF) > 1e-4) globalFlatSpotUniform.value = maxF;
    }
    for (const set of boundTyreSets) {
      set.setTyreWear(wear, flatSpot);
    }
  }

  function setCompound(code) {
    const c = String(code || 'S').toUpperCase();
    const key = COMPOUND_COLORS[c] ? c : 'S';
    currentCompound = key;
    globalCompoundColorUniform.value.set(COMPOUND_COLORS[key]);
    const bakedTyre = globalMats.get('tyre');
    if (key === 'W') {
      if (sharedMaps.tyreWet || treadUniform.value !== sharedMaps.flatNormal) {
        treadUniform.value = mapBank.ensureLookTex('tyreWet').tex || sharedMaps.flatNormal;
      }
      treadModeUniform.value = 2;
      if (bakedTyre) {
        const { tex, ready: texReady } = mapBank.ensureCarTex('carTyreWetNormal');
        if (tex && tex.userData && tex.userData._loaded) {
          bakedTyre.normalMap = tex;
          bakedTyre.normalScale.set(1.55, 1.55);
        } else if (tex) {
          texReady.then(() => {
            if (!disposed && currentCompound === 'W' && bakedTyre && !tex.userData._failed) {
              bakedTyre.normalMap = tex;
              bakedTyre.normalScale.set(1.55, 1.55);
            }
          });
        }
      }
    } else if (key === 'I') {
      if (sharedMaps.tyreInter || treadUniform.value !== sharedMaps.flatNormal) {
        treadUniform.value = mapBank.ensureLookTex('tyreInter').tex || sharedMaps.flatNormal;
      }
      treadModeUniform.value = 1;
      if (bakedTyre) {
        const { tex, ready: texReady } = mapBank.ensureCarTex('carTyreInterNormal');
        if (tex && tex.userData && tex.userData._loaded) {
          bakedTyre.normalMap = tex;
          bakedTyre.normalScale.set(1.45, 1.45);
        } else if (tex) {
          texReady.then(() => {
            if (!disposed && currentCompound === 'I' && bakedTyre && !tex.userData._failed) {
              bakedTyre.normalMap = tex;
              bakedTyre.normalScale.set(1.45, 1.45);
            }
          });
        }
      }
    } else {
      if (sharedMaps.tyreSlick || treadUniform.value !== sharedMaps.flatNormal) {
        treadUniform.value = mapBank.ensureLookTex('tyreSlick').tex || sharedMaps.flatNormal;
      }
      treadModeUniform.value = 0;
      if (bakedTyre) {
        bakedTyre.normalMap = sharedMaps.carTyreNormal;
        bakedTyre.normalScale.set(1.35, 1.35);
      }
    }
    for (const set of boundTyreSets) {
      set.setCompound(key);
    }
    return currentCompound;
  }

  function setDamage(ds) {
    let changed = false;
    for (const dmg of boundDamageSets) {
      if (packDamageState(ds, dmg)) changed = true;
    }
    return changed;
  }

  function setFinishAll(finishName) {
    const f = resolveFinish(finishName);
    for (const set of teamMats.values()) {
      setPaintFinish(set.paint, f);
      setPaintFinish(set.paint_b, f);
      setPaintFinish(set.paint_accent, f);
    }
    for (const set of boundPaintSets) {
      setPaintFinish(set.paint, f);
      setPaintFinish(set.paint_b, f);
      setPaintFinish(set.paint_accent, f);
    }
    return f;
  }

  function setTeamAll(team) {
    for (const set of teamMats.values()) {
      updatePaintTeam(set.paint, team);
      updatePaintTeam(set.paint_b, team, { isSecondary: true });
      updatePaintTeam(set.paint_accent, team, { isAccent: true });
    }
    for (const set of boundPaintSets) {
      updatePaintTeam(set.paint, team);
      updatePaintTeam(set.paint_b, team, { isSecondary: true });
      updatePaintTeam(set.paint_accent, team, { isAccent: true });
    }
  }

  function update(dt = 0, state = null) {
    const paused = !!(state && state.paused);
    const simSpeed = state && state.simSpeed != null ? Math.max(0, Math.min(16, Number(state.simSpeed) || 0)) : 1;
    const rawDt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    const d = paused ? 0 : Math.min(rawDt * simSpeed, 0.25);
    timeUniform.value += d;
    if (state) {
      if (state.brake != null) setBrake(state.brake);
      if (state.wet != null) setWet(state.wet);
      if (state.rain != null) setRain(state.rain);
      if (state.compound != null && state.compound !== currentCompound) setCompound(state.compound);
      if (state.tyreWear != null || state.tyreFlatSpot != null) setTyreWear(state.tyreWear, state.tyreFlatSpot);
      if (state.rainLight != null || state.flash != null) {
        setRainLight(!!(state.rainLight || state.flash), { flash: !!state.flash });
      }
    }
    const signedSpeed = state && state.signedSpeed != null
      ? Number(state.signedSpeed)
      : (state && state.speed != null ? Number(state.speed) : waterBeadState.vSmooth);
    stepCarWaterBeadsState(waterBeadState, {
      dt: rawDt,
      speed: simSpeed,
      paused,
      rain: rainUniform.value,
      signedSpeed: Number.isFinite(signedSpeed) ? signedSpeed : 0,
    });
    speedUniform.value = waterBeadState.absSpeed;
    waterMotionUniform.value.set(
      waterBeadState.gravPhase,
      waterBeadState.aeroPhase,
      waterBeadState.rollClock,
      waterBeadState.flowDir
    );
    if (rainLightOn && rainLightFlash && d > 0) {
      rainLightClock += d;
      syncRainLight(((rainLightClock * 4.0) % 1.0) < 0.5);
    }
  }

  function setEnvMap(envMap) {
    for (const m of ownedMaterials) {
      if ('envMap' in m) {
        m.envMap = envMap;
        m.needsUpdate = true;
      }
    }
  }

  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (mapBank.onSwap) mapBank.onSwap.delete(onMapSwap);
    for (const m of ownedMaterials) m.dispose();
    ownedMaterials.clear();
    boundTyreSets.clear();
    boundDamageSets.clear();
    boundPaintSets.clear();
    globalMats.clear();
    globalAoMats.clear();
    teamMats.clear();
    releaseSharedMapBank(mapBank);
  }

  return {
    apply,
    setBrake,
    setRainLight,
    setWet,
    setRain,
    setCompound,
    setTyreWear,
    setDamage,
    update,
    dispose,
    // Runtime governor & warmup controls (zero shader recompile)
    ready,
    setQuality,
    setFlake,
    setOrangePeel,
    precompile,
    setFinish: setFinishAll,
    setTeam: setTeamAll,
    setEnvMap,
    getMaterial: role => globalMats.get(role) || null,
    getStats: () => ({
      sharedGlobalMaterials: globalMats.size,
      teamMaterialSets: teamMats.size,
      boundTyreSets: boundTyreSets.size,
      totalMaterials: ownedMaterials.size,
      textures: mapBank.textures.length,
      sharedBankRefs: mapBank.refs,
    }),
  };
}
