// F1 Manager 26: the pit lane under load in the race model, on every circuit. Run: node tests/pit-lane-traffic.mjs [--only id,id] [--verbose]
// Two races per circuit in which most of the field stops on the same lap: a safety car on lap 4, and a shower that arrives
// early. Checked every 0.1 s: no car overlaps a car in or entering the pit lane, the lane never locks up (no car waved
// through, no car standing for a minute outside its stop), every stop is served and the race reaches the flag.
import assert from 'node:assert/strict';
import { createRace, config } from './fm_race_engineer-helpers.mjs';
import { CIRCUITS } from '../js/circuits/index.js';

const args = process.argv.slice(2), VERBOSE = args.includes('--verbose');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const ids = CIRCUITS.map((c) => c.id).filter((id) => !only || only.includes(id));
const CAR_L = 5.3, CAR_W = 1.9;
const SHOWER = { actual: { kind: 'showers', keys: [[-0.3, 0], [0.06, 0], [0.1, 0.32], [0.32, 0.25], [0.37, 0], [1.5, 0]] } };

function run(id, kind, seed) {
  const cfg = kind === 'sc' ? { ...config({ circuitId: id, laps: 9, seed }), autoPlayer: true } : config({ circuitId: id, pct: 25, seed, weather: SHOWER, players: [] });
  const race = createRace(cfg), R = race.R;
  const out = { pitOverlaps: 0, trackOverlaps: 0, first: '', maxIdle: 0, idleWho: '', stops: 0, most: 0 };
  const idle = new Map(); let sc = false, guard = 0;
  while (!race.done) {
    race.step(0.1);
    assert.ok(++guard < 120000, `${id} ${kind}: the race does not end (t ${R.t.toFixed(0)} s, lap ${R.lap} of ${R.N}, ${R.cars.filter((c) => c.inPit).length} cars in the pit lane)`);
    if (kind === 'sc' && !sc && R.lap >= 4 && R.flag === 'green') { sc = true; R.deploySC('Safety car deployed'); }
    const cs = R.cars.filter((c) => !c.out && !c.ghost && !c.hidden); if (R.sc && !R.sc.wait) cs.push(R.sc);
    let inLane = 0;
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i]; if (a.inPit) inLane++;
      for (let j = i + 1; j < cs.length; j++) {
        const b = cs[j], ds = Math.abs(R.path.delta(a.s, b.s)), dd = Math.abs(a.d - b.d);
        if (!(ds < CAR_L - 0.5 && dd < CAR_W - 0.35)) continue;
        const pit = a.inPit || b.inPit || a.laneForPit || b.laneForPit;
        if (pit) out.pitOverlaps++; else out.trackOverlaps++;
        if (pit && !out.first) out.first = `${a.driverId || 'safety car'} and ${b.driverId || 'safety car'} at t ${R.t.toFixed(1)}: ${ds.toFixed(2)} m along, ${dd.toFixed(2)} m across`;
      }
      // standing in the lane without being worked on or held for a team-mate
      const still = a.inPit && a.pit && (a.pit.phase === 'in' || a.pit.phase === 'out') && a.v < 0.05;
      const t = still ? (idle.get(a) || 0) + 0.1 : 0; idle.set(a, t);
      if (t > out.maxIdle) { out.maxIdle = t; out.idleWho = a.driverId; }
    }
    if (inLane > out.most) out.most = inLane;
  }
  out.stops = R.stops.length; out.knots = R.pitKnots | 0; out.finishers = race.result().classification.filter((r) => r.status === 'FIN').length; out.done = race.result().completed;
  return out;
}

let races = 0, worstIdle = 0, busiest = 0, track = 0; const fails = [];
for (const id of ids) for (const [kind, seed] of [['sc', 4], ['shower', 41]]) {
  const t0 = Date.now(); let r;
  try { r = run(id, kind, seed); } catch (e) { fails.push(e.message); console.log(`FAIL  ${id} ${kind}: ${e.message}`); continue; }
  races++; worstIdle = Math.max(worstIdle, r.maxIdle); busiest = Math.max(busiest, r.most); track += r.trackOverlaps;
  const bad = [];
  if (r.pitOverlaps) bad.push(`${r.pitOverlaps} overlaps with a car in or entering the pit lane, first: ${r.first}`);
  if (r.knots) bad.push(`${r.knots} cars waved through a locked lane`);
  if (r.maxIdle > 60) bad.push(`${r.idleWho} stood in the lane for ${r.maxIdle.toFixed(0)} s`);
  if (!r.done) bad.push('the race was not completed');
  if (r.stops < 10) bad.push(`only ${r.stops} stops: the field did not come in together`);
  if (bad.length) { fails.push(`${id} ${kind}: ${bad.join('; ')}`); console.log(`FAIL  ${id} ${kind}: ${bad.join('; ')}`); }
  else if (VERBOSE) console.log(`ok    ${id} ${kind}: ${r.stops} stops, up to ${r.most} cars in the lane at once, longest wait ${r.maxIdle.toFixed(1)} s, ${r.finishers} finishers (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
console.log(`${races} races on ${ids.length} circuits: up to ${busiest} cars in the pit lane at once, longest standstill outside a stop ${worstIdle.toFixed(1)} s${track ? `; note: ${track} overlaps between two cars on the track (not the pit lane, not checked here)` : ''}`);
assert.equal(fails.length, 0, `${fails.length} of ${ids.length * 2} races failed:\n  ${fails.join('\n  ')}`);
console.log('pit-lane-traffic: every race clean');
