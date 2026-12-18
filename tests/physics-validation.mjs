// Comprehensive Node validation suite for the 4-wheel 2026 F1 player physics engine.
// Runs pure math at 120 Hz (4 internal substeps = 480 Hz), verifies determinism & stability,
// measures dyno / braking / skidpad / wet / damage / assist metrics, and compares circuit laps
// against js/physics.js (tests/baseline-lap.mjs) and 2026 F1 regulation targets.
//
// Usage: node tests/physics-validation.mjs

import { getTrack } from '../js/race/tracks.js';
import { createPlayerCar as createLegacyCar } from '../js/physics.js';
import * as AI from '../js/ai.js';
import { createDriveCar, SPEC_2026 } from '../js/drive/physics/index.js';
import { createWorld, STEP } from '../js/drive/world.js';

const DT = STEP; // 1 / 120 s
let failures = 0;
const rows = [];

function check(name, pass, measured, target, note = '') {
  if (!pass) failures++;
  rows.push({ name, pass, measured, target, note });
}

function assertFiniteBody(body, tag) {
  const keys = [
    'x', 'y', 'z', 'h', 'vx', 'vz', 'u', 'w', 'r', 's', 'd', 'pitch', 'roll',
    'bodyHeave', 'bodyPitch', 'bodyRoll', 'rideHeightF', 'rideHeightR', 'bottoming',
    'speed', 'ax', 'ay', 'az', 'gx', 'gy', 'gz', 'rpm', 'rpmRaw', 'ers',
    'downforceF', 'downforceR', 'dragForce', 'tyreWear', 'tyreTemp', 'grip',
  ];
  for (const k of keys) {
    if (!Number.isFinite(body[k])) {
      throw new Error(`Non-finite body.${k}=${body[k]} in ${tag}`);
    }
  }
  for (let i = 0; i < 4; i++) {
    const wh = body.wheels[i];
    for (const k of [
      'spinAngle', 'omega', 'steerAngle', 'suspTravel', 'slipRatio', 'slipAngle',
      'load', 'fx', 'fy', 'tempSurface', 'tempCore', 'wear', 'brakeTemp', 'brakeGlow',
      'water', 'aquaplane', 'flatSpot',
    ]) {
      if (!Number.isFinite(wh[k])) {
        throw new Error(`Non-finite wheels[${i}].${k}=${wh[k]} in ${tag}`);
      }
    }
  }
}

// Synthetic flat test pad (no corners, huge width) for pure dyno / braking / skidpad tests
function makeFlatPad(len = 25000, width = 400) {
  const half = width * 0.5;
  return {
    length: len,
    wrap: s => ((s % len) + len) % len,
    at(s, out = {}) {
      out.x = 0; out.y = 0; out.z = s;
      out.tx = 0; out.tz = 1;
      out.nx = 1; out.nz = 0;
      out.h = 0; out.slope = 0; out.k = 0; out.vcurv = 0;
      out.width = width; out.halfW = half; out.kerb = 0;
      return out;
    },
    project(x, z) {
      return { s: ((z % len) + len) % len, d: x };
    },
    surface(s, d) {
      return { type: Math.abs(d) <= half ? 'track' : 'asphalt', pit: false, grip: 1, drag: 0, rumble: 0 };
    },
    edge(s, out = {}) {
      out.halfW = half;
      out.wallL = half + 50; out.wallR = half + 50;
      out.pitSide = null;
      return out;
    },
  };
}

// Constant-radius skidpad path for steady-state lateral-g measurement
function makeSkidpad(radius) {
  const len = 2 * Math.PI * radius;
  return makeFlatPad(len, 1000);
}

// ---------------------------------------------------------------------------
// 1. STRAIGHT-LINE ACCELERATION, TOP SPEED, ACTIVE AERO, SLIPSTREAM & PIT LIMITER
// ---------------------------------------------------------------------------
function runStraightDyno({ aeroAssist = 'auto', overtake = false, traction = 1, slipstream = 0, pitLimiter = false, duration = 28 }) {
  const pad = makeFlatPad();
  const car = createDriveCar({
    path: pad,
    compound: 'S',
    fuelKg: 10,
    assists: { steering: 0, braking: 0, traction, gears: 'auto', aero: aeroAssist },
  });
  car.place(pad, 0, 0, 0, 0);
  car.ers = 1.0;

  let t100 = null, t200 = null, t300 = null, vmax = 0, peakGx = 0, maxTemp = 0;
  let maxSpin = 0, pitSpeed = 0;
  const steps = Math.round(duration / DT);
  for (let i = 0; i < steps; i++) {
    const t = i * DT;
    car.step(
      DT,
      { steer: 0, throttle: 1, brake: 0, overtake },
      { path: pad, noWalls: true, straightZone: aeroAssist === 'auto', overtakeArmed: overtake, slipstream, pitLimiter },
    );
    const kmh = car.speed * 3.6;
    if (t100 === null && kmh >= 100) t100 = t;
    if (t200 === null && kmh >= 200) t200 = t;
    if (t300 === null && kmh >= 300) t300 = t;
    if (kmh > vmax) vmax = kmh;
    if (car.gx > peakGx) peakGx = car.gx;
    if (car.tyreTemp > maxTemp) maxTemp = car.tyreTemp;
    if (car.wheelspin > maxSpin) maxSpin = car.wheelspin;
    if (pitLimiter && t > 8) pitSpeed = kmh;
    if (i % 60 === 0) assertFiniteBody(car, 'dyno');
  }
  assertFiniteBody(car, 'dyno-end');
  return { t100, t200, t300, vmax, peakGx, maxTemp, maxSpin, pitSpeed, endErs: car.ers, aero: car.aero, aeroFlap: car.aeroFlap };
}

const dynoCorner = runStraightDyno({ aeroAssist: 'manual', overtake: false, traction: 1 });
const dynoStraight = runStraightDyno({ aeroAssist: 'auto', overtake: false, traction: 1 });
const dynoOvertake = runStraightDyno({ aeroAssist: 'auto', overtake: true, traction: 1 });
const dynoSlip = runStraightDyno({ aeroAssist: 'auto', overtake: false, traction: 1, slipstream: 0.70 });
const dynoRaw = runStraightDyno({ aeroAssist: 'auto', overtake: false, traction: 0, duration: 10 });
const dynoPit = runStraightDyno({ aeroAssist: 'manual', overtake: false, traction: 1, pitLimiter: true, duration: 10 });

check('0-100 km/h (launch, TC=1)', dynoStraight.t100 >= 2.2 && dynoStraight.t100 <= 3.1, `${dynoStraight.t100.toFixed(2)} s`, '2.2 - 3.1 s', `peak ${dynoStraight.peakGx.toFixed(2)} g`);
check('0-200 km/h (launch, TC=1)', dynoStraight.t200 >= 4.2 && dynoStraight.t200 <= 5.4, `${dynoStraight.t200.toFixed(2)} s`, '4.2 - 5.4 s', `TC=0 wheelspin=${dynoRaw.maxSpin.toFixed(2)}`);
check('Top speed (Corner aero)', dynoCorner.vmax >= 305 && dynoCorner.vmax <= 326, `${dynoCorner.vmax.toFixed(1)} km/h`, '305 - 326 km/h', `flap=${dynoCorner.aeroFlap.toFixed(2)}`);
check('Top speed (Straight aero)', dynoStraight.vmax >= 332 && dynoStraight.vmax <= 350, `${dynoStraight.vmax.toFixed(1)} km/h`, '332 - 350 km/h', `+${(dynoStraight.vmax - dynoCorner.vmax).toFixed(1)} km/h vs corner`);
check('Top speed (Overtake mode)', dynoOvertake.vmax > dynoStraight.vmax + 6 && dynoOvertake.vmax <= 365, `${dynoOvertake.vmax.toFixed(1)} km/h`, '> straight + 6', `+${(dynoOvertake.vmax - dynoStraight.vmax).toFixed(1)} km/h vs straight`);
check('Slipstream top speed boost', dynoSlip.vmax > dynoStraight.vmax + 5, `${dynoSlip.vmax.toFixed(1)} km/h`, '> straight + 5', `+${(dynoSlip.vmax - dynoStraight.vmax).toFixed(1)} km/h at 0.70 tow`);
check('Pit lane speed limiter', Math.abs(dynoPit.pitSpeed - 80) < 2.5, `${dynoPit.pitSpeed.toFixed(1)} km/h`, '80.0 +/- 2.5 km/h', '');

// ---------------------------------------------------------------------------
// 2. BRAKING 300 -> 80 KM/H, DISC GLOW, REAR BBW HARVEST & LOCK-UP FLAT SPOTS
// ---------------------------------------------------------------------------
function runBrakingTest({ absLevel = 1, brakeBias = SPEC_2026.brakes.defaultBias }) {
  const pad = makeFlatPad();
  const car = createDriveCar({
    path: pad,
    compound: 'S',
    fuelKg: 10,
    brakeBias,
    assists: { steering: 0, braking: absLevel, traction: 0, gears: 'auto', aero: 'auto' },
  });
  car.place(pad, 0, 0, 0, 300 / 3.6);
  car.ers = 0.40;
  // Let suspension settle for 0.15 s at 300 km/h before braking
  for (let i = 0; i < 18; i++) {
    car.step(DT, { steer: 0, throttle: 0.7, brake: 0 }, { path: pad, noWalls: true });
  }
  const z0 = car.z;
  const ers0 = car.ers;
  let t = 0, peakDecelG = 0, maxTempF = 0, maxTempR = 0, maxGlowF = 0;
  let maxHarvestKw = 0, maxBbwFrac = 0, maxLockF = 0, maxFlatF = 0;
  for (let i = 0; i < 120 * 6; i++) {
    car.step(DT, { steer: 0, throttle: 0, brake: 1.0 }, { path: pad, noWalls: true });
    t += DT;
    if (-car.gx > peakDecelG) peakDecelG = -car.gx;
    maxTempF = Math.max(maxTempF, car.wheels[0].brakeTemp, car.wheels[1].brakeTemp);
    maxTempR = Math.max(maxTempR, car.wheels[2].brakeTemp, car.wheels[3].brakeTemp);
    maxGlowF = Math.max(maxGlowF, car.wheels[0].brakeGlow, car.wheels[1].brakeGlow);
    maxHarvestKw = Math.max(maxHarvestKw, car.harvestKw);
    maxBbwFrac = Math.max(maxBbwFrac, car.bbwHarvestFrac);
    maxLockF = Math.max(maxLockF, car.wheels[0].lockIntensity, car.wheels[1].lockIntensity);
    maxFlatF = Math.max(maxFlatF, car.wheels[0].flatSpot, car.wheels[1].flatSpot);
    if (car.speed * 3.6 <= 80) break;
  }
  assertFiniteBody(car, 'braking');
  return {
    dist: car.z - z0,
    time: t,
    peakDecelG,
    maxTempF,
    maxTempR,
    maxGlowF,
    maxHarvestKw,
    maxBbwFrac,
    ersGain: car.ers - ers0,
    maxLockF,
    maxFlatF,
  };
}

const brkAbs = runBrakingTest({ absLevel: 1 });
const brkRaw = runBrakingTest({ absLevel: 0, brakeBias: 0.64 });

check('Braking 300-80 km/h distance', brkAbs.dist >= 85 && brkAbs.dist <= 135, `${brkAbs.dist.toFixed(1)} m (${brkAbs.time.toFixed(2)} s)`, '85 - 135 m', `peak ${brkAbs.peakDecelG.toFixed(2)} g`);
check('Peak braking deceleration', brkAbs.peakDecelG >= 4.2 && brkAbs.peakDecelG <= 6.2, `${brkAbs.peakDecelG.toFixed(2)} g`, '4.2 - 6.2 g', `disc F=${brkAbs.maxTempF.toFixed(0)}C R=${brkAbs.maxTempR.toFixed(0)}C glow=${brkAbs.maxGlowF.toFixed(2)}`);
check('Rear BBW & MGU-K harvest', brkAbs.maxHarvestKw >= 200 && brkAbs.ersGain > 0.05 && brkAbs.maxBbwFrac > 0.15, `${brkAbs.maxHarvestKw.toFixed(0)} kW (+${(brkAbs.ersGain * 100).toFixed(1)}% SoC)`, '>=200 kW, SoC+', `BBW=${(brkAbs.maxBbwFrac * 100).toFixed(0)}%`);
check('ABS=0 front lock-up & flat spot', brkRaw.maxLockF > 0.5 && brkRaw.maxFlatF > 0.05, `lock=${brkRaw.maxLockF.toFixed(2)} flat=${brkRaw.maxFlatF.toFixed(3)}`, 'lock>0.5, flat>0.05', 'front bias 64%');

// ---------------------------------------------------------------------------
// 3. STEADY-STATE LATERAL G AT 100 / 200 / 280 KM/H (UNASSISTED)
// ---------------------------------------------------------------------------
function runSkidpad(targetKmh, compound = 'S', weather = null, lineOffset = 0) {
  const pad = makeSkidpad(300);
  const car = createDriveCar({
    path: pad,
    compound,
    fuelKg: 10,
    weather: weather || { rain: 0, wet: 0, line: 0 },
    assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'manual' },
  });
  const targetV = targetKmh / 3.6;
  car.place(pad, 0, 0, 0, targetV);
  // The flat pad has no racing line. Hold the test strip at a constant
  // lateral offset during the turn, leaving per-wheel water sampling live.
  if (weather) car.setLine({ at: () => car.d - lineOffset });
  // Ramp steer smoothly up to the maximum sustained lateral g without spinning (|beta| < 10 deg)
  let bestG = 0, bestSpeed = targetKmh, spun = false, maxRollDeg = 0;
  let steerCmd = 0;
  const maxSteer = targetKmh < 140 ? 0.55 : targetKmh < 230 ? 0.25 : 0.14;
  for (let i = 0; i < 120 * 9; i++) {
    const t = i * DT;
    steerCmd = Math.min(maxSteer, (t / 7.5) * maxSteer);
    const vErr = targetV - car.speed;
    const thr = Math.max(0, Math.min(1, 0.35 + vErr * 0.28));
    const brk = Math.max(0, Math.min(1, -vErr * 0.12));
    car.step(DT, { steer: steerCmd, throttle: thr, brake: brk, overtake: targetKmh >= 260 }, { path: pad, noWalls: true, overtakeArmed: true });
    const betaDeg = Math.abs(car.slipAngle * 180 / Math.PI);
    if (betaDeg > 16) { spun = true; break; }
    if (t > 1.5 && betaDeg < 9) {
      const g = Math.abs(car.gy);
      if (g > bestG) { bestG = g; bestSpeed = car.speed * 3.6; }
      maxRollDeg = Math.max(maxRollDeg, Math.abs(car.bodyRoll * 180 / Math.PI));
    }
  }
  assertFiniteBody(car, `skidpad-${targetKmh}`);
  return { bestG, bestSpeed, spun, maxRollDeg };
}

const lat100 = runSkidpad(100);
const lat200 = runSkidpad(200);
const lat280 = runSkidpad(280);

check('Lateral g @ 100 km/h (unassisted)', !lat100.spun && lat100.bestG >= 1.7 && lat100.bestG <= 2.4, `${lat100.bestG.toFixed(2)} g @ ${lat100.bestSpeed.toFixed(0)} km/h`, '1.7 - 2.4 g', `roll ${lat100.maxRollDeg.toFixed(2)} deg`);
check('Lateral g @ 200 km/h (unassisted)', !lat200.spun && lat200.bestG >= 2.7 && lat200.bestG <= 3.7, `${lat200.bestG.toFixed(2)} g @ ${lat200.bestSpeed.toFixed(0)} km/h`, '2.7 - 3.7 g', `roll ${lat200.maxRollDeg.toFixed(2)} deg`);
check('Lateral g @ 280 km/h (unassisted)', !lat280.spun && lat280.bestG >= 3.8 && lat280.bestG <= 5.2, `${lat280.bestG.toFixed(2)} g @ ${lat280.bestSpeed.toFixed(0)} km/h`, '3.8 - 5.2 g', `roll ${lat280.maxRollDeg.toFixed(2)} deg`);

// ---------------------------------------------------------------------------
// 4. CIRCUIT LAPS VS BASELINE (js/physics.js) & 2026 TARGETS
// ---------------------------------------------------------------------------
function runBaselineLap(circuitId) {
  const T = getTrack(circuitId);
  const { path, line, profile, perf, zones } = T;
  const car = createLegacyCar({ path, perf, compound: 'S', fuelLaps: 3, assists: { steering: 1, braking: 1, traction: 2, gears: 'auto', aero: 'auto' } });
  const ap = AI.createAutopilot({ path, line, profile, perf });
  car.place(path.length - 250, line.at(path.length - 250, 'd'), 60);
  let t = 0, lapStart = null, lastS = car.s, best = Infinity;
  while (t < 300 && !Number.isFinite(best)) {
    const a = ap.drive(car, 1.0);
    const lim = car.steerLimit(car.speed, 1);
    car.step(DT, { steer: Math.max(-1, Math.min(1, a.steerAngle / Math.max(lim, 1e-3))), throttle: a.throttle, brake: a.brake, overtake: true }, { straightZone: zones.inZone(car.s), overtakeArmed: false });
    t += DT;
    if (car.s < lastS - path.length / 2) {
      if (lapStart != null) best = t - lapStart;
      lapStart = t;
    }
    lastS = car.s;
  }
  return { time: best, target: T.circuit.targetLap };
}

function runNewLap(circuitId, opts = {}, maxSec = 175) {
  const w = createWorld({ circuitId, mode: 'trial', compound: opts.compound || 'S', weather: opts.weather });
  const sectors = [];
  let lap = null, hits = 0, vmax = 0, maxBot = 0, maxAqua = 0, maxGlow = 0;
  for (let i = 0; i < 120 * maxSec; i++) {
    // The production pilot already accounts for rain, compound and aquaplaning.
    w.step(DT, w.autoControls(1.0));
    const b = w.body;
    if (b.speed * 3.6 > vmax) vmax = b.speed * 3.6;
    if (b.bottoming > maxBot) maxBot = b.bottoming;
    if (b.aquaplane > maxAqua) maxAqua = b.aquaplane;
    if (b.brakeGlowMax > maxGlow) maxGlow = b.brakeGlowMax;
    if (i % 120 === 0) assertFiniteBody(b, `lap-${circuitId}`);
    for (const e of w.drain()) {
      if (e.type === 'hit') hits++;
      if (e.type === 'sector') {
        if (e.index !== sectors.length || !(e.time > 0 && Number.isFinite(e.time))) {
          throw new Error(`Invalid sector ${e.index} at ${circuitId}: ${e.time}`);
        }
        sectors.push(e.time);
      }
      if (e.type === 'lap') { lap = e; break; }
    }
    if (lap) break;
  }
  assertFiniteBody(w.body, `lap-end-${circuitId}`);
  if (!lap || !Number.isFinite(lap.time)) throw new Error(`No timed lap at ${circuitId} on ${opts.compound || 'S'}`);
  if (sectors.length !== 3 || Math.abs(sectors.reduce((a, t) => a + t, 0) - lap.time) >= 0.02) {
    throw new Error(`Sector times at ${circuitId} do not match lap ${lap.time}: ${sectors.join('/')}`);
  }
  return {
    time: lap.time,
    valid: lap.valid,
    sectors,
    hits,
    vmax,
    maxBot,
    maxAqua,
    maxGlow,
    damage: w.body.damage,
    tyreTemp: w.body.tyreTemp,
    tyreWear: w.body.tyreWear,
    endWet: w.weather.wet,
  };
}

const spaBase = runBaselineLap('spa');
const spaNew = runNewLap('spa');
const monBase = runBaselineLap('monaco');
const monNew = runNewLap('monaco');
const bakuBase = runBaselineLap('baku');
const bakuNew = runNewLap('baku');
const monzaBase = runBaselineLap('monza');
const monzaNew = runNewLap('monza');

check('Spa lap (dry S)', spaNew.valid && spaNew.time > 100 && spaNew.time < 112, `${spaNew.time.toFixed(2)} s (valid)`, `100-112 s (base ${spaBase.time.toFixed(2)}s)`, `vmax ${spaNew.vmax.toFixed(0)} km/h, plank=${spaNew.maxBot.toFixed(2)}, T=${spaNew.tyreTemp.toFixed(0)}C`);
check('Monaco street lap (dry S)', monNew.valid && monNew.time > 69 && monNew.time < 79 && monNew.hits === 0, `${monNew.time.toFixed(2)} s (valid)`, `69-79 s (base ${monBase.time.toFixed(2)}s)`, `vmax ${monNew.vmax.toFixed(0)} km/h, hits=${monNew.hits}, glow=${monNew.maxGlow.toFixed(2)}`);
check('Baku street lap (dry S)', bakuNew.valid && bakuNew.time > 99 && bakuNew.time < 111 && bakuNew.hits === 0, `${bakuNew.time.toFixed(2)} s (valid)`, `99-111 s (base ${bakuBase.time.toFixed(2)}s)`, `vmax ${bakuNew.vmax.toFixed(0)} km/h, hits=${bakuNew.hits}`);
check('Monza lap (dry S)', monzaNew.valid && monzaNew.time > 79 && monzaNew.time < 89 && monzaNew.hits === 0, `${monzaNew.time.toFixed(2)} s (valid)`, `79-89 s (base ${monzaBase.time.toFixed(2)}s)`, `vmax ${monzaNew.vmax.toFixed(0)} km/h, hits=${monzaNew.hits}`);

// ---------------------------------------------------------------------------
// 5. WET WEATHER, COMPOUND CROSSOVER, SLICKS ON WET & DRYING RACING LINE
// ---------------------------------------------------------------------------
// Match the wet-road benchmark in drive-world.mjs for the Monza comparison.
// Give both compounds the same rain and starting water, and require a real
// slick lap instead of treating a timeout as an infinite pace difference.
const wetStart = { rain: 0.40, wet: 0.45 };
const monzaDampI = runNewLap('monza', { compound: 'I', weather: wetStart });
const monzaDampM = runNewLap('monza', { compound: 'M', weather: wetStart }, 330);
const monzaHeavyW = runNewLap('monza', { compound: 'W', weather: { rain: 0.50, wet: 0.80 } });
const monzaHeavyI = runNewLap('monza', { compound: 'I', weather: { rain: 0.50, wet: 0.80 } }, 150);
const spaWetI = runNewLap('spa', { compound: 'I', weather: wetStart });
// Separate slick aquaplaning check in light rain. This is a peak contact
// patch measurement, not a lap-time comparison with the intermediate.
const spaSlick = runNewLap('spa', { compound: 'M', weather: { rain: 0.10, wet: 0.42 } });
const monzaDryI = runNewLap('monza', { compound: 'I', weather: { rain: 0, wet: 0 } });

// Drying racing line grip delta test (wet=0.55 off-line, line=0.12 on dry line)
const dryLineLatOn = runSkidpad(150, 'S', { rain: 0, wet: 0.55, line: 0.12 });
const dryLineLatOff = runSkidpad(150, 'S', { rain: 0, wet: 0.55, line: 0.12 }, 6);

check('Wet vs dry delta (Monza damp I)', monzaDampI.valid && monzaDampI.time > monzaNew.time + 6 && monzaDampI.time < monzaNew.time + 16, `${monzaDampI.time.toFixed(2)} s (+${(monzaDampI.time - monzaNew.time).toFixed(1)} s)`, '+6 to +16 s vs dry', `hits=${monzaDampI.hits}, T=${monzaDampI.tyreTemp.toFixed(0)}C`);
check('Wet vs dry delta (Spa damp I)', spaWetI.valid && spaWetI.time > spaNew.time + 8 && spaWetI.time < spaNew.time + 20, `${spaWetI.time.toFixed(2)} s (+${(spaWetI.time - spaNew.time).toFixed(1)} s)`, '+8 to +20 s vs dry', `T=${spaWetI.tyreTemp.toFixed(0)}C`);
check('Slicks on wet aquaplaning', monzaDampM.maxAqua > 0.35 && monzaDampM.time > monzaDampI.time + 15 && spaSlick.maxAqua > 0.45, `Monza ${monzaDampM.maxAqua.toFixed(2)}, Spa ${spaSlick.maxAqua.toFixed(2)}`, 'aqua>0.35/0.45, +15s', `Monza M=${monzaDampM.time.toFixed(1)}s, Spa hits=${spaSlick.hits}`);
check('Heavy rain crossover (W > I)', monzaHeavyW.time < monzaHeavyI.time && monzaHeavyI.maxAqua > 0.35 && monzaHeavyW.maxAqua < 0.2, `W=${monzaHeavyW.time.toFixed(1)}s vs I=${monzaHeavyI.time.toFixed(1)}s`, 'W faster, less aqua', `aqua W=${monzaHeavyW.maxAqua.toFixed(2)} I=${monzaHeavyI.maxAqua.toFixed(2)}`);
check('Inters on dry overheat & slower', monzaDryI.time > monzaNew.time + 3 && monzaDryI.tyreTemp > monzaNew.tyreTemp + 15, `${monzaDryI.time.toFixed(1)} s, T=${monzaDryI.tyreTemp.toFixed(0)}C`, '>dry+3s, T>dry+15C', `dry S T=${monzaNew.tyreTemp.toFixed(0)}C`);
check('Drying racing line grip gain', dryLineLatOn.bestG > dryLineLatOff.bestG + 0.45, `on=${dryLineLatOn.bestG.toFixed(2)}g vs off=${dryLineLatOff.bestG.toFixed(2)}g`, 'on > off + 0.45g', 'slicks w=0.55 / line=0.12');

// ---------------------------------------------------------------------------
// 6. FRONT-WING DAMAGE & AERO LOSS + DIRTY AIR
// ---------------------------------------------------------------------------
function runAeroDamageAndWake() {
  const pad = makeFlatPad();
  const cClean = createDriveCar({ path: pad, compound: 'S', fuelKg: 10, assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'manual' } });
  const cDmg = createDriveCar({ path: pad, compound: 'S', fuelKg: 10, assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'manual' } });
  const cDirty = createDriveCar({ path: pad, compound: 'S', fuelKg: 10, assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'manual' } });
  for (const c of [cClean, cDmg, cDirty]) c.place(pad, 0, 0, 0, 250 / 3.6);
  cDmg.damageFront = 0.80;
  cDmg.damage = 0.80;
  for (let i = 0; i < 60; i++) {
    cClean.step(DT, { steer: 0, throttle: 0.7, brake: 0 }, { path: pad, noWalls: true });
    cDmg.step(DT, { steer: 0, throttle: 0.7, brake: 0 }, { path: pad, noWalls: true });
    cDirty.step(DT, { steer: 0, throttle: 0.7, brake: 0 }, { path: pad, noWalls: true, dirtyAir: 0.80 });
  }
  return {
    dfFclean: cClean.downforceF,
    dfFdmg: cDmg.downforceF,
    balClean: cClean.aeroBalanceF,
    balDmg: cDmg.aeroBalanceF,
    dfClean: cClean.downforce,
    dfDirty: cDirty.downforce,
  };
}
const aeroTest = runAeroDamageAndWake();
const wingLossPct = (1 - aeroTest.dfFdmg / aeroTest.dfFclean) * 100;
const dirtyLossPct = (1 - aeroTest.dfDirty / aeroTest.dfClean) * 100;
check('Front wing damage aero loss', wingLossPct > 25 && aeroTest.balDmg < aeroTest.balClean - 0.05, `-${wingLossPct.toFixed(1)}% front DF`, '>25% loss, rearward bal', `bal ${(aeroTest.balClean*100).toFixed(1)}% -> ${(aeroTest.balDmg*100).toFixed(1)}%`);
check('Dirty air downforce loss', dirtyLossPct > 12 && dirtyLossPct < 30, `-${dirtyLossPct.toFixed(1)}% total DF`, '12 - 30% @ 0.80 wake', '');

// ---------------------------------------------------------------------------
// 7. STABILITY & EDGE CASES: KERB STRIKES, SPINS, STANDSTILL, REVERSE, DETERMINISM
// ---------------------------------------------------------------------------
// 7a. High-speed kerb strike on Monza
function runKerbStrike() {
  const { path } = getTrack('monza');
  const car = createDriveCar({ path, compound: 'S', assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'manual' } });
  // Scan for a kerb location on Monza
  let kerbS = 500, kerbSide = 1;
  for (let s = 0; s < path.length; s += 5) {
    const e = path.edge(s);
    if (e.kerbL > 0) { kerbS = s; kerbSide = 1; break; }
    if (e.kerbR > 0) { kerbS = s; kerbSide = -1; break; }
  }
  const eK = path.edge(kerbS);
  const kerbD = kerbSide > 0 ? (eK.halfW + 0.35) : -(eK.halfW + 0.35);
  car.place(path, path.wrap(kerbS - 40), kerbD, 0, 220 / 3.6);
  let sawKerb = false, maxSusp = 0, maxRumble = 0;
  for (let i = 0; i < 120 * 2; i++) {
    car.step(DT, { steer: 0, throttle: 0.6, brake: 0 }, { path });
    if (car.onKerb) sawKerb = true;
    for (let w = 0; w < 4; w++) maxSusp = Math.max(maxSusp, Math.abs(car.wheels[w].suspTravel));
    maxRumble = Math.max(maxRumble, car.kerbIntensity);
    assertFiniteBody(car, 'kerb-strike');
  }
  return { sawKerb, maxSusp, maxRumble, speedEnd: car.speed * 3.6 };
}
const kerbRes = runKerbStrike();
check('Stability: high-speed kerb strike', kerbRes.sawKerb && kerbRes.maxSusp > 0.005 && kerbRes.maxSusp < 0.08, `kerb=${kerbRes.sawKerb}, susp=${(kerbRes.maxSusp*1000).toFixed(1)}mm`, 'finite, kick < 80mm', `rumble=${kerbRes.maxRumble.toFixed(2)}`);

// 7b. Violent high-speed spin (240 km/h full-lock snap after rear contact)
function runSpinTest() {
  const pad = makeFlatPad();
  const car = createDriveCar({ path: pad, compound: 'S', assists: { steering: 0, braking: 0, traction: 0, gears: 'auto', aero: 'manual' } });
  car.place(pad, 0, 0, 0, 240 / 3.6);
  // Simultaneous hard braking and full lock can just lock the fronts.
  // Reproduce a rear wing loss and a lateral hit at the rear axle instead.
  car.damageRear = 1;
  car.applyImpulse(-3000, 0, car.x, car.z - SPEC_2026.b);
  let maxR = 0, rotation = 0;
  for (let i = 0; i < 120 * 5; i++) {
    const ctrl = i < 90
      ? { steer: 1.0, throttle: 1.0, brake: 0.3 }
      : { steer: 0, throttle: 0, brake: 1.0 };
    car.step(DT, ctrl, { path: pad, noWalls: true, noReverse: true });
    maxR = Math.max(maxR, Math.abs(car.r));
    rotation += car.r * DT;
    assertFiniteBody(car, 'spin');
  }
  return { maxR, rotation: Math.abs(rotation), endYaw: Math.abs(car.r), endSpeed: car.speed * 3.6 };
}
const spinRes = runSpinTest();
check('Stability: violent spin & recovery', spinRes.maxR > 1.2 && spinRes.maxR <= 4.5 && spinRes.endSpeed < 30 && spinRes.rotation > Math.PI && spinRes.endYaw < 0.1, `max |r|=${spinRes.maxR.toFixed(2)} rad/s, end=${spinRes.endSpeed.toFixed(1)} km/h`, 'finite, settles', `rotation ${(spinRes.rotation * 180 / Math.PI).toFixed(0)} deg`);

// 7c. Standstill hold (30 s on flat & on Spa slope)
function runStandstillTest() {
  const pad = makeFlatPad();
  const car = createDriveCar({ path: pad, compound: 'M' });
  car.place(pad, 100, 0, 0, 0);
  const x0 = car.x, z0 = car.z;
  for (let i = 0; i < 120 * 30; i++) {
    car.step(DT, { steer: 0, throttle: 0, brake: 0 }, { path: pad, noWalls: true });
    if (i % 120 === 0) assertFiniteBody(car, 'standstill');
  }
  const drift = Math.hypot(car.x - x0, car.z - z0);
  return { drift, speed: car.speed, rpm: car.rpmRaw, antiStall: car.antiStall };
}
const standRes = runStandstillTest();
check('Stability: 30s standstill hold', standRes.drift < 0.01 && standRes.speed < 0.01 && standRes.rpm >= 3500, `drift=${standRes.drift.toFixed(5)} m, idle=${standRes.rpm.toFixed(0)} rpm`, 'drift<0.01m, finite', '');

// 7d. Reverse gear engagement & backing up
function runReverseTest() {
  const pad = makeFlatPad();
  const car = createDriveCar({ path: pad, compound: 'M', assists: { steering: 0, braking: 0, traction: 1, gears: 'auto', aero: 'manual' } });
  car.place(pad, 200, 0, 0, 0);
  const z0 = car.z;
  // The downshift explicitly selects R even with automatic forward gears.
  car.step(DT, { steer: 0, throttle: 0, brake: 0, gearDown: true }, { path: pad, noWalls: true });
  let minU = 0, wasRev = false;
  for (let i = 0; i < 120 * 4; i++) {
    car.step(DT, { steer: 0.15, throttle: 0.8, brake: 0 }, { path: pad, noWalls: true });
    if (car.reverse) wasRev = true;
    if (car.u < minU) minU = car.u;
    assertFiniteBody(car, 'reverse');
  }
  // Stop while still in R. Release the brake when selecting first so that
  // continued pressure at rest does not request hold-brake reverse again.
  for (let i = 0; i < 120 * 2; i++) {
    if (i === 180 && !(car.reverse && car.speed < 0.1)) throw new Error('Failed to stop in manual reverse');
    car.step(DT, { steer: 0, throttle: 0, brake: i < 180 ? 1 : 0, gearUp: i === 180 }, { path: pad, noWalls: true });
    assertFiniteBody(car, 'reverse-stop');
  }
  return { wasRev, peakRevKmh: -minU * 3.6, deltaZ: car.z - z0, endRev: car.reverse };
}
const revRes = runReverseTest();
check('Stability: reverse gear & stop', revRes.wasRev && revRes.peakRevKmh > 25 && revRes.deltaZ < -10 && !revRes.endRev, `peak -${revRes.peakRevKmh.toFixed(1)} km/h, dz=${revRes.deltaZ.toFixed(1)}m`, 'rev > 25 km/h, exits R', '');

// 7e. Strict determinism (bit-for-bit identical over 30 s Spa run)
function runDeterminism() {
  const runOnce = () => {
    const w = createWorld({ circuitId: 'spa', mode: 'trial', compound: 'S' });
    for (let i = 0; i < 120 * 30; i++) w.step(DT, w.autoControls(1.0));
    const b = w.body;
    return [b.x, b.y, b.z, b.h, b.u, b.w, b.r, b.ers, b.tyreTemp, ...b.wheels.map(wh => wh.spinAngle)];
  };
  const a = runOnce();
  const b = runOnce();
  let maxDiff = 0;
  for (let i = 0; i < a.length; i++) maxDiff = Math.max(maxDiff, Math.abs(a[i] - b[i]));
  return maxDiff;
}
const detDiff = runDeterminism();
check('Determinism (2x 30s Spa @ 120Hz)', detDiff === 0, `maxDiff = ${detDiff}`, '0 (exact)', '4 substeps = 480 Hz');

// ---------------------------------------------------------------------------
// PRINT VALIDATION TABLE
// ---------------------------------------------------------------------------
const pad = (s, n) => String(s).length >= n ? String(s).slice(0, n) : String(s) + ' '.repeat(n - String(s).length);
const lineSep = '-'.repeat(118);

console.log('\n2026 F1 FOUR-WHEEL PHYSICS VALIDATION REPORT (120 Hz fixed step, 4 substeps = 480 Hz)\n');
console.log(lineSep);
console.log(`${pad('TEST', 34)} | ${pad('STAT', 4)} | ${pad('MEASURED', 28)} | ${pad('TARGET', 22)} | NOTES`);
console.log(lineSep);
for (const r of rows) {
  console.log(`${pad(r.name, 34)} | ${pad(r.pass ? 'PASS' : 'FAIL', 4)} | ${pad(r.measured, 28)} | ${pad(r.target, 22)} | ${r.note}`);
}
console.log(lineSep);

console.log('\nCIRCUIT LAP COMPARISON (Scripted Autopilot vs js/physics.js Baseline vs 2026 Targets):');
console.log(`${pad('CIRCUIT', 12)} | ${pad('NEW 4-WHEEL', 14)} | ${pad('BASELINE', 12)} | ${pad('CIRCUIT TARGET', 14)} | ${pad('DELTA VS BASE', 14)} | DETAILS`);
console.log('-'.repeat(102));
for (const [name, nw, bs] of [
  ['Spa', spaNew, spaBase],
  ['Monaco', monNew, monBase],
  ['Baku', bakuNew, bakuBase],
  ['Monza', monzaNew, monzaBase],
]) {
  const delta = nw.time - bs.time;
  const sStr = nw.sectors.length === 3 ? `S ${nw.sectors.map(x => x.toFixed(2)).join('/')}` : '';
  console.log(
    `${pad(name, 12)} | ${pad(`${nw.time.toFixed(2)} s`, 14)} | ${pad(`${bs.time.toFixed(2)} s`, 12)} | ${pad(`${bs.target.toFixed(2)} s`, 14)} | ${pad(`${delta >= 0 ? '+' : ''}${delta.toFixed(2)} s`, 14)} | vmax=${nw.vmax.toFixed(0)} km/h hits=${nw.hits} ${sStr}`
  );
}
console.log('-'.repeat(102));
console.log(`\nSUMMARY: ${rows.length - failures}/${rows.length} checks passed.\n`);
process.exit(failures > 0 ? 1 : 0);
