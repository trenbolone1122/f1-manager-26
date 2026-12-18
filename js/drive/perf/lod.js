// Multi-LOD car asset loader, interior/detail pruner, static mesh batcher, rig synchroniser,
// hysteresis switcher, and shadow-caster budgeter.
//
// Works alongside js/drive/vehicle.js (which owns the LOD0 prototype). Supports BOTH:
//   1. Per-file modular CAD parts following the naming rule:
//        parts/car_body.glb (+ _lod1, _lod2), parts/car_sidepods.glb (+ _lod1, _lod2),
//        parts/car_floor.glb (+ _lod1, _lod2), parts/car_aero.glb (+ _lod1, _lod2),
//        parts/car_wheels.glb (+ _lod1, _lod2),
//      with automatic fallback to f1car_<stem>_lod1/2_auto.glb when modeller LODs have not landed yet.
//   2. Assembled companion GLBs (f1car_lod0_opt.glb, f1car_lod1.glb, f1car_lod2.glb, f1car_lod3.glb).
//
// Also budgets the player's untouched 92k-tri skinned driver (player car only, shadow-culled inside
// the opaque monocoque) vs lightweight 2-draw AI helmets (AI LOD0/LOD1 only, hidden on LOD2/LOD3).
//
// Zero per-frame allocations on the hot update path.
import { retryImport } from '../../retry-import.js';
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { createGLTFLoader, loadGLB } from './loaders.js';
import { POPIN_AUDIT_ON, logPopinEvent } from './popin-hook.js';

function _countGroupTris(root) {
  let tris = 0;
  root.traverse((o) => {
    if (!o || !o.isMesh || !o.geometry) return;
    for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return;
    if (!o.visible) return;
    const g = o.geometry;
    tris += g.index ? ((g.index.count / 3) | 0) : (g.attributes && g.attributes.position ? ((g.attributes.position.count / 3) | 0) : 0);
  });
  return tris;
}

// [lead] the car is two files now: one body surface and the wheel set. Only files that ship are requested.
export const PART_STEMS = ['car_body', 'car_wheels'];

const CORNERS = ['FL', 'FR', 'RL', 'RR'];
const FLAP_FRONT_RAD = -0.30;
const FLAP_REAR_RAD = -0.52;
const DEFAULT_DIMS = { wheelRadiusFront: 0.3595, wheelRadiusRear: 0.3595 };
const DEFAULT_THRESHOLDS = { lod0: 90, lod1: 540, lod2: 2400 };
const CAR_LOD_FADE_SEC = 0.42;

// Registry linking car group -> its LOD controller so createCarLodManager can drive cross-fades cleanly
const groupToLodCtl = new WeakMap();
const ditherInstalledMats = new WeakSet();
const ditherHookedMeshes = new WeakSet();
function updateVisibleRig(force) {
  if (this.visible || this.matrixWorldAutoUpdate) {
    THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
  }
}

let lastDitherDrawCall = -1;
let lastDitherMatId = -1;
let lastDitherRT = null;

const BAYER_DITHER_FRAG = `
if (uLodFade < 0.999) {
  vec2 _bf2 = mod(floor(gl_FragCoord.xy), 2.0);
  vec2 _bf4 = mod(floor(gl_FragCoord.xy * 0.5), 2.0);
  float _bv = ((_bf2.x * 2.0 + _bf2.y * 3.0 - _bf2.x * _bf2.y * 4.0) * 4.0
    + (_bf4.x * 2.0 + _bf4.y * 3.0 - _bf4.x * _bf4.y * 4.0) + 0.5) * 0.0625;
  if (uLodFade >= 0.0) {
    if (_bv >= uLodFade) discard;
  } else {
    if (_bv < -uLodFade) discard;
  }
}
`;

function installCarDitherOnMaterial(mat) {
  if (!mat || ditherInstalledMats.has(mat)) return;
  if (!mat.isMeshStandardMaterial && !mat.isMeshPhysicalMaterial && !mat.isMeshLambertMaterial && !mat.isMeshPhongMaterial && !mat.isMeshBasicMaterial) {
    return;
  }
  ditherInstalledMats.add(mat);
  const uLodFade = { value: 1.0 };
  mat.userData = mat.userData || {};
  mat.userData._uLodFade = uLodFade;
  const prevOBC = mat.onBeforeCompile;
  const prevKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null;
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : (mat.type || 'mat')}|car-dither-v1`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (typeof prevOBC === 'function') prevOBC.call(mat, shader, renderer);
    shader.uniforms.uLodFade = uLodFade;
    if (!shader.fragmentShader.includes('uniform float uLodFade;')) {
      shader.fragmentShader = 'uniform float uLodFade;\n' + shader.fragmentShader;
    }
    if (shader.fragmentShader.includes('#include <dithering_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `${BAYER_DITHER_FRAG}\n#include <dithering_fragment>`
      );
    } else if (shader.fragmentShader.includes('#include <opaque_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `${BAYER_DITHER_FRAG}\n#include <opaque_fragment>`
      );
    }
  };
}

// A shadow, reflection or depth pass can switch the active program between
// consecutive draws of a shared material. Uniform locations are program-local.
// Bind through the renderer's cache so its next draw sees the same state as GL.
function uploadCarFade(renderer, material, value) {
  const cp = renderer?.properties?.get(material)?.currentProgram;
  if (!cp?.program || !renderer.state?.useProgram) return;
  const uni = cp.getUniforms().map.uLodFade;
  if (!uni) return;
  renderer.state.useProgram(cp.program);
  uni.setValue(renderer.getContext(), value);
}

function applyCarMeshDither(renderer, _scene, _camera, _geometry, material) {
  const u = material && material.userData && material.userData._uLodFade;
  if (!u) return;
  const v = this.userData && this.userData._lodFade !== undefined ? this.userData._lodFade : 1.0;
  const calls = renderer && renderer.info && renderer.info.render ? renderer.info.render.calls : -99;
  const rt = renderer && typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  const sameAsPrevDraw = (calls === lastDitherDrawCall + 1) && (material.id === lastDitherMatId) && (rt === lastDitherRT);
  lastDitherDrawCall = calls;
  lastDitherMatId = material.id;
  lastDitherRT = rt;
  if (u.value !== v) {
    u.value = v;
    if (sameAsPrevDraw) uploadCarFade(renderer, material, v);
  }
}

// A fade value must never outlive the draw that asked for it: materials are shared with meshes outside the LOD
// slots (the player's cockpit driver, arms and gloves, menu figures) and with slots that are hidden right after a
// fade ends. After every faded draw the uniform goes back to fully opaque, in the material and on the GPU.
function resetCarMeshDither(renderer, _scene, _camera, _geometry, material) {
  const u = material && material.userData && material.userData._uLodFade;
  if (!u || u.value === 1.0) return;
  u.value = 1.0;
  uploadCarFade(renderer, material, 1.0);
}

function attachCarMeshDither(mesh) {
  if (!mesh || !mesh.isMesh) return;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (let i = 0; i < mats.length; i++) installCarDitherOnMaterial(mats[i]);
  mesh.userData = mesh.userData || {};
  if (mesh.userData._lodFade === undefined) mesh.userData._lodFade = 1.0;
  if (!ditherHookedMeshes.has(mesh)) {
    ditherHookedMeshes.add(mesh);
    const prevOBR = mesh.onBeforeRender;
    if (typeof prevOBR === 'function' && prevOBR !== THREE.Object3D.prototype.onBeforeRender) {
      mesh.onBeforeRender = function chainedCarDither(renderer, scene, camera, geometry, material, group) {
        prevOBR.call(this, renderer, scene, camera, geometry, material, group);
        applyCarMeshDither.call(this, renderer, scene, camera, geometry, material);
      };
    } else {
      mesh.onBeforeRender = applyCarMeshDither;
    }
    const prevOAR = mesh.onAfterRender;
    if (typeof prevOAR === 'function' && prevOAR !== THREE.Object3D.prototype.onAfterRender) {
      mesh.onAfterRender = function chainedCarDitherReset(renderer, scene, camera, geometry, material, group) {
        prevOAR.call(this, renderer, scene, camera, geometry, material, group);
        resetCarMeshDither.call(this, renderer, scene, camera, geometry, material);
      };
    } else {
      mesh.onAfterRender = resetCarMeshDither;
    }
  }
}

// Occluded wheel hardware and interior/sub-pixel details stripped on LOD1+
const LOD1_PRUNE_RE = /^(Rim_|BrakeDisc_|BrakeBell_|Caliper_|Upright_|BrakeDuct_|WheelNut_|Body_ducts|Details_NoseCams|Details_WakeDeflectors|MirrorGlass_|Mirror_Stalks_|Cockpit_)/;
// Additional thin/small parts stripped on LOD2+ (arms, mirror housings, T-cam details, helmet)
const LOD2_PRUNE_RE = /^(Rim_|BrakeDisc_|BrakeBell_|Caliper_|Upright_|BrakeDuct_|WheelNut_|Arm_|Body_ducts|Details_|Mirror|Cockpit_|Helmet)/;
// Interior/thin meshes that never need to cast into the sun shadow map even on LOD0
const NO_SHADOW_RE = /^(Rim_|BrakeDisc_|BrakeBell_|Caliper_|Upright_|BrakeDuct_|WheelNut_|TyreBand_|WheelCover_|Arm_|Body_ducts|Details_|Mirror|Light_|Cockpit_|Helmet|Decal_)/;
// Animated / named nodes kept unmerged on LOD1 (active aero + spinning wheels + mirrors + helmet)
const KEEP_NODE_LOD1_RE = /^(Wheel_|Spin_|FlapFront_|FlapRear$|MirrorGlass_|Helmet$|TyreBand_|WheelCover_)/;
// Animated / named nodes kept unmerged on LOD2 (spinning wheels only; distant active-aero flaps merge into static batches)
const KEEP_NODE_LOD2_RE = /^(Wheel_|Spin_|Helmet$|TyreBand_|WheelCover_)/;

// [lead] The model files that ship with the game, relative to assets/models/. Nothing is probed over the network: the
// hosting service answers HEAD requests with 405, which made every detail level and the rival helmet look missing.
// Add a file here when a new detail level or helmet model is added to assets/models/.
const SHIPPED_MODELS = new Set([
  'parts/car_body_lod1.glb', 'parts/car_body_lod2.glb', 'parts/car_wheels_lod1.glb', 'parts/car_wheels_lod2.glb',
  'f1car_ai_helmet.glb',
]);
async function headExists(url) {
  const m = /models\/([^?#]+)/.exec(String(url));
  return !!m && SHIPPED_MODELS.has(m[1]);
}

function measureProto(root) {
  let tris = 0;
  let meshes = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    if (g) tris += Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
  });
  return { tris, meshes };
}

/**
 * Marks interior and sub-pixel parts as non-shadow-casters so each LOD0/LOD1 car only submits
 * its outer silhouette (body, sidepods, floor, wings, halo, tyres) to the sun shadow pass.
 */
export function tagSilhouetteShadows(root) {
  if (!root) return root;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const matName = o.material && !Array.isArray(o.material) ? (o.material.name || '') : '';
    const skip = NO_SHADOW_RE.test(o.name || '') || matName === 'glass' || matName === 'mirror_glass' || matName === 'decal' || matName === 'light_rain';
    if (skip) {
      o.userData.noSunShadow = true;
      o.castShadow = false;
    }
  });
  return root;
}

/**
 * Budgets sun-shadow casting for the player cockpit (untouched 92k skinned driver, 70k steering
 * wheel, 38k tub liner, 27k controls). They sit inside the opaque monocoque/halo, so keeping
 * them out of the sun shadow map saves ~220k shadow tris and an extra 92k-vertex skinning pass
 * every frame without changing exterior shadows.
 */
export function budgetCockpitShadows(cockpitGroup) {
  if (!cockpitGroup) return;
  cockpitGroup.traverse((o) => {
    if (!o.isMesh) return;
    o.userData.noSunShadow = true;
    o.castShadow = false;
  });
}

/**
 * Removes interior wheel parts, cockpit geometry, and sub-pixel details from a cloned LOD root.
 */
export function pruneLodInterior(root, level) {
  if (!root || level < 1) return root;
  const re = level >= 2 ? LOD2_PRUNE_RE : LOD1_PRUNE_RE;
  const remove = [];
  root.traverse((o) => {
    if (o !== root && re.test(o.name || '')) remove.push(o);
  });
  for (let i = 0; i < remove.length; i++) {
    const n = remove[i];
    if (n.parent) n.parent.remove(n);
  }
  return root;
}

function hasProtectedAncestor(obj, stopRoot, keepRe) {
  let p = obj;
  while (p && p !== stopRoot) {
    if (keepRe.test(p.name || '')) return true;
    p = p.parent;
  }
  return false;
}

function normalizeGeometryForMerge(srcGeo, worldMatrix, wantedAttrs) {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  g.applyMatrix4(worldMatrix);
  // Ensure consistent attribute set across every geometry in a batch
  const count = g.attributes.position.count;
  if (!g.attributes.normal) g.computeVertexNormals();
  for (const attr of Object.keys(g.attributes)) {
    if (!wantedAttrs.includes(attr)) g.deleteAttribute(attr);
  }
  for (const attr of wantedAttrs) {
    if (!g.attributes[attr]) {
      const itemSize = attr === 'position' || attr === 'normal' ? 3 : 2;
      g.setAttribute(attr, new THREE.BufferAttribute(new Float32Array(count * itemSize), itemSize));
    } else if (g.attributes[attr].isInterleavedBufferAttribute || g.attributes[attr].normalized) {
      // De-interleave or de-normalize quantized attributes into plain Float32 for safe merging
      const src = g.attributes[attr];
      const itemSize = src.itemSize;
      const out = new Float32Array(count * itemSize);
      for (let i = 0; i < count; i++) {
        out[i * itemSize] = src.getX(i);
        if (itemSize > 1) out[i * itemSize + 1] = src.getY(i);
        if (itemSize > 2) out[i * itemSize + 2] = src.getZ(i);
      }
      g.setAttribute(attr, new THREE.BufferAttribute(out, itemSize));
    }
  }
  return g;
}

/**
 * Merges static non-rigged meshes grouped by material name (and optional uv2 presence) inside
 * a prototype root. Run AFTER prepareLiveryGeometry(root) so uv2 livery coordinates are preserved.
 * When mergeAll is true (LOD3 far car), merges wheels and flaps too into 4-6 total draw calls.
 */
export function mergeStaticByMaterial(root, { mergeAll = false, mergeFlaps = false, collapseDark = false, tag = 'lod' } = {}) {
  if (!root) return root;
  root.updateMatrixWorld(true);

  const keepRe = mergeFlaps ? KEEP_NODE_LOD2_RE : KEEP_NODE_LOD1_RE;
  const buckets = new Map();
  const toRemove = [];

  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.material || Array.isArray(o.material)) return;
    if (!mergeAll && hasProtectedAncestor(o, root, keepRe)) return;
    let matName = o.material.name || 'plastic';
    if (collapseDark) {
      if (
        matName === 'carbon_matte' ||
        matName === 'metal_dark' ||
        (collapseDark === 'far' && (matName === 'wheel_cover' || matName === 'rubber' || matName === 'tyre' || matName === 'plastic'))
      ) {
        matName = 'carbon';
      }
    }
    const hasUv2 = !!o.geometry.attributes.uv2 && (!collapseDark || matName === 'paint');
    const key = matName + (hasUv2 ? '|uv2' : '');
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { mat: o.material, matName, hasUv2, meshes: [] };
      buckets.set(key, bucket);
    } else if ((o.material.name || '') === matName) {
      bucket.mat = o.material;
    }
    bucket.meshes.push(o);
  });

  const batchGroup = new THREE.Group();
  batchGroup.name = `StaticBatch_${tag}`;
  let mergedAny = false;

  for (const [, bucket] of buckets) {
    if (bucket.meshes.length < 2 && !mergeAll) continue;
    const wantedAttrs = bucket.hasUv2
      ? ['position', 'normal', 'uv', 'uv2']
      : ['position', 'normal', 'uv'];
    const geos = [];
    for (let i = 0; i < bucket.meshes.length; i++) {
      const m = bucket.meshes[i];
      geos.push(normalizeGeometryForMerge(m.geometry, m.matrixWorld, wantedAttrs));
      toRemove.push(m);
    }
    const merged = BufferGeometryUtils.mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) continue;
    const indexed = BufferGeometryUtils.mergeVertices(merged, 1e-4);
    merged.dispose();
    const outMesh = new THREE.Mesh(indexed, bucket.mat);
    outMesh.name = bucket.matName === 'light_rain' ? 'Light_Rain' : `Batch_${tag}_${bucket.matName}`;
    outMesh.castShadow = !mergeAll && bucket.matName !== 'glass' && bucket.matName !== 'light_rain';
    outMesh.receiveShadow = true;
    batchGroup.add(outMesh);
    mergedAny = true;
  }

  for (let i = 0; i < toRemove.length; i++) {
    const m = toRemove[i];
    if (m.parent) m.parent.remove(m);
  }
  if (mergedAny) root.add(batchGroup);

  // Strip empty wrapper groups left behind on LOD3
  if (mergeAll) {
    const keep = new Set([root, batchGroup]);
    const dead = [];
    root.traverse((o) => {
      if (!keep.has(o) && !o.isMesh && o.parent !== batchGroup && o.children.length === 0) dead.push(o);
    });
    for (let i = 0; i < dead.length; i++) if (dead[i].parent) dead[i].parent.remove(dead[i]);
  }
  return root;
}

/**
 * Collapses a pruned car LOD prototype into <= 3 draw calls for every-frame wet-road
 * and cockpit-mirror passes:
 *   1. Livery paint body/wings (keeps uv2 & team livery texture)
 *   2. Dark non-paint parts (tyres, sidewall band, floor, carbon, halo, wings, rims)
 *   3. Rear rain light (when present, keeps authentic wet-weather red reflection streak)
 */
function mergeMirrorProxy(root) {
  if (!root) return root;
  root.updateMatrixWorld(true);

  const buckets = {
    paint: { mat: null, meshes: [], wantedAttrs: ['position', 'normal', 'uv', 'uv2'] },
    dark:  { mat: null, meshes: [], wantedAttrs: ['position', 'normal', 'uv'] },
    rain:  { mat: null, meshes: [], wantedAttrs: ['position', 'normal', 'uv'] },
  };
  const toRemove = [];

  root.traverse((o) => {
    if (!o.isMesh || !o.geometry || !o.material || Array.isArray(o.material)) return;
    const matName = o.material.name || 'plastic';
    const hasUv2 = !!o.geometry.attributes.uv2;
    if (matName === 'light_rain') {
      if (!buckets.rain.mat) buckets.rain.mat = o.material;
      buckets.rain.meshes.push(o);
    } else if (hasUv2 || matName === 'paint') {
      if (!buckets.paint.mat || matName === 'paint') buckets.paint.mat = o.material;
      buckets.paint.meshes.push(o);
    } else {
      if (!buckets.dark.mat || matName === 'carbon' || matName === 'rubber' || matName === 'tyre') {
        buckets.dark.mat = o.material;
      }
      buckets.dark.meshes.push(o);
    }
    toRemove.push(o);
  });

  const batchGroup = new THREE.Group();
  batchGroup.name = 'StaticBatch_mirror';

  const defs = [
    ['paint', 'Batch_mirror_paint'],
    ['dark', 'Batch_mirror_dark'],
    ['rain', 'Light_Rain'],
  ];
  for (let d = 0; d < defs.length; d++) {
    const [key, meshName] = defs[d];
    const b = buckets[key];
    if (!b.meshes.length || !b.mat) continue;
    const geos = [];
    for (let i = 0; i < b.meshes.length; i++) {
      geos.push(normalizeGeometryForMerge(b.meshes[i].geometry, b.meshes[i].matrixWorld, b.wantedAttrs));
    }
    const merged = BufferGeometryUtils.mergeGeometries(geos, false);
    for (let i = 0; i < geos.length; i++) geos[i].dispose();
    if (!merged) continue;
    const indexed = BufferGeometryUtils.mergeVertices(merged, 1e-4);
    merged.dispose();
    const outMesh = new THREE.Mesh(indexed, b.mat);
    outMesh.name = meshName;
    outMesh.castShadow = false;
    outMesh.receiveShadow = false;
    outMesh.userData.noSunShadow = true;
    batchGroup.add(outMesh);
  }

  for (let i = 0; i < toRemove.length; i++) {
    const m = toRemove[i];
    if (m.parent) m.parent.remove(m);
  }
  root.add(batchGroup);

  const keep = new Set([root, batchGroup]);
  const dead = [];
  root.traverse((o) => {
    if (!keep.has(o) && !o.isMesh && o.parent !== batchGroup && o.children.length === 0) dead.push(o);
  });
  for (let i = 0; i < dead.length; i++) if (dead[i].parent) dead[i].parent.remove(dead[i]);
  return root;
}

async function tryPrepareLivery(root, prepareLiveryFn) {
  if (!root || !prepareLiveryFn) return;
  try {
    prepareLiveryFn(root);
  } catch (e) {
    console.warn('[drive perf lod] prepareLiveryGeometry skipped:', e && e.message ? e.message : e);
  }
}

/**
 * Loads per-file modular CAD LODs following `/root`'s exact naming rule:
 *   parts/<stem>.glb (LOD0, passed in or loaded)
 *   parts/<stem>_lod1.glb -> fallback LOD0
 *   parts/<stem>_lod2.glb -> fallback LOD1
 * Also loads f1car_ai_helmet.glb (lightweight 2-draw helmet for AI cars only) and
 * synthesises LOD3 (5-6 draw calls total, imposter-free 3D far car) from LOD2.
 */
export async function loadCarPartLods({
  baseUrl = new URL('../../../assets/models/', import.meta.url).href,
  loader = null,
  stems = PART_STEMS,
  lod0Parts = null,
  prepareLivery = null,
} = {}) {
  const gltf = loader || createGLTFLoader();
  let liveryPrep = prepareLivery;
  if (!liveryPrep) {
    try {
      const m = await retryImport('../look/livery-uv.js', import.meta.url);
      liveryPrep = m && typeof m.prepareLiveryGeometry === 'function' ? m.prepareLiveryGeometry : null;
    } catch (_) {
      liveryPrep = null;
    }
  }

  // Probe candidate URLs for each stem at LOD1 and LOD2 + AI helmet in one parallel batch.
  // Skip pre-split monolithic body auto-fallbacks once car_sidepods or car_floor land as separate parts.
  const probeUrls = [];
  const probeMeta = [];
  for (let i = 0; i < stems.length; i++) {
    const s = stems[i];
    for (const lvl of [1, 2]) {
      const primary = `parts/${s}_lod${lvl}.glb`;
      probeUrls.push(baseUrl + primary);
      probeMeta.push({ stem: s, lvl, rel: primary, kind: 'primary' });
    }
  }
  probeUrls.push(baseUrl + 'f1car_ai_helmet.glb');
  probeMeta.push({ stem: 'ai_helmet', lvl: 0, rel: 'f1car_ai_helmet.glb', kind: 'helmet' });

  const existsFlags = await Promise.all(probeUrls.map((u) => headExists(u)));

  // Choose winning URL per (stem, level) so modeller files ALWAYS win over auto fallbacks
  const chosen = { 1: new Map(), 2: new Map() };
  let aiHelmetRel = null;
  for (let i = 0; i < probeMeta.length; i++) {
    if (!existsFlags[i]) continue;
    const m = probeMeta[i];
    if (m.kind === 'helmet') {
      aiHelmetRel = m.rel;
      continue;
    }
    const map = chosen[m.lvl];
    if (!map.has(m.stem) || m.kind === 'primary') {
      map.set(m.stem, m.rel);
    }
  }

  // Deduplicate and load all winning GLBs in parallel
  const uniqueRels = new Set();
  for (const rel of chosen[1].values()) uniqueRels.add(rel);
  for (const rel of chosen[2].values()) uniqueRels.add(rel);
  if (aiHelmetRel) uniqueRels.add(aiHelmetRel);

  const loadedMap = new Map();
  await Promise.all(
    Array.from(uniqueRels).map((rel) =>
      loadGLB(baseUrl + rel, { cache: true }).then(
        (g) => { loadedMap.set(rel, g.scene); },
        (err) => { console.warn('[drive perf lod] failed loading ' + rel, err); }
      )
    )
  );

  // Helper to assemble a complete LOD prototype from per-stem winners + fallbacks
  function assembleLevel(lvl) {
    const root = new THREE.Group();
    root.name = 'f1car-proto-lod' + lvl;
    const sources = [];
    let hasAnyPart = false;
    for (let i = 0; i < stems.length; i++) {
      const s = stems[i];
      let partScene = null;
      let srcTag = null;
      const rel = chosen[lvl].get(s);
      if (rel && loadedMap.has(rel)) {
        partScene = loadedMap.get(rel).clone(true);
        srcTag = rel;
      } else if (lvl === 2 && chosen[1].has(s) && loadedMap.has(chosen[1].get(s))) {
        partScene = loadedMap.get(chosen[1].get(s)).clone(true);
        srcTag = chosen[1].get(s);
      } else if (lod0Parts && lod0Parts[s]) {
        partScene = lod0Parts[s].clone(true);
        srcTag = `parts/${s}.glb(fallback)`;
      }
      if (partScene) {
        root.add(partScene);
        sources.push(srcTag);
        hasAnyPart = true;
      }
    }
    if (!hasAnyPart) return null;
    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = lvl <= 1;
        o.receiveShadow = true;
      }
    });
    return { root, sources };
  }

  const built1 = assembleLevel(1);
  const built2 = assembleLevel(2);

  let lod1 = null;
  let lod2 = null;
  let lod3 = null;
  let mirrorProxy = null;
  const sources = {};

  if (built1) {
    lod1 = built1.root;
    sources.lod1 = built1.sources;
    await tryPrepareLivery(lod1, liveryPrep);
    pruneLodInterior(lod1, 1);
    mergeStaticByMaterial(lod1, { mergeAll: false, tag: 'lod1' });
    tagSilhouetteShadows(lod1);
  }

  if (built2) {
    lod2 = built2.root;
    sources.lod2 = built2.sources;
    await tryPrepareLivery(lod2, liveryPrep);
    pruneLodInterior(lod2, 2);
    // Synthesise mirrorProxy (<= 3 draw calls: livery paint + dark parts + rain light) for every-frame mirror passes
    mirrorProxy = lod2.clone(true);
    mirrorProxy.name = 'f1car-proto-mirror';
    mergeMirrorProxy(mirrorProxy);
    // Synthesise LOD3 (far 3D car, <= 5 draw calls total) from the pruned LOD2 BEFORE partial merge
    lod3 = lod2.clone(true);
    lod3.name = 'f1car-proto-lod3';
    mergeStaticByMaterial(lod3, { mergeAll: true, collapseDark: 'far', tag: 'lod3' });
    lod3.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
    // Batch LOD2 (>= 95 m, <= 6 draw calls: paint, carbon, tyre, tyre_band, wheel_cover, light_rain)
    mergeStaticByMaterial(lod2, { mergeAll: true, collapseDark: true, tag: 'lod2' });
    lod2.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
  }

  let aiHelmet = null;
  if (aiHelmetRel && loadedMap.has(aiHelmetRel)) {
    aiHelmet = loadedMap.get(aiHelmetRel);
    aiHelmet.name = 'Helmet';
    aiHelmet.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = true;
        o.userData.noSunShadow = true;
      }
    });
  }

  const stats = {};
  if (lod1) stats.lod1 = measureProto(lod1);
  if (lod2) stats.lod2 = measureProto(lod2);
  if (lod3) stats.lod3 = measureProto(lod3);
  if (mirrorProxy) stats.mirrorProxy = measureProto(mirrorProxy);
  if (aiHelmet) stats.aiHelmet = measureProto(aiHelmet);

  return {
    lod0Opt: null,
    lod1,
    lod2,
    lod3,
    mirrorProxy,
    aiHelmet,
    sources,
    stats,
  };
}

/**
 * Probes and loads assembled companion car LOD GLBs (f1car_lod1/2/3.glb) in parallel,
 * falling back cleanly to modular per-part LOD loading when assembled GLBs are absent.
 */
export async function loadCarLodPrototypes({
  baseUrl = new URL('../../../assets/models/', import.meta.url).href,
  loader = null,
  preferOptLod0 = true,
  lod0Parts = null,
  prepareLivery = null,
} = {}) {
  const gltf = loader || createGLTFLoader();

  // When the car was loaded from modular parts/*.glb, ALWAYS use per-file CAD LODs by the
  // parts/<stem>_lod1/_lod2 naming rule so updated CAD parts and AI helmet drop in cleanly.
  if (lod0Parts && Object.keys(lod0Parts).length > 0) {
    return loadCarPartLods({ baseUrl, loader: gltf, lod0Parts, prepareLivery });
  }

  const files = {
    lod0Opt: preferOptLod0 ? 'f1car_lod0_opt.glb' : null,
    lod1: 'f1car_lod1.glb',
    lod2: 'f1car_lod2.glb',
    lod3: 'f1car_lod3.glb',
  };

  const keys = Object.keys(files);
  const existsFlags = await Promise.all(
    keys.map((k) => (files[k] ? headExists(baseUrl + files[k]) : Promise.resolve(false)))
  );

  // If no assembled f1car_lod*.glb exists, load per-part CAD LODs directly
  if (!existsFlags[1] && !existsFlags[2] && !existsFlags[3]) {
    return loadCarPartLods({ baseUrl, loader: gltf, lod0Parts, prepareLivery });
  }

  const loaded = await Promise.all(
    keys.map((k, idx) => {
      if (!existsFlags[idx]) return Promise.resolve(null);
      return gltf.loadAsync(baseUrl + files[k]).then(
        (g) => {
          g.scene.name = 'f1car-proto-' + k;
          g.scene.traverse((o) => {
            if (o.isMesh) {
              o.castShadow = idx <= 1;
              o.receiveShadow = true;
            }
          });
          return g.scene;
        },
        (err) => {
          console.warn('[drive perf lod] failed loading ' + files[k], err);
          return null;
        }
      );
    })
  );

  const mirrorSrc = loaded[3] || loaded[2] || null;
  let mirrorProxy = null;
  if (mirrorSrc) {
    mirrorProxy = mirrorSrc.clone(true);
    mirrorProxy.name = 'f1car-proto-mirror';
    mergeMirrorProxy(mirrorProxy);
  }
  const out = {
    lod0Opt: loaded[0],
    lod1: loaded[1],
    lod2: loaded[2],
    lod3: loaded[3],
    mirrorProxy,
    aiHelmet: null,
    stats: {},
  };
  keys.forEach((k, idx) => {
    if (loaded[idx]) out.stats[k] = measureProto(loaded[idx]);
  });
  return out;
}

/**
 * Extracts cached rig handles (wheels, spins, flaps, lights, helmet, flat mesh arrays)
 * from a cloned car LOD scene without touching the scene graph at runtime.
 */
export function extractCarRig(modelRoot, { attachWheelsTo = null, dims = DEFAULT_DIMS } = {}) {
  const wheels = [];
  const wheelsRoot = attachWheelsTo ? new THREE.Group() : null;
  if (wheelsRoot) {
    wheelsRoot.name = (modelRoot.name || 'lod') + '-wheels';
    attachWheelsTo.add(wheelsRoot);
  }

  for (let i = 0; i < CORNERS.length; i++) {
    const c = CORNERS[i];
    const hub = modelRoot.getObjectByName('Wheel_' + c);
    if (!hub) continue;
    const spin = hub.getObjectByName('Spin_' + c) || hub;
    const front = c[0] === 'F';
    if (wheelsRoot) {
      hub.updateWorldMatrix(true, false);
      wheelsRoot.attach(hub);
    }
    wheels.push({
      cornerIdx: i,
      hub,
      spin,
      front,
      R: front ? (dims.wheelRadiusFront || 0.3595) : (dims.wheelRadiusRear || 0.3595),
      disc: hub.getObjectByName('BrakeDisc_' + c) || null,
      y0: hub.position.y,
    });
  }

  const flapF = [];
  const flapF0 = [];
  const fl = modelRoot.getObjectByName('FlapFront_L');
  const fr = modelRoot.getObjectByName('FlapFront_R');
  if (fl) { flapF.push(fl); flapF0.push(fl.rotation.x); }
  if (fr) { flapF.push(fr); flapF0.push(fr.rotation.x); }
  const flapR = modelRoot.getObjectByName('FlapRear') || null;
  const flapR0 = flapR ? flapR.rotation.x : 0;

  const rainLights = [];
  const meshes = [];
  const shadowMeshes = [];
  let helmet = null;

  const collect = (root) => {
    if (!root) return;
    root.traverse((n) => {
      if (!helmet && n.name === 'Helmet') helmet = n;
      if (n.name && n.name.startsWith('Light_')) rainLights.push(n);
      if (n.isMesh) {
        meshes.push(n);
        if (!n.userData.noSunShadow) shadowMeshes.push(n);
      }
    });
  };
  collect(modelRoot);
  collect(wheelsRoot);

  return {
    chassisRoot: modelRoot,
    wheelsRoot,
    wheels,
    flapF,
    flapF0,
    flapR,
    flapR0,
    rainLights,
    helmet,
    meshes,
    shadowMeshes,
  };
}

/**
 * Pure zero-allocation hysteresis LOD selector for levels 0 (hero), 1 (mid), 2 (low), 3 (far).
 * Stepping down detail requires exceeding threshold * (1 + hysteresis); stepping back up requires
 * dropping below threshold * (1 - hysteresis), eliminating boundary flicker.
 */
export function selectCarLod(prevLod, effDist, thresholds = DEFAULT_THRESHOLDS, {
  isPlayer = false,
  hysteresis = 0.12,
  maxLod = 3,
} = {}) {
  if (isPlayer) return 0;
  const t0 = thresholds.lod0 ?? DEFAULT_THRESHOLDS.lod0;
  const t1 = thresholds.lod1 ?? DEFAULT_THRESHOLDS.lod1;
  const t2 = thresholds.lod2 ?? DEFAULT_THRESHOLDS.lod2;

  const minLod = t0 <= 0 ? (t1 <= 0 ? 2 : 1) : 0;
  const clampLod = (v) => (v < minLod ? minLod : v > maxLod ? maxLod : v);

  if (prevLod < 0 || prevLod > 3) {
    if (t0 > 0 && effDist < t0) return 0;
    if (effDist < t1) return clampLod(1);
    if (effDist < t2) return clampLod(2);
    return clampLod(3);
  }

  const up = 1 + hysteresis;
  const dn = 1 - hysteresis;
  const cur = clampLod(prevLod);

  if (cur === 0) {
    if (effDist > t2 * up) return clampLod(3);
    if (effDist > t1 * up) return clampLod(2);
    if (effDist > t0 * up) return clampLod(1);
    return 0;
  }
  if (cur === 1) {
    if (t0 > 0 && effDist < t0 * dn) return 0;
    if (effDist > t2 * up) return clampLod(3);
    if (effDist > t1 * up) return clampLod(2);
    return 1;
  }
  if (cur === 2) {
    if (t0 > 0 && effDist < t0 * dn) return 0;
    if (effDist < t1 * dn) return clampLod(1);
    if (effDist > t2 * up) return clampLod(3);
    return clampLod(2);
  }
  if (t0 > 0 && effDist < t0 * dn) return 0;
  if (effDist < t1 * dn) return clampLod(1);
  if (effDist < t2 * dn) return clampLod(2);
  return clampLod(3);
}

/**
 * Per-car multi-LOD controller wrapping LOD0 + optional LOD1/2/3 clones.
 * For the player car (`isPlayer: true`), skips cloning LOD1/2/3 and skips the AI helmet
 * because the player car always uses LOD0 + cockpit/driver.js (92k skinned driver).
 * For AI cars, attaches the lightweight 2-draw AI helmet to LOD0 and LOD1 only.
 * Syncs wheel rotation, steer, active aero, and silhouette shadow casting with zero per-frame allocs.
 */
export function createCarLodController({
  group,
  chassis,
  lod0Rig,
  lodProtos = null,
  applyMaterials = null,
  dims = DEFAULT_DIMS,
  shadowMaxLod = 1,
  isPlayer = false,
  skipAiHelmet = false,
}) {
  const slots = [lod0Rig, null, null, null];

  // Attach lightweight AI helmet to AI LOD0 if no helmet exists on LOD0 yet
  if (!isPlayer && !skipAiHelmet && lodProtos && lodProtos.aiHelmet && !lod0Rig.helmet) {
    const h0 = lodProtos.aiHelmet.clone(true);
    h0.name = 'Helmet';
    lod0Rig.chassisRoot.add(h0);
    lod0Rig.helmet = h0;
    h0.traverse((n) => { if (n.isMesh) lod0Rig.meshes.push(n); });
  }

  if (!isPlayer && lodProtos) {
    const protoList = [null, lodProtos.lod1 || null, lodProtos.lod2 || null, lodProtos.lod3 || null];
    for (let lvl = 1; lvl <= 3; lvl++) {
      const src = protoList[lvl];
      if (!src) continue;
      const clone = src.clone(true);
      clone.name = 'model-lod' + lvl;
      // Attach AI helmet to LOD1 and LOD2 so lower tiers keep a visible driver helmet
      if ((lvl === 1 || lvl === 2) && !skipAiHelmet && lodProtos.aiHelmet && !clone.getObjectByName('Helmet')) {
        const h1 = lodProtos.aiHelmet.clone(true);
        h1.name = 'Helmet';
        clone.add(h1);
      }
      chassis.add(clone);
      const rig = extractCarRig(clone, { attachWheelsTo: group, dims });
      if (applyMaterials) {
        applyMaterials(rig.chassisRoot);
        if (rig.wheelsRoot) applyMaterials(rig.wheelsRoot);
      }
      rig.chassisRoot.visible = false;
      rig.chassisRoot.matrixWorldAutoUpdate = false;
      if (rig.wheelsRoot) {
        rig.wheelsRoot.visible = false;
        rig.wheelsRoot.matrixWorldAutoUpdate = false;
      }
      slots[lvl] = rig;
    }
  }

  // Attach ultra-lightweight <=3-draw mirror proxy to BOTH player and AI cars (hidden outside mirror passes)
  let mirrorNode = null;
  if (lodProtos && (lodProtos.mirrorProxy || lodProtos.lod3)) {
    mirrorNode = (lodProtos.mirrorProxy || lodProtos.lod3).clone(true);
    mirrorNode.name = 'model-mirror';
    mirrorNode.visible = false;
    mirrorNode.matrixWorldAutoUpdate = false;
    mirrorNode.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
        o.userData.noSunShadow = true;
      }
    });
    chassis.add(mirrorNode);
    if (applyMaterials) applyMaterials(mirrorNode);
  }

  // Moving parents force matrix traversal even when a child has disabled
  // matrixWorldAutoUpdate. Don't visit a second set of wheels, bones and
  // bodywork that isn't taking part in this frame. Both crossfade models
  // remain live. Mirror swaps explicitly update their proxy after waking.
  if (!isPlayer) {
    for (const slot of slots) {
      if (!slot) continue;
      for (const root of [slot.chassisRoot, slot.wheelsRoot]) {
        if (root && root.updateMatrixWorld === THREE.Object3D.prototype.updateMatrixWorld) {
          root.updateMatrixWorld = updateVisibleRig;
        }
      }
    }
    if (mirrorNode && mirrorNode.updateMatrixWorld === THREE.Object3D.prototype.updateMatrixWorld) {
      mirrorNode.updateMatrixWorld = updateVisibleRig;
    }
  }
  const slotMap = [0, 0, 0, 0];
  let best = 0;
  for (let lvl = 0; lvl <= 3; lvl++) {
    if (slots[lvl]) best = lvl;
    slotMap[lvl] = best;
  }

  let requestedLod = 0;
  let activeSlotIdx = 0;
  let fadeFromIdx = -1;
  let fadeProgress = 1.0;
  let mirrorProxyOn = false;
  let sunShadowOn = true;
  let maxShadowLvl = shadowMaxLod;

  const wheelSpin = new Float32Array(4);
  let lastSteerVis = 0;
  let lastAeroT = 0;
  let lastWheelBend = null;

  function setSlotFade(slot, val) {
    if (!slot) return;
    const all = slot.meshes;
    for (let i = 0; i < all.length; i++) {
      all[i].userData._lodFade = val;
    }
  }

  function setSlotVisible(slot, vis) {
    if (!slot) return;
    if (vis && !slot.chassisRoot.visible) slot.chassisRoot.matrixWorldNeedsUpdate = true;
    slot.chassisRoot.visible = vis;
    slot.chassisRoot.matrixWorldAutoUpdate = vis;
    if (slot.wheelsRoot) {
      if (vis && !slot.wheelsRoot.visible) slot.wheelsRoot.matrixWorldNeedsUpdate = true;
      slot.wheelsRoot.visible = vis;
      slot.wheelsRoot.matrixWorldAutoUpdate = vis;
    }
  }

  function finishFade() {
    if (fadeFromIdx >= 0) {
      const oldSlot = slots[fadeFromIdx];
      setSlotVisible(oldSlot, false);
      setSlotFade(oldSlot, 1.0);
      applyShadowToSlot(oldSlot, 99);
      fadeFromIdx = -1;
    }
    fadeProgress = 1.0;
    setSlotFade(slots[activeSlotIdx], 1.0);
  }

  function applyShadowToSlot(slot, level) {
    const cast = sunShadowOn && (level <= maxShadowLvl);
    const all = slot.meshes;
    for (let i = 0; i < all.length; i++) all[i].castShadow = false;
    if (cast) {
      const casters = slot.shadowMeshes || all;
      for (let i = 0; i < casters.length; i++) {
        if (!casters[i].userData.noSunShadow) casters[i].castShadow = true;
      }
    }
  }

  function applyRigPose(slot) {
    const ws = slot.wheels;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      const ci = w.cornerIdx;
      const b = lastWheelBend && lastWheelBend[ci];
      const spin = wheelSpin[ci];
      w.spin.rotation.x = spin;
      if (b) {
        const wob = b.wobble ? Math.sin(spin) * b.wobble : 0;
        w.hub.rotation.y = (w.front ? lastSteerVis : 0) + (b.toe || 0) + wob;
        w.hub.rotation.z = (b.camber || 0);
        if (w.hub.userData._baseY === undefined) w.hub.userData._baseY = w.hub.position.y;
        w.hub.position.y = w.hub.userData._baseY - (b.sag || 0);
      } else {
        if (w.front) w.hub.rotation.y = lastSteerVis;
      }
    }
    for (let i = 0; i < slot.flapF.length; i++) {
      slot.flapF[i].rotation.x = slot.flapF0[i] + FLAP_FRONT_RAD * lastAeroT;
    }
    if (slot.flapR) slot.flapR.rotation.x = slot.flapR0 + FLAP_REAR_RAD * lastAeroT;
  }

  applyShadowToSlot(slots[0], 0);

  function setLODInternal(level, instant) {
    const clamped = isPlayer ? 0 : (level < 0 ? 0 : level > 3 ? 3 : level | 0);
    const nextSlot = slotMap[clamped];
    const levelChanged = clamped !== requestedLod;
    requestedLod = clamped;

    if (nextSlot !== activeSlotIdx) {
      const prevIdx = activeSlotIdx;
      const prev = slots[prevIdx];
      const next = slots[nextSlot];
      const canCrossFade = !instant && !isPlayer && !mirrorProxyOn && prev && next && prev.chassisRoot.visible;
      if (canCrossFade) {
        // Complete any older fade before starting the new transition cleanly
        if (fadeFromIdx >= 0 && fadeFromIdx !== nextSlot) {
          const older = slots[fadeFromIdx];
          setSlotVisible(older, false);
          setSlotFade(older, 1.0);
          applyShadowToSlot(older, 99);
        }
        fadeFromIdx = prevIdx;
        activeSlotIdx = nextSlot;
        fadeProgress = 0.04;
        setSlotVisible(prev, true);
        setSlotVisible(next, true);
        setSlotFade(prev, -fadeProgress);
        setSlotFade(next, fadeProgress);
        applyRigPose(prev);
        applyRigPose(next);
        applyShadowToSlot(prev, 99);
        applyShadowToSlot(next, requestedLod);
      } else {
        finishFade();
        setSlotVisible(prev, false);
        setSlotFade(prev, 1.0);
        if (!mirrorProxyOn) setSlotVisible(next, true);
        setSlotFade(next, 1.0);
        activeSlotIdx = nextSlot;
        applyRigPose(next);
        applyShadowToSlot(prev, 99);
        applyShadowToSlot(next, requestedLod);
      }
    } else if (levelChanged) {
      applyShadowToSlot(slots[activeSlotIdx], requestedLod);
    }
  }

  const ctl = {
    get lod() { return requestedLod; },
    get activeSlot() { return activeSlotIdx; },
    get hasMultiLod() { return slots[1] !== null || slots[2] !== null || slots[3] !== null; },
    get activeRig() { return slots[activeSlotIdx]; },
    get isFading() { return fadeFromIdx >= 0; },
    get fadeDuration() { return CAR_LOD_FADE_SEC; },

    setLOD(level) {
      setLODInternal(level, false);
    },

    setLODImmediate(level) {
      setLODInternal(level, true);
    },

    stepFade(dt) {
      if (fadeFromIdx < 0) return;
      const step = dt > 0 ? Math.min(dt, 0.05) / CAR_LOD_FADE_SEC : 0;
      fadeProgress += step;
      if (fadeProgress >= 1.0) {
        finishFade();
        return;
      }
      const prev = slots[fadeFromIdx];
      const next = slots[activeSlotIdx];
      setSlotFade(prev, -fadeProgress);
      setSlotFade(next, fadeProgress);
    },

    /** Zero-allocation O(1) toggle to the <=3-draw mirror proxy for reflection / wing-mirror passes. */
    setMirrorProxy(on) {
      const want = !!(on && mirrorNode);
      if (want === mirrorProxyOn) return;
      mirrorProxyOn = want;
      const cur = slots[activeSlotIdx];
      const fadingPrev = fadeFromIdx >= 0 ? slots[fadeFromIdx] : null;
      if (want) {
        cur.chassisRoot.visible = false;
        if (cur.wheelsRoot) cur.wheelsRoot.visible = false;
        if (fadingPrev) {
          fadingPrev.chassisRoot.visible = false;
          if (fadingPrev.wheelsRoot) fadingPrev.wheelsRoot.visible = false;
        }
        mirrorNode.visible = true;
        mirrorNode.matrixWorldAutoUpdate = true;
        mirrorNode.updateMatrixWorld(true);
      } else {
        mirrorNode.visible = false;
        mirrorNode.matrixWorldAutoUpdate = false;
        setSlotVisible(cur, true);
        if (fadingPrev) setSlotVisible(fadingPrev, true);
      }
    },

    /** Advance wheel spin, steer, active aero, and optional wheelBend[4] on the active LOD (plus fading slot if active). */
    updateMotion(dt, speed, steerVis, aeroT, wheelBend = null) {
      lastSteerVis = steerVis;
      lastAeroT = aeroT;
      lastWheelBend = wheelBend || null;
      const rF = dims.wheelRadiusFront || 0.3595;
      const rR = dims.wheelRadiusRear || 0.3595;
      const dF = (speed / rF) * dt;
      const dR = (speed / rR) * dt;
      wheelSpin[0] += dF;
      wheelSpin[1] += dF;
      wheelSpin[2] += dR;
      wheelSpin[3] += dR;
      applyRigPose(slots[activeSlotIdx]);
      if (fadeFromIdx >= 0 && slots[fadeFromIdx]) applyRigPose(slots[fadeFromIdx]);
    },

    /** Re-apply current shadow policy & install Bayer dither shader hook before warmup(). */
    refreshShadows() {
      for (let i = 0; i <= 3; i++) {
        if (!slots[i]) continue;
        applyShadowToSlot(slots[i], i === activeSlotIdx ? requestedLod : 99);
        const ms = slots[i].meshes;
        for (let j = 0; j < ms.length; j++) attachCarMeshDither(ms[j]);
      }
    },

    setSunShadow(on) {
      const next = !!on;
      if (next === sunShadowOn) return;
      sunShadowOn = next;
      applyShadowToSlot(slots[activeSlotIdx], requestedLod);
    },

    setShadowMaxLod(maxLod) {
      const next = Math.max(-1, Math.min(3, maxLod | 0));
      if (next === maxShadowLvl) return;
      maxShadowLvl = next;
      applyShadowToSlot(slots[activeSlotIdx], requestedLod);
    },

    /**
     * Attach a static exterior subtree (e.g. rival driver LOD0/1/2) onto an existing LOD slot.
     * Inherits slot visibility on setLOD(), enforces noSunShadow by default, and checks the
     * rival-driver attachment budget (LOD0 <= 12,000 tris & <= 3 draws).
     */
    attachToSlot(level, node, { castShadow = false, setHelmet = true } = {}) {
      const slot = slots[level];
      if (!slot || !node) return false;
      let tris = 0;
      let draws = 0;
      node.traverse((n) => {
        if (!n.isMesh) return;
        draws++;
        const g = n.geometry;
        if (g) tris += Math.floor((g.index ? g.index.count : (g.attributes && g.attributes.position ? g.attributes.position.count : 0)) / 3);
        n.userData.noSunShadow = !castShadow;
        n.castShadow = false;
        slot.meshes.push(n);
        if (castShadow && slot.shadowMeshes) slot.shadowMeshes.push(n);
        const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
        for (let mi = 0; mi < mats.length; mi++) installCarDitherOnMaterial(mats[mi]);
        applyCarMeshDither(n, slot.fadeVal);
      });
      const maxTris = level === 0 ? 12000 : level === 1 ? 3000 : 800;
      const maxDraws = level === 0 ? 3 : level === 1 ? 2 : 1;
      if (tris > maxTris || draws > maxDraws) {
        console.warn(`[perf-lod] slot LOD${level} attachment exceeds budget: ${tris} tris (max ${maxTris}), ${draws} draws (max ${maxDraws})`);
      }
      slot.chassisRoot.add(node);
      if (setHelmet && !slot.helmet) {
        slot.helmet = node.getObjectByName('DriverExt_Helmet') || node.getObjectByName('Helmet') || node;
      }
      applyShadowToSlot(slot, level === activeSlotIdx ? requestedLod : 99);
      return true;
    },

    getHelmet() {
      return slots[activeSlotIdx].helmet || slots[0].helmet || null;
    },

    /** Returns all populated LOD roots so warmupSession can compile every LOD offscreen. */
    getWarmupSlots() {
      const list = [];
      for (let i = 0; i <= 3; i++) {
        if (slots[i]) list.push({ level: i, chassisRoot: slots[i].chassisRoot, wheelsRoot: slots[i].wheelsRoot });
      }
      return list;
    },
  };
  if (group) groupToLodCtl.set(group, ctl);
  return ctl;
}

/**
 * Zero-allocation manager across the full grid (22 cars):
 *   - Updates per-car LOD with distance hysteresis and optional FOV zoom factor
 *   - Spends the detailed shadow budget around the sun target, independently of camera LOD
 *   - Exposes compact counters for meter.js / window.__perf()
 */
export function createCarLodManager({
  thresholds = DEFAULT_THRESHOLDS,
  hysteresis = 0.18,
  maxShadowCars = 6,
  shadowMaxLod = 1,
  maxVisible = 64,
} = {}) {
  const MAX_CARS = 64;
  const distBuf = new Float32Array(MAX_CARS);
  const idxBuf = new Uint8Array(MAX_CARS);
  const stats = { lod0: 0, lod1: 0, lod2: 0, lod3: 0, shadowCars: 0, totalCars: 0 };
  const selOpts = { isPlayer: false, hysteresis, maxLod: 3 };
  const effT = { lod0: 0, lod1: 0, lod2: 0 };

  let curThresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };
  let curMaxShadow = maxShadowCars;
  let curShadowMaxLod = shadowMaxLod;
  let curMaxVisible = Math.max(1, maxVisible | 0);
  let lastUpdateMs = 0;

  return {
    configure(next = {}) {
      if (next.thresholds) {
        if (next.thresholds.lod0 != null) curThresholds.lod0 = next.thresholds.lod0;
        if (next.thresholds.lod1 != null) curThresholds.lod1 = next.thresholds.lod1;
        if (next.thresholds.lod2 != null) curThresholds.lod2 = next.thresholds.lod2;
      }
      if (next.maxShadowCars != null) curMaxShadow = Math.max(0, next.maxShadowCars | 0);
      if (next.shadowMaxLod != null) curShadowMaxLod = Math.max(-1, Math.min(3, next.shadowMaxLod | 0));
      if (next.maxVisible != null) curMaxVisible = Math.max(1, next.maxVisible | 0);
    },

    /**
     * Updates all car entries in place with zero heap allocations.
     * Each entry must have: { x, y, z, isPlayer, hidden, lod, sunOn, car }.
     */
    update(cars, camX, camY, camZ, { fovScale = 1, tunnelAt = null, shadowsEnabled = true, shadowFocus = null, lodMul = 1, maxFar = 4500 } = {}) {
      const nowMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const isInitialFrame = lastUpdateMs === 0;
      const fadeDt = !isInitialFrame ? Math.min(0.05, Math.max(0, (nowMs - lastUpdateMs) * 0.001)) : 1 / 60;
      lastUpdateMs = nowMs;

      const n = Math.min(cars.length, MAX_CARS);
      stats.lod0 = 0;
      stats.lod1 = 0;
      stats.lod2 = 0;
      stats.lod3 = 0;
      stats.shadowCars = 0;
      stats.totalCars = n;

      // Never shrink projected-size car LOD distances below 1.0x (governor & telephoto must preserve full close detail)
      const effMul = lodMul > 1 ? lodMul : 1;
      effT.lod0 = curThresholds.lod0 * effMul;
      effT.lod1 = curThresholds.lod1 * effMul;
      effT.lod2 = curThresholds.lod2 * effMul;

      let activeCount = 0;
      for (let i = 0; i < n; i++) {
        const c = cars[i];
        if (!c || !c.car) continue;
        const dx = c.x - camX;
        const dy = c.y - camY;
        const dz = c.z - camZ;
        const dist = Math.hypot(dx, dy, dz);
        const effDist = dist * fovScale;
        const vis = !c.hidden && (c.isPlayer || (effDist < maxFar && dist < 4500));
        if (POPIN_AUDIT_ON && vis !== c.car.group.visible) {
          const tBefore = c.car.group.visible ? _countGroupTris(c.car.group) : 0;
          c.car.group.visible = vis;
          const tAfter = vis ? _countGroupTris(c.car.group) : 0;
          logPopinEvent({
            kind: 'vis_toggle',
            cls: 'car',
            id: String(c.id || `car_${i}`),
            pos: [c.x, c.y + 0.55, c.z],
            radius: 2.75,
            height: 1.15,
            visBefore: !vis,
            visAfter: vis,
            lodBefore: c.lod,
            lodAfter: c.lod,
            trisBefore: tBefore,
            trisAfter: tAfter,
          });
        } else {
          c.car.group.visible = vis;
        }
        c.car.group.matrixWorldAutoUpdate = vis;
        if (!vis) continue;

        distBuf[i] = c.isPlayer ? -1 : effDist;
        idxBuf[activeCount++] = i;
      }

      // Insertion sort active indices by distance (n <= 22: faster than Array.sort and 0 allocs)
      for (let i = 1; i < activeCount; i++) {
        const key = idxBuf[i];
        const keyDist = distBuf[key];
        let j = i - 1;
        while (j >= 0 && distBuf[idxBuf[j]] > keyDist) {
          idxBuf[j + 1] = idxBuf[j];
          j--;
        }
        idxBuf[j + 1] = key;
      }

      // Enforce per-tier maxVisible (player is always index 0 with distBuf = -1)
      const visLimit = curMaxVisible < activeCount ? curMaxVisible : activeCount;
      for (let k = visLimit; k < activeCount; k++) {
        const c = cars[idxBuf[k]];
        c.car.group.visible = false;
        c.car.group.matrixWorldAutoUpdate = false;
        if (c.sunOn) {
          c.sunOn = false;
          c.car.setSunShadow(false);
        }
      }

      let castBudget = shadowsEnabled ? curMaxShadow : 0;
      for (let k = 0; k < visLimit; k++) {
        const idx = idxBuf[k];
        const c = cars[idx];
        const effDist = c.isPlayer ? 0 : distBuf[idx];
        const ctl = groupToLodCtl.get(c.car.group);
        selOpts.isPlayer = !!c.isPlayer;
        const nextLod = selectCarLod(c.lod, effDist, effT, selOpts);
        if (nextLod !== c.lod) {
          const prevLod = c.lod;
          const beforeSlot = ctl ? ctl.activeSlot : prevLod;
          const tBefore = POPIN_AUDIT_ON ? _countGroupTris(c.car.group) : 0;
          c.lod = nextLod;
          if ((prevLod < 0 || isInitialFrame) && ctl && typeof ctl.setLODImmediate === 'function') {
            ctl.setLODImmediate(nextLod);
          } else {
            c.car.setLOD(nextLod);
          }
          const afterSlot = ctl ? ctl.activeSlot : nextLod;
          if (POPIN_AUDIT_ON && prevLod >= 0 && !isInitialFrame && afterSlot !== beforeSlot) {
            const tAfter = _countGroupTris(c.car.group);
            const didFade = !!(ctl && ctl.isFading);
            logPopinEvent({
              kind: 'lod_switch',
              cls: 'car',
              id: String(c.id || `car_${idx}`),
              pos: [c.x, c.y + 0.55, c.z],
              radius: 2.75,
              height: 1.15,
              lodBefore: beforeSlot,
              lodAfter: afterSlot,
              trisBefore: tBefore,
              trisAfter: tAfter,
              ditherFade: didFade,
              fadeAlpha: didFade ? 0 : null,
              detail: didFade ? `dither_fade_${CAR_LOD_FADE_SEC}s` : null,
            });
          }
        }
        if (ctl && ctl.isFading) ctl.stepFade(fadeDt);
        if (nextLod === 0) stats.lod0++;
        else if (nextLod === 1) stats.lod1++;
        else if (nextLod === 2) stats.lod2++;
        else stats.lod3++;

        // Visual LOD and the visibility cap have already consumed camera
        // distance. Reuse the scratch buffers to rank casters by the subject.
        // A one-car-length hold prevents swaps when two cars run side-by-side.
        if (shadowFocus && shadowsEnabled) {
          distBuf[idx] = c.isPlayer ? -Infinity : Math.hypot(c.x - shadowFocus.x, c.y - shadowFocus.y, c.z - shadowFocus.z)
            - (c.sunOn && !isInitialFrame ? 5 : 0);
          let j = k;
          while (j > 0 && distBuf[idxBuf[j - 1]] > distBuf[idx]) {
            idxBuf[j] = idxBuf[j - 1];
            j--;
          }
          idxBuf[j] = idx;
        }
      }
      for (let k = 0; k < visLimit; k++) {
        const c = cars[idxBuf[k]];
        const lit = shadowsEnabled && !(tunnelAt && tunnelAt(c.s));
        const allowCast = lit && c.lod <= curShadowMaxLod && (c.isPlayer || castBudget > 0);
        c.car.group.userData.sunSilhouette = lit && !allowCast && curMaxShadow > 0 && curShadowMaxLod >= 0;
        if (allowCast) {
          stats.shadowCars++;
          if (!c.isPlayer && castBudget > 0) castBudget--;
        }
        if (allowCast !== c.sunOn) {
          c.sunOn = allowCast;
          c.car.setSunShadow(allowCast);
        }
      }

      return stats;
    },

    getStats() {
      return stats;
    },
  };
}
