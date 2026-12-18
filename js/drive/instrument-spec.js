// Shared calibration for the showroom wheel, broadcast engine and simulated car.
// Keep this module data-only so the menus do not load the driving physics.
export const REV_SPEC = Object.freeze({
  idleRpm: 4000,
  maxRpm: 12500,
  limiterRpm: 12350,
  shiftUpRpm: 12050,
  diffPowerLock: 0.48,
  gearRatios: Object.freeze([17.45, 12.40, 9.82, 8.12, 6.93, 6.04, 5.29, 4.67]),
});
export const REAR_RADIUS = 0.3600;
export const DEFAULT_BRAKE_BIAS = 0.590;
export const RAD_TO_RPM = 60 / (Math.PI * 2);
