// Geometry UV preparation, analytical boundary clipping, and conformal number-patch extraction
// for the F1 Drive / F1 Manager 26 unified CAD livery system.
//
// Convention (shared with js/drive/look/materials.js and js/drive/look/paint.js):
//   LIVERY_UV_ATTR    = 'uv2'   (Three.js r160 channel 2)
//   LIVERY_UV_CHANNEL = 2
//
// Modeller attributes are never overwritten:
//   'uv'  (channel 0) -> modeller's UV0 (normal/roughness/detail maps)
//   'uv1' (channel 1) -> modeller's UV1 (baked AO / lightmap)
//   'uv2' (channel 2) -> livery atlas / wheel-cover / glove / suit UVs
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  frameUV,
  gloveUV,
  FENCE_POS,
  FW_ROOT_X,
  MIRROR_POS,
  GLOVE_PLAIN,
  HALO_SIDE,
  HALO_FRONT,
  HALO_UNDER,
  HALO_PILLAR,
  WHEEL_TOP,
} from '../../livery.js';

export const LIVERY_UV_ATTR = 'uv2';
export const LIVERY_UV_CHANNEL = 2;

export const ATLAS_REF = {
  body: {
    noseTipZ: 2.98,
    cockpitFrontZ: 0.80,
    airboxZ: -0.36,
    airboxTopY: 0.995,
    sidepodHalfX: 0.70,
    finStartZ: -0.42,
    finRearZ: -1.79,
    finStartTopY: 0.955,
    finMidTopY: 0.892,
    finRearTopY: 0.835,
    finBaseY: 0.46,
    tailZ: -2.32,
  },
  frontWing: { halfX: 0.895, zMin: 2.240, zMax: 2.910 },
  fwEndplate: { zMin: 2.105, zMax: 2.655, yMin: 0.055, yMax: 0.290 },
  rearWing: {
    halfX: 0.515,
    mainZMin: -2.42,
    mainZMax: -2.02,
    mainYMin: 0.785,
    mainYMax: 0.855,
    flapYMin: 0.858,
    flapYMax: 0.948,
  },
  rwEndplate: { zMin: -2.505, zMax: -1.960, yMin: 0.375, yMax: 0.905 },
  halo: { rearZ: -0.105, hoopFrontZ: 0.795, hoopTopY: 0.872, rearY: 0.708, halfX: 0.285 },
  mirror: { absX: MIRROR_POS[0], y: MIRROR_POS[1], z: MIRROR_POS[2], maxHalfW: 0.095, maxHalfH: 0.042 },
  bargeboard: { midZ: FENCE_POS[0], midY: FENCE_POS[1], safeHalfZ: 0.124, safeHalfY: 0.074 },
  helmet: {
    rx: 0.124,
    ryTop: 0.136,
    rySpan: 0.252,
    rzHalf: 0.164,
    p45: Math.PI / 4,
    phMax: (142 * Math.PI) / 180,
    rho45: 0.215,
    rhoK: (0.492 - 0.215) / ((142 * Math.PI) / 180 - Math.PI / 4),
    eyeZ: 0.145,
    eyeY: 0.015,
    baseY: -0.116,
  },
};

export const NUMBER_PATCH_SPEC = {
  nose: {
    zMin: 2.26,
    zMax: 2.454,
    xHalf: 0.100,
    yMin: 0.32,
    minNy: 0.65,
    u0: 0.02,
    u1: 0.46,
    v0: 0.06,
    v1: 0.94,
    offset: 0.0024,
  },
  fin: {
    zMin: -1.56,
    zMax: -1.24,
    yMin: 0.65,
    yMax: 0.80,
    xMax: 0.045,
    minNx: 0.85,
    u0: 0.51,
    u1: 0.99,
    v0: 0.275,
    v1: 0.725,
    offset: 0.0024,
  },
};

const HALO_PILLAR_CUT_Y = 0.674;
const HALO_REAR_CUT_Y   = 0.729;
const COCKPIT_FRONT_Z   = 0.74;
const MIRROR_STALK_X    = 0.39;
const MIRROR_STALK_CUT_Y = 0.635;
const SIDEPOD_INNER_X   = 0.405;
const SIDEPOD_TOP_ZMIN  = -0.45;
const SIDEPOD_TOP_ZMAX  = 0.64;
const HEADREST_MAX_X    = 0.21;
const HEADREST_MIN_Z    = -0.22;
const HEADREST_MAX_Z    = 0.04;
const AIRBOX_ROOF_X     = 0.068;
const HEADREST_DECK_MAX_Y = 0.745;
const FLOOR_DECK_TOP_Y = 0.205;
const FLOOR_RETURN_Y = 0.137;
const WING_TIP_RETURN_Y = 0.157;
const WING_ROOT_UV_X = FW_ROOT_X + 0.012;
const PYLON_TOP_Y = 0.74;
const PYLON_BASE_Y = 0.52;
// The cooling pipe behind the radiator intake backplate. It is a round hole (radius 0.036 to 0.040) that runs back
// through the sidepod and ends inside the engine cover. Its axis, measured on sections every 0.06 m from z = 0.50
// back to z = -1.48, as [x, y] pairs:
const INLET_PIPE_Z1 = 0.545;
const INLET_PIPE_Z0 = -1.52;
const INLET_PIPE_AXIS_Z = 0.50, INLET_PIPE_AXIS_STEP = 0.06;
const INLET_PIPE_AXIS = [
  0.4449, 0.5422, 0.4280, 0.5281, 0.4117, 0.5155, 0.3959, 0.5036, 0.3808, 0.4934, 0.3663, 0.4843, 0.3523, 0.4761,
  0.3391, 0.4697, 0.3264, 0.4640, 0.3142, 0.4596, 0.3027, 0.4567, 0.2918, 0.4545, 0.2816, 0.4540, 0.2718, 0.4544,
  0.2627, 0.4561, 0.2541, 0.4588, 0.2463, 0.4635, 0.2395, 0.4704, 0.2337, 0.4802, 0.2287, 0.4917, 0.2244, 0.5043,
  0.2202, 0.5168, 0.2160, 0.5293, 0.2119, 0.5407, 0.2075, 0.5504, 0.2020, 0.5570, 0.1972, 0.5625, 0.1916, 0.5659,
  0.1844, 0.5681, 0.1785, 0.5695, 0.1732, 0.5695, 0.1671, 0.5688, 0.1610, 0.5658, 0.1549, 0.5625,
];
const INLET_PIPE_R = 0.05;         // reach of the black around the axis
const INLET_PIPE_RIM_R = 0.065;    // reach where the pipe meets the backplate
const T_CENTER_MAX_Z = -0.38;

function cannonSpineCutX(z) {
  return 0.242 + 0.050 * clamp((z + 1.34) / 0.86, 0, 1);
}

function noseDeckHalfX(z) {
  const t = clamp((z - 0.74) / 2.21, 0, 1);
  return 0.245 - 0.140 * t;
}

function sidepodOuterCutY(z) {
  if (z >= 0.10) {
    return 0.565 + 0.055 * clamp((z - 0.10) / 0.45, 0, 1);
  }
  const t = clamp((0.10 - z) / 0.54, 0, 1);
  return 0.565 - 0.295 * t;
}

function noseFloorY(z) {
  if (z <= 2.34) return 0.265;
  const t = clamp((z - 2.34) / 0.64, 0, 1);
  return 0.265 - 0.065 * t;
}

// Integer chart IDs
const CH_NONE = 0;
const CH_T = 1;
const CH_T_SP = 2;
const CH_L = 3;
const CH_R = 4;
const CH_L_FIN = 5;
const CH_R_FIN = 6;
const CH_H = 7;
const CH_HS = 8;
const CH_HF = 9;
const CH_W_FLAP = 10;
const CH_WM_FLAP = 11;
const CH_W_PLAIN = 12;
const CH_T_RWM = 13;
const CH_L_RWE = 14;
const CH_R_RWE = 15;
const CH_RWL = 16;
const CH_RWR = 17;
const CH_T_FW = 18;
const CH_L_FWE = 19;
const CH_R_FWE = 20;
const CH_FI = 21;
const CH_FWL = 22;
const CH_FWR = 23;
const CH_M = 24;
const CH_M_PLAIN = 25;
const CH_BL = 26;
const CH_BR = 27;
const CH_FNC = 28;
const CH_BLK = 29;
const CH_H_PLAIN = 30;
const CH_L_SPLOW = 31;
const CH_R_SPLOW = 32;
const CH_L_SPINLET = 33;
const CH_R_SPINLET = 34;
const CH_BODY_PLAIN = 35;
const CH_T_CENTER = 36;
const CH_HP = 37;
const CH_HU = 38;
const CH_COUNT = 39;

const CHART_NAMES = [
  '', 'T', 'T', 'L', 'R', 'L', 'R', 'H', 'HS', 'HF',
  'W', 'W-', 'W', 'T', 'L', 'R', 'RWL', 'RWR', 'T', 'L',
  'R', 'FI', 'FWL', 'FWR', 'M', 'M', 'BL', 'BR', 'FNC', 'BLK', 'H',
  'L', 'R', 'L', 'R', 'BP', 'TC', 'HP', 'HU',
];

const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _fn = new THREE.Vector3();
const _uvTmp = [0, 0];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Exact CAD Halo Centreline Splines (measured directly from car_body.glb)
// ---------------------------------------------------------------------------
// Real CAD halo hoop inner-face arch (exact measured midpoints from car_body.glb)
// (Z > 0.59 is the forward central pylon sloping down toward the nose).
const CAD_HALO_HOOP_HALF = [
  [0.288, 0.736, -0.10],
  [0.289, 0.754,  0.04],
  [0.290, 0.772,  0.18],
  [0.284, 0.796,  0.29],
  [0.268, 0.815,  0.370],
  [0.240, 0.831,  0.430],
  [0.200, 0.841,  0.478],
  [0.160, 0.848,  0.515],
  [0.120, 0.853,  0.542],
  [0.080, 0.855,  0.558],
  [0.040, 0.854,  0.566],
  [0.000, 0.853,  0.568],
];

// Outer halo arm centreline (smooth, kink-free from rear mount to front elbow)
const CAD_HALO_ARM_HALF = [
  [0.288, 0.736, -0.10],
  [0.290, 0.750,  0.04],
  [0.290, 0.766,  0.18],
  [0.286, 0.784,  0.28],
  [0.274, 0.805,  0.38],
  [0.248, 0.822,  0.46],
  [0.204, 0.836,  0.53],
  [0.145, 0.848,  0.60],
  [0.082, 0.850,  0.67],
  [0.000, 0.844,  0.73],
];

const HF_SIN = Math.sin((HALO_FRONT.el * Math.PI) / 180);
const HF_COS = Math.cos((HALO_FRONT.el * Math.PI) / 180);
const ROW_AUX = 2 * (1.25 * (2048 / 5.7)) + 2.0 * (2048 / 5.7);

let _cadHaloFull = null;
let _cadHaloArmL = null;

function getCadHaloFull() {
  if (_cadHaloFull) return _cadHaloFull;
  const ptsL = CAD_HALO_HOOP_HALF.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const all = ptsL.concat(
    ptsL.slice(0, -1).reverse().map((p) => new THREE.Vector3(-p.x, p.y, p.z))
  );
  const N = 360;
  const P = new THREE.CatmullRomCurve3(all, false, 'centripetal').getPoints(N);
  const L = new Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const q = P[N - i];
    L[i] = { x: q.x, y: q.y, z: q.z, s: 0 };
  }
  const mid = Math.floor(N / 2);
  L[mid].s = 0;
  for (let i = mid + 1; i <= N; i++) {
    L[i].s = L[i - 1].s + Math.hypot(L[i].x - L[i - 1].x, L[i].y - L[i - 1].y, L[i].z - L[i - 1].z);
  }
  for (let i = mid - 1; i >= 0; i--) {
    L[i].s = L[i + 1].s - Math.hypot(L[i].x - L[i + 1].x, L[i].y - L[i + 1].y, L[i].z - L[i + 1].z);
  }
  _cadHaloFull = L;
  return L;
}

function getCadHaloArmL() {
  if (_cadHaloArmL) return _cadHaloArmL;
  const ptsL = CAD_HALO_ARM_HALF.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const N = 180;
  const P = new THREE.CatmullRomCurve3(ptsL, false, 'centripetal').getPoints(N);
  const L = new Array(N + 1);
  let s = 0;
  let anchorS = 0;
  for (let i = 0; i <= N; i++) {
    if (i > 0) s += P[i].distanceTo(P[i - 1]);
    L[i] = { x: P[i].x, y: P[i].y, z: P[i].z, s };
    if (i > 0 && P[i - 1].z <= 0.34 && P[i].z >= 0.34) {
      const f = (0.34 - P[i - 1].z) / (P[i].z - P[i - 1].z || 1);
      anchorS = L[i - 1].s + (L[i].s - L[i - 1].s) * f;
    }
  }
  for (let i = 0; i <= N; i++) L[i].s = L[i].s - anchorS + 0.34;
  _cadHaloArmL = L;
  return L;
}

const _chfOut = { s: 0, d: 0, e: 0, nx: 0, nz: 1, cx: 0, cy: 0, cz: 0 };

function cadHaloFrontAt(x, y, z, out = _chfOut) {
  const L = getCadHaloFull();
  let best = 1e9;
  let bi = 0;
  let bt = 0;
  for (let i = 0; i < L.length - 1; i++) {
    const a = L[i], b = L[i + 1];
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const l2 = ux * ux + uy * uy + uz * uz || 1e-12;
    const t = clamp(((x - a.x) * ux + (y - a.y) * uy + (z - a.z) * uz) / l2, 0, 1);
    const dx = x - a.x - ux * t;
    const dy = y - a.y - uy * t;
    const dz = z - a.z - uz * t;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) { best = d2; bi = i; bt = t; }
  }
  const a = L[bi], b = L[bi + 1];
  const tx = b.x - a.x, tz = b.z - a.z;
  const tl = Math.hypot(tx, tz) || 1;
  out.cx = a.x + (b.x - a.x) * bt;
  out.cy = a.y + (b.y - a.y) * bt;
  out.cz = a.z + (b.z - a.z) * bt;
  out.s = a.s + (b.s - a.s) * bt;
  out.nx = -tz / tl;
  out.nz = tx / tl;
  out.d = (x - out.cx) * out.nx + (z - out.cz) * out.nz;
  out.e = y - out.cy;
  return out;
}

function cadHaloFrontFaces(nx, ny, nz, cx, cy, cz) {
  // Strictly the inner driver-facing arch of the hoop (cz <= 0.60 excludes forward central pylon!)
  if (cz < 0.21 || cz > 0.60 || cy < 0.755) return false;
  const q = cadHaloFrontAt(cx, cy, cz);
  if (Math.abs(q.s) > HALO_FRONT.half + 0.048) return false;
  if (Math.abs(q.e) > 0.033) return false;
  if (Math.abs(ny) > 0.62) return false;
  return (nx * q.nx + nz * q.nz) * HF_COS - ny * HF_SIN < -0.20;
}

function cadHaloPillarFaces(nx, ny, nz, cx, cy, cz) {
  // Driver-facing center halo pillar shaft and flared upper Y-junction directly ahead of cockpit eye.
  if (Math.abs(cx) > 0.068 || cy < 0.674 || cy > 0.848 || cz < 0.560 || cz > 0.905) return false;
  if (Math.abs(nx) > 0.68) return false;
  return nz < -0.18 || (cy >= 0.775 && ny < -0.52 && nz < -0.08);
}

function cadHaloUnderFaces(nx, ny, nz, cx, cy, cz) {
  // Driver-facing curved lower underside arch of the halo hoop left & right of the central Y-junction.
  if (cz < 0.24 || cz > 0.76 || cy < 0.745 || Math.abs(cx) < 0.055) return false;
  if (ny > -0.45) return false;
  const q = cadHaloFrontAt(cx, cy, cz);
  if (Math.abs(q.s) > HALO_UNDER.half + 0.025) return false;
  return q.d >= -0.022 && q.d <= 0.115;
}

const _chsOut = { s: 0, e: 0 };

function cadHaloArmAt(absX, y, z, out = _chsOut) {
  const L = getCadHaloArmL();
  let best = 1e9;
  let bi = 0;
  let bt = 0;
  for (let i = 0; i < L.length - 1; i++) {
    const a = L[i], b = L[i + 1];
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const l2 = ux * ux + uy * uy + uz * uz || 1e-12;
    const t = clamp(((absX - a.x) * ux + (y - a.y) * uy + (z - a.z) * uz) / l2, 0, 1);
    const dx = absX - a.x - ux * t;
    const dy = y - a.y - uy * t;
    const dz = z - a.z - uz * t;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < best) { best = d2; bi = i; bt = t; }
  }
  const a = L[bi], b = L[bi + 1];
  const cy = a.y + (b.y - a.y) * bt;
  const dy = b.y - a.y;
  const dh = Math.hypot(b.x - a.x, b.z - a.z);
  const segL = Math.hypot(dh, dy) || 1;
  const cosA = dh / segL;
  const sinA = dy / segL;
  const cz = a.z + (b.z - a.z) * bt;
  const cx = a.x + (b.x - a.x) * bt;
  const dAlongH = ((absX - cx) * (b.x - a.x) + (z - cz) * (b.z - a.z)) / (dh || 1);
  out.s = a.s + (b.s - a.s) * bt;
  out.e = (y - cy) * cosA - dAlongH * sinA;
  return out;
}

// ---------------------------------------------------------------------------
// Rear Wing Spoon Airfoil Curved Arc-Length Helper (exact 1:1 metres)
// ---------------------------------------------------------------------------
function rearWingArcFromTE(x, y, z) {
  const x2 = x * x;
  const zTE = -2.274 + 0.055 * x2;
  const yTE = 0.909 - 0.015 * x2;
  const dz = Math.max(0, z - zTE);
  const dy = Math.max(0, yTE - y);
  const chord = Math.hypot(dz, dy);
  return chord * (1 + 0.34 * chord);
}

// ---------------------------------------------------------------------------
// Conformal Cross-Section Unwrapping Helpers (exact 1:1 isotropic scale)
// ---------------------------------------------------------------------------
function mapBodySideY(absX, y, z) {
  let yOut = y;

  // 1. Outer engine-cover cooling cannon vertical wall (z in [-1.34..-0.52], absX >= 0.21):
  //    Single constant rigid shift +0.072 across the ENTIRE cannon vertical wall (zero vertical ramp!)
  //    so BOTH engineCover (y_cad=0.583..0.673) and engineCoverRear (y_cad=0.443..0.493)
  //    stay 1:1 isotropic with zero quad stretching on both LOD0 and LOD1!
  const wCannon =
    smoothstep(0.19, 0.23, absX) *
    smoothstep(0.34, 0.39, y) *
    (1 - smoothstep(0.72, 0.78, y)) *
    smoothstep(-1.42, -1.32, z) *
    (1 - smoothstep(-0.54, -0.42, z));
  yOut += 0.068 * wCannon;

  // 2. Airbox tower conformal shift (strictly inboard roll-hoop absX < 0.19, y > 0.72):
  //    Constant rigid shift across y in [0.74..0.94] (zero vertical ramp across airbox tris!)
  //    so BOTH airbox:L and airbox:R stay symmetric and 1:1 isotropic!
  const wAirboxZ = smoothstep(-1.12, -0.92, z) * (1 - smoothstep(-0.44, -0.32, z));
  const wAirboxY = smoothstep(0.66, 0.74, y);
  const wAirboxX = smoothstep(0.030, 0.055, absX) * (1 - smoothstep(0.16, 0.21, absX));
  yOut += 0.078 * wAirboxZ * wAirboxY * wAirboxX;

  // 3. Floor edge vertical skirt (z in [-0.05..0.48], y_cad in [0.14..0.28]):
  //    Constant -0.022 shift across ALL floor vertices (including LOD1 upper skirt verts up to y=0.25).
  const wFloorY =
    (1 - smoothstep(0.25, 0.31, y)) *
    smoothstep(0.32, 0.40, absX) *
    smoothstep(-0.10, 0.02, z) *
    (1 - smoothstep(0.46, 0.56, z));
  yOut -= 0.022 * wFloorY;

  // 4. Nose flank vertical wall (z in [1.74..2.05], strictly behind the z=2.05 cut plane!):
  //    Constant -0.050 shift across ALL y (zero vertical ramp!) with gentle horizontal fade in the
  //    empty zone z in [1.35..1.72] ahead of chassis, keeping noseFlank 1:1 isotropic and above the belly!
  if (z <= 2.0505) {
    const wNoseFlank =
      smoothstep(1.35, 1.72, z) *
      (1 - smoothstep(0.22, 0.30, absX));
    yOut -= 0.050 * wNoseFlank;
  } else {
    // 5. Subtle vertical conformal unwrapping on noseSide (strictly z > 2.05)
    const wNose = smoothstep(2.05, 2.12, z) * smoothstep(0.32, 0.40, y) * (1 - smoothstep(0.18, 0.28, absX));
    yOut += (0.14 * wNose) * (0.19 - absX);
  }

  return yOut;
}

// Conformal Z adjustment for:
// 1. Tapered front floor edge wall (19 deg inward taper in X vs Z)
// 2. Sculpted outer sidepod flank (z in [-0.95..+0.25], y in [0.20..0.44], absX > 0.42):
//    Eliminates ~9 deg downwash/coke-bottle shear while keeping the horizontal baseline 100% level!
function mapBodySideZ(absX, y, z) {
  let zOut = z;
  const wFloor = (1 - smoothstep(0.24, 0.30, y)) * smoothstep(0.35, 0.45, absX) * smoothstep(-0.55, -0.25, z) * (1 - smoothstep(0.46, 0.58, z));
  zOut += 0.088 * wFloor * (z + 0.10);
  return zOut;
}

// Conformal downwash ramp unwrapping for CH_T_SP (sidepodTop):
// Sidepod top deck slopes down at ~26 deg rearward AND ~22 deg outward ->
// +0.26*(y - 0.44) expands Z along the ramp; -sgn*0.20*(y - 0.44) expands X across the ramp!
function mapSidepodTopXZ(x, y, z, out) {
  const sgn = x >= 0 ? 1 : -1;
  const dy = y - 0.44;
  out[0] = clamp(x - sgn * 0.20 * dy, -0.95, 0.95);
  out[1] = clamp(z + 0.26 * dy, -2.55, 3.00);
}

function mapRwEndplateY(absX, y) {
  if (y >= 0.68) return y;
  return y + 0.335 * (absX - 0.565);
}

// ---------------------------------------------------------------------------
// Analytical Triangle Slicer (handles regular, normalized, and interleaved attributes)
// ---------------------------------------------------------------------------

function unpackAttrToArray(attr, count) {
  const sz = attr.itemSize;
  const out = new Array(count * sz);
  for (let i = 0; i < count; i++) {
    const o = i * sz;
    if (sz >= 1) out[o] = attr.getX(i);
    if (sz >= 2) out[o + 1] = attr.getY(i);
    if (sz >= 3) out[o + 2] = attr.getZ(i);
    if (sz >= 4) out[o + 3] = attr.getW(i);
  }
  return out;
}

// A cut is either analytic ({ box, fn(x, y, z) -> signed distance }) or follows a per-vertex scalar attribute
// ({ box, attr: name }: the cut runs where the attribute, linearly interpolated, equals 0.5).
// triParent, when given, records for every triangle that slicing appends the index of the input triangle it came from.
function sliceGeometryByCuts(geo, carMat, cuts, triParent = null) {
  const posAttr = geo.attributes.position;
  if (!posAttr || !cuts || cuts.length === 0) return geo;

  const origVertCount = posAttr.count;
  const origIdx = geo.index ? geo.index.array : null;
  const origTriCount = origIdx ? Math.floor(origIdx.length / 3) : Math.floor(origVertCount / 3);
  if (origTriCount === 0) return geo;

  const e = carMat.elements;
  const isIdent =
    e[0] === 1 && e[5] === 1 && e[10] === 1 && e[15] === 1 &&
    e[1] === 0 && e[2] === 0 && e[3] === 0 && e[4] === 0 &&
    e[6] === 0 && e[7] === 0 && e[8] === 0 && e[9] === 0 &&
    e[11] === 0 && e[12] === 0 && e[13] === 0 && e[14] === 0;

  // Compute car-space positions once in a typed array and track mesh AABB to reject non-overlapping cuts early.
  let vertCap = origVertCount + Math.min(8192, Math.max(512, origTriCount >> 2));
  let carPos = new Float32Array(vertCap * 3);
  let meshMinX = Infinity, meshMaxX = -Infinity;
  let meshMinY = Infinity, meshMaxY = -Infinity;
  let meshMinZ = Infinity, meshMaxZ = -Infinity;
  const posArr = posAttr.array;
  const posFast = !posAttr.isInterleavedBufferAttribute && !posAttr.normalized && posAttr.itemSize === 3 && (posArr instanceof Float32Array);

  if (posFast) {
    if (isIdent) {
      for (let i = 0; i < origVertCount; i++) {
        const o = i * 3;
        const x = posArr[o], y = posArr[o + 1], z = posArr[o + 2];
        carPos[o] = x; carPos[o + 1] = y; carPos[o + 2] = z;
        if (x < meshMinX) meshMinX = x; if (x > meshMaxX) meshMaxX = x;
        if (y < meshMinY) meshMinY = y; if (y > meshMaxY) meshMaxY = y;
        if (z < meshMinZ) meshMinZ = z; if (z > meshMaxZ) meshMaxZ = z;
      }
    } else {
      const e0 = e[0], e1 = e[1], e2 = e[2], e4 = e[4], e5 = e[5], e6 = e[6];
      const e8 = e[8], e9 = e[9], e10 = e[10], e12 = e[12], e13 = e[13], e14 = e[14];
      for (let i = 0; i < origVertCount; i++) {
        const o = i * 3;
        const lx = posArr[o], ly = posArr[o + 1], lz = posArr[o + 2];
        const x = e0 * lx + e4 * ly + e8 * lz + e12;
        const y = e1 * lx + e5 * ly + e9 * lz + e13;
        const z = e2 * lx + e6 * ly + e10 * lz + e14;
        carPos[o] = x; carPos[o + 1] = y; carPos[o + 2] = z;
        if (x < meshMinX) meshMinX = x; if (x > meshMaxX) meshMaxX = x;
        if (y < meshMinY) meshMinY = y; if (y > meshMaxY) meshMaxY = y;
        if (z < meshMinZ) meshMinZ = z; if (z > meshMaxZ) meshMaxZ = z;
      }
    }
  } else {
    for (let i = 0; i < origVertCount; i++) {
      const lx = posAttr.getX(i), ly = posAttr.getY(i), lz = posAttr.getZ(i);
      const o = i * 3;
      const x = isIdent ? lx : (e[0] * lx + e[4] * ly + e[8] * lz + e[12]);
      const y = isIdent ? ly : (e[1] * lx + e[5] * ly + e[9] * lz + e[13]);
      const z = isIdent ? lz : (e[2] * lx + e[6] * ly + e[10] * lz + e[14]);
      carPos[o] = x; carPos[o + 1] = y; carPos[o + 2] = z;
      if (x < meshMinX) meshMinX = x; if (x > meshMaxX) meshMaxX = x;
      if (y < meshMinY) meshMinY = y; if (y > meshMaxY) meshMaxY = y;
      if (z < meshMinZ) meshMinZ = z; if (z > meshMaxZ) meshMaxZ = z;
    }
  }

  const activeCuts = [];
  for (let c = 0; c < cuts.length; c++) {
    const cut = cuts[c];
    if (
      meshMaxZ < cut.zMin || meshMinZ > cut.zMax ||
      meshMaxY < cut.yMin || meshMinY > cut.yMax ||
      meshMaxX < cut.xMin || meshMinX > cut.xMax
    ) continue;
    activeCuts.push(cut);
  }
  if (activeCuts.length === 0) return geo;

  // Growable typed triangle index buffer mutated in-place (avoids 37 full array copies per mesh)
  let triCap = origTriCount + Math.min(16384, Math.max(512, origTriCount >> 1));
  let tris = new Uint32Array(triCap * 3);
  let triCount = origTriCount;
  if (origIdx) {
    for (let i = 0, n = origTriCount * 3; i < n; i++) tris[i] = origIdx[i];
  } else {
    for (let i = 0, n = origTriCount * 3; i < n; i++) tris[i] = i;
  }

  // 64-bin Z-grid over triangle Z spans so each cut visits only triangles in its [zMin, zMax] band
  const NBINS = 64;
  const zSpan = Math.max(1e-5, meshMaxZ - meshMinZ);
  const invZSpan = NBINS / zSpan;
  const bins = new Array(NBINS);
  for (let b = 0; b < NBINS; b++) bins[b] = [];
  const binIndexOf = (z) => {
    const b = ((z - meshMinZ) * invZSpan) | 0;
    return b < 0 ? 0 : (b >= NBINS ? NBINS - 1 : b);
  };
  const registerTri = (tIdx) => {
    const o = tIdx * 3;
    const z0 = carPos[tris[o] * 3 + 2];
    const z1 = carPos[tris[o + 1] * 3 + 2];
    const z2 = carPos[tris[o + 2] * 3 + 2];
    const loZ = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
    const hiZ = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
    const b0 = binIndexOf(loZ);
    const b1 = binIndexOf(hiZ);
    for (let b = b0; b <= b1; b++) bins[b].push(tIdx);
  };
  for (let t = 0; t < origTriCount; t++) registerTri(t);

  let seen = new Int32Array(triCap);
  let stamp = 0;

  // Lazily unpack remaining geometry attributes only once a triangle actually crosses a cut
  let attrNames = null;
  let attrSizes = null;
  let attrBufs = null;
  let normIdxInList = -1;

  const ensureAttrsUnpacked = () => {
    if (attrBufs) return;
    attrNames = Object.keys(geo.attributes).filter((k) => k !== LIVERY_UV_ATTR);
    attrSizes = attrNames.map((k) => geo.attributes[k].itemSize);
    normIdxInList = attrNames.indexOf('normal');
    attrBufs = attrNames.map((k, ai) => {
      const sz = attrSizes[ai];
      const dst = new Float32Array(vertCap * sz);
      const attr = geo.attributes[k];
      if (!attr.isInterleavedBufferAttribute && !attr.normalized && (attr.array instanceof Float32Array) && attr.array.length >= origVertCount * sz) {
        dst.set(attr.array.subarray(0, origVertCount * sz));
      } else {
        for (let i = 0; i < origVertCount; i++) {
          const o = i * sz;
          dst[o] = attr.getX(i);
          if (sz >= 2) dst[o + 1] = attr.getY(i);
          if (sz >= 3) dst[o + 2] = attr.getZ(i);
          if (sz >= 4) dst[o + 3] = attr.getW(i);
        }
      }
      return dst;
    });
  };

  const ensureVertCap = (need) => {
    if (need <= vertCap) return;
    const nextCap = Math.max(need, vertCap * 2);
    const nextCar = new Float32Array(nextCap * 3);
    nextCar.set(carPos.subarray(0, vCount * 3));
    carPos = nextCar;
    if (attrBufs) {
      for (let ai = 0; ai < attrBufs.length; ai++) {
        const sz = attrSizes[ai];
        const nextB = new Float32Array(nextCap * sz);
        nextB.set(attrBufs[ai].subarray(0, vCount * sz));
        attrBufs[ai] = nextB;
      }
    }
    vertCap = nextCap;
  };

  const ensureTriCap = (need) => {
    if (need <= triCap) return;
    const nextCap = Math.max(need, triCap * 2);
    const nextTris = new Uint32Array(nextCap * 3);
    nextTris.set(tris.subarray(0, triCount * 3));
    tris = nextTris;
    const nextSeen = new Int32Array(nextCap);
    nextSeen.set(seen.subarray(0, triCount));
    seen = nextSeen;
    triCap = nextCap;
  };

  let vCount = origVertCount;
  let totalSliced = 0;
  const EPS = 1e-4;

  for (let c = 0; c < activeCuts.length; c++) {
    const cut = activeCuts[c];
    const b0 = binIndexOf(cut.zMin);
    const b1 = binIndexOf(cut.zMax);
    const edgeVertCache = new Map();
    const curTriLimit = triCount;
    stamp++;
    let cutHits = 0;

    const getMidVert = (va, vb, da, db) => {
      let a = va, b = vb, dA = da, dB = db;
      if (a > b) {
        const tv = a; a = b; b = tv;
        const td = dA; dA = dB; dB = td;
      }
      const ek = a * 1048576 + b;
      const existing = edgeVertCache.get(ek);
      if (existing !== undefined) return existing;

      ensureAttrsUnpacked();
      const denom = dA - dB;
      const t = Math.abs(denom) > 1e-9 ? clamp(dA / denom, 0.001, 0.999) : 0.5;
      const omt = 1 - t;
      const nv = vCount++;
      ensureVertCap(vCount);

      for (let ai = 0; ai < attrBufs.length; ai++) {
        const buf = attrBufs[ai];
        const sz = attrSizes[ai];
        const oa = a * sz, ob = b * sz, on = nv * sz;
        if (ai === normIdxInList && sz === 3) {
          const nx = buf[oa] * omt + buf[ob] * t;
          const ny = buf[oa + 1] * omt + buf[ob + 1] * t;
          const nz = buf[oa + 2] * omt + buf[ob + 2] * t;
          const nl = Math.hypot(nx, ny, nz) || 1;
          buf[on] = nx / nl;
          buf[on + 1] = ny / nl;
          buf[on + 2] = nz / nl;
        } else {
          for (let k = 0; k < sz; k++) {
            buf[on + k] = buf[oa + k] * omt + buf[ob + k] * t;
          }
        }
      }
      const ca = a * 3, cb = b * 3, cn = nv * 3;
      carPos[cn] = carPos[ca] * omt + carPos[cb] * t;
      carPos[cn + 1] = carPos[ca + 1] * omt + carPos[cb + 1] * t;
      carPos[cn + 2] = carPos[ca + 2] * omt + carPos[cb + 2] * t;

      edgeVertCache.set(ek, nv);
      return nv;
    };

    const zMin = cut.zMin, zMax = cut.zMax;
    const yMin = cut.yMin, yMax = cut.yMax;
    const xMin = cut.xMin, xMax = cut.xMax;
    const cutFn = cut.fn;
    let fieldAi = -1;
    if (cut.attr) {
      ensureAttrsUnpacked();
      fieldAi = attrNames.indexOf(cut.attr);
      if (fieldAi < 0) continue;
    }
    const noteParent = (nt, src) => {
      if (triParent) triParent[nt] = triParent[src] !== undefined ? triParent[src] : src;
    };

    for (let bi = b0; bi <= b1; bi++) {
      const list = bins[bi];
      const listLen = list.length;
      for (let li = 0; li < listLen; li++) {
        const tIdx = list[li];
        if (tIdx >= curTriLimit || seen[tIdx] === stamp) continue;
        seen[tIdx] = stamp;

        const ti = tIdx * 3;
        const i0 = tris[ti], i1 = tris[ti + 1], i2 = tris[ti + 2];
        const o0 = i0 * 3, o1 = i1 * 3, o2 = i2 * 3;
        const z0 = carPos[o0 + 2], z1 = carPos[o1 + 2], z2 = carPos[o2 + 2];
        if ((z0 < zMin && z1 < zMin && z2 < zMin) || (z0 > zMax && z1 > zMax && z2 > zMax)) continue;

        const y0 = carPos[o0 + 1], y1 = carPos[o1 + 1], y2 = carPos[o2 + 1];
        if ((y0 < yMin && y1 < yMin && y2 < yMin) || (y0 > yMax && y1 > yMax && y2 > yMax)) continue;

        const x0 = carPos[o0], x1 = carPos[o1], x2 = carPos[o2];
        if ((x0 < xMin && x1 < xMin && x2 < xMin) || (x0 > xMax && x1 > xMax && x2 > xMax)) continue;

        const d0 = fieldAi >= 0 ? attrBufs[fieldAi][i0] - 0.5 : cutFn(x0, y0, z0);
        const d1 = fieldAi >= 0 ? attrBufs[fieldAi][i1] - 0.5 : cutFn(x1, y1, z1);
        const d2 = fieldAi >= 0 ? attrBufs[fieldAi][i2] - 0.5 : cutFn(x2, y2, z2);

        const pos0 = d0 > EPS, pos1 = d1 > EPS, pos2 = d2 > EPS;
        const neg0 = d0 < -EPS, neg1 = d1 < -EPS, neg2 = d2 < -EPS;
        if (!((pos0 || pos1 || pos2) && (neg0 || neg1 || neg2))) continue;

        const on0 = !pos0 && !neg0;
        const on1 = !pos1 && !neg1;
        const on2 = !pos2 && !neg2;

        if (on0) {
          const m12 = getMidVert(i1, i2, d1, d2);
          ensureTriCap(triCount + 1);
          tris[ti] = i0; tris[ti + 1] = i1; tris[ti + 2] = m12;
          const nt = triCount++;
          const no = nt * 3;
          tris[no] = i0; tris[no + 1] = m12; tris[no + 2] = i2;
          registerTri(nt); noteParent(nt, tIdx);
          cutHits++;
          continue;
        }
        if (on1) {
          const m20 = getMidVert(i2, i0, d2, d0);
          ensureTriCap(triCount + 1);
          tris[ti] = i1; tris[ti + 1] = i2; tris[ti + 2] = m20;
          const nt = triCount++;
          const no = nt * 3;
          tris[no] = i1; tris[no + 1] = m20; tris[no + 2] = i0;
          registerTri(nt); noteParent(nt, tIdx);
          cutHits++;
          continue;
        }
        if (on2) {
          const m01 = getMidVert(i0, i1, d0, d1);
          ensureTriCap(triCount + 1);
          tris[ti] = i2; tris[ti + 1] = i0; tris[ti + 2] = m01;
          const nt = triCount++;
          const no = nt * 3;
          tris[no] = i2; tris[no + 1] = m01; tris[no + 2] = i1;
          registerTri(nt); noteParent(nt, tIdx);
          cutHits++;
          continue;
        }

        let a, b, cc, da, db, dc;
        if ((pos0 && neg1 && neg2) || (neg0 && pos1 && pos2)) {
          a = i0; b = i1; cc = i2; da = d0; db = d1; dc = d2;
        } else if ((pos1 && neg2 && neg0) || (neg1 && pos2 && pos0)) {
          a = i1; b = i2; cc = i0; da = d1; db = d2; dc = d0;
        } else {
          a = i2; b = i0; cc = i1; da = d2; db = d0; dc = d1;
        }

        const mab = getMidVert(a, b, da, db);
        const mac = getMidVert(a, cc, da, dc);
        ensureTriCap(triCount + 2);
        tris[ti] = a; tris[ti + 1] = mab; tris[ti + 2] = mac;
        const nt1 = triCount++;
        const o1n = nt1 * 3;
        tris[o1n] = mab; tris[o1n + 1] = b; tris[o1n + 2] = cc;
        const nt2 = triCount++;
        const o2n = nt2 * 3;
        tris[o2n] = mab; tris[o2n + 1] = cc; tris[o2n + 2] = mac;
        registerTri(nt1); noteParent(nt1, tIdx);
        registerTri(nt2); noteParent(nt2, tIdx);
        cutHits++;
      }
    }

    totalSliced += cutHits;
  }

  if (totalSliced === 0) return geo;

  const outGeo = new THREE.BufferGeometry();
  for (let ai = 0; ai < attrNames.length; ai++) {
    const sz = attrSizes[ai];
    outGeo.setAttribute(attrNames[ai], new THREE.BufferAttribute(attrBufs[ai].slice(0, vCount * sz), sz));
  }
  const idxView = tris.subarray(0, triCount * 3);
  if (vCount <= 65535) {
    outGeo.setIndex(new THREE.BufferAttribute(new Uint16Array(idxView), 1));
  } else {
    outGeo.setIndex(new THREE.BufferAttribute(idxView.slice(), 1));
  }
  if (geo.boundingBox) outGeo.boundingBox = geo.boundingBox.clone();
  if (geo.boundingSphere) outGeo.boundingSphere = geo.boundingSphere.clone();
  else outGeo.computeBoundingSphere();

  return outGeo;
}

export const BODY_BOUNDARY_CUTS = [
  // 1. Halo front pylon base
  { xMin: -0.16, xMax: 0.16, yMin: 0.62, yMax: 0.76, zMin: 0.68, zMax: 1.12, fn: (_x, y, _z) => y - HALO_PILLAR_CUT_Y },
  // 2. Halo rear mounts left & right
  { xMin: 0.16, xMax: 0.45, yMin: 0.66, yMax: 0.80, zMin: -0.22, zMax: 0.36, fn: (_x, y, _z) => y - HALO_REAR_CUT_Y },
  { xMin: -0.45, xMax: -0.16, yMin: 0.66, yMax: 0.80, zMin: -0.22, zMax: 0.36, fn: (_x, y, _z) => y - HALO_REAR_CUT_Y },
  // 3. Transverse seam right ahead of cockpit opening rim
  { xMin: -0.42, xMax: 0.42, yMin: 0.50, yMax: 0.74, zMin: 0.66, zMax: 0.84, fn: (_x, _y, z) => z - COCKPIT_FRONT_Z },
  // 4. Nose & front monocoque top-deck bevel left & right
  { xMin: 0.04, xMax: 0.36, yMin: 0.24, yMax: 0.72, zMin: 0.72, zMax: 2.98, fn: (x, _y, z) => x - noseDeckHalfX(z) },
  { xMin: -0.36, xMax: -0.04, yMin: 0.24, yMax: 0.72, zMin: 0.72, zMax: 2.98, fn: (x, _y, z) => -x - noseDeckHalfX(z) },
  // 5. Mirror stalk roots left & right (X cut + Y base cut on the thin 10mm vertical stalk)
  { xMin: 0.32, xMax: 0.48, yMin: 0.60, yMax: 0.76, zMin: 0.38, zMax: 0.84, fn: (x, _y, _z) => x - MIRROR_STALK_X },
  { xMin: -0.48, xMax: -0.32, yMin: 0.60, yMax: 0.76, zMin: 0.38, zMax: 0.84, fn: (x, _y, _z) => -x - MIRROR_STALK_X },
  { xMin: 0.38, xMax: 0.72, yMin: 0.58, yMax: 0.69, zMin: 0.50, zMax: 0.84, fn: (_x, y, _z) => y - MIRROR_STALK_CUT_Y },
  { xMin: -0.72, xMax: -0.38, yMin: 0.58, yMax: 0.69, zMin: 0.50, zMax: 0.84, fn: (_x, y, _z) => y - MIRROR_STALK_CUT_Y },
  // 6. Sidepod inner valley crease left & right
  { xMin: 0.34, xMax: 0.48, yMin: 0.24, yMax: 0.68, zMin: -0.52, zMax: 0.72, fn: (x, _y, _z) => x - SIDEPOD_INNER_X },
  { xMin: -0.48, xMax: -0.34, yMin: 0.24, yMax: 0.68, zMin: -0.52, zMax: 0.72, fn: (x, _y, _z) => -x - SIDEPOD_INNER_X },
  // 7. Outer sidepod flat top-deck shoulder + front/rear caps left & right (analytically sliced on all 4 edges!)
  { xMin: 0.38, xMax: 0.84, yMin: 0.24, yMax: 0.68, zMin: -0.50, zMax: 0.70, fn: (_x, y, z) => y - sidepodOuterCutY(z) },
  { xMin: -0.84, xMax: -0.38, yMin: 0.24, yMax: 0.68, zMin: -0.50, zMax: 0.70, fn: (_x, y, z) => y - sidepodOuterCutY(z) },
  { xMin: 0.38, xMax: 0.84, yMin: 0.22, yMax: 0.56, zMin: -0.52, zMax: -0.38, fn: (_x, _y, z) => z - SIDEPOD_TOP_ZMIN },
  { xMin: -0.84, xMax: -0.38, yMin: 0.22, yMax: 0.56, zMin: -0.52, zMax: -0.38, fn: (_x, _y, z) => z - SIDEPOD_TOP_ZMIN },
  { xMin: 0.38, xMax: 0.84, yMin: 0.52, yMax: 0.70, zMin: 0.56, zMax: 0.72, fn: (_x, _y, z) => z - SIDEPOD_TOP_ZMAX },
  { xMin: -0.84, xMax: -0.38, yMin: 0.52, yMax: 0.70, zMin: 0.56, zMax: 0.72, fn: (_x, _y, z) => z - SIDEPOD_TOP_ZMAX },
  // 7b. Headrest top surround analytic cuts (zMin, zMax, +-xMax)
  { xMin: -0.26, xMax: 0.26, yMin: 0.68, yMax: 0.82, zMin: -0.28, zMax: -0.16, fn: (_x, _y, z) => z - HEADREST_MIN_Z },
  { xMin: -0.26, xMax: 0.26, yMin: 0.68, yMax: 0.82, zMin: -0.02, zMax: 0.10, fn: (_x, _y, z) => z - HEADREST_MAX_Z },
  { xMin: 0.15, xMax: 0.27, yMin: 0.68, yMax: 0.82, zMin: -0.26, zMax: 0.08, fn: (x, _y, _z) => x - HEADREST_MAX_X },
  { xMin: -0.27, xMax: -0.15, yMin: 0.68, yMax: 0.82, zMin: -0.26, zMax: 0.08, fn: (x, _y, _z) => -x - HEADREST_MAX_X },
  // 7c. Engine cover cooling-cannon inner valley wall + airbox roof edge (analytically sliced -> ZERO sawtooth!)
  { xMin: 0.16, xMax: 0.32, yMin: 0.42, yMax: 0.80, zMin: -1.38, zMax: -0.44, fn: (x, _y, z) => x - cannonSpineCutX(z) },
  { xMin: -0.32, xMax: -0.16, yMin: 0.42, yMax: 0.80, zMin: -1.38, zMax: -0.44, fn: (x, _y, z) => -x - cannonSpineCutX(z) },
  { xMin: 0.03, xMax: 0.12, yMin: 0.77, yMax: 0.99, zMin: -0.98, zMax: -0.38, fn: (x, _y, _z) => x - AIRBOX_ROOF_X },
  { xMin: -0.12, xMax: -0.03, yMin: 0.77, yMax: 0.99, zMin: -0.98, zMax: -0.38, fn: (x, _y, _z) => -x - AIRBOX_ROOF_X },
  { xMin: -0.32, xMax: 0.32, yMin: 0.40, yMax: 0.80, zMin: -1.42, zMax: -1.28, fn: (_x, _y, z) => z + 1.34 },
  { xMin: -0.32, xMax: 0.32, yMin: 0.40, yMax: 0.80, zMin: -0.54, zMax: -0.40, fn: (_x, _y, z) => z + 0.48 },
  // 9. Rear wing pylons: top under the mainplane, front of the carbon tail, base of the forward part of each plate
  { xMin: -0.16, xMax: 0.16, yMin: 0.70, yMax: 0.78, zMin: -2.12, zMax: -1.58, fn: (_x, y, _z) => y - PYLON_TOP_Y },
  { xMin: -0.16, xMax: 0.16, yMin: 0.38, yMax: 0.76, zMin: -1.80, zMax: -1.70, fn: (_x, _y, z) => z + 1.75 },
  { xMin: 0.03, xMax: 0.13, yMin: 0.48, yMax: 0.56, zMin: -1.77, zMax: -1.58, fn: (_x, y, _z) => y - PYLON_BASE_Y },
  { xMin: -0.13, xMax: -0.03, yMin: 0.48, yMax: 0.56, zMin: -1.77, zMax: -1.58, fn: (_x, y, _z) => y - PYLON_BASE_Y },
  // 10. Rear wing endplate foot: where the painted endplate ends against the carbon of the rear suspension box
  { xMin: 0.37, xMax: 0.62, yMin: 0.38, yMax: 0.62, zMin: -1.80, zMax: -1.70, fn: (_x, _y, z) => z + 1.75 },
  { xMin: -0.62, xMax: -0.37, yMin: 0.38, yMax: 0.62, zMin: -1.80, zMax: -1.70, fn: (_x, _y, z) => z + 1.75 },
  { xMin: 0.37, xMax: 0.62, yMin: 0.36, yMax: 0.44, zMin: -1.92, zMax: -1.73, fn: (_x, y, _z) => y - 0.40 },
  { xMin: -0.62, xMax: -0.37, yMin: 0.36, yMax: 0.44, zMin: -1.92, zMax: -1.73, fn: (_x, y, _z) => y - 0.40 },
  // 11. Top of the floor deck
  { xMin: -0.95, xMax: 0.95, yMin: 0.18, yMax: 0.23, zMin: -1.22, zMax: 2.06, fn: (_x, y, _z) => y - FLOOR_DECK_TOP_Y },
  // A straight return below the floor logo joins the two shell primitives
  // around the 125 mm mould line, including their rounded corners.
  { xMin: -0.91, xMax: 0.91, yMin: 0.08, yMax: 0.18, zMin: -1.2, zMax: 1.33, fn: (_x, y) => y - FLOOR_RETURN_Y },
  // 8. Bargeboard outer vane mid-band cuts (y=0.22 and y=0.35)
  { xMin: 0.80, xMax: 0.92, yMin: 0.12, yMax: 0.49, zMin: 0.89, zMax: 1.14, fn: (_x, y, _z) => y - 0.22 },
  { xMin: 0.80, xMax: 0.92, yMin: 0.12, yMax: 0.49, zMin: 0.89, zMax: 1.14, fn: (_x, y, _z) => y - 0.35 },
  { xMin: -0.92, xMax: -0.80, yMin: 0.12, yMax: 0.49, zMin: 0.89, zMax: 1.14, fn: (_x, y, _z) => y - 0.22 },
  { xMin: -0.92, xMax: -0.80, yMin: 0.12, yMax: 0.49, zMin: 0.89, zMax: 1.14, fn: (_x, y, _z) => y - 0.35 },
  // 9. Rear wing flap vs horizontal mainplane transition at z = -2.13
  { xMin: -0.56, xMax: 0.56, yMin: 0.74, yMax: 0.92, zMin: -2.20, zMax: -2.06, fn: (_x, _y, z) => z + 2.13 },
  // 10. Centerline x=0 along airbox / engine cover / shark fin
  { xMin: -0.14, xMax: 0.14, yMin: 0.44, yMax: 1.04, zMin: -1.84, zMax: 0.18, fn: (x, _y, _z) => x },
  // 11. Front wing endplate upper rim cut at y = 0.295 (prevents LOD1 inner endplate tris from spilling into FRAMES.H)
  { xMin: 0.62, xMax: 0.72, yMin: 0.24, yMax: 0.42, zMin: 2.22, zMax: 2.86, fn: (_x, y, _z) => y - 0.295 },
  { xMin: -0.72, xMax: -0.62, yMin: 0.24, yMax: 0.42, zMin: 2.22, zMax: 2.86, fn: (_x, y, _z) => y - 0.295 },
  // Painted lip below the outboard tips, beyond the full front-wing artwork.
  { xMin: 0.72, xMax: 0.92, yMin: 0.1, yMax: 0.18, zMin: 2.05, zMax: 2.85, fn: (_x, y) => y - WING_TIP_RETURN_Y },
  { xMin: -0.92, xMax: -0.72, yMin: 0.1, yMax: 0.18, zMin: 2.05, zMax: 2.85, fn: (_x, y) => y - WING_TIP_RETURN_Y },
  // Low-detail triangles can span from the wing root into the sponsor run.
  // Split at the lookup clamp so the artwork remains exactly 1:1.
  { xMin: 0.15, xMax: 0.23, yMin: 0.08, yMax: 0.35, zMin: 2.1, zMax: 3.02, fn: x => x - WING_ROOT_UV_X },
  { xMin: -0.23, xMax: -0.15, yMin: 0.08, yMax: 0.35, zMin: 2.1, zMax: 3.02, fn: x => -x - WING_ROOT_UV_X },
  // 12. Clean nose flank / noseSide boundary cut at z = 2.05 (empty 4cm gap between slots)
  { xMin: -0.28, xMax: 0.28, yMin: 0.24, yMax: 0.56, zMin: 1.98, zMax: 2.12, fn: (_x, _y, z) => z - 2.05 },
];

// ---------------------------------------------------------------------------
// Mesh classification helpers
// ---------------------------------------------------------------------------

function matNameOf(mesh) {
  if (!mesh || !mesh.material) return '';
  if (Array.isArray(mesh.material)) return mesh.material.map((m) => (m && m.name) || '').join(' ');
  return mesh.material.name || '';
}

function fullPathName(obj) {
  const parts = [];
  let cur = obj;
  while (cur) {
    if (cur.name) parts.push(cur.name);
    cur = cur.parent;
  }
  return parts.join('/').toLowerCase();
}

export function isPaintMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  if (mesh.userData && (mesh.userData.liveryNumber || mesh.userData.driverBody)) return false;
  const mn = matNameOf(mesh).toLowerCase();
  if (/\bpaint\b/.test(mn)) return true;
  if (/body_shell|chassis|sidepod|engine|nose|wing|halo|mirror/.test((mesh.name || '').toLowerCase())) {
    if (/carbon|metal|tyre|tire|rubber|glass|visor|light|brake|disc|rim|wheel/.test(mn)) return false;
    return mn.includes('livery') || mn.includes('body');
  }
  return false;
}

export function isWheelCoverMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  const n = fullPathName(mesh);
  const mn = matNameOf(mesh).toLowerCase();
  return /wheelcover|wheel_cover|aerocover/.test(n) || /wheel_cover|aerocover/.test(mn);
}

export function isHelmetMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  const n = fullPathName(mesh);
  const mn = matNameOf(mesh).toLowerCase();
  if (/visor|glass/.test(n) || /visor|glass/.test(mn)) return false;
  return /helmet/.test(n) || /helmet/.test(mn);
}

export function isSuitMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  if (mesh.userData && mesh.userData.driverBody) return false;
  const n = fullPathName(mesh);
  const mn = matNameOf(mesh).toLowerCase();
  return /suit|driver_body|torso|race_suit/.test(n) || /suit/.test(mn);
}

export function isGloveMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  if (mesh.userData && mesh.userData.driverBody) return false;
  const n = fullPathName(mesh);
  const mn = matNameOf(mesh).toLowerCase();
  return /glove/.test(n) || /glove/.test(mn);
}

export function isSteeringWheelMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.geometry) return false;
  const n = fullPathName(mesh);
  return /steering|steer_wheel|steerwheel/.test(n);
}

export function detectPaintPartKind(mesh) {
  const nm = fullPathName(mesh);
  if (/halo/.test(nm)) return 'halo';
  if (/mirror/.test(nm)) return 'mirror';
  if (/rear.*endplate|rwendplate|rw_end/.test(nm)) return 'rearWingEndplate';
  if (/front.*endplate|fwendplate|fw_end/.test(nm)) return 'frontWingEndplate';
  if (/flaprear|rear.*flap|drs/.test(nm)) return 'rearWingFlap';
  if (/rear.*wing|rw_main/.test(nm)) return 'rearWingMain';
  if (/front.*wing|fw_main|fw_flap/.test(nm)) return 'frontWing';
  if (/bargeboard|floor.*fence|floor_vane/.test(nm)) return 'bargeboard';
  return 'body';
}

// ---------------------------------------------------------------------------
// Outer-shell envelope maps (reject hidden internal bulkheads & overlapped lower foils)
// ---------------------------------------------------------------------------

function buildFrontWingTopMap(carPosArr, origIdxArr, triCount) {
  const GX = 112, GZ = 64;
  const XMIN = -0.92, XMAX = 0.92, ZMIN = 2.04, ZMAX = 2.98;
  const grid = new Float32Array(GX * GZ);
  grid.fill(-1);

  for (let t = 0; t < triCount; t++) {
    const i0 = origIdxArr[t * 3] * 3;
    const i1 = origIdxArr[t * 3 + 1] * 3;
    const i2 = origIdxArr[t * 3 + 2] * 3;
    const cz = (carPosArr[i0 + 2] + carPosArr[i1 + 2] + carPosArr[i2 + 2]) * (1 / 3);
    if (cz <= ZMIN || cz >= ZMAX) continue;
    const cx = (carPosArr[i0] + carPosArr[i1] + carPosArr[i2]) * (1 / 3);
    const ax = Math.abs(cx);
    if (ax > 0.91) continue;
    const cy = (carPosArr[i0 + 1] + carPosArr[i1 + 1] + carPosArr[i2 + 1]) * (1 / 3);
    if (ax > 0.635 && ax < 0.715 && cy > 0.255) continue;
    const noseConeHalfX = 0.235 - 0.115 * clamp((cz - 2.04) / 0.96, 0, 1);
    if (ax <= noseConeHalfX && cy >= noseFloorY(cz)) continue;

    const e1x = carPosArr[i1] - carPosArr[i0], e1y = carPosArr[i1 + 1] - carPosArr[i0 + 1], e1z = carPosArr[i1 + 2] - carPosArr[i0 + 2];
    const e2x = carPosArr[i2] - carPosArr[i0], e2y = carPosArr[i2 + 1] - carPosArr[i0 + 1], e2z = carPosArr[i2 + 2] - carPosArr[i0 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    if (ny / nl < 0.42) continue;

    const ix = clamp(Math.floor(((cx - XMIN) / (XMAX - XMIN)) * GX), 0, GX - 1);
    const iz = clamp(Math.floor(((cz - ZMIN) / (ZMAX - ZMIN)) * GZ), 0, GZ - 1);
    const idx = iz * GX + ix;
    if (cy > grid[idx]) grid[idx] = cy;
  }

  return (cx, cz) => {
    const ix = clamp(Math.floor(((cx - XMIN) / (XMAX - XMIN)) * GX), 0, GX - 1);
    const iz = clamp(Math.floor(((cz - ZMIN) / (ZMAX - ZMIN)) * GZ), 0, GZ - 1);
    return grid[iz * GX + ix];
  };
}

// Records maximum visible outward |X| STRICTLY inside the hollow rear engine-cover bulkhead zone
// (z in [-1.32, -0.50], y in [0.42, 0.66]) so ONLY hidden internal bulkheads/exhaust tunnels tucked
// behind the flat outer engine-cover wall are routed to CH_BLK, never touching the curved upper cannon
// (y > 0.66) or the lower sidepod undercut (z > -0.50)!
function buildSideOuterXMap(carPosArr, origIdxArr, triCount) {
  const GZ = 82, GY = 24;
  const ZMIN = -1.32, ZMAX = -0.50, YMIN = 0.42, YMAX = 0.66;
  const grid = new Float32Array(GZ * GY);
  grid.fill(-1);

  for (let t = 0; t < triCount; t++) {
    const i0 = origIdxArr[t * 3] * 3;
    const i1 = origIdxArr[t * 3 + 1] * 3;
    const i2 = origIdxArr[t * 3 + 2] * 3;
    const cz = (carPosArr[i0 + 2] + carPosArr[i1 + 2] + carPosArr[i2 + 2]) * (1 / 3);
    if (cz < ZMIN || cz > ZMAX) continue;
    const cy = (carPosArr[i0 + 1] + carPosArr[i1 + 1] + carPosArr[i2 + 1]) * (1 / 3);
    if (cy < YMIN || cy > YMAX) continue;
    const cx = (carPosArr[i0] + carPosArr[i1] + carPosArr[i2]) * (1 / 3);
    const ax = Math.abs(cx);
    if (cz < -1.14 && cy < 0.60 && ax > 0.34) continue;

    const e1x = carPosArr[i1] - carPosArr[i0], e1y = carPosArr[i1 + 1] - carPosArr[i0 + 1], e1z = carPosArr[i1 + 2] - carPosArr[i0 + 2];
    const e2x = carPosArr[i2] - carPosArr[i0], e2y = carPosArr[i2 + 1] - carPosArr[i0 + 1], e2z = carPosArr[i2 + 2] - carPosArr[i0 + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    const outX = (nx / nl) * (cx >= 0 ? 1 : -1);
    if (outX < 0.35) continue;

    const iz = clamp(Math.floor(((cz - ZMIN) / (ZMAX - ZMIN)) * GZ), 0, GZ - 1);
    const iy = clamp(Math.floor(((cy - YMIN) / (YMAX - YMIN)) * GY), 0, GY - 1);
    const idx = iz * GY + iy;
    if (ax > grid[idx]) grid[idx] = ax;
  }

  // Fill any sparse single-bin holes from adjacent Z neighbors so LOD1 is smooth too
  const smooth = new Float32Array(grid);
  for (let iz = 0; iz < GZ; iz++) {
    for (let iy = 0; iy < GY; iy++) {
      let m = grid[iz * GY + iy];
      if (iz > 0 && grid[(iz - 1) * GY + iy] > m) m = grid[(iz - 1) * GY + iy];
      if (iz < GZ - 1 && grid[(iz + 1) * GY + iy] > m) m = grid[(iz + 1) * GY + iy];
      smooth[iz * GY + iy] = m;
    }
  }

  return (cz, cy) => {
    if (cz < ZMIN || cz > ZMAX || cy < YMIN || cy > YMAX) return -1;
    const iz = clamp(Math.floor(((cz - ZMIN) / (ZMAX - ZMIN)) * GZ), 0, GZ - 1);
    const iy = clamp(Math.floor(((cy - YMIN) / (YMAX - YMIN)) * GY), 0, GY - 1);
    return smooth[iz * GY + iy];
  };
}

// ---------------------------------------------------------------------------
// Per-triangle chart classification (car frame, metres)
// ---------------------------------------------------------------------------
function classifyTriangleChart(cx, cy, cz, nx, ny, nz, fwTopYFn, sideOuterXFn) {
  const ax = Math.abs(cx);
  const sgn = cx >= 0 ? 1 : -1;
  const outX = nx * sgn;

  // The two thin camera fairings project out of the nose above the wing.
  // Their lids must follow their casings, not the foils half a metre below.
  if (cz > 1.94 && cz < 2.18 && ax >= 0.17 && ax < 0.32 && cy > 0.42 && cy < 0.51) return CH_BODY_PLAIN;

  // 1. Non-livery structural components inside Body_shell[0] paint primitive:
  //    Front brake ducts, wheel brows & painted suspension wishbones
  if (cz > 1.24 && cz < 2.04 && cy < 0.60) {
    // Allow up to ax = 0.24 at z = 1.85..2.04 so noseFlank suspension fairing stays intact!
    const noseMaxX = cz > 1.78 ? 0.245 : 0.27 - 0.05 * clamp((cz - 1.24) / 0.54, 0, 1);
    if (ax > noseMaxX) return CH_BLK;
  }
  // Rear brake ducts / wheel fairings & rear suspension (excluding rear wing endplates)
  // Behind z = -1.56 the box reaches in to ax = 0.16: the beam wing and its mounts are carbon over their full span
  // (stopping at 0.34 left white slivers along the beam wing).
  if (cz > -1.90 && cz < -1.14 && cy < 0.60 && ax > (cz < -1.56 ? 0.16 : 0.34)) {
    const isRwEndplate = cz < -1.75 && cy > 0.40 && ax >= 0.39 && ax <= 0.60;
    if (!isRwEndplate) return CH_BLK;
  }
  // Rear underfloor diffuser strakes
  if (cz < -1.08 && cy < 0.22 && ax < 0.36) return CH_BLK;
  // The pylons carry the wing finish, without a second projection of the wing sponsors.
  if (cz < -1.75 && cz > -2.10 && ax < 0.16 && cy > 0.40 && cy < PYLON_TOP_Y) return CH_W_PLAIN;
  // The pylons lean forward: ahead of z = -1.75 the plates start at PYLON_BASE_Y
  // (all four borders of the pylon boxes are analytic cuts, BODY_BOUNDARY_CUTS 9).
  if (cz >= -1.75 && cz < -1.60 && ax > 0.045 && ax < 0.115 && cy > PYLON_BASE_Y && cy < PYLON_TOP_Y) return CH_W_PLAIN;
  // The lower return and upper fillet are a continuous part of the side
  // skirt. The structural underside is a different primitive below SKIN_Y.
  if (cz < 2.04 && cz > -1.20 &&
      (cy < FLOOR_RETURN_Y || (ny < -0.78 && cy < 0.19) || (ny > 0.50 && cy < FLOOR_DECK_TOP_Y))) return CH_FNC;

  // 2. Bargeboards & front floor fences
  const isOuterBargeboard = cz >= 0.90 && cz <= 1.13 && ax >= 0.84 && cy <= 0.50;
  if (isOuterBargeboard) {
    if (outX > 0.35 && cy >= 0.22 && cy <= 0.35) return cx >= 0 ? CH_BL : CH_BR;
    return CH_FNC;
  }
  if (cz >= 0.43 && cz < 0.90 && ax >= 0.74 && cy <= 0.38) {
    return CH_FNC;
  }

  // 3. Rear Wing assembly (z < -1.75, y > 0.39)
  if (cz < -1.75 && cy > 0.39) {
    const rweInnerX = 0.38 + 0.15 * clamp((cy - 0.45) / 0.40, 0, 1);
    if (ax >= rweInnerX && ax <= 0.61) {
      if (outX > 0.30) return cx >= 0 ? CH_L_RWE : CH_R_RWE;
      return cx >= 0 ? CH_RWL : CH_RWR;
    }
    if (ax < 0.56 && cy > 0.73) {
      if (ny < 0.15 && cz < -2.07 && nz < 0.05) {
        return CH_W_FLAP;
      }
      // Front face of upper DRS flap ONLY (rearWing at y=0.905 -> arc s < 0.088; zero overlap with rearWingBack!)
      if (ny >= 0.15 && cz < -2.13 && nz > 0.25 && rearWingArcFromTE(cx, cy, cz) < 0.088) {
        return CH_WM_FLAP;
      }
      if (ny >= 0.35 && cz >= -2.13) {
        return CH_T_RWM;
      }
    }
    return CH_W_PLAIN;
  }

  // 4. Front Wing & Nose Tip region (z > 2.04)
  if (cz > 2.04) {
    const noseConeHalfX = 0.235 - 0.115 * clamp((cz - 2.04) / 0.96, 0, 1);
    const isNose = ax <= noseConeHalfX && cy >= noseFloorY(cz);
    if (!isNose) {
      if (ax > 0.72 && cy < WING_TIP_RETURN_Y) return cx >= 0 ? CH_FWL : CH_FWR;
      // The centre of the low foil sits directly under the nose. It shares x,z
      // with the nose decals, not their paint. Keep it on the plain wing chart.
      if (ax < 0.08 && cz < 2.65) return cx >= 0 ? CH_FWL : CH_FWR;
      if (ax >= 0.635 && ax <= 0.705 && cy >= 0.135 && cy <= 0.295 && cz >= 2.26 && cz <= 2.82 && ny < 0.50) {
        if (outX > 0.38) return cx >= 0 ? CH_L_FWE : CH_R_FWE;
        if (outX < -0.38) return CH_FI;
        return cx >= 0 ? CH_FWL : CH_FWR;
      }
      // Exposed upper surfaces of front wing foils across full wingspan ax <= 0.91
      // (excluding tall endplate rim cy > 0.255 at ax in [0.635..0.715]); lower stacked foils use team wing paint CH_FWL/CH_FWR (never CH_BLK!)
      if (ax <= 0.91 && ny > 0.38 && !(ax > 0.635 && ax < 0.715 && cy > 0.255)) {
        if (fwTopYFn) {
          const topY = fwTopYFn(cx, cz);
          if (topY > -1 && cy < topY - 0.028) return cx >= 0 ? CH_FWL : CH_FWR;
        }
        return CH_T_FW;
      }
      return cx >= 0 ? CH_FWL : CH_FWR;
    }
  }

  // 5. Mirror housings & stalks (analytically sliced at x=MIRROR_STALK_X and y=MIRROR_STALK_CUT_Y!)
  if (ax >= MIRROR_STALK_X && ax <= 0.70 && cy >= MIRROR_STALK_CUT_Y && cy <= 0.76 && cz >= 0.52 && cz <= 0.82) {
    if (ax >= 0.45 && cy >= 0.676 && cy <= 0.730 && nz > 0.48 && ny > -0.45 && ny < 0.58) {
      return CH_M;
    }
    return CH_M_PLAIN;
  }

  // 6. Halo (underside routes to CH_H_PLAIN solid halo paint: ZERO black sawtooth on onboard & ZERO mirror overlap!)
  const isHaloPillar = cz >= 0.68 && cz <= 1.02 && ax <= 0.12 && cy >= HALO_PILLAR_CUT_Y;
  const isHaloHoop =
    cz >= -0.15 && cz <= 0.83 && cy >= HALO_REAR_CUT_Y &&
    !(cz < 0.12 && ax < 0.24) &&
    !(cz >= 0.50 && ax >= 0.39);
  if (isHaloPillar || isHaloHoop) {
    if (!isHaloPillar && cz > 0.21 && cadHaloFrontFaces(nx, ny, nz, cx, cy, cz)) {
      return CH_HF;
    }
    if (!isHaloPillar && cz >= -0.04 && cz <= 0.62 && ax > 0.14 && outX > 0.45 && ny > -0.35 && ny < 0.55) {
      return CH_HS;
    }
    if (cadHaloPillarFaces(nx, ny, nz, cx, cy, cz)) {
      return CH_HP;
    }
    if (!isHaloPillar && cadHaloUnderFaces(nx, ny, nz, cx, cy, cz)) {
      return CH_HU;
    }
    if (ny < -0.35 && !isHaloPillar) return CH_H_PLAIN;
    return CH_H;
  }

  // 7. Main Car Body
  // Flat vertical shark fin behind engine cover spine (analytically sliced at x=0 -> zero top-edge sawtooth!)
  if (cz < -1.08 && ax < 0.045 && cy > 0.62) {
    return cx >= 0 ? CH_L_FIN : CH_R_FIN;
  }
  // Thin upper shark-fin spine strictly BEHIND the airbox (-1.08..-0.86, never colliding with airbox z=-0.84..-0.48!)
  if (cz < -0.86 && cz >= -1.08 && ax < 0.032 && cy > 0.75) {
    return cx >= 0 ? CH_L_FIN : CH_R_FIN;
  }
  // Front-most nose tip cap
  if (cz > 2.86 && nz > 0.55 && ax < 0.14) {
    return CH_T;
  }
  // Ahead of cockpit opening (z > COCKPIT_FRONT_Z = 0.74): analytically sliced along ax = noseDeckHalfX(z)
  if (cz > COCKPIT_FRONT_Z) {
    if (ax <= noseDeckHalfX(cz) && cy >= noseFloorY(cz) + 0.07 && ny > 0.08) {
      return CH_T;
    }
    if (outX < -0.15) return CH_BODY_PLAIN;
    return cx >= 0 ? CH_L : CH_R;
  }

  // Headrest top surround directly behind the driver's helmet (analytically sliced on all 3 boundaries!)
  // The deck is flat at y 0.72..0.735. The halo's rear legs rise out of it and are not part of it (cy > 0.745).
  if (cz >= HEADREST_MIN_Z && cz <= HEADREST_MAX_Z && ax <= HEADREST_MAX_X && cy >= 0.70 && cy <= HEADREST_DECK_MAX_Y && ny > 0.20) {
    return CH_T;
  }

  // Radiator intake. Black: the backplate at the bottom of the sidepod mouth (z about 0.52) and the round pipe that
  // pokes through it and runs back inside the sidepod. The pipe is taken whole, to its far end, by distance from its axis, and the
  // backplate ends on the fold where it meets the duct walls, so neither border runs across a panel. The duct walls
  // and the undercut below the inlet lip stay paint.
  if (cz > 0.38 && cz < 0.68 && ax > 0.32 && ax < 0.54 && cy > 0.46 && cy < 0.60 && outX < 0.18 && nz > 0.70) return CH_BLK;
  if (cz > INLET_PIPE_Z0 && cz < INLET_PIPE_Z1) {
    const f = (INLET_PIPE_AXIS_Z - cz) / INLET_PIPE_AXIS_STEP;   // the axis is extended in a straight line at both ends
    const i = Math.max(0, Math.min(INLET_PIPE_AXIS.length / 2 - 2, Math.floor(f))), u = f - i;
    const dx = INLET_PIPE_AXIS[2 * i] + u * (INLET_PIPE_AXIS[2 * i + 2] - INLET_PIPE_AXIS[2 * i]) - ax;
    const dy = INLET_PIPE_AXIS[2 * i + 1] + u * (INLET_PIPE_AXIS[2 * i + 3] - INLET_PIPE_AXIS[2 * i + 1]) - cy;
    const r = Math.hypot(dx, dy);
    if (cz > 0.44) {
      if (r < (cz < 0.525 ? INLET_PIPE_RIM_R : INLET_PIPE_R)) return CH_BLK;
    } else if (r < INLET_PIPE_R && outX * dx + ny * dy > 0.5 * r) {
      return CH_BLK;   // only the wall of this pipe (it faces the axis), not the second pipe that joins it at z = -1.0
    }
  }

  // Outer sidepod flat top deck: analytically sliced on ALL 4 edges (SIDEPOD_INNER_X, sidepodOuterCutY,
  // SIDEPOD_TOP_ZMIN, SIDEPOD_TOP_ZMAX) with ZERO normal-threshold sawtooth!
  if (
    ax >= SIDEPOD_INNER_X &&
    cz >= SIDEPOD_TOP_ZMIN &&
    cz <= SIDEPOD_TOP_ZMAX &&
    cy >= sidepodOuterCutY(cz) &&
    ny > 0.05
  ) {
    return CH_T_SP;
  }

  // Airbox roof & hollow airbox intake cavity (analytically sliced at ax = AIRBOX_ROOF_X = 0.068):
  // keeps airbox:L/R strictly on the outer roll-hoop side walls with zero double-wall jumps,
  // while only truly inward-facing hollow duct faces (outX < -0.20) map to CH_BLK so the
  // forward-curving outer painted intake fairing never shows a black wedge!
  if (cz >= -0.96 && cz <= -0.40 && cy >= 0.76 && ax < 0.16) {
    if (ax < AIRBOX_ROOF_X) return ny < -0.10 ? CH_BLK : CH_T;
    if (outX < -0.20 || (ny < -0.35 && outX < 0.15)) return CH_BLK;
  }

  // Cockpit side wall & intake inner wall occluded behind the sidepod (strictly above floor cy > 0.26!):
  // Prevents sidepodLower & sidepodInlet from double-projecting onto the recessed cockpit tub wall.
  if (
    cz >= SIDEPOD_TOP_ZMIN &&
    cz <= SIDEPOD_TOP_ZMAX &&
    cy > 0.26 &&
    cy < sidepodOuterCutY(cz) + 0.03 &&
    cy < 0.61 &&
    (ax < SIDEPOD_INNER_X || (cz >= 0.22 && ax < 0.50))
  ) {
    return CH_BODY_PLAIN;
  }

  // Analytically sliced inner cooling-cannon valley & spine (ax < cannonSpineCutX(cz)):
  // Separates the outer painted cannon flanks (engineCover, engineCoverRear) from the inboard
  // engine-cover spine/valley with a razor-smooth sliced curve (ZERO triangle sawtooth, ZERO jumps!).
  if (cz >= -1.34 && cz <= -0.48 && cy >= 0.44 && cy <= 0.785 && ax < cannonSpineCutX(cz)) {
    return CH_T;
  }

  // Strictly backfacing hidden inner duct walls (outX < -0.25) route to CH_T_CENTER / CH_BODY_PLAIN
  // so no logos ever ghost inside hollow intakes.
  if (outX < -0.25 && cy > 0.40 && cz < -0.20) return CH_T_CENTER;
  if (outX < -0.25) return CH_BODY_PLAIN;
  return cx >= 0 ? CH_L : CH_R;
}

// ---------------------------------------------------------------------------
// Per-vertex UV evaluation for an assigned chart (1:1 isotropic metres)
// ---------------------------------------------------------------------------

const _spXZ = [0, 0];

function writeVertexUvForChart(chartId, x, y, z, outArr, outOff) {
  const sgn = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  switch (chartId) {
    case CH_T: {
      frameUV('T', clamp(x, -0.96, 0.96), y, clamp(z, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_T_SP: {
      mapSidepodTopXZ(x, y, z, _spXZ);
      frameUV('T', _spXZ[0], y, _spXZ[1], outArr, outOff);
      return;
    }
    case CH_L: {
      const sy = clamp(mapBodySideY(ax, y, z), 0.02, 1.22);
      const sz = clamp(mapBodySideZ(ax, y, z), -2.58, 3.00);
      frameUV('L', x, sy, sz, outArr, outOff);
      return;
    }
    case CH_R: {
      const sy = clamp(mapBodySideY(ax, y, z), 0.02, 1.22);
      const sz = clamp(mapBodySideZ(ax, y, z), -2.58, 3.00);
      frameUV('R', x, sy, sz, outArr, outOff);
      return;
    }
    case CH_L_SPLOW: {
      frameUV('L', x, clamp(y - 0.145, 0.02, 1.22), clamp(z, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_R_SPLOW: {
      frameUV('R', x, clamp(y - 0.145, 0.02, 1.22), clamp(z, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_L_SPINLET: {
      frameUV('L', x, clamp(y - 0.085, 0.02, 1.22), clamp(z, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_R_SPINLET: {
      frameUV('R', x, clamp(y - 0.085, 0.02, 1.22), clamp(z, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_L_FIN: {
      // Exact 1:1 rigid shift of flat vertical CAD shark fin onto GEOM.engineFin (-1.40, 0.795)
      frameUV('L', x, clamp(y + 0.065, 0.02, 1.22), clamp(z - 0.055, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_R_FIN: {
      frameUV('R', x, clamp(y + 0.065, 0.02, 1.22), clamp(z - 0.055, -2.58, 3.00), outArr, outOff);
      return;
    }
    case CH_H: {
      // Strictly keep every top/rear halo vertex inside FRAMES.H.rect [6..518, ROW_AUX+4..ROW_AUX+250] with mipmap margin.
      frameUV('H', clamp(x, -0.340, 0.340), y, clamp(z - 0.06, -0.33, 0.855), outArr, outOff);
      return;
    }
    case CH_H_PLAIN: {
      // Solid painted halo background (corner of FRAMES.H with zero logos) for unbranded underside slivers
      frameUV('H', 0.0, 0.85, -0.33, outArr, outOff);
      return;
    }
    case CH_HS: {
      const q = cadHaloArmAt(ax, y, z);
      const sClamped = clamp(q.s, HALO_SIDE.z0, HALO_SIDE.z1);
      const uHS = x > 0 ? HALO_SIDE.z0 + HALO_SIDE.z1 - sClamped : sClamped;
      const vHS = clamp(q.e * 0.962, -0.041, 0.041);
      const px = 650 * uHS + (1389 - HALO_SIDE.z0 * 650);
      const py = -650 * vHS + (ROW_AUX + 336);
      outArr[outOff] = px / 2048;
      outArr[outOff + 1] = 1 - py / 2048;
      return;
    }
    case CH_HF: {
      const q = cadHaloFrontAt(x, y, z);
      const uHF = clamp(-q.s, -HALO_FRONT.half, HALO_FRONT.half);
      const vScale = 1.015 + 0.048 * smoothstep(0.06, 0.14, Math.abs(q.s));
      const vHF = clamp((q.d * HF_SIN + q.e * HF_COS) * vScale, -HALO_FRONT.h, HALO_FRONT.h);
      const px = HALO_FRONT.ppm * uHF + 842;
      const py = -HALO_FRONT.ppm * vHF + (ROW_AUX + 402.5);
      outArr[outOff] = px / 2048;
      outArr[outOff + 1] = 1 - py / 2048;
      return;
    }
    case CH_HU: {
      const q = cadHaloFrontAt(x, y, z);
      const uHU = clamp(-q.s, -HALO_UNDER.half, HALO_UNDER.half);
      const vHU = clamp(HALO_UNDER.dMid - q.d, -HALO_UNDER.h, HALO_UNDER.h);
      const px = HALO_UNDER.ppm * uHU + HALO_UNDER.cx;
      const py = -HALO_UNDER.ppm * vHU + (ROW_AUX + HALO_UNDER.cyOff);
      outArr[outOff] = px / 2048;
      outArr[outOff + 1] = 1 - py / 2048;
      return;
    }
    case CH_HP: {
      const uHP = clamp(-x, -HALO_PILLAR.halfW, HALO_PILLAR.halfW);
      const vHP = clamp(
        (y - HALO_PILLAR.y0) * HALO_PILLAR.wy + (HALO_PILLAR.z0 - z) * HALO_PILLAR.wz - HALO_PILLAR.vOff,
        -HALO_PILLAR.halfH,
        HALO_PILLAR.halfH
      );
      const px = HALO_PILLAR.ppm * uHP + HALO_PILLAR.cx;
      const py = -HALO_PILLAR.ppm * vHP + (ROW_AUX + HALO_PILLAR.cyOff);
      outArr[outOff] = px / 2048;
      outArr[outOff + 1] = 1 - py / 2048;
      return;
    }
    case CH_W_FLAP: {
      const s = rearWingArcFromTE(x, y, z);
      const wx = clamp(x, -0.55, 0.55);
      const wy = clamp(0.952 - s, 0.72, 0.98);
      frameUV('W', wx, wy, z, outArr, outOff);
      return;
    }
    case CH_WM_FLAP: {
      const s = rearWingArcFromTE(x, y, z);
      const wx = clamp(-x, -0.55, 0.55);
      const wy = clamp(0.952 - s, 0.870, 0.98);
      frameUV('W', wx, wy, z, outArr, outOff);
      return;
    }
    case CH_W_PLAIN: {
      // Continue the painted flap band around the unlettered return. Sample
      // the margin outside both wordmarks, not the colour below the flap.
      const wy = clamp(0.952 - rearWingArcFromTE(x, y, z), 0.72, 0.952);
      frameUV('W', 0.54, wy, z, outArr, outOff);
      return;
    }
    case CH_T_RWM: {
      frameUV('T', clamp(x, -0.54, 0.54), y, clamp(z - 0.135, -2.58, -1.90), outArr, outOff);
      return;
    }
    case CH_L_RWE: {
      frameUV('L', x, clamp(mapRwEndplateY(ax, y), 0.02, 1.22), clamp(z - 0.14, -2.58, -1.70), outArr, outOff);
      return;
    }
    case CH_R_RWE: {
      frameUV('R', x, clamp(mapRwEndplateY(ax, y), 0.02, 1.22), clamp(z - 0.14, -2.58, -1.70), outArr, outOff);
      return;
    }
    case CH_RWL:
      frameUV('RWL', x, y, z, outArr, outOff);
      return;
    case CH_RWR:
      frameUV('RWR', x, y, z, outArr, outOff);
      return;
    case CH_T_FW: {
      // Below the nose the wing still takes the wing colour, never its badge.
      frameUV('T', sgn * clamp(ax, WING_ROOT_UV_X, 0.92), y, clamp(z, 2.00, 3.00), outArr, outOff);
      return;
    }
    case CH_L_FWE: {
      frameUV('L', x, clamp(y - 0.050, 0.02, 1.22), clamp(z - 0.175, 1.90, 3.00), outArr, outOff);
      return;
    }
    case CH_R_FWE: {
      frameUV('R', x, clamp(y - 0.050, 0.02, 1.22), clamp(z - 0.175, 1.90, 3.00), outArr, outOff);
      return;
    }
    case CH_FI: {
      // Strictly clamped inside FRAMES.FI rect so tall LOD1 endplate verts NEVER spill up into FRAMES.H!
      frameUV('FI', x, clamp(y - 0.013, 0.02, 0.295), clamp(z - 0.155, 2.10, 2.66), outArr, outOff);
      return;
    }
    case CH_FWL:
      frameUV('FWL', x, y, z, outArr, outOff);
      return;
    case CH_FWR:
      frameUV('FWR', x, y, z, outArr, outOff);
      return;
    case CH_M: {
      const relX = x - sgn * 0.575;
      const relZ = z - 0.720;
      const dx = clamp(relX * 0.986 - sgn * relZ * 0.165, -ATLAS_REF.mirror.maxHalfW, ATLAS_REF.mirror.maxHalfW);
      const dy = clamp(y - 0.701, -ATLAS_REF.mirror.maxHalfH, ATLAS_REF.mirror.maxHalfH);
      frameUV('M', sgn * ATLAS_REF.mirror.absX + dx, ATLAS_REF.mirror.y + dy, ATLAS_REF.mirror.z, outArr, outOff);
      return;
    }
    case CH_M_PLAIN: {
      frameUV('M', ATLAS_REF.mirror.absX - 0.095, ATLAS_REF.mirror.y + 0.045, ATLAS_REF.mirror.z, outArr, outOff);
      return;
    }
    case CH_BL:
    case CH_BR: {
      const bz = FENCE_POS[0] + clamp(z - 1.012, -0.132, 0.132);
      const by = FENCE_POS[1] - 0.025 + clamp(y - 0.285, -0.078, 0.078);
      frameUV(chartId === CH_BL ? 'BL' : 'BR', x, by, bz, outArr, outOff);
      return;
    }
    case CH_T_CENTER:
      // Spine paint color from FRAMES.T centerline (x=0) for hidden inward duct walls (zero double logos!).
      // The lookup stays behind the cockpit opening, which FRAMES.T paints black on the centerline for
      // z in -0.33..0.60: walls beside it would otherwise show as black slashes on the airbox flanks.
      frameUV('T', 0, y, clamp(z, -2.58, T_CENTER_MAX_Z), outArr, outOff);
      return;
    case CH_BLK:
      frameUV('BLK', x, y, z, outArr, outOff);
      return;
    case CH_FNC:
    case CH_BODY_PLAIN:
    default:
      frameUV('FNC', x, y, z, outArr, outOff);
      return;
  }
}

// ---------------------------------------------------------------------------
// Fast seam vertex splitter
// ---------------------------------------------------------------------------

function splitMeshAndWriteUv2(mesh, triCharts, carMat, localPosArr, origIdxArr, triCount) {
  const geo = mesh.geometry;
  const origVertCount = geo.attributes.position.count;

  const firstChart = new Uint8Array(origVertCount);
  const dupMap = new Map();
  const extraVertSrc = [];
  const extraVertChart = [];
  const newIdx = new Uint32Array(triCount * 3);

  for (let t = 0; t < triCount; t++) {
    const ch = triCharts[t];
    const base = t * 3;
    for (let k = 0; k < 3; k++) {
      const v = origIdxArr[base + k];
      const fc = firstChart[v];
      if (fc === 0) {
        firstChart[v] = ch;
        newIdx[base + k] = v;
      } else if (fc === ch) {
        newIdx[base + k] = v;
      } else {
        const key = v * 64 + ch;
        let nv = dupMap.get(key);
        if (nv === undefined) {
          nv = origVertCount + extraVertSrc.length;
          dupMap.set(key, nv);
          extraVertSrc.push(v);
          extraVertChart.push(ch);
        }
        newIdx[base + k] = nv;
      }
    }
  }

  const extraCount = extraVertSrc.length;
  const newVertCount = origVertCount + extraCount;

  if (extraCount > 0) {
    const attrNames = Object.keys(geo.attributes);
    for (let a = 0; a < attrNames.length; a++) {
      const name = attrNames[a];
      if (name === LIVERY_UV_ATTR) continue;
      const attr = geo.attributes[name];
      const itemSize = attr.itemSize;
      if (attr.isInterleavedBufferAttribute || attr.normalized) {
        const dstArr = new Float32Array(newVertCount * itemSize);
        for (let i = 0; i < origVertCount; i++) {
          const o = i * itemSize;
          if (itemSize >= 1) dstArr[o] = attr.getX(i);
          if (itemSize >= 2) dstArr[o + 1] = attr.getY(i);
          if (itemSize >= 3) dstArr[o + 2] = attr.getZ(i);
          if (itemSize >= 4) dstArr[o + 3] = attr.getW(i);
        }
        for (let i = 0; i < extraCount; i++) {
          const sv = extraVertSrc[i];
          const o = (origVertCount + i) * itemSize;
          if (itemSize >= 1) dstArr[o] = attr.getX(sv);
          if (itemSize >= 2) dstArr[o + 1] = attr.getY(sv);
          if (itemSize >= 3) dstArr[o + 2] = attr.getZ(sv);
          if (itemSize >= 4) dstArr[o + 3] = attr.getW(sv);
        }
        geo.setAttribute(name, new THREE.BufferAttribute(dstArr, itemSize));
      } else {
        const srcArr = attr.array;
        const Ctor = srcArr.constructor;
        const dstArr = new Ctor(newVertCount * itemSize);
        dstArr.set(srcArr, 0);
        for (let i = 0; i < extraCount; i++) {
          const srcOff = extraVertSrc[i] * itemSize;
          const dstOff = (origVertCount + i) * itemSize;
          for (let j = 0; j < itemSize; j++) {
            dstArr[dstOff + j] = srcArr[srcOff + j];
          }
        }
        geo.setAttribute(name, new THREE.BufferAttribute(dstArr, itemSize, attr.normalized));
      }
    }
  }

  if (newVertCount <= 65535) {
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(newIdx), 1));
  } else {
    geo.setIndex(new THREE.BufferAttribute(newIdx, 1));
  }

  const uv2 = new Float32Array(newVertCount * 2);
  const e = carMat.elements;

  for (let v = 0; v < origVertCount; v++) {
    const ch = firstChart[v] || CH_BODY_PLAIN;
    const lx = localPosArr[v * 3];
    const ly = localPosArr[v * 3 + 1];
    const lz = localPosArr[v * 3 + 2];
    const cx = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
    const cy = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
    const cz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
    writeVertexUvForChart(ch, cx, cy, cz, uv2, v * 2);
  }
  for (let i = 0; i < extraCount; i++) {
    const srcV = extraVertSrc[i];
    const ch = extraVertChart[i];
    const lx = localPosArr[srcV * 3];
    const ly = localPosArr[srcV * 3 + 1];
    const lz = localPosArr[srcV * 3 + 2];
    const cx = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
    const cy = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
    const cz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
    writeVertexUvForChart(ch, cx, cy, cz, uv2, (origVertCount + i) * 2);
  }

  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uv2, 2));
  return { vertsAdded: extraCount, newVertCount };
}

// ---------------------------------------------------------------------------
// Conformal Race-Number Patch Extraction
// ---------------------------------------------------------------------------

function clipPolyPlane(poly, axis, val, keepGreater) {
  if (!poly.length) return poly;
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const da = keepGreater ? a[axis] - val : val - a[axis];
    const db = keepGreater ? b[axis] - val : val - b[axis];
    const aIn = da >= -1e-6;
    const bIn = db >= -1e-6;
    if (aIn && bIn) {
      out.push(b);
    } else if (aIn && !bIn) {
      const t = da / (da - db);
      out.push(lerpVert(a, b, t));
    } else if (!aIn && bIn) {
      const t = da / (da - db);
      out.push(lerpVert(a, b, t));
      out.push(b);
    }
  }
  return out;
}

function lerpVert(a, b, t) {
  const nx = a.nx + (b.nx - a.nx) * t;
  const ny = a.ny + (b.ny - a.ny) * t;
  const nz = a.nz + (b.nz - a.nz) * t;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    nx: nx / nl,
    ny: ny / nl,
    nz: nz / nl,
  };
}

function buildNumberDecalGeometry(paintMeshes, rootInv) {
  const outPos = [];
  const outNorm = [];
  const outUv = [];
  const NS = NUMBER_PATCH_SPEC.nose;
  const FS = NUMBER_PATCH_SPEC.fin;

  const mat = new THREE.Matrix4();
  const nMat = new THREE.Matrix3();

  for (let m = 0; m < paintMeshes.length; m++) {
    const mesh = paintMeshes[m];
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    if (!pos) continue;
    const norm = geo.attributes.normal;
    const idx = geo.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

    mat.copy(rootInv).multiply(mesh.matrixWorld);
    nMat.getNormalMatrix(mat);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      _v0.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      _v1.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      _v2.fromBufferAttribute(pos, i2).applyMatrix4(mat);

      const minZ = Math.min(_v0.z, _v1.z, _v2.z);
      const maxZ = Math.max(_v0.z, _v1.z, _v2.z);
      const minY = Math.min(_v0.y, _v1.y, _v2.y);
      const maxY = Math.max(_v0.y, _v1.y, _v2.y);
      const minX = Math.min(_v0.x, _v1.x, _v2.x);
      const maxX = Math.max(_v0.x, _v1.x, _v2.x);

      const maybeNose = maxZ >= NS.zMin && minZ <= NS.zMax && maxX >= -NS.xHalf && minX <= NS.xHalf && maxY >= NS.yMin;
      const maybeFin = maxZ >= FS.zMin && minZ <= FS.zMax && maxY >= FS.yMin && minY <= FS.yMax && minX <= FS.xMax && maxX >= -FS.xMax;
      if (!maybeNose && !maybeFin) continue;

      _e1.subVectors(_v1, _v0);
      _e2.subVectors(_v2, _v0);
      _fn.crossVectors(_e1, _e2);
      if (_fn.lengthSq() < 1e-12) continue;
      _fn.normalize();

      const makeTriVerts = (useFaceNorm) => {
        const verts = [_v0, _v1, _v2];
        const ids = [i0, i1, i2];
        const arr = new Array(3);
        for (let k = 0; k < 3; k++) {
          let nx = _fn.x, ny = _fn.y, nz = _fn.z;
          if (!useFaceNorm && norm) {
            const tv = new THREE.Vector3().fromBufferAttribute(norm, ids[k]).applyMatrix3(nMat).normalize();
            if (tv.dot(_fn) > 0.25) { nx = tv.x; ny = tv.y; nz = tv.z; }
          }
          arr[k] = { x: verts[k].x, y: verts[k].y, z: verts[k].z, nx, ny, nz };
        }
        return arr;
      };

      if (maybeNose && _fn.y >= NS.minNy) {
        let poly = makeTriVerts(false);
        poly = clipPolyPlane(poly, 'z', NS.zMin, true);
        poly = clipPolyPlane(poly, 'z', NS.zMax, false);
        poly = clipPolyPlane(poly, 'x', -NS.xHalf, true);
        poly = clipPolyPlane(poly, 'x', NS.xHalf, false);
        poly = clipPolyPlane(poly, 'y', NS.yMin, true);
        if (poly.length >= 3) {
          for (let k = 1; k < poly.length - 1; k++) {
            const tri = [poly[0], poly[k], poly[k + 1]];
            for (let j = 0; j < 3; j++) {
              const p = tri[j];
              outPos.push(p.x + p.nx * NS.offset, p.y + p.ny * NS.offset, p.z + p.nz * NS.offset);
              outNorm.push(p.nx, p.ny, p.nz);
              const u = NS.u0 + ((p.x + NS.xHalf) / (2 * NS.xHalf)) * (NS.u1 - NS.u0);
              const v = NS.v0 + ((NS.zMax - p.z) / (NS.zMax - NS.zMin)) * (NS.v1 - NS.v0);
              outUv.push(clamp(u, NS.u0, NS.u1), clamp(v, NS.v0, NS.v1));
            }
          }
        }
      }

      if (maybeFin && Math.abs(_fn.x) >= FS.minNx) {
        const isLeft = _fn.x > 0;
        const cx = (_v0.x + _v1.x + _v2.x) / 3;
        if ((isLeft && cx < -0.015) || (!isLeft && cx > 0.015)) continue;
        if (Math.abs(cx) > FS.xMax) continue;
        let poly = makeTriVerts(true);
        poly = clipPolyPlane(poly, 'z', FS.zMin, true);
        poly = clipPolyPlane(poly, 'z', FS.zMax, false);
        poly = clipPolyPlane(poly, 'y', FS.yMin, true);
        poly = clipPolyPlane(poly, 'y', FS.yMax, false);
        if (poly.length >= 3) {
          const ox = (isLeft ? 1 : -1) * FS.offset;
          for (let k = 1; k < poly.length - 1; k++) {
            const tri = [poly[0], poly[k], poly[k + 1]];
            for (let j = 0; j < 3; j++) {
              const p = tri[j];
              outPos.push(p.x + ox, p.y, p.z);
              outNorm.push(isLeft ? 1 : -1, 0, 0);
              const zFrac = isLeft
                ? (FS.zMax - p.z) / (FS.zMax - FS.zMin)
                : (p.z - FS.zMin) / (FS.zMax - FS.zMin);
              const u = FS.u0 + zFrac * (FS.u1 - FS.u0);
              const v = FS.v0 + ((p.y - FS.yMin) / (FS.yMax - FS.yMin)) * (FS.v1 - FS.v0);
              outUv.push(clamp(u, FS.u0, FS.u1), clamp(v, FS.v0, FS.v1));
            }
          }
        }
      }
    }
  }

  if (outPos.length < 9) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(outPos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(outNorm), 3));
  const uvArr = new Float32Array(outUv);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uvArr.slice(), 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// Body mesh UV projection entry point
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Smooth borders of the black (carbon) areas of the paint shell
// ---------------------------------------------------------------------------
// classifyTriangleChart decides black or paint one triangle at a time, so on a smooth surface the border between the
// two follows triangle edges and shows as a sawtooth. The pass below replaces every such border by a smooth curve:
// it blurs "is black" over the surface as a per-vertex field, slices the triangles along the field's 0.5 line (which
// only splits triangles in their own plane: the shape of the car does not change) and lets each piece take the side
// of the line it lies on. Borders that already run along a fold of the model or along an analytic cut stay where
// they are.
const SEAM_FIELD_ATTR = '_seamField';
const BLK_CREASE_COS = Math.cos((30 * Math.PI) / 180);   // a fold at least this sharp is a border of its own
const BLK_SMOOTH_SIGMA = 0.03;                           // metres the field is blurred over
const _wgUv0 = [0, 0], _wgUv1 = [0, 0], _wgUv2 = [0, 0];

// Groups of charts whose border against the rest of the paint is smoothed the same way as the black borders, one pass
// per group, in this order. The charts of a group look up a different part of the artwork than their neighbours, so a
// border that follows the triangles shows as a row of shards wherever the artwork differs across it.
//
// The view from above meets the flanks on the chassis sides: upright panels made of a few long triangles that reach
// from one border to the next. The blur spreads by edges, not by metres, so it would hand whole triangles of such a
// panel to the view from above, which sees them edge-on: a block or spikes of the top colour on the flank. In that
// pass a piece only joins the view from above if it faces up at least SEAM_TOP_MIN_UP (see pieceFacesUp).
const SEAM_TOP_MIN_UP = 0.3;   // |normal.y|, about 17 degrees off upright
const SEAM_GROUPS = [
  { charts: [CH_BODY_PLAIN] },
  { charts: [CH_T_CENTER] },
  { charts: [CH_T, CH_T_SP, CH_T_CENTER], minUp: SEAM_TOP_MIN_UP },
  { charts: [CH_FWL, CH_FWR] },
  { charts: [CH_RWL, CH_RWR] },
].map(({ charts, minUp = 0 }) => {
  const g = new Uint8Array(CH_COUNT);
  for (const c of charts) g[c] = 1;
  g.minUp = minUp;
  return g;
});

function isDirectionalChart(c) {
  return c === CH_L || c === CH_R || c === CH_T || c === CH_T_SP ||
    c === CH_L_FIN || c === CH_R_FIN || c === CH_L_RWE || c === CH_R_RWE ||
    c === CH_L_FWE || c === CH_R_FWE || c === CH_W_FLAP || c === CH_WM_FLAP ||
    c === CH_T_FW || c === CH_T_RWM || c === CH_H || c === CH_HS || c === CH_HF ||
    c === CH_HU || c === CH_HP ||
    c === CH_M || c === CH_BL || c === CH_BR || c === CH_FI;
}

// Winding guard: prevent any decimated LOD1 folded/inverted sliver from mirroring artwork
function windingGuardChart(ch, x0, y0, z0, x1, y1, z1, x2, y2, z2) {
  if (!isDirectionalChart(ch)) return ch;
  writeVertexUvForChart(ch, x0, y0, z0, _wgUv0, 0);
  writeVertexUvForChart(ch, x1, y1, z1, _wgUv1, 0);
  writeVertexUvForChart(ch, x2, y2, z2, _wgUv2, 0);
  const area2 = (_wgUv1[0] - _wgUv0[0]) * (_wgUv2[1] - _wgUv0[1]) - (_wgUv2[0] - _wgUv0[0]) * (_wgUv1[1] - _wgUv0[1]);
  if (area2 >= -1e-11) return ch;
  if (ch === CH_H || ch === CH_HS || ch === CH_HF || ch === CH_HU || ch === CH_HP) return CH_H_PLAIN;
  if (ch === CH_M) return CH_M_PLAIN;
  if (ch === CH_W_FLAP || ch === CH_WM_FLAP) return CH_W_PLAIN;
  const cx = x0 + x1 + x2;
  if (ch === CH_L_RWE || ch === CH_R_RWE) return cx >= 0 ? CH_RWL : CH_RWR;
  if (ch === CH_L_FWE || ch === CH_R_FWE || ch === CH_FI) return cx >= 0 ? CH_FWL : CH_FWR;
  if (ch === CH_BL || ch === CH_BR) return CH_FNC;
  return ((y0 + y1 + y2) / 3 > 0.45 && (z0 + z1 + z2) / 3 < 0.05) ? CH_T_CENTER : CH_BODY_PLAIN;
}

function edgeOnBoundaryCut(P, a, b) {
  for (let c = 0; c < BODY_BOUNDARY_CUTS.length; c++) {
    const cut = BODY_BOUNDARY_CUTS[c];
    let ok = true;
    for (let k = 0; k < 2 && ok; k++) {
      const o = (k ? b : a) * 3;
      const x = P[o], y = P[o + 1], z = P[o + 2];
      ok = x >= cut.xMin - 1e-3 && x <= cut.xMax + 1e-3 && y >= cut.yMin - 1e-3 && y <= cut.yMax + 1e-3 &&
        z >= cut.zMin - 1e-3 && z <= cut.zMax + 1e-3 && Math.abs(cut.fn(x, y, z)) <= 2e-3;
    }
    if (ok) return true;
  }
  return false;
}

// Surface topology of a mesh, built once and shared by every border pass: vertices welded by position, the edges
// between them with their two triangles, and which edges lie on a smooth panel (not on a fold of the model).
function buildSurfaceTopology(P, idx, triCount) {
  // Weld by position so both sides of a seam in the vertex buffer see the same field. Positions are quantised to
  // 0.05 mm (coarser only for a mesh larger than 6.5 m) and packed into one number, 17 bits per axis.
  const vertCount = P.length / 3;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let v = 0; v < vertCount; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const q = Math.min(2e4, 131000 / Math.max(1e-6, maxX - minX, maxY - minY, maxZ - minZ));
  const weld = new Int32Array(vertCount);
  const byPos = new Map();
  for (let v = 0; v < vertCount; v++) {
    const k = (Math.round((P[v * 3] - minX) * q) * 131072 + Math.round((P[v * 3 + 1] - minY) * q)) * 131072 +
      Math.round((P[v * 3 + 2] - minZ) * q);
    let w = byPos.get(k);
    if (w === undefined) { w = byPos.size; byPos.set(k, w); }
    weld[v] = w;
  }
  const W = byPos.size;

  const triN = new Float32Array(triCount * 3);
  const triA = new Float32Array(triCount);
  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
    const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz);
    triA[t] = nl * 0.5;
    if (nl > 1e-12) { triN[t * 3] = nx / nl; triN[t * 3 + 1] = ny / nl; triN[t * 3 + 2] = nz / nl; }
  }

  // Edges between welded vertices: each keeps its first two triangles; a third one makes it a fold.
  const edgeOf = new Map();
  const cap = triCount * 3;
  const eA = new Int32Array(cap), eB = new Int32Array(cap), eT0 = new Int32Array(cap), eT1 = new Int32Array(cap);
  const eV0 = new Int32Array(cap), eV1 = new Int32Array(cap);
  let E = 0;
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const va = idx[t * 3 + k], vb = idx[t * 3 + (k + 1) % 3];
      const wa = weld[va], wb = weld[vb];
      if (wa === wb) continue;
      const key = wa < wb ? wa * W + wb : wb * W + wa;
      const ei = edgeOf.get(key);
      if (ei === undefined) {
        edgeOf.set(key, E);
        eA[E] = wa; eB[E] = wb; eT0[E] = t; eT1[E] = -1; eV0[E] = va; eV1[E] = vb;
        E++;
      } else if (eT1[ei] === -1) eT1[ei] = t;
      else eT1[ei] = -2;
    }
  }
  const eFlat = new Uint8Array(E);
  const eLen = new Float32Array(E);
  for (let ei = 0; ei < E; ei++) {
    const t0 = eT0[ei], t1 = eT1[ei];
    if (t1 < 0) continue;
    eFlat[ei] = (triA[t0] < 1e-12 || triA[t1] < 1e-12 ||
      triN[t0 * 3] * triN[t1 * 3] + triN[t0 * 3 + 1] * triN[t1 * 3 + 1] + triN[t0 * 3 + 2] * triN[t1 * 3 + 2] > BLK_CREASE_COS) ? 1 : 0;
    const a = eV0[ei] * 3, b = eV1[ei] * 3;
    eLen[ei] = Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
  }
  return { weld, W, triA, eA, eB, eT0, eT1, eV0, eV1, eFlat, eLen, E, minX, minY, minZ, maxX, maxY, maxZ };
}

// Finds the sawtooth borders of one labelling of the triangles (label[t] is 0 or 1): edges between a 0 and a 1 triangle
// that run across a smooth panel and not along an analytic cut. Returns null when there are none.
function findSawtoothBorders(topo, P, triCount, label) {
  let any1 = false, any0 = false;
  for (let t = 0; t < triCount && !(any1 && any0); t++) {
    if (label[t]) any1 = true; else any0 = true;
  }
  if (!any1 || !any0) return null;

  const { W, eA, eB, eT0, eT1, eV0, eV1, eFlat, eLen, E } = topo;
  const smoothEdge = new Uint8Array(E);
  const pinned = new Uint8Array(W);        // vertices of the borders that stay: along a fold or an analytic cut
  const ragged = [];
  let linkLen = 0, linkCount = 0;
  for (let ei = 0; ei < E; ei++) {
    const t0 = eT0[ei], t1 = eT1[ei];
    if (t1 < 0) continue;
    const border = label[t0] !== label[t1];
    if (eFlat[ei] && !(border && edgeOnBoundaryCut(P, eV0[ei], eV1[ei]))) {
      smoothEdge[ei] = 1;
      linkLen += eLen[ei];
      linkCount++;
      if (border) ragged.push(ei);
    } else if (border) {
      pinned[eA[ei]] = 1; pinned[eB[ei]] = 1;
    }
  }
  if (ragged.length === 0) return null;
  return { smoothEdge, pinned, ragged, meanLen: linkLen / linkCount };
}

// Plans the smooth border from the sawtooth borders found by findSawtoothBorders. Returns { field, altChart }:
//   field     per vertex, 0 .. 1 = share of label 1 around it, to be sliced at 0.5
//   altChart  per triangle: the chart the triangle (or a piece of it) takes when it ends on the other side of the
//             new border, handed on from the nearest triangle of that side
function planBorderSmoothing(P, idx, triCount, triCharts, dark, topo, borders) {
  const { weld, W, triA, eA, eB, eT0, eT1, E } = topo;
  const { smoothEdge, pinned, ragged, meanLen } = borders;
  const vertCount = P.length / 3;

  // Start: share of black among the triangles around each vertex. Vertices of the borders that stay are held at 0.5.
  let f = new Float32Array(W);
  const wSum = new Float32Array(W);
  for (let t = 0; t < triCount; t++) {
    const blk = dark[t] ? triA[t] : 0;
    for (let k = 0; k < 3; k++) { const w = weld[idx[t * 3 + k]]; f[w] += blk; wSum[w] += triA[t]; }
  }
  for (let w = 0; w < W; w++) f[w] = pinned[w] ? 0.5 : (wSum[w] > 0 ? f[w] / wSum[w] : 0);

  // Blur along the surface (never across a fold). Each pass spreads by about 0.65 of an edge length.
  const passes = Math.max(2, Math.min(60, Math.round(Math.pow(BLK_SMOOTH_SIGMA / (0.65 * meanLen), 2))));
  // Only the surface within 4 sigma of a sawtooth border takes part: further out the blur cannot move the 0.5 line.
  const cell = 2 * BLK_SMOOTH_SIGMA, reach4 = 2;
  const gx = Math.floor((topo.maxX - topo.minX) / cell) + 1, gy = Math.floor((topo.maxY - topo.minY) / cell) + 1;
  const gz = Math.floor((topo.maxZ - topo.minZ) / cell) + 1;
  const near = new Uint8Array(gx * gy * gz);
  const cellAt = (v, k, min, n) => Math.min(n - 1, Math.max(0, Math.floor((P[v * 3 + k] - min) / cell)));
  for (let i = 0; i < ragged.length; i++) {
    for (let s = 0; s < 2; s++) {
      const v = s ? topo.eV1[ragged[i]] : topo.eV0[ragged[i]];
      const cx = cellAt(v, 0, topo.minX, gx), cy = cellAt(v, 1, topo.minY, gy), cz = cellAt(v, 2, topo.minZ, gz);
      if (near[cx + gx * (cy + gy * cz)] === 2) continue;
      for (let z = Math.max(0, cz - reach4); z <= Math.min(gz - 1, cz + reach4); z++) {
        for (let y = Math.max(0, cy - reach4); y <= Math.min(gy - 1, cy + reach4); y++) {
          for (let x = Math.max(0, cx - reach4); x <= Math.min(gx - 1, cx + reach4); x++) {
            const c = x + gx * (y + gy * z);
            if (near[c] === 0) near[c] = 1;
          }
        }
      }
      near[cx + gx * (cy + gy * cz)] = 2;
    }
  }
  const isNear = (v) => near[cellAt(v, 0, topo.minX, gx) + gx * (cellAt(v, 1, topo.minY, gy) + gy * cellAt(v, 2, topo.minZ, gz))] !== 0;
  let actCount = 0;
  const act = new Int32Array(E);
  const deg = new Uint16Array(W);
  for (let ei = 0; ei < E; ei++) {
    if (!smoothEdge[ei] || !(isNear(topo.eV0[ei]) || isNear(topo.eV1[ei]))) continue;
    act[actCount++] = ei;
    deg[eA[ei]]++; deg[eB[ei]]++;
  }
  let g = new Float32Array(W);
  for (let p = 0; p < passes; p++) {
    g.set(f);
    for (let i = 0; i < actCount; i++) {
      const a = eA[act[i]], b = eB[act[i]];
      g[a] += f[b]; g[b] += f[a];
    }
    for (let w = 0; w < W; w++) g[w] = pinned[w] ? 0.5 : g[w] / (1 + deg[w]);
    const sw = f; f = g; g = sw;
  }

  // Chart for the triangles the new border runs through, or leaves on the other side: handed on across the old border.
  const altChart = new Uint8Array(triCount);
  const queue = [];
  const reach = (from, to) => {
    if (altChart[to] !== 0) return;
    const o = to * 3;
    const f0 = f[weld[idx[o]]], f1 = f[weld[idx[o + 1]]], f2 = f[weld[idx[o + 2]]];
    if (dark[to] ? Math.min(f0, f1, f2) >= 0.5 : Math.max(f0, f1, f2) <= 0.5) return;
    const ch = dark[from] !== dark[to] ? triCharts[from] : altChart[from];
    if (ch === 0) return;
    altChart[to] = ch;
    queue.push(to);
  };
  for (let i = 0; i < ragged.length; i++) {
    const t0 = eT0[ragged[i]], t1 = eT1[ragged[i]];
    reach(t0, t1); reach(t1, t0);
  }
  const triEdges = new Int32Array(triCount * 3).fill(-1);
  const fill = new Uint8Array(triCount);
  for (let ei = 0; ei < E; ei++) {
    if (!smoothEdge[ei]) continue;
    triEdges[eT0[ei] * 3 + fill[eT0[ei]]++] = ei;
    triEdges[eT1[ei] * 3 + fill[eT1[ei]]++] = ei;
  }
  for (let q = 0; q < queue.length; q++) {
    const t = queue[q];
    for (let k = 0; k < 3; k++) {
      const ei = triEdges[t * 3 + k];
      if (ei < 0) continue;
      const n = eT0[ei] === t ? eT1[ei] : eT0[ei];
      if (dark[n] === dark[t]) reach(t, n);
    }
  }

  const field = new Float32Array(vertCount);
  for (let v = 0; v < vertCount; v++) field[v] = f[weld[v]];
  return { field, altChart };
}

// The side projection (charts L and R) bends the lookup inside blend zones (mapBodySideY, mapBodySideZ). A lookup is
// written per vertex and the GPU interpolates it in a straight line, so a triangle larger than a blend zone drags the
// artwork across it as a spike: a straight colour border of the livery comes out as teeth. This splits the edges of
// side triangles until the straight-line lookup is within SIDE_LOOKUP_TOL_M of the real one everywhere on the triangle.
// Shape and shading do not change: every new vertex lies on an existing edge, with attributes interpolated.
const SIDE_LOOKUP_TOL_M = 0.002;          // on a fine mesh; a coarse one (a far LOD) gets SIDE_LOOKUP_TOL_PER_EDGE of its
const SIDE_LOOKUP_TOL_PER_EDGE = 0.08;    // mean edge length instead, never more than SIDE_LOOKUP_TOL_MAX_M
const SIDE_LOOKUP_TOL_MAX_M = 0.008;
const SIDE_LOOKUP_MIN_EDGE_M = 0.004;     // shorter edges are never split (the lookup has one hard step, at z = 2.05)
const SIDE_LOOKUP_MAX_LEVELS = 5;

function refineSideLookup(geo, carMat, triChartsIn) {
  const src = readCarSpace(geo, carMat);
  const origVertCount = src.carPosArr.length / 3;
  let triCount = src.triCount;
  let triCap = triCount + Math.max(1024, triCount >> 2);
  let tris = new Uint32Array(triCap * 3);
  tris.set(src.idxArr.subarray ? src.idxArr.subarray(0, triCount * 3) : src.idxArr);
  let charts = new Uint8Array(triCap);
  charts.set(triChartsIn.subarray(0, triCount));
  let vertCap = origVertCount + Math.max(1024, origVertCount >> 2);
  let P = new Float32Array(vertCap * 3);
  P.set(src.carPosArr);
  let vCount = origVertCount;
  const parents = [];                        // two per new vertex: it is the midpoint of these two

  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let v = 0; v < origVertCount; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const q = Math.min(2e4, 131000 / Math.max(1e-6, maxX - minX, maxY - minY, maxZ - minZ));
  // One number for the place of an edge's midpoint, the same for every triangle that shares the edge.
  const midKey = (a, b) => (Math.round(((P[a * 3] + P[b * 3]) * 0.5 - minX) * q) * 131072 +
    Math.round(((P[a * 3 + 1] + P[b * 3 + 1]) * 0.5 - minY) * q)) * 131072 +
    Math.round(((P[a * 3 + 2] + P[b * 3 + 2]) * 0.5 - minZ) * q);
  // Where the side projection looks up each vertex, as [height, length] in metres of the side frame (the same for
  // the left and the right chart). Filled on first use.
  let S = new Float32Array(vertCap * 2);
  let have = new Uint8Array(vertCap);
  const mapped = (v) => {
    if (have[v] === 1) return;
    const ax = Math.abs(P[v * 3]), y = P[v * 3 + 1], z = P[v * 3 + 2];
    S[v * 2] = clamp(mapBodySideY(ax, y, z), 0.02, 1.22);
    S[v * 2 + 1] = clamp(mapBodySideZ(ax, y, z), -2.58, 3.00);
    have[v] = 1;
  };
  // How far (metres on the car) the straight-line lookup is off at the middle of edge a-b, or of triangle a-b-c.
  const offMid = (a, b) => {
    const ax = Math.abs((P[a * 3] + P[b * 3]) * 0.5), y = (P[a * 3 + 1] + P[b * 3 + 1]) * 0.5, z = (P[a * 3 + 2] + P[b * 3 + 2]) * 0.5;
    return Math.hypot(
      clamp(mapBodySideY(ax, y, z), 0.02, 1.22) - (S[a * 2] + S[b * 2]) * 0.5,
      clamp(mapBodySideZ(ax, y, z), -2.58, 3.00) - (S[a * 2 + 1] + S[b * 2 + 1]) * 0.5
    );
  };
  const offCentre = (a, b, c) => {
    const ax = Math.abs((P[a * 3] + P[b * 3] + P[c * 3]) * (1 / 3));
    const y = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) * (1 / 3), z = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) * (1 / 3);
    return Math.hypot(
      clamp(mapBodySideY(ax, y, z), 0.02, 1.22) - (S[a * 2] + S[b * 2] + S[c * 2]) * (1 / 3),
      clamp(mapBodySideZ(ax, y, z), -2.58, 3.00) - (S[a * 2 + 1] + S[b * 2 + 1] + S[c * 2 + 1]) * (1 / 3)
    );
  };
  const edgeLen = (a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);

  // Coarse grid over the mesh: which cells hold the midpoint of an edge to split (a cheap test before the exact one).
  const cell = Math.max(0.02, Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 250);
  const gx = Math.floor((maxX - minX) / cell) + 3, gy = Math.floor((maxY - minY) / cell) + 3, gz = Math.floor((maxZ - minZ) / cell) + 3;
  const near = new Uint8Array(gx * gy * gz);
  const cellOf = (x, y, z) => (Math.floor((x - minX) / cell) + 1) + gx * ((Math.floor((y - minY) / cell) + 1) + gy * (Math.floor((z - minZ) / cell) + 1));

  let work = [];
  let lenSum = 0;
  for (let t = 0; t < triCount; t++) {
    if (charts[t] !== CH_L && charts[t] !== CH_R) continue;
    work.push(t);
    lenSum += edgeLen(tris[t * 3], tris[t * 3 + 1]) + edgeLen(tris[t * 3 + 1], tris[t * 3 + 2]) + edgeLen(tris[t * 3 + 2], tris[t * 3]);
  }
  if (work.length === 0) return triChartsIn;
  const tol = clamp(SIDE_LOOKUP_TOL_PER_EDGE * lenSum / (3 * work.length), SIDE_LOOKUP_TOL_M, SIDE_LOOKUP_TOL_MAX_M);
  for (let level = 0; level < SIDE_LOOKUP_MAX_LEVELS && work.length > 0; level++) {
    const flagged = new Set();
    near.fill(0);
    const flag = (a, b) => {
      flagged.add(midKey(a, b));
      const x = (P[a * 3] + P[b * 3]) * 0.5, y = (P[a * 3 + 1] + P[b * 3 + 1]) * 0.5, z = (P[a * 3 + 2] + P[b * 3 + 2]) * 0.5;
      // The cell of the midpoint, and the next one when the point is close to a cell wall.
      for (let k = 0; k < 8; k++) {
        near[cellOf(x + (k & 1 ? 2e-4 : -2e-4), y + (k & 2 ? 2e-4 : -2e-4), z + (k & 4 ? 2e-4 : -2e-4))] = 1;
      }
    };
    for (let wi = 0; wi < work.length; wi++) {
      const t = work[wi];
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      mapped(a); mapped(b); mapped(c);
      const lab = edgeLen(a, b), lbc = edgeLen(b, c), lca = edgeLen(c, a);
      if (lab < 0.02 && lbc < 0.02 && lca < 0.02) {
        // A small triangle whose corners all carry the same shift lies outside every blend zone (none is narrower).
        const da = S[a * 2] - P[a * 3 + 1], db = S[b * 2] - P[b * 3 + 1], dc = S[c * 2] - P[c * 3 + 1];
        const ea = S[a * 2 + 1] - P[a * 3 + 2], eb = S[b * 2 + 1] - P[b * 3 + 2], ec = S[c * 2 + 1] - P[c * 3 + 2];
        if (Math.abs(da - db) < 1e-4 && Math.abs(da - dc) < 1e-4 && Math.abs(ea - eb) < 1e-4 && Math.abs(ea - ec) < 1e-4) continue;
      }
      let any = false;
      if (lab >= SIDE_LOOKUP_MIN_EDGE_M && offMid(a, b) > tol) { flag(a, b); any = true; }
      if (lbc >= SIDE_LOOKUP_MIN_EDGE_M && offMid(b, c) > tol) { flag(b, c); any = true; }
      if (lca >= SIDE_LOOKUP_MIN_EDGE_M && offMid(c, a) > tol) { flag(c, a); any = true; }
      if (!any && offCentre(a, b, c) > tol) {
        if (lab >= lbc && lab >= lca) { if (lab >= SIDE_LOOKUP_MIN_EDGE_M) flag(a, b); }
        else if (lbc >= lca) { if (lbc >= SIDE_LOOKUP_MIN_EDGE_M) flag(b, c); }
        else if (lca >= SIDE_LOOKUP_MIN_EDGE_M) flag(c, a);
      }
    }
    if (flagged.size === 0) break;

    const midOf = new Map();
    const mid = (a, b) => {
      const k = a < b ? a * 4194304 + b : b * 4194304 + a;
      let m = midOf.get(k);
      if (m !== undefined) return m;
      m = vCount++;
      if (vCount > vertCap) {
        vertCap *= 2;
        const next = new Float32Array(vertCap * 3);
        next.set(P.subarray(0, (vCount - 1) * 3));
        P = next;
        const nextS = new Float32Array(vertCap * 2); nextS.set(S.subarray(0, (vCount - 1) * 2)); S = nextS;
        const nextHave = new Uint8Array(vertCap); nextHave.set(have.subarray(0, vCount - 1)); have = nextHave;
      }
      P[m * 3] = (P[a * 3] + P[b * 3]) * 0.5;
      P[m * 3 + 1] = (P[a * 3 + 1] + P[b * 3 + 1]) * 0.5;
      P[m * 3 + 2] = (P[a * 3 + 2] + P[b * 3 + 2]) * 0.5;
      parents.push(a, b);
      midOf.set(k, m);
      return m;
    };
    const hit = (a, b) => {
      const x = (P[a * 3] + P[b * 3]) * 0.5, y = (P[a * 3 + 1] + P[b * 3 + 1]) * 0.5, z = (P[a * 3 + 2] + P[b * 3 + 2]) * 0.5;
      return near[cellOf(x, y, z)] === 1 && flagged.has(midKey(a, b));
    };
    const next = [];
    const put = (t, a, b, c, ch) => {
      if (t < 0) {
        t = triCount++;
        if (triCount > triCap) {
          triCap *= 2;
          const nt = new Uint32Array(triCap * 3); nt.set(tris.subarray(0, (triCount - 1) * 3)); tris = nt;
          const nc = new Uint8Array(triCap); nc.set(charts.subarray(0, triCount - 1)); charts = nc;
        }
      }
      tris[t * 3] = a; tris[t * 3 + 1] = b; tris[t * 3 + 2] = c; charts[t] = ch;
      if (ch === CH_L || ch === CH_R) next.push(t);
    };
    const levelTris = triCount;
    for (let t = 0; t < levelTris; t++) {
      let a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2];
      const hab = hit(a, b), hbc = hit(b, c), hca = hit(c, a);
      const n = (hab ? 1 : 0) + (hbc ? 1 : 0) + (hca ? 1 : 0);
      if (n === 0) continue;
      const ch = charts[t];
      if (n === 3) {
        const mab = mid(a, b), mbc = mid(b, c), mca = mid(c, a);
        put(t, a, mab, mca, ch); put(-1, mab, b, mbc, ch); put(-1, mca, mbc, c, ch); put(-1, mab, mbc, mca, ch);
        continue;
      }
      // Turn the triangle so that edge a-b is split (and b-c too when two are).
      if (n === 1) {
        if (hbc) { const o = a; a = b; b = c; c = o; }
        else if (hca) { const o = c; c = b; b = a; a = o; }
        const mab = mid(a, b);
        put(t, a, mab, c, ch); put(-1, mab, b, c, ch);
      } else {
        if (!hab) { const o = a; a = b; b = c; c = o; }          // split: b-c, c-a
        else if (!hbc) { const o = c; c = b; b = a; a = o; }     // split: c-a, a-b
        const mab = mid(a, b), mbc = mid(b, c);
        put(t, mab, b, mbc, ch); put(-1, a, mab, mbc, ch); put(-1, a, mbc, c, ch);
      }
    }
    work = next;
  }

  const extra = vCount - origVertCount;
  if (extra === 0) return triChartsIn;
  const names = Object.keys(geo.attributes);
  for (let ai = 0; ai < names.length; ai++) {
    const name = names[ai];
    if (name === LIVERY_UV_ATTR) continue;
    const attr = geo.attributes[name], sz = attr.itemSize;
    const plain = !attr.isInterleavedBufferAttribute && !attr.normalized && (attr.array instanceof Float32Array);
    const dst = new Float32Array(vCount * sz);
    if (plain) dst.set(attr.array.subarray(0, origVertCount * sz));
    else {
      for (let i = 0; i < origVertCount; i++) {
        dst[i * sz] = attr.getX(i);
        if (sz >= 2) dst[i * sz + 1] = attr.getY(i);
        if (sz >= 3) dst[i * sz + 2] = attr.getZ(i);
        if (sz >= 4) dst[i * sz + 3] = attr.getW(i);
      }
    }
    for (let i = 0; i < extra; i++) {
      const a = parents[i * 2] * sz, b = parents[i * 2 + 1] * sz, o = (origVertCount + i) * sz;
      for (let k = 0; k < sz; k++) dst[o + k] = (dst[a + k] + dst[b + k]) * 0.5;
      if (name === 'normal' && sz === 3) {
        const nl = Math.hypot(dst[o], dst[o + 1], dst[o + 2]) || 1;
        dst[o] /= nl; dst[o + 1] /= nl; dst[o + 2] /= nl;
      }
    }
    geo.setAttribute(name, new THREE.BufferAttribute(dst, sz));
  }
  const outIdx = vCount <= 65535 ? new Uint16Array(triCount * 3) : new Uint32Array(triCount * 3);
  outIdx.set(tris.subarray(0, triCount * 3));
  geo.setIndex(new THREE.BufferAttribute(outIdx, 1));
  return charts.subarray(0, triCount);
}

function readCarSpace(geo, carMat) {
  const posAttr = geo.attributes.position;
  const vertCount = posAttr.count;
  const localPosArr = new Float32Array(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    localPosArr[i * 3] = posAttr.getX(i);
    localPosArr[i * 3 + 1] = posAttr.getY(i);
    localPosArr[i * 3 + 2] = posAttr.getZ(i);
  }
  let idxArr;
  if (geo.index) {
    idxArr = geo.index.array;
  } else {
    idxArr = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) idxArr[i] = i;
  }
  const e = carMat.elements;
  const isIdent =
    e[0] === 1 && e[5] === 1 && e[10] === 1 && e[15] === 1 &&
    e[1] === 0 && e[2] === 0 && e[3] === 0 && e[4] === 0 &&
    e[6] === 0 && e[7] === 0 && e[8] === 0 && e[9] === 0 &&
    e[11] === 0 && e[12] === 0 && e[13] === 0 && e[14] === 0;
  const carPosArr = isIdent ? localPosArr : new Float32Array(vertCount * 3);
  if (!isIdent) {
    for (let i = 0; i < vertCount; i++) {
      const lx = localPosArr[i * 3], ly = localPosArr[i * 3 + 1], lz = localPosArr[i * 3 + 2];
      carPosArr[i * 3] = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      carPosArr[i * 3 + 1] = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      carPosArr[i * 3 + 2] = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
    }
  }
  return { localPosArr, carPosArr, idxArr, triCount: Math.floor(idxArr.length / 3) };
}

// Box around the triangles a plan hands another chart to: the only ones its border can run through.
function plannedBox(P, idx, triCount, altChart) {
  const box = { xMin: Infinity, xMax: -Infinity, yMin: Infinity, yMax: -Infinity, zMin: Infinity, zMax: -Infinity };
  for (let t = 0; t < triCount; t++) {
    if (altChart[t] === 0) continue;
    for (let k = 0; k < 3; k++) {
      const o = idx[t * 3 + k] * 3;
      if (P[o] < box.xMin) box.xMin = P[o]; if (P[o] > box.xMax) box.xMax = P[o];
      if (P[o + 1] < box.yMin) box.yMin = P[o + 1]; if (P[o + 1] > box.yMax) box.yMax = P[o + 1];
      if (P[o + 2] < box.zMin) box.zMin = P[o + 2]; if (P[o + 2] > box.zMax) box.zMax = P[o + 2];
    }
  }
  box.xMin -= 1e-3; box.yMin -= 1e-3; box.zMin -= 1e-3; box.xMax += 1e-3; box.yMax += 1e-3; box.zMax += 1e-3;
  return box;
}

// How much a piece faces up or down: |normal.y| of the triangle, 0 for an upright panel, 1 for a level one.
function pieceFacesUp(P, a, b, c) {
  const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
  const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az;
  const vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  return len > 0 ? Math.abs(ny) / len : 1;
}

function chartShowsBlack(ch, cx, cy, cz) {
  return ch === CH_BLK ||
    (ch === CH_T && cz >= HEADREST_MIN_Z && cz <= HEADREST_MAX_Z && Math.abs(cx) <= HEADREST_MAX_X && cy >= 0.70);
}

// Chart of every triangle, and which of them show black: CH_BLK, and the headrest surround, which looks up the black
// cockpit opening of FRAMES.T.
function classifyTriangles(carPosArr, idxArr, triCount) {
  const fwTopYFn = buildFrontWingTopMap(carPosArr, idxArr, triCount);
  const sideOuterXFn = buildSideOuterXMap(carPosArr, idxArr, triCount);
  const triCharts = new Uint8Array(triCount);
  const dark = new Uint8Array(triCount);

  for (let t = 0; t < triCount; t++) {
    const i0 = idxArr[t * 3] * 3;
    const i1 = idxArr[t * 3 + 1] * 3;
    const i2 = idxArr[t * 3 + 2] * 3;

    const x0 = carPosArr[i0], y0 = carPosArr[i0 + 1], z0 = carPosArr[i0 + 2];
    const x1 = carPosArr[i1], y1 = carPosArr[i1 + 1], z1 = carPosArr[i1 + 2];
    const x2 = carPosArr[i2], y2 = carPosArr[i2 + 1], z2 = carPosArr[i2 + 2];

    const cx = (x0 + x1 + x2) * (1 / 3);
    const cy = (y0 + y1 + y2) * (1 / 3);
    const cz = (z0 + z1 + z2) * (1 / 3);

    const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
    const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;

    const ch = windingGuardChart(
      classifyTriangleChart(cx, cy, cz, nx, ny, nz, fwTopYFn, sideOuterXFn),
      x0, y0, z0, x1, y1, z1, x2, y2, z2
    );
    triCharts[t] = ch;
    if (chartShowsBlack(ch, cx, cy, cz)) dark[t] = 1;
  }
  return { triCharts, dark };
}

// Lookup of the plain side projection (charts L and R) at a point of the car, for tests: out = [u, v].
export function bodySideLookupUv(side, x, y, z, out = [0, 0]) {
  writeVertexUvForChart(side === 'R' ? CH_R : CH_L, x, y, z, out, 0);
  return out;
}

export function projectBodyMeshUv(mesh, rootInv) {
  let geo = mesh.geometry;
  if (!geo.attributes.position) return { vertsAdded: 0, chartCounts: {} };

  const carMat = new THREE.Matrix4().copy(rootInv).multiply(mesh.matrixWorld);

  const slicedGeo = sliceGeometryByCuts(geo, carMat, BODY_BOUNDARY_CUTS);
  if (slicedGeo !== geo) {
    mesh.geometry = slicedGeo;
    geo = slicedGeo;
  }

  let { localPosArr, carPosArr, idxArr: origIdxArr, triCount } = readCarSpace(geo, carMat);
  if (triCount === 0) return { vertsAdded: 0, chartCounts: {} };

  let { triCharts, dark } = classifyTriangles(carPosArr, origIdxArr, triCount);

  // Turn every sawtooth border into a smooth sliced curve: the borders of the black areas, and the borders between
  // groups of charts whose artwork differs across the border (see SEAM_GROUPS). One blurred field per kind of border,
  // all planned on the same surface, then one slicing pass along the 0.5 line of each field.
  const topo = buildSurfaceTopology(carPosArr, origIdxArr, triCount);
  const plans = [];
  for (let pass = 0; pass <= SEAM_GROUPS.length; pass++) {
    let label = dark;
    if (pass > 0) {
      const group = SEAM_GROUPS[pass - 1];
      label = new Uint8Array(triCount);
      for (let t = 0; t < triCount; t++) label[t] = group[triCharts[t]];
    }
    const borders = findSawtoothBorders(topo, carPosArr, triCount, label);
    if (!borders) continue;
    const plan = planBorderSmoothing(carPosArr, origIdxArr, triCount, triCharts, label, topo, borders);
    plan.attr = SEAM_FIELD_ATTR + pass;
    plan.label = label;
    plan.group = pass > 0 ? SEAM_GROUPS[pass - 1] : null;
    geo.setAttribute(plan.attr, new THREE.BufferAttribute(plan.field, 1));
    plans.push(plan);
  }
  if (plans.length > 0) {
    const nearBorder = new Uint8Array(triCount);
    for (const plan of plans) {
      const alt = plan.altChart;
      for (let t = 0; t < triCount; t++) if (alt[t] !== 0) nearBorder[t] = 1;
    }
    const triParent = [];
    const cutGeo = sliceGeometryByCuts(
      geo, carMat,
      plans.map((plan) => (plan.group === null
        ? { xMin: -100, xMax: 100, yMin: -100, yMax: 100, zMin: -100, zMax: 100, attr: plan.attr }
        : { ...plannedBox(carPosArr, origIdxArr, triCount, plan.altChart), attr: plan.attr })),
      triParent
    );
    for (const plan of plans) {
      plan.cutField = cutGeo.attributes[plan.attr].array;
      cutGeo.deleteAttribute(plan.attr);
      if (cutGeo !== geo) geo.deleteAttribute(plan.attr);
    }
    if (cutGeo !== geo) {
      mesh.geometry = cutGeo;
      geo = cutGeo;
    }
    ({ localPosArr, carPosArr, idxArr: origIdxArr, triCount } = readCarSpace(geo, carMat));
    const smoothed = new Uint8Array(triCount);
    const first = plans[0].group === null ? plans[0] : null;
    for (let t = 0; t < triCount; t++) {
      const src = triParent[t] !== undefined ? triParent[t] : t;
      const a = origIdxArr[t * 3], b = origIdxArr[t * 3 + 1], c = origIdxArr[t * 3 + 2];
      let ch = triCharts[src];
      if (!nearBorder[src]) {
        // No plan hands this triangle another chart: only the black plan could still move it.
        let stays = true;
        if (first) {
          const m = (first.cutField[a] + first.cutField[b] + first.cutField[c]) * (1 / 3);
          stays = (m >= 0.4995 && m <= 0.5005) || (m > 0.5) === (dark[src] === 1);
        }
        if (stays) { smoothed[t] = ch; continue; }
      }
      let black = dark[src] === 1;
      for (let pi = 0; pi < plans.length; pi++) {
        const plan = plans[pi], field = plan.cutField;
        const m = (field[a] + field[b] + field[c]) * (1 / 3);
        if (m >= 0.4995 && m <= 0.5005) continue;
        const isIn = m > 0.5;
        if (plan.group === null) {
          // Black border: a piece that changes sides takes the chart handed on from the other side.
          if (isIn === (plan.label[src] === 1)) continue;
          const cx = carPosArr[a * 3] + carPosArr[b * 3] + carPosArr[c * 3];
          ch = windingGuardChart(
            plan.altChart[src] || (isIn ? CH_BLK : (cx >= 0 ? CH_L : CH_R)),
            carPosArr[a * 3], carPosArr[a * 3 + 1], carPosArr[a * 3 + 2],
            carPosArr[b * 3], carPosArr[b * 3 + 1], carPosArr[b * 3 + 2],
            carPosArr[c * 3], carPosArr[c * 3 + 1], carPosArr[c * 3 + 2]
          );
          black = isIn;
        } else if (!black && isIn !== (plan.group[ch] === 1)) {
          // Chart border. It never moves a black border (those are final after the first plan). No winding guard
          // here: beside the border the surface is close to edge-on to the projection, where the guard would put
          // the per-triangle border back.
          const to = isIn === (plan.label[src] === 1) ? triCharts[src] : plan.altChart[src];
          if (to && !chartShowsBlack(
            to,
            (carPosArr[a * 3] + carPosArr[b * 3] + carPosArr[c * 3]) * (1 / 3),
            (carPosArr[a * 3 + 1] + carPosArr[b * 3 + 1] + carPosArr[c * 3 + 1]) * (1 / 3),
            (carPosArr[a * 3 + 2] + carPosArr[b * 3 + 2] + carPosArr[c * 3 + 2]) * (1 / 3)
          ) && !(plan.group.minUp > 0 && plan.group[to] === 1 && pieceFacesUp(carPosArr, a, b, c) < plan.group.minUp)) ch = to;
        }
      }
      smoothed[t] = ch;
    }
    triCharts = smoothed;
  }

  const refined = refineSideLookup(geo, carMat, triCharts);
  if (refined !== triCharts) {
    triCharts = refined;
    ({ localPosArr, carPosArr, idxArr: origIdxArr, triCount } = readCarSpace(geo, carMat));
  }
  const chartBins = new Int32Array(CH_COUNT);
  for (let t = 0; t < triCount; t++) chartBins[triCharts[t]]++;

  const { vertsAdded, newVertCount } = splitMeshAndWriteUv2(
    mesh, triCharts, carMat, localPosArr, origIdxArr, triCount
  );

  const chartCounts = {};
  for (let c = 1; c < CH_COUNT; c++) {
    if (chartBins[c] > 0) {
      const nm = CHART_NAMES[c];
      chartCounts[nm] = (chartCounts[nm] || 0) + chartBins[c];
    }
  }
  return { vertsAdded, newVertCount, triCount, chartCounts };
}

// ---------------------------------------------------------------------------
// Secondary part UV projections
// ---------------------------------------------------------------------------

export function projectWheelCoverUv(mesh) {
  const geo = mesh.geometry;
  const pos = geo && geo.attributes.position;
  if (!pos) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cy = (bb.min.y + bb.max.y) * 0.5;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  const radius = Math.max(0.05, (bb.max.y - bb.min.y) * 0.5, (bb.max.z - bb.min.z) * 0.5);
  const sgn = cx >= 0 ? 1 : -1;
  const inv2R = 0.5 / radius;
  const uv2 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const u = 0.5 - sgn * (pos.getZ(i) - cz) * inv2R;
    const v = 0.5 + (pos.getY(i) - cy) * inv2R;
    uv2[i * 2] = clamp(u, 0, 1);
    uv2[i * 2 + 1] = clamp(v, 0, 1);
  }
  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uv2, 2));
}

export function projectHelmetUv(mesh) {
  const geo = mesh.geometry;
  const pos = geo && geo.attributes.position;
  if (!pos) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cy = bb.min.y + (bb.max.y - bb.min.y) * 0.46;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  const rx = Math.max(0.05, (bb.max.x - bb.min.x) * 0.5);
  const ry = Math.max(0.05, (bb.max.y - bb.min.y) * 0.54);
  const rz = Math.max(0.05, (bb.max.z - bb.min.z) * 0.5);
  const H = ATLAS_REF.helmet;
  const uv2 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = (pos.getX(i) - cx) / rx;
    const ny = (pos.getY(i) - cy) / ry;
    const nz = (pos.getZ(i) - cz) / rz;
    const len = Math.hypot(nx, ny, nz) || 1;
    const phi = Math.acos(clamp(ny / len, -1, 1));
    const th = Math.atan2(nx / len, nz / len);
    const rho = phi <= H.p45 ? (phi / H.p45) * H.rho45 : Math.min(0.495, H.rho45 + (phi - H.p45) * H.rhoK);
    uv2[i * 2] = 0.5 + rho * Math.sin(th);
    uv2[i * 2 + 1] = 0.5 - rho * Math.cos(th);
  }
  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uv2, 2));
}

export function projectSuitUv(mesh) {
  const geo = mesh.geometry;
  const pos = geo && geo.attributes.position;
  if (!pos) return;
  frameUV('SUIT', 0, 0, 0, _uvTmp, 0);
  const uv2 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv2[i * 2] = _uvTmp[0];
    uv2[i * 2 + 1] = _uvTmp[1];
  }
  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uv2, 2));
}

export function projectGloveUv(mesh) {
  const geo = mesh.geometry;
  const pos = geo && geo.attributes.position;
  if (!pos) return;
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  const uv2 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const dx = clamp(pos.getX(i) - cx, -GLOVE_PLAIN, GLOVE_PLAIN);
    const dz = clamp(pos.getZ(i) - cz, -GLOVE_PLAIN, GLOVE_PLAIN);
    gloveUV(dx, dz, uv2, i * 2);
  }
  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uv2, 2));
}

export function projectSteeringWheelUv(mesh) {
  const geo = mesh.geometry;
  const pos = geo && geo.attributes.position;
  if (!pos) return;
  const uv2 = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    frameUV('SW', pos.getX(i), WHEEL_TOP.y, pos.getZ(i), uv2, i * 2);
  }
  geo.setAttribute(LIVERY_UV_ATTR, new THREE.BufferAttribute(uv2, 2));
}

// ---------------------------------------------------------------------------
// Main prototype preparation entry point
// ---------------------------------------------------------------------------

let _totalPrepMs = 0;
let _prepCalls = 0;

export function liveryPrepStats() {
  return { calls: _prepCalls, totalMs: Math.round(_totalPrepMs * 10) / 10 };
}

// The CAD exporter splits by substrate, not by panel. In all three body models
// the skins below the wing leading edges and the floor shoulders share a
// primitive with the undertray and cockpit lining. The other carbon primitive
// includes the camera fairings, wing tips, wishbones and brake hardware.
const SKIN_Y = 0.082; // above the flat 81 mm underside, below the outboard deck
const FLOOR_SKIN_CUT = [{
  xMin: -1, xMax: 1, yMin: 0, yMax: 0.16, zMin: -2.5, zMax: 1.5, fn: (_x, y) => y - SKIN_Y,
}];
function exteriorChart(matte, x, y, z) {
  const ax = Math.abs(x);
  if (z > 2.10 && y < 0.35) return x >= 0 ? CH_FWL : CH_FWR;
  if (matte) {
    if (z < -1.08 && y < 0.22 && ax < 0.36) return CH_NONE; // diffuser strakes
    // The seat liner starts at 576 mm. Leave it and the underside in matte carbon.
    if (y > SKIN_Y && y < 0.54 && z < 1.5) return CH_FNC;
  } else {
    if (y > 0.98 || (z > 1.94 && y > 0.42 && ax < 0.32)) return CH_BODY_PLAIN;
    if (z < -1.89 && ax > 0.36 && y > 0.39) return x >= 0 ? CH_RWL : CH_RWR;
  }
  return CH_NONE;
}

// Compact a subset by (source vertex, chart). Keep all modelling attributes,
// including any baked UVs, and split the seam instead of interpolating across
// two swatches. Never mutate the loader's shared originals or leave a second
// unpainted copy underneath. The selection runs once per prototype.
function shellSubset(geo, idx, charts, carPos, paint) {
  const ids = [], verts = [], remap = new Map(), uv = [];
  for (let i = 0; i < idx.length; i++) {
    const ch = charts[(i / 3) | 0];
    if (!!ch !== paint) continue;
    const v = idx[i], key = v * CH_COUNT + ch;
    let id = remap.get(key);
    if (id === undefined) {
      id = verts.length;
      verts.push(v);
      remap.set(key, id);
      if (paint) writeVertexUvForChart(ch, carPos[3 * v], carPos[3 * v + 1], carPos[3 * v + 2], uv, 2 * id);
    }
    ids.push(id);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const size = attr.itemSize, data = new Float32Array(verts.length * size);
    for (let j = 0; j < verts.length; j++) {
      const v = verts[j], off = j * size;
      data[off] = attr.getX(v);
      if (size >= 2) data[off + 1] = attr.getY(v);
      if (size >= 3) data[off + 2] = attr.getZ(v);
      if (size >= 4) data[off + 3] = attr.getW(v);
    }
    out.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  if (paint) out.setAttribute(LIVERY_UV_ATTR, new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(ids);
  return out;
}

function coatExteriorPanels(mesh, rootInv, chartCounts) {
  if (mesh.parent?.name !== 'Body_shell' || matNameOf(mesh) !== 'paint') return;
  const carMat = new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld);
  const pieces = [mesh.geometry], remaining = [];
  for (const part of mesh.parent.children) {
    if (!part.isMesh || !part.matrixWorld.equals(mesh.matrixWorld)) continue;
    const mat = matNameOf(part), matte = mat === 'carbon_matte';
    if (!matte && mat !== 'carbon') continue;
    const src = matte ? sliceGeometryByCuts(part.geometry, carMat, FLOOR_SKIN_CUT) : part.geometry;
    const { carPosArr: p, idxArr: idx, triCount } = readCarSpace(src, carMat);
    const charts = new Uint8Array(triCount);
    for (let t = 0; t < triCount; t++) {
      const a = 3 * idx[3 * t], b = 3 * idx[3 * t + 1], c = 3 * idx[3 * t + 2];
      charts[t] = exteriorChart(matte, (p[a] + p[b] + p[c]) / 3,
        (p[a + 1] + p[b + 1] + p[c + 1]) / 3, (p[a + 2] + p[b + 2] + p[c + 2]) / 3);
    }
    if (!charts.some(Boolean)) continue;
    pieces.push(shellSubset(src, idx, charts, p, true));
    remaining.push({ part, geometry: shellSubset(src, idx, charts, p, false), charts });
  }
  if (!remaining.length) return;
  // One paint draw, also when the distant model collapses all dark materials.
  const joined = mergeGeometries(pieces);
  if (!joined) return;
  mesh.geometry = joined;
  for (const { part, geometry, charts } of remaining) {
    part.geometry = geometry;
    for (const c of charts) if (c) chartCounts[CHART_NAMES[c]] = (chartCounts[CHART_NAMES[c]] || 0) + 1;
  }
}

export function prepareLiveryGeometry(root, { attachNumberDecal = true } = {}) {
  if (!root) return { preparedMeshes: 0, totalVertsAdded: 0, numberTris: 0, elapsedMs: 0 };
  if (root.userData && root.userData._liveryUvPrepared) {
    return root.userData._liveryUvSummary || { preparedMeshes: 0, totalVertsAdded: 0, numberTris: 0, elapsedMs: 0 };
  }

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

  const paintMeshes = [];
  const wheelCoverMeshes = [];
  const helmetMeshes = [];
  const suitMeshes = [];
  const gloveMeshes = [];
  const steerMeshes = [];

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    if (obj.userData && obj.userData.driverBody) return;
    if (isPaintMesh(obj)) paintMeshes.push(obj);
    else if (isWheelCoverMesh(obj)) wheelCoverMeshes.push(obj);
    else if (isHelmetMesh(obj)) helmetMeshes.push(obj);
    else if (isSuitMesh(obj)) suitMeshes.push(obj);
    else if (isGloveMesh(obj)) gloveMeshes.push(obj);
    else if (isSteeringWheelMesh(obj)) steerMeshes.push(obj);
  });

  let numberMesh = null;
  let numberTris = 0;
  if (attachNumberDecal && paintMeshes.length > 0 && !root.getObjectByName('Decal_Number')) {
    const numGeo = buildNumberDecalGeometry(paintMeshes, rootInv);
    if (numGeo) {
      numberTris = Math.floor(numGeo.attributes.position.count / 3);
      const placeholderMat = new THREE.MeshBasicMaterial({
        name: 'livery_number',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      numberMesh = new THREE.Mesh(numGeo, placeholderMat);
      numberMesh.name = 'Decal_Number';
      numberMesh.userData.liveryNumber = true;
      numberMesh.renderOrder = 2;
      numberMesh.castShadow = false;
      numberMesh.receiveShadow = false;
      root.add(numberMesh);
    }
  }

  let totalVertsAdded = 0;
  const chartSummary = {};
  for (let i = 0; i < paintMeshes.length; i++) {
    const res = projectBodyMeshUv(paintMeshes[i], rootInv);
    coatExteriorPanels(paintMeshes[i], rootInv, res.chartCounts);
    totalVertsAdded += res.vertsAdded;
    for (const k in res.chartCounts) {
      chartSummary[k] = (chartSummary[k] || 0) + res.chartCounts[k];
    }
  }
  for (let i = 0; i < wheelCoverMeshes.length; i++) projectWheelCoverUv(wheelCoverMeshes[i]);
  for (let i = 0; i < helmetMeshes.length; i++) projectHelmetUv(helmetMeshes[i]);
  for (let i = 0; i < suitMeshes.length; i++) projectSuitUv(suitMeshes[i]);
  for (let i = 0; i < gloveMeshes.length; i++) projectGloveUv(gloveMeshes[i]);
  for (let i = 0; i < steerMeshes.length; i++) projectSteeringWheelUv(steerMeshes[i]);

  const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  _totalPrepMs += elapsedMs;
  _prepCalls++;

  const summary = {
    preparedMeshes: paintMeshes.length + wheelCoverMeshes.length + helmetMeshes.length + suitMeshes.length + gloveMeshes.length + steerMeshes.length,
    paintMeshes: paintMeshes.length,
    wheelCovers: wheelCoverMeshes.length,
    helmets: helmetMeshes.length,
    totalVertsAdded,
    numberTris,
    charts: chartSummary,
    elapsedMs: Math.round(elapsedMs * 10) / 10,
  };
  root.userData = root.userData || {};
  root.userData._liveryUvPrepared = true;
  root.userData._liveryUvSummary = summary;
  return summary;
}
