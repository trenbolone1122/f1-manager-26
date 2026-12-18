// Common tachometer for simulated cars and the recorded engine in both session types.
import { REV_SPEC as pu, REAR_RADIUS, RAD_TO_RPM } from '../instrument-spec.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const RPM_IDLE = pu.idleRpm;
export const RPM_SPAN = pu.maxRpm - RPM_IDLE;
export const RPM_LIMITER = pu.limiterRpm;
const ratios = pu.gearRatios.map(r => r * RAD_TO_RPM / REAR_RADIUS);

export function pitLaneRpm(v, gear) {
  return clamp(v * ratios[gear === 2 ? 1 : 0], 4850, pu.maxRpm);
}

// Same wheel gearing and auto-shift hysteresis as the driver's gearbox. Speed is
// metres per simulation second, not the time-scaled velocity used for rendering.
export function raceGearRpm(speed, inPit, out, previous, result = {}) {
  const v = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  let g = previous >= 1 && previous <= 8 ? previous | 0 : 1;
  while (g < 8 && v * ratios[g - 1] > pu.maxRpm * 0.962) g++;
  while (g > 1 && v * ratios[g - 2] < pu.maxRpm * 0.78) g--;
  const lane = inPit && v < 26;
  if (lane) g = v >= (previous === 2 ? 16 : 18) ? 2 : 1;
  result.gear = out ? 1 : g;
  result.rpm = out ? 0 : lane ? pitLaneRpm(v, g) : clamp(v * ratios[g - 1], RPM_IDLE, pu.maxRpm);
  return result;
}
