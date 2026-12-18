// fm_car_dept: development, facilities and engine logic. node tests/fm_car_dept-logic.mjs
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as C from '../js/mgr/car.js';
import { engineById, facilityById } from '../js/data/paddock.js';

const fresh = (teamId = 'williams', seed = 11) => G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId, seed });
const days = (state, n) => { for (let i = 0; i < n; i++) { const r = G.advance(state, { maxDays: 1 }); for (const m of state.inbox) m.read = true; if (r.stop === 'weekend') { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); } } };
const M = (x) => `$${(x / 1e6).toFixed(1)}M`;

// ---------- development ----------
{
  const state = fresh(); const id = state.teamId; const car = state.teams[id].car;
  const ov = C.devOverview(state, id);
  assert.equal(ov.parts.length, 6); assert.equal(ov.slots.total, C.designSlots(state, id));
  const spec = { kind: 'upgrade', part: 'floor', focus: 'downforce', intensity: 'normal', testing: 'standard' };
  const f = C.forecast(state, id, spec);
  assert.ok(f.ok, f.reasons.join(' | '));
  assert.ok(f.gains.aero.lo < f.gains.aero.exp && f.gains.aero.exp < f.gains.aero.hi);
  console.log(`forecast floor: ${M(f.cost)} (${M(f.designCost)} design, ${M(f.buildCost)} build), ${f.designDays}+${f.buildDays} days, aero +${f.gains.aero.exp} (${f.gains.aero.lo}..${f.gains.aero.hi}), car pace +${f.car.pace}, lap ${f.lapGain.exp}s, tests ${f.atr.runs} runs / ${f.atr.cfd} CFD, returns ${f.returns.toFixed(2)} "${f.returnsText}"`);
  // intensity and testing trade-offs
  const rush = C.forecast(state, id, { ...spec, intensity: 'rush' }); const careful = C.forecast(state, id, { ...spec, intensity: 'careful' });
  assert.ok(rush.cost > f.cost && rush.days < f.days && rush.sd > f.sd); assert.ok(careful.cost < f.cost && careful.days > f.days && careful.sd < f.sd);
  const heavy = C.forecast(state, id, { ...spec, testing: 'heavy' }); const light = C.forecast(state, id, { ...spec, testing: 'light' });
  assert.ok(heavy.gains.aero.exp > f.gains.aero.exp && heavy.sd < f.sd && heavy.atr.runs > f.atr.runs); assert.ok(light.gains.aero.exp < f.gains.aero.exp && light.sd > f.sd);
  // diminishing returns: the grid's best floor finds less than a backmarker's
  const top = C.forecast(state, 'mercedes', spec); const back = C.forecast(state, 'cadillac', spec);
  assert.ok(back.returns > top.returns, `returns ${back.returns} vs ${top.returns}`);
  // start: money, cap and testing are booked
  const cash0 = S.cash(state, id), cap0 = S.capSpend(state, id), atr0 = C.atrStatus(state, id);
  const r = C.startProject(state, id, spec); assert.ok(r.ok, r.reason);
  assert.equal(S.cash(state, id), cash0 - f.cost); assert.equal(S.capSpend(state, id), cap0 + f.cost);
  const atr1 = C.atrStatus(state, id); assert.equal(atr1.runsLeft, atr0.runsLeft - f.atr.runs); assert.equal(atr1.cfdLeft, atr0.cfdLeft - f.atr.cfd);
  console.log(`aero testing: ${atr0.pct}% of baseline, ${atr0.runs} runs and ${atr0.cfd} CFD items per period, period ${atr0.period} of 6. ${atr0.basis}`);
  assert.ok(!C.forecast(state, id, spec).ok, 'same part twice');
  // fill the slots
  const others = [{ kind: 'upgrade', part: 'frontWing', focus: 'balance' }, { kind: 'upgrade', part: 'suspension', focus: 'tyres' }, { kind: 'reliability', part: 'chassis' }, { kind: 'upgrade', part: 'rearWing', focus: 'efficiency', testing: 'light' }, { kind: 'upgrade', part: 'sidepods', focus: 'downforce', testing: 'light' }];
  let started = 1; for (const o of others) if (C.startProject(state, id, o).ok) started++;
  assert.equal(started, C.designSlots(state, id), 'slots limit the number of projects in design');
  const blocked = C.forecast(state, id, { kind: 'upgrade', part: 'sidepods', focus: 'efficiency', testing: 'light' }); assert.ok(!blocked.ok && /design teams/.test(blocked.reasons.join(' ')));
  assert.ok(!C.forecast(state, id, { kind: 'upgrade', part: 'chassis' }).ok, 'chassis is fixed');
  assert.ok(!C.forecast(state, id, { kind: 'research', part: 'floor' }).ok, 'no next-year work before the season starts');
  // cancel gives part of the money back
  const p2 = car.projects[1]; const q = C.cancelQuote(state, id, p2.id); const cashA = S.cash(state, id);
  assert.ok(q.refund > 0 && q.refund < p2.cost + p2.bcost + 1); C.cancelProject(state, id, p2.id); assert.equal(S.cash(state, id), cashA + q.refund);
  // run it to the car
  const before = { ...car.parts.floor }; const perf0 = C.carPerfRaw(state, id);
  days(state, f.days + 12);
  assert.ok(!car.projects.some(p => p.part === 'floor'), 'floor project finished');
  assert.equal(car.parts.floor.mk, 2); assert.ok(car.parts.floor.aero > before.aero, 'floor gained downforce');
  const got = car.parts.floor.aero - before.aero; assert.ok(got > 0 && got < f.gains.aero.exp * 1.9);
  assert.ok(C.carPerfRaw(state, id).aero > perf0.aero);
  const msg = state.inbox.find(m => /Floor Mk2/.test(m.title)); assert.ok(msg && msg.link.screen === 'development', 'fitting is reported in the inbox');
  console.log(`fitted: floor aero +${got.toFixed(2)} against +${f.gains.aero.exp} forecast. "${msg.title}": ${msg.body}`);
  // a second upgrade of the same part finds less
  const f2 = C.forecast(state, id, spec); assert.ok(f2.gains.aero.exp < f.gains.aero.exp, 'fatigue on repeated upgrades');
  // next year's programme once the season runs
  while (state.phase !== 'season' || state.round < 2) days(state, 5);
  const rs = C.forecast(state, id, { kind: 'research', part: 'floor', focus: 'downforce', testing: 'standard' });
  assert.ok(rs.ok || /design teams|testing/.test(rs.reasons.join(' ')), rs.reasons.join(' | '));
  assert.equal(rs.buildCost, 0); assert.ok(rs.gains.aero.exp > f2.gains.aero.exp * 1.3, 'research finds more for the same effort');
  // money: nothing starts without cash or cap room
  const poor = fresh('haas', 3); poor.teams.haas.finance.cash = 1e6;
  const pf = C.forecast(poor, 'haas', spec); assert.ok(!pf.ok && /cash/.test(pf.reasons.join(' ')));
  const capped = fresh('haas', 3); capped.teams.haas.finance.season.capSpend = S.costCap(2026) - 1e6;
  const cf = C.forecast(capped, 'haas', spec); assert.ok(!cf.ok && /cost cap/.test(cf.reasons.join(' ')));
  console.log('development ok');
}

// ---------- facilities ----------
{
  const state = fresh('williams', 5); const id = state.teamId;
  const list = C.facilityList(state, id); assert.equal(list.length, 8);
  for (const f of list) { assert.ok(f.image.endsWith(`${f.id}.jpg`)); assert.ok(f.level >= 1 && f.level <= 5); assert.ok(f.effects.length >= 1); }
  const sim = list.find(f => f.id === 'simulator') || list[0]; const target = list.find(f => f.upgrade.ok);
  assert.ok(target, 'something can be upgraded');
  const e0 = C.facilityEffect(state, id, target.effects[0].key); const cash0 = S.cash(state, id); const cap0 = S.capSpend(state, id);
  const r = C.startFacilityProject(state, id, target.id, 'upgrade'); assert.ok(r.ok, r.reason);
  assert.equal(S.cash(state, id), cash0 - target.upgrade.cost); assert.equal(S.capSpend(state, id), cap0 + (target.upgrade.capped || 0), 'only the equipment share counts against the cost cap'); assert.ok((target.upgrade.capped || 0) < target.upgrade.cost);
  assert.ok(!C.facilityQuote(state, id, target.id, 'upgrade').ok);
  console.log(`upgrade ${target.name} to level ${target.upgrade.toLevel}: ${M(target.upgrade.cost)}, ${target.upgrade.days} days`);
  days(state, target.upgrade.days + 2);
  assert.equal(C.facilityLevel(state, id, target.id), target.level + 1);
  assert.ok(C.facilityEffect(state, id, target.effects[0].key) > e0, 'effect grows with the level');
  assert.ok(state.inbox.some(m => m.link && m.link.screen === 'facilities'));
  // wear and refurbishment
  const f = state.teams[id].facilities[sim.id]; f.condition = 45; const worn = C.facilityEffect(state, id, 'setup');
  const rq = C.facilityQuote(state, id, sim.id, 'refurbish'); assert.ok(rq.ok && rq.cost > 0);
  C.startFacilityProject(state, id, sim.id, 'refurbish'); days(state, rq.days + 1);
  assert.equal(state.teams[id].facilities[sim.id].condition >= 99, true); assert.ok(C.facilityEffect(state, id, 'setup') > worn, 'a worn facility does less');
  assert.equal(C.facilityEffect(state, id, 'nothing'), 1);
  void facilityById; console.log('facilities ok');
}

// ---------- engines ----------
{
  const state = fresh('williams', 9); const id = state.teamId;
  const me = C.engineOf(state, id); assert.equal(me.id, 'mercedes'); assert.ok(me.fee > 20e6 && !me.works);
  for (const t of S.teamIds(state)) { const e = C.engineOf(state, t); assert.ok(engineById[e.id], `${t} has a real supplier`); }
  assert.equal(C.engineOf(state, 'astonmartin').works, true); assert.equal(C.engineOf(state, 'ferrari').fee, 0);
  const mk = C.engineMarket(state, id);
  assert.ok(mk.suppliers.length === 5 && mk.prospects.length >= 6);
  for (const n of ['bmw', 'porsche', 'toyota', 'hyundai']) assert.ok(mk.prospects.some(p => p.id === n), `${n} is a prospect`);
  // customer switch for next season
  const q = C.supplyQuote(state, id, 'ferrari', 3);
  console.log(`switch to Ferrari: ok ${q.ok}, fee ${M(q.fee)}, break fee ${M(q.breakFee)}, ${q.reasons.join(' | ')}`);
  const q2 = C.supplyQuote(state, id, 'audi', 3); assert.ok(q2.ok, q2.reasons.join(' | ')); assert.equal(q2.start, 2027);
  const tied = C.supplyQuote(state, 'ferrari', 'mercedes', 3); assert.ok(!tied.ok, 'a manufacturer team cannot buy a rival unit');
  // works pitch
  const pv = C.pitchView(state, id, 'toyota');
  assert.ok(pv.factors.length >= 7 && pv.terms.length === 4 && pv.projected && pv.entry === 2027);
  console.log(`Toyota pitch for Williams: base ${pv.baseScore}, with default terms ${pv.score} of ${pv.need} (${pv.mood}). Indicative works funding ${M(pv.indicative)}.`);
  for (const f of pv.factors) console.log(`   ${f.label.padEnd(28)} ${String(f.pts).padStart(5)} / ${f.max}   ${f.note.slice(0, 90)}`);
  for (const f of pv.terms) console.log(`   ${f.label.padEnd(28)} ${String(f.pts).padStart(5)} / ${f.max}`);
  console.log(`   projected 2027 unit: power ${pv.projected.power.lo}..${pv.projected.power.hi}, reliability ${pv.projected.reliability.lo}..${pv.projected.reliability.hi}, rating ${pv.projected.rating.lo}..${pv.projected.rating.hi} (Mercedes today ${me.rating})`);
  // negotiate with every prospect: a greedy opening, then follow the counter
  for (const p of mk.prospects) {
    const st = fresh('williams', 9); const v = C.pitchView(st, id, p.id);
    if (!v.canTalk) { console.log(`   ${p.name.padEnd(12)} no talks: ${v.blockers[0]}`); continue; }
    let offer = { years: 4, funding: Math.round(v.indicative * 1.3), naming: 'badge', support: 0 }; const trail = [];
    for (let i = 0; i < 3; i++) { const r = C.proposeWorks(st, id, p.id, offer); trail.push(r.status); if (r.status !== 'counter') break; offer = r.counter; }
    const last = trail[trail.length - 1];
    if (last === 'accepted') { const s = C.signWorks(st, id, p.id); assert.ok(s.ok, s.reason); trail.push(`signed ${M(s.funding)} + naming ${M(s.naming)} a year, ${s.start} to ${s.end}`); }
    console.log(`   ${p.name.padEnd(12)} score ${String(v.score).padStart(5)}: ${trail.join(' > ')}`);
  }
  // the same terms twice are not a new offer: no round is used and the talks stay open
  {
    const st = fresh('williams', 9); const o1 = C.defaultOffer(st, 'bmw'); const r1 = C.proposeWorks(st, id, 'bmw', o1);
    if (r1.status === 'counter') {
      for (let i = 0; i < 4; i++) { const again = C.proposeWorks(st, id, 'bmw', o1); assert.equal(again.status, 'same'); }
      let v = C.pitchView(st, id, 'bmw', o1);
      assert.equal(v.round, 1); assert.equal(v.roundsLeft, 2); assert.ok(v.canTalk && v.sameAsLast && !v.meetsCounter && v.counter);
      v = C.pitchView(st, id, 'bmw', v.counter);
      assert.ok(v.meetsCounter && !v.sameAsLast); assert.ok(v.score >= v.need || v.mood === 'Ready to sign', `counter scores ${v.score}`);
      const r2 = C.proposeWorks(st, id, 'bmw', v.counter); assert.equal(r2.status, 'accepted');
      console.log(`   BMW: a repeated offer is refused without using a round; the counter scores ${v.score} of ${v.need} and is accepted in round 2.`);
    } else console.log(`   BMW first answer: ${r1.status}`);
    const rs = C.pitchFactors(st, id, 'bmw').find((x) => x.key === 'results'); assert.ok(/in the 2025 constructors/.test(rs.note), rs.note);
  }
  // the full path with Toyota: sign in 2026, race in 2027
  let offer = C.defaultOffer(state, 'toyota'); let res = null;
  for (let i = 0; i < 3; i++) { res = C.proposeWorks(state, id, 'toyota', offer); if (res.status !== 'counter') break; offer = res.counter; }
  if (res.status !== 'accepted') {       // make the team attractive enough and try again after the cooling-off
    state.engines.toyota.interest = 90; state.engines.toyota.talks = null;
    offer = { ...C.defaultOffer(state, 'toyota'), years: 6 };
    for (let i = 0; i < 3; i++) { res = C.proposeWorks(state, id, 'toyota', offer); if (res.status !== 'counter') break; offer = res.counter; }
  }
  assert.equal(res.status, 'accepted', res.reason);
  const cash0 = S.cash(state, id); const s = C.signWorks(state, id, 'toyota'); assert.ok(s.ok, s.reason);
  assert.equal(s.start, 2027, 'a deal signed in 2026 races in 2027');
  assert.equal(state.teams[id].engine.next.supplier, 'toyota'); assert.ok(S.cash(state, id) <= cash0);
  assert.ok(!C.pitchView(state, id, 'porsche').canTalk, 'one works deal at a time');
  assert.ok(state.inbox.some(m => /Toyota/.test(m.title) && m.link && m.link.screen === 'engine'));
  // play to the new season
  let guard = 0; while (state.season === 2026 && guard++ < 500) { const r = G.advance(state, { maxDays: 7 }); for (const m of state.inbox) m.read = true;
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); }
    else if (r.stop === 'seasonEnd') G.endSeason(state); else if (r.stop === 'newSeason') G.startNextSeason(state);
    else if (r.stop === 'decision' && r.dismissed) { G.acceptOffer(state, G.jobOffers(state)[0].teamId); } }
  assert.equal(state.season, 2027);
  const now = C.engineOf(state, 'williams'); assert.equal(now.id, 'toyota'); assert.equal(now.works, true); assert.equal(now.fee, 0); assert.ok(now.funding > 0);
  assert.equal(state.engines.toyota.status, 'supplier');
  console.log(`2027: Williams runs the ${now.name} unit as a works team. Power ${now.power}, energy ${now.energy}, reliability ${now.reliability}, rating ${now.rating}; works funding ${M(now.funding)} a year. Team name: ${G.teamName(state, 'williams').name}`);
  assert.equal(state.teams.williams.car.name, 'FW49');
  const inc0 = state.teams.williams.finance.season.income.engine || 0; days(state, 40);
  assert.ok((state.teams.williams.finance.season.income.engine || 0) > inc0, 'works funding is paid monthly');
  console.log('engines ok');
}
console.log('ok');
