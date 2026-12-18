// Trackside 3D modular prop & structure kit (100% pure procedural JS + WebGL2 shaders).
// Zero GLTFLoader, zero .glb, zero external texture atlases:
//   - All 27 prototypes (18 structure/prop pieces + 9 barrier/catch-fence pieces) are generated once
//     in typed-array BufferGeometries across LOD 0/1/2 and rendered via shared chunked InstancedMesh
//     runtimes using 4 WebGL2 shader programs (SOLID, FACADE, GLASS, FENCE) + 1 shared 256x256 noise texture.
//   - Strips replaced legacy scenery geometry (leaving retaining skirts, bridges, tunnels, kerbs, and race-view intact).
//   - Registers authoritative parametric Rapier solid colliders via world.solids.add(..., { tag: 'props' }).
import * as THREE from 'three';
import { FAM } from './kit/ids.js';
import { getProceduralKit } from './kit/index.js';
import { createKitMaterials } from './kit/shaders.js';
import { createProceduralStructures, KIT_TIERS } from './kit/runtime.js';
import { preloadPitGarageGlb } from './kit/garage-glb.js';
import { createBarriersRuntime, BARRIER_TIERS } from './kit/barriers-runtime.js';
import { createFloodlightsRuntime, FLOOD_TIERS } from './kit/floodlights.js';
import { buildPropColliders, buildFloodlightColliders } from './kit/colliders.js';
import { createTrackTracker, createGpuUploader } from './kit/streamer.js';
import { enhanceFacadeMaterials } from '../../scenery/facades.js';
import { createPitFloor } from '../../pitfloor.js';

const VALID_TIERS = Object.freeze({ ultra: 1, high: 1, med: 1, low: 1 });

/**
 * Returns the cached pure-procedural trackside kit (27 pieces, LOD 0/1/2).
 * Async signature preserved for caller compatibility (dev/props.js, tests).
 */
export async function loadTracksideKit() {
  const kit = getProceduralKit();
  return { pieces: kit.pieces, names: kit.names, procedural: true };
}

/**
 * Creates a non-instanced procedural material set for single-mesh inspection (dev/props.js lineup).
 */
export function buildKitMaterials(_kit, { renderer = null, quality = 'high', isNight = false, isDusk = false, wet = 0 } = {}) {
  const tier = BARRIER_TIERS[quality] || BARRIER_TIERS.high;
  const maxAniso = renderer && renderer.capabilities ? renderer.capabilities.getMaxAnisotropy() : 4;
  const mats = createKitMaterials({
    instanced: false,
    night: isNight,
    dusk: isDusk,
    wet,
    aniso: Math.min(maxAniso, tier.aniso),
    quality,
  });
  return {
    get(prim) {
      return mats.get(prim ? prim.family : FAM.SOLID);
    },
    getDepth(prim) {
      return mats.getDepth(prim ? prim.family : FAM.SOLID);
    },
    setAniso(nextAniso) {
      mats.setAniso(Math.min(maxAniso, nextAniso));
    },
    setTime(t) {
      mats.setTime(t);
    },
    dispose() {
      mats.dispose();
    },
  };
}

// ---- Polyline resampling into sheared-vertical world-space instance matrices per barrier piece

function sampleBarrierRuns(runs, kitPieces, trackLen = 0) {
  const byPiece = {};
  if (!runs || !runs.length) return byPiece;

  const p0 = [0, 0, 0, 0];
  const p1 = [0, 0, 0, 0];

  const wrapInterpS = (s0, s1, f) => {
    let ds = s1 - s0;
    if (trackLen > 0) {
      if (ds > trackLen * 0.5) ds -= trackLen;
      else if (ds < -trackLen * 0.5) ds += trackLen;
      let s = s0 + ds * f;
      s %= trackLen;
      return s < 0 ? s + trackLen : s;
    }
    return s0 + ds * f;
  };

  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const pieceSpec = run && kitPieces[run.piece];
    if (!pieceSpec) continue;
    const moduleLen = pieceSpec.length;
    const pts = run.pts;
    const nPts = pts ? (pts.length >> 2) : 0;
    if (nPts < 2 || moduleLen <= 0) continue;

    const cum = new Float64Array(nPts);
    let total = 0;
    for (let i = 1; i < nPts; i++) {
      const i0 = (i - 1) << 2;
      const i1 = i << 2;
      total += Math.hypot(pts[i1] - pts[i0], pts[i1 + 1] - pts[i0 + 1], pts[i1 + 2] - pts[i0 + 2]);
      cum[i] = total;
    }
    if (total < 0.35) continue;

    const count = Math.max(1, Math.round(total / moduleLen));
    const step = total / count;
    const sg = run.sg;
    const sideCode = run.role === 'pit' ? 2 : (sg > 0 ? 1 : -1);

    let b = byPiece[run.piece];
    if (!b) {
      b = { mats: [], sValues: [], sides: [] };
      byPiece[run.piece] = b;
    }

    let seg = 0;
    const sampleAt = (dist, out) => {
      while (seg < nPts - 2 && cum[seg + 1] < dist) seg++;
      const c0 = cum[seg];
      const c1 = cum[seg + 1];
      const f = c1 > c0 ? (dist - c0) / (c1 - c0) : 0;
      const i0 = seg << 2;
      const i1 = (seg + 1) << 2;
      out[0] = pts[i0] + (pts[i1] - pts[i0]) * f;
      out[1] = pts[i0 + 1] + (pts[i1 + 1] - pts[i0 + 1]) * f;
      out[2] = pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * f;
      out[3] = wrapInterpS(pts[i0 + 3], pts[i1 + 3], f);
    };

    for (let k = 0; k < count; k++) {
      sampleAt(k * step, p0);
      sampleAt((k + 1) * step, p1);
      const dx = sg > 0 ? (p1[0] - p0[0]) : (p0[0] - p1[0]);
      const dy = sg > 0 ? (p1[1] - p0[1]) : (p0[1] - p1[1]);
      const dz = sg > 0 ? (p1[2] - p0[2]) : (p0[2] - p1[2]);
      const dh = Math.hypot(dx, dz);
      if (dh < 1e-4) continue;

      // Right-handed basis: +X outward (Y x D), +Y plumb vertical, +Z exact span along run
      const xx = dz / dh;
      const xz = -dx / dh;
      const invL = 1 / moduleLen;
      const zx = dx * invL;
      const zy = dy * invL;
      const zz = dz * invL;
      const cx = 0.5 * (p0[0] + p1[0]);
      const cy = 0.5 * (p0[1] + p1[1]);
      const cz = 0.5 * (p0[2] + p1[2]);

      b.mats.push(
        xx, 0,  xz, 0,
        0,  1,  0,  0,
        zx, zy, zz, 0,
        cx, cy, cz, 1,
      );
      b.sValues.push(wrapInterpS(p0[3], p1[3], 0.5));
      b.sides.push(sideCode);
    }
  }

  const out = {};
  for (const [pieceName, b] of Object.entries(byPiece)) {
    out[pieceName] = {
      mats: new Float32Array(b.mats),
      sValues: new Float32Array(b.sValues),
      sides: new Int8Array(b.sides),
      count: b.sValues.length,
    };
  }
  return out;
}

// ---- Legacy mesh stripping (surgical multi-category per-index-range compaction, restorable on dispose)

function stripLegacyCategories(track, categories) {
  const undo = [];
  const legacyMap = track && track.scenery && track.scenery.propLegacy;
  if (!legacyMap || !track.group) return undo;

  const entries = [];
  for (let i = 0; i < categories.length; i++) {
    const list = legacyMap[categories[i]];
    if (list && list.length) entries.push(...list);
  }
  if (!entries.length) return undo;

  const meshesByKey = new Map();
  track.group.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.name) return;
    let list = meshesByKey.get(obj.name);
    if (!list) { list = []; meshesByKey.set(obj.name, list); }
    list.push(obj);
  });

  const near3 = (arr, idx, ref) => (
    Math.abs(arr[idx] - ref[0]) < 2e-3 &&
    Math.abs(arr[idx + 1] - ref[1]) < 2e-3 &&
    Math.abs(arr[idx + 2] - ref[2]) < 2e-3
  );

  // Group and merge all index ranges per target mesh BEFORE compacting once against the original buffer
  const rangesByMesh = new Map();
  for (const rec of entries) {
    const cands = meshesByKey.get(rec.key);
    if (!cands) continue;
    let target = null;
    for (const m of cands) {
      const pos = m.geometry.attributes && m.geometry.attributes.position;
      if (!pos || pos.count <= rec.firstIdx) continue;
      if (near3(pos.array, 0, rec.v0) && near3(pos.array, rec.firstIdx * 3, rec.vFirst)) {
        target = m;
        break;
      }
    }
    if (!target) continue;
    let rList = rangesByMesh.get(target);
    if (!rList) { rList = []; rangesByMesh.set(target, rList); }
    for (let r = 0; r < rec.ranges.length; r++) rList.push(rec.ranges[r]);
  }

  for (const [target, rawRanges] of rangesByMesh.entries()) {
    const geo = target.geometry;
    const idxAttr = geo.index;
    if (!idxAttr || !rawRanges.length) continue;
    const oldArr = idxAttr.array;
    const total = oldArr.length;

    // Sort and coalesce overlapping/adjacent index ranges
    rawRanges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (let r = 0; r < rawRanges.length; r++) {
      const a = Math.max(0, rawRanges[r][0]);
      const b = Math.min(total, rawRanges[r][1]);
      if (b <= a) continue;
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) {
        if (b > last[1]) last[1] = b;
      } else {
        merged.push([a, b]);
      }
    }

    let removed = 0;
    for (let r = 0; r < merged.length; r++) removed += merged[r][1] - merged[r][0];
    if (removed <= 0) continue;

    if (removed >= total) {
      const prevVis = target.visible;
      target.visible = false;
      undo.push(() => { target.visible = prevVis; });
    } else {
      const kept = total - removed;
      const Ctor = oldArr.constructor;
      const compact = new Ctor(kept);
      let dst = 0, src = 0;
      for (let r = 0; r < merged.length; r++) {
        const a = merged[r][0], b = merged[r][1];
        if (a > src) {
          compact.set(oldArr.subarray(src, a), dst);
          dst += a - src;
        }
        src = b;
      }
      if (src < total) compact.set(oldArr.subarray(src, total), dst);

      const prevIndex = idxAttr;
      const nextIndex = new THREE.BufferAttribute(compact, 1);
      geo.setIndex(nextIndex);
      geo.computeBoundingSphere();
      undo.push(() => {
        geo.setIndex(prevIndex);
        geo.computeBoundingSphere();
      });
    }
  }
  return undo;
}

// ---- Main factory

function readSkyLighting(sky, nativeNight, nativeDusk) {
  const skyNight = sky
    ? (typeof sky.nightFactor === 'number'
      ? Math.max(0, Math.min(1, sky.nightFactor))
      : (sky.preset === 'night' ? 1 : 0))
    : 0;
  const skyDusk = sky && (sky.dusk || sky.preset === 'dusk' || sky.preset === 'sunset') ? 1 : 0;
  const explicitDay = !!(nativeNight && sky && skyNight < 0.15 && !skyDusk && sky.preset && sky.preset !== 'night');
  const night = explicitDay ? 0 : Math.max(nativeNight ? 1 : 0, skyNight);
  const dusk = night > 0.5 ? 0 : Math.max(nativeDusk ? 1 : 0, skyDusk);
  return { night, dusk, explicitDay, wantFloods: night > 0.04 || dusk > 0.04 };
}

export async function createProps({ renderer = null, scene = null, track = null, quality = 'high', sky = null, camera = null, world = null } = {}) {
  const kit = getProceduralKit();
  let curQuality = VALID_TIERS[quality] ? quality : 'high';
  const nativeNight = !!(track && track.scenery && track.scenery.night);
  const nativeDusk = !!(track && track.scenery && track.scenery.dusk);
  let curEnv = readSkyLighting(sky, nativeNight, nativeDusk);
  const wet = (track && track.scenery && track.scenery.wet) ? 1 : 0;

  const group = new THREE.Group();
  group.name = 'trackside-props';
  if (scene) scene.add(group);

  // Shared O(1) track-ahead arc-length tracker + safe WebGL2 1x1 RT buffer pre-uploader
  const tracker = createTrackTracker(track);
  const gpuUploader = createGpuUploader(renderer);
  const trackLen = track && track.path ? track.path.length : 0;

  // Preload Blender-modelled pit garage GLBs + single shared 2048px atlas before building structures
  await preloadPitGarageGlb(renderer);

  // 1. Procedural WebGL2 trackside structures (grandstands + 3D crowd, pit complex + garages + race control, gantries)
  const structures = createProceduralStructures({
    renderer,
    track,
    group,
    quality: curQuality,
    isNight: curEnv.night > 0.5,
    isDusk: curEnv.dusk > 0.5,
    wet,
    tracker,
    gpuUploader,
  });
  structures.materials.setEnv({ night: curEnv.night, dusk: curEnv.dusk, wet });

  // 2. Procedural WebGL2 trackside barriers & catch fences (shares exact 4 WebGL2 programs & 0.25 MB noise VRAM)
  const runs = (track && track.scenery && track.scenery.propLayout && track.scenery.propLayout.barriers) || [];
  const sampledRuns = sampleBarrierRuns(runs, kit.pieces, trackLen);
  const barriers = createBarriersRuntime({
    sampledRuns,
    materials: structures.materials,
    renderer,
    group,
    quality: curQuality,
    isNight: curEnv.night > 0.5,
    isDusk: curEnv.dusk > 0.5,
    wet,
    trackLen,
    tracker,
    gpuUploader,
  });

  // 3. Procedural SP = 36 m stadium floodlight masts (active only at night/dusk; 0 calls / 0 tris in daytime)
  const floodlights = createFloodlightsRuntime({
    track,
    materials: structures.materials,
    group,
    quality: curQuality,
    active: curEnv.wantFloods,
    kitPieces: kit.pieces,
    tracker,
    gpuUploader,
  });

  // 4. Authoritative parametric Rapier colliders derived from the exact same dimensions & instance matrices
  //    (spline-covered track/pit barriers remain owned by track-solids.js to avoid duplicate colliders;
  //    floodlight mast base colliders are registered dynamically only when masts are active)
  const baseColliders = buildPropColliders({
    layout: track && track.scenery && track.scenery.propLayout,
  });
  // The apron and floor of the garage bays are higher than the lane: a car over them stands on them (js/pitfloor.js)
  const floorPath = (world && world.path) || (track && track.path);
  if (floorPath && floorPath.pit) floorPath.pit.floor = createPitFloor(track && track.scenery && track.scenery.propLayout && track.scenery.propLayout.instances);
  const floodColliders = buildFloodlightColliders(floodlights.placements);
  const colliders = curEnv.wantFloods ? [...baseColliders, ...floodColliders] : [...baseColliders];
  const solidsHandle = (world && world.solids && baseColliders.length)
    ? world.solids.add(baseColliders, { tag: 'props' })
    : null;
  // [physics_engineer] Once real open pit_garage_bay colliders are active, remove the temporary
  // headless pit-front closure wall so open pit garages are drivable with zero invisible wall.
  let restoredPitFrontSolids = null;
  if (world && world.solids && baseColliders.some(c => typeof c.id === 'string' && c.id.startsWith('pit_garage_bay_'))) {
    restoredPitFrontSolids = world.solids.list().filter(e => e.tag === 'track-pit-front');
    if (restoredPitFrontSolids.length) world.solids.removeTag('track-pit-front');
  }
  let floodSolidsHandle = null;
  function syncFloodSolids(active) {
    if (active) {
      if (!floodSolidsHandle && world && world.solids && floodColliders.length) {
        floodSolidsHandle = world.solids.add(floodColliders, { tag: 'props-floodlights' });
      }
    } else if (floodSolidsHandle) {
      floodSolidsHandle.remove();
      floodSolidsHandle = null;
    }
    colliders.length = 0;
    for (let i = 0; i < baseColliders.length; i++) colliders.push(baseColliders[i]);
    if (active) {
      for (let i = 0; i < floodColliders.length; i++) colliders.push(floodColliders[i]);
    }
  }
  syncFloodSolids(curEnv.wantFloods);

  // 5. Strip replaced legacy barriers, gantries, pit building, race control, grandstands & floodlights
  const legacyUndo = stripLegacyCategories(track, ['barriers', 'gantries', 'pitBuilding', 'raceControl', 'grandstands', 'floodlights']);

  // 5b. Enhance building facade materials with PBR normal/mask maps + WebGL2 recessed-reveal/interior-mapping shader
  const facadeEnh = enhanceFacadeMaterials(track, {
    isNight: curEnv.night > 0.5,
    isDusk: curEnv.dusk > 0.5,
    explicitDay: curEnv.explicitDay,
    quality: curQuality,
  });
  const nightArchNodes = [];
  const archDetailMats = new Set();
  if (track && track.group) {
    track.group.traverse(obj => {
      if (!obj || !obj.isMesh) return;
      if (obj.name === 'night-arch-glow' || obj.name === 'night-facade-wash' || obj.name === 'night-sign-panels') {
        nightArchNodes.push(obj);
      } else if (obj.name === 'bld-arch-detail' && obj.material) {
        archDetailMats.add(obj.material);
      }
    });
  }
  function syncBackdropLighting(env) {
    facadeEnh.setEnv({ night: env.night, dusk: env.dusk, explicitDay: env.explicitDay });
    const showNightArch = !env.explicitDay;
    for (let i = 0; i < nightArchNodes.length; i++) nightArchNodes[i].visible = showNightArch;
    const detScale = (nativeNight && !env.explicitDay) ? 0.40 : (env.dusk > 0.2 ? 0.82 : 1.0);
    for (const m of archDetailMats) m.color.setRGB(detScale, detScale, detScale);
  }
  syncBackdropLighting(curEnv);

  // Hide legacy hard-edged additive floodGlow sprites (HDR lamp faces use real Karis bloom),
  // while exposing exact lamp positions on an invisible 'floodGlow' Points node when night is active
  // so rain.js automatically illuminates falling rain cones on any circuit (?sky=night&rain=...).
  let syntheticFloodGlow = null;
  if (track && track.group) {
    const existingGlow = track.group.getObjectByName('floodGlow');
    if (existingGlow) {
      const prevVis = existingGlow.visible;
      existingGlow.visible = false;
      legacyUndo.push(() => { existingGlow.visible = prevVis; });
    } else if (curEnv.wantFloods && floodlights.lampPositions.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(floodlights.lampPositions, 3));
      const m = new THREE.PointsMaterial({ size: 1, visible: false });
      syntheticFloodGlow = new THREE.Points(g, m);
      syntheticFloodGlow.name = 'floodGlow';
      syntheticFloodGlow.visible = false;
      syntheticFloodGlow.frustumCulled = false;
      track.group.add(syntheticFloodGlow);
    }
  }

  function update(dt, cam) {
    const activeCam = cam || camera;
    if (sky) {
      const nextEnv = readSkyLighting(sky, nativeNight, nativeDusk);
      if (
        Math.abs(nextEnv.night - curEnv.night) > 0.005 ||
        Math.abs(nextEnv.dusk - curEnv.dusk) > 0.005 ||
        nextEnv.explicitDay !== curEnv.explicitDay ||
        nextEnv.wantFloods !== curEnv.wantFloods
      ) {
        curEnv = nextEnv;
        structures.materials.setEnv({ night: curEnv.night, dusk: curEnv.dusk });
        syncBackdropLighting(curEnv);
        floodlights.setActive(curEnv.wantFloods);
        syncFloodSolids(curEnv.wantFloods);
      }
    }
    if (activeCam) tracker.update(dt, activeCam);
    structures.update(dt, activeCam);
    barriers.update(dt, activeCam);
    floodlights.update(dt, activeCam);
  }

  function setQuality(q) {
    const next = VALID_TIERS[q] ? q : curQuality;
    if (next === curQuality) return curQuality;
    curQuality = next;
    structures.setQuality(curQuality);
    barriers.setQuality(curQuality);
    floodlights.setQuality(curQuality);
    return curQuality;
  }

  function setCrowdDensity(d) {
    if (structures && typeof structures.setCrowdDensity === 'function') {
      return structures.setCrowdDensity(d);
    }
    return 1.0;
  }

  function stats() {
    const st = structures.stats();
    const br = barriers.stats();
    const fl = floodlights.stats();
    const calls = st.calls + br.calls + fl.calls;
    const tris = st.tris + br.tris + fl.tris;
    const shadowTris = st.shadowTris + br.shadowTris + fl.shadowTris;
    const instances = st.instances + br.instances + fl.instances;
    return {
      calls,
      tris,
      shadowTris,
      instances,
      drawCalls: calls,
      trisVisible: tris,
      instancesVisible: instances,
      instancesTotal: st.instancesTotal + br.instancesTotal + (fl.active ? fl.instancesTotal : 0),
      chunksVisible: st.chunksVisible + br.chunksVisible + fl.chunksVisible,
      chunksTotal: st.chunksTotal + br.chunksTotal + fl.chunksTotal,
      lodCounts: [
        st.lodCounts[0] + br.lodCounts[0] + fl.lodCounts[0],
        st.lodCounts[1] + br.lodCounts[1] + fl.lodCounts[1],
        st.lodCounts[2] + br.lodCounts[2] + fl.lodCounts[2],
      ],
      quality: curQuality,
      piecesLoaded: kit.names.length,
      colliders: colliders.length,
      structures: st,
      barriers: br,
      floodlights: fl,
    };
  }

  function dispose() {
    if (floodSolidsHandle) { floodSolidsHandle.remove(); floodSolidsHandle = null; }
    if (solidsHandle) solidsHandle.remove();
    if (restoredPitFrontSolids && restoredPitFrontSolids.length && world && world.solids) {
      world.solids.add(restoredPitFrontSolids, { tag: 'track-pit-front' });
      restoredPitFrontSolids = null;
    }
    if (syntheticFloodGlow) {
      syntheticFloodGlow.removeFromParent();
      syntheticFloodGlow.geometry.dispose();
      syntheticFloodGlow.material.dispose();
      syntheticFloodGlow = null;
    }
    facadeEnh.dispose();
    floodlights.dispose();
    barriers.dispose();
    structures.dispose();
    gpuUploader.dispose();
    for (let i = legacyUndo.length - 1; i >= 0; i--) legacyUndo[i]();
    legacyUndo.length = 0;
    group.removeFromParent();
  }

  function prebuildAll() {
    structures.prebuildAll();
    barriers.prebuildAll();
    floodlights.prebuildAll();
  }
  // Build & GPU-upload all structure, barrier, and active floodlight zones behind the loading screen
  prebuildAll();

  // Initial pack if a camera was provided
  if (camera) {
    tracker.update(0, camera);
    structures.update(0, camera);
    barriers.update(0, camera);
    floodlights.update(0, camera);
  }

  return { group, prebuildAll, update, setQuality, setCrowdDensity, stats, dispose, colliders, floodlightPositions: floodlights.lampPositions };
}

export { KIT_TIERS, BARRIER_TIERS, FLOOD_TIERS };
export default { createProps, loadTracksideKit, buildKitMaterials };
