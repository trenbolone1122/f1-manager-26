// Streamed GPU-resident zone + near-InstancedMesh WebGL2 runtime for procedural trackside structures.
// Architecture:
//   - All structure & 3D crowd instances are partitioned into 360 m spatial streaming zones along track s.
//   - Every zone is built & pre-uploaded to the GPU 8+ seconds ahead of the car in <= 2.4 ms frame slices
//     via createZoneStreamer() so no zone ever causes a frame hitch or close-range pop-in.
//   - Far horizon & behind-camera zones (up to 2,200 m ultra / 1,650 m high / 1,600 m med / 1,200 m low ahead,
//     600 / 450 / 400 / 300 m behind) render as 1 static GPU-resident baked LOD2 mesh (frustumCulled = true,
//     merging all structures + 32-tri stepped crowds, 0 per-frame repacking, instant rear-view presence).
//   - Only the 1-3 near/mid zones within zOpenDist switch from baked LOD2 to per-zone small-structure meshes
//     (LOD0/LOD1) + near hero InstancedMesh pools (grandstands, pit garages, 3D crowds).
//   - Every appear & LOD switch threshold keeps every structure <= ~40 px tall at 1080p (58 deg chase FOV).
//   - Dedicated light-volume shadow pools keep shadow triangles tightly bounded even while
//     visual LOD0/LOD1 extends out to 345-520 m.
import * as THREE from 'three';
import { shadowVolumeFor } from '../../look/shadow-volume.js';
import { FAM } from './ids.js';
import { getProceduralKit } from './index.js';
import { createKitMaterials } from './shaders.js';
import { getPitGarageGlb, createGarageMaterials } from './garage-glb.js';
import { getPitSkinForCircuit } from './pit-skins.js';
import { getSkinnedPitPieces } from './pitcomplex.js';
import { mergeBakedPrims, makeSingleInstancedMesh } from './merge.js';
import { createZoneStreamer } from './streamer.js';
import { POPIN_AUDIT_ON, logPopinEvent } from '../../perf/popin-hook.js';

const CHUNK_S = 24;  // 24 m single-side hero chunks inside opened zones
const ZONE_S = 360;  // 360 m GPU-resident spatial streaming zones

export const KIT_TIERS = Object.freeze({
  ultra: {
    // Full non-switching detail across the entire circuit (even after HERO_HEIGHT_SCALE 0.58x).
    minLod: 0, crowdMinLod: 1, allowGlass: true,
    lod0: 6000, lod1: 6000, zoneLod0Dist: 6000, zoneLod1Dist: 6000,
    ahead: 6000, behind: 6000, lod2: 6000,
    crowdLod0: 0, crowdLod1: 6000, crowdMax: 6000,
    shadows: true, shadowDist: 48, minorShadows: false, standShadows: true, aniso: 8,
  },
  high: {
    // Full non-switching detail across the entire circuit (6000 * 0.58 = 3480 m > full circuit chord):
    //   pit garages, grandstands, small structures at LOD0 and 3D seated spectators at LOD1 — zero mid-view LOD switches.
    minLod: 0, crowdMinLod: 1, allowGlass: true,
    lod0: 6000, lod1: 6000, zoneLod0Dist: 6000, zoneLod1Dist: 6000,
    ahead: 6000, behind: 6000, lod2: 6000,
    crowdLod0: 0, crowdLod1: 6000, crowdMax: 6000,
    shadows: true, shadowDist: 42, minorShadows: false, standShadows: true, aniso: 8,
  },
  med: {
    // Locks minLod=1 (consistent GLB LOD1 garages + LOD1 grandstands + LOD1 3D crowd) across the entire circuit.
    minLod: 1, crowdMinLod: 1, allowGlass: false,
    lod0: 0, lod1: 6000, zoneLod0Dist: 0, zoneLod1Dist: 6000,
    ahead: 6000, behind: 6000, lod2: 6000,
    crowdLod0: 0, crowdLod1: 6000, crowdMax: 6000,
    shadows: true, shadowDist: 32, minorShadows: false, standShadows: false, aniso: 4,
  },
  low: {
    // Prebuilt baked zones across the entire circuit with frustum culling and zero mid-drive vis toggles.
    minLod: 2, crowdMinLod: 2, allowGlass: false,
    lod0: 0, lod1: 0, zoneLod0Dist: 0, zoneLod1Dist: 0,
    ahead: 6000, behind: 6000, lod2: 6000,
    crowdLod0: 0, crowdLod1: 0, crowdMax: 6000,
    shadows: false, shadowDist: 0, minorShadows: false, standShadows: false, aniso: 2,
  },
});

const HERO_HEIGHT_SCALE = Object.freeze({
  grandstand_bay_22: 1.00,
  grandstand_bay_12_roof: 0.76,
  pit_garage_bay: 0.70,
  pit_end_bay: 0.70,
  grandstand_bay_12: 0.58,
  crowd_block_a: 1.00,
  crowd_block_b: 1.00,
});

// No close-range LOD0 cap: pit garages keep consistent GLB detail across the entire visibility window.
const HERO_LOD0_MAX = Object.freeze({});

const INSTANCED_HERO = new Set([
  'grandstand_bay_22',
  'grandstand_bay_12_roof',
  'grandstand_bay_12',
  'pit_garage_bay',
  'pit_end_bay',
  'crowd_block_a',
  'crowd_block_b',
]);

const CROWD_PIECES = new Set(['crowd_block_a', 'crowd_block_b']);

const MAJOR_SHADOW_PIECES = new Set([
  'grandstand_bay_22', 'grandstand_bay_12_roof', 'grandstand_bay_12',
  'pit_garage_bay', 'pit_end_bay', 'race_control_tower',
  'pit_bay_skin_crown', 'pit_end_skin_crown',
  'start_gantry_tower', 'start_gantry_span', 'start_light_rig',
  'banner_gantry_tower', 'banner_gantry_span',
]);

// Partition all structure & crowd instances into 360 m streaming zones + nested 24 m hero chunks.
function buildStructureZones(instances, kitPieces, hasGarageGlb = false) {
  const zoneMap = new Map();
  const maxPerPiece = new Map();
  let totalInstances = 0;
  let heroInstCount = 0;

  for (let i = 0; i < instances.length; i++) {
    const inst = instances[i];
    const piece = inst && kitPieces[inst.piece];
    if (!piece) continue;
    totalInstances++;

    const s = inst.s || 0;
    const zKey = Math.floor(s / ZONE_S);
    let z = zoneMap.get(zKey);
    if (!z) {
      z = {
        id: zKey,
        minS: Infinity, maxS: -Infinity,
        minX: Infinity, minY: Infinity, minZ: Infinity,
        maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
        sCenter: 0, halfS: ZONE_S * 0.5,
        sphere: new THREE.Sphere(),
        allRaw: [],
        smallMajRaw: [],
        smallMinRaw: [],
        facadeRaw: [],
        glassRaw: [],
        heroChunkMap: new Map(),
        heroChunks: [],
        count: 0,
        smallCount: 0,
        // Lazy-built GPU-resident zone meshes
        meshLod2: null,
        meshFacade: null,
        meshGlass: null,
        meshSmallLod0Maj: null,
        meshSmallLod0Min: null,
        meshSmallLod1Maj: null,
        meshSmallLod1Min: null,
        builtBase: false,
        builtLod0: false,
        uploadedBase: false,
        uploadedLod0: false,
        streamState: 0,
        lastOpened: undefined,
      };
      zoneMap.set(zKey, z);
    }

    const m = inst.matrix;
    const ox = m[12], oy = m[13], oz = m[14];
    const r = Math.min(20, inst.radius || 14);
    if (s < z.minS) z.minS = s;
    if (s > z.maxS) z.maxS = s;
    if (ox - r < z.minX) z.minX = ox - r;
    if (oy - 3 < z.minY) z.minY = oy - 3;
    if (oz - r < z.minZ) z.minZ = oz - r;
    if (ox + r > z.maxX) z.maxX = ox + r;
    if (oy + r + 8 > z.maxY) z.maxY = oy + r + 8;
    if (oz + r > z.maxZ) z.maxZ = oz + r;

    const tA = inst.tintA || [0.75, 0.14, 0.14, 0.25];
    const tB = inst.tintB || [0.85, 0.85, 0.85, 0.0];
    const rec = { piece: inst.piece, matrix: m, tintA: tA, tintB: tB };
    z.allRaw.push(rec);
    z.count++;

    // Collect FACADE and GLASS primitives per zone (locks window visibility to building visibility!)
    // Skip procedural facade/glass for GLB-replaced pit garage bays so they never z-fight with GLB surfaces.
    const skipProcPitFacade = hasGarageGlb && (inst.piece === 'pit_garage_bay' || inst.piece === 'pit_end_bay');
    if (!skipProcPitFacade) {
      const lod0Prims = piece.lods[0];
      for (let p = 0; p < lod0Prims.length; p++) {
        const pr = lod0Prims[p];
        if (pr.family === FAM.FACADE) {
          z.facadeRaw.push({ geo: pr.geometry, matrix: m, tintA: tA, tintB: tB });
        } else if (pr.family === FAM.GLASS) {
          z.glassRaw.push({ geo: pr.geometry, matrix: m, tintA: tA, tintB: tB });
        }
      }
    }

    if (INSTANCED_HERO.has(inst.piece)) {
      heroInstCount++;
      const sBucket = Math.floor(s / CHUNK_S);
      const dSide = inst.category === 'grandstands' ? (m[8] * 10 + m[10] >= 0 ? 1 : 2) : 3;
      const cKey = `${sBucket}_${dSide}`;
      let ch = z.heroChunkMap.get(cKey);
      if (!ch) {
        ch = {
          id: cKey,
          minX: Infinity, minY: Infinity, minZ: Infinity,
          maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
          byPiece: new Map(),
        };
        z.heroChunkMap.set(cKey, ch);
      }
      const cr = Math.min(16, inst.radius || 12);
      if (ox - cr < ch.minX) ch.minX = ox - cr;
      if (oy - 2 < ch.minY) ch.minY = oy - 2;
      if (oz - cr < ch.minZ) ch.minZ = oz - cr;
      if (ox + cr > ch.maxX) ch.maxX = ox + cr;
      if (oy + cr > ch.maxY) ch.maxY = oy + cr;
      if (oz + cr > ch.maxZ) ch.maxZ = oz + cr;

      let bkt = ch.byPiece.get(inst.piece);
      if (!bkt) {
        bkt = { mat: [], a: [], b: [] };
        ch.byPiece.set(inst.piece, bkt);
      }
      for (let k = 0; k < 16; k++) bkt.mat.push(m[k]);
      bkt.a.push(tA[0], tA[1], tA[2], tA[3]);
      bkt.b.push(tB[0], tB[1], tB[2], tB[3]);
    } else {
      z.smallCount++;
      if (MAJOR_SHADOW_PIECES.has(inst.piece)) z.smallMajRaw.push(rec);
      else z.smallMinRaw.push(rec);
    }
  }

  const zones = [];
  const allHeroChunks = [];

  for (const z of zoneMap.values()) {
    const cx = 0.5 * (z.minX + z.maxX);
    const cy = 0.5 * (z.minY + z.maxY);
    const cz = 0.5 * (z.minZ + z.maxZ);
    const radius = Math.hypot(z.maxX - cx, z.maxY - cy, z.maxZ - cz);
    z.sphere.set(new THREE.Vector3(cx, cy, cz), radius);
    z.sCenter = 0.5 * (z.minS + z.maxS);
    z.halfS = Math.max(30, 0.5 * (z.maxS - z.minS));

    for (const c of z.heroChunkMap.values()) {
      const hcx = 0.5 * (c.minX + c.maxX);
      const hcy = 0.5 * (c.minY + c.maxY);
      const hcz = 0.5 * (c.minZ + c.maxZ);
      const hrad = Math.hypot(c.maxX - hcx, c.maxY - hcy, c.maxZ - hcz);
      const blocks = [];
      let maxHeightScale = 0;
      let minLod0Max = Infinity;
      for (const [pieceName, bkt] of c.byPiece.entries()) {
        const count = bkt.mat.length >> 4;
        const isCrowd = CROWD_PIECES.has(pieceName);
        if (!isCrowd) {
          const sc = HERO_HEIGHT_SCALE[pieceName] ?? 1.0;
          if (sc > maxHeightScale) maxHeightScale = sc;
          const capDist = HERO_LOD0_MAX[pieceName];
          if (capDist && capDist < minLod0Max) minLod0Max = capDist;
        }
        blocks.push({
          pieceName,
          isCrowd,
          isMajorShadow: MAJOR_SHADOW_PIECES.has(pieceName),
          isStand: pieceName.startsWith('grandstand_'),
          matrices: new Float32Array(bkt.mat),
          instA: new Float32Array(bkt.a),
          instB: new Float32Array(bkt.b),
          count,
        });
        maxPerPiece.set(pieceName, (maxPerPiece.get(pieceName) || 0) + count);
      }
      let idHash = 0;
      for (let hi = 0; hi < c.id.length; hi++) idHash = ((idHash * 31) + c.id.charCodeAt(hi)) | 0;
      const chObj = {
        id: c.id,
        idHash: idHash < 0 ? -idHash : idHash,
        sphere: new THREE.Sphere(new THREE.Vector3(hcx, hcy, hcz), hrad),
        lodPad: Math.min(11, hrad * 0.36),
        heightScale: maxHeightScale || 1.0,
        lod0Max: Number.isFinite(minLod0Max) ? minLod0Max : 0,
        blocks,
        lastState: -1,
      };
      z.heroChunks.push(chObj);
      allHeroChunks.push(chObj);
    }
    z.heroChunkMap = null;
    zones.push(z);
  }

  return { zones, allHeroChunks, maxPerPiece, totalInstances, heroInstCount };
}

function makeHeroPool(primGeo, tris, material, cap, name, meta) {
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
  im.receiveShadow = true;
  im.castShadow = false;
  im.userData.kitLod = meta.lod;
  im.userData.kitCrowd = meta.isCrowd;
  im.userData.kitStand = meta.isStand;
  im.userData.kitMajorShadow = meta.isMajorShadow;
  im.userData.kitIsShadowPool = !!meta.isShadowPool;
  im.userData.kitTris = tris;
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  return { mesh: im, geo, aAttr, bAttr, cap, cursor: 0 };
}

function appendHeroPool(pool, blk) {
  if (!pool) return 0;
  const next = pool.cursor + blk.count;
  if (next > pool.cap) return 0;
  const matOff = pool.cursor << 4;
  const vecOff = pool.cursor << 2;
  pool.mesh.instanceMatrix.array.set(blk.matrices, matOff);
  pool.aAttr.array.set(blk.instA, vecOff);
  pool.bAttr.array.set(blk.instB, vecOff);
  pool.cursor = next;
  if (pool.companion) appendHeroPool(pool.companion, blk);
  return blk.count;
}

export function createProceduralStructures({
  renderer = null,
  track = null,
  group = null,
  quality = 'high',
  isNight = false,
  isDusk = false,
  wet = 0,
  categories = ['gantries', 'pitBuilding', 'raceControl', 'grandstands'],
  tracker = null,
  gpuUploader = null,
} = {}) {
  const kit = getProceduralKit();
  const circuitId = (track && ((track.scenery && track.scenery.id) || (track.circuit && track.circuit.id))) || '';
  const pitSkin = getPitSkinForCircuit(circuitId);
  const skinnedPit = getSkinnedPitPieces(pitSkin);
  const pieces = skinnedPit ? { ...kit.pieces, ...skinnedPit } : kit.pieces;

  let curQuality = KIT_TIERS[quality] ? quality : 'high';
  const maxAniso = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : 4;
  const kitMats = createKitMaterials({
    instanced: true,
    night: isNight,
    dusk: isDusk,
    wet,
    aniso: Math.min(maxAniso, KIT_TIERS[curQuality].aniso),
    quality: curQuality,
  });
  const garageGlb = getPitGarageGlb();
  const garageMats = garageGlb
    ? createGarageMaterials({
        instanced: true,
        night: isNight,
        dusk: isDusk,
        wet,
        aniso: Math.min(maxAniso, KIT_TIERS[curQuality].aniso),
        skin: pitSkin,
      })
    : null;
  const materialsApi = garageMats
    ? {
        ...kitMats,
        setEnv(env) {
          kitMats.setEnv(env);
          garageMats.setEnv(env);
        },
      }
    : kitMats;

  const allowedCats = new Set(categories);
  const rawInstances = (track && track.scenery && track.scenery.propLayout && track.scenery.propLayout.instances) || [];
  const filtered = [];
  for (let i = 0; i < rawInstances.length; i++) {
    const inst = rawInstances[i];
    if (!inst || !allowedCats.has(inst.category)) continue;
    filtered.push(inst);
    // Attach matching regional roofline & signage-band architectural crown in static zone mesh (0 extra draw calls!)
    if (skinnedPit && (inst.piece === 'pit_garage_bay' || inst.piece === 'pit_end_bay')) {
      filtered.push({
        ...inst,
        piece: inst.piece === 'pit_garage_bay' ? 'pit_bay_skin_crown' : 'pit_end_skin_crown',
      });
    }
  }
  const effTrackLen = (tracker && track && track.path) ? track.path.length : 0;

  const root = new THREE.Group();
  root.name = 'procedural-structures';
  if (group) group.add(root);

  const { zones, allHeroChunks, maxPerPiece, totalInstances } = buildStructureZones(filtered, pieces, !!garageGlb);
  const solidMat = kitMats.get(FAM.SOLID);
  const facadeMat = kitMats.get(FAM.FACADE);
  const glassMat = kitMats.get(FAM.GLASS);

  // Hero pools partition each piece between visual-only and light-volume instances.
  const pools = new Map();       // pieceName -> [poolL0, poolL1, poolL2]
  const shadowPools = new Map(); // pieceName -> [shdPoolL0, shdPoolL1]
  const allHeroPools = [];

  const extraCrowdCap = maxPerPiece.get('crowd_block_b') || 0;
  for (const [pieceName, baseCap] of maxPerPiece.entries()) {
    const piece = pieces[pieceName];
    if (!piece || baseCap <= 0) continue;
    const isCrowd = CROWD_PIECES.has(pieceName);
    const isMajorShadow = MAJOR_SHADOW_PIECES.has(pieceName);
    const isStand = pieceName.startsWith('grandstand_');
    const lodPools = [null, null, null];
    const shdLodPools = [null, null];

    for (let l = 0; l < 3; l++) {
      // Keep both seating plans in 3D. Only the distant strips share a pool.
      if (pieceName === 'crowd_block_b' && l === 2 && maxPerPiece.has('crowd_block_a')) continue;
      const cap = (pieceName === 'crowd_block_a' && l === 2) ? (baseCap + extraCrowdCap) : baseCap;

      // Blender-modelled pit_garage_bay (LOD0/LOD1) & pit_end_bay sharing 1 2048px atlas (LOD2 keeps procedural box shell)
      if (garageGlb && garageMats && l <= 1 && (pieceName === 'pit_garage_bay' || pieceName === 'pit_end_bay')) {
        const glbLod = pieceName === 'pit_garage_bay'
          ? (l === 0 ? garageGlb.lod0 : garageGlb.lod1)
          : garageGlb.endBay;
        if (glbLod && glbLod.main) {
          const pool = makeHeroPool(glbLod.main.geometry, glbLod.main.tris, garageMats.main, cap, `kit_${pieceName}_GLB_LOD${l}`, {
            lod: l, isCrowd: false, isStand: false, isMajorShadow, isShadowPool: false,
          });
          root.add(pool.mesh);
          allHeroPools.push(pool);
          lodPools[l] = pool;
          if (gpuUploader) gpuUploader.uploadGeometry(pool.geo);

          let emPool = null;
          if (glbLod.emissive) {
            emPool = makeHeroPool(glbLod.emissive.geometry, glbLod.emissive.tris, garageMats.emissive, cap, `kit_${pieceName}_GLB_LOD${l}_em`, {
              lod: l, isCrowd: false, isStand: false, isMajorShadow: false, isShadowPool: false,
            });
            emPool.mesh.receiveShadow = false;
            emPool.mesh.renderOrder = 1;
            root.add(emPool.mesh);
            allHeroPools.push(emPool);
            pool.companion = emPool;
            if (gpuUploader) gpuUploader.uploadGeometry(emPool.geo);
          }

          if (isMajorShadow) {
            const sCap = cap;
            const sPool = makeHeroPool(glbLod.main.geometry, glbLod.main.tris, garageMats.main, sCap, `kit_${pieceName}_GLB_LOD${l}_shd`, {
              lod: l, isCrowd: false, isStand: false, isMajorShadow: true, isShadowPool: true,
            });
            root.add(sPool.mesh);
            allHeroPools.push(sPool);
            sPool.companion = emPool;
            shdLodPools[l] = sPool;
            if (gpuUploader) gpuUploader.uploadGeometry(sPool.geo);
          }
          continue;
        }
      }

      const prims = piece.lods[l];
      for (let pi = 0; pi < prims.length; pi++) {
        const prim = prims[pi];
        if (prim.family !== FAM.SOLID) continue;
        const pool = makeHeroPool(prim.geometry, prim.tris, solidMat, cap, `kit_${pieceName}_LOD${l}`, {
          lod: l, isCrowd, isStand, isMajorShadow, isShadowPool: false,
        });
        root.add(pool.mesh);
        allHeroPools.push(pool);
        lodPools[l] = pool;

        if (!isCrowd && isMajorShadow && l <= 1) {
          const sCap = cap;
          const sPool = makeHeroPool(prim.geometry, prim.tris, solidMat, sCap, `kit_${pieceName}_LOD${l}_shd`, {
            lod: l, isCrowd: false, isStand, isMajorShadow: true, isShadowPool: true,
          });
          root.add(sPool.mesh);
          allHeroPools.push(sPool);
          shdLodPools[l] = sPool;
        }
        break;
      }
    }
    pools.set(pieceName, lodPools);
    if (shdLodPools[0] || shdLodPools[1]) shadowPools.set(pieceName, shdLodPools);
  }

  // Lazy per-zone mesh baking & GPU pre-upload
  const zoneDisposables = [];

  function collectSolidPrims(rawList, lod) {
    const out = [];
    for (let i = 0; i < rawList.length; i++) {
      const rec = rawList[i];
      const piece = pieces[rec.piece];
      if (!piece) continue;
      const prims = piece.lods[lod];
      for (let p = 0; p < prims.length; p++) {
        if (prims[p].family === FAM.SOLID) {
          out.push({ geo: prims[p].geometry, matrix: rec.matrix, tintA: rec.tintA, tintB: rec.tintB });
        }
      }
    }
    return out;
  }

  function bakeZoneMesh(prims, mat, name, receiveShadow = true) {
    if (!prims || !prims.length) return null;
    const baked = mergeBakedPrims(prims);
    if (!baked) return null;
    const m = makeSingleInstancedMesh(baked, mat, name, {
      receiveShadow,
      castShadow: false,
      frustumCulled: true,
    });
    m.visible = false;
    root.add(m);
    zoneDisposables.push(baked.geometry, m);
    return m;
  }

  function buildZoneMeshes(z) {
    if (!z.builtBase) {
      z.builtBase = true;
      z.meshLod2 = bakeZoneMesh(collectSolidPrims(z.allRaw, 2), solidMat, `kit_zone${z.id}_L2`, true);
      z.meshFacade = bakeZoneMesh(z.facadeRaw, facadeMat, `kit_zone${z.id}_facade`, true);
      z.meshGlass = bakeZoneMesh(z.glassRaw, glassMat, `kit_zone${z.id}_glass`, false);
      z.meshSmallLod1Maj = bakeZoneMesh(collectSolidPrims(z.smallMajRaw, 1), solidMat, `kit_zone${z.id}_L1_maj`, true);
      z.meshSmallLod1Min = bakeZoneMesh(collectSolidPrims(z.smallMinRaw, 1), solidMat, `kit_zone${z.id}_L1_min`, true);
    }
    const tier = KIT_TIERS[curQuality] || KIT_TIERS.high;
    if (tier.minLod === 0 && !z.builtLod0) {
      z.builtLod0 = true;
      z.meshSmallLod0Maj = bakeZoneMesh(collectSolidPrims(z.smallMajRaw, 0), solidMat, `kit_zone${z.id}_L0_maj`, true);
      z.meshSmallLod0Min = bakeZoneMesh(collectSolidPrims(z.smallMinRaw, 0), solidMat, `kit_zone${z.id}_L0_min`, true);
    }
  }

  function uploadZoneMeshes(z) {
    if (!z.uploadedBase) {
      z.uploadedBase = true;
      if (gpuUploader) {
        if (z.meshLod2) gpuUploader.uploadGeometry(z.meshLod2.geometry);
        if (z.meshFacade) gpuUploader.uploadGeometry(z.meshFacade.geometry);
        if (z.meshGlass) gpuUploader.uploadGeometry(z.meshGlass.geometry);
        if (z.meshSmallLod1Maj) gpuUploader.uploadGeometry(z.meshSmallLod1Maj.geometry);
        if (z.meshSmallLod1Min) gpuUploader.uploadGeometry(z.meshSmallLod1Min.geometry);
      }
    }
    if (z.builtLod0 && !z.uploadedLod0) {
      z.uploadedLod0 = true;
      if (gpuUploader) {
        if (z.meshSmallLod0Maj) gpuUploader.uploadGeometry(z.meshSmallLod0Maj.geometry);
        if (z.meshSmallLod0Min) gpuUploader.uploadGeometry(z.meshSmallLod0Min.geometry);
      }
    }
  }

  const streamer = createZoneStreamer({
    zones,
    buildZone: buildZoneMeshes,
    uploadZone: uploadZoneMeshes,
    budgetMs: 2.4,
    maxOpsPerFrame: 2,
  });

  function applyTierFlags() {
    const tier = KIT_TIERS[curQuality] || KIT_TIERS.high;
    const allow = tier.shadows && !isNight;
    for (let i = 0; i < allHeroPools.length; i++) {
      const im = allHeroPools[i].mesh;
      const u = im.userData;
      if (u.kitIsShadowPool) {
        im.castShadow = allow && u.kitLod === tier.minLod && (!u.kitStand || tier.standShadows);
      } else {
        im.castShadow = false;
      }
    }
    // If upgrading to high/ultra, allow streamer to build LOD0 small meshes for already-resident zones
    if (tier.minLod === 0) {
      let dirty = false;
      for (let i = 0; i < zones.length; i++) {
        if (!zones[i].builtLod0) {
          zones[i].streamState = 0;
          dirty = true;
        }
      }
      if (dirty) streamer.recount();
    }
  }
  applyTierFlags();

  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  const lastCamDir = new THREE.Vector3(0, 0, 0);
  const curCamDir = new THREE.Vector3();
  let lastShadowRevision = -1;
  const openedZones = [];
  let forceRepack = true;
  let elapsed = 0;
  let crowdDensity = 1.0;

  const curStats = {
    chunksTotal: allHeroChunks.length,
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

  let heroCalls = 0, heroTris = 0, heroShadowTris = 0, heroInst = 0, heroChunksVis = 0;
  const heroLodCounts = [0, 0, 0];

  function hideSmallZone(z) {
    if (z.meshSmallLod0Maj) { z.meshSmallLod0Maj.visible = false; z.meshSmallLod0Maj.castShadow = false; }
    if (z.meshSmallLod0Min) { z.meshSmallLod0Min.visible = false; z.meshSmallLod0Min.castShadow = false; }
    if (z.meshSmallLod1Maj) { z.meshSmallLod1Maj.visible = false; z.meshSmallLod1Maj.castShadow = false; }
    if (z.meshSmallLod1Min) { z.meshSmallLod1Min.visible = false; z.meshSmallLod1Min.castShadow = false; }
  }

  function prebuildAll() {
    streamer.buildAll();
    if (gpuUploader) {
      for (let i = 0; i < allHeroPools.length; i++) {
        gpuUploader.uploadGeometry(allHeroPools[i].geo);
      }
    }
  }

  function update(dt, cam) {
    if (dt > 0 && dt < 1) {
      elapsed += dt;
      kitMats.setTime(elapsed);
    }
    if (!cam || !zones.length) return;

    const tier = KIT_TIERS[curQuality] || KIT_TIERS.high;
    const camPos = cam.position;
    const camS = tracker ? tracker.s : 0;
    const speedS = tracker ? tracker.speedS : 95;
    const syncVisible = forceRepack || (tracker ? tracker.teleported : true);

    // 1. Ensure all zones are built & GPU-resident (instant no-op once prebuildAll() has run behind loading screen)
    streamer.step({
      camPos,
      camS,
      speedS,
      trackLen: effTrackLen,
      aheadDist: tier.ahead,
      behindDist: tier.behind,
      radialDist: tier.lod2,
      syncVisible,
    });

    cam.updateMatrixWorld();
    projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);

    const volume = shadowVolumeFor(cam);
    const allowShadows = tier.shadows && !isNight;
    const useLowOnly = curQuality === 'low';

    openedZones.length = 0;
    let zoneCalls = 0, zoneTris = 0, zoneShadowTris = 0, zoneInst = 0, zonesVis = 0;
    let zoneLod0Count = 0, zoneLod1Count = 0, zoneLod2Count = 0;
    let nearChanged = forceRepack;

    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const zInFrust = frustum.intersectsSphere(z.sphere);
      if (z.meshFacade) {
        z.meshFacade.visible = true;
        if (zInFrust) { zoneCalls++; zoneTris += z.meshFacade.userData.kitTris; }
      }
      if (z.meshGlass) {
        z.meshGlass.visible = tier.allowGlass;
        if (tier.allowGlass && zInFrust) { zoneCalls++; zoneTris += z.meshGlass.userData.kitTris; }
      }

      const centerDist = z.sphere.center.distanceTo(camPos);
      const zEdgeDist = Math.max(0, centerDist - z.sphere.radius);
      // Keep every zone permanently opened on med/high/ultra (frustumCulled static zone meshes + frustum-packed hero pools)
      // so no zone ever toggles visible or swaps meshLod2 <-> detailed geometry during driving or watching.
      const isOpened = !useLowOnly;

      if (isOpened !== z.lastOpened) {
        if (POPIN_AUDIT_ON && z.lastOpened !== undefined) {
          const prevOpen = !!z.lastOpened;
          const tL2 = z.meshLod2 ? (z.meshLod2.userData.kitTris || 0) : 0;
          const tNear = (z.meshSmallLod0Maj ? (z.meshSmallLod0Maj.userData.kitTris || 0) : 0) +
            (z.meshSmallLod0Min ? (z.meshSmallLod0Min.userData.kitTris || 0) : 0);
          logPopinEvent({
            kind: 'lod_switch',
            cls: 'structure_zone',
            id: `zone_${i}_s${Math.round(z.sCenter || 0)}`,
            pos: [z.sphere.center.x, z.sphere.center.y, z.sphere.center.z],
            radius: Math.min(35, z.sphere.radius),
            height: 12,
            lodBefore: prevOpen ? 1 : 2,
            lodAfter: isOpened ? 1 : 2,
            trisBefore: prevOpen ? tNear : tL2,
            trisAfter: isOpened ? tNear : tL2,
          });
        }
        z.lastOpened = isOpened;
        nearChanged = true;
      }

      if (!isOpened) {
        hideSmallZone(z);
        if (z.meshLod2) {
          z.meshLod2.visible = true;
          if (zInFrust) {
            zonesVis++;
            zoneCalls++;
            zoneTris += z.meshLod2.userData.kitTris;
            zoneInst += z.count;
            zoneLod2Count += z.count;
          }
        }
      } else {
        if (z.meshLod2) z.meshLod2.visible = false;
        openedZones.push(z);
        if (zInFrust) zonesVis++;

        // Ensure LOD0 small meshes exist synchronously if tier was upgraded at runtime
        if (tier.minLod === 0 && !z.builtLod0) {
          buildZoneMeshes(z);
          uploadZoneMeshes(z);
        }

        const useSmallLod0 = tier.minLod === 0;
        const castSmallShadow = allowShadows && (volume ? volume.intersectsSphere(z.sphere) : zEdgeDist <= tier.shadowDist);

        if (useSmallLod0) {
          if (z.meshSmallLod1Maj) { z.meshSmallLod1Maj.visible = false; z.meshSmallLod1Maj.castShadow = false; }
          if (z.meshSmallLod1Min) { z.meshSmallLod1Min.visible = false; z.meshSmallLod1Min.castShadow = false; }
          if (z.meshSmallLod0Maj) {
            z.meshSmallLod0Maj.visible = true;
            z.meshSmallLod0Maj.castShadow = castSmallShadow;
            if (zInFrust) {
              zoneCalls++;
              zoneTris += z.meshSmallLod0Maj.userData.kitTris;
            }
            if (castSmallShadow) zoneShadowTris += z.meshSmallLod0Maj.userData.kitTris;
          }
          if (z.meshSmallLod0Min) {
            z.meshSmallLod0Min.visible = true;
            z.meshSmallLod0Min.castShadow = castSmallShadow && tier.minorShadows;
            if (zInFrust) {
              zoneCalls++;
              zoneTris += z.meshSmallLod0Min.userData.kitTris;
            }
            if (castSmallShadow && tier.minorShadows) zoneShadowTris += z.meshSmallLod0Min.userData.kitTris;
          }
          if (zInFrust) { zoneInst += z.smallCount; zoneLod0Count += z.smallCount; }
        } else {
          if (z.meshSmallLod0Maj) { z.meshSmallLod0Maj.visible = false; z.meshSmallLod0Maj.castShadow = false; }
          if (z.meshSmallLod0Min) { z.meshSmallLod0Min.visible = false; z.meshSmallLod0Min.castShadow = false; }
          if (z.meshSmallLod1Maj) {
            z.meshSmallLod1Maj.visible = true;
            z.meshSmallLod1Maj.castShadow = castSmallShadow && tier.minLod === 1;
            if (zInFrust) {
              zoneCalls++;
              zoneTris += z.meshSmallLod1Maj.userData.kitTris;
            }
            if (castSmallShadow && tier.minLod === 1) zoneShadowTris += z.meshSmallLod1Maj.userData.kitTris;
          }
          if (z.meshSmallLod1Min) {
            z.meshSmallLod1Min.visible = true;
            z.meshSmallLod1Min.castShadow = false;
            if (zInFrust) {
              zoneCalls++;
              zoneTris += z.meshSmallLod1Min.userData.kitTris;
            }
          }
          if (zInFrust) { zoneInst += z.smallCount; zoneLod1Count += z.smallCount; }
        }
      }
    }

    // 2. Pack hero InstancedMesh pools ONLY for opened zones (0 work on low tier!)
    if (useLowOnly) {
      if (nearChanged || heroInst > 0) {
        for (let i = 0; i < allHeroPools.length; i++) {
          const p = allHeroPools[i];
          p.cursor = 0;
          p.mesh.count = 0;
          p.mesh.visible = false;
        }
        heroCalls = 0; heroTris = 0; heroShadowTris = 0; heroInst = 0; heroChunksVis = 0;
        heroLodCounts[0] = 0; heroLodCounts[1] = 0; heroLodCounts[2] = 0;
        forceRepack = false;
      }
    } else {
      cam.getWorldDirection(curCamDir);
      const movedEnough = nearChanged || volume?.revision !== lastShadowRevision ||
        camPos.distanceToSquared(lastCamPos) >= 1.0 || curCamDir.dot(lastCamDir) < 0.9994;

      if (movedEnough) {
        lastShadowRevision = volume?.revision;
        let chunkChanged = nearChanged;
        for (let zi = 0; zi < openedZones.length; zi++) {
          const hChunks = openedZones[zi].heroChunks;
          for (let ci = 0; ci < hChunks.length; ci++) {
            const ch = hChunks[ci];
            const cDist = ch.sphere.center.distanceTo(camPos);
            const edgeDist = Math.max(0, cDist - ch.sphere.radius);
            const lodDist = Math.max(0, cDist - ch.lodPad);
            const shdFlag = allowShadows && (volume ? volume.intersectsSphere(ch.sphere) : edgeDist <= tier.shadowDist) ? 1 : 0;
            // Pack hero chunks inside frustum OR within 420 m behind the car for rear-view mirrors;
            // LOD itself never depends on frustum so turning/panning never switches detail.
            const packVis = (shdFlag || frustum.intersectsSphere(ch.sphere) || edgeDist <= 420) ? 1 : 0;

            const hs = ch.heightScale;
            const effLod0 = ch.lod0Max > 0 ? Math.min(tier.lod0 * hs, ch.lod0Max) : tier.lod0 * hs;
            let sLod = lodDist < effLod0 ? 0 : lodDist < tier.lod1 * hs ? 1 : 2;
            if (sLod < tier.minLod) sLod = tier.minLod;
            let cLod = lodDist < tier.crowdLod0 ? 0 : lodDist < tier.crowdLod1 ? 1 : 2;
            if (cLod < tier.crowdMinLod) cLod = tier.crowdMinLod;
            // Governor may thin only far crowd blocks (> 180 m) without changing any LOD distance.
            const farCrowdSkip = (crowdDensity < 0.99 && edgeDist > 180 && ((ch.idHash % 10) >= Math.round(crowdDensity * 10))) ? 1 : 0;

            const state = (packVis << 6) | (farCrowdSkip << 5) | (sLod << 3) | (cLod << 1) | shdFlag;
            if (state !== ch.lastState) {
              if (POPIN_AUDIT_ON && ch.lastState >= 0) {
                const prevSLod = (ch.lastState >> 3) & 3;
                const prevCLod = (ch.lastState >> 1) & 3;
                if (prevSLod !== sLod) {
                  let mainPiece = null;
                  let isPit = false;
                  let tBefore = 0, tAfter = 0;
                  for (let bi = 0; bi < ch.blocks.length; bi++) {
                    const blk = ch.blocks[bi];
                    if (blk.isCrowd) continue;
                    mainPiece = blk.pieceName;
                    if (blk.pieceName.startsWith('pit_')) isPit = true;
                    const lArr = pools.get(blk.pieceName);
                    if (lArr && lArr[prevSLod]) tBefore += blk.count * (lArr[prevSLod].mesh.userData.kitTris || 0);
                    if (lArr && lArr[sLod]) tAfter += blk.count * (lArr[sLod].mesh.userData.kitTris || 0);
                  }
                  if (mainPiece) {
                    logPopinEvent({
                      kind: 'lod_switch',
                      cls: isPit ? 'pit_garage' : 'structure_hero',
                      id: `${mainPiece}#${ch.id}`,
                      pos: [ch.sphere.center.x, ch.sphere.center.y, ch.sphere.center.z],
                      radius: Math.max(2.0, ch.sphere.radius),
                      height: Math.max(3.5, ch.heightScale * 14.0),
                      lodBefore: prevSLod,
                      lodAfter: sLod,
                      trisBefore: tBefore,
                      trisAfter: tAfter,
                    });
                  }
                }
                if (prevCLod !== cLod) {
                  let crowdPiece = null;
                  let tBefore = 0, tAfter = 0;
                  for (let bi = 0; bi < ch.blocks.length; bi++) {
                    const blk = ch.blocks[bi];
                    if (!blk.isCrowd) continue;
                    crowdPiece = blk.pieceName;
                    const lArr = pools.get(blk.pieceName);
                    if (lArr && lArr[prevCLod]) tBefore += blk.count * (lArr[prevCLod].mesh.userData.kitTris || 0);
                    if (lArr && lArr[cLod]) tAfter += blk.count * (lArr[cLod].mesh.userData.kitTris || 0);
                  }
                  if (crowdPiece) {
                    logPopinEvent({
                      kind: 'lod_switch',
                      cls: 'crowd',
                      id: `${crowdPiece}#${ch.id}`,
                      pos: [ch.sphere.center.x, ch.sphere.center.y, ch.sphere.center.z],
                      radius: Math.max(2.0, ch.sphere.radius * 0.7),
                      height: 2.2,
                      lodBefore: prevCLod,
                      lodAfter: cLod,
                      trisBefore: tBefore,
                      trisAfter: tAfter,
                    });
                  }
                }
              }
              ch.lastState = state;
              chunkChanged = true;
            }
          }
        }

        lastCamPos.copy(camPos);
        lastCamDir.copy(curCamDir);
        forceRepack = false;

        if (chunkChanged) {
          for (let i = 0; i < allHeroPools.length; i++) allHeroPools[i].cursor = 0;
          heroInst = 0;
          heroChunksVis = 0;
          heroLodCounts[0] = 0; heroLodCounts[1] = 0; heroLodCounts[2] = 0;

          for (let zi = 0; zi < openedZones.length; zi++) {
            const hChunks = openedZones[zi].heroChunks;
            for (let ci = 0; ci < hChunks.length; ci++) {
              const ch = hChunks[ci];
              const state = ch.lastState;
              if (((state >> 6) & 1) === 0) continue;
              const farCrowdSkip = (state >> 5) & 1;
              const sLod = (state >> 3) & 3;
              const cLod = (state >> 1) & 3;
              const shdFlag = (state & 1) !== 0;
              heroChunksVis++;

              const blocks = ch.blocks;
              for (let b = 0; b < blocks.length; b++) {
                const blk = blocks[b];
                if (blk.isCrowd && farCrowdSkip) continue;
                const lod = blk.isCrowd ? cLod : sLod;
                let targetPool = null;

                if (!blk.isCrowd && shdFlag && lod === tier.minLod && blk.isMajorShadow && (!blk.isStand || tier.standShadows)) {
                  const sArr = shadowPools.get(blk.pieceName);
                  if (sArr && sArr[lod] && sArr[lod].cursor + blk.count <= sArr[lod].cap) {
                    targetPool = sArr[lod];
                  }
                }
                if (!targetPool) {
                  const targetPiece = (blk.pieceName === 'crowd_block_b' && lod === 2 && pools.has('crowd_block_a'))
                    ? 'crowd_block_a'
                    : blk.pieceName;
                  const lArr = pools.get(targetPiece);
                  targetPool = lArr ? lArr[lod] : null;
                }

                const added = appendHeroPool(targetPool, blk);
                heroInst += added;
                heroLodCounts[lod] += added;
              }
            }
          }

          heroCalls = 0;
          heroTris = 0;
          heroShadowTris = 0;
          for (let i = 0; i < allHeroPools.length; i++) {
            const p = allHeroPools[i];
            const active = p.cursor;
            p.mesh.count = active;
            p.mesh.visible = active > 0;
            if (active > 0) {
              p.mesh.instanceMatrix.needsUpdate = true;
              p.aAttr.needsUpdate = true;
              p.bAttr.needsUpdate = true;
              heroCalls++;
              const t = active * p.mesh.userData.kitTris;
              heroTris += t;
              if (p.mesh.castShadow) heroShadowTris += t;
            }
          }
        }
      }
    }

    curStats.zonesVisible = zonesVis;
    curStats.chunksVisible = heroChunksVis + zonesVis;
    curStats.instances = heroInst + zoneInst;
    curStats.tris = heroTris + zoneTris;
    curStats.shadowTris = heroShadowTris + zoneShadowTris;
    curStats.calls = heroCalls + zoneCalls;
    curStats.lodCounts[0] = heroLodCounts[0] + zoneLod0Count;
    curStats.lodCounts[1] = heroLodCounts[1] + zoneLod1Count;
    curStats.lodCounts[2] = heroLodCounts[2] + zoneLod2Count;
    curStats.quality = curQuality;
  }

  function setQuality(q) {
    const next = KIT_TIERS[q] ? q : curQuality;
    if (next === curQuality) return curQuality;
    curQuality = next;
    const nextAniso = Math.min(maxAniso, KIT_TIERS[curQuality].aniso);
    kitMats.setAniso(nextAniso);
    if (garageMats) garageMats.setAniso(nextAniso);
    applyTierFlags();
    streamer.buildAll();
    for (let i = 0; i < allHeroChunks.length; i++) allHeroChunks[i].lastState = -1;
    for (let i = 0; i < zones.length; i++) zones[i].lastOpened = undefined;
    forceRepack = true;
    return curQuality;
  }

  function setCrowdDensity(d) {
    const next = Math.max(0.25, Math.min(1.0, Number.isFinite(d) ? d : 1.0));
    if (Math.abs(next - crowdDensity) < 0.01) return crowdDensity;
    crowdDensity = next;
    forceRepack = true;
    return crowdDensity;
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
    for (let i = 0; i < allHeroPools.length; i++) {
      allHeroPools[i].mesh.dispose();
      allHeroPools[i].geo.dispose();
    }
    allHeroPools.length = 0;
    for (let i = 0; i < zoneDisposables.length; i++) {
      if (zoneDisposables[i] && typeof zoneDisposables[i].dispose === 'function') {
        zoneDisposables[i].dispose();
      }
    }
    zoneDisposables.length = 0;
    pools.clear();
    shadowPools.clear();
    kitMats.dispose();
    if (garageMats) garageMats.dispose();
    root.removeFromParent();
  }

  return { group: root, materials: materialsApi, prebuildAll, update, setQuality, setCrowdDensity, stats, dispose };
}
