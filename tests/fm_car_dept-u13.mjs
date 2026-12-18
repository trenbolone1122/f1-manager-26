// fm_car_dept: update 13, car development that adds up.
//   node tests/fm_car_dept-u13.mjs
// Parts:
//   1. a new career: the day one grid is the calibrated real order, to the hundredth
//   2. the power unit: its weight, its day one gaps, the same figure on the Development and Engine screens
//   3. "where the time is": the rows add up to the gap, every row has a lever, reliability is outside the sum
//   4. returns: the label states the true gap to the best on the grid, and the forecast is the mean of what projects deliver
//   5. the chassis: a rating with a rank, next year's programme and the B specification (once a season), cancel
//   6. next year's outlook: reads only, reacts to choices, a better choice never reads worse
//   7. old careers: the five real saves and two saved in mid-season under the old model migrate once and stay put
//   8. a founded twelfth team still starts last and within reach
//   9. AI teams play by the same rules: a winter with every team's routine, the grid stays in bounds
//  10. the contract's hard rules for the files of this update
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import CAR from '../js/mgr/car.js';
import * as P from '../js/mgr/people.js';
import * as K from '../js/mgr/commercial.js';
import * as DEV from '../js/mgr/car/dev.js';
import * as MODEL from '../js/mgr/car/model.js';
import { TEAMS, teamById, unregisterTeam, CUSTOM_TEAM_ID } from '../js/data/season.js';
import { engineById } from '../js/data/paddock.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const clone = (x) => JSON.parse(JSON.stringify(x));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} against ${b}`);
const log = (...a) => console.log(...a);
const notRun = [];
const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Test', cc: 'gb', background: 'engineer' }, teamId, seed }); };
const loadText = (raw) => { unregisterTeam(); const j = JSON.parse(raw); return G.deserialize(j.state ? JSON.stringify(j.state) : raw); };
const loadSave = (file) => loadText(fs.readFileSync(file, 'utf8'));
const cars = (state) => Object.keys(state.teams).filter((id) => state.teams[id].car);
const paceOf = (state) => Object.fromEntries(cars(state).map((id) => [id, MODEL.carPerfRaw(state, id).pace]));
const orderOf = (state) => { const p = paceOf(state); return cars(state).sort((a, b) => p[b] - p[a]); };
const sec = (pace) => pace * MODEL.LAP_PCT_PER_PACE / 100 * 90;
const sum = (a) => Math.round(a.reduce((x, y) => x + y, 0) * 100) / 100;
// parts and chassis together on one attribute, without the power unit: what the split between them must leave alone
const heldBy = (car, wk, stat, attr) => Object.keys(MODEL.W[wk]).filter((k) => k !== 'pu').reduce((a, k) => a + MODEL.W[wk][k] * ((car.parts[k] && car.parts[k][stat]) || 0), 0) + ((car.trim || {})[attr] || 0);
const SPLIT = [['aero', 'aero', 'aero'], ['power', 'power', 'power'], ['tyre', 'tyre', 'tyreWear']];
const spearman = (p, q) => { const rk = (v) => v.map((x) => 1 + v.filter((y) => y > x + 1e-9).length); const a = rk(p), b = rk(q); const n = p.length, m = (n + 1) / 2; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - m) * (b[i] - m); da += (a[i] - m) ** 2; db += (b[i] - m) ** 2; } return num / Math.sqrt(da * db); };
// A chassis rating that can be believed (update 13, second pass): it follows the car. The four top teams in the chassis top five,
// Cadillac and a founded team at the bottom, Aston Martin not the best, rank correlation with pace (re-rating to come included) 0.8 or more.
function believable(st, tag) {
  const ids = cars(st); const g = C.chassisGrid(st); const full = ids.map((t) => MODEL.carPerfRaw(st, t).pace + (st.teams[t].car.owed || 0));
  const rho = spearman(full, ids.map((t) => g.by[t].rating));
  assert.ok(rho >= 0.8, `${tag}: chassis rating against pace, rank correlation ${rho.toFixed(2)}`);
  for (const t of ['mercedes', 'ferrari', 'redbull', 'mclaren']) assert.ok(g.by[t].rank <= 5, `${tag}: ${t} chassis is in the top five (${g.by[t].rank})`);
  assert.ok(g.by.cadillac.rank >= ids.length - 2, `${tag}: Cadillac chassis in the bottom three (${g.by.cadillac.rank} of ${ids.length})`);
  if (st.teams[CUSTOM_TEAM_ID] && st.teams[CUSTOM_TEAM_ID].car) assert.ok(g.by[CUSTOM_TEAM_ID].rank >= ids.length - 1, `${tag}: a founded team's chassis in the bottom two (${g.by[CUSTOM_TEAM_ID].rank})`);
  assert.ok(g.by.astonmartin.rank >= 4 && g.by.astonmartin.rank <= 9, `${tag}: Aston Martin chassis is midfield (${g.by.astonmartin.rank})`);
  assert.equal(Math.max(...ids.map((t) => g.by[t].rating)), 95, `${tag}: the best chassis reads 95`);
  const info = C.chassisView(st, 'astonmartin').info; assert.ok(/^(Good|High) return/.test(info.text), `${tag}: the Aston Martin chassis programme is a good lever (${info.text})`);
  const last = ids.find((t) => g.by[t].rank === ids.length); assert.ok(/^(Good|High) return/.test(C.chassisView(st, last).info.text), `${tag}: the worst chassis has the most to find`);
  return { rho, table: ids.sort((a, b) => g.by[a].rank - g.by[b].rank).map((t) => `${t} ${Math.round(g.by[t].rating)}`).join(', ') };
}
// Pace per team under update 13 before the parts and chassis split (the build root accepted), raw pace points. [now, with the second step]
const PACE_BEFORE_SPLIT = {
  mar26: { mercedes: [101.95, 101.95], mclaren: [95.31, 95.31], ferrari: [94.74, 95.20], redbull: [94.74, 95.12], racingbulls: [82.78, 83.16], alpine: [82.56, 82.56], astonmartin: [77.74, 82.20], audi: [78.89, 79.96], haas: [74.13, 74.59], williams: [73.28, 73.28], cadillac: [63.67, 64.13] },
  mar05: { mercedes: [100, 100], redbull: [93.00, 93.00], ferrari: [92.76, 92.76], mclaren: [92.00, 92.00], racingbulls: [81.00, 81.00], alpine: [80.58, 80.58], astonmartin: [80.24, 80.24], audi: [78.01, 78.01], haas: [72.58, 72.58], williams: [70.51, 70.51], cadillac: [62.18, 62.18] },
};
const samePace = (st, table, tag) => { for (const t of cars(st)) { const now = MODEL.carPerfRaw(st, t).pace; near(now, table[t][0], 0.1, `${tag} ${t}: pace as before the split`); near(now + (st.teams[t].car.owed || 0), table[t][1], 0.1, `${tag} ${t}: pace with the second step as before the split`); } };
function playWeekend(state) { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); for (const m of state.inbox) m.read = true; }
// plays on with every department's routine until `until(state)` is true
function play(state, until) {
  const manage = () => { for (const m of [C, P, K]) if (typeof m.autoManage === 'function') m.autoManage(state); };
  let guard = 0, since = 0; manage();
  for (;;) {
    if (until(state)) return; if (guard++ > 4000) throw new Error('play stuck');
    const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { manage(); since = 0; }
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'decision' && r.dismissed) { const o = G.jobOffers(state); G.acceptOffer(state, o[0].teamId); }
    else if (r.stop === 'weekend') playWeekend(state);
    else if (r.stop === 'seasonEnd') G.endSeason(state);
    else if (r.stop === 'newSeason') { G.startNextSeason(state); manage(); }
  }
}

// ---------- 1. day one ----------
{
  const st = fresh('haas', 26);
  for (const T of TEAMS) { if (T.custom) continue; near(MODEL.carPerfRaw(st, T.id).pace, T.perf.pace, 0.011, `${T.id} day one pace`); assert.equal(st.teams[T.id].car.rev, MODEL.CAR_REV, `${T.id} car is built under the new model`); }
  const order = orderOf(st); const real = TEAMS.filter((T) => !T.custom).sort((a, b) => b.perf.pace - a.perf.pace).map((T) => T.id);
  assert.deepEqual(order, real, 'the day one order is the calibrated order');
  log(`1. day one grid equals the calibrated one: ${order.join(', ')}`);
}

// ---------- 2. the power unit ----------
{
  near(MODEL.UNIT_PACE, 0.75, 0.001, 'one point of unit is 0.75 pace points');
  near(sec(MODEL.UNIT_PACE), 0.0405, 0.0005, 'one point of unit is 0.04 s a lap');
  near(MODEL.UNIT_PACE / (MODEL.UNIT_PACE - MODEL.UNIT.k), 2.86, 0.05, 'the unit counts close to three times what it did');
  const st = fresh('astonmartin', 26); const u = C.unitLap(st);
  assert.equal(u.best, 'mercedes'); assert.equal(u.of, 5);
  near(u.by.honda.sec, 0.83, 0.03, 'Honda on day one'); near(u.by.audi.sec, 0.46, 0.03, 'Audi on day one');
  assert.ok(u.by.ferrari.sec > 0.1 && u.by.ferrari.sec < 0.22 && u.by.redbullford.sec > 0.1 && u.by.redbullford.sec < 0.22, 'Ferrari and Red Bull Ford are a tenth or two off');
  assert.ok(u.spread >= 0.3 && u.spread <= 0.9, `best to worst is several tenths (${u.spread})`);
  // the Development screen's unit row is the same number as the Engine screen's
  const tb = C.timeBreakdown(st, 'astonmartin'); const pu = tb.rows.find((r) => r.id === 'pu');
  near(pu.toItemBest, u.by.honda.sec, 0.011, 'unit row against the Engine screen figure');
  // a better unit is that much lap time, with nothing hidden: swap the unit and the car moves by exactly the unit row
  const b = clone(st); const before = MODEL.carPerfRaw(b, 'astonmartin').pace;
  b.engines.honda.perf = clone(b.engines.mercedes.perf);
  near(sec(MODEL.carPerfRaw(b, 'astonmartin').pace - before), u.by.honda.sec, 0.011, 'a Mercedes-level Honda is worth the unit row');
  // fees are the FIA price cap, the same for every maker: the weight of the unit does not change what a supply costs
  const fees = new Set(C.engineList(st).filter((e) => e.status === 'supplier').map((e) => e.fee)); assert.equal(fees.size, 1, 'one customer price');
  log(`2. unit: ${MODEL.UNIT_PACE.toFixed(3)} pace points a point (${sec(MODEL.UNIT_PACE).toFixed(3)} s), day one gaps ${Object.entries(u.by).map(([k, v]) => `${k} ${v.sec.toFixed(2)}`).join(', ')}; customer fee ${[...fees][0]} for every maker`);
}

// ---------- 3. where the time is ----------
{
  let checked = 0;
  for (const [team, seed] of [['astonmartin', 26], ['mercedes', 3], ['cadillac', 9]]) {
    const st = fresh(team, seed); const p = paceOf(st);
    for (const id of cars(st)) {
      const tb = C.timeBreakdown(st, id); const top = Math.max(...Object.values(p));
      near(tb.toBest, sec(top - p[id]), 0.006, `${id} gap to the best car`);
      assert.equal(sum(tb.rows.map((r) => r.toBest)), tb.toBest, `${id}: rows add up to the gap to the best car`);
      assert.equal(sum(tb.rows.map((r) => r.toAhead)), tb.toAhead, `${id}: rows add up to the gap to the car ahead`);
      assert.deepEqual(tb.rows.map((r) => r.id), ['pu', 'floor', 'frontWing', 'rearWing', 'sidepods', 'suspension', 'chassis']);
      for (const r of tb.rows) { assert.ok(r.lever && r.lever.kind, `${id} ${r.id} has a lever`); assert.ok(r.itemRank >= 1 && r.itemRank <= tb.of); assert.ok(r.toItemBest >= 0); if (r.lever.kind === 'upgrade' || r.lever.kind === 'research') assert.ok(r.lever.cost > 0 && r.lever.days > 0 && r.lever.sec >= 0, `${id} ${r.id} lever has a price and a time`); }
      const ch = tb.rows.find((r) => r.id === 'chassis'); assert.equal(ch.itemRank, C.chassisView(st, id).rank, 'one chassis rank everywhere');
      assert.ok(ch.lever.next.cost > 0 && ch.lever.bspec.cost > ch.lever.next.cost, 'the chassis row carries its two levers with prices');
      assert.ok(Math.abs(tb.tyre.toBest) <= Math.abs(tb.toBest) + 0.5, 'tyre use is a part of the total');
      const R = tb.reliability; assert.ok(R.rank >= 1 && R.rank <= R.of && R.dnf >= R.bestDnf && R.dnf > 0, `${id} reliability line`);
      assert.equal(R.dnf, C.retirementsASeason(R.value, (st.calendar || []).length || 24));
      if (R.lever) assert.ok(R.lever.cost > 0);
      checked++;
    }
  }
  // the retirements figure uses the race model's own rule
  const simSrc = fs.readFileSync(path.join(ROOT, 'js/sim.js'), 'utf8'); const m = /MECH_BASE:\s*([\d.]+),\s*MECH_K:\s*([\d.]+)/.exec(simSrc); assert.ok(m, 'race model constants found');
  near(C.retirementsASeason(80, 24), Math.round(2 * 24 * (+m[1] + 0.2 * +m[2]) * 10) / 10, 0.001, 'retirements a season follow js/sim.js');
  log(`3. breakdown adds up to the hundredth for ${checked} cars; reliability line uses MECH_BASE ${m[1]}, MECH_K ${m[2]}`);
}

// ---------- 4. returns ----------
{
  const st = fresh('astonmartin', 26); const id = 'astonmartin';
  // the label is the fact: the gap it quotes is the gap to the best part of that kind on the grid
  let labels = 0;
  for (const team of ['astonmartin', 'mercedes', 'cadillac', 'ferrari']) for (const pid of C.DEV_PARTS) for (const fo of C.partById[pid].focus) {
    const f = C.forecast(st, team, { kind: 'upgrade', part: pid, focus: fo.id, intensity: 'normal', testing: 'standard' });
    const stat = f.lead; const bank = 0; const best = Math.max(...cars(st).map((x) => st.teams[x].car.parts[pid][stat])); const gap = best - st.teams[team].car.parts[pid][stat] - bank;
    near(f.leadGap, gap, 0.051, `${team} ${pid} ${fo.id}: gap in the label`);
    const ceiling = /close to the ceiling/.test(f.returnsText);
    if (!ceiling) {
      const n = gap >= 9.95 ? String(Math.round(gap)) : gap.toFixed(1);
      // the label names the rate of return against a standard project, not a size: "High return (1.29x)"
      const rate = C.returnsAt(best, best - gap, stat === 'tyre' ? 'tyre' : 'aero');
      if (gap < 0.05) assert.ok(/^Low return \(0\.55x\): the best /.test(f.returnsText), f.returnsText);
      else assert.ok(f.returnsText.includes(`${n} behind the best ${C.partById[pid].name.toLowerCase()}`), `${f.returnsText} against a gap of ${n}`);
      assert.equal(f.returnsTier, gap < 0.05 || rate < 0.625 ? 'small' : rate < 0.76 ? 'normal' : rate < 1 ? 'good' : 'large', `${team} ${pid} ${fo.id} tier`);
      assert.ok(f.returnsText.startsWith(`${{ small: 'Low return', normal: 'Fair return', good: 'Good return', large: 'High return' }[f.returnsTier]} (${C.rateText(rate)}): `), `${f.returnsText} against a rate of ${rate}`);
      assert.ok(!/gain available|Large gain|Small gain/.test(f.returnsText), 'the label does not promise a size');
    } else assert.equal(f.returnsTier, 'small');
    assert.ok(!/diminishing|normal impact/i.test(f.returnsText), 'no vague label');
    labels++;
  }
  // further behind finds more and costs less
  assert.ok(C.returnsAt(100, 70, 'aero') > C.returnsAt(100, 95, 'aero') && C.returnsAt(100, 100, 'aero') === C.RETURNS.front && C.returnsAt(100, 0, 'aero') === C.RETURNS.max);
  const fa = C.forecast(st, 'cadillac', { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  const fm = C.forecast(st, 'mercedes', { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'standard' });
  assert.ok(fa.returns > fm.returns, 'the last car gets more from a floor than the first');
  // the forecast is the mean of what the project delivers (failures included)
  const spec = { kind: 'upgrade', part: 'floor', focus: C.partById.floor.focus[0].id, intensity: 'normal', testing: 'standard' };
  const f0 = C.forecast(st, id, spec); const stat = Object.keys(f0.gains)[0]; let got = 0; const N = 400;
  for (let i = 0; i < N; i++) {
    const s = clone(st); s.rng.seed = (s.rng.seed + 7919 * (i + 1)) >>> 0; const r = C.startProject(s, id, spec); assert.ok(r.ok, r.reason);
    const was = s.teams[id].car.parts.floor[stat]; let g = 0; while (s.teams[id].car.projects.length && g++ < 200) DEV.devDay(s, id);
    assert.equal(s.teams[id].car.projects.length, 0, 'the project is delivered'); got += s.teams[id].car.parts.floor[stat] - was;
  }
  near(got / N / f0.gains[stat].exp, 1, 0.06, 'mean outcome against the forecast');
  log(`4. ${labels} labels state the true gap; floor upgrade forecast +${f0.gains[stat].exp.toFixed(2)}, mean of ${N} outcomes +${(got / N).toFixed(2)}`);
}

// ---------- 5. the chassis ----------
{
  const st = fresh('haas', 26); const id = 'haas';
  play(st, (s) => s.phase === 'season' && (s.round || 0) >= 1);
  st.teams[id].car.projects = []; st.teams[id].car.next.chassis = undefined; delete st.teams[id].car.next.chassis; delete st.teams[id].car.bspec;
  const g = C.chassisGrid(st); const ranks = cars(st).map((x) => g.by[x].rank).sort((a, b) => a - b);
  assert.equal(ranks[0], 1); assert.equal(Math.max(...cars(st).map((x) => g.by[x].rating)), 95, 'the best chassis reads 95');
  const v = C.chassisView(st, id); assert.equal(v.next.state, 'open'); assert.deepEqual(v.next.options.map((o) => o.id), ['carry', 'evolution', 'concept']);
  const [carry, evo, con] = v.next.options; const b = v.bspec.forecast;
  assert.equal(carry.cost, 0); assert.ok(evo.cost > 0 && con.cost > evo.cost && con.days > evo.days && con.lapGain.exp > evo.lapGain.exp && con.failChance > evo.failChance, 'a concept is dearer, slower, bigger and riskier than an evolution');
  assert.ok(b.cost > evo.cost && b.failChance >= 0.15 && b.car.reliability < 0 && b.days >= 60, 'the B specification is dear, slow and risky');
  assert.equal(v.rank, g.by[id].rank); assert.equal(v.rating, g.by[id].rating);
  // next year's chassis: one programme, it can be cancelled, it is built in the winter
  const cash0 = S.cash ? S.cash(st, id) : null;
  let r = C.startProject(st, id, { kind: 'chassis', focus: 'evolution' }); assert.ok(r.ok, r.reason);
  assert.equal(C.chassisView(st, id).next.state, 'running');
  assert.ok(!C.startProject(st, id, { kind: 'chassis', focus: 'concept' }).ok, 'one chassis programme at a time');
  const prj = st.teams[id].car.projects.find((p) => p.kind === 'chassis'); const q = C.cancelQuote(st, id, prj.id); assert.ok(q.refund > 0);
  assert.ok(C.cancelProject(st, id, prj.id).ok); assert.equal(C.chassisView(st, id).next.state, 'open');
  r = C.startProject(st, id, { kind: 'chassis', focus: 'evolution' }); assert.ok(r.ok, r.reason);
  // the B specification: once a season
  const trim0 = st.teams[id].car.trim.pace;
  r = C.startProject(st, id, { kind: 'bspec' });
  if (!r.ok) { st.teams[id].car.atr = null; r = C.startProject(st, id, { kind: 'bspec' }); }
  assert.ok(r.ok, r.reason); assert.ok(!C.startProject(st, id, { kind: 'bspec' }).ok, 'no second B specification while one is in work');
  const s2 = clone(st); let n = 0; while (s2.teams[id].car.projects.some((p) => p.kind === 'bspec' || p.kind === 'chassis') && n++ < 300) { s2.weekend = null; DEV.devDay(s2, id); s2.date = S.addDays(s2.date, 1); }
  assert.equal(C.chassisView(s2, id).bspec.state, 'done'); assert.equal(C.chassisView(s2, id).next.state, 'done');
  const rr = C.startProject(s2, id, { kind: 'bspec' }); assert.ok(!rr.ok && /season/i.test(rr.reason), `a second B specification is refused: ${rr.reason}`);
  assert.ok(s2.teams[id].car.next.chassis && s2.teams[id].car.next.chassis.kind === 'evolution', 'the evolution is banked for next year');
  assert.ok(Number.isFinite(s2.teams[id].car.trim.pace) && s2.teams[id].car.trim.pace !== trim0 || s2.teams[id].car.log.some((l) => l.kind === 'bspec'), 'the B specification went on the car');
  const pv = C.devOverview(st, id).projects.filter((p) => p.kind === 'chassis' || p.kind === 'bspec'); assert.equal(pv.length, 2); for (const p of pv) assert.ok(p.name && p.daysLeft > 0 && p.lapGain >= 0);
  void cash0;
  log(`5. chassis: rating ${v.rating} (${v.rank} of ${v.of}); evolution ${evo.lapGain.exp.toFixed(2)} s for $${(evo.cost / 1e6).toFixed(1)}M in ${evo.days} days, concept ${con.lapGain.exp.toFixed(2)} s for $${(con.cost / 1e6).toFixed(1)}M in ${con.days} days (fails ${Math.round(con.failChance * 100)}%), B spec ${b.lapGain.exp.toFixed(2)} s for $${(b.cost / 1e6).toFixed(1)}M in ${b.days} days (fails ${Math.round(b.failChance * 100)}%)`);
}

// ---------- 6. the outlook ----------
{
  const st = fresh('astonmartin', 26); const id = 'astonmartin';
  play(st, (s) => s.phase === 'season' && (s.round || 0) >= 3);
  st.teams[id].car.projects = []; delete st.teams[id].car.next.chassis;
  const text = G.serialize(st);
  const asIs = C.nextCarOutlook(st, id, {}); const typ = C.nextCarOutlook(st, id, { rest: 'typical' });
  const evo = C.nextCarOutlook(st, id, { chassis: 'evolution' }); const con = C.nextCarOutlook(st, id, { chassis: 'concept' });
  const rv = C.researchValue(st, id); const res = C.nextCarOutlook(st, id, { extra: rv.pace });
  assert.equal(G.serialize(st), text, 'the outlook reads only: no state, no random number used');
  for (const o of [asIs, typ, evo, con, res]) { assert.ok(o.lo <= o.expected && o.expected <= o.hi && o.lo >= 1 && o.hi <= o.of, `range in order: ${o.lo} ${o.expected} ${o.hi}`); assert.equal(o.season, st.season + 1); }
  assert.ok(typ.gapSec < asIs.gapSec && evo.gapSec < asIs.gapSec && con.gapSec < evo.gapSec && res.gapSec < asIs.gapSec, 'every choice shows in the projected gap');
  for (const o of [typ, evo, con, res]) assert.ok(o.lo <= asIs.lo && o.hi <= asIs.hi && o.expected <= asIs.expected, 'a better choice never reads worse');
  assert.ok(rv.cost > 0 && rv.sec > 0 && rv.parts.length >= 1, 'the research line has a price');
  assert.deepEqual(C.nextCarOutlook(st, id, { rest: 'typical' }), typ, 'the same day gives the same outlook');
  // it reacts when work is banked
  const s2 = clone(st); s2.teams[id].car.next.floor = { n: 2, aero: 6 }; const more = C.nextCarOutlook(s2, id, {});
  assert.ok(more.gapSec < asIs.gapSec && more.gain.banked > 0, 'banked work moves the outlook');
  log(`6. outlook for ${typ.name}: nothing more ${asIs.lo} to ${asIs.hi} (${asIs.gapSec.toFixed(2)} s), typical ${typ.lo} to ${typ.hi} (${typ.gapSec.toFixed(2)} s), evolution ${evo.gapSec.toFixed(2)} s, concept ${con.gapSec.toFixed(2)} s, research ${rv.parts.join(' + ')} ${res.gapSec.toFixed(2)} s`);
}

// ---------- 7. old careers ----------
{
  const SAVES = ['save-TEST0001-mar26.json', 'save-TEST0001-mar05.json', 'save-TEST0001.json', 'save-TEST0002.json', 'save-TEST0003.json', 'save-TEST0004.json'].map((f) => path.join('/tmp/u10', f));
  const have = SAVES.filter((f) => fs.existsSync(f));
  if (have.length < SAVES.length) notRun.push(`7: ${SAVES.length - have.length} of the real saves are not on this machine`);
  for (const f of have) {
    const raw = fs.readFileSync(f, 'utf8'); const j = JSON.parse(raw); const old = j.state || j;
    const st = loadText(raw); const id = st.teamId;
    // untouched by the car department's part of loading (run alone on the saved state): money, staff, drivers, parts, facilities,
    // projects, banked work
    const alone = clone(old); CAR.migrate(alone);
    for (const t of Object.keys(old.teams)) {
      const a = old.teams[t], b = alone.teams[t]; if (!a.car) continue;
      // parts: marks, upgrade counts and reliability as saved; the ratings are rescaled towards the best part of their kind and
      // the chassis takes what was removed, so downforce, straight line and tyre care of the car are what they were
      for (const k of Object.keys(a.car.parts)) for (const s of Object.keys(a.car.parts[k])) {
        if (['aero', 'power', 'tyre'].includes(s) && k !== 'chassis') assert.ok(b.car.parts[k][s] >= a.car.parts[k][s] - 0.011, `${t} ${k} ${s} is rescaled towards the best of its kind, never away from it`);
        else assert.equal(b.car.parts[k][s], a.car.parts[k][s], `${t} ${k} ${s} is untouched`);
      }
      for (const [wk, stat, attr] of SPLIT) near(heldBy(b.car, wk, stat, attr), heldBy(a.car, wk, stat, attr), 0.002, `${t} ${attr}: parts and chassis together are what they were`);
      assert.deepEqual(b.car.projects, a.car.projects, `${t} projects`); assert.deepEqual(b.car.next, a.car.next, `${t} banked work`);
      assert.deepEqual(b.facilities, a.facilities, `${t} facilities`); assert.deepEqual(b.finance, a.finance, `${t} money`); assert.deepEqual(b.staff, a.staff, `${t} staff`); assert.deepEqual(b.drivers, a.drivers, `${t} drivers`);
      assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${t}: no new fields on the team`);
      assert.deepEqual(Object.keys(b.car).filter((k) => k !== 'rev' && k !== 'owed').sort(), Object.keys(a.car).filter((k) => k !== 'rev').sort(), `${t}: the car gains a marker and nothing else`);
      near(b.car.trim.reliability, a.car.trim.reliability, 1e-9, `${t} trim.reliability`);
    }
    // the update 13 step on its own does not touch the power units (earlier updates' one-time engine changes are run first)
    const again = clone(alone); for (const t of Object.keys(again.teams)) if (again.teams[t].car) { delete again.teams[t].car.rev; delete again.teams[t].car.owed; again.teams[t].car.trim = clone(old.teams[t].car.trim); again.teams[t].car.parts = clone(old.teams[t].car.parts); }
    CAR.migrate(again); assert.deepEqual(again.engines, alone.engines, 'the power units are not touched');
    for (const t of Object.keys(again.teams)) if (again.teams[t].car) assert.deepEqual(again.teams[t].car, alone.teams[t].car, `${t}: the migration is a function of the save`);
    // through the game's own load
    for (const t of Object.keys(st.teams)) { const b = st.teams[t]; if (!b.car) continue; assert.equal(b.car.rev, MODEL.CAR_REV); assert.deepEqual(b.car.parts, alone.teams[t].car.parts, `${t} parts after a full load`); assert.deepEqual(b.car.trim, alone.teams[t].car.trim, `${t} chassis after a full load`); for (const k in b.car.trim) assert.ok(!Object.is(b.car.trim[k], -0), `${t} trim.${k} is not negative zero`); }
    const midSeason = old.phase === 'season' && (old.round || 0) > 0;
    if (!midSeason) near(Math.max(...Object.values(paceOf(st))), 100, 0.011, 'the best car reads 100 again');
    // loading twice changes nothing
    const once = G.serialize(st); const twice = G.serialize(G.deserialize(once)); assert.equal(twice, once, `${path.basename(f)}: a second load changes nothing`);
    const bl = believable(st, path.basename(f));
    const tb = C.timeBreakdown(st, id); log(`7. ${path.basename(f)}: ${id} ${st.date} is ${tb.rank} of ${tb.of}, ${tb.toBest.toFixed(2)} s off ${tb.best}; order ${orderOf(st).join(' ')}; chassis ${bl.table} (rank correlation ${bl.rho.toFixed(2)})`);
    if (old.season === 2026) assert.deepEqual(orderOf(st), TEAMS.filter((T) => !T.custom && st.teams[T.id]).sort((a, b) => b.perf.pace - a.perf.pace).map((T) => T.id).filter((x) => orderOf(st).includes(x)).slice(0, orderOf(st).length), '2026 before the first race: the calibrated order') ;
  }
  const HIS = path.join('/tmp/u10', 'save-TEST0001-mar05.json');
  if (fs.existsSync(HIS)) {
    const st = loadSave(HIS); const id = 'astonmartin'; const tb = C.timeBreakdown(st, id); const order = orderOf(st);
    samePace(st, PACE_BEFORE_SPLIT.mar05, 'his save of 5 March');
    assert.deepEqual(order.slice(0, 4).sort(), ['ferrari', 'mclaren', 'mercedes', 'redbull'], 'the top four are the top four');
    assert.ok(tb.rank >= 5 && tb.rank <= 8, `Aston Martin is upper midfield at best (${tb.rank})`); assert.ok(tb.toBest > 0.8 && tb.toBest < 1.3, `not a front runner (${tb.toBest} s)`);
    const p = paceOf(st); const fourth = p[order[3]]; assert.ok(sec(fourth - p[id]) > 0.4, 'well off the top four');
    assert.ok(sec(p[order[4]] - p[id]) < 0.1, 'level with the best of the midfield');
    const pu = tb.rows.find((r) => r.id === 'pu'); assert.ok(pu.toBest < 0.15, `the Honda step shows: unit ${pu.toBest} s off the best`);
    const aero = tb.rows.filter((r) => ['floor', 'frontWing', 'rearWing', 'sidepods', 'suspension'].includes(r.id));
    { const ap = sum(aero.map((r) => r.toBest)), cs = tb.rows.find((r) => r.id === 'chassis').toBest; assert.ok(ap + cs > 0.9 && ap > 0.45 && cs > 0.3, `the remaining second is in the aero parts and the chassis (${ap} and ${cs} s)`); } assert.ok(aero.filter((r) => r.lever.tier === 'large').length >= 3, 'with large gains available');
    assert.ok(tb.reliability.rank >= tb.reliability.of - 2, 'reliability is the weak point');
    assert.ok(st.inbox.some((m) => /re-rated/.test(m.title)), 'the technical office explains it once');
    const again = G.deserialize(G.serialize(st)); assert.equal(again.inbox.filter((m) => /re-rated/.test(m.title)).length, 1, 'one message, however often it is loaded');
    const v = C.chassisView(st, id); log(`   his career: ${tb.rank}th, ${tb.toBest.toFixed(2)} s; unit ${pu.toBest.toFixed(2)}, aero parts ${sum(aero.map((r) => r.toBest)).toFixed(2)}, chassis ${tb.rows.find((r) => r.id === 'chassis').toBest.toFixed(2)} (rated ${v.rating}, ${v.rank} of ${v.of}); reliability ${tb.reliability.rank} of ${tb.reliability.of}, ${tb.reliability.dnf} retirements a season`);
  } else notRun.push('7: his save is not on this machine');
  // his career as it stands today: two rounds of 2027 raced, the Japanese Grand Prix weekend open. Half of the re-rating on
  // loading, the other half after the coming round, one note that says so with the numbers.
  const NOW = path.join('/tmp/u10', 'save-TEST0001-mar26.json');
  if (fs.existsSync(NOW)) {
    const raw = fs.readFileSync(NOW, 'utf8'); const j = JSON.parse(raw); const old = j.state || j; const id = 'astonmartin';
    assert.equal(old.teamId, id); assert.equal(old.phase, 'season'); assert.equal(old.round, 2); assert.ok(!old.teams[id].car.rev);
    unregisterTeam(); const ids = Object.keys(old.teams).filter((t) => old.teams[t].car);
    const was = {}; for (const t of ids) was[t] = MODEL.carPerfRaw(old, t).pace - MODEL.unitTerm(MODEL.enginePerfFor(old, t));
    const rk = (v, t) => 1 + ids.filter((x) => v[x] > v[t] + 1e-9).length; const gap = (v, t) => sec(Math.max(...ids.map((x) => v[x])) - v[t]);
    const st = loadText(raw); const now = paceOf(st);
    samePace(st, PACE_BEFORE_SPLIT.mar26, 'his save of 26 March');
    assert.equal(rk(was, id), 10, 'before: 10th on the old numbers'); assert.equal(rk(now, id), 8, 'on loading: 8th'); assert.ok(now[id] - was[id] > 3, 'his next session already shows it');
    for (const t of ids) near(now[t] - was[t], st.teams[t].car.owed || 0, 0.02, `${t}: half now, half to come`);
    for (const t of ids) if (old.teams[t].engine.supplier === 'mercedes') near(now[t], was[t], 0.011, `${t} runs the benchmark unit and does not move`);
    const note = st.inbox.filter((m) => /re-rated/.test(m.title)); assert.equal(note.length, 1); const body = note[0].body;
    assert.match(body, /power unit counts for what it should/); assert.match(body, /Before: pace [0-9.]+, 10th fastest of 11/); assert.match(body, /Now: pace [0-9.]+, 8th fastest of 11/); assert.match(body, /After the coming round: pace [0-9.]+, 7th fastest of 11/); assert.match(body, /13th and 14th on the grid/); assert.match(body, /Part ratings (on every car )?(have been|were) rescaled/); assert.match(body, /chassis/);
    assert.equal(st.inbox.filter((m) => /Part ratings rescaled/.test(m.title)).length, 0, 'one note on loading, not two');
    assert.ok(!/[\u2014\u2013!]/.test(body), 'plain copy');
    const once = G.serialize(st); const back = G.deserialize(once); assert.equal(G.serialize(back), once, 'a save written by this build loads unchanged'); assert.equal(back.inbox.filter((m) => /re-rated/.test(m.title)).length, 1);
    // between the two steps the screen is honest: the chassis is rated with the second half in, one more row carries what is to come
    { const tb = C.timeBreakdown(st, id), cv = C.chassisView(st, id); const cents = (k) => tb.rows.reduce((x, r) => x + Math.round(r[k] * 100), 0);
      assert.equal(cv.rank, 6); near(cv.rating, 76.5, 0.6, 'his chassis rating'); assert.match(cv.info.text, /^Good return \(0\.85x\): 19 behind the best chassis on the grid\.$/); assert.equal(tb.rank, 8);
      // the levers, largest first, all from the forecasts: the answer to "how do I make this car a lot faster"
      const ov = C.devOverview(st, id); const lv = Object.fromEntries(ov.levers.map((v) => [v.id, v]));
      assert.deepEqual(ov.levers.map((v) => v.sec), ov.levers.map((v) => v.sec).sort((a, b) => b - a), 'levers by expected seconds');
      const [, evo, con] = cv.next.options; assert.equal(lv.chassis.focus, 'concept'); assert.equal(lv.chassis.sec, con.lapGain.exp); assert.equal(lv.chassis.season, 2028);
      assert.ok(con.lapGain.exp >= 0.11 && evo.lapGain.exp >= 0.06 && con.lapGain.exp > evo.lapGain.exp && con.failChance > evo.failChance, `his chassis choices are real levers: evolution ${evo.lapGain.exp} s, concept ${con.lapGain.exp} s`);
      assert.equal(lv.bspec.sec, cv.bspec.forecast.lapGain.exp); assert.ok(lv.bspec.sec >= 0.08);
      assert.ok(lv.parts.sec > lv.chassis.sec && lv.parts.cost > 2e7, 'a season of part work is the biggest lever while most of the budget is left');
      const pur = tb.rows.find((r) => r.id === 'pu'); assert.deepEqual([pur.itemRank, pur.lever.maker.rank, pur.lever.maker.of], [5, 2, 5], 'the unit: 5th of 11 cars, Honda 2nd of 5 makers'); assert.equal(lv.unit.sec, pur.lever.maker.sec);
      // one basis for the place ranges: a choice alone, and with the rest of the budget spent well; a concept differs from an evolution
      const lk = (c, rest) => C.nextCarOutlook(st, id, rest ? { rest: 'typical', chassis: c } : { chassis: c });
      assert.ok(lk('concept').gapSec < lk('evolution').gapSec - 0.02 && lk('evolution').gapSec < lk('carry').gapSec - 0.02, 'this only: carry, evolution and concept read differently');
      assert.ok(lk('concept', 1).gapSec < lk('evolution', 1).gapSec - 0.02 && lk('evolution', 1).gapSec < lk('carry', 1).gapSec - 0.02, 'budget spent well: the same');
      for (const c of ['carry', 'evolution', 'concept']) assert.ok(lk(c, 1).gapSec < lk(c).gapSec && lk(c, 1).expected <= lk(c).expected, `${c}: the budget column is never worse than the choice alone`);
      assert.equal(ov.slots.used, ov.slots.thisCar + ov.slots.nextCar, 'busy design teams: this car and next year\'s car add up');
      const rr = tb.rows.find((r) => r.id === 'rerate'); assert.ok(rr && rr.lever.kind === 'rerate' && rr.itemRank === null); near(rr.toBest, 0.24, 0.02, 'what is still to land, in seconds'); near(rr.lever.sec, 0.24, 0.02);
      assert.equal(cents('toBest'), Math.round(tb.toBest * 100), 'the rows still add up to the gap on track today'); assert.equal(cents('toAhead'), Math.round(tb.toAhead * 100));
      const o1 = C.nextCarOutlook(st, id, { rest: 'typical' }); assert.ok(o1.lo <= 5 && o1.hi >= 5 && o1.hi <= 8, 'next year is projected from the full re-rating, not from half of it'); }
    // the weekend that is open is played with the half step, and the rest lands when the round is done
    const w = G.weekend(st); for (const x of w.sessions) if (x.status !== 'done') G.simSession(st, x.id, { engine: 'fast' }); G.finishWeekend(st);
    const full = paceOf(st); assert.equal(st.round, 3); assert.ok(ids.every((t) => !st.teams[t].car.owed), 'nothing is owed after the coming round');
    { const tb = C.timeBreakdown(st, id), cv = C.chassisView(st, id); assert.ok(!tb.rows.some((r) => r.id === 'rerate'), 'the extra row goes with the second step'); assert.equal(tb.rows.length, 7);
      assert.ok(Math.abs(cv.rank - 6) <= 1, `the chassis reads the same before and after (${cv.rank})`); assert.equal(tb.rank, 7); }
    assert.equal(rk(full, id), 7, 'after the Japanese Grand Prix: 7th'); near(gap(full, id), 1.07, 0.06, 'about 1.07 s off the fastest car, as on the copy saved before round 1');
    for (const t of ids) if (old.teams[t].engine.supplier === 'mercedes' && t !== id) assert.ok(Math.abs(full[t] - was[t]) < 1.5, `${t} moved only by what it developed in a week`);
    log(`7. his career today (${old.date}, round ${old.round} raced): Aston Martin ${rk(was, id)}th and ${gap(was, id).toFixed(2)} s off before, ${rk(now, id)}th and ${gap(now, id).toFixed(2)} s on loading, ${rk(full, id)}th and ${gap(full, id).toFixed(2)} s after the Japanese Grand Prix; one note, second load unchanged`);
  } else notRun.push('7: his save of 26 March is not on this machine');
  // saved in mid-season under the old model: half of every car's difference on loading, the other half a round on
  for (const fx of ['fm_car_dept-u13-old-midseason.json', 'fm_car_dept-u13-old-2026mid.json']) {
    const raw = fs.readFileSync(path.join(ROOT, 'dev/fixtures', fx), 'utf8'); const old = JSON.parse(raw); assert.ok(!old.teams[old.teamId].car.rev, 'the fixture is an old save');
    unregisterTeam();
    const st = loadText(raw); const p = paceOf(st); const ids = cars(st);
    // the old model's pace is the new one without the unit term
    const was = {}; for (const t of ids) { const s0 = clone(st); s0.teams[t].car.trim = clone(old.teams[t].car.trim); s0.teams[t].car.parts = clone(old.teams[t].car.parts); was[t] = MODEL.carPerfRaw(s0, t).pace - MODEL.unitTerm(MODEL.enginePerfFor(s0, t)); }
    for (const t of ids) near(p[t] - was[t], st.teams[t].car.owed || 0, 0.02, `${fx} ${t}: half on loading, the same again to come`);
    const owed = ids.filter((t) => st.teams[t].car.owed); const total = owed.reduce((a, t) => a + Math.abs(st.teams[t].car.owed), 0);
    if (old.season === 2026) assert.ok(owed.every((t) => Math.abs(st.teams[t].car.owed) < 0.5), 'in 2026 next to nothing changes: only the upgrades a maker has brought since round 1');
    else assert.ok(owed.length > 0, 'a later season has something to bring in');
    const once = G.serialize(st); assert.equal(G.serialize(G.deserialize(once)), once, `${fx}: a second load changes nothing`);
    // a round on: the second half is in and nothing is left
    CAR.onRoundEnd(st, { round: (st.round || 0) + 1 }); const q = paceOf(st);
    for (const t of ids) { assert.ok(!st.teams[t].car.owed, `${t}: nothing left after the round`); near(q[t] - was[t], 2 * (p[t] - was[t]), 0.03, `${t}: two equal steps`); }
    log(`7. ${fx}: ${old.season} round ${old.round}, ${owed.length} of ${ids.length} cars re-rated in two equal steps, ${(2 * total).toFixed(2)} pace points in all; nothing left after one round`);
  }
}

// ---------- 8. a founded team ----------
{
  const fx = path.join(ROOT, 'dev/fixtures/fm_car_dept-u12-founded.json');
  const st = loadSave(fx); const id = CUSTOM_TEAM_ID; assert.ok(st.teams[id] && st.teams[id].car, 'the founded team has a car');
  const order = orderOf(st); assert.equal(order[order.length - 1], id, 'it starts last');
  const p = paceOf(st); const gap = sec(p[order[order.length - 2]] - p[id]); assert.ok(gap > 0 && gap <= 0.35, `and within reach: ${gap.toFixed(2)} s behind ${order[order.length - 2]}`);
  const once = G.serialize(st); assert.equal(G.serialize(G.deserialize(once)), once, 'a second load changes nothing');
  const tb = C.timeBreakdown(st, id); assert.equal(sum(tb.rows.map((r) => r.toBest)), tb.toBest);
  const bl = believable(st, 'founded team'); log(`8. chassis with a founded team: ${bl.table} (rank correlation ${bl.rho.toFixed(2)})`);
  play(st, (s) => s.phase === 'season' && (s.round || 0) >= 1);
  const o2 = orderOf(st); const p2 = paceOf(st); const g2 = sec(p2[o2[o2.length - 2]] - p2[id]);
  assert.equal(o2[o2.length - 1], id, 'last at its first race'); assert.ok(g2 > 0 && g2 <= 0.45, `within reach at its first race: ${g2.toFixed(2)} s`);
  log(`8. founded team: last, ${gap.toFixed(2)} s behind ${order[order.length - 2]} when founded, ${g2.toFixed(2)} s behind ${o2[o2.length - 2]} at its first race`);
  unregisterTeam();
}

// ---------- 9. the same rules for every team ----------
{
  const st = fresh('williams', 11);
  play(st, (s) => s.season === 2027 && s.phase === 'season' && (s.round || 0) >= 1);
  const p = paceOf(st); const ids = cars(st); const spread = sec(Math.max(...Object.values(p)) - Math.min(...Object.values(p)));
  { const top = Math.max(...Object.values(p)); assert.ok(top >= 99.99 && top < 102, `the best car is 100 on 1 January and a little more by round 1 (${top.toFixed(2)})`); }
  assert.ok(spread > 1.2 && spread < 2.8, `the grid is still a grid (${spread.toFixed(2)} s first to last)`);
  for (const t of ids) { const car = st.teams[t].car; assert.equal(car.season, 2027); assert.equal(car.rev, MODEL.CAR_REV); assert.ok(!car.owed && car.bspec !== 2026, `${t}: the winter clears the season's markers`); for (const k in car.trim) assert.ok(Number.isFinite(car.trim[k]) && !Object.is(car.trim[k], -0)); }
  const first = orderOf(st).join(' ');
  play(st, (s) => s.season === 2027 && s.phase === 'season' && (s.round || 0) >= 14);
  const rivals = ids.filter((t) => t !== 'williams'); const kinds = {};
  for (const t of rivals) { const car = st.teams[t].car; const prj = car.projects.find((x) => x.kind === 'chassis'); const k = prj ? prj.focus : car.next.chassis && car.next.chassis.kind ? car.next.chassis.kind : (car.ask || {}).chassis === st.season ? 'carry' : null; if (k) kinds[k] = (kinds[k] || 0) + 1; }
  const decided = Object.values(kinds).reduce((a, b) => a + b, 0); assert.ok(decided >= 5, `rivals decide on next year's chassis too (${decided} of ${rivals.length} by round 14)`);
  const bs = rivals.filter((t) => st.teams[t].car.bspec === st.season || st.teams[t].car.projects.some((x) => x.kind === 'bspec')).length;
  const g = C.chassisGrid(st); assert.equal(Math.max(...ids.map((t) => g.by[t].rating)), 95);
  const text = G.serialize(st); assert.ok(!/NaN|undefined/.test(text.replace(/"[^"]*"/g, '""').replace(/null/g, '')), 'state is clean JSON');
  log(`9. after a winter with every team's routine: ${first}; ${spread.toFixed(2)} s first to last; by round 14 of 2027 ${decided} of ${rivals.length} rivals have decided on the 2028 chassis (${Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(', ')}), ${bs} have run a B specification`);
}

// ---------- 11. parts and chassis share the deficit ----------
{
  // a new career: the calibrated pace, and a chassis table that follows the grid
  const st = fresh('astonmartin', 26); const ids = cars(st);
  for (const T of TEAMS) if (!T.custom && st.teams[T.id]) near(MODEL.carPerfRaw(st, T.id).pace, T.perf.pace, 0.1, `${T.id}: day one pace is the calibrated one`);
  const bl = believable(st, 'day one of 2026'); assert.ok(bl.rho >= 0.9);
  for (const t of ids) assert.equal(st.teams[t].car.rev, 14);
  // the split is stable: doing it again changes nothing
  const text = G.serialize(st); MODEL.spreadGrid(st); assert.equal(G.serialize(st), text, 'a car that is split is left as it is');
  // after a part moves, the next split shares the new deficit and no attribute of any car changes
  const s2 = clone(st); s2.teams.williams.car.parts.floor.aero += 6; s2.teams.mercedes.car.parts.frontWing.aero += 3;
  const before = Object.fromEntries(ids.map((t) => [t, MODEL.carPerfRaw(s2, t)])); const tr0 = s2.teams.williams.car.trim.aero;
  MODEL.spreadGrid(s2);
  for (const t of ids) { const r = MODEL.carPerfRaw(s2, t); for (const k of ['pace', 'aero', 'power', 'tyreWear', 'reliability']) near(r[k], before[t][k], 0.005, `${t} ${k} through a new split`); }
  assert.ok(s2.teams.williams.car.trim.aero > tr0 + 0.3, 'half of what the Williams floor gained on the grid now sits in its chassis');
  const once = G.serialize(s2); MODEL.spreadGrid(s2); assert.equal(G.serialize(s2), once);
  // part returns are what they were when the ratings showed the whole deficit: a point of gap counts for 1 / SPREAD
  near(DEV.returnsPer('part'), C.RETURNS.per / MODEL.SPREAD, 1e-9, 'part returns a point'); assert.equal(MODEL.SPREAD, 0.5);
  assert.ok(DEV.returnsPer('chassis') > 0 && C.returnsAt(95, 95, 'chassis') >= 0.55 && C.returnsAt(95, 45, 'chassis') > C.returnsAt(95, 77, 'chassis') && C.returnsAt(95, 77, 'chassis') > C.returnsAt(95, 95, 'chassis'), 'the chassis programme finds more the further the chassis is behind');
  // every label states a rate against a standard project
  for (const m of [0.55, 0.7, 0.85, 1, 1.29, 1.6]) assert.match(C.rateText(m), /^\d\.\d{1,2}x$/);
  // a career saved by the build before the split (rev 13): the split only, one short note, no second re-rating, every pace the same
  const raw = fs.readFileSync(path.join(ROOT, 'dev/fixtures/fm_car_dept-u13-rev13.json'), 'utf8'); const old = JSON.parse(raw);
  assert.equal(old.teams.astonmartin.car.rev, 13); unregisterTeam();
  const was = Object.fromEntries(cars(old).map((t) => [t, MODEL.carPerfRaw(old, t)])); const notes0 = old.inbox.filter((m) => /re-rated/.test(m.title)).length;
  const s3 = loadText(raw);
  for (const t of cars(s3)) { const r = MODEL.carPerfRaw(s3, t); for (const k of ['pace', 'aero', 'power', 'tyreWear', 'reliability']) near(r[k], was[t][k], 0.005, `rev 13 ${t} ${k}`); assert.equal(s3.teams[t].car.owed || 0, old.teams[t].car.owed || 0, `${t}: what is owed is still owed`); assert.equal(s3.teams[t].car.rev, 14); }
  samePace(s3, PACE_BEFORE_SPLIT.mar26, 'rev 13 save');
  assert.equal(s3.inbox.filter((m) => /re-rated/.test(m.title)).length, notes0, 'no second re-rating note'); const nt = s3.inbox.filter((m) => m.title === 'Part ratings rescaled'); assert.equal(nt.length, 1);
  assert.match(nt[0].body, /No lap time has moved/); assert.ok(!/[\u2014\u2013!]/.test(nt[0].body));
  const b3 = believable(s3, 'rev 13 save'); const w3 = G.serialize(s3); assert.equal(G.serialize(G.deserialize(w3)), w3, 'rev 13 save: a second load changes nothing');
  // short of aero testing: the forecast says so as a shortage and the project is blocked with that reason
  { const sx = loadSave(path.join(ROOT, 'dev/fixtures/fm_car_dept-u13-mar26-short.json')); const at = C.atrStatus(sx, 'astonmartin'); assert.equal(at.runsLeft, 66); assert.equal(at.cfdLeft, 380);
    const f = C.forecast(sx, 'astonmartin', { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'standard' });
    assert.equal(f.ok, false); assert.equal(f.atr.short, `Needs ${f.atr.runs} wind tunnel runs, 66 left and ${f.atr.cfd} CFD items, 380 left this period.`);
    assert.ok(f.reasons.some((x) => x.startsWith(f.atr.short) && /Aero testing resets on 3 May\.$/.test(x)), `blocked with the shortage as the reason: ${f.reasons.join(' | ')}`);
    assert.ok(!C.startProject(sx, 'astonmartin', { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'standard' }).ok);
    const light = C.forecast(sx, 'astonmartin', { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'light' }); assert.ok(light.atr.runs < f.atr.runs); }
  // a winter: every car's pace is carried through the new split (the chassis is built around the year's parts)
  const s4 = fresh('haas', 5); play(s4, (x) => x.season === 2027); const i4 = cars(s4);
  const t4 = G.serialize(s4); MODEL.spreadGrid(s4); assert.equal(G.serialize(s4), t4, 'on 1 January the new cars are already split');
  const b4 = believable(s4, 'first day of 2027');
  log(`11. chassis on day one: ${bl.table} (rank correlation ${bl.rho.toFixed(2)}); rev 13 save split with one note and no pace moved (${b3.rho.toFixed(2)}); after a winter ${b4.rho.toFixed(2)}`);
}

// ---------- 10. hard rules ----------
{
  const files = ['js/mgr/car.js', 'js/mgr/car/dev.js', 'js/mgr/car/model.js', 'js/mgr/car/engine.js', 'js/mgr/car/facilities.js', 'js/ui/screens/development.js', 'js/ui/screens/engine.js', 'js/ui/screens/facilities.js', 'tests/fm_car_dept-u13.mjs'];
  const words = [['local', 'Storage'], ['session', 'Storage'], ['indexed', 'DB'], ['document.', 'cookie']].map((w) => w.join(''));
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const w of words) assert.ok(!src.includes(w), `${f}: browser storage name`);
    if (f.startsWith('js/')) {
      assert.ok(!/\b(alert|confirm|prompt)\s*\(/.test(src.replace(/ctx\.\w+\(/g, '')), `${f}: no blocking dialogs`);
      assert.ok(!/[\u2014\u2013]/.test(src), `${f}: no long dashes`);
      assert.ok(!/@media/.test(src), `${f}: container queries only`);
    }
    if (f.startsWith('js/mgr/')) assert.ok(!/\b(document|window)\./.test(src), `${f}: pure logic`);
  }
  log(`10. hard rules hold in ${files.length} files`);
}

if (notRun.length) { log('NOT RUN:'); for (const n of notRun) log('  ' + n); }
log('fm_car_dept-u13: all passed');
