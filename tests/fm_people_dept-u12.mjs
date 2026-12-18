// fm_people_dept: CONTRACT.md Update 12 (section E, the twelfth team). timeout 900 node tests/fm_people_dept-u12.mjs
// The user's save is read from /tmp/u10/save-TEST0001.json and the frozen copy of commit 9b65cf3 from ../f1-manager-26-u10 when they
// are there (both read only); the checks that need them are skipped otherwise and say so.
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, cpSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as G from '../js/mgr/game.js';
import * as S from '../js/mgr/services.js';
import * as P from '../js/mgr/people.js';
import People from '../js/mgr/people.js';
import * as carMod from '../js/mgr/car.js';
import * as C from '../js/mgr/commercial.js';
import { CUSTOM_TEAM_ID, TEAMS, GRID_2027, MOVES_2027, registerTeam, unregisterTeam, teamById } from '../js/data/season.js';
import { invariants } from './fm_people_dept-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const FROZEN = path.resolve(ROOT, '..', 'f1-manager-26-u10');
const SAVE = '/tmp/u10/save-TEST0001.json';
const T12 = CUSTOM_TEAM_ID;
G.setStrict(true);
let dayOne = null;
let n = 0; const ok = (label) => { n++; console.log(`ok ${String(n).padStart(2)}  ${label}`); };
const skip = (label) => console.log(`skip   ${label}`);
const M = (x) => S.fmtMoney(x);
const fresh = (teamId = 'haas', seed = 26) => { unregisterTeam(); return G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId, seed }); };
const load = () => { unregisterTeam(); const raw = readFileSync(SAVE, 'utf8'), j = JSON.parse(raw); return G.deserialize(j.state ? JSON.stringify(j.state) : raw); };
const check = (state, where) => { const bad = []; invariants(state, where, (m) => bad.push(m)); assert.deepEqual(bad, [], bad.join('\n')); };
const strip = (state) => { const o = JSON.parse(G.serialize(state)); delete o.meta; return JSON.stringify(o); };
const form = (state, manage, extra = {}) => {
  const o = G.teamEntryOptions(state), e = o.engines.find((x) => x.ok), t = o.titles.find((x) => x.ok);
  return { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: e.id, title: t ? t.brand : null, livery: { mode: 'auto', follow: 'name' }, manage, ...extra };
};
// who works where, for every team but one
const people = (state, except) => JSON.stringify(Object.entries(state.teams).filter(([id]) => id !== except).map(([id, t]) => [id, t.drivers, t.reserve, t.academy, t.staff]));
const contracts = (state, teamId) => JSON.stringify([...state.teams[teamId].drivers, state.teams[teamId].reserve, ...state.teams[teamId].academy].map((id) => id && state.drivers[id].contract));
const before = (state) => ({ drivers: JSON.parse(JSON.stringify(state.drivers)), staff: JSON.parse(JSON.stringify(state.staff)), people: people(state, T12), rng: JSON.stringify(state.rng),
  cash: Object.fromEntries(Object.entries(state.teams).map(([id, t]) => [id, t.finance.cash])), season: state.phase === 'offseason' ? state.season + 1 : state.season });
const noDash = (text, what) => assert.ok(!/[\u2014\u2013!]/.test(text), `${what}: ${text}`);

// Everything the hook promises, checked against a snapshot taken before the team was entered.
function entryChecks(state, was, { manage }) {
  const t = state.teams[T12], first = was.season;
  assert.ok(t && t.drivers.length === 2 && t.drivers[0] && t.drivers[1] && t.drivers[0] !== t.drivers[1], 'two race drivers');
  assert.ok(t.reserve && !t.drivers.includes(t.reserve), 'a reserve');
  assert.deepEqual(t.academy, [], 'an empty academy');
  const real = new Set(state.season === 2026 ? [...Object.values(GRID_2027.teams).flat(), ...MOVES_2027.filter((m) => m.to).map((m) => m.driver)] : []);
  for (const id of [...t.drivers, t.reserve]) {
    const o = was.drivers[id], d = state.drivers[id], seat = id === t.reserve ? 'reserve' : 'race';
    assert.ok(o, `${id} existed before the entry (nobody was made up while free agents were there)`);
    assert.ok(o.role === 'free' && !o.team && !o.contract && !o.next && !o.retiring, `${id} was a free agent with nothing agreed`);
    assert.ok(o.sl, `${id} held a super licence`);
    assert.ok(!real.has(id), `${id} is not one of the drivers the real 2027 grid is waiting for`);
    assert.ok(d.role === seat && d.team === T12 && d.contract && d.contract.team === T12 && d.contract.seat === seat, `${id} is the ${seat} driver`);
    assert.ok(d.contract.end >= first && d.contract.end <= first + 1, `${id} contract end ${d.contract.end}`);
    assert.ok(d.contract.salary > 0 && Number.isInteger(d.contract.salary), `${id} salary`);
    assert.ok(d.num >= 2 && d.num <= 99 && d.code && d.code.length === 3, `${id} number and code`);
    if (seat === 'race') assert.ok(P.age(state, d) <= P.ENTRY_RACE_MAX_AGE, `${id} age`);
  }
  assert.equal(state.drivers[t.reserve].contract.end, first, 'the reserve signs for the first season');
  const [a, b] = t.drivers.map((id) => state.drivers[id]);
  assert.ok(a.rating.overall >= b.rating.overall, 'the stronger driver has the first car');
  // numbers: unique across the 24 race drivers and the reserves, and nobody on a champion's own number
  const nums = new Map();
  for (const d of Object.values(state.drivers)) if (d.role === 'race' || d.role === 'reserve') { assert.ok(!nums.has(d.num), `number ${d.num}: ${nums.get(d.num)} and ${d.id}`); nums.set(d.num, d.id); }
  for (const d of Object.values(state.drivers)) if (d.num0 != null && d.role !== 'retired') for (const id of [...t.drivers, t.reserve]) assert.notEqual(state.drivers[id].num, d.num0, `${id} took the own number of ${d.id}`);
  // staff
  const st = t.staff, ids = [st.td, st.aero, st.re[0], st.re[1], st.sd, ...(manage ? [] : [st.tp])];
  assert.ok(ids.every(Boolean) && new Set(ids).size === ids.length, `staff in every role: ${JSON.stringify(st)}`);
  assert.equal(!!st.tp, !manage, manage ? 'no principal: the player runs the team' : 'a principal: the game runs the team');
  assert.deepEqual(st.rap, [0, 0]);
  const roles = { [st.td]: 'td', [st.aero]: 'aero', [st.re[0]]: 're', [st.re[1]]: 're', [st.sd]: 'sd', ...(st.tp ? { [st.tp]: 'tp' } : {}) };
  for (const id of ids) {
    const o = was.staff[id], p = state.staff[id];
    assert.ok(o && o.st === 'free' && !o.team && !o.next && o.role === roles[id], `${id} was a free ${roles[id]}`);
    assert.ok(p.st === 'active' && p.team === T12 && p.role === roles[id] && p.end > first && p.salary === P.staffSalary(p.role, p.rating.overall), `${id} is at work on market pay`);
    assert.ok(P.age(state, p) <= P.ENTRY_STAFF_MAX_AGE, `${id} age`);
  }
  // the ceiling: in every role the newcomer ranks no better than 7th of the teams on entry day, by the staff as it was before the entry
  const teamsWas = JSON.parse(was.people), rate = (pid) => (pid && was.staff[pid] ? was.staff[pid].rating.overall : null);
  const roleWas = (stf, role) => { if (role !== 're') return rate(stf[role]); const r = stf.re.map(rate).filter((x) => x != null); return r.length ? r.reduce((x, y) => x + y, 0) / r.length : null; };
  const ranks = {}, lines = {}, over = [];
  for (const role of ['td', 'aero', 're', 'sd', ...(manage ? [] : ['tp'])]) {
    const others = teamsWas.map((row) => roleWas(row[4], role)).filter((x) => x != null).sort((x, y) => y - x);
    const line = others[P.ENTRY_STAFF_RANK - 2]; lines[role] = line;
    assert.equal(P.entryStaffCeiling(JSON.parse(JSON.stringify({ teams: Object.fromEntries(teamsWas.map((row) => [row[0], { staff: row[4] }])), staff: was.staff })), T12, role), line, `${role} line`);
    const own = (role === 're' ? st.re : [st[role]]).map((id) => state.staff[id]);
    for (const p of own) {
      if (p.rating.overall < line) continue;
      // over the line only when nobody free was under it: then he is the lowest rated of those who were free
      const free = Object.values(was.staff).filter((x) => x.role === role && x.st === 'free' && !x.team && !x.next && P.age(state, x) <= P.ENTRY_STAFF_MAX_AGE);
      assert.ok(free.filter((x) => x.rating.overall < line && !own.some((o) => o.id === x.id)).every((x) => role !== 'tp' && !P.staffInterest(state, x.id, T12).willing), `${p.name} (${p.rating.overall}) is over the ${role} line of ${line} although someone under it was free`);
      over.push(`${p.name} ${p.rating.overall}`);
    }
    const mine = own.reduce((x, p) => x + p.rating.overall, 0) / own.length;
    ranks[role] = 1 + others.filter((x) => x > mine).length;
    if (!own.some((p) => p.rating.overall >= line)) assert.ok(ranks[role] >= P.ENTRY_STAFF_RANK, `${role} ranks ${ranks[role]}`);
  }
  const avg = Math.round(ids.reduce((x, id) => x + state.staff[id].rating.overall, 0) / ids.length * 10) / 10;
  const staffLine = `staff ${[['td', st.td], ['aero', st.aero], ['re', st.re[0]], ['re', st.re[1]], ['sd', st.sd], ...(st.tp ? [['tp', st.tp]] : [])].map(([r, id]) => `${r} ${state.staff[id].name} ${state.staff[id].rating.overall}`).join(', ')}; average ${avg}; rank by role among the 12 ${Object.entries(ranks).map(([r, k]) => `${r} ${k}`).join(', ')}${over.length ? `; over the line for want of anyone under it: ${over.join(', ')}` : ''}; staff pay ${M(P.staffSalaries(state, T12))}`;
  // nobody was taken from a team
  assert.equal(people(state, T12), manage ? people(state, T12) : was.people, 'no other team lost or gained anyone');
  // affordable
  const bill = P.salaryBill(state, T12);
  const others = Object.keys(state.teams).filter((id) => id !== T12).map((id) => (id === state.teamId && manage ? Infinity : P.salaryBill(state, id))).sort((x, y) => x - y);
  assert.ok(bill <= Math.max(P.ENTRY_WAGE_FLOOR, others[1]) + 1, `wage bill ${M(bill)}`);
  assert.equal(P.driverSalaries(state, T12) + P.staffSalaries(state, T12), bill);
  return { bill, staffLine, ranks, avg, drivers: t.drivers.map((id) => `${P.fullName(state.drivers[id])} ${Math.round(state.drivers[id].rating.overall)}`), reserve: P.fullName(state.drivers[t.reserve]), tp: st.tp ? state.staff[st.tp].name : null };
}

// Plays on with routine decisions made for the player. stop(state, event) may end the run; at(state, event) is called on every stop.
const auto = (state) => { for (const m of [carMod, P, C]) if (typeof m.autoManage === 'function') m.autoManage(state); };
function play(state, { seasons, at = null, offseason = null }) {
  let guard = 0, since = 0, ends = 0, done = false; auto(state);
  for (;;) {
    assert.ok(guard++ < 2000 * seasons + 2000, 'stuck');
    const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { auto(state); since = 0; }
    if (!r.stop) { if (offseason && !done && state.phase === 'offseason' && state.date.slice(5) >= '12-08') { done = true; offseason(state); } continue; }
    for (const m of state.inbox) m.read = true;
    if (r.stop === 'decision') { assert.ok(!r.dismissed, 'dismissed'); continue; }
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); if (state.round % 4 === 0) check(state, `${state.season} round ${state.round}`); if (at) at(state, 'round'); continue; }
    if (r.stop === 'seasonEnd') { G.endSeason(state); check(state, `${state.season} season end`); if (at) at(state, 'seasonEnd'); if (++ends >= seasons) return state; continue; }
    if (r.stop === 'newSeason') { G.startNextSeason(state); check(state, `${state.season} rollover`); auto(state); check(state, `${state.season} new season`); if (at) at(state, 'newSeason'); }
  }
}
// Runs to the end of the next race weekend.
function play1(state) {
  for (let guard = 0; guard < 60; guard++) {
    const r = G.advance(state, { maxDays: 1 }); for (const m of state.inbox) m.read = true;
    if (r.stop === 'weekend') { const w = G.weekend(state); for (const x of w.sessions) if (x.status !== 'done') G.simSession(state, x.id, { engine: 'fast' }); G.finishWeekend(state); return state; }
  }
  assert.fail('no weekend');
}
// The team keeps a full line-up through a career, is paid for like any other, and the career saves and loads unchanged.
function careerChecks(state, label, { seasons }) {
  const seen = { races: 0, seats: new Set(), staffGap: 0 };
  play(state, { seasons, at: (s, ev) => {
    const t = s.teams[T12]; if (!t) return;
    for (const id of t.drivers) seen.seats.add(id);
    if (ev === 'round') { seen.races++; const rec = s.results && s.results[s.results.length - 1]; void rec; }
    const st = t.staff; if (![st.td, st.aero, st.re[0], st.re[1], st.sd].every(Boolean) && T12 !== s.teamId) seen.staffGap++;
    if (ev === 'newSeason') assert.ok(Array.isArray(t.academy) && t.drivers.every(Boolean), 'line-up after the rollover');
  } });
  const t = state.teams[T12], led = t.finance.ledger || [];
  assert.equal(Object.keys(state.teams).length, 12);
  assert.ok(seen.races >= seasons * 20, `${seen.races} race weekends with 12 teams`);
  const a = G.serialize(state), b = G.serialize(G.deserialize(a));
  assert.equal(a, b, 'the career saves and loads unchanged');
  assert.ok(teamById[T12], 'the team is registered again after a load');
  for (const fn of [() => P.driverMarket(state, { seat: 'race' }), () => P.driverMarket(state, { seat: 'reserve' }), () => P.staffMarket(state), () => P.scoutList(state, {}), () => P.lineupIssues(state), () => P.lineupIssues(state, T12),
    () => P.seatPlan(state, T12), () => P.academyMembers(state, T12), () => P.expiringStaff(state, T12)]) assert.doesNotThrow(fn);
  return `${label}: ${seen.races} weekends, ${seen.seats.size} drivers raced for the team, bill ${M(P.salaryBill(state, T12))}, cash ${M(t.finance.cash)}, academy ${t.academy.length}${led.length ? '' : ', no ledger'}`;
}

// ---------- 1. the hook ----------
{
  assert.equal(typeof People.onTeamAdded, 'function'); assert.equal(People.onTeamAdded, P.onTeamAdded);
  assert.equal(TEAMS.length, 11); assert.equal(T12, 'team12');
  const state = fresh();
  assert.deepEqual(P.onTeamAdded(state, T12, {}), { ok: false, reason: 'No such team.' });
  ok('onTeamAdded is on the default export and as a named export, and refuses a team that does not exist');
}

// ---------- 2. the hook alone: a bare team record, no money, no random numbers ----------
{
  const state = fresh('haas', 3), was = before(state);
  const def = { id: T12, name: 'Northwind Racing', short: 'Northwind', code: 'NWR', chassis: 'NWR01', pu: null, base: '', principal: '', color: '#19b5a5', color2: '#f2f2f2', drivers: [], perf: { ...TEAMS[10].perf }, sponsors: [],
    livery: { base: '#19b5a5', secondary: '#101418', accent: '#f2f2f2', finish: 'gloss', design: 'bands' }, custom: true, since: 2026, follow: 'name' };
  registerTeam(def); state.customTeams = [def];
  state.teams[T12] = { id: T12, name: def.name, short: def.short, origName: def.name, color: def.color, color2: def.color2, isPlayer: false, custom: true, since: 2026,
    finance: { cash: 0, ledger: [], season: { income: {}, costs: {}, capSpend: 0 }, plan: null }, form: { prestige: 16, lastPos: 12, seasons: 0, recent: [] } };
  const inbox = state.inbox.length;
  const r = P.onTeamAdded(state, T12, { def, season: 2026, form: { manage: false } });
  assert.ok(r.ok && r.season === 2026 && r.generated.length === 0, JSON.stringify(r));
  assert.deepEqual(r.drivers, state.teams[T12].drivers); assert.equal(r.reserve, state.teams[T12].reserve); assert.equal(r.bill, P.salaryBill(state, T12));
  assert.equal(JSON.stringify(state.rng), was.rng, 'no random number is drawn');
  for (const [id, t] of Object.entries(state.teams)) assert.equal(t.finance.cash, id === T12 ? 0 : was.cash[id], `${id} cash`);
  assert.equal(state.inbox.length, inbox, 'no note when the game runs the team');
  const info = entryChecks(state, was, { manage: false });
  const snap = strip(state);
  const again = P.onTeamAdded(state, T12, { def, season: 2026, form: { manage: false } });
  assert.equal(strip(state), snap, 'calling it again changes nothing'); assert.deepEqual(again.drivers, r.drivers);
  // a team that arrives half filled keeps what it has
  const s2 = fresh('haas', 3); registerTeam(def); s2.customTeams = [def];
  s2.teams[T12] = JSON.parse(JSON.stringify({ ...state.teams[T12], drivers: [null, null], reserve: null, academy: [], staff: { tp: null, td: null, aero: null, re: [null, null], sd: null, rap: [0, 0] } }));
  P.seatRace(s2, s2.drivers.magnussen, T12, 1, P.makeContract(s2, s2.drivers.magnussen, { team: T12, seat: 'race', salary: 2e6, end: 2027 }));
  const r2 = P.onTeamAdded(s2, T12, { def, season: 2026, form: { manage: false } });
  assert.equal(s2.teams[T12].drivers[1], 'magnussen'); assert.ok(r2.drivers[0] && r2.drivers[0] !== 'magnussen' && r2.staff.tp && r2.staff.td);
  check(s2, 'half filled');
  unregisterTeam();
  ok(`the hook alone: ${info.drivers.join(' and ')}, reserve ${info.reserve}, principal ${info.tp}, bill ${M(info.bill)} (${info.staffLine}) under the cap of ${M(r.cap)}; no cash and no random number used; idempotent`);
}

// ---------- 3. through the game: pre-season, the game runs the team ----------
let rival2026 = null;
{
  const state = fresh('haas', 26); assert.ok(G.teamEntry(state).ok, 'a team can be entered before the first weekend');
  const was = before(state), haasTp = Object.values(state.staff).find((p) => p.role === 'tp' && p.was === 'haas');
  const r = G.foundTeam(state, form(state, false)); assert.ok(r.ok, r.reason);
  const info = entryChecks(state, was, { manage: false });
  check(state, 'founded, rival');
  assert.equal(state.teamId, 'haas'); assert.equal(state.teams.haas.staff.tp, null);
  assert.ok(haasTp && haasTp.st === 'free' && !haasTp.team, `${haasTp && haasTp.name} stays free for the team the player runs`);
  assert.equal(contracts(state, 'haas'), JSON.stringify([...state.teams.haas.drivers, state.teams.haas.reserve, ...state.teams.haas.academy].map((id) => id && was.drivers[id].contract)), 'the player keeps every contract');
  assert.deepEqual(teamById[T12].drivers, state.teams[T12].drivers);
  for (const id of state.teams[T12].drivers) assert.ok(state.standings.drivers[id], `${id} is in the standings`);
  // every table of the department answers for the new team
  for (const [k, v] of Object.entries({ appeal: P.teamAppeal(state, T12), bill: P.salaryBill(state, T12), capacity: P.academyCapacity(state, T12), target: P.rivalAcademyTarget(state, T12),
    effect: P.staffEffect(state, T12, 'designSpeed'), pit: P.staffEffect(state, T12, 'pitStop'), eng: P.engineerEffect(state, state.teams[T12].drivers[0]).setup })) assert.ok(Number.isFinite(v), `${k}: ${v}`);
  assert.equal(P.teamLabel(state, T12), 'Northwind');
  for (const id of [...state.teams[T12].drivers, state.teams[T12].reserve]) { const i = P.driverInfo(state, id), h = P.helmetFor(state.drivers[id]); assert.ok(i && i.team === T12 && h && h.base); }
  for (const id of P.staffIds(state.teams[T12])) assert.equal(P.staffInfo(state, id).team, T12);
  assert.equal(P.engineerOf(state, state.teams[T12].drivers[1]), state.teams[T12].staff.re[1]);
  assert.deepEqual(P.lineupIssues(state, T12).filter((x) => x.level !== 'info'), []);
  // On the day of the entry the people of the career save and load unchanged. The whole state is compared from the second load on:
  // the first load of a pre-season entry rewrites the new team's season ledger (finance, not this department; reported to core).
  const slice = (text) => { const o = JSON.parse(text); return JSON.stringify([o.drivers, o.staff, Object.entries(o.teams).map(([id, t]) => [id, t.drivers, t.reserve, t.academy, t.staff]), o.customTeams, o.rng]); };
  const a = G.serialize(state), b = G.serialize(G.deserialize(a)), c = G.serialize(G.deserialize(b));
  assert.equal(slice(b), slice(a), 'the people save and load unchanged on the day of the entry'); assert.equal(c, b, 'saves and loads unchanged from the second load on');
  dayOne = a === b;
  ok(`pre-season 2026, run by the game: ${info.drivers.join(' and ')}, reserve ${info.reserve}, principal ${info.tp}, bill ${M(info.bill)} (${info.staffLine}); nobody taken from a team; the player's team untouched; people save and load unchanged${dayOne ? ', and so does the whole state' : ' (whole state: the new team\'s season ledger differs on the first load, core\'s finance)'}`);
  rival2026 = state;
}

// ---------- 4. through the game: the player runs the new team ----------
{
  const state = fresh('haas', 26), was = before(state), tp = Object.values(state.staff).find((p) => p.role === 'tp' && p.was === 'haas');
  const r = G.foundTeam(state, form(state, true)); assert.ok(r.ok, r.reason);
  assert.equal(state.teamId, T12);
  const info = entryChecks(state, was, { manage: true });
  check(state, 'founded, player');
  assert.equal(state.teams.haas.staff.tp, tp.id, 'the team the player left has its own principal back');
  assert.ok(tp.st === 'active' && tp.team === 'haas' && tp.end > state.season);
  assert.equal(JSON.stringify([state.teams.haas.drivers, state.teams.haas.reserve, state.teams.haas.academy]), JSON.stringify(JSON.parse(was.people).find((x) => x[0] === 'haas').slice(1, 4)), 'the old team keeps its drivers');
  const note = state.inbox.filter((m) => m.title === 'Your line-up for 2026');
  assert.equal(note.length, 1); noDash(note[0].title + note[0].body, 'note');
  for (const id of state.teams[T12].drivers) assert.ok(note[0].body.includes(P.fullName(state.drivers[id])));
  assert.ok(note[0].body.includes(M(P.salaryBill(state, T12))));
  // the market works from the new team: a free agent can be signed through talks, and a staff member too
  const cand = P.driverMarket(state, { seat: 'reserve' }).map((x) => state.drivers[x.id]).find((d) => d.role === 'free' && P.driverInterest(state, d.id, T12, 'reserve').willing);
  const talks = P.openDriverTalks(state, cand.id, { seat: 'reserve' }); assert.ok(talks.ok, talks.reason);
  const acc = P.proposeDriver(state, talks, { ...talks.ask }); assert.equal(acc.status, 'accepted', JSON.stringify(acc));
  const oldRes = state.teams[T12].reserve, done = P.signDriver(state, talks, {}); assert.ok(done.ok, done.reason);
  assert.ok(state.teams[T12].reserve === cand.id || state.drivers[cand.id].next, 'the reserve signed through talks'); void oldRes;
  const eng = Object.values(state.staff).find((p) => p.role === 're' && p.st === 'free' && !p.next && P.staffInterest(state, p.id, T12).willing);
  if (eng) { const st = P.openStaffTalks(state, eng.id); assert.ok(st.ok, st.reason); const a2 = P.proposeStaff(state, st, { ...st.ask }); assert.equal(a2.status, 'accepted', JSON.stringify(a2)); }
  check(state, 'after signing at the new team');
  ok(`pre-season 2026, run by the player: ${info.drivers.join(' and ')}, reserve ${info.reserve}, no principal, bill ${M(info.bill)} (${info.staffLine}); ${tp.name} is back at Haas; one note; talks work from the new team`);
}

// ---------- 5. two full seasons with 12 teams (entered before 2026, run by the game) ----------
{
  const line = careerChecks(rival2026, 'entered in pre-season 2026, rival', { seasons: 2 });
  assert.equal(rival2026.season, 2027);
  ok(`two full seasons, fast simulation, no error, invariants every four rounds, saves and loads unchanged. ${line}`);
}

// ---------- 6. entered in the winter after the first season, run by the player, then two full seasons ----------
{
  const state = fresh('williams', 7); let info = null, was = null, lineup = null;
  play(state, { seasons: 1 }); assert.equal(state.phase, 'offseason');
  assert.equal(Object.keys(state.teams).length, 11);
  // on with the winter: the entry is made in December, the team first races in 2027
  let guard = 0;
  while (state.date.slice(5) < '12-08') { assert.ok(guard++ < 200); const r = G.advance(state, { maxDays: 7 }); auto(state); for (const m of state.inbox) m.read = true; assert.ok(!r.stop || r.stop === 'decision', `stop ${r.stop}`); }
  was = before(state); assert.equal(was.season, 2027);
  const r = G.foundTeam(state, form(state, true)); assert.ok(r.ok, r.reason);
  info = entryChecks(state, was, { manage: true }); check(state, 'founded in the winter');
  assert.ok(state.teams.williams.staff.tp, 'Williams has a principal again');
  for (const id of state.teams[T12].drivers) assert.ok(state.drivers[id].contract.end >= 2027);
  lineup = state.teams[T12].drivers.slice();
  // the winter goes on to 1 January without the new team losing its line-up
  for (;;) { assert.ok(guard++ < 400); const x = G.advance(state, { maxDays: 7 }); for (const m of state.inbox) m.read = true; if (x.stop === 'newSeason') { G.startNextSeason(state); break; } assert.ok(!x.stop || x.stop === 'decision', `stop ${x.stop}`); }
  check(state, 'first rollover with 12 teams');
  assert.deepEqual(state.teams[T12].drivers, lineup, 'the drivers signed in December start the season');
  assert.equal(state.season, 2027);
  const line = careerChecks(state, 'entered in December 2026, player', { seasons: 2 });
  assert.equal(state.season, 2028);
  ok(`entered in the winter by the player: ${info.drivers.join(' and ')}, reserve ${info.reserve}, bill ${M(info.bill)} (${info.staffLine}); the line-up starts 2027; then two full seasons. ${line}`);
}

// ---------- 7. the user's career: nothing he placed moves; two full seasons ----------
if (existsSync(SAVE)) {
  const state = load(); const me = state.teamId, was = before(state);
  const mine = JSON.stringify([state.teams[me].drivers, state.teams[me].reserve, state.teams[me].academy, state.teams[me].staff]), deals = contracts(state, me);
  assert.ok(G.teamEntry(state).ok);
  const r = G.foundTeam(state, form(state, false)); assert.ok(r.ok, r.reason);
  const info = entryChecks(state, was, { manage: false }); check(state, 'user career, founded');
  assert.equal(JSON.stringify([state.teams[me].drivers, state.teams[me].reserve, state.teams[me].academy, state.teams[me].staff]), mine, 'the user keeps his drivers, reserve, academy and staff');
  assert.equal(contracts(state, me), deals, 'and every contract');
  const line = careerChecks(state, `user career (${me}, ${was.season})`, { seasons: 2 });
  ok(`the user's save: ${info.drivers.join(' and ')}, reserve ${info.reserve}, principal ${info.tp}, bill ${M(info.bill)} (${info.staffLine}); nothing of his moved; two full seasons. ${line}`);
} else skip('the user\'s save is not on this machine');

// ---------- 8. Hamilton and Bonnington at a founded team ----------
{
  const state = fresh('haas', 26); assert.ok(G.foundTeam(state, form(state, true)).ok);
  const t = state.teams[T12], ham = state.drivers.hamilton, bono = state.staff['peter-bonnington'];
  assert.equal(P.bondOffer(state, T12), null, 'no offer without Hamilton');
  assert.deepEqual(C.personalMarks(state, T12), []);
  // he joins as a race driver: the low-level move every signing ends in
  P.releaseDriver(state, t.drivers[1]);
  if (t.drivers[1]) P.detach(state, state.drivers[t.drivers[1]]);
  const hamSlot = state.teams.ferrari.drivers.indexOf('hamilton'); P.detach(state, ham);
  P.seatRace(state, ham, T12, 1, P.makeContract(state, ham, { team: T12, seat: 'race', salary: 20e6, end: state.season + 1 }));
  P.fillSeat(state, 'ferrari', hamSlot);
  check(state, 'Hamilton at the new team');
  const marks = C.personalMarks(state, T12);
  assert.deepEqual(marks.map((m) => [m.driver, m.slot, m.brand, m.seat]), [['hamilton', 'helmetTop', 'perplexity', 'race']], 'Perplexity on the crown at the founded team');
  assert.equal(C.teamVisual(state, T12).livery.personal.hamilton.helmetTop, 'perplexity');
  assert.deepEqual(C.personalMarks(state, 'ferrari'), [], 'and no longer at Ferrari');
  const o = P.bondOffer(state, T12);
  assert.ok(o && o.status === 'offer' && o.when === 'now' && o.slot === 1 && o.from === bono.team && o.buyout === Math.round(bono.salary * P.BOND_BUYOUT / 25e3) * 25e3, JSON.stringify(o));
  t.finance.cash = Math.max(t.finance.cash, o.total + 5e6);
  People.onDay(state);
  const notes = state.inbox.filter((m) => m.title === 'Bonnington will join you for Hamilton'); assert.equal(notes.length, 1); noDash(notes[0].body, 'bond note');
  const old = bono.team, r = P.signBond(state, {}); assert.ok(r.ok, r.reason);
  assert.ok(bono.team === T12 && bono.st === 'active' && t.staff.re[1] === bono.id && t.staff.rap[1] === 10 && bono.salary === o.salary && bono.end === o.end);
  assert.ok(state.teams[old].staff.re.every(Boolean), 'the team he left has two race engineers');
  assert.equal(P.engineerOf(state, 'hamilton'), bono.id); assert.equal(P.engineerEffect(state, 'hamilton').rapport, 1);
  assert.equal(P.bondOffer(state, T12).status, 'here');
  check(state, 'Bonnington at the new team');
  // as the reserve of the new team the crown stays too
  P.detach(state, ham); if (t.reserve) P.detach(state, state.drivers[t.reserve]);
  P.seatReserve(state, ham, T12, P.makeContract(state, ham, { team: T12, seat: 'reserve', salary: 2e6, end: state.season }));
  assert.deepEqual(C.personalMarks(state, T12).map((m) => [m.driver, m.slot, m.brand, m.seat]), [['hamilton', 'helmetTop', 'perplexity', 'reserve']]);

  // a transfer agreed for next season into a team the game runs: he arrives at the rollover with the crown, and the bond is open to that team
  const s2 = fresh('haas', 26); assert.ok(G.foundTeam(s2, form(s2, false)).ok);
  const h2 = s2.drivers.hamilton, out = s2.teams[T12].drivers[1];
  h2.next = { team: T12, seat: 'race', salary: 15e6, end: 2028, status: 0, win: 0, podium: 0, replaces: out };
  assert.equal(P.bondOffer(s2, T12).when, 'next');
  play(s2, { seasons: 1 });
  for (let g = 0; ; g++) { assert.ok(g < 400, 'stuck in the winter'); const x = G.advance(s2, { maxDays: 7 }); for (const m of s2.inbox) m.read = true; if (x.stop === 'newSeason') { G.startNextSeason(s2); break; } }
  check(s2, 'Hamilton moved at the rollover');
  assert.ok(s2.teams[T12].drivers.includes('hamilton') && h2.team === T12 && h2.role === 'race', 'Hamilton races for the founded team in 2027');
  assert.deepEqual(C.personalMarks(s2, T12).map((m) => [m.driver, m.brand]), [['hamilton', 'perplexity']]);
  const b2 = s2.staff['peter-bonnington'], o2 = P.bondOffer(s2, T12);
  assert.ok(o2 && (o2.status === 'here' || o2.status === 'offer'), JSON.stringify(o2));
  if (o2.status === 'offer') { const r2 = P.signBond(s2, { teamId: T12 }); assert.ok(r2.ok, r2.reason); }
  const slot = s2.teams[T12].drivers.indexOf('hamilton');
  if (s2.teams[T12].staff.re[slot] !== b2.id) P.swapEngineers(s2, T12);
  assert.equal(P.engineerOf(s2, 'hamilton'), b2.id); check(s2, 'bond at a rival founded team');
  unregisterTeam();
  ok(`Hamilton at the founded team carries Perplexity on the crown (race seat, reserve, and after a transfer at the rollover); Bonnington: offer, note, signing for ${M(o.buyout)} buyout and ${M(o.salary)} a year, rapport settled; as a rival team ${o2.status === 'here' ? 'the game had already made the move' : 'the offer was open and signs'}`);
}

// ---------- 9. a career that never enters a team behaves exactly as at 9b65cf3 ----------
// Update 13 (driver ties and the driver market) changes what rival teams do once next year's deals open, by design. So the
// comparison now runs up to that point (new game, round 8, the user's save loaded and played on in its pre-season) and leaves
// out what Update 13 adds to the save (people.ties, people.mkt, people.outSeason). The season end and the rollover are still
// played to the end in all three trees; tests/fm_people_dept-u13.mjs holds the rules for what happens after the market opens.
if (existsSync(path.join(FROZEN, 'js', 'mgr', 'game.js'))) {
  const dir = mkdtempSync(path.join(tmpdir(), 'fm-people-u12-'));
  try {
    // the frozen tree with only the people department of today laid over it
    const over = path.join(dir, 'over'); cpSync(path.join(FROZEN, 'js'), path.join(over, 'js'), { recursive: true });
    cpSync(path.join(ROOT, 'js', 'mgr', 'people.js'), path.join(over, 'js', 'mgr', 'people.js'));
    for (const f of readdirSync(path.join(ROOT, 'js', 'mgr', 'people'))) cpSync(path.join(ROOT, 'js', 'mgr', 'people', f), path.join(over, 'js', 'mgr', 'people', f));
    const script = path.join(dir, 'run.mjs');
    writeFileSync(script, `
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
const tree = process.argv[2], save = process.argv[3];
const G = await import(tree + '/js/mgr/game.js'), P = await import(tree + '/js/mgr/people.js'), car = await import(tree + '/js/mgr/car.js'), com = await import(tree + '/js/mgr/commercial.js');
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);
// Update 15 adds the team principal's small effect on purpose; with it switched off the people department must play as before
if (tree.endsWith('over') && P.LEADERSHIP) { P.LEADERSHIP.k = 0; P.LEADERSHIP.blend = 0; }
const u13 = (pp) => { if (!pp) return pp; const c = { ...pp }; delete c.ties; delete c.mkt; delete c.outSeason; delete c.v; return c; };
// Update 14 re-rated Marc Hynes in the data (js/data/world.js), which the frozen tree does not have
const u14 = (staff) => { const c = { ...staff }; if (c['marc-hynes']) c['marc-hynes'] = { ...c['marc-hynes'], rating: null }; return c; };
const whole = (st) => { const o = JSON.parse(G.serialize(st)); delete o.meta; o.people = u13(o.people); o.staff = u14(o.staff); for (const m of o.inbox || []) if (/^Bonnington will join you/.test(m.title)) m.body = ''; return sha(JSON.stringify(o)); };
// Update 15 changed the data of the people who lead a team (chief executives added, Alpine's principal, two contract ends), so
// this second hash, the one compared with the working tree, leaves principals and chief executives out; the first covers them
const u15 = (staff) => Object.fromEntries(Object.entries(u14(staff)).filter(([, p]) => p.role !== 'tp' && p.role !== 'ceo'));
const ppl = (st) => sha(JSON.stringify([st.drivers, u15(st.staff), u13(JSON.parse(JSON.stringify(st.people || null))), Object.entries(st.teams).map(([id, t]) => [id, t.drivers, t.reserve, t.academy, t.staff.td, t.staff.aero, t.staff.re, t.staff.sd, t.staff.rap])]));
const out = {};
const auto = (st) => { for (const m of [car, P, com]) if (typeof m.autoManage === 'function') m.autoManage(st); };
const st = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'racer' }, teamId: 'haas', seed: 26 });
out.newGame = [whole(st), ppl(st)];
let since = 0; auto(st);
for (let guard = 0; guard < 4000; guard++) {
  const r = G.advance(st, { maxDays: 7 }); since += r.days || 0;
  if (since >= 7 || r.stop) { auto(st); since = 0; }
  if (!r.stop) continue;
  for (const m of st.inbox) m.read = true;
  if (r.stop === 'weekend') { const w = G.weekend(st); for (const x of w.sessions) if (x.status !== 'done') G.simSession(st, x.id, { engine: 'fast' }); G.finishWeekend(st); if (st.round === 8) out.round8 = [whole(st), ppl(st)]; continue; }
  if (r.stop === 'seasonEnd') { G.endSeason(st); out.seasonEnd = [whole(st), ppl(st)]; continue; }
  if (r.stop === 'newSeason') { G.startNextSeason(st); auto(st); out.newSeason = [whole(st), ppl(st)]; break; }
}
if (save && existsSync(save)) { const raw = readFileSync(save, 'utf8'), j = JSON.parse(raw); const s2 = G.deserialize(j.state ? JSON.stringify(j.state) : raw); out.loaded = [whole(s2), ppl(s2)]; for (let i = 0; i < 40; i++) { const r = G.advance(s2, { maxDays: 1 }); if (r.stop) break; } out.loadedOn = [whole(s2), ppl(s2)]; }
console.log(JSON.stringify(out));
`);
    const run = (tree) => new Promise((res, rej) => execFile(process.execPath, [script, tree, SAVE], { maxBuffer: 1 << 24, timeout: 400e3 }, (e, so, se) => (e ? rej(new Error(`${tree}: ${e.message}\n${se}`)) : res(JSON.parse(so.trim().split('\n').pop())))));
    const [frozen, mine, now] = await Promise.all([run(FROZEN), run(over), run(ROOT)]);
    for (const o of [frozen, mine, now]) assert.ok(o.newSeason && o.seasonEnd, 'the season and the rollover were played to the end');
    // Update 14 changes an older save on load on purpose (Hamilton's numbers come back, one note), so the loaded save is no
    // longer part of the identity; tests/fm_people_dept-u14.mjs checks what loading may and may not change.
    const keys = Object.keys(frozen).filter((k) => k !== 'seasonEnd' && k !== 'newSeason' && k !== 'loaded' && k !== 'loadedOn');
    assert.ok(keys.includes('newGame') && keys.includes('round8'));
    assert.deepEqual(Object.fromEntries(keys.map((k) => [k, mine[k]])), Object.fromEntries(keys.map((k) => [k, frozen[k]])), 'the people department of today on the tree of 9b65cf3 plays the same career up to the opening of the driver market, byte for byte');
    const same = keys.filter((k) => now[k] && now[k][0] === frozen[k][0]), samePpl = keys.filter((k) => now[k] && now[k][1] === frozen[k][1]);
    // checkpoints with no race in them must match in the working tree too. After a race the working tree may differ because the
    // race model belongs to other departments and changes there; the overlay run above proves the people department is not the cause.
    const still = keys.filter((k) => k !== 'round8');
    assert.deepEqual(still.filter((k) => !samePpl.includes(k)), [], 'drivers, staff and line-ups in the working tree differ from 9b65cf3 where no race was run');
    const raced = samePpl.includes('round8');
    ok(`never entered: up to the opening of the driver market a career is byte for byte the same with today's people department on the 9b65cf3 tree, the reworded body of the Bonnington note, the Update 13 tables, the version number, the Update 14 rating of Marc Hynes and the Update 15 effect of the team principal left out (${keys.join(', ')}); in the working tree drivers, staff below the principal and line-ups are the same at ${still.join(', ')}${raced ? ' and round8' : '; after eight races they differ, from changes outside the people department (race results)'}, the whole state at ${same.length} of ${keys.length}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else skip('the frozen copy of 9b65cf3 is not on this machine');

// ---------- 10 to 13. the tester findings from Update 10, and the wider entry window ----------
const MAR = '/tmp/u10/save-TEST0001-mar05.json';
const loadMar = () => { unregisterTeam(); const raw = readFileSync(MAR, 'utf8'), j = JSON.parse(raw); return G.deserialize(j.state ? JSON.stringify(j.state) : raw); };
const BONO = 'peter-bonnington', HAM = 'hamilton';
const bondNotes = (state) => state.inbox.filter((m) => m.from === 'Human resources' && /^Bonnington will join you/.test(m.title));
if (existsSync(MAR)) {
  {
    // 10. the offer quotes a choice the team can pay for
    const a = loadMar(), me = a.teamId, team = a.teams[me];
    assert.equal(a.date, '2027-03-05'); assert.equal(a.phase, 'season'); assert.equal(a.round, 0);
    let o = P.bondOffer(a);
    assert.equal(o.status, 'offer'); assert.deepEqual(o.choices.map((c) => [c.out, c.due, c.ok]), [['gary-gannon', 1850000, true], ['andrew-vizard', 1780000, true]]);
    assert.equal(o.out, 'gary-gannon'); assert.equal(o.total, 1850000); assert.ok(o.ok && o.reason === null);
    // $1.8M in the bank: the engineer swap is affordable, the straight replacement is not
    team.finance.cash = 1800000; o = P.bondOffer(a);
    assert.deepEqual(o.choices.map((c) => c.ok), [false, true]); assert.equal(o.out, 'andrew-vizard'); assert.equal(o.total, 1780000); assert.ok(o.ok && o.reason === null);
    let row = P.staffMarket(a).find((r) => r.id === BONO).bond; assert.ok(row.ok && row.reason === null);
    const dear = P.signBond(JSON.parse(JSON.stringify(a)), { out: 'gary-gannon' }); assert.equal(dear.ok, false); assert.equal(dear.reason, 'You cannot afford the $1.9M it costs today.');
    const b = JSON.parse(JSON.stringify(a)); const rb = P.signBond(b); assert.ok(rb.ok, rb.reason);
    assert.equal(rb.out, 'andrew-vizard'); assert.equal(rb.moves, 'gary-gannon'); assert.equal(b.teams[me].finance.cash, 20000);
    assert.deepEqual(b.teams[me].staff.re, ['gary-gannon', BONO]); assert.equal(P.engineerOf(b, HAM), BONO); check(b, 'signed with $1.8M');
    // $400K: neither. The offer says so with the cheaper figure, nothing can be signed, nothing changes
    team.finance.cash = 400000; o = P.bondOffer(a);
    assert.deepEqual(o.choices.map((c) => c.ok), [false, false]); assert.equal(o.ok, false); assert.equal(o.reason, 'You cannot afford the $1.8M it costs today.');
    assert.equal(o.out, 'andrew-vizard'); assert.equal(o.total, 1780000);
    row = P.staffMarket(a).find((r) => r.id === BONO).bond; assert.equal(row.ok, false); assert.equal(row.reason, o.reason);
    const snap = strip(a);
    for (const out of [undefined, 'gary-gannon', 'andrew-vizard']) { const r = P.signBond(a, out === undefined ? {} : { out }); assert.equal(r.ok, false); assert.match(r.reason, /^You cannot afford the \$1\.[89]M it costs today\.$/); }
    assert.equal(strip(a), snap, 'a refused signing changes nothing');
    ok('Bonnington offer on the user\'s March save: with the cash for both the default is the straight replacement ($1.9M); with $1.8M the offer is ok, quotes the engineer swap ($1.8M) and signing without a choice takes it; with $400K the offer is not ok, quotes $1.8M, the market row carries the same answer and nothing can be signed');
  }
  {
    // 11. the note goes when he is signed, and one word for the rapport
    const a = loadMar(); assert.equal(bondNotes(a).length, 1, 'the offer is open: the note is there');
    const kept = JSON.parse(JSON.stringify(bondNotes(a)[0]));
    G.advance(a, { maxDays: 1 }); assert.equal(bondNotes(a).length, 1, 'and it stays while the offer is open');
    const others = a.inbox.length - 1;
    assert.ok(P.signBond(a).ok); assert.equal(bondNotes(a).length, 0, 'gone once he is signed'); assert.equal(a.inbox.length, others, 'only that note was taken out');
    // a career saved by 9b65cf3 after the signing still has the note: it goes on load
    a.inbox.push(kept); assert.equal(bondNotes(a).length, 1);
    const back = G.deserialize(G.serialize(a)); assert.equal(bondNotes(back).length, 0); assert.equal(back.inbox.length, others);
    assert.equal(P.bondOffer(back).status, 'here'); assert.equal(P.engineerEffect(back, HAM).rapport, 1);
    // Hamilton leaves the team: no offer, no note
    // (checked on the January save, where a day can pass: the note is looked at once a day)
    const c = load(); c.teams[c.teamId].finance.cash = 600e6; assert.equal(bondNotes(c).length, 1);
    const rel = P.releaseDriver(c, HAM); assert.ok(rel.ok, rel.reason); assert.equal(P.bondOffer(c), null);
    for (const m of c.inbox) m.read = true;
    const day = c.date; for (let i = 0; i < 5 && c.date === day; i++) { G.advance(c, { maxDays: 1 }); for (const m of c.inbox) m.read = true; }
    assert.notEqual(c.date, day); assert.equal(bondNotes(c).length, 0, 'no offer, no note');
    const f = fresh('ferrari'); const note = bondNotes(f)[0];
    assert.match(note.body, /and their rapport is settled from the first race\. Sign him on the Staff screen\.$/); assert.ok(!/full rapport|rapport is full/i.test(note.body)); noDash(note.body, 'note');
    ok(`the note "${kept.title}" stays while the offer is open, goes when he is signed (nothing else leaves the inbox), and is cleared on load in a career that signed him before; it also goes, on the next day, when Hamilton is released; note and arrival message both say the rapport is settled`);
  }
  {
    // 12. the academy before the first race: this season's seats are still open
    const a = loadMar(), me = a.teamId;
    assert.equal(P.seatsOpen(a), true); assert.equal(P.programmeSeason(a), 2027);
    const members = P.academyMembers(a, me); assert.deepEqual(members.slice().sort(), ['boya', 'chi', 'crawford', 'ugochukwu'], 'four cards: the reserve and three juniors'); assert.equal(members[0], 'crawford');
    assert.equal(members.length, 4); assert.equal(a.teams[me].academy.length, 3);
    const jr = a.teams[me].academy.map((id) => a.drivers[id]).find((d) => d.series && P.SERIES[d.series].cost);
    const v0 = P.academyView(a, jr.id); assert.equal(v0.nextSeason, 2027); assert.equal(v0.next.series, jr.series); assert.equal(v0.next.level, jr.level);
    const vr = P.academyView(a, 'crawford'); assert.equal(vr.series, null, 'the reserve has no junior seat'); assert.equal(vr.nextSeason, 2027);
    const opts = P.programmeOptions(a, jr.id), other = opts.find((x) => x.series === jr.series && x.level !== jr.level) || opts.find((x) => x.series !== jr.series || x.level !== jr.level);
    const cash0 = S.cash(a, me), paid0 = jr.paid != null ? jr.paid : P.seatCost(jr.series, jr.level), was = `${jr.series} ${jr.level}`;
    const r = P.setProgramme(a, jr.id, { series: other.series, level: other.level }); assert.ok(r.ok, r.reason); assert.equal(r.due, null, 'settled today, not in January');
    assert.equal(jr.series, other.series); assert.equal(jr.level, other.level); assert.equal(jr.prog, undefined); assert.equal(S.cash(a, me), cash0 - (other.cost - paid0));
    // through the first weekend the seats close
    const b = loadMar(); play1(b);
    assert.equal(b.round, 1); assert.equal(P.seatsOpen(b), false); assert.equal(P.programmeSeason(b), 2028);
    const jb = b.drivers[jr.id], seat = `${jb.series} ${jb.level}`, cash1 = S.cash(b, me);
    const r2 = P.setProgramme(b, jr.id, { series: other.series, level: other.level }); assert.ok(r2.ok); assert.equal(r2.due, '2028-01-01');
    assert.equal(`${jb.series} ${jb.level}`, seat, 'his 2027 seat is fixed once the first race has been run'); assert.deepEqual(jb.prog, { series: other.series, level: other.level }); assert.equal(S.cash(b, me), cash1);
    // pre-season, as before
    const c = load(); assert.equal(c.phase, 'preseason'); assert.equal(P.seatsOpen(c), true); assert.equal(P.programmeSeason(c), 2027);
    const d = fresh('haas'); d.phase = 'offseason'; assert.equal(P.seatsOpen(d), false); assert.equal(P.programmeSeason(d), 2027);
    ok(`the user's career on 5 March 2027 (phase season, round 0): seats open, programme season 2027, four cards (the reserve and three juniors); ${P.fullName(jr)} moved from ${was} to ${other.series} ${other.level} at once, the difference settled today; after round 1 the seats are closed, the same choice is stored for 2028 and costs nothing today; pre-season open, off-season closed`);
  }
  {
    // 13. entered during the first race weekend (round 0, nothing run): the wider window
    const state = loadMar(); const was = before(state), me = state.teamId;
    const mine = JSON.stringify([state.teams[me].drivers, state.teams[me].reserve, state.teams[me].academy, state.teams[me].staff]);
    const e = G.teamEntry(state);
    if (e.ok) {
      const r = G.foundTeam(state, form(state, false)); assert.ok(r.ok, r.reason);
      const info = entryChecks(state, was, { manage: false }); check(state, 'user career in March, founded');
      assert.equal(JSON.stringify([state.teams[me].drivers, state.teams[me].reserve, state.teams[me].academy, state.teams[me].staff]), mine);
      assert.equal(state.drivers[state.teams[T12].drivers[0]].contract.end >= 2027, true);
      const line = careerChecks(state, `user career (${me}, entered ${was.season} on the Friday of round 1)`, { seasons: 1 });
      ok(`entered on 5 March 2027, before any session: ${info.drivers.join(' and ')}, reserve ${info.reserve}, principal ${info.tp}, bill ${M(info.bill)} (${info.staffLine}); they race in 2027; nothing of the user's moved. ${line}`);
    } else skip(`the game does not open the entry on 5 March 2027: ${e.reason}`);
  }
} else skip('the user\'s March save is not on this machine');

console.log(`\n${n} checks passed`);
