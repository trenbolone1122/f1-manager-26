// fm_people_dept: drivers, market, staff and academy logic. node tests/fm_people_dept-logic.mjs
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import { DRIVERS, TEAMS } from '../js/data/season.js';
import { JUNIORS, STAFF } from '../js/data/world.js';
import * as WORLD from '../js/data/world.js';
import { invariants } from './fm_people_dept-lib.mjs';

const fresh = (teamId = 'haas', seed = 26, background = 'racer') => G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background }, teamId, seed });
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const M = (n) => S.fmtMoney(n);
const HEX = /^#[0-9a-f]{6}$/i;
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };

// ---------- the world at the start ----------
{
  const state = fresh();
  check(state, 'new game');
  for (const d of DRIVERS) assert.ok(state.drivers[d.id], `season driver ${d.id} missing`);
  for (const j of JUNIORS) assert.ok(state.drivers[j.id], `junior ${j.id} missing`);
  for (const t of TEAMS) {
    const team = state.teams[t.id];
    assert.equal(P.lineup(state, t.id).length, 2);
    assert.ok(team.staff && team.staff.td && team.staff.aero && team.staff.sd && team.staff.re.length === 2, `${t.id} staff`);
  }
  assert.equal(state.teams.haas.staff.tp, null, 'the player replaces the team principal');
  assert.deepEqual(JSON.parse(JSON.stringify(state.drivers)), state.drivers, 'drivers are plain JSON');
  assert.deepEqual(JSON.parse(JSON.stringify(state.staff)), state.staff, 'staff are plain JSON');
  ok(`${Object.keys(state.drivers).length} drivers and ${Object.keys(state.staff).length} staff in the world, every team complete`);

  // what the 3D car and helmet need, for every driver in the world
  const codes = new Set();
  for (const id of Object.keys(state.drivers)) {
    const i = P.driverInfo(state, id), r = P.driverRating(state, id);
    assert.ok(i && i.id === id && i.first != null && i.last, `info ${id}`);
    assert.match(i.code, /^[A-Z]{3}$/, `code of ${id}: ${i.code}`);
    assert.ok(i.helmet && HEX.test(i.helmet.base) && HEX.test(i.helmet.accent) && HEX.test(i.helmet.accent2), `helmet of ${id}`);
    assert.ok(i.cc && /^[a-z]{2}(-[a-z]+)?$/.test(i.cc), `cc of ${id}: ${i.cc}`);
    if (i.role === 'race') { assert.ok(Number.isInteger(i.num), `number of ${id}`); assert.ok(!codes.has(i.code), `code ${i.code} twice on the grid`); codes.add(i.code); assert.ok(i.team); }
    for (const k of ['overall', 'pace', 'racecraft', 'consistency', 'tyre', 'wet']) assert.ok(Number.isFinite(r[k]) && r[k] > 20 && r[k] <= 100, `${id} ${k} ${r[k]}`);
  }
  const wet = (id) => P.driverRating(state, id).wet;
  const grid = Object.values(state.drivers).filter((d) => d.role === 'race');
  const avgWet = grid.reduce((a, d) => a + wet(d.id), 0) / grid.length;
  for (const id of ['verstappen', 'hamilton', 'alonso']) assert.ok(wet(id) >= 92 && wet(id) > avgWet + 4, `${id} wet ${wet(id)} vs grid ${avgWet.toFixed(1)}`);
  ok(`driverInfo and driverRating valid for all drivers; wet: Verstappen ${wet('verstappen')}, Hamilton ${wet('hamilton')}, Alonso ${wet('alonso')}, grid average ${avgWet.toFixed(1)}`);

  // money
  const bill = P.salaryBill(state, 'ferrari');
  assert.ok(bill > 40e6 && bill < 200e6, `Ferrari bill ${bill}`);
  assert.equal(bill, P.driverSalaries(state, 'ferrari') + P.staffSalaries(state, 'ferrari'));
  for (const key of ['designSpeed', 'aeroGain', 'reliability', 'strategy', 'pitStop', 'setup', 'driverDev', 'correlation']) {
    for (const t of TEAMS) { const v = P.staffEffect(state, t.id, key); assert.ok(v > 0.8 && v < 1.25, `${t.id} ${key} ${v}`); }
  }
  assert.equal(P.staffEffect(state, 'ferrari', 'nonsense'), 1);
  const e = P.engineerEffect(state, state.teams.haas.drivers[0]);
  assert.ok(e.engineer && e.setup > 0.8 && e.setup < 1.2);
  ok(`salary bill Ferrari ${M(bill)}; staffEffect within 0.8..1.25 for all teams and keys`);
}

// ---------- negotiation ----------
{
  const state = fresh('haas', 26);
  const team = state.teams.haas;
  const market = P.driverMarket(state, { seat: 'race' });
  assert.ok(market.length > 30, `market has ${market.length}`);
  assert.ok(!market.some((m) => m.team === 'haas'));
  // a star will not come to a small team
  const ver = P.openDriverTalks(state, 'verstappen', { seat: 'race' });
  assert.equal(ver.ok, false); assert.ok(ver.reason);
  // a free agent with a licence will listen
  const target = market.find((m) => m.kind === 'free' && m.willing);
  assert.ok(target, 'a willing free agent');
  const d = state.drivers[target.id];
  let talks = P.openDriverTalks(state, target.id, { seat: 'race' });
  assert.ok(talks.ok, talks.reason);
  assert.ok(talks.ask.salary > 0 && talks.max === 3 && talks.reasons.length);
  // a low offer brings a counter, each counter is lower than the one before, the third refusal ends the talks
  const r1 = P.proposeDriver(state, talks, { ...talks.ask, salary: Math.round(talks.ask.salary * 0.72) });
  assert.equal(r1.status, 'counter'); assert.ok(r1.counter.salary <= talks.fair * 2 && r1.reason);
  const ask0 = Math.round(r1.counter.salary / 1.165 * 1.22);
  const r2 = P.proposeDriver(state, talks, { ...r1.counter, salary: Math.round(ask0 * 0.74) });
  assert.equal(r2.status, 'counter'); assert.ok(r2.counter.salary <= r1.counter.salary, 'he moves towards you');
  const r3 = P.proposeDriver(state, talks, { ...r2.counter, salary: Math.round(ask0 * 0.76) });
  assert.equal(r3.status, 'walked');
  assert.ok(d.cool > state.date, 'cooldown set');
  assert.equal(P.openDriverTalks(state, target.id).ok, false);
  assert.equal(P.signDriver(state, talks).ok, false);
  ok(`${P.fullName(d)}: counter ${M(r1.counter.salary)}, then ${M(r2.counter.salary)}, then walks; talks closed until ${d.cool}`);

  // an insulting offer costs two rounds
  const other = market.find((m) => m.kind === 'free' && m.willing && m.id !== target.id);
  talks = P.openDriverTalks(state, other.id);
  const low = P.proposeDriver(state, talks, { ...talks.ask, salary: Math.round(talks.ask.salary * 0.3) });
  assert.equal(low.status, 'counter'); assert.equal(talks.round, 2);
  // meeting the counter closes the deal; a longer deal and bigger bonuses change what he needs
  const acc = P.proposeDriver(state, talks, { ...low.counter });
  assert.equal(acc.status, 'accepted');
  // the player must say who makes way
  assert.equal(P.signDriver(state, talks).ok, false);
  const opts = P.seatOptions(state, talks);
  assert.equal(opts.length, 2);
  const out = opts[0], cash0 = S.cash(state, 'haas'), sev = out.severance;
  const done = P.signDriver(state, talks, { replaces: out.id, then: 'release' });
  assert.ok(done.ok, done.reason);
  assert.equal(done.start, 'now');
  assert.ok(team.drivers.includes(other.id) && !team.drivers.includes(out.id));
  assert.equal(state.drivers[out.id].role, 'free');
  assert.equal(S.cash(state, 'haas'), cash0 - sev, 'severance paid');
  assert.equal(state.drivers[other.id].contract.salary, low.counter.salary);
  assert.ok(Number.isInteger(state.drivers[other.id].num));
  check(state, 'after signing');
  ok(`${P.fullName(state.drivers[other.id])} signed at ${M(low.counter.salary)}; ${P.fullName(state.drivers[out.id])} released for ${M(sev)}`);

  // renewals start next season and settle the driver
  const keep = state.drivers[team.drivers.find((id) => id !== other.id)];
  const rt = P.openDriverTalks(state, keep.id);
  assert.ok(rt.ok, rt.reason); assert.equal(rt.mode, 'renew'); assert.equal(rt.start, 'next');
  assert.equal(P.proposeDriver(state, rt, rt.ask).status, 'accepted');
  const rs = P.signDriver(state, rt);
  assert.ok(rs.ok, rs.reason);
  assert.ok(keep.next && keep.next.team === 'haas' && keep.next.end >= state.season + 1);
  assert.equal(P.dealType(state, keep.id).ok, false);
  const cc = S.cash(state, 'haas'); const cn = P.cancelNext(state, keep.id);
  assert.ok(cn.ok && cn.cost > 0 && keep.next === null && S.cash(state, 'haas') === cc - cn.cost);
  ok(`renewal of ${P.fullName(keep)} agreed for next season, then cancelled for ${M(cn.cost)}`);

  // swap race driver and reserve, then release a race driver: the seat is never empty
  const res = team.reserve;
  if (res && state.drivers[res].sl) {
    const a = team.drivers[0];
    assert.ok(P.swapDrivers(state, 'haas', a).ok);
    assert.equal(team.reserve, a); assert.ok(team.drivers.includes(res));
    check(state, 'after swap');
    assert.ok(P.swapDrivers(state, 'haas', res).ok);
  }
  const victim = team.drivers[1], c1 = S.cash(state, 'haas'), sv = P.severanceFor(state, victim);
  const rel = P.releaseDriver(state, victim);
  assert.ok(rel.ok && rel.cost === sv && rel.replacement);
  assert.equal(S.cash(state, 'haas'), c1 - sv);
  assert.ok(team.drivers[1] && team.drivers[1] !== victim);
  check(state, 'after release');
  ok(`swap works; releasing ${victim} cost ${M(sv)} and ${rel.replacement} took the seat`);
}

// ---------- a contracted driver costs a release fee and joins next season ----------
{
  const state = fresh('ferrari', 5);
  const m = P.driverMarket(state).find((x) => x.kind === 'contracted' && x.willing && x.fee > 0 && x.role === 'race' && x.fee < S.cash(state, 'ferrari') * 0.5);
  assert.ok(m, 'a contracted driver who would move to Ferrari');
  const talks = P.openDriverTalks(state, m.id);
  assert.ok(talks.ok && talks.start === 'next' && talks.fee === m.fee && talks.from === m.team);
  assert.equal(P.proposeDriver(state, talks, talks.ask).status, 'accepted');
  const opts = P.seatOptions(state, talks), cash0 = S.cash(state, 'ferrari'), their0 = S.cash(state, m.team);
  const r = P.signDriver(state, talks, { replaces: opts[1].id, then: 'release' });
  assert.ok(r.ok, r.reason);
  assert.equal(S.cash(state, 'ferrari'), cash0 - m.fee); assert.equal(S.cash(state, m.team), their0 + m.fee);
  const d = state.drivers[m.id];
  assert.equal(d.team, m.team, 'he sees out the season'); assert.equal(d.next.team, 'ferrari'); assert.equal(d.next.replaces, opts[1].id);
  check(state, 'after buying a driver');
  ok(`${P.fullName(d)} bought out of ${m.team} for ${M(m.fee)}, joins Ferrari next season`);
}

// ---------- staff ----------
{
  const state = fresh('mclaren', 9);
  const team = state.teams.mclaren;
  const mk = P.staffMarket(state);
  assert.ok(mk.some((x) => x.kind === 'free') && mk.some((x) => x.kind === 'contracted'));
  assert.ok(!mk.some((x) => x.role === 'tp'));
  // a free agent starts at once and the person he replaces is paid off
  const free = mk.find((x) => x.kind === 'free' && x.willing && x.role === 'sd');
  assert.ok(free, 'a free sporting director');
  let talks = P.openStaffTalks(state, free.id);
  assert.ok(talks.ok && talks.leave === 0);
  const c = P.proposeStaff(state, talks, { salary: Math.round(talks.ask.salary * 0.8), years: 3 });
  assert.ok(c.status === 'counter' || c.status === 'accepted');
  if (c.status === 'counter') assert.equal(P.proposeStaff(state, talks, c.counter).status, 'accepted');
  const old = team.staff.sd, sev = P.staffSeverance(state, old), cash0 = S.cash(state, 'mclaren');
  let r = P.signStaff(state, talks);
  assert.ok(r.ok && r.joins === state.date);
  assert.equal(team.staff.sd, free.id); assert.equal(state.staff[old].st, 'free'); assert.equal(state.staff[old].team, null);
  assert.equal(S.cash(state, 'mclaren'), cash0 - sev);
  check(state, 'after hiring a free agent');
  ok(`${state.staff[free.id].name} hired as sporting director, ${state.staff[old].name} paid ${M(sev)}`);

  // poaching: gardening leave, the rival fills the gap, the arrival replaces the incumbent later
  const poach = P.staffMarket(state, { role: 'aero' }).find((x) => x.kind === 'contracted' && x.willing);
  assert.ok(poach, 'a head of aerodynamics who would join McLaren');
  talks = P.openStaffTalks(state, poach.id);
  assert.ok(talks.ok && talks.leave === P.LEAVE_DAYS.aero && talks.buyout > 0);
  assert.equal(P.proposeStaff(state, talks, talks.ask).status, 'accepted');
  const from = poach.team, incumbent = team.staff.aero;
  r = P.signStaff(state, talks, { buyout: false });
  assert.ok(r.ok);
  const p = state.staff[poach.id];
  assert.equal(p.st, 'leave'); assert.equal(p.team, null); assert.equal(p.next.team, 'mclaren');
  assert.equal(S.daysBetween(state.date, p.next.from), P.LEAVE_DAYS.aero);
  assert.ok(state.teams[from].staff.aero && state.teams[from].staff.aero !== poach.id, 'the rival appointed a successor');
  assert.equal(team.staff.aero, incumbent, 'the incumbent works until the arrival');
  assert.equal(P.staffDealType(state, poach.id).ok, false);
  check(state, 'during gardening leave');
  state.date = p.next.from; P.staffDay(state);
  assert.equal(team.staff.aero, poach.id); assert.equal(p.st, 'active'); assert.equal(p.next, null);
  assert.equal(state.staff[incumbent].st, 'free');
  check(state, 'after gardening leave');
  ok(`${p.name} poached from ${from}: ${P.LEAVE_DAYS.aero} days of gardening leave, then in the job`);

  // a vacancy is covered by a deputy and hurts
  const before = P.staffEffect(state, 'mclaren', 'reliability');
  const td = team.staff.td; const rel = P.releaseStaff(state, td);
  assert.ok(rel.ok && rel.cost >= 0); assert.equal(team.staff.td, null);
  assert.ok(P.staffEffect(state, 'mclaren', 'reliability') < before);
  assert.ok(P.lineupIssues(state).some((i) => i.screen === 'staff'));
  assert.ok(P.issueCount(state, 'staff') >= 1);
  // the routine fills it again
  P.autoManage(state);
  assert.ok(team.staff.td, 'autoManage appoints a technical director');
  const snap = JSON.stringify(state); P.autoManage(state);
  assert.equal(JSON.stringify(state), snap, 'autoManage is idempotent when nothing is open');
  // engineers can change cars
  const re = team.staff.re.slice(); P.swapEngineers(state, 'mclaren'); assert.deepEqual(team.staff.re, [re[1], re[0]]);
  ok('vacancy covered by a deputy lowers the effect; autoManage fills it and is idempotent');
}

// ---------- the manager's background shows in the staff effects ----------
{
  const a = fresh('williams', 3, 'engineer'), b = fresh('williams', 3, 'racer');
  const keys = ['designSpeed', 'aeroGain', 'reliability', 'strategy', 'pitStop', 'setup'];
  assert.ok(keys.some((k) => P.staffEffect(a, 'williams', k) !== P.staffEffect(b, 'williams', k)), 'a background perk changes at least one effect');
  for (const k of keys) assert.equal(P.staffEffect(a, 'ferrari', k), P.staffEffect(b, 'ferrari', k), 'rivals are not affected');
  ok('background perks fold into staffEffect for the player only');
}

// ---------- academy, scouting, super licence, rookie outings ----------
{
  const state = fresh('williams', 12);
  const team = state.teams.williams;
  const all = P.scoutList(state);
  assert.ok(all.length >= 100, `scout list ${all.length}`);
  const f3 = P.scoutList(state, { series: 'F3' });
  assert.ok(f3.length >= 15 && f3.every((x) => x.series === 'F3'));
  assert.ok(P.scoutList(state, { maxAge: 17 }).every((x) => x.age <= 17));
  assert.ok(P.scoutList(state, { cc: 'gb' }).every((x) => state.drivers[x.id].cc === 'gb'));
  assert.ok(P.scoutList(state, { unattached: true }).every((x) => !x.team));
  assert.ok(P.scoutList(state, { q: 'tsolov' }).length === 1);
  for (const s of ['F2', 'F3', 'FRECA', 'F4', 'IndyCar', 'Super Formula', 'WEC', 'Formula E']) assert.ok(P.scoutList(state, { series: s }).length >= 5, `series ${s}`);
  ok(`scouting list: ${all.length} drivers, filters by series, age, nationality, name and attachment`);

  // reports narrow the estimate
  while (team.academy.length >= P.academyCapacity(state, 'williams')) assert.ok(P.releaseJunior(state, team.academy[team.academy.length - 1]).ok);
  const target = P.scoutList(state, { unattached: true, maxAge: 19 }).find((x) => x.deal.ok && !x.view.exact);
  assert.ok(target);
  const width = (v) => v.potential[1] - v.potential[0];
  const w0 = width(P.scoutView(state, target.id));
  const true0 = state.drivers[target.id].potential;
  assert.ok(P.scoutView(state, target.id).potential[0] <= true0 && true0 <= P.scoutView(state, target.id).potential[1], 'the truth is inside the range');
  const cash0 = S.cash(state, 'williams');
  const sc = P.scoutDriver(state, target.id);
  assert.ok(sc.ok); assert.equal(S.cash(state, 'williams'), cash0 - P.SCOUT_COST);
  assert.equal(P.scoutDriver(state, target.id).ok, false, 'a report is already under way');
  state.date = sc.due; P.scoutingDay(state);
  const w1 = width(P.scoutView(state, target.id));
  assert.ok(w1 < w0, `range ${w0} -> ${w1}`);
  assert.ok(state.inbox.some((m) => /Scouting report/.test(m.title)));
  ok(`scouting ${P.fullName(state.drivers[target.id])}: potential range ${w0} wide, ${w1} after one report`);

  // signing, programme, capacity
  const cap = P.academyCapacity(state, 'williams');
  const deal = P.juniorDeal(state, target.id);
  const c1 = S.cash(state, 'williams');
  const sg = P.signJunior(state, target.id);
  if ((team.academy || []).length > cap || !deal.ok) assert.equal(sg.ok, false);
  else {
    assert.ok(sg.ok, sg.reason); assert.equal(S.cash(state, 'williams'), c1 - deal.fee);
    assert.ok(team.academy.includes(target.id)); assert.equal(state.drivers[target.id].role, 'academy');
    assert.equal(P.scoutView(state, target.id).overall[0], P.scoutView(state, target.id).overall[1], 'own juniors are known');
    const optsP = P.programmeOptions(state, target.id);
    assert.ok(optsP.length >= 3 && optsP.some((o) => o.recommended));
    const front = optsP.find((o) => o.level === 'front');
    const sp = P.setProgramme(state, target.id, front);
    assert.ok(sp.ok, sp.reason);
    assert.ok(P.academyBudget(state, 'williams') > 0);
    assert.ok(P.academyView(state, target.id).licence.need === P.SL_NEED);
    check(state, 'after signing a junior');
    ok(`${P.fullName(state.drivers[target.id])} signed for ${M(deal.fee)}; ${front.series} ${front.level} seat ${M(front.cost)}; academy ${team.academy.length}/${cap}`);
    assert.ok(P.releaseJunior(state, target.id).ok); assert.ok(!team.academy.includes(target.id));
  }

  // super licence gate
  const noLicence = Object.values(state.drivers).find((d) => d.role === 'free' && !d.sl && d.series === 'F3' && P.age(state, d) >= 18);
  assert.equal(P.dealType(state, noLicence.id, 'race').ok, false);
  const sl = P.superLicence(state, noLicence.id);
  assert.ok(!sl.held && sl.points < sl.need && sl.byYear.length === 3);
  assert.ok(P.superLicence(state, 'verstappen').held);
  ok(`no licence, no race seat: ${P.fullName(noLicence)} has ${sl.points} of ${sl.need} points`);

  // rookie outings
  const ro = P.rookieOutings(state, 'williams');
  assert.equal(ro.required, 4); assert.ok(ro.remaining <= 4);
  if (ro.eligible.length) {
    const id = ro.eligible[0], before = state.drivers[id].rating.overall;
    assert.ok(P.recordRookieOuting(state, id).ok);
    assert.equal(P.rookieOutings(state, 'williams').done, ro.done + 1);
    assert.ok(state.drivers[id].rating.overall >= before);
    ok(`rookie outing recorded for ${id}: ${ro.done + 1} of ${ro.required}`);
    const plan = P.planRookieOuting(state, id);
    assert.ok(plan.ok && plan.round === 1, JSON.stringify(plan));
    assert.equal(P.rookiePlan(state).id, id);
    const mod = (await import('../js/mgr/people.js')).default;
    mod.onRoundEnd(state, { round: 1, sessions: {} });
    assert.equal(P.rookiePlan(state), null);
    assert.equal(P.rookieOutings(state, 'williams').done, ro.done + 2);
    assert.ok(!P.planRookieOuting(state, 'verstappen').ok);
    ok(`booked outing runs at round ${plan.round} and counts once`);
    // the rookie takes one race driver's car for that practice session
    const [da, db] = state.teams.williams.drivers; const slower = state.drivers[da].rating.overall <= state.drivers[db].rating.overall ? da : db, faster = slower === da ? db : da;
    const snap = JSON.stringify(state);
    const probe = P.rookieBooking(state, id); assert.ok(probe.ok && probe.round === 1 && probe.car === slower, JSON.stringify(probe));
    assert.equal(JSON.stringify(state), snap, 'asking about a booking changes nothing');
    assert.equal(P.practiceSwap(state), null); assert.equal(P.rookieNote(state), null);
    const b2 = P.planRookieOuting(state, id, { car: faster });
    assert.ok(b2.ok && b2.car === faster); assert.ok(Number.isInteger(state.drivers[id].num), 'the rookie has a car number');
    assert.deepEqual(P.practiceSwap(state), { rookie: id, replaces: faster, round: 1 });
    assert.equal(P.practiceSwap(state, 'williams', 2), null, 'only at the round he is booked for');
    assert.equal(P.practiceSwap(state, 'ferrari'), null);
    assert.ok(P.rookieNote(state).includes(state.drivers[id].last) && P.rookieNote(state).includes(state.drivers[faster].last));
    const info = P.driverInfo(state, id); assert.ok(info.code && info.num != null && info.helmet && info.team === 'williams', 'the rookie can be put in a car');
    P.recordRookieOuting(state, id);                       // what game.js calls when the practice result lists him
    assert.equal(P.practiceSwap(state), null); assert.equal(P.rookiePlan(state), null);
    assert.equal(P.rookieOutings(state, 'williams').done, ro.done + 3);
    mod.onRoundEnd(state, { round: 1, sessions: {} });
    assert.equal(P.rookieOutings(state, 'williams').done, ro.done + 3, 'not counted a second time at the end of the round');
    // he took the car but stayed in the garage: no outing, and the manager is told
    assert.ok(P.planRookieOuting(state, id, { car: faster }).ok);
    const inbox0 = state.inbox.length;
    mod.onRoundEnd(state, { round: 1, sessions: { practice: { classification: [{ driverId: id, teamId: 'williams', laps: 2 }] } } });
    assert.equal(P.rookieOutings(state, 'williams').done, ro.done + 3, 'two laps are not an outing');
    assert.equal(P.rookiePlan(state), null);
    assert.ok(state.inbox.length === inbox0 + 1 && /did not count/.test(JSON.stringify(state.inbox)), 'the sporting director reports it');
    ok(`a booked rookie takes ${state.drivers[faster].last}'s car for one practice session and the outing counts once`);
  } else ok('no eligible rookie at Williams at the start (outings counted through race rookies)');

  // promotion of an academy driver with a licence
  const own = (team.academy || []).map((id) => state.drivers[id]).find((d) => P.age(state, d) >= 18);
  if (own) {
    const pr = P.promoteDriver(state, own.id, 'reserve');
    assert.ok(pr.ok, pr.reason); assert.equal(team.reserve, own.id); assert.equal(own.role, 'reserve');
    check(state, 'after promotion to reserve');
    if (own.sl) {
      const o = P.seatOptions(state, { team: 'williams', id: own.id, start: 'now' });
      const pp = P.promoteDriver(state, own.id, 'race', { replaces: o[0].id, then: 'reserve' });
      assert.ok(pp.ok, pp.reason); assert.ok(team.drivers.includes(own.id)); assert.equal(team.reserve, o[0].id);
      check(state, 'after promotion to a race seat');
    } else assert.equal(P.promoteDriver(state, own.id, 'race', { replaces: team.drivers[0] }).ok, false);
    ok(`${P.fullName(own)} promoted from the academy`);
  }
}

// ---------- pre-season programme change: only the difference is charged ----------
{
  const state = fresh('williams', 5);
  const id = state.teams.williams.academy.find((x) => P.programmeOptions(state, x).length >= 3 && P.academyView(state, x).next);
  assert.ok(id, 'a Williams junior with a funded ladder seat');
  const v0 = P.academyView(state, id).next;
  assert.equal(v0.series, state.drivers[id].series); assert.equal(v0.level, state.drivers[id].level);
  const other = P.programmeOptions(state, id).find((o) => o.series === v0.series && o.level !== v0.level);
  const c0 = S.cash(state, 'williams');
  const r = P.setProgramme(state, id, { series: other.series, level: other.level });
  assert.ok(r.ok, r.reason); assert.equal(c0 - S.cash(state, 'williams'), other.cost - v0.cost);
  const v1 = P.academyView(state, id).next; assert.equal(v1.level, other.level); assert.equal(v1.cost, other.cost);
  const back = P.setProgramme(state, id, { series: v0.series, level: v0.level });
  assert.ok(back.ok); assert.equal(S.cash(state, 'williams'), c0);
  ok('pre-season seat change settles the difference only and shows as the current programme');
}

// ---------- career totals start from the end of 2025 ----------
{
  const C = WORLD.CAREER_2025;
  assert.ok(C && typeof C === 'object', 'js/data/world.js exports CAREER_2025');
  assert.equal(P.CAREER_2025, C);
  const KEYS = ['titles', 'wins', 'podiums', 'poles', 'starts'];
  const row = (x) => Object.fromEntries(KEYS.map((k, i) => [k, (Array.isArray(x) ? x[i] : x && x[k]) || 0]));
  const state = fresh('haas', 31);
  assert.equal(state.people.v, 9);
  let debutants = 0, lower = 0;
  for (const b of DRIVERS) {
    const want = row(C[b.id]), d = state.drivers[b.id];
    assert.deepEqual(d.stats, want, `${b.id} starts the career on his totals at the end of 2025`);
    assert.deepEqual(P.driverInfo(state, b.id).stats, want); assert.deepEqual(P.careerBase(b.id), want);
    for (const k of KEYS) assert.ok(want[k] <= (b.stats[k] || 0), `${b.id} ${k}: ${want[k]} at the end of 2025 but ${b.stats[k]} after Round 20 of 2026`);
    if (want.starts < b.stats.starts) lower++;
    if (want.starts === 0) { debutants++; assert.equal(d.rookie, true, `${b.id} has never started a Grand Prix and is a rookie`); }
    else if (want.starts > 2) assert.equal(d.rookie, false);
  }
  for (const id of Object.keys(C)) assert.ok(state.drivers[id], `CAREER_2025 has ${id}, who is not in the world`);
  for (const id of state.teams.haas.drivers) assert.ok(state.drivers[id].stats.starts < DRIVERS.find((b) => b.id === id).stats.starts, `${id} has the 2026 season still to drive`);
  assert.ok(lower >= 20, `only ${lower} drivers have fewer starts than after Round 20`);
  // the baseline does not move on a load, and a save round trip is unchanged
  const text = G.serialize(state); assert.equal(G.serialize(G.deserialize(text)), text);

  // an older save (race drivers counted from the Round 20 figures, veterans in world.js with starts only) is rebased once
  const old = JSON.parse(text); old.people.v = 2;
  const debutant = (DRIVERS.find((b) => row(C[b.id]).starts === 0 && b.stats.starts > 0) || { id: 'lindblad' }).id;
  const played = { verstappen: { wins: 3, podiums: 5, poles: 2, starts: 8 }, hamilton: { starts: 8 }, [debutant]: { starts: 8, podiums: 1 } };
  for (const b of DRIVERS) { const d = old.drivers[b.id]; d.stats = { ...row(b.stats) }; for (const [k, v] of Object.entries(played[b.id] || {})) d.stats[k] += v; }
  for (const j of JUNIORS) if (!DRIVERS.some((b) => b.id === j.id)) old.drivers[j.id].stats = row({ starts: j.starts || 0 });
  for (const [id, pl] of Object.entries(played)) old.records.drivers[id] = { n: id, w: pl.wins || 0, p: pl.podiums || 0, pl: pl.poles || 0, pts: 0, s: pl.starts || 0, t: 0 };
  old.records.drivers.verstappen.t = 1;                    // a title won in this career that the old code never added to his totals
  const loaded = G.deserialize(JSON.stringify(old));
  assert.equal(loaded.people.v, 9);
  for (const b of DRIVERS) {
    const want = row(C[b.id]); for (const [k, v] of Object.entries(played[b.id] || {})) want[k] += v;
    if (b.id === 'verstappen') want.titles += 1;
    assert.deepEqual(loaded.drivers[b.id].stats, want, `${b.id} rebased`);
  }
  for (const id of Object.keys(C)) if (!DRIVERS.some((b) => b.id === id)) assert.deepEqual(loaded.drivers[id].stats, row(C[id]), `${id} picks up his full record`);
  assert.equal(loaded.drivers.ricciardo.stats.wins, 8); assert.equal(loaded.drivers[debutant].stats.starts, 8);
  const again = G.serialize(loaded); assert.equal(G.serialize(G.deserialize(again)), again, 'the rebase runs once');
  check(loaded, 'rebased save');
  // totals never go below zero
  const low = JSON.parse(JSON.stringify(old)); low.drivers.norris.stats.wins = 0;
  assert.equal(G.deserialize(JSON.stringify(low)).drivers.norris.stats.wins, Math.max(0, row(C.norris).wins - DRIVERS.find((b) => b.id === 'norris').stats.wins));

  // a championship won in this career is added at the end of that season
  const st2 = fresh('haas', 31); const before = st2.drivers.verstappen.stats.titles;
  st2.records.drivers.verstappen = { n: 'Max Verstappen', w: 0, p: 0, pl: 0, pts: 0, s: 0, t: 1 };
  P.default.onSeasonEnd(st2);
  assert.equal(st2.drivers.verstappen.stats.titles, before + 1); assert.equal(P.driverInfo(st2, 'verstappen').stats.titles, row(C.verstappen).titles + 1);
  ok(`career totals start from the end of 2025 (${debutants} debutants on zero, ${lower} drivers below their Round 20 figures); older saves are rebased once, titles won in the career count`);
}

// ---------- last-round fixes: a driver retired in real life, inbox wording ----------
{
  const state = fresh('haas', 26);
  const ric = state.drivers.ricciardo;
  assert.equal(ric.role, 'retired'); assert.equal(ric.retired, 2024); assert.equal(ric.stats.wins, 8); assert.equal(ric.team, null);
  for (const seat of ['race', 'reserve']) assert.ok(!P.driverMarket(state, { seat }).some((r) => r.id === 'ricciardo'), 'not on the market');
  assert.equal(P.retiredAtStart('magnussen'), 0); assert.equal(P.retiredAtStart('hamilton'), 0);
  // an older save had him as a free agent: he retires on load, once, unless the player has signed him for next year
  const text = G.serialize(state), old = JSON.parse(text);
  old.people.v = 3; Object.assign(old.drivers.ricciardo, { role: 'free', morale: 60, sl: true, slp: [0, 20, 20] }); delete old.drivers.ricciardo.retired;
  const loaded = G.deserialize(JSON.stringify(old));
  assert.equal(loaded.people.v, 9); assert.equal(loaded.drivers.ricciardo.role, 'retired'); assert.equal(loaded.drivers.ricciardo.retired, 2024);
  old.drivers.ricciardo.next = { team: 'haas', seat: 'race', salary: 2e6, end: 2027 };
  assert.equal(G.deserialize(JSON.stringify(old)).drivers.ricciardo.role, 'free', 'a signed deal is honoured');
  check(loaded, 'save with a retired free agent');
  // the season-end notes: real championship names for 2026, no title for the mixed bucket, nobody retires the day he wins one
  const st = fresh('haas', 26); st.log = []; st.inbox = [];
  P.default.onSeasonEnd(st);
  const lines = [...(st.log || []), ...(st.inbox || [])].map((m) => [m.title, m.text, m.body, m.detail].filter(Boolean).join(' | '));
  const all = lines.join('\n');
  assert.ok(!/the other title/.test(all), 'the series bucket does not leak');
  assert.ok(/Nikita Johnson wins the Indy NXT title/.test(all), 'real 2026 champions are named with their championship');
  assert.ok(!/\b1 (wins|starts|titles)\b/.test(all), 'plural of one');
  assert.ok(!/Daniel Ricciardo/.test(all), 'a retired driver does not retire again');
  for (let y = 0; y < 12; y++) {
    const s2 = fresh('haas', 40 + y); s2.log = []; s2.inbox = [];
    P.default.onSeasonEnd(s2);
    const t2 = [...(s2.log || []), ...(s2.inbox || [])].map((m) => [m.title, m.text].filter(Boolean).join(' ')).filter(Boolean);
    const champs = t2.map((x) => / wins the /.test(x) && x.split(' wins the ')[0]).filter(Boolean);
    for (const c of champs) assert.ok(!t2.some((x) => x.startsWith(`${c} retires`)), `${c} wins a title and retires on the same day`);
    assert.ok(!t2.some((x) => /the other title/.test(x)));
  }
  ok('Ricciardo starts retired and older saves follow; title notes name a real championship; counts of one are singular');
}

// ---------- generated people ----------
{
  const state = fresh('audi', 4);
  const real = new Set([...DRIVERS, ...JUNIORS].map((d) => `${d.first} ${d.last}`.toLowerCase()).concat(STAFF.map((s) => s.name.toLowerCase())));
  const lastNames = new Set(DRIVERS.map((d) => d.last.toLowerCase()));
  const seen = new Set(); let stars = 0;
  for (let i = 0; i < 300; i++) {
    const d = P.makeJunior(state, { entry: 'F4', star: i % 12 === 0 });
    const name = `${d.first} ${d.last}`.toLowerCase();
    assert.ok(d.gen === true, 'flagged generated'); assert.ok(!real.has(name), `generated name ${name} is a real person`);
    assert.ok(!lastNames.has(d.last.toLowerCase()), `generated driver carries a Formula 1 surname: ${name}`);
    assert.ok(!seen.has(d.id)); seen.add(d.id);
    const a = P.age(state, d); assert.ok(a >= 14 && a <= 18, `age ${a}`);
    assert.ok(d.potential >= d.rating.overall && d.potential <= 99);
    if (d.potential >= 90) stars++;
    const info = P.driverInfo(state, d.id);
    assert.ok(info.generated && HEX.test(info.helmet.base) && HEX.test(info.helmet.accent) && info.helmet.base.toLowerCase() !== info.helmet.accent.toLowerCase());
  }
  assert.ok(stars >= 5 && stars <= 120, `future stars among 300 newcomers: ${stars}`);
  for (const role of ['td', 'aero', 're', 'sd']) for (let i = 0; i < 40; i++) { const s = P.makeStaff(state, role); assert.ok(s.gen && s.st === 'free' && !real.has(s.name.toLowerCase())); }
  ok(`300 generated juniors and 160 generated staff: none shares a name with a real person, ${stars} with potential 90 or more`);
}

// ---------- Lewis Hamilton's 2027 option ----------
{
  const state = fresh('haas', 44);
  const h = state.drivers.hamilton;
  assert.deepEqual(h.contract.option, { season: 2027, by: 'driver' }); assert.equal(h.contract.end, 2027); assert.equal(h.team, 'ferrari');
  assert.ok(P.optionOpen(state, h));
  assert.ok(state.inbox.some((m) => /Lewis Hamilton holds an option for 2027/.test(m.title)), 'the player is told about the option');
  // free to leave for the player's team, and ready to talk; every other team is turned down and cannot take him
  assert.equal(P.buyoutFor(state, 'hamilton'), 0);
  const type = P.dealType(state, 'hamilton', 'race'); assert.ok(type.ok && type.mode === 'sign' && type.start === 'next' && type.fee === 0);
  const mine = P.driverInterest(state, 'hamilton', 'haas', 'race'); assert.ok(mine.willing && mine.score >= 60, `interest in the player's team ${mine.score}`);
  for (const t of TEAMS) if (t.id !== 'haas' && t.id !== 'ferrari') assert.ok(!P.driverInterest(state, 'hamilton', t.id, 'race').willing, `${t.id} cannot tempt him`);
  const dm = P.driverDemand(state, 'hamilton', 'haas', 'race'); assert.ok(dm.ask <= 62e6 && dm.floor >= 0.8 * 60e6 - 1, `asks ${M(dm.ask)}`);
  const row = P.driverMarket(state, { seat: 'race' }).find((x) => x.id === 'hamilton');
  assert.ok(row && row.kind === 'expiring' && row.option === 2027 && row.fee === 0 && row.willing);
  // signing him: no fee, he sees the season out at Ferrari, Ferrari have a seat to fill
  const talks = P.openDriverTalks(state, 'hamilton', { seat: 'race' }); assert.ok(talks.ok && talks.fee === 0);
  assert.equal(P.proposeDriver(state, talks, talks.ask).status, 'accepted');
  const cash = S.cash(state, 'haas');
  const sg = P.signDriver(state, talks, { replaces: state.teams.haas.drivers[1], then: 'release' });
  assert.ok(sg.ok && sg.fee === 0); assert.equal(S.cash(state, 'haas'), cash);
  assert.equal(h.team, 'ferrari'); assert.equal(h.next.team, 'haas'); assert.ok(!P.optionOpen(state, h)); assert.equal(P.seatPlan(state, 'ferrari').open, 1);
  assert.ok(!P.dealType(state, 'hamilton', 'race').ok, 'cannot be signed twice');
  check(state, 'option used');
  ok(`Hamilton's 2027 option: open to the player's team with no release fee (asks ${M(dm.ask)}), closed to every other team`);
}
{
  // the player's own driver: nothing to sign, no note
  const state = fresh('ferrari', 44);
  assert.ok(state.drivers.hamilton.contract.option && !state.inbox.some((m) => /holds an option/.test(m.title)));
  // an older save gets the option once, and the note with it
  const old = fresh('williams', 9); delete old.drivers.hamilton.contract.option; old.people.v = 4; old.inbox = old.inbox.filter((m) => !/holds an option/.test(m.title));
  const n0 = old.inbox.length; const back = G.deserialize(G.serialize(old));
  assert.deepEqual(back.drivers.hamilton.contract.option, { season: 2027, by: 'driver' }); assert.equal(back.people.v, 9); assert.equal(back.inbox.filter((m) => m.title !== 'Final seasons').length, n0 + 1);
  const again = G.deserialize(G.serialize(back)); assert.equal(again.inbox.length, back.inbox.length);
  // not added once he has moved or re-signed
  const moved = fresh('williams', 9); delete moved.drivers.hamilton.contract.option; delete moved.drivers.hamilton.contract.est; moved.people.v = 4;
  assert.ok(!G.deserialize(G.serialize(moved)).drivers.hamilton.contract.option);
  ok('the option reaches older saves once and is left off a contract that is no longer the original');
}

console.log(`\nfm_people_dept logic: ${n} groups passed`);
