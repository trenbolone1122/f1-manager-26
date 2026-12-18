// Real-time procedural 3D nature system: shared-vertex procedural branchlet & bark prototypes,
// projected-screen-size LOD with complementary IGN dither cross-fade, 24-azimuth dual-blended
// far impostors, chunked frustum culling, and unified GPU-placed 3D grass.

import * as THREE from 'three';
import { shadowVolumeFor } from '../look/shadow-volume.js';
import { createTreeShadows } from '../look/tree-shadows.js';
import { mulberry, fbm } from '../../scenery/batch.js';
import { buildFloraPrototypes, resolveGenericSpecies } from './flora/index.js';
import {
  getTrunkCollider,
  getCircuitPalette,
  pickTreeSpecies,
  getTreeTint,
  getGroundLinearRGB,
  getCircuitPlacement,
} from './flora/biomes.js';
import { getProceduralFloraTextures } from './flora/textures.js';
import {
  createFloraUniforms,
  createProceduralFloraMaterials,
  buildImpostorQuadGeometry,
  createImpostorMaterial,
} from './flora/materials.js';
import { bakeTreeImpostors } from './flora/impostor.js';
import { createGrassSystem } from './flora/grass.js';

const QUALITY_CFG = {
  ultra: {
    pxL0Enter: 300, pxL0Exit: 250, pxL1Enter: 96, pxL1Exit: 76, d2: 920,
    bushD0: 95, bushD1: 145,
    grassDist: 230, turfDist: 215,
    shadowDist: 55, shadowFolDist: 50, shadowFoliage: true, shadowBark: true,
    densityKeep: 0.85, nearTrackExemptDist: 28, forestBoost: true,
    maxLOD0: 10, maxLOD1: 64, maxLOD2: 12000,
    maxBush0: 160, maxBush1: 160, maxGrass: 780,
    maxInstances: 14000, maxTris: 780000, bushReserveTris: 28000, grassReserveTris: 16000,
    grassKeep: 1.0, turfKeep: 1.0, treeSpeciesCap: 4, l1Wood: true, allowL0: true, bushLod1: true,
  },
  high: {
    pxL0Enter: 360, pxL0Exit: 295, pxL1Enter: 122, pxL1Exit: 98, d2: 860,
    bushD0: 82, bushD1: 82,
    grassDist: 200, turfDist: 185,
    shadowDist: 46, shadowFolDist: 42, shadowFoliage: true, shadowBark: true,
    densityKeep: 0.68, nearTrackExemptDist: 26, forestBoost: true,
    maxLOD0: 6, maxLOD1: 40, maxLOD2: 10000,
    maxBush0: 140, maxBush1: 0, maxGrass: 640,
    maxInstances: 12000, maxTris: 520000, bushReserveTris: 18000, grassReserveTris: 9000,
    grassKeep: 1.0, turfKeep: 1.0, treeSpeciesCap: 4, l1Wood: true, allowL0: true, bushLod1: false,
  },
  med: {
    pxL0Enter: 460, pxL0Exit: 390, pxL1Enter: 145, pxL1Exit: 118, d2: 720,
    bushD0: 60, bushD1: 60,
    grassDist: 150, turfDist: 140,
    shadowDist: 34, shadowFolDist: 0, shadowFoliage: false, shadowBark: true,
    densityKeep: 0.45, nearTrackExemptDist: 18, forestBoost: false,
    maxLOD0: 2, maxLOD1: 22, maxLOD2: 6500,
    maxBush0: 90, maxBush1: 0, maxGrass: 300,
    maxInstances: 8000, maxTris: 260000, bushReserveTris: 12000, grassReserveTris: 5500,
    grassKeep: 0.65, turfKeep: 0.65, treeSpeciesCap: 3, bushSpeciesCap: 1, l1Wood: true, allowL0: true, bushLod1: false,
  },
  low: {
    pxL0Enter: 99999, pxL0Exit: 99999, pxL1Enter: 175, pxL1Exit: 145, d2: 640,
    bushD0: 0, bushD1: 0,
    grassDist: 112, turfDist: 104,
    shadowDist: 0, shadowFolDist: 0, shadowFoliage: false, shadowBark: false,
    densityKeep: 0.25, nearTrackExemptDist: 16, forestBoost: false,
    maxLOD0: 0, maxLOD1: 10, maxLOD2: 4500,
    maxBush0: 0, maxBush1: 0, maxGrass: 180,
    maxInstances: 5500, maxTris: 90000, bushReserveTris: 0, grassReserveTris: 2600,
    grassKeep: 0.35, turfKeep: 0.38, treeSpeciesCap: 3, l1Wood: true, allowL0: false, bushLod1: false,
  },
};

const STREET_LOW_BUSH_IDS = new Set(['las-vegas', 'marina-bay', 'jeddah', 'baku', 'monaco', 'miami']);
const SOLID_REACH_DIST = 130; // metres from track edge/centreline to register Rapier solid colliders

// Create one pooled InstancedMesh with per-instance instanceColor, aInstFadeOut (0=opaque..1=faded),
// and aDitherSign (+1 outgoing / far-fade, -1 incoming complement for zero-hole IGN cross-fade).
function _createPool(baseGeo, mat, depthMat, maxCount, name) {
  if (!baseGeo) return null;
  const geo = baseGeo.clone();

  const fadeArr = new Float32Array(maxCount);
  const fadeAttr = new THREE.InstancedBufferAttribute(fadeArr, 1);
  fadeAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aInstFadeOut', fadeAttr);

  const signArr = new Float32Array(maxCount);
  signArr.fill(1.0);
  const signAttr = new THREE.InstancedBufferAttribute(signArr, 1);
  signAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aDitherSign', signAttr);

  const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
  mesh.name = name;
  mesh.count = 0;
  mesh.frustumCulled = false; // culled per spatial chunk on CPU
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  const colArr = new Float32Array(maxCount * 3);
  colArr.fill(1.0);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(colArr, 3);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);

  if (depthMat) mesh.customDepthMaterial = depthMat;
  mesh.receiveShadow = false;
  mesh.castShadow = false;

  const trisPerInst = geo.index ? (geo.index.count / 3) : (geo.attributes.position.count / 3);
  return { mesh, geo, fadeAttr, fadeArr, signAttr, signArr, maxCount, trisPerInst,
    rows: new Array(maxCount), transform: changes(mesh.instanceMatrix), colour: changes(mesh.instanceColor),
    fade: changes(fadeAttr), sign: changes(signAttr) };
}

// Most placements keep their index while the camera advances. Submit a
// contiguous span of changed rows only, not the full reserved pool on every
// fade. A culled pass may leave a previous span unconsumed until the next draw.
function changes(attr) {
  return { attr, first: Infinity, last: -1, range: { start: 0, count: 0 } };
}
function touch(span, i) {
  if (i < span.first) span.first = i;
  if (i > span.last) span.last = i;
}
function submit(span) {
  if (span.last < 0) return;
  const { attr, range } = span;
  const end = (span.last + 1) * attr.itemSize;
  const start = span.first * attr.itemSize;
  if (attr.updateRanges.length === 0) {
    range.start = start;
    range.count = end - start;
    attr.updateRanges.push(range);
  } else {
    const stop = Math.max(range.start + range.count, end);
    range.start = Math.min(range.start, start);
    range.count = stop - range.start;
  }
  attr.needsUpdate = true;
  span.first = Infinity;
  span.last = -1;
}
function submitPool(pool) {
  submit(pool.transform); submit(pool.colour); submit(pool.fade); submit(pool.sign);
}

function _standHitFn(plan) {
  if (!plan?.stands?.length) return () => false;
  return (x, z, pad = 6) => {
    for (let i = 0; i < plan.stands.length; i++) {
      const s = plan.stands[i];
      const ex = x - s.x, ez = z - s.z;
      const al = ex * s.tx + ez * s.tz;
      const b = ex * s.bx + ez * s.bz;
      if (Math.abs(al) < s.len * 0.5 + pad && b > -4 && b < s.depth + pad + 2) return true;
    }
    return false;
  };
}

// Collect trees, understory bushes, mown inside-wall grass verges, and rough embankment grass.
function _buildAllPlacements(track, protos) {
  const veg = track?.group?.userData?.vegetation;
  const scn = veg?.scn || {};
  const path = veg?.path || track?.path || null;
  const terrain = veg?.terrain || null;
  const plan = veg?.plan || null;
  const palette = getCircuitPalette(scn);
  const placementCfg = getCircuitPlacement(scn);
  const rand = mulberry((scn.seed || 17) * 7 + 31);
  const standHit = _standHitFn(plan);

  // Build overhead bridge deck exclusion zones (terrain.js skips bridgeMask samples so terrain follows the lower track)
  const bridgeZones = [];
  if (path?.bridgeMask) {
    const n = path.n, ds = path.ds, seen = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (!path.bridgeMask[i]) continue;
      for (let off = -3; off <= 3; off++) {
        const j = (i + off + n) % n;
        if (seen[j]) continue;
        seen[j] = 1;
        bridgeZones.push({
          x: path.px[j], z: path.pz[j],
          tx: Math.sin(path.hh[j]), tz: Math.cos(path.hh[j]),
          wl: path.lay?.wall?.[0]?.[j] || 10, wr: path.lay?.wall?.[1]?.[j] || 10,
          ds,
        });
      }
    }
  }
  const underBridge = (x, z, pad = 9.0) => {
    for (let k = 0; k < bridgeZones.length; k++) {
      const b = bridgeZones[k];
      const ex = x - b.x, ez = z - b.z;
      const al = ex * b.tx + ez * b.tz;
      if (Math.abs(al) > b.ds * 1.15 + pad * 0.5) continue;
      const lat = ex * b.tz - ez * b.tx;
      if (lat > 0 ? lat < b.wl + pad : -lat < b.wr + pad) return true;
    }
    return false;
  };

  const trees = [];
  const bushes = [];
  const usedTreeSpecies = new Set();
  const usedBushSpecies = new Set();

  // Compute terrain linear RGB for tree/bush ground bounce matching
  const gLin = getGroundLinearRGB(scn);

  const tSamp = { y: 0, dist: 0 };
  const pr = { x: 0, y: 0, z: 0, s: 0, d: 0 };
  const pit = path?.pit || null;
  const rsv = scn.reserve || null;
  const blockedFn = veg?.blocked || null;
  const _aBuf = { y: 0, dist: 0 };
  const _cProj = { s: 0, d: 0 };

  // Anchor trunk base onto the lowest terrain point around the root flare so steep slopes never show floating gaps
  function _anchorY(x, z, fallbackY) {
    if (!terrain) return fallbackY;
    terrain.sample(x, z, _aBuf);
    const cy = _aBuf.y;
    let minY = cy;
    const rad = 0.72;
    terrain.sample(x + rad, z, _aBuf); if (_aBuf.y < minY) minY = _aBuf.y;
    terrain.sample(x - rad, z, _aBuf); if (_aBuf.y < minY) minY = _aBuf.y;
    terrain.sample(x, z + rad, _aBuf); if (_aBuf.y < minY) minY = _aBuf.y;
    terrain.sample(x, z - rad, _aBuf); if (_aBuf.y < minY) minY = _aBuf.y;
    return Math.max(cy - 0.88, minY - 0.14);
  }

  // Keep near-track canopies clear of catch fences, buildings/facades, reserved landmark pads, and grandstands.
  // Tries a modest size trim before skipping so forest edges stay full without clipping structures.
  function _fitCanopyClearance(x, z, sy, sxy, refR, tDist) {
    const cr0 = refR * sxy;
    if (rsv && rsv.hit(x, z, Math.min(cr0 * 0.55, 6.0) + 0.10)) return null;
    if (tDist >= 120) return { sy, sxy, r: cr0 };
    let clearFromWall = 999;
    if (path) {
      path.project(x, z, undefined, _cProj);
      const idx = Math.round(path.wrap(_cProj.s) / path.ds) % path.n;
      const wall = path.lay?.wall?.[_cProj.d > 0 ? 0 : 1]?.[idx] || 12;
      clearFromWall = Math.abs(_cProj.d) - wall;
      if (clearFromWall < 0.85) return null;
    }
    if (blockedFn && blockedFn(x, z)) return null;
    if (rsv && rsv.hit(x, z, 1.05)) return null;
    if (standHit(x, z, 0.55)) return null;

    const clears = (cr) => {
      if (clearFromWall < Math.min(cr * 0.62, 4.2) + 0.10) return false;
      if (blockedFn && cr > 3.5) {
        const probeR = Math.min(cr * 0.55, 4.2) + 0.10;
        if (blockedFn(x + probeR, z) || blockedFn(x - probeR, z) || blockedFn(x, z + probeR) || blockedFn(x, z - probeR)) return false;
      }
      if (rsv && rsv.hit(x, z, Math.min(cr * 0.55, 6.0) + 0.10)) return false;
      if (standHit(x, z, Math.min(cr * 0.50, 3.5) + 0.10)) return false;
      return true;
    };

    if (clears(cr0)) return { sy, sxy, r: cr0 };
    const sy2 = sy * 0.82;
    const sxy2 = sxy * 0.68;
    const cr2 = refR * sxy2;
    if (clears(cr2)) return { sy: sy2, sxy: sxy2, r: cr2 };
    return null;
  }

  // Wrong-biome ground surface gate:
  //   - Urban street circuits (monaco, madring, baku, marina-bay, las-vegas): keep wild bushes & non-boulevard trees off bare city concrete/paving
  //   - Zandvoort coastal dunes: keep open golden North Sea beach & bare sand dune crests clear of woodland trees
  const _hasSurfFn = typeof scn?.surface === 'function';
  const _isUrbanGround = scn?.ground === 'urban' && _hasSurfFn;
  const _isZandvoortSurf = scn?.id === 'zandvoort' && _hasSurfFn;
  function _surfaceAllowsFlora(x, z, tDist, y, isBush, sp) {
    if (_isUrbanGround) {
      if (isBush && sp === 'bush_planter_bed') return true;
      const srf = scn.surface(x, z, tDist, y);
      const parkW = srf?.w?.[1] ?? 1.0;
      if (isBush) return parkW >= 0.24;
      // Preserve intentional boulevard avenues planted along curbs (tDist <= 24 m), gate stray concrete-plaza trees beyond
      if (tDist > 24.0 && parkW < 0.22) return false;
      return true;
    }
    if (_isZandvoortSurf) {
      const srf = scn.surface(x, z, tDist, y);
      const grassW = srf?.w?.[1] ?? 1.0;
      return isBush ? grassW >= 0.14 : grassW >= 0.24;
    }
    return true;
  }

  // ------------------------------------------------ 1. Circuit Trees from vegetation.js
  if (veg?.trees?.length) {
    for (let i = 0; i < veg.trees.length; i++) {
      const tr = veg.trees[i];
      const kind = tr.kind || (tr.cell === 2 ? 'conifer' : 'broadleaf');
      const origSp = tr.sp || pickTreeSpecies(kind, palette, rand, scn);
      const sp = resolveGenericSpecies(origSp);
      const spInfo = protos.species[sp];
      if (!spInfo) continue;

      const refH = spInfo.height || 18.0;
      const refR = spInfo.radius || 5.0;
      const hVar = 0.76 + rand() * 0.48;
      // Preserve circuit-specific height ranges (compact street/oasis vs tall woodland/conifer)
      const targetH = origSp.startsWith('palm')
        ? Math.max(7.0, Math.min(16.5, tr.h * 0.96 * hVar))
        : origSp.startsWith('desert_')
        ? Math.max(7.0, Math.min(14.5, tr.h * 0.85 * hVar))
        : origSp.startsWith('conifer')
        ? Math.max(12.0, Math.min(34.0, tr.h * 1.18 * hVar))
        : Math.max(10.0, Math.min(26.5, tr.h * 1.12 * hVar));
      const sy0 = targetH / refH;
      const sxy0 = sy0 * (0.84 + rand() * 0.34);
      const tDist = tr.dist ?? 999;
      if (!_surfaceAllowsFlora(tr.x, tr.z, tDist, tr.y ?? 0, false, origSp)) continue;
      const fit = _fitCanopyClearance(tr.x, tr.z, sy0, sxy0, refR, tDist);
      if (!fit) continue;
      // Never allow trunks or crowns under or punching through an elevated crossover bridge deck
      if (underBridge(tr.x, tr.z, Math.max(9.0, fit.r + 2.5))) continue;
      usedTreeSpecies.add(sp);
      const [cr, cg, cb] = getTreeTint(sp, tr.x, tr.z, rand, scn.seed, 1.0, scn);
      trees.push({
        x: tr.x, y: _anchorY(tr.x, tr.z, tr.y + 0.08), z: tr.z,
        sy: fit.sy, sxy: fit.sxy,
        rot: tr.rot * 2.0,
        tiltX: (rand() - 0.5) * 0.055,
        tiltZ: (rand() - 0.5) * 0.055,
        sp,
        h: refH * fit.sy,
        r: fit.r,
        cr, cg, cb,
        prio: rand(),
        trackDist: tDist,
        nearTrack: tDist < 88,
        isBoost: false,
      });
    }
  }

  // ------------------------------------------------ 2. Dense Forest Curtain Boost (Spa / Ardennes / wooded circuits)
  if (path && terrain && placementCfg.forestCurtain) {
    const step = placementCfg.curtainStep;
    for (const sg of [1, -1]) {
      const side = sg > 0 ? 0 : 1;
      for (let ri = 0; ri < placementCfg.curtainRows.length; ri++) {
        const [off, jit] = placementCfg.curtainRows[ri];
        const isMonzaFront = scn.id === 'monza' && ri === 0;
        const isMonzaMid = scn.id === 'monza' && ri === 1;
        for (let s = rand() * step; s < path.length; s += step * (0.76 + rand() * 0.52)) {
          const idx = Math.round(s / path.ds) % path.n;
          if (plan?.occ?.[side]?.[idx] || path.bridgeMask?.[idx] || path.tunnelMask?.[idx]) continue;
          const d = (path.lay?.wall?.[side]?.[idx] || 14) + off + rand() * jit;
          if ((path.freeRaw?.[side]?.[idx] || 0) < d + 7) continue;
          const p = path.toWorld(s, sg * d, pr);
          if (underBridge(p.x, p.z, 10.5)) continue;
          if (scn.treeMask && scn.treeMask(p.x, p.z) === 0) continue;
          terrain.sample(p.x, p.z, tSamp);
          if (tSamp.dist < 8.0) continue;
          if (scn.water && scn.water(p.x, p.z, tSamp.dist) > 0.02) continue;
          if (veg?.blocked && veg.blocked(p.x, p.z)) continue;
          if (standHit(p.x, p.z, 7)) continue;
          if (pit && pit.zoneLen > 0) {
            path.project(p.x, p.z, undefined, pr);
            if (pit.inZone(pr.s) && (pr.d > 0) === (pit.sign > 0) && Math.abs(pr.d) < 48) continue;
          }
          // Ardennes forest mix: 64% towering Norway spruce + 36% oak/birch; tropical palm forest: 66% palms + 34% tropical broadleaf
          const isTropical = palette.conifers.length === 0 && palette.palms.length > 0;
          const kind = isTropical
            ? (rand() < 0.66 ? 'palm' : 'broadleaf')
            : (rand() < 0.64 ? 'conifer' : 'broadleaf');
          const origSp = pickTreeSpecies(kind, palette, rand, scn);
          const sp = resolveGenericSpecies(origSp);
          const spInfo = protos.species[sp];
          if (!spInfo) continue;
          const refH = spInfo.height || 18.0;
          const refR = spInfo.radius || 5.0;
          const targetH = origSp.startsWith('palm')
            ? (9.0 + rand() * 7.5)
            : origSp.startsWith('desert_')
            ? (7.0 + rand() * 5.0)
            : origSp.startsWith('conifer')
            ? (13.5 + rand() * 17.5)
            : (11.0 + rand() * 11.0);
          const sy0 = targetH / refH;
          const sxy0 = sy0 * (0.84 + rand() * 0.30);
          const fit = _fitCanopyClearance(p.x, p.z, sy0, sxy0, refR, tSamp.dist);
          if (!fit) continue;
          usedTreeSpecies.add(sp);
          const [cr, cg, cb] = getTreeTint(sp, p.x, p.z, rand, scn.seed, 1.0, scn);
          trees.push({
            x: p.x, y: _anchorY(p.x, p.z, tSamp.y - 0.12), z: p.z,
            sy: fit.sy, sxy: fit.sxy,
            rot: rand() * Math.PI * 2.0,
            tiltX: (rand() - 0.5) * 0.055,
            tiltZ: (rand() - 0.5) * 0.055,
            sp,
            h: refH * fit.sy,
            r: fit.r,
            cr, cg, cb,
            prio: isMonzaFront ? (0.03 + rand() * 0.24) : isMonzaMid ? (0.14 + rand() * 0.54) : (0.38 + rand() * 0.62),
            trackDist: tSamp.dist,
            nearTrack: true,
            isBoost: !(isMonzaFront || isMonzaMid),
          });
        }
      }
    }
  }

  // ------------------------------------------------ 2b. Arabian Desert Oasis Pockets (Bahrain / desert circuits)
  if (path && terrain && placementCfg.oasisPockets && palette.palms.length) {
    const oasisStep = placementCfg.oasisStep;
    for (const sg of [1, -1]) {
      const side = sg > 0 ? 0 : 1;
      for (let s = rand() * oasisStep; s < path.length; s += oasisStep * (0.75 + rand() * 0.55)) {
        const idx = Math.round(s / path.ds) % path.n;
        if (plan?.occ?.[side]?.[idx] || path.bridgeMask?.[idx] || path.tunnelMask?.[idx]) continue;
        const wall = path.lay?.wall?.[side]?.[idx] || 16;
        const d = wall + 8.5 + rand() * 20.0;
        if ((path.freeRaw?.[side]?.[idx] || 0) < d + 5) continue;
        const p = path.toWorld(s, sg * d, pr);
        if (underBridge(p.x, p.z, 9.5)) continue;
        // Group into natural sparse Arabian palm & olive oasis pockets rather than continuous forest
        if (fbm(p.x / 110 + 4.2, p.z / 110 - 2.7, 2, (scn.seed || 7) + 33) < placementCfg.oasisThreshold) continue;
        if (scn.treeMask && scn.treeMask(p.x, p.z) === 0) continue;
        terrain.sample(p.x, p.z, tSamp);
        if (tSamp.dist < 7.0) continue;
        if (scn.water && scn.water(p.x, p.z, tSamp.dist) > 0.02) continue;
        if (veg?.blocked && veg.blocked(p.x, p.z)) continue;
        if (standHit(p.x, p.z, 5)) continue;
        if (pit && pit.zoneLen > 0) {
          path.project(p.x, p.z, undefined, pr);
          if (pit.inZone(pr.s) && (pr.d > 0) === (pit.sign > 0) && Math.abs(pr.d) < 42) continue;
        }
        const origSp = pickTreeSpecies('palm', palette, rand, scn);
        const sp = resolveGenericSpecies(origSp);
        const spInfo = protos.species[sp];
        if (!spInfo) continue;
        const refH = spInfo.height || 10.5;
        const refR = spInfo.radius || 3.8;
        const targetH = origSp.startsWith('palm')
          ? (8.0 + rand() * 6.5)
          : origSp === 'conifer_cypress'
          ? (9.5 + rand() * 5.0)
          : (5.8 + rand() * 3.6);
        const sy0 = targetH / refH;
        const sxy0 = sy0 * (0.86 + rand() * 0.28);
        const fit = _fitCanopyClearance(p.x, p.z, sy0, sxy0, refR, tSamp.dist);
        if (!fit) continue;
        usedTreeSpecies.add(sp);
        const [cr, cg, cb] = getTreeTint(sp, p.x, p.z, rand, scn.seed, 1.0, scn);
        trees.push({
          x: p.x, y: _anchorY(p.x, p.z, tSamp.y - 0.12), z: p.z,
          sy: fit.sy, sxy: fit.sxy,
          rot: rand() * Math.PI * 2,
          tiltX: (rand() - 0.5) * 0.05,
          tiltZ: (rand() - 0.5) * 0.05,
          sp,
          h: refH * fit.sy,
          r: fit.r,
          cr, cg, cb,
          prio: rand() * 0.7,
          trackDist: tSamp.dist,
          nearTrack: tSamp.dist < 65,
          isBoost: false,
        });
      }
    }
  }

  // ------------------------------------------------ 2c. Optional per-circuit custom tree zones from biomes.js
  if (placementCfg.extraTreeZones && path && terrain) {
    const emitTree = ({ x, y, z, sp: rawSp, h, sxyScale = 1.0, rot, tiltX, tiltZ, prio, trackDist, isBoost = false }) => {
      const origSp = rawSp || 'tree_broad_spreading';
      const sp = resolveGenericSpecies(origSp);
      const spInfo = protos.species[sp];
      if (!spInfo) return;
      if (underBridge(x, z, 9.5)) return;
      const refH = spInfo.height || 14.0;
      const refR = spInfo.radius || 4.0;
      const targetH = h ?? refH;
      const sy0 = targetH / refH;
      const sxy0 = sy0 * sxyScale;
      const tDist = trackDist ?? 30;
      if (!_surfaceAllowsFlora(x, z, tDist, y ?? 0, false, origSp)) return;
      const fit = _fitCanopyClearance(x, z, sy0, sxy0, refR, tDist);
      if (!fit) return;
      usedTreeSpecies.add(sp);
      const [cr, cg, cb] = getTreeTint(sp, x, z, rand, scn.seed, 1.0, scn);
      trees.push({
        x, y: _anchorY(x, z, y), z, sy: fit.sy, sxy: fit.sxy,
        rot: rot ?? (rand() * Math.PI * 2),
        tiltX: tiltX ?? ((rand() - 0.5) * 0.045),
        tiltZ: tiltZ ?? ((rand() - 0.5) * 0.045),
        sp, h: refH * fit.sy, r: fit.r,
        cr, cg, cb,
        prio: prio ?? rand(),
        trackDist: tDist,
        nearTrack: tDist < 88,
        isBoost,
      });
    };
    placementCfg.extraTreeZones({ scn, path, terrain, plan, veg, palette, rand, standHit, underBridge, emitTree });
  }

  // ------------------------------------------------ 3. Forest-Edge Understory Bushes & Scrub
  if (path && terrain && palette.bushes.length) {
    const origBushSp = palette.bushes[0];
    const bushSp = resolveGenericSpecies(origBushSp);
    const bushInfo = protos.species[bushSp];
    const isWooded = scn.setting === 'forest' || scn.setting === 'hills' || scn.setting === 'park';
    const bStep = isWooded ? 7.5 : 13.0;

    if (bushInfo) {
      usedBushSpecies.add(bushSp);
      for (const sg of [1, -1]) {
        const side = sg > 0 ? 0 : 1;
        for (const [off, jit] of (isWooded ? [[3.8, 6.5], [13.5, 11.0]] : [[4.2, 8.5]])) {
          for (let s = rand() * bStep; s < path.length; s += bStep * (0.65 + rand() * 0.70)) {
            const idx = Math.round(s / path.ds) % path.n;
            if (plan?.occ?.[side]?.[idx] || path.bridgeMask?.[idx] || path.tunnelMask?.[idx]) continue;
            const wall = path.lay?.wall?.[side]?.[idx] || 14;
            const d = wall + off + rand() * jit;
            if ((path.freeRaw?.[side]?.[idx] || 0) < d + 2.5) continue;
            const p = path.toWorld(s, sg * d, pr);
            if (underBridge(p.x, p.z, 4.5)) continue;
            if (scn.treeMask && scn.treeMask(p.x, p.z) === 0 && rand() > 0.25) continue;
            terrain.sample(p.x, p.z, tSamp);
            if (tSamp.dist < 1.8) continue;
            if (scn.water && scn.water(p.x, p.z, tSamp.dist) > 0.02) continue;
            if (veg?.blocked && veg.blocked(p.x, p.z)) continue;
            if (standHit(p.x, p.z, 3)) continue;
            if (!_surfaceAllowsFlora(p.x, p.z, tSamp.dist, tSamp.y, true, origBushSp)) continue;
            if (pit && pit.zoneLen > 0) {
              path.project(p.x, p.z, undefined, pr);
              if (pit.inZone(pr.s) && (pr.d > 0) === (pit.sign > 0) && Math.abs(pr.d) < 40) continue;
            }
            const sy = 0.72 + rand() * 0.72;
            const sxy = sy * (0.85 + rand() * 0.35);
            const vBase = 0.78 + rand() * 0.32;
            bushes.push({
              x: p.x, y: tSamp.y - 0.10, z: p.z,
              sy, sxy,
              rot: rand() * Math.PI * 2,
              tiltX: (rand() - 0.5) * 0.08,
              tiltZ: (rand() - 0.5) * 0.08,
              sp: bushSp,
              colliderKind: origBushSp,
              h: (bushInfo.height || 1.5) * sy,
              r: (bushInfo.radius || 1.8) * sxy,
              cr: vBase * (0.92 + rand() * 0.14),
              cg: vBase * (0.95 + rand() * 0.10),
              cb: vBase * (0.86 + rand() * 0.16),
              prio: rand(),
              trackDist: tSamp.dist,
            });
          }
        }
      }
      // On Mediterranean/desert circuits, also tuck scrub bushes around near-track tree/palm bases
      if (scn.id === 'monaco' || scn.setting === 'desert') {
        for (let ti = 0; ti < trees.length; ti++) {
          const tr = trees[ti];
          if (tr.trackDist > 85 || tr.trackDist < 7.0 || rand() > 0.65) continue;
          const ang = rand() * Math.PI * 2;
          const rad = 1.6 + rand() * 2.4;
          const bx = tr.x + Math.cos(ang) * rad;
          const bz = tr.z + Math.sin(ang) * rad;
          terrain.sample(bx, bz, tSamp);
          if (tSamp.dist < 5.5) continue;
          if (veg?.blocked && veg.blocked(bx, bz)) continue;
          if (!_surfaceAllowsFlora(bx, bz, tSamp.dist, tSamp.y, true, origBushSp)) continue;
          const sy = 0.65 + rand() * 0.55;
          const sxy = sy * (0.90 + rand() * 0.35);
          const vBase = 0.76 + rand() * 0.30;
          bushes.push({
            x: bx, y: tSamp.y - 0.08, z: bz,
            sy, sxy,
            rot: rand() * Math.PI * 2,
            tiltX: (rand() - 0.5) * 0.08,
            tiltZ: (rand() - 0.5) * 0.08,
            sp: bushSp,
            colliderKind: origBushSp,
            h: (bushInfo.height || 1.4) * sy,
            r: (bushInfo.radius || 1.5) * sxy,
            cr: vBase * (0.96 + rand() * 0.14),
            cg: vBase * (0.94 + rand() * 0.10),
            cb: vBase * (0.82 + rand() * 0.14),
            prio: rand() * 0.7,
            trackDist: tSamp.dist,
          });
        }
      }
    }
  }

  // ------------------------------------------------ 3b. Optional typed extra bushes/hedges/planters from vegetation.js
  if (veg?.extraBushes?.length) {
    for (let i = 0; i < veg.extraBushes.length; i++) {
      const eb = veg.extraBushes[i];
      const origSp = eb.sp || palette.bushes[0];
      const sp = resolveGenericSpecies(origSp);
      const spInfo = sp && protos.species[sp];
      if (!spInfo) continue;
      if (underBridge(eb.x, eb.z, 4.5)) continue;
      if (!_surfaceAllowsFlora(eb.x, eb.z, eb.dist ?? 20, eb.y ?? 0, true, origSp)) continue;
      let sy = eb.sy ?? 1.0;
      let sxy = eb.sxy ?? sy;
      const baseR = origSp === 'bush_planter_bed' ? 0.95 : (spInfo.radius || 1.8);
      if (path) {
        path.project(eb.x, eb.z, undefined, pr);
        const side = pr.d >= 0 ? 0 : 1;
        const idx = Math.round(pr.s / path.ds) % path.n;
        const wallD = path.lay?.wall?.[side]?.[idx] || 14;
        const clear = Math.abs(pr.d) - wallD;
        if (clear < 0.60) continue;
        const maxR = clear - 0.18;
        if (baseR * sxy > maxR) {
          sxy = Math.max(0.35, maxR / baseR);
          sy = Math.min(sy, sxy * 1.15);
        }
      }
      usedBushSpecies.add(sp);
      bushes.push({
        x: eb.x, y: eb.y, z: eb.z, sy, sxy,
        rot: eb.rot ?? 0,
        tiltX: eb.tiltX ?? 0,
        tiltZ: eb.tiltZ ?? 0,
        sp,
        colliderKind: origSp,
        h: (spInfo.height || 1.5) * sy,
        r: baseR * sxy,
        cr: eb.cr ?? 1.0, cg: eb.cg ?? 1.0, cb: eb.cb ?? 1.0,
        prio: eb.prio ?? 0.85,
        trackDist: eb.dist ?? 20,
      });
    }
  }

  // Grass, turf & ground-plant placements are built by createGrassSystem in js/drive/world/flora/grass.js.
  return {
    trees,
    bushes,
    palette,
    groundLinear: gLin,
    standHit,
    underBridge,
    treeSpecies: [...usedTreeSpecies],
    bushSpecies: [...usedBushSpecies],
  };
}

function _buildChunks(placements, chunkSize, cullPad = 0) {
  const map = new Map();
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    const key = Math.floor(p.x / chunkSize) + '|' + Math.floor(p.z / chunkSize);
    let list = map.get(key);
    if (!list) map.set(key, list = []);
    list.push(p);
  }
  const chunks = [];
  for (const list of map.values()) {
    // Evaluate roadside frontline flora first within each spatial chunk so trackside trees always claim L0/L1 first
    list.sort((a, b) => (a.trackDist ?? 999) - (b.trackDist ?? 999));
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.x - p.r < minX) minX = p.x - p.r;
      if (p.x + p.r > maxX) maxX = p.x + p.r;
      if (p.z - p.r < minZ) minZ = p.z - p.r;
      if (p.z + p.r > maxZ) maxZ = p.z + p.r;
      if (p.y - 1.2 < minY) minY = p.y - 1.2;
      if (p.y + p.h > maxY) maxY = p.y + p.h;
    }
    const box = new THREE.Box3(new THREE.Vector3(minX, minY, minZ), new THREE.Vector3(maxX, maxY, maxZ));
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    const cullSphere = new THREE.Sphere(sphere.center.clone(), sphere.radius + cullPad);
    chunks.push({ list, box, sphere, cullSphere });
  }
  return chunks;
}

export { buildFloraPrototypes, createProceduralFloraMaterials as createFloraMaterials };

/**
 * Create the complete procedural nature runtime for a circuit track.
 * Preserves the exact public API expected by js/drive/view.js and perf_engineer.
 */
export async function createNature({ renderer, scene, track, quality = 'high', sky = null, camera = null, world = null } = {}) {
  const protos = buildFloraPrototypes(THREE);
  const group = new THREE.Group();
  group.name = 'nature_world';

  const uniforms = createFloraUniforms(THREE);
  uniforms.uWindStrength.value = 0.85;

  const textures = getProceduralFloraTextures(THREE);
  const initA2C = quality === 'ultra' || quality === 'high';
  const mats = createProceduralFloraMaterials(THREE, uniforms, textures, { alphaToCoverage: initA2C });

  // Hide legacy race-mode crossed cards without removing them from race mode
  const veg = track?.group?.userData?.vegetation;
  if (veg && typeof veg.setVisible === 'function') {
    veg.setVisible(false);
  }

  const placed = _buildAllPlacements(track, protos);
  if (placed.groundLinear) {
    uniforms.uGroundColor.value.setRGB(
      placed.groundLinear[0], placed.groundLinear[1], placed.groundLinear[2],
    );
  }

  // Load-time multi-angle (24-azimuth C+N+D) far-LOD impostor bake from each active species' L0 model
  let impostorBake = null;
  let impostorBakeMs = 0;
  if (renderer && placed.treeSpecies.length) {
    const tBake0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    impostorBake = bakeTreeImpostors(THREE, renderer, protos, textures, {
      cellSize: 256,
      speciesIds: placed.treeSpecies,
    });
    impostorBakeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tBake0;
  }
  const treeChunks = _buildChunks(placed.trees, 110, 56);
  const treeShadows = impostorBake ? createTreeShadows(treeChunks, impostorBake, placed.trees.length, uniforms) : null;
  if (treeShadows) group.add(treeShadows.mesh);
  let separateShadows = false;
  const bushChunks = _buildChunks(placed.bushes, 64, 28);

  // Unified GPU-placed multi-cascade 3D grass & ground-cover system (zero CPU rebuilds, exact ground-shader match)
  const grassSys = createGrassSystem({
    renderer,
    sky,
    track,
    quality,
    camera,
    uniforms,
    group,
    standHit: placed.standHit,
    underBridge: placed.underBridge,
  });

  // Register authoritative solid colliders (tree trunks + clipped hedges within reach of track)
  // directly from the same world-space placement data as the visual instances.
  // Soft bushes and all grass tufts stay non-solid so cars brush through undergrowth.
  const solidList = [];
  {
    const sEul = new THREE.Euler(0, 0, 0, 'YXZ');
    const sQuat = new THREE.Quaternion();
    const sOff = new THREE.Vector3();
    for (let i = 0; i < placed.trees.length; i++) {
      const p = placed.trees[i];
      if ((p.trackDist ?? 999) > SOLID_REACH_DIST) continue;
      const spec = getTrunkCollider(p.sp, protos.species[p.sp]?.trunkRadius);
      const r = Math.min(0.95, Math.max(0.14, spec.r * p.sxy));
      const h = Math.min(9.0, Math.max(3.0, spec.h * p.sy));
      sEul.set(p.tiltX, p.rot, p.tiltZ);
      sQuat.setFromEuler(sEul);
      sOff.set(0, h * 0.5, 0).applyQuaternion(sQuat);
      solidList.push({
        shape: 'cylinder',
        pos: [p.x + sOff.x, p.y + sOff.y, p.z + sOff.z],
        quat: [sQuat.x, sQuat.y, sQuat.z, sQuat.w],
        r,
        h,
        kind: 'tree',
        breakable: false,
        id: `tree_${i}`,
      });
    }
    for (let i = 0; i < placed.bushes.length; i++) {
      const p = placed.bushes[i];
      if ((p.trackDist ?? 999) > SOLID_REACH_DIST) continue;
      const colKind = p.colliderKind || p.sp;
      if (colKind === 'hedge_clipped') {
        const hx = 1.0 * p.sxy;
        const hy = 0.66 * p.sy;
        const hz = 0.44 * p.sxy;
        sEul.set(p.tiltX, p.rot, p.tiltZ);
        sQuat.setFromEuler(sEul);
        sOff.set(0, hy, 0).applyQuaternion(sQuat);
        solidList.push({
          shape: 'box',
          pos: [p.x + sOff.x, p.y + sOff.y, p.z + sOff.z],
          quat: [sQuat.x, sQuat.y, sQuat.z, sQuat.w],
          half: [hx, hy, hz],
          kind: 'tree',
          restitution: 0.10,
          friction: 0.90,
          breakable: false,
          id: `hedge_${i}`,
        });
      } else if (colKind === 'bush_planter_bed') {
        // [physics_engineer] Stone planter bed curb (L=3.4, W=1.35, y=-0.18..0.44 -> midY=+0.13, hy=0.31)
        const hx = 1.70 * p.sxy;
        const hy = 0.31 * p.sy;
        const hz = 0.675 * p.sxy;
        sEul.set(p.tiltX, p.rot, p.tiltZ);
        sQuat.setFromEuler(sEul);
        sOff.set(0, 0.13 * p.sy, 0).applyQuaternion(sQuat);
        solidList.push({
          shape: 'box',
          pos: [p.x + sOff.x, p.y + sOff.y, p.z + sOff.z],
          quat: [sQuat.x, sQuat.y, sQuat.z, sQuat.w],
          half: [hx, hy, hz],
          kind: 'concrete',
          restitution: 0.08,
          friction: 0.85,
          breakable: false,
          id: `planter_${i}`,
        });
      }
    }
  }
  const solidHandle = (world && world.solids && typeof world.solids.add === 'function' && solidList.length)
    ? world.solids.add(solidList, { tag: 'nature' })
    : null;

  // Preallocated chunk ordering scratch (zero per-frame allocations)
  const _chunkOrder = new Int32Array(treeChunks.length);
  const _chunkDist = new Float32Array(treeChunks.length);
  const _chunkFrust = new Uint8Array(treeChunks.length);
  for (let i = 0; i < treeChunks.length; i++) _chunkOrder[i] = i;

  // Build pooled InstancedMeshes ONLY for species actually present on this circuit
  const hi = QUALITY_CFG.ultra;
  const treeCountsBySp = {};
  for (let i = 0; i < placed.trees.length; i++) {
    const tSp = placed.trees[i].sp;
    treeCountsBySp[tSp] = (treeCountsBySp[tSp] || 0) + 1;
  }
  const treePools = {};
  const impostorMats = [];
  for (const sp of placed.treeSpecies) {
    const info = protos.species[sp];
    treePools[sp] = [];
    // Extra headroom guarantees simultaneous outgoing + incoming cross-fade slots never overflow
    const l2Cap = Math.min(14000, Math.max(hi.maxLOD2 + 256, (treeCountsBySp[sp] || 0) + 64));
    const caps = [hi.maxLOD0 + 64, hi.maxLOD1 + 128, l2Cap];
    const impMeta = impostorBake?.metaById?.[sp] || null;
    const barkMat = mats.barkFor(info.barkKind);
    let impMat = null;
    if (impostorBake && impMeta) {
      impMat = createImpostorMaterial(THREE, uniforms, impostorBake, impMeta.row, impMeta);
      impostorMats.push(impMat);
    }
    for (let lod = 0; lod < 3; lod++) {
      const l = info.lods[Math.min(lod, info.lods.length - 1)];
      const isImp = lod === 2 && impMat && impMeta;
      const folMat = isImp ? impMat : mats.foliageMat;
      const bark = lod < 2 ? _createPool(l.wood, barkMat, mats.barkDepthMat, caps[lod], `${sp}_L${lod}_wood`) : null;
      const folGeo = isImp ? buildImpostorQuadGeometry(THREE, impMeta) : l.foliage;
      const fol = _createPool(folGeo, folMat, lod === 0 ? mats.foliageDepthMat : null, caps[lod], `${sp}_L${lod}_fol`);
      if (bark) group.add(bark.mesh);
      if (fol) group.add(fol.mesh);
      treePools[sp].push({ bark, fol, count: 0 });
    }
  }

  const bushPools = {};
  const bushCountsBySp = {};
  for (let i = 0; i < placed.bushes.length; i++) {
    const bSp = placed.bushes[i].sp;
    bushCountsBySp[bSp] = (bushCountsBySp[bSp] || 0) + 1;
  }
  let medPrimaryBushSp = placed.bushSpecies[0] || null;
  let medPrimaryBushCount = -1;
  for (const sp of placed.bushSpecies) {
    if ((bushCountsBySp[sp] || 0) > medPrimaryBushCount) {
      medPrimaryBushCount = bushCountsBySp[sp] || 0;
      medPrimaryBushSp = sp;
    }
    const info = protos.species[sp];
    bushPools[sp] = [];
    const caps = [hi.maxBush0 + 64, hi.maxBush1 + 64];
    for (let lod = 0; lod < 2; lod++) {
      const l = info.lods[Math.min(lod, info.lods.length - 1)];
      const fol = _createPool(l.foliage, mats.foliageMat, null, caps[lod], `${sp}_L${lod}_fol`);
      if (fol) group.add(fol.mesh);
      bushPools[sp].push({ fol, count: 0 });
    }
  }

  const scnRef = veg?.scn || {};
  const isStreetLow = STREET_LOW_BUSH_IDS.has(scnRef.id);

  // On low tier for street/night circuits, allow up to 1-2 cheapest-LOD bush species strictly within draw budget
  const lowTreeCallsMax = Math.min(3, placed.treeSpecies.length) * 3;
  const lowGrassCallsEst = grassSys.stats().totalPlaced > 0 ? 2 : 0;
  const lowBushSpeciesCap = isStreetLow
    ? Math.max(0, Math.min(2, 12 - lowTreeCallsMax - lowGrassCallsEst))
    : 0;
  const lowBushAllowed = new Set();
  let lowBushFallback = medPrimaryBushSp;
  if (lowBushSpeciesCap > 0 && placed.bushSpecies.length) {
    const ordered = [];
    if (medPrimaryBushSp && !ordered.includes(medPrimaryBushSp)) {
      ordered.push(medPrimaryBushSp);
    }
    for (const sp of placed.bushSpecies) {
      if (!ordered.includes(sp)) ordered.push(sp);
    }
    for (let i = 0; i < Math.min(lowBushSpeciesCap, ordered.length); i++) {
      lowBushAllowed.add(ordered[i]);
    }
    lowBushFallback = ordered[0] || medPrimaryBushSp;
  }

  let curQuality = QUALITY_CFG[quality] ? quality : 'high';
  let cfg = QUALITY_CFG[curQuality];
  let useA2C = curQuality === 'ultra' || curQuality === 'high';
  let densityScale = 1.0;
  let dirty = true;
  let snapLods = true;
  let activeBlends = 0;
  let simTime = 0;
  let rebuildSeq = 0;
  let debugLod = -1;
  const BLEND_DUR = 0.42; // >= 0.35 s complementary IGN dither cross-fade

  function _applyQualitySettings() {
    useA2C = curQuality === 'ultra' || curQuality === 'high';
    mats.foliageMat.alphaToCoverage = useA2C;
    mats.barkBroadleafMat.alphaToCoverage = false;
    mats.barkConiferMat.alphaToCoverage = false;
    for (let i = 0; i < impostorMats.length; i++) {
      impostorMats[i].alphaToCoverage = useA2C;
    }
    uniforms.uAlphaToCov.value = useA2C ? 1.0 : 0.0;

    for (const sp of placed.treeSpecies) {
      const p0 = treePools[sp][0];
      if (p0.bark) p0.bark.mesh.castShadow = !separateShadows && cfg.shadowBark;
      if (p0.fol) p0.fol.mesh.castShadow = !separateShadows && cfg.shadowFoliage;
      for (let lod = 1; lod < 3; lod++) {
        if (treePools[sp][lod].bark) treePools[sp][lod].bark.mesh.castShadow = false;
        if (treePools[sp][lod].fol) treePools[sp][lod].fol.mesh.castShadow = false;
      }
    }
  }
  _applyQualitySettings();

  if (scene && !group.parent) {
    scene.add(group);
  }

  // Zero-allocation per-frame scratch math
  const _frustum = new THREE.Frustum();
  const _projScreen = new THREE.Matrix4();
  const _camPos = new THREE.Vector3();
  const _camDir = new THREE.Vector3();
  const _lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  const _lastCamDir = new THREE.Vector3();
  const _m4 = new THREE.Matrix4();
  const _q4 = new THREE.Quaternion();
  const _eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const _pos = new THREE.Vector3();
  const _scl = new THREE.Vector3();
  const _col = new THREE.Color();
  const _cachedHemi = { light: null, searched: false, ambient: null, ambientSearched: false };

  let _lastStats = {
    quality: curQuality,
    density: densityScale,
    buildMs: Math.round(protos.buildMs),
    atlasMs: Math.round(textures?.buildMs || 0),
    impostorBakeMs: Math.round(impostorBakeMs),
    impostorBaked: Boolean(impostorBake),
    totalPlaced: placed.trees.length + placed.bushes.length + grassSys.stats().totalPlaced,
    colliders: solidList.length,
    visibleTrees: 0,
    visibleBushes: 0,
    visibleGrass: 0,
    instances: 0,
    lodCounts: [0, 0, 0],
    trianglesInView: 0,
    drawCallsInView: 0,
    tris: 0,
    calls: 0,
    grass: grassSys.stats(),
    chunksTested: treeChunks.length + bushChunks.length,
    chunksVisible: 0,
  };

  const isDesert = scnRef.setting === 'desert';
  let curNightF = Math.max(0, Math.min(1, sky?.nightFactor ?? (sky?.preset === 'night' ? 1 : (scnRef.night ? 1 : 0))));
  let lastBuiltNightF = -1;

  function _smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function _applyInstanceColor(p, isGrass) {
    let r = p.cr, g = p.cg, b = p.cb;
    if (curNightF > 0.005) {
      const td = p.trackDist ?? (isGrass ? 10 : 24);
      let k;
      if (isGrass) {
        const fall = 1 - _smoothstep(18.0, 68.0, td);
        k = 0.08 + 0.84 * fall;
      } else {
        const fall = 1 - _smoothstep(32.0, 108.0, td);
        k = isDesert ? (0.14 + 0.86 * fall) : (0.12 + 0.88 * fall);
      }
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const nr = (r * 0.78 + lum * 0.22) * k * 0.94;
      const ng = (g * 0.78 + lum * 0.22) * k * 0.98;
      const nb = (b * 0.78 + lum * 0.22) * k * 1.04;
      const nf = curNightF;
      r = r + (nr - r) * nf;
      g = g + (ng - g) * nf;
      b = b + (nb - b) * nf;
    }
    _col.setRGB(r, g, b);
  }

  function _syncHemiLight() {
    let hemi = track?.env?.hemi || sky?.hemi || _cachedHemi.light;
    if (!hemi && scene && !_cachedHemi.searched) {
      _cachedHemi.searched = true;
      for (let i = 0; i < scene.children.length; i++) {
        if (scene.children[i].isHemisphereLight) {
          hemi = scene.children[i];
          _cachedHemi.light = hemi;
          break;
        }
      }
    }
    // The scene's flat ambient light fills every other surface, so trees take it too. Without it the
    // shaded side of a nearby tree drops to near black next to grass that is still lit.
    if (scene && !_cachedHemi.ambientSearched) {
      _cachedHemi.ambientSearched = true;
      for (let i = 0; i < scene.children.length; i++) {
        if (scene.children[i].isAmbientLight) { _cachedHemi.ambient = scene.children[i]; break; }
      }
    }
    const amb = _cachedHemi.ambient;
    const ambFill = amb && amb.visible ? amb.intensity * (1 - 0.6 * curNightF) : 0;
    if (hemi && hemi.isHemisphereLight) {
      uniforms.uSkyColor.value.copy(hemi.color);
      uniforms.uHemiIntensity.value = Math.max(0.20, (hemi.intensity ?? 0.78) + ambFill);
    } else if (curNightF > 0.5) {
      uniforms.uSkyColor.value.setRGB(0.14, 0.18, 0.28);
      uniforms.uHemiIntensity.value = 0.52;
    } else {
      uniforms.uSkyColor.value.setRGB(0.54, 0.68, 0.88);
      uniforms.uHemiIntensity.value = 0.78;
    }
  }

  function _syncSun() {
    const rawNight = (sky && typeof sky.nightFactor === 'number')
      ? sky.nightFactor
      : (sky?.preset === 'night' ? 1.0 : (scnRef.night ? 1.0 : 0.0));
    curNightF = Math.max(0, Math.min(1, rawNight));
    uniforms.uNightFactor.value = curNightF;
    const wRain = Math.max(0, Math.min(1, world?.weather?.rain ?? 0));
    const wWet = Math.max(0, Math.min(1, world?.weather?.wet ?? 0));
    const skyOver = Math.max(0, Math.min(1, sky?.overcast ?? (sky?.preset === 'rain_storm' ? 0.95 : sky?.preset === 'overcast' ? 0.85 : 0)));
    const skyStorm = Math.max(0, Math.min(1, sky?.rainStorm ?? (sky?.preset === 'rain_storm' ? 1.0 : 0)));
    uniforms.uOvercast.value = Math.max(0, Math.min(1, Math.max(skyOver, wRain * 0.95, wWet * 0.45)));
    uniforms.uStorm.value = Math.max(0, Math.min(1, Math.max(skyStorm, Math.max(0, (wRain - 0.35) / 0.65))));
    if (Math.abs(curNightF - lastBuiltNightF) > 0.02) {
      dirty = true;
    }

    if (scene?.fog?.color) {
      uniforms.uHazeColor.value.copy(scene.fog.color);
    } else if (curNightF > 0.5) {
      uniforms.uHazeColor.value.setRGB(0.015, 0.020, 0.036);
    }
    _syncHemiLight();

    if (sky?.sun?.direction) {
      uniforms.uSunDir.value.copy(sky.sun.direction).normalize();
      const rawInt = Math.max(0.05, sky.sun.intensity ?? 2.8);
      // Keep uSunColor <= 1.15 for grass.js compatibility while preserving exact uSunColor * uSunIntensity for impostors
      const sc = Math.min(1.15, Math.max(0.25, rawInt * 0.40));
      if (sky.sun.color) {
        uniforms.uSunColor.value.copy(sky.sun.color).multiplyScalar(sc);
      }
      uniforms.uSunIntensity.value = Math.min(3.8, rawInt / sc);
      return;
    }
    const sunObj = sky?.sun?.isDirectionalLight ? sky.sun : (track?.env?.sun || null);
    if (sunObj && sunObj.isDirectionalLight) {
      uniforms.uSunDir.value.copy(sunObj.position).sub(sunObj.target.position);
      if (uniforms.uSunDir.value.lengthSq() > 1e-6) uniforms.uSunDir.value.normalize();
      const rawInt = Math.max(0.05, sunObj.intensity ?? 2.8);
      const sc = Math.min(1.15, Math.max(0.25, rawInt * 0.40));
      uniforms.uSunColor.value.copy(sunObj.color).multiplyScalar(sc);
      uniforms.uSunIntensity.value = Math.min(3.8, rawInt / sc);
      return;
    }
    if (track?.env?.sunDir) {
      uniforms.uSunDir.value.copy(track.env.sunDir).normalize();
      return;
    }
    if (scene) {
      for (let i = 0; i < scene.children.length; i++) {
        const ch = scene.children[i];
        if (ch.isDirectionalLight) {
          uniforms.uSunDir.value.copy(ch.position).sub(ch.target.position).normalize();
          const rawInt = Math.max(0.05, ch.intensity ?? 2.8);
          const sc = Math.min(1.15, Math.max(0.25, rawInt * 0.40));
          uniforms.uSunColor.value.copy(ch.color).multiplyScalar(sc);
          uniforms.uSunIntensity.value = Math.min(3.8, rawInt / sc);
          return;
        }
      }
    }
  }

  function _syncCarWakes() {
    const uCars = uniforms.uCars.value;
    const cars = world?.cars;
    if (!cars || !cars.length) {
      for (let i = 0; i < 4; i++) uCars[i].w = 0;
      return;
    }
    // Track up to 4 nearest fast-moving cars to camera for trackside grass aero wake
    let filled = 0;
    for (let i = 0; i < cars.length && filled < 4; i++) {
      const c = cars[i];
      const cx = c.x ?? c.pos?.x ?? 0;
      const cy = c.y ?? c.pos?.y ?? 0;
      const cz = c.z ?? c.pos?.z ?? 0;
      const dx = cx - _camPos.x, dz = cz - _camPos.z;
      if (dx * dx + dz * dz > 6400) continue;
      const spd = Math.abs(c.speed ?? c.v ?? 0);
      const wake = Math.min(1.0, Math.max(0.0, (spd - 8) / 55));
      if (wake <= 0.02) continue;
      uCars[filled++].set(cx, cy, cz, wake);
    }
    for (let i = filled; i < 4; i++) uCars[i].w = 0;
  }

  function _writePlant(pool, i, p, fadeOut, ditherSign, isGrass) {
    // Placement positions, orientations and scales are baked when the track
    // is built. Wind is in the shader. Colour can change during a dusk race.
    if (pool.rows[i] !== p) {
      pool.rows[i] = p;
      _eul.set(p.tiltX, p.rot, p.tiltZ);
      _q4.setFromEuler(_eul);
      _pos.set(p.x, p.y, p.z);
      _scl.set(p.sxy, p.sy, p.sxy);
      _m4.compose(_pos, _q4, _scl);
      pool.mesh.setMatrixAt(i, _m4);
      touch(pool.transform, i);
    }
    _applyInstanceColor(p, isGrass);
    const c = pool.mesh.instanceColor.array, k = 3 * i;
    if (c[k] !== Math.fround(_col.r) || c[k + 1] !== Math.fround(_col.g) || c[k + 2] !== Math.fround(_col.b)) {
      pool.mesh.setColorAt(i, _col);
      touch(pool.colour, i);
    }
    if (pool.fadeArr[i] !== Math.fround(fadeOut)) {
      pool.fadeArr[i] = fadeOut;
      touch(pool.fade, i);
    }
    if (pool.signArr[i] !== ditherSign) {
      pool.signArr[i] = ditherSign;
      touch(pool.sign, i);
    }
  }

  function _pushTree(sp, lod, p, fadeAlpha, capLim, allowWood, ditherSign = 1.0) {
    const slot = treePools[sp][lod];
    const i = slot.count;
    const maxC = Math.min(capLim, slot.fol ? slot.fol.maxCount : slot.bark.maxCount);
    if (i >= maxC) return false;

    const fadeOut = 1.0 - Math.max(0.0, Math.min(1.0, fadeAlpha));
    if (slot.bark && allowWood) _writePlant(slot.bark, i, p, fadeOut, ditherSign, false);
    if (slot.fol) _writePlant(slot.fol, i, p, fadeOut, ditherSign, false);
    slot.count = i + 1;
    return true;
  }

  function _pushFoliageOnly(slot, p, fadeAlpha, capLim, ditherSign = 1.0) {
    if (!slot || !slot.fol) return false;
    const i = slot.count;
    if (i >= Math.min(capLim, slot.fol.maxCount)) return false;

    _writePlant(slot.fol, i, p, 1.0 - Math.max(0.0, Math.min(1.0, fadeAlpha)), ditherSign, p.isTurf !== undefined);
    slot.count = i + 1;
    return true;
  }

  function _treeTris(sp, lod, allowWood) {
    const slot = treePools[sp][lod];
    return (slot.bark && allowWood ? slot.bark.trisPerInst : 0) + (slot.fol ? slot.fol.trisPerInst : 0);
  }

  function _rebuildInstances(cam, dt = 0, snap = false) {
    rebuildSeq++;
    const prevSeq = rebuildSeq - 1;
    lastBuiltNightF = curNightF;
    cam.updateMatrixWorld();
    _projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreen);
    cam.getWorldPosition(_camPos);
    cam.getWorldDirection(_camDir);

    // Projected-screen-size factor at 1080p reference height (automatically responds to chase vs TV zoom FOV)
    const fovRad = ((cam.fov || 50) * Math.PI) / 180;
    const projScale = 1080 / (2.0 * Math.max(0.08, Math.tan(fovRad * 0.5)));

    for (const sp of placed.treeSpecies) {
      for (let lod = 0; lod < 3; lod++) treePools[sp][lod].count = 0;
    }
    for (const sp of placed.bushSpecies) {
      for (let lod = 0; lod < 2; lod++) bushPools[sp][lod].count = 0;
    }

    const stepDt = Math.min(0.08, Math.max(dt, 0.016));
    const ds = densityScale;
    const treeDs = curQuality === 'low' ? 1.0 : Math.max(0.75, ds);
    const d2 = cfg.d2;
    const d2FadeSpan = 120;
    const d2FadeStart = d2 - d2FadeSpan;
    const shadowDist = separateShadows ? 0 : cfg.shadowDist;
    const keep = cfg.densityKeep * treeDs;
    const nearTrackExemptDist = (curQuality === 'low' && (isStreetLow || scnRef.id === 'monza'))
      ? 24
      : (cfg.nearTrackExemptDist ?? (curQuality === 'low' ? 16 : 20));
    const allowBoost = cfg.forestBoost && ds >= 0.72;
    const cap0 = cfg.allowL0 ? Math.max(0, Math.round(cfg.maxLOD0 * treeDs)) : 0;
    const cap1 = Math.max(6, Math.round(cfg.maxLOD1 * treeDs));
    // Never starve L2 impostors (2 tris each) under density/governor shedding so visible trees never vanish
    const cap2 = cfg.maxLOD2;
    const capsByLod = [cap0, cap1, cap2];
    const allowL1Wood = cfg.l1Wood;
    const allowL0 = cfg.allowL0;

    // Hard tier budgets enforced live so every frame stays strictly inside GPU/instance/triangle ceilings
    const allowLowStreetBush = curQuality === 'low' && isStreetLow && lowBushSpeciesCap > 0;
    const maxInstBudget = cfg.maxInstances ?? 12000;
    const maxTriBudget = cfg.maxTris ?? 520000;
    const bushResTris = allowLowStreetBush ? 5500 : (cfg.bushReserveTris ?? 18000);
    const grassResTris = cfg.grassReserveTris ?? 9000;
    const treeTriBudget = Math.max(24000, maxTriBudget - bushResTris - grassResTris);
    const bushInstReserve = allowLowStreetBush
      ? 44
      : ((cfg.bushD0 > 0 && curQuality !== 'low') ? Math.round((cfg.maxBush0 + (cfg.bushLod1 ? cfg.maxBush1 : 0)) * ds * 0.55) : 0);
    const grassInstReserve = Math.round(cfg.maxGrass * ds * 0.65);
    const treeInstBudget = Math.max(4000, maxInstBudget - bushInstReserve - grassInstReserve);

    let chunksVis = 0;
    let visTrees = 0, visBushes = 0, visGrass = 0;
    let drawnInst = 0;
    let runningTris = 0;
    const lodCounts = [0, 0, 0];
    let blendsNow = 0;

    // Filter to in-frustum (padded cullSphere) + shadow-caster chunks FIRST, then sort nearest-first.
    // Behind-the-camera chunks never enter the list and never starve visible trackside trees.
    let activeChunkCount = 0;
    for (let ci = 0; ci < treeChunks.length; ci++) {
      const ch = treeChunks[ci];
      const dxC = ch.sphere.center.x - _camPos.x;
      const dzC = ch.sphere.center.z - _camPos.z;
      const distChunk = Math.hypot(dxC, dzC) - ch.sphere.radius;
      if (distChunk > d2 + 25) continue;
      const inF = _frustum.intersectsSphere(ch.cullSphere);
      const inS = shadowDist > 0 && distChunk <= shadowDist;
      if (!inF && !inS) continue;
      _chunkOrder[activeChunkCount] = ci;
      _chunkDist[activeChunkCount] = Math.max(0, distChunk);
      _chunkFrust[activeChunkCount] = inF ? 1 : 0;
      activeChunkCount++;
    }
    for (let i = 1; i < activeChunkCount; i++) {
      const idx = _chunkOrder[i];
      const dVal = _chunkDist[i];
      const fVal = _chunkFrust[i];
      let j = i - 1;
      while (j >= 0 && _chunkDist[j] > dVal) {
        _chunkOrder[j + 1] = _chunkOrder[j];
        _chunkDist[j + 1] = _chunkDist[j];
        _chunkFrust[j + 1] = _chunkFrust[j];
        j--;
      }
      _chunkOrder[j + 1] = idx;
      _chunkDist[j + 1] = dVal;
      _chunkFrust[j + 1] = fVal;
    }

    // 1. Trees (projected-screen-size LOD0 -> LOD1 -> 24-azimuth L2 impostor; >=0.42s complementary IGN cross-fade)
    for (let ai = 0; ai < activeChunkCount; ai++) {
      const ch = treeChunks[_chunkOrder[ai]];
      const inFrustum = _chunkFrust[ai] === 1;
      chunksVis++;

      const list = ch.list;
      for (let ti = 0; ti < list.length; ti++) {
        const p = list[ti];
        const sp = p.sp;
        const excluded = (p.isBoost && !allowBoost) || ((p.trackDist ?? 999) > nearTrackExemptDist && p.prio > keep);

        const dx = p.x - _camPos.x;
        const dy = p.y - _camPos.y;
        const dz = p.z - _camPos.z;
        const dist = Math.hypot(dx, dy * 0.4, dz);

        if (!inFrustum) {
          if (!excluded && allowL0 && dist <= shadowDist && lodCounts[0] < cap0 && drawnInst < treeInstBudget) {
            const tCost = _treeTris(sp, 0, true);
            if (runningTris + tCost <= treeTriBudget && _pushTree(sp, 0, p, 1.0, cap0, true, 1.0)) {
              lodCounts[0]++; visTrees++; drawnInst++; runningTris += tCost;
            }
          }
          continue;
        }

        const wasActive = !snap && p._lod >= 0 && p._visSeq === prevSeq;

        // Smooth fade-out instead of hard pop-out if density drops under governor load or leaves d2 while still opaque
        if (excluded || dist > d2) {
          if (wasActive && (p._lastAlpha ?? 1.0) > 0.18) {
            if (!p._shedT) p._shedStartA = p._lastAlpha ?? 1.0;
            p._shedT = (p._shedT || 0) + stepDt;
            const shedAlpha = (p._shedStartA ?? 1.0) * (1.0 - p._shedT / BLEND_DUR);
            if (shedAlpha > 0.02) {
              p._visSeq = rebuildSeq;
              p._lastAlpha = shedAlpha;
              const sLod = p._lod;
              const allowWoodS = sLod === 0 ? true : (sLod === 1 ? allowL1Wood : false);
              if (_pushTree(sp, sLod, p, shedAlpha, treePools[sp][sLod].fol.maxCount, allowWoodS, 1.0)) {
                lodCounts[sLod]++; visTrees++; drawnInst++;
                blendsNow++;
              }
              continue;
            }
          }
          p._lod = -1;
          p._prevLod = -1;
          p._shedT = 0;
          p._fadeInT = 0;
          p._lastAlpha = 0;
          continue;
        }
        p._shedT = 0;

        const freshEntry = !wasActive;
        p._visSeq = rebuildSeq;
        const prev = freshEntry ? -1 : p._lod;

        // Projected vertical size in pixels at 1080p reference with hysteresis against oscillation
        const projPx = (p.h * projScale) / Math.max(2.0, dist);
        const px0Thresh = prev === 0 ? cfg.pxL0Exit : cfg.pxL0Enter;
        const px1Thresh = prev === 1 ? cfg.pxL1Exit : cfg.pxL1Enter;

        const cost0 = allowL0 ? _treeTris(sp, 0, true) : 999999;
        const cost1 = _treeTris(sp, 1, allowL1Wood);
        const cost2 = _treeTris(sp, 2, false);

        let chosen = -1;
        if (debugLod === 2) {
          chosen = 2;        // tests only (setDebugLod): every tree as its far card, to compare it with the near mesh on the same frame
        } else if (allowL0 && projPx >= px0Thresh && lodCounts[0] < cap0 && runningTris + cost0 <= treeTriBudget) {
          chosen = 0;
        } else if (projPx >= px1Thresh && lodCounts[1] < cap1 && runningTris + cost1 <= treeTriBudget) {
          chosen = 1;
        } else if (lodCounts[2] < cap2) {
          chosen = 2;
        }
        if (chosen < 0) {
          p._lod = -1;
          p._prevLod = -1;
          p._fadeInT = 0;
          p._lastAlpha = 0;
          continue;
        }

        // Far-horizon smooth fade-out band so trees never hard-pop at d2
        const farAlpha = dist > d2FadeStart
          ? Math.max(0.0, Math.min(1.0, (d2 - dist) / d2FadeSpan))
          : 1.0;

        // Smooth fade-in whenever a tree newly enters active set on a live (non-snap) frame at > 0.22 opacity
        if (freshEntry && !snap && farAlpha > 0.22) {
          p._fadeInT = stepDt;
        } else if (freshEntry) {
          p._fadeInT = 0;
        } else if (p._fadeInT > 0) {
          p._fadeInT += stepDt;
          if (p._fadeInT >= BLEND_DUR) p._fadeInT = 0;
        }
        const fadeInMult = p._fadeInT > 0 ? Math.max(0.06, Math.min(1.0, p._fadeInT / BLEND_DUR)) : 1.0;
        const effAlpha = farAlpha * fadeInMult;
        if (p._fadeInT > 0) blendsNow++;
        p._lastAlpha = effAlpha;

        // Start or advance complementary IGN dither cross-fade (>= 0.42 s) on ANY LOD transition
        if (freshEntry) {
          p._lod = chosen;
          p._prevLod = -1;
          p._blendT = 0;
        } else if (chosen !== prev) {
          // If already mid-blend and target changed, keep outgoing slot alive to prevent instant swap
          if (p._prevLod === undefined || p._prevLod < 0 || p._prevLod === chosen) {
            p._prevLod = prev;
            p._blendT = Math.max(dt, 0.008);
          } else {
            p._blendT = Math.min(BLEND_DUR * 0.5, (p._blendT || 0) + Math.max(dt, 0.008));
          }
          p._lod = chosen;
        } else if (p._prevLod !== undefined && p._prevLod >= 0) {
          p._blendT = (p._blendT || 0) + Math.max(dt, 0.008);
          if (p._blendT >= BLEND_DUR) {
            p._prevLod = -1;
            p._blendT = 0;
          }
        }

        const isBlending = !freshEntry && p._prevLod !== undefined && p._prevLod >= 0 && p._prevLod !== p._lod;
        if (isBlending) {
          const t = Math.max(0.02, Math.min(0.98, p._blendT / BLEND_DUR));
          const outLod = p._prevLod;
          const inLod = p._lod;
          const outAllowWood = outLod === 0 ? true : (outLod === 1 ? allowL1Wood : false);
          const inAllowWood = inLod === 0 ? true : (inLod === 1 ? allowL1Wood : false);
          // Outgoing uses headroom up to pool maxCount so it NEVER drops abruptly mid-crossfade
          const outPushed = _pushTree(sp, outLod, p, (1.0 - t) * effAlpha, treePools[sp][outLod].fol.maxCount, outAllowWood, 1.0);
          const inPushed = _pushTree(sp, inLod, p, t * effAlpha, treePools[sp][inLod].fol.maxCount, inAllowWood, -1.0);
          if (outPushed) {
            lodCounts[outLod]++;
            runningTris += outLod === 0 ? cost0 : outLod === 1 ? cost1 : cost2;
          }
          if (inPushed) {
            lodCounts[inLod]++;
            runningTris += inLod === 0 ? cost0 : inLod === 1 ? cost1 : cost2;
          }
          if (outPushed || inPushed) {
            visTrees++;
            drawnInst++;
            blendsNow++;
          }
        } else {
          const allowWood = chosen === 0 ? true : (chosen === 1 ? allowL1Wood : false);
          const cCost = chosen === 0 ? cost0 : chosen === 1 ? cost1 : cost2;
          const capUse = chosen === 2 ? treePools[sp][2].fol.maxCount : capsByLod[chosen];
          if (_pushTree(sp, chosen, p, effAlpha, capUse, allowWood, 1.0)) {
            lodCounts[chosen]++;
            visTrees++;
            drawnInst++;
            runningTris += cCost;
          }
        }
      }
    }

    // 2. Understory Bushes (padded frustum + smooth fade-in/out + complementary cross-fade on L0 <-> L1)
    const bd0 = cfg.bushD0 * (0.80 + 0.20 * ds);
    const bd1 = allowLowStreetBush ? 72 : (cfg.bushD1 * (0.85 + 0.15 * ds));
    const bFadeSpan = 26;
    const bFadeStart = Math.max(8, bd1 - bFadeSpan);
    const bCap0 = Math.round(cfg.maxBush0 * ds);
    const bCap1 = allowLowStreetBush ? 44 : (cfg.bushLod1 ? Math.round(cfg.maxBush1 * ds) : 0);
    const bushMaxTri = maxTriBudget - grassResTris;
    if ((bd0 > 0 && curQuality !== 'low') || allowLowStreetBush) {
      const bushKeep = allowLowStreetBush ? 0.46 : keep;
      for (let ci = 0; ci < bushChunks.length; ci++) {
        const ch = bushChunks[ci];
        const distChunk = Math.hypot(ch.sphere.center.x - _camPos.x, ch.sphere.center.z - _camPos.z) - ch.sphere.radius;
        if (distChunk > bd1 + 25 || !_frustum.intersectsSphere(ch.cullSphere)) continue;
        chunksVis++;
        const list = ch.list;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const bSp = allowLowStreetBush
            ? (lowBushAllowed.has(p.sp) ? p.sp : lowBushFallback)
            : ((cfg.bushSpeciesCap === 1 && medPrimaryBushSp) ? medPrimaryBushSp : p.sp);
          const bPoolsSp = bSp ? bushPools[bSp] : null;
          if (!bPoolsSp) continue;

          const dist = Math.hypot(p.x - _camPos.x, (p.y - _camPos.y) * 0.5, p.z - _camPos.z);
          const bExcluded = (p.prio > bushKeep) || (allowLowStreetBush && ((p.trackDist ?? 999) > 28 || visBushes >= bCap1));
          const wasActiveB = !snap && p._lod >= 0 && p._visSeq === prevSeq;

          if (bExcluded || dist > bd1) {
            if (wasActiveB && (p._lastAlpha ?? 1.0) > 0.18) {
              if (!p._shedT) p._shedStartA = p._lastAlpha ?? 1.0;
              p._shedT = (p._shedT || 0) + stepDt;
              const sA = (p._shedStartA ?? 1.0) * (1.0 - p._shedT / BLEND_DUR);
              if (sA > 0.02) {
                const sSlot = bPoolsSp[p._lod];
                if (sSlot && _pushFoliageOnly(sSlot, p, sA, sSlot.fol.maxCount, 1.0)) {
                  p._visSeq = rebuildSeq;
                  p._lastAlpha = sA;
                  visBushes++; drawnInst++; blendsNow++;
                }
                continue;
              }
            }
            p._lod = -1;
            p._prevLod = -1;
            p._shedT = 0;
            p._fadeInT = 0;
            p._lastAlpha = 0;
            continue;
          }
          p._shedT = 0;

          const freshB = !wasActiveB;
          const prevB = freshB ? -1 : p._lod;
          const bt0 = prevB === 0 ? (bd0 + 6) : prevB === 1 ? (bd0 - 6) : bd0;
          const chosenB = allowLowStreetBush ? 1 : ((dist < bt0 || !cfg.bushLod1 || bCap1 <= 0) ? 0 : 1);
          const bFarAlpha = dist > bFadeStart ? Math.max(0.0, Math.min(1.0, (bd1 - dist) / bFadeSpan)) : 1.0;

          const bSlotCheck = bPoolsSp[chosenB];
          const bCostCheck = bSlotCheck?.fol ? bSlotCheck.fol.trisPerInst : 0;
          const capLimB = chosenB === 0 ? bCap0 : bCap1;
          const canDrawB = !!(bSlotCheck && bSlotCheck.count < capLimB && runningTris + bCostCheck <= bushMaxTri);
          if (!canDrawB && !wasActiveB) {
            p._lod = -1;
            p._prevLod = -1;
            p._fadeInT = 0;
            p._lastAlpha = 0;
            continue;
          }
          if (!canDrawB && wasActiveB) {
            // Smoothly fade out previously visible bush if cap/tri budget tightened
            if ((p._lastAlpha ?? 1.0) > 0.18) {
              if (!p._shedT) p._shedStartA = p._lastAlpha ?? 1.0;
              p._shedT = (p._shedT || 0) + stepDt;
              const sA = (p._shedStartA ?? 1.0) * (1.0 - p._shedT / BLEND_DUR);
              if (sA > 0.02 && bSlotCheck && _pushFoliageOnly(bSlotCheck, p, sA, bSlotCheck.fol.maxCount, 1.0)) {
                p._visSeq = rebuildSeq;
                p._lastAlpha = sA;
                visBushes++; drawnInst++; blendsNow++;
                continue;
              }
            }
            p._lod = -1;
            p._prevLod = -1;
            p._fadeInT = 0;
            p._lastAlpha = 0;
            continue;
          }

          p._visSeq = rebuildSeq;
          if (freshB && !snap && bFarAlpha > 0.22) {
            p._fadeInT = stepDt;
          } else if (freshB) {
            p._fadeInT = 0;
          } else if (p._fadeInT > 0) {
            p._fadeInT += stepDt;
            if (p._fadeInT >= BLEND_DUR) p._fadeInT = 0;
          }
          const bInMult = p._fadeInT > 0 ? Math.max(0.06, Math.min(1.0, p._fadeInT / BLEND_DUR)) : 1.0;
          const bAlpha = bFarAlpha * bInMult;
          if (p._fadeInT > 0) blendsNow++;
          p._lastAlpha = bAlpha;

          if (freshB) {
            p._lod = chosenB;
            p._prevLod = -1;
            p._blendT = 0;
          } else if (chosenB !== prevB) {
            p._prevLod = prevB;
            p._lod = chosenB;
            p._blendT = Math.max(dt, 0.008);
          } else if (p._prevLod !== undefined && p._prevLod >= 0) {
            p._blendT = (p._blendT || 0) + Math.max(dt, 0.008);
            if (p._blendT >= BLEND_DUR) {
              p._prevLod = -1;
              p._blendT = 0;
            }
          }

          if (!freshB && p._prevLod !== undefined && p._prevLod >= 0 && p._prevLod !== p._lod) {
            const t = Math.max(0.02, Math.min(0.98, p._blendT / BLEND_DUR));
            const outSlot = bPoolsSp[p._prevLod];
            const inSlot = bPoolsSp[p._lod];
            const pOut = outSlot && _pushFoliageOnly(outSlot, p, (1.0 - t) * bAlpha, outSlot.fol.maxCount, 1.0);
            const pIn = inSlot && _pushFoliageOnly(inSlot, p, t * bAlpha, inSlot.fol.maxCount, -1.0);
            if (pOut || pIn) {
              visBushes++; drawnInst++; blendsNow++;
              if (pOut) runningTris += outSlot.fol.trisPerInst;
              if (pIn) runningTris += inSlot.fol.trisPerInst;
            }
          } else {
            if (_pushFoliageOnly(bSlotCheck, p, bAlpha, bSlotCheck.fol.maxCount, 1.0)) {
              visBushes++; drawnInst++; runningTris += bCostCheck;
            }
          }
        }
      }
    }

    // 3. GPU-placed procedural 3D grass & ground cover (zero CPU rebuilds, exact ground-shader match)
    const gStats = grassSys.update(cam, { dt, quality: curQuality });
    visGrass = gStats.instances;

    activeBlends = blendsNow;

    // Commit GPU counts & dirty flags ONLY on visible non-empty pools
    let tris = 0;
    let calls = 0;

    for (const sp of placed.treeSpecies) {
      for (let lod = 0; lod < 3; lod++) {
        const slot = treePools[sp][lod];
        const c = slot.count;
        const showWood = c > 0 && slot.bark && (lod === 0 ? allowL0 : lod === 1 ? allowL1Wood : false);
        if (slot.bark) {
          slot.bark.mesh.count = showWood ? c : 0;
          slot.bark.mesh.visible = !!showWood;
          if (showWood) {
            submitPool(slot.bark);
            tris += c * slot.bark.trisPerInst;
            calls++;
          }
        }
        if (slot.fol) {
          slot.fol.mesh.count = c;
          slot.fol.mesh.visible = c > 0;
          if (c > 0) {
            submitPool(slot.fol);
            tris += c * slot.fol.trisPerInst;
            calls++;
          }
        }
      }
    }

    for (const sp of placed.bushSpecies) {
      for (let lod = 0; lod < 2; lod++) {
        const slot = bushPools[sp][lod];
        const c = slot.count;
        if (slot.fol) {
          slot.fol.mesh.count = c;
          slot.fol.mesh.visible = c > 0;
          if (c > 0) {
            submitPool(slot.fol);
            tris += c * slot.fol.trisPerInst;
            calls++;
          }
        }
      }
    }

    tris += gStats.tris;
    calls += gStats.calls;

    _lastCamPos.copy(_camPos);
    _lastCamDir.copy(_camDir);
    const totalVis = visTrees + visBushes + visGrass;
    const roundTris = Math.round(tris);
    _lastStats = {
      quality: curQuality,
      density: densityScale,
      buildMs: Math.round(protos.buildMs),
      atlasMs: Math.round(textures?.buildMs || 0),
      impostorBakeMs: Math.round(impostorBakeMs),
      impostorBaked: Boolean(impostorBake),
      species: placed.treeSpecies,
      totalPlaced: placed.trees.length + placed.bushes.length + gStats.totalPlaced,
      colliders: solidList.length,
      visibleTrees: visTrees,
      visibleBushes: visBushes,
      visibleGrass: visGrass,
      instances: totalVis,
      lodCounts,
      activeBlends,
      trianglesInView: roundTris,
      drawCallsInView: calls,
      tris: roundTris,
      calls,
      grass: gStats,
      chunksTested: treeChunks.length + bushChunks.length,
      chunksVisible: chunksVis + gStats.chunksVisible,
    };
  }

  // Pre-compile all flora shaders & upload GPU buffers behind the loading screen (zero runtime shader links)
  _syncSun();
  if (renderer && scene) {
    const warmCam = camera || new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 2000);
    const touched = [];
    for (const sp of placed.treeSpecies) {
      for (let lod = 0; lod < 3; lod++) {
        const slot = treePools[sp][lod];
        if (slot.bark) {
          slot.bark.mesh.count = 1;
          slot.bark.mesh.visible = true;
          touched.push(slot.bark.mesh);
        }
        if (slot.fol) {
          slot.fol.mesh.count = 1;
          slot.fol.mesh.visible = true;
          touched.push(slot.fol.mesh);
        }
      }
    }
    for (const sp of placed.bushSpecies) {
      for (let lod = 0; lod < 2; lod++) {
        const slot = bushPools[sp][lod];
        if (slot.fol) {
          slot.fol.mesh.count = 1;
          slot.fol.mesh.visible = true;
          touched.push(slot.fol.mesh);
        }
      }
    }
    try {
      renderer.compile(group, warmCam, scene);
    } catch {
      // Headless / mock renderer fallback
    }
    for (let i = 0; i < touched.length; i++) {
      touched[i].count = 0;
      touched[i].visible = false;
    }
  }

  // Optional initial build if camera is provided at init
  if (camera) {
    _rebuildInstances(camera, 0, true);
    dirty = false;
    snapLods = false;
  }

  return {
    group,
    update(dt, cam) {
      const cdt = Math.min(0.1, Math.max(0, dt || 0));
      simTime += cdt;
      uniforms.uTime.value += cdt;
      _syncSun();
      if (!cam) return;
      if (treeShadows) {
        const volume = shadowVolumeFor(cam);
        if (separateShadows !== !!volume) {
          separateShadows = !!volume;
          _applyQualitySettings();
          dirty = true;
        }
        treeShadows.update(volume, cfg);
      }
      cam.getWorldPosition(_camPos);
      cam.getWorldDirection(_camDir);
      _syncCarWakes();
      const distSq = _camPos.distanceToSquared(_lastCamPos);
      const camJump = distSq > 625.0; // > 25 m teleport snaps cleanly without phantom cross-fade
      const moved = distSq > 0.64;
      const turned = _camDir.dot(_lastCamDir) < 0.9994;
      if (dirty || moved || turned || activeBlends > 0) {
        const doSnap = snapLods || camJump;
        dirty = false;
        snapLods = false;
        _rebuildInstances(cam, cdt, doSnap);
      } else {
        // Keep GPU clipmap camera anchor & FOV-responsive projected-blade-size scaling live every frame
        const gNext = grassSys.update(cam, { dt: cdt, quality: curQuality });
        if (gNext.instances !== _lastStats.visibleGrass || gNext.tris !== (_lastStats.grass?.tris ?? -1)) {
          const prevGrassTris = _lastStats.grass?.tris ?? 0;
          const prevGrassCalls = _lastStats.grass?.calls ?? 0;
          _lastStats.visibleGrass = gNext.instances;
          _lastStats.instances = _lastStats.visibleTrees + _lastStats.visibleBushes + gNext.instances;
          _lastStats.tris = Math.max(0, _lastStats.tris - prevGrassTris) + gNext.tris;
          _lastStats.trianglesInView = _lastStats.tris;
          _lastStats.calls = Math.max(0, _lastStats.calls - prevGrassCalls) + gNext.calls;
          _lastStats.drawCallsInView = _lastStats.calls;
        }
        _lastStats.grass = gNext;
      }
    },
    setQuality(q) {
      if (!QUALITY_CFG[q] || q === curQuality) return;
      curQuality = q;
      cfg = QUALITY_CFG[curQuality];
      _applyQualitySettings();
      grassSys.setQuality(q);
      dirty = true;
      snapLods = true;
    },
    /** Tests only: 2 draws every tree as its far card, anything else gives the normal choice back. */
    setDebugLod(v) {
      debugLod = v === 2 ? 2 : -1;
      dirty = true;
      snapLods = true;
    },
    getTreePlacements() {
      return placed.trees;
    },
    getGrassSystem() {
      return grassSys;
    },
    setGrassDensity(d) {
      const next = Math.min(1.0, Math.max(0.40, Number.isFinite(d) ? d : 1.0));
      grassSys.setDensity(next);
    },
    setDensity(d) {
      const next = Math.min(1.0, Math.max(0.35, Number(d) || 1.0));
      if (Math.abs(next - densityScale) < 0.02) return;
      densityScale = next;
      grassSys.setDensity(next);
      dirty = true;
    },
    setWind(strength, direction) {
      if (typeof strength === 'number') uniforms.uWindStrength.value = Math.max(0, strength);
      if (direction) {
        if (typeof direction === 'number') {
          uniforms.uWindDir.value.set(Math.cos(direction), Math.sin(direction)).normalize();
        } else if (typeof direction.x === 'number') {
          uniforms.uWindDir.value.set(direction.x, direction.z ?? direction.y ?? 0);
          if (uniforms.uWindDir.value.lengthSq() > 1e-6) uniforms.uWindDir.value.normalize();
        }
      }
    },
    setTime(t) {
      const nt = Math.max(0, Number(t) || 0);
      simTime = nt;
      uniforms.uTime.value = nt;
    },
    snapLods() {
      dirty = true;
      snapLods = true;
      grassSys.markDirty();
    },
    stats() {
      return {
        ..._lastStats,
        lodCounts: [..._lastStats.lodCounts],
        grass: grassSys.stats(),
      };
    },
    dispose() {
      if (solidHandle && typeof solidHandle.remove === 'function') solidHandle.remove();
      else if (world && world.solids && typeof world.solids.removeTag === 'function') world.solids.removeTag('nature');
      if (group.parent) group.parent.remove(group);
      for (const sp of placed.treeSpecies) {
        for (let lod = 0; lod < 3; lod++) {
          const s = treePools[sp][lod];
          if (s.bark) { s.bark.geo.dispose(); s.bark.mesh.dispose(); }
          if (s.fol) { s.fol.geo.dispose(); s.fol.mesh.dispose(); }
        }
      }
      for (const sp of placed.bushSpecies) {
        for (let lod = 0; lod < 2; lod++) {
          const s = bushPools[sp][lod];
          if (s.fol) { s.fol.geo.dispose(); s.fol.mesh.dispose(); }
        }
      }
      grassSys.dispose();
      for (let i = 0; i < impostorMats.length; i++) impostorMats[i].dispose();
      if (treeShadows) treeShadows.dispose();
      if (impostorBake) impostorBake.dispose();
      mats.dispose();
    },
  };
}
