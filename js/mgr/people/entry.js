// People department: a team joins the grid (Update 12, the twelfth team). fm_people_dept. Pure logic.
//
// game.js foundTeam calls onTeamAdded once state.teams[teamId] exists and the car department has given it an engine and a car.
// The new team gets two race drivers and a reserve, a senior staff in every role (a principal only when the game runs the team),
// and an empty academy. Rules:
//   - Nobody is taken from a team. Drivers and staff come from the free agents: no seat, no agreement for next year, not retiring.
//     A driver who has agreed a move (next) or is named in the real 2027 line-ups while the career is still in 2026 is left alone.
//   - Every driver is asked the way the market asks him (driverInterest): he has to want the seat.
//   - Staff: in each role the best free person whose rating ranks no better than 7th of the teams on entry day (ENTRY_STAFF_RANK).
//   - Contracts are the ones a rival team writes (standardTerms, staffSalary). The best people come first, and the list is then
//     trimmed until the yearly wage bill is no higher than ENTRY_WAGE_CAP allows, so a new team does not open with the staff of a
//     front runner.
//   - No money moves and no random number is drawn here. Salaries are paid month by month like everyone else's.
// Update 16: the player may pick the drivers in the builder (form.drivers). entryDrivers lists who can be picked for the entry
// season and who cannot, entryLineup checks a pick and prices it, and onTeamAdded seats the picks before it does anything else:
//   - Who can be picked: free agents, juniors with a super licence, and in the winter drivers whose contract ends with the season,
//     who have no deal for the next and whom their own team would not keep. Nobody under contract beyond the entry is taken.
//   - He has to want it, asked as a free agent would be about a team of the appeal the newcomer will have; a maker's own team
//     counts for a little more.
//   - The player runs the team: asking pay, one to three seasons, paid month by month from the new team's account. A rival runs
//     it: the picks are its opening line-up on the contracts a rival writes.
//   - Nothing passes between the pick and the founding, and the founding seats them at once, so nobody else can sign them.
//   - A winter pick who still drives for a rival leaves that team the day the newcomer is founded. Its seat is filled at the turn
//     of the year like any other open seat.
// When the pool for a seat or a role is empty (a long career can use the free agents up) a newcomer is generated, as rival teams do.
import { S, age, clamp, roundMoney, reserveSalary, isPlayerTeam, hash01, carPace, teamLabel } from './base.js';
import { D, fullName, makeContract, seatRace, seatReserve, standardTerms, driverSalaries, bumpMorale, optionOpen } from './drivers.js';
import { driverInterest, driverDemand, rankStatus, teamWouldKeep } from './market.js';
import { isLadder } from './academy.js';
import { staffSalaries, staffInterest, entryAppoint, ROLE_NAME } from './staff.js';
import { makeJunior, makeStaff, staffSalary } from './gen.js';
import { GRID_2027, MOVES_2027 } from '../../data/season.js';

// The yearly wage bill (race drivers, reserve, senior staff) a new team may open with: that of the second cheapest team on the grid,
// and never under ENTRY_WAGE_FLOOR, which is what two proven race drivers and a staff in every role cost at market rates.
export const ENTRY_WAGE_FLOOR = 15e6;
export const ENTRY_RACE_MAX_AGE = 38;        // nobody builds a new team around a driver of 39
export const ENTRY_STAFF_MAX_AGE = 65;
export const ENTRY_RESERVE_ROOM = 300e3;     // kept back from the cap for the reserve driver's salary
// What a point of rating is worth in each seat when the list is trimmed: the race drivers are the last to be given up.
const WEIGHT = { race: 2, td: 0.7, aero: 0.6, tp: 0.5, sd: 0.4, re: 0.4 };
const STAFF_ROLES = ['td', 'aero', 're', 're', 'sd'];

const firstSeason = (state) => (state.phase === 'offseason' ? state.season + 1 : state.season);
const wageBill = (state, teamId) => driverSalaries(state, teamId) + staffSalaries(state, teamId);
export function entryWageCap(state, teamId) {
  const bills = Object.keys(state.teams).filter((id) => id !== teamId).map((id) => wageBill(state, id)).filter((x) => x > 0).sort((a, b) => a - b);
  return Math.max(ENTRY_WAGE_FLOOR, bills.length > 1 ? bills[1] : bills[0] || 0);
}

// Drivers the real 2027 grid is waiting for while the career is still in 2026.
function spokenFor(state) {
  const out = new Set(); if (state.season !== 2026) return out;
  for (const list of Object.values((GRID_2027 && GRID_2027.teams) || {})) for (const id of list || []) out.add(id);
  for (const m of MOVES_2027 || []) if (m.to) out.add(m.driver);
  return out;
}
const freeDrivers = (state) => { const taken = spokenFor(state); return Object.values(state.drivers).filter((d) => d.role === 'free' && !d.team && !d.next && !d.retiring && d.sl && age(state, d) >= 18 && !taken.has(d.id)); };
const byScore = (a, b) => b.score - a.score || a.salary - b.salary || (a.id < b.id ? -1 : 1);

function raceCandidates(state, teamId, first) {
  return freeDrivers(state).filter((d) => age(state, d) <= ENTRY_RACE_MAX_AGE && driverInterest(state, d.id, teamId, 'race').willing).map((d) => {
    const a = age(state, d), ov = d.rating.overall, st = standardTerms(state, d, teamId, 'race');
    const score = ov + (a < 26 ? (d.potential - ov) * 0.3 : 0) - Math.max(0, a - 33) * 1.1 + Math.min(1.5, (d.stats.starts || 0) / 60);
    return { id: d.id, d, score, salary: st.salary, end: first + Math.min(2, st.years) - 1 };
  }).sort(byScore);
}
// A new team does not open with a staff from the front of the grid. In each role the rating a newcomer may have is the highest
// that still ranks no better than ENTRY_STAFF_RANK among all the teams on entry day: at least ENTRY_STAFF_RANK - 1 of the other
// teams are rated higher in that role (for the race engineers a team counts with the average of its two). Better people are
// there to be hired on the market afterwards, at the normal price.
export const ENTRY_STAFF_RANK = 7;
const roleRating = (state, id, role) => {
  const st = state.teams[id] && state.teams[id].staff; if (!st) return null;
  const of = (pid) => { const p = pid && state.staff[pid]; return p && p.rating ? p.rating.overall : null; };
  if (role !== 're') return of(st[role]);
  const r = (st.re || []).map(of).filter((x) => x != null);
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
};
export function entryStaffCeiling(state, teamId, role) {
  const others = Object.keys(state.teams).filter((id) => id !== teamId).map((id) => roleRating(state, id, role)).filter((x) => x != null).sort((a, b) => b - a);
  const need = ENTRY_STAFF_RANK - 1;
  // strictly under the rating of the team that holds the place above the line; with fewer teams than that, under the weakest of them
  return others.length ? others[Math.min(need, others.length) - 1] : Infinity;
}
function staffCandidates(state, teamId, role, first) {
  // the real principal of the team the player runs stays available to that team (staffTeamChange brings him back when the player leaves)
  const all = Object.values(state.staff).filter((p) => p.role === role && p.st === 'free' && !p.team && !p.next && age(state, p) <= ENTRY_STAFF_MAX_AGE
    && (role === 'tp' ? !(p.was && isPlayerTeam(state, p.was)) : staffInterest(state, p.id, teamId).willing))
    .map((p) => ({ id: p.id, p, score: p.rating.overall - Math.max(0, age(state, p) - 60) * 0.5, salary: staffSalary(role, p.rating.overall), end: first + (age(state, p) >= 62 ? 1 : 2) }));
  // the best of those under the line first; when the line leaves too few, the lowest rated of the rest follow
  const line = entryStaffCeiling(state, teamId, role);
  const under = all.filter((c) => c.p.rating.overall < line).sort(byScore);
  const over = all.filter((c) => !(c.p.rating.overall < line)).sort((a, b) => a.p.rating.overall - b.p.rating.overall || byScore(a, b));
  return [...under, ...over];
}

// The best candidate in every slot, then the cheapest step down in quality per dollar saved until the bill fits.
function choose(slots, cap, fixed) {
  const used = new Set(), pick = slots.map(() => null);
  slots.forEach((s, i) => { const c = s.list.find((x) => !used.has(x.id)); if (c) { pick[i] = c; used.add(c.id); } });
  const bill = () => fixed + pick.reduce((sum, c) => sum + (c ? c.salary : 0), 0);
  for (let guard = 0; guard < 400 && bill() > cap; guard++) {
    let best = null;
    slots.forEach((s, i) => {
      const cur = pick[i]; if (!cur) return;
      const next = s.list.find((x) => !used.has(x.id) && x.salary < cur.salary && x.score <= cur.score); if (!next) return;
      const cost = (WEIGHT[s.kind] || 0.4) * (cur.score - next.score) / (cur.salary - next.salary);
      if (!best || cost < best.cost) best = { i, next, cost };
    });
    if (!best) break;
    used.delete(pick[best.i].id); used.add(best.next.id); pick[best.i] = best.next;
  }
  return pick;
}

// 24 cars: a newcomer does not take the number a champion left behind while he carries number 1 (num0), nor one in use.
function ownNumber(state, d) {
  const taken = new Set([17]);
  for (const o of Object.values(state.drivers)) { if (o.id === d.id || o.role === 'retired') continue; if (o.num0 != null) taken.add(o.num0); if (o.num != null && (o.role === 'race' || o.role === 'reserve' || o.next)) taken.add(o.num); }
  if (d.num != null && !taken.has(d.num)) return d.num;
  let n = 2 + Math.floor(hash01('entry-num|' + d.id) * 98);
  for (let i = 0; i < 98; i++, n = n >= 99 ? 2 : n + 1) if (!taken.has(n)) { d.num = n; return n; }
  return d.num;
}

// The player runs the new team: one note that says who is in place and that every choice is his to change.
function entryNote(state, teamId, first, picked = []) {
  const t = state.teams[teamId], st = t.staff, name = (id) => { const p = id && state.staff[id]; return p ? p.name : null; };
  const [a, b] = t.drivers.map((id) => D(state, id)), r = D(state, t.reserve);
  if (!a || !b) return;
  const roles = [['tp', st.tp], ['td', st.td], ['aero', st.aero], ['sd', st.sd]].filter((x) => name(x[1])).map(([role, id]) => `${name(id)} as ${ROLE_NAME[role].toLowerCase()}`);
  const eng = st.re.map(name).filter(Boolean);
  const ends = a.contract.end === b.contract.end ? `Both are signed to the end of ${a.contract.end}` : `${a.last} is signed to the end of ${a.contract.end}, ${b.last} to the end of ${b.contract.end}`;
  const mine = [a, b, r].filter((d) => d && picked.includes(d.id)), all = [a, b, r].filter(Boolean);
  const note = !mine.length ? 'All of them were free agents.' : mine.length === all.length ? 'The drivers are the ones you picked.' : `${mine.map((d) => d.last).join(' and ')} ${mine.length === 1 ? 'is your pick' : 'are your picks'}, the rest were free agents.`;
  S.inbox(state, { from: 'Driver management', cat: 'people', title: `Your line-up for ${first}`, link: { screen: 'drivers', params: {} },
    body: `${fullName(a)} and ${fullName(b)} take the race seats${r ? `, with ${fullName(r)} as reserve driver` : ''}. ${ends}. The senior staff is in place: ${[...roles, eng.length ? `${eng.join(' and ')} as race ${eng.length === 1 ? 'engineer' : 'engineers'}` : null].filter(Boolean).join(', ')}. ${note} Together they are paid ${S.fmtMoney(wageBill(state, teamId))} a year. The academy is empty. You are the team principal: change anyone on the Drivers and Staff screens.` });
}

// ---------- Update 16: the drivers of the builder ----------
export const ENTRY_ID = 'team12';              // the id the interest is asked under before the team exists (it has no meaning there)
export const ENTRY_LENGTHS = [1, 2, 3];
export const ENTRY_DEFAULT_YEARS = { race: 2, reserve: 1 };
const HERITAGE_NEW = 20;                       // game.js: a team founded in the career has no history
// The appeal the newcomer will have on its first day: the prestige and the car game.js gives it (last place, slowest car less 2.5).
export function entryAppeal(state) {
  const ids = S.teamIds(state), n = ids.length + 1;
  const slow = ids.length ? Math.min(...ids.map((id) => carPace(state, id))) : 75;
  const prestige = Math.round(0.55 * S.posScore(n, n) + 0.45 * HERITAGE_NEW);
  return Math.round(0.5 * prestige + 0.5 * clamp((slow - 2.5 - 55) / 45 * 100, 0, 100));
}
const entryCtx = (state, ctx) => { const c = ctx || {}; return { season: c.season || firstSeason(state), works: !!c.works, manage: !!c.manage }; };
const askOpts = (state, c) => ({ appeal: entryAppeal(state), player: c.manage, works: c.works, asFree: true });
const junior = (state, d) => isLadder(d.series) && age(state, d) <= 23 && !((d.stats && d.stats.starts) > 0);
// Can he be picked at all? -> null (not listed) | { kind, ok, reason, from }
function entryStatus(state, d, c) {
  if (!d || d.role === 'retired' || d.role === 'academy') return null;
  const winter = state.phase === 'offseason', from = d.team || null, team = from ? teamLabel(state, from) : null;
  const no = (kind, reason) => ({ kind, ok: false, reason, from });
  if (d.role === 'free' && !d.team) {
    const kind = junior(state, d) ? 'junior' : 'free';
    if (d.next) return no(kind, `Has agreed to join ${teamLabel(state, d.next.team)}`);
    if (d.retiring) return null;
    if (spokenFor(state).has(d.id)) return no(kind, 'Has a seat for 2027');
    if (!d.sl || age(state, d) < 18) return d.series === 'F2' ? no(kind, 'No super licence yet') : null;
    return { kind, ok: true, reason: null, from: null };
  }
  if (d.role !== 'race' && d.role !== 'reserve') return null;
  const race = d.role === 'race', ends = d.contract ? d.contract.end : state.season;
  if (!winter || ends > state.season) return race ? no('contracted', `Under contract at ${team} to the end of ${ends}`) : null;
  if (d.retiring) return race ? no('contracted', `Retires after ${state.season}`) : null;
  if (d.next) return race ? no('contracted', d.next.team === from ? `Has agreed to stay at ${team}` : `Has agreed to join ${teamLabel(state, d.next.team)}`) : null;
  if (race && (optionOpen(state, d) || (d.contract && d.contract.final))) return no('contracted', `Under contract at ${team}`);
  if (isPlayerTeam(state, from) && !c.manage) return no('contracted', 'Your driver. His future is decided on the Drivers screen');
  if (!d.sl) return null;
  if (race && teamWouldKeep(state, d)) return no('contracted', `${team} ${/s$/.test(team) ? 'have' : 'has'} first call on him`);
  return { kind: 'expiring', ok: true, reason: null, from };
}
const LADDER_NAME = { F2: 'Formula 2', F3: 'Formula 3', F4: 'Formula 4' };
// Where he is today, for the row's second line.
function whereFrom(state, d, st) {
  if (st.from) return st.kind === 'expiring' ? (d.role === 'race' ? `${teamLabel(state, st.from)}, out of contract` : `Reserve at ${teamLabel(state, st.from)}, out of contract`) : teamLabel(state, st.from);
  const series = d.series && d.series !== 'other' ? LADDER_NAME[d.series] || d.series : null;
  return series ? `Races in ${series}` : 'Free agent';
}
const whyNot = (int) => { const r = int.reasons.filter((x) => x.value < 0).sort((a, b) => a.value - b.value)[0]; return r ? r.label : 'Not interested'; };
const whyYes = (int) => { const r = int.reasons.filter((x) => x.value > 0).sort((a, b) => b.value - a.value)[0]; return r ? r.label : 'Would join'; };
// What each seat pays him. The player pays what he asks; a rival writes the contract it writes for anybody.
function entryPay(state, d, seat, c, o) {
  if (c.manage) return driverDemand(state, d.id, ENTRY_ID, seat, o).ask;
  return standardTerms(state, d, ENTRY_ID, seat, d.rating.overall, o.appeal).salary;
}
function entryRow(state, d, c, o) {
  const st = entryStatus(state, d, c); if (!st) return null;
  const row = { id: d.id, name: fullName(d), cc: d.cc || null, age: age(state, d), overall: Math.round(d.rating.overall), kind: st.kind, from: whereFrom(state, d, st), fromTeam: st.from, ok: st.ok, reason: st.reason,
    race: false, raceNote: st.reason, reserve: false, reserveNote: st.reason, joins: false, joinNote: st.reason, pay: null, reservePay: null };
  if (!st.ok) return row;
  const ri = driverInterest(state, d.id, ENTRY_ID, 'race', o), si = driverInterest(state, d.id, ENTRY_ID, 'reserve', o);
  row.joins = ri.willing; row.joinNote = ri.willing ? whyYes(ri) : whyNot(ri);
  row.race = ri.willing; row.raceNote = ri.willing ? null : row.joinNote;
  row.reserve = si.willing; row.reserveNote = si.willing ? null : whyNot(si);
  row.pay = entryPay(state, d, 'race', c, o); row.reservePay = entryPay(state, d, 'reserve', c, o);
  // he is free to sign and wants neither seat: he stands with those who cannot be had, and the row says why
  if (!row.race && !row.reserve) { row.ok = false; row.reason = `Would not join. ${row.raceNote}`; }
  return row;
}
/**
 * entryDrivers(state, { season, works, manage }) -> { season, held, lengths, defaults: { race, reserve }, note, rows }
 * Who the builder of a twelfth team can pick for its first season, best first, and after them the race drivers who cannot be had
 * with the reason. A row: { id, name, cc, age, overall, kind: 'free' | 'junior' | 'expiring' | 'contracted', from (where he is today, in
 * words), fromTeam (team id or null), ok, reason, race (can take a race seat), raceNote, reserve (would be the reserve), reserveNote, joins, joinNote, pay, reservePay
 * (a year; what he asks when the player runs the team, what a rival's contract pays otherwise) }.
 * lengths: the seasons a contract may run when the player runs the team ([] otherwise). held: the picks are signed the moment the
 * team is founded and no day passes before that, so nobody else can sign them. Pure: no change, no random draws.
 */
export function entryDrivers(state, ctx = null) {
  const c = entryCtx(state, ctx), o = askOpts(state, c);
  const rows = Object.values(state.drivers || {}).map((d) => entryRow(state, d, c, o)).filter(Boolean);
  const can = (r) => (r.ok ? 0 : r.kind === 'contracted' ? 2 : 1);
  rows.sort((a, b) => can(a) - can(b) || b.overall - a.overall || (a.id < b.id ? -1 : 1));
  const winter = state.phase === 'offseason';
  return { season: c.season, held: true, lengths: c.manage ? ENTRY_LENGTHS.slice() : [], defaults: { ...ENTRY_DEFAULT_YEARS },
    note: `${winter ? `Free agents, juniors with a super licence and drivers whose contract ends with ${state.season}` : 'Free agents and juniors with a super licence'}. ${c.manage ? 'Pay is what each driver asks, an estimate until he signs' : 'The team signs them on its own terms'}. They sign the day the team is founded.`,
    rows };
}
/**
 * entryLineup(state, { season, works, manage }, drivers) -> { ok, reason, picks, lineup, pay }
 * drivers: { race: [idA, idB], reserve: id | null, years: { [id]: 1 | 2 | 3 } } (years count when the player runs the team; a
 * reserve left null is found by the game). picks: the same, checked and priced, for onTeamAdded: { race, reserve, years, pay: { [id]: a year } }.
 * lineup: [{ id, name, cc, role: 'race' | 'reserve', overall, pay, years, end, picked: true }] for the confirm step, also while the pick
 * is incomplete. pay: the yearly total. Pure.
 */
export function entryLineup(state, ctx = null, drivers = null) {
  const c = entryCtx(state, ctx), list = entryDrivers(state, c), by = new Map(list.rows.map((r) => [r.id, r]));
  const out = { ok: false, reason: null, picks: null, lineup: [], pay: 0 };
  const fail = (reason) => { if (!out.reason) out.reason = reason; };
  if (!drivers || typeof drivers !== 'object' || Array.isArray(drivers)) { fail('Pick two race drivers.'); return out; }
  const race = (Array.isArray(drivers.race) ? drivers.race : []).filter((x) => typeof x === 'string' && x), reserve = typeof drivers.reserve === 'string' && drivers.reserve ? drivers.reserve : null;
  const years = drivers.years && typeof drivers.years === 'object' ? drivers.years : {};
  const name = (id) => (by.get(id) ? by.get(id).name : state.drivers && state.drivers[id] ? fullName(state.drivers[id]) : 'That driver');
  const term = (id, seat) => {
    if (!c.manage) { const d = state.drivers[id]; return seat === 'race' ? Math.min(2, standardTerms(state, d, ENTRY_ID, 'race', d.rating.overall, entryAppeal(state)).years) : 1; }
    const y = Math.round(Number(years[id])); return ENTRY_LENGTHS.includes(y) ? y : ENTRY_DEFAULT_YEARS[seat];
  };
  const add = (id, seat) => {
    const r = by.get(id);
    if (!r) { fail(`${name(id)} cannot be picked.`); return; }
    if (!r.ok) { fail(`${r.name} is not available. ${r.reason}.`); return; }
    if (seat === 'race' && !r.race) { fail(`${r.name} would not take the seat. ${r.raceNote}.`); return; }
    if (seat === 'reserve' && !r.reserve) { fail(`${r.name} would not be the reserve. ${r.reserveNote}.`); return; }
    const y = term(id, seat);
    out.lineup.push({ id, name: r.name, cc: r.cc, role: seat, overall: r.overall, pay: seat === 'race' ? r.pay : r.reservePay, years: y, end: c.season + y - 1, picked: true });
  };
  if (race.length > 2 || new Set(race).size !== race.length) fail('Pick two different race drivers.');
  for (const id of [...new Set(race)].slice(0, 2)) add(id, 'race');
  if (race.length < 2) fail(race.length ? 'Pick a second race driver.' : 'Pick two race drivers.');
  if (reserve) { if (race.includes(reserve)) fail('The reserve cannot be one of the race drivers.'); else add(reserve, 'reserve'); }
  out.pay = out.lineup.reduce((s, x) => s + (x.pay || 0), 0);
  if (out.reason) return out;
  out.ok = true;
  out.picks = { race: race.slice(0, 2), reserve, years: Object.fromEntries(out.lineup.map((x) => [x.id, x.years])), pay: Object.fromEntries(out.lineup.map((x) => [x.id, x.pay])) };
  return out;
}
// The picks take their seats. A pick that can no longer be had (the form reached us without the check) is skipped and the game
// fills the seat as it always has. -> [ids seated]
function seatPicks(state, teamId, first, form) {
  const p = form && form.drivers && typeof form.drivers === 'object' && !Array.isArray(form.drivers) ? form.drivers : null; if (!p) return [];
  const t = state.teams[teamId], c = { season: first, works: false, manage: !!form.manage }, done = [];
  const terms = (d, seat) => {
    const pay = p.pay && Number(p.pay[d.id]), y = p.years && Math.round(Number(p.years[d.id]));
    const std = standardTerms(state, d, teamId, seat);
    const salary = pay > 0 && isFinite(pay) ? pay : c.manage ? driverDemand(state, d.id, teamId, seat, { asFree: true }).ask : std.salary;
    const yrs = c.manage ? (ENTRY_LENGTHS.includes(y) ? y : ENTRY_DEFAULT_YEARS[seat]) : ENTRY_LENGTHS.includes(y) ? y : seat === 'race' ? Math.min(2, std.years) : 1;
    return { salary, end: first + yrs - 1 };
  };
  const can = (id) => { const d = D(state, id), st = d && !done.includes(id) ? entryStatus(state, d, c) : null; return st && st.ok && d.sl ? d : null; };
  (Array.isArray(p.race) ? p.race : []).slice(0, 2).forEach((id, i) => {
    const d = can(id); if (!d || t.drivers[i]) return;
    const x = terms(d, 'race');
    seatRace(state, d, teamId, i, makeContract(state, d, { team: teamId, seat: 'race', salary: x.salary, end: x.end, status: 0 }));
    ownNumber(state, d); bumpMorale(d, 8); done.push(d.id);
  });
  const r = p.reserve ? can(p.reserve) : null;
  if (r && !t.reserve) { const x = terms(r, 'reserve'); seatReserve(state, r, teamId, makeContract(state, r, { team: teamId, seat: 'reserve', salary: x.salary, end: x.end, status: 0 })); ownNumber(state, r); done.push(r.id); }
  return done;
}

/**
 * onTeamAdded(state, teamId, { def, season, form }) -> { ok, reason, season, drivers: [id, id], reserve, staff: { tp, td, aero, re: [id, id], sd },
 *   bill, cap, generated: [ids of newcomers made because a pool was empty] }
 * season: the first season the team races in. form.manage true: the player runs the team, so it gets no principal unless he comes
 * as chief executive only (form.post 'ceo') (and the team the
 * player leaves gets one when game.js makes the move: onTeamChange). Safe to call twice: seats and roles that are filled stay as they are.
 */
export function onTeamAdded(state, teamId, { season = null, form = null } = {}) {
  const t = state.teams && state.teams[teamId];
  if (!t || !state.drivers || !state.staff) return { ok: false, reason: 'No such team.' };
  const first = season || firstSeason(state), manage = !!(form && form.manage), generated = [];
  if (!Array.isArray(t.drivers)) t.drivers = [];
  while (t.drivers.length < 2) t.drivers.push(null);
  if (t.reserve === undefined) t.reserve = null;
  if (!Array.isArray(t.academy)) t.academy = [];
  const st = t.staff && typeof t.staff === 'object' ? t.staff : (t.staff = {});
  for (const k of ['tp', 'td', 'aero', 'sd']) if (st[k] === undefined) st[k] = null;
  if (!Array.isArray(st.re)) st.re = [null, null]; while (st.re.length < 2) st.re.push(null);
  if (!Array.isArray(st.rap)) st.rap = [0, 0];

  // Update 16: the drivers picked in the builder sit down first; whatever is still open is filled as before
  const picked = seatPicks(state, teamId, first, form);

  // who is needed
  const slots = [];
  const race = raceCandidates(state, teamId, first);
  for (let i = 0; i < 2; i++) if (!t.drivers[i]) slots.push({ kind: 'race', idx: i, list: race });
  const lists = {};
  const listFor = (role) => lists[role] || (lists[role] = staffCandidates(state, teamId, role, first));
  STAFF_ROLES.forEach((role, k) => { const slot = role === 're' ? k - 2 : 0; if (!(role === 're' ? st.re[slot] : st[role])) slots.push({ kind: role, slot, list: listFor(role) }); });
  // Update 15: a team the player enters as chief executive only (form.post 'ceo') gets a principal like a team the game runs
  if ((!manage || form.post === 'ceo') && !st.tp) slots.push({ kind: 'tp', slot: 0, list: listFor('tp') });
  const cap = entryWageCap(state, teamId);
  const pick = choose(slots, cap - (t.reserve ? 0 : ENTRY_RESERVE_ROOM), wageBill(state, teamId));

  // drivers: the stronger one takes the first car
  const seats = slots.map((s, i) => ({ s, c: pick[i] })).filter((x) => x.s.kind === 'race');
  const chosen = seats.map((x) => x.c).filter(Boolean).sort((a, b) => b.d.rating.overall - a.d.rating.overall || byScore(a, b));
  for (const x of seats) {
    let c = chosen.shift();
    if (!c) { const d = makeJunior(state, { ready: true }); generated.push(d.id); const terms = standardTerms(state, d, teamId, 'race'); c = { d, salary: terms.salary, end: first + Math.min(2, terms.years) - 1 }; }
    seatRace(state, c.d, teamId, x.s.idx, makeContract(state, c.d, { team: teamId, seat: 'race', salary: c.salary, end: c.end, status: 0 }));
    ownNumber(state, c.d);
    bumpMorale(c.d, 8);
  }
  rankStatus(state, teamId);

  // staff
  slots.forEach((s, i) => {
    if (s.kind === 'race') return;
    let c = pick[i];
    if (!c) { const p = makeStaff(state, s.kind, { level: clamp(70 + Math.round((S.prestige(state, teamId) || 0) / 10), 66, 78) }); generated.push(p.id); c = { p, salary: staffSalary(s.kind, p.rating.overall), end: first + 2 }; }
    entryAppoint(state, teamId, s.kind, s.slot, c.p, { salary: c.salary, end: c.end });
  });

  // reserve: an experienced hand who accepts the role and is not clearly quicker than the race drivers
  if (!t.reserve) {
    const slow = Math.min(...t.drivers.map((id) => (D(state, id) ? D(state, id).rating.overall : 99)));
    const pool = freeDrivers(state).filter((d) => d.rating.overall <= slow + 1 && driverInterest(state, d.id, teamId, 'reserve').willing)
      .map((d) => ({ id: d.id, d, salary: roundMoney(reserveSalary(d.rating.overall)), score: d.rating.overall - Math.max(0, age(state, d) - 34) * 1.5 + (driverInterest(state, d.id, teamId, 'reserve').score - 50) * 0.15 })).sort(byScore);
    const room = cap - wageBill(state, teamId);
    const c = pool.find((x) => x.salary <= room) || pool.slice().sort((a, b) => a.salary - b.salary || byScore(a, b))[0];
    if (c) { seatReserve(state, c.d, teamId, makeContract(state, c.d, { team: teamId, seat: 'reserve', salary: c.salary, end: first, status: 0 })); ownNumber(state, c.d); }
  }
  if (manage) entryNote(state, teamId, first, picked);
  return { ok: true, reason: null, season: first, drivers: t.drivers.slice(0, 2), reserve: t.reserve || null,
    staff: { tp: st.tp || null, td: st.td || null, aero: st.aero || null, re: st.re.slice(0, 2), sd: st.sd || null }, bill: wageBill(state, teamId), cap, generated, picked };
}

