// Pure Node unit tests for js/race/pitstop-choreo.js (no DOM, no Three.js).
import assert from 'node:assert/strict';
import {
  CHOREO_DEFAULTS,
  LAMP_STATE,
  createStopChoreoOut,
  evaluateStopChoreography,
  isCarCalledInNearPit,
  resolveTargetCompound,
  createTeamBoxState,
  stepTeamBoxState,
  buildDrivePitSnapshot,
} from '../js/race/pitstop-choreo.js';
import { CIRCUIT_MODULES } from '../js/race/tracks.js';
import { TrackPath } from '../js/trackpath.js';

let passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}

// 1. Standard watched stop choreography: smooth lift, wheel excursion, compound flip, zero dual-wheel overlap
{
  const out = createStopChoreoOut();
  // Start: on old compound, jacks lifting, tyre-on holds new tyre, tyre-off empty
  evaluateStopChoreography({ t: 0.05, dur: 2.5, fromCompound: 'S', toCompound: 'H' }, out);
  check(out.displayCompound === 'S', 'start shows old compound S');
  check(!out.swapCommitted, 'swap not committed at t=0.05');
  check(out.onHasTyre.every(v => v === 1), 'tyre-on holds new tyres before swap');
  check(out.offHasTyre.every(v => v === 0), 'tyre-off does not hold old tyres before swap');
  check(out.lamp === LAMP_STATE.RED, 'gantry lamp RED during work');

  // Mid-extraction: wheels sliding off hubs, car lifted on jacks
  evaluateStopChoreography({ t: 0.90, dur: 2.5, fromCompound: 'S', toCompound: 'H' }, out);
  check(out.jackLift > 0.05, `car lifted on jacks (${out.jackLift.toFixed(4)} m)`);
  check(out.wheelOut[0] > 0.35 && out.wheelOut[2] > 0.25, 'front & rear wheels sliding off hubs');
  check(out.displayCompound === 'S', 'still old compound before commit');

  // Post-swap commit: displayCompound flips to H, tyre-off now holds old S tyres, tyre-on hands off new H tyres
  evaluateStopChoreography({ t: 1.25, dur: 2.5, fromCompound: 'S', toCompound: 'H' }, out);
  check(out.swapCommitted, 'swap committed at t=1.25 / 2.5');
  check(out.displayCompound === 'H', 'displayCompound switched to new compound H');
  check(out.offHasTyre.every(v => v === 1), 'tyre-off carries old tyres after swap commit');
  check(out.onHasTyre.every(v => v === 0), 'tyre-on hands off new tyres at swap commit (no duplicate wheel)');
  check(out.wheelOut[0] > 0.1, 'new wheel sliding in onto hub');

  // Release: jacks dropped, wheels bolted back at 0, front jack clear, lamp GREEN
  evaluateStopChoreography({ t: 2.45, dur: 2.5, fromCompound: 'S', toCompound: 'H' }, out);
  check(out.jackLift < 0.005, 'jacks dropped before release');
  check(out.wheelOut.every(v => v < 0.001), 'all four wheels fully seated on hubs');
  check(out.gunReady.every(v => v === 1), 'all four wheel guns signal green torque');
  check(out.frontJackAside > 0.7, 'front jack stepped aside for release');
  check(out.lamp === LAMP_STATE.GREEN, 'gantry lamp turns GREEN at release');
}

// 2. Slow stop: single stuck corner lags behind the other 3 corners
{
  const out = createStopChoreoOut();
  evaluateStopChoreography({ t: 2.2, dur: 5.5, fromCompound: 'M', toCompound: 'H', stuckCorner: 2 }, out);
  check(out.slowStop && out.stuckCorner === 2, 'slow stop detected with corner 2 stuck');
  check(out.wheelOut[0] > out.wheelOut[2] || out.gunIn[2] > 0, 'stuck corner trails normal corners');
  evaluateStopChoreography({ t: 4.5, dur: 5.5, fromCompound: 'M', toCompound: 'H', stuckCorner: 2 }, out);
  check(out.gunReady[0] === 1 && out.gunReady[1] === 1 && out.gunReady[3] === 1, 'healthy corners already torqued');
  check(out.gunReady[2] === 0, 'stuck corner still not ready');
  check(out.lamp === LAMP_STATE.AMBER, 'slow stop shows amber warning on gantry');
}

// 3. Penalty serve: hands off car during penalty countdown, then normal swap
{
  const out = createStopChoreoOut();
  evaluateStopChoreography({ t: 2.0, dur: 7.5, penalty: 5.0, fromCompound: 'S', toCompound: 'M' }, out);
  check(out.servingPenalty && out.phase === 'penalty', 'serving penalty at t=2.0 < 5.0');
  check(out.jackLift === 0 && out.wheelOut.every(v => v === 0), 'car stays untouched on ground during penalty');
  evaluateStopChoreography({ t: 6.4, dur: 7.5, penalty: 5.0, fromCompound: 'S', toCompound: 'M' }, out);
  check(!out.servingPenalty && out.swapCommitted && out.displayCompound === 'M', 'tyre swap executes after penalty completes');
}

// 4. Front-wing damage repair stop
{
  const out = createStopChoreoOut();
  evaluateStopChoreography({ t: 4.5, dur: 9.2, damage: 0.4, fromCompound: 'M', toCompound: 'H' }, out);
  check(out.hasWingSwap && out.wingSwap > 0.8, 'damaged car triggers spare front wing swap');
}

// 5. Traffic hold & unsafe release
{
  const out = createStopChoreoOut();
  evaluateStopChoreography({ t: 3.1, dur: 2.5, fromCompound: 'M', toCompound: 'S' }, out);
  check(out.heldForTraffic && out.phase === 'hold_traffic', 't > dur triggers held-for-traffic');
  check(out.jackLift === 0 && out.wheelOut.every(v => v === 0), 'held car sits down on new wheels');
  check(out.lamp === LAMP_STATE.AMBER_FLASH, 'held car flashes amber on gantry');

  evaluateStopChoreography({ t: 2.45, dur: 2.5, fromCompound: 'M', toCompound: 'S', unsafeRelease: true }, out);
  check(out.lamp === LAMP_STATE.UNSAFE_FLASH, 'unsafe release triggers caution strobe');
}

// 6. Drive mode parity (matches js/drive/pit.js STOP_TIMING = 2.40 s)
{
  const out = createStopChoreoOut();
  evaluateStopChoreography({ t: 1.00, dur: 2.40, fromCompound: 'S', toCompound: 'M', isDriveMode: true }, out);
  check(!out.swapCommitted && out.wheelOut[0] > 0.5 && out.wheelOut[2] > 0.5, 'drive mode all 4 wheels off by 1.00 s');
  evaluateStopChoreography({ t: 1.06, dur: 2.40, fromCompound: 'S', toCompound: 'M', isDriveMode: true }, out);
  check(out.swapCommitted && out.displayCompound === 'M', 'drive mode commits swap at 1.05 s');
  evaluateStopChoreography({ t: 2.35, dur: 2.40, fromCompound: 'S', toCompound: 'M', isDriveMode: true }, out);
  check(out.jackLift === 0 && out.lamp === LAMP_STATE.GREEN, 'drive mode drops jacks & lights green by 2.35 s');
}

// 7. Team state machine: idle -> call-in ready -> work -> double-stack seamless reset -> idle, pause & 16x
{
  const path = new TrackPath(CIRCUIT_MODULES['red-bull-ring']);
  const box = path.pit.box(0, {});
  const S = createTeamBoxState(0, 'mclaren');
  const seenIn = new Map();

  const car1 = { id: 'norris', driverId: 'norris', teamId: 'mclaren', s: path.wrap(path.pit.entryS - 2000), d: 0, inPit: false, pitPhase: null, pit: null, box: null, compound: 'M', damage: 0, penalty: 0, stops: 0 };
  const car2 = { id: 'piastri', driverId: 'piastri', teamId: 'mclaren', s: path.wrap(path.pit.entryS - 2300), d: 0, inPit: false, pitPhase: null, pit: null, box: null, compound: 'M', damage: 0, penalty: 0, stops: 0 };
  const cars = [car1, car2];
  const snap = { t: 10, weather: { wetness: 0, rain: 0 }, events: [] };

  // At rest when no car called in
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.1 });
  check(S.stage === 'idle' && S.walkK === 0 && S.lamp === LAMP_STATE.OFF, 'crew stays idle when no car is boxed');

  // Call car1 in near pit entry -> crew dissolves in at fixed stations with target compound H
  car1.s = path.wrap(path.pit.entryS - 400);
  car1.box = { compound: 'H', when: 'now' };
  check(isCarCalledInNearPit(car1, path), 'car1 detected near pit entry after call-in');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.15, dtReal: 0.15 });
  check(S.stage === 'out' && S.to === 'H' && S.crewAlpha > 0 && S.crewAlpha < 1, 'crew dissolves in smoothly with target compound H on call-in');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.30, dtReal: 0.30 });
  check(S.stage === 'ready' && S.crewAlpha === 1 && S.walkK === 1 && S.lamp === LAMP_STATE.RED, 'crew fully in place at box before car enters lane');

  // Pause stability: dts = 0 must not advance dissolve or lose ready state
  const prevT = S.t;
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0, dtReal: 0 });
  check(S.stage === 'ready' && S.t === prevT && S.crewAlpha === 1, 'paused frame freezes timers cleanly');

  // Double stack: car1 working at box, car2 queued 7.5 m behind with S compound
  car1.inPit = true; car1.pitPhase = 'stop'; car1.s = box.s; car1.pit = { t: 1.3, dur: 2.5, to: 'H' }; car1.box = null;
  car2.inPit = true; car2.pitPhase = 'stop'; car2.s = path.wrap(box.s - 7.5); car2.pit = { t: 0, dur: 0, to: 'S' };
  seenIn.set(car1.id, 'M'); seenIn.set(car2.id, 'M');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.1, dtReal: 0.1 });
  check(S.stage === 'work' && S.car === car1 && S.doubleStack === true, 'double stack active with car1 at box & car2 queued');
  check(S.stackCar === car2 && S.stackTo === 'S', 'double stack stages car2 target compound S');

  // Car1 releases, car2 creeps forward -> crew stays at stations (crewAlpha=1) and swaps to S
  car1.pitPhase = 'out'; car1.s = path.wrap(box.s + 6); car1.pit = null; car1.compound = 'H';
  car2.pitPhase = 'in'; car2.s = path.wrap(box.s - 3.5);
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.1, dtReal: 0.1 });
  check(S.stage === 'hold' && S.crewAlpha === 1, 'brief hold as car1 clears box while crew stays in place');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.45, dtReal: 0.45 });
  check(S.stage === 'ready' && S.car === car2 && S.to === 'S' && S.crewAlpha === 1, 'crew immediately readies for car2 with S tyres without dissolving out');

  // Car2 arrives & completes stop at 16x speed (large dts step)
  car2.pitPhase = 'stop'; car2.s = box.s; car2.pit = { t: 2.45, dur: 2.5, to: 'S' };
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.8, dtReal: 1 / 60 });
  check(S.stage === 'work' && S.choreo.displayCompound === 'S' && S.lamp === LAMP_STATE.GREEN, '16x jump directly to late stop stays valid and shows S + green');

  // Car2 leaves -> crew holds then dissolves cleanly back to rest
  car1.inPit = false; car2.inPit = false; car2.pitPhase = null; car2.pit = null;
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.1, dtReal: 0.1 });
  check(S.stage === 'hold' && S.lift === 0 && S.choreo.wheelOut.every(v => v === 0), 'wheels & jacks reset immediately on exit');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 2.0, dtReal: 2.0 });
  check(S.stage === 'back', 'crew enters back dissolve stage after hold clears');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.15, dtReal: 0.15 });
  check(S.stage === 'back' && S.crewAlpha < 1 && S.crewAlpha > 0, 'crew dissolves out smoothly over 0.35s when box clears');
  stepTeamBoxState(S, { box, cars, snapshot: snap, path, seenIn, dts: 0.35, dtReal: 0.35 });
  check(S.stage === 'idle' && S.crewAlpha === 0 && S.walkK === 0 && S.lamp === LAMP_STATE.OFF, 'crew dissolves cleanly back to idle');
}

// 8. Compound inference fallback
check(resolveTargetCompound({ compound: 'H' }, { weather: { wetness: 0.7 } }) === 'W', 'wet weather infers W');
check(resolveTargetCompound({ compound: 'H' }, { weather: { wetness: 0.3 } }) === 'I', 'damp weather infers I');
check(resolveTargetCompound({ box: { compound: 'S' }, compound: 'H' }, {}) === 'S', 'box target overrides fallback');

// 9. Drive-mode FIA penalty hands-off choreography
{
  const out = createStopChoreoOut();
  evaluateStopChoreography({ t: 2.2, dur: 7.4, fromCompound: 'S', toCompound: 'M', penalty: 5, isDriveMode: true }, out);
  check(out.servingPenalty === true && out.phase === 'penalty' && out.jackLift === 0 && out.lamp === LAMP_STATE.RED, 'drive-mode 5s penalty keeps crew hands-off with solid red lamp');
  evaluateStopChoreography({ t: 6.4, dur: 7.4, fromCompound: 'S', toCompound: 'M', penalty: 5, isDriveMode: true }, out);
  check(out.servingPenalty === false && out.swapCommitted === true && out.displayCompound === 'M', 'drive-mode tyre swap runs cleanly after penalty elapses');
}

// 10. buildDrivePitSnapshot adapter (shared drive + watched pit crew)
{
  const world = {
    time: 42.5,
    weather: { rain: 0.25, wet: 0.4 },
    pit: { phase: 'stop', t: 1.4, dur: 7.4, fromCompound: 'S', toCompound: 'I', penalty: 5, stops: 1, calledIn: false },
  };
  const cars = [
    { id: 'lec', teamId: 'ferrari', s: 5200, d: -12, v: 0, w: { isPlayer: true, tyres: { compound: 'S', wear: 0.55 }, retired: false } },
    { id: 'ham', teamId: 'ferrari', s: 5192.5, d: -12, v: 0, w: { isPlayer: false, inPit: true, pitPhase: 'stop', compound: 'S', wear: 0.6 } },
  ];
  const adapted = buildDrivePitSnapshot(world, cars);
  check(adapted.snapshot.t === 42.5 && adapted.snapshot.weather.wetness === 0.4, 'drive snapshot carries time and wetness');
  check(adapted.cars.length === 2 && adapted.cars[0].inPit === true && adapted.cars[0].pitPhase === 'stop', 'player drive pit state projected');
  check(adapted.cars[0].pit && adapted.cars[0].pit.dur === 7.4 && adapted.cars[0].pit.to === 'I' && adapted.cars[0].penalty === 5, 'player pit duration, target compound, and penalty projected');
  check(adapted.cars[1].inPit === true && adapted.cars[1].pitPhase === 'stop', 'teammate AI pit state projected for double stack');
}


// 12. Real createPitController getter mapping + pause freeze + 16x continuity
{
  const realShapeWorld = {
    time: 88.25,
    weather: { rain: 0, wet: 0 },
    pit: {
      phase: 'stop',
      requested: false,
      selected: 'H',
      fromCompound: 'S',
      workElapsed: 1.22,
      stopDuration: 2.4,
      penaltySec: 0,
      penaltyRemaining: 0,
      boxHold: false,
      holdTraffic: false,
      stopsCompleted: 0,
    },
  };
  const cars = [
    { id: 'lec', teamId: 'ferrari', s: 5100, d: -11, v: 0, w: { isPlayer: true, tyres: { compound: 'H', wear: [0.1, 0.1, 0.1, 0.1] }, retired: false } },
    { id: 'ver', teamId: 'redbull', s: 5050, d: -11, v: 20, w: { isPlayer: false, inPit: true, pit: { phase: 'in', t: 0, stopT: 2.5, to: 'M', hold: false }, compound: 'S', wear: 0.4 } },
  ];
  const adapted = buildDrivePitSnapshot(realShapeWorld, cars);
  check(adapted.cars[0].inPit === true && adapted.cars[0].pitPhase === 'stop', 'real pit controller stop phase mapped');
  check(adapted.cars[0].fromCompound === 'S' && adapted.cars[0].pit && adapted.cars[0].pit.to === 'H' && Math.abs(adapted.cars[0].pit.t - 1.22) < 1e-6, 'real pit controller fromCompound, selected, and workElapsed mapped');
  check(adapted.cars[1].inPit === true && adapted.cars[1].pitPhase === 'in', 'AI w.pit handle mapped cleanly');

  const fakeBox = { s: 5100 };
  const fakePath = { delta: (a, b) => b - a };
  const S = createTeamBoxState(0, 'ferrari');
  const seen = new Map([['lec', 'S']]);
  stepTeamBoxState(S, { box: fakeBox, cars: [adapted.cars[0]], snapshot: adapted.snapshot, path: fakePath, seenIn: seen, dts: 1 / 60, dtReal: 1 / 60, isDriveMode: true });
  check(S.stage === 'work' && S.old === 'S' && S.to === 'H' && S.choreo.swapCommitted === true && S.choreo.displayCompound === 'H', 'drive snapshot drives pitstop-choreo work stage cleanly');

  // Pause freeze: 30 frames with dts = 0 must leave every state field bit-for-bit unchanged
  const snapBefore = JSON.stringify({ stage: S.stage, t: S.t, walkK: S.walkK, crewAlpha: S.crewAlpha, u: S.u, lift: S.lift, lamp: S.lamp, gunIn: S.choreo.gunIn, wheelOut: S.choreo.wheelOut });
  for (let i = 0; i < 30; i++) {
    stepTeamBoxState(S, { box: fakeBox, cars: [adapted.cars[0]], snapshot: adapted.snapshot, path: fakePath, seenIn: seen, dts: 0, dtReal: 0, isDriveMode: true });
  }
  const snapAfter = JSON.stringify({ stage: S.stage, t: S.t, walkK: S.walkK, crewAlpha: S.crewAlpha, u: S.u, lift: S.lift, lamp: S.lamp, gunIn: S.choreo.gunIn, wheelOut: S.choreo.wheelOut });
  check(snapBefore === snapAfter, 'paused mid-stop stays 100% bit-for-bit frozen across 30 frames');

  // 16x watched stop continuity: out -> ready -> work -> hold -> back -> idle without stuck or NaN states
  const W = createTeamBoxState(1, 'mclaren');
  const seenW = new Map([['nor', 'M']]);
  const dt16 = Math.min((1 / 60) * 16, 0.35);
  let simT = 100;
  const stagesSeen = new Set();
  for (let f = 0; f < 10; f++) {
    simT += dt16;
    stepTeamBoxState(W, { box: fakeBox, cars: [{ id: 'nor', teamId: 'mclaren', s: 5060, inPit: true, pitPhase: 'in', compound: 'M', box: { when: 'now', compound: 'H' } }], snapshot: { t: simT, events: [] }, path: fakePath, seenIn: seenW, dts: dt16, dtReal: 1 / 60 });
    stagesSeen.add(W.stage);
  }
  for (let f = 0; f < 10; f++) {
    simT += dt16;
    const st = Math.min(2.4, (f + 1) * dt16);
    stepTeamBoxState(W, { box: fakeBox, cars: [{ id: 'nor', teamId: 'mclaren', s: 5100, inPit: true, pitPhase: 'stop', compound: 'M', pit: { t: st, dur: 2.4, to: 'H', slow: false } }], snapshot: { t: simT, events: [] }, path: fakePath, seenIn: seenW, dts: dt16, dtReal: 1 / 60 });
    stagesSeen.add(W.stage);
    check(Number.isFinite(W.lift) && Number.isFinite(W.crewAlpha) && W.crewAlpha === 1, '16x work frame stays finite and fully dissolved in');
  }
  for (let f = 0; f < 40; f++) {
    simT += dt16;
    stepTeamBoxState(W, { box: fakeBox, cars: [{ id: 'nor', teamId: 'mclaren', s: 5250, inPit: false, pitPhase: null, compound: 'H' }], snapshot: { t: simT, events: [] }, path: fakePath, seenIn: seenW, dts: dt16, dtReal: 1 / 60 });
    stagesSeen.add(W.stage);
  }
  check(stagesSeen.has('out') && stagesSeen.has('ready') && stagesSeen.has('work') && stagesSeen.has('hold') && stagesSeen.has('back') && W.stage === 'idle', '16x watched stop traverses full out->ready->work->hold->back->idle cycle cleanly');
}

// 13. 60 fps render-time PLL continuity over 10 Hz quantized model.js pit.t ticks (zero plateaus)
{
  const fakeBox = { s: 5100 };
  const fakePath = { delta: (a, b) => b - a };
  const S = createTeamBoxState(0, 'ferrari');
  const seen = new Map([['lec', 'S']]);
  const dur = 2.50;
  const dt = 1 / 60;
  // Pre-warm ready state before car stops
  for (let f = 0; f < 30; f++) {
    stepTeamBoxState(S, {
      box: fakeBox,
      cars: [{ id: 'lec', teamId: 'ferrari', s: 5040, inPit: true, pitPhase: 'in', compound: 'S', box: { when: 'now', compound: 'M' } }],
      snapshot: { t: 100 + f * dt, events: [] },
      path: fakePath, seenIn: seen, dts: dt, dtReal: dt,
    });
  }
  check(S.stage === 'ready' && S.crewAlpha === 1, 'crew fully in place before car enters 25 m radius');

  const log = [];
  for (let f = 0; f < 150; f++) {
    const tTrue = f * dt;
    // Exact 10 Hz model.js tick quantization (H = 0.1 s)
    const tQuant = Math.floor(tTrue / 0.1) * 0.1;
    stepTeamBoxState(S, {
      box: fakeBox,
      cars: [{ id: 'lec', teamId: 'ferrari', s: 5100, inPit: true, pitPhase: 'stop', compound: 'S', pit: { t: Math.min(dur, tQuant), dur, to: 'M' } }],
      snapshot: { t: 101 + tTrue, events: [] },
      path: fakePath, seenIn: seen, dts: dt, dtReal: dt,
    });
    log.push({
      f,
      lift: S.choreo.jackLift,
      w0: S.choreo.wheelOut[0],
      w2: S.choreo.wheelOut[2],
      n0: S.choreo.newWheelT[0],
      o0: S.choreo.oldWheelT[0],
      g0: S.choreo.gunIn[0],
      fa: S.choreo.frontJackAngle,
      ra: S.choreo.rearJackAngle,
    });
  }
  function countPlateaus(key, lo, hi) {
    let activeFrames = 0, plateaus = 0;
    for (let i = 1; i < log.length; i++) {
      const a = log[i - 1][key], b = log[i][key];
      if (a > lo && a < hi && b > lo && b < hi) {
        activeFrames++;
        if (Math.abs(b - a) < 1e-9) plateaus++;
      }
    }
    return { activeFrames, plateaus };
  }
  const liftRes = countPlateaus('lift', 0.002, CHOREO_DEFAULTS.jackLiftM - 0.002);
  const w0Res   = countPlateaus('w0', 0.002, CHOREO_DEFAULTS.wheelOutM - 0.002);
  const w2Res   = countPlateaus('w2', 0.002, CHOREO_DEFAULTS.wheelOutM - 0.002);
  const n0Res   = countPlateaus('n0', 0.005, 0.995);
  const o0Res   = countPlateaus('o0', 0.005, 0.995);
  const g0Res   = countPlateaus('g0', 0.005, 0.995);
  const faRes   = countPlateaus('fa', 0.005, 0.995);
  const raRes   = countPlateaus('ra', 0.005, 0.995);
  check(liftRes.activeFrames >= 16 && liftRes.plateaus === 0, `car lift continuous with 0 plateaus (${liftRes.activeFrames} active frames)`);
  check(w0Res.activeFrames >= 40 && w0Res.plateaus === 0, `front wheel move continuous with 0 plateaus (${w0Res.activeFrames} active frames)`);
  check(w2Res.activeFrames >= 40 && w2Res.plateaus === 0, `rear wheel move continuous with 0 plateaus (${w2Res.activeFrames} active frames)`);
  check(n0Res.activeFrames >= 12 && n0Res.plateaus === 0, `new-wheel carry continuous with 0 plateaus (${n0Res.activeFrames} active frames)`);
  check(o0Res.activeFrames >= 12 && o0Res.plateaus === 0, `old-wheel carry continuous with 0 plateaus (${o0Res.activeFrames} active frames)`);
  check(g0Res.activeFrames >= 12 && g0Res.plateaus === 0, `wheel-gun move continuous with 0 plateaus (${g0Res.activeFrames} active frames)`);
  check(faRes.activeFrames >= 16 && faRes.plateaus === 0, `front jack pitch continuous with 0 plateaus (${faRes.activeFrames} active frames)`);
  check(raRes.activeFrames >= 16 && raRes.plateaus === 0, `rear jack pitch continuous with 0 plateaus (${raRes.activeFrames} active frames)`);
}

// 14. Hard 25 m readiness guarantee + 0.35 s smooth dissolve-in and dissolve-out
{
  const fakeBox = { s: 5100 };
  const fakePath = { delta: (a, b) => b - a };
  const S = createTeamBoxState(0, 'ferrari');
  const seen = new Map();
  // Car enters pit lane 75 m upstream at 22 m/s -> crew dissolves in over 0.35 s (~21 frames) and hits 1.0 long before 25 m
  let distWhenReady = -1;
  let dissolveInSteps = 0;
  let prevAlpha = 0;
  for (let f = 0; f < 60; f++) {
    const carS = 5025 + f * (22 / 60);
    stepTeamBoxState(S, {
      box: fakeBox,
      cars: [{ id: 'lec', teamId: 'ferrari', s: carS, inPit: true, pitPhase: 'in', compound: 'S' }],
      snapshot: { t: 200 + f / 60, events: [] },
      path: fakePath, seenIn: seen, dts: 1 / 60, dtReal: 1 / 60,
    });
    if (S.crewAlpha > 0 && S.crewAlpha < 1) {
      check(S.crewAlpha > prevAlpha, 'dissolve-in increases strictly every frame');
      dissolveInSteps++;
    }
    if (S.crewAlpha === 1 && distWhenReady < 0) distWhenReady = 5100 - carS;
    prevAlpha = S.crewAlpha;
  }
  check(dissolveInSteps >= 18 && dissolveInSteps <= 23, `dissolve-in takes ~0.35 s (${dissolveInSteps} frames at 60 fps)`);
  check(distWhenReady > 25, `crew reaches alpha=1 at ${distWhenReady.toFixed(1)} m (> 25 m before box)`);

  // Edge case: car teleports directly to 24 m before box -> crew immediately at alpha=1 (never still dissolving inside 25 m)
  const S2 = createTeamBoxState(1, 'mclaren');
  stepTeamBoxState(S2, {
    box: fakeBox,
    cars: [{ id: 'nor', teamId: 'mclaren', s: 5076, inPit: true, pitPhase: 'in', compound: 'M' }],
    snapshot: { t: 250, events: [] },
    path: fakePath, seenIn: seen, dts: 1 / 60, dtReal: 1 / 60,
  });
  check(S2.crewAlpha === 1 && S2.stage === 'ready', 'crew guaranteed fully in place whenever car is within 25 m of box');
}

// 15. Variable drive pit-stop durations (1.85, 2.40, 3.2, 4.2 s): smooth, plateau-free jacks/wheels/guns/lamp
{
  const out = createStopChoreoOut();
  for (const dur of [1.85, 2.40, 3.2, 4.2]) {
    const samples = [];
    const dt = 1 / 60;
    const steps = Math.round(dur / dt);
    let sawRed = false, sawGreen = false, sawSwap = false, sawFullLift = false, sawEndDrop = false;
    for (let f = 0; f <= steps; f++) {
      const t = Math.min(dur, f * dt);
      evaluateStopChoreography({
        t, dur, fromCompound: 'S', toCompound: 'M', isDriveMode: true,
      }, out);
      if (out.lamp === LAMP_STATE.RED) sawRed = true;
      if (out.lamp === LAMP_STATE.GREEN) sawGreen = true;
      if (out.swapCommitted) sawSwap = true;
      if (out.jackLift > CHOREO_DEFAULTS.driveJackLiftM * 0.95) sawFullLift = true;
      if (f === steps && out.jackLift < 0.002 && out.frontJackAside > 0.95) sawEndDrop = true;
      samples.push({
        lift: out.jackLift,
        w0: out.wheelOut[0],
        w2: out.wheelOut[2],
        g0: out.gunIn[0],
        fa: out.frontJackAngle,
        ra: out.rearJackAngle,
      });
    }
    check(sawRed && sawGreen && sawSwap && sawFullLift && sawEndDrop,
      `drive stop ${dur.toFixed(2)}s hits lift, swap, drop, red->green lamp`);
    // Verify no mid-move plateaus (consecutive zero-delta samples while strictly mid-stroke)
    for (const key of ['lift', 'w0', 'w2', 'g0', 'fa', 'ra']) {
      const hi = key === 'lift' ? CHOREO_DEFAULTS.driveJackLiftM - 0.002
        : (key === 'w0' || key === 'w2') ? CHOREO_DEFAULTS.wheelOutM - 0.002 : 0.995;
      const lo = (key === 'lift' || key === 'w0' || key === 'w2') ? 0.002 : 0.005;
      let plateaus = 0;
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1][key], b = samples[i][key];
        if (a > lo && a < hi && b > lo && b < hi && Math.abs(b - a) < 1e-6) plateaus++;
      }
      check(plateaus === 0, `drive stop ${dur.toFixed(2)}s ${key} has 0 mid-stroke plateaus (got ${plateaus})`);
    }
    // Verify buildDrivePitSnapshot forwards baseStopDuration faithfully
    const snap = buildDrivePitSnapshot({
      raceTime: 40,
      pit: { phase: 'stop', workElapsed: dur * 0.5, stopDuration: dur, baseStopDuration: dur, selected: 'M', fromCompound: 'S' },
    }, [{ id: 'player', isPlayer: true, teamId: 'ferrari', s: 100, d: 0, speed: 0, tyres: { compound: 'S', wear: [0.4] } }]);
    check(Math.abs(snap.cars[0].pit.dur - dur) < 1e-6, `buildDrivePitSnapshot forwards dur=${dur.toFixed(2)}s`);
  }
}

console.log(`pitstop-choreo: all ${passed} checks passed`);
