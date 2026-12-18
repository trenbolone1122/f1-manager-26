// fm_people_dept: failed talks and the second chance (CONTRACT.md Update 5, section C). node tests/fm_people_dept-talks.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import People from '../js/mgr/people.js';
import { invariants } from './fm_people_dept-lib.mjs';

const fresh = (teamId = 'haas', seed = 26) => G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed });
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const clone = (x) => JSON.parse(JSON.stringify(x));
const M = (n) => S.fmtMoney(n);
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const day = (state, plus) => { state.date = S.addDays(state.date, plus); };
// lets the people department see every day pass (salaries, notes, rival moves), without the rest of the game
const pass = (state, days) => { for (let i = 0; i < days; i++) { state.date = S.addDays(state.date, 1); People.onDay(state); } };
const notes = (state, last) => state.inbox.filter((m) => m.title === `${last} will talk again`);
const FIRST = /^Talks broke down\. You can come back once more after \d{1,2} [A-Z][a-z]{2} \d{4}\.$/;
const twice = (name) => new RegExp(`^Talks broke down twice\\. ${name} will listen again after \\d{1,2} [A-Z][a-z]{2} \\d{4}\\.$`);

// Three offers he turns down: two counters, then he walks. Returns the talks and his last counter.
function failDriver(state, id, seat = 'race') {
  const talks = P.openDriverTalks(state, id, { seat }); assert.ok(talks.ok, talks.reason);
  const open = clone(talks.ask); let last = null, r;
  for (let i = 0; i < 3; i++) {
    r = P.proposeDriver(state, talks, { ...talks.ask, salary: Math.round(talks._floor * 0.9) });
    if (r.status === 'counter') last = clone(r.counter);
  }
  assert.equal(r.status, 'walked');
  return { talks, open, last, result: r };
}
function failStaff(state, id) {
  const talks = P.openStaffTalks(state, id); assert.ok(talks.ok, talks.reason);
  const open = clone(talks.ask); let last = null, r;
  for (let i = 0; i < 3; i++) {
    r = P.proposeStaff(state, talks, { ...talks.ask, salary: Math.round(talks._floor * 0.9) });
    if (r.status === 'counter') last = clone(r.counter);
  }
  assert.equal(r.status, 'walked');
  return { talks, open, last, result: r };
}
// The least salary he accepts for a package at this point in the talks (the state and the talks are copied for every probe).
function threshold(state, talks, pkg, propose = P.proposeDriver, step = 50e3) {
  let lo = 0, hi = Math.ceil(talks.ask.salary * 2 / step);
  const acc = (k) => propose(clone(state), clone(talks), { ...pkg, salary: k * step }).status === 'accepted';
  assert.ok(acc(hi));
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (acc(mid)) hi = mid; else lo = mid; }
  return hi * step;
}
const freeAgent = (state, skip = []) => P.driverMarket(state, { seat: 'race' }).find((m) => m.kind === 'free' && m.willing && !skip.includes(m.id));

// ---------- drivers: first failure, the wait, the second attempt ----------
{
  const state = fresh('haas', 26);
  const target = freeAgent(state); assert.ok(target, 'a willing free agent');
  const d = state.drivers[target.id], t0 = state.date;
  const f1 = failDriver(state, d.id);
  assert.equal(d.cool, S.addDays(t0, 14), 'first failure: 14 days');
  assert.equal(P.RETRY_DAYS, 14); assert.equal(P.COOL_DAYS, 45);
  assert.equal(d.talk.n, 1); assert.equal(d.talk.on, t0);
  const line = `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(t0, 13))}.`;
  assert.equal(f1.result.wait, line); assert.equal(f1.talks.wait, line); assert.equal(f1.result.fails, 1);
  assert.match(line, FIRST);
  let type = P.dealType(state, d.id, 'race');
  assert.equal(type.ok, false); assert.equal(type.reason, line); assert.equal(type.wait.n, 1); assert.equal(type.wait.until, d.cool);
  assert.equal(P.dealType(state, d.id, 'reserve').reason, line, 'both seats wait');
  const row = P.driverMarket(state, { seat: 'race' }).find((x) => x.id === d.id);
  assert.ok(!row.willing && row.blocker === line && row.wait.n === 1);
  assert.deepEqual(P.driverTalksWait(state, d.id), { n: 1, until: d.cool, line });
  assert.equal(P.openDriverTalks(state, d.id).ok, false);
  assert.equal(P.proposeDriver(state, f1.talks, f1.talks.ask).status, 'walked', 'the old talks are over');
  day(state, 13);
  assert.equal(P.openDriverTalks(state, d.id).ok, false, 'still blocked on day 13');
  assert.equal(P.openDriverTalks(state, d.id).reason, line);
  day(state, 1);
  assert.equal(P.dealType(state, d.id, 'race').ok, true, 'open again on day 14');
  assert.equal(P.driverTalksWait(state, d.id), null);
  ok(`${P.fullName(d)}: first failure gives 14 days ("${line}"), blocked on day 13, open on day 14`);

  // the second attempt: fresh rounds, the same minimum, his last counter as the opening position
  const t2 = P.openDriverTalks(state, d.id); assert.ok(t2.ok, t2.reason);
  assert.equal(t2.attempt, 2); assert.equal(t2.round, 0); assert.equal(t2.max, 3);
  assert.equal(t2.note, `Second and last attempt. ${d.last} remembers where the talks ended.`);
  assert.equal(t2._floor, f1.talks._floor, 'the same minimum');
  assert.deepEqual(t2.ask, f1.last, 'opens at his last counter');
  assert.ok(f1.last.salary < f1.open.salary, 'which is below his first ask');
  assert.equal(P.driverMarket(state, { seat: 'race' }).find((x) => x.id === d.id).ask, f1.last.salary, 'the market row shows it');
  // the memory is used, not worked out again: a world in which he would ask something else today changes nothing
  { const other = clone(state); other.rng.seed = (other.rng.seed || 0) + 7; const dm = P.driverDemand(other, d.id, 'haas', 'race'); const tt = P.openDriverTalks(other, d.id);
    assert.notEqual(dm.floor, f1.talks._floor); assert.equal(tt._floor, f1.talks._floor); assert.deepEqual(tt.ask, f1.last); }
  // not softer, not harsher: what he accepts is exactly what he accepted at the table, for his package and for others
  const before = clone(state); before.date = t0; delete before.drivers[d.id].cool; delete before.drivers[d.id].talk;
  const table = P.openDriverTalks(before, d.id);
  P.proposeDriver(before, table, { ...table.ask, salary: Math.round(table._floor * 0.9) }); P.proposeDriver(before, table, { ...table.ask, salary: Math.round(table._floor * 0.9) });
  assert.deepEqual(table.ask, f1.last, 'the same point in the first talks');
  for (const pkg of [f1.last, { ...f1.last, years: 1 }, { ...f1.last, years: 5, status: 1 }, { ...f1.last, win: 0, podium: 0 }]) {
    const a = threshold(before, table, pkg), b = threshold(state, t2, pkg);
    assert.equal(b, a, `least accepted salary ${M(b)} against ${M(a)} at the table`);
  }
  assert.ok(threshold(state, t2, f1.last) <= f1.last.salary);
  // counters in the second attempt never go above where he stood, and never below what he needs
  const need = threshold(state, t2, f1.last);
  const c1 = P.proposeDriver(state, t2, { ...t2.ask, salary: Math.round(t2._floor * 0.9) });
  assert.equal(c1.status, 'counter'); assert.ok(c1.counter.salary <= f1.last.salary && c1.counter.salary >= need - 50e3, `counter ${M(c1.counter.salary)}`);
  const c2 = P.proposeDriver(state, t2, { ...t2.ask, salary: Math.round(t2._floor * 0.9) });
  assert.equal(c2.status, 'counter'); assert.ok(c2.counter.salary <= c1.counter.salary);
  assert.equal(P.proposeDriver(clone(state), clone(t2), { ...t2.ask }).status, 'accepted', 'his stated terms are always accepted');
  ok(`second attempt: opens at ${M(f1.last.salary)} (first ask ${M(f1.open.salary)}), same minimum, accepts from ${M(need)} as at the table, counters ${M(c1.counter.salary)} then ${M(c2.counter.salary)}`);

  // second failure: the long wait, then the cycle starts again
  const t1 = state.date;
  const w = P.proposeDriver(state, t2, { ...t2.ask, salary: Math.round(t2._floor * 0.9) });
  assert.equal(w.status, 'walked'); assert.equal(w.fails, 2);
  assert.equal(d.cool, S.addDays(t1, 45), 'second failure: 45 days');
  assert.equal(d.talk.n, 2); assert.ok(!d.talk.ask && !d.talk.floor && !d.talk.note, 'nothing is remembered into the next cycle');
  const line2 = `Talks broke down twice. ${d.last} will listen again after ${S.fmtDate(S.addDays(t1, 44))}.`;
  assert.equal(w.wait, line2); assert.match(line2, twice(d.last));
  assert.equal(P.dealType(state, d.id).reason, line2); assert.equal(P.driverTalksWait(state, d.id).n, 2);
  day(state, 44); assert.equal(P.openDriverTalks(state, d.id).ok, false, 'blocked on day 44');
  day(state, 1);
  const t3 = P.openDriverTalks(state, d.id); assert.ok(t3.ok, t3.reason);
  assert.ok(!t3.attempt && !t3.note, 'a new cycle is a first attempt');
  assert.equal(t3.ask.salary, P.driverDemand(state, d.id, 'haas', 'race').ask, 'with a fresh position');
  const t5 = state.date; failDriver(state, d.id);
  assert.equal(d.cool, S.addDays(t5, 14), 'the first failure of the new cycle gives 14 days again'); assert.equal(d.talk.n, 1);
  check(state, 'after failed talks');
  ok(`second failure gives 45 days ("${line2}"); after it the cycle starts again with 14 days`);
}

// ---------- drivers: leaving the table ----------
{
  const state = fresh('haas', 26);
  const a = freeAgent(state), d = state.drivers[a.id];
  // opening talks and leaving without an offer costs nothing
  let talks = P.openDriverTalks(state, d.id);
  assert.deepEqual(P.endDriverTalks(state, talks, { dry: true }), { failed: false });
  assert.deepEqual(P.endDriverTalks(state, talks), { failed: false });
  assert.ok(!d.cool && !d.talk && P.dealType(state, d.id).ok);
  // leaving after an offer is a failure; the dry run says so and changes nothing
  talks = P.openDriverTalks(state, d.id);
  const c = P.proposeDriver(state, talks, { ...talks.ask, salary: Math.round(talks._floor * 0.9) }); assert.equal(c.status, 'counter');
  const dry = P.endDriverTalks(state, talks, { dry: true });
  assert.ok(dry.failed && dry.n === 1); assert.match(dry.line, FIRST); assert.ok(!d.cool && !d.talk && talks.status === 'open');
  const m0 = d.morale;
  const end = P.endDriverTalks(state, talks);
  assert.ok(end.failed && end.n === 1 && end.line === dry.line); assert.equal(talks.status, 'walked'); assert.equal(talks.wait, end.line);
  assert.equal(d.cool, S.addDays(state.date, 14)); assert.deepEqual(d.talk.ask, c.counter); assert.equal(d.morale, m0);
  assert.deepEqual(P.endDriverTalks(state, talks), { failed: false }, 'calling it again changes nothing');
  assert.equal(d.talk.n, 1);
  // ending the second attempt early is the second failure
  day(state, 14);
  talks = P.openDriverTalks(state, d.id); assert.equal(talks.attempt, 2); assert.deepEqual(talks.ask, c.counter);
  assert.deepEqual(P.endDriverTalks(state, talks), { failed: false }, 'looking in on the second attempt without an offer is free');
  talks = P.openDriverTalks(state, d.id); assert.equal(talks.attempt, 2);
  P.proposeDriver(state, talks, { ...talks.ask, salary: Math.round(talks._floor * 0.9) });
  const dry2 = P.endDriverTalks(state, talks, { dry: true }); assert.equal(dry2.n, 2); assert.match(dry2.line, twice(d.last));
  const end2 = P.endDriverTalks(state, talks); assert.equal(end2.n, 2); assert.equal(d.cool, S.addDays(state.date, 45));
  ok(`ending talks: free before an offer, a failure after one (14 days, then 45), and the dry run changes nothing`);

  // terms agreed and not signed: no wait, but he holds the player to them
  const b = freeAgent(state, [d.id]), e = state.drivers[b.id];
  talks = P.openDriverTalks(state, e.id);
  const least = threshold(state, talks, talks.ask), agreed = { ...talks.ask, salary: least + 500e3 };
  assert.equal(P.proposeDriver(state, talks, agreed).status, 'accepted');
  assert.deepEqual(P.endDriverTalks(state, talks, { dry: true }), { failed: false, held: true });
  assert.deepEqual(P.endDriverTalks(state, talks), { failed: false, held: true });
  assert.ok(!e.cool && e.talk.n === 0 && P.dealType(state, e.id).ok, 'no wait');
  assert.equal(P.signDriver(state, talks, { replaces: state.teams.haas.drivers[1], then: 'release' }).ok, false, 'the old talks cannot be signed any more');
  const again = P.openDriverTalks(state, e.id);
  assert.ok(!again.attempt); assert.deepEqual(again.ask, agreed, 'he opens at the agreed terms');
  assert.equal(again.note, `${e.last} stands by the terms you agreed last time and will not take less.`);
  assert.equal(threshold(state, again, agreed), agreed.salary, 'and takes no less');
  assert.ok(threshold(state, again, { ...agreed, years: 1 }) >= threshold(state, talks.status === 'left' ? { ...talks, status: 'open', agreed: null } : talks, { ...agreed, years: 1 }), 'for any package');
  const lowr = P.proposeDriver(state, again, { ...agreed, salary: least }); assert.equal(lowr.status, 'counter'); assert.equal(lowr.counter.salary, agreed.salary);
  assert.equal(P.proposeDriver(state, again, { ...agreed }).status, 'accepted');
  const sg = P.signDriver(state, again, { replaces: state.teams.haas.drivers[1], then: 'release' }); assert.ok(sg.ok, sg.reason);
  assert.ok(!e.cool && !e.talk, 'a signature clears it');
  check(state, 'after held terms');
  ok(`${P.fullName(e)}: agreed at ${M(agreed.salary)} and left unsigned, no wait, he opens at ${M(again.ask.salary)} next time and takes no less (he would have taken ${M(least)})`);
}

// ---------- refusals on principle are not failed talks ----------
{
  const state = fresh('haas', 26);
  const ver = P.openDriverTalks(state, 'verstappen', { seat: 'race' });
  assert.equal(ver.ok, false); assert.ok(!state.drivers.verstappen.cool && !state.drivers.verstappen.talk, 'not interested: nothing counted');
  assert.deepEqual(P.endDriverTalks(state, ver), { failed: false });
  // no licence, signed elsewhere, retiring: the same
  const junior = Object.values(state.drivers).find((x) => x.role === 'academy' && !x.sl);
  assert.equal(P.openDriverTalks(state, junior.id, { seat: 'race' }).ok, false); assert.ok(!junior.cool && !junior.talk);
  // a rival signs him while the player is at the table: the talks end, and it is not a failure
  const a = freeAgent(state), d = state.drivers[a.id];
  const talks = P.openDriverTalks(state, d.id);
  P.proposeDriver(state, talks, { ...talks.ask, salary: Math.round(talks._floor * 0.9) });
  d.next = { team: 'williams', seat: 'race', salary: 2e6, end: state.season + 2, status: 0, win: 0, podium: 0, release: 0 };
  const r = P.proposeDriver(state, talks, talks.ask);
  assert.equal(r.status, 'walked'); assert.match(r.reason, /Has signed for/); assert.ok(!r.wait && !d.cool && !d.talk);
  assert.deepEqual(P.endDriverTalks(state, talks), { failed: false });
  // a blocker during the wait does not use up the second chance
  d.next = null;
  failDriver(state, d.id); assert.equal(d.talk.n, 1);
  for (let i = 0; i < 5; i++) assert.equal(P.openDriverTalks(state, d.id).ok, false);
  assert.equal(d.talk.n, 1); assert.equal(d.cool, S.addDays(state.date, 14));
  // a driver over 92 who refuses number two status: walking on that is a failure like any other
  const state2 = fresh('mclaren', 12);
  const star = Object.values(state2.drivers).find((x) => x.rating.overall >= 92 && x.team !== 'mclaren' && P.openDriverTalks(state2, x.id).ok);
  assert.ok(star, 'a driver rated 92 or more will talk to McLaren');
  { const tk = P.openDriverTalks(state2, star.id); let rr; for (let i = 0; i < 3; i++) rr = P.proposeDriver(state2, tk, { ...tk.ask, status: 2 }); assert.equal(rr.status, 'walked'); assert.equal(star.talk.n, 1); assert.deepEqual(star.talk.ask, tk.ask); }
  ok(`blockers (not interested, no licence, signed elsewhere) never count as failed talks${star ? `; ${star.last} walking over number two status does` : ''}`);
}

// ---------- the inbox note ----------
{
  const state = fresh('haas', 26);
  const a = freeAgent(state), d = state.drivers[a.id];
  const b = freeAgent(state, [a.id]), e = state.drivers[b.id];
  const t0 = state.date;
  failDriver(state, d.id); failDriver(state, e.id);
  e.retiring = true;                                   // he can no longer be approached when the wait ends
  const inbox0 = state.inbox.length;
  pass(state, 13);
  assert.equal(notes(state, d.last).length, 0, 'nothing before the day');
  pass(state, 1);
  const got = notes(state, d.last);
  assert.equal(got.length, 1, 'one note on the day the 14 days are up');
  assert.equal(got[0].from, 'Driver management'); assert.equal(got[0].cat, 'people'); assert.deepEqual(got[0].link, { screen: 'drivers', params: { tab: 'market' } });
  assert.equal(got[0].body, `Talks with ${P.fullName(d)} broke down on ${S.fmtDate(t0)}. You can sit down once more. If these talks fail too, ${d.last} will not listen again for six weeks.`);
  assert.equal(notes(state, e.last).length, 0, 'no note about a driver who cannot be approached');
  assert.ok(!e.talk.note);
  pass(state, 30);
  assert.equal(notes(state, d.last).length, 1, 'once only');
  assert.equal(state.inbox.filter((m) => /will talk again/.test(m.title)).length, 1, 'and for nobody the player did not fail with');
  // no note after the second failure
  failDriver(state, d.id); assert.equal(d.talk.n, 2);
  pass(state, 60);
  assert.equal(notes(state, d.last).length, 1);
  for (const m of state.inbox.slice(inbox0)) assert.ok(!/[\u2014!]/.test(m.title + m.body), `copy: ${m.title}`);
  ok(`inbox: "${got[0].title}" on ${got[0].date || S.addDays(t0, 14)}, once, only for a driver who can be approached`);
}

// ---------- rivals are not affected ----------
{
  const a = fresh('haas', 31), b = clone(a);
  for (const d of Object.values(b.drivers)) if (d.role !== 'retired') { d.cool = S.addDays(b.date, 400); d.talk = { n: 2, on: b.date, y: b.season }; }
  for (const p of Object.values(b.staff)) { p.cool = S.addDays(b.date, 400); p.talk = { n: 2, on: b.date, y: b.season }; }
  // late in the season, when rival teams do their business every week
  for (const s of [a, b]) {
    s.phase = 'season'; s.round = Math.round(s.calendar.length * 0.7); s.date = '2026-09-01';
    for (const d of Object.values(s.drivers)) if (d.role === 'race' && d.contract && !d.contract.option) d.contract.end = s.season;      // every seat is up for grabs
    for (const p of Object.values(s.staff)) if (p.end) p.end = s.season;
  }
  pass(a, 70); pass(b, 70);
  const view = (s) => Object.values(s.drivers).map((d) => [d.id, d.team, d.role, d.next && d.next.team, d.contract && d.contract.salary]);
  const sview = (s) => Object.values(s.staff).map((p) => [p.id, p.team, p.st, p.next && p.next.team, p.salary]);
  assert.deepEqual(view(b), view(a)); assert.deepEqual(sview(b), sview(a));
  const moves = Object.values(a.drivers).filter((d) => d.next && d.next.team !== a.teamId).length + Object.values(a.staff).filter((p) => p.next).length;
  assert.ok(moves > 0, 'the rivals did sign people');
  ok(`rival teams sign the same people whether or not they are cooling off towards the player (${moves} agreed moves in ten weeks)`);
}

// ---------- Lewis Hamilton's 2027 option and his pull towards the player ----------
{
  const state = fresh('haas', 44);
  const h = state.drivers.hamilton, t0 = state.date;
  const int0 = P.driverInterest(state, 'hamilton', 'haas', 'race'), dm0 = P.driverDemand(state, 'hamilton', 'haas', 'race');
  assert.ok(P.optionOpen(state, h) && int0.willing);
  const f = failDriver(state, 'hamilton');
  assert.equal(h.cool, S.addDays(t0, 14)); assert.equal(h.talk.n, 1);
  assert.equal(P.dealType(state, 'hamilton', 'race').reason, `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(t0, 13))}.`);
  assert.ok(P.optionOpen(state, h), 'the option is untouched');
  assert.deepEqual(P.driverInterest(state, 'hamilton', 'haas', 'race'), int0, 'no penalty to his willingness');
  assert.equal(P.driverDemand(state, 'hamilton', 'haas', 'race').floor, dm0.floor);
  pass(state, 14);
  assert.equal(notes(state, 'Hamilton').length, 1, 'Hamilton will talk again');
  const type = P.dealType(state, 'hamilton', 'race'); assert.ok(type.ok && type.mode === 'sign' && type.start === 'next' && type.fee === 0);
  const row = P.driverMarket(state, { seat: 'race' }).find((x) => x.id === 'hamilton');
  assert.ok(row.willing && row.option === 2027 && row.fee === 0 && row.ask === f.last.salary);
  const talks = P.openDriverTalks(state, 'hamilton', { seat: 'race' });
  assert.ok(talks.ok && talks.fee === 0 && talks.attempt === 2); assert.equal(talks._floor, f.talks._floor); assert.deepEqual(talks.ask, f.last);
  assert.equal(P.proposeDriver(state, talks, talks.ask).status, 'accepted');
  const cash = S.cash(state, 'haas');
  const sg = P.signDriver(state, talks, { replaces: state.teams.haas.drivers[1], then: 'release' });
  assert.ok(sg.ok && sg.fee === 0); assert.equal(S.cash(state, 'haas'), cash);
  assert.equal(h.team, 'ferrari'); assert.equal(h.next.team, 'haas'); assert.equal(h.next.salary, f.last.salary); assert.ok(!P.optionOpen(state, h)); assert.ok(!h.cool && !h.talk);
  check(state, 'option used on the second attempt');
  // two failures: the long wait, and the option is still his afterwards
  const s2 = fresh('haas', 44), h2 = s2.drivers.hamilton;
  failDriver(s2, 'hamilton'); pass(s2, 14); failDriver(s2, 'hamilton');
  assert.equal(h2.talk.n, 2); assert.match(P.dealType(s2, 'hamilton').reason, twice('Hamilton'));
  pass(s2, 45);
  assert.ok(P.optionOpen(s2, h2) && P.openDriverTalks(s2, 'hamilton').ok, 'open again after the long wait');
  ok(`Hamilton's 2027 option: unchanged after a first failure (no fee, same minimum, signed on the second attempt at ${M(f.last.salary)}), still open after two failures and the long wait`);
}

// ---------- senior staff ----------
{
  const state = fresh('haas', 26);
  const row = P.staffMarket(state).find((r) => r.willing && r.kind === 'free') || P.staffMarket(state).find((r) => r.willing);
  assert.ok(row, 'someone on the staff market will talk');
  const p = state.staff[row.id], last = p.name.split(' ').slice(-1)[0], t0 = state.date;
  // leaving without an offer is free
  let talks = P.openStaffTalks(state, p.id); assert.deepEqual(P.endStaffTalks(state, talks), { failed: false }); assert.ok(!p.cool && !p.talk);
  const f1 = failStaff(state, p.id);
  assert.equal(p.cool, S.addDays(t0, 14)); assert.equal(p.talk.n, 1);
  const line = `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(t0, 13))}.`;
  assert.equal(f1.result.wait, line); assert.equal(P.staffDealType(state, p.id).reason, line);
  const mr = P.staffMarket(state).find((r) => r.id === p.id); assert.ok(!mr.willing && mr.blocker === line && mr.wait.n === 1);
  assert.deepEqual(P.staffTalksWait(state, p.id), { n: 1, until: p.cool, line });
  pass(state, 13); assert.equal(P.openStaffTalks(state, p.id).ok, false); assert.equal(notes(state, last).length, 0);
  pass(state, 1);
  const note = notes(state, last); assert.equal(note.length, 1); assert.equal(note[0].from, 'Human resources'); assert.deepEqual(note[0].link, { screen: 'staff', params: { tab: 'market' } });
  assert.equal(note[0].body, `Talks with ${p.name} broke down on ${S.fmtDate(t0)}. You can sit down once more. If these talks fail too, ${last} will not listen again for six weeks.`);
  const t2 = P.openStaffTalks(state, p.id); assert.ok(t2.ok, t2.reason);
  assert.equal(t2.attempt, 2); assert.equal(t2._floor, f1.talks._floor); assert.deepEqual(t2.ask, f1.last);
  assert.equal(t2.note, `Second and last attempt. ${last} remembers where the talks ended.`);
  const before = clone(state); before.date = t0; delete before.staff[p.id].cool; delete before.staff[p.id].talk;
  const table = P.openStaffTalks(before, p.id);
  P.proposeStaff(before, table, { ...table.ask, salary: Math.round(table._floor * 0.9) }); P.proposeStaff(before, table, { ...table.ask, salary: Math.round(table._floor * 0.9) });
  assert.deepEqual(table.ask, f1.last);
  for (const pkg of [f1.last, { years: 1 }, { years: 5 }]) assert.equal(threshold(state, t2, pkg, P.proposeStaff, 25e3), threshold(before, table, pkg, P.proposeStaff, 25e3));
  const c1 = P.proposeStaff(state, t2, { ...t2.ask, salary: Math.round(t2._floor * 0.9) });
  assert.equal(c1.status, 'counter'); assert.ok(c1.counter.salary <= f1.last.salary && c1.counter.salary >= t2._floor);
  assert.equal(P.proposeStaff(clone(state), clone(t2), { ...t2.ask }).status, 'accepted');
  // ending the second attempt after an offer: the long wait
  const t1 = state.date;
  assert.equal(P.endStaffTalks(state, t2, { dry: true }).n, 2);
  const end = P.endStaffTalks(state, t2);
  assert.ok(end.failed && end.n === 2); assert.equal(p.cool, S.addDays(t1, 45));
  assert.equal(end.line, `Talks broke down twice. ${last} will listen again after ${S.fmtDate(S.addDays(t1, 44))}.`);
  assert.equal(P.staffDealType(state, p.id).reason, end.line);
  pass(state, 45);
  assert.equal(notes(state, last).length, 1, 'no second note');
  const t3 = P.openStaffTalks(state, p.id); assert.ok(t3.ok && !t3.attempt && !t3.note);
  const t5 = state.date; failStaff(state, p.id); assert.equal(p.cool, S.addDays(t5, 14)); assert.equal(p.talk.n, 1);
  ok(`${p.name} (${P.ROLE_NAME[p.role].toLowerCase()}): 14 days, one note, second attempt opens at ${M(f1.last.salary)} with the same minimum, then 45 days, then a new cycle`);

  // agreed and not signed; a signature clears everything
  const other = P.staffMarket(state).find((r) => r.willing && r.id !== p.id); const q = state.staff[other.id];
  talks = P.openStaffTalks(state, q.id);
  const agreed = { years: talks.ask.years, salary: talks.ask.salary };
  assert.equal(P.proposeStaff(state, talks, agreed).status, 'accepted');
  assert.deepEqual(P.endStaffTalks(state, talks), { failed: false, held: true }); assert.ok(!q.cool);
  const again = P.openStaffTalks(state, q.id); assert.deepEqual(again.ask, agreed);
  assert.equal(P.proposeStaff(state, again, { ...agreed, salary: agreed.salary - 25e3 }).status, 'counter', 'he takes no less than was agreed');
  assert.equal(P.proposeStaff(state, again, agreed).status, 'accepted');
  const sg = P.signStaff(state, again, {}); assert.ok(sg.ok, sg.reason); assert.ok(!q.cool && !q.talk);
  check(state, 'staff talks');
  ok(`${q.name}: agreed terms left unsigned are held, and the signature clears the record`);
}

// ---------- a new season and a new job ----------
{
  const state = fresh('haas', 26);
  const a = freeAgent(state), d = state.drivers[a.id];
  const srow = P.staffMarket(state).find((r) => r.willing), p = state.staff[srow.id];
  failDriver(state, d.id); failStaff(state, p.id);
  const s2 = clone(state);
  People.onTeamChange(s2, 'haas', 'williams');
  assert.ok(!s2.drivers[d.id].cool && !s2.drivers[d.id].talk && !s2.staff[p.id].cool && !s2.staff[p.id].talk, 'failed talks belong to the old job');
  // new season: a driver starts clean; a member of staff whose wait has run out starts clean, one still waiting keeps waiting
  const s3 = clone(state); s3.date = S.addDays(s3.date, 20);
  const srow2 = P.staffMarket(s3).find((r) => r.willing && r.id !== p.id), p2 = s3.staff[srow2.id];
  failStaff(s3, p2.id);
  P.applyNewSeason(s3); P.staffNewSeason(s3);
  assert.ok(!s3.drivers[d.id].cool && !s3.drivers[d.id].talk);
  assert.ok(!s3.staff[p.id].cool && !s3.staff[p.id].talk);
  if (s3.staff[p2.id] && s3.staff[p2.id].st !== 'retired') assert.ok(s3.staff[p2.id].cool > s3.date && s3.staff[p2.id].talk.n === 1);
  ok('a change of team clears failed talks; a new season clears them for drivers and for staff whose wait is over');
}

// ---------- old saves ----------
{
  // a made-up save from before this version: people on the 45 day cooling-off that a first failure used to give
  const old = fresh('williams', 9); old.people.v = 5;
  const today = old.date;
  const ids = P.driverMarket(old, { seat: 'race' }).filter((m) => m.willing && m.kind === 'free').slice(0, 3).map((m) => m.id);
  const sid = P.staffMarket(old).filter((r) => r.willing).slice(0, 2).map((r) => r.id);
  assert.equal(ids.length, 3); assert.equal(sid.length, 2);
  old.drivers[ids[0]].cool = S.addDays(today, 45);       // failed today
  old.drivers[ids[1]].cool = S.addDays(today, 40);       // failed five days ago
  old.drivers[ids[2]].cool = S.addDays(today, 20);       // failed 25 days ago: the 14 days have passed
  old.drivers.hamilton.cool = S.addDays(today, 45);
  old.staff[sid[0]].cool = S.addDays(today, 38);         // failed a week ago
  old.staff[sid[1]].cool = S.addDays(today, -3);         // an old one that has already run out
  const inbox0 = old.inbox.length;
  const back = G.deserialize(JSON.stringify(old));
  assert.equal(back.people.v, 9); assert.equal(back.date, today);
  const D = (i) => back.drivers[ids[i]];
  assert.equal(D(0).cool, S.addDays(today, 14)); assert.deepEqual(D(0).talk, { n: 1, on: today, y: back.season, note: 1 });
  assert.equal(D(1).cool, S.addDays(today, 9)); assert.equal(D(1).talk.on, S.addDays(today, -5));
  assert.equal(D(2).cool, today, 'the wait ends today'); assert.equal(D(2).talk.n, 1); assert.equal(P.dealType(back, ids[2], 'race').ok, true);
  assert.equal(back.staff[sid[0]].cool, S.addDays(today, 7)); assert.equal(back.staff[sid[0]].talk.n, 1);
  assert.ok(!back.staff[sid[1]].cool && !back.staff[sid[1]].talk);
  assert.equal(back.inbox.filter((m) => m.title !== 'Final seasons').length, inbox0, 'loading sends nothing but the Update 14 note');
  assert.equal(P.dealType(back, ids[0], 'race').reason, `Talks broke down. You can come back once more after ${S.fmtDate(S.addDays(today, 13))}.`);
  assert.equal(back.drivers.hamilton.cool, S.addDays(today, 14)); assert.ok(P.optionOpen(back, back.drivers.hamilton));
  // loading again changes nothing
  const twiceLoaded = G.deserialize(JSON.stringify(back));
  assert.deepEqual(twiceLoaded.drivers, back.drivers); assert.deepEqual(twiceLoaded.staff, back.staff);
  // the driver whose wait ended today is on his second attempt, with no remembered position; failing again gives the long wait
  const t2 = P.openDriverTalks(back, ids[2]);
  assert.ok(t2.ok, t2.reason); assert.equal(t2.attempt, 2); assert.equal(t2.note, 'Second and last attempt.'); assert.equal(t2.ask.salary, P.driverDemand(back, ids[2], 'williams', 'race').ask);
  failDriver(back, ids[2]); assert.equal(D(2).cool, S.addDays(today, 45)); assert.equal(D(2).talk.n, 2);
  // the notes arrive when the shortened waits end
  pass(back, 14);
  assert.equal(notes(back, 'Hamilton').length, 1);
  check(back, 'migrated cooling-off');
  ok(`old save: a 45 day cooling-off becomes a first failure (14 days from the day the talks ended, or over today), one more attempt, then the long wait`);
}
{
  // the save the user released (people version 4): loads, migrates through every step and keeps everything
  const text = readFileSync(new URL('../dev/fixtures/user-released-save.json', import.meta.url), 'utf8');
  const raw = JSON.parse(text);
  const state = G.deserialize(text);
  assert.equal(state.people.v, 9); assert.equal(state.teamId, raw.teamId); assert.equal(state.date, raw.date); assert.equal(state.season, raw.season); assert.equal(state.manager.name, raw.manager.name);
  assert.deepEqual(state.teams[state.teamId].drivers, raw.teams[raw.teamId].drivers);
  for (const id of Object.keys(raw.drivers)) { const a = raw.drivers[id], b = state.drivers[id]; assert.ok(b, id); assert.equal(b.team, a.team); assert.equal(b.role, a.role); assert.equal((b.contract || {}).salary, (a.contract || {}).salary); assert.ok(!b.talk); assert.equal(b.cool, a.cool); }
  for (const id of Object.keys(raw.staff)) { const a = raw.staff[id], b = state.staff[id]; assert.ok(b, id); assert.equal(b.team, a.team); assert.equal(b.salary, a.salary); assert.ok(!b.talk); assert.equal(b.cool, a.cool); }
  check(state, 'user save');
  // the same save with a driver the player had failed with two days earlier
  const raw2 = JSON.parse(text);
  const cand = P.driverMarket(state, { seat: 'race' }).find((m) => m.willing);
  assert.ok(cand, 'someone will talk to the user\'s team');
  raw2.drivers[cand.id].cool = S.addDays(raw2.date, 43);
  const s2 = G.deserialize(JSON.stringify(raw2)), c = s2.drivers[cand.id];
  assert.equal(s2.people.v, 9); assert.equal(c.cool, S.addDays(raw2.date, 12)); assert.equal(c.talk.n, 1); assert.equal(c.talk.on, S.addDays(raw2.date, -2));
  assert.match(P.dealType(s2, cand.id, 'race').reason, FIRST);
  // and the rule works in that career
  const f = failDriver(state, cand.id);
  assert.equal(state.drivers[cand.id].cool, S.addDays(state.date, 14));
  day(state, 14);
  const t2 = P.openDriverTalks(state, cand.id); assert.ok(t2.ok && t2.attempt === 2); assert.deepEqual(t2.ask, f.last);
  ok(`the user's released save (${raw.manager.name}, ${raw.teamId}, ${S.fmtDate(raw.date)}, people version ${raw.people.v}) loads at people version 6 with nothing lost; ${P.fullName(c)} cooling off in it would wait until ${S.fmtDate(S.addDays(c.cool, -1))}`);
}

console.log(`\n${n} checks passed`);
