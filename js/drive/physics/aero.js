// 2026 Formula 1 Aerodynamics model.
// Models active aero (Corner vs Straight mode flaps), underfloor ground-effect ride-height and rake
// sensitivity, Venturi floor stall on bottoming, yaw sensitivity, slipstream / dirty air, and front-wing damage.

import { HALF_RHO, SPEC_2026, clamp, lerp, smooth01 } from './config.js';

const A = SPEC_2026.aero;

/**
 * Evaluate aerodynamic downforce (front/rear), drag, and stall state.
 * Mutates `out` in-place to avoid per-substep allocations.
 *
 * @param {object} p
 * @param {number} p.u              forward speed (m/s)
 * @param {number} p.w              lateral speed (m/s)
 * @param {number} p.flap           0 = corner mode, 1 = straight mode
 * @param {number} p.rhF            front floor height above ground (m)
 * @param {number} p.rhR            rear floor height above ground (m)
 * @param {number} p.slipstream     0..1 tow strength from cars ahead
 * @param {number} p.damageFront    0..1 front wing damage
 * @param {number} p.damageBody     0..1 floor / body damage
 * @param {object} out
 */
export function evalAero(p, out) {
  const u = p.u, w = p.w;
  const v2 = u * u + w * w;
  if (v2 < 0.25) {
    out.dfTotal = 0; out.dfFront = 0; out.dfRear = 0;
    out.drag = 0; out.stall = 0; out.dirtyAir = 0; out.frontShare = A.frontBalanceCorner;
    return out;
  }

  // Forward airflow dominates wings/diffuser; huge yaw angle sheds downforce cleanly
  const absU = Math.abs(u);
  const cosBeta = clamp(absU / Math.sqrt(v2), 0, 1);
  const reverseAir = u < -0.5 ? 0.35 : 1.0;
  const yawDfFactor = (0.32 + 0.68 * cosBeta * cosBeta) * reverseAir;
  const yawDragFactor = 1.0 + 0.45 * (1 - cosBeta * cosBeta);

  const flap = clamp(p.flap, 0, 1);
  const rhF = p.rhF;
  const rhR = p.rhR;
  const rake = rhR - rhF;

  // --- Ground-effect underfloor ride-height & rake efficiency
  // Optimal floor performance near rhF ~ 15 mm and rake ~ 22 mm.
  const dhF = rhF - A.optRhF;
  const rhGain = clamp(1.0 - (dhF > 0 ? dhF * 4.2 : 0) - Math.abs(rake - A.optRake) * 2.8, 0.72, 1.04);

  // Venturi stall when floor seals / bottoms on the tarmac (rhF or rhR below stall threshold)
  const stallF = smooth01((A.stallRh - rhF) / 0.0075);
  const stallR = smooth01((A.stallRh + 0.003 - rhR) / 0.0085);
  const stall = Math.max(stallF, stallR * 0.85);
  const dmgFloor = clamp(p.damageFloor || 0, 0, 1);
  const floorEff = rhGain * (1.0 - A.maxFloorStall * stall) * (1.0 - 0.14 * clamp(p.damageBody || 0, 0, 1) - 0.38 * dmgFloor);

  // Total ClA: floor (affected by ground effect & stall) + active wing elements
  // Opening flaps in Straight Mode drops wing downforce AND slightly unloads rear diffuser coupling
  const ClAFloor = A.ClAFloor * floorEff * (1.0 - 0.13 * flap);
  const ClAWing = lerp(A.ClAWingCorner, A.ClAWingStraight, flap);
  let ClA = Math.max(0.45, (ClAFloor + ClAWing) * yawDfFactor);

  // Aero balance (front share): shifts forward on nose-down rake, rearward on stall/damage/dirty air
  const rakeShift = clamp((rake - A.optRake) * 1.4, -0.045, 0.055);
  const stallShift = -0.05 * stallF + 0.03 * stallR;
  let frontShare = lerp(A.frontBalanceCorner, A.frontBalanceStraight, flap) + rakeShift + stallShift;

  // Slipstream & dirty air behind cars ahead
  const ss = clamp(p.slipstream || 0, 0, 1);
  const dirtyAir = clamp(p.dirtyAir != null ? p.dirtyAir : ss, 0, 1);
  const dfWake = 1.0 - A.slipstreamDfCut * dirtyAir;
  frontShare += A.dirtyAirFrontShift * dirtyAir;

  // Split downforce front/rear before applying localized front & rear wing damage
  const q = HALF_RHO * v2;
  frontShare = clamp(frontShare, 0.28, 0.56);
  const dfTotalBase = q * ClA * dfWake;
  let dfFront = dfTotalBase * frontShare;
  let dfRear = dfTotalBase * (1.0 - frontShare);

  // Localized wing damage cuts downforce on the damaged end (front -> understeer, rear -> oversteer)
  const dmgF = clamp(p.damageFront || 0, 0, 1);
  const dmgR = clamp(p.damageRear || 0, 0, 1);
  dfFront *= (1.0 - A.frontWingDmgDfCut * dmgF);
  dfRear *= (1.0 - 0.50 * dmgR);
  const dfTotal = dfFront + dfRear;

  // Drag: active aero flap state, slipstream tow, yaw drag, damage, and slight extra drag when bottoming
  const CdABase = lerp(A.CdACorner, A.CdAStraight, flap);
  const dragMul = (1.0 - A.slipstreamDragCut * ss)
    * (1.0 + A.frontWingDmgDragAdd * dmgF + 0.14 * dmgR + 0.10 * dmgFloor + 0.08 * clamp(p.damageBody || 0, 0, 1))
    * (1.0 + 0.06 * stall)
    * yawDragFactor;
  const drag = q * CdABase * dragMul;

  out.dfTotal = dfTotal;
  out.dfFront = dfFront;
  out.dfRear = dfRear;
  out.drag = drag;
  out.stall = stall;
  out.dirtyAir = dirtyAir;
  out.frontShare = dfTotal > 1 ? dfFront / dfTotal : frontShare;
  return out;
}

/**
 * Update active aero mode selection and smooth flap actuator.
 */
export function stepActiveAero(state, dt, { straightZone, brake, steerAngle, speed, surface, throttle, aeroAssist, aeroToggle }) {
  if (aeroToggle) state.aeroManual = !state.aeroManual;
  const zoneOk = !!straightZone
    && brake < 0.05
    && Math.abs(steerAngle) < 0.055
    && speed > 36
    && surface !== 'grass'
    && surface !== 'gravel';
  const want = aeroAssist === 'manual' ? state.aeroManual : throttle > 0.6;
  const nextMode = zoneOk && want ? 'straight' : 'corner';
  let changed = null;
  if (nextMode !== state.aero) {
    changed = nextMode;
    state.aero = nextMode;
  }
  if (!straightZone) state.aeroManual = false;

  const target = state.aero === 'straight' ? 1 : 0;
  const maxStep = A.flapSlewRate * dt;
  state.aeroFlap += clamp(target - state.aeroFlap, -maxStep, maxStep);
  return changed;
}
