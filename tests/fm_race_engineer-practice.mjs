// F1 Manager 26, Update 16 section 9: practice follows the people on each car.
// config.practiceFx[driverId] = { start, yield, why, whyBy } says where a car's three bars open and what a lap adds to them.
// These checks hold the model to it, hold the grid average where it was, and tie the fast path's helper to the model.
// Run: node tests/fm_race_engineer-practice.mjs
import assert from 'node:assert/strict';
import * as SIM from '../js/sim.js';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import WK from '../js/race/weekend.js';
import { simulateSession, createRace, config, car, mean } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a.toFixed(3)} against ${b.toFixed(3)} (tolerance ${tol})`);
const KEYS = ['setup', 'knowledge', 'tyreData'], NAME = { setup: 'Setup', knowledge: 'Track', tyreData: 'Tyre data' };
const f3 = (x) => x.toFixed(3), line = (p) => KEYS.map((k) => `${NAME[k]} ${f3(p[k])}`).join(', ');
const avg = (rows) => Object.fromEntries(KEYS.map((k) => [k, mean(rows.map((r) => r[k]))]));
const practice = (o = {}) => { const c = config({ type: 'practice', ...o }); delete c.laps; return c; };
const level = (s, k, t, y, why = ['test']) => ({ start: { setup: s, knowledge: k, tyreData: t }, yield: { setup: y, knowledge: y, tyreData: y }, why, whyBy: { setup: why, knowledge: ['track'], tyreData: ['tyres'] } });
// the three staff levels of the brief: the best on the grid, the grid average, the weakest
const LEVELS = { elite: level(0.50, 0.42, 0.42, 1.15), average: level(0.34, 0.34, 0.34, 1), weak: level(0.22, 0.26, 0.26, 0.85) };
const CIRCUITS = ['monza', 'silverstone', 'monaco', 'sakhir'];
const everyCar = (fx) => (c) => { c.practiceFx = Object.fromEntries(c.entries.map((e) => [e.driverId, typeof fx === 'function' ? fx(e) : fx])); return c; };
const hour = (make, circuits = CIRCUITS, seeds = [1, 2]) => { const rows = []; for (const circuitId of circuits) for (const seed of seeds) { const res = simulateSession(make(practice({ circuitId, seed }))); for (const id in res.prep) rows.push({ id, ...res.prep[id] }); } return rows; };

// today's grid average: no staff entry at all, every car opens at 0.34 with yield 1
const BASE = avg(hour((c) => c));

ok('without staff numbers nothing changes: 0.34 on every bar, the Setup yield from setupFx, and the result says so', () => {
  const c = practice({ circuitId: 'silverstone', seed: 4 }); c.setupFx = { ferrari: 1.08 };
  const race = createRace(c), snap = race.snapshot();
  for (const o of snap.cars) { assert.deepEqual(o.q.prepStart, { setup: 0.34, knowledge: 0.34, tyreData: 0.34 }); assert.deepEqual(o.q.prep, o.q.prepStart); assert.deepEqual(o.q.prepWhy, []); }
  const res = simulateSession(c);
  assert.deepEqual(Object.keys(res.prepInfo).sort(), Object.keys(res.prep).sort());
  assert.deepEqual(res.prepInfo.leclerc, { start: { setup: 0.34, knowledge: 0.34, tyreData: 0.34 }, yield: { setup: 1.08, knowledge: 1, tyreData: 1 }, why: [], whyBy: { setup: [], knowledge: [], tyreData: [] } });
  assert.equal(res.prepInfo.norris.yield.setup, 1);
  const q = createRace(config({ type: 'quali', circuitId: 'silverstone' })).snapshot().cars[0].q;
  assert.equal(q.prepStart, undefined); assert.equal(q.prep, null);
});

ok('a car opens where its people put it: the snapshot and the result carry the start and the reason, per driver', () => {
  const c = practice({ circuitId: 'silverstone', seed: 4 });
  c.practiceFx = { leclerc: level(0.46, 0.38, 0.36, 1.1, ['Chris Cronin 88', 'simulator level 3']), hamilton: level(0.25, 0.3, 0.31, 0.9, ['Peter Bonnington 93']) };
  const before = JSON.stringify(c.practiceFx), race = createRace(c);
  const a = race.snapshot().cars.find((o) => o.driverId === 'leclerc').q, b = race.snapshot().cars.find((o) => o.driverId === 'hamilton').q, r = race.snapshot().cars.find((o) => o.driverId === 'norris').q;
  assert.deepEqual(a.prepStart, { setup: 0.46, knowledge: 0.38, tyreData: 0.36 }); assert.deepEqual(a.prep, a.prepStart); assert.deepEqual(a.prepWhy, ['Chris Cronin 88', 'simulator level 3']);
  assert.deepEqual(b.prepStart, { setup: 0.25, knowledge: 0.3, tyreData: 0.31 }); assert.deepEqual(b.prepWhy, ['Peter Bonnington 93']);
  assert.deepEqual(r.prepStart, { setup: 0.34, knowledge: 0.34, tyreData: 0.34 });            // a car without an entry: as before
  let sent = 0; while (!race.done) { race.step(1); if (!sent && race.command({ type: 'programme', driverId: 'leclerc', programme: 'raceSim' })) sent = 1; }
  const res = race.finish();
  assert.deepEqual(res.prep.hamilton, { setup: 0.25, tyreData: 0.31, knowledge: 0.3 }); assert.deepEqual(res.prepInfo.hamilton.start, b.prepStart);   // a car that stayed in the garage keeps the bars it opened with
  assert.deepEqual(Object.keys(res.prepInfo).sort(), Object.keys(res.prep).sort()); assert.equal(Object.keys(res.prep).length, res.classification.length);
  assert.deepEqual(res.prepInfo.leclerc.start, a.prepStart); assert.deepEqual(res.prepInfo.leclerc.why, ['Chris Cronin 88', 'simulator level 3']);
  assert.deepEqual(res.prepInfo.leclerc.whyBy, { setup: ['Chris Cronin 88', 'simulator level 3'], knowledge: ['track'], tyreData: ['tyres'] });
  assert.deepEqual(res.prepInfo.leclerc.yield, { setup: 1.1, knowledge: 1.1, tyreData: 1.1 });
  assert.deepEqual(race.snapshot().cars.find((o) => o.driverId === 'leclerc').q.prepStart, a.prepStart, 'the start does not move during the session');
  for (const k of KEYS) assert.ok(res.prep.leclerc[k] > res.prepInfo.leclerc.start[k], `leclerc ${k} grew`);
  assert.equal(JSON.stringify(c.practiceFx), before, 'the config is not written to');
  // numbers that make no sense are held to a sane range, and what is missing counts as average
  const odd = WK.practiceStart({ practiceFx: { x: { start: { setup: 7, knowledge: -1, tyreData: NaN }, yield: { setup: 9, knowledge: 0 }, why: 'no' } }, setupFx: { t: 1.05 } }, 'x', 't');
  assert.deepEqual(odd.start, { setup: 0.8, knowledge: 0, tyreData: 0.34 }); assert.deepEqual(odd.yield, { setup: 1.5, knowledge: 0.5, tyreData: 1 }); assert.deepEqual(odd.why, []);
});

ok('the yield counts on all three bars, lap for lap, and for the one driver only', () => {
  const run = (fx, programme, id = 'leclerc') => {
    const c = practice({ circuitId: 'silverstone', seed: 9 }); c.practiceFx = fx;
    const race = createRace(c), k = car(race, id); let sent = 0;
    while (!race.done && race.t < 1500) { race.step(1); if (k.q.pub.state === 'garage' && sent < 2 && race.command({ type: 'programme', driverId: id, programme })) sent++; }
    return { prep: { ...k.q.prep }, laps: k.q.laps, mate: { ...car(race, 'hamilton').q.prep } };
  };
  const flat = level(0.34, 0.34, 0.34, 1);
  for (const [programme, key] of [['setup', 'setup'], ['qualiSim', 'knowledge'], ['tyreData', 'tyreData']]) {
    const base = run({ leclerc: flat }, programme), up = run({ leclerc: level(0.34, 0.34, 0.34, 1.15) }, programme), down = run({ leclerc: level(0.34, 0.34, 0.34, 0.85) }, programme);
    assert.ok(base.laps >= 2 && base.laps === up.laps && base.laps === down.laps, `${programme}: the same laps (${base.laps}, ${up.laps}, ${down.laps})`);
    // the same laps with 15 percent more a lap: the gain is close to 15 percent up (a little less, the bar fills more slowly as it rises)
    const g0 = base.prep[key] - 0.34, gu = up.prep[key] - 0.34, gd = down.prep[key] - 0.34;
    assert.ok(gu / g0 > 1.1 && gu / g0 <= 1.15 + 1e-9 && gd / g0 < 0.9 && gd / g0 >= 0.85 - 1e-9, `${programme} ${key}: gain ${f3(gd)}, ${f3(g0)}, ${f3(gu)}`);
    assert.deepEqual(up.mate, base.mate, 'the other car of the team is not touched');
  }
  // exactly the rule: one lap adds yield x staff x (1.25 - bar), at most the whole yield
  const one = run({ leclerc: level(0.5, 0.42, 0.42, 1.15) }, 'setup'); let v = 0.5; for (let i = 0; i < one.laps; i++) v += WK.PROGRAMMES.setup.yield.setup * 1.15 * Math.min(1, Math.max(0.2, 1.25 - v));
  near(one.prep.setup, v, 1e-9, 'setup after two setup runs');
});

ok('a simulated hour: elite staff end clearly ahead of average, average clearly ahead of weak, on every bar', () => {
  const out = {}; for (const name in LEVELS) out[name] = avg(hour(everyCar(LEVELS[name])));
  for (const k of KEYS) assert.ok(out.elite[k] > out.average[k] + 0.06 && out.average[k] > out.weak[k] + 0.06, `${k}: ${f3(out.weak[k])}, ${f3(out.average[k])}, ${f3(out.elite[k])}`);
  assert.ok(out.elite.setup > 0.68 && out.elite.setup < 0.75 && out.weak.setup > 0.40 && out.weak.setup < 0.47, `Setup: elite ${f3(out.elite.setup)}, weak ${f3(out.weak.setup)}`);
  for (const k of KEYS) near(out.average[k], BASE[k], 0.005, `average staff against no staff numbers, ${k}`);
  // the helper the fast path uses says the same as the model, level by level
  for (const name in LEVELS) { const ex = WK.practiceExpect(LEVELS[name]); for (const k of KEYS) near(ex[k], out[name][k], 0.02, `practiceExpect, ${name} ${k}`); }
  for (const k of KEYS) near(WK.practiceExpect(null)[k], BASE[k], 0.01, `practiceExpect with no staff numbers, ${k}`);
  // what the difference is worth on Sunday
  const pe = (p) => WK.prepEffect(p), lap = SIM.circuitInfo('silverstone').lap, sec = (a, b) => (pe(b).pace - pe(a).pace) * lap;
  console.log(`      elite   ${line(out.elite)}\n      average ${line(out.average)}\n      weak    ${line(out.weak)}`);
  console.log(`      at Silverstone elite against average is worth ${f3(sec(out.elite, out.average))} s a lap and ${((pe(out.average).wear - pe(out.elite).wear) * 100).toFixed(1)}% less tyre wear; average against weak ${f3(sec(out.average, out.weak))} s and ${((pe(out.weak).wear - pe(out.average).wear) * 100).toFixed(1)}%`);
  assert.ok(sec(out.elite, out.weak) > 0.04 && sec(out.elite, out.weak) < 0.12, 'elite against weak: between 0.04 and 0.12 s a lap');
});

ok('the grid average stays where it was: a grid of mixed staff centred on the average ends within 0.02 of today on every bar', () => {
  // 22 cars from the weakest to the best: starts and yields spread as on a real grid, means 0.34 and 1.00
  const z = (i, m) => (m <= 1 ? 0 : (i / (m - 1)) * 2 - 1), skew = (t) => (t > 0 ? 0.16 * t : 0.12 * t) - 0.01;      // best +0.15, weakest -0.13, mean 0
  const mixed = (c) => { const m = c.entries.length; c.practiceFx = Object.fromEntries(c.entries.map((e, i) => { const t = z((i * 7) % m, m); return [e.driverId, level(0.34 + skew(t), 0.34 + 0.08 * t, 0.34 + 0.08 * t, 1 + 0.15 * t)]; })); return c; };
  const probe = mixed(practice({})), fx = Object.values(probe.practiceFx);
  near(mean(fx.map((x) => x.start.setup)), 0.34, 0.003, 'mean Setup start of the mixed grid'); near(mean(fx.map((x) => x.yield.setup)), 1, 0.003, 'mean yield of the mixed grid');
  const rows = hour(mixed), got = avg(rows);
  for (const k of KEYS) near(got[k], BASE[k], 0.02, `grid average, ${k}`);
  const lo = Math.min(...rows.map((r) => r.setup)), hi = Math.max(...rows.map((r) => r.setup));
  assert.ok(hi - lo > 0.25, `Setup runs from ${f3(lo)} to ${f3(hi)}`);
  console.log(`      today ${line(BASE)}; mixed grid ${line(got)}; Setup from ${f3(lo)} to ${f3(hi)}`);
});

ok('a practice hour run well by hand still beats the simulated hour, by a little, at every staff level', () => {
  const busy = ['setup', 'raceSim', 'setup', 'qualiSim', 'tyreData', 'setup', 'qualiSim', 'raceSim'];
  for (const name in LEVELS) {
    const sim = [], live = [];
    for (const circuitId of ['silverstone', 'sakhir']) {
      const mk = () => everyCar(LEVELS[name])(practice({ circuitId, seed: 2 }));
      const res = simulateSession(mk()); sim.push(res.prep.leclerc, res.prep.hamilton);
      const race = createRace(mk()), sent = { leclerc: 0, hamilton: 0 };
      while (!race.done) { race.step(1); for (const id of ['leclerc', 'hamilton']) if (car(race, id).q.pub.state === 'garage' && sent[id] < busy.length && race.command({ type: 'programme', driverId: id, programme: busy[sent[id]] })) sent[id]++; }
      const r = race.finish(); live.push(r.prep.leclerc, r.prep.hamilton);
    }
    const a = avg(sim), b = avg(live), sum = (p) => p.setup + p.knowledge + p.tyreData;
    assert.ok(sum(b) > sum(a) + 0.05 && b.setup > a.setup && b.setup - a.setup < 0.2, `${name}: simulated ${line(a)}; by hand ${line(b)}`);
    console.log(`      ${name.padEnd(7)} simulated ${line(a)}; by hand ${line(b)}`);
  }
});

ok('rain: a wet hour teaches half as much a lap, and the helper follows', () => {
  const dry = WK.practiceExpect(LEVELS.average), wet = WK.practiceExpect(LEVELS.average, { wet: true });
  for (const k of KEYS) { assert.ok(wet[k] < dry[k] && wet[k] > 0.34, `${k}: ${wet[k]} wet, ${dry[k]} dry`); near((wet[k] - 0.34) / (dry[k] - 0.34), 0.55, 0.08, `${k}, wet gain against dry`); }
  const elite = WK.practiceExpect(LEVELS.elite, { wet: true }), weak = WK.practiceExpect(LEVELS.weak, { wet: true });
  for (const k of KEYS) assert.ok(elite[k] > wet[k] && wet[k] > weak[k]);
});

ok('through the game: every car gets its own people, the grid is centred, both engines agree, and a weekend under way keeps its prep', () => {
  const st = G.newGame({ manager: { name: 'Practice Test', cc: 'gb', background: 'engineer' }, teamId: 'astonmartin', seed: 5 });
  if (!st.weekend) G.startWeekend(st);
  const cfg = G.sessionConfig(st, 'practice');
  assert.ok(cfg.practiceFx, 'sessionConfig passes practiceFx');
  const ids = cfg.entries.map((e) => e.driverId);
  for (const id of ids) { const x = cfg.practiceFx[id]; assert.ok(x && x.start && x.yield && Array.isArray(x.why) && x.why.length >= 1 && x.why.length <= 3, `${id} has start, yield and why`); for (const w of x.why) assert.ok(typeof w === 'string' && w.length <= 40 && !/[—!.]$|—|!/.test(w), `${id}: "${w}"`); }
  for (const k of KEYS) { near(mean(ids.map((id) => cfg.practiceFx[id].start[k])), 0.34, 0.005, `grid mean start, ${k}`); near(mean(ids.map((id) => cfg.practiceFx[id].yield[k])), 1, 0.01, `grid mean yield, ${k}`); }
  const s = ids.map((id) => cfg.practiceFx[id].start.setup), y = ids.map((id) => cfg.practiceFx[id].yield.setup);
  assert.ok(Math.max(...s) >= 0.44 && Math.max(...s) <= 0.56 && Math.min(...s) >= 0.18 && Math.min(...s) <= 0.28, `Setup starts from ${Math.min(...s)} to ${Math.max(...s)}`);
  assert.ok(Math.max(...y) >= 1.08 && Math.max(...y) <= 1.2 && Math.min(...y) >= 0.8 && Math.min(...y) <= 0.94, `Setup yields from ${Math.min(...y)} to ${Math.max(...y)}`);
  assert.equal(cfg.setupFx && typeof cfg.setupFx[st.teamId], 'number', 'setupFx is still there for old callers');
  assert.equal(G.sessionConfig(st, 'quali').practiceFx, undefined, 'practice only');
  // the model on the game's own numbers against the same sessions as the game ran them before the update (setupFx only): the grid average holds
  const rows = [], old = [];
  for (let i = 0; i < 4; i++) {
    const c = { ...cfg, seed: SIM.hashSeed(cfg.seed, 'again', i), weather: { actual: { keys: [[-0.3, 0], [1.5, 0]] } } };
    const res = simulateSession(c); for (const id in res.prep) rows.push(res.prep[id]);
    const was = simulateSession({ ...c, practiceFx: undefined }); for (const id in was.prep) old.push(was.prep[id]);
  }
  const got = avg(rows), before = avg(old);
  for (const k of KEYS) near(got[k], before[k], 0.02, `career grid average at ${cfg.circuitId}, ${k}`);
  const lo = Math.min(...rows.map((r) => r.setup)), hi = Math.max(...rows.map((r) => r.setup));
  assert.ok(hi - lo > 0.2, `Setup at the flag runs from ${f3(lo)} to ${f3(hi)}`);
  // the fast path: same start, and over a dozen weekends the same mean as the helper that is tied to the model above
  const fastRows = []; let fast = null;
  for (let i = 0; i < 12; i++) { const twin = G.deserialize(G.serialize(st)); twin.weekend.seed = SIM.hashSeed(st.weekend.seed, 'twin', i); fast = G.simSession(twin, 'practice', { engine: 'fast' }); fastRows.push(...Object.values(fast.prep)); }
  assert.equal(fast.engine, 'fast'); assert.ok(fast.prepInfo, 'the fast result records start and reason');
  for (const id of Object.keys(fast.prep)) { assert.deepEqual(fast.prepInfo[id].start, WK.practiceStart(cfg, id, null).start, `${id}: the fast path opens where the model opens`); assert.deepEqual(fast.prepInfo[id].why, cfg.practiceFx[id].why); }
  const fa = avg(fastRows), want = avg(ids.map((id) => WK.practiceExpect(cfg.practiceFx[id])));
  for (const k of KEYS) { near(fa[k], want[k], 0.02, `fast path against the model's expectation, grid mean ${k}`); near(got[k], want[k], 0.03, `model against its expectation, grid mean ${k}`); }
  // the recorded prep is what the rest of the weekend reads, whatever happens to the staff afterwards
  const live = G.deserialize(G.serialize(st)); const res = G.simSession(live, 'practice');
  assert.equal(res.engine, 'model'); const rec = JSON.stringify(live.weekend.prep);
  const again = G.deserialize(G.serialize(live));
  assert.equal(JSON.stringify(again.weekend.prep), rec, 'a save and a load leave the recorded prep alone');
  assert.deepEqual(G.sessionConfig(again, 'quali').prep, again.weekend.prep);
  assert.deepEqual(again.weekend.sessions.find((x) => x.id === 'practice').result.prepInfo, res.prepInfo, 'the start and the reason of the day are kept with the result');
  const mine = S.lineup ? S.lineup(st, st.teamId) : cfg.playerDrivers;
  console.log(`      ${cfg.circuitId}: career grid before ${line(before)}; now ${line(got)} (Setup from ${f3(lo)} to ${f3(hi)}); fast path ${line(fa)}`);
  for (const id of cfg.playerDrivers || mine) console.log(`      ${id}: starts ${line(cfg.practiceFx[id].start)}; ${cfg.practiceFx[id].why.join(', ')}; ended ${line(res.prep[id])}`);
});

console.log(`${n} practice checks passed`);
