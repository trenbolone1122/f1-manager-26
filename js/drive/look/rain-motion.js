// Pure airflow, velocity, and monotone droplet-phase integration for 3D rain streaks,
// cockpit/onboard visor droplets, and 3D car-surface water beads.
//
// Core physical invariant:
//   Airflow relative to the car comes strictly from car velocity (speed and direction),
//   never from acceleration, velocity deltas, or an overshooting smoother.
//   Droplet streak phases are integrated monotonically per step (phase += simDt * rate(v))
//   rather than evaluated as (totalTime * rate(v)), eliminating braking phase reversal.

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

const STANDSTILL_DEADBAND_MPS = 0.5;
const FLOW_RAMP_SPAN_MPS = 2.5;
const MAX_SIM_SPEED = 16;

// Compute signed flow direction in [-1, +1] from signed forward airspeed (m/s).
//   > +0.5 m/s: ramps smoothly 0 -> +1 (forward airflow toward visor / rear of car)
//   [-0.5, +0.5]: 0 (standstill deadband so parking jitter never flickers direction)
//   < -0.5 m/s: ramps smoothly 0 -> -1 (reverse airflow only when genuinely reversing)
export function signedFlowDirection(signedSpeed) {
  const v = Number.isFinite(signedSpeed) ? signedSpeed : 0;
  if (v >= STANDSTILL_DEADBAND_MPS) {
    return clamp((v - STANDSTILL_DEADBAND_MPS) / FLOW_RAMP_SPAN_MPS, 0, 1);
  }
  if (v <= -STANDSTILL_DEADBAND_MPS) {
    return -clamp((-v - STANDSTILL_DEADBAND_MPS) / FLOW_RAMP_SPAN_MPS, 0, 1);
  }
  return 0;
}

// Extract exact signed 3D world velocity (m/s) and signed forward airspeed (m/s) from a focus car.
// Supports both drive-mode cars (focus.w = physics body with vx/vy/vz/u/h) and watch-mode cars ({ h, v }).
export function extractFocusVelocity(focus, out = { vx: 0, vy: 0, vz: 0, signedSpeed: 0, absSpeed: 0, valid: false }) {
  out.vx = 0;
  out.vy = 0;
  out.vz = 0;
  out.signedSpeed = 0;
  out.absSpeed = 0;
  out.valid = false;
  if (!focus) return out;

  const w = focus.w || null;
  const h = Number.isFinite(focus.h) ? focus.h : (w && Number.isFinite(w.h) ? w.h : 0);
  const fx = Math.sin(h);
  const fz = Math.cos(h);

  if (w && Number.isFinite(w.vx) && Number.isFinite(w.vz)) {
    const vx = w.vx;
    const vy = Number.isFinite(w.vy) ? w.vy : 0;
    const vz = w.vz;
    const horiz = Math.hypot(vx, vz);
    const u = Number.isFinite(w.u) ? w.u : (vx * fx + vz * fz);
    if (horiz < 0.04 && Math.abs(u) < 0.04) {
      out.valid = true;
      return out;
    }
    out.vx = vx;
    out.vy = vy;
    out.vz = vz;
    out.signedSpeed = u;
    out.absSpeed = horiz;
    out.valid = true;
    return out;
  }

  if (Number.isFinite(focus.vx) && Number.isFinite(focus.vz)) {
    const vx = focus.vx;
    const vy = Number.isFinite(focus.vy) ? focus.vy : 0;
    const vz = focus.vz;
    const horiz = Math.hypot(vx, vz);
    const u = Number.isFinite(focus.u) ? focus.u : (vx * fx + vz * fz);
    if (horiz < 0.04 && Math.abs(u) < 0.04) {
      out.valid = true;
      return out;
    }
    out.vx = vx;
    out.vy = vy;
    out.vz = vz;
    out.signedSpeed = u;
    out.absSpeed = horiz;
    out.valid = true;
    return out;
  }

  if (Number.isFinite(focus.v)) {
    const rawV = focus.v;
    const signed = focus.reverse ? -Math.abs(rawV) : (Number.isFinite(focus.u) ? focus.u : rawV);
    const absV = Math.abs(signed);
    if (absV < 0.04) {
      out.valid = true;
      return out;
    }
    out.vx = fx * signed;
    out.vy = 0;
    out.vz = fz * signed;
    out.signedSpeed = signed;
    out.absSpeed = absV;
    out.valid = true;
    return out;
  }

  return out;
}

// Dimensionally consistent camera-cut distance check scaled by watch-mode simSpeed (1..16x)
// so fast-forwarding at 16x never triggers false camera cuts.
export function isRainCameraCut(prevPos, camPos, dt, simSpeed = 1) {
  if (!prevPos || !camPos) return true;
  const sp = clamp(Number.isFinite(simSpeed) ? simSpeed : 1, 1, MAX_SIM_SPEED);
  const frameDt = clamp(Number.isFinite(dt) ? dt : (1 / 60), 0.016, 0.25);
  const maxStep = Math.max(30, 125 * frameDt * sp);
  const dx = camPos.x - prevPos.x;
  const dy = camPos.y - prevPos.y;
  const dz = camPos.z - prevPos.z;
  return (dx * dx + dy * dy + dz * dz) > (maxStep * maxStep);
}

// -----------------------------------------------------------------------------
// 1. 3D falling rain streak camera-velocity & sim-clock resolver (rain.js)
// -----------------------------------------------------------------------------
const STATIONARY_SHOTS = new Set(['tv', 'trackside', 'grid', 'pit', 'finish']);
const CAR_ATTACHED_SHOTS = new Set(['onboard', 'cockpit', 'tcam', 'hood', 'nose', 'chase']);

export function createRainCamVelState() {
  return {
    vx: 0,
    vy: 0,
    vz: 0,
    prevX: 0,
    prevY: 0,
    prevZ: 0,
    hasPrev: false,
    simDt: 0,
    focusTmp: { vx: 0, vy: 0, vz: 0, signedSpeed: 0, absSpeed: 0, valid: false },
  };
}

export function resolveRainCameraVelocity(state, opts = {}) {
  const paused = !!opts.paused;
  const rawDt = clamp(Number.isFinite(opts.dt) ? opts.dt : 0, 0, 0.25);
  const simSpeed = clamp(Number.isFinite(opts.speed) ? opts.speed : 1, 0, MAX_SIM_SPEED);
  const simDt = paused ? 0 : Math.min(rawDt * simSpeed, 0.35);
  state.simDt = simDt;

  const camPos = opts.camPos || { x: 0, y: 0, z: 0 };
  const shot = opts.shot || null;
  const shotType = shot && typeof shot.type === 'string' ? shot.type : '';
  const isOnboard = !!(opts.onboard || (shot && (shot.onboard || shotType === 'onboard' || shotType === 'cockpit' || shotType === 'tcam' || shotType === 'hood' || shotType === 'nose')));
  const isCarAttached = isOnboard || CAR_ATTACHED_SHOTS.has(shotType);
  const isStationary = !isCarAttached && STATIONARY_SHOTS.has(shotType);

  const fv = extractFocusVelocity(opts.focus, state.focusTmp);
  const cut = !!opts.cut || !state.hasPrev || isRainCameraCut(
    { x: state.prevX, y: state.prevY, z: state.prevZ },
    camPos,
    rawDt,
    Math.max(1, simSpeed)
  );

  if (isCarAttached && fv.valid) {
    // Car-attached cameras (cockpit, T-cam, chase) use exact physical car velocity directly:
    // zero braking head-bob bias, zero chase-spring overshoot, zero 16x magnification.
    if (!paused || cut || !state.hasPrev) {
      state.vx = fv.vx;
      state.vy = fv.vy;
      state.vz = fv.vz;
    }
    state.prevX = camPos.x;
    state.prevY = camPos.y;
    state.prevZ = camPos.z;
    state.hasPrev = true;
    return state;
  }

  if (isStationary) {
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    state.prevX = camPos.x;
    state.prevY = camPos.y;
    state.prevZ = camPos.z;
    state.hasPrev = true;
    return state;
  }

  // Moving non-attached camera (heli / free): finite-difference divided by real sim elapsed time
  // with strictly convex first-order smoothing (cannot overshoot through zero).
  if (!state.hasPrev || cut) {
    if (fv.valid && shotType === 'heli') {
      state.vx = fv.vx;
      state.vy = 0;
      state.vz = fv.vz;
    } else {
      state.vx = 0;
      state.vy = 0;
      state.vz = 0;
    }
    state.prevX = camPos.x;
    state.prevY = camPos.y;
    state.prevZ = camPos.z;
    state.hasPrev = true;
    return state;
  }

  if (!paused && rawDt > 1e-4 && simSpeed > 1e-4) {
    const effDt = rawDt * simSpeed;
    const tx = clamp((camPos.x - state.prevX) / effDt, -120, 120);
    const ty = clamp((camPos.y - state.prevY) / effDt, -60, 60);
    const tz = clamp((camPos.z - state.prevZ) / effDt, -120, 120);
    const alpha = 1 - Math.exp(-rawDt * 14);
    state.vx += (tx - state.vx) * alpha;
    state.vy += (ty - state.vy) * alpha;
    state.vz += (tz - state.vz) * alpha;
    state.prevX = camPos.x;
    state.prevY = camPos.y;
    state.prevZ = camPos.z;
  } else if (!paused) {
    state.prevX = camPos.x;
    state.prevY = camPos.y;
    state.prevZ = camPos.z;
  }

  return state;
}

// -----------------------------------------------------------------------------
// 2. Screen-space helmet visor / onboard lens droplet integrator (lensrain.js)
// -----------------------------------------------------------------------------
export function createVisorRainState() {
  return {
    simTime: 0,
    gravPhase: 0,
    aeroPhase: 0,
    vSmooth: 0,
    speedNorm: 0,
    flowDir: 0,
    aeroRate: 0,
    focusTmp: { vx: 0, vy: 0, vz: 0, signedSpeed: 0, absSpeed: 0, valid: false },
  };
}

export function stepVisorDropletState(state, opts = {}) {
  const paused = !!opts.paused;
  const cut = !!opts.cut;
  const rawDt = clamp(Number.isFinite(opts.dt) ? opts.dt : 0, 0, 0.1);
  const simSpeed = clamp(Number.isFinite(opts.speed) ? opts.speed : 1, 0, MAX_SIM_SPEED);
  const simDt = paused ? 0 : Math.min(rawDt * simSpeed, 0.25);

  let vSigned = 0;
  if (Number.isFinite(opts.signedSpeed)) {
    vSigned = opts.signedSpeed;
  } else if (opts.focus) {
    const fv = extractFocusVelocity(opts.focus, state.focusTmp);
    vSigned = fv.valid ? fv.signedSpeed : (Number.isFinite(opts.carSpeed) ? opts.carSpeed : 0);
  } else if (Number.isFinite(opts.carSpeed)) {
    vSigned = opts.carSpeed;
  }

  // First-order convex filter: mathematically cannot overshoot through zero during heavy braking.
  if (!paused || cut) {
    const k = cut ? 1 : (1 - Math.exp(-rawDt * 6));
    state.vSmooth += (vSigned - state.vSmooth) * k;
    if (Math.abs(vSigned) < 0.04 && Math.abs(state.vSmooth) < 0.04) state.vSmooth = 0;
  }

  const absV = Math.abs(state.vSmooth);
  const speedNorm = clamp(absV / 78, 0, 1);
  const flowDir = signedFlowDirection(state.vSmooth);
  const aeroMag = clamp(absV / 78, 0, 1.35);
  const aeroRate = flowDir * (0.45 + 2.10 * aeroMag);

  state.speedNorm = speedNorm;
  state.flowDir = flowDir;
  state.aeroRate = aeroRate;

  if (simDt > 0) {
    state.simTime += simDt;
    state.gravPhase += simDt;
    state.aeroPhase += simDt * aeroRate;
  }
  if (cut && Math.abs(state.aeroPhase) > 50000) {
    state.aeroPhase = 0;
  }

  return state;
}

// -----------------------------------------------------------------------------
// 3. 3D car paint, wing mirror & helmet visor water-bead integrator (materials.js / paint.js)
// -----------------------------------------------------------------------------
export function createCarWaterBeadsState() {
  return {
    gravPhase: 0,
    aeroPhase: 0,
    rollClock: 0,
    vSmooth: 0,
    absSpeed: 0,
    flowDir: 0,
    aeroRate: 0,
  };
}

export function stepCarWaterBeadsState(state, opts = {}) {
  const paused = !!opts.paused;
  const cut = !!opts.cut;
  const rawDt = clamp(Number.isFinite(opts.dt) ? opts.dt : 0, 0, 0.1);
  const simSpeed = clamp(Number.isFinite(opts.speed) ? opts.speed : 1, 0, MAX_SIM_SPEED);
  const simDt = paused ? 0 : Math.min(rawDt * simSpeed, 0.25);
  const rain = clamp(Number.isFinite(opts.rain) ? opts.rain : 0, 0, 1);
  const vSigned = Number.isFinite(opts.signedSpeed)
    ? opts.signedSpeed
    : (Number.isFinite(opts.carSpeed) ? opts.carSpeed : 0);

  if (!paused || cut) {
    const k = cut ? 1 : (1 - Math.exp(-rawDt * 6));
    state.vSmooth += (vSigned - state.vSmooth) * k;
    if (Math.abs(vSigned) < 0.04 && Math.abs(state.vSmooth) < 0.04) state.vSmooth = 0;
  }

  const absV = Math.abs(state.vSmooth);
  const flowDir = signedFlowDirection(state.vSmooth);
  const rainFactor = 0.50 + 0.50 * rain;
  const aeroMag = clamp(absV / 78, 0, 1.35);
  const aeroRate = flowDir * rainFactor * (0.55 + 2.45 * aeroMag);

  state.absSpeed = absV;
  state.flowDir = flowDir;
  state.aeroRate = aeroRate;

  if (simDt > 0) {
    state.gravPhase += simDt * rainFactor;
    state.aeroPhase += simDt * aeroRate;
    if (rain > 0.02) {
      state.rollClock += simDt * (0.35 + 0.65 * rain);
    }
  }

  return state;
}
