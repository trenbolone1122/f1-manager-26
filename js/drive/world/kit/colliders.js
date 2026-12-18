// Parametric Rapier collider generator for the procedural trackside kit.
// Pure JS (zero DOM, zero Three.js) — derives every solid directly from the same
// shared dimension constants (STAND_GEO, PIT_GEO, GANTRY_GEO, BARRIER_GEO) and
// world instance matrices used by the mesh builders so visuals and physics never drift.
import { boxSolid, cylinderSolid } from '../../physics/solids.js';
import { STAND_GEO } from './grandstands.js';
import { PIT_GEO } from './pitcomplex.js';

export const FLOODLIGHT_COLLIDER_GEO = Object.freeze({
  baseHalf: 0.36,
  baseBotY: -6.50,
  baseTopY: 0.44,
  poleTopY: 5.50,
  poleRadius: 0.22,
});

export const GANTRY_GEO = Object.freeze({
  startTowerTopY: 7.56,
  startTowerW: 0.78,
  startTowerD: 0.74,
  startSpanY0: 6.38,
  startSpanY1: 7.44,
  startSpanD: 0.54,
  bannerTowerTopY: 8.85,
  bannerTowerW: 0.72,
  bannerTowerD: 0.68,
  bannerSpanY0: 6.66,
  bannerSpanY1: 8.76,
  bannerSpanD: 0.56,
  foundationDrop: 2.8,
  lightRigHalfX: 2.82,
  lightRigY0: 5.00,
  lightRigY1: 6.34,
});

// Convert orthonormal right-handed 3x3 rotation columns (rx,ry,rz), (ux,uy,uz), (fx,fy,fz)
// into a unit quaternion [x, y, z, w] in Three.js / Rapier xyzw order.
export function basisQuat(rx, ry, rz, ux, uy, uz, fx, fy, fz) {
  const m00 = rx, m01 = ux, m02 = fx;
  const m10 = ry, m11 = uy, m12 = fy;
  const m20 = rz, m21 = uz, m22 = fz;
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

// Decompose a column-major 4x4 affine matrix (16 floats, det > 0) into orthonormal basis + scale + translation.
function decomposeMat16(m) {
  let sx = Math.hypot(m[0], m[1], m[2]);
  let sy = Math.hypot(m[4], m[5], m[6]);
  let sz = Math.hypot(m[8], m[9], m[10]);
  if (!(sx > 1e-6 && sy > 1e-6 && sz > 1e-6)) return null;
  const rx = m[0] / sx, ry = m[1] / sx, rz = m[2] / sx;
  const ux = m[4] / sy, uy = m[5] / sy, uz = m[6] / sy;
  const fx = m[8] / sz, fy = m[9] / sz, fz = m[10] / sz;
  // Verify right-handedness (det > 0); flip X if mirrored so quaternion stays valid
  const cx = uy * fz - uz * fy;
  const cy = uz * fx - ux * fz;
  const cz = ux * fy - uy * fx;
  const detSign = rx * cx + ry * cy + rz * cz >= 0 ? 1 : -1;
  const quat = basisQuat(rx * detSign, ry * detSign, rz * detSign, ux, uy, uz, fx, fy, fz);
  return {
    sx, sy, sz,
    tx: m[12], ty: m[13], tz: m[14],
    m, quat,
  };
}

// Transform a local AABB [x0..x1, y0..y1, z0..z1] through a decomposed 4x4 instance matrix into a world boxSolid.
function localBox(d, x0, y0, z0, x1, y1, z1, kind, id, opts = null) {
  const lx = 0.5 * (x0 + x1);
  const ly = 0.5 * (y0 + y1);
  const lz = 0.5 * (z0 + z1);
  const hx = Math.abs(x1 - x0) * 0.5 * d.sx;
  const hy = Math.abs(y1 - y0) * 0.5 * d.sy;
  const hz = Math.abs(z1 - z0) * 0.5 * d.sz;
  if (!(hx > 1e-3 && hy > 1e-3 && hz > 1e-3)) return null;
  const m = d.m;
  const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
  const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
  const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
  return boxSolid([wx, wy, wz], [hx, hy, hz], kind, {
    quat: d.quat,
    id,
    breakable: opts && opts.breakable ? opts.breakable : false,
  });
}

// Transform a local vertical (+Y) cylinder centered at (lx, 0.5*(y0+y1), lz) into a world cylinderSolid.
function localCyl(d, lx, y0, y1, lz, r, kind, id, opts = null) {
  const ly = 0.5 * (y0 + y1);
  const h = Math.abs(y1 - y0) * d.sy;
  const sr = r * 0.5 * (d.sx + d.sz);
  if (!(sr > 1e-3 && h > 1e-3)) return null;
  const m = d.m;
  const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
  const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
  const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
  return cylinderSolid([wx, wy, wz], sr, h, kind, {
    quat: d.quat,
    id,
    breakable: opts && opts.breakable ? opts.breakable : false,
  });
}

function pushIf(out, s) { if (s) out.push(s); }

// ---- Parametric collider emitters per procedural kit piece

function emitGrandstandBay(out, d, idPrefix, { rows, roof }) {
  const { bayW, tread, rise, front, walk, skirtDrop } = STAND_GEO;
  const hw = bayW * 0.5;
  const depth = walk + rows * tread;
  const top = front + rows * rise;
  // 1. Front concourse concrete plinth & parapet wall
  pushIf(out, localBox(d, -hw, -skirtDrop, 0.02, hw, 2.55, walk + 0.05, 'grandstand', `${idPrefix}_front`));
  // 2. Stepped lower & upper seating bowl substructure (2 solid tiers follow the rake cleanly)
  const midR = Math.floor(rows * 0.5);
  const zMid = walk + midR * tread;
  const yMid = front + midR * rise;
  pushIf(out, localBox(d, -hw, -skirtDrop, walk, hw, yMid + 0.35, zMid, 'grandstand', `${idPrefix}_tier0`));
  pushIf(out, localBox(d, -hw, -skirtDrop, zMid, hw, top + 0.35, depth + 0.28, 'grandstand', `${idPrefix}_tier1`));
  // 3. Rear structural cladding wall & roof canopy when roofed
  if (roof) {
    const roofTop = top + 4.15;
    pushIf(out, localBox(d, -hw, top, depth - 0.15, hw, roofTop, depth + 0.35, 'grandstand', `${idPrefix}_rear`));
    pushIf(out, localBox(d, -hw, top + 3.45, -1.65, hw, roofTop + 0.35, depth + 0.35, 'grandstand', `${idPrefix}_roof`));
  }
}

function emitGrandstandEnd(out, d, idPrefix, { rows, roof }) {
  const { tread, rise, front, walk, skirtDrop } = STAND_GEO;
  const depth = walk + rows * tread;
  const top = front + rows * rise;
  const yTop = roof ? top + 3.85 : top + 1.15;
  pushIf(out, localBox(d, -0.26, -skirtDrop, 0.02, 0.26, yTop, depth + 0.26, 'grandstand', `${idPrefix}_end`));
}

function emitPitGarageBay(out, d, idPrefix) {
  const { bayW, depth, gf, doorH, garageDepth: GD, height: HT, overhang: OV, pierW: PW, skirtDrop } = PIT_GEO;
  const hw = bayW * 0.5;
  const floorY = 0.12;
  const apronY = 0.04;
  // Open dual-car garage bay: solid left/right piers & sidewall cabinets, center telemetry partition,
  // solid rear garage wall & paddock building core, upper Paddock Club storey above doorH (3.9 m),
  // plus solid interior & apron pit-stop equipment (trolleys, tyre racks, front-wing stands, carts, jacks).
  // Cars drive cleanly into the pit box and inside the open garage bay without hitting an invisible wall!
  pushIf(out, localBox(d, -hw - 0.02, -skirtDrop, 0.0, -hw + PW + 0.48, gf, GD, 'building', `${idPrefix}_pierL`));
  pushIf(out, localBox(d, hw - PW - 0.48, -skirtDrop, 0.0, hw + 0.02, gf, GD, 'building', `${idPrefix}_pierR`));
  // Center dual-car engineers' telemetry partition inside garage
  pushIf(out, localBox(d, -0.14, 0.05, 2.82, 0.14, 2.62, GD - 0.78, 'building', `${idPrefix}_center`));
  // Solid garage back wall (workbench + tyres) + full rear paddock volume up to roof
  pushIf(out, localBox(d, -hw, -skirtDrop, GD - 0.80, hw, HT + 0.68, depth + 0.42, 'building', `${idPrefix}_core`));
  // Upper Paddock Club floor, balcony, curtain wall & cantilevered roof strictly ABOVE doorH (3.90 m)
  pushIf(out, localBox(d, -hw, doorH, -OV - 0.08, hw, HT + 0.60, GD, 'building', `${idPrefix}_upper`));

  // [physics_engineer] Solid interior garage equipment (exact match to pitcomplex.js:426-436)
  for (const sx of [-1, 1]) {
    const sideTag = sx < 0 ? 'L' : 'R';
    // Rolling mechanic tool trolleys (cx = ±6.00, cz = 1.55)
    pushIf(out, localBox(d, sx * 6.00 - 0.42, floorY, 1.29, sx * 6.00 + 0.42, floorY + 0.95, 1.81, 'building', `${idPrefix}_trolley${sideTag}`));
    // Tubular steel tyre racks with stacked slicks (tx = ±(hw - 1.38), z = 2.39..4.67)
    const tx = sx * (hw - 1.38);
    pushIf(out, localBox(d, tx - 0.36, floorY, 2.39, tx + 0.36, floorY + 1.68, 4.67, 'tyre', `${idPrefix}_tyreRack${sideTag}`));
    // Spare multi-element front wing stands (cx = ±1.92, cz = 1.48)
    pushIf(out, localBox(d, sx * 1.92 - 0.88, floorY, 1.22, sx * 1.92 + 0.88, floorY + 0.94, 1.72, 'building', `${idPrefix}_wingStand${sideTag}`));
    // Mobile pit-perch telemetry stands (px = ±6.62, pz = 5.60; matches pit_garage_bay.glb & pitcomplex.js, clear of car bay & doors)
    pushIf(out, localBox(d, sx * 6.62 - 0.44, floorY, 5.32, sx * 6.62 + 0.44, floorY + 1.72, 5.88, 'building', `${idPrefix}_perch${sideTag}`));

    // Garage-front apron pit-stop equipment strip (z in [-0.70, -0.16], >= 0.77 m clear of every pit box)
    pushIf(out, localBox(d, sx * 1.48 - 0.37, apronY, -0.70, sx * 1.48 + 0.37, apronY + 1.18, -0.27, 'building', `${idPrefix}_coolCart${sideTag}`));
    pushIf(out, localBox(d, sx * 6.35 - 0.32, apronY, -0.68, sx * 6.35 + 0.32, apronY + 1.12, -0.26, 'building', `${idPrefix}_wheelGun${sideTag}`));      // clear of the garage door (garage-glb.js APRON_PROP_MOVES)
    const fx = sx * (hw - 0.68);
    pushIf(out, localBox(d, fx - 0.22, apronY, -0.50, fx + 0.22, apronY + 0.74, -0.26, 'building', `${idPrefix}_exting${sideTag}`));
  }
  // Parked quick-lift pit jacks on apron (cx = ±2.67, handles angled inward): clear of the garage doors
  pushIf(out, localBox(d, -2.92, apronY, -0.70, -1.86, apronY + 0.98, -0.16, 'building', `${idPrefix}_jackL`));
  pushIf(out, localBox(d,  1.86, apronY, -0.70,  2.92, apronY + 0.98, -0.16, 'building', `${idPrefix}_jackR`));
}

function emitPitEndBay(out, d, idPrefix) {
  const { depth, height: HT, overhang: OV, skirtDrop } = PIT_GEO;
  pushIf(out, localBox(d, -5.0, -skirtDrop, 0.0, 5.0, HT + 0.60, depth, 'building', `${idPrefix}_body`));
  pushIf(out, localBox(d, -5.0, HT, -OV - 0.08, 5.0, HT + 0.60, 0.05, 'building', `${idPrefix}_eave`));
}

function emitRaceControlTower(out, d, idPrefix) {
  pushIf(out, localBox(d, -6.75, -3.0, 0.0, 6.75, 17.7, 14.0, 'building', `${idPrefix}_tower`));
  // Cantilevered top panoramic control room overhang projecting toward track/pit exit
  pushIf(out, localBox(d, -7.35, 13.18, -1.35, 7.35, 17.7, 0.05, 'building', `${idPrefix}_ctrl`));
}

function emitPitWallStand(out, d, idPrefix) {
  // Option A slim pit-wall timing stand tucked on pit-lane side of catch fence (|d| in [hw+1.52, hw+1.75], clear of fast lane!)
  pushIf(out, localBox(d, -2.30, -0.28, 0.0, 2.30, 2.52, 0.23, 'building', `${idPrefix}_stand`));
}

function emitPitStopGantry(out, d, idPrefix) {
  // Strictly overhead cantilevered truss & stop-light boom (y >= 3.18 m, zero ground-level mast in pit lane!)
  pushIf(out, localBox(d, -0.85, 3.18, -5.45, 0.85, 5.52, 0.05, 'gantry', `${idPrefix}_overhead`));
}

function emitPitSpeedBoard(out, d, idPrefix) {
  // Compact pit speed-limit sign + twin pedestal posts: break-away sign sensors (matches distance boards)
  const brk = { breakable: { threshold: 550, mass: 12 } };
  pushIf(out, localBox(d, -0.20, -0.30, -0.06, 0.20, 1.62, 0.06, 'sign', `${idPrefix}_posts`, brk));
  pushIf(out, localBox(d, -0.36, 1.62, -0.06, 0.36, 2.34, 0.06, 'sign', `${idPrefix}_board`, brk));
}

function emitPitExitLight(out, d, idPrefix) {
  // Grounded vertical signal mast & hooded 3-aspect pit-exit light post atop pit wall (|d| <= hw + 1.74 m)
  pushIf(out, localCyl(d, 0.0, -0.30, 3.82, 0.0, 0.14, 'pole', `${idPrefix}_mast`));
}

function emitPitMarshalLight(out, d, idPrefix) {
  // Pit-wall mounted LED marshal signal board (mounted atop pit wall y = 0.96..2.68 m, |d| <= hw + 1.71 m)
  pushIf(out, localBox(d, -0.21, 0.96, -0.14, 0.21, 2.68, 0.08, 'pole', `${idPrefix}_panel`));
}

function emitGantryTower(out, d, idPrefix, topY, wX, dZ) {
  const hx = Math.max(0.36, wX * 0.62);
  const hz = Math.max(0.36, dZ * 0.62);
  pushIf(out, localBox(d, -hx, -GANTRY_GEO.foundationDrop, -hz, hx, topY + 0.15, hz, 'gantry', `${idPrefix}_leg`));
}

function emitGantrySpan(out, d, idPrefix, y0, y1, dZ) {
  // Strictly overhead span (y >= 6.3 m) so cars ALWAYS drive cleanly underneath
  pushIf(out, localBox(d, -2.0, y0 - 0.08, -dZ * 0.60, 2.0, y1 + 0.12, dZ * 0.60, 'gantry', `${idPrefix}_span`));
}

function emitStartLightRig(out, d, idPrefix) {
  // Strictly overhead 5-pod start light housing (y = 5.0..6.4 m)
  pushIf(out, localBox(
    d,
    -GANTRY_GEO.lightRigHalfX, GANTRY_GEO.lightRigY0, -0.26,
    GANTRY_GEO.lightRigHalfX, GANTRY_GEO.lightRigY1 + 0.08, 0.62,
    'gantry',
    `${idPrefix}_rig`,
  ));
}

// Per-piece collider emitter registry (structures + modular barriers)
export const PIECE_COLLIDERS = {
  grandstand_bay_22:      (out, d, id) => emitGrandstandBay(out, d, id, { rows: 22, roof: true }),
  grandstand_bay_12_roof: (out, d, id) => emitGrandstandBay(out, d, id, { rows: 12, roof: true }),
  grandstand_bay_12:      (out, d, id) => emitGrandstandBay(out, d, id, { rows: 12, roof: false }),
  grandstand_end_22:      (out, d, id) => emitGrandstandEnd(out, d, id, { rows: 22, roof: true }),
  grandstand_end_12_roof: (out, d, id) => emitGrandstandEnd(out, d, id, { rows: 12, roof: true }),
  grandstand_end_12:      (out, d, id) => emitGrandstandEnd(out, d, id, { rows: 12, roof: false }),
  crowd_block_a:          () => {}, // spectators sit atop the solid grandstand deck
  crowd_block_b:          () => {},
  pit_garage_bay:         emitPitGarageBay,
  pit_end_bay:            emitPitEndBay,
  race_control_tower:     emitRaceControlTower,
  pit_wall_stand:         emitPitWallStand,
  pit_stop_gantry:        emitPitStopGantry,
  pit_stop_gantry_l:      emitPitStopGantry,
  pit_speed_board_80:     emitPitSpeedBoard,
  pit_speed_board_60:     emitPitSpeedBoard,
  pit_speed_end_board:    emitPitSpeedBoard,
  pit_exit_light:         emitPitExitLight,
  pit_marshal_light:      emitPitMarshalLight,
  start_gantry_tower:     (out, d, id) => emitGantryTower(out, d, id, GANTRY_GEO.startTowerTopY, GANTRY_GEO.startTowerW, GANTRY_GEO.startTowerD),
  start_gantry_span:      (out, d, id) => emitGantrySpan(out, d, id, GANTRY_GEO.startSpanY0, GANTRY_GEO.startSpanY1, GANTRY_GEO.startSpanD),
  start_light_rig:        emitStartLightRig,
  banner_gantry_tower:    (out, d, id) => emitGantryTower(out, d, id, GANTRY_GEO.bannerTowerTopY, GANTRY_GEO.bannerTowerW, GANTRY_GEO.bannerTowerD),
  banner_gantry_span:     (out, d, id) => emitGantrySpan(out, d, id, GANTRY_GEO.bannerSpanY0, GANTRY_GEO.bannerSpanY1, GANTRY_GEO.bannerSpanD),

  // Modular barrier / fence / tyre / TecPro pieces (local +X outward away from track, +Y up, +Z along run [-L/2,+L/2])
  concrete_wall_2m:       (out, d, id) => pushIf(out, localBox(d,  0.00, -0.18, -1.00, 0.52, 1.10, 1.00, 'concrete', id)),
  pit_wall_2m:            (out, d, id) => pushIf(out, localBox(d, -0.30, -0.18, -1.00, 0.30, 1.10, 1.00, 'pitwall', id)),
  armco_2rail_4m:         (out, d, id) => pushIf(out, localBox(d, -0.01, -0.25, -2.00, 0.27, 0.87, 2.00, 'armco', id)),
  guardrail_3rail_4m:     (out, d, id) => pushIf(out, localBox(d,  0.00, -0.20, -2.00, 0.31, 1.10, 2.00, 'armco', id)),
  tecpro_2m4:             (out, d, id) => pushIf(out, localBox(d, -0.01, -0.08, -1.20, 0.97, 1.07, 1.20, 'tecpro', id)),
  tyre_wall_2m4:          (out, d, id) => pushIf(out, localBox(d, -0.01, -0.06, -1.20, 1.06, 0.96, 1.20, 'tyre', id)),
  debris_fence_wall_3m:   (out, d, id) => pushIf(out, localBox(d, -0.18,  0.00, -1.50, 0.12, 3.30, 1.50, 'fence', id)),
  debris_fence_ground_3m: (out, d, id) => {
    pushIf(out, localBox(d, -0.18, -0.65, -1.50, 0.44, 0.56, 1.50, 'concrete', `${id}_plinth`));
    pushIf(out, localBox(d, -0.22,  0.56, -1.50, 0.18, 3.50, 1.50, 'fence', id));
  },
  pit_fence_3m:           (out, d, id) => pushIf(out, localBox(d, -0.18,  0.00, -1.50, 0.12, 1.96, 1.50, 'fence', id)),
  // Floodlight mast: solid concrete foundation plinth + lower steel tower shaft (roof mounts sit at y = 10.14 m)
  floodlight_mast: (out, d, id) => {
    const g = FLOODLIGHT_COLLIDER_GEO;
    pushIf(out, localBox(d, -g.baseHalf, g.baseBotY, -g.baseHalf, g.baseHalf, g.baseTopY, g.baseHalf, 'gantry', `${id}_base`));
    pushIf(out, localCyl(d, 0, g.baseTopY, g.poleTopY, 0, g.poleRadius, 'pole', `${id}_pole`));
  },
};

/**
 * Build Rapier collider descriptors for all ground-mounted floodlight mast bases.
 * Registered dynamically in props.js whenever floodlights are active (zero phantom poles in daytime).
 */
export function buildFloodlightColliders(placements) {
  const out = [];
  if (!Array.isArray(placements)) return out;
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (!p || p.roofMount || !p.matrix) continue;
    const d = decomposeMat16(p.matrix);
    if (!d) continue;
    PIECE_COLLIDERS.floodlight_mast(out, d, `floodlight_${i}`);
  }
  return out;
}

/**
 * Emit all world-space Rapier collider descriptors for one procedural kit instance.
 */
export function emitInstanceColliders(inst, index, out) {
  if (!inst || !inst.piece || !inst.matrix) return;
  const fn = PIECE_COLLIDERS[inst.piece];
  if (!fn) return;
  const d = decomposeMat16(inst.matrix);
  if (!d) return;
  fn(out, d, `${inst.piece}_${index}`);
}

/**
 * Build the complete solid-world collider array from `track.scenery.propLayout`.
 * Combines:
 *   1. All procedural kit structure instances (`propLayout.instances`), derived from shared geometry constants.
 *   2. All extra trackside structure colliders emitted by `structures.js` (`propLayout.extraSolids`:
 *      marshal posts, TV towers, big screens, distance boards, freestanding sponsor boards,
 *      bridge abutments, and night/dusk floodlight masts).
 *   3. Optional modular barrier colliders (`barrierMatrices`) when explicitly enabled or off-spline.
 */
export function buildPropColliders({ layout = null, barrierColliders = null } = {}) {
  const out = [];
  if (layout && Array.isArray(layout.instances)) {
    const list = layout.instances;
    for (let i = 0; i < list.length; i++) {
      emitInstanceColliders(list[i], i, out);
    }
  }
  if (layout && Array.isArray(layout.extraSolids)) {
    const extra = layout.extraSolids;
    for (let i = 0; i < extra.length; i++) {
      const s = extra[i];
      if (s && s.shape) out.push(s);
    }
  }
  if (Array.isArray(barrierColliders)) {
    for (let i = 0; i < barrierColliders.length; i++) {
      const s = barrierColliders[i];
      if (s && s.shape) out.push(s);
    }
  }
  return out;
}

/**
 * Helper for structures.js: emit a world-space box collider from a structures.js local frame
 * `F = { ox, oy, oz, tx, tz, bx, bz }` (where a runs along T=(tx,0,tz), b along B=(bx,0,bz), y up).
 */
export function frameBoxSolid(ox, oy, oz, tx, tz, bx, bz, a0, a1, b0, b1, y0, y1, kind, opts = {}) {
  const ha = Math.abs(a1 - a0) * 0.5;
  const hb = Math.abs(b1 - b0) * 0.5;
  const hy = Math.abs(y1 - y0) * 0.5;
  if (!(ha > 1e-3 && hb > 1e-3 && hy > 1e-3)) return null;
  const ca = 0.5 * (a0 + a1);
  const cb = 0.5 * (b0 + b1);
  const cy = 0.5 * (y0 + y1);
  const tl = Math.hypot(tx, tz) || 1;
  const bl = Math.hypot(bx, bz) || 1;
  const rx = tx / tl, rz = tz / tl;
  let fx = bx / bl, fz = bz / bl;
  // Ensure right-handed orthonormal frame: X = R, Y = (0,1,0), Z = X x Y = (-rz, 0, rx)
  const crossDot = (-rz) * fx + rx * fz;
  if (crossDot < 0) { fx = -fx; fz = -fz; }
  const quat = basisQuat(rx, 0, rz, 0, 1, 0, fx, 0, fz);
  const wx = ox + ca * rx + cb * (bx / bl);
  const wy = oy + cy;
  const wz = oz + ca * rz + cb * (bz / bl);
  return boxSolid([wx, wy, wz], [ha, hy, hb], kind, {
    quat,
    id: opts.id,
    breakable: opts.breakable || false,
  });
}

/**
 * Helper for structures.js: emit a world-space vertical cylinder collider from a local frame.
 */
export function frameCylSolid(ox, oy, oz, tx, tz, bx, bz, ca, cb, y0, y1, r, kind, opts = {}) {
  const h = Math.abs(y1 - y0);
  if (!(r > 1e-3 && h > 1e-3)) return null;
  const tl = Math.hypot(tx, tz) || 1;
  const bl = Math.hypot(bx, bz) || 1;
  const wx = ox + ca * (tx / tl) + cb * (bx / bl);
  const wy = oy + 0.5 * (y0 + y1);
  const wz = oz + ca * (tz / tl) + cb * (bz / bl);
  return cylinderSolid([wx, wy, wz], r, h, kind, {
    id: opts.id,
    breakable: opts.breakable || false,
  });
}
