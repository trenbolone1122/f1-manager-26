// Formula 1 Carbon-Carbon Braking System + Rear Brake-by-Wire (BBW) MGU-K Blending.
// Tracks per-wheel brake disc temperature (drives disc glow 0..1), pad friction vs temperature,
// brake bias, hydraulic + electric rear regen blending, and per-wheel ABS pressure modulation.

import { SPEC_2026, WHEEL_GEO, clamp } from './config.js';

const B = SPEC_2026.brakes;
const PU = SPEC_2026.pu;

export function createBrakesState(bias = B.defaultBias) {
  return {
    bias: clamp(bias, 0.48, 0.66),
    bbwHarvestFrac: 0,       // 0..1 share of rear braking handled by MGU-K harvest
    absActive: 0,            // 0..1 aggregate ABS modulation intensity
    absScale: new Float64Array([1, 1, 1, 1]),
    hydTorque: new Float64Array(4),
    totalTorque: new Float64Array(4),
    regenTorqueR: 0,
    harvestW: 0,
  };
}

export function resetBrakes(bs, wheels) {
  bs.bbwHarvestFrac = 0;
  bs.absActive = 0;
  bs.absScale.fill(1);
  bs.hydTorque.fill(0);
  bs.totalTorque.fill(0);
  bs.regenTorqueR = 0;
  bs.harvestW = 0;
  for (let i = 0; i < 4; i++) {
    wheels[i].brakeTemp = B.initTemp;
    wheels[i].brakeGlow = 0;
  }
}

// Carbon-carbon pad efficiency vs temperature (slight drop when cold or overheated)
function padEfficiency(tempC) {
  if (tempC < B.minOptTemp) {
    return clamp(0.86 + 0.14 * ((tempC - 60) / (B.minOptTemp - 60)), 0.84, 1.0);
  }
  if (tempC > B.maxOptTemp) {
    return clamp(1.0 - 0.00055 * (tempC - B.maxOptTemp), 0.78, 1.0);
  }
  return 1.0;
}

/**
 * Evaluate per-wheel brake torques (hydraulic + rear BBW MGU-K harvest) inside each physics substep.
 */
export function evalBrakesSubstep(bs, h, p) {
  const {
    brake, wheels, speed, ers, reverse, absLevel,
    muScale, perfMass, downforceTotal,
  } = p;

  // The caller removes the drive pedal in hold-brake reverse. Manually
  // selected reverse keeps hydraulic brakes, with wheel slip reversed.
  if (brake <= 0.001) {
    bs.hydTorque.fill(0);
    bs.totalTorque.fill(0);
    bs.regenTorqueR = 0;
    bs.harvestW = 0;
    bs.bbwHarvestFrac = 0;
    bs.absActive += (0 - bs.absActive) * Math.min(1, h * 25);
    bs.absScale.fill(1);
    return;
  }

  // Scale peak brake torque cleanly with circuit calibration (perf.mu) so braking balance matches track grip
  const maxT = B.maxTorqueTotal * clamp(muScale, 0.7, 1.45);
  let tTot = brake * maxT;

  // Dynamic front/rear bias
  let biasF = bs.bias;
  if (absLevel >= 1) {
    // With ABS active, proportion front/rear bias dynamically slightly front-of-load-balance
    // so both axles work cleanly near peak friction without rear lock-up during trail braking.
    const fzF = wheels[0].load + wheels[1].load;
    const fzR = wheels[2].load + wheels[3].load;
    const fzTot = fzF + fzR;
    if (fzTot > 100) {
      const idealBias = clamp(fzF / fzTot + 0.035, 0.56, 0.69);
      biasF = 0.25 * bs.bias + 0.75 * idealBias;
    }
  }

  const tReqF = tTot * biasF * 0.5;        // per front wheel
  const tReqRTotal = tTot * (1 - biasF);   // combined rear axle

  // --- Rear Brake-by-Wire (BBW): harvest through MGU-K first, fill remainder hydraulically
  const omegaRear = Math.max(0, 0.5 * (wheels[2].omega + wheels[3].omega));
  let tRegenMax = 0;
  if (!reverse && ers < 0.998 && speed > 6 && omegaRear > 10) {
    // Up to 350 kW electrical regeneration at rear axle
    tRegenMax = (PU.PkHarvest / Math.max(omegaRear, 22)) * 0.92;
  }
  const tRegenTotal = Math.min(tReqRTotal, tRegenMax);
  const tHydR = 0.5 * Math.max(0, tReqRTotal - tRegenTotal);

  bs.regenTorqueR = tRegenTotal;
  bs.bbwHarvestFrac = tReqRTotal > 10 ? clamp(tRegenTotal / tReqRTotal, 0, 1) : 0;

  // --- Per-wheel ABS modulation (when absLevel >= 1) and pad thermal efficiency
  let absSum = 0;
  for (let i = 0; i < 4; i++) {
    const wh = wheels[i];
    const g = WHEEL_GEO[i];
    const padEff = padEfficiency(wh.brakeTemp);
    let tHyd = (g.front ? tReqF : tHydR) * padEff;
    let tReg = g.front ? 0 : 0.5 * tRegenTotal;
    let tWheel = tHyd + tReg;

    if (absLevel >= 1 && speed > 3.5) {
      // Estimate peak available longitudinal braking torque for this corner from live tyre friction
      // Keep substantial braking authority even under high cornering slip so trail-braking still stops the car
      const latRatio = clamp(Math.abs(wh.slipAngle) / (g.front ? 0.115 : 0.112), 0, 1.35);
      const latMargin = Math.sqrt(Math.max(0.42, 1 - Math.min(0.58, latRatio * latRatio * 0.48)));
      // Smooth slip-ratio target around -0.105 straight, -0.072 while trail-braking
      const slipExcess = (reverse ? wh.slipRatio : -wh.slipRatio) - (0.098 * latMargin + 0.012);
      const muLive = (wh.effectiveMu > 0.1 ? wh.effectiveMu : 1.78 * muScale * wh.surfaceGrip) * 1.06;
      const fCap = Math.max(120, wh.load * muLive * 1.02 * latMargin);
      const tCap = fCap * g.R;

      let wantScale = 1.0;
      if (tWheel > tCap) wantScale = Math.min(wantScale, tCap / tWheel);
      if (slipExcess > 0) {
        wantScale = Math.min(wantScale, clamp(1 - slipExcess * 6.5, 0.18, 1.0));
      }
      // Fast release, quick re-apply (realistic race ABS hydraulic modulator ~40-60 Hz)
      const rate = wantScale < bs.absScale[i] ? 65 : 32;
      bs.absScale[i] += (wantScale - bs.absScale[i]) * Math.min(1, h * rate);
      const sc = clamp(bs.absScale[i], 0.18, 1.0);
      tHyd *= sc;
      tReg *= sc;
      tWheel = tHyd + tReg;
      absSum += (1 - sc);
    } else {
      bs.absScale[i] = 1.0;
    }

    bs.hydTorque[i] = tHyd;
    bs.totalTorque[i] = tWheel;
  }

  bs.absActive += (clamp(absSum * 0.5, 0, 1) - bs.absActive) * Math.min(1, h * 25);
  // Actual electrical harvest power (W) from the rear MGU-K braking torque
  const actualRegenR = (bs.totalTorque[2] - bs.hydTorque[2]) + (bs.totalTorque[3] - bs.hydTorque[3]);
  bs.harvestW = Math.max(0, actualRegenR * omegaRear);
}

/**
 * Update per-wheel carbon brake disc temperatures & incandescence glow once per 120 Hz tick.
 */
export function updateBrakeTemps(bs, wheels, dt, speed, waterAvg) {
  for (let i = 0; i < 4; i++) {
    const wh = wheels[i];
    const g = WHEEL_GEO[i];
    const cap = g.front ? B.heatCapacityF : B.heatCapacityR;
    // Hydraulic friction power (W); rear discs stay cooler when MGU-K absorbs braking energy!
    const pHeat = bs.hydTorque[i] * Math.abs(wh.omega) * 0.85;
    // Cooling: duct airflow scales strongly with speed + radiation at high temperatures + wet spray
    const dT = Math.max(0, wh.brakeTemp - B.ambientTemp);
    const pConv = (3.5 + 0.42 * speed) * dT * (1 + 0.55 * waterAvg);
    const tK = wh.brakeTemp + 273.15;
    const tAmbK = B.ambientTemp + 273.15;
    const pRad = 1.8e-9 * (tK * tK * tK * tK - tAmbK * tAmbK * tAmbK * tAmbK);

    wh.brakeTemp = clamp(wh.brakeTemp + ((pHeat - pConv - pRad) / cap) * dt, B.ambientTemp, 1180);
    wh.brakeGlow = clamp((wh.brakeTemp - B.glowStartTemp) / (B.glowFullTemp - B.glowStartTemp), 0, 1);
  }
}
