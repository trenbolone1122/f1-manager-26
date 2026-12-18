// Focused checks for the two seat handover, profiles and academy programme editor.
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as P from '../js/mgr/people.js';
import { invariants } from './fm_people_dept-lib.mjs';

G.setStrict(true);
const start = (teamId = 'haas') => G.newGame({ teamId, manager: { name: 'Manager', cc: 'gb', background: 'racer' }, seed: 21 });
const save = (s) => G.deserialize(G.serialize(s));
const ok = (r) => assert.equal(r.ok, true, r.reason);
const check = (s) => invariants(s, 'handover', (msg) => assert.fail(msg));
const academy = (s) => s.teams[s.teamId].academy.find((id) => s.drivers[id].sl);
function winter(s) {
  const next = save(s);
  next.phase = 'offseason'; next.date = next.season + '-12-31';
  ok(G.startNextSeason(next)); check(next);
  return next;
}
function accepted(s, id) {
  const talks = P.openDriverTalks(s, id);
  ok(talks);
  assert.equal(P.proposeDriver(s, talks, talks.ask).status, 'accepted');
  return talks;
}

// Either seat, including a retirement. Both deals can coexist and survive the save.
{
  const s = start(), t = s.teams.haas, [a, b] = t.drivers, r = t.reserve, j = academy(s);
  s.drivers[b].retiring = true;
  const terms = [a, b, r, j].map((id) => structuredClone(s.drivers[id].contract));
  ok(P.promoteDriver(s, r, 'race', { start: 'next', replaces: b }));
  assert.equal(P.promoteDriver(s, j, 'race', { start: 'next', replaces: b }).ok, false);
  assert.equal(P.promoteDriver(s, r, 'race', { start: 'next', replaces: a }).ok, false);
  assert.equal(P.swapDrivers(s, 'haas', a).ok, false);
  assert.equal(P.releaseDriver(s, r).ok, false);
  ok(P.promoteDriver(s, j, 'race', { start: 'next', replaces: a }));
  assert.equal(P.releaseJunior(s, j).ok, false);
  assert.equal(P.dealType(s, a).ok, false);
  assert.deepEqual(t.drivers, [a, b]);
  assert.equal(t.reserve, r);
  assert.deepEqual([a, b, r, j].map((id) => s.drivers[id].contract), terms);
  const plan = P.seatPlan(save(s), 'haas');
  assert.deepEqual(plan.bookings.map((d) => d.id), [j, r]);
  assert.equal(plan.open, 0);
  check(s);
  const n = winter(s);
  assert.deepEqual(n.teams.haas.drivers, [j, r]);
  assert.equal(n.drivers[b].role, 'retired');
  assert.equal(n.drivers[j].contract.end, n.season + 1);
  assert.equal(n.drivers[j].next, null);
  assert(!n.teams.haas.academy.includes(j));
}

// A future named seat must not move to an earlier vacancy. Old saves only store replaces.
{
  const s = start(), t = s.teams.haas, [, b] = t.drivers, j = academy(s);
  s.drivers[b].retiring = true;
  ok(P.promoteDriver(s, j, 'race', { start: 'next', replaces: b }));
  delete s.drivers[j].next.slot;
  const n = winter(s);
  assert.equal(n.teams.haas.drivers[1], j);
}

// Same-day reserve swap, plus a promised winter demotion and its cancellation.
{
  const s = start(), t = s.teams.haas, [a, b] = t.drivers, r = t.reserve, j = academy(s);
  ok(P.promoteDriver(s, r, 'race', { start: 'now', replaces: a, then: 'reserve' }));
  assert.equal(t.reserve, a); assert.deepEqual(t.drivers, [r, b]);
  ok(P.promoteDriver(s, j, 'race', { start: 'next', replaces: b, then: 'reserve' }));
  assert.equal(P.reserveBooking(s, 'haas').id, b);
  assert.equal(winter(s).teams.haas.reserve, b);
  ok(P.cancelNext(s, j));
  assert.equal(P.reserveBooking(s, 'haas'), null);
  assert.deepEqual(t.drivers, [r, b]);
  check(s);
}

// The reserve plan is not undone when another seat opens.
{
  const s = start(), t = s.teams.haas, [, b] = t.drivers, j = academy(s);
  ok(P.promoteDriver(s, j, 'race', { start: 'next', replaces: b, then: 'reserve' }));
  assert.equal(P.releaseDriver(s, b).ok, false);
  const n = winter(s);
  assert.equal(n.teams.haas.drivers[1], j);
  assert.equal(n.teams.haas.reserve, b, 'covering the other vacancy must not undo a demotion');
}

// A reversal of a retirement must reassign or cancel that exact successor.
{
  const s = start(), [a, b] = s.teams.haas.drivers, j = academy(s);
  s.drivers[b].retiring = true;
  ok(P.promoteDriver(s, j, 'race', { start: 'next', replaces: b }));
  assert(P.comebackInfo(s, b).seats.race.pick);
  assert.equal(P.comebackDriver(s, b, { years: 1 }).ok, false);
  ok(P.comebackDriver(s, b, { years: 1, replaces: a }));
  assert.equal(s.drivers[j].next.slot, 0);
  assert.deepEqual(winter(s).teams.haas.drivers, [j, b]);
}

// An incumbent who agreed to race on is a paid cancellation, not a free vacancy.
{
  const s = start(), t = s.teams.haas, [a, b] = t.drivers;
  const rival = s.drivers[s.teams.audi.drivers[0]], incumbent = s.drivers[b];
  s.drivers[a].contract.end = s.season + 1;
  for (const d of [incumbent, rival]) { d.retiring = true; d.contract.end = s.season; }
  const contracts = structuredClone([incumbent.contract, rival.contract]);
  ok(P.comebackDriver(s, b, { years: 1 }));
  assert.equal(P.promoteDriver(s, academy(s), 'race', { start: 'next', replaces: b }).ok, false);
  const choices = P.comebackInfo(s, rival.id).seats.race.options;
  assert.deepEqual(choices.map(x => x.id), [a, b]);
  const fee = Math.round(incumbent.next.salary * 0.5);
  assert.deepEqual([choices[1].incoming, choices[1].slot, choices[1].cost], [true, 1, fee]);
  const opts = { years: 2, seat: 'race', replaces: b };
  const short = save(s);
  short.teams.haas.finance.cash = fee - 1;
  const before = structuredClone(short);
  assert.equal(P.comebackDriver(short, rival.id, opts).ok, false);
  assert.deepEqual(short, before);
  const cash = t.finance.cash, result = P.comebackDriver(s, rival.id, opts);
  ok(result);
  assert.deepEqual([result.cost, cash - t.finance.cash], [fee, fee]);
  assert.deepEqual(t.drivers, [a, b]);
  assert.deepEqual([incumbent.contract, rival.contract], contracts);
  assert.deepEqual([incumbent.next, incumbent.retiring, incumbent.final], [null, true, undefined]);
  assert.deepEqual([rival.next.replaces, rival.next.slot], [b, 1]);
  const n = winter(s);
  assert.deepEqual(n.teams.haas.drivers, [a, rival.id]);
  assert.equal(n.drivers[b].role, 'retired');
}

{
  const s = start(), t = s.teams.haas, [a, b] = t.drivers;
  const id = P.comebackMarket(s).find((x) => x.kind === 'return' && x.ok).id;
  ok(P.comebackDriver(s, id, { start: 'next', years: 1, seat: 'race', replaces: b, then: 'release' }));
  assert.deepEqual(t.drivers, [a, b]);
  assert.equal(winter(s).teams.haas.drivers[1], id);
}

// A free agent and a rival are each able to replace a named incumbent.
{
  const s = start(), t = s.teams.haas, [a, b] = t.drivers;
  const free = P.driverMarket(s).find((x) => x.willing && x.role === 'free').id;
  ok(P.signDriver(s, accepted(s, free), { start: 'next', replaces: b }));
  assert.equal(s.drivers[free].role, 'free');
  assert.deepEqual(t.drivers, [a, b]);
  assert.equal(winter(s).teams.haas.drivers[1], free);
  const other = s.teams.alpine, id = other.drivers.find((id) => P.openDriverTalks(s, id).ok);
  const talks = accepted(s, id), fee = P.dealType(s, id, 'race', 'now').fee, cash = other.finance.cash;
  assert(fee > 0);
  assert.equal(P.signDriver(s, talks, { start: 'now', replaces: b }).ok, false);
  assert.equal(other.finance.cash, cash);
  ok(P.signDriver(s, talks, { start: 'now', replaces: a, then: 'reserve' }));
  assert.equal(t.drivers[0], id);
  assert.equal(other.finance.cash, cash + fee);
  assert(!other.drivers.includes(id));
  assert(s.standings.drivers[id].team === 'haas' && !s.standings.drivers[a]);
  check(s);
}

// F2, F3 and every other eligible category survive editing, including after reload.
{
  const s = start('alpine'), t = s.teams.alpine;
  const id = t.academy.find((id) => s.drivers[id].series === 'F2' && s.drivers[id].sl);
  const choices = (s) => P.programmeOptions(s, id).map((o) => o.series + ':' + o.level);
  const cash = t.finance.cash, original = choices(s), d = s.drivers[id];
  d.yrs = 2;
  for (const series of ['F3', 'Super Formula', 'FRECA', 'F2']) {
    ok(P.setProgramme(s, id, { series, level: 'mid' }));
    assert.deepEqual(choices(save(s)), original);
  }
  assert.equal(d.yrs, 2);
  assert.equal(t.finance.cash, cash);
  s.round = 1; s.phase = 'season';
  ok(P.setProgramme(s, id, { series: 'F3', level: 'front' }));
  assert.equal(d.series, 'F2');
  assert.equal(t.finance.cash, cash);
  assert.equal(winter(s).drivers[id].series, 'F3');
  d.f2Title = s.season;
  assert.match(P.setProgramme(s, id, { series: 'F2', level: 'mid' }).reason, /champion/);
  d.born = '2011-05-01'; d.sl = false;
  assert.match(P.setProgramme(s, id, { series: 'F3', level: 'mid' }).reason, /Minimum age/);
  assert.match(P.promoteDriver(s, id, 'race', { start: 'next' }).reason, /licence/);
  assert.match(P.promoteDriver(s, id, 'reserve', { start: 'next' }).reason, /18/);
}

// The championship, career and driver profile must agree about DNS versus DNF.
{
  const s = start(), t = s.teams.haas, ids = [...t.drivers, ...s.teams.mclaren.drivers];
  const [winner, , dnf, dns] = ids, before = s.drivers[winner].stats.wins;
  const current = P.driverAffiliations(s, academy(s)), former = P.driverAffiliations(s, dns);
  assert(current.some((r) => r.current && r.team === 'haas' && r.kind === 'academy'));
  assert(former.some((r) => !r.current && r.team === 'alpine' && r.since === 2020 && r.until === 2022));
  for (const session of G.startWeekend(s).sessions) {
    const classification = ids.map((driverId, i) => ({ driverId, teamId: s.drivers[driverId].team, pos: i + 1, grid: i + 1,
      status: session.type !== 'race' ? 'FIN' : driverId === dns ? 'DNS' : driverId === dnf ? 'DNF' : 'FIN' }));
    ok(G.applyResult(s, session.id, { classification, fastestLap: { driverId: winner, time: 80 } }));
    assert.equal(P.promoteDriver(s, t.reserve, 'race', { start: 'now', replaces: winner }).ok, false);
  }
  const result = P.driverRecord(save(s), winner);
  assert.deepEqual(result.current, { position: 1, starts: 1, wins: 1, podiums: 1, poles: 1, points: 25, best: 1, dnfs: 0, fastest: 1 });
  assert.equal(result.career.wins, before + 1);
  assert.equal(result.races[0].name, s.calendar[0].name);
  assert.equal(P.driverRecord(s, dnf).current.dnfs, 1);
  assert.equal(P.driverRecord(s, dnf).current.starts, 1);
  assert.equal(P.driverRecord(s, dns).current.dnfs, 0);
  assert.equal(P.driverRecord(s, dns).current.starts, 0);
  assert.equal(s.records.drivers[dns].s, 0);
  ok(P.promoteDriver(s, t.reserve, 'race', { start: 'next', replaces: winner }));
  check(s);
}
console.log('People: handover, save/load, academy, profile and classification checks passed.');
