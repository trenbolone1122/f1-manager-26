// Driving assists for keyboard, gamepad, and steering-wheel users.
// - Steering speed sensitivity, progressive lock, and counter-steer stabilization (off at level 0)
// - Traction control levels 0 (off) / 1 (medium) / 2 (full) based on real rear slip ratio & yaw slide
// - Brake assist (level 2 target-speed braking / traffic spacing; ABS itself lives in brakes.js at level >= 1)
// Setting { steering: 0, braking: 0, traction: 0, gears: 'manual', aero: 'manual' } disables all assists cleanly.

import { G, SPEC_2026, HALF_RHO, clamp, lerp } from './config.js';
import { ackermannOffset } from '../steering-geometry.js';
export { ackermannOffset };

const S = SPEC_2026;

/**
 * Largest useful front wheel steer angle at speed `v` for assist level `level`.
 * Matches legacy `car.steerLimit(v, level)` contract used by autopilot and keyboard steering.
 */
export function computeSteerLimit(v, level, perfMu, gripNow, mass, dfScale = 1) {
  if (level === 0) return S.steerLock; // wheel users get full 1:1 rack lock
  // Match the car's corner-mode aero load, not the stock floor and wings.
  const dfCorner = HALF_RHO * (S.aero.ClAFloor + S.aero.ClAWingCorner) * v * v * dfScale;
  const aLat = perfMu * gripNow * (G + dfCorner / Math.max(mass, 400));
  const kMax = aLat / Math.max(v * v, 25);
  // Both axles carry slip in a corner. The rack supplies the geometric turn
  // plus the difference in slip, not another full tyre angle on top of it.
  // Reserve some front authority for turn-in, before the rear takes its set.
  const slipReserve = S.tyre.alphaPeakF - S.tyre.alphaPeakR * (level === 1 ? 0.54 : 0.62);
  return Math.min(S.steerLock, S.wheelbase * kMax + slipReserve);
}

/**
 * Step steering state for keyboard, gamepad and wheel users.
 *
 * Level 0: raw 1:1 rack (wheel users).
 * Level >= 1: the key or stick asks for a share of the speed-sensitive lock, and the front wheels are then kept
 * inside the tyre's working window around the direction the front axle is actually travelling:
 *   - a full press can ask for peak front grip, never for the plough beyond it, so holding a key through a fast
 *     corner gives the tightest line the car can hold instead of scrubbing wide;
 *   - when the rear steps out, the window follows the slide (the wheels turn into it on their own) and, while the yaw
 *     is still feeding the slide, moves on to opposite lock in proportion to how far past its peak the rear axle is.
 * The road-wheel angle is slew limited so the aid moves the rack like a quick pair of hands, never instantly.
 */
export function evalSteering(state, dt, p) {
  const {
    steerIn, speed, u, w, r, level, steerLimitVal,
    lineSteer, lineSteerWeight,
  } = p;

  const target = clamp(steerIn || 0, -1, 1);
  if (level === 0) {
    // Raw wheel/direct steering with negligible lag
    state.steer = target;
  } else {
    const away = Math.abs(target) > Math.abs(state.steer) && target * state.steer >= 0;
    const rate = away ? lerp(7.5, 4.2, clamp(speed / 85, 0, 1)) : 10.0;
    state.steer += clamp(target - state.steer, -rate * dt, rate * dt);
  }

  let delta = state.steer * steerLimitVal;

  if (level >= 2 && lineSteer != null) {
    const wgt = lineSteerWeight ?? 0.5;
    delta = lerp(delta, clamp(lineSteer, -S.steerLock, S.steerLock), wgt);
  }

  if (level >= 1) {
    const prev = Number.isFinite(state.steerAngle) ? state.steerAngle : 0;
    let sat = 0;
    if (speed > 6 && u > 3) {
      const uu = Math.max(u, 5);
      const thetaF = Math.atan2(w + S.a * r, uu);       // heading of the front axle's travel, car frame (+ = left)
      const rearAlpha = Math.atan2(w - S.b * r, uu);    // rear axle slip angle (rear wheels are not steered)
      const aMax = S.tyre.alphaPeakF * (level >= 2 ? 0.96 : 1.04);
      let lo = thetaF - aMax, hi = thetaF + aMax;

      // Ease off the steering stop as the rear starts to run wide, rather
      // than waiting for a breakaway and then having to catch it at full lock.
      // Yaw in excess of the turn produced by tyre force is building sideslip.
      // Leave the driver free to unwind or countersteer at any point.
      const slipGrowth = Math.max(0, Math.sign(r) * (r - (state.ay || 0) / uu));
      const rearDemand = Math.abs(rearAlpha) + Math.min(0.025, 0.055 * slipGrowth);
      const excess = rearDemand - S.tyre.alphaPeakR * (level >= 2 ? 0.62 : 0.72);
      if (excess > 0 && r * rearAlpha < -0.004) {
        const g = clamp(excess / (S.tyre.alphaPeakR * (level >= 2 ? 0.60 : 0.70)), 0, 1);
        const kStab = level >= 2 ? 0.95 : 0.70;
        if (rearAlpha < 0) hi = lerp(hi, thetaF - aMax * kStab, g);
        else lo = lerp(lo, thetaF + aMax * kStab, g);
      }
      lo = clamp(lo, -S.steerLock, S.steerLock);
      hi = clamp(hi, -S.steerLock, S.steerLock);
      if (lo > hi) lo = hi = (lo + hi) * 0.5;
      const blend = clamp((speed - 6) / 8, 0, 1);
      const want = clamp(delta, lo, hi);
      // How far the driver is asking past what the front tyres can give, in the direction of the turn (0..1).
      // Traction control reads it to ease the power while the nose is washing wide.
      // Front travel can point out of the turn under power. Measure
      // rejected lock along the input, not the sign of that travel.
      sat = clamp((delta - want) * Math.sign(delta) / aMax, 0, 1) * blend;
      delta = lerp(delta, want, blend);
    }
    state.steerSat = sat;
    // Rack slew limit (road-wheel rad/s): quick hands, not a teleporting wheel
    const slew = (level >= 2 ? 3.6 : 3.2) * dt;
    delta = prev + clamp(delta - prev, -slew, slew);
  }

  else state.steerSat = 0;

  return clamp(delta, -S.steerLock, S.steerLock);
}

/** Write per-wheel steer angles including static front/rear toe. */
export function applyWheelSteerAngles(wheels, delta) {
  const dFL = delta + ackermannOffset(delta, true) - S.toeF;
  const dFR = delta + ackermannOffset(delta, false) + S.toeF;
  wheels[0].steerAngle = clamp(dFL, -S.steerLock * 1.08, S.steerLock * 1.08);
  wheels[1].steerAngle = clamp(dFR, -S.steerLock * 1.08, S.steerLock * 1.08);
  // Static rear toe-in: left wheel points slightly right (-), right wheel points slightly left (+)
  wheels[2].steerAngle = -S.toeR;
  wheels[3].steerAngle =  S.toeR;
}

/**
 * Apply brake assist speed limits and traffic spacing (level >= 2), plus launch hold & pit limiter braking.
 * Returns { throttle, brake }.
 */
export function evalPedalAssists(ctl, env, speed, u, brakingLevel) {
  let thr = clamp(ctl.throttle || 0, 0, 1);
  let brk = clamp(ctl.brake || 0, 0, 1);

  if (env.launchHold) thr = 0;

  if (brakingLevel >= 2) {
    if (env.brakeAssistV != null) {
      const overV = speed - env.brakeAssistV;
      if (overV > 0.6) {
        brk = Math.max(brk, Math.min(env.brakeAssistCap ?? 1, clamp(overV / 2.5, 0.3, 1)));
        thr = 0;
      } else if (overV > -1.5) {
        // closing on the corner speed: feather the power instead of bouncing between throttle and brake
        thr = Math.min(thr, clamp(-overV / 1.5, 0, 1));
      }
    }
    if (env.trafficLift != null && speed > env.trafficLift) {
      thr = Math.min(thr, clamp(1 - (speed - env.trafficLift) / 1.5, 0, 1));
    }
    if (env.trafficV != null && speed > env.trafficV) {
      thr = Math.min(thr, clamp(1 - (speed - env.trafficV) / 1.5, 0, 1));
      if (speed > env.trafficV + 1) brk = Math.max(brk, clamp((speed - env.trafficV - 1) / 4, 0.12, 1));
    }
    if (env.trafficBrake > 0.05) {
      brk = Math.max(brk, env.trafficBrake);
      thr = 0;
    }
  }

  if (env.limiter && u > env.limiter) {
    thr = 0;
    if (u > env.limiter + 0.6) {
      brk = Math.max(brk, clamp((u - env.limiter) / 5, 0.15, 1));
    }
  }

  return { throttle: thr, brake: brk };
}

/**
 * Traction control torque multiplier (0.15..1.0) driven by live rear wheel slip ratios and lateral slip.
 * Level 0: 1.0 (off). Level 1: medium (allows sporty slip). Level 2: full (optimal grip exit).
 */
export function evalTractionControl(tcState, h, p) {
  const { level, wheels, throttle, speed, reverse, frontSat } = p;
  if (level <= 0 || reverse || throttle < 0.05) {
    tcState.scale = 1.0;
    tcState.active = 0;
    tcState.wash = 0;
    return 1.0;
  }

  const rl = wheels[2], rr = wheels[3];
  const maxSlip = Math.max(rl.slipRatio, rr.slipRatio);
  const maxAlpha = Math.max(Math.abs(rl.slipAngle), Math.abs(rr.slipAngle));

  // Target longitudinal slip threshold tightens strictly with rear lateral slip (combined friction circle)
  const latNorm = clamp(maxAlpha / S.tyre.alphaPeakR, 0, 1.5);
  // Full TC reserves grip as the tyre loads, not just once it is sliding.
  // The rising half of the tyre force curve is steeper than a linear ramp.
  const loaded = level >= 2 ? clamp((speed - 8) / 10, 0, 1) * clamp((latNorm - 0.05) / 0.95, 0, 1) : 0;
  const latUse = latNorm + loaded * Math.max(0, 1 - latNorm);
  const latBudget = Math.sqrt(Math.max(0.02, 1 - Math.min(0.98, latUse * latUse * 0.92)));
  const baseTarget = level >= 2 ? 0.092 : 0.118;
  const slipTarget = baseTarget * (level >= 2 ? (0.12 + 0.88 * latBudget) : (0.28 + 0.72 * latBudget));

  let want = 1.0;
  if (maxSlip > slipTarget) {
    const gain = level >= 2 ? 9.5 + 14 * loaded : 5.8;
    want = clamp(1.0 - (maxSlip - slipTarget) * gain, level >= 2 ? 0.06 : 0.18, 1.0);
  }
  if (level >= 2 && latNorm > 0.72 && speed > 10) {
    want = Math.min(want, clamp(1.0 - (latNorm - 0.72) * 1.35, 0.15, 1.0));
  } else if (level === 1 && latNorm > 0.85 && speed > 12) {
    // Medium TC allows sporty slides up to peak slip, then trims power smoothly to catch snap oversteer
    want = Math.min(want, clamp(1.0 - (latNorm - 0.85) * 1.45, 0.22, 1.0));
  }

  // Nose washing wide with the driver still asking for more lock: ease the power so load moves onto the front tyres.
  // Filtered over about a quarter of a second so it reads as the car tucking in, not as a misfire.
  const washIn = speed > 14 ? clamp(((frontSat || 0) - 0.12) / 0.5, 0, 1) : 0;
  tcState.wash = (tcState.wash || 0) + (washIn - (tcState.wash || 0)) * Math.min(1, h * (washIn > (tcState.wash || 0) ? 9 : 4));
  if (tcState.wash > 0.01) {
    want = Math.min(want, 1 - tcState.wash * (level >= 2 ? 0.80 : 0.45));
  }

  // Fast cut when spinning, smooth progressive power re-application when traction returns
  const rate = want < tcState.scale ? 85 : 10;
  tcState.scale += (want - tcState.scale) * Math.min(1, h * rate);
  tcState.active = clamp(1 - tcState.scale, 0, 1);
  return tcState.scale;
}
