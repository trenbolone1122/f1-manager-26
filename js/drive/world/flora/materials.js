// Procedural flora shaders & materials (foliage, bark, shadow depth, and dual-azimuth L2 impostor).
// Features:
//   - Two-sided backlit leaf translucency matched to natural broadcast olive-emerald grass greens
//   - Identical PBR bark lighting across L0, L1, and L2 impostors (albedo, normal, roughness, sun + sky/ground fill)
//   - Complementary Interleaved Gradient Noise (IGN) screen-space dither cross-fade via aInstFadeOut + aDitherSign
//   - Dual-azimuth smooth blended L2 impostor with depth-reconstructed cavity self-shadowing
//   - Organic multi-scale wind sway + twig flutter synchronized across foliage, bark, and shadow passes
//   - Full day, dusk, floodlit night, and rain wetness adaptation

export function createFloraUniforms(THREE) {
  return {
    uTime: { value: 0.0 },
    uWindStrength: { value: 0.25 },
    uWindDir: { value: new THREE.Vector2(0.82, 0.57).normalize() },
    uSunDir: { value: new THREE.Vector3(0.58, 0.65, 0.48).normalize() },
    uSunColor: { value: new THREE.Color(1.0, 0.95, 0.86) },
    uSunIntensity: { value: 2.8 },
    uSkyColor: { value: new THREE.Color(0.66, 0.81, 0.94) },
    uGroundColor: { value: new THREE.Color(0.24, 0.30, 0.16) },
    uHemiIntensity: { value: 0.92 },
    uHazeColor: { value: new THREE.Color(0.68, 0.78, 0.88) },
    uNightFactor: { value: 0.0 },
    uOvercast: { value: 0.0 },
    uStorm: { value: 0.0 },
    uAlphaToCov: { value: 1.0 },
    uCars: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, -1e6, 0, 0)) },
  };
}

// One sun and sky model for every tree level of detail. Mesh foliage, mesh bark and the far card
// all call this with the same inputs (albedo, normals, crown fractions), so a tree keeps its colour
// when it swaps level. Needs PI and the flora light uniforms declared before it.
const TREE_LIGHT_GLSL = /* glsl */ `
vec3 floraTreeLight(vec3 albedo, vec3 nDetail, vec3 nW, vec3 sunW, vec3 viewW,
                    float leafMask, float radFrac, float heightFrac) {
  float isLeaf = step(0.05, leafMask);
  float ndotl = dot(nW, sunW);
  float ndl = max(ndotl, 0.0);
  float ndlDetail = max(dot(nDetail, sunW), 0.0);
  float dayW = (1.0 - uNightFactor * 0.94) * (1.0 - uOvercast * 0.62);
  float shell = smoothstep(0.46, 0.98, leafMask);

  // Crown self-shadow from how deep inside the crown the leaf sits and whether it faces the sun
  float cavityOcc = smoothstep(0.16, 0.92, radFrac);
  float frontFacing = smoothstep(-0.20, 0.65, ndotl);
  float heightLit = mix(0.62, 1.00, smoothstep(0.06, 0.78, heightFrac));
  float selfShadow = mix(0.24, 0.80, cavityOcc * (0.32 + 0.68 * frontFacing)) * heightLit;
  // Bark beneath the canopy sits in partial shade
  selfShadow = mix(0.44 + 0.42 * frontFacing, selfShadow, isLeaf);

  float sunWrap = clamp((ndotl + 0.44) / 1.44, 0.0, 1.0);
  float wrapOnly = max(0.0, sunWrap - ndl);
  float sunLift = pow(ndl, 1.2) * shell * 0.16;
  vec3 direct = (albedo / PI) * uSunColor * uSunIntensity
              * (ndlDetail * selfShadow
                 + (wrapOnly * 0.14 + sunLift * selfShadow) * (0.42 + 0.58 * shell) * dayW * isLeaf);

  // Sky above, ground below, dimmer inside the crown
  float hemiMix = nW.y * 0.5 + 0.5;
  vec3 hemiLight = mix(uGroundColor, uSkyColor, hemiMix) * uHemiIntensity
                 * mix(0.84, mix(0.58, 0.88, cavityOcc), isLeaf);
  vec3 indirect = (albedo / PI) * hemiLight;

  // Backlit translucency on thin outer leaves only
  float sunPow = clamp(uSunIntensity / 2.8, 0.25, 1.45);
  float back = pow(clamp(dot(viewW, -sunW), 0.0, 1.0), 3.4);
  float sideTrans = clamp(0.32 - ndotl * 0.36, 0.0, 1.0);
  vec3 transCol = albedo * vec3(1.00, 1.15, 0.62);
  vec3 sss = transCol * uSunColor * sunPow * dayW * isLeaf
           * (back * (0.03 + 0.16 * shell * shell) + sideTrans * 0.035 * shell * shell);

  // Ground and sky bounce, then the floodlit night lift
  float under = clamp(-nW.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 bounceFill = mix(
    uGroundColor * under * 0.16 + uSkyColor * 0.06,
    uGroundColor * under * 0.14 + uSkyColor * 0.04 * shell,
    isLeaf
  );
  indirect += albedo * bounceFill * (1.0 - uNightFactor * 0.72);
  if (uNightFactor > 0.01) {
    float hLift = mix(0.28, 1.0, heightFrac);
    vec3 nightTint = mix(vec3(0.075, 0.085, 0.105), vec3(0.085, 0.105, 0.135), isLeaf);
    indirect += albedo * nightTint * uNightFactor * hLift;
  }

  return direct + indirect + sss;
}
`;

// Replaces the stock light sum on mesh trees with the shared model (no sky reflection, no gloss).
const TREE_LIGHT_MESH_APPLY = (leafMaskExpr, viewExpr) => /* glsl */ `#include <lights_fragment_end>
{
  vec3 _nW = normalize(vWorldNorm);
  vec3 _nDetail = inverseTransformDirection(normal, viewMatrix);
  reflectedLight.directDiffuse = floraTreeLight(
    diffuseColor.rgb, _nDetail, _nW, normalize(uSunDir), ${viewExpr}, ${leafMaskExpr}, vCrown.x, vCrown.y
  );
  reflectedLight.indirectDiffuse = vec3(0.0);
  reflectedLight.directSpecular = vec3(0.0);
  reflectedLight.indirectSpecular = vec3(0.0);
}
`;

// Per-instance attributes:
//   aInstFadeOut: 0.0 = fully opaque, 1.0 = fully faded out (matches popin-hook.js contract)
//   aDitherSign:  +1.0 (default / outgoing / far-clip fade), -1.0 (incoming complement during cross-fade)
const WIND_VERT_DECL = /* glsl */ `
attribute vec2 aFlex;
#ifdef USE_INSTANCING
attribute float aInstFadeOut;
attribute float aDitherSign;
#endif
uniform float uTime;
uniform float uWindStrength;
uniform vec2 uWindDir;
varying float vFadeOut;
varying float vDitherSign;
`;

const WIND_VERT_APPLY = /* glsl */ `
#include <begin_vertex>
vFadeOut = 0.0;
vDitherSign = 1.0;
vec3 _flOrigin = vec3(0.0);
#ifdef USE_INSTANCING
  vFadeOut = aInstFadeOut;
  vDitherSign = aDitherSign;
  _flOrigin = instanceMatrix[3].xyz;
#endif
{
  float _h = fract(sin(dot(_flOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.283185;
  float _fa = aFlex.x;
  float _fp = aFlex.y + _h;
  if (uWindStrength > 0.001 && _fa > 0.001) {
    float _gust = sin(uTime * 1.12 + dot(_flOrigin.xz, uWindDir) * 0.052 + _h * 0.5) * 0.55
                + sin(uTime * 2.08 + _fp) * 0.30 + 0.15;
    float _sway = uWindStrength * _fa * (0.26 + 0.30 * _gust);
    transformed.x += uWindDir.x * _sway;
    transformed.z += uWindDir.y * _sway;
    transformed.y -= abs(_sway) * 0.08;
    float _flut = sin(uTime * 5.6 + _fp * 2.1 + transformed.x * 1.6 + transformed.z * 1.3)
                * uWindStrength * _fa * _fa * 0.085;
    transformed.x += _flut * 0.7;
    transformed.y += _flut * 0.45;
    transformed.z -= _flut * 0.7;
  }
}
`;

// Mathematically complementary IGN dither:
//   outgoing (vDitherSign >= 0, vFadeOut = t): keeps _ign >= t
//   incoming (vDitherSign <  0, vFadeOut = 1 - t): keeps _ign < t
// Zero holes and zero double-coverage across any >=0.35 s LOD switch!
const DITHER_FRAG_SNIPPET = /* glsl */ `
if (vFadeOut > 0.001) {
  if (vFadeOut >= 0.999) discard;
  float _ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (vDitherSign >= 0.0) {
    if (_ign < vFadeOut) discard;
  } else {
    float _keep = 1.0 - vFadeOut;
    if (_ign >= _keep) discard;
  }
}
`;

/**
 * Patches a MeshStandardMaterial for our procedural foliage sprays:
 *   - Wind + flutter + complementary IGN dither LOD cross-fade
 *   - Backlit natural chlorophyll translucency + thin-leaf wrap light
 *   - Soft underside bounce + floodlit night lift + rain wetness sheen
 */
function createFoliageMaterial(THREE, uniforms, textures, { alphaToCoverage = true } = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: textures.foliageAlbedo,
    normalMap: textures.foliageNormal,
    normalScale: new THREE.Vector2(0.62, 0.62),
    vertexColors: true,
    side: THREE.DoubleSide,
    alphaTest: 0.42,
    alphaToCoverage: !!alphaToCoverage,
    roughness: 0.72,
    metalness: 0.0,
  });
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => (alphaToCoverage ? 'proc_fol_v5_a2c' : 'proc_fol_v5');

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${WIND_VERT_DECL}
attribute vec2 aCrown;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
varying float vCrownEdge;
varying vec2 vCrown;
`
      )
      .replace('#include <begin_vertex>', WIND_VERT_APPLY)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  vec4 _wp = vec4(transformed, 1.0);
  mat3 _nm = mat3(modelMatrix);
  #ifdef USE_INSTANCING
    _wp = instanceMatrix * _wp;
    _nm = mat3(modelMatrix) * mat3(instanceMatrix);
  #endif
  _wp = modelMatrix * _wp;
  vWorldPos = _wp.xyz;
  vWorldNorm = normalize(_nm * objectNormal);
  vCrownEdge = color.g;
  vCrown = aCrown;
}
`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uHemiIntensity;
uniform float uNightFactor;
uniform float uOvercast;
uniform float uStorm;
varying float vFadeOut;
varying float vDitherSign;
varying vec3 vWorldPos;
varying vec3 vWorldNorm;
varying float vCrownEdge;
varying vec2 vCrown;
${TREE_LIGHT_GLSL}`
      )
      .replace(
        '#include <alphatest_fragment>',
        `${DITHER_FRAG_SNIPPET}
#include <alphatest_fragment>`
      )
      // Keep the crown-sphere normal facing outward on both sides of DoubleSide branchlet cards
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
  normal *= faceDirection;
  nonPerturbedNormal = normal;
  #if defined( USE_NORMALMAP_TANGENTSPACE )
    tbn[2] = normal;
  #endif
#endif
`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
diffuseColor.rgb *= (1.0 - clamp(uStorm * 0.16, 0.0, 0.18));
`
      )
      .replace(
        '#include <lights_fragment_end>',
        TREE_LIGHT_MESH_APPLY('clamp(vCrownEdge, 0.25, 1.0)', 'normalize(cameraPosition - vWorldPos)')
      );
  };

  return mat;
}

/**
 * Alpha-tested depth material for L0/L1 foliage shadow casting (synchronized wind + dither!).
 */
function createFoliageDepthMaterial(THREE, uniforms, textures) {
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: textures.foliageAlbedo,
    alphaTest: 0.44,
    side: THREE.DoubleSide,
  });
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => 'proc_fol_depth_v4';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND_VERT_DECL}`)
      .replace('#include <begin_vertex>', WIND_VERT_APPLY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFadeOut;\nvarying float vDitherSign;`)
      .replace('#include <alphatest_fragment>', `${DITHER_FRAG_SNIPPET}\n#include <alphatest_fragment>`);
  };
  return mat;
}

/**
 * Procedural bark material (broadleaf or conifer) with synchronized trunk sway, dither LOD fade,
 * PBR albedo + normal + roughness, neutral lightness-only instance variation (never green-tinted!),
 * sky/ground bounce matched 1:1 with the impostor trunk, rain wetness, and floodlit night legibility.
 */
function createBarkMaterial(THREE, uniforms, albedoMap, normalMap, roughnessMap, keySuffix) {
  const mat = new THREE.MeshStandardMaterial({
    map: albedoMap,
    normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: roughnessMap || null,
    vertexColors: true,
    roughness: roughnessMap ? 1.0 : 0.90,
    metalness: 0.0,
  });
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => `proc_bark_${keySuffix}_v5`;

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${WIND_VERT_DECL}
attribute vec2 aCrown;
varying vec3 vWorldNorm;
varying vec2 vCrown;
varying float vBarkInstLuma;
`
      )
      .replace('#include <begin_vertex>', WIND_VERT_APPLY)
      // Extract only lightness from instanceColor so foliage hue tint never turns brown bark green
      .replace(
        '#include <color_vertex>',
        `#if defined( USE_COLOR_ALPHA )
  vColor = color;
#elif defined( USE_COLOR )
  vColor = color;
#endif
vBarkInstLuma = 1.0;
#ifdef USE_INSTANCING_COLOR
  vBarkInstLuma = clamp(dot(instanceColor, vec3(0.30, 0.59, 0.11)), 0.80, 1.18);
#endif
`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  mat3 _nm = mat3(modelMatrix);
  #ifdef USE_INSTANCING
    _nm = mat3(modelMatrix) * mat3(instanceMatrix);
  #endif
  vWorldNorm = normalize(_nm * objectNormal);
  vCrown = aCrown;
}
`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uHemiIntensity;
uniform float uNightFactor;
uniform float uOvercast;
uniform float uStorm;
varying float vFadeOut;
varying float vDitherSign;
varying vec3 vWorldNorm;
varying vec2 vCrown;
varying float vBarkInstLuma;
${TREE_LIGHT_GLSL}`
      )
      .replace(
        '#include <color_fragment>',
        `${DITHER_FRAG_SNIPPET}
#include <color_fragment>
diffuseColor.rgb *= vBarkInstLuma * (1.0 - clamp(uStorm * 0.24, 0.0, 0.25));
`
      )
      .replace(
        '#include <lights_fragment_end>',
        // Bark has no translucency, so the view direction is unused
        TREE_LIGHT_MESH_APPLY('0.0', 'vec3(0.0, 1.0, 0.0)')
      );
  };
  return mat;
}

function createBarkDepthMaterial(THREE, uniforms) {
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  mat.userData.uniforms = uniforms;
  mat.customProgramCacheKey = () => 'proc_bark_depth_v4';

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND_VERT_DECL}`)
      .replace('#include <begin_vertex>', WIND_VERT_APPLY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFadeOut;\nvarying float vDitherSign;`)
      .replace('#include <clipping_planes_fragment>', `${DITHER_FRAG_SNIPPET}\n#include <clipping_planes_fragment>`);
  };
  return mat;
}

/**
 * Builds the unit billboard quad geometry for a tree species' L2 baked impostor.
 * Centered horizontally around 0, spanning [minY, maxY] vertically so ground pivot matches L0/L1.
 */
export function buildImpostorQuadGeometry(THREE, meta) {
  const halfW = meta.halfW;
  const minY = meta.minY;
  const maxY = meta.maxY;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([
    -halfW, minY, 0,
     halfW, minY, 0,
     halfW, maxY, 0,
    -halfW, maxY, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.boundingBox = new THREE.Box3(
    new THREE.Vector3(-halfW, minY, -halfW),
    new THREE.Vector3(halfW, maxY, halfW)
  );
  geo.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, 0.5 * (minY + maxY), 0),
    Math.hypot(halfW, 0.5 * (maxY - minY))
  );
  return geo;
}

/**
 * Multi-angle dual-azimuth-blended L2 impostor ShaderMaterial with object-space normals rotated into
 * world space so every far tree lights identically to L0/L1 (sun diffuse, hemisphere fill, backlit
 * rim glow, neutral bark tint, dusk/night/rain, fog, and complementary IGN dither cross-fade).
 */
export function createImpostorMaterial(THREE, uniforms, bakeData, rowIndex, meta = null) {
  const { albedoTex, normalTex, depthTex, cols, rows, cellSize = 256, metaById = {} } = bakeData;
  let resolvedMeta = meta;
  if (!resolvedMeta) {
    for (const k of Object.keys(metaById)) {
      if (metaById[k] && metaById[k].row === rowIndex) {
        resolvedMeta = metaById[k];
        break;
      }
    }
  }
  const halfW = resolvedMeta ? resolvedMeta.halfW : 6.0;

  // NEVER pass RenderTarget textures or shared live uniforms through UniformsUtils.merge(),
  // because UniformsUtils clones textures (stripping isRenderTargetTexture) and severs live refs.
  const impUniforms = THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
  impUniforms.uAlbedoAtlas = { value: albedoTex };
  impUniforms.uNormalAtlas = { value: normalTex };
  impUniforms.uDepthAtlas = { value: depthTex || normalTex };
  impUniforms.uRow = { value: rowIndex };
  impUniforms.uCols = { value: cols };
  impUniforms.uRows = { value: rows };
  impUniforms.uCellSize = { value: cellSize };
  impUniforms.uHalfW = { value: halfW };
  impUniforms.uTime = uniforms.uTime;
  impUniforms.uWindStrength = uniforms.uWindStrength;
  impUniforms.uWindDir = uniforms.uWindDir;
  impUniforms.uSunDir = uniforms.uSunDir;
  impUniforms.uSunColor = uniforms.uSunColor;
  impUniforms.uSunIntensity = uniforms.uSunIntensity;
  impUniforms.uSkyColor = uniforms.uSkyColor;
  impUniforms.uGroundColor = uniforms.uGroundColor;
  impUniforms.uHemiIntensity = uniforms.uHemiIntensity;
  impUniforms.uNightFactor = uniforms.uNightFactor;
  impUniforms.uOvercast = uniforms.uOvercast;
  impUniforms.uStorm = uniforms.uStorm;

  const mat = new THREE.ShaderMaterial({
    fog: true,
    side: THREE.DoubleSide,
    uniforms: impUniforms,
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      #ifdef USE_INSTANCING
      attribute float aInstFadeOut;
      attribute float aDitherSign;
      #endif
      uniform float uRow;
      uniform float uCols;
      uniform float uRows;
      uniform float uCellSize;
      uniform float uTime;
      uniform float uWindStrength;
      uniform vec2 uWindDir;

      varying vec2 vAtlasUv0;
      varying vec2 vAtlasUv1;
      varying float vAzBlend;
      varying float vInstYaw;
      varying vec3 vInstTint;
      varying float vFadeOut;
      varying float vDitherSign;
      varying vec3 vWorldPos;
      varying vec3 vCamFwdXZ;
      varying float vScaleXZ;
      varying float vHeightFrac;

      void main() {
        vFadeOut = 0.0;
        vDitherSign = 1.0;
        vInstTint = vec3(1.0);
        mat4 mInst = mat4(1.0);
        #ifdef USE_INSTANCING
          mInst = instanceMatrix;
          vFadeOut = aInstFadeOut;
          vDitherSign = aDitherSign;
          #ifdef USE_INSTANCING_COLOR
            vInstTint = instanceColor;
          #endif
        #endif

        // Extract world origin, horizontal/vertical scale, and instance Y rotation from instanceMatrix
        vec3 colX = (modelMatrix * mInst * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        vec3 colY = (modelMatrix * mInst * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        vec3 origin = (modelMatrix * mInst * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float scaleXZ = length(colX.xz);
        float scaleY = length(colY);
        vScaleXZ = scaleXZ;
        float instYaw = atan(-colX.z, colX.x);
        vInstYaw = instYaw;

        // Cylindrical billboard facing camera horizontally (+ gentle upper tilt for helicopter cam)
        vec3 toCam = cameraPosition - origin;
        float horizDist = max(0.001, length(toCam.xz));
        vec3 fwdXZ = vec3(toCam.x / horizDist, 0.0, toCam.z / horizDist);
        vec3 rightXZ = vec3(fwdXZ.z, 0.0, -fwdXZ.x);
        vCamFwdXZ = fwdXZ;

        float elevAng = atan(max(0.0, toCam.y), horizDist);
        float tilt = clamp((elevAng - 0.35) * 0.52, 0.0, 0.52);
        vec3 upVec = normalize(vec3(0.0, cos(tilt), 0.0) + fwdXZ * sin(tilt));

        // Subtle wind lean at crown top
        float hFrac = clamp(uv.y, 0.0, 1.0);
        vHeightFrac = hFrac;
        float hHash = fract(sin(dot(origin.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.283185;
        float sway = uWindStrength * hFrac * hFrac * 0.42
                   * (0.5 + 0.5 * sin(uTime * 1.15 + dot(origin.xz, uWindDir) * 0.052 + hHash));

        vec3 worldP = origin
                    + rightXZ * (position.x * scaleXZ)
                    + upVec * (position.y * scaleY)
                    + vec3(uWindDir.x * sway, 0.0, uWindDir.y * sway);
        vWorldPos = worldP;

        // Transform horizontal camera vector into tree-local XZ (M_y(-instYaw) * fwdXZ)
        float cy = cos(-instYaw);
        float sy = sin(-instYaw);
        vec2 localCam = vec2(fwdXZ.x * cy + fwdXZ.z * sy, -fwdXZ.x * sy + fwdXZ.z * cy);
        float viewTheta = atan(localCam.x, localCam.y); // matches bake camera at (sin(theta), cos(theta))
        if (viewTheta < 0.0) viewTheta += 6.2831853;

        // Dual-azimuth smooth blend between the two nearest baked columns
        float azF = (viewTheta / 6.2831853) * uCols;
        float c0 = mod(floor(azF), uCols);
        float c1 = mod(c0 + 1.0, uCols);
        vAzBlend = smoothstep(0.12, 0.88, fract(azF));

        // Exact half-texel inset prevents atlas bleed without shrinking the silhouette
        float pad = 0.5 / max(64.0, uCellSize);
        vec2 cellUv = mix(vec2(pad), vec2(1.0 - pad), uv);
        vAtlasUv0 = vec2((c0 + cellUv.x) / uCols, (uRow + cellUv.y) / uRows);
        vAtlasUv1 = vec2((c1 + cellUv.x) / uCols, (uRow + cellUv.y) / uRows);

        vec4 mvPosition = viewMatrix * vec4(worldP, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>

      uniform sampler2D uAlbedoAtlas;
      uniform sampler2D uNormalAtlas;
      uniform sampler2D uDepthAtlas;
      uniform float uHalfW;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunIntensity;
      uniform vec3 uSkyColor;
      uniform vec3 uGroundColor;
      uniform float uHemiIntensity;
      uniform float uNightFactor;
      uniform float uOvercast;
      uniform float uStorm;

      varying vec2 vAtlasUv0;
      varying vec2 vAtlasUv1;
      varying float vAzBlend;
      varying float vInstYaw;
      varying vec3 vInstTint;
      varying float vFadeOut;
      varying float vDitherSign;
      varying vec3 vWorldPos;
      varying vec3 vCamFwdXZ;
      varying float vScaleXZ;
      varying float vHeightFrac;
      ${TREE_LIGHT_GLSL}
      void main() {
        // Every atlas read comes before any discard: once a neighbouring pixel is discarded (cross-fade dither,
        // silhouette) the screen-space derivatives of a later read are undefined, and some drivers then pick a
        // far too coarse mip, which fills the whole card with the blurred average of its cell.
        vec4 alb0 = texture2D(uAlbedoAtlas, vAtlasUv0);
        vec4 alb1 = texture2D(uAlbedoAtlas, vAtlasUv1);
        vec4 nrm0 = texture2D(uNormalAtlas, vAtlasUv0);
        vec4 nrm1 = texture2D(uNormalAtlas, vAtlasUv1);
        vec4 dep0 = texture2D(uDepthAtlas, vAtlasUv0);
        vec4 dep1 = texture2D(uDepthAtlas, vAtlasUv1);

        ${DITHER_FRAG_SNIPPET}

        float alpha = mix(alb0.a, alb1.a, vAzBlend);
        if (alpha < 0.42) discard;

        // Alpha-weighted dual-azimuth blend prevents empty texels from muddying silhouettes
        float w0 = (1.0 - vAzBlend) * max(alb0.a, 0.001);
        float w1 = vAzBlend * max(alb1.a, 0.001);
        float invW = 1.0 / (w0 + w1);
        w0 *= invW;
        w1 *= invW;

        vec3 albEnc = alb0.rgb * w0 + alb1.rgb * w1;
        vec4 normSample = nrm0 * w0 + nrm1 * w1;
        vec4 depthSample = dep0 * w0 + dep1 * w1;

        // Reconstruct 3D world position on the baked tree hull using stored camera-axis depth
        float depthOff = (0.5 - depthSample.r) * (2.0 * uHalfW * vScaleXZ);
        vec3 surfWorldPos = vWorldPos + vCamFwdXZ * depthOff;

        // Decode sRGB baked albedo; keep bark neutrally tinted by lightness only (matching L0/L1 barkMat!)
        float leafMask = normSample.a;
        float isLeaf = step(0.05, leafMask);
        float barkLuma = clamp(dot(vInstTint, vec3(0.30, 0.59, 0.11)), 0.80, 1.18);
        vec3 effTint = mix(vec3(barkLuma), vInstTint, isLeaf);
        vec3 albedo = pow(max(albEnc, vec3(0.0)), vec3(2.2)) * effTint;
        albedo *= (1.0 - clamp(uStorm * mix(0.24, 0.16, isLeaf), 0.0, 0.25));

        // Rotate baked object-space normal by tree instance yaw into world space
        vec3 nObj = normalize(normSample.rgb * 2.0 - 1.0);
        float cy = cos(vInstYaw);
        float sy = sin(vInstYaw);
        vec3 nW = normalize(vec3(nObj.x * cy + nObj.z * sy, nObj.y, -nObj.x * sy + nObj.z * cy));

        vec3 sunW = normalize(uSunDir);
        vec3 viewW = normalize(cameraPosition - surfWorldPos);

        // Same light model as the mesh levels
        vec3 lit = floraTreeLight(albedo, nW, nW, sunW, viewW, leafMask, depthSample.g, vHeightFrac);
        gl_FragColor = vec4(lit, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  mat.userData.uniforms = uniforms;
  return mat;
}

/**
 * Creates the complete shared material pack for the procedural flora family.
 */
export function createProceduralFloraMaterials(THREE, uniforms, textures, { alphaToCoverage = true } = {}) {
  const foliageMat = createFoliageMaterial(THREE, uniforms, textures, { alphaToCoverage });
  const foliageDepthMat = createFoliageDepthMaterial(THREE, uniforms, textures);
  const barkBroadleafMat = createBarkMaterial(
    THREE, uniforms,
    textures.barkBroadleafAlbedo, textures.barkBroadleafNormal, textures.barkBroadleafRoughness,
    'broad'
  );
  const barkConiferMat = createBarkMaterial(
    THREE, uniforms,
    textures.barkConiferAlbedo, textures.barkConiferNormal, textures.barkConiferRoughness,
    'conif'
  );
  const barkDepthMat = createBarkDepthMaterial(THREE, uniforms);

  return {
    foliageMat,
    foliageDepthMat,
    barkBroadleafMat,
    barkConiferMat,
    barkDepthMat,
    barkFor(kind) {
      return kind === 'conifer' ? barkConiferMat : barkBroadleafMat;
    },
    dispose() {
      foliageMat.dispose();
      foliageDepthMat.dispose();
      barkBroadleafMat.dispose();
      barkConiferMat.dispose();
      barkDepthMat.dispose();
    },
  };
}
