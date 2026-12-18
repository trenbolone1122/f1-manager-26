// 2026 Formula 1 Drivetrain & Power Unit.
// 1.6L Turbo V6 ICE (400 kW) + 350 kW MGU-K (deploy, harvest, SoC, overtake override taper),
// 8-speed seamless-shift gearbox + reverse, launch clutch, anti-stall, LSD, engine braking, pit limiter.

import { SPEC_2026, WHEEL_GEO, RPM_TO_RAD, RAD_TO_RPM, clamp, lerp } from './config.js';

const PU = SPEC_2026.pu;
const RR_R = WHEEL_GEO[2].R;

function taperOf(v, t) {
  return v <= t[0] ? 1 : v >= t[1] ? 0 : (t[1] - v) / (t[1] - t[0]);
}

export function createDrivetrainState() {
  return {
    gear: 1,              // 1..8 (or 0 for reverse flag handled via `reverse`)
    reverse: false,
    revManual: false,
    rpmRaw: PU.idleRpm,   // 4000..12500 rpm
    rpm: 0.18,            // normalized 0.18..1.02 (compatible with audio.js & HUD)
    shiftT: 0,
    shiftDir: 0,          // +1 upshift, -1 downshift, 0 none
    shifted: 0,           // edge pulse for the current tick
    ers: 0.65,            // state of charge 0..1
    deploy: 0,            // normalized deploy 0..1
    overtakeActive: false,
    turboBoost: 0.2,      // 0..1 turbo spool
    clutch: 0,            // 0 disengaged .. 1 locked
    antiStall: false,
    limiter: false,
    iceKw: 0,
    deployKw: 0,
    harvestKw: 0,
    stopT: 0,             // hold-brake timer for engaging reverse
    gearTop: PU.gearRatios.map(r => (PU.maxRpm * RPM_TO_RAD * RR_R) / r),
  };
}

export function gearForSpeed(v, gearTop) {
  let g = 1;
  while (g < 8 && v > gearTop[g - 1] * 0.955) g++;
  return g;
}

export function resetDrivetrain(dtState, speed) {
  const g = gearForSpeed(Math.max(0, speed), dtState.gearTop);
  dtState.gear = g;
  dtState.reverse = false;
  dtState.revManual = false;
  dtState.shiftT = 0;
  dtState.shiftDir = 0;
  dtState.shifted = 0;
  dtState.stopT = 0;
  dtState.antiStall = false;
  dtState.limiter = false;
  const ratio = PU.gearRatios[g - 1];
  const omegaW = Math.max(0, speed) / RR_R;
  dtState.rpmRaw = clamp(omegaW * ratio * RAD_TO_RPM, PU.idleRpm, PU.maxRpm);
  dtState.rpm = clamp((dtState.rpmRaw - PU.idleRpm) / (PU.maxRpm - PU.idleRpm) * 0.82 + 0.18, 0.18, 1.02);
  dtState.clutch = speed > 5 ? 1 : 0;
  dtState.turboBoost = speed > 20 ? 0.6 : 0.15;
  dtState.iceKw = 0;
  dtState.deployKw = 0;
  dtState.harvestKw = 0;
}

/**
 * Update gear selection, reverse engagement, shift timer, and ERS deployment decision once per 120 Hz tick.
 */
export function stepDrivetrainLogic(ds, dt, p) {
  const {
    u, speed, throttle, brake, omegaRear,
    gearsAssist, gearUp, gearDown,
    overtake, overtakeArmed, energyMode, launchHold, noReverse, limiterSpeed,
  } = p;

  ds.shifted = 0;
  const wasManualReverse = ds.reverse && ds.revManual;

  // --- Reverse engagement (hold brake at standstill in auto, or gearDown from 1st at standstill)
  if (!ds.reverse) {
    if (speed < 1.0 && gearDown && ds.gear === 1 && !noReverse) {
      ds.reverse = true;
      ds.revManual = true;
      ds.gear = 1;
      ds.stopT = 0;
    } else if (speed < 0.6 && brake > 0.5 && throttle < 0.1 && !noReverse) {
      ds.stopT += dt;
      if (ds.stopT > 0.45) {
        ds.reverse = true;
        ds.revManual = false;
        ds.gear = 1;
      }
    } else {
      ds.stopT = 0;
    }
  } else if (ds.revManual) {
    if (gearUp && u > -2.0) {
      ds.reverse = false;
      ds.revManual = false;
      ds.gear = 1;
      ds.stopT = 0;
    }
  } else if (throttle > 0.1 || (brake < 0.1 && u > -0.5)) {
    ds.reverse = false;
    ds.stopT = 0;
  }

  // --- Gearbox shift logic (auto vs manual)
  if (ds.shiftT > 0) {
    ds.shiftT = Math.max(0, ds.shiftT - dt);
    if (ds.shiftT === 0) ds.shiftDir = 0;
  }

  // The paddle edge out of R selects first; don't apply it again as a 1->2 shift.
  if (!ds.reverse && !launchHold && !wasManualReverse) {
    if (gearsAssist === 'auto') {
      if (ds.shiftT <= 0) {
        const vUp = ds.gearTop[ds.gear - 1] * 0.962;
        const vDn = ds.gear > 1 ? ds.gearTop[ds.gear - 2] * 0.78 : -1;
        // Shift up when ground speed OR actual wheel/engine RPM reaches shift threshold (prevents hanging on rev limiter)
        const rpmRatio = (Math.max(0, omegaRear) * PU.gearRatios[ds.gear - 1] * RAD_TO_RPM) / PU.maxRpm;
        if (ds.gear < 8 && (u > vUp || (rpmRatio > 0.975 && u > vUp * 0.88))) {
          ds.gear++;
          ds.shiftT = PU.shiftUpTime;
          ds.shiftDir = 1;
          ds.shifted = 1;
        } else if (ds.gear > 1 && u < vDn) {
          ds.gear--;
          ds.shiftT = PU.shiftDownTime;
          ds.shiftDir = -1;
          ds.shifted = -1;
        }
      }
    } else {
      if (gearUp && ds.gear < 8) {
        ds.gear++;
        ds.shiftT = PU.shiftUpTime;
        ds.shiftDir = 1;
        ds.shifted = 1;
      }
      if (gearDown && ds.gear > 1) {
        // Over-rev protection: block downshift if target gear would exceed 104 % max RPM
        const nextRpm = Math.abs(u / RR_R) * PU.gearRatios[ds.gear - 2] * RAD_TO_RPM;
        if (nextRpm < PU.maxRpm * 1.04) {
          ds.gear--;
          ds.shiftT = PU.shiftDownTime;
          ds.shiftDir = -1;
          ds.shifted = -1;
        }
      }
    }
  }

  // --- ERS deployment mode (2026 rules: standard speed taper vs armed Overtake override taper + HUD energyMode)
  const mode = energyMode === 'overtake' || energyMode === 'harvest' ? energyMode : 'balanced';
  const boost = (!!overtake || mode === 'overtake') && ds.ers > 0.01 && throttle > 0.5 && !ds.reverse && !launchHold;
  const armed = !!overtakeArmed;
  let dep = throttle > 0.2 && !ds.reverse && !launchHold ? clamp(ds.ers / 0.45, 0, 1) : 0;
  if (mode === 'harvest' && !overtake) dep = 0;
  if (boost) dep = 1;
  ds.overtakeActive = boost;
  const otTaper = boost && (armed || mode === 'overtake');
  const tap = taperOf(speed, otTaper ? PU.taperOvertake : PU.taperNormal);
  ds.deploy = dep * tap * throttle;

  // --- Pit lane speed limiter flag
  ds.limiter = !!(limiterSpeed && u > limiterSpeed - 0.5);

  // --- Turbo spool dynamics
  const rn = clamp((ds.rpmRaw - PU.idleRpm) / (PU.maxRpm - PU.idleRpm), 0, 1);
  const boostTarget = throttle * (0.35 + 0.65 * rn);
  const tauTurbo = boostTarget > ds.turboBoost ? 0.16 : 0.09;
  ds.turboBoost += (boostTarget - ds.turboBoost) * (1 - Math.exp(-dt / tauTurbo));
}

/**
 * Compute engine RPM, clutch engagement, ICE + MGU-K axle torque, engine braking, and LSD split.
 * Runs inside each physics substep. Mutates `out` in-place: { torqueRL, torqueRR, liftHarvestW, iceW, deployW }.
 */
export function evalDrivetrainSubstep(ds, h, p, out) {
  const {
    omegaRL, omegaRR, u, throttle, brake,
    powerScale, tcScale, launchHold, limiterSpeed,
  } = p;

  const omegaRear = 0.5 * (omegaRL + omegaRR);
  const ratio = ds.reverse ? PU.reverseRatio : PU.gearRatios[ds.gear - 1];
  const absRatio = Math.abs(ratio);
  // A paddle-selected R uses normal pedals. Only hold-brake R swaps the input.
  const revCmd = ds.revManual ? throttle : brake;

  // Wheel-coupled engine RPM
  const wheelRpm = Math.max(0, ds.reverse ? -omegaRear : omegaRear) * absRatio * RAD_TO_RPM;

  // --- Clutch & Anti-Stall
  let clutch = 1.0;
  let antiStall = false;
  if (launchHold) {
    clutch = 0;
  } else if (ds.reverse) {
    clutch = clamp(revCmd * 1.4, 0, 1);
    if (wheelRpm < PU.idleRpm * 0.95 && revCmd < 0.05) { clutch = 0; antiStall = true; }
  } else if (ds.gear === 1 && wheelRpm < 5600) {
    // Progressive F1 launch clutch bite in 1st gear
    if (throttle > 0.04) {
      clutch = clamp(0.88 + (wheelRpm / 5600) * 0.12, 0.88, 1.0);
    } else {
      clutch = clamp((wheelRpm - 3400) / 1400, 0, 1);
      if (clutch < 0.2) antiStall = true;
    }
  } else if (wheelRpm < PU.idleRpm * 0.92) {
    // Anti-stall disengages clutch if rear wheels slow below idle RPM in any gear
    clutch = clamp((wheelRpm - 2800) / 1100, 0, 1);
    antiStall = clutch < 0.5;
  }
  ds.clutch = clutch;
  ds.antiStall = antiStall;

  // Engine RPM dynamics (smoothly tracks coupled speed or free-revs when clutch open)
  let targetRpm;
  if (launchHold) {
    targetRpm = PU.idleRpm + throttle * 6200;
  } else if (ds.reverse) {
    targetRpm = Math.max(PU.idleRpm + revCmd * 3200, wheelRpm);
  } else if (clutch < 0.99) {
    const freeRpm = PU.idleRpm + throttle * 6800;
    targetRpm = lerp(freeRpm, Math.max(PU.idleRpm, wheelRpm), clutch);
  } else {
    targetRpm = Math.max(PU.idleRpm, wheelRpm);
  }
  // Downshift auto-blip
  if (ds.shiftT > 0 && ds.shiftDir < 0) {
    targetRpm = Math.min(PU.maxRpm * 0.98, targetRpm + 750 * (ds.shiftT / PU.shiftDownTime));
  }
  const rpmRate = clutch > 0.8 ? 55 : 22;
  ds.rpmRaw += (clamp(targetRpm, PU.idleRpm, PU.maxRpm * 1.02) - ds.rpmRaw) * Math.min(1, h * rpmRate);
  ds.rpm = clamp((ds.rpmRaw - PU.idleRpm) / (PU.maxRpm - PU.idleRpm) * 0.82 + 0.18, 0.18, 1.02);

  // --- Power & Torque Computation
  let axleTorque = 0;
  let iceW = 0;
  let deployW = 0;
  let liftHarvestW = 0;

  if (launchHold) {
    out.torqueRL = 0; out.torqueRR = 0;
    out.iceW = 0; out.deployW = 0; out.liftHarvestW = 0;
    return out;
  }

  if (ds.reverse) {
    if (revCmd > 0.05 && u > -14) {
      axleTorque = -revCmd * 2400 * clutch;
    }
    out.torqueRL = 0.5 * axleTorque;
    out.torqueRR = 0.5 * axleTorque;
    out.iceW = Math.abs(axleTorque * omegaRear);
    out.deployW = 0;
    out.liftHarvestW = 0;
    return out;
  }

  // Pit lane speed limiter governor
  let thrEff = throttle * clamp(tcScale, 0, 1);
  if (limiterSpeed && u > limiterSpeed - 0.3) {
    thrEff *= clamp(1 - (u - (limiterSpeed - 0.3)) / 0.8, 0, 1);
  }

  // Rev limiter soft/hard cut
  let revCut = 1.0;
  if (ds.rpmRaw > PU.limiterRpm) {
    revCut = clamp(1 - (ds.rpmRaw - PU.limiterRpm) / (PU.maxRpm - PU.limiterRpm), 0, 1);
  }
  // Seamless upshift brief ignition cut (~45 ms)
  const shiftCut = ds.shiftT > 0 && ds.shiftDir > 0 ? 0.35 : 1.0;

  const omegaEng = Math.max(PU.idleRpm * RPM_TO_RAD, ds.rpmRaw * RPM_TO_RAD);

  // 1.6L Turbo V6 ICE power curve (400 kW peak above ~8,800 rpm, broad turbo torque plateau below)
  const maxIceTorque = (PU.Pice / (8800 * RPM_TO_RAD)) * (0.84 + 0.16 * ds.turboBoost);
  const availIceW = Math.min(PU.Pice, maxIceTorque * omegaEng);
  iceW = powerScale * availIceW * thrEff * revCut * shiftCut;

  // 350 kW MGU-K electric motor (instant torque fill, speed-tapered via ds.deploy)
  // Scale deploy proportionally to TC cut so traction control cleanly tames total torque
  const depFrac = throttle > 0.02 ? clamp(ds.deploy / Math.max(throttle, 0.02), 0, 1) * thrEff : 0;
  const maxKTorque = PU.PkDeploy / Math.max(omegaEng, 360);
  const availKW = Math.min(PU.PkDeploy, maxKTorque * omegaEng);
  deployW = powerScale * availKW * depFrac * revCut * (ds.shiftT > 0 && ds.shiftDir > 0 ? 0.72 : 1.0);

  const drivePowerW = (iceW + deployW) * PU.drivelineEff;
  if (drivePowerW > 1 && clutch > 0.01) {
    // Convert crank power to rear axle torque via active gear ratio
    const crankTorque = drivePowerW / omegaEng;
    axleTorque = crankTorque * absRatio * clutch;
    // Cap launch spike at very low speed to realistic peak driveshaft torque
    axleTorque = Math.min(axleTorque, 6900 * powerScale);
  }

  // Engine braking + off-throttle MGU-K coast harvest
  // Note: when brake pedal is pressed, rear BBW in brakes.js coordinates MGU-K harvest cleanly so rear axle never double-harvests/locks.
  if (throttle < 0.05 && omegaRear > 4 && clutch > 0.2) {
    const offFrac = 1 - throttle / 0.05;
    const rn = clamp((ds.rpmRaw - PU.idleRpm) / (PU.maxRpm - PU.idleRpm), 0, 1);
    const brakeFade = clamp(1 - brake * 3.0, 0, 1);
    const tEngBrake = (55 + 95 * rn) * (absRatio / 8.0) * offFrac * clutch * (0.35 + 0.65 * brakeFade);
    // Lift-off MGU-K harvest only on coast (up to ~120 kW when not braking)
    const wantLiftW = ds.ers < 0.995 && brakeFade > 0.01 ? 120e3 * offFrac * brakeFade * clamp(u / 35, 0.25, 1) : 0;
    const tLiftRegen = wantLiftW / Math.max(omegaRear, 10);
    axleTorque -= (tEngBrake + tLiftRegen);
    liftHarvestW = tLiftRegen * omegaRear;
  }

  // --- Limited-Slip Differential (LSD)
  // Transfers torque from faster-spinning rear wheel to slower/grippier rear wheel
  const dOmega = omegaRL - omegaRR;
  const lockRamp = axleTorque >= 0 ? PU.diffPowerLock : PU.diffCoastLock;
  const tLockMax = PU.diffPreload + Math.abs(axleTorque) * lockRamp;
  const tLock = clamp(dOmega * PU.diffViscous + Math.tanh(dOmega * 3.5) * tLockMax, -tLockMax, tLockMax);

  out.torqueRL = 0.5 * axleTorque - 0.5 * tLock;
  out.torqueRR = 0.5 * axleTorque + 0.5 * tLock;
  out.iceW = iceW;
  out.deployW = deployW;
  out.liftHarvestW = liftHarvestW;
  return out;
}

/**
 * Integrate ERS battery state of charge once per 120 Hz tick.
 */
export function updateErsEnergy(ds, dt, p) {
  const { deployW, harvestW, overtakeArmed, energyMode, throttle, speed, ersEff } = p;
  const mode = energyMode === 'overtake' || energyMode === 'harvest' ? energyMode : 'balanced';
  const eff = clamp(ersEff != null ? ersEff : 1, 0.80, 1.20);
  const deployFrac = clamp(deployW / PU.PkDeploy, 0, 1);
  const otBonusEff = overtakeArmed && ds.overtakeActive ? 0.62 : 1.0;
  const drainRate = (deployFrac * otBonusEff) / (PU.ersFullDrainS * eff);

  // Harvest from brake-by-wire + lift-off regen + slight super-clipping near top speed
  let harvestFrac = clamp(harvestW / PU.PkHarvest, 0, 1);
  if (mode === 'harvest') {
    if (throttle > 0.5 && speed > 55 && ds.ers < 0.98) {
      harvestFrac = Math.max(harvestFrac, 0.14); // aggressive harvest mode super-clipping
    }
  } else if (throttle > 0.9 && speed > 92 && ds.ers < 0.95) {
    harvestFrac = Math.max(harvestFrac, 0.04); // slight top-end clipping recharge
  }
  const harvestMul = mode === 'harvest' ? 1.28 : 1.0;
  const harvestRate = harvestFrac * 0.145 * harvestMul * eff;

  ds.ers = clamp(ds.ers + (harvestRate - drainRate) * dt, 0, 1);
  ds.deployKw = deployW * 0.001;
  ds.harvestKw = harvestW * 0.001;
}
