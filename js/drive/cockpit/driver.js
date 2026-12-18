// Drive cockpit: F1 driver runtime controller with car-local BVH limb collision avoidance.
//
// Asset split:
//   - assets/models/parts/driver_body.glb  (untouched generated rigged body + five-finger gloved hands, 69 bones)
//   - assets/models/parts/driver.glb       (gear-only safety equipment: Helmet, HANS_Device, Harness_6Pt, belt tags)
//   - assets/models/parts/driver_lod1.glb  (Helmet + HANS only for AI cars)
//
// Everything runs purely in driver.group / car chassis local space (+X left, +Y up, +Z forward) with zero reliance on
// matrixWorld or getWorldPosition during update(), and zero per-frame heap allocations. Solid interior meshes
// (car body, cockpit shell, halo, tub liner, headrest, steering column, switch boxes, pedals) and the rotating
// steering wheel are indexed once at load into flat typed-array AABB-BVHs. Each frame, limb capsules choose
// collision-free elbow/knee poles, apply iterative BVH push-out where needed, and re-solve hands onto the grips.
//
// Interface:
//   export function preloadDriverAssets() -> Promise<void>
//   export async function buildDriver({ mats, labels, quality, team, driver, car, steer, wheel }) ->
//     { group, helmet, setView(name), setLivery(opts), update(dt, s), event(e), tris, dispose() }
//   export async function createDriverLOD1({ mats, team, driver, quality, includeBody }) ->
//     { group, setLivery(opts), tris, dispose() }

import { retryImport } from '../../retry-import.js';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { loadGLB, DRIVER_BODY_URL } from '../perf/loaders.js';
import {
  reshapeRigGloves,
  fitGrippingGloves,
  reshapeExtGloves,
  getGloveMaterial,
  resolveTeamGlovePalette,
  paintGloveLogoTexture,
} from './glove.js';

const BODY_URL = DRIVER_BODY_URL;
const GEAR_URL = new URL('../../../assets/models/parts/driver.glb', import.meta.url).href;
const LOD1_URL = new URL('../../../assets/models/parts/driver_lod1.glb', import.meta.url).href;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const DEG = Math.PI / 180;

const WHEEL_TILT = 0.22;
const DEFAULT_STEER_POS = new THREE.Vector3(0, 0.602, 0.632);
const DEFAULT_GRIP_L = new THREE.Vector3(0.1412, -0.0080, -0.0015);
const DEFAULT_GRIP_R = new THREE.Vector3(-0.1412, -0.0080, -0.0015);
// Wheel-local knuckle targets offset outward from Grip_L/Grip_R so both palms and
// curled fingers seat firmly on Wheel_Static_Body_3 rubber handles while keeping every
// skinned glove vertex and capsule clear of buttons, shrouds, thumbwheels, paddles, and bridge.
export const GRIP_KNUCKLE_OFFSET = {
  Left: { x: 0.026, y: -0.002, z: 0.0195 },
  Right: { x: -0.0255, y: -0.002, z: 0.0185 },
};
const DEFAULT_PEDAL_BRAKE = new THREE.Vector3(0.044, 0.440, 1.068);
const DEFAULT_PEDAL_THROTTLE = new THREE.Vector3(-0.045, 0.440, 1.072);
const HELMET_POS = new THREE.Vector3(0.0, 0.700, 0.120);

const BODY_SCALE = 0.92;
// Reclined low F1 seating: glutes sit strictly above Cockpit_Shell floor (y >= 0.165 > 0.140) and seat pan (0.159),
// shoulders pass cleanly underneath the headrest surround (y < 0.576), torso stays ahead of z = -0.045,
// and outward-splayed F1 knees stay low (top <= 0.43 m) well beneath Tub_DashCowl, paddles, and eye sightline.
const HIPS_SEATED = new THREE.Vector3(0.0, 0.280, 0.340);

// Compact offline-baked collision-free pose table (141 steering entries -140.4°..+140.4° x 10 arm/spine bones
// + 9 brake leg entries x 3 bones + 9 throttle leg entries x 3 bones, quantized as signed Int16 quaternions).
// Regenerated & verified by `node tools/driver-collision.mjs --bake`. Decoded once at load; zero main-thread BVH work.
/* BEGIN BAKED_POSE_TABLE */
export const BAKED_POSE_TABLE_META = { armBins: 141, armMaxRad: 2.45, legBins: 9 };
export const BAKED_POSE_TABLE_B64 =
  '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' +
  'Wfm7fqxaGeqh8XZW';
/* END BAKED_POSE_TABLE */

let _decodedPoseTable = null;
function getDecodedPoseTable() {
  if (_decodedPoseTable) return _decodedPoseTable;
  if (!BAKED_POSE_TABLE_B64) return null;
  let bytes;
  if (typeof atob === 'function') {
    const bin = atob(BAKED_POSE_TABLE_B64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(BAKED_POSE_TABLE_B64, 'base64');
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } else {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const armBins = BAKED_POSE_TABLE_META.armBins;
  const legBins = BAKED_POSE_TABLE_META.legBins;
  const armCount = armBins * 10 * 4;
  const legCount = legBins * 3 * 4;
  const expectedBytes = (armCount + legCount * 2) * 2;
  if (bytes.byteLength !== expectedBytes) return null;
  const inv = 1 / 32767;
  const arm = new Float32Array(armCount);
  const legL = new Float32Array(legCount);
  const legR = new Float32Array(legCount);
  let off = 0;
  for (let i = 0; i < armCount; i++, off += 2) arm[i] = view.getInt16(off, true) * inv;
  for (let i = 0; i < legCount; i++, off += 2) legL[i] = view.getInt16(off, true) * inv;
  for (let i = 0; i < legCount; i++, off += 2) legR[i] = view.getInt16(off, true) * inv;
  for (const arr of [arm, legL, legR]) {
    for (let i = 0; i < arr.length; i += 4) {
      const len = Math.hypot(arr[i], arr[i + 1], arr[i + 2], arr[i + 3]);
      if (len > 1e-6) {
        const s = 1 / len;
        arr[i] *= s; arr[i + 1] *= s; arr[i + 2] *= s; arr[i + 3] *= s;
      }
    }
  }
  _decodedPoseTable = { arm, legL, legR, armBins, legBins, armMaxRad: BAKED_POSE_TABLE_META.armMaxRad };
  return _decodedPoseTable;
}

// Triangle bit-flags stored per BVH triangle so specific body parts can filter intentional contact regions.
export const TRI_FLAG_SOLID = 1;
export const TRI_FLAG_GRIP_L = 2;       // Left suede steering-wheel grip core (held by LeftHand)
export const TRI_FLAG_GRIP_R = 4;       // Right suede steering-wheel grip core (held by RightHand)
export const TRI_FLAG_PEDAL = 8;        // Brake/throttle pedal blades
export const TRI_FLAG_SEAT = 16;        // Molded seat shell surface directly supporting hips/back
export const TRI_FLAG_SHELL_FRONT = 32; // Front bulkhead of Cockpit_Shell (if sealed across pedal tunnel)

// Canonical limb bone capsules (16 parts matching upper arm, elbow, forearm, hand, thigh, knee, shin, boot L/R).
export const DRIVER_CAPSULE_SPECS = [
  { name: 'LeftUpperArm',  side: 'Left',  boneA: 'LeftArm',      boneB: 'LeftForeArm',     t0: 0.22, t1: 0.94, radius: 0.050, ignoreFlags: TRI_FLAG_SEAT },
  { name: 'RightUpperArm', side: 'Right', boneA: 'RightArm',     boneB: 'RightForeArm',    t0: 0.22, t1: 0.94, radius: 0.050, ignoreFlags: TRI_FLAG_SEAT },
  { name: 'LeftElbow',     side: 'Left',  boneA: 'LeftForeArm',  boneB: 'LeftForeArm',     t0: 0.00, t1: 0.00, radius: 0.048, ignoreFlags: TRI_FLAG_SEAT },
  { name: 'RightElbow',    side: 'Right', boneA: 'RightForeArm', boneB: 'RightForeArm',    t0: 0.00, t1: 0.00, radius: 0.048, ignoreFlags: TRI_FLAG_SEAT },
  { name: 'LeftForeArm',   side: 'Left',  boneA: 'LeftForeArm',  boneB: 'LeftHand',        t0: 0.08, t1: 0.90, radius: 0.044, ignoreFlags: 0 },
  { name: 'RightForeArm',  side: 'Right', boneA: 'RightForeArm', boneB: 'RightHand',       t0: 0.08, t1: 0.90, radius: 0.044, ignoreFlags: 0 },
  { name: 'LeftHand',      side: 'Left',  boneA: 'LeftHand',     boneB: 'LeftHandMiddle1', t0: 0.12, t1: 0.88, radius: 0.028, ignoreFlags: TRI_FLAG_GRIP_L },
  { name: 'RightHand',     side: 'Right', boneA: 'RightHand',    boneB: 'RightHandMiddle1',t0: 0.12, t1: 0.88, radius: 0.028, ignoreFlags: TRI_FLAG_GRIP_R },
  { name: 'LeftThigh',     side: 'Left',  boneA: 'LeftUpLeg',    boneB: 'LeftLeg',         t0: 0.24, t1: 0.92, radius: 0.064, ignoreFlags: TRI_FLAG_SEAT },
  { name: 'RightThigh',    side: 'Right', boneA: 'RightUpLeg',   boneB: 'RightLeg',        t0: 0.24, t1: 0.92, radius: 0.064, ignoreFlags: TRI_FLAG_SEAT },
  { name: 'LeftKnee',      side: 'Left',  boneA: 'LeftLeg',      boneB: 'LeftLeg',         t0: 0.00, t1: 0.00, radius: 0.054, ignoreFlags: 0 },
  { name: 'RightKnee',     side: 'Right', boneA: 'RightLeg',     boneB: 'RightLeg',        t0: 0.00, t1: 0.00, radius: 0.054, ignoreFlags: 0 },
  { name: 'LeftShin',      side: 'Left',  boneA: 'LeftLeg',      boneB: 'LeftFoot',        t0: 0.10, t1: 0.90, radius: 0.048, ignoreFlags: 0 },
  { name: 'RightShin',     side: 'Right', boneA: 'RightLeg',     boneB: 'RightFoot',       t0: 0.10, t1: 0.90, radius: 0.048, ignoreFlags: 0 },
  { name: 'LeftBoot',      side: 'Left',  boneA: 'LeftFoot',     boneB: 'LeftToeBase',     t0: 0.06, t1: 0.90, radius: 0.032, ignoreFlags: 0 },
  { name: 'RightBoot',     side: 'Right', boneA: 'RightFoot',    boneB: 'RightToeBase',    t0: 0.06, t1: 0.90, radius: 0.032, ignoreFlags: 0 },
];

// Shared GLB template store (loaded once per page via shared meshopt/KTX2 loader).
let _bodyPromise = null;
let _gearPromise = null;
let _lod1Promise = null;
let _liveryModPromise = null;
let _helmetModPromise = null;
let _cachedStaticBodyGeo = null;
let _cachedStaticBodyMat = null;

function loadBodyTemplate() {
  if (!_bodyPromise) _bodyPromise = loadGLB(BODY_URL).catch((err) => { _bodyPromise = null; throw err; });
  return _bodyPromise;
}
function loadGearTemplate() {
  if (!_gearPromise) _gearPromise = loadGLB(GEAR_URL).catch((err) => { _gearPromise = null; throw err; });
  return _gearPromise;
}
function loadLOD1Template() {
  if (!_lod1Promise) _lod1Promise = loadGLB(LOD1_URL).catch((err) => { _lod1Promise = null; throw err; });
  return _lod1Promise;
}
function getLiveryModule() {
  if (!_liveryModPromise) {
    _liveryModPromise = retryImport('../look/livery.js', import.meta.url).catch(() => null);
  }
  return _liveryModPromise;
}
function getHelmetModule() {
  if (!_helmetModPromise) {
    _helmetModPromise = retryImport('../../helmet.js', import.meta.url).catch(() => null);
  }
  return _helmetModPromise;
}

export function preloadDriverAssets() {
  return Promise.all([loadBodyTemplate(), loadGearTemplate(), loadLOD1Template()]).then(() => undefined);
}

function countTriangles(root) {
  let tris = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const g = o.geometry;
    if (g.index) tris += g.index.count / 3;
    else if (g.attributes.position) tris += g.attributes.position.count / 3;
  });
  return Math.round(tris);
}

// ---------------------------------------------------------------------------
// Pure-local transform chain helpers (never touch matrixWorld or getWorldPosition!)
// ---------------------------------------------------------------------------
const _chainBuf = [];
const _tmpLocalP = new THREE.Vector3();
const _tmpLocalS = new THREE.Vector3();
const _tmpParentP = new THREE.Vector3();
const _tmpParentQ = new THREE.Quaternion();
const _tmpMatStep = new THREE.Matrix4();

function getLocalTransformIn(node, ancestor, outPos, outQuat) {
  _chainBuf.length = 0;
  for (let cur = node; cur && cur !== ancestor; cur = cur.parent) _chainBuf.push(cur);
  outPos.set(0, 0, 0);
  outQuat.identity();
  _tmpLocalS.set(1, 1, 1);
  for (let i = _chainBuf.length - 1; i >= 0; i--) {
    const n = _chainBuf[i];
    _tmpLocalP.copy(n.position).multiply(_tmpLocalS).applyQuaternion(outQuat);
    outPos.add(_tmpLocalP);
    outQuat.multiply(n.quaternion);
    _tmpLocalS.multiply(n.scale);
  }
}

function getLocalMatrixIn(node, ancestor, outMat) {
  _chainBuf.length = 0;
  for (let cur = node; cur && cur !== ancestor; cur = cur.parent) _chainBuf.push(cur);
  outMat.identity();
  for (let i = _chainBuf.length - 1; i >= 0; i--) {
    const n = _chainBuf[i];
    _tmpMatStep.compose(n.position, n.quaternion, n.scale);
    outMat.multiply(_tmpMatStep);
  }
  return outMat;
}

function setQuatIn(node, ancestor, targetQuat) {
  getLocalTransformIn(node.parent, ancestor, _tmpParentP, _tmpParentQ);
  node.quaternion.copy(_tmpParentQ).invert().multiply(targetQuat).normalize();
}

// ---------------------------------------------------------------------------
// Flat typed-array car-local AABB-BVH & exact segment-triangle capsule query
// (built once at load; zero heap allocations during per-frame queries)
// ---------------------------------------------------------------------------
const _SKIP_STATIC_MESH_RE = /MirrorGlass|Screen_Glass|Decal|Lens|LED|Light_Rain|RainLight|Shadow|Skid|Flare|^Wheel_|^Spin_|^BrakeDisc_|^Flap/i;
const _SKIP_WHEEL_MESH_RE = /Wheel_ExteriorProxy|MirrorGlass|Screen_Glass|Decal|Lens|Shadow|Skid|Flare/i;

function isNodeVisibleTo(node, ancestor) {
  for (let cur = node; cur && cur !== ancestor; cur = cur.parent) {
    if (!cur.visible) return false;
    if (cur.userData && (cur.userData.noCollide || cur.userData.driverBody)) return false;
    if (
      cur.name === 'drive-driver' ||
      cur.name === 'driver-body-untouched' ||
      cur.name === 'driver-gear' ||
      cur.name === 'driver-helmet-pivot' ||
      cur.name === 'Tub_ExteriorProxy' ||
      cur.name === 'Wheel_ExteriorProxy'
    ) {
      return false;
    }
  }
  return true;
}

function isDescendantOf(node, maybeAncestor) {
  if (!maybeAncestor) return false;
  for (let cur = node; cur; cur = cur.parent) {
    if (cur === maybeAncestor) return true;
  }
  return false;
}

/**
 * Builds a flat typed-array AABB-BVH in the pure local coordinate frame of `spaceRoot`.
 * Never accesses `matrixWorld`.
 */
export function buildSolidCollider(spaceRoot, opts = {}) {
  const {
    excludeRoots = [],
    bounds = null,         // optional { minX, maxX, minY, maxY, minZ, maxZ }
    isWheelSpace = false,
    detectShellFront = true,
  } = opts;

  const verts = [];        // 9 floats per tri: ax,ay,az, bx,by,bz, cx,cy,cz
  const normals = [];      // 3 floats per tri: nx,ny,nz
  const triFlags = [];     // 1 uint8 per tri
  const triMeshIds = [];   // 1 uint16 per tri
  const meshNames = [];

  const mLocal = new THREE.Matrix4();
  const mRootScale = new THREE.Matrix4();
  const hasRootScale = !!(
    spaceRoot &&
    spaceRoot.scale &&
    (Math.abs(spaceRoot.scale.x - 1) > 1e-6 ||
      Math.abs(spaceRoot.scale.y - 1) > 1e-6 ||
      Math.abs(spaceRoot.scale.z - 1) > 1e-6)
  );
  if (hasRootScale) {
    mRootScale.makeScale(spaceRoot.scale.x, spaceRoot.scale.y, spaceRoot.scale.z);
  }
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  if (spaceRoot) {
    spaceRoot.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes?.position) return;
      if (!isNodeVisibleTo(obj, spaceRoot)) return;
      for (let k = 0; k < excludeRoots.length; k++) {
        if (isDescendantOf(obj, excludeRoots[k])) return;
      }
      const nm = obj.name || 'mesh';
      if ((isWheelSpace ? _SKIP_WHEEL_MESH_RE : _SKIP_STATIC_MESH_RE).test(nm)) return;
      // Skip transparent glass / overlays
      const mat0 = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat0 && mat0.transparent && (mat0.opacity ?? 1) < 0.85) return;

      getLocalMatrixIn(obj, spaceRoot, mLocal);
      if (hasRootScale) mLocal.premultiply(mRootScale);
      const pos = obj.geometry.attributes.position;
      const idx = obj.geometry.index;
      const count = idx ? idx.count : pos.count;
      const meshId = meshNames.length;
      meshNames.push(nm);

      const isPedalMesh = /Pedal_(Brake|Throttle)/i.test(nm);
      const isSeatMesh = /Tub_Seat|Cockpit_Suede/i.test(nm);
      const isShellMesh = nm === 'Cockpit_Shell';

      for (let i = 0; i < count; i += 3) {
        const i0 = idx ? idx.getX(i) : i;
        const i1 = idx ? idx.getX(i + 1) : i + 1;
        const i2 = idx ? idx.getX(i + 2) : i + 2;
        v0.fromBufferAttribute(pos, i0).applyMatrix4(mLocal);
        v1.fromBufferAttribute(pos, i1).applyMatrix4(mLocal);
        v2.fromBufferAttribute(pos, i2).applyMatrix4(mLocal);

        if (bounds) {
          const tMaxX = Math.max(v0.x, v1.x, v2.x);
          const tMinX = Math.min(v0.x, v1.x, v2.x);
          const tMaxY = Math.max(v0.y, v1.y, v2.y);
          const tMinY = Math.min(v0.y, v1.y, v2.y);
          const tMaxZ = Math.max(v0.z, v1.z, v2.z);
          const tMinZ = Math.min(v0.z, v1.z, v2.z);
          if (tMaxX < bounds.minX || tMinX > bounds.maxX ||
              tMaxY < bounds.minY || tMinY > bounds.maxY ||
              tMaxZ < bounds.minZ || tMinZ > bounds.maxZ) {
            continue;
          }
        }

        e1.subVectors(v1, v0);
        e2.subVectors(v2, v0);
        nrm.crossVectors(e1, e2);
        const area2 = nrm.length();
        if (area2 < 1e-9) continue;
        nrm.divideScalar(area2);

        let flags = TRI_FLAG_SOLID;
        if (isPedalMesh) flags |= TRI_FLAG_PEDAL;
        if (isSeatMesh) flags |= TRI_FLAG_SEAT;
        const cx = (v0.x + v1.x + v2.x) / 3;
        const cy = (v0.y + v1.y + v2.y) / 3;
        const cz = (v0.z + v1.z + v2.z) / 3;

        if (isWheelSpace) {
          // Tag ONLY the left/right rubber grip handle core mesh (Wheel_Static_Body_3) so the hand gripping that handle
          // is not repelled by its own rubber grip, while colliding solidly against every carbon body, bezel, button,
          // thumbwheel, rotary, toggle, paddle, clutch, rear column collar, and opposite grip triangle.
          if (nm === 'Wheel_Static_Body_3' && cy > -0.088 && cy < 0.072 && cz > -0.024 && cz < 0.024) {
            if (cx > 0.116) flags |= TRI_FLAG_GRIP_L;
            else if (cx < -0.116) flags |= TRI_FLAG_GRIP_R;
          }
        } else if (detectShellFront && isShellMesh) {
          // Flag vertical front bulkhead faces at z ~ 0.805 across the footwell opening (if present in car_body.glb)
          if (cz > 0.76 && Math.abs(cx) < 0.145 && Math.abs(nrm.z) > 0.6) {
            flags |= TRI_FLAG_SHELL_FRONT;
          }
        }

        verts.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
        normals.push(nrm.x, nrm.y, nrm.z);
        triFlags.push(flags);
        triMeshIds.push(meshId);
      }
    });
  }

  const triCount = triFlags.length;
  if (triCount === 0) {
    return {
      triCount: 0,
      nodeCount: 0,
      verts: new Float32Array(0),
      normals: new Float32Array(0),
      triBounds: new Float32Array(0),
      flags: new Uint8Array(0),
      meshIds: new Uint16Array(0),
      meshNames,
      nodeBounds: new Float32Array(0),
      nodeLeft: new Int32Array(0),
      nodeRight: new Int32Array(0),
      triOrder: new Int32Array(0),
      isWheelSpace,
    };
  }

  const vertsF = new Float32Array(verts);
  const normalsF = new Float32Array(normals);
  const flagsU = new Uint8Array(triFlags);
  const meshIdsU = new Uint16Array(triMeshIds);

  // Precompute per-triangle AABBs & centroids for fast median-split BVH construction
  const triBounds = new Float32Array(triCount * 6);
  const triCent = new Float32Array(triCount * 3);
  const triOrder = new Int32Array(triCount);
  for (let t = 0; t < triCount; t++) {
    triOrder[t] = t;
    const o = t * 9;
    const ax = vertsF[o], ay = vertsF[o + 1], az = vertsF[o + 2];
    const bx = vertsF[o + 3], by = vertsF[o + 4], bz = vertsF[o + 5];
    const cx = vertsF[o + 6], cy = vertsF[o + 7], cz = vertsF[o + 8];
    const b = t * 6;
    triBounds[b]     = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    triBounds[b + 1] = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
    triBounds[b + 2] = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    triBounds[b + 3] = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    triBounds[b + 4] = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
    triBounds[b + 5] = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
    const c = t * 3;
    triCent[c]     = (ax + bx + cx) * (1 / 3);
    triCent[c + 1] = (ay + by + cy) * (1 / 3);
    triCent[c + 2] = (az + bz + cz) * (1 / 3);
  }

  // Node layout: nodeBounds (6 floats), nodeLeft (>=0 child index, or <0 leaf encoding -(start+1)),
  // nodeRight (child index for internal node, or tri count for leaf).
  const maxNodes = triCount * 2 + 2;
  const nodeBounds = new Float32Array(maxNodes * 6);
  const nodeLeft = new Int32Array(maxNodes);
  const nodeRight = new Int32Array(maxNodes);
  let nodeCount = 0;
  const LEAF_SIZE = 8;

  function buildNode(start, count) {
    const idx = nodeCount++;
    const bo = idx * 6;
    let minX = 1e9, minY = 1e9, minZ = 1e9;
    let maxX = -1e9, maxY = -1e9, maxZ = -1e9;
    let cMinX = 1e9, cMinY = 1e9, cMinZ = 1e9;
    let cMaxX = -1e9, cMaxY = -1e9, cMaxZ = -1e9;

    for (let i = start; i < start + count; i++) {
      const t = triOrder[i];
      const tb = t * 6;
      if (triBounds[tb] < minX) minX = triBounds[tb];
      if (triBounds[tb + 1] < minY) minY = triBounds[tb + 1];
      if (triBounds[tb + 2] < minZ) minZ = triBounds[tb + 2];
      if (triBounds[tb + 3] > maxX) maxX = triBounds[tb + 3];
      if (triBounds[tb + 4] > maxY) maxY = triBounds[tb + 4];
      if (triBounds[tb + 5] > maxZ) maxZ = triBounds[tb + 5];
      const tc = t * 3;
      const vx = triCent[tc], vy = triCent[tc + 1], vz = triCent[tc + 2];
      if (vx < cMinX) cMinX = vx; if (vx > cMaxX) cMaxX = vx;
      if (vy < cMinY) cMinY = vy; if (vy > cMaxY) cMaxY = vy;
      if (vz < cMinZ) cMinZ = vz; if (vz > cMaxZ) cMaxZ = vz;
    }

    nodeBounds[bo] = minX; nodeBounds[bo + 1] = minY; nodeBounds[bo + 2] = minZ;
    nodeBounds[bo + 3] = maxX; nodeBounds[bo + 4] = maxY; nodeBounds[bo + 5] = maxZ;

    if (count <= LEAF_SIZE) {
      nodeLeft[idx] = -(start + 1);
      nodeRight[idx] = count;
      return idx;
    }

    const dx = cMaxX - cMinX;
    const dy = cMaxY - cMinY;
    const dz = cMaxZ - cMinZ;
    let axis = 0;
    if (dy > dx && dy >= dz) axis = 1;
    else if (dz > dx && dz > dy) axis = 2;

    const span = axis === 0 ? dx : axis === 1 ? dy : dz;
    if (span < 1e-6) {
      nodeLeft[idx] = -(start + 1);
      nodeRight[idx] = count;
      return idx;
    }

    const splitVal = axis === 0 ? (cMinX + cMaxX) * 0.5 : axis === 1 ? (cMinY + cMaxY) * 0.5 : (cMinZ + cMaxZ) * 0.5;
    let lo = start;
    let hi = start + count - 1;
    while (lo <= hi) {
      if (triCent[triOrder[lo] * 3 + axis] < splitVal) {
        lo++;
      } else {
        const tmp = triOrder[lo];
        triOrder[lo] = triOrder[hi];
        triOrder[hi] = tmp;
        hi--;
      }
    }
    let leftCount = lo - start;
    if (leftCount === 0 || leftCount === count) leftCount = count >> 1;

    nodeLeft[idx] = buildNode(start, leftCount);
    nodeRight[idx] = buildNode(start + leftCount, count - leftCount);
    return idx;
  }

  buildNode(0, triCount);

  return {
    triCount,
    nodeCount,
    verts: vertsF,
    normals: normalsF,
    triBounds,
    flags: flagsU,
    meshIds: meshIdsU,
    meshNames,
    nodeBounds: nodeBounds.subarray(0, nodeCount * 6),
    nodeLeft: nodeLeft.subarray(0, nodeCount),
    nodeRight: nodeRight.subarray(0, nodeCount),
    triOrder,
    isWheelSpace,
  };
}

// Pre-allocated scratch buffers for zero-GC exact segment-to-triangle distance & BVH traversal
const _bvhStack = new Int32Array(128);
const _st = {
  distSq: 0,
  px: 0, py: 0, pz: 0,
  qx: 0, qy: 0, qz: 0,
  // internal scratch for point-tri and seg-seg
  cx: 0, cy: 0, cz: 0,
  sx: 0, sy: 0, sz: 0,
  tx: 0, ty: 0, tz: 0,
};

// Exact closest point on triangle (a,b,c) to point p -> writes _st.cx,cy,cz and returns distSq.
function closestPointOnTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    _st.cx = ax; _st.cy = ay; _st.cz = az;
    const dx = px - ax, dy = py - ay, dz = pz - az;
    return dx * dx + dy * dy + dz * dz;
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    _st.cx = bx; _st.cy = by; _st.cz = bz;
    const dx = px - bx, dy = py - by, dz = pz - bz;
    return dx * dx + dy * dy + dz * dz;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const qx = ax + abx * v, qy = ay + aby * v, qz = az + abz * v;
    _st.cx = qx; _st.cy = qy; _st.cz = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    _st.cx = cx; _st.cy = cy; _st.cz = cz;
    const dx = px - cx, dy = py - cy, dz = pz - cz;
    return dx * dx + dy * dy + dz * dz;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const qx = ax + acx * w, qy = ay + acy * w, qz = az + acz * w;
    _st.cx = qx; _st.cy = qy; _st.cz = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const qx = bx + (cx - bx) * w, qy = by + (cy - by) * w, qz = bz + (cz - bz) * w;
    _st.cx = qx; _st.cy = qy; _st.cz = qz;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const qx = ax + abx * v + acx * w;
  const qy = ay + aby * v + acy * w;
  const qz = az + abz * v + acz * w;
  _st.cx = qx; _st.cy = qy; _st.cz = qz;
  const dx = px - qx, dy = py - qy, dz = pz - qz;
  return dx * dx + dy * dy + dz * dz;
}

// Exact closest points between segments (p1->q1) and (p2->q2) -> writes _st.sx,sy,sz and _st.tx,ty,tz, returns distSq.
function closestSegSeg(p1x, p1y, p1z, q1x, q1y, q1z, p2x, p2y, p2z, q2x, q2y, q2z) {
  const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z;
  const d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
  const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z;
  const e = d2x * d2x + d2y * d2y + d2z * d2z;
  const f = d2x * rx + d2y * ry + d2z * rz;
  let s = 0, t = 0;

  if (a <= 1e-12 && e <= 1e-12) {
    s = 0; t = 0;
  } else if (a <= 1e-12) {
    s = 0; t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= 1e-12) {
      t = 0; s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0; s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1; s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const sx = p1x + d1x * s, sy = p1y + d1y * s, sz = p1z + d1z * s;
  const tx = p2x + d2x * t, ty = p2y + d2y * t, tz = p2z + d2z * t;
  _st.sx = sx; _st.sy = sy; _st.sz = sz;
  _st.tx = tx; _st.ty = ty; _st.tz = tz;
  const dx = sx - tx, dy = sy - ty, dz = sz - tz;
  return dx * dx + dy * dy + dz * dz;
}

// Exact minimum squared distance between segment (p0->p1) and triangle (a,b,c) -> populates _st.{distSq,px,py,pz,qx,qy,qz}.
function distSegTri(p0x, p0y, p0z, p1x, p1y, p1z, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz) {
  const sdx = p1x - p0x, sdy = p1y - p0y, sdz = p1z - p0z;
  const isPoint = (sdx * sdx + sdy * sdy + sdz * sdz) < 1e-10;
  if (isPoint) {
    const d0 = closestPointOnTri(p0x, p0y, p0z, ax, ay, az, bx, by, bz, cx, cy, cz);
    _st.distSq = d0;
    _st.px = p0x; _st.py = p0y; _st.pz = p0z;
    _st.qx = _st.cx; _st.qy = _st.cy; _st.qz = _st.cz;
    return d0;
  }

  // 1. Check if segment pierces triangle interior (exact dist = 0)
  const denom = sdx * nx + sdy * ny + sdz * nz;
  if (Math.abs(denom) > 1e-10) {
    const tHit = ((ax - p0x) * nx + (ay - p0y) * ny + (az - p0z) * nz) / denom;
    if (tHit >= 0 && tHit <= 1) {
      const hx = p0x + sdx * tHit, hy = p0y + sdy * tHit, hz = p0z + sdz * tHit;
      // Barycentric inside test via edge cross products dotted with triangle normal
      const e0x = bx - ax, e0y = by - ay, e0z = bz - az;
      const h0x = hx - ax, h0y = hy - ay, h0z = hz - az;
      if ((e0y * h0z - e0z * h0y) * nx + (e0z * h0x - e0x * h0z) * ny + (e0x * h0y - e0y * h0x) * nz >= -1e-7) {
        const e1x = cx - bx, e1y = cy - by, e1z = cz - bz;
        const h1x = hx - bx, h1y = hy - by, h1z = hz - bz;
        if ((e1y * h1z - e1z * h1y) * nx + (e1z * h1x - e1x * h1z) * ny + (e1x * h1y - e1y * h1x) * nz >= -1e-7) {
          const e2x = ax - cx, e2y = ay - cy, e2z = az - cz;
          const h2x = hx - cx, h2y = hy - cy, h2z = hz - cz;
          if ((e2y * h2z - e2z * h2y) * nx + (e2z * h2x - e2x * h2z) * ny + (e2x * h2y - e2y * h2x) * nz >= -1e-7) {
            _st.distSq = 0;
            _st.px = hx; _st.py = hy; _st.pz = hz;
            _st.qx = hx; _st.qy = hy; _st.qz = hz;
            return 0;
          }
        }
      }
    }
  }

  // 2. Minimum over 2 endpoints vs triangle + 3 edges vs segment
  let best = closestPointOnTri(p0x, p0y, p0z, ax, ay, az, bx, by, bz, cx, cy, cz);
  _st.px = p0x; _st.py = p0y; _st.pz = p0z;
  _st.qx = _st.cx; _st.qy = _st.cy; _st.qz = _st.cz;

  let d = closestPointOnTri(p1x, p1y, p1z, ax, ay, az, bx, by, bz, cx, cy, cz);
  if (d < best) {
    best = d;
    _st.px = p1x; _st.py = p1y; _st.pz = p1z;
    _st.qx = _st.cx; _st.qy = _st.cy; _st.qz = _st.cz;
  }

  d = closestSegSeg(p0x, p0y, p0z, p1x, p1y, p1z, ax, ay, az, bx, by, bz);
  if (d < best) {
    best = d;
    _st.px = _st.sx; _st.py = _st.sy; _st.pz = _st.sz;
    _st.qx = _st.tx; _st.qy = _st.ty; _st.qz = _st.tz;
  }

  d = closestSegSeg(p0x, p0y, p0z, p1x, p1y, p1z, bx, by, bz, cx, cy, cz);
  if (d < best) {
    best = d;
    _st.px = _st.sx; _st.py = _st.sy; _st.pz = _st.sz;
    _st.qx = _st.tx; _st.qy = _st.ty; _st.qz = _st.tz;
  }

  d = closestSegSeg(p0x, p0y, p0z, p1x, p1y, p1z, cx, cy, cz, ax, ay, az);
  if (d < best) {
    best = d;
    _st.px = _st.sx; _st.py = _st.sy; _st.pz = _st.sz;
    _st.qx = _st.tx; _st.qy = _st.ty; _st.qz = _st.tz;
  }

  _st.distSq = best;
  return best;
}

export function createHitResult() {
  return {
    pen: 0,
    pushX: 0, pushY: 0, pushZ: 0,
    segX: 0, segY: 0, segZ: 0,
    triX: 0, triY: 0, triZ: 0,
    meshName: '',
    hitCount: 0,
  };
}

/**
 * Zero-GC capsule query against a flat typed-array BVH.
 * Accumulates weighted separation vector across all penetrating contacts and records worst penetration.
 */
export function queryCapsuleBVH(bvh, ax, ay, az, bx, by, bz, radius, outHit, ignoreFlags = 0) {
  outHit.pen = 0;
  outHit.pushX = 0; outHit.pushY = 0; outHit.pushZ = 0;
  outHit.meshName = '';
  outHit.hitCount = 0;
  if (!bvh || bvh.nodeCount === 0) return 0;

  const minX = (ax < bx ? ax : bx) - radius;
  const maxX = (ax > bx ? ax : bx) + radius;
  const minY = (ay < by ? ay : by) - radius;
  const maxY = (ay > by ? ay : by) + radius;
  const minZ = (az < bz ? az : bz) - radius;
  const maxZ = (az > bz ? az : bz) + radius;
  const rSq = radius * radius;

  const { nodeBounds, nodeLeft, nodeRight, triOrder, triBounds, verts, normals, flags, meshIds, meshNames } = bvh;
  let sp = 0;
  _bvhStack[sp++] = 0;

  let accX = 0, accY = 0, accZ = 0, accW = 0;

  while (sp > 0) {
    const ni = _bvhStack[--sp];
    const bo = ni * 6;
    if (nodeBounds[bo + 3] < minX || nodeBounds[bo] > maxX ||
        nodeBounds[bo + 4] < minY || nodeBounds[bo + 1] > maxY ||
        nodeBounds[bo + 5] < minZ || nodeBounds[bo + 2] > maxZ) {
      continue;
    }

    const left = nodeLeft[ni];
    if (left < 0) {
      const start = -(left + 1);
      const count = nodeRight[ni];
      for (let i = start; i < start + count; i++) {
        const t = triOrder[i];
        if (ignoreFlags && (flags[t] & ignoreFlags)) continue;
        const tb = t * 6;
        if (triBounds[tb + 3] < minX || triBounds[tb] > maxX ||
            triBounds[tb + 4] < minY || triBounds[tb + 1] > maxY ||
            triBounds[tb + 5] < minZ || triBounds[tb + 2] > maxZ) {
          continue;
        }
        const o = t * 9;
        const n0 = t * 3;
        const dSq = distSegTri(
          ax, ay, az, bx, by, bz,
          verts[o], verts[o + 1], verts[o + 2],
          verts[o + 3], verts[o + 4], verts[o + 5],
          verts[o + 6], verts[o + 7], verts[o + 8],
          normals[n0], normals[n0 + 1], normals[n0 + 2]
        );
        if (dSq >= rSq) continue;

        const dist = Math.sqrt(dSq);
        const pen = radius - dist;
        let dx, dy, dz;
        if (dist > 1e-5) {
          const inv = 1 / dist;
          dx = (_st.px - _st.qx) * inv;
          dy = (_st.py - _st.qy) * inv;
          dz = (_st.pz - _st.qz) * inv;
        } else {
          dx = normals[n0]; dy = normals[n0 + 1]; dz = normals[n0 + 2];
          // Ensure push points into the cockpit interior when a capsule center sits directly on a thin shell
          if (!bvh.isWheelSpace) {
            if (Math.abs(dx) > 0.4 && dx * _st.px > 0) { dx = -dx; dy = -dy; dz = -dz; }
            else if (Math.abs(dy) > 0.6 && _st.py < 0.25 && dy < 0) { dx = -dx; dy = -dy; dz = -dz; }
          }
        }

        // Accumulate smooth weighted separation vector (quadratic weighting prioritizes deepest contacts)
        const w = pen * pen + 1e-6;
        accX += dx * pen * w;
        accY += dy * pen * w;
        accZ += dz * pen * w;
        accW += w;
        outHit.hitCount++;

        if (pen > outHit.pen) {
          outHit.pen = pen;
          outHit.segX = _st.px; outHit.segY = _st.py; outHit.segZ = _st.pz;
          outHit.triX = _st.qx; outHit.triY = _st.qy; outHit.triZ = _st.qz;
          outHit.meshName = meshNames[meshIds[t]] || '';
        }
      }
    } else {
      _bvhStack[sp++] = left;
      _bvhStack[sp++] = nodeRight[ni];
    }
  }

  if (accW > 0) {
    outHit.pushX = accX / accW;
    outHit.pushY = accY / accW;
    outHit.pushZ = accZ / accW;
  }
  return outHit.pen;
}

// ---------------------------------------------------------------------------
// Per-vertex weight masks (suit vs gloves vs boots) without modifying GLB data
// ---------------------------------------------------------------------------
function buildBodyColorMasks(skinnedMesh, gloveInfo = null) {
  const geo = skinnedMesh.geometry;
  const pos = geo.attributes.position;
  const si = geo.attributes.skinIndex;
  const sw = geo.attributes.skinWeight;
  const n = pos.count;
  const bones = skinnedMesh.skeleton.bones;
  const invs = skinnedMesh.skeleton.boneInverses;

  const leftArmIds = new Set();
  const rightArmIds = new Set();
  const footIds = new Set();
  let leftHandIdx = -1;
  let rightHandIdx = -1;
  for (let i = 0; i < bones.length; i++) {
    const nm = bones[i].name;
    if (nm === 'LeftHand') leftHandIdx = i;
    if (nm === 'RightHand') rightHandIdx = i;
    if (/Left(ForeArm|Hand)/.test(nm)) leftArmIds.add(i);
    if (/Right(ForeArm|Hand)/.test(nm)) rightArmIds.add(i);
    if (/^(Bone_016|Bone_011|(Left|Right)(Foot|Toe))/.test(nm)) footIds.add(i);
  }

  const mLeftHand = leftHandIdx >= 0
    ? new THREE.Matrix4().multiplyMatrices(invs[leftHandIdx], skinnedMesh.bindMatrix)
    : null;
  const mRightHand = rightHandIdx >= 0
    ? new THREE.Matrix4().multiplyMatrices(invs[rightHandIdx], skinnedMesh.bindMatrix)
    : null;
  const vBind = new THREE.Vector3();
  const glvFlags = gloveInfo && gloveInfo.gloveVertFlags && gloveInfo.gloveVertFlags.length === n
    ? gloveInfo.gloveVertFlags
    : null;

  const gloveMask = new Float32Array(n);
  const bootMask = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let wLA = 0;
    let wRA = 0;
    let wf = 0;
    for (let j = 0; j < 4; j++) {
      const bi = si.getComponent(i, j);
      const wt = sw.getComponent(i, j);
      if (leftArmIds.has(bi)) wLA += wt;
      if (rightArmIds.has(bi)) wRA += wt;
      if (footIds.has(bi)) wf += wt;
    }
    let gm = 0;
    if (glvFlags) {
      gm = glvFlags[i] ? 1.0 : 0.0;
    } else if (wLA > 0.5 && mLeftHand) {
      vBind.fromBufferAttribute(pos, i).applyMatrix4(mLeftHand);
      gm = smoothstep(-0.027, -0.021, vBind.y);
    } else if (wRA > 0.5 && mRightHand) {
      vBind.fromBufferAttribute(pos, i).applyMatrix4(mRightHand);
      gm = smoothstep(-0.042, -0.036, vBind.y);
    }
    gloveMask[i] = gm;
    bootMask[i] = smoothstep(0.20, 0.55, wf);
  }

  const colArr = new Float32Array(n * 3);
  colArr.fill(1);
  const colorAttr = new THREE.BufferAttribute(colArr, 3);
  geo.setAttribute('color', colorAttr);
  return { gloveMask, bootMask, colorAttr };
}

function applyBodyVertexColors(masks, suitHex, gloveHex, bootHex) {
  const cSuit = new THREE.Color(suitHex ?? 0xd82020);
  const cGlove = new THREE.Color(gloveHex ?? 0x20242c);
  const cBoot = new THREE.Color(bootHex ?? 0x1a1d24);
  const { gloveMask, bootMask, colorAttr } = masks;
  const arr = colorAttr.array;
  const n = gloveMask.length;
  for (let i = 0; i < n; i++) {
    const gm = gloveMask[i];
    const bm = bootMask[i];
    const sm = Math.max(0, 1 - gm - bm);
    const o = i * 3;
    arr[o]     = cSuit.r * sm + cGlove.r * gm + cBoot.r * bm;
    arr[o + 1] = cSuit.g * sm + cGlove.g * gm + cBoot.g * bm;
    arr[o + 2] = cSuit.b * sm + cGlove.b * gm + cBoot.b * bm;
  }
  colorAttr.needsUpdate = true;
}

// Match the cloth on either side of the cuff. Keep the team's UV1 artwork
// and the original rig, but soften deep baked creases right at the wrist.
function applySleeveFabric(mesh, material, knit) {
  const g = mesh.geometry, { skinIndex, skinWeight } = g.attributes;
  const forearm = mesh.skeleton.bones.map(b => /^(Left|Right)(ForeArm|Hand)$/.test(b.name));
  const mask = new Uint8Array(skinIndex.count);
  for (let i = 0; i < mask.length; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (forearm[skinIndex.getComponent(i, k)]) w += skinWeight.getComponent(i,k);
    mask[i] = Math.round(255 * smoothstep(0.12, 0.96, w));
  }
  g.setAttribute('aSleeveCloth',new THREE.BufferAttribute(mask,1,true));
  if (!g.boundingBox) g.computeBoundingBox();
  const units = 1.72 / Math.max(0.001,g.boundingBox.max.y-g.boundingBox.min.y);
  material.customProgramCacheKey = () => 'driver-sleeve-woven-1';
  material.onBeforeCompile = shader => {
    shader.uniforms.uSleeveKnit = knit;
    shader.uniforms.uSuitUnits = {value: units};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSleeveCloth; varying vec4 vForearm; uniform float uSuitUnits;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvForearm=vec4(position*uSuitUnits,aSleeveCloth);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vForearm; uniform sampler2D uSleeveKnit;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 clothP = vForearm.xyz * vec3(17.0,12.0,12.0);
        vec4 clothA = texture2D(uSleeveKnit,clothP.xy);
        vec4 clothB = texture2D(uSleeveKnit,clothP.xz+vec2(0.13,0.32));
        float clothGrain = 0.88 * (clothA.b + clothB.b - 1.73) + 0.11 * (clothA.a + clothB.a - 1.0);
        diffuseColor.rgb *= 1.0 + vForearm.w * (clothGrain - 0.035);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,max(0.91,roughnessFactor),vForearm.w);')
      .replace('#include <normal_fragment_maps>', `vec3 clothSurface=normal;
        #include <normal_fragment_maps>
        normal=normalize(mix(normal,clothSurface,vForearm.w*0.68));`);
  };
}

function prepareUntouchedBodyMaterial(skinnedMesh, ownedMaterials) {
  const srcMat = Array.isArray(skinnedMesh.material) ? skinnedMesh.material[0] : skinnedMesh.material;
  const mat = srcMat ? srcMat.clone() : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
  mat.color.setHex(0xffffff);
  mat.vertexColors = true;
  mat.metalness = 0.0;
  mat.roughness = 1.0;
  if (mat.envMapIntensity != null) mat.envMapIntensity = 0.85;
  mat.name = 'driver_body_untouched';
  mat.needsUpdate = true;
  ownedMaterials.push(mat);
  skinnedMesh.material = mat;
  skinnedMesh.userData.driverBody = true;
  skinnedMesh.frustumCulled = false;
  skinnedMesh.castShadow = true;
  skinnedMesh.receiveShadow = true;
  return mat;
}

// ---------------------------------------------------------------------------
// Sun strip on the visor glass. The painted helmet skin carries the strip (team colour and the visor strip
// partner), but on this model the glass covers that part of the shell, so the strip is unrolled from the skin
// onto the top edge of the glass. -> sync(skinTexture), or null where there is no canvas to paint on.
// ---------------------------------------------------------------------------
const VISOR_STRIP_V = 0.74; // glass v where the strip starts: 19 mm below the top edge
function createVisorStrip(mesh, mat) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 32;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.name = 'helmet-visor-strip';
  const uStrip = { value: new THREE.Vector2(0, VISOR_STRIP_V) }; // x: 1 once the strip is painted
  const uStripMap = { value: tex };
  mat.customProgramCacheKey = () => 'helmet-visor-strip-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uStrip = uStrip;
    shader.uniforms.uStripMap = uStripMap;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vStripUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStripUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vStripUv;\nuniform vec2 uStrip;\nuniform sampler2D uStripMap;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// the rim of the glass has no layout of its own (u = 0) and stays glass
float stripK = uStrip.x * smoothstep(uStrip.y - 0.006, uStrip.y + 0.006, vStripUv.y) * step(0.002, vStripUv.x);
diffuseColor.rgb = mix(
  diffuseColor.rgb,
  texture2D(uStripMap, vec2(vStripUv.x, (vStripUv.y - uStrip.y) / (1.0 - uStrip.y))).rgb,
  stripK
);
`
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.30, stripK);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.0, stripK);');
  };
  let src = null;
  let seen = -1;
  let dead = false;
  mat.addEventListener('dispose', () => { dead = true; tex.dispose(); });
  const repaint = () => {
    const skin = src && src.image;
    if (!skin || !skin.getContext) return;
    getHelmetModule().then((mod) => {
      if (dead || !mod || !mod.unrollVisorStrip) return;
      uStrip.value.x = mod.unrollVisorStrip(skin, canvas) ? 1 : 0;
      tex.needsUpdate = true;
    }).catch(() => {});
  };
  // the skin is painted again when a partner's logo arrives: follow its version
  const prev = mesh.onBeforeRender;
  mesh.onBeforeRender = function (...args) {
    if (src && src.version !== seen) { seen = src.version; repaint(); }
    return prev.apply(this, args);
  };
  return (skinTexture) => { if (skinTexture && skinTexture !== src) { src = skinTexture; seen = -1; } };
}

// ---------------------------------------------------------------------------
// Gear-only material setup (Helmet_Geo, HANS_Device, Harness_6Pt, belt decals)
// ---------------------------------------------------------------------------
function bindGearMaterials(gearRoot, { mats, ownedMaterials }) {
  let helmetGeo = null;
  let helmetBaseMat = null;
  let syncVisorStrip = null;

  const makeMat = (role, orig) => {
    let m = null;
    if (role === 'helmet') {
      m = new THREE.MeshPhysicalMaterial({
        name: 'helmet',
        color: 0xffffff,
        metalness: 0.06,
        roughness: 0.22,
        clearcoat: 1.0,
        clearcoatRoughness: 0.07,
        envMapIntensity: 1.25,
      });
      helmetBaseMat = m;
    } else if (role === 'visor') {
      m = new THREE.MeshPhysicalMaterial({
        name: 'visor',
        color: 0x0b1018,
        metalness: 0.82,
        roughness: 0.09,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        envMapIntensity: 1.6,
      });
    } else if (role === 'carbon') {
      m = mats?.carbon
        ? mats.carbon.clone()
        : new THREE.MeshPhysicalMaterial({ color: 0x1a1d22, metalness: 0.08, roughness: 0.34, clearcoat: 0.45 });
      m.name = 'carbon';
    } else if (role === 'harness') {
      m = mats?.fabric
        ? mats.fabric.clone()
        : new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.88, metalness: 0.0 });
      m.color.setHex(0x16191f);
      m.roughness = 0.90;
      m.metalness = 0.0;
      m.name = 'harness';
    } else if (role === 'metal') {
      m = mats?.metal
        ? mats.metal.clone()
        : new THREE.MeshStandardMaterial({ color: 0x9aa2ae, metalness: 0.92, roughness: 0.28 });
      m.name = 'metal';
    } else if (role === 'rubber') {
      m = mats?.rubber
        ? mats.rubber.clone()
        : new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.84, metalness: 0.0 });
      m.name = 'rubber';
    } else if (role === 'decal' && orig && orig.map) {
      m = orig.clone();
      m.name = orig.name || 'decal';
    } else {
      m = orig ? orig.clone() : new THREE.MeshStandardMaterial({ color: 0x22252b, roughness: 0.72 });
    }
    ownedMaterials.push(m);
    return m;
  };

  gearRoot.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    const isHelmetMesh = o.name === 'Helmet_Geo' || o.name.startsWith('Helmet');
    const bind = (m) => {
      const role = (m?.name || '').toLowerCase().split('.')[0];
      if (isHelmetMesh && role === 'helmet') {
        helmetGeo = o;
      }
      const made = makeMat(role, m);
      if (isHelmetMesh && role === 'visor' && !syncVisorStrip) syncVisorStrip = createVisorStrip(o, made);
      return made;
    };
    if (Array.isArray(o.material)) {
      o.material = o.material.map(bind);
    } else if (o.material) {
      o.material = bind(o.material);
    }
  });

  function applyHelmetAppearance({ helmetMat, helmetMap, helmetMatte }) {
    if (!helmetGeo) return;
    if (syncVisorStrip) syncVisorStrip((helmetMat && helmetMat.map) || helmetMap);
    if (helmetMat && helmetMat.isMeshPhysicalMaterial) {
      // Reuse the private shell material. Repeated edits used to retain a new
      // clone, and force another upload of the same map, on every swap.
      const prev = helmetBaseMat.map;
      helmetBaseMat.copy(helmetMat);
      helmetBaseMat.name = 'helmet';
      if (helmetBaseMat.map && helmetBaseMat.map.flipY) {
        helmetBaseMat.map.flipY = false;
        helmetBaseMat.map.needsUpdate = true;
      }
      if (!!prev !== !!helmetBaseMat.map) helmetBaseMat.needsUpdate = true;
      return;
    }
    if (!helmetMap && helmetMat) helmetMap = helmetMat.map;
    if (helmetMap && helmetBaseMat) {
      helmetMap.flipY = false;
      helmetMap.colorSpace = THREE.SRGBColorSpace;
      helmetMap.needsUpdate = true;
      helmetBaseMat.map = helmetMap;
      if (helmetMatte != null) {
        helmetBaseMat.roughness = helmetMatte ? 0.52 : 0.20;
        helmetBaseMat.clearcoat = helmetMatte ? 0.15 : 1.0;
        helmetBaseMat.clearcoatRoughness = helmetMatte ? 0.40 : 0.07;
      }
      helmetBaseMat.needsUpdate = true;
    }
  }

  return { helmetGeo, applyHelmetAppearance };
}

// ---------------------------------------------------------------------------
// Skeleton kinematic rig built once on the untouched driver_body.glb armature
// with car-local BVH collision-aware arm, hand, and leg solving.
// ---------------------------------------------------------------------------
export function createRuntimeBodyRig(bodyRoot, driverGroup, initialColliders = null) {
  let skinnedMesh = null;
  bodyRoot.traverse((o) => {
    if (o.isSkinnedMesh) skinnedMesh = o;
  });
  if (!skinnedMesh || !skinnedMesh.skeleton) {
    throw new Error('[cockpit/driver] driver_body.glb missing SkinnedMesh skeleton');
  }
  skinnedMesh.frustumCulled = false;

  const bones = skinnedMesh.skeleton.bones;
  const B = Object.fromEntries(bones.map((bn) => [bn.name, bn]));
  const restQ = Object.fromEntries(bones.map((bn) => [bn.name, bn.quaternion.clone()]));

  // Live collision context (used offline by tools/driver-collision.mjs; browser runtime uses the baked pose table)
  const col = {
    staticBVH: initialColliders?.staticBVH || null,
    wheelBVH: initialColliders?.wheelBVH || null,
    pedalBrakeBVH: initialColliders?.pedalBrakeBVH || null,
    pedalBrakePos: initialColliders?.pedalBrakePos ? initialColliders.pedalBrakePos.clone() : DEFAULT_PEDAL_BRAKE.clone(),
    pedalThrottleBVH: initialColliders?.pedalThrottleBVH || null,
    pedalThrottlePos: initialColliders?.pedalThrottlePos ? initialColliders.pedalThrottlePos.clone() : DEFAULT_PEDAL_THROTTLE.clone(),
    brakePress: 0,
    throttlePress: 0,
    ignoreShellFront: initialColliders?.ignoreShellFront ?? false,
  };

  // Record exact rest bone axes & lengths BEFORE applying seated pose or scale!
  const restAxis = {};
  const _p0 = new THREE.Vector3();
  const _q0 = new THREE.Quaternion();
  const _p1 = new THREE.Vector3();
  const _q1 = new THREE.Quaternion();
  function recordBone(name, childName) {
    if (!B[name] || !B[childName]) return;
    getLocalTransformIn(B[name], driverGroup, _p0, _q0);
    getLocalTransformIn(B[childName], driverGroup, _p1, _q1);
    const d = _p1.clone().sub(_p0);
    const len = d.length();
    const localDir = d.normalize().applyQuaternion(_q0.clone().invert()).normalize();
    restAxis[name] = { localDir, len };
  }
  for (const side of ['Left', 'Right']) {
    recordBone(`${side}Arm`, `${side}ForeArm`);
    recordBone(`${side}ForeArm`, `${side}Hand`);
    recordBone(`${side}UpLeg`, `${side}Leg`);
    recordBone(`${side}Leg`, `${side}Foot`);
    recordBone(`${side}Foot`, `${side}ToeBase`);
  }

  // Exact geometric orthonormal hand basis + per-phalanx curl & splay axes derived from rest joints
  const handBasis = {};
  for (const side of ['Left', 'Right']) {
    const sgn = side === 'Left' ? 1 : -1;
    const pH = new THREE.Vector3();
    const qH = new THREE.Quaternion();
    getLocalTransformIn(B[`${side}Hand`], driverGroup, pH, qH);
    const qHInv = qH.clone().invert();
    const toH = (nm) => {
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      getLocalTransformIn(B[nm], driverGroup, p, q);
      return p.sub(pH).applyQuaternion(qHInv);
    };
    const pIdx = toH(`${side}HandIndex1`);
    const pPnk = toH(`${side}HandPinky1`);
    const pMid = toH(`${side}HandMiddle1`);
    const along = pMid.clone().normalize();
    const radial = pIdx.clone().sub(pPnk);
    radial.addScaledVector(along, -radial.dot(along)).normalize();
    const dorsal = new THREE.Vector3().crossVectors(radial, along).multiplyScalar(sgn).normalize();
    const palm = dorsal.clone().negate();
    const e1 = dorsal.clone().multiplyScalar(sgn);
    const e2 = radial.clone();
    const e3 = along.clone();
    const qBasisLocal = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(e1, e2, e3));
    const qBasisLocalInv = qBasisLocal.clone().invert();

    const curlAxisInHand = radial.clone().multiplyScalar(-sgn);
    const curlAxes = {};
    for (const grp of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      for (let j = 1; j <= 3; j++) {
        const nm = `${side}Hand${grp}${j}`;
        if (!B[nm]) continue;
        const pB = new THREE.Vector3();
        const qB = new THREE.Quaternion();
        getLocalTransformIn(B[nm], driverGroup, pB, qB);
        const qHtoB = qB.clone().invert().multiply(qH);
        curlAxes[nm] = {
          curl: curlAxisInHand.clone().applyQuaternion(qHtoB).normalize(),
          along: along.clone().applyQuaternion(qHtoB).normalize(),
          radial: radial.clone().applyQuaternion(qHtoB).normalize(),
          dorsal: dorsal.clone().applyQuaternion(qHtoB).normalize(),
          palm: palm.clone().applyQuaternion(qHtoB).normalize(),
        };
      }
    }
    handBasis[side] = {
      sgn,
      palmLen: pMid.length(),
      qBasisLocalInv,
      curlAxes,
    };
  }

  // Reusable scratch objects (zero per-frame heap allocations in update()!)
  const _vA = new THREE.Vector3();
  const _vB = new THREE.Vector3();
  const _vC = new THREE.Vector3();
  const _vD = new THREE.Vector3();
  const _vE = new THREE.Vector3();
  const _vF = new THREE.Vector3();
  const _qA = new THREE.Quaternion();
  const _qB = new THREE.Quaternion();
  const _qC = new THREE.Quaternion();
  const _qD = new THREE.Quaternion();
  const _qE = new THREE.Quaternion();
  const _eA = new THREE.Euler(0, 0, 0, 'XZY');
  const _eB = new THREE.Euler(0, 0, 0, 'YXZ');

  // Scratch vectors & hits for car-local + wheel-local + moving-pedal BVH capsule queries
  const _hitStatic = createHitResult();
  const _hitWheel = createHitResult();
  const _hitPedal = createHitResult();
  const _hitCombined = createHitResult();
  const _wA = new THREE.Vector3();
  const _wB = new THREE.Vector3();
  const _wPush = new THREE.Vector3();
  const _steerPos = new THREE.Vector3().copy(DEFAULT_STEER_POS);
  const _steerQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(WHEEL_TILT, 0, 0, 'XZY'));
  const _steerQuatInv = new THREE.Quaternion().copy(_steerQuat).invert();

  // Queries a car-local capsule against staticBVH (car/tub/controls/halo), wheelBVH (rotating wheel),
  // and moving floor-mounted pedal BVHs (Pedal_Brake @ rotX = brake*0.14, Pedal_Throttle @ rotX = throttle*0.24).
  function queryCapsuleAll(ax, ay, az, bx, by, bz, radius, ignoreStaticFlags, ignoreWheelFlags, outHit) {
    let worstPen = 0;
    let pX = 0, pY = 0, pZ = 0;
    let meshName = '';

    if (col.staticBVH) {
      const f = ignoreStaticFlags | (col.ignoreShellFront ? TRI_FLAG_SHELL_FRONT : 0);
      const pen = queryCapsuleBVH(col.staticBVH, ax, ay, az, bx, by, bz, radius, _hitStatic, f);
      if (pen > 0) {
        worstPen = pen;
        pX = _hitStatic.pushX; pY = _hitStatic.pushY; pZ = _hitStatic.pushZ;
        meshName = _hitStatic.meshName;
      }
    }

    if (col.wheelBVH) {
      // Fast sphere reject against steering wheel bounding sphere (radius 0.215 m around _steerPos)
      const mx = (ax + bx) * 0.5 - _steerPos.x;
      const my = (ay + by) * 0.5 - _steerPos.y;
      const mz = (az + bz) * 0.5 - _steerPos.z;
      const hx = (bx - ax) * 0.5, hy = (by - ay) * 0.5, hz = (bz - az) * 0.5;
      const reach = 0.215 + radius + Math.sqrt(hx * hx + hy * hy + hz * hz);
      if (mx * mx + my * my + mz * mz <= reach * reach) {
        _wA.set(ax - _steerPos.x, ay - _steerPos.y, az - _steerPos.z).applyQuaternion(_steerQuatInv);
        _wB.set(bx - _steerPos.x, by - _steerPos.y, bz - _steerPos.z).applyQuaternion(_steerQuatInv);
        const penW = queryCapsuleBVH(col.wheelBVH, _wA.x, _wA.y, _wA.z, _wB.x, _wB.y, _wB.z, radius, _hitWheel, ignoreWheelFlags);
        if (penW > 0) {
          _wPush.set(_hitWheel.pushX, _hitWheel.pushY, _hitWheel.pushZ).applyQuaternion(_steerQuat);
          if (penW > worstPen) {
            worstPen = penW;
            meshName = _hitWheel.meshName;
          }
          pX += _wPush.x; pY += _wPush.y; pZ += _wPush.z;
        }
      }
    }

    // Moving pedal BVHs (fast Z reject: only boots/lower shins ever reach z > 0.90)
    if ((col.pedalBrakeBVH || col.pedalThrottleBVH) && (az + radius > 0.90 || bz + radius > 0.90)) {
      for (let pi = 0; pi < 2; pi++) {
        const pbvh = pi === 0 ? col.pedalBrakeBVH : col.pedalThrottleBVH;
        if (!pbvh) continue;
        const pPos = pi === 0 ? col.pedalBrakePos : col.pedalThrottlePos;
        const rotX = pi === 0 ? (col.brakePress * 0.14) : (col.throttlePress * 0.24);
        const c = Math.cos(rotX), s = Math.sin(rotX);
        // Rotate by -rotX around X into pedal-local frame
        const dax = ax - pPos.x, day = ay - pPos.y, daz = az - pPos.z;
        const dbx = bx - pPos.x, dby = by - pPos.y, dbz = bz - pPos.z;
        const lay = c * day + s * daz, laz = -s * day + c * daz;
        const lby = c * dby + s * dbz, lbz = -s * dby + c * dbz;
        const penP = queryCapsuleBVH(pbvh, dax, lay, laz, dbx, lby, lbz, radius, _hitPedal, 0);
        if (penP > 0) {
          // Rotate push vector back by +rotX into car frame
          const wy = c * _hitPedal.pushY - s * _hitPedal.pushZ;
          const wz = s * _hitPedal.pushY + c * _hitPedal.pushZ;
          if (penP > worstPen) {
            worstPen = penP;
            meshName = _hitPedal.meshName;
          }
          pX += _hitPedal.pushX; pY += wy; pZ += wz;
        }
      }
    }

    if (outHit) {
      outHit.pen = worstPen;
      outHit.pushX = pX; outHit.pushY = pY; outHit.pushZ = pZ;
      outHit.meshName = meshName;
    }
    return worstPen;
  }

  function applyDriverDelta(name, deltaQ) {
    const bn = B[name];
    if (!bn) return;
    bn.quaternion.copy(restQ[name]);
    getLocalTransformIn(bn, driverGroup, _vA, _qA);
    _qB.copy(deltaQ).multiply(_qA);
    setQuatIn(bn, driverGroup, _qB);
  }

  // Pure-local analytical 2-bone IK solver
  const _ikP0 = new THREE.Vector3();
  const _ikQ0 = new THREE.Quaternion();
  const _ikToT = new THREE.Vector3();
  const _ikDir = new THREE.Vector3();
  const _ikBend = new THREE.Vector3();
  const _ikUDir = new THREE.Vector3();
  const _ikMid = new THREE.Vector3();
  const _ikLDir = new THREE.Vector3();
  const _ikCurDir = new THREE.Vector3();
  const _ikOrthoU = new THREE.Vector3();
  const _ikOrthoV = new THREE.Vector3();
  const _ikCandMid = new THREE.Vector3();
  const _ikBestPole = new THREE.Vector3();
  const _ikTryPole = new THREE.Vector3();

  // Compute elbow/knee mid-joint position for a candidate pole without touching skeleton bones (fast & zero-GC)
  function computeTwoBoneMid(p0, targetD, L1, L2, poleD, outMid) {
    _ikToT.copy(targetD).sub(p0);
    const rawD = _ikToT.length();
    const d = clamp(rawD, Math.abs(L1 - L2) + 0.02, (L1 + L2) * 0.996);
    if (rawD > 1e-6) _ikDir.copy(_ikToT).divideScalar(rawD);
    else _ikDir.set(0, 0, 1);
    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _ikBend.copy(poleD).addScaledVector(_ikDir, -poleD.dot(_ikDir));
    if (_ikBend.lengthSq() < 1e-6) _ikBend.set(0, -1, 0);
    _ikBend.normalize();
    _ikUDir.copy(_ikDir).multiplyScalar(cosA).addScaledVector(_ikBend, sinA).normalize();
    outMid.copy(p0).addScaledVector(_ikUDir, L1);
    return outMid;
  }

  function solveTwoBone(upperName, lowerName, targetD, poleD) {
    const uBone = B[upperName];
    const lBone = B[lowerName];
    const L1 = restAxis[upperName].len * BODY_SCALE;
    const L2 = restAxis[lowerName].len * BODY_SCALE;

    getLocalTransformIn(uBone, driverGroup, _ikP0, _ikQ0);
    computeTwoBoneMid(_ikP0, targetD, L1, L2, poleD, _ikMid);

    _ikUDir.copy(_ikMid).sub(_ikP0).normalize();
    _ikLDir.copy(targetD).sub(_ikMid);
    if (_ikLDir.lengthSq() > 1e-8) _ikLDir.normalize();
    else _ikLDir.copy(_ikDir);

    uBone.quaternion.copy(restQ[upperName]);
    getLocalTransformIn(uBone, driverGroup, _vA, _qA);
    _ikCurDir.copy(restAxis[upperName].localDir).applyQuaternion(_qA).normalize();
    _qB.setFromUnitVectors(_ikCurDir, _ikUDir).multiply(_qA);
    setQuatIn(uBone, driverGroup, _qB);

    lBone.quaternion.copy(restQ[lowerName]);
    getLocalTransformIn(lBone, driverGroup, _vA, _qA);
    _ikCurDir.copy(restAxis[lowerName].localDir).applyQuaternion(_qA).normalize();
    _qB.setFromUnitVectors(_ikCurDir, _ikLDir).multiply(_qA);
    setQuatIn(lBone, driverGroup, _qB);

    return _ikLDir;
  }

  // Evaluate max penetration of an Upper+Joint+Lower 2-bone chain (trimmed to canonical capsule intervals)
  function evalLimbChainPen(p0, mid, p2, specU, specJ, specL, outPush) {
    const u0x = p0.x + (mid.x - p0.x) * specU.t0, u0y = p0.y + (mid.y - p0.y) * specU.t0, u0z = p0.z + (mid.z - p0.z) * specU.t0;
    const u1x = p0.x + (mid.x - p0.x) * specU.t1, u1y = p0.y + (mid.y - p0.y) * specU.t1, u1z = p0.z + (mid.z - p0.z) * specU.t1;
    const penU = queryCapsuleAll(u0x, u0y, u0z, u1x, u1y, u1z, specU.radius, specU.ignoreFlags, 0, _hitCombined);
    let px = _hitCombined.pushX, py = _hitCombined.pushY, pz = _hitCombined.pushZ;
    let worst = penU;

    const penJ = queryCapsuleAll(mid.x, mid.y, mid.z, mid.x, mid.y, mid.z, specJ.radius, specJ.ignoreFlags, 0, _hitCombined);
    if (penJ > worst) worst = penJ;
    px += _hitCombined.pushX; py += _hitCombined.pushY; pz += _hitCombined.pushZ;

    const l0x = mid.x + (p2.x - mid.x) * specL.t0, l0y = mid.y + (p2.y - mid.y) * specL.t0, l0z = mid.z + (p2.z - mid.z) * specL.t0;
    const l1x = mid.x + (p2.x - mid.x) * specL.t1, l1y = mid.y + (p2.y - mid.y) * specL.t1, l1z = mid.z + (p2.z - mid.z) * specL.t1;
    const penL = queryCapsuleAll(l0x, l0y, l0z, l1x, l1y, l1z, specL.radius, specL.ignoreFlags, 0, _hitCombined);
    if (penL > worst) worst = penL;
    px += _hitCombined.pushX; py += _hitCombined.pushY; pz += _hitCombined.pushZ;

    if (outPush) outPush.set(px, py, pz);
    return worst;
  }

  // Search the 1D 2-bone swivel circle around (p0 -> targetD) for the lowest-penetration collision-free pole,
  // warm-started from `prevPhi` for O(1) steady-state cost and biased toward keeping elbows/knees low & tucked.
  const _swivelPush = new THREE.Vector3();
  const _swivelBestMid = new THREE.Vector3();
  const _swivelRes = { pen: 0, phi: 0 };
  const _lastArmPhi = { Left: 0, Right: 0 };
  const _lastLegPhi = { Left: 0, Right: 0 };

  function findCollisionFreePole(p0, targetD, L1, L2, nominalPole, phiMin, phiMax, specU, specJ, specL, outPole, maxMidY = 9, prevPhi = 0, localOnly = false) {
    outPole.copy(nominalPole);
    _swivelRes.pen = 0;
    _swivelRes.phi = 0;
    if (!col.staticBVH && !col.wheelBVH) return _swivelRes;

    // Build orthonormal basis (_ikOrthoU = nominal bend direction, _ikOrthoV = axis x _ikOrthoU) perpendicular to (p0->targetD)
    _ikToT.copy(targetD).sub(p0);
    const len = _ikToT.length();
    if (len < 1e-4) return _swivelRes;
    _ikDir.copy(_ikToT).divideScalar(len);
    _ikOrthoU.copy(nominalPole).addScaledVector(_ikDir, -nominalPole.dot(_ikDir));
    if (_ikOrthoU.lengthSq() < 1e-6) _ikOrthoU.set(0, -1, 0);
    _ikOrthoU.normalize();
    _ikOrthoV.crossVectors(_ikDir, _ikOrthoU).normalize();

    let bestScore = 1e9;
    let bestPhi = 0;
    let bestPen = 1e9;

    const evalPhi = (phi) => {
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      _ikTryPole.set(
        _ikOrthoU.x * c + _ikOrthoV.x * s,
        _ikOrthoU.y * c + _ikOrthoV.y * s,
        _ikOrthoU.z * c + _ikOrthoV.z * s
      );
      computeTwoBoneMid(p0, targetD, L1, L2, _ikTryPole, _ikCandMid);
      const pen = evalLimbChainPen(p0, _ikCandMid, targetD, specU, specJ, specL, null);
      const hiPenalty = _ikCandMid.y > maxMidY ? (_ikCandMid.y - maxMidY) * 0.65 : 0;
      const score = pen * 100.0 + hiPenalty + Math.abs(phi) * 0.0025;
      if (score < bestScore) {
        bestScore = score;
        bestPhi = phi;
        bestPen = pen;
        _ikBestPole.copy(_ikTryPole);
        _swivelBestMid.copy(_ikCandMid);
      }
      return pen;
    };

    // Fast path: test nominal (0) and warm-start (prevPhi) first; if already 0-penetration & low, done in 1-2 evals!
    const pNom = evalPhi(0);
    if (pNom <= 0.0002 && _swivelBestMid.y <= maxMidY) {
      outPole.copy(_ikBestPole);
      _swivelRes.pen = bestPen;
      _swivelRes.phi = bestPhi;
      return _swivelRes;
    }
    if (Math.abs(prevPhi) > 0.02) {
      const clampedPrev = clamp(prevPhi, phiMin, phiMax);
      evalPhi(clampedPrev);
      if (bestPen <= 0.0002 && _swivelBestMid.y <= maxMidY) {
        // Test one step toward 0 so the arm relaxes smoothly back toward nominal once clear
        evalPhi(clampedPrev * 0.5);
        outPole.copy(_ikBestPole);
        _swivelRes.pen = bestPen;
        _swivelRes.phi = bestPhi;
        return _swivelRes;
      }
    }

    if (localOnly) {
      // Narrow 4-sample neighborhood around current bestPhi (used inside Stage C retries)
      const c0 = bestPhi;
      evalPhi(clamp(c0 - 0.14, phiMin, phiMax));
      evalPhi(clamp(c0 + 0.14, phiMin, phiMax));
      evalPhi(clamp(c0 - 0.28, phiMin, phiMax));
      evalPhi(clamp(c0 + 0.28, phiMin, phiMax));
    } else {
      // Coarse 8-sample sweep spanning [phiMin, phiMax]
      const STEPS = 8;
      for (let i = 0; i <= STEPS; i++) {
        const phi = phiMin + (phiMax - phiMin) * (i / STEPS);
        evalPhi(phi);
      }
      // Fine 3-step local refinement around bestPhi (continuous, zero popping)
      let step = ((phiMax - phiMin) / STEPS) * 0.5;
      for (let it = 0; it < 3 && bestPen > 0.0002; it++) {
        const center = bestPhi;
        evalPhi(clamp(center - step, phiMin, phiMax));
        evalPhi(clamp(center + step, phiMin, phiMax));
        step *= 0.5;
      }
    }

    // Iterative BVH normal push-out projected onto swivel circle if residual > 0.4 mm
    for (let it = 0; it < 2 && bestPen > 0.0004; it++) {
      computeTwoBoneMid(p0, targetD, L1, L2, _ikBestPole, _ikCandMid);
      const pen = evalLimbChainPen(p0, _ikCandMid, targetD, specU, specJ, specL, _swivelPush);
      if (pen <= 0.0004 || _swivelPush.lengthSq() < 1e-10) break;
      _ikCandMid.addScaledVector(_swivelPush, 1.15);
      _ikTryPole.copy(_ikCandMid).sub(p0);
      _ikTryPole.addScaledVector(_ikDir, -_ikTryPole.dot(_ikDir));
      if (_ikTryPole.lengthSq() < 1e-6) break;
      _ikTryPole.normalize();
      const phi = clamp(Math.atan2(_ikTryPole.dot(_ikOrthoV), _ikTryPole.dot(_ikOrthoU)), phiMin, phiMax);
      evalPhi(phi);
    }

    outPole.copy(_ikBestPole);
    _swivelRes.pen = bestPen;
    _swivelRes.phi = bestPhi;
    return _swivelRes;
  }

  // Map specs by name for fast zero-GC lookup
  const SPEC = Object.fromEntries(DRIVER_CAPSULE_SPECS.map((s) => [s.name, s]));

  // -------------------------------------------------------------------------
  // 1. Apply reclined F1 seated posture ONCE at load
  // -------------------------------------------------------------------------
  bodyRoot.scale.setScalar(BODY_SCALE);
  bodyRoot.position.set(0, 0, 0);
  getLocalTransformIn(B.Hips, driverGroup, _vA, _qA);
  bodyRoot.position.sub(_vA).add(HIPS_SEATED);

  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const qX = (deg) => new THREE.Quaternion().setFromAxisAngle(X_AXIS, deg * DEG);
  applyDriverDelta('Hips', qX(-45));
  applyDriverDelta('Spine02', qX(6));
  applyDriverDelta('Spine01', qX(10));
  applyDriverDelta('Spine', qX(14));
  applyDriverDelta('neck', qX(16));

  for (const side of ['Left', 'Right']) {
    const sgn = side === 'Left' ? 1 : -1;
    const qSh = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(5 * DEG, -sgn * 34 * DEG, -sgn * 14 * DEG, 'YXZ')
    );
    applyDriverDelta(`${side}Shoulder`, qSh);
  }

  // Collapse generated head cleanly inside Helmet_Geo without altering driver_body.glb vertices
  if (B.Head) B.Head.scale.setScalar(0.0001);

  // -------------------------------------------------------------------------
  // 2. Collision-aware low F1 leg & pedal solver
  //    Knees splay outward to straddle the steering column (real F1 posture),
  //    keeping knee tops <= 0.43 m — completely hidden under the wheel & clear of paddles/cowl.
  // -------------------------------------------------------------------------
  const _legPoleNomL = new THREE.Vector3(0.45, 0.89, -0.04).normalize();
  const _legPoleNomR = new THREE.Vector3(-0.45, 0.89, -0.04).normalize();
  const _legPoleSolved = new THREE.Vector3();
  const _ankleTarget = new THREE.Vector3();
  const _pedalTarget = new THREE.Vector3();
  const _hipPos = new THREE.Vector3();
  const _hipQ = new THREE.Quaternion();
  const _footPos = new THREE.Vector3();
  const _footQ = new THREE.Quaternion();
  const _toePos = new THREE.Vector3();
  const _toeQ = new THREE.Quaternion();
  const _bootPush = new THREE.Vector3();

  function solveLeg(side, pedalBase, press01) {
    const p = clamp(press01 || 0, 0, 1);
    if (side === 'Left') col.brakePress = p;
    else col.throttlePress = p;
    // Match exact floor-mounted pedal arc travel (controls.js: brake 0.14 rad -> ~11 mm, throttle 0.24 rad -> ~19 mm)
    const pressZ = p * (side === 'Left' ? 0.011 : 0.019);
    const pressY = -p * 0.004;

    // Footwell tunnel forward of z = 0.80 has floor at y = 0.28 (carbon heel tray top ~ 0.308),
    // ceiling y = 0.56, half-width 0.166, Column_Lower_Shaft >= 0.470.
    // Auto-adapts cleanly to both floor-mounted pedals (pivot y ~ 0.315) and hanging pedals (pivot y ~ 0.480).
    const isFloorPedal = pedalBase.y < 0.38;
    const ankleX = clamp(pedalBase.x, -0.068, 0.068);
    const ankleY = isFloorPedal
      ? clamp(pedalBase.y + 0.032 + pressY, 0.344, 0.384)
      : clamp(0.348 + pressY, 0.344, 0.384);
    const ankleZ = pedalBase.z - 0.048 + pressZ;
    _ankleTarget.set(ankleX, ankleY, ankleZ);

    const uName = `${side}UpLeg`;
    const lName = `${side}Leg`;
    const fName = `${side}Foot`;
    const tName = `${side}ToeBase`;
    const L1 = restAxis[uName].len * BODY_SCALE;
    const L2 = restAxis[lName].len * BODY_SCALE;
    const specU = SPEC[`${side}Thigh`];
    const specK = SPEC[`${side}Knee`];
    const specL = SPEC[`${side}Shin`];
    const specB = SPEC[`${side}Boot`];

    getLocalTransformIn(B[uName], driverGroup, _hipPos, _hipQ);

    // Search collision-free knee pole (keeping knees low <= 0.376 m so knee top <= 0.43 m, clear of dash cowl,
    // steering column, clutch paddles, and completely out of the driver's cockpit eye view).
    const nomPole = side === 'Left' ? _legPoleNomL : _legPoleNomR;
    let res = findCollisionFreePole(_hipPos, _ankleTarget, L1, L2, nomPole, -0.65, 0.65, specU, specK, specL, _legPoleSolved, 0.378, _lastLegPhi[side], false);
    let pen = res.pen;
    _lastLegPhi[side] = res.phi;

    // If shin or ankle still touches tunnel floor/roof/side wall, nudge ankle gently within tunnel box & re-solve locally
    for (let it = 0; it < 3 && pen > 0.0006; it++) {
      computeTwoBoneMid(_hipPos, _ankleTarget, L1, L2, _legPoleSolved, _ikCandMid);
      pen = evalLimbChainPen(_hipPos, _ikCandMid, _ankleTarget, specU, specK, specL, _swivelPush);
      if (pen <= 0.0006 || _swivelPush.lengthSq() < 1e-10) break;
      _ankleTarget.x = clamp(_ankleTarget.x + _swivelPush.x * 0.9, -0.095, 0.095);
      _ankleTarget.y = clamp(_ankleTarget.y + _swivelPush.y * 0.9, 0.338, 0.405);
      _ankleTarget.z = clamp(_ankleTarget.z + _swivelPush.z * 0.5, 0.950, pedalBase.z - 0.036 + pressZ);
      res = findCollisionFreePole(_hipPos, _ankleTarget, L1, L2, nomPole, -0.65, 0.65, specU, specK, specL, _legPoleSolved, 0.378, _lastLegPhi[side], true);
      pen = res.pen;
      _lastLegPhi[side] = res.phi;
    }

    solveTwoBone(uName, lName, _ankleTarget, _legPoleSolved);

    // Orient boot cleanly onto the rear face of the moving pedal (touching without piercing pedal blade, heel tray, or tunnel)
    const fBone = B[fName];
    if (fBone && restAxis[fName]) {
      const targetPadZ = pedalBase.z - 0.034 + pressZ;
      const targetPadY = isFloorPedal
        ? clamp(pedalBase.y + 0.098 + pressY, 0.395, 0.455)
        : clamp(pedalBase.y - 0.052 + pressY, 0.395, 0.445);
      _pedalTarget.set(ankleX, targetPadY, targetPadZ);
      fBone.quaternion.copy(restQ[fName]);
      getLocalTransformIn(fBone, driverGroup, _footPos, _footQ);
      _vB.copy(restAxis[fName].localDir).applyQuaternion(_footQ).normalize();
      _vC.copy(_pedalTarget).sub(_footPos).normalize();
      _qB.setFromUnitVectors(_vB, _vC).multiply(_footQ);
      setQuatIn(fBone, driverGroup, _qB);

      // Iterative BVH push-out for boot capsule against moving pedal blade, heel tray, and footwell walls
      if ((col.staticBVH || col.pedalBrakeBVH || col.pedalThrottleBVH) && B[tName]) {
        for (let it = 0; it < 6; it++) {
          getLocalTransformIn(fBone, driverGroup, _footPos, _footQ);
          getLocalTransformIn(B[tName], driverGroup, _toePos, _toeQ);
          const b0x = _footPos.x + (_toePos.x - _footPos.x) * specB.t0;
          const b0y = _footPos.y + (_toePos.y - _footPos.y) * specB.t0;
          const b0z = _footPos.z + (_toePos.z - _footPos.z) * specB.t0;
          const b1x = _footPos.x + (_toePos.x - _footPos.x) * specB.t1;
          const b1y = _footPos.y + (_toePos.y - _footPos.y) * specB.t1;
          const b1z = _footPos.z + (_toePos.z - _footPos.z) * specB.t1;
          const bPen = queryCapsuleAll(b0x, b0y, b0z, b1x, b1y, b1z, specB.radius, specB.ignoreFlags, 0, _hitCombined);
          if (bPen <= 0.0004) break;
          _bootPush.set(_hitCombined.pushX, _hitCombined.pushY, _hitCombined.pushZ);
          if (_bootPush.lengthSq() < 1e-10) break;
          _pedalTarget.addScaledVector(_bootPush, 1.15);
          if (_bootPush.z < -0.001 || _bootPush.y > 0.002) {
            _ankleTarget.x = clamp(_ankleTarget.x + _bootPush.x * 0.55, -0.095, 0.095);
            _ankleTarget.y = clamp(_ankleTarget.y + _bootPush.y * 0.75, 0.338, 0.405);
            _ankleTarget.z = clamp(_ankleTarget.z + _bootPush.z * 0.90, 0.930, pedalBase.z - 0.032 + pressZ);
            solveTwoBone(uName, lName, _ankleTarget, _legPoleSolved);
          }
          fBone.quaternion.copy(restQ[fName]);
          getLocalTransformIn(fBone, driverGroup, _footPos, _footQ);
          _vB.copy(restAxis[fName].localDir).applyQuaternion(_footQ).normalize();
          _vC.copy(_pedalTarget).sub(_footPos).normalize();
          _qB.setFromUnitVectors(_vB, _vC).multiply(_footQ);
          setQuatIn(fBone, driverGroup, _qB);
        }
      }
    }
  }

  // Canonical wheel-space hand orientation quaternions tuned so:
  //  - Wrists stay cleanly inside the cockpit opening at all steering lock angles
  //  - Outer gloves sit symmetrically at |x| <= 0.184 m (clearing 0.188 m sidewall) and seat firmly onto Wheel_Static_Body_3
  //  - Index & Pinky curl into the upper/lower open cutouts; Middle & Ring stay clear of carbon bridge, rear box, paddles & clutches
  const handTargetW = {};
  for (const side of ['Left', 'Right']) {
    const sgn = side === 'Left' ? 1 : -1;
    const e3w = new THREE.Vector3(sgn * 0.11, 0.10, 0.989).normalize();
    const upW = new THREE.Vector3(sgn * 0.07, 0.992, -0.10).normalize();
    const e2w = upW.clone().addScaledVector(e3w, -upW.dot(e3w)).normalize();
    const e1w = new THREE.Vector3().crossVectors(e2w, e3w).normalize();
    const qW = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(e1w, e2w, e3w));
    handTargetW[side] = { e3w, qW };
  }

  // Per-finger wrap angles (deg) & MCP splay (deg) around Grip_L/R:
  // Splay is applied BEFORE curl (rest * qSplay * qCurl) so fingers spread anatomically along Y along the rubber grip
  // rather than twisting into the carbon bridge, thumbwheels, or rear paddles.
  const FINGER_CURL = {
    Index:  [74, 38, 36],
    Middle: [48, 14, 10],
    Ring:   [39, 16, 12],
    Pinky:  [72, 32, 30],
  };
  const FINGER_SPLAY = {
    Index:  14,
    Middle: 10,
    Ring:   -6,
    Pinky:  -12,
  };

  // Pre-bind all finger bone, rest-quaternion, and axis references once so applyFingerPose() allocates zero objects/strings
  const fingerRefs = {};
  for (const side of ['Left', 'Right']) {
    const hb = handBasis[side];
    const joints = [];
    for (const grp of ['Index', 'Middle', 'Ring', 'Pinky']) {
      const base = FINGER_CURL[grp];
      const splay = FINGER_SPLAY[grp];
      const isPaddle = grp === 'Index' || grp === 'Middle';
      for (let j = 0; j < 3; j++) {
        const nm = `${side}Hand${grp}${j + 1}`;
        const bn = B[nm];
        const ax = hb.curlAxes[nm];
        if (!bn || !ax) continue;
        joints.push({
          bn,
          rest: restQ[nm],
          curlAxis: ax.curl,
          dorsalAxis: ax.dorsal,
          baseDeg: base[j],
          splayDeg: j === 0 ? splay : 0,
          isPaddle,
          flickDeg: j === 0 ? -2 : 0,
        });
      }
    }
    const t1Name = `${side}HandThumb1`;
    const t2Name = `${side}HandThumb2`;
    const t3Name = `${side}HandThumb3`;
    fingerRefs[side] = {
      sgn: hb.sgn,
      joints,
      t1: B[t1Name], a1: hb.curlAxes[t1Name], r1: restQ[t1Name],
      t2: B[t2Name], a2: hb.curlAxes[t2Name], r2: restQ[t2Name],
      t3: B[t3Name], a3: hb.curlAxes[t3Name], r3: restQ[t3Name],
    };
  }

  // -------------------------------------------------------------------------
  // 3. Collision-aware Arm IK + Elbow Pole Search + Grip-Locked Hand Re-Solve
  // -------------------------------------------------------------------------
  const _knuckleW = new THREE.Vector3();
  const _knuckleD = new THREE.Vector3();
  const _e3D = new THREE.Vector3();
  const _palmDirD = new THREE.Vector3();
  const _palmCandD = new THREE.Vector3();
  const _wristD = new THREE.Vector3();
  const _wristCandD = new THREE.Vector3();
  const _wristBestD = new THREE.Vector3();
  const _palmBestD = new THREE.Vector3();
  const _armPoleNom = new THREE.Vector3();
  const _armPoleSolved = new THREE.Vector3();
  const _shoulderPos = new THREE.Vector3();
  const _shoulderQ = new THREE.Quaternion();
  const _qHandSwing = new THREE.Quaternion();
  const _handGoalD = new THREE.Quaternion();
  const _qFA = new THREE.Quaternion();
  const _qHRest = new THREE.Quaternion();
  const _qDelta = new THREE.Quaternion();
  const _qTwist = new THREE.Quaternion();
  const _vTwistAxis = new THREE.Vector3();
  const _qFingerTmp = new THREE.Quaternion();
  const _handPush = new THREE.Vector3();

  function applyFingerPose(side, shiftFlick01) {
    const fr = fingerRefs[side];
    const sgn = fr.sgn;
    const flick = clamp(shiftFlick01 || 0, 0, 1);

    // 4 separate splayed fingers wrap around the rubber grip; MCP splay is applied BEFORE curl
    // (rest * qSplay * qCurl) so fingers fan along the handle Y axis instead of twisting in Z.
    // Index & Middle extend subtly rearward toward the shift paddles during a shift flick (zero GC).
    const joints = fr.joints;
    for (let i = 0; i < joints.length; i++) {
      const jt = joints[i];
      const deg = jt.baseDeg + (jt.isPaddle ? flick * jt.flickDeg : 0);
      _qFingerTmp.setFromAxisAngle(jt.curlAxis, deg * DEG);
      jt.bn.quaternion.copy(jt.rest);
      if (jt.splayDeg !== 0) {
        _qA.setFromAxisAngle(jt.dorsalAxis, sgn * jt.splayDeg * DEG);
        jt.bn.quaternion.multiply(_qA);
      }
      jt.bn.quaternion.multiply(_qFingerTmp);
    }

    // Thumb rests cleanly over the top-front rubber thumb cradle with outward dorsal clearance,
    // staying well clear of Button_* caps, CNC collars/shrouds, Thumb_0..3, decals & wheel face.
    if (fr.t1 && fr.a1) {
      _qA.setFromAxisAngle(fr.a1.curl, 36 * DEG);
      _qB.setFromAxisAngle(fr.a1.along, sgn * 12 * DEG);
      _qC.setFromAxisAngle(fr.a1.dorsal, sgn * -17 * DEG);
      fr.t1.quaternion.copy(fr.r1).multiply(_qA).multiply(_qB).multiply(_qC);
    }
    if (fr.t2 && fr.a2) {
      _qA.setFromAxisAngle(fr.a2.curl, 22 * DEG);
      _qB.setFromAxisAngle(fr.a2.dorsal, sgn * -4 * DEG);
      fr.t2.quaternion.copy(fr.r2).multiply(_qA).multiply(_qB);
    }
    if (fr.t3 && fr.a3) {
      _qA.setFromAxisAngle(fr.a3.curl, 18 * DEG);
      fr.t3.quaternion.copy(fr.r3).multiply(_qA);
    }
  }

  // Test Hand capsule (wrist -> knuckle) against static meshes & non-own-grip wheel meshes
  function evalHandPen(wristD, knuckleD, specH, outPush) {
    const h0x = wristD.x + (knuckleD.x - wristD.x) * specH.t0;
    const h0y = wristD.y + (knuckleD.y - wristD.y) * specH.t0;
    const h0z = wristD.z + (knuckleD.z - wristD.z) * specH.t0;
    const h1x = wristD.x + (knuckleD.x - wristD.x) * specH.t1;
    const h1y = wristD.y + (knuckleD.y - wristD.y) * specH.t1;
    const h1z = wristD.z + (knuckleD.z - wristD.z) * specH.t1;
    const pen = queryCapsuleAll(h0x, h0y, h0z, h1x, h1y, h1z, specH.radius, 0, specH.ignoreFlags, _hitCombined);
    if (outPush) outPush.set(_hitCombined.pushX, _hitCombined.pushY, _hitCombined.pushZ);
    return pen;
  }

  function solveArms(steerNode, gripL, gripR, steerAngle, shiftFlickL, shiftFlickR) {
    if (steerNode) {
      _steerPos.copy(steerNode.position);
      _steerQuat.setFromEuler(steerNode.rotation);
    } else {
      _steerPos.copy(DEFAULT_STEER_POS);
      _eA.set(WHEEL_TILT, 0, -(steerAngle || 0), 'XZY');
      _steerQuat.setFromEuler(_eA);
    }
    _steerQuatInv.copy(_steerQuat).invert();

    // Keep spine yaw modest while giving the reaching shoulder enough forward travel at full ±140° lock
    // so both hands stay locked at 0.0 mm on Grip_L/R without arm over-extension or wrist-twist clipping.
    const ang = steerAngle || 0;
    const lockAmt = smoothstep(0.35, 1.25, Math.abs(ang));
    const torsoTwist = clamp(ang * 0.135, -0.25, 0.25);
    const spinePitch = (14 + lockAmt * 8.5) * DEG;
    _eB.set(spinePitch, torsoTwist, 0, 'YXZ');
    _qE.setFromEuler(_eB);
    applyDriverDelta('Spine', _qE);
    _eB.set((16 - lockAmt * 6.5) * DEG, -torsoTwist * 0.82, 0, 'YXZ');
    _qE.setFromEuler(_eB);
    applyDriverDelta('neck', _qE);

    for (const side of ['Left', 'Right']) {
      const hb = handBasis[side];
      const sgn = hb.sgn;
      const grip = side === 'Left' ? gripL : gripR;
      const ht = handTargetW[side];
      const specU = SPEC[`${side}UpperArm`];
      const specE = SPEC[`${side}Elbow`];
      const specF = SPEC[`${side}ForeArm`];
      const specH = SPEC[`${side}Hand`];

      // 1. Lock MCP knuckles onto outer-side rubber grip contour (0.0 mm detachment; |x| <= 0.184 m at wheel;
      //    asymmetric rest compensation centers Left & Right symmetrically on Wheel_Static_Body_3).
      const knOff = GRIP_KNUCKLE_OFFSET[side];
      _knuckleW.set(
        grip.x + knOff.x,
        grip.y + knOff.y,
        grip.z + knOff.z
      );
      _knuckleD.copy(_knuckleW).applyQuaternion(_steerQuat).add(_steerPos);

      // 2. Keep the hand rigidly aligned to the wheel grip frame across turns so fingers never swing
      //    into buttons, bezels, thumbwheels, carbon bridge, or paddles when turning to full ±140° lock.
      _e3D.copy(ht.e3w).applyQuaternion(_steerQuat).normalize();
      _palmDirD.copy(_e3D);
      const highAmt = clamp((_knuckleD.y - 0.61) / 0.14, 0, 1);
      const crossAmt = clamp((-_knuckleD.x * sgn) / 0.14, 0, 1);

      const palmLen = hb.palmLen * BODY_SCALE;
      _wristD.copy(_knuckleD).addScaledVector(_palmDirD, -palmLen);

      // Stage A: Keep Hand capsule (wrist -> knuckle) 100% collision-free while capping wheel-space swing
      // tightly (dot >= 0.996, <= 5.1°) so fingers remain strictly locked to the cleared grip pose.
      if (col.staticBVH || col.wheelBVH) {
        let handPen = evalHandPen(_wristD, _knuckleD, specH, _handPush);
        if (handPen > 0.0004) {
          _wristBestD.copy(_wristD);
          _palmBestD.copy(_palmDirD);
          let bestHandPen = handPen;

          for (let it = 0; it < 8 && bestHandPen > 0.0003; it++) {
            let improved = false;
            for (const gain of [1.35, 0.70]) {
              _wristCandD.copy(_wristBestD).addScaledVector(_handPush, gain);
              _palmCandD.copy(_knuckleD).sub(_wristCandD);
              const cl = _palmCandD.length();
              if (cl < 1e-4) continue;
              _palmCandD.divideScalar(cl);
              const dot = clamp(_palmCandD.dot(_e3D), -1, 1);
              if (dot < 0.996) {
                _palmCandD.lerp(_e3D, (0.996 - dot) / (1.0 - dot)).normalize();
              }
              _wristCandD.copy(_knuckleD).addScaledVector(_palmCandD, -palmLen);
              const pTry = evalHandPen(_wristCandD, _knuckleD, specH, _handPush);
              if (pTry < bestHandPen - 1e-5) {
                bestHandPen = pTry;
                _wristBestD.copy(_wristCandD);
                _palmBestD.copy(_palmCandD);
                improved = true;
                break;
              }
            }
            if (!improved) break;
          }
          _wristD.copy(_wristBestD);
          _palmDirD.copy(_palmBestD);
        }
      }

      // 3. Low inward clavicle protraction (tucks shoulders strictly under headrest y < 0.576 & reaches across at full lock)
      let clavYaw = clamp(34 + highAmt * 30 + crossAmt * 30, 20, 78);
      let clavPitch = 9 + highAmt * 4;
      let clavRoll = 17 - highAmt * 4;
      _eB.set(clavPitch * DEG, -sgn * clavYaw * DEG, -sgn * clavRoll * DEG, 'YXZ');
      _qE.setFromEuler(_eB);
      applyDriverDelta(`${side}Shoulder`, _qE);

      const uName = `${side}Arm`;
      const lName = `${side}ForeArm`;
      const L1 = restAxis[uName].len * BODY_SCALE;
      const L2 = restAxis[lName].len * BODY_SCALE;
      getLocalTransformIn(B[uName], driverGroup, _shoulderPos, _shoulderQ);

      // Stage B: Warm-started collision-aware elbow pole selection keeping elbows LOW & tucked inside the opening
      _armPoleNom.set(
        sgn * (-0.34 * (1 - highAmt) - 0.14 * highAmt),
        -0.98,
        -0.12 + 0.18 * highAmt
      ).normalize();

      const maxElbowY = 0.43 + highAmt * 0.04;
      let poleRes = findCollisionFreePole(
        _shoulderPos, _wristD, L1, L2, _armPoleNom,
        -1.25, 0.95, specU, specE, specF, _armPoleSolved, maxElbowY, _lastArmPhi[side], false
      );
      let chainPen = poleRes.pen;
      _lastArmPhi[side] = poleRes.phi;

      // Stage C: If ForeArm/UpperArm/Elbow still grazes tub wall, wheel rim, or halo at extreme lock,
      // gently protract clavicle inward/forward & pivot wrist on its grip sphere while keeping knuckle LOCKED!
      if ((col.staticBVH || col.wheelBVH) && chainPen > 0.0008) {
        for (let it = 0; it < 3 && chainPen > 0.0008; it++) {
          computeTwoBoneMid(_shoulderPos, _wristD, L1, L2, _armPoleSolved, _ikCandMid);
          const penNow = evalLimbChainPen(_shoulderPos, _ikCandMid, _wristD, specU, specE, specF, _swivelPush);
          if (penNow <= 0.0008 || _swivelPush.lengthSq() < 1e-10) break;

          if (Math.abs(_swivelPush.x) > 0.001 && _swivelPush.x * sgn < 0) {
            clavYaw = clamp(clavYaw + 6, 20, 58);
            clavRoll = clamp(clavRoll + 3, 6, 26);
            _eB.set(clavPitch * DEG, -sgn * clavYaw * DEG, -sgn * clavRoll * DEG, 'YXZ');
            _qE.setFromEuler(_eB);
            applyDriverDelta(`${side}Shoulder`, _qE);
            getLocalTransformIn(B[uName], driverGroup, _shoulderPos, _shoulderQ);
          }

          _wristCandD.copy(_wristD).addScaledVector(_swivelPush, 0.95);
          _palmCandD.copy(_knuckleD).sub(_wristCandD);
          const cl = _palmCandD.length();
          if (cl > 1e-4) {
            _palmCandD.divideScalar(cl);
            const dot = clamp(_palmCandD.dot(_e3D), -1, 1);
            if (dot < 0.996) _palmCandD.lerp(_e3D, (0.996 - dot) / (1.0 - dot)).normalize();
            _wristCandD.copy(_knuckleD).addScaledVector(_palmCandD, -palmLen);
            const hPen = evalHandPen(_wristCandD, _knuckleD, specH, null);
            if (hPen <= 0.0015) {
              _wristD.copy(_wristCandD);
              _palmDirD.copy(_palmCandD);
            }
          }

          poleRes = findCollisionFreePole(
            _shoulderPos, _wristD, L1, L2, _armPoleNom,
            -1.35, 1.05, specU, specE, specF, _armPoleSolved, maxElbowY, _lastArmPhi[side], true
          );
          chainPen = poleRes.pen;
          _lastArmPhi[side] = poleRes.phi;
        }
      }

      // Finalize UpperArm & ForeArm bones with collision-free elbow pole
      const lDir = solveTwoBone(uName, lName, _wristD, _armPoleSolved);

      // Stage D: Re-solve Hand & forearm twist split so knuckles remain LOCKED at 0.0 mm on the grips!
      _qHandSwing.setFromUnitVectors(_e3D, _palmDirD);
      _handGoalD.copy(_qHandSwing).multiply(_steerQuat).multiply(ht.qW).multiply(hb.qBasisLocalInv);

      const faBone = B[`${side}ForeArm`];
      const hBone = B[`${side}Hand`];
      getLocalTransformIn(faBone, driverGroup, _vA, _qFA);
      hBone.quaternion.copy(restQ[`${side}Hand`]);
      getLocalTransformIn(hBone, driverGroup, _vA, _qHRest);

      _qDelta.copy(_handGoalD).multiply(_qC.copy(_qHRest).invert());
      _vTwistAxis.set(_qDelta.x, _qDelta.y, _qDelta.z);
      const proj = _vTwistAxis.dot(lDir);
      _qTwist.set(lDir.x * proj, lDir.y * proj, lDir.z * proj, _qDelta.w).normalize();
      if (_qTwist.w < 0) _qTwist.set(-_qTwist.x, -_qTwist.y, -_qTwist.z, -_qTwist.w);
      const signedTwist = 2 * Math.acos(clamp(_qTwist.w, -1, 1)) * (proj >= 0 ? 1 : -1);

      _qD.setFromAxisAngle(lDir, signedTwist * 0.60).multiply(_qFA);
      setQuatIn(faBone, driverGroup, _qD);
      setQuatIn(hBone, driverGroup, _handGoalD);

      applyFingerPose(side, side === 'Left' ? shiftFlickL : shiftFlickR);
    }
  }

  // Zero-GC capsule sampler for live diagnostics & tools/driver-collision.mjs
  const _capA = new THREE.Vector3();
  const _capB = new THREE.Vector3();
  const _capQ = new THREE.Quaternion();
  function sampleCapsules(outArray) {
    for (let i = 0; i < DRIVER_CAPSULE_SPECS.length; i++) {
      const s = DRIVER_CAPSULE_SPECS[i];
      const bnA = B[s.boneA];
      const bnB = B[s.boneB];
      let slot = outArray[i];
      if (!slot) {
        slot = { name: s.name, side: s.side, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, radius: s.radius, ignoreFlags: s.ignoreFlags };
        outArray[i] = slot;
      }
      if (!bnA || !bnB) continue;
      getLocalTransformIn(bnA, driverGroup, _capA, _capQ);
      if (s.boneA === s.boneB) {
        slot.ax = _capA.x; slot.ay = _capA.y; slot.az = _capA.z;
        slot.bx = _capA.x; slot.by = _capA.y; slot.bz = _capA.z;
      } else {
        getLocalTransformIn(bnB, driverGroup, _capB, _capQ);
        slot.ax = _capA.x + (_capB.x - _capA.x) * s.t0;
        slot.ay = _capA.y + (_capB.y - _capA.y) * s.t0;
        slot.az = _capA.z + (_capB.z - _capA.z) * s.t0;
        slot.bx = _capA.x + (_capB.x - _capA.x) * s.t1;
        slot.by = _capA.y + (_capB.y - _capA.y) * s.t1;
        slot.bz = _capA.z + (_capB.z - _capA.z) * s.t1;
      }
      slot.radius = s.radius;
      slot.ignoreFlags = s.ignoreFlags;
    }
    return outArray;
  }

  // -------------------------------------------------------------------------
  // 4. Zero-GC 1D Collision-Solved Pose LUTs (Arms: 141 bins -140°..+140° step 2°;
  //    Legs: 9 bins 0..1 step 0.125 per side). Solved once against the exact BVH,
  //    then slerped in ~0.02 ms/frame during gameplay with identical 0 mm poses!
  // -------------------------------------------------------------------------
  const ARM_LUT_MAX = 2.45; // matches WHEEL_MAX in cockpit/index.js (±140.37°)
  const ARM_LUT_N = 141;
  const ARM_LUT_BONES = [
    'Spine', 'neck',
    'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
    'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  ];
  const armLutData = new Float32Array(ARM_LUT_N * ARM_LUT_BONES.length * 4);
  const armLutFilled = new Uint8Array(ARM_LUT_N);

  const LEG_LUT_N = 9;
  const LEG_LUT_BONES = {
    Left: ['LeftUpLeg', 'LeftLeg', 'LeftFoot'],
    Right: ['RightUpLeg', 'RightLeg', 'RightFoot'],
  };
  const legLutData = {
    Left: new Float32Array(LEG_LUT_N * 3 * 4),
    Right: new Float32Array(LEG_LUT_N * 3 * 4),
  };
  const legLutFilled = {
    Left: new Uint8Array(LEG_LUT_N),
    Right: new Uint8Array(LEG_LUT_N),
  };
  const _qLutA = new THREE.Quaternion();
  const _qLutB = new THREE.Quaternion();

  // Separate the rigid grasp from the carpus. The imported Hand spans the
  // whole wrist-to-knuckle distance, so treating it as one rotating piece
  // forced the wrist into extension just to keep the fingers seated.
  const wristChains = [];
  // SkeletonUtils clones share bind inverses. Never append to the template.
  skinnedMesh.skeleton.boneInverses = skinnedMesh.skeleton.boneInverses.slice();
  for (const side of ['Left', 'Right']) {
    const upper = B[side + 'Arm'], fore = B[side + 'ForeArm'], hand = B[side + 'Hand'];
    const middle = B[side + 'HandMiddle1'];
    const palm = new THREE.Bone();
    palm.name = side + 'HandPalm';
    // The new local origin is the middle MCP. Changing palm orientation
    // about this point cannot change the tracking target or digit lengths.
    palm.position.copy(middle.position);
    for (const child of hand.children.slice()) {
      child.position.sub(palm.position);
      palm.add(child);
    }
    hand.add(palm);
    const handIndex = bones.indexOf(hand);
    const inverse = new THREE.Matrix4().makeTranslation(
      -palm.position.x, -palm.position.y, -palm.position.z
    ).multiply(skinnedMesh.skeleton.boneInverses[handIndex]);
    bones.push(palm);
    skinnedMesh.skeleton.boneInverses.push(inverse);
    wristChains.push({ upper, fore, hand, palm,
      upperLen: restAxis[upper.name].len * BODY_SCALE,
      foreLen: restAxis[fore.name].len * BODY_SCALE });
  }
  skinnedMesh.skeleton.init();

  const shoulder = new THREE.Vector3(), elbow = new THREE.Vector3(), wrist = new THREE.Vector3();
  const knuckle = new THREE.Vector3(), goal = new THREE.Vector3(), elbowGoal = new THREE.Vector3();
  const foreAxis = new THREE.Vector3(), handAxis = new THREE.Vector3(), goalAxis = new THREE.Vector3();
  const elbowPole = new THREE.Vector3(), reach = new THREE.Vector3();
  const upperQ = new THREE.Quaternion(), foreQ = new THREE.Quaternion(), handQ = new THREE.Quaternion();
  const swingQ = new THREE.Quaternion();
  function alignWrists(angle) {
    // Start with the baked, collision-solved shoulder and exact wheel grasp.
    // Solve the two rigid arm segments again, with a wrist on the knuckle's
    // fixed-radius sphere biased toward the incoming forearm direction.
    const turn = smoothstep(0.10, 0.95, Math.abs(angle));
    for (let i = 0; i < wristChains.length; i++) {
      const { upper, fore, hand, palm, upperLen, foreLen } = wristChains[i];
      getLocalTransformIn(upper, driverGroup, shoulder, upperQ);
      getLocalTransformIn(fore, driverGroup, elbow, foreQ);
      getLocalTransformIn(hand, driverGroup, wrist, handQ);
      getLocalTransformIn(palm, driverGroup, knuckle, _qA);
      foreAxis.subVectors(wrist, elbow).normalize();
      handAxis.subVectors(knuckle, wrist);
      const length = handAxis.length();
      handAxis.normalize();
      // The descending hand needs less extension correction. Let its elbow
      // rise as it folds; the opposite arm is reaching up across the wheel.
      const descending = smoothstep(0, 0.68, (i === 0 ? 1 : -1) * Math.sin(angle));
      goalAxis.copy(handAxis).lerp(foreAxis, 0.49 + 0.045 * turn - 0.31 * descending).normalize();
      goal.copy(knuckle).addScaledVector(goalAxis, -length);
      elbowPole.subVectors(elbow, shoulder);
      computeTwoBoneMid(shoulder, goal, upperLen, foreLen, elbowPole, elbowGoal);
      // Swing each link without reintroducing forearm roll; counter-rotate
      // only the palm and digits back into their original wheel grip frame.
      swingQ.setFromUnitVectors(elbowPole.normalize(), reach.subVectors(elbowGoal, shoulder).normalize());
      setQuatIn(upper, driverGroup, swingQ.multiply(upperQ));
      swingQ.setFromUnitVectors(foreAxis, reach.subVectors(goal, elbowGoal).normalize());
      setQuatIn(fore, driverGroup, swingQ.multiply(foreQ));
      swingQ.setFromUnitVectors(handAxis, goalAxis).multiply(handQ);
      setQuatIn(hand, driverGroup, swingQ);
      palm.quaternion.copy(swingQ).invert().multiply(handQ);
    }
  }

  function invalidateLUT() {
    armLutFilled.fill(0);
    legLutFilled.Left.fill(0);
    legLutFilled.Right.fill(0);
  }

  function ensureArmBin(idx, steerNode, gripL, gripR) {
    if (armLutFilled[idx]) return;
    const binAngle = -ARM_LUT_MAX + (idx / (ARM_LUT_N - 1)) * (2 * ARM_LUT_MAX);
    // Solve bin using exact BVH solver (temporarily ignore steerNode.rotation.z so binAngle is exact)
    const savedPos = steerNode ? steerNode.position : null;
    if (savedPos) _steerPos.copy(savedPos);
    else _steerPos.copy(DEFAULT_STEER_POS);
    solveArms(null, gripL, gripR, binAngle, 0, 0);
    const base = idx * ARM_LUT_BONES.length * 4;
    for (let bi = 0; bi < ARM_LUT_BONES.length; bi++) {
      const bn = B[ARM_LUT_BONES[bi]];
      if (!bn) continue;
      const q = bn.quaternion;
      const o = base + bi * 4;
      armLutData[o] = q.x; armLutData[o + 1] = q.y; armLutData[o + 2] = q.z; armLutData[o + 3] = q.w;
    }
    armLutFilled[idx] = 1;
  }

  function loadBakedPoseTable() {
    const tbl = getDecodedPoseTable();
    if (!tbl || tbl.armBins !== ARM_LUT_N || tbl.legBins !== LEG_LUT_N) return false;
    armLutData.set(tbl.arm);
    armLutFilled.fill(1);
    legLutData.Left.set(tbl.legL);
    legLutFilled.Left.fill(1);
    legLutData.Right.set(tbl.legR);
    legLutFilled.Right.fill(1);
    return true;
  }

  function exportPoseTableArrays() {
    return {
      armBins: ARM_LUT_N,
      armMaxRad: ARM_LUT_MAX,
      legBins: LEG_LUT_N,
      arm: armLutData,
      legL: legLutData.Left,
      legR: legLutData.Right,
    };
  }

  let fittedGloves = false;
  function sampleArmLUT(steerNode, gripL, gripR, steerAngle, shiftFlickL, shiftFlickR, updateFingers = true) {
    for (let i = 0; i < wristChains.length; i++) wristChains[i].palm.quaternion.identity();
    // Calibrate once at neutral, even if the first visible frame is at full lock.
    // The normal LUT and finger joints drive every subsequent frame unchanged.
    if (!fittedGloves && updateFingers && skinnedMesh.geometry.attributes.aGlove) {
      fittedGloves = true;
      readArmLUT(steerNode, gripL, gripR, 0, 0, 0, true);
      driverGroup.updateMatrixWorld(true);
      const rim = new THREE.Matrix4().makeRotationX(WHEEL_TILT).setPosition(DEFAULT_STEER_POS);
      rim.premultiply(driverGroup.matrixWorld);
      fitGrippingGloves(skinnedMesh, rim, () => {
        alignWrists(0);
        driverGroup.updateMatrixWorld(true);
      });
    }
    readArmLUT(steerNode, gripL, gripR, steerAngle, shiftFlickL, shiftFlickR, updateFingers);
    if (fittedGloves) alignWrists(steerAngle || 0);
  }

  function readArmLUT(steerNode, gripL, gripR, steerAngle, shiftFlickL, shiftFlickR, updateFingers) {
    const a = clamp(steerAngle || 0, -ARM_LUT_MAX, ARM_LUT_MAX);
    const u = ((a + ARM_LUT_MAX) / (2 * ARM_LUT_MAX)) * (ARM_LUT_N - 1);
    const i0 = Math.min(ARM_LUT_N - 1, Math.max(0, Math.floor(u)));
    const i1 = Math.min(ARM_LUT_N - 1, i0 + 1);
    const t = u - i0;
    if (!armLutFilled[i0]) ensureArmBin(i0, steerNode, gripL, gripR);
    if (i1 !== i0 && !armLutFilled[i1]) ensureArmBin(i1, steerNode, gripL, gripR);

    const stride = ARM_LUT_BONES.length * 4;
    const b0 = i0 * stride;
    const b1 = i1 * stride;
    for (let bi = 0; bi < ARM_LUT_BONES.length; bi++) {
      const bn = B[ARM_LUT_BONES[bi]];
      if (!bn) continue;
      const o0 = b0 + bi * 4;
      if (i0 === i1 || t <= 1e-5) {
        bn.quaternion.set(armLutData[o0], armLutData[o0 + 1], armLutData[o0 + 2], armLutData[o0 + 3]);
      } else {
        const o1 = b1 + bi * 4;
        _qLutA.set(armLutData[o0], armLutData[o0 + 1], armLutData[o0 + 2], armLutData[o0 + 3]);
        _qLutB.set(armLutData[o1], armLutData[o1 + 1], armLutData[o1 + 2], armLutData[o1 + 3]);
        bn.quaternion.copy(_qLutA).slerp(_qLutB, t);
      }
    }
    if (updateFingers) {
      applyFingerPose('Left', shiftFlickL);
      applyFingerPose('Right', shiftFlickR);
    }
  }

  function ensureLegBin(side, idx, pedalBase) {
    if (legLutFilled[side][idx]) return;
    const press = idx / (LEG_LUT_N - 1);
    solveLeg(side, pedalBase, press);
    const names = LEG_LUT_BONES[side];
    const data = legLutData[side];
    const base = idx * 3 * 4;
    for (let bi = 0; bi < 3; bi++) {
      const bn = B[names[bi]];
      if (!bn) continue;
      const q = bn.quaternion;
      const o = base + bi * 4;
      data[o] = q.x; data[o + 1] = q.y; data[o + 2] = q.z; data[o + 3] = q.w;
    }
    legLutFilled[side][idx] = 1;
  }

  function sampleLegLUT(side, pedalBase, press01) {
    const p = clamp(press01 || 0, 0, 1);
    if (side === 'Left') col.brakePress = p;
    else col.throttlePress = p;
    const u = p * (LEG_LUT_N - 1);
    const i0 = Math.min(LEG_LUT_N - 1, Math.max(0, Math.floor(u)));
    const i1 = Math.min(LEG_LUT_N - 1, i0 + 1);
    const t = u - i0;
    ensureLegBin(side, i0, pedalBase);
    if (i1 !== i0) ensureLegBin(side, i1, pedalBase);

    const names = LEG_LUT_BONES[side];
    const data = legLutData[side];
    const b0 = i0 * 12;
    const b1 = i1 * 12;
    for (let bi = 0; bi < 3; bi++) {
      const bn = B[names[bi]];
      if (!bn) continue;
      const o0 = b0 + bi * 4;
      if (i0 === i1 || t <= 1e-5) {
        bn.quaternion.set(data[o0], data[o0 + 1], data[o0 + 2], data[o0 + 3]);
      } else {
        const o1 = b1 + bi * 4;
        _qLutA.set(data[o0], data[o0 + 1], data[o0 + 2], data[o0 + 3]);
        _qLutB.set(data[o1], data[o1 + 1], data[o1 + 2], data[o1 + 3]);
        bn.quaternion.copy(_qLutA).slerp(_qLutB, t);
      }
    }
  }

  function prewarmLUT(steerNode, gripL, gripR, pedalBrake, pedalThrottle) {
    for (let i = 0; i < LEG_LUT_N; i++) {
      ensureLegBin('Left', i, pedalBrake);
      ensureLegBin('Right', i, pedalThrottle);
    }
    for (let i = 0; i < ARM_LUT_N; i++) {
      ensureArmBin(i, steerNode, gripL, gripR);
    }
  }

  function setColliders(next) {
    if (!next) return;
    if (next.staticBVH !== undefined) col.staticBVH = next.staticBVH;
    if (next.wheelBVH !== undefined) col.wheelBVH = next.wheelBVH;
    if (next.pedalBrakeBVH !== undefined) col.pedalBrakeBVH = next.pedalBrakeBVH;
    if (next.pedalBrakePos) col.pedalBrakePos.copy(next.pedalBrakePos);
    if (next.pedalThrottleBVH !== undefined) col.pedalThrottleBVH = next.pedalThrottleBVH;
    if (next.pedalThrottlePos) col.pedalThrottlePos.copy(next.pedalThrottlePos);
    if (next.ignoreShellFront !== undefined) col.ignoreShellFront = next.ignoreShellFront;
    invalidateLUT();
  }

  return {
    skinnedMesh,
    bones: B,
    solveLeg,
    solveArms,
    applyFingerPose,
    sampleLegLUT,
    sampleArmLUT,
    prewarmLUT,
    loadBakedPoseTable,
    exportPoseTableArrays,
    invalidateLUT,
    sampleCapsules,
    setColliders,
    getLocalTransformIn: (bn, outP, outQ) => getLocalTransformIn(bn, driverGroup, outP, outQ),
  };
}

// ---------------------------------------------------------------------------
// Optional static CPU-baked body pose for nearest AI cars (zero decimation,
// zero per-frame skinning cost; shares one cached BufferGeometry).
// ---------------------------------------------------------------------------
async function getBakedStaticBody() {
  if (_cachedStaticBodyGeo && _cachedStaticBodyMat) {
    return { geometry: _cachedStaticBodyGeo, material: _cachedStaticBodyMat };
  }
  const gltf = await loadBodyTemplate();
  const tempGroup = new THREE.Group();
  const bodyClone = cloneSkeleton(gltf.scene);
  tempGroup.add(bodyClone);
  const rig = createRuntimeBodyRig(bodyClone, tempGroup);
  rig.loadBakedPoseTable();
  rig.sampleLegLUT('Left', DEFAULT_PEDAL_BRAKE, 0);
  rig.sampleLegLUT('Right', DEFAULT_PEDAL_THROTTLE, 0.35);
  rig.sampleArmLUT(null, DEFAULT_GRIP_L, DEFAULT_GRIP_R, 0, 0, 0, true);
  tempGroup.updateMatrixWorld(true);
  rig.skinnedMesh.skeleton.update();

  const sm = rig.skinnedMesh;
  const srcGeo = sm.geometry;
  const dstGeo = new THREE.BufferGeometry();
  const pos = srcGeo.attributes.position;
  const nrm = srcGeo.attributes.normal;
  const si = srcGeo.attributes.skinIndex;
  const sw = srcGeo.attributes.skinWeight;
  const n = pos.count;
  const outPos = new Float32Array(n * 3);
  const outNrm = nrm ? new Float32Array(n * 3) : null;

  const skel = sm.skeleton;
  const boneMats = skel.bones.map((bn, i) =>
    new THREE.Matrix4().multiplyMatrices(bn.matrixWorld, skel.boneInverses[i])
  );
  const vBind = new THREE.Vector3();
  const vSk = new THREE.Vector3();
  const vTmp = new THREE.Vector3();
  const nBind = new THREE.Vector3();
  const nSk = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    vBind.fromBufferAttribute(pos, i).applyMatrix4(sm.bindMatrix);
    vSk.set(0, 0, 0);
    if (outNrm) {
      nBind.fromBufferAttribute(nrm, i).transformDirection(sm.bindMatrix);
      nSk.set(0, 0, 0);
    }
    for (let j = 0; j < 4; j++) {
      const wt = sw.getComponent(i, j);
      if (wt > 0) {
        const bm = boneMats[si.getComponent(i, j)];
        vTmp.copy(vBind).applyMatrix4(bm);
        vSk.addScaledVector(vTmp, wt);
        if (outNrm) {
          nTmp.copy(nBind).transformDirection(bm);
          nSk.addScaledVector(nTmp, wt);
        }
      }
    }
    const o = i * 3;
    outPos[o] = vSk.x; outPos[o + 1] = vSk.y; outPos[o + 2] = vSk.z;
    if (outNrm) {
      nSk.normalize();
      outNrm[o] = nSk.x; outNrm[o + 1] = nSk.y; outNrm[o + 2] = nSk.z;
    }
  }

  dstGeo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  if (outNrm) dstGeo.setAttribute('normal', new THREE.BufferAttribute(outNrm, 3));
  if (srcGeo.attributes.uv) dstGeo.setAttribute('uv', srcGeo.attributes.uv.clone());
  if (srcGeo.index) dstGeo.setIndex(srcGeo.index.clone());
  dstGeo.computeBoundingSphere();

  const srcMat = Array.isArray(sm.material) ? sm.material[0] : sm.material;
  const mat = srcMat ? srcMat.clone() : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  mat.metalness = 0.0;
  mat.roughness = 1.0;

  _cachedStaticBodyGeo = dstGeo;
  _cachedStaticBodyMat = mat;
  return { geometry: dstGeo, material: mat };
}

let _extPackPromise = null;
let _extPack = null;
const _extTeamBodyMats = new Map();
const _extTeamMidMats = new Map();
const _extColorTmp = new THREE.Color();

function _colorToSrgbBytes(hexOrColor, fallbackHex) {
  _extColorTmp.set(hexOrColor ?? fallbackHex);
  const rgb = { r: 0, g: 0, b: 0 };
  _extColorTmp.getRGB(rgb, THREE.SRGBColorSpace);
  return [
    Math.max(0, Math.min(255, Math.round(rgb.r * 255))),
    Math.max(0, Math.min(255, Math.round(rgb.g * 255))),
    Math.max(0, Math.min(255, Math.round(rgb.b * 255))),
  ];
}

function _getExtHardwareMaterial() {
  if (_extPack && _extPack.hardwareMat) return _extPack.hardwareMat;
  // 4x1 roughness/metalness LUT mapped to UV0:
  //   0 (u=0.125): visor glossy smoked mirror (R=0.09, M=0.88)
  //   1 (u=0.375): steering wheel carbon faceplate (R=0.38, M=0.18)
  //   2 (u=0.625): steering wheel rubber grips (R=0.88, M=0.02)
  //   3 (u=0.875): Zylon brow strip (R=0.42, M=0.12)
  const data = new Uint8Array([
    255, Math.round(0.09 * 255), Math.round(0.88 * 255), 255,
    255, Math.round(0.38 * 255), Math.round(0.18 * 255), 255,
    255, Math.round(0.88 * 255), Math.round(0.02 * 255), 255,
    255, Math.round(0.42 * 255), Math.round(0.12 * 255), 255,
  ]);
  const rmTex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  rmTex.colorSpace = THREE.NoColorSpace;
  rmTex.magFilter = THREE.NearestFilter;
  rmTex.minFilter = THREE.NearestFilter;
  rmTex.generateMipmaps = false;
  rmTex.flipY = false;
  rmTex.needsUpdate = true;

  const mat = new THREE.MeshPhysicalMaterial({
    name: 'driver_ext_hardware',
    color: 0xffffff,
    vertexColors: true,
    roughness: 1.0,
    metalness: 1.0,
    roughnessMap: rmTex,
    metalnessMap: rmTex,
    clearcoat: 0.18,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.05,
  });
  return mat;
}

// On the exterior driver UV0 selects a finish, not a place on the helmet.
// Add one shared strip chart to the glass vertices only. No extra mesh, draw
// or texture: the visor samples the helmet skin, including late logo uploads.
function mapExteriorStrip(mesh, project) {
  const g = mesh.geometry, { position, uv } = g.attributes;
  const a = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  const origin = mesh.position.clone().sub(HELMET_POS);
  for (let i = 0; i < a.count; i++) {
    if (uv.getX(i) >= 0.25) { a.setZ(i, 2); continue; }
    a.setXYZ(i, ...project(position.getX(i) + origin.x, position.getY(i) + origin.y, position.getZ(i) + origin.z));
  }
  g.setAttribute('visorSkin', a);
}

const stripMaterials = new WeakMap();
function exteriorHardware(mesh, skin) {
  const base = _extPack.hardwareMat;
  if (!skin || !mesh.geometry.attributes.visorSkin) return base;
  if (stripMaterials.has(skin)) return stripMaterials.get(skin);
  const mat = base.clone();
  mat.customProgramCacheKey = () => 'driver-exterior-strip';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uHelmetSkin = { value: skin };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 visorSkin; varying vec3 vStrip;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStrip = visorSkin;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uHelmetSkin; varying vec3 vStrip;')
      .replace('#include <color_fragment>', `#include <color_fragment>
float strip = 1.0 - smoothstep(0.96, 1.04, vStrip.z);
diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uHelmetSkin, vStrip.xy).rgb, strip);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.30, strip);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - strip;');
  };
  stripMaterials.set(skin, mat);
  function release() {
    skin.removeEventListener('dispose', release);
    stripMaterials.delete(skin);
    mat.dispose();
  }
  skin.addEventListener('dispose', release);
  return mat;
}

function _getExtTeamBodyMaterial(suitColor, gloveColor, harnessColor, withNormal = true) {
  const sRGB = _colorToSrgbBytes(suitColor, '#cc1f26');
  const gRGB = _colorToSrgbBytes(gloveColor, '#1f232b');
  const hRGB = _colorToSrgbBytes(harnessColor, '#171a22');
  const key = `${sRGB[0]},${sRGB[1]},${sRGB[2]}|${gRGB[0]},${gRGB[1]},${gRGB[2]}|${hRGB[0]},${hRGB[1]},${hRGB[2]}`;
  const cache = withNormal ? _extTeamBodyMats : _extTeamMidMats;
  const cached = cache.get(key);
  if (cached) return cached;

  // Reuse the 4x1 team palette DataTexture between LOD0 and LOD1 materials for this team
  const sibling = (withNormal ? _extTeamMidMats : _extTeamBodyMats).get(key);
  let palTex = sibling ? sibling.map : null;
  if (!palTex) {
    // 4x1 palette bound to UV1 (channel = 1):
    //   0: suit primary, 1: glove, 2: harness straps, 3: dark carbon HANS / balaclava neck / mid-LOD visor
    const bytes = new Uint8Array([
      sRGB[0], sRGB[1], sRGB[2], 255,
      gRGB[0], gRGB[1], gRGB[2], 255,
      hRGB[0], hRGB[1], hRGB[2], 255,
      20, 23, 30, 255,
    ]);
    palTex = new THREE.DataTexture(bytes, 4, 1, THREE.RGBAFormat);
    palTex.colorSpace = THREE.SRGBColorSpace;
    palTex.magFilter = THREE.NearestFilter;
    palTex.minFilter = THREE.NearestFilter;
    palTex.generateMipmaps = false;
    palTex.flipY = false;
    palTex.channel = 1;
    palTex.needsUpdate = true;
  }

  const mat = new THREE.MeshStandardMaterial({
    name: withNormal ? 'driver_ext_body' : 'driver_mid_body',
    color: 0xffffff,
    map: palTex,
    normalMap: withNormal && _extPack ? _extPack.bodyNormalMap : null,
    normalScale: new THREE.Vector2(0.35, 0.35),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.80,
  });
  cache.set(key, mat);
  return mat;
}

const _extFallbackHelmetMats = new Map();
function _getFallbackHelmetMat(colorHex) {
  const key = String(colorHex || '#d0d4dc');
  let m = _extFallbackHelmetMats.get(key);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({
      name: 'helmet',
      color: new THREE.Color(key),
      metalness: 0.08,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.25,
    });
    _extFallbackHelmetMats.set(key, m);
  }
  return m;
}

function resolveGloveAppearance(cfg, team = null, fallbackSuit = '#cc1f26', fallbackGlove = '#1e222a') {
  const activeTeam = (cfg && cfg.team) || team || null;
  const p = (cfg && cfg.palette) || null;
  const fallbackPal = {
    primary: (p && p.primary) || (cfg && (cfg.suitColor ?? cfg.suit)) || (activeTeam && activeTeam.color) || fallbackSuit,
    secondary: (p && (p.secondary || p.trim)) || (activeTeam && (activeTeam.color2 || activeTeam.trim)) || '#f2f4f7',
    accent: (p && (p.accent || p.secondary)) || (activeTeam && (activeTeam.accent || activeTeam.color2)) || '#ffd500',
    glove: (p && p.glove) || (cfg && (cfg.gloveColor ?? cfg.glove)) || fallbackGlove,
  };
  const palette = resolveTeamGlovePalette(activeTeam || p || fallbackPal, fallbackPal);
  const brand = (cfg && cfg.gloveBrand !== undefined) ? cfg.gloveBrand : palette.brand;
  const logo = brand ? paintGloveLogoTexture(activeTeam, brand, palette.panelHex) : null;
  return {
    palette,
    brand: brand || null,
    logoTex: logo ? logo.texture : null,
    logoReady: logo ? logo.ready : null,
  };
}

/**
 * Loads the hero helmet geometry & node hierarchy from driver.glb once for reuse in showroom/preview.
 */
export async function loadHeroHelmetModel() {
  const gearGltf = await loadGearTemplate();
  const helmetNode = gearGltf.scene.getObjectByName('Helmet') || gearGltf.scene.getObjectByName('Helmet_Geo');
  return helmetNode ? helmetNode.clone(true) : gearGltf.scene.clone(true);
}

/**
 * Creates a standalone hero helmet instance with driver.glb materials and setLivery() support.
 */
export async function createHeroHelmet(opts = {}) {
  const { mats = null, helmetMap = null, helmetMat = null, helmetMatte = false } = opts;
  const gearGltf = await loadGearTemplate();
  const root = new THREE.Group();
  root.name = 'hero-helmet';
  const ownedMaterials = [];
  const ownedTextures = [];
  const src = gearGltf.scene.getObjectByName('Helmet') || gearGltf.scene.getObjectByName('Helmet_Geo');
  const clone = src ? src.clone(true) : gearGltf.scene.clone(true);
  clone.position.set(0, 0, 0);
  root.add(clone);
  const { applyHelmetAppearance } = bindGearMaterials(root, { mats, ownedMaterials, ownedTextures });
  if (helmetMat || helmetMap) {
    applyHelmetAppearance({ helmetMat, helmetMap, helmetMatte });
  }
  return {
    group: root,
    setLivery(cfg = {}) {
      if (cfg && (cfg.helmetMat || cfg.helmetMap)) {
        applyHelmetAppearance({
          helmetMat: cfg.helmetMat,
          helmetMap: cfg.helmetMap,
          helmetMatte: cfg.helmetMatte,
        });
      }
    },
    dispose() {
      for (const m of ownedMaterials) m.dispose();
      for (const t of ownedTextures) t.dispose();
    },
  };
}

/**
 * Preloads assets/models/parts/driver_lod1.glb once and extracts shared static geometries &
 * textures for all 22 cars (rivals LOD0/LOD1/LOD2 + player exterior chase/nose proxy).
 */
export async function loadExteriorDriverAssets() {
  if (_extPack) return _extPack;
  if (!_extPackPromise) {
    _extPackPromise = Promise.all([loadLOD1Template(), getHelmetModule()]).then(([gltf, helmet]) => {
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      const findMesh = (name) => {
        let found = null;
        root.traverse((o) => { if (!found && o.isMesh && o.name === name) found = o; });
        return found;
      };
      const mHelmet0 = findMesh('DriverExt_Helmet');
      const mBody0 = findMesh('DriverExt_Body');
      const mVisorWheel0 = findMesh('DriverExt_VisorWheel');
      const mVisor0 = findMesh('DriverExt_Visor');
      const mHelmet1 = findMesh('DriverMid_Helmet');
      const mShoulders1 = findMesh('DriverMid_Shoulders');
      const mHelmet2 = findMesh('DriverFar_Helmet');

      if (!mHelmet0 || !mBody0 || !mVisorWheel0) {
        console.warn('[cockpit/driver] driver_lod1.glb missing expected DriverExt_* meshes');
        return null;
      }

      const bodyNormalMap = mBody0.material && mBody0.material.normalMap ? mBody0.material.normalMap : null;
      if (bodyNormalMap) {
        bodyNormalMap.channel = 0;
        bodyNormalMap.needsUpdate = true;
      }

      // Clone DriverExt_Body geometry once at load time, slim its gloves & split into [suit, glove] groups
      // while keeping driver_lod1.glb byte-identical on disk and staying within LOD0 3-mesh draw budget.
      const extBodyGeo = mBody0.geometry.clone();
      extBodyGeo.userData = {};
      reshapeExtGloves(extBodyGeo);
      if (helmet && helmet.exteriorStripUV) {
        mapExteriorStrip(mVisorWheel0, helmet.exteriorStripUV);
        if (mVisor0) mapExteriorStrip(mVisor0, helmet.exteriorStripUV);
      }

      _extPack = {
        extHelmetGeo: mHelmet0.geometry,
        extHelmetPos: mHelmet0.position.clone(),
        extBodyGeo,
        extVisorWheelGeo: mVisorWheel0.geometry,
        extVisorGeo: mVisor0 ? mVisor0.geometry : null,
        extVisorPos: mVisor0 ? mVisor0.position.clone() : mHelmet0.position.clone(),
        midHelmetGeo: mHelmet1 ? mHelmet1.geometry : mHelmet0.geometry,
        midHelmetPos: mHelmet1 ? mHelmet1.position.clone() : mHelmet0.position.clone(),
        midShouldersGeo: mShoulders1 ? mShoulders1.geometry : null,
        farHelmetGeo: mHelmet2 ? mHelmet2.geometry : (mHelmet1 ? mHelmet1.geometry : mHelmet0.geometry),
        farHelmetPos: mHelmet2 ? mHelmet2.position.clone() : mHelmet0.position.clone(),
        bodyNormalMap,
        hardwareMat: _getExtHardwareMaterial(),
      };
      return _extPack;
    }).catch((err) => {
      console.warn('[cockpit/driver] failed loading exterior driver pack:', err);
      _extPackPromise = null;
      return null;
    });
  }
  return _extPackPromise;
}

export function hasExteriorDriverAssets() {
  return !!_extPack;
}

/**
 * Synchronously builds the 3 static rival-driver LOD subtrees from the shared cached pack:
 *   - lod0: <= 9k tris, 3 draws (DriverExt_Helmet + DriverExt_Body + DriverExt_VisorWheel)
 *   - lod1: <= 2.1k tris, 2 draws (DriverMid_Helmet + DriverMid_Shoulders)
 *   - lod2: <= 320 tris, 1 draw  (DriverFar_Helmet)
 * Zero skinning, zero per-frame CPU cost, shared BufferGeometry across all 22 cars.
 */
export function createRivalDriverSlots(opts = {}) {
  if (!_extPack) return null;
  const { team = {} } = opts;
  const p = _extPack;

  const initSuit = team.color || '#cc1f26';
  const initGlove = team.accent || team.color2 || '#1f232b';
  const initHarness = '#171a22';
  const initBodyMat = _getExtTeamBodyMaterial(initSuit, initGlove, initHarness, true);
  const initMidMat = _getExtTeamBodyMaterial(initSuit, initGlove, initHarness, false);
  const initGloveApp = resolveGloveAppearance(null, team, initSuit, initGlove);
  const initGloveMat = getGloveMaterial(initGloveApp.palette, { resolution: 256, logoTex: initGloveApp.logoTex });
  const initHelmetMat = _getFallbackHelmetMat(team.color || '#d0d4dc');

  const tagMesh = (m) => {
    m.castShadow = false;
    m.receiveShadow = true;
    m.userData.noSunShadow = true;
    m.userData.driverBody = true;
    return m;
  };

  // LOD0 (nearest rival: helmet + posed seated body [suit, glove] + visor + Wheel_ExteriorProxy = 3 meshes)
  const lod0 = new THREE.Group();
  lod0.name = 'rival-driver-lod0';
  const h0 = tagMesh(new THREE.Mesh(p.extHelmetGeo, initHelmetMat));
  h0.name = 'DriverExt_Helmet';
  h0.position.copy(p.extHelmetPos);
  const b0 = tagMesh(new THREE.Mesh(p.extBodyGeo, [initBodyMat, initGloveMat]));
  b0.name = 'DriverExt_Body';
  const vw0 = tagMesh(new THREE.Mesh(p.extVisorWheelGeo, p.hardwareMat));
  vw0.name = 'DriverExt_VisorWheel';
  lod0.add(h0, b0, vw0);

  // LOD1 (middle rival: helmet + shoulders/HANS/visor = 2 draws)
  const lod1 = new THREE.Group();
  lod1.name = 'rival-driver-lod1';
  const h1 = tagMesh(new THREE.Mesh(p.midHelmetGeo, initHelmetMat));
  h1.name = 'DriverMid_Helmet';
  h1.position.copy(p.midHelmetPos);
  lod1.add(h1);
  let s1 = null;
  if (p.midShouldersGeo) {
    s1 = tagMesh(new THREE.Mesh(p.midShouldersGeo, initMidMat));
    s1.name = 'DriverMid_Shoulders';
    lod1.add(s1);
  }

  // LOD2 (far rival: helmet alone = 1 draw)
  const lod2 = new THREE.Group();
  lod2.name = 'rival-driver-lod2';
  const h2 = tagMesh(new THREE.Mesh(p.farHelmetGeo, initHelmetMat));
  h2.name = 'DriverFar_Helmet';
  h2.position.copy(p.farHelmetPos);
  lod2.add(h2);

  // LOD3 (distant rival: same lightweight 1-draw helmet so every visible rival always shows its driver)
  const lod3 = new THREE.Group();
  lod3.name = 'rival-driver-lod3';
  const h3 = tagMesh(new THREE.Mesh(p.farHelmetGeo, initHelmetMat));
  h3.name = 'DriverFar_Helmet';
  h3.position.copy(p.farHelmetPos);
  lod3.add(h3);

  let appliedKey = '';
  let b0SuitMat = initBodyMat;
  function setLivery(cfg = {}) {
    if (!cfg) return;
    const suitCol = cfg.suitColor ?? cfg.suit ?? initSuit;
    const gloveCol = cfg.gloveColor ?? cfg.glove ?? initGlove;
    const hKey = cfg.helmetMat ? cfg.helmetMat.uuid : (cfg.helmetMap ? cfg.helmetMap.uuid : '');
    const sKey = cfg.suitKey || '';
    const glvApp = resolveGloveAppearance(cfg, team, suitCol, gloveCol);
    const key = `${suitCol}|${gloveCol}|${glvApp.palette.baseHex}|${glvApp.brand || ''}|${sKey}|${hKey}`;
    if (key === appliedKey) return;
    appliedKey = key;

    const gMat = getGloveMaterial(glvApp.palette, { resolution: 256, logoTex: glvApp.logoTex });
    if (typeof cfg.applyExtSuit === 'function') {
      b0.material = b0SuitMat;
      cfg.applyExtSuit(b0, true);
      b0SuitMat = b0.material;
      b0.material = [b0SuitMat, gMat];
      if (s1) cfg.applyExtSuit(s1, false);
    } else {
      b0SuitMat = _getExtTeamBodyMaterial(suitCol, gloveCol, initHarness, true);
      b0.material = [b0SuitMat, gMat];
      if (s1) s1.material = _getExtTeamBodyMaterial(suitCol, gloveCol, initHarness, false);
    }

    if (cfg.helmetMat || cfg.helmetMap) vw0.material = exteriorHardware(vw0, cfg.helmetMat?.map || cfg.helmetMap);
    if (cfg.helmetMat) {
      if (cfg.helmetMat.map) {
        cfg.helmetMat.map.flipY = false;
      }
      h0.material = cfg.helmetMat;
      h1.material = cfg.helmetMat;
      h2.material = cfg.helmetMat;
      h3.material = cfg.helmetMat;
    } else if (cfg.helmetMap) {
      cfg.helmetMap.flipY = false;
      cfg.helmetMap.colorSpace = THREE.SRGBColorSpace;
      cfg.helmetMap.needsUpdate = true;
      const hm = _getFallbackHelmetMat('#ffffff').clone();
      hm.map = cfg.helmetMap;
      hm.needsUpdate = true;
      h0.material = hm;
      h1.material = hm;
      h2.material = hm;
      h3.material = hm;
    }
  }

  // Mark all 4 LOD roots so livery.js applyLivery() themes them cleanly via driverLiveryFor()
  for (const grp of [lod0, lod1, lod2, lod3]) {
    grp.userData.driverBody = true;
    grp.userData.setLivery = setLivery;
  }

  return { lod0, lod1, lod2, lod3, setLivery };
}

// ---------------------------------------------------------------------------
// Main hero driver builder (driven car)
// ---------------------------------------------------------------------------
export async function buildDriver(opts = {}) {
  const { mats, quality = 'high', team = {}, driver = null, car = null, steer = null, wheel = null } = opts;
  const driverInfo = driver || car?.driver || team?.drivers?.[0] || { code: 'PER', num: 1, name: 'Driver' };
  const teamInfo = team || car?.team || {};

  const [bodyGltf, gearGltf, extPack] = await Promise.all([
    loadBodyTemplate(),
    loadGearTemplate(),
    loadExteriorDriverAssets().catch(() => null),
  ]);

  const group = new THREE.Group();
  group.name = 'drive-driver';

  const ownedMaterials = [];
  const ownedTextures = [];

  // 1. Untouched rigged driver body (byte-identical driver_body.glb on disk) — load-time glove shaping
  //    & 2-group [suit, glove] split used ONLY in cockpit & T-cam (+1 draw call for player hands).
  const bodyRoot = cloneSkeleton(bodyGltf.scene);
  bodyRoot.name = 'driver-body-untouched';
  group.add(bodyRoot);

  const rig = createRuntimeBodyRig(bodyRoot, group);
  // BufferGeometry.clone() shallow-copies userData by reference in Three.js r160.
  // Detach userData so load-time glove/suit tags never pollute the cached bodyGltf template across sessions.
  const bodyGeo = rig.skinnedMesh.geometry.clone();
  bodyGeo.userData = {};
  rig.skinnedMesh.geometry = bodyGeo;
  const gloveInfo = reshapeRigGloves(rig.skinnedMesh);
  const colorMasks = buildBodyColorMasks(rig.skinnedMesh, gloveInfo);
  const rigSuitMat = prepareUntouchedBodyMaterial(rig.skinnedMesh, ownedMaterials);
  const initGloveApp = resolveGloveAppearance(null, teamInfo, teamInfo.color || '#cc1f26', teamInfo.accent || '#1f232b');
  const initRigGloveMat = getGloveMaterial(initGloveApp.palette, {
    resolution: 1024,
    logoTex: initGloveApp.logoTex,
  });
  applySleeveFabric(rig.skinnedMesh, rigSuitMat, initRigGloveMat.userData.gloveUniforms.uNomexKnit);
  rig.skinnedMesh.material = [rigSuitMat, initRigGloveMat];

  // 2. Gear-only safety equipment (Helmet, HANS_Device, Harness_6Pt) — used ONLY in cockpit & T-cam
  const gearRoot = gearGltf.scene.clone(true);
  gearRoot.name = 'driver-gear';
  group.add(gearRoot);

  const { applyHelmetAppearance } = bindGearMaterials(gearRoot, { mats, ownedMaterials, ownedTextures });

  const helmetNode = gearRoot.getObjectByName('Helmet') || gearRoot.getObjectByName('Helmet_Geo');
  const helmetPivot = new THREE.Group();
  helmetPivot.name = 'driver-helmet-pivot';
  helmetPivot.position.copy(HELMET_POS);
  group.add(helmetPivot);
  if (helmetNode) {
    const offset = helmetNode.position.clone().sub(HELMET_POS);
    helmetNode.parent?.remove(helmetNode);
    helmetNode.position.copy(offset);
    helmetPivot.add(helmetNode);
  }

  // 2b. Light static exterior proxy (~7.5k tris, 3 draws, 0 skinning) — used in chase, nose, and outside views.
  // Keeps full 112k rigged driver strictly for cockpit & T-cam (wheel.js renders the rotating Wheel_ExteriorProxy).
  let extGroup = null;
  let extHelmetPivot = null;
  let extHelmetMesh = null;
  let extVisorMesh = null;
  let extBodyMesh = null;
  let extBodySuitMat = null;
  if (extPack && extPack.extHelmetGeo && extPack.extBodyGeo) {
    extGroup = new THREE.Group();
    extGroup.name = 'driver-ext-proxy';
    extGroup.visible = false;
    group.add(extGroup);

    extHelmetPivot = new THREE.Group();
    extHelmetPivot.name = 'driver-ext-helmet-pivot';
    extHelmetPivot.position.copy(HELMET_POS);
    extGroup.add(extHelmetPivot);

    extHelmetMesh = new THREE.Mesh(extPack.extHelmetGeo, _getFallbackHelmetMat(teamInfo.color || '#d0d4dc'));
    extHelmetMesh.name = 'DriverExt_Helmet';
    extHelmetMesh.position.copy(extPack.extHelmetPos).sub(HELMET_POS);
    extHelmetMesh.castShadow = true;
    extHelmetMesh.receiveShadow = true;
    extHelmetMesh.userData.driverBody = true;
    extHelmetPivot.add(extHelmetMesh);

    if (extPack.extVisorGeo) {
      extVisorMesh = new THREE.Mesh(extPack.extVisorGeo, extPack.hardwareMat);
      extVisorMesh.name = 'DriverExt_Visor';
      extVisorMesh.position.copy(extPack.extVisorPos).sub(HELMET_POS);
      extVisorMesh.castShadow = false;
      extVisorMesh.receiveShadow = true;
      extVisorMesh.userData.shadow = false;
      extVisorMesh.userData.driverBody = true;
      extHelmetPivot.add(extVisorMesh);
    }

    extBodySuitMat = _getExtTeamBodyMaterial(teamInfo.color || '#cc1f26', teamInfo.accent || '#1f232b', '#171a22', true);
    const initExtGloveMat = getGloveMaterial(initGloveApp.palette, {
      resolution: 256,
      logoTex: initGloveApp.logoTex,
    });
    extBodyMesh = new THREE.Mesh(
      extPack.extBodyGeo,
      [extBodySuitMat, initExtGloveMat]
    );
    extBodyMesh.name = 'DriverExt_Body';
    extBodyMesh.castShadow = false;
    extBodyMesh.receiveShadow = true;
    extBodyMesh.userData.shadow = false;
    extBodyMesh.userData.driverBody = true;
    extGroup.add(extBodyMesh);
  }

  // 3. Livery hook (agreed contract with js/drive/look/livery.js)
  const state = {
    suitColor: teamInfo.color || '#cc1f26',
    gloveColor: teamInfo.accent || '#1f232b',
    bootColor: '#1a1d24',
    view: 'chase',
    shiftTimerL: 0,
    shiftTimerR: 0,
    headYaw: 0,
    headRoll: 0,
    headPitch: 0,
    pedalsResolved: false,
    collidersBuilt: false,
    pedalBrake: DEFAULT_PEDAL_BRAKE.clone(),
    pedalThrottle: DEFAULT_PEDAL_THROTTLE.clone(),
    lastAngle: NaN,
    lastFlickL: NaN,
    lastFlickR: NaN,
    lastBrake: NaN,
    lastThrottle: NaN,
    liveryHandle: null,
  };

  let activeTeamRef = teamInfo;
  let lastGloveLogoReady = initGloveApp.logoReady || null;
  let disposed = false;

  function setLivery(cfg = {}) {
    if (!cfg || disposed) return;
    if (cfg.team) activeTeamRef = cfg.team;
    const nextSuit = cfg.suitColor ?? cfg.suit;
    const nextGlove = cfg.gloveColor ?? cfg.glove;
    const nextBoot = cfg.bootColor ?? cfg.boot;
    if (nextSuit != null) state.suitColor = nextSuit;
    if (nextGlove != null) state.gloveColor = nextGlove;
    if (nextBoot != null) state.bootColor = nextBoot;
    const glvApp = resolveGloveAppearance(cfg, activeTeamRef, state.suitColor, state.gloveColor);
    if (glvApp.logoReady) lastGloveLogoReady = glvApp.logoReady;
    const rigGloveMat = getGloveMaterial(glvApp.palette, { resolution: 1024, logoTex: glvApp.logoTex });
    if (typeof cfg.applyRigSuit === 'function') {
      rig.skinnedMesh.material = rigSuitMat;
      cfg.applyRigSuit(rig.skinnedMesh, colorMasks);
      rig.skinnedMesh.material = [rigSuitMat, rigGloveMat];
    } else {
      applyBodyVertexColors(colorMasks, state.suitColor, state.gloveColor, state.bootColor);
      rig.skinnedMesh.material = [rigSuitMat, rigGloveMat];
    }
    if (extBodyMesh) {
      const extGloveMat = getGloveMaterial(glvApp.palette, { resolution: 256, logoTex: glvApp.logoTex });
      if (typeof cfg.applyExtSuit === 'function') {
        extBodyMesh.material = extBodySuitMat;
        cfg.applyExtSuit(extBodyMesh, true);
        extBodySuitMat = extBodyMesh.material;
        extBodyMesh.material = [extBodySuitMat, extGloveMat];
      } else {
        extBodySuitMat = _getExtTeamBodyMaterial(state.suitColor, state.gloveColor, '#171a22', true);
        extBodyMesh.material = [extBodySuitMat, extGloveMat];
      }
    }
    if (cfg.helmetMat || cfg.helmetMap) {
      if (extVisorMesh) extVisorMesh.material = exteriorHardware(extVisorMesh, cfg.helmetMat?.map || cfg.helmetMap);
      applyHelmetAppearance({
        helmetMat: cfg.helmetMat,
        helmetMap: cfg.helmetMap,
        helmetMatte: cfg.helmetMatte,
      });
      if (extHelmetMesh) {
        if (cfg.helmetMat) {
          if (cfg.helmetMat.map) cfg.helmetMat.map.flipY = false;
          extHelmetMesh.material = cfg.helmetMat;
        } else if (cfg.helmetMap) {
          const hm = _getFallbackHelmetMat('#ffffff').clone();
          hm.map = cfg.helmetMap;
          if (cfg.helmetMatte != null) {
            hm.roughness = cfg.helmetMatte ? 0.52 : 0.20;
            hm.clearcoat = cfg.helmetMatte ? 0.15 : 1.0;
            hm.clearcoatRoughness = cfg.helmetMatte ? 0.40 : 0.07;
          }
          hm.needsUpdate = true;
          ownedMaterials.push(hm);
          extHelmetMesh.material = hm;
        }
      }
    }
  }

  group.userData.setLivery = setLivery;
  group.userData.driverBody = true;

  applyBodyVertexColors(colorMasks, state.suitColor, state.gloveColor, state.bootColor);

  const liveryMod = await getLiveryModule();
  let liveryApplied = false;
  let liveryReady = Promise.resolve();
  if (liveryMod && typeof liveryMod.driverLiveryFor === 'function') {
    try {
      const dl = liveryMod.driverLiveryFor(teamInfo, driverInfo, { quality });
      state.liveryHandle = dl;
      setLivery(dl);
      if (dl.ready && typeof dl.ready.then === 'function') {
        liveryReady = Promise.all([
          dl.ready.then(() => { if (!disposed) setLivery(dl); }).catch(() => {}),
          lastGloveLogoReady ? lastGloveLogoReady.catch(() => {}) : Promise.resolve(),
        ]).then(() => {});
      } else if (lastGloveLogoReady) {
        liveryReady = lastGloveLogoReady.catch(() => {}).then(() => {});
      }
      liveryApplied = true;
    } catch (err) {
      console.warn('[cockpit/driver] driverLiveryFor fallback:', err);
      if (typeof liveryMod.driverColorsFor === 'function') {
        try { setLivery(liveryMod.driverColorsFor(teamInfo, driverInfo)); } catch { /* ignore */ }
      }
    }
  }
  if (!liveryApplied) {
    const helmetMod = await getHelmetModule();
    if (helmetMod && typeof helmetMod.paintHelmetSkin === 'function') {
      try {
        const res = helmetMod.paintHelmetSkin(driverInfo, teamInfo, 1024, { model: true });
        const canvas = res?.canvas || res;
        if (canvas) {
          const tex = new THREE.CanvasTexture(canvas);
          tex.flipY = false;
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.needsUpdate = true;
          ownedTextures.push(tex);
          setLivery({ helmetMap: tex, helmetMatte: !!res?.matte });
        }
      } catch (err) {
        console.warn('[cockpit/driver] helmet skin paint fallback:', err);
      }
    }
  }

  const gripL = (wheel && wheel.grip && wheel.grip.L) ? wheel.grip.L : DEFAULT_GRIP_L;
  const gripR = (wheel && wheel.grip && wheel.grip.R) ? wheel.grip.R : DEFAULT_GRIP_R;

  // Load the offline-baked collision-free pose table (0 ms main-thread BVH work, 0 allocations).
  // Falls back to lazy analytical IK only if BAKED_POSE_TABLE_B64 is empty (pre-bake dev state).
  const hasBakedTable = rig.loadBakedPoseTable();
  state.collidersBuilt = true;

  // Keep full body (torso, arms on wheel, seated legs) intact in every view so looking down, left,
  // right or back never exposes a headless or legless driver or an empty seat. Helmet is hidden only
  // when the eye sits inside it (cockpit forward/side view); outside views use the light static driver.
  const legRoots = [];
  bodyRoot.traverse((o) => { if (o.isBone && /^(Left|Right)UpLeg$/.test(o.name)) legRoots.push(o); });
  function setView(name) {
    state.view = name || 'chase';
    const useHeroRig = state.view === 'cockpit' || state.view === 'tcam' || !extGroup;
    bodyRoot.visible = useHeroRig;
    gearRoot.visible = useHeroRig;
    helmetPivot.visible = useHeroRig && state.view !== 'cockpit';
    if (extGroup) extGroup.visible = !useHeroRig;
    for (let i = 0; i < legRoots.length; i++) legRoots[i].scale.setScalar(1);
  }

  function event(e) {
    if (!e) return;
    if (e.type === 'shift') {
      state.shiftTimerR = e.dir > 0 ? 0.16 : 0;
      state.shiftTimerL = e.dir < 0 ? 0.16 : 0;
    }
  }

  // Apply initial rest pose (hands gripping wheel with 4 visible wrapped fingers, boots seated on pedals)
  rig.sampleLegLUT('Left', state.pedalBrake, 0);
  rig.sampleLegLUT('Right', state.pedalThrottle, 0);
  rig.sampleArmLUT(steer, gripL, gripR, 0, 0, 0, true);
  state.lastAngle = 0; state.lastFlickL = 0; state.lastFlickR = 0;
  state.lastBrake = 0; state.lastThrottle = 0;
  setView(state.view);

  function update(dt, s = {}) {
    const d = dt > 0 ? Math.min(dt, 0.1) : 0;
    const angle = s.angle || 0;
    const body = s.body || null;
    if (s.view && s.view !== state.view) setView(s.view);

    const showInteriorDetail = state.view === 'cockpit' || state.view === 'tcam';
    const useHeroRig = showInteriorDetail || !extGroup;

    if (useHeroRig) {
      if (d > 0) {
        if (state.shiftTimerL > 0) state.shiftTimerL = Math.max(0, state.shiftTimerL - dt);
        if (state.shiftTimerR > 0) state.shiftTimerR = Math.max(0, state.shiftTimerR - dt);
      }
      const flickL = showInteriorDetail && state.shiftTimerL > 0
        ? Math.sin(clamp(state.shiftTimerL / 0.16, 0, 1) * Math.PI) : 0;
      const flickR = showInteriorDetail && state.shiftTimerR > 0
        ? Math.sin(clamp(state.shiftTimerR / 0.16, 0, 1) * Math.PI) : 0;

      // 1. O(1) quaternion blend over offline-baked collision-free steering table (~0.01 ms, zero GC)
      const angleChanged = Math.abs(angle - state.lastAngle) > 1e-4;
      if (angleChanged) {
        rig.sampleArmLUT(steer, gripL, gripR, angle, 0, 0, false);
        state.lastAngle = angle;
      }
      if (Math.abs(flickL - state.lastFlickL) > 1e-4) {
        rig.applyFingerPose('Left', flickL);
        state.lastFlickL = flickL;
      }
      if (Math.abs(flickR - state.lastFlickR) > 1e-4) {
        rig.applyFingerPose('Right', flickR);
        state.lastFlickR = flickR;
      }

      // 2. O(1) quaternion blend over offline-baked pedal tables (cockpit & tcam only)
      if (showInteriorDetail) {
        const brake = body ? clamp(body.brake || 0, 0, 1) : 0;
        const throttle = body ? clamp(body.throttle || 0, 0, 1) : 0;
        if (Math.abs(brake - state.lastBrake) > 1e-4) {
          rig.sampleLegLUT('Left', state.pedalBrake, brake);
          state.lastBrake = brake;
        }
        if (Math.abs(throttle - state.lastThrottle) > 1e-4) {
          rig.sampleLegLUT('Right', state.pedalThrottle, throttle);
          state.lastThrottle = throttle;
        }
      }
    }

    // 3. Subtle helmet apex-look & G-load head tilt (T-cam and outside views; hidden in cockpit)
    const activePivot = useHeroRig ? (helmetPivot.visible ? helmetPivot : null) : extHelmetPivot;
    if (activePivot) {
      const latG = body ? clamp((body.latG ?? body.ay ?? 0) / 9.81, -4.5, 4.5) : 0;
      const lonG = body ? clamp((body.lonG ?? body.ax ?? 0) / 9.81, -5.0, 2.5) : 0;
      const targetYaw = clamp(angle * 0.12, -0.22, 0.22);
      const targetRoll = clamp(-latG * 0.022, -0.10, 0.10);
      const targetPitch = clamp(-lonG * 0.014, -0.06, 0.06);
      const k = d > 0 ? 1 - Math.exp(-d * 10) : 1;
      state.headYaw += (targetYaw - state.headYaw) * k;
      state.headRoll += (targetRoll - state.headRoll) * k;
      state.headPitch += (targetPitch - state.headPitch) * k;
      activePivot.rotation.set(state.headPitch, state.headYaw, state.headRoll, 'YXZ');
    }
    void hasBakedTable;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (state.liveryHandle && typeof state.liveryHandle.release === 'function') {
      state.liveryHandle.release();
      state.liveryHandle = null;
    }
    rig.skinnedMesh.geometry.dispose();
    if (rig.skinnedMesh.skeleton && typeof rig.skinnedMesh.skeleton.dispose === 'function') {
      rig.skinnedMesh.skeleton.dispose();
    }
    for (const m of ownedMaterials) m.dispose();
    ownedMaterials.length = 0;
    for (const t of ownedTextures) t.dispose();
    ownedTextures.length = 0;
  }

  async function setTeamDriver(nextTeam, nextDriver) {
    if (disposed) return;
    const tInfo = nextTeam || teamInfo;
    const dInfo = nextDriver || tInfo?.drivers?.[0] || driverInfo;
    const lm = await getLiveryModule();
    if (disposed) return;
    if (lm && typeof lm.driverLiveryFor === 'function') {
      try {
        if (state.liveryHandle && typeof state.liveryHandle.release === 'function') {
          state.liveryHandle.release();
          state.liveryHandle = null;
        }
        const dl = lm.driverLiveryFor(tInfo, dInfo, { quality, player: state.view !== 'cockpit' });
        state.liveryHandle = dl;
        setLivery(dl);
        if (dl.ready && typeof dl.ready.then === 'function') {
          await dl.ready.then(() => { if (!disposed) setLivery(dl); }).catch(() => {});
        }
        return;
      } catch { /* fall through */ }
    }
    if (!disposed) {
      setLivery({ team: tInfo, suitColor: tInfo.color || state.suitColor, gloveColor: tInfo.accent || state.gloveColor });
    }
  }

  return {
    group,
    helmet: helmetPivot,
    ready: liveryReady,
    gloveMetrics: gloveInfo ? gloveInfo.metrics : null,
    setView,
    setLivery,
    setTeamDriver,
    update,
    event,
    tris: countTriangles(group),
    dispose,
  };
}

// ---------------------------------------------------------------------------
// Lightweight AI driver helper (shared multi-LOD exterior driver pack:
// <= 9k tris / 3 draws with includeBody=true, <= 2.1k tris / 2 draws otherwise).
// ---------------------------------------------------------------------------
export async function createDriverLOD1(opts = {}) {
  const { team = {}, driver = null, quality = 'medium', includeBody = true } = opts;
  const driverInfo = driver || team?.drivers?.[0] || { code: 'AI', num: 99, name: 'AI Driver' };
  await loadExteriorDriverAssets();
  const slots = createRivalDriverSlots({ team, driver: driverInfo, quality });
  const group = new THREE.Group();
  group.name = 'drive-driver-lod1';
  if (slots) {
    group.add(includeBody ? slots.lod0 : slots.lod1);
  }
  const setLivery = (cfg = {}) => { if (slots) slots.setLivery(cfg); };
  group.userData.driverBody = true;
  group.userData.setLivery = setLivery;

  const liveryMod = await getLiveryModule();
  let liveryHandle = null;
  let disposed = false;
  if (liveryMod && typeof liveryMod.driverLiveryFor === 'function') {
    try {
      liveryHandle = liveryMod.driverLiveryFor(team, driverInfo, { quality });
      setLivery(liveryHandle);
      if (liveryHandle.ready && typeof liveryHandle.ready.then === 'function') {
        liveryHandle.ready.then(() => { if (!disposed) setLivery(liveryHandle); }).catch(() => {});
      }
    } catch (err) {
      console.warn('[cockpit/driver] AI driverLiveryFor fallback:', err);
      if (typeof liveryMod.driverColorsFor === 'function') {
        try { setLivery(liveryMod.driverColorsFor(team, driverInfo)); } catch { /* ignore */ }
      }
    }
  }

  return {
    group,
    slots,
    setLivery,
    tris: countTriangles(group),
    dispose() {
      if (disposed) return;
      disposed = true;
      if (liveryHandle && typeof liveryHandle.release === 'function') {
        liveryHandle.release();
        liveryHandle = null;
      }
    },
  };
}
