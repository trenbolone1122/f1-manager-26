// Combined-slip 4-wheel Formula 1 tyre model.
// Features:
// - Transient carcass relaxation length (exponential integrator, unconditionally stable down to 0 m/s)
// - Pacejka-style combined-slip Magic Formula with load sensitivity & simple camber/toe effects
// - Compounds S / M / H / I / W with authentic wet grip, standing-water aquaplaning, drying racing line
// - Surface + core thermal model per wheel, wear & cliff, flat spots from lock-ups

import { SPEC_2026, WHEEL_GEO, COMPOUNDS, getCompound, clamp, lerp, smooth01 } from './config.js';

const T = SPEC_2026.tyre;

// Normalized Magic Formula peak = 1.0 at s = 1.0; smooth decay to ~0.80 when sliding.
const MF_PEAK = Math.sin(T.mfC * Math.atan(T.mfB - T.mfE * (T.mfB - Math.atan(T.mfB))));
function magicCurve(s) {
  if (s <= 1e-6) return 0;
  const bs = T.mfB * s;
  const val = Math.sin(T.mfC * Math.atan(bs - T.mfE * (bs - Math.atan(bs))));
  return val / MF_PEAK;
}

export function wearGripFactor(w, cliff) {
  if (w <= cliff) return 1 - 0.055 * (w / cliff);
  return 0.945 - 0.24 * Math.min(1, (w - cliff) / Math.max(0.05, 1 - cliff));
}

export function tempGripFactor(tempC, comp) {
  if (tempC < comp.optMin) {
    return clamp(1 - comp.coldSlope * (comp.optMin - tempC), 0.76, 1.0);
  }
  if (tempC > comp.optMax) {
    return clamp(1 - comp.hotSlope * (tempC - comp.optMax), 0.72, 1.0);
  }
  return 1.0;
}

/**
 * Compound wet grip factor (relative to dry S = 1.0) BEFORE aquaplaning.
 * Matches realistic F1 crossover points:
 * - Dry (w = 0): S > M > H >> I > W
 * - Damp / Wet (w = 0.3..0.55): I > W >> slicks
 * - Heavy standing water (w > 0.65): W > I >>> slicks
 */
export function compoundWaterGrip(comp, water) {
  const w = clamp(water, 0, 1);
  if (!comp.isWet) {
    // Slicks drop off steeply once water film forms
    return comp.dryGrip * (1 - (1 - comp.wetGripFloor) * smooth01(w));
  }
  if (comp.id === 'I') {
    if (w <= 0.5) return lerp(comp.dryGrip, comp.wetGripPeak, smooth01(w / 0.30));
    return lerp(comp.wetGripPeak, comp.wetGripDeep, (w - 0.5) / 0.5);
  }
  // Full wet (W)
  if (w <= 0.5) return lerp(comp.dryGrip, 0.80, w / 0.5);
  return lerp(0.80, comp.wetGripPeak, (w - 0.5) / 0.5);
}

/**
 * Compute hydroplaning severity (0..1) from local water depth and wheel ground speed.
 */
export function evalAquaplaning(comp, water, speed) {
  const wEff = water - comp.aquaWaterMin;
  if (wEff <= 0 || speed < 22) return 0;
  // Critical speed decreases with deeper standing water
  const vCrit = comp.aquaBaseV / Math.sqrt(clamp(wEff / (1 - comp.aquaWaterMin), 0.08, 1.0));
  if (speed <= vCrit * 0.82) return 0;
  return smooth01((speed - vCrit * 0.82) / (vCrit * 0.55)) * clamp(wEff * 1.4, 0, 1);
}

/**
 * Compute per-wheel local water depth based on track wetness, drying racing line, and surface.
 */
export function localWaterDepth(weather, wheelD, lineD, surface) {
  if (!weather || (weather.wet <= 0.001 && weather.line <= 0.001)) return 0;
  const off = Math.abs(wheelD - lineD);
  let w = lerp(weather.line, weather.wet, smooth01((off - 1.1) / 2.4));
  // Painted kerbs shed water poorly and feel extra slick when damp; off-line runoff collects puddles
  if (surface === 'kerb') w = clamp(w * 1.18, 0, 1);
  else if (surface === 'asphalt') w = clamp(Math.max(w, weather.wet * 0.95), 0, 1);
  return w;
}

export function createWheelState(idx) {
  const g = WHEEL_GEO[idx];
  return {
    id: g.id,
    idx,
    front: g.front,
    left: g.left,
    side: g.side,
    spinAngle: 0,
    omega: 0,
    steerAngle: 0,
    suspTravel: 0,
    suspVel: 0,
    slipRatio: 0,
    slipAngle: 0,
    load: 1900,
    fx: 0,
    fy: 0,
    mzAlign: 0,
    dFx_dOmega: 0,
    surface: 'track',
    surfaceGrip: 1,
    surfaceDrag: 0,
    surfaceRumble: 0,
    water: 0,
    aquaplane: 0,
    tempSurface: 82,
    tempCore: 80,
    wear: 0,
    flatSpot: 0,
    puncture: false,
    brakeTemp: SPEC_2026.brakes.initTemp,
    brakeGlow: 0,
    locked: false,
    lockIntensity: 0,
    spinning: false,
    spinIntensity: 0,
    onKerb: false,
    rumble: 0,
    worldX: 0,
    worldY: 0,
    worldZ: 0,
    trackS: 0,
    trackD: 0,
    // Internal transient carcass deflections (m)
    _ex: 0,
    _ey: 0,
    // Work accumulators over substeps
    _workPower: 0,
    _slipMag: 0,
  };
}

export function resetWheelTyre(wh, comp, initTemp = 82) {
  wh.wear = 0;
  wh.flatSpot = 0;
  wh.puncture = false;
  const t0 = comp && comp.isWet ? (comp.id === 'W' ? 56 : 74) : initTemp;
  wh.tempSurface = t0;
  wh.tempCore = t0 - 2;
  wh._ex = 0;
  wh._ey = 0;
  wh.slipRatio = 0;
  wh.slipAngle = 0;
  wh.locked = false;
  wh.lockIntensity = 0;
  wh.spinning = false;
  wh.spinIntensity = 0;
  wh.aquaplane = 0;
}

/**
 * Evaluate combined-slip tyre forces for one wheel in the wheel's local frame (+X left, +Z forward).
 * Updates transient carcass deflection states `_ex`, `_ey` using exact exponential integration.
 */
export function stepWheelTyre(wh, h, p) {
  const g = WHEEL_GEO[wh.idx];
  const {
    vxWheel, vyWheel, fz, comp, muScale, roll, speed,
  } = p;

  wh.load = fz;
  if (fz <= 1) {
    wh._ex *= Math.exp(-20 * h);
    wh._ey *= Math.exp(-20 * h);
    wh.slipRatio = 0;
    wh.slipAngle = 0;
    wh.fx = 0;
    wh.fy = 0;
    wh.fRoll = 0;
    wh.effectiveMu = 0;
    wh.mzAlign = 0;
    wh.dFx_dOmega = 0;
    wh._slipMag = 0;
    return;
  }

  // --- Transient carcass relaxation ODE (exponentially stable at all speeds including 0 m/s)
  const absVx = Math.abs(vxWheel);
  const vsX = wh.omega * g.R - vxWheel; // longitudinal slip velocity (m/s)
  const sigX = T.relaxX;
  const sigY = T.relaxY;

  // At low speeds, add mild carcass velocity damping so standstill holds cleanly without ringing
  const rateX = Math.max(absVx, 0.35) / sigX;
  const rateY = Math.max(absVx, 0.35) / sigY;
  const decX = Math.exp(-rateX * h);
  const decY = Math.exp(-rateY * h);
  wh._ex = wh._ex * decX + (vsX / rateX) * (1 - decX);
  wh._ey = wh._ey * decY + (vyWheel / rateY) * (1 - decY);

  // Clamp carcass deflections to physical slip bounds
  wh._ex = clamp(wh._ex, -sigX * 1.5, sigX * 1.5);
  wh._ey = clamp(wh._ey, -sigY * 1.6, sigY * 1.6);

  const kappa = clamp(wh._ex / sigX, -1.5, 1.5);
  const tanAlpha = wh._ey / sigY;
  const alpha = Math.atan(tanAlpha);

  wh.slipRatio = kappa;
  wh.slipAngle = alpha;

  // --- Effective friction coefficient
  // Load sensitivity: friction declines gently above nominal load
  const loadRatio = clamp((fz - T.fzRef) / T.fzRef, -0.55, 3.5);
  const muLoad = 1.0 - T.loadSens * loadRatio;

  // Compound, wet road, temperature, wear, flat-spot, surface, puncture
  const waterGrip = compoundWaterGrip(comp, wh.water);
  const tempEff = 0.6 * wh.tempSurface + 0.4 * wh.tempCore;
  const muTemp = tempGripFactor(tempEff, comp);
  const muWear = wearGripFactor(wh.wear, comp.cliff);
  const muFlat = 1.0 - 0.12 * wh.flatSpot;
  const muPuncture = wh.puncture ? 0.35 : 1.0;

  // Wet painted kerbs are especially treacherous
  const wetKerbPen = wh.surface === 'kerb' && wh.water > 0.12 ? (1.0 - 0.22 * smooth01(wh.water)) : 1.0;

  // Hydroplaning loss in standing water
  const aq = evalAquaplaning(comp, wh.water, speed);
  wh.aquaplane = aq;
  const muAqua = 1.0 - 0.68 * aq;

  const axleBias = g.front ? 1.0 : T.rearMuBias;
  const mu = Math.max(0.15, T.baseMu * muScale * axleBias * muLoad * waterGrip * muTemp * muWear * muFlat * muPuncture * wh.surfaceGrip * wetKerbPen * muAqua);
  wh.effectiveMu = mu;

  // Peak slip scales slightly with compound stiffness and water film
  const wetPeakScale = 1.0 + 0.15 * wh.water;
  const kPeak = (g.front ? T.kappaPeakF : T.kappaPeakR) * comp.alphaScale * wetPeakScale;
  const aPeak = (g.front ? T.alphaPeakF : T.alphaPeakR) * comp.alphaScale * wetPeakScale;

  // Simple camber thrust: static negative camber adjusted by chassis roll
  const camberStatic = g.front ? SPEC_2026.camberF : SPEC_2026.camberR;
  // Left wheel (side +1) loses negative camber when body rolls right (+roll); right wheel (side -1) gains camber?
  // Actually: body rolls right (+roll): top of car tilts right (-X). Left wheel top tilts right (-X, more negative camber); right wheel top tilts right (-X, LESS negative camber -> outer wheel loses camber!).
  const camberEff = camberStatic - g.side * roll * (1.0 - SPEC_2026.camberRollGain);
  // Inward camber thrust opposes outward slip (negative camber on left/+1 wheel tilts toward -X -> negative fy -> positive tanAlphaEff)
  const tanAlphaEff = tanAlpha - g.side * camberEff * T.camberThrustK * 0.25;

  const sx = kappa / kPeak;
  const sy = tanAlphaEff / Math.tan(aPeak);
  // Combined-slip Magic Formula on a strict friction ellipse:
  // Preserves realistic linear cornering stiffness under moderate drive/brake slip,
  // enforces the exact combined friction ellipse (|Fx/FxMax|^2 + |Fy/FyMax|^2 <= 1),
  // and sheds lateral steering/holding authority cleanly during hard lock-up or heavy wheelspin.
  const absSx = Math.abs(sx);
  const absSy = Math.abs(sy);
  const sComb = Math.hypot(sx, sy);

  let fx = 0, fy = 0, dFx_dKappa = 0;
  if (sComb > 1e-6) {
    const fxMax = mu * T.muXScale * fz;
    const fyMax = mu * fz;
    const fxPure = (absSx > 1e-6 ? Math.sign(sx) * magicCurve(absSx) : 0) * fxMax;
    const fyPure = (absSy > 1e-6 ? -Math.sign(sy) * magicCurve(absSy) : 0) * fyMax;

    // Past-peak lock-up or heavy wheelspin progressively strips lateral grip
    const lockLoss = absSx > 1.25 ? 1.0 / (1.0 + 0.42 * (absSx - 1.25)) : 1.0;
    const fxW = fxPure;
    const fyW = fyPure * lockLoss;

    // Strict combined friction ellipse projection (uses 100% of available grip at the limit)
    const nx = fxW / Math.max(fxMax, 1);
    const ny = fyW / Math.max(fyMax, 1);
    const ellipseR = Math.hypot(nx, ny);
    const scale = ellipseR > 1.0 ? 1.0 / ellipseR : 1.0;
    fx = fxW * scale;
    fy = fyW * scale;

    // Local linearised slope dFx/dKappa for implicit wheel-spin stability (always >= 0)
    const slopeNorm = absSx < 1.0 ? Math.max(0.25, 1.35 * (1.0 - 0.65 * absSx * absSx)) : 0.18;
    dFx_dKappa = (slopeNorm / kPeak) * fxMax * scale;
  } else {
    dFx_dKappa = (1.35 / kPeak) * mu * T.muXScale * fz;
  }

  // Rolling resistance + standing-water displacement drag (~350-450 N total at 300 km/h in deep water) + off-track surface drag
  const vDir = vxWheel > 0.05 ? 1 : vxWheel < -0.05 ? -1 : 0;
  const surfDragN = (wh.surfaceDrag || 0) * (SPEC_2026.baseMass * 0.25) * clamp(speed / 14, 0.12, 1);
  const fWaterDrag = wh.water * (0.5 * 1000 * 0.000032 * vxWheel * vxWheel);
  const fRoll = (SPEC_2026.rollingCoeff * fz + fWaterDrag + surfDragN) * vDir;
  wh.fRoll = fRoll;
  fx -= fRoll;

  // Pneumatic trail self-aligning torque opposes steering angle (acts behind hub -> -fy * trail)
  const trail = 0.032 * Math.exp(-1.5 * Math.abs(sy));
  wh.mzAlign = -fy * trail;

  wh.fx = fx;
  wh.fy = fy;
  // Effective sensitivity dFx/dOmega for implicit wheel integrator
  const vDen = Math.max(absVx, 0.35);
  wh.dFx_dOmega = dFx_dKappa * (g.R / vDen) * (1 - decX);

  // Instantaneous friction power dissipation (W) for thermal & wear updates
  const slipSpeed = Math.hypot(vsX, vyWheel);
  const fMag = Math.hypot(fx, fy);
  wh._workPower += fMag * Math.min(slipSpeed, 35) * h;
  wh._slipMag += sComb * h;
}

/**
 * Update per-wheel tyre surface/core temperatures, wear, and lock-up flat spots once per 120 Hz tick.
 */
export function updateTyreThermalAndWear(wh, dt, p) {
  const { comp, speed, ambientTemp, trackTemp, lapLen, wearMul, punctures } = p;
  const g = WHEEL_GEO[wh.idx];

  const workW = wh._workPower / Math.max(dt, 1e-6);
  const avgSlip = wh._slipMag / Math.max(dt, 1e-6);
  wh._workPower = 0;
  wh._slipMag = 0;

  // Lock-up & wheelspin flags
  const lockRaw = wh.slipRatio < -0.22 && speed > 5
    ? clamp((-wh.slipRatio - 0.22) / 0.55, 0, 1)
    : 0;
  const spinRaw = wh.slipRatio > 0.16 && speed > 1
    ? clamp((wh.slipRatio - 0.16) / 0.55, 0, 1)
    : 0;
  wh.lockIntensity = lockRaw;
  wh.locked = lockRaw > 0.30;
  wh.spinIntensity = spinRaw;
  wh.spinning = spinRaw > 0.25;

  // --- Thermal balance (surface layer + core carcass)
  // Solved analytically so:
  // - Dry slicks stabilize ~80-86 C on straights and 96-114 C through corners
  // - Inters in wet stabilize ~64-84 C; Wets in heavy rain ~46-66 C
  // - Wet treads on dry tarmac overheat rapidly above 120 C with elevated wear
  const qFric = Math.min(workW * 0.0018, 38) + (wh.lockIntensity * 26 + wh.spinIntensity * 20);
  const flexCoeff = comp.isWet ? (comp.id === 'W' ? 1.15 : 1.55) : 1.15;
  const qFlex = (0.25 + (wh.load / 4500)) * (speed / 90) * flexCoeff;
  const dryWetAbuse = comp.isWet && wh.water < 0.14 ? (1 - wh.water / 0.14) * (speed / 55) * 16 : 0;

  const hAir = (0.018 + 0.00070 * speed);
  const hWater = wh.water * (0.026 + 0.00085 * speed);
  const tAir = ambientTemp;
  const tWater = Math.max(14, trackTemp - 6);

  const kCond = 0.30;
  const dTs = (qFric * 0.40 + qFlex * 1.75 + dryWetAbuse * 0.60)
    - hAir * (wh.tempSurface - tAir)
    - hWater * (wh.tempSurface - tWater)
    - 0.018 * (wh.tempSurface - trackTemp)
    - kCond * (wh.tempSurface - wh.tempCore);
  const dTc = (qFlex * 1.00 + dryWetAbuse * 0.18)
    + (kCond * 0.12) * (wh.tempSurface - wh.tempCore)
    - 0.022 * (wh.tempCore - tAir)
    - hWater * 0.12 * (wh.tempCore - tWater);

  wh.tempSurface = clamp(wh.tempSurface + dTs * dt, 15, 195);
  wh.tempCore = clamp(wh.tempCore + dTc * dt, 18, 165);

  // --- Wear accumulation
  const dist = speed * dt;
  const loadNorm = clamp(wh.load / T.fzRef, 0.1, 3.2);
  const thermalOver = Math.max(0, wh.tempSurface - comp.optMax);
  const thermalMul = 1.0 + thermalOver * 0.032 + (comp.isWet && wh.water < 0.10 ? 1.8 : 0);
  const slipEnergy = Math.min(2.4, avgSlip * avgSlip);
  const wearRate = (comp.wearRate * wearMul / Math.max(lapLen, 1000)) * dist
    * (0.38 + 0.85 * loadNorm * (0.4 + 0.9 * slipEnergy)) * thermalMul
    + (wh.lockIntensity * 0.0032 + wh.spinIntensity * 0.0014) * dt;
  wh.wear = clamp(wh.wear + wearRate * (g.front ? 1.0 : 1.04), 0, 1);

  // --- Flat spots from severe braking lock-ups at speed
  if (wh.lockIntensity > 0.35 && speed > 16) {
    const fsGain = wh.lockIntensity * clamp((speed - 16) / 60, 0, 1) * clamp(wh.load / 3500, 0.2, 2.0) * 0.14 * dt;
    wh.flatSpot = clamp(wh.flatSpot + fsGain, 0, 1);
  }

  // Optional punctures (off by default)
  if (punctures && wh.wear >= 0.999) wh.puncture = true;
}

export { COMPOUNDS, getCompound };
