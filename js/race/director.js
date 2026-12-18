// F1 Manager 26: the television director. Owner: fm_graphics_engineer.
//
// createDirector({ camera, path, scenery, cars, teamIndex, playerIds }) -> director
//   cars: the view's live list of car states { id, teamId, x, y, z, h, s, d, v, pos, interval, inPit, pitPhase, out, hidden, isPlayer, car }
//   director.update(dtReal, { phase, lights, speed, paused, lap, totalLaps, events })    once per frame, after the cars were placed
//   director.setCamera('auto'|'tv'|'chase'|'onboard'|'heli'|'pit') ; director.setFocus(driverId | null)
//   director.camera (selected mode) ; director.focusId ; director.shot (what is on air: { type, label, onboard, subject })
//   director.setSafeArea({ left, right, top, bottom })   fractions of the picture covered by the HUD; the subject is framed in what is left
//
// Shots: trackside cameras placed once per circuit behind the barriers (long lenses, the operator pans with the car and
// the picture cuts at the segment boundary), T-cam onboard, chase, helicopter, pit wall and overhead pit cameras, a grid
// sequence for the start and a finish-line camera. In 'auto' the director picks the story (battles, pit stops, the
// player's cars, the leader) and the shot; a locked camera or a locked car narrows the choice, never breaks it.
import * as THREE from 'three';
import { PIT } from '../trackpath.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const wrapPi = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const smooth = u => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const DEG = Math.PI / 180;
export const CAMERA_MODES = ['auto', 'tv', 'chase', 'onboard', 'heli', 'pit'];

// Analytical critically-damped springs (100% dt-independent, C1 smooth, zero overshoot).
export function springSet(st, val) { st.x = val; st.v = 0; return val; }
export function springStep(st, target, omega, dt) {
  if (dt <= 0) { st.x = target; st.v = 0; return st.x; }
  const dx = st.x - target;
  const e = Math.exp(-omega * dt);
  const t = (st.v + omega * dx) * dt;
  st.x = target + (dx + t) * e;
  st.v = (st.v - omega * t) * e;
  return st.x;
}
export function springAngleStep(st, target, omega, dt) {
  if (dt <= 0) { st.x = target; st.v = 0; return st.x; }
  const dx = wrapPi(st.x - target);
  const e = Math.exp(-omega * dt);
  const t = (st.v + omega * dx) * dt;
  st.x = target + (dx + t) * e;
  st.v = (st.v - omega * t) * e;
  return st.x;
}
export function spring3Set(st, tx, ty, tz) {
  st.x = tx; st.y = ty; st.z = tz;
  st.vx = 0; st.vy = 0; st.vz = 0;
  return st;
}
export function spring3Step(st, tx, ty, tz, omega, dt) {
  if (dt <= 0) { return spring3Set(st, tx, ty, tz); }
  const e = Math.exp(-omega * dt);
  const dx = st.x - tx, tX = (st.vx + omega * dx) * dt;
  st.x = tx + (dx + tX) * e; st.vx = (st.vx - omega * tX) * e;
  const dy = st.y - ty, tY = (st.vy + omega * dy) * dt;
  st.y = ty + (dy + tY) * e; st.vy = (st.vy - omega * tY) * e;
  const dz = st.z - tz, tZ = (st.vz + omega * dz) * dt;
  st.z = tz + (dz + tZ) * e; st.vz = (st.vz - omega * tZ) * e;
  return st;
}

// Enforce minimum elevation above ground/verge foliage so no trackside camera ever sits inside grass or low shrubs.
export function validateCamHeight(hgt, absOff, halfW, opts = {}) {
  const h = Number.isFinite(hgt) ? hgt : 4.2;
  if (opts.tunnel) return Math.max(h, 2.2);
  if (opts.walls) return Math.max(h, 3.6);
  const hw = Number.isFinite(halfW) ? halfW : 6.5;
  if (absOff > hw + 2.5) return Math.max(h, 4.4);
  if (absOff > hw + 0.3) return Math.max(h, 3.8);
  return Math.max(h, 2.0);
}

// Trackside wall + catch-fence canted overhang safety constants (matching js/drive/world/kit/barriers.js):
//   - concrete_wall_2m reaches y = 1.08 m; debris_fence_wall_3m mounts at wall + 0.26 m and cants inward -0.465 m
//     to d = wall - 0.205 m at y = 4.38 m; debris_fence_ground_3m cants inward -0.435 m to y = 3.50 m.
//   - With camera.near = 0.6 m, low cameras (< 5.35 m) must keep >= 1.45 m inside the wall (>= 1.01 m from fence overhang),
//     while tight street walls (setback < 2.20 m) elevate cleanly above the catch fence (>= 5.55 m) and keep >= 0.80 m
//     inside the wall (>= 1.28 m 3D clearance from the fence overhang rail).
export const TRACKSIDE_CLEARANCE = Object.freeze({
  FENCE_TOP_Y: 4.42,
  ELEVATED_MIN_H: 5.55,
  HIGH_THRESH_H: 5.35,
  TIGHT_SETBACK: 2.20,
  LOW_WALL_CLEAR: 1.45,
  HIGH_WALL_CLEAR: 0.80,
  WIDE_HIGH_WALL_CLEAR: 1.05,
  TUNNEL_WALL_CLEAR: 0.90,
});

// Resolve a physically valid trackside camera pose strictly inside the wall/catch-fence envelope.
export function resolveTracksidePose(path, s, side, rawH, prefAbsOff = null, opts = {}) {
  const st = path.wrap(s);
  const a = opts.a || path.at(st, {});
  const E = opts.E || (path._newEdge ? path._newEdge() : {});
  path.edge(st, E);
  const sgn = side < 0 ? -1 : 1;
  const w = sgn > 0 ? E.wallL : E.wallR;
  const hw = Number.isFinite(a.halfW) ? a.halfW : 6.0;
  const setback = w - hw;
  const tun = !!opts.tunnel;
  let hgt, absOff;
  if (tun) {
    hgt = validateCamHeight(rawH, hw + 0.3, hw, { walls: path.walls, tunnel: true });
    const maxOff = Math.max(0, w - TRACKSIDE_CLEARANCE.TUNNEL_WALL_CLEAR);
    const minOff = Math.min(hw + 0.25, maxOff);
    absOff = clamp(prefAbsOff == null ? maxOff : prefAbsOff, minOff, maxOff);
  } else if (setback < TRACKSIDE_CLEARANCE.TIGHT_SETBACK) {
    // Tight street wall / narrow corridor: elevate cleanly above the 4.42 m canted catch fence!
    const baseH = validateCamHeight(rawH, hw + 0.5, hw, { walls: path.walls, tunnel: false });
    hgt = Math.max(TRACKSIDE_CLEARANCE.ELEVATED_MIN_H, baseH);
    const maxOff = Math.max(0, w - TRACKSIDE_CLEARANCE.HIGH_WALL_CLEAR);
    const minOff = opts.allowCenter ? 0 : Math.min(hw * 0.72, maxOff);
    const defOff = Math.min(hw + 0.35, maxOff);
    absOff = clamp(prefAbsOff == null ? defOff : prefAbsOff, minOff, maxOff);
  } else {
    const defPref = prefAbsOff == null ? (w - (setback > 4 ? 1.65 : TRACKSIDE_CLEARANCE.LOW_WALL_CLEAR)) : prefAbsOff;
    hgt = validateCamHeight(rawH, Math.max(hw + 0.55, defPref), hw, { walls: path.walls, tunnel: false });
    const wallClear = hgt >= TRACKSIDE_CLEARANCE.HIGH_THRESH_H
      ? TRACKSIDE_CLEARANCE.WIDE_HIGH_WALL_CLEAR
      : TRACKSIDE_CLEARANCE.LOW_WALL_CLEAR;
    const maxOff = Math.max(hw + 0.55, w - wallClear);
    const minOff = opts.allowCenter ? 0 : Math.min(hw + 0.55, maxOff);
    absOff = clamp(defPref, minOff, maxOff);
  }
  const off = sgn * absOff;
  return {
    x: a.x + a.nx * off,
    y: a.y + hgt,
    z: a.z + a.nz * off,
    s: st,
    side: sgn,
    hgt,
    absOff,
    w,
    clearWall: w - absOff,
    setback,
  };
}

// Pure-analytic 2D spatial-hash occluder & collider index for TV camera refinement and live LOS guards.
// Uses ONLY registered Drive/scenery descriptors (props.colliders, scenery.propLayout.*, scenery.plan.*,
// scenery.placeBuildings/backdropBuildings/placeStands/pitBuilding, and path.bridgeMask):
// zero render-mesh traversal, zero Three.js Raycaster, zero material or bounding-volume mutations.
const BARRIER_SLAB_SPEC = Object.freeze({
  debris_fence_wall_3m:   { y0: -0.10, y1: 3.45, solidY1: 1.25, th: 0.58 },
  debris_fence_ground_3m: { y0: -0.10, y1: 3.60, solidY1: 0.90, th: 0.58 },
  pit_fence_3m:           { y0: -0.10, y1: 2.05, solidY1: 1.25, th: 0.36 },
  tecpro_2m4:             { y0: -0.15, y1: 1.15, th: 0.95 },
  tyre_wall_2m4:          { y0: -0.15, y1: 1.10, th: 1.00 },
  concrete_wall_2m:       { y0: -0.15, y1: 1.22, th: 0.58 },
  pit_wall_2m:            { y0: -0.15, y1: 1.22, th: 0.58 },
  guardrail_3rail_4m:     { y0: -0.15, y1: 1.20, th: 0.42 },
  armco_2rail_4m:         { y0: -0.15, y1: 1.05, th: 0.42 },
});

export function buildAnalyticRefinerWorld({ colliders = [], scenery = null, path = null, buildingsOnly = false } = {}) {
  const CELL = 24;
  const invCell = 1 / CELL;
  const cells = new Map();
  const prims = [];

  const cellKey = (ix, iz) => (ix + 32768) * 65536 + (iz + 32768);
  let bldCount = 0;
  let solidCount = 0;
  const insertAABB = (id, x0, x1, z0, z1) => {
    const p = prims[id];
    p.x0 = x0; p.x1 = x1; p.z0 = z0; p.z1 = z1;
    const ix0 = Math.floor(x0 * invCell), ix1 = Math.floor(x1 * invCell);
    const iz0 = Math.floor(z0 * invCell), iz1 = Math.floor(z1 * invCell);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = cellKey(ix, iz);
        let arr = cells.get(k);
        if (!arr) { arr = []; cells.set(k, arr); }
        arr.push(id);
      }
    }
  };
  const addOBB = (cx, cy, cz, hx, hy, hz, r00, r01, r02, r10, r11, r12, r20, r21, r22, isBld, isSolid) => {
    const ex = Math.abs(r00) * hx + Math.abs(r10) * hy + Math.abs(r20) * hz;
    const ey = Math.abs(r01) * hx + Math.abs(r11) * hy + Math.abs(r21) * hz;
    const ez = Math.abs(r02) * hx + Math.abs(r12) * hy + Math.abs(r22) * hz;
    const id = prims.length;
    prims.push({
      kind: 0, cx, cy, cz, hx, hy, hz,
      r00, r01, r02, r10, r11, r12, r20, r21, r22,
      y0: cy - ey, y1: cy + ey,
      isBld, isSolid,
    });
    if (isBld) bldCount++;
    if (isSolid) solidCount++;
    insertAABB(id, cx - ex, cx + ex, cz - ez, cz + ez);
  };
  const addYawOBB = (cx, y0, y1, cz, hx, hz, rot, isBld, isSolid) => {
    if (y1 <= y0 + 0.05) return;
    const hy = (y1 - y0) * 0.5;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    addOBB(cx, y0 + hy, cz, hx, hy, hz, cs, 0, -sn, 0, 1, 0, sn, 0, cs, isBld, isSolid);
  };

  // 1. OBB & vertical cylinder colliders (props.colliders + scenery.propLayout.extraSolids, deduped by id)
  const seenIds = new Set();
  const ingestColliderList = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || !c.pos) continue;
      if (c.id) {
        if (seenIds.has(c.id)) continue;
        seenIds.add(c.id);
      }
      const cx = c.pos[0], cy = c.pos[1], cz = c.pos[2];
      const cid = typeof c.id === 'string' ? c.id : '';
      const kind = c.kind || '';
      if (c.shape === 'cylinder') {
        const r = c.r || 0.35;
        // Extend floodlight pole masts vertically up to 24 m so elevated TV cams never sit inside a mast
        const isFlood = cid.startsWith('floodlight_') && cid.endsWith('_pole');
        const hh = isFlood ? Math.max(c.hh || 1, 11.5) : (c.hh || 1);
        const cyAdj = isFlood ? (cy - (c.hh || 1) + hh) : cy;
        const isSolid = kind !== 'pole' && kind !== 'fence' && r >= 0.6;
        const id = prims.length;
        prims.push({ kind: 1, cx, cy: cyAdj, cz, r, hh, y0: cyAdj - hh, y1: cyAdj + hh, isBld: false, isSolid });
        if (isSolid) solidCount++;
        insertAABB(id, cx - r, cx + r, cz - r, cz + r);
      } else if (c.half) {
        const hx = c.half[0], hy = c.half[1], hz = c.half[2];
        let r00 = 1, r01 = 0, r02 = 0, r10 = 0, r11 = 1, r12 = 0, r20 = 0, r21 = 0, r22 = 1;
        if (c.quat) {
          const qx = c.quat[0], qy = c.quat[1], qz = c.quat[2], qw = c.quat[3];
          const xx = qx * qx, yy = qy * qy, zz = qz * qz;
          const xy = qx * qy, xz = qx * qz, yz = qy * qz;
          const wx = qw * qx, wy = qw * qy, wz = qw * qz;
          // Rows of R^T (world-to-local) are the columns of R
          r00 = 1 - 2 * (yy + zz); r01 = 2 * (xy + wz);     r02 = 2 * (xz - wy);
          r10 = 2 * (xy - wz);     r11 = 1 - 2 * (xx + zz); r12 = 2 * (yz + wx);
          r20 = 2 * (xz + wy);     r21 = 2 * (yz - wx);     r22 = 1 - 2 * (xx + yy);
        }
        const isStartLightRig = cid.includes('start_light_rig');
        const isTinySign = kind === 'sign' && Math.max(hx, hy, hz) < 0.7;
        const isSolid = kind !== 'fence' && kind !== 'pole' && !isStartLightRig && !isTinySign;
        addOBB(cx, cy, cz, hx, hy, hz, r00, r01, r02, r10, r11, r12, r20, r21, r22, false, isSolid);
      }
    }
  };
  if (!buildingsOnly) {
    ingestColliderList(colliders);
    if (scenery && scenery.propLayout && Array.isArray(scenery.propLayout.extraSolids)) {
      ingestColliderList(scenery.propLayout.extraSolids);
    }
  }

  // 2. Grandstands: place-specific stands (scenery.placeStands) + planned/procedural stands (structures.stands / plan.stands)
  const addStandList = (stands, isPlaceStand) => {
    if (!Array.isArray(stands)) return;
    for (let i = 0; i < stands.length; i++) {
      const s = stands[i];
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z)) continue;
      const len = s.len || 30, depth = s.depth || 14;
      const baseY = Number.isFinite(s.y) ? s.y : 0;
      const skirt = Number.isFinite(s.sk) ? s.sk : 1.0;
      const topH = Number.isFinite(s.top) ? (s.top + (s.roof ? 3.8 : 0.8)) : (1.6 + (s.rows || 12) * 0.55 + (s.roof ? 4.2 : 0.8));
      const bx = s.bx || 0, bz = s.bz || 1;
      const bl = Math.hypot(bx, bz) || 1;
      const fx = bx / bl, fz = bz / bl;
      const rx = -fz, rz = fx;
      const cx = s.x + fx * depth * 0.5;
      const y0 = baseY - skirt;
      const y1 = baseY + topH;
      const hy = (y1 - y0) * 0.5;
      const cy = y0 + hy;
      const cz = s.z + fz * depth * 0.5;
      addOBB(cx, cy, cz, len * 0.5, hy, depth * 0.5, rx, 0, rz, 0, 1, 0, fx, 0, fz, isPlaceStand, true);
    }
  };
  if (scenery) {
    addStandList(scenery.placeStands, true);
    if (!buildingsOnly) {
      const stList = (scenery.propLayout && scenery.propLayout.structures && Array.isArray(scenery.propLayout.structures.stands) && scenery.propLayout.structures.stands.length)
        ? scenery.propLayout.structures.stands
        : (scenery.plan && Array.isArray(scenery.plan.stands) ? scenery.plan.stands : null);
      addStandList(stList, false);
    }
  }

  // 2a. Pit building, start gantry, overhead sponsor banners, shade tents & recovery cranes
  if (!buildingsOnly && scenery) {
    const structs = scenery.propLayout && scenery.propLayout.structures ? scenery.propLayout.structures : null;
    const addGantryStruct = (g) => {
      if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.z)) return;
      const dl = g.dl || 8, dr = g.dr || 8, H = g.H || 6.4, beam = g.beam || 1.0;
      const nx = g.nx || 1, nz = g.nz || 0, tx = g.tx || 0, tz = g.tz || 1;
      const mid = (dl - dr) * 0.5, halfSpan = (dl + dr) * 0.5 + 0.5;
      const gy = g.y || 0;
      // Overhead beam span
      addOBB(
        g.x + mid * nx, gy + H + beam * 0.5, g.z + mid * nz,
        halfSpan, beam * 0.5 + 0.25, 0.5,
        nx, 0, nz, 0, 1, 0, tx, 0, tz,
        false, true,
      );
      // Left & right support towers
      const tH = (H + beam + 0.8) * 0.5;
      for (const off of [dl, -dr]) {
        addOBB(
          g.x + off * nx, gy + tH - 0.5, g.z + off * nz,
          0.55, tH + 0.5, 0.55,
          nx, 0, nz, 0, 1, 0, tx, 0, tz,
          false, true,
        );
      }
    };
    if (structs) {
      let hasStartCol = false, hasBannerCol = false;
      for (const sid of seenIds) {
        if (sid.startsWith('start_gantry')) hasStartCol = true;
        else if (sid.startsWith('banner_gantry')) hasBannerCol = true;
      }
      if (structs.startGantry && !hasStartCol) addGantryStruct(structs.startGantry);
      if (Array.isArray(structs.banners) && !hasBannerCol) {
        for (let i = 0; i < structs.banners.length; i++) addGantryStruct(structs.banners[i]);
      }
    }
    const pb = scenery.pitBuilding || (scenery.plan && scenery.plan.pitBuilding);
    if (pb && path && path.pit && path.pit.zoneLen > 0) {
      const pit = path.pit, sg = pit.sign || 1;
      const depth = pb.depth || 15, height = (pb.height || 9.6) + 1.8;
      const o0 = pb.o0, o1 = pb.o1;
      const span = Math.max(10, o1 - o0);
      const nSeg = Math.max(1, Math.ceil(span / 24));
      const segL = span / nSeg;
      const tmpA = {}, tmpE = path._newEdge ? path._newEdge() : {};
      for (let i = 0; i < nSeg; i++) {
        const sMid = path.wrap(pit.entryS + o0 + (i + 0.5) * segL);
        path.at(sMid, tmpA);
        path.edge(sMid, tmpE);
        const pitD = tmpE.pitLaneD != null ? Math.abs(tmpE.pitLaneD) : ((tmpA.halfW || 6) + 7.5);
        const dCenter = sg * (pitD + 2.4 + depth * 0.5);
        const cx = tmpA.x + dCenter * tmpA.nx;
        const cz = tmpA.z + dCenter * tmpA.nz;
        addOBB(
          cx, tmpA.y + height * 0.5 - 0.5, cz,
          depth * 0.5 + 0.4, height * 0.5 + 0.5, segL * 0.5 + 0.6,
          tmpA.nx, 0, tmpA.nz, 0, 1, 0, tmpA.tx, 0, tmpA.tz,
          false, true,
        );
      }
    }
    if (structs && path) {
      const tmpA = {};
      if (Array.isArray(structs.shadeTents)) {
        for (let i = 0; i < structs.shadeTents.length; i++) {
          const t = structs.shadeTents[i];
          if (!t || !Number.isFinite(t.s)) continue;
          path.at(path.wrap(t.s), tmpA);
          const d = (t.sg || 1) * (t.w || 12);
          addOBB(
            tmpA.x + d * tmpA.nx, (t.y != null ? t.y : tmpA.y) + 1.7, tmpA.z + d * tmpA.nz,
            2.4, 1.8, 3.2,
            tmpA.nx, 0, tmpA.nz, 0, 1, 0, tmpA.tx, 0, tmpA.tz,
            false, true,
          );
        }
      }
      if (Array.isArray(structs.recoveryCranes)) {
        for (let i = 0; i < structs.recoveryCranes.length; i++) {
          const rc = structs.recoveryCranes[i];
          if (!rc || !Number.isFinite(rc.s)) continue;
          path.at(path.wrap(rc.s), tmpA);
          const d = (rc.sg || 1) * (rc.w || 12);
          addOBB(
            tmpA.x + d * tmpA.nx, (rc.y != null ? rc.y : tmpA.y) + 2.8, tmpA.z + d * tmpA.nz,
            2.2, 2.9, 3.6,
            tmpA.nx, 0, tmpA.nz, 0, 1, 0, tmpA.tx, 0, tmpA.tz,
            false, true,
          );
        }
      }
    }
  }

  // Coarse 20 m track-centerline samples for detecting elevated track-overpass skybridges (e.g. Jeddah, Yas Marina)
  let trkN = 0, trkX = null, trkY = null, trkZ = null;
  if (path && path.length > 0) {
    trkN = Math.max(8, Math.ceil(path.length / 20));
    trkX = new Float32Array(trkN);
    trkY = new Float32Array(trkN);
    trkZ = new Float32Array(trkN);
    const tmpA = {};
    for (let i = 0; i < trkN; i++) {
      path.at((i / trkN) * path.length, tmpA);
      trkX[i] = tmpA.x; trkY[i] = tmpA.y; trkZ[i] = tmpA.z;
    }
  }

  // 2b. Place buildings & nearby backdrop buildings (analytic 3D OBBs with exact heights; matches batch.js addBox rotation)
  const addBldList = (list, checkSkybridge) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.z)) continue;
      let hx = b.hx > 0 ? b.hx : 0.5;
      let hz = b.hz > 0 ? b.hz : 0.5;
      let y0 = Number.isFinite(b.y0) ? b.y0 : 0;
      let y1 = Number.isFinite(b.y1) ? b.y1 : (y0 + 10);
      if (y1 <= y0 + 0.05) continue;
      // Elevated track-overpass skybridges / canopies have structural underside girders & soffit decks
      // hanging ~1.6-1.8 m below their main lounge volume and cantilevered fascia overhangs (~1.0-1.2 m).
      if (checkSkybridge && y0 >= 4.0 && Math.max(hx, hz) >= 6.0) {
        if (trkN > 0) {
          const rad = Math.hypot(hx, hz) + 14;
          const rad2 = rad * rad;
          let bestD2 = rad2, nearY = 0, found = false;
          for (let ti = 0; ti < trkN; ti++) {
            const dx = trkX[ti] - b.x, dz = trkZ[ti] - b.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < bestD2) { bestD2 = d2; nearY = trkY[ti]; found = true; }
          }
          if (found) {
            const clearAboveTrack = y0 - nearY;
            if (clearAboveTrack >= 4.0 && clearAboveTrack <= 18.0) {
              y0 = Math.max(nearY + 4.8, y0 - 2.0);
              y1 += 1.2;
              hx += 1.2;
              hz += 1.2;
            }
          }
        } else if (y0 >= 6.0 && y0 <= 16.0 && Math.max(hx, hz) >= 20.0) {
          y0 = Math.max(4.8, y0 - 2.0);
          y1 += 1.2;
          hx += 1.2;
          hz += 1.2;
        }
      }
      addYawOBB(b.x, y0, y1, b.z, hx, hz, b.rot || 0, true, true);
    }
  };
  if (scenery) {
    addBldList(scenery.placeBuildings, true);
    addBldList(scenery.backdropBuildings, false);
  }

  // 2c. Bridged road overpasses (path.bridgeMask, e.g. Suzuka crossover, Miami canal bridges)
  if (!buildingsOnly && path && path.bridgeMask && path.n > 0) {
    const mask = path.bridgeMask, n = path.n, ds = path.ds || (path.length / n);
    const tmpA = {};
    let i = 0;
    while (i < n) {
      if (!mask[i]) { i++; continue; }
      const iStart = i;
      while (i < n && mask[i]) i++;
      const spanM = Math.max(4, (i - iStart) * ds);
      const nSeg = Math.max(1, Math.ceil(spanM / 18));
      const segM = spanM / nSeg;
      for (let k = 0; k < nSeg; k++) {
        const sMid = path.wrap((iStart * ds) + (k + 0.5) * segM);
        path.at(sMid, tmpA);
        const hw = (tmpA.halfW || 6) + 1.6;
        addOBB(
          tmpA.x, tmpA.y - 0.35, tmpA.z,
          hw, 1.45, segM * 0.5 + 0.6,
          tmpA.nx, 0, tmpA.nz, 0, 1, 0, tmpA.tx, 0, tmpA.tz,
          false, true,
        );
      }
    }
  }

  // 3. Simplified barrier & canted catch-fence runs (scenery.propLayout.barriers)
  const barriers = !buildingsOnly && scenery && scenery.propLayout && Array.isArray(scenery.propLayout.barriers)
    ? scenery.propLayout.barriers
    : null;
  if (barriers) {
    for (let r = 0; r < barriers.length; r++) {
      const run = barriers[r];
      const pts = run && run.pts;
      const nPts = pts ? (pts.length >> 2) : 0;
      if (nPts < 2) continue;
      const spec = BARRIER_SLAB_SPEC[run.piece] || { y0: -0.15, y1: 1.25, th: 0.58 };
      const solidTopOff = spec.solidY1 != null ? spec.solidY1 : spec.y1;
      let i0 = 0;
      while (i0 < nPts - 1) {
        const ax = pts[i0 << 2], ay = pts[(i0 << 2) + 1], az = pts[(i0 << 2) + 2];
        let i1 = i0 + 1;
        while (i1 + 1 < nPts) {
          const j = i1 + 1;
          const cx = pts[j << 2], cy = pts[(j << 2) + 1], cz = pts[(j << 2) + 2];
          const dx = cx - ax, dz = cz - az;
          const len = Math.hypot(dx, dz);
          if (len > 28) break;
          if (len < 1e-4) { i1 = j; continue; }
          const invL = 1 / len;
          const tx = dx * invL, tz = dz * invL;
          let ok = true;
          for (let k = i0 + 1; k <= i1; k++) {
            const px = pts[k << 2] - ax, py = pts[(k << 2) + 1], pz = pts[(k << 2) + 2] - az;
            if (Math.abs(px * tz - pz * tx) > 0.08) { ok = false; break; }
            const u = (px * tx + pz * tz) * invL;
            if (Math.abs(py - (ay + (cy - ay) * u)) > 0.08) { ok = false; break; }
          }
          if (!ok) break;
          i1 = j;
        }
        const bx = pts[i1 << 2], by = pts[(i1 << 2) + 1], bz = pts[(i1 << 2) + 2];
        const dx = bx - ax, dz = bz - az;
        const len = Math.hypot(dx, dz);
        if (len > 0.05) {
          const invL = 1 / len;
          const tx = dx * invL, tz = dz * invL;
          const nx = -tz, nz = tx;
          const th = spec.th;
          const ay0 = ay + spec.y0, ay1 = ay + spec.y1;
          const by0 = by + spec.y0, by1 = by + spec.y1;
          const say1 = ay + solidTopOff, sby1 = by + solidTopOff;
          const id = prims.length;
          prims.push({
            kind: 2, ax, az, len, invL, tx, tz, nx, nz, th,
            ay0, ay1, by0, by1, say1, sby1,
            y0: Math.min(ay0, by0), y1: Math.max(ay1, by1),
            sy1Max: Math.max(say1, sby1),
            isBld: false, isSolid: true,
          });
          solidCount++;
          insertAABB(
            id,
            Math.min(ax, bx) - th, Math.max(ax, bx) + th,
            Math.min(az, bz) - th, Math.max(az, bz) + th,
          );
        }
        i0 = i1;
      }
    }
  }

  const stamp = new Uint32Array(prims.length);
  let curStamp = 0;

  function distPrim(p, px, py, pz, solidOnly) {
    if (p.kind === 0) {
      const dx = px - p.cx, dy = py - p.cy, dz = pz - p.cz;
      const lx = p.r00 * dx + p.r01 * dy + p.r02 * dz;
      const ly = p.r10 * dx + p.r11 * dy + p.r12 * dz;
      const lz = p.r20 * dx + p.r21 * dy + p.r22 * dz;
      const ox = Math.abs(lx) - p.hx;
      const oy = Math.abs(ly) - p.hy;
      const oz = Math.abs(lz) - p.hz;
      const outD = Math.hypot(ox > 0 ? ox : 0, oy > 0 ? oy : 0, oz > 0 ? oz : 0);
      const m = ox > oy ? (ox > oz ? ox : oz) : (oy > oz ? oy : oz);
      return outD + (m < 0 ? m : 0);
    }
    if (p.kind === 1) {
      const dr = Math.hypot(px - p.cx, pz - p.cz) - p.r;
      const dy = Math.abs(py - p.cy) - p.hh;
      const outD = Math.hypot(dr > 0 ? dr : 0, dy > 0 ? dy : 0);
      const m = dr > dy ? dr : dy;
      return outD + (m < 0 ? m : 0);
    }
    const rx = px - p.ax, rz = pz - p.az;
    let u = (rx * p.tx + rz * p.tz) * p.invL;
    if (u < 0) u = 0; else if (u > 1) u = 1;
    const qx = p.ax + p.tx * (u * p.len);
    const qz = p.az + p.tz * (u * p.len);
    const dXZ = Math.hypot(px - qx, pz - qz) - p.th;
    const sy0 = p.ay0 + (p.by0 - p.ay0) * u;
    const topA = solidOnly ? p.say1 : p.ay1;
    const topB = solidOnly ? p.sby1 : p.by1;
    const sy1 = topA + (topB - topA) * u;
    const dY = py < sy0 ? sy0 - py : (py > sy1 ? py - sy1 : Math.max(sy0 - py, py - sy1));
    if (dXZ > 0 && dY > 0) return Math.hypot(dXZ, dY);
    return dXZ > dY ? dXZ : dY;
  }

  function minDist(px, py, pz, searchR = 3.0, filter = false) {
    const bldOnly = filter === true;
    const solidOnly = filter === 'solid';
    if (!prims.length || (bldOnly && !bldCount) || (solidOnly && !solidCount)) return 999;
    let best = 999;
    const ix0 = Math.floor((px - searchR) * invCell), ix1 = Math.floor((px + searchR) * invCell);
    const iz0 = Math.floor((pz - searchR) * invCell), iz1 = Math.floor((pz + searchR) * invCell);
    curStamp++;
    if (curStamp === 0xffffffff) { stamp.fill(0); curStamp = 1; }
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const arr = cells.get(cellKey(ix, iz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const id = arr[i];
          if (stamp[id] === curStamp) continue;
          stamp[id] = curStamp;
          const p = prims[id];
          if (bldOnly && !p.isBld) continue;
          if (solidOnly && !p.isSolid) continue;
          const pY1 = (solidOnly && p.kind === 2) ? p.sy1Max : p.y1;
          if (py + best < p.y0 || py - best > pY1) continue;
          if (px + best < p.x0 || px - best > p.x1 || pz + best < p.z0 || pz - best > p.z1) continue;
          const d = distPrim(p, px, py, pz, solidOnly);
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  function rayPrim(p, ox, oy, oz, dx, dy, dz, tMin, tMax, solidOnly) {
    if (p.kind === 0) {
      const rx = ox - p.cx, ry = oy - p.cy, rz = oz - p.cz;
      const lox = p.r00 * rx + p.r01 * ry + p.r02 * rz;
      const loy = p.r10 * rx + p.r11 * ry + p.r12 * rz;
      const loz = p.r20 * rx + p.r21 * ry + p.r22 * rz;
      const ldx = p.r00 * dx + p.r01 * dy + p.r02 * dz;
      const ldy = p.r10 * dx + p.r11 * dy + p.r12 * dz;
      const ldz = p.r20 * dx + p.r21 * dy + p.r22 * dz;
      let t0 = tMin, t1 = tMax;
      if (Math.abs(ldx) < 1e-8) { if (Math.abs(lox) > p.hx) return false; }
      else {
        const inv = 1 / ldx;
        let a = (-p.hx - lox) * inv, b = (p.hx - lox) * inv;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1) return false;
      }
      if (Math.abs(ldy) < 1e-8) { if (Math.abs(loy) > p.hy) return false; }
      else {
        const inv = 1 / ldy;
        let a = (-p.hy - loy) * inv, b = (p.hy - loy) * inv;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1) return false;
      }
      if (Math.abs(ldz) < 1e-8) { if (Math.abs(loz) > p.hz) return false; }
      else {
        const inv = 1 / ldz;
        let a = (-p.hz - loz) * inv, b = (p.hz - loz) * inv;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1) return false;
      }
      return true;
    }
    if (p.kind === 1) {
      let t0 = tMin, t1 = tMax;
      if (Math.abs(dy) < 1e-8) { if (oy < p.y0 || oy > p.y1) return false; }
      else {
        const inv = 1 / dy;
        let a = (p.y0 - oy) * inv, b = (p.y1 - oy) * inv;
        if (a > b) { const tmp = a; a = b; b = tmp; }
        if (a > t0) t0 = a; if (b < t1) t1 = b;
        if (t0 > t1) return false;
      }
      const rx = ox - p.cx, rz = oz - p.cz;
      const A = dx * dx + dz * dz;
      const r2 = p.r * p.r;
      if (A < 1e-10) return rx * rx + rz * rz <= r2;
      const B = 2 * (rx * dx + rz * dz);
      const C = rx * rx + rz * rz - r2;
      const disc = B * B - 4 * A * C;
      if (disc < 0) return false;
      const sd = Math.sqrt(disc), inv2A = 0.5 / A;
      const ra = (-B - sd) * inv2A, rb = (-B + sd) * inv2A;
      if (ra > t0) t0 = ra; if (rb < t1) t1 = rb;
      return t0 <= t1;
    }
    const rx = ox - p.ax, rz = oz - p.az;
    const ov = rx * p.nx + rz * p.nz;
    const dv = dx * p.nx + dz * p.nz;
    let t0 = tMin, t1 = tMax;
    if (Math.abs(dv) < 1e-8) { if (Math.abs(ov) > p.th) return false; }
    else {
      const inv = 1 / dv;
      let a = (-p.th - ov) * inv, b = (p.th - ov) * inv;
      if (a > b) { const tmp = a; a = b; b = tmp; }
      if (a > t0) t0 = a; if (b < t1) t1 = b;
      if (t0 > t1) return false;
    }
    const ou = rx * p.tx + rz * p.tz;
    const du = dx * p.tx + dz * p.tz;
    if (Math.abs(du) < 1e-8) { if (ou < -p.th || ou > p.len + p.th) return false; }
    else {
      const inv = 1 / du;
      let a = (-p.th - ou) * inv, b = (p.len + p.th - ou) * inv;
      if (a > b) { const tmp = a; a = b; b = tmp; }
      if (a > t0) t0 = a; if (b < t1) t1 = b;
      if (t0 > t1) return false;
    }
    let u0 = (ou + t0 * du) * p.invL; if (u0 < 0) u0 = 0; else if (u0 > 1) u0 = 1;
    let u1 = (ou + t1 * du) * p.invL; if (u1 < 0) u1 = 0; else if (u1 > 1) u1 = 1;
    const topA = solidOnly ? p.say1 : p.ay1;
    const topB = solidOnly ? p.sby1 : p.by1;
    const f0 = (oy + t0 * dy) - (topA + (topB - topA) * u0);
    const f1 = (oy + t1 * dy) - (topA + (topB - topA) * u1);
    if (f0 > 0 && f1 > 0) return false;
    const g0 = (oy + t0 * dy) - (p.ay0 + (p.by0 - p.ay0) * u0);
    const g1 = (oy + t1 * dy) - (p.ay0 + (p.by0 - p.ay0) * u1);
    return g0 >= 0 || g1 >= 0;
  }

  function rayHit(ox, oy, oz, dx, dy, dz, tMin, tMax, filter = false) {
    const bldOnly = filter === true;
    const solidOnly = filter === 'solid';
    if (!prims.length || (bldOnly && !bldCount) || (solidOnly && !solidCount) || tMax <= tMin) return false;
    const ryMin = Math.min(oy + tMin * dy, oy + tMax * dy);
    const ryMax = Math.max(oy + tMin * dy, oy + tMax * dy);
    const sx = ox + tMin * dx, sz = oz + tMin * dz;
    const ex = ox + tMax * dx, ez = oz + tMax * dz;
    const rxMin = sx < ex ? sx : ex, rxMax = sx > ex ? sx : ex;
    const rzMin = sz < ez ? sz : ez, rzMax = sz > ez ? sz : ez;
    let ix = Math.floor(sx * invCell), iz = Math.floor(sz * invCell);
    const ixEnd = Math.floor(ex * invCell), izEnd = Math.floor(ez * invCell);
    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;
    const tDeltaX = stepX !== 0 ? Math.abs(CELL / dx) : 1e30;
    const tDeltaZ = stepZ !== 0 ? Math.abs(CELL / dz) : 1e30;
    let tMaxX = stepX > 0 ? ((ix + 1) * CELL - sx) / dx : stepX < 0 ? (ix * CELL - sx) / dx : 1e30;
    let tMaxZ = stepZ > 0 ? ((iz + 1) * CELL - sz) / dz : stepZ < 0 ? (iz * CELL - sz) / dz : 1e30;
    curStamp++;
    if (curStamp === 0xffffffff) { stamp.fill(0); curStamp = 1; }
    const maxSteps = Math.abs(ixEnd - ix) + Math.abs(izEnd - iz) + 2;
    for (let st = 0; st < maxSteps; st++) {
      const arr = cells.get(cellKey(ix, iz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const id = arr[i];
          if (stamp[id] === curStamp) continue;
          stamp[id] = curStamp;
          const p = prims[id];
          if (bldOnly && !p.isBld) continue;
          if (solidOnly && !p.isSolid) continue;
          const pY1 = (solidOnly && p.kind === 2) ? p.sy1Max : p.y1;
          if (ryMax < p.y0 || ryMin > pY1) continue;
          if (rxMax < p.x0 || rxMin > p.x1 || rzMax < p.z0 || rzMin > p.z1) continue;
          if (rayPrim(p, ox, oy, oz, dx, dy, dz, tMin, tMax, solidOnly)) return true;
        }
      }
      if (ix === ixEnd && iz === izEnd) break;
      if (tMaxX < tMaxZ) { tMaxX += tDeltaX; ix += stepX; }
      else { tMaxZ += tDeltaZ; iz += stepZ; }
    }
    return false;
  }

  return { primsCount: prims.length, bldCount, solidCount, minDist, rayHit };
}

// ------------------------------------------------------------------------------------------------ foliage clearance helpers
// Spatial hash over procedural trees ({ x, y, z, h, r, sxy, sy }) so TV & helicopter cameras never sit inside a conifer
// crown or look through a dense tree canopy silhouette.
export function buildTreeGrid(trees, cellSize = 40) {
  const cells = new Map();
  const inv = 1 / cellSize;
  let count = 0;
  if (Array.isArray(trees)) {
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z)) continue;
      const sxy = Number.isFinite(t.sxy) ? t.sxy : 1;
      const sy = Number.isFinite(t.sy) ? t.sy : 1;
      const h = (Number.isFinite(t.h) ? t.h : 11) * Math.max(0.85, sy);
      const r = Math.max(Number.isFinite(t.r) ? t.r : 3.2, sxy * 3.6);
      const y = Number.isFinite(t.y) ? t.y : 0;
      const rec = { x: t.x, y, z: t.z, r, base: y + Math.min(2.0, h * 0.14), top: y + h * 1.12 };
      const cx = Math.floor(t.x * inv), cz = Math.floor(t.z * inv);
      const key = (cx + 32768) * 65536 + (cz + 32768);
      let arr = cells.get(key);
      if (!arr) { arr = []; cells.set(key, arr); }
      arr.push(rec);
      count++;
    }
  }
  return { cells, cellSize, inv, count };
}

export function queryTreeGrid(grid, x, z, radius, out = []) {
  out.length = 0;
  if (!grid || !grid.count) return out;
  const inv = grid.inv;
  const x0 = Math.floor((x - radius) * inv), x1 = Math.floor((x + radius) * inv);
  const z0 = Math.floor((z - radius) * inv), z1 = Math.floor((z + radius) * inv);
  for (let gx = x0; gx <= x1; gx++) {
    const base = (gx + 32768) * 65536 + 32768;
    for (let gz = z0; gz <= z1; gz++) {
      const arr = grid.cells.get(base + gz);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) out.push(arr[i]);
    }
  }
  return out;
}

const _treeScratch = [];

// Tests a camera position + look targets against nearby tree crowns.
// Rejects positions inside/grazing a crown, positions with a dark pine silhouette invading the near 16:9 lens corners,
// and sightlines blocked mid-air by dense canopy.
export function evaluateCamTreeClearance(camPos, lookTargets, grid) {
  if (!grid || !grid.count) return { clear: true, minClearance: 99, nearHits: 0, frustumHits: 0, rayHits: 0 };
  queryTreeGrid(grid, camPos.x, camPos.z, 46, _treeScratch);
  let minClearance = 99;
  let nearHits = 0, frustumHits = 0, rayHits = 0;
  const cy = camPos.y;
  for (let i = 0; i < _treeScratch.length; i++) {
    const t = _treeScratch[i];
    const dx = t.x - camPos.x, dz = t.z - camPos.z;
    const distH = Math.hypot(dx, dz);
    const clearance = distH - t.r;
    if (clearance < minClearance) minClearance = clearance;
    // 1) Camera inside or right next to crown envelope: causes black underside cards or lens-edge pine blotches
    if (distH < t.r + 7.2 && cy <= t.top + 2.4 && cy >= t.base - 3.0) {
      nearHits++;
    }
  }
  if (Array.isArray(lookTargets) && lookTargets.length) {
    for (let k = 0; k < lookTargets.length; k++) {
      const tgt = lookTargets[k];
      if (!tgt) continue;
      const vx = tgt.x - camPos.x, vy = tgt.y - camPos.y, vz = tgt.z - camPos.z;
      const D = Math.hypot(vx, vz);
      if (D < 3) continue;
      const ux = vx / D, uz = vz / D;
      // Query along midpoint too when target is far
      if (D > 40) {
        const mx = camPos.x + vx * 0.5, mz = camPos.z + vz * 0.5;
        queryTreeGrid(grid, mx, mz, Math.min(D * 0.52 + 12, 85), _treeScratch);
      }
      for (let i = 0; i < _treeScratch.length; i++) {
        const t = _treeScratch[i];
        const qx = t.x - camPos.x, qz = t.z - camPos.z;
        const along = qx * ux + qz * uz;
        if (along < -2.5 || along > D - 3) continue;
        const lat = Math.abs(qx * uz - qz * ux);
        const yRay = cy + vy * (clamp(along, 0, D) / D);
        if (along < 18) {
          // Near-camera 16:9 foreground lens-edge guard (prevents close unlit conifer crowns invading top corners)
          const halfW = along > 0 ? along * 0.42 + 1.5 : 2.0;
          const halfH = along > 0 ? along * 0.26 + 1.4 : 2.0;
          if (lat < t.r + halfW && yRay + halfH >= t.base - 1.0 && yRay - halfH <= t.top + 1.2) {
            frustumHits++;
          }
        } else if (lat < t.r * 0.65 && yRay >= t.base - 0.5 && yRay <= t.top + 0.6) {
          rayHits++;
        }
      }
    }
  }
  const clear = nearHits === 0 && frustumHits === 0 && rayHits === 0;
  return { clear, minClearance, nearHits, frustumHits, rayHits };
}

// Fast ray-vs-canopy check for helicopter cameras looking down at a target point on the track.
export function heliRayCanopyScore(camX, camY, camZ, aimX, aimY, aimZ, grid) {
  if (!grid || !grid.count) return 0;
  const vx = aimX - camX, vy = aimY - camY, vz = aimZ - camZ;
  const D = Math.hypot(vx, vz);
  if (D < 4) return 0;
  const ux = vx / D, uz = vz / D;
  const mx = (camX + aimX) * 0.5, mz = (camZ + aimZ) * 0.5;
  queryTreeGrid(grid, mx, mz, Math.min(D * 0.65 + 20, 110), _treeScratch);
  let pen = 0;
  for (let i = 0; i < _treeScratch.length; i++) {
    const t = _treeScratch[i];
    const qx = t.x - camX, qz = t.z - camZ;
    // Direct camera-in-canopy check (never place the heli camera inside or grazing a tree crown)
    if (Math.hypot(qx, qz) < t.r + 5.0 && camY <= t.top + 4.0 && camY >= t.base - 3.0) {
      pen += 12;
      continue;
    }
    const along = qx * ux + qz * uz;
    if (along < 2 || along > D - 2) continue;
    const lat = Math.abs(qx * uz - qz * ux);
    const frac = along / D;
    const yRay = camY + vy * frac;
    // Check both center sightline and the wider lower-16:9 frustum cone so tall hillside pines never poke into corners
    const coneLat = t.r + 4.0 + frac * 14.0;
    const coneDrop = 3.0 + frac * 12.0;
    if (lat < coneLat && yRay - coneDrop <= t.top + 2.5 && yRay + 3.0 >= t.base - 2.0) {
      const centerBoost = lat < t.r + 4.0 ? 2.5 : 1.0;
      pen += centerBoost * (1 + Math.max(0, (t.top + 2.5 - (yRay - coneDrop)) * 0.15));
    }
  }
  return pen;
}

// Pure decision rule for Auto-camera incident cuts (player cars always, top 10 or near player, no cut storms at 8x/16x).
export function shouldCutToIncident({
  car,
  players = null,
  nearPlayer = false,
  speedF = 1,
  realTime = 0,
  lastIncidentCutRealT = -999,
  phase = 'racing',
  mode = 'auto',
  locked = false,
} = {}) {
  if (mode !== 'auto' || locked) return false;
  if (phase === 'grid' || phase === 'finished') return false;
  if (!car || !car.out || car.hidden) return false;
  const isPlayer = !!(car.isPlayer || (players && players.has(car.id)));
  const prePos = car.incidentPrePos != null ? car.incidentPrePos : (car.pos || 99);
  const qualifies = isPlayer || prePos <= 10 || !!nearPlayer;
  if (!qualifies) return false;
  const since = realTime - lastIncidentCutRealT;
  // Prevent cut storms at 8x / 16x speed while ensuring player DNFs still cut reliably
  const minCooldown = isPlayer ? (speedF > 4 ? 5.0 : 2.5) : (speedF > 4 ? 14.0 : 7.5);
  return since >= minCooldown;
}

// ------------------------------------------------------------------------------------------------ trackside cameras
// One camera per stretch of about seven seconds of lap time. Each sits at the back of the runoff (or just inside the
// wall on a street circuit), on the outside of the bend, where the cars come towards it and then pass.
export function buildTrackCams(path, scn) {
  const L = path.length, a = {}, b = {}, pr = {}, E = path._newEdge ? path._newEdge() : {};
  const inTunnel = s => !!(scn && scn.inTunnel && scn.inTunnel(path.wrap(s)));
  const pit = path.pit;
  const wall = (s, side) => { path.edge(path.wrap(s), E); return side > 0 ? E.wallL : E.wallR; };
  // can a camera at (cx, cy, cz) near station cs see a car at station st? The sightline has to stay between the walls
  // and above the road. Conservative: an open infield counts as blocked.
  // (on a permanent circuit the ground just beyond the barrier is open grass; on a street circuit it is a building)
  const over = path.walls ? -0.25 : 14;
  function sees(cx, cy, cz, cs, st) {
    path.at(path.wrap(st), a);
    const tx = a.x, ty = a.y + 0.55, tz = a.z, dx = tx - cx, dz = tz - cz, dist = Math.hypot(dx, dz);
    const n = Math.max(2, Math.ceil(dist / 8));
    let hint = cs;
    for (let i = 1; i < n; i++) {
      const f = i / n, x = cx + dx * f, z = cz + dz * f, y = cy + (ty - cy) * f;
      path.project(x, z, hint, pr); hint = pr.s;
      path.edge(pr.s, E);
      if (Math.abs(pr.d) > (pr.d > 0 ? E.wallL : E.wallR) + over) return false;
      path.at(pr.s, b);
      if (y < b.y + 0.3) return false;
      if (inTunnel(pr.s) && y > b.y + 5.2) return false;
    }
    return Math.abs(path.delta(hint, path.wrap(st))) < 40;
  }
  // segments by time
  const segs = [];
  const v = path.speed, ds = path.ds, n = path.n;
  const start = 70;
  let s = start;
  while (s < start + L - 1) {
    let t = 0, len = 0;
    while (t < 7.2 && len < 560 && s + len < start + L) { const i = Math.round(path.wrap(s + len) / ds) % n; t += ds / Math.max(18, v[i]); len += ds; }
    if (len < 190) len = Math.min(190, start + L - s);
    if (start + L - (s + len) < 140) len = start + L - s;
    segs.push({ s0: s, s1: s + len, len });
    s += len;
  }
  // Fast coarse table of track centerline samples to reject camera positions colliding with another branch of the circuit
  const branchStep = 14;
  const branchN = Math.max(1, Math.floor(L / branchStep));
  const brS = new Float32Array(branchN);
  const brX = new Float32Array(branchN);
  const brY = new Float32Array(branchN);
  const brZ = new Float32Array(branchN);
  const brW = new Float32Array(branchN);
  let maxBrR = 20;
  for (let i = 0; i < branchN; i++) {
    const bs = i * branchStep;
    path.at(bs, a);
    path.edge(bs, E);
    brS[i] = bs; brX[i] = a.x; brY[i] = a.y; brZ[i] = a.z;
    const w = Math.max(E.wallL, E.wallR);
    brW[i] = w;
    if (w + 1.8 > maxBrR) maxBrR = w + 1.8;
  }
  function nearOtherBranch(cx, cy, cz, st) {
    for (let i = 0; i < branchN; i++) {
      const dx = cx - brX[i];
      if (dx > maxBrR || dx < -maxBrR) continue;
      const dz = cz - brZ[i];
      if (dz > maxBrR || dz < -maxBrR) continue;
      const r = brW[i] + 1.8;
      if (dx * dx + dz * dz >= r * r) continue;
      if (Math.abs(cy - brY[i]) > 6.5) continue;
      if (Math.abs(path.delta(st, brS[i])) < 75) continue;
      return true;
    }
    return false;
  }

  const cams = [];
  const place = (sg, si, depth) => {
    let best = null;
    const tun = inTunnel(sg.s0 + sg.len * 0.5) || inTunnel(sg.s0 + sg.len * 0.75);
    const heights = tun ? [2.2] : path.walls ? [5.6, 6.8, 8.6] : [[3.8, 5.2, 7.2, 9.2][Math.floor(hash(si * 3.7 + L) * 4)], 6.8, 10.5];
    for (const rawH of heights) {
      for (let sc = sg.s0 + sg.len * 0.42; sc <= sg.s1 - 12; sc += 12) {
        for (const side of [1, -1]) {
          const st = path.wrap(sc);
          path.at(st, a);
          // not in the pit lane, not on a bridge deck
          if (pit.zoneLen > 0 && pit.inZone(st) && pit.sign === side) continue;
          if (path.bridgeMask && path.bridgeMask[Math.round(st / ds) % n]) continue;
          const pose = resolveTracksidePose(path, st, side, rawH, null, { a, E, tunnel: tun });
          const cx = pose.x, cz = pose.z, cy = pose.y, hgt = pose.hgt, setback = pose.setback;
          if (nearOtherBranch(cx, cy, cz, st)) continue;
          let vis = 0, tot = 0, firstVis = null;
          for (let q = sg.s0; q <= sg.s1 + 0.1; q += 14) { tot++; if (Math.abs(q - sc) < 14 || sees(cx, cy, cz, st, q)) { vis++; if (firstVis === null) firstVis = q; } }
          const frac = vis / tot;
          // which way does the road bend around here: the outside of the bend sees both ways
          let kSum = 0; for (let q = -70; q <= 30; q += 10) kSum += path.at(path.wrap(sc + q), b).k;
          const outside = kSum * side < -0.004 ? 1 : kSum * side > 0.004 ? -0.6 : 0;
          const score = frac * 10 + Math.min(setback, 22) / 22 * 2.2 + outside * 1.4 - (hgt > 7.5 ? 0.8 : 0) + hash(si * 9.1 + sc * 0.37 + side) * 0.5;
          if (!best || score > best.score) best = { score, x: cx, y: cy, z: cz, s: st, side, hgt, frac, setback };
        }
      }
      if (best && best.frac > 0.86) break;
    }
    if (!best) {       // nothing usable: sit cleanly above the segment end inside the safe corridor
      const st = path.wrap(sg.s1 - 20);
      const pose = resolveTracksidePose(path, st, 1, 6.2, null, { a, E, tunnel: tun, allowCenter: true });
      best = { x: pose.x, y: pose.y, z: pose.z, s: st, side: 1, hgt: pose.hgt, frac: 0, setback: pose.setback };
    }
    // a stretch this camera sees too little of (street circuits, crests) gets two cameras instead
    if (best.frac < 0.8 && sg.len >= 240 && depth < 2) {
      const h = sg.len / 2;
      place({ s0: sg.s0, s1: sg.s0 + h, len: h }, si * 2.03 + 0.11, depth + 1); place({ s0: sg.s0 + h, s1: sg.s1, len: h }, si * 2.03 + 0.57, depth + 1);
      return;
    }
    cams.push({ id: cams.length, kind: 'track', x: best.x, y: best.y, z: best.z, s: best.s, side: best.side, hgt: best.hgt, s0: path.wrap(sg.s0), len: sg.len, frac: best.frac, tunnel: tun });
  };
  segs.forEach((sg, si) => place(sg, si, 0));
  cams.sees = sees;
  cams.nearOtherBranch = nearOtherBranch;
  return cams;
}

// ------------------------------------------------------------------------------------------------ director
export function createDirector({ camera, path, scenery = null, cars, teamIndex = () => 0, playerIds = [], onboardAvailable = true }) {
  const L = path.length, pit = path.pit, sg = pit.sign;
  const trackCams = buildTrackCams(path, scenery);
  const inTunnel = s => !!(scenery && scenery.inTunnel && scenery.inTunnel(path.wrap(s)));
  const E2 = path._newEdge ? path._newEdge() : {};
  const A = {}, B = {}, tmp = new THREE.Vector3(), aim = new THREE.Vector3(), aimT = new THREE.Vector3(), pos = new THREE.Vector3();
  const tQ = new THREE.Quaternion(), tS = new THREE.Vector3();
  const players = new Set(playerIds);
  const byId = new Map(); const reindex = () => { byId.clear(); for (const c of cars) byId.set(c.id, c); };
  reindex();

  let mode = 'auto', lockId = null, focus = null, focusT = 0, story = 'leader';
  let shot = null, shotT = 0, shotN = 0, cutN = 0, firstFrame = true, coverT = 0;
  let fov = 40, speedF = 1, phase = 'racing', prevPhase = null, lights = 0, raceT = 0, sinceGreen = 99, finishT = -1, timed = false;
  let canOnboard = !!onboardAvailable;
  let onboardDisabledReason = canOnboard ? null : 'Onboard camera unavailable: cockpit driver failed to load';
  let treeGrid = null;
  let buildingWorld = null;
  const wrapSolidWorld = (w) => ({
    primsCount: w.solidCount,
    minDist: (px, py, pz, r) => w.minDist(px, py, pz, r, 'solid'),
    rayHit: (ox, oy, oz, dx, dy, dz, t0, t1) => w.rayHit(ox, oy, oz, dx, dy, dz, t0, t1, 'solid'),
  });
  const ensureSolidWorld = () => {
    if (!buildingWorld && scenery) {
      buildingWorld = wrapSolidWorld(buildAnalyticRefinerWorld({ scenery, path }));
    }
    return buildingWorld;
  };
  let realClock = 0, lastIncidentCutRealT = -999;
  let incidentCar = null, incidentHoldT = 0;
  const seenOut = new Set();
  // the part of the picture the HUD leaves free: centre and size as fractions of the canvas (critically-damped towards stageT)
  const stage = { x: 0.5, y: 0.5, w: 1, h: 1 }, stageT = { x: 0.5, y: 0.5, w: 1, h: 1 };
  const stageS = {
    x: { x: 0.5, v: 0 }, y: { x: 0.5, v: 0 },
    w: { x: 1, v: 0 }, h: { x: 1, v: 0 },
  };
  let axX = 0.5, axY = 0.5, viewOn = false, stageSnap = true;
  let heat = new Map();          // driverId -> recent event weight (decays)
  let lastEventKey = null, rngN = 1;
  const rand = () => hash(rngN++ * 1.618 + cutN * 0.37);
  const aspect = () => camera.aspect || 1.6;

  // ------------------------------------------------------------ helpers
  const running = c => c && !c.out && !c.hidden;
  const leader = () => { let b = null; for (const c of cars) if (running(c) && (!b || (c.pos || 99) < (b.pos || 99))) b = c; return b || cars[0]; };
  const neighbours = (c, range) => {            // other cars near c on the road (not in the pit lane), nearest first
    const out = [];
    for (const o of cars) { if (o === c || !running(o) || o.inPit) continue; const d = path.delta(c.s, o.s); if (Math.abs(d) < range) out.push({ o, d }); }
    out.sort((p, q) => Math.abs(p.d) - Math.abs(q.d));
    return out;
  };
  // what a shot has to keep inside the free part of the picture, as a box in the camera's tangent space (x right, y up,
  // the optical axis at 0, 0). Only stationary framing shots (pit garage/stop/overhead) opt into tb box-fitting;
  // moving shots keep a steady optical axis at (stage.x, stage.y) and never pump FOV from per-frame car corners.
  const tb = { on: false, x0: 0, x1: 0, y0: 0, y1: 0 }, tbM = new THREE.Matrix4(), tbV = new THREE.Vector3();
  function boxStart() { camera.updateMatrixWorld(true); tbM.copy(camera.matrixWorld).invert(); tb.on = false; }
  function boxTan(tx, ty) {
    if (!tb.on) { tb.on = true; tb.x0 = tb.x1 = tx; tb.y0 = tb.y1 = ty; return; }
    if (tx < tb.x0) tb.x0 = tx; else if (tx > tb.x1) tb.x1 = tx;
    if (ty < tb.y0) tb.y0 = ty; else if (ty > tb.y1) tb.y1 = ty;
  }
  function boxPt(x, y, z) { tbV.set(x, y, z).applyMatrix4(tbM); if (tbV.z < -0.5) boxTan(tbV.x / -tbV.z, tbV.y / -tbV.z); }
  // a box on the ground around (x, y, z) with heading h: `side` metres either side, back..front along it, 0..top high
  function boxAround(x, y, z, h, side, back, front, top) {
    const fx = Math.sin(h), fz = Math.cos(h);
    for (const u of [back, front]) for (const v of [-side, side]) for (const w of [0, top]) boxPt(x + fx * u + fz * v, y + w, z + fz * u - fx * v);
  }
  const boxCar = (c, grow = 0) => boxAround(c.x, c.y, c.z, c.h, 1.2 + grow, -2.95 - grow, 2.95 + grow, 1.12);
  function setLens(vfovDeg, near, opts = null) {
    const fitBox = !!(opts && opts.fitBox);
    let T = Math.tan(clamp(vfovDeg, 1.6, 100) * DEG / 2), ax = 0.5, ay = 0.5;
    if (shot && !shot.onboard) {
      const a = aspect(), M = 0.92, tv = shot.type === 'tv' || shot.type === 'finish' || shot.type === 'grid', lim = tv ? 0.26 : 0.12;
      let fx = 0, fy = 0;
      if (fitBox && tb.on) {
        const bw = tb.x1 - tb.x0, bh = tb.y1 - tb.y0;
        const capT = opts && opts.maxT != null ? opts.maxT : 0.58;
        T = Math.min(Math.max(T, bh / (2 * stage.h * M), bw / (2 * stage.w * a * M)), Math.max(T, capT));
        const hw = stage.w * a * T * M, hh = stage.h * T * M;
        fx = 2 * hw >= bw ? clamp(0, tb.x1 - hw, tb.x0 + hw) : (tb.x0 + tb.x1) / 2;
        fy = 2 * hh >= bh ? clamp(0, tb.y1 - hh, tb.y0 + hh) : (tb.y0 + tb.y1) / 2;
      }
      ax = clamp(stage.x - fx / (2 * a * T), lim, 1 - lim); ay = clamp(stage.y + fy / (2 * T), lim, 1 - lim);
    }
    tb.on = false;
    const f = Math.atan(T) * 2 / DEG;
    const lens = Math.abs(camera.fov - f) > 1e-4 || camera.near !== near;
    if (lens) { camera.fov = f; camera.near = near; camera.updateProjectionMatrix(); }
    axX = ax; axY = ay; applyShift(lens);
  }
  // lens shift: the optical axis sits at (axX, axY) of the picture instead of its middle
  function applyShift(force) {
    const dx = 0.5 - axX, dy = 0.5 - axY;
    const on = shot && !shot.onboard && (Math.abs(dx) > 0.0005 || Math.abs(dy) > 0.0005);
    if (!on) { if (viewOn) { camera.clearViewOffset(); viewOn = false; } return; }
    const v = camera.view, W = 1000 * aspect();
    const ox = dx * W, oy = dy * 1000;
    if (force || !viewOn || !v || Math.abs(v.offsetX - ox) > 1e-4 || Math.abs(v.offsetY - oy) > 1e-4 || Math.abs(v.fullWidth - W) > 0.01) {
      camera.setViewOffset(W, 1000, ox, oy, W, 1000);
      viewOn = true;
    }
  }
  // vertical field of view that shows `width` metres across the picture at `dist`
  const fovFor = (width, dist) => 2 * Math.atan(Math.tan(Math.atan(width / 2 / Math.max(dist, 1))) / Math.max(0.6, aspect())) / DEG;
  // subject of a shot: the focus car, widened to take in a car it is fighting (used for discrete cut decisions / story scoring)
  const subj = { x: 0, y: 0, z: 0, vx: 0, vz: 0, width: 13, n: 1, members: [] };
  let scPos = null, scRawPos = null, scSmoothOn = false;
  const scSpring = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  const scM = { x: 0, y: 0, z: 0 };
  function subject(c, range = 42) {
    const fx = Math.sin(c.h), fz = Math.cos(c.h), vr = (c.v || 0) * speedF;
    subj.x = c.x; subj.y = c.y + 0.55; subj.z = c.z; subj.vx = fx * vr; subj.vz = fz * vr; subj.width = 13; subj.n = 1;
    subj.members.length = 0; subj.members.push(c);
    if (c.inPit) return subj;
    if (scPos) {      // queued behind the safety car: frame the two together
      const dx = scPos.x - c.x, dz = scPos.z - c.z, dd = Math.hypot(dx, dz);
      if (dd < 55 && dx * fx + dz * fz > 0) {
        scM.x = scPos.x; scM.y = scPos.y; scM.z = scPos.z;
        subj.x += dx * 0.45; subj.z += dz * 0.45; subj.width = 13 + dd * 1.05; subj.n = 2; subj.members.push(scM);
        return subj;
      }
    }
    const nb = neighbours(c, range);
    if (nb.length) {
      const o = nb[0].o, w = 0.38;
      subj.x += (o.x - c.x) * w; subj.y += (o.y - c.y) * w; subj.z += (o.z - c.z) * w;
      subj.width = 13 + Math.hypot(o.x - c.x, o.z - c.z) * 1.05; subj.n = 2; subj.members.push(o);
      if (nb.length > 1 && Math.abs(nb[1].d) < range * 0.7 && Math.sign(nb[1].d) !== Math.sign(nb[0].d)) { subj.width += Math.abs(nb[1].d) * 0.5; subj.members.push(nb[1].o); }
    }
    return subj;
  }
  // vertical field of view that holds every car of the subject, as seen from the camera looking at `aim`:
  // a car alone fills about `fill` of the picture width; a fight is framed by the angle between the cars
  function frameFov(S, fill) {
    const cx = camera.position.x, cz = camera.position.z, a0 = Math.atan2(aim.x - cx, aim.z - cz);
    let half = 0, dmin = 1e9;
    for (const m of S.members) {
      const dx = m.x - cx, dz = m.z - cz, dist = Math.max(4, Math.hypot(dx, dz));
      const ang = Math.abs(wrapPi(Math.atan2(dx, dz) - a0)) + Math.atan(3.3 / dist);
      if (ang > half) half = ang; if (dist < dmin) dmin = dist;
    }
    // what the lens sees of the car the shot is about: its full length side on, not much more than its width head on
    const f0 = S.members[0], d0 = Math.max(4, Math.hypot(f0.x - cx, f0.z - cz));
    const rel = f0.h != null ? wrapPi(Math.atan2(f0.x - cx, f0.z - cz) - f0.h) : Math.PI / 2;
    const seen = Math.max(3.1, 5.7 * Math.abs(Math.sin(rel)) + 2 * Math.abs(Math.cos(rel)));
    const single = Math.atan(seen / fill / 2 / (S.n > 1 ? dmin : d0));
    half = Math.max(half * 1.22, single);
    // never so wide that the car the shot is about turns into a dot: its marks have to stay readable
    half = Math.min(half, Math.atan(seen / (aspect() < 1 ? 0.4 : 0.24) / 2 / d0));
    // but the car itself always stays in the picture
    half = Math.max(half, Math.abs(wrapPi(Math.atan2(f0.x - cx, f0.z - cz) - a0)) + Math.atan(3.4 / d0));
    let v = 2 * Math.atan(Math.tan(Math.min(half, 1.2)) / Math.max(0.6, aspect()));
    // a car passing right under a raised camera sits well below the point the lens aims at: keep it whole in the picture
    const cy = camera.position.y, pa = Math.atan2(aim.y - cy, Math.hypot(aim.x - cx, aim.z - cz)), pf = Math.atan2((f0.y || 0) + 0.5 - cy, d0);
    v = Math.max(v, 2 * (Math.abs(pa - pf) + Math.atan(1.5 / Math.hypot(d0, (f0.y || 0) + 0.5 - cy))) * 1.08);
    return v / DEG;
  }

  // ------------------------------------------------------------ shots
  // every shot: { type, label, onboard, hold (s, minimum), max (s), begin(c), update(dt, c) -> false when it wants a cut }
  // can this trackside camera see the car right now (crests, walls and buildings get in the way on street circuits)
  const P2 = {};
  const LA = {};
  function buildingBlocksRay(ox, oy, oz, tx, ty, tz, padStart = 0.05, padEnd = 1.4) {
    const sw = ensureSolidWorld();
    if (!sw || !sw.primsCount) return false;
    const dx = tx - ox, dy = ty - oy, dz = tz - oz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= padStart + padEnd + 0.15) return false;
    const inv = 1 / dist;
    return sw.rayHit(ox, oy, oz, dx * inv, dy * inv, dz * inv, padStart, dist - padEnd);
  }
  function buildingTooClose(px, py, pz, margin = 1.2) {
    const sw = ensureSolidWorld();
    if (!sw || !sw.primsCount) return false;
    return sw.minDist(px, py, pz, margin + 0.6) < margin;
  }
  // lead (m): judge the place the car reaches that far on, so the cut comes before the wall, the fence or the post does
  function camSees(cam, c, lead = 0, both = false) {
    if (cam.dead) return false;
    const sw = ensureSolidWorld();
    if (sw && sw.primsCount) {
      if (buildingBlocksRay(cam.x, cam.y, cam.z, c.x, (c.y || 0) + 0.7, c.z, 0.05, 1.4)) return false;
      if (lead > 2) {
        const lp = path.at(path.wrap(c.s + lead), LA);
        if (buildingBlocksRay(cam.x, cam.y, cam.z, lp.x, lp.y + 0.7, lp.z, 0.05, 1.4)) return false;
      }
    }
    if (cam.mask) {       // measured against the real scenery (see survey below)
      const m = cam.mask, j = Math.round(path.wrap(c.s + lead - cam.s0) / cam.mStep);
      if (j < m.length && !m[j]) return false;
      if (both && lead) { const j0 = Math.round(path.wrap(c.s - cam.s0) / cam.mStep); if (j0 < m.length && !m[j0]) return false; }
    }
    if (cam.s == null || !trackCams.sees) return true;
    if (Math.hypot(c.x - cam.x, c.z - cam.z) < 45) return true;
    path.project(c.x, c.z, c.s, P2);
    if (Math.abs(P2.d) > 30) return true;
    return trackCams.sees(cam.x, cam.y, cam.z, cam.s, c.s);
  }
  function trackShot(cam) {
    let chk = 0, blind = 0, init = false;
    const offS = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    const zoomS = { x: 30, v: 0 };
    let lockFov = 24, camMinFov = 13, fastLocked = false, lastZoomDir = 0, sinceZoomMoveT = 10;
    const MAX_ZOOM_RATE = 4.5;      // wall-clock deg/s cap (< 6 deg/s at any sim speed)
    const MIN_ZOOM_REV_GAP = 0.75;  // wall-clock seconds between zoom direction reversals (> 0.5 s)
    const battleW = new Map();
    let scW = 0;
    return {
      type: 'tv', label: 'Trackside ' + (cam.id + 1), cam, onboard: false, min: 2.2, max: 60,
      begin(c) {
        init = false; chk = 0; blind = 0; scW = 0;
        this.buildingBlocked = false;
        fastLocked = false; lastZoomDir = 0; sinceZoomMoveT = 10;
        // Close-pass min-FOV guard: tight street cameras (e.g. Las Vegas <14 m pass-by) never start zoomed
        // tighter than the pass-by framing needs, preventing clipped cars while keeping zoom rate <= 4.5 deg/s.
        let minPassDist = 999;
        const baseS = cam.s != null ? cam.s : c.s;
        for (let k = -2; k <= 2; k++) {
          const qp = path.at(path.wrap(baseS + k * 12), B);
          const d = Math.hypot(cam.x - qp.x, cam.y - (qp.y + 0.55), cam.z - qp.z);
          if (d < minPassDist) minPassDist = d;
        }
        if (minPassDist < 16) {
          const passFov = clamp(2 * Math.atan(3.2 / Math.max(minPassDist, 5.5)) / DEG, 13, 36);
          camMinFov = Math.max(13, Math.min(28, passFov * 0.80));
        } else {
          camMinFov = 13;
        }
        battleW.clear();
        this.update(0, c);
      },
      update(dt, c) {
        const range = clamp(0.45 * (c.v || 0), 16, 36) * (aspect() < 1 ? 0.58 : 1);
        const rIn = range * 0.45, rOut = range;
        const wFade = dt <= 0 ? 1 : 1 - Math.exp(-dt / 1.15);
        // Smooth, membership-stable battle weights (zero hard neighbor cutoffs).
        // At 2x/4x+, the wider constant lens already frames nearby cars, so reduce/zero rival aim shift
        // to eliminate close pass-by jitter at 300+ m/s apparent speed.
        const battleScale = speedF >= 3.0 ? 0 : speedF >= 1.75 ? 0.25 : 1.0;
        let wSum = 3.2;
        let wx = c.x * wSum, wy = (c.y + 0.55) * wSum, wz = c.z * wSum;
        for (let i = 0; i < cars.length; i++) {
          const o = cars[i];
          if (o === c) continue;
          let targetW = 0;
          if (battleScale > 0 && running(o) && !o.inPit) {
            const dAbs = Math.abs(path.delta(c.s, o.s));
            if (dAbs < rOut) targetW = 0.85 * battleScale * (1 - smooth((dAbs - rIn) / Math.max(1, rOut - rIn)));
          }
          const prevW = battleW.get(o.id) || 0;
          const nw = dt <= 0 ? targetW : prevW + (targetW - prevW) * wFade;
          if (nw > 0.002) {
            battleW.set(o.id, nw);
            wSum += nw;
            wx += o.x * nw; wy += (o.y + 0.55) * nw; wz += o.z * nw;
          } else if (prevW > 0) {
            battleW.delete(o.id);
          }
        }
        let scTargetW = 0;
        if (scPos) {
          const dSc = Math.hypot(scPos.x - c.x, scPos.z - c.z);
          if (dSc < 78) scTargetW = 1.6 * (1 - smooth((dSc - 28) / 50));
        }
        scW = dt <= 0 ? scTargetW : scW + (scTargetW - scW) * wFade;
        if (scW > 0.002 && scPos) {
          wSum += scW;
          wx += scPos.x * scW; wy += (scPos.y + 0.6) * scW; wz += scPos.z * scW;
        }
        const px = wx / wSum, py = wy / wSum, pz = wz / wSum;
        // Weighted RMS spread around aim centroid for smooth deliberate zoom
        let varSum = 0;
        for (const [id, w] of battleW) {
          const o = byId.get(id);
          if (!o) continue;
          const dx = o.x - px, dz = o.z - pz;
          varSum += w * (dx * dx + dz * dz);
        }
        if (scW > 0.002 && scPos) {
          const dx = scPos.x - px, dz = scPos.z - pz;
          varSum += scW * (dx * dx + dz * dz);
        }
        const spread = Math.sqrt(varSum / Math.max(1, wSum));
        // Focus car is already C1-smooth at render time; smooth only the rival/SC framing offset
        // via a slow critically damped spring, and fade rival offset smoothly on close pass-bys.
        const ox = px - c.x, oy = py - (c.y + 0.55), oz = pz - c.z;
        const firstStep = !init || dt <= 0;
        if (firstStep) {
          spring3Set(offS, ox, oy, oz);
          init = true;
          const midS = (cam.s0 != null && cam.len != null) ? path.wrap(cam.s0 + cam.len * 0.5) : c.s;
          const mp = path.at(midS, B);
          const midDist = clamp(Math.hypot(cam.x - mp.x, cam.y - (mp.y + 0.55), cam.z - mp.z), 28, 85);
          const baseWFast = (24 + spread * 1.6) * (aspect() < 1 ? 0.72 : 1);
          lockFov = clamp(fovFor(baseWFast, midDist), Math.max(22, camMinFov), 32);
          fastLocked = speedF >= 1.75;
        } else {
          spring3Step(offS, ox, oy, oz, 2.0, dt);
        }
        const carDist = Math.hypot(c.x - cam.x, c.y + 0.55 - cam.y, c.z - cam.z);
        const nearFade = speedF >= 3.0 && scW <= 0.002
          ? 0
          : smooth((carDist - (speedF >= 1.75 ? 28 : 22)) / (speedF >= 1.75 ? 60 : 40));
        aim.set(
          c.x + offS.x * nearFade,
          c.y + 0.55 + offS.y * nearFade,
          c.z + offS.z * nearFade,
        );
        camera.position.set(cam.x, cam.y, cam.z);
        const dist = camera.position.distanceTo(aim);
        // At 2x/4x+ hold a slightly wider constant lens per shot (0 deg/s zoom rate);
        // at 1x allow slow deliberate broadcast zoom strictly capped in wall-clock time (<= 4.5 deg/s)
        // with a >= 0.75 s reversal cooldown so FOV never whips or pumps.
        let want;
        if (speedF >= 1.75) {
          if (!fastLocked) {
            lockFov = clamp(zoomS.x || lockFov, Math.max(20, camMinFov), 32);
            fastLocked = true;
          }
          want = lockFov;
        } else {
          fastLocked = false;
          const baseW = (13.5 + spread * 2.15) * (aspect() < 1 ? 0.72 : 1);
          const closeGuard = 2 * Math.atan(3.2 / Math.max(dist, 5)) / DEG;
          want = clamp(Math.max(fovFor(baseW, dist), closeGuard), camMinFov, 44);
        }
        let curZoom;
        if (firstStep || !zoomS.x) {
          curZoom = springSet(zoomS, want);
          lastZoomDir = 0;
          sinceZoomMoveT = 10;
        } else {
          const prevZoom = zoomS.x;
          const inDeadband = Math.abs(want - prevZoom) < 0.35;
          const effWant = inDeadband ? prevZoom : want;
          if (inDeadband && Math.abs(zoomS.v) < 0.04) {
            zoomS.v = 0;
            zoomS.x = prevZoom;
            curZoom = prevZoom;
            sinceZoomMoveT += dt;
          } else {
            springStep(zoomS, effWant, 1.1, dt);
            let dfov = zoomS.x - prevZoom;
            const maxStep = MAX_ZOOM_RATE * dt;
            if (dfov > maxStep) dfov = maxStep;
            else if (dfov < -maxStep) dfov = -maxStep;
            // Enforce >= 0.75 s wall-clock cooldown before reversing zoom direction
            if (lastZoomDir !== 0 && dfov * lastZoomDir < 0 && sinceZoomMoveT < MIN_ZOOM_REV_GAP) {
              dfov = 0;
              zoomS.v = 0;
            }
            if (Math.abs(dfov) <= 1e-6) {
              dfov = 0;
              zoomS.x = prevZoom;
              curZoom = prevZoom;
              sinceZoomMoveT += dt;
            } else {
              curZoom = prevZoom + dfov;
              zoomS.x = curZoom;
              zoomS.v = clamp(zoomS.v, -MAX_ZOOM_RATE, MAX_ZOOM_RATE);
              lastZoomDir = dfov > 0 ? 1 : -1;
              sinceZoomMoveT = 0;
            }
          }
        }
        camera.up.set(0, 1, 0); camera.lookAt(aim);
        setLens(curZoom, 0.6);
        // Never air a frame whose sightline to the focus car crosses a place or backdrop building
        if (buildingWorld && buildingWorld.primsCount && buildingBlocksRay(cam.x, cam.y, cam.z, c.x, (c.y || 0) + 0.7, c.z, 0.05, 1.4)) {
          this.buildingBlocked = true;
          return false;
        }
        // lost behind a crest or a corner for more than a moment: hand over to another picture
        chk += dt;
        if (chk > 0.3) { chk = 0; blind = camSees(cam, c, (c.v || 0) * 0.5) ? 0 : blind + 1; if (blind >= 2) return false; }
        // off the end of this camera's stretch: cut, unless the next camera cannot see the car yet and this one still can
        const o = path.wrap(c.s - cam.s0);
        if (o <= cam.len + 6 || o > L - 460) return true;
        if (o > cam.len + 170 || blind) return false;
        const nx = camFor(c.s);
        return nx !== cam && !camSees(nx, c);
      },
    };
  }
  const ckEye = new THREE.Object3D(); ckEye.rotation.order = 'YXZ';
  const ckMat = new THREE.Matrix4();
  function onboardShot(kind = 'cockpit') {
    const label = kind === 'cockpit' ? 'Onboard' : kind === 'tcam' ? 'T-cam' : 'Nose camera';
    function applyPose(c) {
      const parent = c && c.car && (c.car.chassis || c.car.group);
      if (!parent) return false;
      c.car.group.updateMatrixWorld(true);
      if (kind === 'cockpit') {
        // Rigid cockpit mount, constant natural vertical FOV (<= 54 deg), zero gaze pan, speed FOV pump, or shake
        ckEye.position.set(0, 0.75, 0.24);
        ckEye.rotation.set(-0.06, Math.PI, 0);
        ckEye.updateMatrix();
        ckMat.multiplyMatrices(parent.matrixWorld, ckEye.matrix);
        ckMat.decompose(pos, tQ, tS);
        camera.position.copy(pos); camera.quaternion.copy(tQ);
        setLens(aspect() < 1 ? 54 : 52, 0.5);
        return true;
      }
      if (kind === 'tcam') {
        // Real F1 broadcast T-cam pod: <= 54 deg vertical FOV, zero fisheye stretch, frames helmet top, halo, tyres & nose
        ckEye.position.set(0, 1.18, -0.42);
        ckEye.rotation.set(-0.24, Math.PI, 0);
        ckEye.updateMatrix();
        ckMat.multiplyMatrices(parent.matrixWorld, ckEye.matrix);
        ckMat.decompose(pos, tQ, tS);
        camera.position.copy(pos); camera.quaternion.copy(tQ);
        setLens(aspect() < 1 ? 52 : 50, 0.25);
        return true;
      }
      // Nose camera fallback: <= 54 deg constant vertical FOV
      ckEye.position.set(0, 0.56, 1.95);
      ckEye.rotation.set(-0.04, Math.PI, 0);
      ckEye.updateMatrix();
      ckMat.multiplyMatrices(parent.matrixWorld, ckEye.matrix);
      ckMat.decompose(pos, tQ, tS);
      camera.position.copy(pos); camera.quaternion.copy(tQ);
      setLens(aspect() < 1 ? 54 : 52, 0.25);
      return true;
    }
    return {
      type: 'onboard', label, onboard: true, min: 4, max: 14, kind,
      syncPose(c) { if (!canOnboard) return false; return applyPose(c); },
      begin(c) {
        this.update(0, c);
      },
      update(dt, c) {
        if (!canOnboard) return false;
        return applyPose(c);
      },
    };
  }
  function chaseShot() {
    const camHS = { x: 0, v: 0 };
    const aimHS = { x: 0, v: 0 };
    const slopeS = { x: 0, v: 0 };
    const liftS = { x: 0, v: 0 };
    return {
      type: 'chase', label: 'Chase', onboard: false, min: 4, max: 16,
      begin(c) {
        springSet(camHS, c.h);
        springSet(aimHS, c.h);
        springSet(slopeS, c.slope || 0);
        springSet(liftS, 0);
        this.update(0, c);
      },
      update(dt, c) {
        const speedMul = clamp(Math.sqrt(Math.max(1, speedF)), 1, 2.0);
        const camH = dt <= 0 ? springSet(camHS, c.h) : springAngleStep(camHS, c.h, 8.0 * speedMul, dt);
        const aimH = dt <= 0 ? springSet(aimHS, c.h) : springAngleStep(aimHS, c.h, 12.0 * speedMul, dt);
        const slope = dt <= 0 ? springSet(slopeS, c.slope || 0) : springStep(slopeS, c.slope || 0, 5.5, dt);
        const a = aspect();
        // Constant chase vertical FOV during racing (zero speed-linked pump; 50-55 deg normal lens, no wide-angle stretch).
        // When a compact HUD safe area or narrow portrait viewport cannot hold the car + corner-yaw envelope at 7.0 m,
        // pull dist back smoothly so full-screen desktop stays untouched (7.0 m, 2.1 m, 52 deg, zero lens shift).
        const baseFov = a < 1 ? 54 : 52;
        const baseT = Math.tan(baseFov * DEG / 2);
        const M = 0.92;
        const needW = 2.6 + 3.05 / Math.max(0.15, 2 * stage.w * a * baseT * M);
        const needH = 2.6 + 1.95 / Math.max(0.15, 2 * stage.h * baseT * M);
        const dist = clamp(Math.max(7.0, needW, needH), 7.0, 13.5);
        const hgt = 2.1 * Math.pow(dist / 7.0, 0.55);
        const lead = 4.0;
        const fx = Math.sin(camH), fz = Math.cos(camH);
        const rawX = c.x - fx * dist, rawY = c.y + hgt - slope * dist, rawZ = c.z - fz * dist;
        const g = path.at(path.project(rawX, rawZ, c.s, B).s, A).y;
        const needLift = Math.max(0, g + 1.0 - rawY);
        const lift = dt <= 0 ? springSet(liftS, needLift) : springStep(liftS, needLift, 10.0, dt);
        pos.set(rawX, rawY + lift, rawZ);
        camera.position.copy(pos);
        aim.set(c.x + Math.sin(aimH) * lead, c.y + 0.6 + slope * lead, c.z + Math.cos(aimH) * lead);
        camera.up.set(0, 1, 0); camera.lookAt(aim);
        // Keep the whole car (plus road ahead) inside the free rectangle via lens shift; on desktop full-screen the car
        // sits comfortably inside the margin so fx = fy = 0 and FOV stays strictly at baseFov.
        boxStart(); boxCar(c, 0.15); boxTan(0, 0.06);
        setLens(baseFov, 0.3, { fitBox: true, maxT: 0.88 });
        return true;
      },
    };
  }
  // Analytic building + tree canopy scoring shared by heli pre-air gate and live avoidance
  const MAX_HELI_ELEV = 83 * DEG;
  const HELI_LA = {};
  function scoreHeliVantage(testAz, testElev, range, ax, ay, azPos, carS = null, carX = ax, carY = ay - 0.55, carZ = azPos) {
    const ce = Math.cos(testElev), se = Math.sin(testElev);
    const ox = Math.sin(testAz) * ce * range;
    const oy = se * range;
    const oz = Math.cos(testAz) * ce * range;
    const px = ax + ox, py = ay + oy, pz = azPos + oz;
    let pen = 0;
    if (buildingWorld && buildingWorld.primsCount) {
      if (buildingBlocksRay(px, py, pz, carX, carY + 0.7, carZ, 0.05, 1.4)
          || buildingTooClose(px, py, pz, 1.4)) {
        pen += 1000;
      }
      if (carS != null) {
        const la1 = path.at(path.wrap(carS + 22), HELI_LA);
        if (buildingBlocksRay(la1.x + ox, la1.y + 0.55 + oy, la1.z + oz, la1.x, la1.y + 0.7, la1.z, 0.05, 1.4)) pen += 160;
        const la2 = path.at(path.wrap(carS + 52), HELI_LA);
        if (buildingBlocksRay(la2.x + ox, la2.y + 0.55 + oy, la2.z + oz, la2.x, la2.y + 0.7, la2.z, 0.05, 1.4)) pen += 120;
      }
    }
    if (treeGrid && treeGrid.count) {
      pen += heliRayCanopyScore(px, py, pz, ax, ay + 0.9, azPos, treeGrid);
    }
    return pen;
  }
  function findClearHeliStart(c, wide = false, baseAz = null) {
    const city = !!path.walls;
    const baseElev = (city ? 64 : 60) * DEG;
    const initRange = (city ? 82 : 88) * (wide ? (speedF > 6 ? 1.32 : 1.14) : 1.0);
    const az0 = baseAz != null ? baseAz : ((c.h || 0) + Math.PI + (rand() < 0.5 ? 0.68 : -0.68));
    if ((!buildingWorld || !buildingWorld.primsCount) && (!treeGrid || !treeGrid.count)) {
      return { az: az0, elevBias: 0, driftSign: rand() < 0.5 ? 1 : -1 };
    }
    const ax = c.x, ay = (c.y || 0) + 0.55, azPos = c.z;
    const azSteps = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.2, -2.2, 2.75, -2.75, Math.PI];
    const elevCands = [0, 8 * DEG, 14 * DEG, 19 * DEG];
    let bestCost = Infinity, bestAz = az0, bestEb = 0, bestPen = Infinity;
    for (let ai = 0; ai < azSteps.length; ai++) {
      const candAz = az0 + azSteps[ai];
      for (let ei = 0; ei < elevCands.length; ei++) {
        const eb = elevCands[ei];
        const e = Math.min(MAX_HELI_ELEV, baseElev + eb);
        const pen = scoreHeliVantage(candAz, e, initRange, ax, ay, azPos, c.s, c.x, c.y || 0, c.z);
        const cost = pen * 12 + Math.abs(azSteps[ai]) * 0.45 + eb * 0.35;
        if (cost < bestCost) {
          bestCost = cost; bestAz = candAz; bestEb = eb; bestPen = pen;
        }
        if (pen === 0) break;
      }
      if (bestPen === 0) break;
    }
    if (bestPen >= 1000) return null; // boxed in by buildings on all azimuths/elevations -> caller fails over to chase
    const eBest = Math.min(MAX_HELI_ELEV, baseElev + bestEb);
    const penPlus = scoreHeliVantage(bestAz + 0.35, eBest, initRange, ax, ay, azPos, c.s, c.x, c.y || 0, c.z);
    const penMinus = scoreHeliVantage(bestAz - 0.35, eBest, initRange, ax, ay, azPos, c.s, c.x, c.y || 0, c.z);
    const driftSign = penPlus < penMinus ? 1 : (penMinus < penPlus ? -1 : (rand() < 0.5 ? 1 : -1));
    return { az: bestAz, elevBias: bestEb, driftSign };
  }
  function heliShot(wide = false, preStart = null) {
    let az = 0, drift = 0, driftSign = 1, t = 0, init = false;
    let azBiasT = 0, elevBiasT = 0, holdT = 0, blockedT = 0, clearT = 0;
    const offS = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    const rangeS = { x: 88, v: 0 };
    const fovS = { x: 28, v: 0 };
    const azBiasS = { x: 0, v: 0 };
    const elevBiasS = { x: 0, v: 0 };
    const packW = new Map();
    let scW = 0;
    const city = !!path.walls;
    const MIN_HOLD = 4.5;
    const BLOCK_DWELL = 0.45;
    function scoreHeliOffset(testAz, testElev, range, ax, ay, azPos, carS = null, carX = ax, carY = ay - 0.55, carZ = azPos) {
      if ((!treeGrid || !treeGrid.count) && (!buildingWorld || !buildingWorld.primsCount)) return 0;
      return scoreHeliVantage(testAz, testElev, range, ax, ay, azPos, carS, carX, carY, carZ);
    }
    // Elevation-first, monotonic-azimuth-only building & canopy search (zero yaw reversals ever)
    function pickClearStep(curAz, baseElev, curElevBias, range, ax, ay, azPos, allowBothDirs, carS = null, carX = ax, carY = ay - 0.55, carZ = azPos) {
      if ((!treeGrid || !treeGrid.count) && (!buildingWorld || !buildingWorld.primsCount)) {
        return { dAz: 0, elevBias: curElevBias, pen: 0 };
      }
      const curElev = Math.min(MAX_HELI_ELEV, baseElev + curElevBias);
      const curPen = scoreHeliOffset(curAz, curElev, range, ax, ay, azPos, carS, carX, carY, carZ);
      if (curPen === 0) return { dAz: 0, elevBias: curElevBias, pen: 0 };
      let bestCost = Infinity, bestDa = 0, bestEb = curElevBias, bestPen = curPen;
      const elevCands = [0, 8 * DEG, 14 * DEG, 19 * DEG];
      const azSteps = allowBothDirs
        ? [0, 0.55, -0.55, 1.1, -1.1, 1.75, -1.75, 2.35, -2.35, Math.PI]
        : [0, driftSign * 0.55, driftSign * 1.1, driftSign * 1.75, driftSign * 2.4, driftSign * Math.PI];
      // Prefer elevation raises at dAz = 0 first (zero yaw impact), then forward-only azimuth steps
      for (let ai = 0; ai < azSteps.length; ai++) {
        const da = azSteps[ai];
        for (let ei = 0; ei < elevCands.length; ei++) {
          const eb = elevCands[ei];
          const e = Math.min(MAX_HELI_ELEV, baseElev + eb);
          const pen = scoreHeliOffset(curAz + da, e, range, ax, ay, azPos, carS, carX, carY, carZ);
          const cost = pen * 12 + Math.abs(da) * 0.55 + Math.abs(eb - curElevBias) * 0.35 + eb * 0.25;
          if (cost < bestCost) {
            bestCost = cost; bestDa = da; bestEb = eb; bestPen = pen;
          }
          if (pen === 0 && ai === 0) return { dAz: 0, elevBias: eb, pen: 0 };
        }
        if (bestPen === 0) break;
      }
      return { dAz: bestDa, elevBias: bestEb, pen: bestPen };
    }
    return {
      type: 'heli', label: 'Helicopter', onboard: false, min: 5, max: wide ? 1e9 : 13, wide,
      begin(c) {
        this.buildingBlocked = false;
        const start = preStart || findClearHeliStart(c, wide);
        if (start) {
          az = start.az;
          driftSign = start.driftSign;
          elevBiasT = start.elevBias;
        } else {
          driftSign = rand() < 0.5 ? 1 : -1;
          az = (c.h || 0) + Math.PI + (rand() < 0.5 ? 0.68 : -0.68);
          elevBiasT = 0;
        }
        drift = driftSign * 0.032;
        azBiasT = 0;
        springSet(azBiasS, 0); springSet(elevBiasS, elevBiasT);
        holdT = MIN_HOLD; blockedT = 0; clearT = 0;
        t = 0; init = false; scW = 0;
        packW.clear();
        this.update(0, c);
      },
      update(dt, c) {
        t += dt;
        az += drift * dt;
        holdT = Math.max(0, holdT - dt);
        // Smooth, membership-stable pack centroid & RMS spread (weights fade in/out over ~1.6 s; zero hard top-5 cut)
        const outerR = wide ? 105 : 58;
        const innerR = outerR * 0.42;
        const wFade = dt <= 0 ? 1 : 1 - Math.exp(-dt / 1.6);
        const wFocus = wide ? 3.0 : 4.0;
        let wSum = wFocus;
        let wx = c.x * wFocus, wy = (c.y + 0.55) * wFocus, wz = c.z * wFocus;
        for (let i = 0; i < cars.length; i++) {
          const o = cars[i];
          if (o === c) continue;
          let targetW = 0;
          if (running(o) && !o.inPit) {
            const dAbs = Math.abs(path.delta(c.s, o.s));
            if (dAbs < outerR) targetW = 0.55 * (1 - smooth((dAbs - innerR) / Math.max(1, outerR - innerR)));
          }
          const prevW = packW.get(o.id) || 0;
          const nw = dt <= 0 ? targetW : prevW + (targetW - prevW) * wFade;
          if (nw > 0.002) {
            packW.set(o.id, nw);
            wSum += nw;
            wx += o.x * nw; wy += (o.y + 0.55) * nw; wz += o.z * nw;
          } else if (prevW > 0) {
            packW.delete(o.id);
          }
        }
        let scTargetW = 0;
        if (scPos) {
          const dSc = Math.hypot(scPos.x - c.x, scPos.z - c.z);
          if (dSc < 155) scTargetW = 1.85 * (1 - smooth((dSc - 55) / 100));
        }
        scW = dt <= 0 ? scTargetW : scW + (scTargetW - scW) * wFade;
        if (scW > 0.002 && scPos) {
          wSum += scW;
          wx += scPos.x * scW; wy += (scPos.y + 0.65) * scW; wz += scPos.z * scW;
        }
        const px = wx / wSum, py = wy / wSum, pz = wz / wSum;
        let varSum = 0;
        {
          const dx = c.x - px, dz = c.z - pz;
          varSum += wFocus * (dx * dx + dz * dz);
        }
        for (const [id, w] of packW) {
          const o = byId.get(id);
          if (!o) continue;
          const dx = o.x - px, dz = o.z - pz;
          varSum += w * (dx * dx + dz * dz);
        }
        if (scW > 0.002 && scPos) {
          const dx = scPos.x - px, dz = scPos.z - pz;
          varSum += scW * (dx * dx + dz * dz);
        }
        const rmsSpan = Math.sqrt(varSum / Math.max(1, wSum));
        const span = 18 + rmsSpan * 2.85;
        // Focus car is already C1-smooth at render time; smooth only the pack/SC framing offset
        // via a slow critically damped spring so corners & 2x/4x speeds have zero chord error.
        const ox = px - c.x, oy = py - (c.y + 0.55), oz = pz - c.z;
        if (!init || dt <= 0) {
          spring3Set(offS, ox, oy, oz);
          init = true;
        } else {
          spring3Step(offS, ox, oy, oz, 1.6, dt);
        }
        const aimX = c.x + offS.x, aimY = c.y + 0.55 + offS.y, aimZ = c.z + offS.z;
        const scBlend = clamp(scW / 1.85, 0, 1);
        const far = wide ? (speedF > 6 ? 1.32 : 1.14 + 0.12 * scBlend) : (1.0 + 0.14 * scBlend);
        const targetRange = (city ? 82 : 88) * far;
        const range = dt <= 0 ? springSet(rangeS, targetRange) : springStep(rangeS, targetRange, 1.5, dt);
        const baseElev = (city ? 64 : 60) * DEG;
        // Building & canopy avoidance: elevation-first + monotonic-azimuth smooth blend (zero yaw flips)
        const hasBld = !!(buildingWorld && buildingWorld.primsCount);
        const hasTree = !!(treeGrid && treeGrid.count);
        if ((hasBld || hasTree) && dt > 0) {
          const testAz = az + azBiasS.x;
          const testElev = Math.min(MAX_HELI_ELEV, baseElev + elevBiasS.x);
          const curPen = scoreHeliOffset(testAz, testElev, range, aimX, aimY, aimZ, c.s, c.x, c.y || 0, c.z);
          const bldAhead = hasBld && curPen >= 100;
          const emergency = curPen >= 8; // building lookahead/hit or camera entering a tree crown
          if (curPen > 0.35) {
            blockedT += dt;
            clearT = 0;
          } else {
            blockedT = Math.max(0, blockedT - dt * 2.0);
            clearT += dt;
          }
          if ((blockedT >= BLOCK_DWELL && holdT <= 0) || emergency) {
            const cand = pickClearStep(testAz, baseElev, elevBiasT, range, aimX, aimY, aimZ, false, c.s, c.x, c.y || 0, c.z);
            if (cand.pen < curPen - 0.35 || (cand.pen === 0 && curPen > 0.35)) {
              // Monotonic azimuth step in driftSign only (never steps backward -> 0 yaw reversals)
              if (cand.dAz * driftSign > 0.01) azBiasT = azBiasS.x + cand.dAz;
              elevBiasT = cand.elevBias;
              holdT = bldAhead ? Math.min(holdT, 0.8) : MIN_HOLD;
              blockedT = 0;
              clearT = 0;
            }
          } else if (elevBiasT > 0.01 && holdT <= 0 && clearT >= 1.5) {
            // Gently relax elevation back to nominal once the sky is cleanly open (0 yaw impact)
            if (scoreHeliOffset(testAz, baseElev, range, aimX, aimY, aimZ, c.s, c.x, c.y || 0, c.z) < 0.05) {
              elevBiasT = 0;
              holdT = MIN_HOLD * 0.5;
              clearT = 0;
            }
          }
        }
        if (dt > 0) {
          springStep(azBiasS, azBiasT, 1.35, dt);
          // Enforce monotonic yaw rate matching driftSign (mathematically prevents any yaw reversal)
          if (azBiasS.v * driftSign < 0) azBiasS.v = 0;
          springStep(elevBiasS, elevBiasT, 1.65, dt);
        }
        const curAz = az + azBiasS.x;
        const curElev = clamp(baseElev + elevBiasS.x, 42 * DEG, MAX_HELI_ELEV);
        const camX = aimX + Math.sin(curAz) * Math.cos(curElev) * range;
        const camY = aimY + Math.sin(curElev) * range;
        const camZ = aimZ + Math.cos(curAz) * Math.cos(curElev) * range;
        camera.position.set(camX, camY, camZ);
        aim.set(aimX, aimY, aimZ);
        camera.up.set(0, 1, 0); camera.lookAt(aim);
        const minW = wide ? (44 + 20 * scBlend) : (28 + 12 * scBlend);
        const maxW = wide ? (88 + 38 * scBlend) : (56 + 22 * scBlend);
        const rawW = clamp(span * 1.32, minW, maxW);
        const width = rawW * (aspect() < 1 ? 0.72 : 1);
        const wantFov = clamp(fovFor(width, range), 18, 42);
        const curFov = dt <= 0 ? springSet(fovS, wantFov) : springStep(fovS, wantFov, 1.35, dt);
        fov = curFov;
        setLens(curFov, 1.5);
        // Never air a helicopter frame whose line of sight to the focus car is blocked by a building
        if (hasBld && (buildingBlocksRay(camX, camY, camZ, c.x, (c.y || 0) + 0.7, c.z, 0.05, 1.4)
            || buildingTooClose(camX, camY, camZ, 1.2))) {
          this.buildingBlocked = true;
          return false;
        }
        return !inTunnel(c.s) || wide;
      },
    };
  }

  // Trackside incident broadcast shot: frames the going-off or stopped damaged car, scattered debris, smoke plume,
  // and trackside yellow LED marshal panel cleanly without tree occlusion.
  function incidentShot(car0) {
    let camPos = null, shotFov = 28;
    const aimS = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    function pickIncidentCam(c) {
      const slideLead = Math.min(24, Math.max(0, (c.v || 0) * 0.55));
      const s = (c.s || 0) + slideLead;
      const a = path.at(path.wrap(s), A);
      const sideCar = (c.d || 0) >= 0 ? 1 : -1;
      const hw = a.halfW || 6.5;
      const lookTgt = [{ x: c.x, y: c.y + 0.65, z: c.z }];
      // Prefer a 3/4 trackside vantage across/ahead of the incident so damaged nose/wheel, debris, smoke, and yellow LED post are all framed
      const cands = [
        { sOff: 12,  d: -sideCar * (hw * 0.45), h: 2.9 },
        { sOff: -13, d: -sideCar * (hw * 0.45), h: 3.1 },
        { sOff: 14,  d:  sideCar * Math.max(0, Math.abs(c.d || 0) - 5.5), h: 3.4 },
        { sOff: -15, d:  0, h: 3.6 },
        { sOff: 15,  d:  0, h: 3.8 },
        { sOff: 8,   d: -sideCar * (hw - 0.8), h: 4.5 },
      ];
      let best = null, bestScore = -1e9;
      for (let i = 0; i < cands.length; i++) {
        const cd = cands[i];
        const q = path.at(path.wrap(s + cd.sOff), B);
        const p = { x: q.x + q.nx * cd.d, y: q.y + cd.h, z: q.z + q.nz * cd.d };
        const dist = Math.hypot(p.x - c.x, p.z - c.z);
        if (dist < 7 || dist > 46) continue;
        const tc = evaluateCamTreeClearance(p, lookTgt, treeGrid);
        const sc = (tc.clear ? 100 : -40 * (tc.nearHits + tc.frustumHits) - 12 * tc.rayHits) + Math.min(tc.minClearance, 16) - Math.abs(dist - 15.5) * 0.5;
        if (sc > bestScore) { bestScore = sc; best = p; }
      }
      if (!best) {
        const q = path.at(path.wrap(s + 13), B);
        best = { x: q.x, y: q.y + 3.6, z: q.z };
      }
      return best;
    }
    return {
      type: 'incident', label: 'Incident', onboard: false, incident: true, min: 2.5, max: 6.0,
      begin(c) {
        const tgt = c || car0;
        camPos = pickIncidentCam(tgt);
        const fx = Math.sin(tgt.h || 0), fz = Math.cos(tgt.h || 0);
        const tx = tgt.x + fx * 0.85, ty = tgt.y + 0.92, tz = tgt.z + fz * 0.85;
        spring3Set(aimS, tx, ty, tz);
        const dist = Math.hypot(camPos.x - tx, camPos.y - ty, camPos.z - tz);
        // Constant vertical FOV within the incident shot (zero event/push-in FOV pump)
        shotFov = clamp(fovFor(11.8 * (aspect() < 1 ? 0.75 : 1), dist), 18, 42);
        this.update(0, tgt);
      },
      update(dt, c) {
        if (!c || c.hidden) return false;
        if (!camPos) camPos = pickIncidentCam(c);
        const fx = Math.sin(c.h || 0), fz = Math.cos(c.h || 0);
        const tx = c.x + fx * 0.85, ty = c.y + 0.92, tz = c.z + fz * 0.85;
        if (dt <= 0) spring3Set(aimS, tx, ty, tz);
        else spring3Step(aimS, tx, ty, tz, 6.5, dt);
        aim.set(aimS.x, aimS.y, aimS.z);
        camera.position.set(camPos.x, camPos.y, camPos.z);
        camera.up.set(0, 1, 0);
        camera.lookAt(aim);
        setLens(shotFov, 0.35);
        return true;
      },
    };
  }
  // pit lane: wall camera that follows the car down the lane, then the stop from the front three-quarter or from above
  // the team board behind a car standing in its garage (the nearer one where each car has its own)
  function boardFor(c) {
    const ti = teamIndex(c.teamId); let best = null, bd = 1e9;
    for (const g of (scenery && scenery.garageBoards) || []) {
      if (g.team !== ti) continue;
      const mx = (g.pts[0][0] + g.pts[2][0]) / 2, mz = (g.pts[0][2] + g.pts[2][2]) / 2, d = Math.hypot(mx - c.x, mz - c.z);
      if (d < bd) { bd = d; best = g; }
    }
    if (!best || bd > 14) return null;
    if (best.mid == null) best.mid = (best.pts[0][1] + best.pts[2][1]) / 2;
    return best;
  }
  function pitShot() {
    let view = null, prevKind = null;
    const aimS = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    const lane = s => { const l = pit.laneD(path.wrap(s)); return l == null ? null : l; };
    const place = (kind, c) => {
      const box = pit.box(teamIndex(c.teamId), {});
      if (kind === 'garage') {
        // Shoot from inside the bay doorway opening toward bay center, using the car's actual garage door (f.sG / world pos)
        // rather than apron c.s (+GARAGE_AHEAD), so both n=0 and n=1 cars get a clean three-quarter front view clear of piers and apron tyre stacks.
        const f = (c.gm && c.gm.f) || c.gf;
        const ab = path.at(box.s, A), sc = Math.max(0.5, 1 - box.d * (ab.k || 0));
        const sCar = f && f.sG != null ? f.sG : path.wrap(box.s + ((c.x - ab.x) * ab.tx + (c.z - ab.z) * ab.tz) / sc);
        const off = path.delta(box.s, sCar);
        const shift = Math.abs(off) > 1 ? -Math.sign(off) * Math.min(2.2, Math.abs(off) * 0.55) : (teamIndex(c.teamId) % 2 ? -1 : 1) * 1.6;
        const s = path.wrap(sCar + shift), a = path.at(s, A), e = path.edge(sCar, E2);
        const wall = Math.abs(sg > 0 ? e.wallL : e.wallR), d = sg * Math.max(wall - 5.6, Math.abs(box.d) - 2.6);
        return { kind, x: a.x + a.nx * d, y: a.y + 1.7, z: a.z + a.nz * d, fixed: true, garage: true, fov: null };
      }
      if (kind === 'stop' || kind === 'top') {
        // Stay on the fast-lane side, below the gantry, with enough angle to
        // separate the two wheel crews on the near side of the car.
        const s = path.wrap(box.s + (kind === 'top' ? -3.2 : 8.2)), a = path.at(s, A);
        const d = kind === 'top' ? box.d - sg * 0.6 : box.d - sg * 5.5;
        return { kind, x: a.x + a.nx * d, y: a.y + (kind === 'top' ? 9.5 : 2.95), z: a.z + a.nz * d, fixed: true, bx: box, fov: null };
      }
      // lane cameras stand in the pit lane itself, between the fast lane and the boxes, so nothing but the lane lies
      // between the lens and the car: never behind the pit wall, its fence or the barriers at the pit exit. A camera
      // position is taken only when the straight line to the car stays inside the lane (the lane bends at some circuits).
      const bA = pit.boxS(0), bB = pit.boxS(Math.max(11, Math.min(12, (scenery && scenery.pitBoxes) | 0)) - 1), bLen = Math.abs(path.delta(bB, bA));
      const byBoxes = s => Math.abs(path.delta(s, bA)) < bLen + 5 && Math.abs(path.delta(s, bB)) < bLen + 5;
      const ahead = kind === 'in' ? Math.min(path.wrap(box.s - c.s), 150) - 26 : 95;
      const spot = off => {
        const s = path.wrap(c.s + off), l = lane(s); if (l == null) return null;
        const open = byBoxes(s), pw = path.edge(s, E2).pitWallD, in0 = Math.abs(l) + (open ? PIT.laneHalf + 0.7 : PIT.laneHalf * 0.3);
        const d = sg * (pw != null ? Math.max(in0, Math.abs(pw) + 1.4) : in0), a = path.at(s, A);
        return { s, d, x: a.x + a.nx * d, y: a.y + (open ? 2.6 : 3.5), z: a.z + a.nz * d };
      };
      const clear = (p, off) => {
        for (let k = 1; k < 8; k++) {
          const u = k / 8, su = path.wrap(c.s + off * (1 - u)), q = path.at(su, B), lu = lane(su); if (lu == null) return false;
          const x = p.x + (c.x - p.x) * u, z = p.z + (c.z - p.z) * u, lat = ((x - q.x) * q.nx + (z - q.z) * q.nz) * sg;
          const pw = path.edge(su, E2).pitWallD, lo = pw != null ? Math.abs(pw) + 0.7 : Math.abs(lu) - PIT.laneHalf, hi = Math.abs(lu) + PIT.laneHalf * (byBoxes(su) ? 3 : 1);
          if (lat < lo || lat > hi) return false;
        }
        return true;
      };
      let best = null, away = false;
      for (const off of [Math.max(30, ahead), 70, 52, 38, 27, 18]) { if (off > Math.max(30, ahead) + 0.1) continue; const p = spot(off); if (p && clear(p, off)) { best = p; break; } }
      // nothing ahead with a clear view (the end of the lane): watch the car leave from behind
      if (!best) for (const off of [-22, -15, -10]) { const p = spot(off); if (p && clear(p, off)) { best = p; away = true; break; } }
      if (!best) { best = spot(-10) || spot(18) || { s: c.s, x: c.x, y: c.y + 6, z: c.z }; away = true; }
      return { kind, x: best.x, y: best.y, z: best.z, s: best.s, away, fov: null };
    };
    const want = (c, past) => {
      if (c.garage || (c.gar || 0) > 0.35) return 'garage';
      if (!c.inPit) return 'lane';
      const box = pit.box(teamIndex(c.teamId), B), to = path.delta(c.s, box.s);
      if (c.pitPhase === 'stop' || (to < 34 && to > -past)) return 'stop';
      return to >= 34 ? 'in' : 'out';
    };
    return {
      type: 'pit', label: 'Pit lane', onboard: false, min: 2.5, max: 90, subCut: false,
      begin(c) { view = null; prevKind = null; this.subCut = false; this.update(0, c); },
      update(dt, c) {
        this.subCut = false;
        let kind = want(c, 5);
        // on the way out of the lane in a television shot: stay with the car until the director cuts to the track
        if (kind === 'lane' && mode !== 'pit' && view && !view.fixed) kind = view.kind;
        if (kind === 'lane') {            // nobody of interest in the lane: the wide shot down the pit lane
          if (prevKind && prevKind !== 'lane') this.subCut = true;
          prevKind = 'lane';
          view = null;
          const s = path.wrap(pit.boxS(10) + 30), a = path.at(s, A), l = lane(s), d = l == null ? sg * (a.halfW + 3) : l - sg * 3.4;
          camera.position.set(a.x + a.nx * d, a.y + 7.2, a.z + a.nz * d);
          const q = path.at(path.wrap(pit.boxS(5)), B), ld = (lane(pit.boxS(5)) || 0) + sg * 2.6;
          aim.set(q.x + q.nx * ld, q.y + 0.8, q.z + q.nz * ld);
          camera.up.set(0, 1, 0); camera.lookAt(aim); setLens(aspect() < 1 ? 40 : 25, 0.5);
          return true;
        }
        if (kind === 'stop' && view && view.kind === 'top') kind = 'top';
        if (!view || view.kind !== kind) {
          if (kind === 'stop' && (this.top || director.pitOverhead === true)) kind = 'top';
          if (prevKind && prevKind !== kind) this.subCut = true;
          prevKind = kind;
          view = place(kind, c); dt = 0;
        }
        camera.position.set(view.x, view.y, view.z);
        if (view.garage) {
          // the picture is the car with its team's board on the back wall above it: both whole, in the free part of the screen
          const gb = view.board === undefined ? (view.board = boardFor(c)) : view.board;
          const tx = c.x, ty = c.y + (gb ? 1.2 : 0.62), tz = c.z;
          if (dt <= 0) spring3Set(aimS, tx, ty, tz);
          else spring3Step(aimS, tx, ty, tz, 6.0, dt);
          aim.set(aimS.x, aimS.y, aimS.z);
          camera.up.set(0, 1, 0); camera.lookAt(aim);
          boxStart(); boxCar(c, 0.35);
          if (gb) for (const q of gb.pts) boxPt(q[0], q[1] + (q[1] > gb.mid ? (gb.above || 0.22) : 0), q[2]);
          const asp = aspect();
          if (view.fov == null || Math.abs(asp - (view.fovAspect || 0)) > 1e-4) {
            view.fovAspect = asp;
            view.fov = clamp(fovFor(gb ? 4.6 : 8.6 * (asp < 1 ? 0.62 : 1), camera.position.distanceTo(aim)), 14, 58);
          }
          setLens(view.fov, 0.3, { fitBox: true, maxT: 0.88 });
          return true;
        }
        let tx = c.x, ty = c.y + 0.7, tz = c.z;
        if (view.fixed) {
          const bx = view.bx, a = path.at(bx.s, A);
          // Smooth blend onto the box center (replaces abrupt < 3 m step snap)
          const boxDist = Math.abs(path.delta(c.s, bx.s));
          const boxBlend = 1 - smooth((boxDist - 1.5) / 5.5);
          const fw = view.kind === 'top' ? 0.75 : 0;
          const bxX = a.x + a.nx * bx.d + a.tx * fw;
          const bxZ = a.z + a.nz * bx.d + a.tz * fw;
          tx = c.x + (bxX - c.x) * boxBlend;
          ty = c.y + (view.kind === 'top' ? 0.2 : 0.75);
          tz = c.z + (bxZ - c.z) * boxBlend;
        }
        if (dt <= 0) spring3Set(aimS, tx, ty, tz);
        else spring3Step(aimS, tx, ty, tz, 9.0, dt);
        aim.set(aimS.x, aimS.y, aimS.z);
        camera.up.set(0, 1, 0);
        // the crew around the box and the header on the boom with its partner
        const crewBox = () => {
          const bx = view.bx, a = path.at(bx.s, A), hh = Math.atan2(a.tx, a.tz), ox = a.x + a.nx * bx.d, oz = a.z + a.nz * bx.d;
          if (view.kind === 'top') { boxAround(ox, a.y, oz, hh, 3.5, -4.1, 4.4, 0); boxAround(ox + a.nx * sg * 2, a.y + 3.44, oz + a.nz * sg * 2, hh, 1.25, 2.6, 3.3, 0); }
          else { boxAround(ox, a.y, oz, hh, 3.1, -3.9, 4.2, 1.85); boxAround(ox + a.nx * sg * 2, a.y + 3.0, oz + a.nz * sg * 2, hh, 1.15, 2.95, 2.95, 0.5); }
        };
        if (view.kind === 'top') {
          const bx = view.bx, a = path.at(bx.s, A);
          camera.up.set(a.tx, 0.001, a.tz);
          const hx = a.x + a.nx * bx.d + a.tx * 0.75, hy = a.y + 0.2, hz = a.z + a.nz * bx.d + a.tz * 0.75;
          const fitNeed = () => {
            camera.lookAt(hx, hy, hz); boxStart(); crewBox(); tb.on = false;
            return Math.max((tb.y1 - tb.y0) / (2 * stageT.h * 0.92), (tb.x1 - tb.x0) / (2 * stageT.w * aspect() * 0.92));
          };
          let need = fitNeed();
          const wide = stageT.w * aspect() / stageT.h;
          if (!view.across) {
            if (wide > 1.5 && need > 0.93) view.across = stageT.y - stageT.h / 2 > 1 - stageT.y - stageT.h / 2 + 0.05 ? -1 : 1;
          } else if (wide < 1.35 || need < 0.8) view.across = 0;
          if (view.across) { camera.up.set(a.nx * sg * view.across, 0.001, a.nz * sg * view.across); need = fitNeed(); }
          if (need > 0.85) { const k = Math.min(need / 0.85, 3); camera.position.set(hx + (view.x - hx) * k, hy + (view.y - hy) * k, hz + (view.z - hz) * k); }
        }
        if (view.kind === 'stop') {
          // Preserve exact desktop service-shot vantage when the car + crew fit within a normal lens (<= 60 deg).
          // On narrow portrait or cramped safe areas, slide further down the fast lane (staying below the gantry and
          // clear of the pit wall) so the whole car and near wheel crews stay cleanly inside the free rectangle.
          camera.lookAt(aim);
          const asp = aspect(), M = 0.92;
          const stopNeed = () => {
            boxStart(); boxCar(c, 0.15); crewBox();
            return Math.max((tb.y1 - tb.y0) / (2 * stage.h * M), (tb.x1 - tb.x0) / (2 * stage.w * asp * M));
          };
          const baseNeed = stopNeed();
          if (baseNeed > 0.58) {
            const bx = view.bx;
            const moveTo = off => {
              const s = path.wrap(bx.s + 8.2 + off), ap = path.at(s, A), pw = path.edge(s, E2).pitWallD;
              let d = bx.d - sg * 5.5;
              if (pw != null && d * sg < Math.abs(pw) + 1.1) d = sg * (Math.abs(pw) + 1.1);
              camera.position.set(ap.x + ap.nx * d, ap.y + 2.95, ap.z + ap.nz * d);
              camera.lookAt(aim);
            };
            let lo = 0, hi = 9.5;
            moveTo(hi);
            if (stopNeed() <= 0.58) {
              for (let it = 0; it < 6; it++) {
                const mid = (lo + hi) * 0.5;
                moveTo(mid);
                if (stopNeed() <= 0.58) hi = mid; else lo = mid;
              }
              moveTo(hi);
            }
          }
        }
        camera.lookAt(aim);
        if (view.fixed) {
          // Stationary box/overhead framing keeps crew + header inside safe area
          boxStart();
          if (view.kind === 'stop') boxCar(c, 0.15);
          crewBox();
          const asp = aspect(), M = 0.92;
          if (view.kind === 'stop') {
            // If an extreme narrow rect still cannot hold the outer gantry boom at <= 68 deg, prioritize the car itself
            // so the boom never pushes the car off the free rectangle edge.
            const needAll = Math.max((tb.y1 - tb.y0) / (2 * stage.h * M), (tb.x1 - tb.x0) / (2 * stage.w * asp * M));
            if (needAll > 0.68) {
              boxStart(); boxCar(c, 0.2);
            }
          }
          const bx = view.bx, a = path.at(bx.s, A);
          const hx = a.x + a.nx * bx.d, hy = a.y + (view.kind === 'top' ? 0.2 : 0.75), hz = a.z + a.nz * bx.d;
          const dist = Math.hypot(camera.position.x - hx, camera.position.y - hy, camera.position.z - hz);
          if (view.fov == null || Math.abs(asp - (view.fovAspect || 0)) > 1e-4 || Math.abs(dist - (view.fovDist || 0)) > 0.05) {
            view.fovAspect = asp;
            view.fovDist = dist;
            const w = view.kind === 'top' ? 16.4 : 12.5;
            view.fov = clamp(fovFor(w * (asp < 1 ? (view.kind === 'stop' ? 0.86 : 0.66) : 1), dist), 12, 62);
          }
          setLens(view.fov, 0.3, { fitBox: true, maxT: 0.88 });
        } else {
          // Moving pit entry/exit camera: constant FOV within the sub-shot (zero FOV pump)
          const asp = aspect();
          if (view.fov == null || Math.abs(asp - (view.fovAspect || 0)) > 1e-4) {
            view.fovAspect = asp;
            const dist = camera.position.distanceTo(aim);
            view.fov = clamp(fovFor(15 * (asp < 1 ? 0.66 : 1), dist), 16, 42);
          }
          setLens(view.fov, 0.3);
        }
        if (!view.fixed && c.inPit) { const o = path.delta(c.s, view.s); if (view.away ? o < -70 : o < 4) view = null; }
        return true;
      },
    };
  }
  // the grid before the start: broadcast opener (high three-quarter over the front rows, then low head-on down the grid),
  // switching to the validated lights-out shot when the gantry lights illuminate
  function gridShot() {
    let t = 0, lastBeat = -1;
    return {
      type: 'grid', label: 'Grid', onboard: false, min: 0, max: 1e9, subCut: false,
      begin() { t = 0; lastBeat = -1; this.subCut = false; this.update(0); },
      update(dt) {
        this.subCut = false;
        t += dt;
        const n = cars.length, back = 9 + 8 * (n - 1);
        const sideS = gridCam.openSide || (path.gridSlot(0, {}).d >= 0 ? -1 : 1);
        if (lights > 0 || phase !== 'grid') {
          if (lastBeat !== 2 && lastBeat !== -1) this.subCut = true;
          lastBeat = 2;
          const g = gridCam.s == null ? gridCands(back)[0] : gridCam;
          const a = path.at(path.wrap(g.s), A), q = path.at(path.wrap(g.aimS), B);
          camera.position.set(a.x, a.y + g.h, a.z);
          aim.set(q.x, q.y + g.aimH, q.z);
          camera.up.set(0, 1, 0); camera.lookAt(aim);
          setLens(aspect() < 1 ? g.fovP : g.fov, 0.5);
          return true;
        }
        const beat = t % 15;
        if (beat < 8.5) {
          if (lastBeat !== 0 && lastBeat !== -1) this.subCut = true;
          lastBeat = 0;
          // Beat 1: high three-quarter broadcast opener over the tarmac edge (zero verge foliage) framing front rows large
          const u = smooth(clamp(beat / 8.5, 0, 1));
          const s = path.wrap(9.5 - 4.0 * u), a = path.at(s, A);
          const edgeLat = Math.max(2.2, a.halfW - 1.5);
          const lat = gridCam.openCenter ? 0 : sideS * edgeLat;
          camera.position.set(a.x + a.nx * lat, a.y + 5.6 - 0.65 * u, a.z + a.nz * lat);
          const q = path.at(path.wrap(-20 - 6 * u), B);
          aim.set(q.x - q.nx * (gridCam.openCenter ? 0 : sideS * 0.4), q.y + 0.85, q.z - q.nz * (gridCam.openCenter ? 0 : sideS * 0.4));
          camera.up.set(0, 1, 0); camera.lookAt(aim);
          setLens(aspect() < 1 ? 42 : 26, 0.4);
          return true;
        }
        if (lastBeat !== 1 && lastBeat !== -1) this.subCut = true;
        lastBeat = 1;
        // Beat 2: low head-on straight down the grid centerline over clean tarmac
        const u2 = smooth(clamp((beat - 8.5) / 6.5, 0, 1));
        const s = path.wrap(8.5 - 1.5 * u2), a = path.at(s, A);
        camera.position.set(a.x, a.y + 2.05, a.z);
        const q = path.at(path.wrap(-46 - 8 * u2), B);
        aim.set(q.x, q.y + 0.95, q.z);
        camera.up.set(0, 1, 0); camera.lookAt(aim);
        setLens(aspect() < 1 ? 38 : 22, 0.4);
        return true;
      },
    };
  }
  // the finish: a long lens looking up the straight from past the line, panning with the winner as it crosses
  function finishShot() {
    const sh = trackShot(finishCam || (finishCam = makeFinishCam(-sg, 4.2, 0.5)));
    sh.type = 'finish'; sh.label = 'Finish line'; sh.max = 30;
    return sh;
  }

  // ------------------------------------------------------------ story: who is on screen
  function score(c) {
    if (!running(c)) return -1;
    if (timed) {
      // practice and qualifying: the player's car on a run, then the player's car in the garage, then whoever is quick out on track
      const mine = players.has(c.id) || c.isPlayer, p2 = c.pos || 22;
      if (c.garage || (c.inPit && c.pitPhase === 'stop')) return mine ? 5 : 0;
      return (mine ? 8 : p2 === 1 ? 2.6 : p2 <= 3 ? 1.9 : p2 <= 10 ? 1.1 : 0.4) + (c.inPit ? -0.3 : 0) + (heat.get(c.id) || 0);
    }
    let sc = 0;
    const p = c.pos || 22;
    sc += p === 1 ? 2.6 : p <= 3 ? 1.9 : p <= 10 ? 1.1 : 0.4;
    if (players.has(c.id) || c.isPlayer) sc += 2.4;
    if (!c.inPit) {
      const iv = c.interval;
      if (typeof iv === 'number' && iv > 0 && iv < 1.1 && p > 1) sc += (1.15 - iv) * 3.2 + (p <= 6 ? 1 : 0);
      // Pick up a real on-track move before the result reaches the timing tower.
      // Keep both cars in the story as their order flips. Manual locks still win.
      if (mode === 'auto' && c.attacking) {
        const o = byId.get(c.attacking);
        if (running(o) && !o.inPit) {
          const gap = Math.abs(path.delta(c.s, o.s));
          if (gap < 36) sc += 3 + 3 * (1 - gap / 36) + (focus === c ? 1 : 0);
        }
      }
    } else sc += (players.has(c.id) || c.isPlayer) ? 6 : p <= 6 ? 3 : 1.2;
    sc += heat.get(c.id) || 0;
    return sc;
  }
  function pickFocus(force) {
    if (lockId && byId.has(lockId)) { focus = byId.get(lockId); return; }
    // Under Safety Car in helicopter mode (unlocked), frame the Safety Car + front pack queued behind the race leader
    if (scPos && mode === 'heli') {
      const lead = cars.find(c => running(c) && c.pos === 1) || cars.find(c => running(c));
      if (lead) { focus = lead; focusT = 0; return; }
    }
    let best = null, bs = -1, second = null, ss = -1;
    for (const c of cars) { const sc = score(c) + hash(c.pos * 7.3 + cutN) * 0.6; if (sc > bs) { second = best; ss = bs; best = c; bs = sc; } else if (sc > ss) { second = c; ss = sc; } }
    if (!best) return;
    const cur = running(focus) ? score(focus) : -1;
    if (!running(focus) || force) { focus = best === focus && second && force ? second : best; focusT = 0; return; }
    // practice and qualifying are about the player's own cars: a rival never keeps the picture from them
    if (timed && best !== focus && (players.has(best.id) || best.isPlayer) && !(players.has(focus.id) || focus.isPlayer)) { focus = best; focusT = 0; return; }
    if (best !== focus && ((bs > cur + 2.2 && focusT > 7) || (bs > cur + 5 && focusT > 2.5) || focusT > 32)) { focus = best; focusT = 0; }
  }

  // ------------------------------------------------------------ choosing the shot
  const camFor = s => { for (const c of trackCams) { const o = path.wrap(s - c.s0); if (o < c.len) return c; } return trackCams[0]; };
  // the trackside camera for this car, or a helicopter (a chase in a tunnel or when boxed in by buildings) while that camera cannot see it
  function seeingCam(c) {
    const cam = camFor(c.s), ld = (c.v || 0) * 0.9;      // a camera that loses the car within a second is not worth the cut
    if (camSees(cam, c, ld, true)) return cam;
    const i = trackCams.indexOf(cam), n = trackCams.length, prev = trackCams[(i - 1 + n) % n], next = trackCams[(i + 1) % n];
    if (prev !== cam && path.wrap(c.s - prev.s0) < prev.len + 150 && camSees(prev, c, ld, true)) return prev;
    if (next !== cam && path.wrap(next.s0 - c.s) < 440 && camSees(next, c, ld, true)) return next;
    // Short-lead retry for tight urban corners where long lookahead crosses a building corner
    const sld = Math.min(ld, 14);
    if (sld < ld - 1) {
      if (camSees(cam, c, sld, true)) return cam;
      if (prev !== cam && path.wrap(c.s - prev.s0) < prev.len + 120 && camSees(prev, c, sld, true)) return prev;
      if (next !== cam && path.wrap(next.s0 - c.s) < 300 && camSees(next, c, sld, true)) return next;
    }
    return null;
  }
  function heliOrChase(c, wide = false, standInOnFail = false) {
    if (!inTunnel(c.s)) {
      const start = findClearHeliStart(c, wide);
      if (start) return heliShot(wide, start);
    }
    const sh = chaseShot();
    if (standInOnFail) { sh.standIn = true; sh.heliStandIn = true; }
    return sh;
  }
  function trackOr(c) {
    const cam = camFor(c.s), see = seeingCam(c);
    if (see) return trackShot(see);
    const sh = heliOrChase(c, false, false);
    sh.cover = cam; sh.max = Math.min(sh.max, 7);
    return sh;
  }
  // the helicopter cannot see past the pit building roof into the lane: a car in the pit lane gets the pit cameras, overhead at its stop
  const heliParked = c => !!(c.garage || (c.gar || 0) > 0.35 || c.inPit);
  const parked = c => !!(c.garage || (c.gar || 0) > 0.02);
  // Follow the car down the lane, then frame all four corners for service.
  // Use the same bounds for the cut and the hold, including boxes across lap zero.
  function atService(c) {
    if (!c.inPit || timed || !pit.zoneLen || parked(c)) return false;
    if (mode !== 'pit' && !((mode === 'auto' || mode === 'tv') && speedF <= 4.5)) return false;
    const to = path.delta(c.s, pit.boxS(teamIndex(c.teamId)));
    return (c.pitPhase === 'stop' && c.pit?.dur > 0) || (to <= 12 && to > -5);
  }
  const pitChase = () => { const sh = chaseShot(); sh.pitFollow = true; sh.max = 90; return sh; };
  function nextShot(c) {
    const fast = speedF > 4.5;
    const m = mode;
    if (c && c.out && !c.hidden && (incidentCar === c || m === 'auto' || m === 'tv')) return incidentShot(c);
    // a chase camera behind a car that stands in its garage would sit inside the garage wall
    if (m === 'chase') { if (parked(c) && pit.zoneLen > 0) { const sh = pitShot(); sh.standIn = true; return sh; } return chaseShot(); }
    if (m === 'onboard') return canOnboard ? onboardShot('cockpit') : trackOr(c);
    // from the helicopter a car in its garage is a roof; if boxed in by city buildings, fail over to chase
    if (m === 'heli') {
      if (parked(c) && pit.zoneLen > 0) { const sh = pitShot(); sh.standIn = true; sh.top = true; return sh; }
      if (c.inPit && pit.zoneLen > 0) { const sh = pitChase(); sh.standIn = true; return sh; }
      return heliOrChase(c, fast, true);
    }
    if (atService(c)) return pitShot();
    if (m === 'pit') return c.inPit && !parked(c) && pit.zoneLen > 0 ? pitChase() : pitShot();
    if (phase === 'grid' && m === 'auto' && !timed) return gridShot();
    if (fast) return heliOrChase(c, true, false);                   // high time factors: one calm wide picture instead of a cut every half second
    if (c.inPit && pit.zoneLen > 0) return parked(c) ? pitShot() : pitChase();
    if (m === 'tv') return trackOr(c);
    // auto
    if (phase === 'finished' && finishT >= 0 && finishT < 14 && path.wrap(c.s + 520) < 640) return finishShot();
    const r = rand(), tun = inTunnel(c.s), battle = subject(c).n > 1;
    const last = shot ? shot.type : '';
    if (sinceGreen < 9) return trackOr(c);
    if (phase === 'sc' && r < 0.3 && last !== 'heli' && !tun) {
      const start = findClearHeliStart(c, false);
      if (start) return heliShot(false, start);
    }
    if (canOnboard && r < 0.14 && last === 'tv' && (c.v || 0) > 35) return onboardShot(battle && rand() < 0.3 ? 'tcam' : 'cockpit');
    if (r > 0.92 && last === 'tv' && !tun) {
      const start = findClearHeliStart(c, false);
      if (start) return heliShot(false, start);
    }
    if (r > 0.86 && r <= 0.92 && last === 'tv' && (c.v || 0) > 30) return chaseShot();
    return trackOr(c);
  }
  function cut(c) {
    shot = nextShot(c); shotT = 0; shotN++; cutN++;
    shot.begin(c);
    // Hard on-air invariant: never air a TV or helicopter cut whose line of sight to the focus car is blocked by a building
    if (c && buildingWorld && buildingWorld.primsCount && (shot.type === 'tv' || shot.type === 'heli')
        && (shot.buildingBlocked || buildingBlocksRay(camera.position.x, camera.position.y, camera.position.z, c.x, (c.y || 0) + 0.7, c.z, 0.05, 1.4))) {
      const fallback = chaseShot();
      if (mode === 'heli') { fallback.standIn = true; fallback.heliStandIn = true; }
      else { fallback.cover = camFor(c.s); fallback.max = Math.min(fallback.max, 7); }
      shot = fallback;
      shot.begin(c);
    }
    applyShift(true);
  }

  // ------------------------------------------------------------ survey: every camera position checked against the real scenery
  // The geometry above knows the road, the walls and the tunnels; it does not know about sponsor boards, bridges,
  // buildings or trees. survey() measures each position with the sight tester (js/scenery/sight.js), moves a camera
  // that looks at the back of a board, and leaves a mask of what each one really sees. A few tests per frame.
  // the shot for the start lights: elevated broadcast lenses framing the front-mid grid, start gantry, and open sky
  // without extreme telephoto pinhole compression or horizon-haze washout
  const gridCands = back => [
    { s: -Math.min(back * 0.52, 82), h: 5.2, aimS: 11, aimH: 2.9, fov: 20, fovP: 34 },
    { s: -Math.min(back * 0.36, 56), h: 4.8, aimS: 11, aimH: 2.7, fov: 24, fovP: 38 },
    { s: -Math.min(back * 0.24, 38), h: 4.4, aimS: 11, aimH: 2.6, fov: 28, fovP: 44 },
    { s: 32, h: 4.4, aimS: -24, aimH: 0.9, fov: 24, fovP: 44, headOn: true },
  ];
  const gridCam = { s: null, lat: 0, openSide: 0, openCenter: false };
  let finishCam = null;
  function makeFinishCam(side, h, inset) {
    const s = path.wrap(55), a = path.at(s, {}), E = path.edge(s), w = side > 0 ? E.wallL : E.wallR;
    const pose = resolveTracksidePose(path, s, side, h, w - inset, { a, E, tunnel: false });
    return { id: 99, x: pose.x, y: pose.y, z: pose.z, s, side: pose.side, hgt: pose.hgt, s0: path.wrap(-520), len: 640 };
  }
  const survey = { done: false, tests: 0, moved: 0, dead: 0, checked: 0, treeMoved: 0, refined: 0, refineMs: 0 };
  let sight = null, job = null;
  const pt = (s, d, h) => { const a = path.at(path.wrap(s), {}); return { x: a.x + a.nx * d, y: a.y + h, z: a.z + a.nz * d }; };

  function camTargets(cam) {
    const out = [];
    const baseS = cam.s0 != null ? cam.s0 : ((cam.s || 0) - 60);
    const len = cam.len || 140;
    const fracs = [0.08, 0.32, 0.55, 0.78, 0.96];
    for (let i = 0; i < fracs.length; i++) {
      out.push(pt(baseS + len * fracs[i], 0, 0.65));
    }
    return out;
  }

  function clearCamFromTrees(cam) {
    if (!treeGrid || !treeGrid.count || !cam || cam.tunnel) return false;
    const targets = camTargets(cam);
    const cur = evaluateCamTreeClearance(cam, targets, treeGrid);
    if (cur.clear) return false;
    const E = path._newEdge ? path._newEdge() : {};
    const sBase = cam.s != null ? cam.s : path.wrap((cam.s0 || 0) + (cam.len || 120) * 0.55);
    let best = null;
    let bestScore = (cur.clear ? 2000 : -220 * cur.nearHits - 120 * cur.frustumHits - 50 * cur.rayHits) + Math.min(cur.minClearance, 24) * 2.5;
    const sCands = [];
    const sShifts = [0, -16, 16, -32, 32, -48, 48, -72, 72];
    for (let i = 0; i < sShifts.length; i++) sCands.push(path.wrap(sBase + sShifts[i]));
    if (cam.s0 != null && cam.len) {
      for (const f of [0.22, 0.38, 0.52, 0.68, 0.84]) sCands.push(path.wrap(cam.s0 + cam.len * f));
    }
    const sides = [cam.side || 1, -(cam.side || 1)];
    const heights = path.walls ? [5.6, 7.2, 9.2, 11.8] : [4.4, 6.4, 8.8, 12.0];
    const nearBr = trackCams.nearOtherBranch || (() => false);
    for (let si = 0; si < sCands.length; si++) {
      const st = sCands[si];
      if (inTunnel(st)) continue;
      const a = path.at(st, {});
      path.edge(st, E);
      const sDist = Math.abs(path.delta(sBase, st));
      for (let sideIdx = 0; sideIdx < sides.length; sideIdx++) {
        const side = sides[sideIdx];
        if (pit.zoneLen > 0 && pit.inZone(st) && pit.sign === side) continue;
        const w = side > 0 ? E.wallL : E.wallR;
        const setback = w - a.halfW;
        // Strictly inside wall/catch-fence safe corridor; allow center-boom only when narrow street walls are tree-lined
        const prefOffs = setback < TRACKSIDE_CLEARANCE.TIGHT_SETBACK
          ? [null, 0]
          : [a.halfW + 0.7, a.halfW + 2.2, a.halfW + 4.6, w - 1.6];
        for (let oi = 0; oi < prefOffs.length; oi++) {
          const pref = prefOffs[oi];
          const isCenter = pref === 0;
          if (isCenter && sideIdx > 0) continue; // centerline identical for both sides
          for (let hi = 0; hi < heights.length; hi++) {
            const rawH = isCenter ? Math.max(6.4, heights[hi]) : heights[hi];
            const pose = resolveTracksidePose(path, st, side, rawH, pref, {
              a, E, tunnel: false, allowCenter: isCenter,
            });
            if (nearBr(pose.x, pose.y, pose.z, st)) continue;
            const tc = evaluateCamTreeClearance(pose, targets, treeGrid);
            let vis = 0;
            if (trackCams.sees && cam.len) {
              for (let k = 0; k < 5; k++) {
                const qs = path.wrap(cam.s0 + cam.len * (k / 4));
                if (Math.abs(path.delta(st, qs)) < 16 || trackCams.sees(pose.x, pose.y, pose.z, st, qs)) vis++;
              }
            } else {
              vis = 5;
            }
            const score = (tc.clear ? 2000 : -220 * tc.nearHits - 120 * tc.frustumHits - 50 * tc.rayHits)
              + Math.min(tc.minClearance, 24) * 2.5
              + vis * 18
              - sDist * 0.12
              - (side === cam.side ? 0 : 3)
              - (isCenter ? 30 : 0)
              - (pose.hgt > 9.0 ? (pose.hgt - 9.0) * 3 : 0);
            if (score > bestScore + 1) {
              bestScore = score;
              best = pose;
            }
          }
        }
      }
      if (best && bestScore > 2110) break;
    }
    if (best) {
      cam.x = best.x; cam.y = best.y; cam.z = best.z;
      cam.s = best.s; cam.side = best.side; cam.hgt = best.hgt;
      cam.treeMoved = true;
      // Drop pre-relocation sight mask so camSees uses the new clean vantage immediately
      cam.mask = null;
      cam.dead = false;
      survey.treeMoved++;
      return true;
    }
    return false;
  }

  function applyTreesToCams() {
    if (!treeGrid || !treeGrid.count) return;
    for (let i = 0; i < trackCams.length; i++) clearCamFromTrees(trackCams[i]);
    if (finishCam) clearCamFromTrees(finishCam);
  }
  // a gantry leg is too thin for the sight tester to count and too tall to miss: is one standing in the picture, between
  // the lens at p and a car at the point to, within the width of the road around that car
  const posts = scenery && scenery.posts || [];
  function postInShot(p, to) {
    const dx = to.x - p.x, dz = to.z - p.z, D = Math.hypot(dx, dz);
    if (D < 12) return false;
    for (const q of posts) {
      const qx = q.x - p.x, qz = q.z - p.z, along = (qx * dx + qz * dz) / D;
      if (along < 1.5 || along > D - 2) continue;
      const off = Math.abs(qx * dz - qz * dx) / D * (D / along);      // how far from the car it stands in the picture, in metres at the car
      if (off < 10 && q.top > p.y + (to.y - p.y) * (along / D) - 2.5 * (along / D)) return true;
    }
    return false;
  }
  function* measure(cam, p) {
    const st = cam.mStep, n = cam.mN, mask = new Uint8Array(n);
    let tests = [], idx = [], inN = 0, inSeen = 0;
    // four tests a station: the car itself, how much of the picture around it is taken by things nearer than the car, and
    // whether any of the road there is seen through catch fence
    const flush = function* () {
      if (!tests.length) return;
      const r = yield tests;
      for (let i = 0; i < idx.length; i++) { const up = r[i * 4 + 1], lo = r[i * 4 + 2]; if (r[i * 4] < 0.3 && up < 0.3 && lo < 0.5 && up + lo < 0.6 && r[i * 4 + 3] < 0.07) mask[idx[i]] = 1; }
      tests = []; idx = [];
    };
    for (let j = 0; j < n; j++) {
      const s = path.wrap(cam.s0 + j * st);
      if (!(Math.abs(path.delta(p.s, s)) < 14 || trackCams.sees(p.x, p.y, p.z, p.s, s))) continue;
      // rays over the height of a car and five lanes of the track: a car with its wheels behind a barrier is not a picture
      const to = pt(s, 0, 0.45);
      if (postInShot(p, to)) continue;
      tests.push({ from: p, to, wide: 6 }); idx.push(j);
      // a wall, a board, a gantry leg or a run of fence between the lens and the car fills the frame even when the car shows past
      // it. The picture around the car is about sixteen metres across: what stands in its upper and in its lower part, the land
      // and the road left out
      if (Math.hypot(to.x - p.x, to.z - p.z) >= 20) tests.push({ from: p, to: { x: to.x, y: to.y + 2.33, z: to.z }, wide: 16, tall: 7, margin: 3, noGround: true }, { from: p, to: { x: to.x, y: to.y - 2.0, z: to.z }, wide: 16, tall: 3, margin: 3, noGround: true });
      else tests.push({ from: p, to: p }, { from: p, to: p });
      // mesh across any lane of the road spoils the picture the moment the car takes that lane
      tests.push({ from: p, to: { x: to.x, y: to.y + 0.25, z: to.z }, wide: Math.min(14, 2 * path.at(s, A).halfW), tall: 1.4, margin: 1.5, fenceOnly: true });
      if (tests.length >= 16) yield* flush();
    }
    yield* flush();
    for (let j = 0; j < n; j++) if (j * st <= cam.len) { inN++; if (mask[j]) inSeen++; }
    return { p, mask, frac: inN ? inSeen / inN : 0 };
  }
  function* surveyJob() {
    const E = path._newEdge ? path._newEdge() : {};
    for (const cam of trackCams) {
      cam.mStep = clamp(cam.len / 24, 9, 15); cam.mN = Math.floor((cam.len + 130) / cam.mStep) + 1;
      let best = yield* measure(cam, cam);
      const first = best.frac;
      if (best.frac < 0.62 && !cam.tunnel) {
        const a = path.at(cam.s, {}); path.edge(cam.s, E);
        const wOther = cam.side > 0 ? E.wallR : E.wallL, alts = [];
        const baseOff = Math.hypot(cam.x - a.x, cam.z - a.z);
        for (const h of path.walls ? [5.4, 8, 12] : [6.8, 11]) {
          const vh = validateCamHeight(h, baseOff, a.halfW, { walls: path.walls, tunnel: false });
          if (vh > cam.hgt + 0.8) alts.push({ x: cam.x, y: a.y + vh, z: cam.z, s: cam.s, hgt: vh, side: cam.side });
        }
        for (const h of [4.0, 6.2]) {
          const off = cam.side * (a.halfW + 1.0);
          const vh = validateCamHeight(h, Math.abs(off), a.halfW, { walls: path.walls, tunnel: false });
          alts.push({ x: a.x + a.nx * off, y: a.y + vh, z: a.z + a.nz * off, s: cam.s, hgt: vh, side: cam.side });
        }
        {
          const off = -cam.side * Math.max(a.halfW + 0.8, wOther - 1.0);
          const vh = validateCamHeight(4.8, Math.abs(off), a.halfW, { walls: path.walls, tunnel: false });
          alts.push({ x: a.x + a.nx * off, y: a.y + vh, z: a.z + a.nz * off, s: cam.s, hgt: vh, side: -cam.side });
        }
        for (const alt of alts) {
          const r = yield* measure(cam, alt);
          if (r.frac > best.frac + 0.08) best = r;
          if (best.frac >= 0.78) break;
        }
        if (best.p !== cam) { cam.x = best.p.x; cam.y = best.p.y; cam.z = best.p.z; cam.hgt = best.p.hgt; cam.side = best.p.side; survey.moved++; }
      }
      cam.mask = best.mask; cam.geoFrac = cam.frac; cam.frac = best.frac; cam.firstFrac = first;
      if (best.frac < 0.25) { cam.dead = true; survey.dead++; }
      survey.checked++;
    }
    survey.done = true;
  }
  // the few fixed positions the start and the finish depend on: checked at once, before the first picture
  function surveyFixed() {
    const n = cars.length, back = 9 + 8 * (n - 1);
    const cands = gridCands(back);
    const tests = [];
    for (const g of cands) {
      const from = pt(g.s, 0, g.h);
      if (g.headOn) tests.push({ from, to: pt(-9, 0, 0.9), margin: 3 }, { from, to: pt(-60, 0, 0.9), margin: 3 });
      else tests.push({ from, to: pt(11, 0, 5.6), margin: 4 }, { from, to: pt(g.s + Math.min(60, (11 - g.s) / 2), 0, 0.9), margin: 3 });
    }
    // validate the two-beat broadcast grid opener (high 3/4 over tarmac edge on preferred side, opposite side, or centerline)
    const sideS = path.gridSlot(0, {}).d >= 0 ? -1 : 1, trav = [];
    const hw0 = path.at(path.wrap(9.5), {}).halfW;
    const edgeLat = Math.max(2.2, hw0 - 1.5);
    const openOpts = [
      { side: sideS, center: false, d: sideS * edgeLat },
      { side: -sideS, center: false, d: -sideS * edgeLat },
      { side: sideS, center: true, d: 0 },
    ];
    for (const o of openOpts) {
      trav.push(
        { from: pt(9.5, o.d, 5.6), to: pt(-10, 0, 0.9), margin: 2 },
        { from: pt(7.5, o.d, 5.3), to: pt(-24, 0, 0.9), margin: 2 },
        { from: pt(5.5, o.d, 5.0), to: pt(-40, 0, 0.9), margin: 2 },
      );
    }
    // the finish line camera, either side
    const fin = [makeFinishCam(-sg, 4.4, 0.5), makeFinishCam(-sg, 8, 0.5), makeFinishCam(sg, 6, 0.5)], finT = [];
    for (const f of fin) for (const o of [-260, -120, -20]) finT.push({ from: f, to: pt(o, 0, 0.6) });
    const r = sight.run(tests.concat(trav, finT)); survey.tests += r.length;
    // the cars have to be in the picture too: where the grid runs round a bend, the lens pointed at the gantry looks past them
    const framed = g => {
      if (g.headOn) return true;
      const c = pt(g.s, 0, 0), l = pt(g.aimS, 0, 0), q = pt(g.s + 30, 0, 0);
      const ang = Math.abs(wrapPi(Math.atan2(l.x - c.x, l.z - c.z) - Math.atan2(q.x - c.x, q.z - c.z)));
      return ang < 0.4 * 2 * Math.atan(Math.tan(g.fov * DEG / 2) * 1.6);
    };
    let gi = cands.length - 1;
    for (let i = 0; i < cands.length; i++) if (r[i * 2] < 0.5 && r[i * 2 + 1] < 0.5 && framed(cands[i])) { gi = i; break; }
    Object.assign(gridCam, cands[gi]); gridCam.i = gi;
    const t0 = tests.length, bad = k => (r[t0 + k * 3] >= 0.5) + (r[t0 + k * 3 + 1] >= 0.5) + (r[t0 + k * 3 + 2] >= 0.5);
    let oi = 0, ob = 9;
    for (let k = 0; k < openOpts.length; k++) { const b = bad(k); if (b < ob) { ob = b; oi = k; } }
    gridCam.openSide = openOpts[oi].side;
    gridCam.openCenter = openOpts[oi].center;
    const f0 = t0 + trav.length;
    let bi = 0, bb = 9;
    for (let i = 0; i < fin.length; i++) { const b = (r[f0 + i * 3] >= 0.5) + (r[f0 + i * 3 + 1] >= 0.5) + (r[f0 + i * 3 + 2] >= 0.5); if (b < bb) { bb = b; bi = i; } }
    finishCam = fin[bi];
    survey.grid = gridCam.i + (gridCam.openCenter ? 'c' : ''); survey.finish = bi;
  }
  function surveyStep() {
    if (!job) return;
    let res;
    try {
      res = job.gen.next(job.send);
      if (!res.done) { job.send = sight.run(res.value); survey.tests += res.value.length; }
    } catch (e) { console.warn('[director] survey', e); res = { done: true }; survey.done = true; survey.error = String(e && e.message || e); }
    if (res.done) job = null;
  }

  // Pure-analytic camera refinement against Drive/scenery collider data (props.colliders, scenery.propLayout.barriers,
  // scenery.placeStands, scenery.reserve, and treeGrid). Never touches render meshes, scene graphs, materials, or
  // bounding volumes; runs well under 300 ms across all 25 circuits.
  function refineCamsAnalytic({ scenery: refScn = null, props = null, colliders = null, trees = null } = {}) {
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (trees && trees.length) {
      treeGrid = buildTreeGrid(trees, 40);
    }
    const useScn = refScn || scenery || null;
    const rawCols = Array.isArray(colliders)
      ? colliders
      : (props && Array.isArray(props.colliders) ? props.colliders : []);
    const world = buildAnalyticRefinerWorld({ colliders: rawCols, scenery: useScn, path });
    if (useScn || rawCols.length) {
      buildingWorld = wrapSolidWorld(world);
    }
    const nearBr = trackCams.nearOtherBranch || (() => false);
    const reserve = useScn && useScn.reserve && typeof useScn.reserve.hit === 'function' ? useScn.reserve : null;
    const tmpA = {};
    const tmpP = {};
    const tmpE = path._newEdge ? path._newEdge() : {};
    const vArr = path.speed;
    const dsPath = path.ds || 1;
    const nPath = path.n || 1;

    function checkLocal(pose, cam, st, targets = null) {
      path.at(st, tmpA);
      path.edge(st, tmpE);
      path.project(pose.x, pose.z, st, tmpP);
      const absOff = Math.abs(tmpP.d);
      const wallLim = tmpP.d >= 0 ? tmpE.wallL : tmpE.wallR;
      const clearWall = wallLim - absOff;
      const hgt = pose.hgt != null ? pose.hgt : (pose.y - tmpA.y);
      const minWallAllow = cam.tunnel
        ? TRACKSIDE_CLEARANCE.TUNNEL_WALL_CLEAR - 0.08
        : (hgt >= TRACKSIDE_CLEARANCE.HIGH_THRESH_H
          ? TRACKSIDE_CLEARANCE.HIGH_WALL_CLEAR - 0.08
          : TRACKSIDE_CLEARANCE.LOW_WALL_CLEAR - 0.08);
      let behindSolid = clearWall < minWallAllow
        || nearBr(pose.x, pose.y, pose.z, st);
      if (!behindSolid && reserve && absOff > (tmpA.halfW || 6) + 1.5 && reserve.hit(pose.x, pose.z, 0.45)) {
        behindSolid = true;
      }
      const colD = behindSolid ? 0 : world.minDist(pose.x, pose.y, pose.z, 3.1);
      if (!behindSolid && colD < 0.25) behindSolid = true;
      if (!behindSolid) {
        // Test road-centerline-to-camera ray and horizontal road-level ray against solid barriers/walls/buildings
        const rdx = pose.x - tmpA.x, rdy = pose.y - (tmpA.y + 0.85), rdz = pose.z - tmpA.z;
        const rDist = Math.hypot(rdx, rdy, rdz);
        if (rDist > 1.2) {
          const ir = 1 / rDist;
          if (world.rayHit(tmpA.x, tmpA.y + 0.85, tmpA.z, rdx * ir, rdy * ir, rdz * ir, 0.35, rDist - 0.18)) {
            behindSolid = true;
          }
        }
        if (!behindSolid) {
          const hDist = Math.hypot(rdx, rdz);
          if (hDist > 1.2) {
            const ih = 1 / hDist;
            if (world.rayHit(tmpA.x, pose.y, tmpA.z, rdx * ih, 0, rdz * ih, 0.35, hDist - 0.18)) {
              behindSolid = true;
            }
          }
        }
      }
      const nearOk = colD >= 0.72;
      const treeRes = (!behindSolid && treeGrid && treeGrid.count && !cam.tunnel)
        ? evaluateCamTreeClearance(pose, targets || camTargets(cam), treeGrid)
        : { clear: true, nearHits: 0, frustumHits: 0, rayHits: 0, minClearance: 30 };
      return { behindSolid, nearOk, colD, treeRes, clearWall, hgt, absOff };
    }

    // Framing score: reject non-tunnel trackside poses where a nearby wall/barrier within 3 m
    // fills >25% of frame width, or a tight street-circuit wall/catch-fence grazes straight down the lens.
    function evalWallHug(pose, cam, loc, segPts) {
      if (cam.tunnel || !segPts.length) return 0;
      const tpFar = segPts[segPts.length - 1];
      const fx = tpFar.x - pose.x, fy = tpFar.y - pose.y, fz = tpFar.z - pose.z;
      const flXZ = Math.hypot(fx, fz);
      if (flXZ < 8) return 0;
      // 1) Zero-cost analytic street-wall graze check: hugging a tight street wall (<1.25 m) below 6.4 m
      //    while shooting straight along the wall corridor puts concrete wall + 4.8 m fence down the middle of the frame.
      if (path.walls && loc.clearWall < 1.25 && loc.hgt < 6.4) {
        const st = pose.s != null ? pose.s : cam.s;
        path.at(st, tmpA);
        const align = Math.abs((fx * tmpA.tx + fz * tmpA.tz) / flXZ);
        if (align > 0.92) return 0.45;
      }
      // 2) Analytic 3.2 m wall/barrier/building frustum width test (only when a solid is within 3.1 m of the lens)
      if (loc.colD >= 3.1) return 0;
      const fl = Math.hypot(fx, fy, fz);
      const dx0 = fx / fl, dy0 = fy / fl, dz0 = fz / fl;
      let rx = -dz0, rz = dx0;
      const rl = Math.hypot(rx, rz);
      if (rl < 1e-4) return 0;
      rx /= rl; rz /= rl;
      let blockedCols = 0;
      for (let ci = -2; ci <= 2; ci++) {
        const ang = ci * 0.11; // 5 columns spanning +/-12.6 deg (~25 deg TV horizontal FOV)
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const bx = dx0 * ca + rx * sa, bz = dz0 * ca + rz * sa;
        const inv = 1 / Math.hypot(bx, dy0, bz);
        if (world.rayHit(pose.x, pose.y, pose.z, bx * inv, dy0 * inv, bz * inv, 0.08, 3.2)) {
          blockedCols++;
          if (blockedCols >= 2) return blockedCols / 5;
        }
      }
      return blockedCols / 5;
    }

    function evalPose(pose, cam, segPts, segLen, mStep, fullMask = true, targets = null) {
      const st = pose.s != null ? pose.s : path.wrap((cam.s0 || 0) + segLen * 0.55);
      const loc = checkLocal(pose, cam, st, targets);
      // Fast reject behind-solid candidates during search (still compute full mask if requested)
      if (!fullMask && loc.behindSolid) {
        return { ...loc, mask: null, visFrac: 0, maxRunBlkS: 9, wallFill: 0, wallHug: false };
      }
      const wallFill = (!fullMask && !loc.nearOk) ? 0 : evalWallHug(pose, cam, loc, segPts);
      const wallHug = wallFill > 0.25;
      if (!fullMask && wallHug) {
        return { ...loc, mask: null, visFrac: 0, maxRunBlkS: 9, wallFill, wallHug: true };
      }
      const stride = fullMask ? 1 : Math.max(1, Math.floor(segPts.length / 6));
      const mask = fullMask ? new Uint8Array(segPts.length) : null;
      let visOwn = 0, ownN = 0, runBlkS = 0, maxRunBlkS = 0;
      const stepEff = mStep * stride;
      for (let i = 0; i < segPts.length; i += stride) {
        const sp = segPts[i];
        const dx = sp.x - pose.x, dy = sp.y - pose.y, dz = sp.z - pose.z;
        const dist = Math.hypot(dx, dy, dz);
        let ok = true;
        if (dist > 3.5) {
          const iv = 1 / dist;
          if (world.rayHit(pose.x, pose.y, pose.z, dx * iv, dy * iv, dz * iv, 0.08, dist - 1.8)) {
            ok = false;
          }
          if (ok && postInShot(pose, sp)) ok = false;
          if (ok && fullMask && world.primsCount === 0 && dist > 45 && trackCams.sees && !trackCams.sees(pose.x, pose.y, pose.z, st, sp.s)) {
            ok = false;
          }
        }
        if (mask) mask[i] = ok ? 1 : 0;
        if (sp.own) {
          ownN++;
          if (ok) { visOwn++; runBlkS = 0; }
          else {
            const vi = vArr ? Math.max(18, vArr[Math.round(sp.s / dsPath) % nPath] || 45) : 45;
            runBlkS += stepEff / vi;
            if (runBlkS > maxRunBlkS) maxRunBlkS = runBlkS;
          }
        }
      }
      const visFrac = ownN > 0 ? visOwn / ownN : 1;
      return { ...loc, mask, visFrac, maxRunBlkS, wallFill, wallHug };
    }

    let movedCount = 0;
    let deadCount = 0;
    const allCams = finishCam ? [...trackCams, finishCam] : [...trackCams];

    for (let ci = 0; ci < allCams.length; ci++) {
      const cam = allCams[ci];
      if (!cam) continue;
      const isFinish = cam === finishCam;
      const segLen = cam.len || 180;
      const mStep = isFinish ? 20 : 12;
      const span = isFinish ? segLen : (segLen + 120);
      const nPts = Math.max(3, Math.ceil(span / mStep) + 1);
      const segPts = new Array(nPts);
      for (let i = 0; i < nPts; i++) {
        const d = i * mStep;
        const qs = path.wrap((cam.s0 != null ? cam.s0 : ((cam.s || 0) - 60)) + d);
        path.at(qs, tmpA);
        segPts[i] = { x: tmpA.x, y: tmpA.y + 0.65, z: tmpA.z, s: qs, own: d <= segLen };
      }

      const targets = (treeGrid && treeGrid.count && !cam.tunnel) ? camTargets(cam) : null;
      const cur = evalPose(cam, cam, segPts, segLen, mStep, true, targets);
      const curClean = !cur.behindSolid && cur.nearOk && !cur.wallHug && cur.treeRes.clear && cur.maxRunBlkS <= 0.70 && cur.visFrac >= 0.72;
      if (curClean) {
        cam.mask = cur.mask;
        cam.mStep = mStep;
        cam.dead = false;
        continue;
      }

      const sBase = cam.s != null ? cam.s : path.wrap((cam.s0 || 0) + segLen * 0.55);
      const scoreEval = (ev, sDist, sameSide, isCenter) => {
        const clean = !ev.behindSolid && ev.nearOk && !ev.wallHug && ev.treeRes.clear && ev.maxRunBlkS <= 0.70;
        let sc = (clean ? 5000 : 0)
          - (ev.behindSolid ? 3000 : 0)
          - (!ev.nearOk ? 1200 : 0)
          - (ev.wallHug ? 1800 * ev.wallFill : ev.wallFill * 250)
          + (ev.treeRes.clear ? 800 : (-260 * ev.treeRes.nearHits - 140 * ev.treeRes.frustumHits - 50 * ev.treeRes.rayHits))
          + ev.visFrac * 700
          - ev.maxRunBlkS * 260
          + Math.min(ev.colD, 4.0) * 35
          - sDist * 0.22
          - (sameSide ? 0 : 8)
          - (isCenter ? 280 : 0)
          - (ev.hgt > 6.4 ? (ev.hgt - 6.4) * 8 : 0);
        return sc;
      };

      let best = { pose: cam, ev: cur, score: scoreEval(cur, 0, true, false), moved: false };
      const sCands = [];
      const seenS = new Set();
      const pushS = st => {
        const key = Math.round(st);
        if (!seenS.has(key)) { seenS.add(key); sCands.push(st); }
      };
      const shifts = [0, -20, 20, -48, 48];
      for (let i = 0; i < shifts.length; i++) pushS(path.wrap(sBase + shifts[i]));
      if (!isFinish && cam.s0 != null) {
        for (const f of [0.30, 0.70]) pushS(path.wrap(cam.s0 + segLen * f));
      }
      const sides = [cam.side || 1, -(cam.side || 1)];
      const heights = cam.tunnel ? [2.2] : (path.walls ? [9.0, 11.4, 7.2, 5.6] : [4.4, 6.2, 8.8, 11.4]);

      let foundClean = false;
      for (let si = 0; si < sCands.length && !foundClean; si++) {
        const st = sCands[si];
        if (!cam.tunnel && inTunnel(st)) continue;
        if (path.bridgeMask && path.bridgeMask[Math.round(st / dsPath) % nPath]) continue;
        const a = path.at(st, {});
        path.edge(st, tmpE);
        const sDist = Math.abs(path.delta(sBase, st));
        for (let sideIdx = 0; sideIdx < sides.length && !foundClean; sideIdx++) {
          const side = sides[sideIdx];
          if (pit.zoneLen > 0 && pit.inZone(st) && pit.sign === side) continue;
          const w = side > 0 ? tmpE.wallL : tmpE.wallR;
          const setback = w - a.halfW;
          const prefOffs = cam.tunnel
            ? [null]
            : (setback < TRACKSIDE_CLEARANCE.TIGHT_SETBACK
              ? [Math.max(2.0, a.halfW - 1.5), null, 0]
              : [a.halfW + 0.7, a.halfW + 2.4, w - 1.65, 0]);
          for (let oi = 0; oi < prefOffs.length && !foundClean; oi++) {
            const pref = prefOffs[oi];
            const isCenter = pref === 0;
            if (isCenter && sideIdx > 0) continue;
            for (let hi = 0; hi < heights.length; hi++) {
              const rawH = isCenter ? Math.max(6.4, heights[hi]) : heights[hi];
              const pose = resolveTracksidePose(path, st, side, rawH, pref, {
                a, E: tmpE, tunnel: !!cam.tunnel, allowCenter: isCenter,
              });
              const ev = evalPose(pose, cam, segPts, segLen, mStep, false, targets);
              const sc = scoreEval(ev, sDist, side === cam.side, isCenter);
              if (sc > best.score + 5) {
                best = { pose, ev, score: sc, moved: true };
                if (!ev.behindSolid && ev.nearOk && !ev.wallHug && ev.treeRes.clear && ev.maxRunBlkS <= 0.65 && ev.visFrac >= 0.74 && !isCenter) {
                  foundClean = true;
                  break;
                }
              }
            }
          }
        }
      }

      if (best.moved) {
        cam.x = best.pose.x; cam.y = best.pose.y; cam.z = best.pose.z;
        cam.s = best.pose.s; cam.side = best.pose.side; cam.hgt = best.pose.hgt;
        cam.refinedMoved = true;
        movedCount++;
      }
      const finalEv = best.ev.mask ? best.ev : evalPose(best.pose, cam, segPts, segLen, mStep, true, targets);
      cam.mask = finalEv.mask;
      cam.mStep = mStep;
      const isDead = finalEv.behindSolid || finalEv.visFrac < 0.25;
      cam.dead = isDead;
      if (isDead) deadCount++;
    }

    const elapsedMs = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
    survey.refined = allCams.length;
    survey.refineMs = +elapsedMs.toFixed(2);
    survey.moved += movedCount;
    survey.dead = deadCount;
    survey.done = true;
    job = null;
    return {
      checked: allCams.length,
      moved: movedCount,
      dead: deadCount,
      prims: world.primsCount,
      refineMs: survey.refineMs,
    };
  }

  const director = {
    cams: trackCams,
    get camera() { return mode; },
    get mode() { return mode; },
    get focusId() { return focus ? focus.id : null; },
    get locked() { return lockId; },
    get onboardAvailable() { return canOnboard; },
    get onboardDisabledReason() { return onboardDisabledReason; },
    setOnboardAvailable(ok, reason = null) {
      canOnboard = !!ok;
      onboardDisabledReason = canOnboard ? null : (reason || 'Onboard camera unavailable: cockpit driver failed to load');
      if (!canOnboard) {
        if (mode === 'onboard') { mode = 'auto'; shot = null; }
        else if (shot && shot.onboard) shot = null;
      }
      return canOnboard;
    },
    syncOnboard() {
      if (shot && shot.onboard && typeof shot.syncPose === 'function' && focus && canOnboard) {
        return shot.syncPose(focus);
      }
      return false;
    },
    get shot() { return shot ? { type: shot.type, label: shot.label, onboard: !!shot.onboard, incident: !!shot.incident, kind: shot.kind || null, cam: shot.cam ? shot.cam.id : null, t: shotT, subject: focus ? focus.id : null } : null; },
    setCamera(name) {
      if (!CAMERA_MODES.includes(name)) return mode;
      if (name === 'onboard' && !canOnboard) return mode;
      if (name !== mode) { mode = name; incidentCar = null; incidentHoldT = 0; shot = null; }
      return mode;
    },
    setFocus(id) { lockId = id && byId.has(id) ? id : null; if (lockId) { const c = byId.get(lockId); incidentCar = null; incidentHoldT = 0; if (c !== focus) { focus = c; focusT = 0; shot = null; } } },
    setTrees(trees) {
      treeGrid = buildTreeGrid(trees, 40);
      applyTreesToCams();
      return { trees: treeGrid.count, moved: survey.treeMoved };
    },
    refineWithScene(opts) {
      return refineCamsAnalytic(opts || {});
    },
    auditTreeClearance() {
      const out = [];
      for (let i = 0; i < trackCams.length; i++) {
        const cam = trackCams[i];
        const r = evaluateCamTreeClearance(cam, camTargets(cam), treeGrid);
        out.push({ id: cam.id, clear: r.clear, minClearance: +r.minClearance.toFixed(2), nearHits: r.nearHits, frustumHits: r.frustumHits, rayHits: r.rayHits, moved: !!cam.treeMoved });
      }
      return out;
    },
    // o: { left, right, top, bottom } fractions of the picture covered from each edge, i.e. the one clear rectangle
    setSafeArea(o) {
      const l = clamp((o && o.left) || 0, 0, 0.8), r = clamp((o && o.right) || 0, 0, 0.8), t = clamp((o && o.top) || 0, 0, 0.8), b = clamp((o && o.bottom) || 0, 0, 0.8);
      // below about a third of the picture the cameras stop opening up: the subject is held as large as that allows
      const w = Math.max(0.3, 1 - l - r), h = Math.max(0.3, 1 - t - b);
      stageT.w = w; stageT.h = h;
      stageT.x = clamp(l + (1 - l - r) / 2, w / 2, 1 - w / 2); stageT.y = clamp(t + (1 - t - b) / 2, h / 2, 1 - h / 2);
      if (!o || stageSnap) {
        Object.assign(stage, stageT);
        springSet(stageS.x, stage.x); springSet(stageS.y, stage.y);
        springSet(stageS.w, stage.w); springSet(stageS.h, stage.h);
        stageSnap = false;
        if (shot && focus) shot.update(0, focus);
      }
    },
    get safeArea() { return { x: stage.x, y: stage.y, w: stage.w, h: stage.h, axis: [axX, axY], fov: camera.fov }; },
    pitOverhead: null,      // overhead is opt-in: the light boom covers the front wheel crews from above
    cutNow() { shot = null; },
    // tester from js/scenery/sight.js: start checking the camera positions against the real scenery
    survey(tester) {
      sight = tester; if (!sight) return;
      try { surveyFixed(); } catch (e) { console.warn('[director] survey', e); }
      job = { gen: surveyJob(), send: undefined };
    },
    // finish the survey now instead of over the next frames (tests, screenshots)
    surveyAll() { let guard = 5000; while (job && guard-- > 0) surveyStep(); applyTreesToCams(); return survey; },
    get surveyState() { return survey; },
    get sightTester() { return sight; },
    resized() { stageSnap = true; applyShift(true); if (shot && focus) shot.update(0, focus); },
    update(dt, info = {}) {
      reindex();
      if (job) { surveyStep(); if (!job && treeGrid && treeGrid.count) applyTreesToCams(); }
      const rdt = Math.min(Math.max(0, dt), 0.1);
      realClock += rdt;
      speedF = info.paused ? 0 : Math.max(0, info.speed == null ? 1 : info.speed);
      prevPhase = phase; phase = info.phase || 'racing'; lights = info.lights || 0;
      scRawPos = info.safetyCar || null; timed = !!info.timed;
      if (scRawPos) {
        const scW = 8.5 * clamp(Math.sqrt(Math.max(1, speedF)), 1, 2.0);
        if (!scSmoothOn || rdt <= 0) {
          spring3Set(scSpring, scRawPos.x, scRawPos.y || 0, scRawPos.z);
          scSmoothOn = true;
        } else {
          spring3Step(scSpring, scRawPos.x, scRawPos.y || 0, scRawPos.z, scW, rdt);
        }
        scM.x = scSpring.x; scM.y = scSpring.y; scM.z = scSpring.z;
        scPos = scM;
      } else {
        scPos = null;
        scSmoothOn = false;
      }
      if (rdt > 0) {
        stage.x = springStep(stageS.x, stageT.x, 7.0, rdt);
        stage.y = springStep(stageS.y, stageT.y, 7.0, rdt);
        stage.w = springStep(stageS.w, stageT.w, 7.0, rdt);
        stage.h = springStep(stageS.h, stageT.h, 7.0, rdt);
      }
      if (phase !== prevPhase) {
        if (phase === 'racing' && (prevPhase === 'grid' || prevPhase === 'formation') && !timed) sinceGreen = 0;
        if (phase === 'finished') finishT = 0;
        if (phase === 'grid' || prevPhase === 'grid') { if (!(phase === 'racing' && shot && shot.type === 'grid')) shot = null; }
      }
      const sdt = dt * (info.paused ? 0 : 1);
      sinceGreen += sdt * Math.max(1, speedF); raceT += sdt; if (finishT >= 0) finishT += sdt;
      // Detect newly-retired cars on track for Auto broadcast incident cuts (player always, top 10 or near player; cooldown prevents cut storms at 8x/16x)
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        if (!c) continue;
        if (c.out) {
          if (!seenOut.has(c.id)) {
            seenOut.add(c.id);
            if (!c.hidden) {
              let nearPlayer = false;
              for (let j = 0; j < cars.length; j++) {
                const p = cars[j];
                if (!p || p === c || !running(p)) continue;
                if (!(players.has(p.id) || p.isPlayer)) continue;
                if (Math.abs(path.delta(c.s || 0, p.s || 0)) <= 260) { nearPlayer = true; break; }
              }
              if (shouldCutToIncident({
                car: c, players, nearPlayer, speedF,
                realTime: realClock, lastIncidentCutRealT,
                phase, mode, locked: !!lockId,
              })) {
                incidentCar = c;
                incidentHoldT = 0;
                lastIncidentCutRealT = realClock;
                focus = c;
                focusT = 0;
                shot = null;
              }
            }
          }
        } else if (seenOut.has(c.id)) {
          seenOut.delete(c.id);
        }
      }
      if (incidentCar) {
        incidentHoldT += rdt;
        const maxHold = speedF > 4 ? 3.2 : 4.8;
        if (incidentCar.hidden || !incidentCar.out || mode !== 'auto' || lockId || incidentHoldT >= maxHold) {
          incidentCar = null;
          incidentHoldT = 0;
          shot = null;
        }
      }
      // events heat up a driver for a few seconds
      for (const [k, v] of heat) { const nv = v - sdt * 0.55; if (nv <= 0) heat.delete(k); else heat.set(k, nv); }
      // team orders (swap/hold) bring attention onto the player's cars immediately so position swaps are caught on air
      if (info.order === 'swap') {
        for (const pid of players) {
          const pc = byId.get(pid);
          if (running(pc)) heat.set(pid, Math.max(heat.get(pid) || 0, 5.2));
        }
      }
      const ev = info.events;
      if (ev && ev.length) {
        const key = (ev[0].t || 0) + ':' + (ev[0].type || '') + ':' + (ev[0].driverId || '');
        if (key !== lastEventKey) {
          for (const e of ev) {
            const k2 = (e.t || 0) + ':' + (e.type || '') + ':' + (e.driverId || '');
            if (k2 === lastEventKey) break;
            const isPlayerEv = e.driverId && (players.has(e.driverId) || (byId.get(e.driverId) && byId.get(e.driverId).isPlayer));
            const txt = String(e.text || '').toLowerCase();
            const isSwap = e.type === 'order' || e.type === 'swap' || txt.includes('lets ') || txt.includes('swap');
            const boost = (e.type === 'crash' || e.type === 'retire' || e.type === 'incident') ? 6.5
              : isSwap ? 5.5
              : (e.type === 'pit' && isPlayerEv) ? 5.2
              : e.type === 'overtake' ? 4.2
              : e.type === 'pit' ? 2.6
              : (e.type === 'penalty' && isPlayerEv) ? 3.5
              : 1.5;
            if (e.driverId && byId.has(e.driverId)) heat.set(e.driverId, Math.max(heat.get(e.driverId) || 0, boost));
          }
          lastEventKey = key;
        }
      }
      focusT += sdt;
      const before = focus;
      // Hold on the active incident cut; otherwise leader for start/finish, else best story
      if (incidentCar && !incidentCar.hidden) {
        focus = incidentCar;
      } else if (!lockId && !timed && (phase === 'grid' || sinceGreen < 9 || (phase === 'finished' && finishT < 14))) { const l = leader(); if (l !== focus) { focus = l; focusT = 0; } }
      else pickFocus(false);
      if (!focus) focus = cars[0];
      if (!focus) return;
      let need = !shot || firstFrame;
      if (!canOnboard && shot && shot.onboard) need = true;
      if (focus !== before && shot) {
        // a new subject: trackside and pit shots cut, a locked onboard or chase jumps to the new car, the helicopter swings over
        need = true;
      }
      let subCut = false;
      if (shot && !need) {
        shotT += dt;
        const ok = shot.update(dt, focus);
        subCut = !!shot.subCut;
        if (!ok && (shot.buildingBlocked || (!canOnboard && shot.onboard) || shotT >= 0.4)) need = true;
        else if (shot.type === 'incident' && (!focus.out || focus.hidden)) need = true;
        else if (mode === 'auto' && shot.type !== 'incident' && shotT > shot.max * (speedF > 2.5 ? 0.5 : 1)) need = true;
        else if (shot.type !== 'pit' && !shot.pitFollow && shot.type !== 'grid' && shot.type !== 'incident' && focus.inPit && pit.zoneLen > 0 && (mode === 'auto' || mode === 'tv') && shotT > 1.2 && speedF <= 4.5) need = true;
        else if ((shot.type === 'pit' || shot.pitFollow) && !focus.inPit && mode !== 'pit' && shotT > 1.5) need = true;
        else if (shot.pitFollow && !focus.inPit && mode === 'pit' && shotT > 1.5) need = true;
        else if (shot.type !== 'pit' && shot.type !== 'incident' && atService(focus)) need = true;
        else if (shot.type === 'pit' && focus.inPit && !parked(focus) && !atService(focus) && pit.zoneLen > 0 && mode !== 'onboard') need = true;
        else if (mode === 'chase' && shot.type === 'chase' && parked(focus) && pit.zoneLen > 0) need = true;
        else if (mode === 'heli' && shot.type === 'heli' && ((focus.garage && (focus.gar || 0) > 0.6) || focus.inPit) && pit.zoneLen > 0) need = true;
        else if (shot.standIn && shotT > (shot.heliStandIn ? 1.2 : 0.6) && (mode === 'heli' ? (!heliParked(focus) && (!shot.heliStandIn || (!inTunnel(focus.s) && !!findClearHeliStart(focus, speedF > 4.5)))) : !parked(focus))) need = true;
        else if (shot.type === 'grid' && phase !== 'grid' && sinceGreen > 3.2) need = true;
        else if (shot.type === 'heli' && shot.wide !== (speedF > 4.5) && mode !== 'heli' ) need = true;
        else if (shot.cover && shotT > 2.2 && (coverT += dt) > 0.3) { coverT = 0; if (seeingCam(focus)) need = true; }
      }
      if (need) { cut(focus); firstFrame = false; }
      director.cut = need || subCut;
    },
    cut: false,
  };
  return director;
}
