// fm_car_dept: update 16, track fit and the technical leader's effect on the car.
//   node tests/fm_car_dept-u16.mjs
// Parts:
//   1. the fit of every car at every circuit is the sim's own (SIM.trackFitGrid): same numbers, same ranks, parts add up
//   2. the fit object the shell draws its chip from: shape, levels, null safety
//   3. the Track fit view: character, rounds, best and worst, the rounds already run next to their results
//   4. what a project does circuit by circuit comes from the sim before and after
//   5. the technical leader: the targets of the spec at the team he works for, nothing at a team without him
//   6. view functions leave the career alone, draw no random numbers, and a save loads unchanged
//   7. the user's career (/tmp/cur6.json), when the file is there
//   8. hard rules in the files of this update
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import * as DEV from '../js/mgr/car/dev.js';
import * as FIT from '../js/mgr/car/fit.js';
import * as P from '../js/mgr/people.js';
import * as SIM from '../js/sim.js';
import { unregisterTeam } from '../js/data/season.js';

const USER_SAVE = '/tmp/cur6.json';
const clone = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol + 1e-9, `${msg}: ${a} against ${b}`);
const log = (...a) => console.log(...a);
const notRun = [];
const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Test', cc: 'gb', background: 'engineer' }, teamId, seed }); };
const rawOf = (file) => { const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw); return j.state ? (typeof j.state === 'string' ? j.state : JSON.stringify(j.state)) : raw; };
const loadSave = (file) => { unregisterTeam(); return G.deserialize(rawOf(file)); };
const BAD_COPY = /[\u2014\u2013!]|undefined|NaN|null/;
const texts = (o, out = []) => { if (typeof o === 'string') out.push(o); else if (o && typeof o === 'object') for (const k in o) texts(o[k], out); return out; };

// the grid the race sees, built here the way js/mgr/game.js entries() builds it
function raceGrid(state) {
  const diff = ((state.settings && state.settings.difficulty != null ? state.settings.difficulty : 50) - 50) * 0.04; const out = {};
  for (const id of S.gridIds(state)) { const p = G.teamPerf(state, id); out[id] = { pace: p.pace + (S.isPlayer(state, id) ? 0 : diff), reliability: p.reliability, power: p.power, aero: p.aero, tyreWear: p.tyreWear }; }
  return out;
}

function checkFits(state, tag) {
  const grid = raceGrid(state); const ids = Object.keys(grid); const cal = state.calendar;
  const termIds = SIM.FIT_TERMS.map((t) => t.id);
  // the sim, straight
  const sim = {}; for (const c of cal) if (!sim[c.circuit]) { const rows = SIM.trackFitGrid(grid, c.circuit); sim[c.circuit] = {}; for (const r of rows) sim[c.circuit][r.teamId] = r; }
  for (const id of ids) {
    const fits = C.trackFits(state, id);
    assert.equal(Object.keys(fits).length, new Set(cal.map((c) => c.circuit)).size, `${tag} ${id}: one fit per circuit`);
    const mean = cal.reduce((a, c) => a + sim[c.circuit][id].fit, 0) / cal.length;
    let sum = 0;
    for (const c of cal) {
      const f = fits[c.circuit]; const r = sim[c.circuit][id];
      near(f.delta, r.fit - mean, 0.0006, `${tag} ${id} ${c.circuit}: the fit is the sim's, against the car's own average`);
      assert.equal(f.rank, r.rank, `${tag} ${id} ${c.circuit}: rank from the sim`);
      assert.equal(f.of, ids.length, `${tag}: of the cars that race`);
      near(f.gap, r.gap, 0.0006, `${tag} ${id} ${c.circuit}: gap from the sim`);
      assert.deepEqual(f.parts.map((x) => x.id), termIds, `${tag}: the sim's own terms, in its order`);
      near(f.parts.reduce((a, x) => a + x.sec, 0), f.delta, 0.0016, `${tag} ${id} ${c.circuit}: the causes add up to the fit`);
      for (const x of f.parts) { const m = cal.reduce((a, cc) => a + (sim[cc.circuit][id].by[x.id] || 0), 0) / cal.length; near(x.sec, (r.by[x.id] || 0) - m, 0.0006, `${tag} ${id} ${c.circuit} ${x.id}`); }
      sum += f.delta;
    }
    near(sum / cal.length, 0, 0.001, `${tag} ${id}: a car's fits average zero over its own calendar`);
  }
  // one circuit: the sim's fit is zero on average over the grid (a circuit suits one car at the cost of another)
  for (const c of cal) near(ids.reduce((a, id) => a + sim[c.circuit][id].fit, 0) / ids.length, 0, 0.002, `${tag} ${c.circuit}: grid average zero`);
  return { grid, ids, sim };
}

// ---------- 1 and 2: a new career ----------
{
  const st = fresh('astonmartin', 16);
  const { ids } = checkFits(st, 'new career');
  assert.equal(ids.length, 11, 'eleven cars race in 2026');
  const fits = C.trackFits(st, st.teamId);
  for (const cid in fits) {
    const f = fits[cid];
    assert.deepEqual(Object.keys(f).sort(), ['circuit', 'delta', 'deltaText', 'est', 'gap', 'label', 'level', 'nav', 'of', 'parts', 'rank', 'reason', 'round', 'tone'].sort(), 'the fields promised to the shell');
    assert.ok(['strong', 'level', 'weak'].includes(f.level));
    assert.equal(f.label, { strong: 'Strong', level: 'Level', weak: 'Weak' }[f.level]);
    assert.equal(f.tone, { strong: 'pos', level: 'neutral', weak: 'neg' }[f.level]);
    assert.equal(f.level, f.delta >= C.FIT_BAND ? 'strong' : f.delta <= -C.FIT_BAND ? 'weak' : 'level', 'the level is the band on the number shown');
    assert.ok(f.reason && f.reason.length <= 40 && !BAD_COPY.test(f.reason) && !/\.$/.test(f.reason), `reason: ${f.reason}`);
    assert.ok(!BAD_COPY.test(f.deltaText));
    assert.equal(f.est, true);
    assert.deepEqual(f.nav, { screen: 'development', params: { tab: 'fit', circuit: cid } });
    for (const x of f.parts) assert.ok(x.label && typeof x.sec === 'number');
  }
  const first = st.calendar[0];
  assert.deepEqual(C.trackFit(st, st.teamId, first.round), fits[first.circuit], 'by round number');
  assert.deepEqual(C.trackFit(st, st.teamId, first.circuit), fits[first.circuit], 'by circuit id');
  assert.equal(C.trackFit(st, st.teamId, 'nowhere'), null);
  assert.equal(C.trackFit(st, st.teamId, null), null);
  assert.equal(C.trackFit(st, 'nobody', first.round), null);
  assert.equal(C.trackFit(null, 'haas', 1), null);
  assert.deepEqual(C.trackFits(st, 'nobody'), {});
  assert.deepEqual(C.trackFits({ teams: {} }, 'haas'), {});
  // every team has a spread worth showing, and at least one circuit either side of its average
  const spreads = ids.map((id) => { const v = Object.values(C.trackFits(st, id)).map((f) => f.delta); return Math.max(...v) - Math.min(...v); });
  assert.ok(Math.max(...spreads) > 0.15, `the widest car: ${Math.max(...spreads).toFixed(3)} s`);
  log(`1. fits are the sim's for ${ids.length} cars at ${st.calendar.length} rounds; spread ${Math.min(...spreads).toFixed(2)} to ${Math.max(...spreads).toFixed(2)} s a lap`);
  log('2. fit object: shape, levels, null safety ok');

  // ---------- 3: the view ----------
  const v = C.fitView(st, st.teamId);
  assert.ok(v && v.character && v.rounds.length === st.calendar.length);
  assert.deepEqual(v.character.rows.map((r) => r.key), ['aero', 'power', 'tyreWear', 'reliability']);
  const perf = G.teamPerf(st, st.teamId);
  for (const r of v.character.rows) {
    near(r.value, perf[r.key], 0.051, `character ${r.key} is the car's own number`);
    assert.ok(r.rank >= 1 && r.rank <= ids.length && r.avg > 0 && r.best >= r.value - 0.051);
    near(r.diff, r.value - r.avg, 0.11, `character ${r.key} against the average`);
  }
  assert.ok(v.rounds.every((r) => r.status === 'coming' || r.status === 'now'), 'nothing run in a new career');
  assert.ok(v.rounds.every((r) => !r.actual), 'no results before a race');
  assert.equal(v.best.length, 3); assert.equal(v.worst.length, 3);
  assert.ok(v.best[0].fit.delta >= v.best[2].fit.delta && v.worst[0].fit.delta <= v.worst[2].fit.delta, 'sorted from the ends');
  assert.ok(v.best[2].fit.delta >= v.worst[2].fit.delta);
  assert.ok(v.coming && v.coming.n === 7 && v.coming.rounds.length === 7 && v.coming.text, 'the next seven rounds');
  assert.ok(/drivers, set-up and the day/i.test(v.note), 'the honest note');
  for (const t of texts(v)) assert.ok(!BAD_COPY.test(t), `copy: ${t}`);
  log(`3. view: "${v.character.text}" ${v.coming.text}`);

  // ---------- 4: projects ----------
  const b = raceGrid(st); const me = st.teamId;
  let seen = 0;
  for (const spec of [{ kind: 'upgrade', part: 'rearWing', focus: 'efficiency' }, { kind: 'upgrade', part: 'rearWing', focus: 'downforce' }, { kind: 'upgrade', part: 'suspension', focus: 'tyres' }, { kind: 'upgrade', part: 'floor', focus: 'downforce' }, { kind: 'research', part: 'floor', focus: 'downforce' }]) {
    const f = DEV.forecast(st, me, spec); assert.ok(f && f.car, `forecast for ${spec.part} ${spec.focus}`);
    const pf = C.projectFit(st, me, spec, { f }); assert.ok(pf, `by circuit for ${spec.part} ${spec.focus}`); seen++;
    assert.equal(pf.rows.length, st.calendar.length);
    const d = f.car; const after = { ...b[me], pace: b[me].pace + (d.pace || 0), aero: b[me].aero + (d.aero || 0), power: b[me].power + (d.power || 0), tyreWear: b[me].tyreWear + (d.tyreWear || 0) };
    for (const r of pf.rows) {
      // the whole lap time of the car at this circuit, before and after, from the sim against the same grid
      const lap = SIM.circuitCharacter(r.circuit).lap;
      const f0 = SIM.trackFit(b[me], r.circuit, { grid: b }); const f1 = SIM.trackFit(after, r.circuit, { grid: b });
      near(r.sec, (d.pace || 0) * SIM.MODEL.CAR_K * lap + f1.total - f0.total, 0.0006, `${spec.part} ${spec.focus} at ${r.circuit}`);
      near(r.extra, r.sec - pf.mean, 0.0011, 'extra is against the project mean');
    }
    assert.ok(pf.options.length >= 1 && pf.options.filter((o) => o.chosen).length === 1, 'one chosen focus');
    assert.ok(pf.balance.text && pf.scope.text && pf.note);
    for (const t of texts(pf)) assert.ok(!BAD_COPY.test(t), `copy: ${t}`);
    if (spec.part === 'rearWing') assert.ok(spec.focus === 'efficiency' ? pf.balance.move > 0 : pf.balance.move < 0, 'a rear wing moves the balance the way its focus says');
    if (spec.focus === 'tyres') assert.ok(pf.balance.tyre > 0 && !pf.same, 'tyre care work differs by circuit');
  }
  assert.equal(seen, 5);
  // pace is worth the same share of a lap as in the sim: one point of pace against the grid moves the gap by CAR_K of the lap
  {
    const cid = st.calendar[0].circuit; const lap = SIM.circuitCharacter(cid).lap;
    const g0 = SIM.trackFitGrid(b, cid).find((r) => r.teamId === me).gap;
    const g1 = SIM.trackFitGrid({ ...b, [me]: { ...b[me], pace: b[me].pace + 1 } }, cid).find((r) => r.teamId === me).gap;
    near(Math.abs(g1 - g0), SIM.MODEL.CAR_K * lap, 0.02 * SIM.MODEL.CAR_K * lap + 0.002, 'one point of pace in the sim');
  }
  assert.equal(C.projectFit(st, me, { kind: 'reliability', part: 'gearbox' }), null, 'reliability work is the same everywhere');
  assert.equal(C.projectFit(st, me, { kind: 'chassis' }), null);
  assert.equal(C.projectFit(st, me, null), null);
  log(`4. projects by circuit agree with the sim (${seen} checked)`);
}

// ---------- 5: the technical leader ----------
{
  const st = fresh('haas', 16);
  const lead = P.techLead(st, 'astonmartin');
  assert.ok(lead && lead.gift, 'Aston Martin has a technical leader with a gift in a new career at another team');
  const ti = C.techImpact(st, 'astonmartin');
  assert.ok(ti && ti.est === true && ti.id === lead.id && ti.name === lead.name);
  const row = (k) => ti.rows.find((r) => r.key === k);
  for (const k of ['time', 'gain', 'fail', 'rel']) assert.ok(row(k) && row(k).good, `row ${k} is there and in the team's favour`);
  assert.ok(row('time').pct <= -10, `design time ${row('time').pct}% (target 10% shorter or better)`);
  assert.ok(row('gain').pct >= 8, `gain ${row('gain').pct}% (target 8% or more)`);
  assert.ok(row('fail').pct <= -18 && row('fail').pct >= -25, `failure chance ${row('fail').pct}% (target about a fifth lower)`);
  assert.ok(row('rel').pct >= 5, `reliability work ${row('rel').pct}%`);
  for (const t of texts(ti)) assert.ok(!BAD_COPY.test(t), `copy: ${t}`);
  // the rows are the forecast's own numbers with and without him
  const q1 = DEV.devQuality(st, 'astonmartin'); const q0 = DEV.devQuality(st, 'astonmartin', { without: lead.id });
  const spec = { kind: 'upgrade', part: 'floor', focus: 'downforce' };
  const f1 = DEV.forecast(st, 'astonmartin', spec, { q: q1 }); const f0 = DEV.forecast(st, 'astonmartin', spec, { q: q0 });
  assert.ok(f1 && f0, 'a floor upgrade can be forecast');
  assert.ok(f1.days <= Math.round(f0.days * 0.92), `the forecast: ${f1.days} days against ${f0.days}`);
  assert.ok(f1.failChance <= f0.failChance * 0.82 + 1e-9 && f1.failChance >= f0.failChance * 0.75, `the forecast: fail ${f1.failChance} against ${f0.failChance}`);
  assert.ok(f1.gains.aero.exp >= f0.gains.aero.exp * 1.08 - 0.011, `the forecast: gain ${f1.gains.aero.exp} against ${f0.gains.aero.exp}`);
  assert.deepEqual(DEV.forecast(st, 'astonmartin', spec), f1, 'the default forecast is the one with him');
  // a team without such a person: nothing claimed, and its numbers do not depend on the new keys
  for (const id of S.gridIds(st)) {
    const l = P.techLead(st, id); const t = C.techImpact(st, id);
    if (l && l.gift) { assert.ok(t && t.rows.length >= 4, `${id}: shown`); continue; }
    assert.ok(t == null || (!t.gift && !t.rows.some((r) => r.key === 'fail' || r.key === 'hit')), `${id}: no gift claimed`);
    const q = DEV.devQuality(st, id); assert.equal(q.gain, 1, `${id}: gain factor 1`); assert.equal(q.risk, 1, `${id}: risk factor 1`);
  }
  const gifted = S.gridIds(st).filter((id) => { const l = P.techLead(st, id); return l && l.gift; });
  assert.deepEqual(gifted, ['astonmartin'], 'one team in a new career');
  log(`5. technical leader (${ti.name}, ${ti.post}): time ${row('time').pct}%, gain +${row('gain').pct}%, failure ${row('fail').pct}%, reliability work +${row('rel').pct}%; example "${ti.example}"`);
}

// ---------- 6: views are views ----------
{
  const st = fresh('haas', 7);
  const before = JSON.stringify(st);
  C.trackFits(st, 'haas'); C.trackFit(st, 'haas', 3); C.fitView(st, 'haas'); C.fitView(st, 'ferrari'); C.techImpact(st, 'astonmartin'); C.techImpact(st, 'haas');
  C.projectFit(st, 'haas', { kind: 'upgrade', part: 'rearWing', focus: 'efficiency' }); C.projectFit(st, 'haas', { kind: 'research', part: 'floor', focus: 'downforce' });
  assert.equal(JSON.stringify(st), before, 'the career is untouched, the random stream included');
  const a = JSON.stringify(C.fitView(st, 'haas')); assert.equal(JSON.stringify(C.fitView(st, 'haas')), a, 'the same answer twice');
  // a change of the car is seen at once (the cache follows the cars)
  const d0 = C.trackFits(st, 'haas'); const st2 = clone(st);
  assert.deepEqual(C.trackFits(st2, 'haas'), d0, 'a copy of the career gives the same fits');
  // a save made now loads to the same career, and loading it again changes nothing
  const raw = G.serialize(st); unregisterTeam(); const l1 = G.deserialize(raw); const raw1 = G.serialize(l1); unregisterTeam(); const l2 = G.deserialize(raw1);
  assert.equal(JSON.stringify(l2), JSON.stringify(l1), 'a second load is a no-op');
  assert.equal(JSON.stringify(l1.teams.haas.car), JSON.stringify(st.teams.haas.car), 'the car loads unchanged');
  assert.equal(JSON.stringify(l1.rng), JSON.stringify(st.rng), 'no draws on load');
  log('6. views leave the career alone; a save loads unchanged and a second load is a no-op');
}

// ---------- 7: the user's career ----------
if (fs.existsSync(USER_SAVE)) {
  const st = loadSave(USER_SAVE); const me = st.teamId;
  assert.equal(me, 'astonmartin');
  const before = JSON.stringify(st);
  const { ids } = checkFits(st, 'user');
  assert.equal(ids.length, 12, 'twelve cars race in his 2028');
  const v = C.fitView(st, me);
  const deltas = v.rounds.map((r) => r.fit.delta); const spread = Math.max(...deltas) - Math.min(...deltas);
  assert.ok(spread > 0.10 && spread < 0.30, `spread ${spread.toFixed(3)} s`);
  assert.deepEqual(v.best.map((r) => r.circuit), ['las-vegas', 'baku', 'monza']);
  assert.deepEqual(v.worst.map((r) => r.circuit), ['lusail', 'suzuka', 'barcelona']);
  const run = v.rounds.filter((r) => r.status === 'run');
  assert.equal(run.length, 6, 'six rounds run');
  for (const r of run) { assert.ok(r.actual && r.actual.race.length === 2 && r.actual.quali.length === 2, `round ${r.round}: both cars, grid and race`); assert.ok(typeof r.actual.form === 'number'); }
  // the result shown is the one in the save
  const rec = st.results[st.season].find((x) => x.round === 5); const mine = rec.sessions.race.classification.filter((x) => x.teamId === me).map((x) => x.pos).sort((a, b) => a - b);
  assert.deepEqual(run.find((r) => r.round === 5).actual.race.map((x) => x.pos).sort((a, b) => a - b), mine, 'Montreal as it was raced');
  assert.ok(v.next && v.next.circuit === 'barcelona', 'next is Barcelona');
  const ti = C.techImpact(st, me);
  assert.ok(ti && ti.gift && /Newey/.test(ti.name) && ti.post === 'tp', 'Newey as principal heads the technical office');
  const row = (k) => ti.rows.find((r) => r.key === k);
  assert.ok(row('time').pct <= -10 && row('gain').pct >= 8 && row('fail').pct <= -18 && row('rel').good, 'the targets of the spec on his career');
  const pf = C.projectFit(st, me, { kind: 'upgrade', part: 'rearWing', focus: 'efficiency' });
  assert.ok(pf && pf.rows.length === st.calendar.length && pf.options.length === 2);
  assert.equal(JSON.stringify(st), before, 'his career is untouched by the views');
  const raw = G.serialize(st); unregisterTeam(); const again = G.deserialize(raw);
  assert.equal(JSON.stringify(again), JSON.stringify(st), 'his career, saved by this build, loads unchanged');
  log(`7. user career: ${v.character.text} Spread ${spread.toFixed(3)} s, rank ${Math.min(...v.rounds.map((r) => r.fit.rank))} to ${Math.max(...v.rounds.map((r) => r.fit.rank))} of ${ids.length}. ${ti.summary || ''}`);
} else { notRun.push(`part 7: ${USER_SAVE} is not there`); }

// ---------- 8: hard rules ----------
{
  const words = [['local', 'Storage'], ['session', 'Storage'], ['indexed', 'DB'], ['document', '.cookie']].map((w) => w.join(''));
  const files = ['js/mgr/car/fit.js', 'js/mgr/car/dev.js', 'js/mgr/car.js', 'js/ui/screens/development.js', 'tests/fm_car_dept-u16.mjs'];
  for (const f of files) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    for (const w of words) assert.ok(!src.includes(w), `${f}: storage word`);
    assert.ok(!/\b(alert|confirm|prompt)\s*\(/.test(src), `${f}: no blocking dialogs`);
    assert.ok(!src.includes(String.fromCharCode(0x2014)), `${f}: no long dashes`);
    if (f.startsWith('js/mgr/')) assert.ok(!/\b(document|window)\./.test(src), `${f}: no DOM in the logic`);
    if (f.includes('screens/')) assert.ok(!src.includes('@media'), `${f}: no media queries`);
  }
  log(`8. hard rules hold in ${files.length} files`);
}

if (notRun.length) { for (const n of notRun) log(`  not run: ${n}`); log('ok (with parts not run)'); } else log('fm_car_dept-u16: all passed');
