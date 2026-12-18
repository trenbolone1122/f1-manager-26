#!/usr/bin/env node
// A car that is driven for the player in the pit lane has to move like a car: it goes where its nose points, it does not
// turn on the spot, its front wheels need no more lock than they have, and it touches nothing. This runs the real driven
// world (Rapier, pit building and prop colliders, apron tyre sets) and measures every tick of
//   race      a full player pit stop (drive in, stand, drive out) with an AI car stopping in the next box
//   practice  the player leaving the garage at the start of a practice run
//   ai        the AI car of the race case, from pit entry to pit exit
//
//   node tests/pit-lane-motion.mjs                    six circuits
//   node tests/pit-lane-motion.mjs --all              every circuit
//   node tests/pit-lane-motion.mjs --only spa,monaco
//   node tests/pit-lane-motion.mjs --verbose          the worst tick of every measure
import * as THREE from 'three';

import * as SIM from '../js/sim.js';
import { CIRCUIT_MODULES, getTrack, boxIndexOf } from '../js/race/tracks.js';
import { DRIVERS, TEAMS } from '../js/data/season.js';
import { sceneryFor } from '../js/scenery/themes.js';
import { Batch } from '../js/scenery/batch.js';
import { planScenery } from '../js/scenery/plan.js';
import { buildStructures } from '../js/scenery/structures.js';
import { buildPropColliders } from '../js/drive/world/kit/colliders.js';
import { createWorld, initRapier, isRapierReady, STEP } from '../js/drive/world.js';
import { buildPitApronSolids } from '../js/race/pitstop-choreo.js';
import { SPEC_2026 } from '../js/drive/physics/config.js';

const args = process.argv.slice(2);
let only = null, all = false, verbose = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--only' && args[i + 1]) only = new Set(args[++i].split(',').map(s => s.trim()).filter(Boolean));
  else if (args[i] === '--all') all = true;
  else if (args[i] === '--verbose') verbose = true;
}
const DEFAULT_IDS = ['spa', 'monaco', 'silverstone', 'monza', 'suzuka', 'marina-bay'];

await initRapier();
if (!isRapierReady()) { console.error('Rapier failed to initialise'); process.exit(1); }

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const wrapPi = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const TEAM_ORDER = TEAMS.slice().sort((a, b) => boxIndexOf(a.id) - boxIndexOf(b.id)).map(t => t.id);
const RACE_DRIVERS = DRIVERS.filter(d => d.role === 'race');
const DRIVER_BY_BOX = new Map();
for (const d of RACE_DRIVERS) { const bi = boxIndexOf(d.team); if (!DRIVER_BY_BOX.has(bi)) DRIVER_BY_BOX.set(bi, d); }
const FAKE_ATLAS = { aspect: 4, uv: () => [0, 0, 1, 1], has: () => true, seq: ['sponsor'] };
const FAKE_GLOW = new THREE.Texture();

// What a car can do. LOCK is the road-wheel lock of the driven car; the limits leave room for the 120 Hz steps.
const WB = SPEC_2026.wheelbase, REAR = SPEC_2026.b, LOCK = SPEC_2026.steerLock || 0.36;
const LIMIT = {
  rearSlip: 0.35,        // m/s the rear axle may move sideways (a car on its tyres at pit speed: none)
  spinStill: 0.012,      // rad the car may turn in total while it is standing (below 0.25 m/s)
  steer: LOCK * 1.12,    // rad of front-wheel angle the path asks for where the pit lane is wider than the car's turning circle
                         // (where the lane itself bends tighter, round a hairpin: 10% and 0.10 rad over what the lane needs)
  latAcc: 20,            // m/s^2 sideways at walking pace, plus 0.012 v^2 for the grip that comes with speed: nobody takes a bend faster than a car can
  jump: 0.12,            // m of movement in one tick beyond speed x time
  yawRate: 1.6,          // rad/s
  wheelLie: 0.20,        // rad the shown front-wheel angle may differ from the angle the motion needs (while turning hard)
};

/** Collects the motion of one car tick by tick and keeps the worst value of every measure. */
// stride: ticks per sample. The AI car is a rigid body near the player: its pose is read back from the physics, trails
// its target by a few hundredths of a radian and can settle by that much in one tick, so it is sampled at 20 Hz.
function recorder(stride = 1, lieFrom = 0.6) {
  const R = { ticks: 0, rearSlip: 0, spinStill: 0, steer: 0, steerRaw: 0, latAcc: 0, jump: 0, yawRate: 0, wheelLie: 0, at: {} };
  let p = null, n = 0;
  const worst = (k, v, where) => { if (v > R[k]) { R[k] = v; R.at[k] = where; } };
  return {
    R,
    reset() { p = null; n = 0; },
    add(x, z, h, speed, shownSteer, where, laneNeed = 0, grip = 0) {
      if (p && ++n % stride) return;
      if (p) {
        const dt = STEP * stride, hm = p.h + wrapPi(h - p.h) / 2, fx = Math.sin(hm), fz = Math.cos(hm), lx = Math.cos(hm), lz = -Math.sin(hm);
        const dx = x - p.x, dz = z - p.z, dh = wrapPi(h - p.h), step = Math.hypot(dx, dz);
        // the rear axle sits REAR behind the car's origin: its movement this tick
        const rx = dx - REAR * (Math.sin(h) - Math.sin(p.h)), rz = dz - REAR * (Math.cos(h) - Math.cos(p.h));
        const rearLat = (rx * lx + rz * lz) / dt, rearFwd = (rx * fx + rz * fz) / dt, r = dh / dt;
        R.ticks++;
        worst('rearSlip', Math.abs(rearLat), where);
        worst('yawRate', Math.abs(r), where);
        worst('latAcc', Math.abs(r) * Math.max(speed, p.speed) - 0.012 * speed * speed - grip, where);
        worst('jump', Math.max(0, step - Math.max(speed, p.speed) * dt), where);
        if (Math.max(speed, p.speed) < 0.25) { R.spinStill += Math.abs(dh); R.at.spinStill = R.at.spinStill || where; }
        if (rearFwd > Math.max(0.6, lieFrom)) {
          const need = Math.atan(WB * r / rearFwd);
          R.steerRaw = Math.max(R.steerRaw, Math.abs(need));
          worst('steer', Math.abs(need) - Math.max(0, laneNeed * 1.1 + 0.10 - LIMIT.steer), where);
          if (Number.isFinite(shownSteer) && Math.abs(need) > 0.10) worst('wheelLie', Math.abs(need - shownSteer), where);
        }
      }
      p = { x, z, h, speed };
    },
  };
}
const TRACE = process.env.TRACE ? (t => [t[0], t[1], t[2] || 6])(process.env.TRACE.split(',').map(Number)) : null;
// before the pit entry the car is still on the track on racing tyres, where it corners harder than the lane limit: m/s2 more
const TRACK_GRIP = 10;
// an AI car near the player is a rigid body that follows its target: on the tick it becomes one it moves one tick further,
// and standing, the solver settles it by a few hundredths of a radian. Everything else is held to the player's limits
const AI_LIMIT = { ...LIMIT, spinStill: 0.03, jump: 0.45 };
const problemsOf = (R, LIMIT_ = LIMIT) => {
  const out = [];
  for (const k of Object.keys(LIMIT_)) if (R[k] > LIMIT_[k]) out.push(`${k} ${R[k].toFixed(3)} > ${LIMIT_[k].toFixed(3)}${R.at[k] ? ' (' + R.at[k] + ')' : ''}`);
  return out;
};
const line = (R) => `rear slip ${R.rearSlip.toFixed(2)} m/s, spin standing ${R.spinStill.toFixed(3)} rad, steer needed ${R.steerRaw.toFixed(2)} rad (${R.steer.toFixed(2)} without what a tight lane bend needs), ${R.latAcc.toFixed(1)} m/s2 sideways, yaw ${R.yawRate.toFixed(2)} rad/s, jump ${R.jump.toFixed(2)} m, wheels off by ${R.wheelLie.toFixed(2)} rad, ${R.ticks} ticks`;

// Front-wheel angle the pit lane itself needs at s: it runs beside the track, and round a hairpin its inside is tight.
// Measured on the lane's centre line in the world (three points 3 m apart).
const NEED_A = {};
function laneNeed(path, s) {
  const P = path.pit, pt = (ss) => { const d = P.laneD(ss); if (d == null) return null; const a = path.at(ss, NEED_A); return [a.x + a.nx * d, a.z + a.nz * d]; };
  let need = 0;
  for (const off of [-1.5, 0, 1.5]) {
    const p0 = pt(path.wrap(s + off - 3)), p1 = pt(path.wrap(s + off)), p2 = pt(path.wrap(s + off + 3));
    if (!p0 || !p1 || !p2) continue;
    const ax = p1[0] - p0[0], az = p1[1] - p0[1], bx = p2[0] - p1[0], bz = p2[1] - p1[1];
    const k = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) / ((Math.hypot(ax, az) + Math.hypot(bx, bz)) / 2);
    if (k < 1e-4) continue;
    const rc = 1 / k;
    need = Math.max(need, Math.atan(WB / Math.sqrt(Math.max(1, rc * rc - REAR * REAR))));
  }
  return need;
}
// the pit box frames of js/race/pitcrew.js
function pitBoxes(path) {
  const pit = path.pit, sg = pit.sign, A = {}, E = {};
  return TEAM_ORDER.map((teamId, i) => {
    const b = pit.box(i, {}), a = path.at(b.s, A), e = path.edge(b.s, E);
    const rawFront = Math.abs(sg > 0 ? e.wallL : e.wallR) - Math.abs(b.d);
    return { i, teamId, s: b.s, d: b.d, x: a.x + a.nx * b.d, y: a.y, z: a.z + a.nz * b.d, h: a.h, ch: Math.cos(a.h), sh: Math.sin(a.h), front: clamp(rawFront, 2.6, 4.2) };
  });
}
// the pit building, garages and props exactly as the driven view registers them
function propSolids(trk) {
  const { path } = trk;
  const scn = sceneryFor(trk.circuit, path, 'high');
  let lastS = 0; const pr = {}, at = {};
  const terrain = { sample: (x, z, out = {}) => { path.project(x, z, lastS, pr); lastS = pr.s; out.y = path.at(pr.s, at).y; return out; } };
  const stations = [];
  for (let i = 0; i < path.n; i++) { const s = i * path.ds, a = path.at(s); stations.push({ ...a, s, e: path.edge(s), gnx: 0, gny: 1, gnz: 0 }); }
  buildStructures({
    path, stations, batch: new Batch(), scn, terrain, quality: 'high',
    atlas: FAKE_ATLAS, plan: planScenery(path, scn, 'high'), group: new THREE.Group(), tex: { glow: FAKE_GLOW }, teams: TEAMS,
  });
  return buildPropColliders({ layout: scn.propLayout });
}
function makeWorld(circuitId, boxIdx, mode) {
  const trk = getTrack(circuitId), boxes = pitBoxes(trk.path);
  const driver = DRIVER_BY_BOX.get(boxIdx) || RACE_DRIVERS[0];
  const adjBox = boxIdx > 0 ? boxIdx - 1 : 1;
  const entries = SIM.buildEntries();
  const player = entries.find(e => e.driverId === driver.id);
  const roster = [{ ...player, paceF: 1, wearK: 1, entry: player, isPlayer: true }];
  for (const bi of [adjBox, (boxIdx + 5) % boxes.length]) {
    const cand = entries.find(e => e.teamId === TEAM_ORDER[bi] && e.driverId !== driver.id && !roster.some(r => r.driverId === e.driverId));
    if (cand) roster.push({ ...cand, paceF: 1, wearK: 1, entry: cand, isPlayer: false });
  }
  const w = createWorld({ circuitId, mode, laps: 5, driverId: driver.id, compound: 'S', weather: { rain: 0 }, useRapier: true, standingStart: false, roster });
  const P = w.path.pit;
  w.solids.add(propSolids(trk), { tag: 'props' });
  w.solids.add(buildPitApronSolids(boxes, { sg: P.sign, low: false, hasPitKit: true, spacing: P.boxSpacing || 17 }), { tag: 'pit-apron' });
  return { w, driver, adjBox };
}
const touches = () => ({ contacts: 0, hits: 0, first: null });
function count(t, e, phase) {
  if (e.type === 'contact') { t.contacts++; if (!t.first) t.first = `${e.kind || '?'}:${e.id || e.part || ''} at ${phase}`; }
  else if (e.type === 'hit') t.hits++;
}

// ------------------------------------------------------------------ race: player stop, AI car in the next box
function runRace(circuitId, boxIdx) {
  const { w, adjBox } = makeWorld(circuitId, boxIdx, 'race');
  const path = w.path, P = path.pit;
  let k = 0;
  for (const c of w.cars) { if (c.isPlayer) continue; c.s = path.wrap(P.exitS + 500 + k++ * 65); c.d = w.line.at(c.s, 'd'); c.v = 0; w.ai.poseCar(c, 0); }
  for (let i = 0; i < 120 * 14 && w.phase !== 'racing'; i++) { w.step(STEP, { throttle: 0, brake: 1 }); w.drain(); }
  const s0 = path.wrap(P.entryS - 60);
  w.body.place(s0, w.line.at(s0, 'd'), Math.min(52, (w.track.profile.at(s0) || 45) * 0.85), 0);
  if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  const adj = w.cars.find(c => !c.isPlayer && c.teamId === TEAM_ORDER[adjBox]);
  if (adj) {
    // on the racing line with the run-up to the pit entry the game gives a car that has been called in
    adj.s = path.wrap(P.entryS - 75); adj.d = w.line.at(adj.s, 'd'); adj.v = Math.min(50, (w.track.profile.at(adj.s) || 45) * 0.8); adj.wantPit = 'H'; w.ai.poseCar(adj, 0);
  }
  w.drain();
  w.pit.toggleRequest(w.phase);
  if (typeof w.pit.selectCompound === 'function') w.pit.selectCompound('H');

  const me = recorder(), ai = recorder(6, 1.5), t = touches();
  let entry = false, exit = false, aiSeen = false, aiDone = false, after = 0, was = false, handover = 0;
  for (let tick = 0; tick < 120 * 80 && !(exit && after > 120 * 2 && (aiDone || !adj)); tick++) {
    const ctl = w.pit.active ? { steer: 0, throttle: 0, brake: 0 } : w.autoControls(0.9);
    const hBefore = w.body.h;
    w.step(STEP, ctl);
    const active = w.pit.active;
    for (const e of w.drain()) {
      if (e.type === 'pit') { if (e.state === 'enter' || e.state === 'lane') entry = true; if (e.state === 'exit') exit = true; }
      else if (entry && !exit) count(t, e, w.pit.phase);
    }
    if (active && TRACE && tick % TRACE[2] === 0) {      // TRACE=fromMetres,toMetres[,everyNTicks]: the player's car through that part of the pit zone
      const o = path.wrap(w.body.s - P.entryS), a = path.at(w.body.s, {});
      if (o >= TRACE[0] && o <= TRACE[1]) console.log(`  o ${o.toFixed(1)} d ${w.body.d.toFixed(3)} lane ${(P.laneD(w.body.s) ?? NaN).toFixed(2)} v ${w.body.speed.toFixed(1)} rel ${wrapPi(w.body.h - a.h).toFixed(3)} steer ${(w.body.steerAngle || 0).toFixed(3)} k ${a.k.toFixed(4)} line ${w.line.at(w.body.s, 'd').toFixed(2)} ${w.pit.phase}${adj ? ` | ai o ${path.wrap(adj.s - P.entryS).toFixed(1)} d ${adj.d.toFixed(2)} v ${adj.v.toFixed(1)}` : ''}`);
    }
    if (active) me.add(w.body.x, w.body.z, w.body.h, w.body.speed, w.body.steerAngle, `${w.pit.phase} v ${w.body.speed.toFixed(1)}, ${path.wrap(w.body.s - P.entryS).toFixed(0)} m into the pit lane`, laneNeed(path, w.body.s), w.pit.phase === 'approach' ? TRACK_GRIP : 0);
    else { if (was) handover = Math.abs(wrapPi(w.body.h - hBefore)); me.reset(); }
    was = active;
    if (exit) after++;
    if (adj) {
      // measured in the pit lane; the run-up to the pit entry is the track, taken at racing speed
      if (adj.pit) { aiSeen = true; if (path.wrap(adj.s - P.entryS) > P.zoneLen) ai.reset(); else ai.add(adj.x, adj.z, adj.h, adj.v, adj.steerAngle, `${adj.pit.phase} v ${(adj.v || 0).toFixed(1)}, ${path.wrap(adj.s - P.entryS).toFixed(0)} m into the pit lane`, laneNeed(path, adj.s)); }
      else { if (aiSeen) aiDone = true; ai.reset(); }
    }
  }
  if (typeof w.dispose === 'function') w.dispose();
  return { me: me.R, ai: ai.R, t, done: entry && exit, aiDone: aiSeen && aiDone, handover };
}

// ------------------------------------------------------------------ practice: the player leaves the garage
function runPractice(circuitId, boxIdx) {
  const { w, driver } = makeWorld(circuitId, boxIdx, 'practice');
  for (let i = 0; i < 60; i++) { w.step(STEP, { steer: 0, throttle: 0, brake: 1 }); w.drain(); }
  const sent = w.command({ type: 'sendOut', driverId: driver.id, compound: 'M', programme: 'setup' });
  const me = recorder(), t = touches();
  let exit = false, ticks = 0, handover = 0;
  for (let tick = 0; tick < 120 * 60 && !exit; tick++) {
    const hBefore = w.body.h;
    w.step(STEP, { steer: 0, throttle: 0, brake: 0 });
    ticks++;
    for (const e of w.drain()) {
      if (e.type === 'pit' && e.state === 'exit') exit = true;
      else count(t, e, 'practice exit');
    }
    if (exit) handover = Math.abs(wrapPi(w.body.h - hBefore));
    else me.add(w.body.x, w.body.z, w.body.h, w.body.speed, w.body.steerAngle, `out v ${w.body.speed.toFixed(1)}, ${w.path.wrap(w.body.s - w.path.pit.entryS).toFixed(0)} m into the pit lane`, laneNeed(w.path, w.body.s));
  }
  if (typeof w.dispose === 'function') w.dispose();
  return { me: me.R, t, done: !!(sent && sent.ok) && exit, handover };
}

const ids = Object.keys(CIRCUIT_MODULES).filter(id => (only ? only.has(id) : all || DEFAULT_IDS.includes(id)));
let fail = 0, cases = 0;
const report = (label, R, t, done, extra = [], limits = LIMIT) => {
  const p = problemsOf(R, limits).concat(extra);
  if (!done) p.push('did not finish');
  if (t && t.contacts) p.push(`${t.contacts} contact(s), first ${t.first}`);
  if (t && t.hits) p.push(`${t.hits} hit(s)`);
  if (!R.ticks) p.push('nothing was measured');
  cases++;
  if (p.length) fail++;
  console.log(`${p.length ? 'FAIL' : 'ok  '} ${label.padEnd(26)} ${p.length ? p.join('; ') : ''}`);
  if (verbose || p.length) console.log(`       ${line(R)}`);
};
console.log(`pit-lane-motion: ${ids.length} circuit(s)`);
const ALL_IDS = Object.keys(CIRCUIT_MODULES);
ids.forEach((id) => {
  const box = ALL_IDS.indexOf(id) % TEAM_ORDER.length;      // the same boxes whichever circuits are asked for
  const race = runRace(id, box);
  report(`${id} race stop`, race.me, race.t, race.done, race.handover > 0.05 ? [`heading jumps ${race.handover.toFixed(3)} rad when the car is handed back`] : []);
  report(`${id} ai stop`, race.ai, null, race.aiDone, [], AI_LIMIT);
  const pr = runPractice(id, (box + 3) % TEAM_ORDER.length);
  report(`${id} practice exit`, pr.me, pr.t, pr.done, pr.handover > 0.05 ? [`heading jumps ${pr.handover.toFixed(3)} rad when the car is handed back`] : []);
});
console.log(fail ? `pit-lane-motion: ${fail} of ${cases} case(s) FAILED` : `pit-lane-motion: all ${cases} cases move like a car`);
process.exit(fail ? 1 : 0);
