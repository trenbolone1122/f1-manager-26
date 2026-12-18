// Preloads and caches the Blender-modelled pit garage GLB assets (LOD0, LOD1, pit_end_bay)
// and their single shared 2048px baked PBR + Cycles AO texture atlas (KTX2 with PNG fallback).
// Keeps exact PIT_GEO footprint, local frame (+X lane, +Y up, +Z into building, front wall z = 0),
// and instanced/single-bay team-colour hooks (COLOR_0.r = teamPrimary, COLOR_0.g = teamSecondary,
// COLOR_0.b = baked vertex AO).
import * as THREE from 'three';
import { loadGLB, loadTextureAsync } from '../../perf/loaders.js';

const LOD0_URL = new URL('../../../../assets/models/parts/pit_garage_bay.glb', import.meta.url).href;
const LOD1_URL = new URL('../../../../assets/models/parts/pit_garage_bay_lod1.glb', import.meta.url).href;
const END_URL  = new URL('../../../../assets/models/parts/pit_end_bay.glb', import.meta.url).href;

const TEX_ALBEDO_URL   = new URL('../../../../assets/textures/pitgarage/garage_albedo.png', import.meta.url).href;
const TEX_NORMAL_URL   = new URL('../../../../assets/textures/pitgarage/garage_normal.png', import.meta.url).href;
const TEX_ORM_URL      = new URL('../../../../assets/textures/pitgarage/garage_orm.png', import.meta.url).href;
const TEX_EMISSIVE_URL = new URL('../../../../assets/textures/pitgarage/garage_emissive.png', import.meta.url).href;

let _cache = null;
let _promise = null;

function triCount(geo) {
  if (!geo) return 0;
  if (geo.index) return (geo.index.count / 3) | 0;
  const pos = geo.getAttribute('position');
  return pos ? ((pos.count / 3) | 0) : 0;
}

// Surgical load-time geometry cleanup preserving exact baked UVs & COLOR_0 masks:
//  1) Separate huge coplanar wall_seam_dark interior side-wall backing triangles at |x| ~= 8.16 (+25 mm outward,
//     preserving recessed dark shadow gaps behind the 3-tier modular garage wall panels with zero shared vertices).
//  2) Proportionally inset bay X by 15 mm per side (instead of flat clamping) so adjacent bays never share coplanar
//     side walls and internal trim planes at ±8.495 never collapse onto ±8.492.
//  3) Lift ground-hugging concrete apron (+24 mm -> 0.064) and drain grate bars (+36 mm -> 0.078) separately so
//     both clear track:ground & track:paint without collapsing onto each other.
//  4) Cull buried downward floor-mat bottom caps (ny < -0.99, y in 0.115..0.135) and gently stratify stacked
//     car-bay floor mat layers (>= 13 mm apart) while keeping epoxy floor at 0.120.
//  5) Cull buried emissive back-faces that point directly into solid soffits/walls and nudge visible emissive faces
//     16 mm along their geometric normal so LED strips & screens clear GarageMain cleanly.
// Apron props that stood in front of the garage doors, in metres of the bay: |x| range in the model and how far each moves
// (negative: towards the middle of the bay). js/drive/world/kit/colliders.js and pitcomplex.js use the same places.
export const APRON_PROP_Z = [-0.80, -0.18];
export const APRON_PROP_Y = [0.03, 1.30];
export const APRON_PROP_MOVES = [
  { name: 'jack', from: [2.70, 3.82], dx: -0.88 },
  { name: 'wheelGun', from: [5.20, 5.95], dx: 0.80 },
];

export function sanitizePitGarageGeometry(geo, { isEnd = false, isEmissive = false } = {}) {
  if (!geo) return geo;
  const pos = geo.getAttribute('position');
  if (!pos) return geo;
  const nor = geo.getAttribute('normal');
  const hw = isEnd ? 5.0 : 8.5;
  // Raw pit_garage_bay.glb & _lod1.glb span X = [-8.5201, +8.5201]; normalize by raw half-width so bays inset cleanly to ±(hw - 0.025).
  const rawHw = isEnd ? 5.0 : 8.5201;
  const xScale = (hw - 0.025) / rawHw;

  // Triangle-level pass: detect unshared interior wall-seam backing quads + buried downward/emissive back faces
  const idx = geo.index;
  const triTotal = idx ? ((idx.count / 3) | 0) : ((pos.count / 3) | 0);
  const backingVertShiftX = new Float32Array(pos.count);
  const backingVertShiftZ = new Float32Array(pos.count);
  const keepTris = [];
  let culled = 0;

  for (let t = 0; t < triTotal; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0);
    const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1);
    const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2);
    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const cl = Math.hypot(cx, cy, cz);
    const nx = cl > 1e-8 ? cx / cl : 0;
    const ny = cl > 1e-8 ? cy / cl : 0;
    const nz = cl > 1e-8 ? cz / cl : 0;
    const yAvg = (y0 + y1 + y2) / 3;
    const zAvg = (z0 + z1 + z2) / 3;

    if (!isEmissive) {
      // Cull buried downward-facing bottom faces of floor mats/trims resting on the solid concrete floor (y ~= 0.12)
      if (ny < -0.98 && yAvg >= 0.114 && yAvg <= 0.136 && zAvg > -0.2 && zAvg < 7.45) {
        culled++;
        continue;
      }
      // Interior garage side-wall dark shadow-gap backing (|x| ~= 8.16, inward normal, full-wall span)
      if (!isEnd && Math.abs(nx) > 0.96) {
        const ax0 = Math.abs(x0), ax1 = Math.abs(x1), ax2 = Math.abs(x2);
        if (ax0 > 8.14 && ax0 < 8.18 && ax1 > 8.14 && ax1 < 8.18 && ax2 > 8.14 && ax2 < 8.18) {
          const sx = x0 > 0 ? 1 : -1;
          if (nx * sx < -0.95) {
            const ySpan = Math.max(y0, y1, y2) - Math.min(y0, y1, y2);
            const zSpan = Math.max(z0, z1, z2) - Math.min(z0, z1, z2);
            if (ySpan > 2.5 || zSpan > 3.0) {
              const shift = sx * 0.025;
              backingVertShiftX[i0] = shift;
              backingVertShiftX[i1] = shift;
              backingVertShiftX[i2] = shift;
            }
          }
        }
      }
      // Interior garage rear-wall full-span backing quad (z ~= 7.39, facing -Z behind modular rear wall panels at 7.37..7.387)
      if (!isEnd && nz < -0.96 && z0 > 7.38 && z0 < 7.41 && z1 > 7.38 && z1 < 7.41 && z2 > 7.38 && z2 < 7.41) {
        const xSpan = Math.max(x0, x1, x2) - Math.min(x0, x1, x2);
        const ySpan = Math.max(y0, y1, y2) - Math.min(y0, y1, y2);
        if (xSpan > 10.0 && ySpan > 2.5) {
          backingVertShiftZ[i0] = 0.025;
          backingVertShiftZ[i1] = 0.025;
          backingVertShiftZ[i2] = 0.025;
        }
      }
    } else {
      // Cull invisible emissive strip back-faces buried against ceiling/balcony/roof soffits, rear/front walls, or LED U-channels
      const backIntoSoffit = ny > 0.96 && (
        (yAvg >= 9.56 && yAvg <= 9.64) ||
        (yAvg >= 5.62 && yAvg <= 5.74) ||
        (yAvg >= 4.14 && yAvg <= 4.24) ||
        (yAvg >= 3.66 && yAvg <= 3.74) ||
        (yAvg >= 3.31 && yAvg <= 3.43)
      );
      const backIntoRearWall = nz > 0.96 && zAvg >= 7.28 && zAvg <= 7.46;
      const backIntoFrontWall = nz > 0.96 && zAvg >= -0.06 && zAvg <= 0.06;
      const buriedFrontBeamEdge = Math.abs(nz) > 0.96 && yAvg >= 3.60 && yAvg <= 3.85 && zAvg >= 0.52 && zAvg <= 0.78;
      const buriedTubeSide = Math.abs(nx) > 0.96 && yAvg >= 3.30 && yAvg <= 3.44 && zAvg >= 1.30 && zAvg <= 5.86;
      if (backIntoSoffit || backIntoRearWall || backIntoFrontWall || buriedFrontBeamEdge || buriedTubeSide) {
        culled++;
        continue;
      }
    }
    keepTris.push(i0, i1, i2);
  }

  if (culled > 0 && idx) {
    const Arr = idx.array.constructor;
    geo.setIndex(new THREE.BufferAttribute(new Arr(keepTris), 1));
  }

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) + backingVertShiftX[i];
    let y = pos.getY(i);
    let z = pos.getZ(i) + backingVertShiftZ[i];

    // The quick-lift jack and the wheel-gun stand on the apron stand clear of the two doors (x = +-4.3): a car drives
    // out of its door and is rolled back in through a strip 1.4 m either side of it (js/pitmotion.js GARAGE_CLEAR).
    // Whole props move, nothing is stretched: no triangle of the model straddles these boxes (tests/garage-motion.mjs).
    if (!isEnd && z > APRON_PROP_Z[0] && z < APRON_PROP_Z[1] && y >= APRON_PROP_Y[0] && y <= APRON_PROP_Y[1]) {
      const ax = Math.abs(x);
      for (const pr of APRON_PROP_MOVES) if (ax >= pr.from[0] && ax <= pr.from[1]) { x += (x < 0 ? -pr.dx : pr.dx); break; }
    }

    // Proportional X seam inset (zero plane-collapse on ±8.495 vs ±8.50)
    x *= xScale;

    if (!isEmissive) {
      // Lift exterior concrete apron & drain grate bars separately (clears track:ground & track:paint without self-overlap)
      if (z < 1.5 && y >= 0.004 && y <= 0.048) {
        y += (y <= 0.0405) ? 0.024 : 0.036;
      } else if (!isEnd && z > 0.35 && z < 7.25 && y > 0.1205 && y < 0.136) {
        // Stratify stacked garage car-bay floor mat layers (keeping MAT_Y = 0.161 aligned with js/pitfloor.js!)
        if (y <= 0.1245) y = 0.133;
        else if (y <= 0.1275) y = 0.147;
        else if (y <= 0.1325) y = 0.161;
        else y = 0.175;
      }
    } else if (nor) {
      const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
      const nl = Math.hypot(nx, ny, nz);
      if (nl > 1e-4) {
        const s = 0.018 / nl;
        x += nx * s;
        y += ny * s;
        z += nz * s;
      }
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function extractMainAndEmissive(gltf, { isEnd = false } = {}) {
  let mainGeo = null;
  let emGeo = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.geometry) return;
    const name = String(obj.name || '');
    const matName = String((obj.material && obj.material.name) || '');
    const isEm = /emissive/i.test(name) || /emissive/i.test(matName);
    const geo = obj.geometry;
    // Bake any non-identity local node matrix once (usually identity from Blender export_apply)
    if (!obj.matrixWorld.equals(new THREE.Matrix4())) {
      geo.applyMatrix4(obj.matrixWorld);
    }
    sanitizePitGarageGeometry(geo, { isEnd, isEmissive: isEm });
    if (isEm) emGeo = geo;
    else mainGeo = geo;
  });
  return {
    main: mainGeo ? { geometry: mainGeo, tris: triCount(mainGeo) } : null,
    emissive: emGeo ? { geometry: emGeo, tris: triCount(emGeo) } : null,
  };
}

/**
 * Loads and caches the pit garage GLBs (LOD0, LOD1, end bay) and their single 2048px PBR atlas.
 * Safe to call multiple times concurrently; returns null on failure so procedural fallback works.
 */
export function preloadPitGarageGlb(renderer = null) {
  if (_cache) return Promise.resolve(_cache);
  if (_promise) return _promise;

  const texCommon = {
    renderer,
    flipY: false,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    generateMipmaps: true,
    anisotropy: 4,
  };

  _promise = Promise.all([
    loadGLB(LOD0_URL, { renderer, label: 'pit_garage_bay.glb' }),
    loadGLB(LOD1_URL, { renderer, label: 'pit_garage_bay_lod1.glb' }),
    loadGLB(END_URL,  { renderer, label: 'pit_end_bay.glb' }),
    loadTextureAsync(TEX_ALBEDO_URL,   { ...texCommon, srgb: true }),
    loadTextureAsync(TEX_NORMAL_URL,   { ...texCommon, srgb: false }),
    loadTextureAsync(TEX_ORM_URL,      { ...texCommon, srgb: false }),
    loadTextureAsync(TEX_EMISSIVE_URL, { ...texCommon, srgb: true }),
  ]).then(([g0, g1, gEnd, albedo, normal, orm, emissive]) => {
    albedo.channel = 0;
    normal.channel = 0;
    orm.channel = 0;
    emissive.channel = 0;

    const lod0 = extractMainAndEmissive(g0, { isEnd: false });
    const lod1 = extractMainAndEmissive(g1, { isEnd: false });
    const endBay = extractMainAndEmissive(gEnd, { isEnd: true });
    if (!lod0.main || !lod1.main) {
      throw new Error('pit_garage_bay GLB missing Main mesh');
    }
    _cache = {
      lod0,
      lod1,
      endBay,
      textures: { albedo, normal, orm, emissive },
      tris: {
        lod0Main: lod0.main.tris,
        lod0Emissive: lod0.emissive ? lod0.emissive.tris : 0,
        lod0Total: lod0.main.tris + (lod0.emissive ? lod0.emissive.tris : 0),
        lod1Main: lod1.main.tris,
        lod1Emissive: lod1.emissive ? lod1.emissive.tris : 0,
        lod1Total: lod1.main.tris + (lod1.emissive ? lod1.emissive.tris : 0),
        endBayTotal: (endBay.main ? endBay.main.tris : 0) + (endBay.emissive ? endBay.emissive.tris : 0),
      },
    };
    return _cache;
  }).catch((err) => {
    _promise = null;
    console.warn('[pitgarage] GLB preload failed, falling back to procedural boxes:', err && err.message ? err.message : err);
    return null;
  });

  return _promise;
}

/** Synchronous accessor once preloadPitGarageGlb() has resolved. */
export function getPitGarageGlb() {
  return _cache;
}

function srgbTripletToLinVec3(rgb, fallback = [0.5, 0.5, 0.5]) {
  const src = Array.isArray(rgb) && rgb.length >= 3 ? rgb : fallback;
  const c = new THREE.Color().setRGB(src[0], src[1], src[2], THREE.SRGBColorSpace);
  return new THREE.Vector3(c.r, c.g, c.b);
}

/**
 * Creates the 2 shared PBR materials (GarageMain + GarageEmissive) driven by the single 2048px atlas.
 *  - instanced=true : reads per-instance linear team colors from aInstA / aInstB (trackside runtime)
 *  - instanced=false: reads linear team colors from uDefTintA / uDefTintB (Livery Garage stage)
 *  - skin           : optional regional pit-building skin from pit-skins.js (exterior cladding,
 *                     signage band, divider fins, balcony & roof fascia; preserves team colors & interior)
 */
export function createGarageMaterials({
  instanced = true,
  night = false,
  dusk = false,
  wet = 0,
  aniso = 4,
  skin = null,
} = {}) {
  const pack = _cache;
  if (!pack) return null;

  const { albedo, normal, orm, emissive } = pack.textures;
  const setAnisoVal = (a) => {
    const v = Math.max(1, a | 0);
    if (albedo)   albedo.anisotropy = v;
    if (normal)   normal.anisotropy = v;
    if (orm)      orm.anisotropy = v;
    if (emissive) emissive.anisotropy = v;
  };
  setAnisoVal(aniso);

  const hasSkin = !!(skin && skin.skinStrength > 0.01);
  const uniforms = {
    uDefTintA:        { value: new THREE.Vector4(0.65, 0.03, 0.04, 0.25) },
    uDefTintB:        { value: new THREE.Vector4(0.90, 0.78, 0.05, 0.0) },
    uGarWet:          { value: wet ? 1.0 : 0.0 },
    uSkinStrength:    { value: hasSkin ? skin.skinStrength : 0.0 },
    uSkinMatteFascia: { value: hasSkin ? (skin.matteFascia || 0.0) : 0.0 },
    uSkinClad:        { value: srgbTripletToLinVec3(skin && skin.cladding, [0.58, 0.60, 0.62]) },
    uSkinBand:        { value: srgbTripletToLinVec3(skin && skin.band,     [0.12, 0.14, 0.17]) },
    uSkinTrim:        { value: srgbTripletToLinVec3(skin && skin.trim,     [0.68, 0.70, 0.74]) },
    uSkinFascia:      { value: srgbTripletToLinVec3(skin && skin.fascia,   [0.15, 0.17, 0.20]) },
    uSkinRoof:        { value: srgbTripletToLinVec3(skin && skin.roof,     [0.60, 0.62, 0.65]) },
  };

  const mainMat = new THREE.MeshStandardMaterial({
    name: instanced ? 'GarageMainInst' : 'GarageMainSingle',
    color: 0xffffff,
    map: albedo,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: orm,
    metalnessMap: orm,
    aoMap: orm,
    aoMapIntensity: 0.92,
    roughness: 1.0,
    metalness: 1.0,
    vertexColors: false,
  });

  mainMat.customProgramCacheKey = () => (instanced ? 'pit-garage-main-inst-v2' : 'pit-garage-main-single-v2');
  mainMat.onBeforeCompile = (sh) => {
    sh.uniforms.uDefTintA        = uniforms.uDefTintA;
    sh.uniforms.uDefTintB        = uniforms.uDefTintB;
    sh.uniforms.uGarWet          = uniforms.uGarWet;
    sh.uniforms.uSkinStrength    = uniforms.uSkinStrength;
    sh.uniforms.uSkinMatteFascia = uniforms.uSkinMatteFascia;
    sh.uniforms.uSkinClad        = uniforms.uSkinClad;
    sh.uniforms.uSkinBand        = uniforms.uSkinBand;
    sh.uniforms.uSkinTrim        = uniforms.uSkinTrim;
    sh.uniforms.uSkinFascia      = uniforms.uSkinFascia;
    sh.uniforms.uSkinRoof        = uniforms.uSkinRoof;

    const instDecl = instanced
      ? 'attribute vec4 aInstA;\nattribute vec4 aInstB;'
      : 'uniform vec4 uDefTintA;\nuniform vec4 uDefTintB;';
    const instAssign = instanced
      ? 'vGarInstA = aInstA;\nvGarInstB = aInstB;'
      : 'vGarInstA = uDefTintA;\nvGarInstB = uDefTintB;';

    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        attribute vec4 color;
        ${instDecl}
        varying vec4 vGarMask;
        varying vec4 vGarInstA;
        varying vec4 vGarInstB;
        varying float vGarNy;
        varying vec3 vGarLPos;
      `)
      .replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        vGarMask = color;
        vGarNy = normal.y;
        vGarLPos = position;
        ${instAssign}
      `);

    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uGarWet;
        uniform float uSkinStrength;
        uniform float uSkinMatteFascia;
        uniform vec3 uSkinClad;
        uniform vec3 uSkinBand;
        uniform vec3 uSkinTrim;
        uniform vec3 uSkinFascia;
        uniform vec3 uSkinRoof;
        varying vec4 vGarMask;
        varying vec4 vGarInstA;
        varying vec4 vGarInstB;
        varying float vGarNy;
        varying vec3 vGarLPos;
      `)
      .replace('#include <map_fragment>', /* glsl */ `
        #include <map_fragment>
        vec3 garTeam = vec3(1.0);
        garTeam = mix(garTeam, vGarInstA.rgb, clamp(vGarMask.r, 0.0, 1.0));
        garTeam = mix(garTeam, vGarInstB.rgb, clamp(vGarMask.g, 0.0, 1.0));
        float garVao = mix(0.70, 1.0, clamp(vGarMask.b, 0.0, 1.0));
        diffuseColor.rgb *= garTeam * garVao;
        if (uGarWet > 0.01) {
          float wFloor = uGarWet * smoothstep(0.65, 0.95, clamp(vGarNy, 0.0, 1.0));
          diffuseColor.rgb *= mix(1.0, 0.84, wFloor);
        }
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        if (uGarWet > 0.01) {
          float wFloor = uGarWet * smoothstep(0.65, 0.95, clamp(vGarNy, 0.0, 1.0));
          roughnessFactor = mix(roughnessFactor, max(0.10, roughnessFactor * 0.42), wFloor);
        }
      `)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        #include <metalnessmap_fragment>
        if (uSkinStrength > 0.01) {
          float notTeam = 1.0 - clamp(vGarMask.r + vGarMask.g, 0.0, 1.0);
          float maxC = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
          float minC = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
          float chroma = (maxC - minC) / max(maxC, 0.08);
          float isNeutral = 1.0 - smoothstep(0.26, 0.44, chroma);
          float skinMask = uSkinStrength * notTeam * isNeutral;
          if (skinMask > 0.005) {
            float gLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            float isConcrete = smoothstep(0.58, 0.74, roughnessFactor) * (1.0 - smoothstep(0.08, 0.24, metalnessFactor));

            // 1. Lower exterior concrete piers & end-bay front precast wall (interior z > 0.65 untouched)
            float pierZone = smoothstep(0.32, 0.44, vGarLPos.y)
                           * (1.0 - smoothstep(4.14, 4.22, vGarLPos.y))
                           * (1.0 - smoothstep(0.56, 0.70, vGarLPos.z))
                           * isConcrete;
            if (pierZone > 0.005) {
              float cladDetail = clamp(gLum / 0.56, 0.38, 1.38);
              diffuseColor.rgb = mix(diffuseColor.rgb, uSkinClad * cladDetail, skinMask * pierZone);
            }

            // 2. Mezzanine signage band (y = 4.20..5.66) + vertical bay divider fins (y = 4.20..9.56)
            float bandZone = smoothstep(4.16, 4.24, vGarLPos.y)
                           * (1.0 - smoothstep(5.63, 5.70, vGarLPos.y))
                           * (1.0 - smoothstep(0.46, 0.68, vGarLPos.z));
            if (bandZone > 0.005) {
              float isFin = smoothstep(0.28, 0.44, gLum);
              float bandDetail = clamp(gLum / 0.135, 0.52, 1.55);
              float finDetail  = clamp(gLum / 0.65, 0.48, 1.32);
              vec3 bandCol = mix(uSkinBand * bandDetail, uSkinTrim * finDetail, isFin);
              diffuseColor.rgb = mix(diffuseColor.rgb, bandCol, skinMask * bandZone);
            }

            float upperFinZone = smoothstep(5.92, 6.04, vGarLPos.y)
                               * (1.0 - smoothstep(9.50, 9.60, vGarLPos.y))
                               * smoothstep(-0.42, -0.33, vGarLPos.z)
                               * (1.0 - smoothstep(0.10, 0.26, vGarLPos.z))
                               * smoothstep(0.65, 0.82, metalnessFactor);
            if (upperFinZone > 0.005) {
              float finDetail = clamp(gLum / 0.65, 0.48, 1.32);
              diffuseColor.rgb = mix(diffuseColor.rgb, uSkinTrim * finDetail, skinMask * upperFinZone);
            }

            // 3. Balcony fascia nose & slab (y = 5.64..5.95, z < 0.12)
            float balcZone = smoothstep(5.63, 5.69, vGarLPos.y)
                           * (1.0 - smoothstep(5.91, 5.98, vGarLPos.y))
                           * (1.0 - smoothstep(0.06, 0.22, vGarLPos.z));
            if (balcZone > 0.005) {
              float isSoffit = smoothstep(-0.35, -0.75, vGarNy);
              float balcDetail = clamp(gLum / mix(0.135, 0.24, isConcrete), 0.48, 1.48);
              vec3 balcCol = uSkinFascia * balcDetail * mix(1.0, 0.56, isSoffit);
              float wBalc = skinMask * balcZone * 0.94;
              diffuseColor.rgb = mix(diffuseColor.rgb, balcCol, wBalc);
              roughnessFactor = mix(roughnessFactor, mix(roughnessFactor, 0.48, uSkinMatteFascia), wBalc);
              metalnessFactor = mix(metalnessFactor, mix(metalnessFactor, 0.14, uSkinMatteFascia), wBalc);
            }

            // 4. Roof fascia nose, roof slab & rear parapet (y >= 9.52; keeps handrails, wood deck & HVAC untouched)
            float roofZone = smoothstep(9.50, 9.58, vGarLPos.y);
            if (roofZone > 0.005) {
              float isRail = (1.0 - smoothstep(-2.38, -2.26, vGarLPos.z)) * smoothstep(10.20, 10.28, vGarLPos.y);
              float isHvac = smoothstep(6.2, 6.5, vGarLPos.z) * (1.0 - smoothstep(9.4, 9.8, vGarLPos.z)) * smoothstep(10.20, 10.28, vGarLPos.y);
              float roofMask = roofZone * (1.0 - isRail) * (1.0 - isHvac);
              if (roofMask > 0.005) {
                float isSoffit   = smoothstep(-0.35, -0.75, vGarNy);
                float isRoofNose = (1.0 - smoothstep(-2.40, -2.08, vGarLPos.z)) * (1.0 - smoothstep(10.18, 10.26, vGarLPos.y)) * (1.0 - isSoffit);
                float isParapet  = smoothstep(14.8, 15.1, vGarLPos.z) * smoothstep(10.12, 10.24, vGarLPos.y);
                float noseDet    = clamp(gLum / 0.135, 0.50, 1.50);
                float slabDet    = clamp(gLum / 0.68,  0.45, 1.32);
                float parDet     = clamp(gLum / 0.38,  0.45, 1.38);
                vec3 roofCol = uSkinRoof * slabDet;
                roofCol = mix(roofCol, uSkinFascia * noseDet, isRoofNose);
                roofCol = mix(roofCol, uSkinClad * parDet, isParapet);
                roofCol = mix(roofCol, uSkinFascia * noseDet * 0.54, isSoffit);
                float wRoof = skinMask * roofMask;
                diffuseColor.rgb = mix(diffuseColor.rgb, roofCol, wRoof);
                float matteW = wRoof * max(isRoofNose, max(isParapet, isSoffit));
                roughnessFactor = mix(roughnessFactor, mix(roughnessFactor, 0.48, uSkinMatteFascia), matteW);
                metalnessFactor = mix(metalnessFactor, mix(metalnessFactor, 0.14, uSkinMatteFascia), matteW);
              }
            }
          }
        }
      `);
  };

  const emIntensity = (night || dusk) ? 2.15 : 1.48;
  const emissiveMat = new THREE.MeshStandardMaterial({
    name: instanced ? 'GarageEmissiveInst' : 'GarageEmissiveSingle',
    color: 0x0b0e14,
    map: emissive,
    emissive: 0xffffff,
    emissiveMap: emissive,
    emissiveIntensity: emIntensity,
    roughness: 0.18,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  function setEnv({ night: n, dusk: d, wet: w } = {}) {
    if (w != null) uniforms.uGarWet.value = Number(w) || 0;
    const boost = Math.max(Number(n) || 0, (Number(d) || 0) * 0.85);
    emissiveMat.emissiveIntensity = 1.48 + boost * 0.72;
  }

  function setDefaultTint(aLinear, bLinear) {
    if (aLinear) {
      if (aLinear.isColor) uniforms.uDefTintA.value.set(aLinear.r, aLinear.g, aLinear.b, 0.25);
      else uniforms.uDefTintA.value.set(aLinear[0], aLinear[1], aLinear[2], aLinear[3] ?? 0.25);
    }
    if (bLinear) {
      if (bLinear.isColor) uniforms.uDefTintB.value.set(bLinear.r, bLinear.g, bLinear.b, 0.0);
      else uniforms.uDefTintB.value.set(bLinear[0], bLinear[1], bLinear[2], bLinear[3] ?? 0.0);
    }
  }

  function dispose() {
    mainMat.dispose();
    emissiveMat.dispose();
  }

  return {
    main: mainMat,
    emissive: emissiveMat,
    setAniso: setAnisoVal,
    setEnv,
    setDefaultTint,
    dispose,
  };
}
