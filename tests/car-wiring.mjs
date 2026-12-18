// Comprehensive car-wiring audit & regression test (pure Node, CPU only).
// Proves every manager lever that claims a car effect changes:
//   (a) the simulated / watched session (SIM / race model / practice / dev forecast)
//   (b) the driven car parameters (buildDriveConfig -> playerPerfScale / wearMul / worldOpts)
//       AND headless driven physics measurements (top speed, lap time, tyre wear, ERS SoC).
//
// Run:
//   node tests/car-wiring.mjs          (strict: exits non-zero if any lever fails)
//   node tests/car-wiring.mjs --audit  (prints full table without failing exit code)

import * as G from '../js/mgr/game.js';
import * as SIM from '../js/sim.js';
import { carPerf, carPerfRaw, PARTS } from '../js/mgr/car/model.js';
import { forecast, startProject, devNewSeason, INTENSITY, TESTING } from '../js/mgr/car/dev.js';
import { signSupply, setSupport, engineNewSeason, projectedPerf } from '../js/mgr/car/engine.js';
import { facilityEffect } from '../js/mgr/car/facilities.js';
import { swapEngineers } from '../js/mgr/people/staff.js';
import { practiceStaff as practiceFx } from '../js/mgr/people/practice.js';
import { createRace } from '../js/race/model.js';
import { buildDriveConfig, computePlayerPerfScale, computeWearMul } from '../js/drive/bridge.js';
import { createDriveCar } from '../js/drive/physics/index.js';
import { createAutopilot } from '../js/ai.js';
import { getTrack } from '../js/race/tracks.js';

G.setStrict(true);
const AUDIT_ONLY = process.argv.includes('--audit');

// ---------------------------------------------------------------------------
// Helpers: career creation, opening a specific circuit weekend, sim & physics probes
// ---------------------------------------------------------------------------
function makeCareer({ teamId = 'haas', background = 'engineer', seed = 42, raceLength = 50, difficulty = 50 } = {}) {
  const st = G.newGame({
    manager: { name: 'Wiring Audit', cc: 'gb', background },
    teamId,
    settings: { raceLength, difficulty },
    seed,
  });
  return st;
}

function openCircuitWeekend(st, circuitId = 'monza') {
  const idx = st.calendar.findIndex(r => r.circuit === circuitId);
  if (idx >= 0) st.round = idx;
  if (!st.weekend) G.startWeekend(st);
  // Set neutral baseline prep for all drivers so comparisons are clean and deterministic
  for (const id of Object.keys(st.drivers || {})) {
    if (!st.weekend.prep[id]) st.weekend.prep[id] = { setup: 0.5, knowledge: 0.5, tyreData: 0.5 };
  }
  return st;
}

function getRaceConfigs(st, { circuitId = 'monza', sessionId = 'race', driverIndex = 0 } = {}) {
  openCircuitWeekend(st, circuitId);
  const cfg = G.sessionConfig(st, sessionId);
  // Mirror js/ui/screens/weekend.js:145 which passes saved grid plans into runDriveSession
  if (st.weekend && st.weekend.plans) {
    cfg.plans = st.weekend.plans[sessionId] || st.weekend.plans;
  }
  // Ensure deterministic dry weather so weather randomness never perturbs comparisons
  cfg.weather = { kind: 'dry', summary: 'Dry' };
  const driverId = cfg.playerDrivers[driverIndex] || cfg.playerDrivers[0];
  const entry = cfg.entries.find(e => e.driverId === driverId);
  const info = SIM.circuitInfo(cfg.circuitId);
  const lapQ = SIM.lapTime(info, entry, { compound: 'S', mode: 'quali', fuel: 0 });
  const lapR = SIM.lapTime(info, entry, { compound: 'M', mode: 'race', fuel: 0.5 });
  const prep = (cfg.prep && cfg.prep[driverId]) || { setup: 0.5, knowledge: 0.5, tyreData: 0.5 };
  // Model lap time including prep (matching js/race/model.js prepK formula)
  const prepK = (0.5 - (prep.setup ?? 0.5)) * 0.011 + (0.5 - (prep.knowledge ?? 0.5)) * 0.007;
  const prepW = 1 + (0.5 - (prep.tyreData ?? 0.5)) * 0.09;
  const lapSim = lapR * (1 + prepK);
  const wearSim = (entry.wearK || 1) * prepW;
  const pmSim = Math.max(0.003, Math.min(0.5, SIM.MODEL.MECH_BASE + (1 - (entry.reliability ?? 0.85)) * SIM.MODEL.MECH_K));
  const pitSkill = entry.pit == null ? 0.6 : entry.pit;
  const pitStopSim = 2.05 + (1 - pitSkill) * 1.5;

  const drive = buildDriveConfig(cfg, { driverId });
  return { cfg, driverId, entry, info, lapQ, lapR, lapSim, wearSim, pmSim, pitSkill, pitStopSim, drive };
}

// Compute effective playerPerf passed to createDriveCar given worldOpts (matching js/drive/world.js)
function effectivePerf(track, ps) {
  const base = track.perf;
  const out = Object.assign({}, base, {
    power: (base.power ?? 1) * (ps.power ?? 1),
    df: (base.df ?? 1) * (ps.df ?? 1),
    mu: (base.mu ?? 1.72) * (ps.mu ?? 1),
    drag: (base.drag ?? 1) * (ps.drag ?? 1),
  });
  if (ps.massMul != null) out.mass = (base.mass ?? 778) * ps.massMul;
  if (ps.ersEff != null) out.ersEff = ps.ersEff;
  if (ps.frontBalance != null) out.frontBalance = ps.frontBalance;
  if (ps.reliability != null) out.reliability = ps.reliability;
  return out;
}

// Fast straight-line dyno on Monza main straight (10 seconds full throttle in straight aero)
function runStraightDyno(perfScale, { compound = 'S', fuelLaps = 3, energyMode = 'balanced', aeroAssist = 'auto', straightZone = true, damageFront = 0, durationS = 10 } = {}) {
  const T = getTrack('monza');
  const perf = effectivePerf(T, perfScale || {});
  const car = createDriveCar({
    path: T.path,
    perf,
    compound,
    fuelLaps,
    wearMul: 1,
    assists: { steering: 1, braking: 1, traction: 2, gears: 'auto', aero: aeroAssist },
  });
  // Place on main straight (Monza s = 200m, dead straight for ~1100m)
  car.place(120, 0, 45);
  if (damageFront > 0) {
    car.damageFront = damageFront;
    car.damage = damageFront * 0.5;
  }
  const dt = 1 / 120;
  const steps = Math.round(durationS / dt);
  let vmax = 0;
  let dist = 0;
  let prevS = car.s;
  for (let i = 0; i < steps; i++) {
    car.step(dt, {
      steer: 0, throttle: 1, brake: 0,
      overtake: energyMode === 'overtake',
    }, {
      straightZone,
      overtakeArmed: energyMode === 'overtake',
      energyMode,
    });
    if (car.speed > vmax) vmax = car.speed;
    let ds = car.s - prevS;
    if (ds < -T.path.length / 2) ds += T.path.length;
    dist += Math.max(0, ds);
    prevS = car.s;
  }
  return {
    vmaxKmh: vmax * 3.6,
    endSpeedKmh: car.speed * 3.6,
    distM: dist,
    ersEnd: car.ers,
    mechHealth: car.mechHealth,
    tyreWear: car.tyreWear,
    fuelKg: car.fuelKg,
    car,
  };
}

// One timed flying lap with autopilot on a track (Monza or Spa) using createDriveCar
function runAutopilotLap(trackId, perfScale, { compound = 'S', fuelLaps = 3, wearMul = 1, energyMode = 'balanced', damageFront = 0, phaseTicks = 0 } = {}) {
  const T = getTrack(trackId);
  const perf = effectivePerf(T, perfScale || {});
  const car = createDriveCar({
    path: T.path,
    perf,
    compound,
    fuelLaps,
    wearMul,
    assists: { steering: 1, braking: 1, traction: 2, gears: 'auto', aero: 'auto' },
  });
  // Match Drive: same reference line and pace, braking budget from the actual car.
  const ap = createAutopilot({ path: T.path, line: T.line, profile: T.profile, perf });
  const dt = 1 / 120, speed = 65;
  const startS = T.path.length - 300 + phaseTicks * dt * speed;
  car.place(startS, T.line.at(startS, 'd'), speed);
  if (damageFront > 0) {
    car.damageFront = damageFront;
    car.damage = damageFront * 0.5;
  }
  let t = 0, lapStart = null, lastS = car.s, lapTime = null, vmax = 0;
  let wearAtStart = 0, ersAtStart = 0;
  while (t < 240 && lapTime == null) {
    const a = ap.drive(car, 1.0);
    const lim = car.steerLimit(car.speed, 1);
    car.step(dt, {
      steer: Math.max(-1, Math.min(1, a.steerAngle / Math.max(lim, 1e-3))),
      throttle: a.throttle,
      brake: a.brake,
      overtake: energyMode === 'overtake',
    }, {
      straightZone: T.zones.inZone(car.s),
      overtakeArmed: false,
      energyMode,
    });
    t += dt;
    if (lapStart != null && car.speed > vmax) vmax = car.speed;
    if (car.s < lastS - T.path.length / 2) {
      // Resolve the start and finish inside the 120 Hz tick for small part deltas.
      const crossing = t - dt * car.s / (T.path.length - lastS + car.s);
      if (lapStart != null) {
        lapTime = crossing - lapStart;
      } else {
        lapStart = crossing;
        wearAtStart = car.tyreWear;
        ersAtStart = car.ers;
      }
    }
    lastS = car.s;
  }
  if (!(lapTime > 0)) throw new Error(`No flying lap at ${trackId}`);
  return {
    lapTime,
    vmaxKmh: vmax * 3.6,
    wearDelta: car.tyreWear - wearAtStart,
    ersEnd: car.ers,
    ersDelta: car.ers - ersAtStart,
    fuelKg: car.fuelKg,
  };
}

// Apply a direct part delta cleanly to test a specific development project outcome
function bumpPart(st, partId, focus, delta = 3.0) {
  const part = st.teams[st.teamId].car.parts[partId];
  const spec = PARTS.find(p => p.id === partId);
  const f = spec && spec.focus && spec.focus.find(x => x.id === focus);
  if (f && f.split) {
    if (f.split.aero) part.aero = (part.aero || 0) + delta * f.split.aero;
    if (f.split.power) part.power = (part.power || 0) + delta * f.split.power;
    if (f.split.tyre) part.tyre = (part.tyre || 0) + delta * f.split.tyre;
  }
}

// ---------------------------------------------------------------------------
// Test registry
// ---------------------------------------------------------------------------
const results = [];
function testLever(lever, screen, storage, fn) {
  try {
    const r = fn();
    results.push({ lever, screen, storage, ...r });
  } catch (err) {
    results.push({
      lever, screen, storage,
      simEffect: `ERR: ${err.message}`,
      drivenEffect: 'ERR',
      simOk: false,
      drivenOk: false,
      status: 'FAIL',
      classification: 'ERROR',
    });
  }
}

const f3 = (x) => (x >= 0 ? '+' : '') + x.toFixed(3);
const f2 = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
const f4 = (x) => (x >= 0 ? '+' : '') + x.toFixed(4);

// ===========================================================================
// A. CAR DEVELOPMENT SCREEN (js/ui/screens/development.js -> js/mgr/car/dev.js)
// ===========================================================================

// 1. Front Wing — Downforce
testLever('Dev: frontWing (downforce)', 'development', 'car.parts.frontWing.{perf,aero}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'frontWing', 'downforce', 4);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const dMu = r1.drive.playerPerfScale.mu - r0.drive.playerPerfScale.mu;
  const simOk = dLap < -0.02;
  const drivenOk = dDf > 0.001;
  return {
    simEffect: `lap ${f3(dLap)}s`,
    drivenEffect: `df ${f4(dDf)}, mu ${f4(dMu)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 2. Front Wing — Balance
testLever('Dev: frontWing (balance)', 'development', 'car.parts.frontWing.{perf,aero,tyre}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'frontWing', 'balance', 4);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dWearSim = r1.wearSim - r0.wearSim;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const simOk = dLap < -0.01 && dWearSim < -0.001;
  const drivenOk = dWearDrv < -0.002 && dDf > 0;
  return {
    simEffect: `lap ${f3(dLap)}s, wearK ${f4(dWearSim)}`,
    drivenEffect: `wearMul ${f4(dWearDrv)}, df ${f4(dDf)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 3. Rear Wing — Downforce
testLever('Dev: rearWing (downforce)', 'development', 'car.parts.rearWing.{perf,aero}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'rearWing', 'downforce', 4);
  const r0 = getRaceConfigs(s0, { circuitId: 'monaco' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monaco' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const simOk = dLap < -0.02;
  const drivenOk = dDf > 0.001;
  return {
    simEffect: `Monaco lap ${f3(dLap)}s`,
    drivenEffect: `df ${f4(dDf)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 4. Rear Wing — Efficiency / Low Drag (with Monza dyno!)
testLever('Dev: rearWing (efficiency/drag)', 'development', 'car.parts.rearWing.{perf,aero,power}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'rearWing', 'efficiency', 5);
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDrag = r1.drive.playerPerfScale.drag - r0.drive.playerPerfScale.drag;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const dy0 = runStraightDyno(r0.drive.playerPerfScale);
  const dy1 = runStraightDyno(r1.drive.playerPerfScale);
  const dVmax = dy1.vmaxKmh - dy0.vmaxKmh;
  const simOk = dLap < -0.02;
  const drivenOk = dDrag < -0.0005 && dVmax > 0.15;
  return {
    simEffect: `Monza lap ${f3(dLap)}s`,
    drivenEffect: `drag ${f4(dDrag)}, pwr ${f4(dPow)}, vmax ${f2(dVmax)} km/h`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 5. Floor — Downforce (with Spa autopilot lap!)
testLever('Dev: floor (downforce) + Spa lap', 'development', 'car.parts.floor.{perf,aero}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'floor', 'downforce', 6);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLapSim = r1.lapSim - r0.lapSim;
  const p0 = r0.drive.playerPerfScale, p1 = r1.drive.playerPerfScale;
  const dDf = p1.df - p0.df;

  // Isolate df from the small change in mechanical grip. Coast in corner mode
  // for 250 ms so the suspension has time to transfer the load to the tyres.
  const T = getTrack('spa');
  function floorProbe(df) {
    const car = createDriveCar({ path: T.path, perf: effectivePerf(T, { ...p0, df }), compound: 'S', fuelLaps: 3 });
    car.place(100, 0, 65);
    const assisted = car.steerLimit(65, 1), manual = car.steerLimit(65, 0);
    for (let i = 0; i < 30; i++) car.step(1 / 120, {}, { straightZone: false });
    const [fl, fr, rl, rr] = car.wheels;
    return { assisted, manual, force: car.downforce, front: fl.load + fr.load, rear: rl.load + rr.load };
  }
  const a = floorProbe(p0.df), b = floorProbe(p1.df);
  const dLoad = b.front - a.front + b.rear - a.rear;
  const expected = a.force * dDf / p0.df;
  const loadOk = b.front > a.front && b.rear > a.rear && Math.abs(dLoad - expected) < 0.2 * expected;
  const lockOk = b.assisted > a.assisted && b.manual === a.manual;

  // Sample a full control tick in matched thirds: one braking sample on a
  // kerb can otherwise dominate a small but repeatable hardware advantage.
  const deltas = [-1 / 3, 0, 1 / 3].map(phaseTicks => {
    const lp0 = runAutopilotLap('spa', p0, { phaseTicks });
    const lp1 = runAutopilotLap('spa', p1, { phaseTicks });
    return lp1.lapTime - lp0.lapTime;
  });
  const dLapDrv = deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
  const simOk = dLapSim < -0.05;
  const drivenOk = dDf > 0.002 && loadOk && lockOk && deltas.every(d => d < 0) && dLapDrv < -0.05;
  return {
    simEffect: `Spa lap ${f3(dLapSim)}s`,
    drivenEffect: `df ${f4(dDf)}, load ${f2(dLoad)} N, Spa lap ${f3(dLapDrv)}s`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 6. Floor — Stability
testLever('Dev: floor (stability)', 'development', 'car.parts.floor.{perf,aero,tyre}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'floor', 'stability', 4);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dWearSim = r1.wearSim - r0.wearSim;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const simOk = dLap < -0.02 && dWearSim < -0.001;
  const drivenOk = dDf > 0 && dWearDrv < -0.002;
  return {
    simEffect: `lap ${f3(dLap)}s, wearK ${f4(dWearSim)}`,
    drivenEffect: `df ${f4(dDf)}, wearMul ${f4(dWearDrv)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 7. Sidepods — Downforce
testLever('Dev: sidepods (downforce)', 'development', 'car.parts.sidepods.{perf,aero}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'sidepods', 'downforce', 4);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const simOk = dLap < -0.01;
  const drivenOk = dDf > 0.001;
  return {
    simEffect: `lap ${f3(dLap)}s`,
    drivenEffect: `df ${f4(dDf)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 8. Sidepods — Efficiency (Cooling & Drag)
testLever('Dev: sidepods (efficiency)', 'development', 'car.parts.sidepods.{perf,aero,power}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'sidepods', 'efficiency', 5);
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDrag = r1.drive.playerPerfScale.drag - r0.drive.playerPerfScale.drag;
  const simOk = dLap < -0.02;
  const drivenOk = dDrag < -0.0005;
  return {
    simEffect: `Monza lap ${f3(dLap)}s`,
    drivenEffect: `drag ${f4(dDrag)}, pwr ${f4(r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 9. Suspension — Tyre Care (with driven tyre wear check!)
testLever('Dev: suspension (tyres)', 'development', 'car.parts.suspension.{perf,tyre}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'suspension', 'tyres', 5);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dWearSim = r1.wearSim - r0.wearSim;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  const lp0 = runAutopilotLap('monza', r0.drive.playerPerfScale, { wearMul: r0.drive.wearMul });
  const lp1 = runAutopilotLap('monza', r1.drive.playerPerfScale, { wearMul: r1.drive.wearMul });
  const dWearPhys = lp1.wearDelta - lp0.wearDelta;
  const simOk = dWearSim < -0.01;
  const drivenOk = dWearDrv < -0.02 && dWearPhys < -0.0005;
  return {
    simEffect: `wearK ${f4(dWearSim)}`,
    drivenEffect: `wearMul ${f4(dWearDrv)}, Monza wear ${f4(dWearPhys)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 10. Suspension — Platform
testLever('Dev: suspension (platform)', 'development', 'car.parts.suspension.{perf,aero,tyre}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s1, 'suspension', 'platform', 5);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  const simOk = dLap < -0.01;
  const drivenOk = dDf > 0.0005 && dWearDrv < -0.002;
  return {
    simEffect: `lap ${f3(dLap)}s`,
    drivenEffect: `df ${f4(dDf)}, wearMul ${f4(dWearDrv)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 11. Chassis B-Specification Rework (car.trim.pace)
testLever('Dev: chassis B-spec (bspec)', 'development', 'car.trim.pace & parts.chassis.rel', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s1.teams.haas.car.trim.pace += 2.5;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const dMass = (r1.drive.playerPerfScale.massMul ?? 1) - (r0.drive.playerPerfScale.massMul ?? 1);
  const simOk = dLap < -0.08;
  const drivenOk = dPow > 0.001 && dDf > 0.001 && dMass < -0.001;
  return {
    simEffect: `lap ${f3(dLap)}s`,
    drivenEffect: `pwr ${f4(dPow)}, df ${f4(dDf)}, massMul ${f4(dMass)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 12. Reliability Project (parts.*.rel -> reliability)
testLever('Dev: reliability project (parts.*.rel)', 'development', 'car.parts.*.rel -> reliability', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  // Lower reliability by 25 pts vs baseline (simulating reliability project delta)
  for (const p of Object.values(s0.teams.haas.car.parts)) p.rel = 60;
  for (const p of Object.values(s1.teams.haas.car.parts)) p.rel = 95;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dPm = r1.pmSim - r0.pmSim;
  const drvRel0 = r0.drive.playerPerfScale.reliability ?? r0.drive.worldOpts.playerReliability ?? null;
  const drvRel1 = r1.drive.playerPerfScale.reliability ?? r1.drive.worldOpts.playerReliability ?? null;
  const drvPm0 = r0.drive.playerMechRisk ?? null;
  const drvPm1 = r1.drive.playerMechRisk ?? null;
  const d0 = runStraightDyno(r0.drive.playerPerfScale);
  const d1 = runStraightDyno(r1.drive.playerPerfScale);
  const dVmax = d1.vmaxKmh - d0.vmaxKmh;
  const simOk = dPm < -0.05;
  const drivenOk = drvRel0 != null && drvRel1 != null && drvRel1 > drvRel0 + 0.05 && drvPm0 != null && drvPm1 != null && drvPm1 < drvPm0 - 0.01 && d1.mechHealth > d0.mechHealth && dVmax > 0.05;
  return {
    simEffect: `pMech ${(r0.pmSim * 100).toFixed(1)}% -> ${(r1.pmSim * 100).toFixed(1)}%`,
    drivenEffect: drvRel0 == null ? 'NOT PASSED to player car (worldOpts/perfScale)' : `rel ${drvRel0.toFixed(3)}->${drvRel1.toFixed(3)}, pMech ${(drvPm0 * 100).toFixed(1)}%->${(drvPm1 * 100).toFixed(1)}%, health ${d0.mechHealth.toFixed(4)}->${d1.mechHealth.toFixed(4)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 13. Project Pace of Work / Intensity (careful vs rush)
testLever('Dev: project intensity (careful vs rush)', 'development', 'INTENSITY.{days,gain,sd,relHit}', () => {
  const st = makeCareer({ teamId: 'haas' });
  const fCare = forecast(st, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'careful', testing: 'standard' });
  const fRush = forecast(st, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'rush', testing: 'standard' });
  const ok = fRush.days < fCare.days && fRush.cost > fCare.cost && INTENSITY.rush.relHit > INTENSITY.careful.relHit;
  // Note: relHit feeds parts.rel -> reliability! Check if driven car sees reliability difference after relHit:
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.car.parts.floor.rel -= INTENSITY.careful.relHit * 10;
  s1.teams.haas.car.parts.floor.rel -= INTENSITY.rush.relHit * 10;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const relWired = (r0.drive.playerPerfScale.reliability != null && r1.drive.playerPerfScale.reliability < r0.drive.playerPerfScale.reliability);
  return {
    simEffect: `days ${fCare.days}->${fRush.days}, relHit ${INTENSITY.careful.relHit}->${INTENSITY.rush.relHit}`,
    drivenEffect: relWired ? `feeds parts + rel ${r0.drive.playerPerfScale.reliability.toFixed(3)}->${r1.drive.playerPerfScale.reliability.toFixed(3)}` : 'days/gain feed parts, relHit NOT in driven car',
    simOk: ok, drivenOk: ok && relWired,
    classification: ok && relWired ? 'WIRED both' : ok ? 'WIRED sim only (relHit)' : 'COSMETIC',
    status: ok && relWired ? 'PASS' : 'FAIL',
  };
});

// 14. Aero Testing / ATR Allocation (light vs heavy)
testLever('Dev: aero testing / ATR (light vs heavy)', 'development', 'car.atr.{wt,cfd} -> TESTING.gain', () => {
  const st = makeCareer({ teamId: 'haas' });
  const fLight = forecast(st, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'light' });
  const fHeavy = forecast(st, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'heavy' });
  const gLight = fLight.gains.aero.exp;
  const gHeavy = fHeavy.gains.aero.exp;
  const simOk = gHeavy > gLight && fHeavy.atr.runs > fLight.atr.runs;
  // Indirect lever: bigger completed gain -> bigger driven df delta
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  bumpPart(s0, 'floor', 'downforce', gLight);
  bumpPart(s1, 'floor', 'downforce', gHeavy);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const drivenOk = dDf > 0;
  return {
    simEffect: `expGain ${gLight.toFixed(2)}->${gHeavy.toFixed(2)}, runs ${fLight.atr.runs}->${fHeavy.atr.runs}`,
    drivenEffect: `indirect df ${f4(dDf)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both (indirect)' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 15. Next-Year Research & Chassis Concept (winter rollover)
testLever('Dev: next-year research & chassis', 'development', 'car.next.{parts,chassis} -> devNewSeason', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s1.teams.haas.car.next.floor = { aero: 5.0 };
  s1.teams.haas.car.next.chassis = { scope: 'concept', concept: 3.0 };
  devNewSeason(s0);
  devNewSeason(s1);
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const simOk = dLap < -0.05;
  const drivenOk = dDf >= 0.001;
  return {
    simEffect: `next-yr lap ${f3(dLap)}s`,
    drivenEffect: `next-yr df ${f4(dDf)}, pwr ${f4(r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 16. Leading-Team Upgrade Ceiling Check (Mercedes already at pace >= 100!)
testLever('Dev: leading-team upgrade (>100 pace)', 'development', 'carPerfRaw vs gridExcess rebasing', () => {
  const s0 = makeCareer({ teamId: 'mercedes' });
  const s1 = makeCareer({ teamId: 'mercedes' });
  // Push Mercedes past 100 raw pace first on BOTH, then add an upgrade on s1
  s0.teams.mercedes.car.trim.pace += 4;
  s1.teams.mercedes.car.trim.pace += 4;
  bumpPart(s1, 'floor', 'downforce', 6);
  const raw0 = carPerfRaw(s0, 'mercedes').pace;
  const raw1 = carPerfRaw(s1, 'mercedes').pace;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  // In sim, rival gap increases (rivals get slower relative to leader)
  const riv0 = r0.cfg.entries.find(e => e.teamId === 'haas');
  const riv1 = r1.cfg.entries.find(e => e.teamId === 'haas');
  const dGap = (riv1.paceQ - r1.entry.paceQ) - (riv0.paceQ - r0.entry.paceQ);
  const dDf = r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const simOk = dGap > 0.0005;
  // Driven player car itself must gain real df (> 0.002) and NEVER lose engine power (dPow >= 0) when upgrading floor!
  const drivenOk = dDf > 0.002 && dPow >= 0;
  return {
    simEffect: `raw ${raw0.toFixed(1)}->${raw1.toFixed(1)}, gapToRiv ${f4(dGap)}`,
    drivenEffect: `df ${f4(dDf)}, pwr ${f4(dPow)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only (capped at 100!)' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// B. ENGINE / POWER UNIT SCREEN (js/ui/screens/engine.js -> js/mgr/car/engine.js)
// ===========================================================================

// 17. Customer Engine Supplier Switch (Aston Martin Honda -> Mercedes) + Monza dyno
testLever('Engine: switch supplier (Honda->Merc)', 'engine', 'teams[id].engine.supplier -> carPerf', () => {
  const s0 = makeCareer({ teamId: 'astonmartin' });
  const s1 = makeCareer({ teamId: 'astonmartin' });
  s1.teams.astonmartin.engine.supplier = 'mercedes';
  s1.teams.astonmartin.engine.works = false;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLap = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const dy0 = runStraightDyno(r0.drive.playerPerfScale);
  const dy1 = runStraightDyno(r1.drive.playerPerfScale);
  const dVmax = dy1.vmaxKmh - dy0.vmaxKmh;
  const simOk = dLap < -0.3;
  const drivenOk = dPow > 0.005 && dVmax > 1.0;
  return {
    simEffect: `Monza lap ${f3(dLap)}s`,
    drivenEffect: `pwr ${f4(dPow)}, vmax ${f2(dVmax)} km/h`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 18. Late Engine Switch Integration Fit Penalty (engine.fit: positive values are subtracted)
testLever('Engine: late switch fit penalty', 'engine', 'teams[id].engine.fit.{power,rel}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s1.teams.haas.engine.fit = { power: 2.0, rel: 4.0 };
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLap = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const simOk = dLap > 0.03;
  const drivenOk = dPow < -0.001;
  return {
    simEffect: `Monza lap ${f3(dLap)}s`,
    drivenEffect: `pwr ${f4(dPow)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 19. Works PU Development Investment (setSupport $0 vs $30M -> winter rollover)
testLever('Engine: works support ($0 vs $30M)', 'engine', 'teams[id].engine.support -> engineNewSeason', () => {
  const s0 = makeCareer({ teamId: 'audi' });
  const s1 = makeCareer({ teamId: 'audi' });
  setSupport(s0, 'audi', 0);
  setSupport(s1, 'audi', 30e6);
  engineNewSeason(s0);
  engineNewSeason(s1);
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLap = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const simOk = dLap < -0.05;
  const drivenOk = dPow > 0.001;
  return {
    simEffect: `next-yr Monza ${f3(dLap)}s`,
    drivenEffect: `pwr ${f4(dPow)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 20. PU Power stat (engines[id].perf.power) + Monza dyno & lap
testLever('Engine: PU power (+8 pts) + Monza dyno', 'engine', 'engines[id].perf.power -> carPerf', () => {
  const s0 = makeCareer({ teamId: 'astonmartin' });
  const s1 = makeCareer({ teamId: 'astonmartin' });
  s1.engines.honda.perf.power += 8;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLapSim = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const dy0 = runStraightDyno(r0.drive.playerPerfScale);
  const dy1 = runStraightDyno(r1.drive.playerPerfScale);
  const dVmax = dy1.vmaxKmh - dy0.vmaxKmh;
  const lp0 = runAutopilotLap('monza', r0.drive.playerPerfScale);
  const lp1 = runAutopilotLap('monza', r1.drive.playerPerfScale);
  const dLapDrv = lp1.lapTime - lp0.lapTime;
  const simOk = dLapSim < -0.2;
  const drivenOk = dPow > 0.004 && dVmax > 0.35 && dLapDrv < -0.08;
  return {
    simEffect: `Monza ${f3(dLapSim)}s`,
    drivenEffect: `pwr ${f4(dPow)}, vmax ${f2(dVmax)} km/h, lap ${f2(dLapDrv)}s`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 21. PU ERS Energy stat (engines[id].perf.energy) -> driven ERS harvest/drain efficiency
testLever('Engine: PU ERS energy (+12 pts)', 'engine', 'engines[id].perf.energy -> puPower & ersEff', () => {
  const s0 = makeCareer({ teamId: 'astonmartin' });
  const s1 = makeCareer({ teamId: 'astonmartin' });
  s1.engines.honda.perf.energy += 12;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dLapSim = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const ersEff0 = r0.drive.playerPerfScale.ersEff ?? null;
  const ersEff1 = r1.drive.playerPerfScale.ersEff ?? null;
  const dy0 = runStraightDyno(r0.drive.playerPerfScale, { durationS: 10 });
  const dy1 = runStraightDyno(r1.drive.playerPerfScale, { durationS: 10 });
  const dErsEnd = dy1.ersEnd - dy0.ersEnd;
  const simOk = dLapSim < -0.1;
  // True ERS energy wiring means BOTH power/pace AND distinct ERS efficiency (SoC retention)!
  const drivenOk = dPow > 0.002 && ersEff0 != null && ersEff1 > ersEff0 + 0.01 && dErsEnd > 0.005;
  return {
    simEffect: `Monza ${f3(dLapSim)}s`,
    drivenEffect: ersEff0 == null ? `pwr ${f4(dPow)}, NO ersEff (ersEnd ${f4(dErsEnd)})` : `pwr ${f4(dPow)}, ersEff ${ersEff0.toFixed(3)}->${ersEff1.toFixed(3)}, SoC ${f4(dErsEnd)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : (dPow > 0.002 ? 'PARTIAL (pace only, no ERS eff)' : 'WIRED sim only'),
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 22. PU Drivability stat (engines[id].perf.drivability)
testLever('Engine: PU drivability (+15 pts)', 'engine', 'engines[id].perf.drivability -> tyreWear', () => {
  const s0 = makeCareer({ teamId: 'astonmartin' });
  const s1 = makeCareer({ teamId: 'astonmartin' });
  s1.engines.honda.perf.drivability += 15;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dWearSim = r1.wearSim - r0.wearSim;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  const simOk = dWearSim < -0.003;
  const drivenOk = dWearDrv < -0.005;
  return {
    simEffect: `wearK ${f4(dWearSim)}`,
    drivenEffect: `wearMul ${f4(dWearDrv)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 23. PU Reliability stat (engines[id].perf.reliability)
testLever('Engine: PU reliability (60 vs 95)', 'engine', 'engines[id].perf.reliability -> reliability', () => {
  const s0 = makeCareer({ teamId: 'astonmartin' });
  const s1 = makeCareer({ teamId: 'astonmartin' });
  s0.engines.honda.perf.reliability = 60;
  s1.engines.honda.perf.reliability = 95;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dPm = r1.pmSim - r0.pmSim;
  const drvRel0 = r0.drive.playerPerfScale.reliability ?? null;
  const drvRel1 = r1.drive.playerPerfScale.reliability ?? null;
  const simOk = dPm < -0.04;
  const drivenOk = drvRel0 != null && drvRel1 != null && drvRel1 > drvRel0 + 0.05;
  return {
    simEffect: `pMech ${(r0.pmSim * 100).toFixed(1)}% -> ${(r1.pmSim * 100).toFixed(1)}%`,
    drivenEffect: drvRel0 == null ? 'NOT PASSED to player car' : `rel ${drvRel0.toFixed(3)} -> ${drvRel1.toFixed(3)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// C. FACILITIES SCREEN (js/ui/screens/facilities.js -> js/mgr/car/facilities.js)
// ===========================================================================

// 24. Design Office (L1 vs L5)
testLever('Facility: design office (L1->L5)', 'facilities', 'facilities.design -> designSpeed/aeroGain', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.design = { level: 1, condition: 100 };
  s1.teams.haas.facilities.design = { level: 5, condition: 100 };
  const f0 = forecast(s0, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const f1 = forecast(s1, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const g0 = f0.gains.aero.exp, g1 = f1.gains.aero.exp;
  const simOk = g1 > g0 && f1.days < f0.days;
  return {
    simEffect: `dev gain ${g0.toFixed(2)}->${g1.toFixed(2)}, days ${f0.days}->${f1.days}`,
    drivenEffect: 'indirect via dev upgrades (verified)',
    simOk, drivenOk: simOk,
    classification: simOk ? 'WIRED both (indirect)' : 'COSMETIC',
    status: simOk ? 'PASS' : 'FAIL',
  };
});

// 25. Wind Tunnel (L1 vs L5)
testLever('Facility: wind tunnel (L1->L5)', 'facilities', 'facilities.windTunnel -> aeroGain/corr', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.windTunnel = { level: 1, condition: 100 };
  s1.teams.haas.facilities.windTunnel = { level: 5, condition: 100 };
  const f0 = forecast(s0, 'haas', { part: 'frontWing', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const f1 = forecast(s1, 'haas', { part: 'frontWing', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const g0 = f0.gains.aero.exp, g1 = f1.gains.aero.exp;
  const simOk = g1 > g0 && f1.sd < f0.sd;
  return {
    simEffect: `aeroGain ${g0.toFixed(2)}->${g1.toFixed(2)}, sd ${f0.sd.toFixed(2)}->${f1.sd.toFixed(2)}`,
    drivenEffect: 'indirect via dev upgrades (verified)',
    simOk, drivenOk: simOk,
    classification: simOk ? 'WIRED both (indirect)' : 'COSMETIC',
    status: simOk ? 'PASS' : 'FAIL',
  };
});

// 26. Factory (L1 vs L5)
testLever('Facility: factory (L1->L5)', 'facilities', 'facilities.factory -> buildSpeed/rel', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.factory = { level: 1, condition: 100 };
  s1.teams.haas.facilities.factory = { level: 5, condition: 100 };
  const f0 = forecast(s0, 'haas', { part: 'floor', kind: 'reliability', intensity: 'normal' });
  const f1 = forecast(s1, 'haas', { part: 'floor', kind: 'reliability', intensity: 'normal' });
  const g0 = f0.gains.rel.exp, g1 = f1.gains.rel.exp;
  const simOk = g1 > g0 && f1.buildDays < f0.buildDays;
  const rTest = getRaceConfigs(s1, { circuitId: 'monza' });
  const relWired = rTest.drive.playerPerfScale.reliability != null;
  return {
    simEffect: `relGain ${g0.toFixed(2)}->${g1.toFixed(2)}, build ${f0.buildDays}->${f1.buildDays}d`,
    drivenEffect: relWired ? 'indirect via dev + rel wired' : 'buildDays ok, rel NOT in driven car',
    simOk, drivenOk: simOk && relWired,
    classification: simOk && relWired ? 'WIRED both (indirect)' : 'WIRED sim only (rel)',
    status: simOk && relWired ? 'PASS' : 'FAIL',
  };
});

// 27. Powertrain Dyno (L1 vs L5)
testLever('Facility: powertrain dyno (L1->L5)', 'facilities', 'facilities.dyno -> rel/buildSpeed/PU', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.dyno = { level: 1, condition: 100 };
  s1.teams.haas.facilities.dyno = { level: 5, condition: 100 };
  const f0 = forecast(s0, 'haas', { part: 'chassis', kind: 'reliability', intensity: 'normal' });
  const f1 = forecast(s1, 'haas', { part: 'chassis', kind: 'reliability', intensity: 'normal' });
  const g0 = f0.gains.rel.exp, g1 = f1.gains.rel.exp;
  const p0 = projectedPerf(s0, 'haas', 'porsche', { dyno: 1 });
  const p1 = projectedPerf(s1, 'haas', 'porsche', { dyno: 5 });
  const simOk = g1 > g0 && p1.power.mid > p0.power.mid;
  const rTest = getRaceConfigs(s1, { circuitId: 'monza' });
  const relWired = rTest.drive.playerPerfScale.reliability != null;
  return {
    simEffect: `relGain ${g0.toFixed(2)}->${g1.toFixed(2)}, worksPU ${p0.power.mid}->${p1.power.mid}`,
    drivenEffect: relWired ? 'indirect via dev/PU + rel wired' : 'worksPU ok, rel NOT in driven car',
    simOk, drivenOk: simOk && relWired,
    classification: simOk && relWired ? 'WIRED both (indirect)' : 'WIRED sim only (rel)',
    status: simOk && relWired ? 'PASS' : 'FAIL',
  };
});

// 28. Simulator (L1 vs L5) -> Practice Setup -> Sim & Driven car!
testLever('Facility: simulator (L1->L5)', 'facilities', 'facilities.simulator -> practiceFx.setup', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.simulator = { level: 1, condition: 100 };
  s1.teams.haas.facilities.simulator = { level: 5, condition: 100 };
  const drvId = s0.teams.haas.drivers[0];
  const fx0 = practiceFx(s0, drvId);
  const fx1 = practiceFx(s1, drvId);
  openCircuitWeekend(s0, 'spa');
  openCircuitWeekend(s1, 'spa');
  s0.weekend.prep[drvId].setup = fx0.start.setup;
  s1.weekend.prep[drvId].setup = fx1.start.setup;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dMu = r1.drive.playerPerfScale.mu - r0.drive.playerPerfScale.mu;
  const simOk = fx1.start.setup > fx0.start.setup && dLap < -0.02;
  const drivenOk = dMu > 0.0005;
  return {
    simEffect: `setup0 ${fx0.start.setup.toFixed(3)}->${fx1.start.setup.toFixed(3)}, lap ${f3(dLap)}s`,
    drivenEffect: `mu ${f4(dMu)}, df ${f4(r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 29. Pit Crew & Gantry (L1 vs L5) -> pitSkill -> Sim & Driven pit stop!
testLever('Facility: pit crew (L1->L5)', 'facilities', 'facilities.pitCrew -> entry.pit (pitSkill)', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.pitCrew = { level: 1, condition: 100 };
  s1.teams.haas.facilities.pitCrew = { level: 5, condition: 100 };
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dPitSim = r1.pitStopSim - r0.pitStopSim;
  const drvPit0 = r0.drive.worldOpts.playerPitSkill ?? r0.drive.playerPitSkill ?? null;
  const drvPit1 = r1.drive.worldOpts.playerPitSkill ?? r1.drive.playerPitSkill ?? null;
  const drvStop0 = r0.drive.worldOpts.playerPitStopSec ?? r0.drive.playerPitStopSec ?? null;
  const drvStop1 = r1.drive.worldOpts.playerPitStopSec ?? r1.drive.playerPitStopSec ?? null;
  const simOk = dPitSim < -0.3;
  const drivenOk = drvPit0 != null && drvPit1 > drvPit0 + 0.1 && drvStop0 != null && drvStop1 < drvStop0 - 0.1;
  return {
    simEffect: `pitStop ${r0.pitStopSim.toFixed(2)}s -> ${r1.pitStopSim.toFixed(2)}s`,
    drivenEffect: drvPit0 == null ? 'NOT PASSED (pit.js hardcoded 2.40s)' : `pitSkill ${drvPit0.toFixed(2)}->${drvPit1.toFixed(2)}, target ${drvStop0.toFixed(2)}s->${drvStop1.toFixed(2)}s`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 30. Facility Condition Decay & Refurbishment (30% vs 100%)
testLever('Facility: refurbish (cond 30%->100%)', 'facilities', 'facilities.*.condition -> facilityEffect', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.teams.haas.facilities.simulator = { level: 4, condition: 30 };
  s1.teams.haas.facilities.simulator = { level: 4, condition: 100 };
  const e0 = facilityEffect(s0, 'haas', 'setup');
  const e1 = facilityEffect(s1, 'haas', 'setup');
  const drvId = s0.teams.haas.drivers[0];
  const fx0 = practiceFx(s0, drvId);
  const fx1 = practiceFx(s1, drvId);
  const simOk = e1 > e0 && fx1.start.setup > fx0.start.setup;
  return {
    simEffect: `fx ${e0.toFixed(3)}->${e1.toFixed(3)}, setup0 ${fx0.start.setup.toFixed(3)}->${fx1.start.setup.toFixed(3)}`,
    drivenEffect: 'flows through simulator -> prep.setup',
    simOk, drivenOk: simOk,
    classification: simOk ? 'WIRED both (indirect)' : 'COSMETIC',
    status: simOk ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// D. STAFF SCREEN (js/ui/screens/staff.js -> js/mgr/people/{staff,practice}.js)
// ===========================================================================

// 31. Technical Director (reliability & design)
testLever('Staff: technical director (rel & design)', 'staff', 'staff[td].rating.{reliability,design}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  const td0 = s0.staff[s0.teams.haas.staff.td];
  const td1 = s1.staff[s1.teams.haas.staff.td];
  td0.rating.reliability = 60; td0.rating.design = 60;
  td1.rating.reliability = 95; td1.rating.design = 95;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dPm = r1.pmSim - r0.pmSim;
  const drvRel0 = r0.drive.playerPerfScale.reliability ?? null;
  const drvRel1 = r1.drive.playerPerfScale.reliability ?? null;
  const simOk = dPm < -0.01;
  const drivenOk = drvRel0 != null && drvRel1 > drvRel0 + 0.01;
  return {
    simEffect: `pMech ${(r0.pmSim * 100).toFixed(1)}% -> ${(r1.pmSim * 100).toFixed(1)}%`,
    drivenEffect: drvRel0 == null ? 'design->dev ok, reliability NOT in driven car' : `rel ${drvRel0.toFixed(3)} -> ${drvRel1.toFixed(3)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only (rel)' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 32. Head of Aerodynamics (aeroGain & correlation)
testLever('Staff: head of aero (aeroGain/corr)', 'staff', 'staff[aero].rating.{downforce,efficiency,correlation}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  const a0 = s0.staff[s0.teams.haas.staff.aero].rating;
  const a1 = s1.staff[s1.teams.haas.staff.aero].rating;
  a0.downforce = 60; a0.efficiency = 60; a0.correlation = 60;
  a1.downforce = 95; a1.efficiency = 95; a1.correlation = 95;
  const f0 = forecast(s0, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const f1 = forecast(s1, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const g0 = f0.gains.aero.exp, g1 = f1.gains.aero.exp;
  const simOk = g1 > g0 && f1.sd < f0.sd;
  return {
    simEffect: `floor expGain ${g0.toFixed(2)}->${g1.toFixed(2)}, sd ${f0.sd.toFixed(2)}->${f1.sd.toFixed(2)}`,
    drivenEffect: 'indirect via dev upgrades (verified)',
    simOk, drivenOk: simOk,
    classification: simOk ? 'WIRED both (indirect)' : 'COSMETIC',
    status: simOk ? 'PASS' : 'FAIL',
  };
});

// 33. Race Engineer (setup, communication, feedback + swapEngineers rapport)
testLever('Staff: race engineer + rapport swap', 'staff', 'staff[re[0]] & staff.rap -> practiceFx', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  const drvId = s0.teams.haas.drivers[0];
  const re0 = s0.staff[s0.teams.haas.staff.re[0]];
  const re1 = s1.staff[s1.teams.haas.staff.re[0]];
  re0.rating.setup = 62; re0.rating.communication = 62; re0.rating.feedback = 62;
  re1.rating.setup = 95; re1.rating.communication = 95; re1.rating.feedback = 95;
  const fx0 = practiceFx(s0, drvId);
  const fx1 = practiceFx(s1, drvId);
  openCircuitWeekend(s0, 'spa'); openCircuitWeekend(s1, 'spa');
  s0.weekend.prep[drvId] = { ...fx0.start };
  s1.weekend.prep[drvId] = { ...fx1.start };
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dMu = r1.drive.playerPerfScale.mu - r0.drive.playerPerfScale.mu;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  // Also test swapEngineers resets rapport
  const sSwap = makeCareer({ teamId: 'haas' });
  sSwap.teams.haas.staff.rap = [10, 10];
  swapEngineers(sSwap, 'haas');
  const rapReset = sSwap.teams.haas.staff.rap[0] === 0;
  const simOk = dLap < -0.15 && rapReset;
  const drivenOk = dMu > 0.002 && dWearDrv < -0.01;
  return {
    simEffect: `lap ${f3(dLap)}s, swapRapReset=${rapReset}`,
    drivenEffect: `mu ${f4(dMu)}, wearMul ${f4(dWearDrv)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 34. Sporting Director (pitStops -> pitSkill, operations/regs -> tyreData)
testLever('Staff: sporting director (pitStops)', 'staff', 'staff[sd].rating.pitStops -> entry.pit', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  s0.staff[s0.teams.haas.staff.sd].rating.pitStops = 60;
  s1.staff[s1.teams.haas.staff.sd].rating.pitStops = 96;
  const r0 = getRaceConfigs(s0, { circuitId: 'monza' });
  const r1 = getRaceConfigs(s1, { circuitId: 'monza' });
  const dPitSim = r1.pitStopSim - r0.pitStopSim;
  const drvPit0 = r0.drive.worldOpts.playerPitSkill ?? null;
  const drvPit1 = r1.drive.worldOpts.playerPitSkill ?? null;
  const simOk = dPitSim < -0.2;
  const drivenOk = drvPit0 != null && drvPit1 > drvPit0 + 0.05;
  return {
    simEffect: `pitStop ${r0.pitStopSim.toFixed(2)}s -> ${r1.pitStopSim.toFixed(2)}s`,
    drivenEffect: drvPit0 == null ? 'NOT PASSED (pit.js hardcoded 2.40s)' : `pitSkill ${drvPit0.toFixed(2)} -> ${drvPit1.toFixed(2)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : simOk ? 'WIRED sim only' : 'COSMETIC',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 35. Manager Background Perk (engineer vs strategist)
testLever('Manager: background perk', 'newgame/staff', 'state.manager.background -> perk()', () => {
  const sEng = makeCareer({ teamId: 'haas', background: 'engineer' });
  const sPit = makeCareer({ teamId: 'haas', background: 'strategist' });
  const fEng = forecast(sEng, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const fPit = forecast(sPit, 'haas', { part: 'floor', kind: 'upgrade', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const gEng = fEng.gains.aero.exp, gPit = fPit.gains.aero.exp;
  const rEng = getRaceConfigs(sEng, { circuitId: 'monza' });
  const rPit = getRaceConfigs(sPit, { circuitId: 'monza' });
  const simOk = gEng > gPit && rPit.pitSkill > rEng.pitSkill;
  const pitWired = (rPit.drive.worldOpts.playerPitSkill ?? 0) > (rEng.drive.worldOpts.playerPitSkill ?? 0);
  return {
    simEffect: `dev ${gEng.toFixed(2)} vs ${gPit.toFixed(2)}, pit ${rPit.pitSkill.toFixed(2)} vs ${rEng.pitSkill.toFixed(2)}`,
    drivenEffect: pitWired ? `pitSkill ${rEng.drive.worldOpts.playerPitSkill.toFixed(3)}->${rPit.drive.worldOpts.playerPitSkill.toFixed(3)} + dev indirect` : `dev indirect ok, pitStop perk NOT in driven car`,
    simOk, drivenOk: simOk && pitWired,
    classification: simOk && pitWired ? 'WIRED both' : 'WIRED sim only (pitStop)',
    status: simOk && pitWired ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// E. DRIVERS & ACADEMY SCREENS (js/ui/screens/{drivers,academy}.js)
// ===========================================================================

// 36. Driver Rating: Tyre Management & Pace (drivers screen lineup swap)
testLever('Drivers: driver ratings (tyre & pace)', 'drivers', 'drivers[id].rating.{tyre,pace}', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  const drvId = s0.teams.haas.drivers[0];
  s0.drivers[drvId].rating.tyre = 65; s0.drivers[drvId].rating.pace = 70;
  s1.drivers[drvId].rating.tyre = 95; s1.drivers[drvId].rating.pace = 95;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLapSim = r1.lapSim - r0.lapSim;
  const dWearSim = r1.wearSim - r0.wearSim;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  // Note: human replaces driver pace when driving player car, while driver tyre rating carries into wearMul (and teammate AI uses paceF)!
  const mate0 = getRaceConfigs(s0, { circuitId: 'spa', driverIndex: 1 }).drive.roster.find(r => r.driverId === drvId);
  const mate1 = getRaceConfigs(s1, { circuitId: 'spa', driverIndex: 1 }).drive.roster.find(r => r.driverId === drvId);
  const simOk = dLapSim < -0.3 && dWearSim < -0.05;
  const drivenOk = dWearDrv < -0.1 && mate1.paceF > mate0.paceF;
  return {
    simEffect: `lap ${f3(dLapSim)}s, wearK ${f4(dWearSim)}`,
    drivenEffect: `wearMul ${f4(dWearDrv)}, AI paceF ${mate0.paceF}->${mate1.paceF}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 37. Academy: FP1 Rookie Outing carryover (50% knowledge penalty)
testLever('Academy: FP1 rookie outing carryover', 'academy', 'weekend.prep[replaces].knowledge *= 0.5', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  openCircuitWeekend(s0, 'spa'); openCircuitWeekend(s1, 'spa');
  const drvId = s0.teams.haas.drivers[0];
  s0.weekend.prep[drvId] = { setup: 0.8, knowledge: 0.8, tyreData: 0.8 };
  s1.weekend.prep[drvId] = { setup: 0.8, knowledge: 0.4, tyreData: 0.8 }; // rookie carryover = 0.5 * knowledge
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const simOk = dLap > 0.2;
  const drivenOk = dPow < -0.001;
  return {
    simEffect: `lap ${f3(dLap)}s`,
    drivenEffect: `pwr ${f4(dPow)}, df ${f4(r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// F. WEEKEND & PRACTICE PREP (js/ui/screens/weekend.js -> js/race/timed.js)
// ===========================================================================

// 38. Practice Prep: Setup (0.2 -> 0.9) + Spa lap!
testLever('Practice: setup (0.2 -> 0.9) + Spa lap', 'weekend/practice', 'weekend.prep[drv].setup', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  openCircuitWeekend(s0, 'spa'); openCircuitWeekend(s1, 'spa');
  const drvId = s0.teams.haas.drivers[0];
  s0.weekend.prep[drvId].setup = 0.2;
  s1.weekend.prep[drvId].setup = 0.9;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLapSim = r1.lapSim - r0.lapSim;
  const dMu = r1.drive.playerPerfScale.mu - r0.drive.playerPerfScale.mu;
  const lp0 = runAutopilotLap('spa', r0.drive.playerPerfScale);
  const lp1 = runAutopilotLap('spa', r1.drive.playerPerfScale);
  const dLapDrv = lp1.lapTime - lp0.lapTime;
  const simOk = dLapSim < -0.5;
  const drivenOk = dMu > 0.005 && dLapDrv < -0.2;
  return {
    simEffect: `Spa lap ${f3(dLapSim)}s`,
    drivenEffect: `mu ${f4(dMu)}, Spa lap ${f2(dLapDrv)}s`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 39. Practice Prep: Track Knowledge (0.2 -> 0.9)
testLever('Practice: knowledge (0.2 -> 0.9)', 'weekend/practice', 'weekend.prep[drv].knowledge', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  openCircuitWeekend(s0, 'spa'); openCircuitWeekend(s1, 'spa');
  const drvId = s0.teams.haas.drivers[0];
  s0.weekend.prep[drvId].knowledge = 0.2;
  s1.weekend.prep[drvId].knowledge = 0.9;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dLap = r1.lapSim - r0.lapSim;
  const dPow = r1.drive.playerPerfScale.power - r0.drive.playerPerfScale.power;
  const simOk = dLap < -0.3;
  const drivenOk = dPow > 0.002;
  return {
    simEffect: `Spa lap ${f3(dLap)}s`,
    drivenEffect: `pwr ${f4(dPow)}, df ${f4(r1.drive.playerPerfScale.df - r0.drive.playerPerfScale.df)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 40. Practice Prep: Tyre Data (0.2 -> 0.9)
testLever('Practice: tyreData (0.2 -> 0.9)', 'weekend/practice', 'weekend.prep[drv].tyreData', () => {
  const s0 = makeCareer({ teamId: 'haas' });
  const s1 = makeCareer({ teamId: 'haas' });
  openCircuitWeekend(s0, 'spa'); openCircuitWeekend(s1, 'spa');
  const drvId = s0.teams.haas.drivers[0];
  s0.weekend.prep[drvId].tyreData = 0.2;
  s1.weekend.prep[drvId].tyreData = 0.9;
  const r0 = getRaceConfigs(s0, { circuitId: 'spa' });
  const r1 = getRaceConfigs(s1, { circuitId: 'spa' });
  const dWearSim = r1.wearSim - r0.wearSim;
  const dWearDrv = r1.drive.wearMul - r0.drive.wearMul;
  const simOk = dWearSim < -0.04;
  const drivenOk = dWearDrv < -0.05;
  return {
    simEffect: `wearK ${f4(dWearSim)}`,
    drivenEffect: `wearMul ${f4(dWearDrv)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 41. Strategy Plan / Starting Tyre Compound (S vs H) + Monza physics lap!
testLever('Weekend: tyre compound (S vs H)', 'weekend/pitwall', 'weekend.plans[drv][0].compound', () => {
  const sS = makeCareer({ teamId: 'haas' });
  const sH = makeCareer({ teamId: 'haas' });
  openCircuitWeekend(sS, 'monza'); openCircuitWeekend(sH, 'monza');
  const drvId = sS.teams.haas.drivers[0];
  sS.weekend.plans = { [drvId]: [{ compound: 'S', laps: 10 }, { compound: 'M', laps: 17 }] };
  sH.weekend.plans = { [drvId]: [{ compound: 'H', laps: 18 }, { compound: 'M', laps: 9 }] };
  const rS = getRaceConfigs(sS, { circuitId: 'monza' });
  const rH = getRaceConfigs(sH, { circuitId: 'monza' });
  const lapSimS = SIM.lapTime(rS.info, rS.entry, { compound: 'S', mode: 'race', fuel: 0.5 });
  const lapSimH = SIM.lapTime(rH.info, rH.entry, { compound: 'H', mode: 'race', fuel: 0.5 });
  const lpS = runAutopilotLap('monza', rS.drive.playerPerfScale, { compound: rS.drive.startCompound, wearMul: rS.drive.wearMul });
  const lpH = runAutopilotLap('monza', rH.drive.playerPerfScale, { compound: rH.drive.startCompound, wearMul: rH.drive.wearMul });
  const simOk = lapSimS < lapSimH - 0.4;
  const drivenOk = rS.drive.startCompound === 'S' && rH.drive.startCompound === 'H' && lpS.lapTime < lpH.lapTime - 0.3 && lpS.wearDelta > lpH.wearDelta;
  return {
    simEffect: `S vs H lap ${f2(lapSimS - lapSimH)}s`,
    drivenEffect: `comp ${rS.drive.startCompound}/${rH.drive.startCompound}, lap ${f2(lpS.lapTime - lpH.lapTime)}s, wear S>H`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// G. LIVE PIT-WALL / IN-CAR CONTROLS
// ===========================================================================

// 42. ERS / Energy Mode (harvest vs overtake) + Monza dyno!
testLever('Live: ERS energy mode (harvest->ot)', 'pitwall/drive', 'car.energy -> drivetrain.js', () => {
  const st = makeCareer({ teamId: 'haas' });
  const r = getRaceConfigs(st, { circuitId: 'monza' });
  // Sim check via createRace
  const raceH = createRace({ ...r.cfg, weather: { kind: 'dry' }, live: false, autoPlayer: false });
  const raceO = createRace({ ...r.cfg, weather: { kind: 'dry' }, live: false, autoPlayer: false });
  raceH.command({ type: 'energy', driverId: r.driverId, mode: 'harvest' });
  raceO.command({ type: 'energy', driverId: r.driverId, mode: 'overtake' });
  for (let i = 0; i < 180; i++) { raceH.step(0.5); raceO.step(0.5); }
  const cH = raceH.R.cars.find(c => c.driverId === r.driverId);
  const cO = raceO.R.cars.find(c => c.driverId === r.driverId);
  const L = raceH.track.L;
  const dH = cH.lapsDone * L + cH.s, dO = cO.lapsDone * L + cO.s;
  // Driven dyno check
  const dyH = runStraightDyno(r.drive.playerPerfScale, { energyMode: 'harvest' });
  const dyO = runStraightDyno(r.drive.playerPerfScale, { energyMode: 'overtake' });
  const dVmax = dyO.vmaxKmh - dyH.vmaxKmh;
  const dErs = dyO.ersEnd - dyH.ersEnd;
  const simOk = dO > dH && cO.battery < cH.battery;
  const drivenOk = dVmax > 15 && dErs < -0.15;
  return {
    simEffect: `dist ${f2(dO - dH)}m, bat ${(cH.battery * 100).toFixed(0)}%->${(cO.battery * 100).toFixed(0)}%`,
    drivenEffect: `vmax ${f2(dVmax)} km/h, SoC ${(dyH.ersEnd * 100).toFixed(0)}%->${(dyO.ersEnd * 100).toFixed(0)}%`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 43. Active Aero Mode (corner vs straight)
testLever('Live: active aero (corner vs straight)', 'drive', 'aero.js flap -> CdA/ClA', () => {
  const st = makeCareer({ teamId: 'haas' });
  const r = getRaceConfigs(st, { circuitId: 'monza' });
  const dyC = runStraightDyno(r.drive.playerPerfScale, { straightZone: false });
  const dyS = runStraightDyno(r.drive.playerPerfScale, { straightZone: true });
  const dVmax = dyS.vmaxKmh - dyC.vmaxKmh;
  const drivenOk = dVmax > 15;
  return {
    simEffect: 'baked into circuit profile',
    drivenEffect: `vmax ${f2(dVmax)} km/h (${dyC.vmaxKmh.toFixed(1)}->${dyS.vmaxKmh.toFixed(1)})`,
    simOk: true, drivenOk,
    classification: drivenOk ? 'WIRED both' : 'COSMETIC',
    status: drivenOk ? 'PASS' : 'FAIL',
  };
});

// 44. Fuel Load (Quali 3 laps vs Race full tank)
testLever('Live: fuel load (quali vs race)', 'weekend/drive', 'fuelLaps -> totalMass & MODEL.FUEL', () => {
  const st = makeCareer({ teamId: 'haas', raceLength: 100 });
  const rQ = getRaceConfigs(st, { circuitId: 'monza', sessionId: 'quali' });
  const rR = getRaceConfigs(st, { circuitId: 'monza', sessionId: 'race' });
  const dLapSim = SIM.lapTime(rR.info, rR.entry, { compound: 'S', mode: 'race', fuel: 1.0 })
                - SIM.lapTime(rR.info, rR.entry, { compound: 'S', mode: 'race', fuel: 0.0 });
  const lpQ = runAutopilotLap('monza', rQ.drive.playerPerfScale, { fuelLaps: 3 });
  const lpR = runAutopilotLap('monza', rR.drive.playerPerfScale, { fuelLaps: rR.drive.laps + 1 });
  const dLapDrv = lpR.lapTime - lpQ.lapTime;
  const simOk = dLapSim > 1.5;
  const drivenOk = dLapDrv > 0.3 && lpR.fuelKg > lpQ.fuelKg + 40;
  return {
    simEffect: `full vs empty ${f2(dLapSim)}s`,
    drivenEffect: `fuel ${lpQ.fuelKg.toFixed(1)}->${lpR.fuelKg.toFixed(1)}kg, lap ${f2(dLapDrv)}s`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 45. Damage & Pit-Stop Repair
testLever('Live: damage & pitStop repair', 'drive/pitwall', 'damageFront/Rear/Floor -> aero & pitStop()', () => {
  const st = makeCareer({ teamId: 'haas' });
  const r = getRaceConfigs(st, { circuitId: 'monza' });
  const lpClean = runAutopilotLap('monza', r.drive.playerPerfScale, { damageFront: 0 });
  const lpDmg = runAutopilotLap('monza', r.drive.playerPerfScale, { damageFront: 0.65 });
  const dy = runStraightDyno(r.drive.playerPerfScale, { damageFront: 0.65, durationS: 1 });
  dy.car.pitStop('M', true);
  const repaired = dy.car.damage === 0 && dy.car.damageFront === 0 && dy.car.tyres.compound === 'M';
  const dLap = lpDmg.lapTime - lpClean.lapTime;
  const drivenOk = dLap > 0.3 && repaired;
  return {
    simEffect: 'damage*0.012 + 6.5s wing fix',
    drivenEffect: `dmg lap ${f2(dLap)}s, pitStop repair=${repaired}`,
    simOk: true, drivenOk,
    classification: drivenOk ? 'WIRED both' : 'COSMETIC',
    status: drivenOk ? 'PASS' : 'FAIL',
  };
});

// 46. Pace Mode & Driver Instructions (watched sim + teammate AI vs driven player)
testLever('Live: pace mode & instructions', 'pitwall', 'car.pace & car.instr (sim + AI mate)', () => {
  const st = makeCareer({ teamId: 'haas' });
  const r = getRaceConfigs(st, { circuitId: 'monza' });
  const raceC = createRace({ ...r.cfg, weather: { kind: 'dry' }, live: false, autoPlayer: false });
  const raceA = createRace({ ...r.cfg, weather: { kind: 'dry' }, live: false, autoPlayer: false });
  raceC.command({ type: 'pace', driverId: r.driverId, mode: 'conserve' });
  raceA.command({ type: 'pace', driverId: r.driverId, mode: 'attack' });
  for (let i = 0; i < 180; i++) { raceC.step(0.5); raceA.step(0.5); }
  const cC = raceC.R.cars.find(c => c.driverId === r.driverId);
  const cA = raceA.R.cars.find(c => c.driverId === r.driverId);
  const L = raceC.track.L;
  const dC = cC.lapsDone * L + cC.s, dA = cA.lapsDone * L + cA.s;
  const wC = raceC.snapshot().cars.find(c => c.driverId === r.driverId).tyre.wear;
  const wA = raceA.snapshot().cars.find(c => c.driverId === r.driverId).tyre.wear;
  const simOk = dA > dC && wA > wC;
  return {
    simEffect: `dist ${f2(dA - dC)}m, wear ${f4(wA - wC)}`,
    drivenEffect: 'wired on AI teammate; hidden for human car (human pedals)',
    simOk, drivenOk: simOk,
    classification: simOk ? 'WIRED both (AI mate; N/A human)' : 'COSMETIC',
    status: simOk ? 'PASS' : 'FAIL',
  };
});

// ===========================================================================
// H. SETTINGS SCREEN (js/ui/screens/settings.js)
// ===========================================================================

// 47. Race Length (25% vs 50% vs 100%)
testLever('Settings: race length (25% vs 100%)', 'settings', 'settings.raceLength -> laps & wearMul', () => {
  const s25 = makeCareer({ teamId: 'haas', raceLength: 25 });
  const s100 = makeCareer({ teamId: 'haas', raceLength: 100 });
  const r25 = getRaceConfigs(s25, { circuitId: 'monza' });
  const r100 = getRaceConfigs(s100, { circuitId: 'monza' });
  const simOk = r25.cfg.laps < r100.cfg.laps;
  const drivenOk = r25.drive.laps < r100.drive.laps && r25.drive.wearMul > r100.drive.wearMul * 2;
  return {
    simEffect: `laps ${r25.cfg.laps} vs ${r100.cfg.laps}`,
    drivenEffect: `laps ${r25.drive.laps}/${r100.drive.laps}, wearMul ${r25.drive.wearMul.toFixed(2)}/${r100.drive.wearMul.toFixed(2)}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// 48. Difficulty (25 vs 90)
testLever('Settings: difficulty (25 vs 90)', 'settings', 'settings.difficulty -> rival paceF', () => {
  const sLo = makeCareer({ teamId: 'haas', difficulty: 25 });
  const sHi = makeCareer({ teamId: 'haas', difficulty: 90 });
  const rLo = getRaceConfigs(sLo, { circuitId: 'monza' });
  const rHi = getRaceConfigs(sHi, { circuitId: 'monza' });
  const rivLo = rLo.cfg.entries.find(e => e.teamId === 'ferrari');
  const rivHi = rHi.cfg.entries.find(e => e.teamId === 'ferrari');
  const aiLo = rLo.drive.roster.find(x => x.teamId === 'ferrari');
  const aiHi = rHi.drive.roster.find(x => x.teamId === 'ferrari');
  const simOk = rivHi.paceQ < rivLo.paceQ;
  const drivenOk = aiHi.paceF > aiLo.paceF + 0.04;
  return {
    simEffect: `rival paceQ ${rivLo.paceQ.toFixed(4)}->${rivHi.paceQ.toFixed(4)}`,
    drivenEffect: `rival paceF ${aiLo.paceF}->${aiHi.paceF}`,
    simOk, drivenOk,
    classification: simOk && drivenOk ? 'WIRED both' : 'WIRED sim only',
    status: simOk && drivenOk ? 'PASS' : 'FAIL',
  };
});

// ---------------------------------------------------------------------------
// Print formatted table
// ---------------------------------------------------------------------------
const pad = (s, n) => {
  const str = String(s);
  return str.length >= n ? str.slice(0, n - 1) + '…' : str + ' '.repeat(n - str.length);
};

const W_LEV = 40;
const W_SIM = 38;
const W_DRV = 48;
const W_CLS = 31;

console.log('');
console.log('F1 MANAGER 26 — CAR WIRING AUDIT TABLE');
console.log('='.repeat(W_LEV + W_SIM + W_DRV + W_CLS + 16));
console.log(`${pad('LEVER', W_LEV)} | ${pad('SIM EFFECT', W_SIM)} | ${pad('DRIVEN EFFECT', W_DRV)} | ${pad('CLASSIFICATION', W_CLS)} | STATUS`);
console.log('-'.repeat(W_LEV + W_SIM + W_DRV + W_CLS + 16));

let passN = 0, failN = 0;
for (const r of results) {
  if (r.status === 'PASS') passN++; else failN++;
  console.log(`${pad(r.lever, W_LEV)} | ${pad(r.simEffect, W_SIM)} | ${pad(r.drivenEffect, W_DRV)} | ${pad(r.classification, W_CLS)} | ${r.status}`);
}
console.log('='.repeat(W_LEV + W_SIM + W_DRV + W_CLS + 16));
console.log(`TOTAL: ${results.length} levers | PASS: ${passN} | FAIL: ${failN}`);

if (!AUDIT_ONLY && failN > 0) {
  process.exitCode = 1;
}
