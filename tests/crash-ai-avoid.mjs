// Step 5 verification: drive-only early rival reaction to wrecks and large track debris in js/ai.js.
import assert from 'node:assert/strict';
import { createWorld, initRapier } from '../js/drive/world.js';
import * as AI from '../js/ai.js';
import { getTrack } from '../js/race/tracks.js';
import { createRace } from '../js/race/model.js';
import { config as raceConfig } from './fm_race_engineer-helpers.mjs';

await initRapier();

function pass(msg) { console.log(`  PASS  ${msg}`); }

function placeRival(w, rival, s, d, v = 0) {
  const sw = w.path.wrap(s);
  const p = w.path.at(sw);
  rival.s = sw;
  rival.d = d;
  rival.x = p.x + p.nx * d;
  rival.y = p.y;
  rival.z = p.z + p.nz * d;
  rival.h = p.h;
  rival.yaw = p.h;
  rival.v = v;
  rival.speed = v;
  rival.vx = Math.sin(p.h) * v;
  rival.vz = Math.cos(p.h) * v;
  rival.dRate = 0;
  rival._inRecoil = false;
  rival._teleported = true;
  if (rival.ai) {
    rival.ai.stuckT = 0;
    rival.ai.pass = null;
    rival.ai.haz = null;
    rival.ai.hazHoldT = 0;
    rival.ai.hazSide = 0;
    rival.ai.dv = 0;
    rival.ai.offRate = 0;
    rival.ai.react = 0;
    rival.ai.think = 0;
  }
}

// 1. Early reaction to a stopped damaged wreck 115 m ahead on Kemmel Straight (Spa)
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing' || w.raceTime < 5.0) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  let slot = 0;
  for (const c of w.cars) {
    if (c === w.body || c === rival) continue;
    placeRival(w, c, 2800 + (++slot) * 20, (slot % 2 ? 1 : -1) * 2.5, 45);
  }
  const sStart = 1220;
  const sWreck = sStart + 115;
  const dLineWreck = w.line.at(sWreck, 'd');
  const dLineStart = w.line.at(sStart, 'd');
  w.body.place(sWreck, dLineWreck, 0, 0.95); // spun sideways & stopped on racing line
  w.body.damage = 0.62;
  placeRival(w, rival, sStart, dLineStart, 240 / 3.6);

  let contacts = 0;
  w.onContact((ev) => { if (ev.kind === 'car') contacts++; });

  let firstReactGap = -1;
  let minLatAtCross = Infinity;
  let worstWallPen = -Infinity;
  let passed = false;

  for (let i = 0; i < 240; i++) {
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 1 });
    const gap = w.path.delta(rival.s, w.body.s) - 5.5;
    if (firstReactGap < 0 && rival.ai.haz && rival.ai.haz.kind === 'wreck') {
      firstReactGap = gap;
    }
    const edge = w.path.edge(rival.s);
    const pen = Math.max(rival.d - edge.wallL, -rival.d - edge.wallR);
    if (pen > worstWallPen) worstWallPen = pen;
    if (Math.abs(w.path.delta(rival.s, w.body.s)) < 6.0) {
      const lat = Math.abs(rival.d - w.body.d);
      if (lat < minLatAtCross) minLatAtCross = lat;
    }
    if (w.path.delta(w.body.s, rival.s) > 15 && w.path.delta(w.body.s, rival.s) < 200) {
      passed = true;
      break;
    }
  }
  w.dispose();

  assert.ok(firstReactGap >= 75, `rival must detect wreck early (>=75m ahead), detected at ${firstReactGap.toFixed(1)}m`);
  assert.equal(contacts, 0, `rival must avoid stopped wreck with 0 contacts, got ${contacts}`);
  assert.ok(passed, 'rival must smoothly pass the stopped wreck');
  assert.ok(minLatAtCross >= 2.0, `rival lateral clearance past wreck must be >= 2.0m, got ${minLatAtCross.toFixed(2)}m`);
  assert.ok(worstWallPen < -0.8, `rival must stay well clear of walls, worstWallPen=${worstWallPen.toFixed(2)}m`);
  pass(`early wreck avoidance: reacted at ${firstReactGap.toFixed(1)}m, 0 contacts, clearance=${minLatAtCross.toFixed(2)}m, wallPen=${worstWallPen.toFixed(2)}m`);
}

// 2. Early reaction to a retired (DNF) on-track wreck & large detached wing debris 95 m ahead
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 9, useRapier: true });
  while (w.phase !== 'racing' || w.raceTime < 5.0) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  let slot = 0;
  for (const c of w.cars) {
    if (c === w.body || c === rival) continue;
    placeRival(w, c, 2800 + (++slot) * 20, (slot % 2 ? 1 : -1) * 2.5, 45);
  }
  // Park player far behind so ONLY the detached wing debris is ahead of rival
  w.body.place(400, 0, 0, 0);

  const sStart = 1220;
  const sWing = sStart + 95;
  const dWing = w.line.at(sWing, 'd');
  const pWing = w.path.toWorld(sWing, dWing);
  w.rapier.spawnDebris({
    part: 'front_wing',
    kind: 'front_wing',
    pos: [pWing.x, pWing.y + 0.14, pWing.z],
    vel: [0, 0, 0],
    exactVel: true,
    half: [0.85, 0.09, 0.34],
    mass: 6,
    maxLife: 20,
  });
  placeRival(w, rival, sStart, w.line.at(sStart, 'd'), 220 / 3.6);

  let firstDebGap = -1;
  let minLatWing = Infinity;
  let worstWallPen = -Infinity;
  let passedWing = false;
  for (let i = 0; i < 210; i++) {
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 1 });
    const dsg = w.path.delta(rival.s, sWing);
    if (firstDebGap < 0 && rival.ai.haz && rival.ai.haz.kind === 'debris') {
      firstDebGap = dsg;
    }
    const edge = w.path.edge(rival.s);
    const pen = Math.max(rival.d - edge.wallL, -rival.d - edge.wallR);
    if (pen > worstWallPen) worstWallPen = pen;
    if (Math.abs(dsg) < 3.5) {
      const lat = Math.abs(rival.d - dWing);
      if (lat < minLatWing) minLatWing = lat;
    }
    if (w.path.delta(sWing, rival.s) > 12 && w.path.delta(sWing, rival.s) < 200) {
      passedWing = true;
      break;
    }
  }
  w.dispose();

  assert.ok(firstDebGap >= 55, `rival must detect wing debris early (>=55m), detected at ${firstDebGap.toFixed(1)}m`);
  assert.ok(passedWing, 'rival must pass the wing debris');
  assert.ok(minLatWing >= 1.75, `rival must steer clear of detached wing (>=1.75m), got ${minLatWing.toFixed(2)}m`);
  assert.ok(worstWallPen < -0.8, `rival must not clip walls avoiding debris, worstWallPen=${worstWallPen.toFixed(2)}m`);
  pass(`early debris avoidance: reacted at ${firstDebGap.toFixed(1)}m, wing clearance=${minLatWing.toFixed(2)}m, wallPen=${worstWallPen.toFixed(2)}m`);
}

// 3. Narrow Monaco wall-constrained wreck: rival never swerves into a wall and brakes safely
{
  const w = createWorld({ circuitId: 'monaco', mode: 'race', gridPos: 12, seed: 11, useRapier: true });
  while (w.phase !== 'racing' || w.raceTime < 5.0) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  let slot = 0;
  for (const c of w.cars) {
    if (c === w.body || c === rival) continue;
    placeRival(w, c, 2000 + (++slot) * 18, 0, 35);
  }
  // Find a narrow Monaco straight where halfW < 4.5m so neither side fits a wide car beside a centre wreck
  let sNarrow = 420;
  for (let s = 100; s < w.path.length - 100; s += 20) {
    const e = w.path.edge(s);
    if (e.halfW < 4.8 && Math.abs(w.line.at(s, 'k')) < 0.005) { sNarrow = s; break; }
  }
  w.body.place(sNarrow, 0, 0, 0);
  w.body.status = 'DNF';
  w.body.out = true;
  w.body.damage = 0.95;
  placeRival(w, rival, w.path.wrap(sNarrow - 90), 0, 170 / 3.6);

  let contacts = 0;
  w.onContact((ev) => { if (ev.kind === 'car') contacts++; });
  let worstWallPen = -Infinity;
  let minSpeed = Infinity;
  for (let i = 0; i < 240; i++) {
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 1 });
    const edge = w.path.edge(rival.s);
    const pen = Math.max(rival.d - edge.wallL, -rival.d - edge.wallR);
    if (pen > worstWallPen) worstWallPen = pen;
    if (rival.v < minSpeed) minSpeed = rival.v;
  }
  w.dispose();

  assert.equal(contacts, 0, `narrow Monaco DNF wreck: rival must avoid collision (0 contacts), got ${contacts}`);
  assert.ok(worstWallPen < -0.5, `narrow Monaco DNF wreck: rival must stay inside walls, worstWallPen=${worstWallPen.toFixed(2)}m`);
  assert.ok(minSpeed < 120 / 3.6, `narrow Monaco DNF wreck: rival must lift/brake cleanly (minSpd=${(minSpeed * 3.6).toFixed(1)}km/h)`);
  pass(`narrow Monaco DNF wreck: 0 contacts, minSpd=${(minSpeed * 3.6).toFixed(1)}km/h, wallPen=${worstWallPen.toFixed(2)}m`);
}

// 4. Manager race model isolation: non-drive AI path never populates ai.haz & manager race runs clean
{
  const T = getTrack('spa');
  const rng = AI.makeRng(42);
  const ai = AI.createAI({ path: T.path, line: T.line, profile: T.profile, perf: T.perf, zones: T.zones, rng, difficulty: 50 });
  const c1 = ai.initCar({ id: 'a', code: 'A', status: 'RUN', s: 1200, d: 0, v: 60, dist: 1200, speedF: 1, entry: { racecraft: 85, consistency: 90 } });
  const c2 = ai.initCar({ id: 'b', code: 'B', status: 'DNF', out: true, s: 1290, d: 0, v: 0, dist: 1290, speedF: 1, damage: 0.9, entry: { racecraft: 85, consistency: 90 } });
  c1.ai.react = 0; c2.ai.react = 0;
  // Call without ctx.player / ctx.debris (non-drive mode)
  for (let i = 0; i < 30; i++) ai.step(1 / 60, [c1, c2], { phase: 'racing', raceTime: 10, firstLapCaution: false });
  assert.equal(c1.ai.haz, null, 'non-drive AI call must not activate drive-only hazard state');

  // Smoke-check manager race model (js/race/model.js) runs cleanly with zero errors
  const race = createRace(raceConfig('spa', { laps: 2, seed: 7 }));
  for (let i = 0; i < 60; i++) race.step(0.25);
  const snap = race.snapshot();
  assert.ok(snap && Array.isArray(snap.cars) && snap.cars.length === 22, 'manager race model snapshot must remain intact');
  pass(`manager isolation verified: non-drive haz=null, manager race model running (${snap.cars.length} cars)`);
}

console.log('\nALL 4 STEP-5 AI WRECK & DEBRIS AVOIDANCE CHECKS PASSED.');
