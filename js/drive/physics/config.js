// 2026-regulation Formula 1 four-wheel dynamics configuration.
// Pure data and constants: no DOM, no Three.js.
// Car frame: +X = left, +Y = up, +Z = forward (metres).
// Wheel index order everywhere: 0 = FL, 1 = FR, 2 = RL, 3 = RR.

import { ACKERMANN } from '../steering-geometry.js';
import { REV_SPEC, REAR_RADIUS, DEFAULT_BRAKE_BIAS, RAD_TO_RPM } from '../instrument-spec.js';

export const G = 9.81;
export const AIR_RHO = 1.225;
export const HALF_RHO = 0.5 * AIR_RHO;
export const TAU = Math.PI * 2;
export const RPM_TO_RAD = TAU / 60;
export { RAD_TO_RPM };

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth01 = t => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const wrapAngle = a => {
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  else if (a < -Math.PI) a += TAU;
  return a;
};

export const CORNER_IDS = Object.freeze(['FL', 'FR', 'RL', 'RR']);

export const SPEC_2026 = Object.freeze({
  // Dimensions aligned with car hard points (SPEC in assets-src/blender/lib/f1.py)
  length: 5.45,
  width: 1.90,
  wheelbase: 3.40,
  trackF: 1.620,       // front wheel centre x = +-0.810 m
  trackR: 1.525,       // rear wheel centre x = +-0.7625 m
  a: 1.836,            // CG to front axle (46 % static front weight)
  b: 1.564,            // CG to rear axle (54 % static rear weight)
  cgH: 0.275,          // CG height above ground (m)

  // Masses & inertias
  baseMass: 770,       // dry mass + driver (kg)
  unsprungF: 17.5,     // per front corner (kg)
  unsprungR: 19.5,     // per rear corner (kg)
  fuelPerLapKg: 1.25,
  Ix: 225,             // roll inertia (kg*m^2)
  Iy: 1080,            // pitch inertia (kg*m^2)
  Iz: 1150,            // yaw inertia (kg*m^2)

  // Tyres (18-inch 2026 sizes)
  radiusF: 0.3595,
  radiusR: REAR_RADIUS,
  widthF: 0.280,
  widthR: 0.375,
  wheelInertiaF: 1.15, // wheel + rim + brake disc (kg*m^2)
  wheelInertiaR: 1.55, // rear wheel + driveshaft share (kg*m^2)
  rollingCoeff: 0.013,

  // Static suspension geometry & ride heights (reference plane above ground at rest)
  floorYFront: 0.030,
  floorYRear: 0.055,
  plankContactY: 0.009, // titanium skid block strikes tarmac below ~9 mm floor height
  plankZFront: 1.10,
  plankZRear: -1.20,

  // Suspension rates (stiff F1 wheel rates, well-damped at 480 Hz)
  kSpringF: 190000,    // N/m per front wheel
  kSpringR: 180000,    // N/m per rear wheel
  kHeaveAddF: 140000,  // progressive third-spring packer rate above threshold (N/m)
  kHeaveAddR: 150000,
  heavePackerF: 0.015, // m compression where third spring engages
  heavePackerR: 0.018,
  cBumpF: 12000,       // N*s/m
  cReboundF: 15000,
  cBumpR: 11500,
  cReboundR: 14500,
  kArbF: 86000,        // front anti-roll stiffness (N/m across left-right travel diff)
  kArbR: 60000,        // rear anti-roll stiffness
  maxBump: 0.032,      // m
  maxDroop: -0.045,    // m
  bumpStopStart: 0.023,
  kBumpStop: 950000,   // N/m
  rollCentreF: 0.052,  // geometric roll centre height (m)
  rollCentreR: 0.072,
  antiDive: 0.26,      // kinematic pitch load-transfer share
  antiSquat: 0.24,

  // Static alignment (radians)
  camberF: -0.056,     // -3.2 deg
  camberR: -0.031,     // -1.8 deg
  camberRollGain: 0.42,// wishbone camber recovery under chassis roll
  toeF: -0.0014,       // slight front toe-out
  toeR: 0.0024,        // slight rear toe-in
  ackermann: ACKERMANN,
  steerLock: 0.36,     // max road-wheel angle (rad, ~20.6 deg)

  // Aerodynamics (2026 active front + rear flaps)
  aero: {
    // Corner mode (Z-mode) vs Straight mode (X-mode)
    ClAFloor: 2.02,          // ground-effect underfloor + diffuser contribution
    ClAWingCorner: 1.60,     // front + rear wings closed (total corner ClA ~ 3.62 nominal)
    ClAWingStraight: -0.22,  // flaps opened unload wings + shed diffuser coupling (total straight ClA ~ 1.54)
    CdACorner: 1.16,
    CdAStraight: 0.72,
    frontBalanceCorner: 0.432,
    frontBalanceStraight: 0.422,
    flapSlewRate: 4.5,       // 1/s (~0.22 s full travel)
    optRhF: 0.015,           // optimal front floor height (m)
    optRake: 0.022,          // optimal rear - front floor height (m)
    stallRh: 0.0095,         // floor starts choking below this clearance
    maxFloorStall: 0.40,     // up to 40 % floor downforce loss when fully bottomed
    slipstreamDragCut: 0.31,
    slipstreamDfCut: 0.22,
    dirtyAirFrontShift: -0.020, // dirty air hurts front wing slightly more -> realistic mild understeer
    frontWingDmgDfCut: 0.45,
    frontWingDmgDragAdd: 0.14,
  },

  // 2026 Power Unit (1.6L Turbo V6 ICE + 350 kW MGU-K)
  pu: {
    idleRpm: REV_SPEC.idleRpm,
    maxRpm: REV_SPEC.maxRpm,
    limiterRpm: REV_SPEC.limiterRpm,
    shiftUpRpm: REV_SPEC.shiftUpRpm,
    Pice: 400e3,             // 400 kW ICE
    PkDeploy: 350e3,         // 350 kW MGU-K deployment
    PkHarvest: 350e3,        // 350 kW MGU-K harvest under braking
    drivelineEff: 0.945,
    taperNormal: [80.6, 95.8],   // 290 -> 345 km/h
    taperOvertake: [93.6, 98.6], // 337 -> 355 km/h (2026 override / overtake)
    ersFullDrainS: 36,       // gameplay-scaled energy store matching CAR
    // Total gear ratios (crank / rear wheel) tuned so redline matches CAR.gearTop
    // [27, 38, 48, 58, 68, 78, 89, 101] m/s at 12,500 rpm with R = 0.360 m
    gearRatios: [...REV_SPEC.gearRatios],
    reverseRatio: -20.5,
    shiftUpTime: 0.048,
    shiftDownTime: 0.055,
    diffPreload: 120,        // N*m
    diffPowerLock: REV_SPEC.diffPowerLock,
    diffCoastLock: 0.34,
    diffViscous: 18,         // N*m / (rad/s)
  },

  // Brakes (carbon-carbon + rear brake-by-wire blended with MGU-K)
  brakes: {
    maxTorqueTotal: 17600,   // N*m combined hydraulic capacity (peak ~5.6-6.0 g at 300+ km/h)
    defaultBias: DEFAULT_BRAKE_BIAS, // front brake bias (prevents rear lock-up under heavy load transfer)
    ambientTemp: 35,
    initTemp: 320,
    minOptTemp: 280,
    maxOptTemp: 960,
    glowStartTemp: 460,
    glowFullTemp: 920,
    heatCapacityF: 1450,     // J/K per front carbon-carbon rotor
    heatCapacityR: 1250,     // J/K per rear carbon-carbon rotor
  },

  // Tyre baseline (Pacejka-style combined slip; scaled by perf.mu / baseMu for circuit calibration)
  tyre: {
    baseMu: 1.72,
    rearMuBias: 1.055,
    fzRef: 3800,             // nominal vertical load per tyre (N)
    loadSens: 0.036,         // friction reduction per unit (Fz - fzRef)/fzRef
    kappaPeakF: 0.095,
    kappaPeakR: 0.105,
    alphaPeakF: 0.114,
    alphaPeakR: 0.098,
    relaxX: 0.10,            // longitudinal relaxation length (m, stiff 18-inch F1 sidewall)
    relaxY: 0.14,            // lateral relaxation length (m)
    mfC: 1.50,               // Magic Formula shape factor
    mfE: 0.10,               // curvature factor
    mfB: 1.56,               // stiffness factor (peak at normalised slip ~ 1.0)
    muXScale: 1.06,          // longitudinal peak slightly above lateral
    camberThrustK: 0.22,
  },
});

// Compound definitions (S, M, H, I, W)
// dryGrip matches legacy pace offsets: 1 / (1 + 2.1 * pace)
export const COMPOUNDS = Object.freeze({
  S: Object.freeze({
    id: 'S', name: 'Soft', isWet: false,
    dryGrip: 1.000, wearRate: 0.055, cliff: 0.72,
    optMin: 88, optMax: 112, coldSlope: 0.0026, hotSlope: 0.0042,
    wetPeak: 0.0, wetGripFloor: 0.42, wetDropRate: 1.0,
    aquaBaseV: 40, aquaWaterMin: 0.15,
    alphaScale: 1.00,
  }),
  M: Object.freeze({
    id: 'M', name: 'Medium', isWet: false,
    dryGrip: 1 / (1 + 2.1 * 0.007), wearRate: 0.036, cliff: 0.78,
    optMin: 90, optMax: 116, coldSlope: 0.0026, hotSlope: 0.0038,
    wetPeak: 0.0, wetGripFloor: 0.42, wetDropRate: 1.0,
    aquaBaseV: 40, aquaWaterMin: 0.15,
    alphaScale: 1.02,
  }),
  H: Object.freeze({
    id: 'H', name: 'Hard', isWet: false,
    dryGrip: 1 / (1 + 2.1 * 0.013), wearRate: 0.025, cliff: 0.84,
    optMin: 94, optMax: 120, coldSlope: 0.0027, hotSlope: 0.0035,
    wetPeak: 0.0, wetGripFloor: 0.41, wetDropRate: 1.0,
    aquaBaseV: 39, aquaWaterMin: 0.15,
    alphaScale: 1.04,
  }),
  I: Object.freeze({
    id: 'I', name: 'Intermediate', isWet: true,
    dryGrip: 1 / (1 + 2.1 * 0.08), wearRate: 0.030, cliff: 0.80,
    optMin: 58, optMax: 92, coldSlope: 0.0024, hotSlope: 0.0055,
    wetPeak: 0.40, wetGripPeak: 0.90, wetGripDeep: 0.70,
    aquaBaseV: 64, aquaWaterMin: 0.50,
    alphaScale: 1.03,
  }),
  W: Object.freeze({
    id: 'W', name: 'Wet', isWet: true,
    dryGrip: 1 / (1 + 2.1 * 0.14), wearRate: 0.025, cliff: 0.80,
    optMin: 40, optMax: 78, coldSlope: 0.0022, hotSlope: 0.0068,
    wetPeak: 0.80, wetGripPeak: 0.83, wetGripDeep: 0.83,
    aquaBaseV: 88, aquaWaterMin: 0.78,
    alphaScale: 1.05,
  }),
});

export function getCompound(c) {
  return COMPOUNDS[c] || COMPOUNDS.M;
}

// Wheel hard-point geometry in car frame (origin at CG projected to ground for moments)
// Indices: 0 FL (+x,+z), 1 FR (-x,+z), 2 RL (+x,-z), 3 RR (-x,-z)
export const WHEEL_GEO = Object.freeze([
  Object.freeze({ id: 'FL', idx: 0, front: true,  left: true,  side:  1, x:  SPEC_2026.trackF * 0.5, z:  SPEC_2026.a, R: SPEC_2026.radiusF, I: SPEC_2026.wheelInertiaF }),
  Object.freeze({ id: 'FR', idx: 1, front: true,  left: false, side: -1, x: -SPEC_2026.trackF * 0.5, z:  SPEC_2026.a, R: SPEC_2026.radiusF, I: SPEC_2026.wheelInertiaF }),
  Object.freeze({ id: 'RL', idx: 2, front: false, left: true,  side:  1, x:  SPEC_2026.trackR * 0.5, z: -SPEC_2026.b, R: SPEC_2026.radiusR, I: SPEC_2026.wheelInertiaR }),
  Object.freeze({ id: 'RR', idx: 3, front: false, left: false, side: -1, x: -SPEC_2026.trackR * 0.5, z: -SPEC_2026.b, R: SPEC_2026.radiusR, I: SPEC_2026.wheelInertiaR }),
]);
