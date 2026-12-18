// How a car moves in the pit lane. Pure math: no DOM, no Three.js, runs under Node.
// A car goes where its nose points: its rear axle never moves sideways, it does not turn while it stands, and its
// front wheels have a lock. Everything that drives a car through the pit lane (js/ai.js pitStep, the player's stop in
// js/drive/pit.js, the watched sessions in js/race) takes its path across the lane and its heading from here.
//
// Frame: forward is (sin h, cos h) in (x, z), left is (cos h, -sin h), +d is left of the centreline, +h turns left.

export const CAR = Object.freeze({
  wheelbase: 3.40,      // js/drive/physics/config.js SPEC_2026
  rear: 1.564,          // centre of the car to the rear axle
  lock: 0.36,           // road-wheel lock, rad
  halfL: 2.725,
  halfW: 0.95,
});
const WB = CAR.wheelbase, REAR = CAR.rear;

export const TURN_R = 11;                 // tightest radius of the curve into and out of a box (the car can turn 9 m)
export const TURN_V = 12;                 // m/s through that curve: 1.3 g
export const BEND_A = 11;                 // m/s^2 sideways where the pit lane itself bends
export const IN_END = 2.5;                // the curve into a box ends this far before the marks: the car arrives straight
export const OUT_START = 0.5;             // the curve out of a box starts after this much straight
export const K_TIGHT = 1 / 9.6;           // tightest path across the lane: the curve into and out of a box
/**
 * Tightest path across the lane a car may be asked for at speed v while it follows the lane. kBend is the bend of
 * the lane itself there: together they stay inside what a car has (grip that grows with speed, a turning circle),
 * and across the lane it never yaws faster than 0.6 rad/s (the lane's ramps have corners; the car rounds them).
 */
export const laneK = (v, kBend = 0) => {
  const vv = Math.max(1, v * v);
  return clamp(Math.min(K_TIGHT * 1.1 - kBend, (16 + 0.011 * vv) / vv - kBend, 0.6 / Math.max(1, v)), 0.012, K_TIGHT);
};
const SLOPE_MAX = 0.58;                   // tan 30 deg across the lane
const K_FOLLOW = Math.tan(0.62) / WB;     // most heading change per metre of travel: a pit lane that bends tighter than the lock (the inside of a hairpin) is still driven, not slid

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrapPi = (a) => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };

/** Length of the S curve that moves a car `across` metres sideways without a turn tighter than TURN_R. */
export const turnLen = (across) => clamp(Math.sqrt(5.7735 * Math.abs(across) * TURN_R), 6, 32);
/** 0..1 with no slope and no curvature at either end. */
export const ease5 = (t) => { t = clamp(t, 0, 1); return t * t * t * (10 - 15 * t + 6 * t * t); };

/**
 * Where a car in the pit lane should be across the track at s: in the fast lane, or on the curve into or out of
 * its box. pit = { phase: 'in' | 'stop' | 'out', box: { s, d }, outS, outD? }; dNow is where the car is.
 */
export function pitAim(path, pit, s, dNow) {
  const P = path.pit, lane = P.laneD(s);
  if (pit.phase === 'in') {
    let base = lane;
    if (base == null) {
      const toEntry = path.delta(s, P.entryS), entryD = toEntry >= 0 && toEntry < 120 ? P.laneD(P.entryS) : null;
      base = entryD != null ? entryD : dNow;
    }
    const toBox = path.delta(s, pit.box.s);
    const laneAtBox = P.laneD(pit.box.s);
    const len = turnLen(pit.box.d - (laneAtBox != null ? laneAtBox : base));
    if (toBox >= len + IN_END) return base;
    const aim = base + (pit.box.d - base) * ease5(1 - (toBox - IN_END) / len);
    // nearer its box line than the curve asks (it queued behind its team-mate, it was pushed): it does not swing back out
    return Math.abs(dNow - pit.box.d) < Math.abs(aim - pit.box.d) ? dNow : aim;
  }
  if (pit.phase === 'out') {
    const from = pit.outD != null ? pit.outD : pit.box.d;
    const base = lane != null ? lane : from;
    const gone = path.delta(pit.outS, s);
    if (gone <= -2) return base;
    const laneAtOut = P.laneD(pit.outS);
    const len = turnLen(from - (laneAtOut != null ? laneAtOut : base));
    return from + (base - from) * ease5((gone - OUT_START) / len);
  }
  return pit.box.d;
}
/** True where the path into or out of the box is curved: the car takes it at TURN_V. */
export function inTurn(path, pit, s) {
  const P = path.pit;
  if (pit.phase === 'in') {
    const laneAtBox = P.laneD(pit.box.s);
    if (laneAtBox == null) return false;
    const toBox = path.delta(s, pit.box.s);
    return toBox < turnLen(pit.box.d - laneAtBox) + IN_END && toBox > 0;
  }
  if (pit.phase === 'out') {
    const from = pit.outD != null ? pit.outD : pit.box.d, laneAtOut = P.laneD(pit.outS);
    if (laneAtOut == null) return false;
    const gone = path.delta(pit.outS, s);
    return gone > -2 && gone < OUT_START + turnLen(from - laneAtOut);
  }
  return false;
}
/** Metres before the box at which the curve into it begins. */
export function turnInStart(path, box) {
  const laneAtBox = path.pit.laneD(box.s);
  return IN_END + (laneAtBox != null ? turnLen(box.d - laneAtBox) : 0);
}

/**
 * Moves a car across the lane towards its aim while it travels ds metres: st.d is where it is, st.m its slope
 * (metres sideways per metre forward). aim0 and aim1 are the aim at the start and the end of the step, kMax the
 * tightest path it may take (K_TIGHT on the curve into a box, laneK(v) along the lane).
 * A standing car does not move sideways; a moving one is never asked for a tighter turn than it has.
 */
export function steerAcross(st, aim0, aim1, ds, kMax = K_TIGHT) {
  if (!(ds > 1e-6)) return st.d;
  const kStop = kMax * 0.7;
  const off = aim0 - st.d, a = Math.abs(off);
  const want = (aim1 - aim0) / ds + (off < 0 ? -1 : 1) * Math.min(a / ds, Math.sqrt(2 * kStop * a));
  const m0 = st.m || 0, dm = kMax * ds;
  st.m = clamp(clamp(want, m0 - dm, m0 + dm), -SLOPE_MAX, SLOPE_MAX);
  return st.d + st.m * ds;
}

/**
 * Heading of a car after its centre moved by (dx, dz): the rear axle follows the centre without sliding sideways
 * (exact for a straight step of any length), and no faster than the steering lock allows. A car that did not move
 * keeps its heading. out.steer is the front-wheel angle the step needed, out.moved the distance.
 */
export function followHeading(h, dx, dz, out) {
  const len = Math.hypot(dx, dz);
  if (out) out.moved = len;
  if (!(len > 5e-4)) return h;
  const psi = wrapPi(h - Math.atan2(dx, dz));                 // nose against the direction of travel
  let turn = 2 * Math.atan(Math.tan(psi / 2) * Math.exp(-len / REAR)) - psi;
  const fwd = len * Math.abs(Math.cos(psi + turn / 2)), most = fwd * K_FOLLOW;
  turn = clamp(turn, -most, most);
  if (out && fwd > 1e-4) out.steer = Math.atan(WB * turn / fwd) * (Math.cos(psi) < 0 ? -1 : 1);
  return wrapPi(h + turn);
}

/**
 * Heading of a car shown in a pit lane whose position comes from somewhere else (the watched sessions). It is carried
 * from frame to frame in st = { on, h, x, z, steer } and follows the way the car moves, like followHeading. laneH is
 * the direction of the lane there, yaw0 the car's yaw against it as it enters the lane (or after a cut), reach the
 * most it can have moved since the last frame. st.steer is the front-wheel angle that motion takes.
 */
export function shownHeading(st, x, z, laneH, yaw0 = 0, reach = 4) {
  if (!st.on || !(Math.hypot(x - st.x, z - st.z) <= reach)) { st.on = true; st.h = wrapPi(laneH + yaw0); st.steer = 0; }
  else st.h = followHeading(st.h, x - st.x, z - st.z, st);
  st.x = x; st.z = z;
  // never across the lane: whatever moved it, a car in the pit lane points down the lane or along its curve into a box
  const rel = wrapPi(st.h - laneH);
  if (Math.abs(rel) > SHOWN_MAX) st.h = wrapPi(laneH + (rel < 0 ? -SHOWN_MAX : SHOWN_MAX));
  return st.h;
}
const SHOWN_MAX = 0.75;

// ------------------------------------------------------------------------------------------------
// Garages (the watched practice and qualifying sessions). Local frame of a garage: x along the pit lane in the
// direction of travel, y from the parked car towards the lane, yaw the nose against the lane direction
// (PI / 2: facing out of the garage, 0: along the lane). Positions are those of the car's centre.
//
// A car comes out under its own power: straight out of the door, then one arc on its lock into the fast lane.
// It goes back in the way a racing car is put away: it stops on the apron ahead of its door and is rolled back on
// its rear wheels, nose swinging round, then straight in. Neither path moves the rear axle sideways.

export const LEAVE_R = 9.6;               // rear-axle radius of the arc out of the garage: just inside the lock
export const LEAVE_V = 8.5;               // m/s on that arc and for the first metres of the lane: 0.8 g on the arc
export const LEAVE_ACC = 4.5;             // m/s^2 out of the garage
export const LEAVE_SLOW = 34;             // m of pit lane after its marks over which the model keeps to LEAVE_V
export const LEAVE_HOLD = 0.9;            // s between the call and the model's car moving off its marks
export const LEAVE_LEAD = 1.2;            // s the car that is shown sets off before the model's car is seen to move: it has 12 m more to go
export const LEAVE_WAIT = 6.0;            // m out of its garage a car may come while the model's car has not moved off: its nose stays out of the fast lane
export const PUSH_R = 3.0;                // radius the rear axle rolls back on while the nose swings round
export const PUSH_TIME = 6.5;             // s to roll a car back into its garage
export const GARAGE_AHEAD = PUSH_R + REAR;      // a car stops on the apron this far past the middle of its door
export const GARAGE_CLEAR = 1.4;          // half-width of the strip either motion sweeps where it crosses the door line

/** The drive out: straight out of the garage, one arc into the fast lane `across` metres away. */
export function garageLeave(across) {
  const R = Math.min(LEAVE_R, Math.max(4, across + REAR - 0.4)), a = across + REAR - R, len = a + R * Math.PI / 2;
  return {
    len, ahead: R + REAR, R, straight: a,
    /** sigma: metres the rear axle has rolled. */
    at(sigma, out = {}) {
      const g = clamp(sigma, 0, len);
      if (g <= a) { out.x = 0; out.y = g; out.yaw = Math.PI / 2; out.steer = 0; return out; }
      const f = (g - a) / R, sf = Math.sin(f), cf = Math.cos(f);
      out.x = R * (1 - cf) + REAR * sf; out.y = -REAR + a + R * sf + REAR * cf; out.yaw = Math.PI / 2 - f;
      out.steer = g < len ? Math.atan(WB / R) : 0;
      return out;
    },
  };
}
/**
 * How far out of its garage the shown car may be while the model's car has moved `moved` metres off its marks
 * (base: the shown car's place on its path that corresponds to those marks). Until the model's car is really under way
 * the shown car waits with its nose out of the fast lane.
 */
export const leaveCap = (base, moved) => (moved >= 1 ? Infinity : LEAVE_WAIT + (base + 1 - LEAVE_WAIT) * clamp(moved, 0, 1));
/**
 * One frame of the drive out. g = { w, v, base, len }: metres rolled and speed of the car that is shown, its place on
 * its path that corresponds to the model car's marks, and the length of its path to the fast lane. wm, vm: where the
 * model's car is on the same scale (the two paths meet in the fast lane) and its speed. The shown car set off
 * earlier and has further to go: it runs the model's own speeds and closes what is left with a little more.
 */
export function leaveStep(g, wm, vm, dt) {
  const cap = leaveCap(g.base, wm - g.base);
  if (wm > cap) { wm = cap; if (g.w > cap - 1) g.late = true; }      // it had to wait for the model's car: it has ground to make up
  const gap = wm - g.w, more = g.late ? (g.w >= g.len ? 4 : 1.5) : 0.8;
  const want = Math.max(0, Math.min(vm + 2 * gap, Math.max(vm, LEAVE_V) + Math.min(more, 2 * Math.max(0, gap))));
  g.v += clamp(want - g.v, -7 * dt, (g.v < LEAVE_V ? (g.late ? 6.5 : LEAVE_ACC) : 11) * dt);
  g.w += g.v * dt;
  return gap;
}
/**
 * The roll back: the car stands on its box line GARAGE_AHEAD past the middle of its door, `depth` metres out from
 * where it parks; it rolls back in an arc on its rear wheels, then straight in.
 */
export function garagePush(depth) {
  const r = Math.min(PUSH_R, Math.max(0.5, depth - 0.2)), arc = r * Math.PI / 2, len = arc + depth - r + REAR;
  return {
    len, ahead: r + REAR, r,
    at(sigma, out = {}) {
      const g = clamp(sigma, 0, len);
      let rx, ry, hx, hy;
      if (g <= arc) { const p = g / r; hx = Math.cos(p); hy = Math.sin(p); rx = r - r * hy; ry = depth - r + r * hx; out.yaw = p; out.steer = -CAR.lock; }
      else { hx = 0; hy = 1; rx = 0; ry = depth - r - (g - arc); out.yaw = Math.PI / 2; out.steer = 0; }
      out.x = rx + REAR * hx; out.y = ry + REAR * hy;
      return out;
    },
  };
}
