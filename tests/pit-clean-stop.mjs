#!/usr/bin/env node
// A pit stop in a driven race is the car alone in its box: it drives in, stands, leaves on the new set.
// Nothing in the lane may touch it. This runs the real driven world (Rapier, pit building and prop
// colliders, apron tyre sets) through a full player stop with an AI car stopping in the next box, and
// fails on any contact, hit, breakaway, damage or debris between pit entry and pit exit.
//
//   node tests/pit-clean-stop.mjs                 six circuits
//   node tests/pit-clean-stop.mjs --all           every circuit
//   node tests/pit-clean-stop.mjs --only spa,monaco
//   node tests/pit-clean-stop.mjs --selftest      proves the detector: a post put where a front jack would stand must be reported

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

const args = process.argv.slice(2);
let only = null, all = false, selftest = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--only' && args[i + 1]) only = new Set(args[++i].split(',').map(s => s.trim()).filter(Boolean));
  else if (args[i] === '--all') all = true;
  else if (args[i] === '--selftest') { selftest = true; only = only || new Set(['spa']); }
}
const DEFAULT_IDS = ['spa', 'monaco', 'silverstone', 'monza', 'suzuka', 'marinabay'];

await initRapier();
if (!isRapierReady()) { console.error('Rapier failed to initialise'); process.exit(1); }

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const TEAM_ORDER = TEAMS.slice().sort((a, b) => boxIndexOf(a.id) - boxIndexOf(b.id)).map(t => t.id);
const RACE_DRIVERS = DRIVERS.filter(d => d.role === 'race');
const DRIVER_BY_BOX = new Map();
for (const d of RACE_DRIVERS) { const bi = boxIndexOf(d.team); if (!DRIVER_BY_BOX.has(bi)) DRIVER_BY_BOX.set(bi, d); }
const FAKE_ATLAS = { aspect: 4, uv: () => [0, 0, 1, 1], has: () => true, seq: ['sponsor'] };
const FAKE_GLOW = new THREE.Texture();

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

function runStop(circuitId, boxIdx) {
  const trk = getTrack(circuitId);
  const boxes = pitBoxes(trk.path);
  const driver = DRIVER_BY_BOX.get(boxIdx) || RACE_DRIVERS[0];
  const adjBox = boxIdx > 0 ? boxIdx - 1 : 1;
  const entries = SIM.buildEntries();
  const player = entries.find(e => e.driverId === driver.id);
  const roster = [{ ...player, paceF: 1, wearK: 1, entry: player, isPlayer: true }];
  for (const bi of [adjBox, (boxIdx + 5) % boxes.length]) {
    const cand = entries.find(e => e.teamId === TEAM_ORDER[bi] && e.driverId !== driver.id && !roster.some(r => r.driverId === e.driverId));
    if (cand) roster.push({ ...cand, paceF: 1, wearK: 1, entry: cand, isPlayer: false });
  }
  const w = createWorld({ circuitId, mode: 'race', laps: 5, driverId: driver.id, compound: 'S', weather: { rain: 0 }, useRapier: true, standingStart: false, roster });
  const path = w.path, P = path.pit;
  w.solids.add(propSolids(trk), { tag: 'props' });
  const apron = buildPitApronSolids(boxes, { sg: P.sign, low: false, hasPitKit: true, spacing: P.boxSpacing || 17 });
  w.solids.add(apron, { tag: 'pit-apron' });
  if (selftest) {
    const b = boxes[boxIdx], f = 3.1;
    w.solids.add([{ shape: 'cylinder', pos: [b.x + f * b.sh, b.y + 0.4, b.z + f * b.ch], quat: [0, 0, 0, 1], r: 0.3, h: 0.8, kind: 'pit_equip', id: 'selftest_post' }], { tag: 'selftest' });
  }

  // through the start lights with the field parked out of the way
  let k = 0;
  for (const c of w.cars) { if (c.isPlayer) continue; c.s = path.wrap(P.exitS + 500 + k++ * 65); c.d = w.line.at(c.s, 'd'); c.v = 0; w.ai.poseCar(c, 0); }
  for (let i = 0; i < 120 * 14 && w.phase !== 'racing'; i++) { w.step(STEP, { throttle: 0, brake: 1 }); w.drain(); }

  const s0 = path.wrap(P.entryS - 60);
  w.body.place(s0, w.line.at(s0, 'd'), Math.min(52, (w.track.profile.at(s0) || 45) * 0.85), 0);
  if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  // one AI car stops in the next box at the same time
  const adj = w.cars.find(c => !c.isPlayer && c.teamId === TEAM_ORDER[adjBox]);
  if (adj) {
    adj.s = path.wrap(P.entryS - 12);
    const ld = typeof P.laneD === 'function' ? P.laneD(adj.s) : P.laneD;
    adj.d = ld != null ? ld : w.line.at(adj.s, 'd'); adj.v = 24; adj.wantPit = 'H'; w.ai.poseCar(adj, 0);
  }
  w.drain();
  const from = w.body.tyres ? w.body.tyres.compound : 'S';
  w.pit.toggleRequest(w.phase);
  if (typeof w.pit.selectCompound === 'function') w.pit.selectCompound('H');

  const r = { circuitId, entry: false, stop: false, exit: false, contacts: 0, hits: 0, breakaways: 0, debris: 0, damage: 0, liftMax: 0, from, to: from, first: null, apron: apron.length };
  for (let tick = 0; tick < 120 * 75 && !r.exit; tick++) {
    const ctl = w.pit.active ? { steer: 0, throttle: 0, brake: 0 } : w.autoControls(0.9);
    w.step(STEP, ctl);
    for (const e of w.drain()) {
      if (e.type === 'pit') {
        if (e.state === 'enter' || e.state === 'lane') r.entry = true;
        if (e.state === 'stop') r.stop = true;
        if (e.state === 'exit') r.exit = true;
      } else if (r.entry) {
        if (e.type === 'contact') { r.contacts++; if (!r.first) r.first = `${e.kind || '?'}:${e.id || e.part || ''} at ${w.pit.phase}`; }
        else if (e.type === 'hit') r.hits++;
        else if (e.type === 'breakaway') r.breakaways++;
      }
    }
    if (!r.entry) continue;
    if (w.rapier && w.rapier.debris) r.debris = Math.max(r.debris, w.rapier.debris.length);
    const ds = w.body.damageState;
    if (ds) r.damage = Math.max(r.damage, ds.overall || 0);
    const pv = w.pit.visual || null;
    if (pv) {
      r.liftMax = Math.max(r.liftMax, Math.abs(pv.jackLift || 0), Math.abs(pv.jackPitch || 0));
      for (let i = 0; i < 4; i++) r.liftMax = Math.max(r.liftMax, Math.abs(pv.wheelOut[i] || 0));
    }
  }
  r.to = w.body.tyres ? w.body.tyres.compound : r.to;
  if (typeof w.dispose === 'function') w.dispose();
  return r;
}

const ids = Object.keys(CIRCUIT_MODULES).filter(id => (only ? only.has(id) : all || DEFAULT_IDS.includes(id)));
let fail = 0;
console.log(`pit-clean-stop: ${ids.length} circuit(s)`);
ids.forEach((id, ci) => {
  const r = runStop(id, ci % TEAM_ORDER.length);
  const problems = [];
  if (!r.entry || !r.stop || !r.exit) problems.push(`stop not completed (entry ${r.entry}, stop ${r.stop}, exit ${r.exit})`);
  if (r.contacts) problems.push(`${r.contacts} contact(s), first ${r.first}`);
  if (r.hits) problems.push(`${r.hits} hit(s)`);
  if (r.breakaways) problems.push(`${r.breakaways} breakaway(s)`);
  if (r.debris) problems.push(`${r.debris} debris piece(s)`);
  if (r.damage > 0) problems.push(`damage ${r.damage.toFixed(3)}`);
  if (r.liftMax > 0) problems.push(`car or wheels moved off the ground or hub (${r.liftMax.toFixed(3)})`);
  if (r.to === r.from) problems.push(`tyres not changed (${r.from})`);
  if (problems.length) fail++;
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${id.padEnd(14)} ${r.from}->${r.to} apron solids ${r.apron} contacts ${r.contacts} hits ${r.hits} debris ${r.debris} damage ${r.damage}${problems.length ? '  :: ' + problems.join('; ') : ''}`);
});
if (selftest) {
  console.log(fail ? 'pit-clean-stop selftest: the post in the box was reported, the detector works' : 'pit-clean-stop selftest: FAILED, a post in the box went unreported');
  process.exit(fail ? 0 : 1);
}
console.log(fail ? `pit-clean-stop: ${fail} circuit(s) FAILED` : 'pit-clean-stop: all clean');
process.exit(fail ? 1 : 0);
