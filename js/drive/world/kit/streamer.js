// Track-ahead spatial zone tracker, time-sliced zone streamer, and WebGL2 GPU buffer pre-uploader.
// Ensures trackside structure, barrier, and floodlight zones are built and uploaded to WebGL2 buffers
// several seconds ahead of the car (at up to 340+ km/h) in bounded per-frame time slices (< 2.5 ms),
// preventing both close-range pop-in and frame-time spikes (> 20 ms) when zones enter view.
import * as THREE from 'three';
import { POPIN_AUDIT_ON, logPopinEvent } from '../../perf/popin-hook.js';

const DEFAULT_SPEED_MPS = 95.0; // 342 km/h conservative lead assumption from frame 0
const MAX_SPEED_MPS = 130.0;
const TELEPORT_DIST_SQ = 140 * 140;

/**
 * Signed wrapped arc-length delta from `camS` to `objS` on a closed loop of length `L`.
 * Positive means ahead of the car along track direction; negative means behind.
 */
export function signedDeltaS(objS, camS, L) {
  if (!(L > 0)) return 0;
  let d = (objS - camS) % L;
  if (d > L * 0.5) d -= L;
  else if (d < -L * 0.5) d += L;
  return d;
}

/**
 * Fast O(1) incremental camera arc-length & velocity tracker along `track.path`.
 * Falls back to a coarse-to-fine scan on initial call or camera teleport (> 140 m).
 */
export function createTrackTracker(track) {
  const path = track && track.path ? track.path : null;
  const L = path && path.length > 0 ? path.length : 0;
  const samp = { x: 0, y: 0, z: 0, nx: 0, nz: 1, tx: 1, tz: 0 };

  let initialized = false;
  let curS = 0;
  let speedS = DEFAULT_SPEED_MPS;
  let teleported = true;
  const lastPos = new THREE.Vector3(1e9, 1e9, 1e9);

  function scanRange(camX, camZ, centerS, halfSpan, step) {
    let bestS = centerS;
    let bestD2 = Infinity;
    for (let o = -halfSpan; o <= halfSpan + 1e-3; o += step) {
      const s = path.wrap(centerS + o);
      path.at(s, samp);
      const dx = samp.x - camX;
      const dz = samp.z - camZ;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = s;
      }
    }
    return bestS;
  }

  function findFullS(camX, camZ) {
    const coarseStep = Math.max(20, L / 180);
    let bestS = 0;
    let bestD2 = Infinity;
    for (let s = 0; s < L; s += coarseStep) {
      path.at(s, samp);
      const dx = samp.x - camX;
      const dz = samp.z - camZ;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestS = s;
      }
    }
    return scanRange(camX, camZ, bestS, coarseStep, 4);
  }

  function update(dt, cam) {
    if (!path || !cam || !(L > 0)) {
      teleported = !initialized;
      initialized = true;
      return { s: 0, length: L, speedS: DEFAULT_SPEED_MPS, teleported };
    }
    const pos = cam.position;
    const movedSq = initialized ? pos.distanceToSquared(lastPos) : Infinity;
    teleported = !initialized || movedSq > TELEPORT_DIST_SQ;

    const prevS = curS;
    if (teleported) {
      curS = findFullS(pos.x, pos.z);
      speedS = DEFAULT_SPEED_MPS;
    } else if (movedSq > 0.25) {
      // Fast local search around predicted s
      const span = Math.max(48, Math.sqrt(movedSq) * 2.2);
      const mid = scanRange(pos.x, pos.z, curS, span, Math.max(6, span * 0.125));
      curS = scanRange(pos.x, pos.z, mid, 12, 3);
      if (dt > 1e-4 && dt < 0.5) {
        const ds = Math.abs(signedDeltaS(curS, prevS, L));
        const instSpeed = Math.min(MAX_SPEED_MPS, ds / dt);
        // Smooth upward quickly, decay slowly so braking doesn't shrink lookahead prematurely
        const alpha = instSpeed > speedS ? 0.35 : 0.05;
        speedS = Math.max(45, speedS + (instSpeed - speedS) * alpha);
      }
    }

    lastPos.copy(pos);
    initialized = true;
    return { s: curS, length: L, speedS, teleported };
  }

  return {
    get length() { return L; },
    get s() { return curS; },
    get speedS() { return speedS; },
    get teleported() { return teleported; },
    update,
  };
}

/**
 * Checks whether a spatial zone with `{ sCenter, halfS, sphere }` lies within either the
 * track-arc-length window (`[-behindDist, +aheadDist]`) or the 3D radial distance (`radialDist`).
 */
export function isZoneInWindow(zone, camPos, camS, L, aheadDist, behindDist, radialDist) {
  const centerDist = zone.sphere.center.distanceTo(camPos);
  const edgeDist = Math.max(0, centerDist - zone.sphere.radius);
  if (edgeDist <= radialDist) return true;
  if (L > 0 && zone.sCenter != null) {
    const ds = signedDeltaS(zone.sCenter, camS, L);
    const pad = zone.halfS || 0;
    if (ds >= -(behindDist + pad) && ds <= (aheadDist + pad)) return true;
  }
  return false;
}

/**
 * Safe WebGL2 geometry pre-uploader using Three.js's public render API into a 1x1 offscreen target.
 * Calling `uploadGeometry(geo)` triggers Three.js `WebGLGeometries.update` & `WebGLBindingStates`
 * for every attribute (`position`, `normal`, `uv`, `aCol`, `aMat`, `aInstA`, `aInstB`) and index
 * buffer with < 0.1 ms GPU cost and zero extra PBR shader variants.
 */
export function createGpuUploader(renderer) {
  const uploaded = new WeakSet();
  let rt = null;
  let scene = null;
  let cam = null;
  let mat = null;
  let dummyGeo = null;
  let proxyMesh = null;
  let disposed = false;

  function ensureInit() {
    if (disposed || !renderer || typeof renderer.render !== 'function') return false;
    if (rt) return true;
    try {
      rt = new THREE.WebGLRenderTarget(1, 1, {
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      });
      scene = new THREE.Scene();
      cam = new THREE.PerspectiveCamera(60, 1, 0.1, 10000);
      cam.position.set(0, 0, 5);
      cam.updateMatrixWorld();
      mat = new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        depthTest: false,
        fog: false,
      });
      dummyGeo = new THREE.BufferGeometry();
      proxyMesh = new THREE.Mesh(dummyGeo, mat);
      proxyMesh.frustumCulled = false;
      proxyMesh.castShadow = false;
      proxyMesh.receiveShadow = false;
      scene.add(proxyMesh);
      return true;
    } catch {
      return false;
    }
  }

  function uploadGeometry(geo) {
    if (!geo || uploaded.has(geo)) return false;
    if (!ensureInit()) {
      uploaded.add(geo);
      return false;
    }
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevShadow = renderer.shadowMap ? renderer.shadowMap.enabled : false;
    const prevXr = renderer.xr ? renderer.xr.enabled : false;
    try {
      proxyMesh.geometry = geo;
      renderer.autoClear = false;
      if (renderer.shadowMap) renderer.shadowMap.enabled = false;
      if (renderer.xr) renderer.xr.enabled = false;
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
      uploaded.add(geo);
      return true;
    } catch {
      uploaded.add(geo);
      return false;
    } finally {
      proxyMesh.geometry = dummyGeo;
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
      if (renderer.shadowMap) renderer.shadowMap.enabled = prevShadow;
      if (renderer.xr) renderer.xr.enabled = prevXr;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rt) rt.dispose();
    if (mat) mat.dispose();
    if (dummyGeo) dummyGeo.dispose();
    rt = null;
    scene = null;
    cam = null;
    mat = null;
    dummyGeo = null;
    proxyMesh = null;
  }

  return { uploadGeometry, dispose };
}

/**
 * Time-sliced zone build & GPU-upload scheduler.
 *
 * Each zone object must expose `{ sCenter, halfS, sphere, streamState }` where:
 *   0 = not built on CPU yet
 *   1 = built on CPU, awaiting GPU VBO upload
 *   2 = built and GPU-resident
 */
export function createZoneStreamer({
  zones,
  buildZone,
  uploadZone,
  budgetMs = 2.4,
  maxOpsPerFrame = 2,
} = {}) {
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  let builtCount = 0;
  let uploadedCount = 0;
  let lastStepMs = 0;

  function doBuild(z) {
    if (z.streamState >= 1) return;
    const t0 = POPIN_AUDIT_ON ? now() : 0;
    buildZone(z);
    z.streamState = 1;
    builtCount++;
    if (POPIN_AUDIT_ON) {
      const dt = now() - t0;
      const sp = z.sphere;
      logPopinEvent({
        kind: 'chunk_build',
        cls: z.streamCls || 'zone_chunk',
        id: String(z.id != null ? z.id : `s${Math.round(z.sCenter || 0)}`),
        pos: sp ? [sp.center.x, sp.center.y, sp.center.z] : null,
        radius: sp ? sp.radius : 40,
        height: sp ? Math.min(24, sp.radius * 0.5) : 12,
        ms: dt,
        detail: `s=${Math.round(z.sCenter || 0)}`,
      });
    }
  }

  function doUpload(z) {
    if (z.streamState >= 2) return;
    const t0 = POPIN_AUDIT_ON ? now() : 0;
    if (uploadZone) uploadZone(z);
    z.streamState = 2;
    uploadedCount++;
    if (POPIN_AUDIT_ON) {
      const dt = now() - t0;
      const sp = z.sphere;
      logPopinEvent({
        kind: 'late_upload',
        cls: z.streamCls || 'zone_upload',
        id: String(z.id != null ? z.id : `s${Math.round(z.sCenter || 0)}`),
        pos: sp ? [sp.center.x, sp.center.y, sp.center.z] : null,
        radius: sp ? sp.radius : 40,
        height: sp ? Math.min(24, sp.radius * 0.5) : 12,
        ms: dt,
        detail: `s=${Math.round(z.sCenter || 0)}`,
      });
    }
  }

  function step({
    camPos,
    camS = 0,
    speedS = DEFAULT_SPEED_MPS,
    trackLen = 0,
    aheadDist = 1600,
    behindDist = 450,
    radialDist = 1600,
    syncVisible = false,
  }) {
    if (!zones || !zones.length) {
      lastStepMs = 0;
      return;
    }
    if (uploadedCount >= zones.length) {
      lastStepMs = 0;
      return;
    }

    const t0 = now();
    const leadSec = 8.0; // >= 8 seconds travel lead ahead of the visible horizon (760+ m at 340 km/h)
    const leadDist = Math.max(760, speedS * leadSec);
    const preloadAhead = aheadDist + leadDist;
    const preloadBehind = behindDist + 360;
    const preloadRadial = radialDist + leadDist;

    // 1. On startup or camera teleport: synchronously guarantee every currently visible zone is ready
    if (syncVisible) {
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (z.streamState >= 2) continue;
        if (isZoneInWindow(z, camPos, camS, trackLen, aheadDist, behindDist, radialDist)) {
          doBuild(z);
          doUpload(z);
        }
      }
      lastStepMs = now() - t0;
      return;
    }

    // 2. Normal driving: strictly time-sliced ahead-of-car build & upload (<= budgetMs per frame)
    let ops = 0;
    while (ops < maxOpsPerFrame && uploadedCount < zones.length) {
      if (ops > 0 && (now() - t0) >= budgetMs) break;

      // Pick highest-priority pending zone:
      //   Priority 0: inside visible window (emergency catch-up)
      //   Priority 1: ahead within preload window (nearest ahead first)
      //   Priority 2: behind/radial within preload window (nearest first)
      //   Priority 3: background circuit warm-up (nearest along track ahead)
      let best = null;
      let bestTier = 99;
      let bestScore = Infinity;

      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (z.streamState >= 2) continue;

        const centerDist = z.sphere.center.distanceTo(camPos);
        const edgeDist = Math.max(0, centerDist - z.sphere.radius);
        const ds = trackLen > 0 && z.sCenter != null ? signedDeltaS(z.sCenter, camS, trackLen) : edgeDist;
        const pad = z.halfS || 0;

        let pTier = 3;
        let score = ds >= -pad ? Math.max(0, ds) : (trackLen > 0 ? trackLen + ds : edgeDist);

        if (edgeDist <= radialDist || (ds >= -(behindDist + pad) && ds <= (aheadDist + pad))) {
          pTier = 0;
          score = edgeDist;
        } else if (ds >= -pad && ds <= (preloadAhead + pad)) {
          pTier = 1;
          score = Math.max(0, ds);
        } else if (edgeDist <= preloadRadial || (ds >= -(preloadBehind + pad) && ds < -pad)) {
          pTier = 2;
          score = edgeDist;
        }

        // Slightly prefer finishing an already-built zone's GPU upload before building a brand new zone
        if (z.streamState === 1) score -= 25;

        if (pTier < bestTier || (pTier === bestTier && score < bestScore)) {
          bestTier = pTier;
          bestScore = score;
          best = z;
        }
      }

      if (!best) break;
      if (best.streamState === 0) {
        doBuild(best);
      } else {
        doUpload(best);
      }
      ops++;
    }

    lastStepMs = now() - t0;
  }

  function buildAll() {
    if (!zones || !zones.length) {
      lastStepMs = 0;
      return;
    }
    const t0 = now();
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (z.streamState >= 2) continue;
      if (z.streamState === 0) doBuild(z);
      if (z.streamState === 1) doUpload(z);
    }
    lastStepMs = now() - t0;
  }

  function recount() {
    builtCount = 0;
    uploadedCount = 0;
    if (!zones) return;
    for (let i = 0; i < zones.length; i++) {
      const s = zones[i].streamState || 0;
      if (s >= 1) builtCount++;
      if (s >= 2) uploadedCount++;
    }
  }
  recount();

  function stats() {
    return {
      zonesTotal: zones ? zones.length : 0,
      zonesBuilt: builtCount,
      zonesUploaded: uploadedCount,
      lastStepMs,
    };
  }

  return { step, buildAll, recount, stats };
}
