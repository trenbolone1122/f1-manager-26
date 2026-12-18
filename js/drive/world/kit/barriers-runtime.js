// Streamed GPU-resident zone + near-InstancedMesh WebGL2 runtime for all 9 procedural
// trackside barrier & catch-fence pieces.
// Shares createKitMaterials() (4 WebGL2 programs total, 0.25 MB noise VRAM) with structures runtime.
// Architecture:
//   - Track is partitioned into 240 m spatial streaming zones along s (containing 40 m single-side chunks).
//   - Far horizon & behind-camera zones (up to 1,400 m ahead / 450 m behind on ultra, 1,100 / 350 on high,
//     1,050 / 350 on med, 750 / 250 on low) are built & pre-uploaded to the GPU 8+ seconds ahead of the car
//     in <= 2.2 ms frame slices via createZoneStreamer().
//   - Each far zone merges exact piece-specific lods[2] primitives (preserving exact CONCRETE, galvanized
//     METAL_BARE Armco, red/white PLASTIC TecPro, RUBBER tyres, AND 12-tri 3D catch-fence posts + woven wire)
//     into 2 static GPU-resident meshes (FAM.SOLID + FAM.FENCE, frustumCulled = true, zero per-frame repacking).
//   - Only the 1-2 near zones within lod1 switch to per-chunk near InstancedMesh pools (LOD1 -> LOD0 at >= 88 m
//     so even 3.5 m catch fences are <= 39 px tall at 1080p at every LOD switch).
//   - Dedicated lower-cost solid shadow pools follow the subject independently of visual LOD.
import * as THREE from 'three';
import { shadowOnlyMaterial, shadowVolumeFor } from '../../look/shadow-volume.js';
import { FAM } from './ids.js';
import {
  BARRIER_SPECS,
  BARRIER_LOD2_PROXY,
  buildBarrierLod2FenceProxy,
} from './barriers.js';
import { getProceduralKit } from './index.js';
import { createKitMaterials } from './shaders.js';
import { mergeBakedPrims, makeSingleInstancedMesh } from './merge.js';
import { createZoneStreamer } from './streamer.js';
import { POPIN_AUDIT_ON, logPopinEvent } from '../../perf/popin-hook.js';

const CHUNK_S = 40;          // 40 m single-side barrier chunks
const ZONE_S = 240;          // 240 m static prebuilt LOD1 zones (med/low)
const BARRIER_FADE_SEC = 0.40; // >= 0.35 s complementary 4x4 Bayer dither cross-fade
const BARRIER_HYST = 30;       // 30 m hysteresis band on LOD0 <-> LOD1
const MIRROR_BEHIND_DIST = 380;

export const BARRIER_TIERS = Object.freeze({
  ultra: {
    // High/ultra: never drop to LOD2 boxes; LOD1 <-> LOD0 uses 0.40 s Bayer dither cross-fade + 30 m hysteresis.
    minLod: 0, useLod1: true,
    solidLod0: 260, fenceLod0: 280, lod0: 280, lod1: 6000,
    ahead: 6000, behind: 6000, lod2: 6000, crossDist: 6000,
    shadowDist: 48, solidShadow: 'all', fenceShadowDist: 22,
    aniso: 8,
  },
  high: {
    // Never drop to LOD2 boxes; 0.40 s complementary dither cross-fade between LOD1 and LOD0 at 220/260 m + 30 m hysteresis.
    minLod: 0, useLod1: true,
    solidLod0: 220, fenceLod0: 260, lod0: 260, lod1: 6000,
    ahead: 6000, behind: 6000, lod2: 6000, crossDist: 6000,
    shadowDist: 36, solidShadow: 'walls', fenceShadowDist: 0,
    aniso: 8,
  },
  med: {
    // 100% static prebuilt LOD1 240 m zones across the entire circuit (zero LOD2 boxes, zero switches, zero repacking).
    minLod: 1, useLod1: true,
    solidLod0: 0, fenceLod0: 0, lod0: 0, lod1: 6000,
    ahead: 6000, behind: 6000, lod2: 6000, crossDist: 6000,
    shadowDist: 0, solidShadow: 'none', fenceShadowDist: 0,
    aniso: 4,
  },
  low: {
    // 100% static prebuilt LOD1 240 m zones across the entire circuit (46-82k avg tris in frustum, zero LOD2 boxes, zero pops).
    minLod: 1, useLod1: true,
    solidLod0: 0, fenceLod0: 0, lod0: 0, lod1: 6000,
    ahead: 6000, behind: 6000, lod2: 6000, crossDist: 6000,
    shadowDist: 0, solidShadow: 'none', fenceShadowDist: 0,
    aniso: 2,
  },
});

const WALL_SHADOW_PIECES = new Set(['concrete_wall_2m', 'pit_wall_2m', 'tecpro_2m4']);

const FENCE_PIECES = new Set([
  'debris_fence_wall_3m',
  'debris_fence_ground_3m',
  'pit_fence_3m',
]);

const DEF_TINT_A = [1, 1, 1, 0];
const DEF_TINT_B = [1, 1, 1, 0];

// Pre-multiply local proxy scale/offset transform into an instance's 4x4 matrix.
function mulLocalScaleOffset(m, x0, sx, y0, sy, sz, dst, off) {
  const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
  const m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
  const m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
  const m12 = m[12], m13 = m[13], m14 = m[14], m15 = m[15];

  dst[off + 0] = m0 * sx;  dst[off + 1] = m1 * sx;  dst[off + 2] = m2 * sx;  dst[off + 3] = m3 * sx;
  dst[off + 4] = m4 * sy;  dst[off + 5] = m5 * sy;  dst[off + 6] = m6 * sy;  dst[off + 7] = m7 * sy;
  dst[off + 8] = m8 * sz;  dst[off + 9] = m9 * sz;  dst[off + 10] = m10 * sz; dst[off + 11] = m11 * sz;
  dst[off + 12] = m12 + m0 * x0 + m4 * y0;
  dst[off + 13] = m13 + m1 * x0 + m5 * y0;
  dst[off + 14] = m14 + m2 * x0 + m6 * y0;
  dst[off + 15] = m15 + m3 * x0 + m7 * y0;
}

// Precompute near-zone fence-wire proxy matrices (matching buildBarrierLod2FenceProxy height/overhang).
function buildFenceProxyArrays(pieceName, matrices, count) {
  const spec = BARRIER_LOD2_PROXY[pieceName];
  if (!spec || spec.kind !== 'fence') return null;
  const proxyMats = new Float32Array(count * 16);
  const proxyA = new Float32Array(count * 4);
  const proxyB = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const mOff = i << 4;
    const vOff = i << 2;
    mulLocalScaleOffset(
      matrices.subarray(mOff, mOff + 16),
      0, spec.sx || 1,
      spec.y0, spec.h,
      spec.len / 3.0,
      proxyMats, mOff,
    );
    proxyA[vOff] = 1; proxyA[vOff + 1] = 1; proxyA[vOff + 2] = 1; proxyA[vOff + 3] = 0;
    proxyB[vOff] = 1; proxyB[vOff + 1] = 1; proxyB[vOff + 2] = 1; proxyB[vOff + 3] = 0;
  }
  return { matrices: proxyMats, instA: proxyA, instB: proxyB };
}

// Allocate an InstancedMesh pool backed by a cloned BufferGeometry with dynamic aInstA / aInstB.
function makePool(primGeo, tris, material, cap, name, {
  receiveShadow = true,
  castShadow = false,
  customDepthMaterial = null,
} = {}) {
  const geo = primGeo.clone();
  const aArr = new Float32Array(cap * 4);
  const bArr = new Float32Array(cap * 4);
  const aAttr = new THREE.InstancedBufferAttribute(aArr, 4);
  const bAttr = new THREE.InstancedBufferAttribute(bArr, 4);
  aAttr.setUsage(THREE.DynamicDrawUsage);
  bAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aInstA', aAttr);
  geo.setAttribute('aInstB', bAttr);

  const im = new THREE.InstancedMesh(geo, material, cap);
  im.name = name;
  im.layers.set(0);
  im.frustumCulled = false;
  im.count = 0;
  im.visible = false;
  im.receiveShadow = receiveShadow;
  im.castShadow = castShadow;
  if (customDepthMaterial) im.customDepthMaterial = customDepthMaterial;
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.userData.kitTris = tris;

  return { mesh: im, geo, aAttr, bAttr, cap, tris, cursor: 0 };
}

function appendPool(pool, matrices, instA, instB, count, fadeVal = 0) {
  const avail = pool.cap - pool.cursor;
  if (avail <= 0 || count <= 0) return 0;
  const n = count < avail ? count : avail;
  const mOff = pool.cursor << 4;
  const vOff = pool.cursor << 2;
  if (n === count) {
    pool.mesh.instanceMatrix.array.set(matrices, mOff);
    pool.aAttr.array.set(instA, vOff);
    pool.bAttr.array.set(instB, vOff);
  } else {
    pool.mesh.instanceMatrix.array.set(matrices.subarray(0, n << 4), mOff);
    pool.aAttr.array.set(instA.subarray(0, n << 2), vOff);
    pool.bAttr.array.set(instB.subarray(0, n << 2), vOff);
  }
  if (fadeVal !== 0) {
    const bArr = pool.bAttr.array;
    for (let i = 0; i < n; i++) bArr[vOff + (i << 2) + 3] = fadeVal;
  }
  pool.cursor += n;
  return n;
}

// Partition sampled barrier runs into 240 m streaming zones, each containing 40 m single-side chunks.
function buildBarrierZones(sampledRuns) {
  const chunkMap = new Map();
  let totalInstances = 0;
  const maxPerPiece = new Map();
  let totalFence = 0;
  let hasSValues = false;

  for (const [pieceName, data] of Object.entries(sampledRuns)) {
    if (!data || !data.count || !BARRIER_SPECS[pieceName]) continue;
    const isFence = FENCE_PIECES.has(pieceName);
    const count = data.count;
    const mats = data.mats;
    const sVals = data.sValues;
    const sides = data.sides;
    if (sVals && sVals.length >= count) hasSValues = true;

    maxPerPiece.set(pieceName, (maxPerPiece.get(pieceName) || 0) + count);
    totalInstances += count;
    if (isFence) totalFence += count;

    for (let i = 0; i < count; i++) {
      const mOff = i << 4;
      const ox = mats[mOff + 12];
      const oy = mats[mOff + 13];
      const oz = mats[mOff + 14];
      const sVal = sVals ? sVals[i] : 0;
      const sBucket = sVals ? Math.floor(sVal / CHUNK_S) : `${Math.floor(ox / CHUNK_S)}_${Math.floor(oz / CHUNK_S)}`;
      const zBucket = sVals ? Math.floor(sVal / ZONE_S) : `${Math.floor(ox / ZONE_S)}_${Math.floor(oz / ZONE_S)}`;
      const side = sides ? sides[i] : 0;
      const key = `${sBucket}_${side}`;

      let ch = chunkMap.get(key);
      if (!ch) {
        ch = {
          id: key,
          zoneId: zBucket,
          minS: Infinity, maxS: -Infinity,
          minX: Infinity, minY: Infinity, minZ: Infinity,
          maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
          byPiece: new Map(),
          count: 0,
        };
        chunkMap.set(key, ch);
      }
      if (sVals) {
        if (sVal < ch.minS) ch.minS = sVal;
        if (sVal > ch.maxS) ch.maxS = sVal;
      }
      const pad = isFence ? 3.5 : 2.5;
      if (ox - pad < ch.minX) ch.minX = ox - pad;
      if (oy - 0.5 < ch.minY) ch.minY = oy - 0.5;
      if (oz - pad < ch.minZ) ch.minZ = oz - pad;
      if (ox + pad > ch.maxX) ch.maxX = ox + pad;
      if (oy + (isFence ? 3.6 : 1.4) > ch.maxY) ch.maxY = oy + (isFence ? 3.6 : 1.4);
      if (oz + pad > ch.maxZ) ch.maxZ = oz + pad;

      let bkt = ch.byPiece.get(pieceName);
      if (!bkt) {
        bkt = [];
        ch.byPiece.set(pieceName, bkt);
      }
      for (let k = 0; k < 16; k++) bkt.push(mats[mOff + k]);
      ch.count++;
    }
  }

  const zoneMap = new Map();
  const chunks = [];
  for (const c of chunkMap.values()) {
    const cx = 0.5 * (c.minX + c.maxX);
    const cy = 0.5 * (c.minY + c.maxY);
    const cz = 0.5 * (c.minZ + c.maxZ);
    const radius = Math.hypot(c.maxX - cx, c.maxY - cy, c.maxZ - cz);
    const blocks = [];
    for (const [pieceName, matList] of c.byPiece.entries()) {
      const count = matList.length >> 4;
      const matrices = new Float32Array(matList);
      const instA = new Float32Array(count * 4);
      const instB = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const o = i << 2;
        instA[o] = 1; instA[o + 1] = 1; instA[o + 2] = 1; instA[o + 3] = 0;
        instB[o] = 1; instB[o + 1] = 1; instB[o + 2] = 1; instB[o + 3] = 0;
      }
      const isFence = FENCE_PIECES.has(pieceName);
      const fenceProxy = isFence ? buildFenceProxyArrays(pieceName, matrices, count) : null;
      blocks.push({
        pieceName,
        isFence,
        matrices,
        instA,
        instB,
        fenceProxy,
        count,
      });
    }
    let hasSolid = false;
    let hasFence = false;
    for (let bi = 0; bi < blocks.length; bi++) {
      if (blocks[bi].isFence) hasFence = true;
      else hasSolid = true;
    }
    const chObj = {
      id: c.id,
      zoneId: c.zoneId,
      sphere: new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius),
      lodPad: Math.min(10, radius * 0.32),
      blocks,
      hasSolid,
      hasFence,
      count: c.count,
      curSLod: -1,
      prevSLod: -1,
      sFadeT: 0,
      curFLod: -1,
      prevFLod: -1,
      fFadeT: 0,
      packVis: 0,
      sFlag: 0,
      fShadow: 0,
      lastState: -1,
    };
    chunks.push(chObj);

    let z = zoneMap.get(c.zoneId);
    if (!z) {
      z = {
        id: c.zoneId,
        chunks: [],
        count: 0,
        minS: Infinity, maxS: -Infinity,
        minX: Infinity, minY: Infinity, minZ: Infinity,
        maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
        sCenter: 0,
        halfS: ZONE_S * 0.5,
        sphere: new THREE.Sphere(),
        meshSolid: null,
        meshFence: null,
        trisSolid: 0,
        trisFence: 0,
        built: false,
        uploaded: false,
        streamState: 0,
        lastNear: false,
      };
      zoneMap.set(c.zoneId, z);
    }
    z.chunks.push(chObj);
    z.count += c.count;
    if (c.minS < z.minS) z.minS = c.minS;
    if (c.maxS > z.maxS) z.maxS = c.maxS;
    if (c.minX < z.minX) z.minX = c.minX;
    if (c.minY < z.minY) z.minY = c.minY;
    if (c.minZ < z.minZ) z.minZ = c.minZ;
    if (c.maxX > z.maxX) z.maxX = c.maxX;
    if (c.maxY > z.maxY) z.maxY = c.maxY;
    if (c.maxZ > z.maxZ) z.maxZ = c.maxZ;
  }

  const zones = [];
  for (const z of zoneMap.values()) {
    const cx = 0.5 * (z.minX + z.maxX);
    const cy = 0.5 * (z.minY + z.maxY);
    const cz = 0.5 * (z.minZ + z.maxZ);
    const radius = Math.hypot(z.maxX - cx, z.maxY - cy, z.maxZ - cz);
    z.sphere.set(new THREE.Vector3(cx, cy, cz), radius);
    if (Number.isFinite(z.minS) && Number.isFinite(z.maxS)) {
      z.sCenter = 0.5 * (z.minS + z.maxS);
      z.halfS = Math.max(25, 0.5 * (z.maxS - z.minS));
    } else {
      z.sCenter = 0;
      z.halfS = 0;
    }
    zones.push(z);
  }

  return { zones, chunks, maxPerPiece, totalInstances, totalFence, hasSValues };
}

export function createBarriersRuntime({
  sampledRuns = {},
  materials = null,
  renderer = null,
  group = null,
  quality = 'high',
  isNight = false,
  isDusk = false,
  wet = 0,
  tracker = null,
  gpuUploader = null,
} = {}) {
  const kit = getProceduralKit();
  let curQuality = BARRIER_TIERS[quality] ? quality : 'high';
  const maxAniso = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : 4;
  const ownsMaterials = !materials;
  const kitMats = materials || createKitMaterials({
    instanced: true,
    night: isNight,
    dusk: isDusk,
    wet,
    aniso: Math.min(maxAniso, BARRIER_TIERS[curQuality].aniso),
  });

  const root = new THREE.Group();
  root.name = 'procedural-barriers';
  if (group) group.add(root);

  const { zones, chunks, maxPerPiece, totalInstances, totalFence } = buildBarrierZones(sampledRuns);

  const solidMat = kitMats.get(FAM.SOLID);
  const fenceMat = kitMats.get(FAM.FENCE);
  const fenceDepthMat = kitMats.getDepth(FAM.FENCE);

  // One cloned barrier solid material adding complementary 4x4 Bayer dither cross-fade via unused vInstB.a:
  //   vInstB.a == 0.0 -> fully opaque (no discard)
  //   vInstB.a >  0.0 -> incoming LOD fading in  (discard if bayer >=  vInstB.a)
  //   vInstB.a <  0.0 -> outgoing LOD fading out (discard if bayer <  -vInstB.a)
  // Shares kitMats' live uniform references (night, dusk, wet, time, noise textures) and compiles once in warmup.
  const ditherSolidMat = solidMat.clone();
  const baseSolidKey = typeof solidMat.customProgramCacheKey === 'function' ? solidMat.customProgramCacheKey.bind(solidMat) : null;
  const baseSolidCompile = typeof solidMat.onBeforeCompile === 'function' ? solidMat.onBeforeCompile.bind(solidMat) : null;
  ditherSolidMat.customProgramCacheKey = () => `${baseSolidKey ? baseSolidKey() : 'kit-solid'}-bardither-v1`;
  ditherSolidMat.onBeforeCompile = (sh, r) => {
    if (baseSolidCompile) baseSolidCompile(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      /* glsl */ `
        #include <clipping_planes_fragment>
        if (vInstB.a != 0.0) {
          int bCol = int(mod(floor(gl_FragCoord.x), 4.0));
          int bRow = int(mod(floor(gl_FragCoord.y), 4.0));
          int bIdx = bCol + bRow * 4;
          float bThr = (
            bIdx == 0 ? 0.5 : bIdx == 1 ? 8.5 : bIdx == 2 ? 2.5 : bIdx == 3 ? 10.5 :
            bIdx == 4 ? 12.5 : bIdx == 5 ? 4.5 : bIdx == 6 ? 14.5 : bIdx == 7 ? 6.5 :
            bIdx == 8 ? 3.5 : bIdx == 9 ? 11.5 : bIdx == 10 ? 1.5 : bIdx == 11 ? 9.5 :
            bIdx == 12 ? 15.5 : bIdx == 13 ? 7.5 : bIdx == 14 ? 13.5 : 5.5
          ) * 0.0625;
          if (vInstB.a > 0.0) {
            if (bThr >= vInstB.a) discard;
          } else {
            if (bThr < -vInstB.a) discard;
          }
        }
      `,
    );
  };

  // Dynamic InstancedMesh pools for high/ultra (LOD0 + LOD1 only — never LOD2 bare boxes!)
  const allPools = [];
  const solidPools = new Map();
  const solidShadowPools = new Map();
  const shadowMat = shadowOnlyMaterial();

  for (const [pieceName, cap] of maxPerPiece.entries()) {
    const piece = kit.pieces[pieceName];
    if (!piece || cap <= 0) continue;
    const lodArr = [null, null];
    for (let l = 0; l < 2; l++) {
      const prims = piece.lods[l];
      for (let pi = 0; pi < prims.length; pi++) {
        const pr = prims[pi];
        if (pr.family === FAM.SOLID) {
          const pool = makePool(
            pr.geometry, pr.tris, ditherSolidMat, cap,
            `kit_bar_${pieceName}_L${l}`,
            { receiveShadow: true, castShadow: false },
          );
          pool.lod = l;
          pool.isSolid = true;
          root.add(pool.mesh);
          allPools.push(pool);
          lodArr[l] = pool;

          // One fixed silhouette through visual LOD fades, including a distant TV camera.
          if (l === 1 && !FENCE_PIECES.has(pieceName)) {
            const sCap = Math.min(cap, 1024);
            const sPool = makePool(
              pr.geometry, pr.tris, shadowMat, sCap,
              `kit_bar_${pieceName}_L1_shd`,
              { receiveShadow: false, castShadow: false },
            );
            sPool.lod = 1;
            sPool.isSolidShadow = true;
            sPool.isWallShadow = WALL_SHADOW_PIECES.has(pieceName);
            root.add(sPool.mesh);
            allPools.push(sPool);
            solidShadowPools.set(pieceName, sPool);
          }
        }
      }
    }
    solidPools.set(pieceName, lodArr);
  }

  // Ultra fence wires are also selected in light space.
  const proxyFencePrim = buildBarrierLod2FenceProxy();
  const ownedGeos = [proxyFencePrim.geometry];

  const fenceShadowPool = totalFence > 0 ? makePool(
    proxyFencePrim.geometry, proxyFencePrim.tris, fenceMat,
    Math.min(totalFence, 1024),
    'kit_bar_fence_shadow',
    { receiveShadow: true, castShadow: false, customDepthMaterial: fenceDepthMat },
  ) : null;
  if (fenceShadowPool) {
    fenceShadowPool.isFenceShadow = true;
    root.add(fenceShadowPool.mesh);
    allPools.push(fenceShadowPool);
  }

  const nearFencePool = totalFence > 0 ? makePool(
    proxyFencePrim.geometry, proxyFencePrim.tris, fenceMat,
    totalFence,
    'kit_bar_near_fence',
    { receiveShadow: true, castShadow: false },
  ) : null;
  if (nearFencePool) {
    root.add(nearFencePool.mesh);
    allPools.push(nearFencePool);
  }

  // Build & GPU-upload full LOD1 baked meshes for every 240 m zone (used statically on med/low — zero LOD2 boxes!)
  const bakedDisposables = [];

  function buildZoneLod1(z) {
    if (z.built) return;
    z.built = true;
    const solidPrims = [];
    const fencePrims = [];

    for (let ci = 0; ci < z.chunks.length; ci++) {
      const blocks = z.chunks[ci].blocks;
      for (let bi = 0; bi < blocks.length; bi++) {
        const blk = blocks[bi];
        const piece = kit.pieces[blk.pieceName];
        if (!piece) continue;
        const l1 = piece.lods[1];
        if (!l1 || !l1.length) continue;

        for (let pi = 0; pi < l1.length; pi++) {
          const pr = l1[pi];
          const target = pr.family === FAM.FENCE ? fencePrims : (pr.family === FAM.SOLID ? solidPrims : null);
          if (!target) continue;
          const mats = blk.matrices;
          for (let k = 0; k < blk.count; k++) {
            target.push({
              geo: pr.geometry,
              matrix: mats.subarray(k << 4, (k << 4) + 16),
              tintA: DEF_TINT_A,
              tintB: DEF_TINT_B,
            });
          }
        }
      }
    }

    if (solidPrims.length) {
      const baked = mergeBakedPrims(solidPrims);
      if (baked) {
        const m = makeSingleInstancedMesh(baked, solidMat, `kit_bar_z${z.id}_L1_solid`, {
          receiveShadow: true,
          castShadow: false,
          frustumCulled: true,
        });
        m.visible = false;
        root.add(m);
        bakedDisposables.push(baked.geometry, m);
        z.meshSolid = m;
        z.trisSolid = baked.tris;
      }
    }
    if (fencePrims.length) {
      const baked = mergeBakedPrims(fencePrims);
      if (baked) {
        const m = makeSingleInstancedMesh(baked, fenceMat, `kit_bar_z${z.id}_L1_fence`, {
          receiveShadow: true,
          castShadow: false,
          frustumCulled: true,
        });
        m.visible = false;
        root.add(m);
        bakedDisposables.push(baked.geometry, m);
        z.meshFence = m;
        z.trisFence = baked.tris;
      }
    }
  }

  function uploadZoneLod1(z) {
    if (z.uploaded) return;
    z.uploaded = true;
    if (gpuUploader) {
      if (z.meshSolid) gpuUploader.uploadGeometry(z.meshSolid.geometry);
      if (z.meshFence) gpuUploader.uploadGeometry(z.meshFence.geometry);
    }
  }

  const streamer = createZoneStreamer({
    zones,
    buildZone: buildZoneLod1,
    uploadZone: uploadZoneLod1,
    budgetMs: 2.2,
    maxOpsPerFrame: 2,
  });

  function applyTierFlags() {
    const tier = BARRIER_TIERS[curQuality] || BARRIER_TIERS.high;
    const mode = isNight ? 'none' : tier.solidShadow;
    const allowFenceShadow = tier.fenceShadowDist > 0 && !isNight;
    for (let i = 0; i < allPools.length; i++) {
      const p = allPools[i];
      if (p.isSolidShadow) {
        p.mesh.castShadow = mode === 'all' || (mode === 'walls' && p.isWallShadow);
      } else if (p.isFenceShadow) {
        p.mesh.castShadow = allowFenceShadow;
      } else {
        p.mesh.castShadow = false;
      }
    }
  }
  applyTierFlags();

  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  const lastCamDir = new THREE.Vector3(0, 0, 0);
  const curCamDir = new THREE.Vector3();
  let lastShadowRevision = -1;
  let forceRepack = true;
  let staticModeSynced = false;
  let anyFading = false;

  const curStats = {
    chunksTotal: chunks.length,
    chunksVisible: 0,
    zonesTotal: zones.length,
    zonesVisible: 0,
    instancesTotal: totalInstances,
    instances: 0,
    tris: 0,
    shadowTris: 0,
    calls: 0,
    lodCounts: [0, 0, 0],
    quality: curQuality,
  };

  let poolCalls = 0, poolTris = 0, poolShadowTris = 0, poolInst = 0, poolChunks = 0;
  const poolLodCounts = [0, 0, 0];

  function syncModeVisibility() {
    const tier = BARRIER_TIERS[curQuality] || BARRIER_TIERS.high;
    const useStatic = tier.minLod >= 1;
    if (useStatic) {
      streamer.buildAll();
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (z.meshSolid) z.meshSolid.visible = true;
        if (z.meshFence) z.meshFence.visible = true;
      }
      for (let i = 0; i < allPools.length; i++) {
        const p = allPools[i];
        p.cursor = 0;
        p.mesh.count = 0;
        p.mesh.visible = false;
      }
      poolCalls = 0; poolTris = 0; poolShadowTris = 0; poolInst = 0; poolChunks = 0;
      poolLodCounts[0] = 0; poolLodCounts[1] = 0; poolLodCounts[2] = 0;
      anyFading = false;
    } else {
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (z.meshSolid) z.meshSolid.visible = false;
        if (z.meshFence) z.meshFence.visible = false;
      }
      // Keep dynamic InstancedMesh pools visible=true permanently on high/ultra;
      // Three.js WebGLRenderer.renderInstances early-returns on count===0 (0 draw calls, 0 vis_toggles).
      for (let i = 0; i < allPools.length; i++) {
        allPools[i].mesh.visible = true;
      }
    }
    staticModeSynced = true;
  }

  function prebuildAll() {
    // Prebuild and GPU-upload all static LOD1 zones + dynamic pool geometries behind the loading screen.
    streamer.buildAll();
    if (gpuUploader) {
      for (let i = 0; i < allPools.length; i++) {
        gpuUploader.uploadGeometry(allPools[i].geo);
      }
    }
    syncModeVisibility();
  }

  function chunkBlockTris(ch, isFence, lod) {
    let t = 0;
    for (let bi = 0; bi < ch.blocks.length; bi++) {
      const blk = ch.blocks[bi];
      if (blk.isFence !== isFence) continue;
      const arr = solidPools.get(blk.pieceName);
      if (arr && arr[lod]) t += blk.count * arr[lod].tris;
    }
    return t;
  }

  function update(dt, cam) {
    if (!cam || !zones.length) return;
    const tier = BARRIER_TIERS[curQuality] || BARRIER_TIERS.high;
    if (!staticModeSynced) syncModeVisibility();

    cam.updateMatrixWorld();
    projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);

    // 1. med / low: 100% static prebuilt LOD1 240 m zones (frustumCulled=true, 0 repacking, 0 pops!)
    if (tier.minLod >= 1) {
      let farCalls = 0, farTris = 0, farInst = 0, farChunks = 0, zonesVis = 0;
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (frustum.intersectsSphere(z.sphere)) {
          zonesVis++;
          farChunks += z.chunks.length;
          farInst += z.count;
          if (z.meshSolid) { farCalls++; farTris += z.trisSolid; }
          if (z.meshFence) { farCalls++; farTris += z.trisFence; }
        }
      }
      curStats.zonesVisible = zonesVis;
      curStats.chunksVisible = farChunks;
      curStats.instances = farInst;
      curStats.tris = farTris;
      curStats.shadowTris = 0;
      curStats.calls = farCalls;
      curStats.lodCounts[0] = 0;
      curStats.lodCounts[1] = farInst;
      curStats.lodCounts[2] = 0;
      curStats.quality = curQuality;
      forceRepack = false;
      return;
    }

    // 2. high / ultra: frustum + behind-mirror packed pools with LOD0 <-> LOD1 Bayer dither cross-fade + hysteresis
    const camPos = cam.position;
    const stepDt = Math.max(0, Math.min(0.1, dt || 0));
    const isCut = forceRepack || (tracker ? tracker.teleported : false);
    const allowSolidShadow = !isNight && tier.solidShadow !== 'none';
    const mode = isNight ? 'none' : tier.solidShadow;
    const fenceShadowDist = isNight ? 0 : tier.fenceShadowDist;
    const solidLod0 = tier.solidLod0 ?? tier.lod0;
    const fenceLod0 = tier.fenceLod0 ?? tier.lod0;

    cam.getWorldDirection(curCamDir);
    const volume = shadowVolumeFor(cam);
    const movedEnough = anyFading || isCut || volume?.revision !== lastShadowRevision ||
      camPos.distanceToSquared(lastCamPos) >= 1.0 || curCamDir.dot(lastCamDir) < 0.9994;

    if (movedEnough) {
      lastShadowRevision = volume?.revision;
      let chunkChanged = isCut || anyFading;
      let solidShadowChanged = false;
      let nextAnyFading = false;

      for (let ci = 0; ci < chunks.length; ci++) {
        const ch = chunks[ci];
        const cDist = ch.sphere.center.distanceTo(camPos);
        const edgeDist = Math.max(0, cDist - ch.sphere.radius);
        const lodDist = Math.max(0, cDist - ch.lodPad);
        const inFrust = frustum.intersectsSphere(ch.sphere);
        const packVis = (inFrust || edgeDist <= MIRROR_BEHIND_DIST) ? 1 : 0;

        let wantSLod;
        if (ch.curSLod < 0 || isCut) {
          wantSLod = lodDist < solidLod0 ? 0 : 1;
        } else if (ch.curSLod === 0) {
          wantSLod = lodDist > (solidLod0 + BARRIER_HYST) ? 1 : 0;
        } else {
          wantSLod = lodDist < solidLod0 ? 0 : 1;
        }

        let wantFLod;
        if (ch.curFLod < 0 || isCut) {
          wantFLod = lodDist < fenceLod0 ? 0 : 1;
        } else if (ch.curFLod === 0) {
          wantFLod = lodDist > (fenceLod0 + BARRIER_HYST) ? 1 : 0;
        } else {
          wantFLod = lodDist < fenceLod0 ? 0 : 1;
        }

        if (ch.curSLod < 0 || isCut) {
          ch.curSLod = wantSLod;
          ch.prevSLod = -1;
          ch.sFadeT = 0;
        } else if (wantSLod !== ch.curSLod) {
          const oldL = ch.curSLod;
          ch.prevSLod = oldL;
          ch.curSLod = wantSLod;
          ch.sFadeT = 0.001;
          chunkChanged = true;
          if (POPIN_AUDIT_ON && ch.hasSolid) {
            logPopinEvent({
              kind: 'lod_switch',
              cls: 'barrier',
              id: `bar_${ch.id}_solid`,
              pos: [ch.sphere.center.x, ch.sphere.center.y, ch.sphere.center.z],
              radius: ch.sphere.radius,
              height: 1.05,
              lodBefore: oldL,
              lodAfter: wantSLod,
              fadeSec: BARRIER_FADE_SEC,
              trisBefore: chunkBlockTris(ch, false, oldL),
              trisAfter: chunkBlockTris(ch, false, wantSLod),
            });
          }
        }

        if (ch.curFLod < 0 || isCut) {
          ch.curFLod = wantFLod;
          ch.prevFLod = -1;
          ch.fFadeT = 0;
        } else if (wantFLod !== ch.curFLod) {
          const oldL = ch.curFLod;
          ch.prevFLod = oldL;
          ch.curFLod = wantFLod;
          ch.fFadeT = 0.001;
          chunkChanged = true;
          if (POPIN_AUDIT_ON && ch.hasFence) {
            logPopinEvent({
              kind: 'lod_switch',
              cls: 'barrier',
              id: `bar_${ch.id}_fence`,
              pos: [ch.sphere.center.x, ch.sphere.center.y, ch.sphere.center.z],
              radius: ch.sphere.radius,
              height: 3.5,
              lodBefore: oldL,
              lodAfter: wantFLod,
              fadeSec: BARRIER_FADE_SEC,
              trisBefore: chunkBlockTris(ch, true, oldL),
              trisAfter: chunkBlockTris(ch, true, wantFLod),
            });
          }
        }

        if (ch.sFadeT > 0) {
          ch.sFadeT += stepDt / BARRIER_FADE_SEC;
          if (ch.sFadeT >= 1.0) {
            ch.sFadeT = 0;
            ch.prevSLod = -1;
          } else {
            nextAnyFading = true;
          }
          chunkChanged = true;
        }
        if (ch.fFadeT > 0) {
          ch.fFadeT += stepDt / BARRIER_FADE_SEC;
          if (ch.fFadeT >= 1.0) {
            ch.fFadeT = 0;
            ch.prevFLod = -1;
          } else {
            nextAnyFading = true;
          }
          chunkChanged = true;
        }

        const inLight = volume && volume.intersectsSphere(ch.sphere);
        const sFlag = allowSolidShadow && (volume ? inLight : edgeDist <= tier.shadowDist) ? 1 : 0;
        const fShadow = fenceShadowDist > 0 && (volume ? inLight : edgeDist <= fenceShadowDist) ? 1 : 0;

        const state = (packVis << 6) | (ch.curSLod << 4) | (ch.curFLod << 2) | (sFlag << 1) | fShadow;
        if (state !== ch.lastState) {
          if ((state ^ ch.lastState) === 2) solidShadowChanged = true;
          else chunkChanged = true;
          ch.lastState = state;
          ch.packVis = packVis;
          ch.sFlag = sFlag;
          ch.fShadow = fShadow;
        }
      }

      anyFading = nextAnyFading;
      lastCamPos.copy(camPos);
      lastCamDir.copy(curCamDir);
      forceRepack = false;

      if (chunkChanged || solidShadowChanged) {
        // A moving subject in a locked TV shot should never cause uploads
        // of the entire circuit's visual wall and fence buffers.
        for (let i = 0; i < allPools.length; i++) {
          if (chunkChanged || allPools[i].isSolidShadow) allPools[i].cursor = 0;
        }
        if (chunkChanged) {
          poolInst = 0;
          poolChunks = 0;
          poolLodCounts[0] = 0; poolLodCounts[1] = 0; poolLodCounts[2] = 0;
        }

        for (let ci = 0; ci < chunks.length; ci++) {
          const ch = chunks[ci];
          if (!ch.sFlag && (!chunkChanged || (!ch.packVis && !ch.fShadow))) continue;
          if (chunkChanged && ch.packVis) poolChunks++;

          const blocks = ch.blocks;
          for (let b = 0; b < blocks.length; b++) {
            const blk = blocks[b];
            if (!blk.isFence && ch.sFlag) {
              const sp = solidShadowPools.get(blk.pieceName);
              if (sp && (mode === 'all' || (mode === 'walls' && sp.isWallShadow))) {
                appendPool(sp, blk.matrices, blk.instA, blk.instB, blk.count);
              }
            }
            if (!chunkChanged || (!ch.packVis && !(blk.isFence && ch.fShadow))) continue;
            const lod = blk.isFence ? ch.curFLod : ch.curSLod;
            const prevLod = blk.isFence ? ch.prevFLod : ch.prevSLod;
            const fadeT = blk.isFence ? ch.fFadeT : ch.sFadeT;

            if (fadeT > 0 && prevLod >= 0 && prevLod !== lod) {
              const sArr = solidPools.get(blk.pieceName);
              if (sArr) {
                if (sArr[lod]) appendPool(sArr[lod], blk.matrices, blk.instA, blk.instB, blk.count, fadeT);
                if (sArr[prevLod]) appendPool(sArr[prevLod], blk.matrices, blk.instA, blk.instB, blk.count, -fadeT);
              }
            } else {
              const sArr = solidPools.get(blk.pieceName);
              const sPool = sArr ? sArr[lod] : null;
              if (sPool) appendPool(sPool, blk.matrices, blk.instA, blk.instB, blk.count, 0);
            }

            if (blk.isFence && blk.fenceProxy) {
              const fp = (ch.fShadow && fenceShadowPool) ? fenceShadowPool : nearFencePool;
              if (fp) appendPool(fp, blk.fenceProxy.matrices, blk.fenceProxy.instA, blk.fenceProxy.instB, blk.count, 0);
            }

            poolInst += blk.count;
            poolLodCounts[lod] += blk.count;
          }
        }

        poolCalls = 0;
        poolTris = 0;
        poolShadowTris = 0;
        for (let i = 0; i < allPools.length; i++) {
          const p = allPools[i];
          const active = p.cursor;
          p.mesh.count = active;
          if (active > 0) {
            if (chunkChanged || p.isSolidShadow) p.mesh.instanceMatrix.needsUpdate = true;
            if (chunkChanged && !p.isSolidShadow) {
              p.aAttr.needsUpdate = true;
              p.bAttr.needsUpdate = true;
            }
            poolCalls++;
            const t = active * p.tris;
            poolTris += t;
            if (p.mesh.castShadow) poolShadowTris += t;
          }
        }
      }
    }

    let zonesVis = 0;
    for (let i = 0; i < zones.length; i++) {
      if (frustum.intersectsSphere(zones[i].sphere)) zonesVis++;
    }
    curStats.zonesVisible = zonesVis;
    curStats.chunksVisible = poolChunks;
    curStats.instances = poolInst;
    curStats.tris = poolTris;
    curStats.shadowTris = poolShadowTris;
    curStats.calls = poolCalls;
    curStats.lodCounts[0] = poolLodCounts[0];
    curStats.lodCounts[1] = poolLodCounts[1];
    curStats.lodCounts[2] = 0;
    curStats.quality = curQuality;
  }

  function setQuality(q) {
    const next = BARRIER_TIERS[q] ? q : curQuality;
    if (next === curQuality) return curQuality;
    curQuality = next;
    if (ownsMaterials) kitMats.setAniso(Math.min(maxAniso, BARRIER_TIERS[curQuality].aniso));
    applyTierFlags();
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      ch.curSLod = -1;
      ch.prevSLod = -1;
      ch.sFadeT = 0;
      ch.curFLod = -1;
      ch.prevFLod = -1;
      ch.fFadeT = 0;
      ch.lastState = -1;
    }
    syncModeVisibility();
    forceRepack = true;
    return curQuality;
  }

  function stats() {
    return {
      calls: curStats.calls,
      tris: curStats.tris,
      shadowTris: curStats.shadowTris,
      instances: curStats.instances,
      instancesTotal: curStats.instancesTotal,
      chunksVisible: curStats.chunksVisible,
      chunksTotal: curStats.chunksTotal,
      zonesVisible: curStats.zonesVisible,
      zonesTotal: curStats.zonesTotal,
      lodCounts: [curStats.lodCounts[0], curStats.lodCounts[1], curStats.lodCounts[2]],
      quality: curQuality,
      streaming: streamer.stats(),
    };
  }

  function dispose() {
    for (let i = 0; i < allPools.length; i++) {
      allPools[i].mesh.dispose();
      allPools[i].geo.dispose();
    }
    allPools.length = 0;
    for (let i = 0; i < bakedDisposables.length; i++) {
      if (bakedDisposables[i] && typeof bakedDisposables[i].dispose === 'function') {
        bakedDisposables[i].dispose();
      }
    }
    bakedDisposables.length = 0;
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    ownedGeos.length = 0;
    solidPools.clear();
    solidShadowPools.clear();
    shadowMat.dispose();
    ditherSolidMat.dispose();
    if (ownsMaterials) kitMats.dispose();
    root.removeFromParent();
  }

  return { group: root, prebuildAll, update, setQuality, stats, dispose };
}
