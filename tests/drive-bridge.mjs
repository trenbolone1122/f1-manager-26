// Tests for career <-> drive bridge, config mapping, result conversion, remainder sim, and strict manager integration.
// Run: node tests/drive-bridge.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as G from '../js/mgr/game.js';
import * as SIM from '../js/sim.js';
import { createWorld } from '../js/drive/world.js';
import { createRace } from '../js/race/model.js';
import { createTrialBestStore } from '../js/save-store.js';
import {
  canDriveSessionType,
  resolveDriverId,
  resolveGrid,
  resolvePlayerStrategy,
  computePlayerPerfScale,
  computeWearMul,
  qualiSpecs,
  buildQualiSegmentTargets,
  buildDriveConfig,
  buildRaceResult,
  buildQualiResult,
  buildPracticeResult,
  simulateRaceRemainder,
  simulateQualiRemainder,
  simulatePracticeRemainder,
  hydrateWatchedRace,
} from '../js/drive/bridge.js';

G.setStrict(true);
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const loadFixture = (name) => JSON.parse(readFileSync(join(ROOT, 'dev/fixtures', name), 'utf8'));

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('ok  ' + name);
}

ok('DEFAULT_SETTINGS offers Drive by default; an older career gets it once and can then switch it off for good', () => {
  const st = G.newGame({ manager: { name: 'Driver Test', cc: 'gb', background: 'engineer' }, teamId: 'mclaren', seed: 7 });
  assert.equal(st.settings.driveMode, true);
  assert.equal(st.settings.driveOffer, 2);
  const migrate = G.migrate || G.loadState || G.normalize || null;
  if (migrate) {
    const old = JSON.parse(JSON.stringify(st)); old.settings.driveMode = false; delete old.settings.driveOffer;
    const up = migrate(old) || old;
    assert.equal(up.settings.driveMode, true, 'older career is offered Drive once');
    up.settings.driveMode = false;
    const again = migrate(JSON.parse(JSON.stringify(up))) || up;
    assert.equal(again.settings.driveMode, false, 'a choice made after that sticks');
  }
});

ok('canDriveSessionType allows practice, race, sprint, quali, sprintQuali', () => {
  assert.equal(canDriveSessionType('practice'), true);
  assert.equal(canDriveSessionType('race'), true);
  assert.equal(canDriveSessionType('sprint'), true);
  assert.equal(canDriveSessionType('quali'), true);
  assert.equal(canDriveSessionType('sprintQuali'), true);
  assert.equal(canDriveSessionType('unknown'), false);
});

ok('buildDriveConfig maps 22-car weekend fixture, wear scaling (25/50/100%), grid, and performance', () => {
  const st = loadFixture('weekend.json');
  // Run practice + quali via fast sim so race has a real qualifying grid
  const wk = G.weekend(st);
  for (const s of wk.sessions) {
    if (s.id !== 'race' && s.status !== 'done') G.simSession(st, s.id, { engine: 'fast' });
  }
  st.settings.raceLength = 100;
  const cfg100 = G.sessionConfig(st, 'race');
  const d100 = buildDriveConfig(cfg100, { driverId: cfg100.playerDrivers[1] });
  assert.equal(d100.playerDriverId, cfg100.playerDrivers[1]);
  assert.equal(d100.roster.length, 22);
  assert.equal(d100.roster.filter(r => r.isPlayer).length, 1);
  assert.equal(d100.roster.filter(r => r.isTeammate).length, 1);
  assert.equal(d100.worldOpts.mode, 'race');
  assert.equal(d100.laps, cfg100.laps);

  // Verify grid preserves qualifying order
  const grid = resolveGrid(cfg100);
  assert.deepEqual(d100.roster.map(r => r.driverId), grid);

  // Verify race length wear scaling matches SIM.wearScaleFor at 25%, 50%, 100%
  st.settings.raceLength = 25;
  const cfg25 = G.sessionConfig(st, 'race');
  const d25 = buildDriveConfig(cfg25);
  st.settings.raceLength = 50;
  const cfg50 = G.sessionConfig(st, 'race');
  const d50 = buildDriveConfig(cfg50);
  assert.ok(d25.laps < d50.laps && d50.laps < d100.laps, `laps should scale: ${d25.laps} < ${d50.laps} < ${d100.laps}`);
  assert.ok(d25.wearMul > d50.wearMul && d50.wearMul > d100.wearMul, `wearMul should increase at shorter distance: ${d25.wearMul} > ${d50.wearMul} > ${d100.wearMul}`);

  // Verify strong car perf scale > weak car perf scale
  const fastest = cfg100.entries.slice().sort((a, b) => a.paceR - b.paceR)[0];
  const slowest = cfg100.entries.slice().sort((a, b) => b.paceR - a.paceR)[0];
  const pFast = computePlayerPerfScale(cfg100, fastest);
  const pSlow = computePlayerPerfScale(cfg100, slowest);
  assert.ok(pFast.power > pSlow.power && pFast.df > pSlow.df && pFast.mu > pSlow.mu, `expected stronger car perf: ${JSON.stringify(pFast)} vs ${JSON.stringify(pSlow)}`);
  assert.ok(computeWearMul(cfg25, fastest, cfg25.laps) > 1);
  assert.equal(resolveDriverId(cfg100, 'nonexistent'), cfg100.playerDrivers[0]);
});

ok('buildDriveConfig maps 24-car 12th custom team fixture cleanly', () => {
  const st = loadFixture('twelve-player-weekend-quali.json');
  const cfg = G.sessionConfig(st, 'quali');
  assert.equal(cfg.entries.length, 24);
  const d = buildDriveConfig(cfg);
  assert.equal(d.roster.length, 24);
  assert.equal(d.worldOpts.mode, 'quali');
  assert.equal(d.qualiSpecs.length, 3);
  assert.equal(d.qualiSpecs[0].out, 7);
  assert.equal(d.qualiSpecs[1].out, 7);
  assert.equal(d.qualiSpecs[2].cars, 10);
});

ok('resolvePlayerStrategy honours saved team plans and adapts to wet conditions', () => {
  const st = loadFixture('wet-weekend-race.json');
  const cfg = G.sessionConfig(st, 'race');
  const drv = cfg.playerDrivers[0];
  const customCfg = { ...cfg, plans: { [drv]: [{ compound: 'S', laps: 5 }, { compound: 'H', laps: Math.max(1, cfg.laps - 5) }] } };
  const savedStrat = resolvePlayerStrategy(customCfg, drv, 0);
  assert.deepEqual(savedStrat.seq, ['S', 'H']);
  assert.deepEqual(savedStrat.stops, [5]);
  assert.equal(savedStrat.source, 'saved');

  const wetStrat = resolvePlayerStrategy(cfg, drv, 0.45);
  assert.ok(wetStrat.seq[0] === 'I' || wetStrat.seq[0] === 'W');
  assert.equal(wetStrat.twoCompoundRequired, false);
});

ok('createWorld driven race in Node + buildRaceResult + strict game.applyResult & finishWeekend', () => {
  const st = loadFixture('weekend.json');
  st.settings.raceLength = 25;
  for (const s of G.weekend(st).sessions) {
    if (s.id !== 'race' && s.status !== 'done') G.simSession(st, s.id, { engine: 'fast' });
  }
  const cfg = G.sessionConfig(st, 'race');
  // Run a short 2-lap drive test on the fixture config
  const shortCfg = { ...cfg, laps: 2 };
  const d = buildDriveConfig(shortCfg, { driverId: shortCfg.playerDrivers[0] });
  const world = createWorld({ ...d.worldOpts, useRapier: false, standingStart: false });
  assert.equal(world.cars.length, 22);

  // Drive past start lights (~8.5s) plus ~6.5s of racing with autopilot to verify live physics, weather, and snapshot
  for (let i = 0; i < 900; i++) {
    const ctl = world.autoControls(0.97);
    world.step(1 / 60, ctl);
  }
  const snap = world.getCareerSnapshot();
  assert.equal(snap.cars.length, 22);
  assert.equal(world.phase, 'racing');
  assert.ok(snap.raceTime > 3.5, `expected raceTime > 3.5, got ${snap.raceTime}`);
  assert.ok(snap.cars.find(c => c.driverId === d.playerDriverId).dist > 50);

  // Hand back mid-session to pit wall via simulateRaceRemainder and verify strict manager acceptance
  const result = simulateRaceRemainder(snap, cfg);
  assert.equal(result.type, 'race');
  assert.equal(result.completed, true);
  assert.equal(result.classification.length, 22);
  assert.ok(result.fastestLap && result.fastestLap.time > 0);
  assert.ok(Array.isArray(result.events));
  assert.ok(Array.isArray(result.stops));

  // Verify unique positions 1..22
  const posSet = new Set(result.classification.map(r => r.pos));
  assert.equal(posSet.size, 22);
  for (let p = 1; p <= 22; p++) assert.ok(posSet.has(p), `missing pos ${p}`);

  const roundNum = st.weekend.round;
  const applied = G.applyResult(st, 'race', result);
  assert.ok(applied && applied.ok !== false, `applyResult failed: ${JSON.stringify(applied)}`);
  const fin = G.finishWeekend(st);
  assert.ok(fin && fin.ok, `finishWeekend failed: ${JSON.stringify(fin)}`);
  assert.equal(st.weekend, null);
  const rec = (st.results[st.season] || []).find(r => r.round === roundNum);
  assert.ok(rec && rec.sessions && rec.sessions.race && rec.sessions.race.classification.length === 22, 'recorded race result missing');
});

ok('two-compound rule enforces DSQ on dry race with 1 slick compound, passes on 2 slicks or sprint/wet', () => {
  const st = loadFixture('weekend.json');
  for (const s of G.weekend(st).sessions) {
    if (s.id !== 'race' && s.status !== 'done') G.simSession(st, s.id, { engine: 'fast' });
  }
  const cfg = G.sessionConfig(st, 'race');
  const info = SIM.circuitInfo(cfg.circuitId);
  const L = info.lengthM || 5300;
  const N = cfg.laps;
  const makeSnap = (playerUsed, declaredWet = false) => ({
    totalLaps: N,
    trackLength: L,
    raceTime: N * info.lap,
    declaredWet,
    usedRain: declaredWet,
    everDry: !declaredWet,
    weatherSummary: declaredWet ? 'Rain' : 'Dry',
    playerDriverId: cfg.playerDrivers[0],
    events: [],
    stops: [],
    cars: cfg.entries.map((e, i) => ({
      driverId: e.driverId,
      teamId: e.teamId,
      grid: i + 1,
      lapsDone: N,
      dist: N * L,
      finishT: N * info.lap + i * 1.4,
      bestLap: info.lap + i * 0.05,
      stops: i === 0 ? Math.max(0, playerUsed.length - 1) : 1,
      used: e.driverId === cfg.playerDrivers[0] ? playerUsed : ['M', 'H'],
      compound: e.driverId === cfg.playerDrivers[0] ? playerUsed[playerUsed.length - 1] : 'H',
      out: false,
      penalty: 0,
    })),
  });

  const dsqRes = buildRaceResult(makeSnap(['S'], false), cfg, { completed: true });
  const pDsq = dsqRes.classification.find(r => r.driverId === cfg.playerDrivers[0]);
  assert.equal(pDsq.status, 'DSQ');
  assert.equal(pDsq.points, 0);

  const okRes = buildRaceResult(makeSnap(['S', 'M'], false), cfg, { completed: true });
  const pOk = okRes.classification.find(r => r.driverId === cfg.playerDrivers[0]);
  assert.equal(pOk.status, 'FIN');
  assert.ok(pOk.points >= 1);

  const wetRes = buildRaceResult(makeSnap(['I'], true), cfg, { completed: true });
  const pWet = wetRes.classification.find(r => r.driverId === cfg.playerDrivers[0]);
  assert.equal(pWet.status, 'FIN');

  const sprintCfg = { ...cfg, type: 'sprint', laps: 18 };
  const sprintRes = buildRaceResult(makeSnap(['S'], false), sprintCfg, { completed: true });
  const pSpr = sprintRes.classification.find(r => r.driverId === cfg.playerDrivers[0]);
  assert.equal(pSpr.status, 'FIN');
});

ok('player crash retirement records Accident DNF and triggers crash repair billing in manager', () => {
  const st = loadFixture('weekend.json');
  st.settings.raceLength = 25;
  for (const s of G.weekend(st).sessions) {
    if (s.id !== 'race' && s.status !== 'done') G.simSession(st, s.id, { engine: 'fast' });
  }
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg);
  const world = createWorld({ ...d.worldOpts, useRapier: false, standingStart: false });
  for (let i = 0; i < 60; i++) world.step(1 / 60, world.autoControls(0.95));
  world.retirePlayer('Accident');
  const snap = world.getCareerSnapshot();
  const res = simulateRaceRemainder(snap, cfg, { playerRetired: { driverId: d.playerDriverId, reason: 'Accident' } });
  const pr = res.classification.find(r => r.driverId === d.playerDriverId);
  assert.equal(pr.status, 'DNF');
  assert.equal(pr.reason, 'Accident');
  assert.equal(pr.points, 0);

  const teamFin = st.teams[st.teamId].finance;
  const ledgerBefore = (teamFin && teamFin.ledger ? teamFin.ledger.length : 0);
  const applied = G.applyResult(st, 'race', res);
  assert.ok(applied && applied.ok !== false);
  const fin = G.finishWeekend(st);
  assert.ok(fin && fin.ok);
  const crashEntry = (st.teams[st.teamId].finance.ledger || []).slice(ledgerBefore).find(x => /crash damage/i.test(x.label || ''));
  assert.ok(crashEntry, 'expected crash repair billing entry in team finance ledger');
});

ok('leaving early returns completed=false cleanly for race and quali', () => {
  const st = loadFixture('weekend-quali.json');
  const qCfg = G.sessionConfig(st, 'quali');
  const qLeft = buildQualiResult({ segments: [], playerDriverId: qCfg.playerDrivers[0] }, qCfg, { completed: false });
  assert.equal(qLeft.completed, false);

  const stR = loadFixture('weekend.json');
  for (const s of G.weekend(stR).sessions) {
    if (s.id !== 'race' && s.status !== 'done') G.simSession(stR, s.id, { engine: 'fast' });
  }
  const rCfg = G.sessionConfig(stR, 'race');
  const d = buildDriveConfig(rCfg);
  const world = createWorld({ ...d.worldOpts, useRapier: false, standingStart: false });
  const rLeft = buildRaceResult(world.getCareerSnapshot(), rCfg, { completed: false });
  assert.equal(rLeft.completed, false);
});

ok('driven qualifying (Q1/Q2/Q3) sets the race grid strictly and handles Q1 knockout + mid-session hand-back', () => {
  const st = loadFixture('weekend-quali.json');
  const cfg = G.sessionConfig(st, 'quali');
  const pId = cfg.playerDrivers[0];
  const info = SIM.circuitInfo(cfg.circuitId);

  // Full 3-segment run with player setting pole-level lap in Q1, Q2, Q3
  let activeEntries = cfg.entries.slice();
  const segments = [];
  for (let i = 0; i < 3; i++) {
    const seg = buildQualiSegmentTargets({
      config: cfg,
      activeEntries,
      segIndex: i,
      totalCars: cfg.entries.length,
      weatherLine: 0,
      fixed: { [pId]: info.lap * (0.985 - i * 0.002) },
      difficulty: 50,
    });
    segments.push({ name: seg.name, key: seg.key, times: seg.times, eliminated: seg.eliminated });
    const elim = new Set(seg.eliminated);
    activeEntries = activeEntries.filter(e => !elim.has(e.driverId));
  }
  const qRes = buildQualiResult({
    segments,
    playerDriverId: pId,
    playerLaps: { [pId]: 5 },
    playerTyres: { [pId]: ['S'] },
    usedRain: false,
    usedSlick: true,
    events: [],
  }, cfg, { completed: true });
  assert.equal(qRes.type, 'quali');
  assert.equal(qRes.completed, true);
  assert.equal(qRes.classification.length, 22);
  assert.equal(qRes.classification[0].driverId, pId);
  assert.equal(qRes.classification[0].pos, 1);

  const applied = G.applyResult(st, 'quali', qRes);
  assert.ok(applied && applied.ok !== false);
  const raceCfg = G.sessionConfig(st, 'race');
  assert.equal(raceCfg.grid[0], pId, 'pole sitter must start P1 on race grid');

  // Test Q1 knockout -> simulateQualiRemainder finishes Q2/Q3 for advancing drivers
  const st2 = loadFixture('weekend-quali.json');
  const cfg2 = G.sessionConfig(st2, 'quali');
  const q1 = buildQualiSegmentTargets({
    config: cfg2,
    activeEntries: cfg2.entries,
    segIndex: 0,
    totalCars: cfg2.entries.length,
    weatherLine: 0,
    fixed: { [pId]: info.lap * 1.25 }, // slow lap -> knocked out in Q1
    difficulty: 50,
  });
  assert.ok(q1.eliminated.includes(pId), 'slow player lap should be eliminated in Q1');
  const koRes = simulateQualiRemainder({
    segments: [{ name: q1.name, key: q1.key, times: q1.times, eliminated: q1.eliminated }],
    playerDriverId: pId,
    playerLaps: { [pId]: 2 },
    playerTyres: { [pId]: ['S'] },
  }, cfg2, { weatherLine: 0, difficulty: 50 });
  assert.equal(koRes.classification.length, 22);
  assert.equal(koRes.segments.length, 3);
  const koRow = koRes.classification.find(r => r.driverId === pId);
  assert.ok(koRow.pos >= 17, `knocked out in Q1 should be P17-P22, got P${koRow.pos}`);
  assert.ok(G.applyResult(st2, 'quali', koRes).ok !== false);

  // Test sprintQuali on 24-car custom team grid
  const st12 = loadFixture('twelve-player-weekend-quali.json');
  const cfg12 = { ...G.sessionConfig(st12, 'quali'), type: 'sprintQuali' };
  const sqRes = simulateQualiRemainder({
    segments: [],
    currentPlayerBest: info.lap * 0.99,
    playerDriverId: cfg12.playerDrivers[0],
  }, cfg12, { weatherLine: 0, difficulty: 50 });
  assert.equal(sqRes.type, 'sprintQuali');
  assert.equal(sqRes.classification.length, 24);
  assert.deepEqual(qualiSpecs(24, true).map(s => s.name), ['SQ1', 'SQ2', 'SQ3']);
});

ok('mixed and wet weather fixtures build and complete cleanly via bridge', () => {
  for (const fx of ['mixed-weekend-race.json', 'wet-weekend-race.json']) {
    const st = loadFixture(fx);
    const cfg = G.sessionConfig(st, 'race');
    const d = buildDriveConfig(cfg);
    const world = createWorld({ ...d.worldOpts, useRapier: false, standingStart: false });
    for (let i = 0; i < 90; i++) world.step(1 / 60, world.autoControls(0.95));
    const res = simulateRaceRemainder(world.getCareerSnapshot(), cfg);
    assert.equal(res.classification.length, cfg.entries.length);
    assert.ok(G.applyResult(st, 'race', res).ok !== false);
  }
});

// ---- M3 mechanics: provable behavioral assertions for every pit-wall control ----
function stepToGreen(w) {
  let guard = 0;
  while (w.phase !== 'racing' && guard++ < 60 * 15) w.step(1 / 60, { steer: 0, throttle: 0.4, brake: 0 });
  assert.equal(w.phase, 'racing', 'world must reach green-flag racing');
}

ok('team-mate pace (attack vs conserve) measurably alters distance covered and tyre wear', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const mateId = cfg.playerDrivers.find((id) => id !== d.playerDriverId);
  assert.ok(mateId);

  const runWithPace = (mode) => {
    const w = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
    stepToGreen(w);
    w.command({ type: 'auto', driverId: mateId, on: false });
    assert.equal(w.command({ type: 'pace', driverId: mateId, mode }).ok, true);
    // Put team-mate in clean air ahead of pack so traffic does not mask pure pace mode delta
    const raw = w.cars.find((c) => c.id === mateId);
    raw.s = 450; raw.dist = 450; raw.v = 62; raw.d = 0;
    for (let i = 0; i < 60 * 35; i++) w.step(1 / 60, w.autoControls(0.95));
    const snap = w.snapshot();
    const mc = snap.cars.find((c) => c.driverId === mateId);
    return { dist: raw.dist, wear: mc.tyre.wear, pace: mc.pace };
  };

  const atk = runWithPace('attack');
  const con = runWithPace('conserve');
  assert.equal(atk.pace, 'attack');
  assert.equal(con.pace, 'conserve');
  assert.ok(atk.dist > con.dist + 6, `attack (${atk.dist.toFixed(1)}m) must outpace conserve (${con.dist.toFixed(1)}m)`);
  assert.ok(atk.wear > con.wear * 1.4, `attack wear (${atk.wear.toFixed(4)}) must be much higher than conserve wear (${con.wear.toFixed(4)})`);
});

ok('energy modes (overtake vs harvest) measurably change deploy speed and ERS battery on BOTH player and team-mate', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const playerId = d.playerDriverId;
  const mateId = cfg.playerDrivers.find((id) => id !== playerId);

  const runEnergy = (mode) => {
    const w = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
    stepToGreen(w);
    w.command({ type: 'auto', driverId: mateId, on: false });
    assert.equal(w.command({ type: 'energy', driverId: playerId, mode }).ok, true);
    assert.equal(w.command({ type: 'energy', driverId: mateId, mode }).ok, true);
    // Place both cars in clean air on the main straight (place(s, d, v, yaw))
    w.body.place(40, 0, 55, 0);
    w.body.dist = 40;
    const mate = w.cars.find((c) => c.id === mateId);
    mate.s = 450; mate.dist = 450; mate.v = 58; mate.d = 0;
    mate.battery = 0.55;
    let playerErs = 0, playerDist = 0;
    for (let i = 0; i < 60 * 18; i++) {
      const ctl = w.autoControls(0.98);
      ctl.overtake = false; // test pure pit-wall energy mode without manual boost button
      w.step(1 / 60, ctl);
      if (i === 60 * 6) { playerErs = w.body.ers; playerDist = w.body.dist; }
    }
    return {
      playerErs,
      playerDist,
      mateBatt: mate.battery,
      mateDist: mate.dist,
    };
  };

  const ov = runEnergy('overtake');
  const hv = runEnergy('harvest');
  assert.ok(hv.playerErs > ov.playerErs + 0.05, `player harvest ERS (${hv.playerErs.toFixed(3)}) must exceed overtake (${ov.playerErs.toFixed(3)})`);
  assert.ok(ov.playerDist > hv.playerDist + 5, `player overtake dist (${ov.playerDist.toFixed(1)}m) must exceed harvest (${hv.playerDist.toFixed(1)}m)`);
  assert.ok(hv.mateBatt > ov.mateBatt + 0.05, `team-mate harvest battery (${hv.mateBatt.toFixed(3)}) must exceed overtake (${ov.mateBatt.toFixed(3)})`);
  assert.ok(ov.mateDist > hv.mateDist + 3, `team-mate overtake dist (${ov.mateDist.toFixed(1)}m) must exceed harvest (${hv.mateDist.toFixed(1)}m)`);
});

ok('team-mate box now actually pits within the lap onto chosen compound, and cancelBox aborts', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const mateId = cfg.playerDrivers.find((id) => id !== d.playerDriverId);
  const w = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(w);
  w.command({ type: 'auto', driverId: mateId, on: false });
  const mate = w.cars.find((c) => c.id === mateId);
  const targetComp = mate.compound === 'H' ? 'M' : 'H';

  // Verify box -> cancelBox aborts cleanly
  assert.equal(w.command({ type: 'box', driverId: mateId, compound: targetComp, when: 'now' }).ok, true);
  assert.equal(mate.wantPit, targetComp);
  assert.equal(w.command({ type: 'cancelBox', driverId: mateId }).ok, true);
  assert.equal(mate.wantPit, null);
  assert.equal(mate.box, null);

  // Now call Box this lap and position team-mate 180 m before pit entry so he enters and completes stop
  const pitEntryS = w.track.path.pit ? w.track.path.pit.entryS : 0;
  mate.s = w.track.path.wrap(pitEntryS - 180);
  mate.v = 55;
  assert.equal(w.command({ type: 'box', driverId: mateId, compound: targetComp, when: 'now' }).ok, true);
  let sawInPit = false;
  for (let i = 0; i < 60 * 50; i++) {
    w.step(1 / 60, w.autoControls(0.95));
    if (mate.inPit) sawInPit = true;
    if (sawInPit && !mate.inPit && mate.stops >= 1) break;
  }
  assert.ok(sawInPit, 'team-mate must physically enter the pit lane');
  assert.equal(mate.stops, 1, 'team-mate must complete 1 pit stop');
  assert.equal(mate.compound, targetComp, `team-mate must exit on requested compound ${targetComp}`);
  assert.ok(w.career.stops.some((s) => s.driverId === mateId && s.to === targetComp), 'stop must be logged in career stops');
});

ok('team orders (hold prevents pass attempt; swap yields to let player through)', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const mateId = cfg.playerDrivers.find((id) => id !== d.playerDriverId);

  // 1) Hold: place faster team-mate 12 m behind player on the main straight; under Hold he must NOT pass
  const wHold = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(wHold);
  const mateH = wHold.cars.find((c) => c.id === mateId);
  wHold.command({ type: 'auto', driverId: mateId, on: false });
  wHold.command({ type: 'pace', driverId: mateId, mode: 'attack' });
  assert.equal(wHold.command({ type: 'order', kind: 'hold' }).ok, true);
  assert.equal(wHold.snapshot().order, 'hold');
  wHold.body.place(80, 0, 52, 0);
  wHold.body.dist = 80;
  mateH.s = 68; mateH.d = 0; mateH.v = 58; mateH.dist = 68;
  for (let i = 0; i < 60 * 6; i++) wHold.step(1 / 60, wHold.autoControls(0.84));
  assert.ok(mateH.dist <= wHold.body.dist + 2, `under Hold team-mate (${mateH.dist.toFixed(1)}) must not pass player (${wHold.body.dist.toFixed(1)})`);

  // 2) Swap: place team-mate 16 m ahead of player on the main straight; under Swap team-mate yields speed and moves aside so player passes
  const wSwap = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(wSwap);
  const mateS = wSwap.cars.find((c) => c.id === mateId);
  wSwap.command({ type: 'auto', driverId: mateId, on: false });
  assert.equal(wSwap.command({ type: 'order', kind: 'swap' }).ok, true);
  assert.equal(wSwap.snapshot().order, 'swap');
  wSwap.body.place(40, -1.5, 62, 0);
  wSwap.body.dist = 40;
  mateS.s = 56; mateS.d = 2.0; mateS.v = 60; mateS.dist = 56;
  for (let i = 0; i < 60 * 6; i++) wSwap.step(1 / 60, { steer: 0, throttle: 1, brake: 0 });
  assert.ok(wSwap.body.dist > mateS.dist + 5, `under Swap player (${wSwap.body.dist.toFixed(1)}) must overtake yielding team-mate (${mateS.dist.toFixed(1)})`);
});

ok('instructions (defend, noFight, kerbs, liftCoast), plan edit, and SC/VSC flags work end-to-end', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const mateId = cfg.playerDrivers.find((id) => id !== d.playerDriverId);
  const w = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(w);
  const mate = w.cars.find((c) => c.id === mateId);

  for (const kind of ['defend', 'noFight', 'kerbs', 'liftCoast']) {
    assert.equal(w.command({ type: 'instruction', driverId: mateId, kind, on: true }).ok, true);
    assert.equal(mate.instr[kind], true);
  }
  const newStints = [{ compound: 'M', laps: Math.max(2, Math.floor(d.worldOpts.laps / 2)) }, { compound: 'H', laps: Math.max(2, d.worldOpts.laps - Math.floor(d.worldOpts.laps / 2)) }];
  assert.equal(w.command({ type: 'plan', driverId: mateId, stints: newStints }).ok, true);
  assert.deepEqual(mate.planStints.map((s) => s.compound), ['M', 'H']);

  // Trigger Safety Car: world.sc.out must become true, scDelta must expose numeric delta + warn, and cap speeds
  w.triggerFlag('sc', 'Incident on track');
  assert.equal(w.scDelta.active, true);
  assert.equal(w.scDelta.flag, 'sc');
  assert.equal(typeof w.scDelta.delta, 'number');
  assert.equal(w.scDelta.warn, false);
  for (let i = 0; i < 60 * 2; i++) w.step(1 / 60, w.autoControls(0.95));
  const scSnap = w.snapshot();
  assert.equal(scSnap.flag, 'sc');
  assert.ok(w.sc && w.sc.out === true, 'Safety Car must deploy on track');
  assert.ok(scSnap.sc && scSnap.sc.out === true, 'snapshot must carry active Safety Car state');
  assert.ok(Number.isFinite(w.scDelta.delta), 'scDelta.delta must remain finite while SC is active');
  w.triggerFlag('vsc', 'Debris cleared');
  assert.equal(w.scDelta.flag, 'vsc');
  assert.equal(w.scDelta.delta, 0.6);
  w.triggerFlag('green');
  assert.equal(w.snapshot().flag, 'green');
  assert.equal(w.scDelta.active, false);
  assert.equal(w.scDelta.delta, 0);
});

ok('zero-allocation snapshot() reuses object references and hydrateWatchedRace continues live race to finish', () => {
  const st = loadFixture('mixed-weekend-race.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const mateId = cfg.playerDrivers.find((id) => id !== d.playerDriverId);
  const w = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(w);
  w.command({ type: 'order', kind: 'hold' });
  w.command({ type: 'pace', driverId: mateId, mode: 'push' });
  for (let i = 0; i < 60 * 18; i++) w.step(1 / 60, w.autoControls(0.95));

  // Verify zero-allocation snapshot reuse
  const s1 = w.snapshot();
  const s1Cars = s1.cars;
  const s1First = s1.cars[0];
  w.step(1 / 60, w.autoControls(0.95));
  const s2 = w.snapshot();
  assert.equal(s1, s2, 'snapshot() must reuse root snapshot object');
  assert.equal(s1Cars, s2.cars, 'snapshot() must reuse cars array');
  assert.ok(s2.cars.includes(s1First), 'snapshot() must reuse per-car snapshot objects');

  // Hydrate live watched race model and run it to chequered flag
  const race = createRace({ ...cfg, live: true });
  hydrateWatchedRace(race, w, cfg);
  assert.equal(race.R.order, 'hold', 'hydrated race preserves teamOrder');
  const hydratedMate = race.R.cars.find((c) => c.driverId === mateId);
  assert.equal(hydratedMate.pace, 'push', 'hydrated race preserves team-mate pace command');
  assert.ok(race.R.t > 10, 'hydrated race preserves elapsed time');

  let guard = 0;
  while (!race.done && guard < 20000) {
    race.step(0.5);
    guard++;
  }
  assert.ok(race.done, 'hydrated watched race must reach chequered flag');
  const res = race.result();
  assert.equal(res.completed, true);
  assert.equal(res.classification.length, cfg.entries.length);
  const apply = G.applyResult(st, 'race', res);
  assert.ok(apply.ok !== false, 'strict game.applyResult must accept handed-back watched result');
});

ok('driven practice runs garage -> pit exit -> clean laps -> prep accrual -> box to garage -> result apply (normal & sprint)', () => {
  // Normal weekend practice
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'practice');
  assert.equal(cfg.type, 'practice');
  const d = buildDriveConfig(cfg);
  assert.equal(d.worldOpts.mode, 'practice');
  assert.equal(d.playerMechRisk, 0, 'no mechanical retirement risk in practice');
  assert.equal(d.playerDnfLap, null, 'no seeded DNF lap in practice');

  const w = createWorld({ ...d.worldOpts, useRapier: false });
  const pId = d.playerDriverId;
  const pq0 = w.practice.cars.get(pId);
  assert.equal(pq0.state, 'garage', 'practice must start player parked in garage');
  const prepStart = { ...pq0.prep };

  // Set fuel & send player out on Soft tyres with setup programme
  assert.equal(w.command({ type: 'setFuel', driverId: pId, fuelLaps: 6 }).ok, true);
  assert.equal(w.command({ type: 'sendOut', driverId: pId, compound: 'S', programme: 'setup', fuelLaps: 6 }).ok, true);
  assert.equal(w.body.tyres.compound, 'S');
  assert.ok(w.practiceExitActive, 'player must exit down pit lane smoothly');

  // Step through pit exit until on track
  // Silverstone's pit lane is 30 s at the limit; the car now drives out of its box on a curve instead of sliding across (0.2 s more)
  let guard = 0;
  while (w.practiceExitActive && guard++ < 60 * 40) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  assert.equal(w.practiceExitActive, false, 'player must clear pit exit');
  assert.equal(w.practice.cars.get(pId).state, 'out', 'out lap starts after pit exit');

  // Drive autopilot until 2 clean flying laps complete and verify prep strictly increases with each clean lap
  let prepAfter1 = null;
  guard = 0;
  while (w.practice.cars.get(pId).cleanLaps < 2 && guard++ < 60 * 380) {
    w.step(1 / 60, w.autoControls(0.95));
    if (!prepAfter1 && w.practice.cars.get(pId).cleanLaps === 1) {
      prepAfter1 = { ...w.practice.cars.get(pId).prep };
    }
  }
  const pq = w.practice.cars.get(pId);
  assert.ok(pq.cleanLaps >= 2, `expected >= 2 clean practice laps, got ${pq.cleanLaps}`);
  assert.ok(pq.best != null && pq.best > 40, `expected valid practice lap time, got ${pq.best}`);
  assert.ok(prepAfter1 && prepAfter1.setup > prepStart.setup, '1 clean lap must earn setup prep');
  assert.ok(pq.prep.setup > prepAfter1.setup, '2 clean laps must earn more setup prep than 1 clean lap');
  assert.ok(pq.prep.knowledge > prepStart.knowledge, 'clean laps must earn track knowledge');

  // Verify rivals ran on track too and set times
  const rivalBestCount = Array.from(w.practice.cars.values()).filter((c) => c.driverId !== pId && c.best != null).length;
  assert.ok(rivalBestCount >= 10, `expected rivals setting practice times, got ${rivalBestCount}`);

  // Request box to return to garage
  assert.equal(w.command({ type: 'box', driverId: pId, when: 'now' }).ok, true);
  assert.equal(w.practice.cars.get(pId).state, 'in');

  // Finish session and apply to career state
  const res = simulatePracticeRemainder(w.getPracticeBridgeState(), cfg, { weatherLine: w.weather.wet, difficulty: d.difficulty });
  assert.equal(res.type, 'practice');
  assert.equal(res.completed, true);
  assert.equal(res.classification.length, cfg.entries.length);
  assert.ok(res.prep && res.prep[pId] && res.prep[pId].setup >= Math.round(pq.prep.setup * 1000) / 1000 - 1e-6, 'result.prep must carry driven player findings');
  const apply = G.applyResult(st, 'practice', res);
  assert.ok(apply.ok !== false, 'strict game.applyResult must accept driven practice result');
  assert.ok(st.weekend.prep[pId].setup >= Math.round(pq.prep.setup * 1000) / 1000 - 1e-6, 'weekend.prep must store earned practice setup');

  // Sprint weekend single practice session
  const stSp = G.newGame({ manager: { name: 'Sprint Test', cc: 'gb', background: 'engineer' }, teamId: 'mclaren', seed: 11 });
  const spIdx = stSp.calendar.findIndex((r) => r.sprint);
  assert.ok(spIdx >= 0, 'calendar must have a sprint round');
  stSp.phase = 'season';
  stSp.round = spIdx;
  stSp.date = stSp.calendar[spIdx].date;
  stSp.weekend = null;
  for (const m of stSp.inbox || []) { m.read = true; m.decision = false; }
  G.advance(stSp);
  const spWk = G.weekend(stSp);
  assert.ok(spWk && spWk.entry.sprint, 'sprint weekend must be open');
  assert.equal(spWk.sessions[0].type, 'practice');
  const spCfg = G.sessionConfig(stSp, spWk.sessions[0].id);
  const spD = buildDriveConfig(spCfg);
  const spW = createWorld({ ...spD.worldOpts, useRapier: false });
  assert.equal(spW.command({ type: 'sendOut', driverId: spD.playerDriverId, compound: 'M', programme: 'tyreData', fuelLaps: 10 }).ok, true);
  let sg = 0;
  while (spW.practiceExitActive && sg++ < 60 * 30) spW.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  sg = 0;
  while (spW.practice.cars.get(spD.playerDriverId).cleanLaps < 1 && sg++ < 60 * 240) spW.step(1 / 60, spW.autoControls(0.95));
  assert.ok(spW.practice.cars.get(spD.playerDriverId).cleanLaps >= 1);
  const spRes = simulatePracticeRemainder(spW.getPracticeBridgeState(), spCfg);
  assert.ok(G.applyResult(stSp, spWk.sessions[0].id, spRes).ok !== false, 'sprint weekend practice result must apply cleanly');
  assert.ok(stSp.weekend.prep[spD.playerDriverId].tyreData > 0.2, 'sprint practice tyreData must be applied');
});

ok('driven practice hand-back hydrates watched practice cleanly to chequered flag', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'practice');
  const d = buildDriveConfig(cfg);
  const w = createWorld({ ...d.worldOpts, useRapier: false });
  const pId = d.playerDriverId;
  w.command({ type: 'sendOut', driverId: pId, compound: 'S', programme: 'setup', fuelLaps: 6 });
  let g = 0;
  while (w.practiceExitActive && g++ < 60 * 30) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  g = 0;
  while (w.practice.cars.get(pId).cleanLaps < 1 && g++ < 60 * 240) w.step(1 / 60, w.autoControls(0.95));
  const drivenPrepSetup = w.practice.cars.get(pId).prep.setup;

  const race = createRace({ ...cfg, live: true });
  hydrateWatchedRace(race, w, cfg);
  assert.ok(race.R.session.clock < race.R.session.length, 'hydrated practice clock must advance');
  const hc = race.R.cars.find((c) => c.driverId === pId);
  assert.ok(hc.q.prep.setup >= drivenPrepSetup - 1e-6, 'hydrated practice preserves driven prep');

  let guard = 0;
  while (!race.done && guard < 25000) {
    race.step(0.5);
    guard++;
  }
  assert.ok(race.done, 'handed-back watched practice must complete cleanly');
  const res = race.result();
  assert.equal(res.completed, true);
  assert.ok(res.prep && res.prep[pId].setup >= Math.round(drivenPrepSetup * 1000) / 1000 - 1e-6);
  assert.ok(G.applyResult(st, 'practice', res).ok !== false);
});

ok('seeded mechanical failure coasts down and retires in race mode only', () => {
  const st = loadFixture('weekend.json');
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const w = createWorld({
    ...d.worldOpts,
    useRapier: false,
    waitForStart: false,
    playerDnfLap: 1,
    playerDnfReason: 'Power unit',
  });
  stepToGreen(w);
  const L = w.track.path.length;
  // Place player approaching mid-lap 1 trigger window (0.35..0.72) at racing speed
  w.body.place(L * 0.42, 0, 62, 0);
  w.body.dist = L * 0.42;
  // Step 0.5 s: car should lose drive & emit radio warning, NOT immediately be out
  for (let i = 0; i < 30; i++) w.step(1 / 60, { steer: 0, throttle: 1, brake: 0 });
  const midSpeed = w.body.speed;
  assert.equal(w.body.out, false, 'mechanical failure should coast down before retiring');
  assert.ok(midSpeed < 61, `car should lose power and coast down (speed=${midSpeed.toFixed(1)})`);
  const hasRadio = w.career.radio.some((r) => /mechanical failure/i.test(r.text));
  assert.ok(hasRadio, 'mechanical failure radio message must appear during coast-down');
  // Step 4.5 s more: car must retire with exact reason
  for (let i = 0; i < 60 * 5; i++) w.step(1 / 60, { steer: 0, throttle: 1, brake: 0 });
  assert.equal(w.body.out, true, 'car must retire after coast-down');
  assert.equal(w.body.reason, 'Power unit', 'retirement reason must match seeded reason');
});

ok('time trial best-lap store persists PB and seeds ghost on reload', () => {
  const mem = new Map();
  const area = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
  };
  const store = createTrialBestStore({ area });
  assert.equal(store.get('monza'), null);
  store.setLaunchCar({ teamId: 'mclaren', name: 'McLaren', short: 'McLaren', colors: ['#FF8000', '#111111', '#FFFFFF'] });
  assert.equal(store.getLaunchCar('mclaren').teamId, 'mclaren');
  assert.equal(store.getLaunchCar('ferrari'), null);

  // Create a trial world with teamId='mclaren' and drive one clean lap via autopilot
  const w1 = createWorld({
    circuitId: 'monza',
    mode: 'trial',
    teamId: 'mclaren',
    compound: 'S',
    weather: 'dry',
    useRapier: false,
    waitForStart: false,
  });
  assert.equal(w1.body.teamId, 'mclaren', 'trial world uses requested team car');
  assert.equal(w1.cars.length, 1, 'trial world runs solo car');
  let lapEvt = null;
  for (let i = 0; i < 60 * 160 && !lapEvt; i++) {
    w1.step(1 / 60, w1.autoControls(0.95));
    const evs = w1.drain();
    for (const e of evs) {
      if (e.type === 'lap' && e.valid) { lapEvt = e; break; }
    }
  }
  assert.ok(lapEvt && lapEvt.time > 50, `autopilot completes clean Monza lap (time=${lapEvt && lapEvt.time})`);
  const savedTrace = w1.exportBestTrace();
  const savedTraceD = w1.exportBestTraceD();
  assert.ok(Array.isArray(savedTrace) && savedTrace.length >= 20, 'exports best time trace');
  assert.ok(Array.isArray(savedTraceD) && savedTraceD.length >= 20, 'exports best lateral trace');

  const r1 = store.record('monza', { time: lapEvt.time, teamId: 'mclaren', compound: 'S', weather: 'dry', trace: savedTrace, traceD: savedTraceD });
  assert.equal(r1.improved, true);
  // Slower lap does not overwrite PB
  const r2 = store.record('monza', { time: lapEvt.time + 1.5, teamId: 'ferrari', compound: 'M', weather: 'dry' });
  assert.equal(r2.improved, false);
  assert.equal(store.get('monza').teamId, 'mclaren');

  // Reload store from same storage area and seed a fresh trial world with saved PB
  const store2 = createTrialBestStore({ area });
  const loaded = store2.get('monza');
  assert.ok(loaded && Math.abs(loaded.time - lapEvt.time) < 1e-3, 'PB persists across reload');
  const w2 = createWorld({
    circuitId: 'monza',
    mode: 'trial',
    teamId: 'ferrari',
    compound: 'S',
    weather: 'dry',
    savedBest: loaded,
    useRapier: false,
    waitForStart: false,
  });
  assert.ok(Math.abs(w2.timing.best - loaded.time) < 1e-3, 'reloaded trial world seeds timing.best');
  // Step 10 seconds so rolling start crosses S/F into lap 1: ghost must be active and advancing
  for (let i = 0; i < 60 * 10; i++) w2.step(1 / 60, w2.autoControls(0.95));
  assert.equal(w2.ghost.active, true, 'ghost car activates when saved best trace exists');
  assert.ok(w2.ghost.s > 10, `ghost advances along track (s=${w2.ghost.s.toFixed(1)})`);
  store2.clear('monza');
  assert.equal(store2.get('monza'), null);
});

ok('autopilot pit entry brakes cleanly below pit limit (0 speeding penalty); manual pit-lane overspeed still penalises', () => {
  const st = loadFixture('mixed-weekend-race.json');
  st.weekend.weather = { type: 'dry', rain: 0, start: 0, peak: 0, points: [[0, 0], [1, 0]], summary: 'Dry' };
  const cfg = G.sessionConfig(st, 'race');
  const d = buildDriveConfig(cfg, { autoStart: true });
  const w = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(w);
  assert.equal(w.command({ type: 'box', driverId: w.body.id, compound: 'S' }).ok, true);
  let enterKmh = null;
  let penaltyServed = false;
  for (let i = 0; i < 60 * 160; i++) {
    w.step(1 / 60, w.autoControls(0.95));
    for (const ev of w.drain()) {
      if (ev.type === 'pit' && ev.state === 'enter') enterKmh = w.body.speed * 3.6;
      if (ev.type === 'pit' && ev.state === 'penaltyServed') penaltyServed = true;
    }
    if (w.body.stops > 0) break;
  }
  assert.ok(w.body.stops >= 1, 'autopilot completed the requested pit stop');
  assert.ok(enterKmh != null && enterKmh <= w.pit.limit * 3.6 + 1, `autopilot slowed before pit entry (enterKmh=${enterKmh && enterKmh.toFixed(1)}, limit=${(w.pit.limit * 3.6).toFixed(0)})`);
  assert.equal(penaltyServed, false, 'autopilot incurred no penalty hold in the pit box');
  const speedPens = w.snapshot().events.filter((e) => e.type === 'penalty' && /Speeding in the pit lane/i.test(e.text));
  assert.equal(speedPens.length, 0, 'zero speeding penalties under autopilot pit entry');

  // Manual overspeed past limitStartS without box assist still awards a 5 s speeding penalty
  const w2 = createWorld({ ...d.worldOpts, useRapier: false, waitForStart: false });
  stepToGreen(w2);
  const P = w2.path.pit;
  const sPit = w2.path.wrap(P.limitStartS + 8);
  const laneD = P.laneD(sPit);
  w2.body.place(sPit, laneD, w2.pit.limit + 14, 0);
  w2.step(1 / 60, { steer: 0, throttle: 0.5, brake: 0 });
  assert.equal(w2.body.penalty, 5, 'manual pit-lane overspeed past limitStartS still triggers +5 s penalty');
});

console.log(`\nALL ${passed} drive-bridge tests passed.`);
