// F1 Manager 26, Update 16: track fit. SIM.trackFit gives, for a car and a circuit, the seconds a lap by cause.
// These checks prove the figures are the terms the race model applies, not a second opinion about them.
// Run: node tests/fm_race_engineer-fit.mjs
import assert from 'node:assert/strict';
import * as SIM from '../js/sim.js';
import * as STRAT from '../js/strategy.js';
import * as G from '../js/mgr/game.js';
import { createRace } from '../js/race/model.js';
import { TEAMS, CALENDAR } from '../js/data/season.js';
import { config } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} against ${b} (tolerance ${tol})`);
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

// the calendar plus circuits the sim has numbers for that are not on it
const CIRCUITS = [...new Set([...CALENDAR.map((r) => r.circuit), 'sepang', 'sakhir', 'madring', 'yas-marina'])];
const SEASON = CALENDAR.map((r) => r.circuit);
const GRID = Object.fromEntries(TEAMS.map((t) => [t.id, t.perf]));
const ENTRIES = SIM.buildEntries();
const perfOf = (e) => GRID[e.teamId];
const driverTyre = (e) => Math.round(e.tyre * 100);
// a car with the fit taken out: what is left is pace, driver and tyre model only
const plain = (e) => ({ ...e, bias: 0, care: 0 });

ok('shape: stable ids, signed seconds, totals that add up, nothing mutated, same answer twice', () => {
  const perf = { ...GRID.williams }, before = JSON.stringify(perf), gridBefore = JSON.stringify(GRID);
  const f = SIM.trackFit(perf, 'monza', { grid: GRID });
  assert.deepEqual(f.terms.map((t) => t.id), ['straights', 'tyres']);
  assert.deepEqual(SIM.FIT_TERMS.map((t) => t.id), ['straights', 'tyres']);
  for (const t of f.terms) { assert.ok(t.label && !/[—!]/.test(t.label)); assert.ok(['both', 'race', 'quali'].includes(t.session)); assert.equal(t.gain, t.race); assert.equal(f.by[t.id], t.gain); assert.ok(Number.isFinite(t.quali) && Number.isFinite(t.race)); }
  near(f.race, f.terms.reduce((a, t) => a + t.race, 0), 1e-9, 'race total'); near(f.quali, f.terms.reduce((a, t) => a + t.quali, 0), 1e-9, 'quali total');
  assert.equal(f.total, f.race); assert.equal(f.circuit, 'monza'); assert.equal(f.against, 'grid');
  assert.equal(f.character.power, 1); assert.ok(f.character.tyre > 0 && f.lap > 60 && f.laps > 40);
  assert.equal(JSON.stringify(perf), before); assert.equal(JSON.stringify(GRID), gridBefore);
  assert.deepEqual(SIM.trackFit(perf, 'monza', { grid: GRID }), f);
  assert.deepEqual(SIM.trackFit(perf, SIM.circuitInfo('monza'), { grid: GRID }), f, 'a circuit info works like an id');
  assert.deepEqual(SIM.trackFit(perf, CALENDAR.find((r) => r.circuit === 'monza'), { grid: GRID }), f, 'a calendar entry works like an id');
  assert.equal(SIM.trackFit(perf, 'monza').against, 'reference');
  assert.ok(f.by.straights > 0, 'a car with more power than downforce gains at Monza');
  assert.ok(SIM.trackFit(perf, 'monaco', { grid: GRID }).by.straights < 0, 'and loses at Monaco');
});

ok('the traits the fit uses are the traits buildEntries puts on the cars', () => {
  for (const e of ENTRIES) {
    const tr = SIM.trackFit(perfOf(e), 'spa', { grid: GRID, driverTyre: driverTyre(e) }).car;
    for (const key of Object.keys(tr)) assert.equal(e[key], tr[key], `${e.driverId} ${key}`);
    assert.ok('bias' in tr && 'wearK' in tr && 'care' in tr);
  }
});

ok('qualifying: taking the fit out of a car changes its sim lap by exactly the fit, at every circuit', () => {
  let worst = 0, count = 0;
  for (const id of CIRCUITS) for (const e of ENTRIES) {
    const sim = SIM.lapTime(id, plain(e), { mode: 'quali' }) - SIM.lapTime(id, e, { mode: 'quali' });
    const fit = SIM.trackFit(perfOf(e), id, { grid: GRID });   // against the grid, as the race model has it
    near(fit.quali, sim, 1.5e-4, `${id} ${e.driverId} one lap`); worst = Math.max(worst, Math.abs(fit.quali - sim)); count++;
    // and between any two cars of the grid, the difference in sim lap time beyond pace is the difference in their fit
    const ref = ENTRIES[0], lap = SIM.circuitInfo(id).lap;
    const simGap = (SIM.lapTime(id, e, { mode: 'quali' }) - lap * e.paceQ) - (SIM.lapTime(id, ref, { mode: 'quali' }) - lap * ref.paceQ);
    const fitGap = SIM.trackFit(perfOf(e), id, { grid: GRID }).quali - SIM.trackFit(perfOf(ref), id, { grid: GRID }).quali;
    near(-fitGap, simGap, 3e-4, `${id} ${e.driverId} against ${ref.driverId}`);
  }
  console.log(`      ${count} car and circuit pairs, largest difference ${(worst * 1000).toFixed(2)} ms (rounding)`);
});

// The quickest dry race a car can run at a circuit by the sim's own lap times: every one-stop and two-stop plan, lap by lap.
function bestRace(id, e) {
  const info = SIM.circuitInfo(id), N = info.laps, C = ['S', 'M', 'H'], P = {};
  for (const c of C) { const a = new Float64Array(N + 1); for (let j = 0; j < N; j++) a[j + 1] = a[j] + SIM.lapTime(id, e, { compound: c, tyreAge: j, mode: 'race', fuel: 0.5 }); P[c] = a; }
  let best = Infinity;
  for (const a of C) for (const b of C) {
    if (a !== b) for (let l = 1; l < N; l++) best = Math.min(best, P[a][l] + P[b][N - l] + info.pitLoss);
    for (const c of C) {
      if (a === b && b === c) continue;
      for (let l1 = 1; l1 < N - 1; l1++) for (let l2 = l1 + 1; l2 < N; l2++) best = Math.min(best, P[a][l1] + P[b][l2 - l1] + P[c][N - l2] + 2 * info.pitLoss);
    }
  }
  return best / N;
}
ok('race: the tyre wear part is the time a car loses over its best Grand Prix against the reference wear rate', () => {
  let worst = 0, count = 0, big = 0;
  for (const id of CIRCUITS) {
    const seen = new Set();
    for (const e of ENTRIES) {
      if (seen.has(e.wearK)) continue; seen.add(e.wearK);
      const sim = bestRace(id, { ...plain(e), wearK: 1 }) - bestRace(id, plain(e));
      const fit = SIM.trackFit(perfOf(e), id, { driverTyre: driverTyre(e) });   // no grid: against the reference car
      const wear = fit.by.tyres - fit.terms.find((t) => t.id === 'tyres').quali;
      near(wear, sim, 5e-4, `${id} wear rate ${e.wearK}`); worst = Math.max(worst, Math.abs(wear - sim)); big = Math.max(big, Math.abs(sim)); count++;
      if (e.wearK > 1.001) assert.ok(wear < 0, `${id}: a car that wears its tyres faster loses time (${wear})`);
      if (e.wearK < 0.999) assert.ok(wear > 0, `${id}: a car that wears its tyres more slowly gains time (${wear})`);
    }
  }
  console.log(`      ${count} wear rate and circuit pairs, largest term ${big.toFixed(3)} s a lap, largest difference ${(worst * 1000).toFixed(2)} ms a lap (the planner steps two-stop races two laps at a time)`);
});

ok('the driven race model: paceK moves by the same fit, and the wear rate is the one the fit is built on', () => {
  for (const id of ['monza', 'monaco', 'sakhir', 'suzuka']) {
    const race = createRace(config({ circuitId: id, pct: 25, seed: 3, live: true }));
    const R = race.R, info = R.info; let count = 0;
    for (const c of R.cars) {
      const e = c.e, k = R.paceK(c);
      c.e = plain(e); const k0 = R.paceK(c); c.e = e;
      const fit = SIM.trackFit(perfOf(e), id, { grid: GRID, driverTyre: driverTyre(e) });
      const flat = fit.terms.reduce((a, t) => a + t.quali, 0);   // the part that is the same on every lap
      near(flat, (k0 - k) * info.lap, 1.5e-4, `${id} ${e.driverId} paceK`);
      assert.equal(c.rate, STRAT.wearRate(info, R.ws, fit.car.wearK), `${id} ${e.driverId} wear rate`);
      count++;
    }
    assert.equal(count, 22);
  }
});

ok('qualifying and practice in the driven model: the base lap of every car carries the same fit', () => {
  for (const id of ['monza', 'hungaroring', 'lusail']) for (const type of ['quali', 'practice']) {
    const R = createRace(config({ type, circuitId: id, seed: 2, live: true, autoPlayer: true })).R, lap = R.info.lap, ref = R.cars[0];
    const fitOf = (c) => SIM.trackFit(perfOf(c.e), id, { grid: GRID, driverTyre: driverTyre(c.e) });
    for (const c of R.cars) {
      near((c.q.base - c.e.paceQ) - (ref.q.base - ref.e.paceQ), -(fitOf(c).quali - fitOf(ref).quali) / lap, 3e-6, `${id} ${type} ${c.e.driverId} one lap`);
      near((c.q.baseR - c.e.paceR) - (ref.q.baseR - ref.e.paceR), -(fitOf(c).quali - fitOf(ref).quali) / lap, 3e-6, `${id} ${type} ${c.e.driverId} race run`);
    }
    assert.equal(R.cars.length, 22);
  }
});

ok('fast sim and driven model agree: between any two cars, the same seconds a lap from fit, at every circuit', () => {
  // the driven model reads the circuit through js/race/tracks.js and the fast sim through SIM.circuitInfo: the fit must not depend on which
  let worst = 0;
  for (const id of SEASON) {
    const R = createRace(config({ circuitId: id, pct: 10, seed: 1, live: true })).R, ref = R.cars[0];
    const strip = (c) => { const e = c.e, k = R.paceK(c); c.e = plain(e); const k0 = R.paceK(c); c.e = e; return (k0 - k) * R.info.lap; };
    const fast = (e) => SIM.lapTime(id, plain(e), { mode: 'race', compound: 'M' }) - SIM.lapTime(id, e, { mode: 'race', compound: 'M' });
    for (const c of R.cars) { const d = Math.abs((strip(c) - strip(ref)) - (fast(c.e) - fast(ref.e))); worst = Math.max(worst, d); assert.ok(d < 1e-6, `${id} ${c.e.driverId}: ${d}`); }
    near(R.info.lap, SIM.circuitInfo(id).lap, 1e-9, `${id} reference lap`);
  }
  console.log(`      ${SEASON.length} circuits x 22 cars, largest difference ${(worst * 1e6).toFixed(3)} microseconds a lap`);
});

ok('zero sum: a car\'s fits over the season add up to about nothing, and the constants are the approved ones', () => {
  assert.equal(SIM.MODEL.BIAS, 0.004); assert.equal(SIM.MODEL.TYRE_FIT, 0.0015); assert.equal(SIM.MODEL.FORM_TEAM, 0.0033);
  for (const id of Object.keys(GRID)) {
    const s = SIM.trackFitSeason(GRID[id], SEASON, { grid: GRID });
    assert.ok(Math.abs(s.mean) < 0.02, `${id} season average ${s.mean}`);
    const flat = mean(SEASON.map((c) => SIM.trackFit(GRID[id], c, { grid: GRID }).quali / SIM.circuitInfo(c).lap));
    assert.ok(Math.abs(flat) < 2e-6, `${id}: the part without stint wear averages zero over the calendar as a share of the lap (${flat})`);
  }
  // an entry made by hand, with no traits, is a car with no fit: nothing breaks and nothing is added
  const bare = { ...ENTRIES[0] }; delete bare.bias; delete bare.care;
  assert.equal(SIM.lapTime('monza', bare, { mode: 'quali' }), SIM.lapTime('monza', plain(ENTRIES[0]), { mode: 'quali' }));
});

ok('against a grid: the fits of the grid add up to zero at every circuit, term by term', () => {
  for (const id of CIRCUITS) {
    const fits = Object.keys(GRID).map((t) => SIM.trackFit(GRID[t], id, { grid: GRID }));
    for (const term of ['straights', 'tyres']) near(mean(fits.map((f) => f.by[term])), 0, 1e-4, `${id} ${term}`);
    near(mean(fits.map((f) => f.quali)), 0, 1e-4, `${id} one lap`);
  }
});

ok('trackFitGrid: gaps and ranks are the order of the sim lap times of the cars alone', () => {
  // one driver in every car, so only the cars differ
  const same = Object.fromEntries(ENTRIES.map((e) => [e.driverId, { rating: { overall: 88, pace: 88, racecraft: 88, consistency: 88, tyre: 88 } }]));
  const cars = SIM.buildEntries({ overrides: { drivers: same } }).filter((e, i, a) => a.findIndex((x) => x.teamId === e.teamId) === i);
  for (const id of CIRCUITS) {
    const rows = SIM.trackFitGrid(GRID, id);
    assert.equal(rows.length, TEAMS.length); assert.equal(rows[0].gap, 0);
    rows.forEach((r, i) => { assert.equal(r.rank, i + 1); if (i) assert.ok(r.gap >= rows[i - 1].gap); });
    const lapOf = (teamId) => bestRace(id, cars.find((e) => e.teamId === teamId));
    const t0 = lapOf(rows[0].teamId);
    for (const r of rows) {
      near(r.gap, lapOf(r.teamId) - t0, 3e-3, `${id} ${r.teamId} gap to the quickest car`);
      near(r.gap, r.pace - r.fit - (rows[0].pace - rows[0].fit), 2e-4, `${id} ${r.teamId} gap is pace less fit`);
    }
  }
});

ok('the career: the cars the game sends to a race carry the traits of the perf the car screens read', () => {
  const st = G.newGame({ manager: { name: 'Fit Test', cc: 'gb', background: 'engineer' }, teamId: 'astonmartin', seed: 5 });
  const grid = {}; for (const id of Object.keys(st.teams)) if (st.teams[id].car) grid[id] = G.teamPerf(st, id);
  const es = G.entries(st);
  assert.ok(es.length >= 22);
  for (const e of es) {
    const tr = SIM.trackFit(grid[e.teamId], 'barcelona', { grid, driverTyre: driverTyre(e) }).car;
    for (const key of Object.keys(tr)) near(e[key], tr[key], 1e-9, `${e.driverId} ${key}`);
  }
});

ok('a season: fit against the car\'s own average, best and worst, and how far apart they are', () => {
  const spreads = [];
  for (const id of Object.keys(GRID)) {
    const s = SIM.trackFitSeason(GRID[id], SEASON, { grid: GRID });
    assert.equal(s.rows.length, SEASON.length);
    near(mean(s.rows.map((r) => r.rel)), 0, 1e-4, `${id} against its own average`);
    near(s.spread, s.best.total - s.worst.total, 1e-9, `${id} spread`);
    for (const r of s.rows) assert.ok(r.total <= s.best.total && r.total >= s.worst.total);
    spreads.push(s.spread);
  }
  console.log(`      2026 grid, best circuit to worst circuit: typical car ${median(spreads).toFixed(3)} s a lap, smallest ${Math.min(...spreads).toFixed(3)}, largest ${Math.max(...spreads).toFixed(3)}`);
});

console.log(`${n} track fit checks passed`);
