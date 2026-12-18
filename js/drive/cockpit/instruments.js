// Both cockpit cameras use the same instruments. The physics car supplies
// normalized revs (idle = .18) and a front brake fraction; the broadcast car
// supplies crank RPM, while the wheel and marshal panel print percentages.
import { REV_SPEC as pu, DEFAULT_BRAKE_BIAS } from '../instrument-spec.js';

const clamp01 = x => Math.min(1, Math.max(0, x));

export function brakePercent(bias) {
  if (!Number.isFinite(bias)) bias = DEFAULT_BRAKE_BIAS;
  return bias <= 1 ? bias * 100 : bias;
}

export function crankRpm(rpm) {
  if (!Number.isFinite(rpm) || rpm <= 0) return 0;
  if (rpm > 2) return Math.round(rpm);
  return Math.round(pu.idleRpm + Math.max(0, rpm - 0.18) / 0.82 * (pu.maxRpm - pu.idleRpm));
}

export const revFraction = rpm => clamp01((crankRpm(rpm) - pu.idleRpm) / (pu.maxRpm - pu.idleRpm));
export const shiftFraction = rpm => clamp01((crankRpm(rpm) - pu.maxRpm * 0.70) / (pu.shiftUpRpm - pu.maxRpm * 0.70));
export const shiftNow = rpm => crankRpm(rpm) >= pu.shiftUpRpm;

// Positions on the physical print, clockwise from 12 o'clock. The center
// dial selects a function, the corner dials select numbered maps. Only move
// them on setup/mode changes, not every time throttle or battery level varies.
const STRAT = { tyre: 0, mode: 6, aero: 10, ers: 11 };
const ENERGY = { harvest: 1, balanced: 6, overtake: 12 };
const PACE = { conserve: 2, balanced: 6, push: 9, attack: 12 };

export function createWheelInputs(wheel, driver) {
  let previousGear = null, previousAero = null, shiftEvent = false;
  let aeroTimer = 0, confirmTimer = 0;
  const shift = { type: 'shift', dir: 0 };
  function pull(dir) {
    shift.dir = dir;
    wheel.shift(dir, true);
    driver.event(shift);
  }

  function reset() {
    previousGear = previousAero = null;
    shiftEvent = false;
    aeroTimer = confirmTimer = 0;
    pull(0);
  }

  function event(e) {
    if (!e) return;
    if (e.type === 'reset') reset();
    if (e.type === 'shift' && e.dir) {
      pull(Math.sign(e.dir));
      shiftEvent = true;
    }
    if (e.type === 'aero') aeroTimer = 0.14;
    if (e.type === 'pit' && e.state === 'confirmed') confirmTimer = 0.16;
  }

  function update(dt, s, bias, neutral) {
    const b = s.body, w = s.world;
    const gear = b.reverse ? -1 : b.gear;
    const box = !!(w.pit?.requested || b.box);
    const mode = b.energy || (b.overtakeActive ? 'overtake' : 'balanced');
    // A watched lap and the kinematic pit lane have no physics shift events.
    // Infer edges there, but don't double-fire a live shift or invent one
    // when cutting to another driver's car.
    if (!shiftEvent && previousGear != null && gear !== previousGear && dt > 0) {
      pull(gear > previousGear ? 1 : -1);
    }
    previousGear = gear;
    shiftEvent = false;
    if (s.ctl?.aeroToggle || (previousAero != null && previousAero !== b.aero)) aeroTimer = 0.14;
    previousAero = b.aero;
    wheel.update(dt);

    // Drivetrain clutch = engagement, hand paddle = disengagement. Pit
    // autopilot and broadcast snapshots do not simulate a clutch.
    const clutch = Number.isFinite(b.clutch) && !b.inPit
      ? b.clutch : clamp01(b.speed / 5);
    wheel.setClutch(neutral ? 1 : 1 - clutch);
    wheel.press('OT', !!(s.ctl?.overtake || b.overtakeActive));
    wheel.press('N', neutral);
    wheel.press('PIT', !!b.limiter);
    wheel.press('BOX', box);
    wheel.press('RCH', mode === 'harvest');
    wheel.press('OK', confirmTimer > 0);
    wheel.press('AERO', aeroTimer > 0);
    wheel.setToggle(1, (s.wet ?? b.wetness ?? 0) > 0.25);
    wheel.selectRotary(0, box ? STRAT.tyre : aeroTimer > 0 ? STRAT.aero : mode !== 'balanced' ? STRAT.ers : STRAT.mode);
    wheel.selectRotary(1, Math.round(pu.diffPowerLock * 12));
    wheel.selectRotary(2, ENERGY[mode] ?? ENERGY.balanced);
    wheel.selectRotary(3, 12 - (b.assists?.traction ?? 0) * 3);
    wheel.selectRotary(4, PACE[b.pace] ?? PACE.balanced);
    wheel.setThumb(1, Math.round((bias - DEFAULT_BRAKE_BIAS * 100) * 2));
    aeroTimer = Math.max(0, aeroTimer - dt);
    confirmTimer = Math.max(0, confirmTimer - dt);
  }

  return { update, event, reset };
}
