// F1 Manager 26, Update 16d (section 9): practice follows the people on each car (core part). Run: node tests/fm_core_engineer-u16d.mjs
// game.js asks the people department for each car's practice terms (people.practiceStaff), hands them to the session as
// cfg.practiceFx and makes the quick practice end where the race model's hour ends on average for the same terms.
//   part 1  the quick practice against the race model for cars without terms (today's 0.34 and setupFx)
//   part 2  the same for terms set by hand on the config: elite, average and weak cars (needs a model that reads practiceFx)
//   part 3  the real people function through sessionConfig, simSession and a save round trip (needs people.practiceStaff)
//   part 4  the passing on and the sanity pass, with a stand-in people function on a copy of the tree (always runs)
//   part 5  a save with practice already run (FM_SAVE=/path/to/save.json, default /tmp/cur7.json when it exists)
// Parts that wait for another department are skipped with a line saying what is missing.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, rmSync, renameSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as G from '../js/mgr/game.js';
import * as PEOPLE from '../js/mgr/people.js';
import * as MODEL from '../js/race/model.js';
import { TEAMS } from '../js/data/season.js';
import * as SIM from '../js/sim.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
G.setStrict(true);
let n = 0; let skipped = 0;
const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const skip = (name, why) => { skipped++; console.log(`--  ${name}: SKIPPED, ${why}`); };
const REAL = typeof PEOPLE.practiceStaff === 'function';
const KEYS = ['setup', 'knowledge', 'tyreData'];
const plain = (v) => { assert.deepEqual(JSON.parse(JSON.stringify(v)), v, 'plain JSON'); return v; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function toWeekend(B, st) {
  for (let guard = 0; guard < 3000; guard++) {
    const r = B.advance(st, { maxDays: 7 });
    if (r.stop === 'weekend') return st;
    if (r.stop === 'decision') for (const m of st.inbox) m.read = true;
  }
  throw new Error('no weekend reached');
}
const fresh = (B = G, teamId = 'williams', seed = 11) => toWeekend(B, B.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer' }, teamId, seed }));
// One dry hour of practice per seed on both engines for the same config: the bars of every car, by driver.
function both(cfg0, seeds, B = G, M = MODEL) {
  const out = { model: {}, fast: {} };
  for (const seed of seeds) {
    const cfg = { ...cfg0, seed }; delete cfg.weather;
    const m = M.simulateSession(cfg); assert.equal(m.conditions || 'dry', 'dry');
    const f = B.fastSession(cfg);
    for (const [name, res] of [['model', m], ['fast', f]]) for (const [d, p] of Object.entries(res.prep)) (out[name][d] || (out[name][d] = [])).push(p);
  }
  return out;
}
const avgOf = (rows, ids, k) => mean(ids.flatMap((d) => (rows[d] || []).map((p) => p[k])));
// Seeds as the game makes them (hashed). Some of these hours are cut short by a red flag, as in the game.
const SEEDS = Array.from({ length: 12 }, (_, i) => SIM.hashSeed(2026, 'practice ' + i));

// ---------- part 1: no terms, both engines ----------
const base = fresh();
ok('without terms the quick practice ends where the race model does', () => {
  const cfg = G.sessionConfig(base, 'practice'); delete cfg.practiceFx;
  assert.ok(cfg.setupFx && Object.keys(cfg.setupFx).length === TEAMS.length, 'setupFx stays for old callers');
  const ids = cfg.entries.map((e) => e.driverId);
  const r = both(cfg, SEEDS);
  for (const k of KEYS) {
    const m = avgOf(r.model, ids, k), f = avgOf(r.fast, ids, k);
    assert.ok(Math.abs(m - f) <= 0.03, `${k}: model ${m.toFixed(3)}, quick ${f.toFixed(3)}`);
    assert.ok(f > 0.5 && f < 0.62, `${k} ${f.toFixed(3)} is where the race model's practice ends today`);
  }
  const one = G.fastSession({ ...cfg, seed: 5 });
  for (const e of cfg.entries) { const i = one.prepInfo[e.driverId]; assert.deepEqual(i.start, { setup: 0.34, knowledge: 0.34, tyreData: 0.34 }); assert.deepEqual(i.why, [], 'no reason is made up for a car without terms');
    assert.ok(Math.abs(i.yield.setup - cfg.setupFx[e.teamId]) < 0.001 && i.yield.knowledge === 1 && i.yield.tyreData === 1, 'Setup follows setupFx as before'); }
  plain(one.prepInfo);
  assert.deepEqual(G.fastSession({ ...cfg, seed: 5 }).prep, one.prep, 'the same seed gives the same bars');
  assert.equal(one.classification.length, cfg.entries.length);
  for (const p of Object.values(one.prep)) for (const k of KEYS) assert.ok(p[k] > 0.34 && p[k] <= 1);
});

// ---------- part 2: terms set by hand ----------
const TERMS = {
  elite: { start: { setup: 0.5, knowledge: 0.42, tyreData: 0.42 }, yield: { setup: 1.15, knowledge: 1.15, tyreData: 1.15 }, why: ['Race engineer 92', 'simulator level 4'], whyBy: { setup: ['Race engineer 92', 'simulator level 4'], knowledge: ['Driver feedback 90'], tyreData: ['Strategy 88'] } },
  average: { start: { setup: 0.34, knowledge: 0.34, tyreData: 0.34 }, yield: { setup: 1, knowledge: 1, tyreData: 1 }, why: ['Race engineer 70'], whyBy: { setup: ['Race engineer 70'], knowledge: [], tyreData: [] } },
  weak: { start: { setup: 0.22, knowledge: 0.28, tyreData: 0.28 }, yield: { setup: 0.85, knowledge: 0.85, tyreData: 0.85 }, why: ['Race engineer 48'], whyBy: { setup: ['Race engineer 48'], knowledge: [], tyreData: [] } },
};
{
  const cfg = G.sessionConfig(base, 'practice');
  const ids = cfg.entries.map((e) => e.driverId); const group = (d) => ['elite', 'average', 'weak'][ids.indexOf(d) % 3];
  cfg.practiceFx = Object.fromEntries(ids.map((d) => [d, JSON.parse(JSON.stringify(TERMS[group(d)]))]));
  const by = (g) => ids.filter((d) => group(d) === g);
  ok('the quick practice follows the terms: elite ends clearly above average, average above weak', () => {
    const rows = {}; for (const seed of SEEDS) { const f = G.fastSession({ ...cfg, seed }); for (const [d, p] of Object.entries(f.prep)) (rows[d] || (rows[d] = [])).push(p);
      assert.deepEqual(Object.keys(f.prepInfo).sort(), ids.slice().sort(), 'a reason for every car that has terms');
      for (const d of ids) { assert.deepEqual(f.prepInfo[d], TERMS[group(d)]); assert.notEqual(f.prepInfo[d].start, cfg.practiceFx[d].start, 'a copy, not the config object'); }
      plain(f.prepInfo); }
    for (const k of KEYS) {
      const e = avgOf(rows, by('elite'), k), a = avgOf(rows, by('average'), k), w = avgOf(rows, by('weak'), k);
      assert.ok(e > a + 0.06 && a > w + 0.06, `${k}: ${e.toFixed(3)}, ${a.toFixed(3)}, ${w.toFixed(3)}`);
    }
    for (const d of ids) for (const p of rows[d]) for (const k of KEYS) assert.ok(p[k] >= TERMS[group(d)].start[k], 'a bar never ends below where it opened');
  });
  const probe = MODEL.simulateSession({ ...cfg, seed: 3, weather: undefined });
  const reads = !!probe.prepInfo && ids.every((d) => probe.prepInfo[d].start.setup === TERMS[group(d)].start.setup);
  if (!reads) skip('elite, average and weak cars on both engines', 'the race model does not record prepInfo yet, so it does not read cfg.practiceFx');
  else ok('for elite, average and weak cars the two engines agree on average', () => {
    const r = both(cfg, SEEDS);
    for (const g of ['elite', 'average', 'weak']) for (const k of KEYS) {
      const m = avgOf(r.model, by(g), k), f = avgOf(r.fast, by(g), k);
      assert.ok(Math.abs(m - f) <= 0.03, `${g} ${k}: model ${m.toFixed(3)}, quick ${f.toFixed(3)}`);
    }
    for (const d of ids) assert.deepEqual(probe.prepInfo[d].start, TERMS[group(d)].start, 'the model opens where the terms say');
  });
}

// ---------- part 3: the real people function ----------
if (!REAL) skip('the real practice terms through a weekend', 'people.js has no practiceStaff yet');
else {
  ok('sessionConfig carries the people department\'s terms for every car, in practice only', () => {
    const st = fresh(); const before = G.serialize(st);
    const cfg = G.sessionConfig(st, 'practice');
    assert.equal(G.serialize(st), before, 'asking changes nothing');
    assert.deepEqual(G.sessionConfig(st, 'practice').practiceFx, cfg.practiceFx, 'the same answer twice');
    plain(cfg.practiceFx);
    assert.deepEqual(Object.keys(cfg.practiceFx).sort(), cfg.entries.map((e) => e.driverId).sort());
    const clampTo = (x, lo, hi) => Math.round(Math.min(hi, Math.max(lo, x)) * 1000) / 1000;
    for (const e of cfg.entries) {
      const t = cfg.practiceFx[e.driverId], raw = PEOPLE.practiceStaff(st, e.driverId);
      for (const k of KEYS) { assert.equal(t.start[k], clampTo(raw.start[k], 0.05, 0.8)); assert.equal(t.yield[k], clampTo(raw.yield[k], 0.5, 1.5)); }
      assert.ok(Array.isArray(t.why) && t.why.every((x) => typeof x === 'string' && x && !/[!\u2014]/.test(x)), JSON.stringify(t.why));
      for (const k of KEYS) assert.ok(Array.isArray(t.whyBy[k]));
    }
    assert.ok(cfg.setupFx && Object.keys(cfg.setupFx).length === TEAMS.length, 'setupFx stays for old callers');
    assert.equal(G.sessionConfig(st, 'practice').type, 'practice');
    for (const id of st.weekend.sessions.map((s) => s.id).filter((id) => id !== 'practice')) {
      const copy = G.deserialize(G.serialize(st)); G.simSession(copy, 'practice', { engine: 'fast' });
      for (const s of copy.weekend.sessions) { if (s.id === id) break; if (s.status !== 'done') G.simSession(copy, s.id, { engine: 'fast' }); }
      assert.equal(G.sessionConfig(copy, id).practiceFx, undefined, `${id} has no practice terms`);
    }
    G.bindTeams(st);
    const s = cfg.entries.map((e) => cfg.practiceFx[e.driverId].start.setup);
    console.log(`     Setup opens between ${Math.min(...s).toFixed(2)} and ${Math.max(...s).toFixed(2)}, grid average ${mean(s).toFixed(3)}`);
  });
  for (const engine of ['fast', 'model']) ok(`a simulated practice (${engine}) records the bars and the reason, and the save loads unchanged`, () => {
    const st = fresh(); const cfg = G.sessionConfig(st, 'practice');
    const res = G.simSession(st, 'practice', { engine }); assert.equal(res.engine, engine);
    {
      assert.deepEqual(Object.keys(res.prepInfo).sort(), Object.keys(res.prep).sort());
      for (const d of Object.keys(res.prep)) { assert.deepEqual(res.prepInfo[d].start, cfg.practiceFx[d].start); assert.ok(Array.isArray(res.prepInfo[d].why)); }
    }
    for (const d of Object.keys(res.prep)) assert.deepEqual(st.weekend.prep[d], res.prep[d]);
    const text = G.serialize(st); const again = G.deserialize(text);
    assert.equal(G.serialize(again), text, 'a second load is a no-op'); assert.deepEqual(JSON.parse(text), plain(st));
    const prep = JSON.stringify(again.weekend.prep);
    const next = again.weekend.sessions.find((s) => s.status === 'ready');
    G.sessionConfig(again, next.id); assert.equal(JSON.stringify(again.weekend.prep), prep, 'the recorded bars are not worked out again');
    for (const s of again.weekend.sessions) if (s.status !== 'done') G.simSession(again, s.id, { engine: 'fast' });
    assert.equal(G.finishWeekend(again).ok, true);
    G.bindTeams(base);
  });
  ok('with the real terms the two engines agree on average, and better people end higher on both', () => {
    const st = fresh(); const cfg = G.sessionConfig(st, 'practice'); const ids = cfg.entries.map((e) => e.driverId);
    const probe = MODEL.simulateSession({ ...cfg, seed: 3, weather: undefined });
    const r = probe.prepInfo && ids.every((d) => probe.prepInfo[d].start.setup === cfg.practiceFx[d].start.setup) ? both(cfg, SEEDS) : null;
    if (!r) console.log('     (the race model does not read cfg.practiceFx yet: quick engine only)');
    const rows = r ? r.fast : (() => { const o = {}; for (const seed of SEEDS) for (const [d, p] of Object.entries(G.fastSession({ ...cfg, seed }).prep)) (o[d] || (o[d] = [])).push(p); return o; })();
    const line = [];
    for (const k of KEYS) {
      const f = avgOf(rows, ids, k); line.push(`${k} ${f.toFixed(3)}${r ? ` (model ${avgOf(r.model, ids, k).toFixed(3)})` : ''}`);
      if (r) assert.ok(Math.abs(avgOf(r.model, ids, k) - f) <= 0.03, `${k}: model ${avgOf(r.model, ids, k).toFixed(3)}, quick ${f.toFixed(3)}`);
    }
    console.log('     grid average at the flag: ' + line.join(', '));
    const sorted = ids.slice().sort((a, b) => cfg.practiceFx[b].start.setup * cfg.practiceFx[b].yield.setup - cfg.practiceFx[a].start.setup * cfg.practiceFx[a].yield.setup);
    const top = sorted.slice(0, 6), bottom = sorted.slice(-6);
    if (cfg.practiceFx[top[0]].start.setup > cfg.practiceFx[bottom[5]].start.setup + 0.02) {
      assert.ok(avgOf(rows, top, 'setup') > avgOf(rows, bottom, 'setup'), 'quick: the six best-staffed cars end above the six weakest on Setup');
      if (r) assert.ok(avgOf(r.model, top, 'setup') > avgOf(r.model, bottom, 'setup'), 'model: the same');
      console.log(`     Setup at the flag, six best-staffed cars ${avgOf(rows, top, 'setup').toFixed(3)}, six weakest ${avgOf(rows, bottom, 'setup').toFixed(3)} (quick)`);
    }
    G.bindTeams(base);
  });
}

// ---------- part 4: the passing on, with a stand-in people function on a copy of the tree ----------
{
  const dir = join(tmpdir(), `fmce-u16d-${process.pid}`);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  cpSync(join(ROOT, 'js'), join(dir, 'js'), { recursive: true });
  // people.js of the copy answers practiceStaff with whatever the test hands it and is the real department for everything else
  renameSync(join(dir, 'js/mgr/people.js'), join(dir, 'js/mgr/people-real.js'));
  writeFileSync(join(dir, 'js/mgr/people.js'), [
    "export * from './people-real.js';", "import real from './people-real.js';", 'export default real;',
    'export function practiceStaff(state, driverId, opts) { return globalThis.__fmcePractice(state, driverId, opts); }', ''].join('\n'));
  const B = await import(pathToFileURL(join(dir, 'js/mgr/game.js')).href);
  const BP = await import(pathToFileURL(join(dir, 'js/mgr/people-real.js')).href);
  const BM = await import(pathToFileURL(join(dir, 'js/race/model.js')).href);
  B.setStrict(true);
  try {
    const calls = [];
    const good = (d) => JSON.parse(JSON.stringify(TERMS.average));
    globalThis.__fmcePractice = (state, driverId, opts) => { calls.push([driverId, opts]); return good(driverId); };
    const st = fresh(B);
    ok('every car on the entry list is asked for once, and the answer is passed on as it is', () => {
      const cfg = B.sessionConfig(st, 'practice');
      assert.deepEqual(calls.map((c) => c[0]), cfg.entries.map((e) => e.driverId)); assert.ok(calls.every((c) => c[1] === undefined));
      for (const e of cfg.entries) assert.deepEqual(cfg.practiceFx[e.driverId], TERMS.average);
      calls.length = 0; B.sessionConfig(st, st.weekend.sessions[1].id === 'practice' ? 'race' : 'practice');
    });
    ok('the sanity pass: bounds on the numbers, short lists of plain strings, nothing for an answer that cannot be used', () => {
      const ids = B.sessionConfig(st, 'practice').entries.map((e) => e.driverId);
      const odd = {
        [ids[0]]: { start: { setup: 0.95, knowledge: -1, tyreData: 0.4 }, yield: { setup: 3, knowledge: 0.1, tyreData: 1.2 }, why: ['a', 7, '', 'b', 'c', 'd', 'e'], whyBy: { setup: ['x'], knowledge: 'no' } },
        [ids[1]]: null,
        [ids[2]]: { start: { setup: 0.4, knowledge: 0.4, tyreData: 0.4 }, yield: { setup: 1, knowledge: 1, tyreData: 1 } },
        [ids[3]]: { start: { setup: 0.4, knowledge: 0.4, tyreData: 0.4 }, yield: { setup: 1, knowledge: 1, tyreData: 1 }, whyBy: { setup: ['only by bar'] } },
      };
      globalThis.__fmcePractice = (state, d) => (d in odd ? odd[d] : good(d));
      const cfg = B.sessionConfig(st, 'practice');
      assert.deepEqual(cfg.practiceFx[ids[0]], { start: { setup: 0.8, knowledge: 0.05, tyreData: 0.4 }, yield: { setup: 1.5, knowledge: 0.5, tyreData: 1.2 }, why: ['a', 'b', 'c', 'd'], whyBy: { setup: ['x'], knowledge: [], tyreData: [] } });
      assert.equal(cfg.practiceFx[ids[1]], undefined, 'no terms for a driver the people department has none for');
      assert.deepEqual(cfg.practiceFx[ids[2]].why, []); assert.deepEqual(cfg.practiceFx[ids[3]].why, ['only by bar']);
      const f = B.fastSession(cfg);
      assert.deepEqual(f.prepInfo[ids[1]].start, { setup: 0.34, knowledge: 0.34, tyreData: 0.34 }); assert.deepEqual(f.prepInfo[ids[1]].why, []); assert.deepEqual(f.prepInfo[ids[0]].start, cfg.practiceFx[ids[0]].start);
      assert.ok(f.prep[ids[1]].setup > 0.34, 'a car without terms runs as before');
      // an answer with a number missing is a fault of the department: loud in strict mode, ignored in the game
      for (const bad of [{ start: { setup: NaN, knowledge: 0.3, tyreData: 0.3 }, yield: { setup: 1, knowledge: 1, tyreData: 1 } }, { start: { setup: 0.3, knowledge: 0.3, tyreData: 0.3 } }, 'yes', { start: { setup: 0.3, knowledge: 0.3, tyreData: 0.3 }, yield: { setup: 1, knowledge: '1', tyreData: 1 } }]) {
        globalThis.__fmcePractice = (state, d) => (d === ids[4] ? bad : good(d));
        assert.throws(() => B.sessionConfig(st, 'practice'), /practiceStaff/);
        B.setStrict(false); const c = B.sessionConfig(st, 'practice'); B.setStrict(true);
        assert.equal(c.practiceFx[ids[4]], undefined); assert.equal(Object.keys(c.practiceFx).length, ids.length - 1);
      }
      globalThis.__fmcePractice = () => { throw new Error('boom'); };
      assert.throws(() => B.sessionConfig(st, 'practice'), /boom/);
      B.setStrict(false); const quiet = B.sessionConfig(st, 'practice'); B.setStrict(true);
      assert.equal(quiet.practiceFx, undefined, 'no field at all when nothing can be used'); assert.ok(quiet.setupFx);
      assert.ok(Object.values(B.fastSession(quiet).prepInfo).every((i) => i.start.setup === 0.34 && !i.why.length));
    });
    ok('a rookie in the player\'s car is asked for with the seat he takes; what is recorded stays with the result', () => {
      let c = null, rookie = null;
      for (const t of TEAMS) { const x = B.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer' }, teamId: t.id, seed: 26 }); const el = BP.rookieOutings(x, t.id).eligible; if (el.length) { c = x; rookie = el[0]; break; } }
      assert.ok(c, 'a team with a rookie who may drive in practice');
      const car = B.lineup(c, c.teamId)[1]; assert.equal(BP.planRookieOuting(c, rookie, { car }).ok, true);
      for (const m of c.inbox) m.read = true; toWeekend(B, c);
      const asked = [];
      globalThis.__fmcePractice = (state, d, opts) => { asked.push([d, opts]); const t = good(d); if (d === rookie) t.why = ['seat ' + (opts && opts.seat)]; return t; };
      const cfg = B.sessionConfig(c, 'practice');
      assert.deepEqual(asked.find((a) => a[0] === rookie)[1], { seat: car }); assert.ok(!asked.some((a) => a[0] === car), 'the race driver sits out');
      assert.ok(asked.filter((a) => a[0] !== rookie).every((a) => a[1] === undefined));
      assert.deepEqual(cfg.practiceFx[rookie].why, ['seat ' + car]);
      const res = B.simSession(c, 'practice', { engine: 'fast' });
      assert.deepEqual(res.prepInfo[rookie].why, ['seat ' + car]); assert.ok(!(car in res.prepInfo));
      assert.ok(c.weekend.prep[car] && !c.weekend.prep[rookie], 'the bars belong to the car');
      const text = B.serialize(c); assert.equal(B.serialize(B.deserialize(text)), text);
      assert.deepEqual(B.deserialize(text).weekend.sessions[0].result.prepInfo, res.prepInfo);
    });
    ok('a live result with prepInfo is recorded with it, one without is recorded without', () => {
      globalThis.__fmcePractice = (state, d) => good(d);
      for (const withInfo of [true, false]) {
        const s2 = fresh(B, 'haas', 7); const cfg = B.sessionConfig(s2, 'practice');
        const live = B.fastSession(cfg); if (!withInfo) delete live.prepInfo;
        B.applyResult(s2, 'practice', live);
        const kept = s2.weekend.sessions.find((s) => s.id === 'practice').result;
        assert.equal(!!kept.prepInfo, withInfo); if (withInfo) assert.deepEqual(kept.prepInfo, live.prepInfo);
        assert.deepEqual(JSON.parse(B.serialize(s2)), plain(s2));
      }
    });
  } finally { delete globalThis.__fmcePractice; rmSync(dir, { recursive: true, force: true }); G.bindTeams(base); }
}

// ---------- part 5: a save with practice already run ----------
{
  const file = process.env.FM_SAVE || (existsSync('/tmp/cur7.json') ? '/tmp/cur7.json' : null);
  if (!file || !existsSync(file)) skip('a save with practice already run', 'no save given (FM_SAVE=/path/to/save.json)');
  else ok(`${file}: the weekend in progress keeps its recorded practice`, () => {
    const text = readFileSync(file, 'utf8'); const raw = JSON.parse(text); const rawState = raw.state ? (typeof raw.state === 'string' ? JSON.parse(raw.state) : raw.state) : raw;
    const st = G.deserialize(text);
    const once = G.serialize(st); const again = G.deserialize(once); assert.equal(G.serialize(again), once, 'a second load is a no-op');
    assert.ok(st.weekend, 'a weekend is open'); const pr = st.weekend.sessions.find((s) => s.id === 'practice');
    assert.equal(pr.status, 'done'); assert.deepEqual(st.weekend.prep, rawState.weekend.prep, 'the recorded bars are untouched by the load');
    assert.deepEqual(pr.result, rawState.weekend.sessions.find((s) => s.id === 'practice').result, 'and so is the recorded result');
    assert.equal(pr.result.prepInfo, undefined, 'no reason is made up for a session run before this update');
    const next = st.weekend.sessions.find((s) => s.status === 'ready'); assert.ok(next && next.id !== 'practice');
    const cfg = G.sessionConfig(st, next.id);
    assert.equal(cfg.practiceFx, undefined); assert.deepEqual(cfg.prep, rawState.weekend.prep, 'the next session reads the recorded bars');
    assert.equal(G.serialize(st), once, 'asking for the next session changes nothing');
    console.log(`     ${st.date}, round ${st.weekend.round}, next session ${next.id}; bars of ${Object.keys(st.weekend.prep).length} cars kept`);
    G.bindTeams(base);
  });
}

console.log(`\n${n} tests passed${skipped ? `, ${skipped} skipped` : ''}`);
