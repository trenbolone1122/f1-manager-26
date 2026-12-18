// Rapier WASM 3D rigid-body, solid-world contact solver, crash mechanics, energy-based
// per-part damage, pooled dynamic debris, and hybrid dynamic/kinematic AI body manager.
// Pure math (zero DOM, zero three.js). Works identically in Node tests and browser sessions.

import { G, SPEC_2026, clamp, wrapAngle } from './config.js';
import { COLLISION_GROUPS, KIND_PROPS, packGroups } from './solids.js';
import { inferBarrierKind } from './track-solids.js';
import {
  createDamageState, createSpotSlots, resetSpotSlots,
  kindToSpotCode, recordImpactSpot, resetDamageState, syncDamageState,
} from './damage-state.js';

const CG = COLLISION_GROUPS;
const HALF_SQRT2 = Math.SQRT1_2;

// Collision group masks (membership << 16 | filter):
// - Chassis collides solidly with walls, props, terrain, kerbs, sausage kerbs, other cars, wheels, and debris.
// - Wheel colliders collide solidly with walls, props, raised sausage kerbs, other cars & wheels (rolling on
//   smooth tarmac/low kerbs is handled by the 480 Hz 4-corner suspension + Pacejka tyre model so tyres never snag trimesh seams).
const MASK_CHASSIS = packGroups(
  CG.CHASSIS,
  CG.WALL | CG.PROP | CG.TERRAIN | CG.KERB | CG.KERB_HIGH | CG.AI_CAR | CG.WHEEL | CG.CHASSIS,
);
const MASK_WHEEL = packGroups(
  CG.WHEEL,
  CG.WALL | CG.PROP | CG.KERB_HIGH | CG.AI_CAR | CG.CHASSIS | CG.WHEEL,
);
// Post-reset (R) brief ghost grace: solid against all walls/props/kerbs/terrain, non-colliding vs rivals until clear
const MASK_CHASSIS_GHOST = packGroups(
  CG.CHASSIS,
  CG.WALL | CG.PROP | CG.TERRAIN | CG.KERB | CG.KERB_HIGH | CG.WHEEL | CG.CHASSIS,
);
const MASK_WHEEL_GHOST = packGroups(
  CG.WHEEL,
  CG.WALL | CG.PROP | CG.KERB_HIGH | CG.CHASSIS | CG.WHEEL,
);
const MASK_AI_CAR = packGroups(
  CG.AI_CAR,
  CG.CHASSIS | CG.WHEEL | CG.WALL | CG.PROP | CG.TERRAIN | CG.KERB | CG.KERB_HIGH | CG.AI_CAR,
);
// Kinematic AI bodies (> AI_DYNAMIC_DIST) NEVER touch player or dynamic AI with infinite mass;
// rivals within reach are always promoted to real-mass dynamic bodies before contact can occur.
const MASK_AI_KINEMATIC = packGroups(
  CG.AI_CAR,
  0,
);
// Loose debris collides solidly with terrain, kerbs, walls, and props, never imparting rigid impulses to cars.
// Moving cars brush debris aside via one-way velocity kicks in stepDebrisPool.
const MASK_DEBRIS = packGroups(
  CG.DEBRIS,
  CG.TERRAIN | CG.WALL | CG.PROP | CG.KERB | CG.KERB_HIGH,
);

function staticMaskForGroup(grp) {
  if (grp === CG.TERRAIN) return packGroups(CG.TERRAIN, CG.CHASSIS | CG.AI_CAR | CG.DEBRIS);
  if (grp === CG.KERB) return packGroups(CG.KERB, CG.CHASSIS | CG.AI_CAR | CG.DEBRIS);
  if (grp === CG.KERB_HIGH) return packGroups(CG.KERB_HIGH, CG.CHASSIS | CG.WHEEL | CG.AI_CAR | CG.DEBRIS);
  // WALL or PROP: solid to EVERYTHING
  return packGroups(grp, CG.CHASSIS | CG.WHEEL | CG.AI_CAR | CG.DEBRIS);
}

// Compound collider geometry fitted to car_body_lod2.glb + car_wheels_lod2.glb and matching the full
// 5.30 x 1.90 m (half 2.65 x 0.95 m) solid chassis envelope so cars can never submarine on slopes or
// shrink into an overlap hole when outer aero wings detach.
// Streamlined to 4 convex chassis boxes + 4 wheel cylinders (8 shapes total) for fast narrowphase.
// Car frame: +Z forward, +X left, +Y up.
export const CAR_COLLIDER_PARTS = Object.freeze([
  // Permanent solid chassis core (sidepods + tub) always spans full [-0.95,+0.95] x [-2.65,+2.65], y = [0.15, 0.77]
  // Centered low near CoM so wall/car hits stay flat on the ground without pitching/flipping; low restitution (~0.10).
  // 15-16 cm ground clearance clears low painted kerbs & concave uphill hairpin crests under braking dive.
  { part: 'front_wing', shape: 'box', pos: [0.0, 0.32,  2.74], half: [0.94, 0.16, 0.26], group: 'chassis', detachable: true,  restitution: 0.04, friction: 0.45 },
  { part: 'tub',        shape: 'box', pos: [0.0, 0.46,  0.00], half: [0.56, 0.31, 2.65], group: 'chassis', detachable: false, restitution: 0.04, friction: 0.45 },
  { part: 'sidepods',   shape: 'box', pos: [0.0, 0.40,  0.00], half: [0.95, 0.25, 2.65], group: 'chassis', detachable: false, restitution: 0.04, friction: 0.45 },
  { part: 'rear_wing',  shape: 'box', pos: [0.0, 0.66, -2.35], half: [0.64, 0.20, 0.32], group: 'chassis', detachable: true,  restitution: 0.04, friction: 0.45 },
  // Four wheels (cylinders aligned along local X axle via 90-deg Z rotation)
  { part: 'wheel_FL', shape: 'wheel', corner: 0, pos: [ 0.7635, 0.3595,  1.755], r: 0.359, hw: 0.167, group: 'wheel', restitution: 0.04, friction: 0.48 },
  { part: 'wheel_FR', shape: 'wheel', corner: 1, pos: [-0.7635, 0.3595,  1.755], r: 0.359, hw: 0.167, group: 'wheel', restitution: 0.04, friction: 0.48 },
  { part: 'wheel_RL', shape: 'wheel', corner: 2, pos: [ 0.7277, 0.3594, -1.645], r: 0.359, hw: 0.212, group: 'wheel', restitution: 0.04, friction: 0.48 },
  { part: 'wheel_RR', shape: 'wheel', corner: 3, pos: [-0.7277, 0.3594, -1.645], r: 0.359, hw: 0.212, group: 'wheel', restitution: 0.04, friction: 0.48 },
]);

const MAX_DEBRIS = 56;
const AI_DYNAMIC_DIST = 38;   // Always real-mass dynamic well ahead of any possible contact (even at 320 km/h)
const AI_KINEMATIC_DIST = 48; // Hysteresis: return to kinematic beyond 48 m (when recoil/contact settled)
const AI_ENABLE_DIST = 58;    // Enable kinematic AI collider inside 58 m of player
const AI_DISABLE_DIST = 70;   // Sleep/disable distant AI colliders beyond 70 m
const CAR_HALF_L = 2.65;      // Matches CAR.length / 2 (5.30 m)
const CAR_HALF_W = 0.95;      // Matches CAR.width / 2 (1.90 m)
const MAX_REL_TILT = 11.5 * Math.PI / 180; // Road-relative pitch/roll ceiling (~11.5 deg)
const MAX_ABS_TILT = 18.0 * Math.PI / 180; // World absolute pitch/roll ceiling (strictly < 20 deg, no flip/barrel roll)
const MAX_YAW_RATE = 3.7;                  // Cap post-contact yaw rate strictly inside 4.0 rad/s
const SPATIAL_CELL = 64;      // 2D spatial hash cell size (m) for static world streaming
const SPATIAL_RAD_CELLS = 1;  // 3x3 cells around player (~64-128 m active solid radius)
const SPATIAL_ADD_BUDGET = 12;    // Max static colliders materialized per steady 120 Hz tick
const SPATIAL_REMOVE_BUDGET = 8;  // Max static colliders removed per steady 120 Hz tick

// --- Quaternion / Euler (Three.js 'YXZ' order: R = Ry(yaw) * Rx(pitch) * Rz(roll)) helpers
export function eulerYXZToQuat(pitch, yaw, roll, out = [0, 0, 0, 1]) {
  const cx = Math.cos(pitch * 0.5), sx = Math.sin(pitch * 0.5);
  const cy = Math.cos(yaw * 0.5),   sy = Math.sin(yaw * 0.5);
  const cz = Math.cos(roll * 0.5),  sz = Math.sin(roll * 0.5);
  out[0] = cy * sx * cz + sy * cx * sz;
  out[1] = sy * cx * cz - cy * sx * sz;
  out[2] = cy * cx * sz - sy * sx * cz;
  out[3] = cy * cx * cz + sy * sx * sz;
  return out;
}

export function quatToEulerYXZ(qx, qy, qz, qw, out = { pitch: 0, yaw: 0, roll: 0 }) {
  const m12 = 2 * (qy * qz - qw * qx);
  const sinP = clamp(-m12, -1, 1);
  out.pitch = Math.asin(sinP);
  if (Math.abs(sinP) < 0.9995) {
    const m02 = 2 * (qx * qz + qw * qy);
    const m22 = 1 - 2 * (qx * qx + qy * qy);
    const m10 = 2 * (qx * qy + qw * qz);
    const m11 = 1 - 2 * (qx * qx + qz * qz);
    out.yaw = Math.atan2(m02, m22);
    out.roll = Math.atan2(m10, m11);
  } else {
    const m20 = 2 * (qx * qz - qw * qy);
    const m00 = 1 - 2 * (qy * qy + qz * qz);
    out.yaw = Math.atan2(-m20, m00);
    out.roll = 0;
  }
  return out;
}

function rotateVecByQuat(vx, vy, vz, qx, qy, qz, qw, out) {
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

// Deterministic pseudo-random generator for debris scatter (preserves physics determinism)
function makeRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Create the Rapier WASM physics world backing a driving session.
 *
 * @param {object} RAPIER - initialized @dimforge/rapier3d-compat module
 * @param {object} opts
 * @param {object} opts.solids - registry from createSolidsRegistry()
 * @param {number} [opts.dt=1/120] - fixed timestep in seconds
 */
export function createRapierWorld(RAPIER, { solids, path = null, dt = 1 / 120 } = {}) {
  const world = new RAPIER.World({ x: 0, y: -G, z: 0 });
  world.timestep = dt;
  world.numSolverIterations = 6;
  world.numInternalPgsIterations = 1;
  // [physics_engineer] 120 Hz fixed step + speed/proximity CCD gating: 1 TOI substep prevents tunneling
  // at 330+ km/h without multiplying dense-pack CPU cost.
  world.maxCcdSubsteps = 1;
  // Rule 5: lower contact natural frequency (halves Baumgarte ERP) so any overlap eases out gently without firing out
  try { world.integrationParameters.contact_natural_frequency = 15; } catch (_) {}

  const eventQueue = new RAPIER.EventQueue(true);
  const rng = makeRng(20260401);

  // Maps: colliderHandle -> metadata, static solid uid -> live { rb, col, entry }
  const colMeta = new Map();
  const staticByUid = new Map();
  const activePropSolids = new Map(); // uid -> { x, z, r } for active PROP / KERB_HIGH colliders near player
  const carBodies = new Map(); // carId -> car record
  let playerRec = null;
  const activeEventsMask = RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS;

  // --- Fast Coarse Track Corridor Index (O(1) reachability check for 14k+ flora/prop colliders)
  // Classifies solids against the track barrier line once on registration (~5 ms for 14k solids).
  // While the player is inside the barrier envelope, unreachable deep-forest trees stay dormant in the
  // spatial hash; if a car or crash test ever moves outside the barrier line, nearby solids activate immediately.
  const TRACK_CELL = 64;
  const trackCells = path && path.length ? new Map() : null;
  const cellKey = (cx, cz) => ((cx + 32768) << 16) | ((cz + 32768) & 0xffff);
  if (trackCells) {
    const step = 12;
    const count = Math.max(32, Math.round(path.length / step));
    const ds = path.length / count;
    const aTmp = {}, eTmp = {};
    for (let i = 0; i < count; i++) {
      const s = i * ds;
      const a = path.at(s, aTmp);
      const e = path.edge(s, eTmp);
      const pitL = (e.pitOutD != null && e.pitOutD > 0) ? Math.abs(e.pitOutD) : 0;
      const pitR = (e.pitOutD != null && e.pitOutD < 0) ? Math.abs(e.pitOutD) : 0;
      const wallL = Math.max(e.wallL, pitL);
      const wallR = Math.max(e.wallR, pitR);
      const sample = {
        x: a.x, z: a.z, nx: a.nx, nz: a.nz,
        wallL, wallR,
        maxWall: Math.max(wallL, wallR),
      };
      const cx = Math.floor(a.x / TRACK_CELL);
      const cz = Math.floor(a.z / TRACK_CELL);
      const k = cellKey(cx, cz);
      let arr = trackCells.get(k);
      if (!arr) { arr = []; trackCells.set(k, arr); }
      arr.push(sample);
    }
  }

  /**
   * Estimate signed distance beyond the nearest track barrier (<= 0 means inside the barrier envelope).
   * Returns -Infinity when no path was supplied (treat everything as reachable).
   */
  function distBeyondTrackWall(x, z) {
    if (!trackCells) return -Infinity;
    const cx = Math.floor(x / TRACK_CELL);
    const cz = Math.floor(z / TRACK_CELL);
    let bestD2 = Infinity;
    let best = null;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = trackCells.get(cellKey(cx + dx, cz + dz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const st = arr[i];
          const ex = x - st.x, ez = z - st.z;
          const d2 = ex * ex + ez * ez;
          if (d2 < bestD2) { bestD2 = d2; best = st; }
        }
      }
    }
    if (!best) return 999;
    const lat = (x - best.x) * best.nx + (z - best.z) * best.nz;
    const wallLim = lat >= 0 ? best.wallL : best.wallR;
    // Account for chord distance along the 12 m station spacing
    return Math.abs(lat) - wallLim;
  }

  // --- Static World Spatial Hash & Active-Window Streaming
  // Only the terrain trimesh is permanently resident; all boxes/cylinders/capsules/hulls (walls, kerbs,
  // props, flora) live in a 64 m 2D spatial hash and materialize inside Rapier within ~130-190 m of the player.
  const spatialCells = new Map();  // cellKey -> Array<spatialRec>
  const spatialByUid = new Map();  // uid -> { entry, reachable, cells: string[] }
  const permanentUids = new Set(); // trimeshes permanently materialized
  const desiredUids = new Set();
  const pendingAdd = [];
  const pendingRemove = [];
  let lastSyncCx = 1e9, lastSyncCz = 1e9;
  let lastSyncOutside = false;
  let spatialDirty = true;

  const trimeshFlags = (RAPIER.TriMeshFlags?.FIX_INTERNAL_EDGES_TWO_SIDED || 0)
    | (RAPIER.TriMeshFlags?.DELETE_DEGENERATE_TRIANGLES || 0);

  function buildColliderDescForSolid(entry) {
    let desc = null;
    if (entry.shape === 'box') {
      desc = RAPIER.ColliderDesc.cuboid(entry.half[0], entry.half[1], entry.half[2]);
    } else if (entry.shape === 'cylinder') {
      desc = RAPIER.ColliderDesc.cylinder(entry.h * 0.5, entry.r);
    } else if (entry.shape === 'capsule') {
      desc = RAPIER.ColliderDesc.capsule(entry.h * 0.5, entry.r);
    } else if (entry.shape === 'hull') {
      desc = RAPIER.ColliderDesc.convexHull(entry.positions);
    } else if (entry.shape === 'trimesh') {
      desc = trimeshFlags
        ? RAPIER.ColliderDesc.trimesh(entry.positions, entry.indices, trimeshFlags)
        : RAPIER.ColliderDesc.trimesh(entry.positions, entry.indices);
    }
    if (!desc) return null;
    const mask = staticMaskForGroup(entry.group);
    if (entry.kind === 'sign') {
      // Foam braking marker boards & light trackside signs are non-solid break-away sensors:
      // zero rigid-body bounce/stop; collision event knocks them into flying debris with tiny drag/scratch.
      desc
        .setSensor(true)
        .setCollisionGroups(mask)
        .setSolverGroups(0)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      return desc;
    }
    desc
      .setRestitution(entry.restitution)
      .setFriction(entry.friction)
      .setCollisionGroups(mask)
      .setSolverGroups(mask)
      .setActiveEvents(activeEventsMask)
      .setContactForceEventThreshold(250);
    return desc;
  }

  function materializeStaticSolid(entry) {
    if (!entry || staticByUid.has(entry.uid)) return;
    const desc = buildColliderDescForSolid(entry);
    if (!desc) return;
    desc
      .setTranslation(entry.pos[0], entry.pos[1], entry.pos[2])
      .setRotation({ x: entry.quat[0], y: entry.quat[1], z: entry.quat[2], w: entry.quat[3] });
    const col = world.createCollider(desc);
    staticByUid.set(entry.uid, { rb: null, col, entry });
    if (entry.group === CG.PROP || entry.group === CG.KERB_HIGH) {
      activePropSolids.set(entry.uid, { x: entry.pos[0], z: entry.pos[2], r: solidHorizExtent(entry) });
    }
    colMeta.set(col.handle, {
      isCar: false,
      isDebris: false,
      isBreakawaySensor: entry.kind === 'sign',
      uid: entry.uid,
      kind: entry.kind,
      id: entry.id,
      part: entry.id,
      damageScale: entry.damageScale,
      breakable: entry.breakable,
      breakThreshold: entry.breakThreshold,
      breakMass: entry.breakMass,
      entry,
      rb: null,
      col,
    });
  }

  function dematerializeStaticSolid(uid) {
    const rec = staticByUid.get(uid);
    if (!rec) return;
    colMeta.delete(rec.col.handle);
    world.removeCollider(rec.col, false);
    staticByUid.delete(uid);
    activePropSolids.delete(uid);
  }

  function solidHorizExtent(entry) {
    if (entry.shape === 'box' && entry.half) return Math.hypot(entry.half[0], entry.half[2]);
    if (entry.r) return entry.r;
    return 4;
  }

  function addStaticSolid(entry) {
    if (!entry || spatialByUid.has(entry.uid) || permanentUids.has(entry.uid)) return;
    if (entry.shape === 'trimesh') {
      permanentUids.add(entry.uid);
      materializeStaticSolid(entry);
      return;
    }
    const px = entry.pos[0], pz = entry.pos[2];
    const ext = solidHorizExtent(entry);
    let reachable = true;
    const isPitGarage = typeof entry.id === 'string'
      && (entry.id.startsWith('pit_garage_bay') || entry.id.startsWith('pit_end_bay') || entry.id.startsWith('tunnel_'));
    if (trackCells && !isPitGarage && (
      entry.tag === 'nature' || entry.tag === 'props' || entry.tag === 'props-floodlights'
      || entry.tag === 'scenery' || entry.tag === 'scenery_fallback'
    )) {
      // Inside the solid barrier envelope, deep-forest trees and behind-wall buildings cannot be reached
      // unless the car leaves the barrier envelope (which immediately activates nearby dormant solids).
      const beyond = distBeyondTrackWall(px, pz) - ext;
      if (beyond > 2.5) reachable = false;
    }
    const minCx = Math.floor((px - ext) / SPATIAL_CELL);
    const maxCx = Math.floor((px + ext) / SPATIAL_CELL);
    const minCz = Math.floor((pz - ext) / SPATIAL_CELL);
    const maxCz = Math.floor((pz + ext) / SPATIAL_CELL);
    const cells = [];
    const srec = { entry, reachable, cells };
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const k = cellKey(cx, cz);
        cells.push(k);
        let arr = spatialCells.get(k);
        if (!arr) { arr = []; spatialCells.set(k, arr); }
        arr.push(srec);
      }
    }
    spatialByUid.set(entry.uid, srec);
    spatialDirty = true;
  }

  function removeStaticSolid(uid) {
    dematerializeStaticSolid(uid);
    permanentUids.delete(uid);
    const srec = spatialByUid.get(uid);
    if (!srec) return;
    for (let i = 0; i < srec.cells.length; i++) {
      const arr = spatialCells.get(srec.cells[i]);
      if (!arr) continue;
      const idx = arr.indexOf(srec);
      if (idx >= 0) {
        arr[idx] = arr[arr.length - 1];
        arr.pop();
      }
    }
    spatialByUid.delete(uid);
  }

  function syncSpatialWindow(px, pz, force = false) {
    const cx0 = Math.floor(px / SPATIAL_CELL);
    const cz0 = Math.floor(pz / SPATIAL_CELL);
    const outside = trackCells ? (distBeyondTrackWall(px, pz) > 0.5) : true;
    const cellMoved = cx0 !== lastSyncCx || cz0 !== lastSyncCz;
    const largeJump = Math.abs(cx0 - lastSyncCx) > 1 || Math.abs(cz0 - lastSyncCz) > 1;
    const becameOutside = outside && !lastSyncOutside;
    const needRebuild = force || spatialDirty || outside !== lastSyncOutside || cellMoved;

    if (needRebuild) {
      lastSyncCx = cx0; lastSyncCz = cz0;
      lastSyncOutside = outside;
      const wasDirty = spatialDirty;
      spatialDirty = false;

      desiredUids.clear();
      for (let dxC = -SPATIAL_RAD_CELLS; dxC <= SPATIAL_RAD_CELLS; dxC++) {
        for (let dzC = -SPATIAL_RAD_CELLS; dzC <= SPATIAL_RAD_CELLS; dzC++) {
          const arr = spatialCells.get(cellKey(cx0 + dxC, cz0 + dzC));
          if (!arr) continue;
          for (let i = 0; i < arr.length; i++) {
            const srec = arr[i];
            if (outside || srec.reachable) desiredUids.add(srec.entry.uid);
          }
        }
      }

      pendingRemove.length = 0;
      pendingAdd.length = 0;
      for (const uid of staticByUid.keys()) {
        if (!permanentUids.has(uid) && !desiredUids.has(uid)) pendingRemove.push(uid);
      }
      for (const uid of desiredUids) {
        if (!staticByUid.has(uid)) pendingAdd.push(uid);
      }

      // Instant flush on initial spawn, reset/teleport, newly registered solids, or leaving barrier envelope;
      // otherwise amortize steady cell crossings over a few 120 Hz ticks to eliminate QBVH hitches.
      if (force || largeJump || becameOutside || wasDirty) {
        for (let i = 0; i < pendingRemove.length; i++) dematerializeStaticSolid(pendingRemove[i]);
        pendingRemove.length = 0;
        for (let i = 0; i < pendingAdd.length; i++) {
          const srec = spatialByUid.get(pendingAdd[i]);
          if (srec) materializeStaticSolid(srec.entry);
        }
        pendingAdd.length = 0;
        return;
      }
    }

    if (pendingRemove.length === 0 && pendingAdd.length === 0) return;
    let rem = SPATIAL_REMOVE_BUDGET;
    while (rem > 0 && pendingRemove.length > 0) {
      dematerializeStaticSolid(pendingRemove.pop());
      rem--;
    }
    let add = SPATIAL_ADD_BUDGET;
    while (add > 0 && pendingAdd.length > 0) {
      const uid = pendingAdd.pop();
      if (!staticByUid.has(uid)) {
        const srec = spatialByUid.get(uid);
        if (srec) materializeStaticSolid(srec.entry);
      }
      add--;
    }
  }

  let unsubSolids = null;
  if (solids) {
    unsubSolids = solids.subscribe({
      onAdd(entries) {
        for (let i = 0; i < entries.length; i++) addStaticSolid(entries[i]);
      },
      onRemove(uids) {
        for (let i = 0; i < uids.length; i++) removeStaticSolid(uids[i]);
      },
      onClear() {
        for (const uid of Array.from(staticByUid.keys())) dematerializeStaticSolid(uid);
        spatialCells.clear();
        spatialByUid.clear();
        permanentUids.clear();
        pendingAdd.length = 0;
        pendingRemove.length = 0;
        spatialDirty = true;
      },
    }, true);
  }

  // --- Pooled Dynamic Debris (MAX_DEBRIS fixed slots, zero per-hit allocations)
  const debrisPool = [];
  const activeDebrisList = [];
  const DEBRIS_INIT_Y = -500;

  for (let i = 0; i < MAX_DEBRIS; i++) {
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, DEBRIS_INIT_Y - i * 4, 0)
      .setCcdEnabled(false)
      .setLinearDamping(0.25)
      .setAngularDamping(0.35);
    const rb = world.createRigidBody(rbDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(0.24, 0.06, 0.28)
      .setDensity(140)
      .setRestitution(0.35)
      .setFriction(0.65)
      .setCollisionGroups(MASK_DEBRIS)
      .setSolverGroups(MASK_DEBRIS);
    const col = world.createCollider(colDesc, rb);
    rb.setEnabled(false);
    colMeta.set(col.handle, { isCar: false, isDebris: true, kind: 'debris', part: 'debris', id: `debris_${i}` });
    debrisPool.push({
      slot: i,
      rb,
      col,
      active: false,
      ccdOn: false,
      life: 0,
      realAge: 0,
      maxLife: 5.0,
      kickCooldown: 0,
      halfMax: 0.28,
      // Pre-allocated public view object
      pub: {
        id: `debris_${i}`,
        kind: 'carbon',
        part: 'shard',
        pos: [0, DEBRIS_INIT_Y, 0],
        quat: [0, 0, 0, 1],
        half: [0.24, 0.06, 0.28],
        speed: 0,
        life: 0,
        maxLife: 5.0,
      },
    });
  }

  let debrisCursor = 0;
  function spawnDebris({ kind = 'carbon', part = 'shard', pos, vel, half, maxLife = 6.0, exactVel = false }) {
    // Prefer an inactive slot; otherwise evict oldest resting small shard before moving shards or detached wings
    let chosen = null;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const idx = (debrisCursor + i) % MAX_DEBRIS;
      if (!debrisPool[idx].active) {
        chosen = debrisPool[idx];
        debrisCursor = (idx + 1) % MAX_DEBRIS;
        break;
      }
    }
    if (!chosen) {
      let bestScore = -1;
      for (let i = 0; i < MAX_DEBRIS; i++) {
        const d = debrisPool[i];
        const isWing = d.pub.kind === 'front_wing' || d.pub.kind === 'rear_wing';
        const isResting = d.pub.speed < 1.5;
        const frac = d.maxLife > 0 ? d.life / d.maxLife : 1;
        const score = (isWing ? 0 : 100) + (isResting ? 30 : 0) + frac * 10;
        if (score > bestScore) { bestScore = score; chosen = d; }
      }
      if (!chosen) {
        chosen = debrisPool[debrisCursor];
        debrisCursor = (debrisCursor + 1) % MAX_DEBRIS;
      }
    }

    const hx = clamp(half ? half[0] : (0.14 + rng() * 0.22), 0.05, 0.95);
    const hy = clamp(half ? half[1] : (0.03 + rng() * 0.07), 0.03, 0.50);
    const hz = clamp(half ? half[2] : (0.14 + rng() * 0.26), 0.05, 0.95);

    chosen.col.setHalfExtents({ x: hx, y: hy, z: hz });
    chosen.rb.setEnabled(true);
    chosen.rb.setTranslation({ x: pos[0], y: pos[1], z: pos[2] }, true);
    const q = exactVel
      ? [0, 0, 0, 1]
      : eulerYXZToQuat((rng() - 0.5) * 3, (rng() - 0.5) * 6, (rng() - 0.5) * 3, [0, 0, 0, 1]);
    chosen.rb.setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] }, true);
    if (exactVel) {
      chosen.rb.setLinvel({ x: vel[0] || 0, y: vel[1] || 0, z: vel[2] || 0 }, true);
      chosen.rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
    } else {
      chosen.rb.setLinvel({
        x: clamp((vel[0] || 0) + (rng() - 0.5) * 8, -70, 70),
        y: clamp((vel[1] || 0) + 2.5 + rng() * 5.5, -20, 26),
        z: clamp((vel[2] || 0) + (rng() - 0.5) * 8, -70, 70),
      }, true);
      chosen.rb.setAngvel({
        x: (rng() - 0.5) * 18,
        y: (rng() - 0.5) * 18,
        z: (rng() - 0.5) * 18,
      }, true);
    }

    chosen.active = true;
    chosen.life = 0;
    chosen.realAge = 0;
    chosen.maxLife = maxLife;
    chosen.kickCooldown = exactVel ? 0 : 0.15;
    chosen.halfMax = Math.max(hx, hz);
    chosen.pub.kind = kind;
    chosen.pub.part = part;
    chosen.pub.half[0] = hx;
    chosen.pub.half[1] = hy;
    chosen.pub.half[2] = hz;
    chosen.pub.speed = exactVel ? Math.hypot(vel[0] || 0, vel[1] || 0, vel[2] || 0) : 6.0;
    chosen.pub.life = 0;
    chosen.pub.maxLife = maxLife;
    return chosen.pub;
  }

  // Zero-GC scratch list of active moving cars for one-way car-vs-debris brush-aside (no impulse back to cars)
  const debrisCarX = new Float64Array(24);
  const debrisCarY = new Float64Array(24);
  const debrisCarZ = new Float64Array(24);
  const debrisCarVx = new Float64Array(24);
  const debrisCarVz = new Float64Array(24);
  const debrisCarSpd = new Float64Array(24);

  function stepDebrisPool(stepDt) {
    activeDebrisList.length = 0;
    let nCars = 0;
    if (playerRec) {
      const tp = playerRec.rb.translation();
      const vp = playerRec.rb.linvel();
      const sp = Math.hypot(vp.x, vp.z);
      if (sp > 3.5) {
        debrisCarX[nCars] = tp.x; debrisCarY[nCars] = tp.y; debrisCarZ[nCars] = tp.z;
        debrisCarVx[nCars] = vp.x; debrisCarVz[nCars] = vp.z; debrisCarSpd[nCars] = sp;
        nCars++;
      }
    }
    for (const ai of aiBodies.values()) {
      if (!ai.enabled || !ai.isDynamic || nCars >= 24) continue;
      const ta = ai.rb.translation();
      const va = ai.rb.linvel();
      const sa = Math.hypot(va.x, va.z);
      if (sa > 3.5) {
        debrisCarX[nCars] = ta.x; debrisCarY[nCars] = ta.y; debrisCarZ[nCars] = ta.z;
        debrisCarVx[nCars] = va.x; debrisCarVz[nCars] = va.z; debrisCarSpd[nCars] = sa;
        nCars++;
      }
    }

    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = debrisPool[i];
      if (!d.active) continue;
      const t = d.rb.translation();
      const v = d.rb.linvel();
      let dSpd = Math.hypot(v.x, v.y, v.z);
      const isMoving = dSpd > 1.5 || Math.abs(v.y) > 0.8;
      // Age 4x slower while airborne or tumbling so scattered crash parts stay visible until settled
      d.life += stepDt * (isMoving ? 0.25 : 1.0);
      d.realAge += stepDt;
      if (d.kickCooldown > 0) d.kickCooldown = Math.max(0, d.kickCooldown - stepDt);

      if (d.life >= d.maxLife || d.realAge >= d.maxLife * 2.5 || t.y < -120 || !Number.isFinite(t.x)) {
        d.active = false;
        if (d.ccdOn) { d.ccdOn = false; d.rb.enableCcd(false); }
        d.rb.setEnabled(false);
        d.rb.setTranslation({ x: 0, y: DEBRIS_INIT_Y - i * 4, z: 0 }, false);
        continue;
      }

      // One-way car-vs-debris brush-aside: fast cars flick resting/low debris out of their path
      // without ever applying a rigid-body impulse or drag spike back to the car.
      if (nCars > 0 && d.kickCooldown <= 0) {
        const reach = 2.15 + d.halfMax;
        const reach2 = reach * reach;
        for (let c = 0; c < nCars; c++) {
          const dx = t.x - debrisCarX[c];
          const dz = t.z - debrisCarZ[c];
          const dy = t.y - debrisCarY[c];
          const dist2 = dx * dx + dz * dz;
          if (dist2 < reach2 && dy > -0.35 && dy < 1.35) {
            const cSpd = debrisCarSpd[c];
            const cvx = debrisCarVx[c], cvz = debrisCarVz[c];
            const dist = Math.sqrt(dist2) || 1;
            // Push sideways & forward out from under the nose/tyres
            let ax = dx / dist, az = dz / dist;
            const fwdDot = (ax * cvx + az * cvz) / cSpd;
            if (Math.abs(fwdDot) > 0.92) {
              // Directly dead-ahead: flick briskly left or right so it clears the car silhouette
              const side = (i & 1) ? 1 : -1;
              ax = -cvz / cSpd * side;
              az = cvx / cSpd * side;
            }
            const sideKick = 3.8 + 0.24 * cSpd;
            const kvx = clamp(cvx * 0.52 + ax * sideKick, -65, 65);
            const kvy = clamp(2.0 + 0.045 * cSpd + rng() * 2.0, 2.0, 6.2);
            const kvz = clamp(cvz * 0.52 + az * sideKick, -65, 65);
            d.rb.setLinvel({ x: kvx, y: kvy, z: kvz }, true);
            d.rb.setAngvel({
              x: (rng() - 0.5) * 20,
              y: (rng() - 0.5) * 20,
              z: (rng() - 0.5) * 20,
            }, true);
            d.kickCooldown = 0.22;
            dSpd = Math.hypot(kvx, kvy, kvz);
            break;
          }
        }
      }

      const r = d.rb.rotation();
      d.pub.pos[0] = t.x; d.pub.pos[1] = t.y; d.pub.pos[2] = t.z;
      d.pub.quat[0] = r.x; d.pub.quat[1] = r.y; d.pub.quat[2] = r.z; d.pub.quat[3] = r.w;
      d.pub.speed = dSpd;
      const wantDebCcd = dSpd * stepDt > 0.10;
      if (wantDebCcd !== d.ccdOn) { d.ccdOn = wantDebCcd; d.rb.enableCcd(wantDebCcd); }
      d.pub.life = d.life;
      activeDebrisList.push(d.pub);
    }
  }

  function clearDebris() {
    activeDebrisList.length = 0;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = debrisPool[i];
      d.active = false;
      if (d.ccdOn) { d.ccdOn = false; d.rb.enableCcd(false); }
      d.life = 0;
      d.realAge = 0;
      d.kickCooldown = 0;
      d.rb.setEnabled(false);
      d.rb.setTranslation({ x: 0, y: DEBRIS_INIT_Y - i * 4, z: 0 }, false);
    }
  }

  // --- Player Car Compound Dynamic Rigid Body (fitted to car_body_lod2.glb + car_wheels_lod2.glb)
  function createPlayerBody(carId = 'player', { mass = SPEC_2026.baseMass + 8 } = {}) {
    const mCar = Number.isFinite(mass) && mass > 100 ? mass : (SPEC_2026.baseMass + 8);
    // Rapier car local frame: +X = left (PITCH axis), +Y = up (YAW axis), +Z = forward (ROLL axis).
    // Map SAE SPEC_2026 inertia (Ix=roll, Iy=pitch, Iz=yaw) onto the true Rapier axes with low CoM so
    // nose/kerb/barrier contacts stay grounded instead of pitching or rolling like a ragdoll.
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.2, 0)
      .setCcdEnabled(false)
      .setCanSleep(false)
      .setLinearDamping(0.0)
      .setAngularDamping(0.25)
      .setAdditionalMassProperties(
        mCar,
        { x: 0, y: SPEC_2026.cgH, z: 0 },
        { x: SPEC_2026.Iy * 1.4, y: SPEC_2026.Iz * 1.15, z: SPEC_2026.Ix * 2.4 },
        { x: 0, y: 0, z: 0, w: 1 },
      );
    const rb = world.createRigidBody(rbDesc);

    const partColliders = new Map();
    const wheelColliders = [null, null, null, null];

    for (let i = 0; i < CAR_COLLIDER_PARTS.length; i++) {
      const p = CAR_COLLIDER_PARTS[i];
      let cDesc;
      if (p.shape === 'wheel') {
        // Cylinder axis is local +Y; rotate +90 deg around Z -> aligns along local X axle
        cDesc = RAPIER.ColliderDesc.cylinder(p.hw, p.r)
          .setTranslation(p.pos[0], p.pos[1], p.pos[2])
          .setRotation({ x: 0, y: 0, z: HALF_SQRT2, w: HALF_SQRT2 });
      } else {
        cDesc = RAPIER.ColliderDesc.cuboid(p.half[0], p.half[1], p.half[2])
          .setTranslation(p.pos[0], p.pos[1], p.pos[2]);
      }
      const mask = p.group === 'wheel' ? MASK_WHEEL : MASK_CHASSIS;
      // Zero collider density so explicit mass & inertia tensor on rb remain exact
      cDesc
        .setDensity(0.0001)
        .setRestitution(p.restitution)
        .setFriction(p.friction)
        .setCollisionGroups(mask)
        .setSolverGroups(mask)
        .setActiveEvents(activeEventsMask)
        .setContactForceEventThreshold(180);

      const col = world.createCollider(cDesc, rb);
      partColliders.set(p.part, { col, spec: p, detached: false });
      if (p.corner != null) wheelColliders[p.corner] = col;

      colMeta.set(col.handle, {
        isCar: true,
        isPlayer: true,
        isDebris: false,
        carId,
        kind: p.group === 'wheel' ? 'wheel' : 'car',
        part: p.part,
        corner: p.corner ?? -1,
        detachable: !!p.detachable,
        spec: p,
        rb,
        col,
      });
    }

    const rec = {
      id: carId,
      isPlayer: true,
      rb,
      mass,
      partColliders,
      wheelColliders,
      crashTimer: 0,       // Free 3D crash-motion timer (relaxes orientation spring after heavy impacts)
      lastWallImpulse: 0,
      prevPos: [0, 0, 0],
      prevQuat: [0, 0, 0, 1],
      currPos: [0, 0, 0],
      currQuat: [0, 0, 0, 1],
      damage: { front: 0, rear: 0, floor: 0, body: 0, wheels: [0, 0, 0, 0] },
      scrapeDmg: { front: 0, rear: 0, floor: 0, body: 0, wheels: [0, 0, 0, 0] },
      wingTilt: { front: 0, rear: 0 },
      wheelSign: [1, -1, 1, -1],
      spots: createSpotSlots(),
      damageVersion: 0,
      impactLog: new Map(), // key -> { t, vN } to conserve impact energy across multi-part/multi-tick contacts
      detached: new Set(),
      // Pre-step velocity snapshot for accurate closing-speed computation & energy-dissipative contact clamp
      preVel: [0, 0, 0],
      solverPreVel: [0, 0, 0],
      solverPreSpeedXZ: 0,
      solverPreWy: 0,
      prePosX: 0,
      prePosZ: 0,
      ccdOn: false,
      stepMaxPartnerSpd: 0,
      stepHadContact: false,
      lastS: 0,
      postResetGhost: 0,
      ghostActive: false,
    };
    playerRec = rec;
    carBodies.set(carId, rec);
    return rec;
  }

  function resetCarParts(rec) {
    rec.crashTimer = 0;
    rec.lastWallImpulse = 0;
    rec.damage.front = 0;
    rec.damage.rear = 0;
    rec.damage.floor = 0;
    rec.damage.body = 0;
    rec.damage.wheels[0] = 0; rec.damage.wheels[1] = 0;
    rec.damage.wheels[2] = 0; rec.damage.wheels[3] = 0;
    if (rec.scrapeDmg) {
      rec.scrapeDmg.front = 0; rec.scrapeDmg.rear = 0;
      rec.scrapeDmg.floor = 0; rec.scrapeDmg.body = 0;
      rec.scrapeDmg.wheels[0] = 0; rec.scrapeDmg.wheels[1] = 0;
      rec.scrapeDmg.wheels[2] = 0; rec.scrapeDmg.wheels[3] = 0;
    }
    if (rec.impactLog) rec.impactLog.clear();
    if (rec.wingTilt) { rec.wingTilt.front = 0; rec.wingTilt.rear = 0; }
    if (rec.wheelSign) { rec.wheelSign[0] = 1; rec.wheelSign[1] = -1; rec.wheelSign[2] = 1; rec.wheelSign[3] = -1; }
    if (rec.spots) resetSpotSlots(rec.spots);
    if (rec.damageState) resetDamageState(rec.damageState);
    rec.damageVersion = (rec.damageVersion || 0) + 1;
    rec.detached.clear();
    if (rec.partColliders) {
      for (const pc of rec.partColliders.values()) {
        pc.detached = false;
        pc.col.setEnabled(true);
      }
    }
  }

  // --- AI Car Bodies (Full-envelope box collider; Dynamic + CCD inside 34 m / 24 m of player or in contact;
  //     KinematicPositionBased at 34..68 m with non-AI-pushing mask; disabled beyond 68 m)
  const aiBodies = new Map();
  const aiVec = { x: 0, y: 0, z: 0 };
  const aiZero = { x: 0, y: 0, z: 0 };
  const aiQuat = { x: 0, y: 0, z: 0, w: 1 };
  const aiRoadTmp = {};
  const aiEdgeTmp = {};
  const aiProjTmp = {};
  const satTmp = { nx: 0, nz: 0, depth: 0 };
  const activeDynCars = [];
  const contactCarPairs = new Set();

  // Zero-allocation 2D oriented-box SAT overlap matching boxContact (HL = 2.65, HW = 0.95).
  // Normal (nx, nz) points from A to B. Returns true if overlapping (out.depth > 0).
  function satCarOverlap(ax, az, ah, bx, bz, bh, out) {
    const dx = bx - ax, dz = bz - az;
    if (dx * dx + dz * dz > 38) return false;
    const sa = Math.sin(ah), ca = Math.cos(ah);
    const sb = Math.sin(bh), cb = Math.cos(bh);
    let best = Infinity, bnx = 0, bnz = 0;
    // 4 candidate separating axes: A forward, A left, B forward, B left
    for (let i = 0; i < 4; i++) {
      let ux, uz;
      if (i === 0) { ux = sa; uz = ca; }
      else if (i === 1) { ux = ca; uz = -sa; }
      else if (i === 2) { ux = sb; uz = cb; }
      else { ux = cb; uz = -sb; }
      const ra = CAR_HALF_L * Math.abs(ux * sa + uz * ca) + CAR_HALF_W * Math.abs(ux * ca - uz * sa);
      const rb = CAR_HALF_L * Math.abs(ux * sb + uz * cb) + CAR_HALF_W * Math.abs(ux * cb - uz * sb);
      const dist = dx * ux + dz * uz;
      const pen = ra + rb - Math.abs(dist);
      if (pen <= 0) return false;
      if (pen < best) {
        best = pen;
        const sg = dist >= 0 ? 1 : -1;
        bnx = ux * sg; bnz = uz * sg;
      }
    }
    out.nx = bnx; out.nz = bnz; out.depth = best;
    return true;
  }

  function bodyYaw(rb) {
    const r = rb.rotation();
    return quatToEulerYXZ(r.x, r.y, r.z, r.w, eulTmp).yaw;
  }

  // Check whether placing a car at (x, z, yaw) would overlap player or any other enabled dynamic car.
  function wouldOverlapActiveCar(selfId, x, z, yaw) {
    if (playerRec && !playerRec.ghostActive && playerRec.id !== selfId) {
      const pt = playerRec.rb.translation();
      if (satCarOverlap(pt.x, pt.z, bodyYaw(playerRec.rb), x, z, yaw, satTmp) && satTmp.depth > 0.01) {
        return true;
      }
    }
    for (const other of aiBodies.values()) {
      if (other.id === selfId || !other.enabled || !other.isDynamic) continue;
      const ot = other.rb.translation();
      if (satCarOverlap(ot.x, ot.z, bodyYaw(other.rb), x, z, yaw, satTmp) && satTmp.depth > 0.01) {
        return true;
      }
    }
    return false;
  }

  function setAiColliderMask(rec, mask) {
    for (let i = 0; i < rec.cols.length; i++) {
      rec.cols[i].setCollisionGroups(mask);
      rec.cols[i].setSolverGroups(mask);
    }
  }

  function createAiBody(carOrId, poseArg = {}) {
    const carId = typeof carOrId === 'object' && carOrId ? carOrId.id : carOrId;
    if (aiBodies.has(carId)) return aiBodies.get(carId);
    const pose = typeof carOrId === 'object' && carOrId ? carOrId : poseArg;
    const x = pose.x || 0, y = pose.y || 0, z = pose.z || 0, h = pose.h || 0;
    const q = eulerYXZToQuat(0, h, 0, [0, 0, 0, 1]);
    const aiMass = SPEC_2026.baseMass + 20;
    const rbDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(x, y, z)
      .setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] })
      .setCcdEnabled(false)
      .setCanSleep(false)
      .setAngularDamping(0.25)
      .setAdditionalMassProperties(
        aiMass,
        { x: 0, y: SPEC_2026.cgH, z: 0 },
        { x: SPEC_2026.Iy * 1.4, y: SPEC_2026.Iz * 1.15, z: SPEC_2026.Ix * 2.4 },
        { x: 0, y: 0, z: 0, w: 1 },
      );
    const rb = world.createRigidBody(rbDesc);

    // Full-envelope solid F1 box: exact outer bounds x [-0.95, +0.95], y [0.12, 0.76], z [-2.65, +2.88]
    const cDesc = RAPIER.ColliderDesc.cuboid(CAR_HALF_W, 0.32, 2.765)
      .setTranslation(0, 0.44, 0.115)
      .setDensity(0.0001)
      .setRestitution(0.04)
      .setFriction(0.45)
      .setCollisionGroups(MASK_AI_KINEMATIC)
      .setSolverGroups(MASK_AI_KINEMATIC)
      .setActiveEvents(activeEventsMask)
      .setContactForceEventThreshold(220);
    const col = world.createCollider(cDesc, rb);
    const cols = [col];
    colMeta.set(col.handle, {
      isCar: true,
      isPlayer: false,
      isDebris: false,
      carId,
      kind: 'car',
      part: 'chassis',
      corner: -1,
      detachable: false,
      rb,
      col,
    });

    const rec = {
      id: carId,
      isPlayer: false,
      mass: aiMass,
      rb,
      cols,
      isDynamic: false,
      ccdOn: false,
      enabled: true,
      recoilT: 0,
      contactT: 0,
      preVel: [0, 0, 0],
      solverPreVel: [0, 0, 0],
      solverPreSpeedXZ: 0,
      solverPreWy: 0,
      stepMaxPartnerSpd: 0,
      stepHadContact: false,
      stepTouched: false,
      lastReadX: x,
      lastReadZ: z,
      lastS: pose.s || 0,
      offsetX: 0,
      offsetZ: 0,
      offsetYaw: 0,
      damage: { front: 0, rear: 0, floor: 0, body: 0, wheels: [0, 0, 0, 0] },
      wingTilt: { front: 0, rear: 0 },
      wheelSign: [1, -1, 1, -1],
      spots: createSpotSlots(),
      detached: new Set(),
      damageVersion: 0,
      damageState: createDamageState(),
    };
    aiBodies.set(carId, rec);
    carBodies.set(carId, rec);
    return rec;
  }

  /**
   * Sync an AI car to Rapier before stepping:
   * - Within 34 m of player (or during recoil/contact): Dynamic rigid body (CCD inside 24 m or recoil).
   *   Never teleports into another car; drives via bounded physical velocity + angular velocity.
   * - 34..68 m: Cheap 1-box KinematicPositionBased collider (MASK_AI_KINEMATIC: never pushes dynamic AI).
   * - Beyond 68 m: Disabled in Rapier (zero broadphase/solver cost).
   */
  function syncOneAiBeforeStep(carId, target, playerX, playerZ, stepDt) {
    let rec = aiBodies.get(carId);
    if (!rec) rec = createAiBody(carId, target);

    if (rec.contactT > 0) rec.contactT = Math.max(0, rec.contactT - stepDt);

    // Measure distance from actual Rapier body when already dynamic, otherwise target
    const curPos = rec.isDynamic ? rec.rb.translation() : null;
    const distTgt = Math.hypot(target.x - playerX, target.z - playerZ);
    const distCur = curPos ? Math.hypot(curPos.x - playerX, curPos.z - playerZ) : distTgt;
    const dist = Math.min(distTgt, distCur);

    const holdDynamic = rec.recoilT > 0 || rec.contactT > 0;
    const wantEnabled = rec.enabled
      ? (dist < AI_DISABLE_DIST || holdDynamic)
      : (dist < AI_ENABLE_DIST || holdDynamic);

    const targetS = Number.isFinite(target.s) ? target.s : (rec.lastS || 0);
    const targetRoadPt = path ? path.at(targetS, aiRoadTmp) : null;
    const targetRoadY = targetRoadPt ? targetRoadPt.y : (Number.isFinite(target.y) ? target.y : 0);

    if (!wantEnabled) {
      if (rec.enabled) {
        rec.enabled = false;
        if (rec.ccdOn) { rec.ccdOn = false; rec.rb.enableCcd(false); }
        if (rec.isDynamic) {
          rec.isDynamic = false;
          rec.recoilT = 0;
          rec.contactT = 0;
          setAiColliderMask(rec, MASK_AI_KINEMATIC);
          rec.rb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
        }
        rec.rb.setEnabled(false);
      }
      // Keep disabled body bookkeeping synced so re-enabling after a player reset NEVER uses stale coords/elevation
      rec.lastReadX = target.x; rec.lastReadZ = target.z;
      rec.lastS = targetS;
      if (targetRoadPt && (!Number.isFinite(target.y) || target.y < targetRoadY - 0.015)) {
        target.y = targetRoadY;
        perfStats.belowGroundFixes++;
      }
      target._isDynamic = false;
      target._inRecoil = false;
      return rec;
    }

    const q = eulerYXZToQuat(target.pitch || 0, target.h || 0, target.roll || 0, qTmp);
    aiQuat.x = q[0]; aiQuat.y = q[1]; aiQuat.z = q[2]; aiQuat.w = q[3];
    const tVx = Number.isFinite(target.vx) ? target.vx : Math.sin(target.h || 0) * (target.v || 0);
    const tVz = Number.isFinite(target.vz) ? target.vz : Math.cos(target.h || 0) * (target.v || 0);
    const tVy = Number.isFinite(target.vy) ? target.vy : (targetRoadPt ? (targetRoadPt.slope || 0) * (target.v || 0) : 0);

    if (!rec.enabled) {
      rec.enabled = true;
      rec.rb.setEnabled(true);
      // ALWAYS sync translation & lastS on re-enable (never leave stale old-lap elevation!)
      const pyPlace = Math.max(targetRoadY, Number.isFinite(target.y) ? target.y : targetRoadY);
      aiVec.x = target.x; aiVec.y = pyPlace; aiVec.z = target.z;
      rec.rb.setTranslation(aiVec, false);
      rec.rb.setRotation(aiQuat, false);
      rec.lastReadX = target.x; rec.lastReadZ = target.z;
      rec.lastS = targetS;
    }

    const wantDynamic = rec.isDynamic
      ? (dist < AI_KINEMATIC_DIST || holdDynamic)
      : (dist < AI_DYNAMIC_DIST || holdDynamic);

    let justPlaced = false;

    if (wantDynamic && !rec.isDynamic) {
      rec.isDynamic = true;
      setAiColliderMask(rec, MASK_AI_CAR);
      rec.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      // ALWAYS place at true live road position & elevation (never skip and leave stale body position!).
      // If slightly overlapping another active car, mark contactT so solver/separation eases it cleanly on tarmac.
      const ovOnPromote = wouldOverlapActiveCar(carId, target.x, target.z, target.h || 0);
      const pyPlace = Math.max(targetRoadY, Number.isFinite(target.y) ? target.y : targetRoadY);
      aiVec.x = target.x; aiVec.y = pyPlace; aiVec.z = target.z;
      rec.rb.setTranslation(aiVec, true);
      rec.rb.setRotation(aiQuat, true);
      rec.lastReadX = target.x; rec.lastReadZ = target.z;
      rec.lastS = targetS;
      if (ovOnPromote) rec.contactT = Math.max(rec.contactT, 0.25);
      justPlaced = true;
      aiVec.x = tVx; aiVec.y = tVy; aiVec.z = tVz;
      rec.rb.setLinvel(aiVec, true);
      rec.rb.setAngvel(aiZero, true);
    } else if (!wantDynamic && rec.isDynamic) {
      rec.isDynamic = false;
      rec.recoilT = 0;
      rec.contactT = 0;
      rec.offsetX = 0; rec.offsetZ = 0; rec.offsetYaw = 0;
      if (rec.ccdOn) { rec.ccdOn = false; rec.rb.enableCcd(false); }
      setAiColliderMask(rec, MASK_AI_KINEMATIC);
      rec.rb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, false);
      const pyKin = Math.max(targetRoadY, Number.isFinite(target.y) ? target.y : targetRoadY);
      aiVec.x = target.x; aiVec.y = pyKin; aiVec.z = target.z;
      rec.rb.setTranslation(aiVec, false);
      rec.rb.setRotation(aiQuat, false);
      rec.lastReadX = target.x; rec.lastReadZ = target.z;
      rec.lastS = targetS;
    }

    target._isDynamic = rec.isDynamic;
    target._inRecoil = rec.isDynamic && rec.recoilT > 0;

    if (rec.isDynamic) {
      // Detect explicit external placement / recovery teleport (> 5 m jump outside normal tick)
      const extJump = Math.hypot(target.x - rec.lastReadX, target.z - rec.lastReadZ);
      if (!justPlaced && (target._teleported || extJump > 5.0)) {
        target._teleported = false;
        rec.recoilT = 0;
        rec.contactT = wouldOverlapActiveCar(carId, target.x, target.z, target.h || 0) ? 0.25 : 0;
        const pyTp = Math.max(targetRoadY, Number.isFinite(target.y) ? target.y : targetRoadY);
        aiVec.x = target.x; aiVec.y = pyTp; aiVec.z = target.z;
        rec.rb.setTranslation(aiVec, true);
        rec.rb.setRotation(aiQuat, true);
        aiVec.x = tVx; aiVec.y = tVy; aiVec.z = tVz;
        rec.rb.setLinvel(aiVec, true);
        rec.rb.setAngvel(aiZero, true);
        rec.lastReadX = target.x; rec.lastReadZ = target.z;
        rec.lastS = targetS;
        target._inRecoil = false;
        justPlaced = true;
      } else if (justPlaced) {
        target._teleported = false;
      }

      // Speed-and-proximity CCD gating is applied uniformly right before world.step() in updateDynamicCcd().
      const pos = rec.rb.translation();
      const vel = rec.rb.linvel();
      const rot = rec.rb.rotation();
      const av = rec.rb.angvel();
      rec.preVel[0] = vel.x; rec.preVel[1] = vel.y; rec.preVel[2] = vel.z;
      const eul = quatToEulerYXZ(rot.x, rot.y, rot.z, rot.w, eulTmp);

      // Keep car grounded on true track elevation with exact slope feedforward (eliminates uphill sink on Spa/Monaco/RBR)
      let roadYNow = targetRoadY;
      let roadYNext = targetRoadY;
      let vyRoad = tVy;
      let roadYaw = target.h || 0;
      let roadPitch = target.pitch || 0;
      const invDt = 1 / Math.max(stepDt, 1e-4);
      if (path) {
        const prNow = path.project(pos.x, pos.z, rec.lastS, aiProjTmp);
        const ptNow = path.at(prNow.s, aiRoadTmp);
        roadYNow = ptNow.y;
        roadYaw = ptNow.h;
        const denNow = clamp(1 - prNow.d * (ptNow.k || 0), 0.35, 2.5);
        roadPitch = -Math.atan((ptNow.slope || 0) / denNow);
        const vFwdRef = rec.recoilT > 0
          ? (vel.x * ptNow.tx + vel.z * ptNow.tz)
          : (tVx * ptNow.tx + tVz * ptNow.tz);
        const sNext = path.wrap(prNow.s + (vFwdRef * stepDt) / denNow);
        const ptNext = path.at(sNext, aiRoadTmp);
        roadYNext = ptNext.y;
        vyRoad = (roadYNext - roadYNow) * invDt;
        rec.lastS = prNow.s;
      }

      // Immediate pre-step floor guard if body somehow started below road
      let curY = pos.y;
      if (!Number.isFinite(curY) || curY < roadYNow - 0.015) {
        curY = roadYNow;
        aiVec.x = pos.x; aiVec.y = curY; aiVec.z = pos.z;
        rec.rb.setTranslation(aiVec, true);
        perfStats.belowGroundFixes++;
      }

      if (rec.recoilT > 0) {
        const spd = Math.hypot(vel.x, vel.z);
        // Settle quickly when almost stopped & calm so rivals recover promptly instead of sitting parked
        const decayRate = (spd < 2.2 && Math.abs(av.y) < 0.8 && rec.contactT <= 0) ? 3.5 : 1.0;
        rec.recoilT = Math.max(0, rec.recoilT - stepDt * decayRate);
        target._inRecoil = rec.recoilT > 0;
        const vyCorr = clamp((roadYNext - curY) * invDt + G * stepDt, vyRoad - 14, vyRoad + 14);
        // Tyre drag: mild rolling drag when aligned with track, stronger lateral scrub when sideways
        const yawOff = Math.abs(wrapAngle(eul.yaw - roadYaw));
        const dragRate = yawOff > 0.35 ? 2.8 : 0.9;
        const drag = Math.exp(-stepDt * dragRate);
        aiVec.x = vel.x * drag; aiVec.y = vyCorr; aiVec.z = vel.z * drag;
        rec.rb.setLinvel(aiVec, true);
        aiVec.x = clamp((roadPitch - eul.pitch) * 14 - av.x * 0.4, -8, 8);
        aiVec.y = av.y * Math.exp(-stepDt * 2.4);
        aiVec.z = clamp(-eul.roll * 14 - av.z * 0.4, -8, 8);
        rec.rb.setAngvel(aiVec, true);
      } else {
        const tx = tVx, tz = tVz;
        const vyCmd = clamp((roadYNext - curY) * invDt + G * stepDt, vyRoad - 14, vyRoad + 14);
        const dx = target.x - pos.x, dz = target.z - pos.z;
        const errD = Math.hypot(dx, dz);
        const tgtSpd = Math.hypot(tx, tz);
        if (justPlaced) {
          // Preserve initial velocity cleanly on the handoff/placement tick (dx is 0 right after placement)
          aiVec.x = clamp(tx, -115, 115); aiVec.y = vyCmd; aiVec.z = clamp(tz, -115, 115);
          rec.rb.setLinvel(aiVec, true);
        } else if (tgtSpd < 0.05 && errD < 0.08 && rec.contactT <= 0) {
          aiVec.x = 0; aiVec.y = vyCmd; aiVec.z = 0;
          rec.rb.setLinvel(aiVec, true);
        } else if (rec.contactT > 0) {
          // Recently touched another car: never force-ram through it; gently blend toward AI drive velocity
          const blend = Math.min(1, stepDt * 6);
          aiVec.x = clamp(vel.x + (tx - vel.x) * blend, -115, 115);
          aiVec.y = vyCmd;
          aiVec.z = clamp(vel.z + (tz - vel.z) * blend, -115, 115);
          rec.rb.setLinvel(aiVec, true);
        } else {
          // Track single-step AI displacement (includes lateral lane-change evasion) bounded to physical speed
          let vxDes = dx * invDt;
          let vzDes = dz * invDt;
          const vDesMag = Math.hypot(vxDes, vzDes);
          const vCap = Math.min(115, Math.max(tgtSpd + 4.5, 6.0));
          if (vDesMag > vCap) {
            const s = vCap / vDesMag;
            vxDes *= s; vzDes *= s;
          }
          aiVec.x = vxDes; aiVec.y = vyCmd; aiVec.z = vzDes;
          rec.rb.setLinvel(aiVec, true);
        }
        // Drive orientation smoothly via angular velocity (NEVER hard-teleport rotation into another car!)
        const dYaw = wrapAngle((target.h || 0) - eul.yaw);
        const dPitch = (target.pitch || 0) - eul.pitch;
        const dRoll = (target.roll || 0) - eul.roll;
        const yawGain = rec.contactT > 0 ? 4.5 : 18.0;
        // the rate the target itself is turning at goes straight through, so the body does not trail it round a bend
        // (a gain alone leaves it a few degrees behind: its rear end then slides sideways). Not after a contact, not across a re-placement
        let wyTurn = 0;
        if (rec.contactT <= 0 && !justPlaced && rec.tgtH != null) {
          const dH = wrapAngle((target.h || 0) - rec.tgtH);
          if (Math.abs(dH) < 0.12) wyTurn = clamp(dH * invDt, -3, 3);
        }
        const wyCmd = clamp(wyTurn + dYaw * yawGain, -6.5, 6.5);
        const wxLoc = clamp(dPitch * 22.0, -8, 8);
        const wzLoc = clamp(dRoll * 22.0, -8, 8);
        const sy = Math.sin(eul.yaw), cy = Math.cos(eul.yaw);
        aiVec.x = wxLoc * cy + wzLoc * sy;
        aiVec.y = wyCmd;
        aiVec.z = -wxLoc * sy + wzLoc * cy;
        rec.rb.setAngvel(aiVec, true);
      }
      rec.tgtH = target.h || 0;
    } else {
      rec.tgtH = null;
      const pyKin = targetRoadPt ? targetRoadY : (Number.isFinite(target.y) ? target.y : 0);
      if (targetRoadPt && target.y < targetRoadY - 0.015) {
        target.y = targetRoadY;
        perfStats.belowGroundFixes++;
      }
      rec.preVel[0] = tVx; rec.preVel[1] = tVy; rec.preVel[2] = tVz;
      aiVec.x = target.x; aiVec.y = pyKin; aiVec.z = target.z;
      rec.rb.setNextKinematicTranslation(aiVec);
      rec.rb.setNextKinematicRotation(aiQuat);
      rec.lastReadX = target.x; rec.lastReadZ = target.z;
      rec.lastS = targetS;
    }
    return rec;
  }

  function setPlayerGhostMask(ghost) {
    if (!playerRec) return;
    const chMask = ghost ? MASK_CHASSIS_GHOST : MASK_CHASSIS;
    const whMask = ghost ? MASK_WHEEL_GHOST : MASK_WHEEL;
    for (const pc of playerRec.partColliders.values()) {
      const m = pc.spec.group === 'wheel' ? whMask : chMask;
      pc.col.setCollisionGroups(m);
      pc.col.setSolverGroups(m);
    }
  }

  // Rule 7: After R (reset), player does not collide with rivals for a short grace window
  // and only re-solidifies against rivals once no rival is within clearance distance.
  function startPlayerResetGhost(minSec = 0.8) {
    if (!playerRec) return;
    playerRec.postResetGhost = Math.max(playerRec.postResetGhost, minSec);
    if (!playerRec.ghostActive) {
      playerRec.ghostActive = true;
      setPlayerGhostMask(true);
    }
  }

  function updatePlayerResetGhost(cars, player, stepDt) {
    if (!playerRec) return;
    if (!playerRec.ghostActive) {
      if (player) player.resetGhost = false;
      return;
    }
    playerRec.postResetGhost = Math.max(0, playerRec.postResetGhost - stepDt);
    let clear = true;
    if (cars && player && cars.length > 1) {
      const px = player.x, pz = player.z;
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c || c.isPlayer || (c.status !== 'RUN' && c.status !== 'FIN')) continue;
        if (path && Number.isFinite(player.s) && Number.isFinite(c.s)) {
          const ds = Math.abs(path.delta(player.s, c.s));
          const dd = Math.abs((player.d || 0) - (c.d || 0));
          if (ds < 7.5 && dd < 3.0) { clear = false; break; }
        } else {
          const dx = c.x - px, dz = c.z - pz;
          if (dx * dx + dz * dz < 56.25) { clear = false; break; }
        }
      }
    }
    if (playerRec.postResetGhost <= 0 && clear) {
      playerRec.ghostActive = false;
      setPlayerGhostMask(false);
    }
    if (player) player.resetGhost = playerRec.ghostActive;
  }

  function syncAiBeforeStep(a, b, c, d, e) {
    // Array signature called by world.js: syncAiBeforeStep(cars, player, dt)
    if (Array.isArray(a)) {
      const cars = a;
      const player = b;
      const stepDt = c ?? dt;
      const px = player ? player.x : 0;
      const pz = player ? player.z : 0;
      if (playerRec && player && Number.isFinite(player.s)) playerRec.lastS = player.s;
      updatePlayerResetGhost(cars, player, stepDt);
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        if (!car || car.isPlayer) continue;
        if (car.status !== 'RUN' && car.status !== 'FIN') {
          const rec = aiBodies.get(car.id);
          if (rec && rec.enabled) {
            rec.enabled = false;
            rec.isDynamic = false;
            rec.recoilT = 0;
            rec.contactT = 0;
            rec.rb.setEnabled(false);
          }
          continue;
        }
        syncOneAiBeforeStep(car.id, car, px, pz, stepDt);
      }
      return;
    }
    return syncOneAiBeforeStep(a, b, c, d, e ?? dt);
  }

  // Cleanly re-sync spatial/AI bookkeeping on player R-reset without displacing any rival vertically.
  function onPlayerReset(cars, player) {
    if (playerRec && player && Number.isFinite(player.s)) {
      playerRec.lastS = player.s;
      playerRec.crashTimer = 0;
    }
    if (!Array.isArray(cars) || !player) return;
    const px = player.x, pz = player.z;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c || c.isPlayer) continue;
      const rec = aiBodies.get(c.id);
      if (!rec) continue;
      const sC = Number.isFinite(c.s) ? c.s : (rec.lastS || 0);
      const pt = path ? path.at(sC, aiRoadTmp) : null;
      const roadY = pt ? pt.y : (Number.isFinite(c.y) ? c.y : 0);
      const dist = Math.hypot(c.x - px, c.z - pz);
      if (!rec.isDynamic) {
        // Keep kinematic/disabled rigid body aligned with live AI road pose (zero vertical displacement)
        rec.lastS = sC;
        rec.lastReadX = c.x; rec.lastReadZ = c.z;
        if (pt && (!Number.isFinite(c.y) || c.y < roadY - 0.015)) {
          c.y = roadY;
          perfStats.belowGroundFixes++;
        }
        aiVec.x = c.x; aiVec.y = Number.isFinite(c.y) ? c.y : roadY; aiVec.z = c.z;
        rec.rb.setTranslation(aiVec, false);
        const q = eulerYXZToQuat(c.pitch || 0, c.h || 0, c.roll || 0, qTmp);
        aiQuat.x = q[0]; aiQuat.y = q[1]; aiQuat.z = q[2]; aiQuat.w = q[3];
        rec.rb.setRotation(aiQuat, false);
      } else if (dist > 30) {
        // Rival left player's neighborhood due to R teleport: release stale player-crash recoil cleanly
        rec.recoilT = 0;
        rec.contactT = 0;
      }
    }
  }

  function readOneAiAfterStep(carId, out, pathArg) {
    const rec = aiBodies.get(carId);
    if (!rec || !rec.enabled || !rec.isDynamic) return false;
    const t = rec.rb.translation();
    const r = rec.rb.rotation();
    const v = rec.rb.linvel();
    const e = quatToEulerYXZ(r.x, r.y, r.z, r.w, eulTmp);
    out.x = t.x; out.y = t.y; out.z = t.z;
    out.h = e.yaw; out.pitch = e.pitch; out.roll = e.roll;
    if (!out.quat) out.quat = [0, 0, 0, 1];
    out.quat[0] = r.x; out.quat[1] = r.y; out.quat[2] = r.z; out.quat[3] = r.w;
    out.vx = v.x; out.vy = v.y; out.vz = v.z;
    rec.lastReadX = t.x; rec.lastReadZ = t.z;
    const pUse = pathArg || path;
    if (pUse) {
      const pr = pUse.project(t.x, t.z, out.s, aiProjTmp);
      const ds = pUse.delta(out.s, pr.s);
      out.s = pr.s;
      out.d = pr.d;
      if (typeof out.dist === 'number') out.dist += ds;
      rec.lastS = pr.s;
      const atP = pUse.at(pr.s, aiRoadTmp);
      if (!Number.isFinite(out.y) || out.y < atP.y - 0.015) {
        out.y = atP.y;
        aiVec.x = t.x; aiVec.y = atP.y; aiVec.z = t.z;
        rec.rb.setTranslation(aiVec, true);
        perfStats.belowGroundFixes++;
      }
      const vFwd = v.x * atP.tx + v.z * atP.tz;
      if (rec.recoilT > 0 || rec.contactT > 0 || rec.stepHadContact || rec.stepTouched) {
        out.v = Math.max(0, vFwd);
      }
    } else if (rec.recoilT > 0 || rec.contactT > 0 || rec.stepHadContact || rec.stepTouched) {
      out.v = Math.max(0, v.x * Math.sin(e.yaw) + v.z * Math.cos(e.yaw));
    }
    out._isDynamic = true;
    out._inRecoil = rec.recoilT > 0;
    if (rec.damageState) out.damageState = rec.damageState;
    return true;
  }

  function readAiAfterStep(a, b) {
    // Array signature called by world.js: readAiAfterStep(cars, path)
    if (Array.isArray(a)) {
      const cars = a;
      const pUse = b;
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        if (!car || car.isPlayer || (car.status !== 'RUN' && car.status !== 'FIN')) continue;
        readOneAiAfterStep(car.id, car, pUse);
      }
      return;
    }
    return readOneAiAfterStep(a, b, null);
  }

  // --- Contact Force Event Processing -> Damage, Debris, Breakable Props & Contact Events
  const contacts = [];
  const brokenUids = new Set();
  const qTmp = [0, 0, 0, 1];
  const vTmp = [0, 0, 0];
  const locTmp = [0, 0, 0];
  const locTmpB = [0, 0, 0];
  const eulTmp = { pitch: 0, yaw: 0, roll: 0 };

  function worldToCarLocal(rb, px, py, pz, out) {
    const t = rb.translation();
    const r = rb.rotation();
    const dx = px - t.x, dy = py - t.y, dz = pz - t.z;
    const xx = 1 - 2 * (r.y * r.y + r.z * r.z);
    const xy = 2 * (r.x * r.y + r.w * r.z);
    const xz = 2 * (r.x * r.z - r.w * r.y);
    const yx = 2 * (r.x * r.y - r.w * r.z);
    const yy = 1 - 2 * (r.x * r.x + r.z * r.z);
    const yz = 2 * (r.y * r.z + r.w * r.x);
    const zx = 2 * (r.x * r.z + r.w * r.y);
    const zy = 2 * (r.y * r.z - r.w * r.x);
    const zz = 1 - 2 * (r.x * r.x + r.y * r.y);
    out[0] = dx * xx + dy * xy + dz * xz;
    out[1] = dx * yx + dy * yy + dz * yz;
    out[2] = dx * zx + dy * zy + dz * zz;
    return out;
  }

  // Speed-dependent inelastic restitution: gentle low-speed elasticity (~0.14-0.16), dead crumple at high speed (~0.02-0.04)
  function inelasticRestitution(vNorm) {
    return 0.02 + 0.14 * Math.exp(-Math.max(0, vNorm) / 6.0);
  }

  // Work-energy quadratic damage saturation: single hard hit keeps full severity,
  // while repeated light rubs saturate realistically (d_new = min(1, sqrt(d_old^2 + inc^2))).
  function addWorkDamage(cur, inc) {
    if (inc <= 0) return cur;
    return clamp(Math.hypot(cur, inc), 0, 1);
  }

  function applyAiVisualDamage(rec, locPt, energyJ, bKind) {
    if (!rec || !rec.damage || !rec.damageState) return;
    const effE = energyJ * 0.72;
    if (effE < 3500) return;
    const sev = clamp(Math.pow((effE - 3500) / 680000, 0.72), 0, 1.0);
    const dm = rec.damage;
    const lx = locPt[0], ly = locPt[1], lz = locPt[2];
    if (lz > 1.35) {
      dm.front = addWorkDamage(dm.front, sev * 1.9);
      if (rec.wingTilt) rec.wingTilt.front = clamp(rec.wingTilt.front + clamp(lx * 1.1, -1, 1) * 0.6, -1, 1);
      if (dm.front >= 0.88) rec.detached.add('front_wing');
    } else if (lz < -1.35) {
      dm.rear = addWorkDamage(dm.rear, sev * 1.8);
      if (rec.wingTilt) rec.wingTilt.rear = clamp(rec.wingTilt.rear + clamp(lx * 1.1, -1, 1) * 0.6, -1, 1);
      if (dm.rear >= 0.90) rec.detached.add('rear_wing');
    } else {
      dm.body = addWorkDamage(dm.body, sev * 0.9);
      dm.floor = addWorkDamage(dm.floor, sev * 0.65);
    }
    const whIdx = (lz >= 0 ? 0 : 2) + (lx >= 0 ? 0 : 1);
    if (Math.abs(lx) > 0.35 || sev > 0.25) {
      dm.wheels[whIdx] = addWorkDamage(dm.wheels[whIdx], sev * 1.1);
    }
    recordImpactSpot(rec.spots, lx, ly, lz, clamp(sev * 1.15, 0, 1), clamp(sev * 1.3, 0, 1), kindToSpotCode(bKind), simTime);
    rec.damageVersion++;
    const maxWh = Math.max(dm.wheels[0], dm.wheels[1], dm.wheels[2], dm.wheels[3]);
    const avgWh = (dm.wheels[0] + dm.wheels[1] + dm.wheels[2] + dm.wheels[3]) * 0.25;
    const overall = clamp(dm.front * 0.28 + dm.rear * 0.22 + dm.floor * 0.16 + dm.body * 0.40 + maxWh * 0.20 + avgWh * 0.08, 0, 1);
    syncDamageState(rec.damageState, {
      overall,
      front: dm.front,
      rear: dm.rear,
      floor: dm.floor,
      body: dm.body,
      wheels: dm.wheels,
      frontWingDetached: rec.detached.has('front_wing'),
      rearWingDetached: rec.detached.has('rear_wing'),
      wingTiltFront: rec.wingTilt.front,
      wingTiltRear: rec.wingTilt.rear,
      wheelSign: rec.wheelSign,
      spots: rec.spots,
      dirty: true,
    });
  }

  // Deduplicate simultaneous multi-collider contact bursts per (carA, partA, partB) per step
  const stepPairs = new Map();
  let simTime = 0;

  // [physics_engineer] Grounded energy-based structural damage:
  // - Strictly driven by closing kinetic energy along the contact normal: E_n = 0.5 * mEff * v_n^2
  // - Scaled by struck material (tyre/tecpro absorb energy; concrete/armco/tree harder; car-to-car uses reduced mass)
  // - Conserved per impact event via carRec.impactLog cooldown (no 8x multi-tick / multi-collider double-counting)
  // - 50 km/h nose-in -> damaged front wing (~18-26%, drivable); 150+ km/h normal -> terminal (~85-100%)
  function applyPartDamage(carRec, part, corner, energyJ, damageScale, contactPt, carVel, localX = 0, localPt = null, bKind = 'armco') {
    const effE = energyJ * damageScale;
    const E_MIN = 1600;   // ~2.0 m/s (7 km/h) normal against armco: below this, zero structural crush
    const E_TERM = 680000; // ~150 km/h normal into armco (0.5 * 785 * 41.67^2 = 681 kJ)
    if (effE < E_MIN) return { delta: 0, detached: null };

    // Concave crash-box energy absorption curve (carbon structures crush progressively with E^0.72)
    const sev = clamp(Math.pow((effE - E_MIN) / E_TERM, 0.72), 0, 1.18);
    let delta = 0;
    let detached = null;
    const dm = carRec.damage;

    // Bias left/right wheel load transfer using local-frame impact X (+X = left in car frame)
    const leftBias = clamp(0.5 + localX * 0.45, 0.15, 0.85);
    const rightBias = 1 - leftBias;
    const lx = localPt ? localPt[0] : localX;
    const ly = localPt ? localPt[1] : 0.36;
    const lz = localPt ? localPt[2] : (part === 'front_wing' || part === 'nose' ? 2.45 : part === 'rear_wing' ? -2.20 : 0.0);

    const prevF = dm.front, prevR = dm.rear, prevFl = dm.floor, prevB = dm.body;
    const prevW0 = dm.wheels[0], prevW1 = dm.wheels[1], prevW2 = dm.wheels[2], prevW3 = dm.wheels[3];

    if (part === 'front_wing' || part === 'nose') {
      const fMul = part === 'front_wing' ? 2.15 : 1.75;
      const dFront = sev * fMul;
      dm.front = addWorkDamage(dm.front, dFront);
      if (carRec.wingTilt) {
        const tiltBias = Math.abs(lx) > 0.10 ? Math.sign(lx) * clamp(Math.abs(lx) / 0.75, 0.25, 1) : 0.35;
        carRec.wingTilt.front = clamp(carRec.wingTilt.front * 0.4 + tiltBias * 0.85, -1, 1);
      }
      // Excess impact energy past the nose crash box flows into monocoque, floor & front suspension
      const dBody = Math.max(0, sev - 0.08) * 0.92;
      const dFloor = Math.max(0, sev - 0.14) * 0.82;
      const sideSkew = clamp(Math.abs(localX) / 0.75, 0, 1);
      const dWhCenter = Math.max(0, sev - 0.16) * 0.88 * (1 - 0.70 * sideSkew);
      const dWhSide = Math.max(0, sev - 0.06) * 1.35 * sideSkew;
      dm.body = addWorkDamage(dm.body, dBody);
      dm.floor = addWorkDamage(dm.floor, dFloor);
      if (dWhCenter > 0 || dWhSide > 0) {
        if (localX >= 0) {
          dm.wheels[0] = addWorkDamage(dm.wheels[0], dWhCenter + dWhSide);
          dm.wheels[1] = addWorkDamage(dm.wheels[1], dWhCenter);
        } else {
          dm.wheels[1] = addWorkDamage(dm.wheels[1], dWhCenter + dWhSide);
          dm.wheels[0] = addWorkDamage(dm.wheels[0], dWhCenter);
        }
      }
      if (dm.front >= 0.88 && !carRec.detached.has('front_wing')) {
        const pc = carRec.partColliders.get('front_wing');
        if (pc) {
          pc.detached = true;
          pc.col.setEnabled(false);
          carRec.detached.add('front_wing');
          detached = 'front_wing';
          spawnDebris({ kind: 'front_wing', part: 'front_wing', pos: contactPt, vel: carVel, half: [0.85, 0.10, 0.35], maxLife: 15.0 });
        }
      }
    } else if (part === 'rear_wing') {
      const dRear = sev * 1.95;
      const dFloor = Math.max(0, sev - 0.10) * 0.72;
      const dBody = Math.max(0, sev - 0.12) * 0.85;
      const dWh = Math.max(0, sev - 0.18) * 0.80;
      dm.rear = addWorkDamage(dm.rear, dRear);
      if (carRec.wingTilt) {
        const tiltBias = Math.abs(lx) > 0.10 ? Math.sign(lx) * clamp(Math.abs(lx) / 0.65, 0.25, 1) : -0.35;
        carRec.wingTilt.rear = clamp(carRec.wingTilt.rear * 0.4 + tiltBias * 0.85, -1, 1);
      }
      dm.floor = addWorkDamage(dm.floor, dFloor);
      dm.body = addWorkDamage(dm.body, dBody);
      if (dWh > 0) {
        dm.wheels[2] = addWorkDamage(dm.wheels[2], dWh * (0.4 + 0.8 * leftBias));
        dm.wheels[3] = addWorkDamage(dm.wheels[3], dWh * (0.4 + 0.8 * rightBias));
      }
      if (dm.rear >= 0.90 && !carRec.detached.has('rear_wing')) {
        const pc = carRec.partColliders.get('rear_wing');
        if (pc) {
          pc.detached = true;
          pc.col.setEnabled(false);
          carRec.detached.add('rear_wing');
          detached = 'rear_wing';
          spawnDebris({ kind: 'rear_wing', part: 'rear_wing', pos: contactPt, vel: carVel, half: [0.55, 0.25, 0.25], maxLife: 15.0 });
        }
      }
    } else if (corner >= 0 && corner < 4) {
      // Corner / suspension hit: bends that corner (asymmetric pull + grip loss), overflows to wing/body on heavy slam
      const dWh = sev * 1.40;
      const dBody = Math.max(0, sev - 0.14) * 0.78;
      const dFloor = Math.max(0, sev - 0.14) * 0.65;
      dm.wheels[corner] = addWorkDamage(dm.wheels[corner], dWh);
      dm.body = addWorkDamage(dm.body, dBody);
      dm.floor = addWorkDamage(dm.floor, dFloor);
      if (corner <= 1 && sev > 0.10) {
        dm.front = addWorkDamage(dm.front, (sev - 0.08) * 0.85);
      } else if (corner >= 2 && sev > 0.10) {
        dm.rear = addWorkDamage(dm.rear, (sev - 0.08) * 0.75);
      }
    } else if (part === 'floor' || part === 'sidepods') {
      const dBody = sev * 0.92;
      const dFloor = sev * 0.82;
      dm.body = addWorkDamage(dm.body, dBody);
      dm.floor = addWorkDamage(dm.floor, dFloor);
      const sideIdxF = localX >= 0 ? 0 : 1;
      const sideIdxR = localX >= 0 ? 2 : 3;
      const dWh = Math.max(0, sev - 0.12) * 0.70;
      if (dWh > 0) {
        dm.wheels[sideIdxF] = addWorkDamage(dm.wheels[sideIdxF], dWh);
        dm.wheels[sideIdxR] = addWorkDamage(dm.wheels[sideIdxR], dWh * 0.75);
      }
    } else {
      const dBody = sev * 0.90;
      dm.body = addWorkDamage(dm.body, dBody);
    }

    const dWMax = Math.max(dm.wheels[0] - prevW0, dm.wheels[1] - prevW1, dm.wheels[2] - prevW2, dm.wheels[3] - prevW3);
    delta = (dm.front - prevF) * 0.28 + (dm.rear - prevR) * 0.22 + (dm.floor - prevFl) * 0.16 + (dm.body - prevB) * 0.40 + dWMax * 0.20;

    if (carRec.spots && sev > 0.03) {
      recordImpactSpot(
        carRec.spots,
        lx, ly, lz,
        clamp(sev * 1.15, 0, 1),
        clamp(sev * 1.35, 0, 1),
        kindToSpotCode(bKind),
        simTime,
      );
    }
    if (delta > 0 || detached) carRec.damageVersion = (carRec.damageVersion || 0) + 1;

    return { delta, detached };
  }

  // Light tangential wall-scrape abrasion: costs only a few percent overall while friction scrubs speed
  function applyScrapeAbrasion(carRec, part, corner, scrapeSpeed, stepDt, damageScale, localPt = null, bKind = 'armco') {
    if (scrapeSpeed < 2.2 || damageScale <= 0) return 0;
    const sc = carRec.scrapeDmg;
    const dm = carRec.damage;
    // Scale tangential rub cleanly so 5 km/h crawl is ~0% while 100-250 km/h grazing scrapes cost ~1-6% overall
    const speedFactor = Math.max(0, scrapeSpeed - 2.2);
    const raw = clamp(speedFactor * stepDt * 0.14 * damageScale, 0, 0.085);
    if (raw <= 0) return 0;
    const MAX_PART_SCRAPE = 0.16; // Even a long high-speed wall rub stays a few % overall (~2-6%)
    let added = 0;
    if (corner >= 0 && corner < 4) {
      const room = Math.max(0, MAX_PART_SCRAPE - sc.wheels[corner]);
      const d = Math.min(raw * 1.1, room);
      if (d > 0) { sc.wheels[corner] += d; dm.wheels[corner] = clamp(dm.wheels[corner] + d, 0, 1); added += d * 0.20; }
    } else if (part === 'front_wing' || part === 'nose') {
      const room = Math.max(0, MAX_PART_SCRAPE - sc.front);
      const d = Math.min(raw * 1.2, room);
      if (d > 0) { sc.front += d; dm.front = clamp(dm.front + d, 0, 1); added += d * 0.28; }
    } else if (part === 'rear_wing') {
      const room = Math.max(0, MAX_PART_SCRAPE - sc.rear);
      const d = Math.min(raw * 1.0, room);
      if (d > 0) { sc.rear += d; dm.rear = clamp(dm.rear + d, 0, 1); added += d * 0.22; }
    } else {
      const room = Math.max(0, 0.08 - sc.body);
      const d = Math.min(raw * 0.6, room);
      if (d > 0) { sc.body += d; dm.body = clamp(dm.body + d, 0, 1); added += d * 0.40; }
    }
    if (carRec.spots && localPt && scrapeSpeed > 6.0) {
      const scuffLvl = clamp((scrapeSpeed - 6.0) / 48.0, 0.18, 0.78);
      if (recordImpactSpot(carRec.spots, localPt[0], localPt[1], localPt[2], scuffLvl * 0.22, scuffLvl, kindToSpotCode(bKind), simTime)) {
        carRec.damageVersion = (carRec.damageVersion || 0) + 1;
      }
    } else if (added > 0) {
      carRec.damageVersion = (carRec.damageVersion || 0) + 1;
    }
    return added;
  }

  const wallAtTmp = {};
  const wallEdgeTmp = {};
  const wallProjTmp = {};
  const breakaways = [];

  function resolveWallKind(b, px, pz, carRec) {
    if (b.id !== 'wall_L_ribbon' && b.id !== 'wall_R_ribbon') {
      return { kind: b.kind, damageScale: b.damageScale || 1.0 };
    }
    if (!path) return { kind: b.kind, damageScale: b.damageScale || 1.0 };
    const sg = b.id === 'wall_L_ribbon' ? 1 : -1;
    const pr = path.project(px, pz, carRec ? carRec.lastS : undefined, wallProjTmp);
    const s = pr ? pr.s : (carRec ? carRec.lastS : 0);
    const a = path.at(s, wallAtTmp);
    const e = path.edge(s, wallEdgeTmp);
    const kind = inferBarrierKind(path, a, e, sg, Math.round(s / (path.ds || 2)));
    const props = KIND_PROPS[kind] || KIND_PROPS.armco;
    return { kind, damageScale: props.damageScale };
  }

  function processContacts(stepDt) {
    simTime += stepDt;
    contacts.length = 0;
    breakaways.length = 0;
    stepPairs.clear();
    contactCarPairs.clear();

    const pendingBreak = [];

    // 1. Drain sensor collision events for non-solid break-away foam signs (braking boards & small signs).
    //    Zero bounce, board knocked into flying debris, tiny realistic speed tap (<= 1.2% / 1.0 m/s) & cosmetic scratch.
    eventQueue.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const m1 = colMeta.get(h1);
      const m2 = colMeta.get(h2);
      if (!m1 || !m2) return;
      let carM = null, signM = null;
      if (m1.isCar && m2.isBreakawaySensor) { carM = m1; signM = m2; }
      else if (m2.isCar && m1.isBreakawaySensor) { carM = m2; signM = m1; }
      if (!carM || !signM || brokenUids.has(signM.uid)) return;

      brokenUids.add(signM.uid);
      const carRec = carBodies.get(carM.carId);
      const rb = carRec ? carRec.rb : carM.rb;
      const vNow = rb ? rb.linvel() : { x: 0, y: 0, z: 0 };
      const spd = Math.hypot(vNow.x, vNow.z);
      // Tiny foam knock speed loss (~1.2%, capped at 1.0 m/s) without altering heading or bouncing
      if (rb && spd > 2.5 && (!carRec || carRec.isPlayer || carRec.isDynamic)) {
        const drop = Math.min(1.0, spd * 0.012);
        const keep = Math.max(0, (spd - drop) / spd);
        rb.setLinvel({ x: vNow.x * keep, y: vNow.y, z: vNow.z * keep }, true);
      }
      // Tiny cosmetic front-wing scratch (0.005, never structural 0.88 damage)
      if (carRec && carRec.isPlayer && spd > 5) {
        carRec.damage.front = clamp(carRec.damage.front + 0.005, 0, 1);
      }
      const ePos = signM.entry.pos;
      pendingBreak.push({ meta: signM, vel: [vNow.x, vNow.y, vNow.z], pt: [ePos[0], ePos[1], ePos[2]] });
      breakaways.push({ kind: signM.kind, id: signM.id, carId: carM.carId, speed: spd });
    });

    eventQueue.drainContactForceEvents(ev => {
      const h1 = ev.collider1();
      const h2 = ev.collider2();
      const m1 = colMeta.get(h1);
      const m2 = colMeta.get(h2);
      if (!m1 || !m2) return;
      if (m1.isDebris || m2.isDebris) return;
      if (!m1.isCar && !m2.isCar) return;
      // Ignore self-collision between parts of the same car
      if (m1.isCar && m2.isCar && m1.carId === m2.carId) return;

      // Normalize so A is the player car (if involved), otherwise car 1
      let a = m1, b = m2, flippedAB = false;
      if (!m1.isPlayer && m2.isPlayer) {
        a = m2; b = m1; flippedAB = true;
      } else if (!m1.isCar && m2.isCar) {
        a = m2; b = m1; flippedAB = true;
      }

      const forceMag = ev.totalForceMagnitude();
      if (!Number.isFinite(forceMag) || forceMag < 180) return;
      const impulse = forceMag * stepDt;

      // Ignore steady terrain/low-kerb brush unless genuine heavy landing
      if (b.kind === 'terrain') {
        const carRecCheck = carBodies.get(a.carId);
        const vyPre = carRecCheck ? Math.abs(carRecCheck.preVel[1]) : 0;
        if (vyPre < 4.0 && impulse < 4500) return;
      }
      if (b.kind === 'kerb' && impulse < 1400) return;

      const pairKey = `${a.carId}|${a.part}|${b.id || b.carId}`;
      const prev = stepPairs.get(pairKey);
      if (prev && prev.impulse >= impulse) return;

      // Contact normal & world contact point from Rapier manifold
      const fDir = ev.maxForceDirection();
      let nx = fDir ? fDir.x : 0;
      let ny = fDir ? fDir.y : 1;
      let nz = fDir ? fDir.z : 0;
      if (flippedAB) { nx = -nx; ny = -ny; nz = -nz; }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;

      // Estimate world contact point from collider1 manifold point or car collider world center
      const rbA = a.rb;
      const tA = rbA.translation();
      const rA = rbA.rotation();
      let px = tA.x, py = tA.y + 0.35, pz = tA.z;

      const c1 = world.getCollider(h1);
      const c2 = world.getCollider(h2);
      if (c1 && c2) {
        world.contactPair(c1, c2, (manifold, mFlip) => {
          if (manifold.numContacts() <= 0) return;
          const lp = flippedAB ? manifold.localContactPoint2(0) : manifold.localContactPoint1(0);
          if (lp && Number.isFinite(lp.x)) {
            const pCol = a.spec ? a.spec.pos : [0, 0, 0];
            rotateVecByQuat(lp.x + pCol[0], lp.y + pCol[1], lp.z + pCol[2], rA.x, rA.y, rA.z, rA.w, vTmp);
            px = tA.x + vTmp[0];
            py = tA.y + vTmp[1];
            pz = tA.z + vTmp[2];
          }
          const mn = manifold.normal();
          if (mn && Number.isFinite(mn.x)) {
            // Manifold normal points from shape 1 to shape 2; flip so it points toward car A
            const sign = (flippedAB ? 1 : -1) * (mFlip ? -1 : 1);
            const ml = Math.hypot(mn.x, mn.y, mn.z) || 1;
            nx = sign * mn.x / ml;
            ny = sign * mn.y / ml;
            nz = sign * mn.z / ml;
          }
        });
      }

      const carRecA = carBodies.get(a.carId);
      const carRecB = b.isCar ? carBodies.get(b.carId) : null;

      // Ensure contact normal (nx, ny, nz) points OUTWARD from B toward A (the direction pushing car A away).
      const va = carRecA ? carRecA.preVel : [0, 0, 0];
      const vb = carRecB ? carRecB.preVel : [0, 0, 0];
      const vaPost = rbA.linvel();
      const dvx = vaPost.x - va[0], dvy = vaPost.y - va[1], dvz = vaPost.z - va[2];
      const dvMag = Math.hypot(dvx, dvy, dvz);
      const dvDotN = dvx * nx + dvy * ny + dvz * nz;
      if (dvDotN < -0.35) { nx = -nx; ny = -ny; nz = -nz; }

      const massA = carRecA ? carRecA.mass : 785;
      const physImpulse = Math.min(impulse, massA * (dvMag + 0.8));

      // Strict closing normal speed & tangential scrape speed (NEVER mix tangential friction dvMag into normal crash energy!)
      const rvx = va[0] - vb[0], rvy = va[1] - vb[1], rvz = va[2] - vb[2];
      const vRelMag = Math.hypot(rvx, rvy, rvz);
      const vCloseN = Math.max(0, -(rvx * nx + rvy * ny + rvz * nz));
      const dvN = Math.max(0, dvx * nx + dvy * ny + dvz * nz);
      const vNorm = vCloseN > 0.20 ? vCloseN : (dvN > 0.75 ? Math.min(vRelMag, dvN) : 0);
      const scrapeSpeed = Math.sqrt(Math.max(0, vRelMag * vRelMag - vNorm * vNorm));
      const speed = vNorm;

      // Exact reduced mass for car-car collisions vs static barrier mass
      const mEff = carRecB ? (massA * carRecB.mass) / (massA + carRecB.mass) : massA;
      const wallResolved = b.isCar ? null : resolveWallKind(b, px, pz, carRecA);
      const bKind = b.isCar ? b.kind : wallResolved.kind;
      // Car-to-car wheel-to-wheel banging is smaller than rigid wall impacts
      const dmgScale = b.isCar
        ? ((a.corner >= 0 && vNorm < 6.5) ? 0.50 : 0.72)
        : wallResolved.damageScale;
      const scraping = vNorm < 3.6 && scrapeSpeed > 2.2;

      // Record contact flags & partner pre-speed for post-step energy-dissipative reality guard
      if (carRecA) carRecA.stepHadContact = true;
      if (carRecB) carRecB.stepHadContact = true;
      if (carRecA && carRecB) {
        carRecA.stepMaxPartnerSpd = Math.max(carRecA.stepMaxPartnerSpd, carRecB.solverPreSpeedXZ || 0);
        carRecB.stepMaxPartnerSpd = Math.max(carRecB.stepMaxPartnerSpd, carRecA.solverPreSpeedXZ || 0);
      }

      // Filter stationary resting-contact jitter (emit real impacts or active wall/car scrapes only)
      if (physImpulse < 220 && !(scraping && physImpulse > 75)) return;

      // Mark active car-car contact & wake AI car into realistic, fast-settling recoil when struck hard
      if (carRecA && carRecB) {
        const pk = carRecA.id < carRecB.id ? `${carRecA.id}|${carRecB.id}` : `${carRecB.id}|${carRecA.id}`;
        contactCarPairs.add(pk);
      }
      if (carRecB && !carRecB.isPlayer) {
        if (physImpulse > 120) carRecB.contactT = Math.max(carRecB.contactT, 0.16);
        if (physImpulse > 900) {
          carRecB.recoilT = Math.max(carRecB.recoilT, clamp(0.40 + physImpulse / 14000, 0.40, 1.35));
          if (vNorm > 2.2) {
            worldToCarLocal(carRecB.rb, px, py, pz, locTmpB);
            applyAiVisualDamage(carRecB, locTmpB, 0.5 * mEff * vNorm * vNorm, a.isCar ? 'car' : bKind);
          }
        }
      }
      if (carRecA && !carRecA.isPlayer) {
        if (physImpulse > 120) carRecA.contactT = Math.max(carRecA.contactT, 0.16);
        if (physImpulse > 900) {
          carRecA.recoilT = Math.max(carRecA.recoilT, clamp(0.40 + physImpulse / 14000, 0.40, 1.35));
          if (vNorm > 2.2) {
            worldToCarLocal(carRecA.rb, px, py, pz, locTmpB);
            applyAiVisualDamage(carRecA, locTmpB, 0.5 * mEff * vNorm * vNorm, bKind);
          }
        }
      }

      // Apply energy-conserving normal-impact damage or light scrape abrasion on player car
      let energy = 0.5 * mEff * vNorm * vNorm;
      let damageDelta = 0;
      let detached = null;
      if (carRecA && carRecA.isPlayer) {
        if (!scraping && physImpulse > 1200) {
          carRecA.crashTimer = Math.max(carRecA.crashTimer, clamp(0.18 + physImpulse / 18000, 0.18, 0.95));
        }
        carRecA.lastWallImpulse = Math.max(carRecA.lastWallImpulse, physImpulse);

        // Group barrier ribbon + backing boxes into one logical obstacle so one crash never double-counts energy
        const bid = b.id || '';
        const otherGroup = b.isCar
          ? `car_${b.carId}`
          : (bid.startsWith('wall_L') ? 'wall_L'
            : bid.startsWith('wall_R') ? 'wall_R'
            : bid.startsWith('pitwall') ? 'pitwall'
            : (bid || bKind));

        // Full car-local impact coordinates (+X left, +Y up, +Z forward) for asymmetric corners & dent spots
        worldToCarLocal(rbA, px, py, pz, locTmp);
        const localX = locTmp[0];

        const prev = carRecA.impactLog.get(otherGroup);
        const COOLDOWN = 0.22;
        if (vNorm >= 1.95 && (!prev || (simTime - prev.t) > COOLDOWN || vNorm > prev.vN * 1.22)) {
          // If a sharper peak arrives within cooldown, charge only the incremental kinetic energy
          const prevVn = (prev && (simTime - prev.t) <= COOLDOWN) ? prev.vN : 0;
          const incEnergy = 0.5 * mEff * Math.max(0, vNorm * vNorm - prevVn * prevVn);
          carRecA.impactLog.set(otherGroup, { t: simTime, vN: Math.max(prevVn, vNorm) });
          energy = incEnergy;
          const dmgRes = applyPartDamage(carRecA, a.part, a.corner, incEnergy, dmgScale, [px, py, pz], va, localX, locTmp, bKind);
          damageDelta = dmgRes.delta;
          detached = dmgRes.detached;
        }
        if (scraping && bKind !== 'terrain' && damageDelta < 0.005) {
          damageDelta += applyScrapeAbrasion(carRecA, a.part, a.corner, scrapeSpeed, stepDt, dmgScale, locTmp, bKind);
        }

        // Spawn pooled carbon debris shards on crisp structural impacts (not gentle scrapes)
        if (!scraping && vNorm > 6.5 && damageDelta > 0.04 && b.kind !== 'terrain') {
          const nShards = vNorm > 28 ? 6 : vNorm > 16 ? 3 : 2;
          for (let s = 0; s < nShards; s++) {
            spawnDebris({
              kind: 'carbon',
              part: a.part,
              pos: [px + nx * 0.25, py + 0.15, pz + nz * 0.25],
              vel: [va[0] * 0.55 + nx * 5, 3.5, va[2] * 0.55 + nz * 5],
              maxLife: 4.5 + rng() * 3.0,
            });
          }
        }
        // Speed-dependent horizontal inelastic restitution: modest elastic bump at low speed (<6 m/s),
        // true crumple absorption at high speed (strips artificial solver depenetration bounce-back)
        if (!b.isCar && !scraping && vNorm >= 0.8 && bKind !== 'terrain' && bKind !== 'sign') {
          const nhLen = Math.hypot(nx, nz);
          if (nhLen > 0.35) {
            const nhx = nx / nhLen, nhz = nz / nhLen;
            const vNow = rbA.linvel();
            const vOutN = vNow.x * nhx + vNow.z * nhz;
            const targetOut = inelasticRestitution(vNorm) * vNorm;
            if (vNorm < 6.0 && vOutN < targetOut) {
              const boost = targetOut - vOutN;
              const nvx = vNow.x + nhx * boost;
              const nvz = vNow.z + nhz * boost;
              const maxSpd = Math.max(carRecA.solverPreSpeedXZ || 0, Math.hypot(vNow.x, vNow.z));
              if (Math.hypot(nvx, nvz) <= maxSpd + 0.05) {
                rbA.setLinvel({ x: nvx, y: vNow.y, z: nvz }, true);
              }
            } else if (vNorm >= 6.0 && vOutN > targetOut) {
              const excess = vOutN - targetOut;
              rbA.setLinvel({ x: vNow.x - nhx * excess, y: vNow.y, z: vNow.z - nhz * excess }, true);
            }
          }
        }
      }

      // Breakable static props (foam boards, light signs, breakaway poles)
      if (!b.isCar && b.breakable && !brokenUids.has(b.uid) && physImpulse >= b.breakThreshold) {
        brokenUids.add(b.uid);
        pendingBreak.push({ meta: b, vel: va, pt: [px, py, pz] });
      }

      const evt = {
        impulse: physImpulse,
        speed,
        scrapeSpeed,
        point: [px, py, pz],
        normal: [nx, ny, nz],
        kind: bKind,
        partA: a.part,
        partB: b.isCar ? b.part : (b.id || bKind),
        energy,
        damageDelta,
        detached,
        scraping,
        carA: a.carId,
        carB: b.isCar ? b.carId : null,
      };
      stepPairs.set(pairKey, evt);
    });

    // Detach broken static props into flying dynamic debris AFTER draining events
    for (let i = 0; i < pendingBreak.length; i++) {
      const { meta, vel, pt } = pendingBreak[i];
      const e = meta.entry;
      removeStaticSolid(meta.uid);
      const half = e.half ? [e.half[0], e.half[1], e.half[2]] : [e.r || 0.25, (e.h || 1.2) * 0.35, e.r || 0.25];
      spawnDebris({
        kind: e.kind,
        part: e.id,
        pos: [e.pos[0], Math.max(e.pos[1], pt[1] + 0.2), e.pos[2]],
        vel: [vel[0] * 0.85, 4.5, vel[2] * 0.85],
        half,
        maxLife: 10.0,
      });
    }

    for (const evt of stepPairs.values()) contacts.push(evt);
  }

  // --- Step the Rapier WASM World
  const perfStats = {
    rapierActive: true,
    rapierMs: 0,
    staticColliders: 0,
    totalSolids: 0,
    dynamicBodies: 0,
    kinematicBodies: 0,
    sleepingAiBodies: 0,
    activeDebris: 0,
    ccdBodies: 0,
    belowGroundFixes: 0,
    aboveGroundFixes: 0,
  };

  // Post-step car-vs-car exact 2D SAT anti-overlap invariant.
  // Guarantees oriented-box penetration <= 5 mm on every tick (even at 250+ km/h or multi-car sandwiches)
  // while respecting track barriers so no car is ever shoved outside a wall.
  function isPinnedAgainstWall(x, z, pushX, pushZ, sHint) {
    if (!path) return false;
    const pr = path.project(x, z, sHint, aiProjTmp);
    const atP = path.at(pr.s, aiRoadTmp);
    const edge = path.edge(pr.s, aiEdgeTmp);
    const pushLat = pushX * atP.nx + pushZ * atP.nz;
    if (pushLat > 0.15 && pr.d + 1.15 >= (edge.wallL || 20)) return true;
    if (pushLat < -0.15 && -pr.d + 1.15 >= (edge.wallR || 20)) return true;
    return false;
  }

  function enforceCarSeparation() {
    activeDynCars.length = 0;
    if (playerRec && !playerRec.ghostActive) activeDynCars.push(playerRec);
    for (const rec of aiBodies.values()) {
      if (rec.enabled && rec.isDynamic) activeDynCars.push(rec);
    }
    const n = activeDynCars.length;
    if (n < 2) return;

    for (let iter = 0; iter < 3; iter++) {
      let anyMoved = false;
      for (let i = 0; i < n; i++) {
        const a = activeDynCars[i];
        const ta = a.rb.translation();
        const ya = bodyYaw(a.rb);
        for (let j = i + 1; j < n; j++) {
          const b = activeDynCars[j];
          const tb = b.rb.translation();
          const dx = tb.x - ta.x, dz = tb.z - ta.z;
          if (dx * dx + dz * dz > 38) continue;
          const yb = bodyYaw(b.rb);
          if (!satCarOverlap(ta.x, ta.z, ya, tb.x, tb.z, yb, satTmp)) continue;
          if (satTmp.depth <= 0.005) continue;

          anyMoved = true;
          const nx = satTmp.nx, nz = satTmp.nz;
          const corr = satTmp.depth + 0.003;

          // Respect track walls when splitting separation so a squeezed car is never pushed through a barrier
          const sA = a.lastS || 0, sB = b.lastS || 0;
          const pinA = isPinnedAgainstWall(ta.x, ta.z, -nx, -nz, sA);
          const pinB = isPinnedAgainstWall(tb.x, tb.z, nx, nz, sB);
          let wA = 0.5, wB = 0.5;
          if (pinA && !pinB) { wA = 0.04; wB = 0.96; }
          else if (pinB && !pinA) { wA = 0.96; wB = 0.04; }

          aiVec.x = ta.x - nx * corr * wA; aiVec.y = ta.y; aiVec.z = ta.z - nz * corr * wA;
          a.rb.setTranslation(aiVec, true);
          ta.x = aiVec.x; ta.z = aiVec.z;

          aiVec.x = tb.x + nx * corr * wB; aiVec.y = tb.y; aiVec.z = tb.z + nz * corr * wB;
          b.rb.setTranslation(aiVec, true);
          tb.x = aiVec.x; tb.z = aiVec.z;

          if (!a.isPlayer) a.contactT = Math.max(a.contactT, 0.16);
          if (!b.isPlayer) b.contactT = Math.max(b.contactT, 0.16);
          a.stepHadContact = true;
          b.stepHadContact = true;
          a.stepMaxPartnerSpd = Math.max(a.stepMaxPartnerSpd, b.solverPreSpeedXZ || 0);
          b.stepMaxPartnerSpd = Math.max(b.stepMaxPartnerSpd, a.solverPreSpeedXZ || 0);

          // Resolve any remaining closing velocity along the separating normal with speed-dependent inelastic restitution
          const va = a.rb.linvel();
          const vb = b.rb.linvel();
          const vn = (vb.x - va.x) * nx + (vb.z - va.z) * nz;
          if (vn < 0) {
            const mA = a.mass || 785;
            const mB = b.mass || 805;
            const eSep = inelasticRestitution(-vn);
            const jImp = -(1 + eSep) * vn / (1 / mA + 1 / mB);
            aiVec.x = va.x - (jImp / mA) * nx; aiVec.y = va.y; aiVec.z = va.z - (jImp / mA) * nz;
            a.rb.setLinvel(aiVec, true);
            aiVec.x = vb.x + (jImp / mB) * nx; aiVec.y = vb.y; aiVec.z = vb.z + (jImp / mB) * nz;
            b.rb.setLinvel(aiVec, true);

            const closing = -vn;
            if (!a.isPlayer && closing > 1.8) {
              a.recoilT = Math.max(a.recoilT, clamp(0.40 + jImp / 14000, 0.40, 1.35));
            }
            if (!b.isPlayer && closing > 1.8) {
              b.recoilT = Math.max(b.recoilT, clamp(0.40 + jImp / 14000, 0.40, 1.35));
            }
            if (a.isPlayer && closing > 1.8) {
              a.crashTimer = Math.max(a.crashTimer, clamp(0.18 + jImp / 18000, 0.18, 0.85));
            }

            // Emit consistent contact & damage if Rapier missed reporting this pair on this tick
            const pk = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
            if (!contactCarPairs.has(pk) && jImp > 220) {
              contactCarPairs.add(pk);
              const px = 0.5 * (ta.x + tb.x), py = ta.y + 0.45, pz = 0.5 * (ta.z + tb.z);
              const energy = 0.5 * 395 * closing * closing;
              let damageDelta = 0, detached = null;
              if (a.isPlayer) {
                worldToCarLocal(a.rb, px, py, pz, locTmp);
                const fwdA = Math.sin(ya) * nx + Math.cos(ya) * nz;
                const hitPart = fwdA > 0.5 ? 'front_wing' : fwdA < -0.5 ? 'rear_wing' : 'sidepods';
                const dmgRes = applyPartDamage(a, hitPart, -1, energy, 0.72, [px, py, pz], [va.x, va.y, va.z], locTmp[0], locTmp, 'car');
                damageDelta = dmgRes.delta;
                detached = dmgRes.detached;
              } else if (closing > 2.2) {
                worldToCarLocal(a.rb, px, py, pz, locTmpB);
                applyAiVisualDamage(a, locTmpB, energy, 'car');
              }
              if (!b.isPlayer && closing > 2.2) {
                worldToCarLocal(b.rb, px, py, pz, locTmpB);
                applyAiVisualDamage(b, locTmpB, energy, 'car');
              }
              contacts.push({
                impulse: jImp,
                speed: closing,
                scrapeSpeed: 0,
                point: [px, py, pz],
                normal: [-nx, 0, -nz],
                kind: 'car',
                partA: 'chassis',
                partB: 'chassis',
                energy,
                damageDelta,
                detached,
                scraping: false,
                carA: a.id,
                carB: b.id,
              });
            }
          }
        }
      }
      if (!anyMoved) break;
    }
  }

  const clampQuatArr = [0, 0, 0, 1];
  const clampQuatObj = { x: 0, y: 0, z: 0, w: 1 };

  function snapshotSolverPreState() {
    const snap = (rec) => {
      const t = rec.rb.translation();
      const v = rec.rb.linvel();
      const av = rec.rb.angvel();
      rec.prePosX = t.x;
      rec.prePosZ = t.z;
      rec.solverPreVel[0] = v.x;
      rec.solverPreVel[1] = v.y;
      rec.solverPreVel[2] = v.z;
      rec.solverPreSpeedXZ = Math.hypot(v.x, v.z);
      rec.solverPreWy = av.y;
      rec.stepMaxPartnerSpd = 0;
      rec.stepHadContact = false;
      rec.stepTouched = false;
    };
    if (playerRec) snap(playerRec);
    for (const rec of aiBodies.values()) {
      if (rec.enabled && rec.isDynamic) snap(rec);
    }
  }

  // [physics_engineer] Speed-and-proximity CCD gating: enable Rapier TOI sweeps ONLY for dynamic bodies
  // whose per-step travel toward a nearby solid exceeds a safe fraction of the thinnest collider (0.12 m wall
  // -> 0.045 m/step; 0.36 m prop -> 0.045 m/step; 1.90 m car -> 0.08 m/step relative closing travel).
  // Eliminates flat-radius CCD CPU multiplication in high-speed cruising packs while guaranteeing zero tunneling.
  function updateDynamicCcd(stepDt) {
    activeDynCars.length = 0;
    if (playerRec) activeDynCars.push(playerRec);
    for (const rec of aiBodies.values()) {
      if (rec.enabled && rec.isDynamic) activeDynCars.push(rec);
    }
    const nDyn = activeDynCars.length;
    let ccdCount = 0;

    for (let i = 0; i < nDyn; i++) {
      const a = activeDynCars[i];
      const spd = a.solverPreSpeedXZ || 0;
      const travel = spd * stepDt;
      let want = false;

      if (travel > 0.045) {
        const vx = a.solverPreVel[0], vz = a.solverPreVel[2];
        const px = a.prePosX, pz = a.prePosZ;

        // 1. Active crash / recoil: keep CCD armed while sliding fast after an impact
        if ((a.crashTimer || 0) > 0 || (a.recoilT || 0) > 0) {
          want = true;
        }

        // 2. Track barriers, pit wall, or off-track run-off (thinnest wall = 0.12 m)
        if (!want) {
          if (!path) {
            want = true;
          } else {
            const pr = path.project(px, pz, a.lastS || 0, aiProjTmp);
            a.lastS = pr.s;
            const pt = path.at(pr.s, aiRoadTmp);
            const edge = path.edge(pr.s, aiEdgeTmp);
            const clearL = (edge.wallL || 20) - pr.d;
            const clearR = (edge.wallR || 20) + pr.d;
            const vLat = vx * pt.nx + vz * pt.nz;
            const k = pt.k || 0;
            // Include centripetal inward approach toward curving outer barrier
            const vToL = Math.max(0, vLat) + (k < 0 ? -k * spd * spd * stepDt : 0);
            const vToR = Math.max(0, -vLat) + (k > 0 ? k * spd * spd * stepDt : 0);
            const trL = vToL * stepDt;
            const trR = vToR * stepDt;
            if ((trL > 0.045 && clearL < 3.0 + trL * 3.0) || (clearL < 1.4 && travel > 0.12)) {
              want = true;
            } else if ((trR > 0.045 && clearR < 3.0 + trR * 3.0) || (clearR < 1.4 && travel > 0.12)) {
              want = true;
            } else if (edge.pitWallD != null) {
              const clearPit = Math.abs(pr.d - edge.pitWallD);
              const dirPit = pr.d < edge.pitWallD ? 1 : -1;
              const trPit = Math.max(0, vLat * dirPit) * stepDt;
              if ((trPit > 0.045 && clearPit < 3.0 + trPit * 3.0) || (clearPit < 1.4 && travel > 0.12)) {
                want = true;
              }
            }
            if (!want && Math.abs(pr.d) > (edge.halfW || 6) + 0.6 && travel > 0.06) {
              want = true;
            }
          }
        }

        // 3. Active static props & sausage kerbs within swept closing reach
        if (!want && activePropSolids.size > 0) {
          for (const p of activePropSolids.values()) {
            const dx = p.x - px, dz = p.z - pz;
            const reach = p.r + 3.0 + travel * 2.0;
            const d2 = dx * dx + dz * dz;
            if (d2 < reach * reach) {
              const invD = 1 / Math.max(0.1, Math.sqrt(d2));
              const vClose = (vx * dx + vz * dz) * invD;
              if (vClose * stepDt > 0.045) {
                want = true;
                break;
              }
            }
          }
        }

        // 4. Nearby dynamic cars with high relative closing velocity (>= 0.08 m/step toward each other)
        if (!want && nDyn > 1) {
          for (let j = 0; j < nDyn; j++) {
            if (j === i) continue;
            const b = activeDynCars[j];
            const dx = b.prePosX - px, dz = b.prePosZ - pz;
            const d2 = dx * dx + dz * dz;
            if (d2 > 144) continue;
            const distAB = Math.sqrt(d2);
            const vClose = ((vx - b.solverPreVel[0]) * dx + (vz - b.solverPreVel[2]) * dz) / Math.max(0.1, distAB);
            const relTr = vClose * stepDt;
            if (relTr > 0.08 && distAB < 6.2 + relTr * 3.0) {
              want = true;
              break;
            }
          }
        }
      }

      if (want !== a.ccdOn) {
        a.ccdOn = want;
        a.rb.enableCcd(want);
      }
      if (want) ccdCount++;
    }
    perfStats.ccdBodies = ccdCount;
  }

  // Grounded reality guard run immediately after Rapier contact solve + car separation.
  // Enforces Rules 1, 3, 4, 5 on player & dynamic AI bodies so no crash ever launches,
  // adds kinetic energy, fires a car out of an overlap, flips, barrel-rolls, or overspins.
  function enforceGroundedOnBody(rec, stepDt) {
    const rb = rec.rb;
    const t = rb.translation();
    const r = rb.rotation();
    const v = rb.linvel();
    const av = rb.angvel();

    let px = Number.isFinite(t.x) ? t.x : 0;
    let py = Number.isFinite(t.y) ? t.y : 0;
    let pz = Number.isFinite(t.z) ? t.z : 0;
    let vx = Number.isFinite(v.x) ? v.x : 0;
    let vy = Number.isFinite(v.y) ? v.y : 0;
    let vz = Number.isFinite(v.z) ? v.z : 0;
    let axv = Number.isFinite(av.x) ? av.x : 0;
    let ayv = Number.isFinite(av.y) ? av.y : 0;
    let azv = Number.isFinite(av.z) ? av.z : 0;

    let posChanged = false, velChanged = false, rotChanged = false, avChanged = false;

    const dvXZ = Math.hypot(vx - rec.solverPreVel[0], vz - rec.solverPreVel[2]);
    const dvY = Math.abs(vy - rec.solverPreVel[1]);
    const dWy = Math.abs(ayv - rec.solverPreWy);
    const hadContact = rec.stepHadContact || dvXZ > 0.35 || dvY > 0.35 || dWy > 0.25;
    rec.stepTouched = hadContact;

    // Rule 1 & Rule 5: Impacts are strictly dissipative — never add horizontal speed or fire out of overlap.
    const spdXZ = Math.hypot(vx, vz);
    if (hadContact) {
      const preSpd = rec.solverPreSpeedXZ || 0;
      const partnerSpd = rec.stepMaxPartnerSpd || 0;
      const vCap = Math.max(preSpd, partnerSpd) + 0.02;
      if (spdXZ > vCap && spdXZ > 1e-4) {
        const s = vCap / spdXZ;
        vx *= s; vz *= s;
        velChanged = true;
      }
    }

    // Road reference at the car's post-step world position
    let roadY = py, roadPitch = 0, roadRoll = 0, vyRoad = 0;
    const eul = quatToEulerYXZ(r.x, r.y, r.z, r.w, eulTmp);
    if (path) {
      const pr = path.project(px, pz, rec.lastS || 0, aiProjTmp);
      rec.lastS = pr.s;
      const pt = path.at(pr.s, aiRoadTmp);
      roadY = pt.y;
      const relH = wrapAngle(eul.yaw - pt.h);
      const locSlope = (pt.slope || 0) / clamp(1 - pr.d * (pt.k || 0), 0.35, 2.5);
      roadPitch = -Math.atan(locSlope) * Math.cos(relH);
      roadRoll = Math.atan(locSlope) * Math.sin(relH);
      vyRoad = (vx * pt.tx + vz * pt.tz) * locSlope;
    }

    // Rule 3 (Height): Cap single-contact vertical launch velocity and keep CoM height strictly <= 0.35 m above rest.
    const preSpdRef = Math.max(rec.solverPreSpeedXZ || 0, rec.stepMaxPartnerSpd || 0);
    const below250 = preSpdRef < 69.5;
    const maxVyUp = below250 ? 1.6 : 2.0; // v^2/(2g) <= 0.13..0.20 m ballistic hop
    if (vy > vyRoad + maxVyUp) {
      vy = vyRoad + maxVyUp;
      velChanged = true;
    } else if (vy < vyRoad - 8.0) {
      vy = vyRoad - 8.0;
      velChanged = true;
    }

    const dzY = py - roadY;
    const maxLift = below250 ? 0.28 : 0.33; // Strictly < 0.35 m above rest at all speeds
    if (dzY > maxLift) {
      py = roadY + maxLift;
      posChanged = true;
      perfStats.aboveGroundFixes++;
      if (vy > vyRoad) { vy = vyRoad - 0.3; velChanged = true; }
    } else if (dzY < -0.015 || !Number.isFinite(py)) {
      py = roadY;
      posChanged = true;
      perfStats.belowGroundFixes++;
      if (vy < vyRoad) { vy = vyRoad; velChanged = true; }
    }

    // Rule 3 (Attitude): Bound pitch/roll rates gained in a contact, damp hard when any wheel lifts,
    // and enforce <= 18 deg (< 20 deg) pitch & roll ceiling (no flip, no barrel roll).
    const sy = Math.sin(eul.yaw), cy = Math.cos(eul.yaw);
    let wxLoc = axv * cy - azv * sy; // local pitch rate (around +X left)
    let wzLoc = axv * sy + azv * cy; // local roll rate (around +Z forward)
    const wheelOff = dzY > 0.04 || Math.abs(eul.roll - roadRoll) > 0.06 || Math.abs(eul.pitch - roadPitch) > 0.06;

    const maxTiltRate = 2.0;
    if (Math.abs(wxLoc) > maxTiltRate) { wxLoc = clamp(wxLoc, -maxTiltRate, maxTiltRate); avChanged = true; }
    if (Math.abs(wzLoc) > maxTiltRate) { wzLoc = clamp(wzLoc, -maxTiltRate, maxTiltRate); avChanged = true; }
    if (wheelOff) {
      const damp = Math.exp(-stepDt * 12.0);
      wxLoc = wxLoc * damp + clamp((roadPitch - eul.pitch) * 6.0, -1.8, 1.8) * (1 - damp);
      wzLoc = wzLoc * damp + clamp((roadRoll - eul.roll) * 6.0, -1.8, 1.8) * (1 - damp);
      avChanged = true;
    }

    let pClamped = clamp(eul.pitch, roadPitch - MAX_REL_TILT, roadPitch + MAX_REL_TILT);
    let rClamped = clamp(eul.roll, roadRoll - MAX_REL_TILT, roadRoll + MAX_REL_TILT);
    pClamped = clamp(pClamped, -MAX_ABS_TILT, MAX_ABS_TILT);
    rClamped = clamp(rClamped, -MAX_ABS_TILT, MAX_ABS_TILT);
    if (Math.abs(pClamped - eul.pitch) > 1e-4 || Math.abs(rClamped - eul.roll) > 1e-4) {
      if (Math.abs(pClamped - eul.pitch) > 1e-4 && (pClamped - eul.pitch) * wxLoc < 0) wxLoc = 0;
      if (Math.abs(rClamped - eul.roll) > 1e-4 && (rClamped - eul.roll) * wzLoc < 0) wzLoc = 0;
      eulerYXZToQuat(pClamped, eul.yaw, rClamped, clampQuatArr);
      clampQuatObj.x = clampQuatArr[0]; clampQuatObj.y = clampQuatArr[1];
      clampQuatObj.z = clampQuatArr[2]; clampQuatObj.w = clampQuatArr[3];
      rotChanged = true;
      avChanged = true;
    }

    // Rule 4 (Yaw rate): Cap yaw rate strictly inside 4.0 rad/s and let tyres scrub crash spins off.
    if (Math.abs(ayv) > MAX_YAW_RATE) {
      ayv = clamp(ayv, -MAX_YAW_RATE, MAX_YAW_RATE);
      avChanged = true;
    }
    if ((hadContact || (rec.crashTimer || 0) > 0) && Math.abs(ayv) > 0.15) {
      ayv *= Math.exp(-stepDt * 3.0);
      avChanged = true;
    }

    if (posChanged) {
      aiVec.x = px; aiVec.y = py; aiVec.z = pz;
      rb.setTranslation(aiVec, true);
    }
    if (velChanged) {
      aiVec.x = vx; aiVec.y = vy; aiVec.z = vz;
      rb.setLinvel(aiVec, true);
    }
    if (rotChanged) {
      rb.setRotation(clampQuatObj, true);
    }
    if (avChanged) {
      aiVec.x = wxLoc * cy + wzLoc * sy;
      aiVec.y = ayv;
      aiVec.z = -wxLoc * sy + wzLoc * cy;
      rb.setAngvel(aiVec, true);
    }
  }

  function enforceGroundedReality(stepDt) {
    if (playerRec) enforceGroundedOnBody(playerRec, stepDt);
    for (const rec of aiBodies.values()) {
      if (rec.enabled && rec.isDynamic) enforceGroundedOnBody(rec, stepDt);
    }
  }

  function step(stepDt = dt) {
    world.timestep = stepDt;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    if (playerRec) {
      const pt = playerRec.rb.translation();
      syncSpatialWindow(pt.x, pt.z, false);
      // In single-car trial mode (no syncAiBeforeStep), tick down post-reset ghost timer cleanly
      if (aiBodies.size === 0 && playerRec.ghostActive) {
        updatePlayerResetGhost(null, null, stepDt);
      }
    } else if (spatialDirty) {
      syncSpatialWindow(0, 0, true);
    }
    snapshotSolverPreState();
    updateDynamicCcd(stepDt);
    world.step(eventQueue);
    processContacts(stepDt);
    enforceCarSeparation();
    enforceGroundedReality(stepDt);
    stepDebrisPool(stepDt);
    const t1 = typeof performance !== 'undefined' ? performance.now() : 0;

    perfStats.rapierMs = t1 - t0;
    perfStats.staticColliders = staticByUid.size;
    perfStats.totalSolids = spatialByUid.size + permanentUids.size;
    let dyn = 1 + activeDebrisList.length, kin = 0, sleepAi = 0;
    for (const ai of aiBodies.values()) {
      if (!ai.enabled) sleepAi++;
      else if (ai.isDynamic) dyn++;
      else kin++;
    }
    perfStats.dynamicBodies = dyn;
    perfStats.kinematicBodies = kin;
    perfStats.sleepingAiBodies = sleepAi;
    perfStats.activeDebris = activeDebrisList.length;
    return contacts;
  }

  function dispose() {
    if (unsubSolids) { unsubSolids(); unsubSolids = null; }
    colMeta.clear();
    staticByUid.clear();
    activePropSolids.clear();
    spatialCells.clear();
    spatialByUid.clear();
    permanentUids.clear();
    carBodies.clear();
    aiBodies.clear();
    playerRec = null;
    activeDebrisList.length = 0;
    eventQueue.free();
    world.free();
  }

  return {
    RAPIER,
    world,
    createPlayerBody,
    createAiBody,
    resetCarParts,
    syncAiBeforeStep,
    readAiAfterStep,
    startPlayerResetGhost,
    onPlayerReset,
    syncSpatialWindow,
    spawnDebris,
    clearDebris,
    step,
    dispose,
    contacts,
    breakaways,
    debris: activeDebrisList,
    stats: perfStats,
    staticCount: () => staticByUid.size,
    totalSolidCount: () => spatialByUid.size + permanentUids.size,
    getCarBody: (id) => carBodies.get(id),
  };
}
