// People department: driver state, ratings, development, morale, contracts and seat bookkeeping (fm_people_dept). Pure logic.
//
// Driver = {
//   id, first, last, code, num, cc, born,
//   team        F1 team he belongs to (race, reserve or academy), null when unattached
//   role        'race' | 'reserve' | 'academy' | 'free' | 'retired'
//   rating      { overall, pace, racecraft, consistency, tyre, wet }   true ability, one decimal (driverRating adds morale)
//   potential   ceiling of overall, 0..100
//   morale      0..100
//   contract    null | { team, seat: 'race'|'reserve'|'academy', salary, end, status: 1|2|0, win, podium, release, est }
//   next        null | { team, seat, salary, end, status, win, podium, release, replaces, slot, then }   agreed for next season, applied in onNewSeason
//   stats       { titles, wins, podiums, poles, starts }
//   series, seriesTeam, level, yrs    junior series seat (also for reserves who still race), seat level 'front'|'mid'|'budget', seasons in the series
//   sl, slp     super licence held, super licence points of the last three seasons
//   res         [{ y, s, p }] last junior results
//   fp1, fp1Team, rookie             rookie practice outings this season, rookie at the start of this season
//   sk, skDue   scouting knowledge of the player's team 0..3 and the date a report is due
//   cool, talk  failed talks with the player: the first day he will talk again, and what he remembers (base.js, second chance)
//   prog        { series, level } programme the player has funded for next season
//   gen         true for a generated newcomer (not a real person)
//   retiring    true once he has announced that this season is his last; retired: the last season he was active (role 'retired')
//   final, finalFrom, finalWas, rust    Update 14 (comeback.js): the last and first season of his one or two final seasons with the
//               player, what he was before he agreed (for a cancelled deal), and the sharpness time away has cost him
// }
import { DRIVERS, TEAMS, driverById, teamById, JUNIORS, juniorById, DRIVER_CONTRACTS, DRIVER_WET, RULES_FIN, S, STREAM, clamp, r1, roundMoney, hash01, ageOn, age,
  facilityEffect, teamAppeal, teamLabel, marketSalary, reserveSalary, ambition, helmetFor, seasonLeft, isPlayerTeam, careerBase } from './base.js';
import { MOVES_2027 } from '../../data/season.js';
import { DRIVER_PHOTO } from '../../data/assets.js';

export const LADDER = ['FRECA', 'F3', 'F2'];
const OV_W = { pace: 0.4, racecraft: 0.25, consistency: 0.2, tyre: 0.15 };
const SUBS = ['pace', 'racecraft', 'consistency', 'tyre'];

// Wet-weather reputation where it is well known (estimates). world.js DRIVER_WET overrides; everyone else is derived.
const WET_REP = { verstappen: 98, hamilton: 96, alonso: 95, hulkenberg: 90, russell: 90, norris: 89, leclerc: 88, gasly: 88, sainz: 88, ocon: 87, stroll: 85, albon: 86, antonelli: 90, piastri: 86, hadjar: 84, bearman: 85, lawson: 85, perez: 82, bottas: 82 };
function wetOf(id, rt, given) {
  if (typeof given === 'number') return given;
  if (typeof DRIVER_WET[id] === 'number') return DRIVER_WET[id];
  if (WET_REP[id]) return WET_REP[id];
  return r1(clamp(0.5 * rt.racecraft + 0.3 * rt.consistency + 0.2 * rt.pace + (hash01('wet|' + id) - 0.5) * 5, 30, 99));
}
// Permanent numbers of drivers who carry the champion's 1 in the 2026 data.
const OWN_NUM = { norris: 4, verstappen: 33 };

function potentialFor(id, overall, years) {
  const j = juniorById[id];
  if (j && typeof j.potential === 'number') return Math.max(j.potential, Math.round(overall));
  const room = clamp((27 - years) * 0.9, 0, 7) + (years < 27 ? (hash01('pot|' + id) - 0.4) * 2.5 : 0);
  return Math.round(clamp(overall + Math.max(0, room), overall, 99));
}

// ---------- queries ----------
export const D = (state, id) => (state.drivers ? state.drivers[id] : null) || null;
export const lineup = (state, teamId) => { const t = state.teams[teamId]; return t && t.drivers ? t.drivers.slice(0, 2) : []; };
export const reserveOf = (state, teamId) => { const t = state.teams[teamId]; return (t && t.reserve) || null; };
export const fullName = (d) => (d ? `${d.first} ${d.last}`.trim() : '');
export const teammateOf = (state, d) => { const t = d && d.team && state.teams[d.team]; if (!t || d.role !== 'race') return null; const o = t.drivers.find((x) => x !== d.id); return o ? D(state, o) : null; };
export const inF1 = (d) => d && (d.role === 'race' || d.role === 'reserve');

// Morale only touches the ratings at the extremes, so a settled driver performs exactly to his numbers.
function moraleShift(m) { return m < 45 ? -(45 - m) / 45 * 2 : m > 80 ? (m - 80) / 20 * 0.8 : 0; }
export function driverRating(state, driverId) {
  const d = D(state, driverId);
  if (!d) { const b = driverById[driverId]; return b ? { ...b.rating, wet: wetOf(driverId, b.rating) } : { overall: 60, pace: 60, racecraft: 60, consistency: 60, tyre: 60, wet: 60 }; }
  const k = moraleShift(d.morale == null ? 65 : d.morale), r = d.rating;
  const f = (v, w) => r1(clamp(v + k * w, 1, 100));
  return { overall: f(r.overall, 0.7), pace: f(r.pace, 0.6), racecraft: f(r.racecraft, 0.8), consistency: f(r.consistency, 1), tyre: f(r.tyre, 0.5), wet: f(r.wet == null ? r.racecraft : r.wet, 0.8) };
}

// Display object, and what createCar / createHelmet need: { id, code, num, team, helmet }.
export function driverInfo(state, driverId) {
  const d = D(state, driverId), b = driverById[driverId], j = juniorById[driverId];
  if (!d) {
    if (!b && !j) return null;
    const x = b || j;
    return { id: x.id, first: x.first, last: x.last, name: `${x.first} ${x.last}`, code: x.code, num: x.num == null ? null : x.num, cc: x.cc, born: x.born, team: x.team || null, role: 'free',
      rating: { ...x.rating }, helmet: helmetFor(x), photo: DRIVER_PHOTO[x.id] || null, stats: careerBase(x.id) };
  }
  const c = d.contract;
  return {
    id: d.id, first: d.first, last: d.last, name: fullName(d), code: d.code, num: d.num == null ? null : d.num, cc: d.cc, born: d.born, age: age(state, d),
    nationality: (b && b.nationality) || (j && j.nationality) || null,
    team: d.team || null, role: d.role, status: c ? c.status : null, seat: c ? c.seat : null,
    salary: c ? c.salary : 0, end: c ? c.end : null, win: c ? c.win || 0 : 0, podium: c ? c.podium || 0 : 0, release: c ? c.release || 0 : 0,
    next: d.next ? { ...d.next } : null,
    morale: Math.round(d.morale == null ? 65 : d.morale), potential: d.potential, rating: driverRating(state, driverId),
    helmet: helmetFor(d), photo: DRIVER_PHOTO[d.id] || null, stats: { ...d.stats },
    series: d.series || null, seriesTeam: d.seriesTeam || null, superLicence: !!d.sl, academy: d.role === 'academy' ? d.team : null,
    rookie: !!d.rookie, generated: !!d.gen, results: d.res || [],
  };
}

// Star power 0..100 for sponsors: ability, titles, wins.
export function driverAppeal(state, driverId) {
  const d = D(state, driverId); if (!d) return 0;
  const s = d.stats || {};
  return Math.round(clamp((d.rating.overall - 70) * 2.2 + Math.min(30, (s.titles || 0) * 6) + Math.min(15, (s.wins || 0) * 0.25) + Math.min(8, (s.podiums || 0) * 0.05), 0, 100));
}

export function driverSalaries(state, teamId) {
  const t = state.teams[teamId]; if (!t) return 0;
  let sum = 0;
  for (const id of [...t.drivers, t.reserve, ...(t.academy || [])]) { const d = id && D(state, id); if (d && d.contract && d.contract.team === teamId) sum += d.contract.salary || 0; }
  return sum;
}

// ---------- contracts ----------
export function defaultBonus(salary) { return { win: roundMoney(clamp(salary * 0.03, 50e3, 1e6)), podium: roundMoney(clamp(salary * 0.012, 25e3, 400e3)) }; }
export function releaseFeeFor(salary, yearsBeyond, overall, years) {
  if (yearsBeyond <= 0) return 0;
  const star = overall >= 90 ? 1.35 : overall >= 85 ? 1.15 : 1;
  // a team values a driver at what he would cost on the market, however little an early contract pays him
  return roundMoney(Math.min(120e6, Math.max(salary, marketSalary(overall)) * (0.7 + 0.5 * yearsBeyond) * star * (years <= 24 ? 1.2 : 1)));
}
export function makeContract(state, d, { team, seat, salary, end, status = 0, win, podium, est = false }) {
  const b = defaultBonus(salary);
  const from = seat === 'race' ? state.season : state.season;
  return { team, seat, salary: Math.round(salary), end, status, win: seat === 'race' ? (win == null ? b.win : Math.round(win)) : 0, podium: seat === 'race' ? (podium == null ? b.podium : Math.round(podium)) : 0,
    release: seat === 'race' ? releaseFeeFor(salary, end - from, d.rating.overall, age(state, d)) : 0, ...(est ? { est: true } : {}) };
}
// A driver option: the last year of his deal is his own to take or leave. In the season before it he can agree a move for that year
// without a release fee. Nobody but the player's team gets that answer from him (market.js); with no move agreed the contract runs on.
export const optionOpen = (state, d) => !!(d && d.role === 'race' && !d.next && !d.retiring && d.contract && d.contract.option
  && d.contract.option.by === 'driver' && d.contract.option.season === state.season + 1 && d.contract.end >= d.contract.option.season);
// What it costs to end a contract today: three quarters of what is left of this season plus half of every further season.
export function severanceFor(state, driverId) {
  const d = D(state, driverId); if (!d || !d.contract) return 0;
  const c = d.contract, future = Math.max(0, c.end - state.season);
  if (c.standIn) return 0;
  return Math.round((c.salary * (0.75 * seasonLeft(state) + 0.5 * future)) / 1e4) * 1e4;
}
// The fee another team pays to take him out of his contract for next season.
export function buyoutFor(state, driverId) {
  const d = D(state, driverId); if (!d || !d.contract) return 0;
  const c = d.contract;
  if (c.seat === 'academy') return academyBuyout(state, d);
  if (c.end <= state.season) return 0;
  if (optionOpen(state, d)) return 0;      // his option year: free to leave
  return Math.min(120e6, c.release || releaseFeeFor(c.salary, c.end - state.season, d.rating.overall, age(state, d)));
}
export function academyBuyout(state, d) {
  return roundMoney(clamp(150e3 * Math.exp((d.rating.overall - 58) * 0.11) + Math.max(0, d.potential - 80) * 60e3, 150e3, 6e6));
}

// ---------- numbers and codes ----------
const usedNumbers = (state, except) => { const u = new Set([17]); for (const d of Object.values(state.drivers)) if (d.id !== except && d.num != null && d.role !== 'retired' && (inF1(d) || d.next)) u.add(d.num); return u; };
export function assignNumber(state, d) {
  const used = usedNumbers(state, d.id);
  const j = juniorById[d.id];
  const want = [d.num, j && j.num].filter((n) => n != null && n >= 2 && n <= 99);
  for (const n of want) if (!used.has(n)) { d.num = n; return n; }
  let n = 2 + Math.floor(hash01('num|' + d.id) * 98);
  for (let i = 0; i < 98; i++, n = n >= 99 ? 2 : n + 1) if (!used.has(n)) { d.num = n; return n; }
  d.num = 99; return 99;
}
export function uniqueCode(state, d) {
  const used = new Set(); for (const o of Object.values(state.drivers)) if (o.id !== d.id && o.code && o.role !== 'retired') used.add(o.code);
  const letters = (d.last || d.id).normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase();
  const tries = [d.code, letters.slice(0, 3), letters[0] + letters[1] + letters[letters.length - 1], letters[0] + letters[2] + letters[3], (d.first || 'X')[0].toUpperCase() + letters.slice(0, 2)];
  for (const c of tries) if (c && c.length === 3 && !/undefined/.test(c) && !used.has(c)) return c;
  for (let i = 0; i < 26; i++) { const c = letters.slice(0, 2).padEnd(2, 'X') + String.fromCharCode(65 + i); if (!used.has(c)) return c; }
  return letters.slice(0, 3).padEnd(3, 'X');
}

// ---------- init ----------
// The year a driver in the data stopped racing, if he had retired before the career starts. Daniel Ricciardo's last race was
// Singapore 2024. He keeps his record and his place in the history books but is not on the market.
export const retiredAtStart = (id) => { const j = juniorById[id]; return j && j.series === 'none' && /^Retired\b/.test(j.seriesTeam || '') ? j.retired || 2024 : 0; };
function baseDriver(src, extra) {
  const rt = src.rating || {}; const ov = rt.overall == null ? 60 : rt.overall;
  const rating = { overall: ov, pace: rt.pace == null ? ov : rt.pace, racecraft: rt.racecraft == null ? ov : rt.racecraft, consistency: rt.consistency == null ? ov : rt.consistency, tyre: rt.tyre == null ? ov : rt.tyre };
  rating.wet = wetOf(src.id, rating, src.wet == null ? rt.wet : src.wet);
  return { id: src.id, first: src.first, last: src.last, code: src.code, num: src.num == null ? null : src.num, cc: src.cc, born: src.born,
    team: null, role: 'free', rating, potential: ov, morale: 65, contract: null, next: null,
    stats: { titles: 0, wins: 0, podiums: 0, poles: 0, starts: 0, ...(src.stats || {}) }, ...extra };
}

export function initDrivers(state) {
  state.drivers = {};
  const date = state.date, season = state.season;
  // 1. season.js: race drivers and the stand-ins who raced in 2026
  for (const b of DRIVERS) {
    const d = baseDriver({ ...b, stats: careerBase(b.id) }, { sl: true });
    d.potential = potentialFor(b.id, d.rating.overall, ageOn(b.born, date));
    if (OWN_NUM[b.id]) d.num0 = OWN_NUM[b.id];
    state.drivers[b.id] = d;
  }
  // 2. world.js: juniors, academy members, reserves that season.js does not list, experienced free agents
  for (const j of JUNIORS) {
    let d = state.drivers[j.id];
    if (!d) {
      d = state.drivers[j.id] = baseDriver({ ...j, stats: careerBase(j.id) }, {});
      d.potential = potentialFor(j.id, d.rating.overall, ageOn(j.born, date));
      d.sl = !!j.superLicence;
    }
    if (j.series && j.series !== 'none') { d.series = j.series; d.seriesTeam = j.seriesTeam || null; d.yrs = j.seriesYears || 1; }
    d.slp = j.superLicence ? [0, 20, 20] : [0, 0, 0];
    const stopped = retiredAtStart(j.id);
    if (stopped && d.role === 'free') { retire(state, d); d.retired = stopped; }
  }
  // 3. seats
  for (const t of TEAMS) {
    const team = state.teams[t.id]; if (!team) continue;
    team.drivers = t.drivers.slice(0, 2); team.reserve = null; team.academy = [];
    t.drivers.forEach((id, i) => {
      const d = state.drivers[id], dc = DRIVER_CONTRACTS[id] || {};
      const salary = dc.salary || roundMoney(marketSalary(d.rating.overall, { titles: d.stats.titles }));
      d.team = t.id; d.role = 'race';
      d.contract = makeContract(state, d, { team: t.id, seat: 'race', salary, end: dc.end || season + (i === 0 ? 1 : 0), status: dc.role == null ? 0 : dc.role, est: true });
      if (dc.option && dc.option.season > season && dc.option.season <= d.contract.end) d.contract.option = { ...dc.option };
    });
  }
  // reserves: season.js first (the one with a confirmed 2027 promotion wins a tie), then world.js `reserve`
  const promoted = new Set(MOVES_2027.filter((m) => m.fromRole === 'reserve').map((m) => m.driver));
  const reserves = [
    ...DRIVERS.filter((b) => b.role === 'reserve').sort((a, b) => (promoted.has(b.id) ? 1 : 0) - (promoted.has(a.id) ? 1 : 0)).map((b) => ({ id: b.id, team: b.team })),
    ...JUNIORS.filter((j) => j.reserve).map((j) => ({ id: j.id, team: j.reserve, salary: j.salary, end: j.end })),
  ];
  for (const r of reserves) {
    const team = state.teams[r.team], d = state.drivers[r.id];
    if (!team || !d || d.role !== 'free' || team.reserve) continue;
    const dc = DRIVER_CONTRACTS[r.id] || {};
    d.team = r.team; d.role = 'reserve'; team.reserve = r.id;
    if (d.num == null) assignNumber(state, d);
    d.contract = makeContract(state, d, { team: r.team, seat: 'reserve', salary: dc.salary || r.salary || roundMoney(reserveSalary(d.rating.overall)), end: dc.end || r.end || season, est: true });
  }
  // academies
  for (const j of JUNIORS) {
    const d = state.drivers[j.id], team = j.academy && state.teams[j.academy];
    if (!team || !d || d.role === 'race') continue;
    // A young reserve from the team's own programme stays an academy member; an experienced reserve with the same tie does not.
    if (d.role === 'reserve') { if (d.team === j.academy && age(state, d) <= 25 && (d.stats.starts || 0) <= 2) d.acad = true; continue; }
    d.team = j.academy; d.role = 'academy'; team.academy.push(d.id);
    d.contract = { team: j.academy, seat: 'academy', salary: 0, end: season + 1, status: 0, win: 0, podium: 0, release: 0, est: true };
  }
  for (const d of Object.values(state.drivers)) {
    d.rookie = (d.stats.starts || 0) <= 2;
    d.morale = startMorale(state, d);
    d.code = uniqueCode(state, d);
  }
  return state.drivers;
}

function startMorale(state, d) {
  if (d.role === 'race') return clamp(Math.round(moraleBreakdown(state, d.id).target), 46, 80);
  if (d.role === 'reserve') return 60;
  if (d.role === 'academy') return 68;
  return 55;
}

// ---------- morale ----------
// The mood a driver settles at, with the reasons. Morale moves a step towards the target after every race.
export function moraleBreakdown(state, driverId) {
  const d = D(state, driverId); if (!d) return { target: 60, factors: [] };
  const f = []; const add = (label, value) => { value = Math.round(value); if (value) f.push({ label, value }); };
  const c = d.contract, ov = d.rating.overall;
  if (d.role === 'race' && c) {
    const gap = teamAppeal(state, d.team) - ambition(ov);
    add(gap >= 0 ? 'Believes in the team' : 'Wants a faster car', clamp(gap * 0.22, -12, 10));
    const fair = marketSalary(ov, { titles: d.stats.titles, years: age(state, d) });
    add(c.salary >= fair ? 'Well paid' : 'Paid below his value', clamp((c.salary / fair - 1) * 14, -7, 5));
    const mate = teammateOf(state, d);
    if (c.status === 1) add('Lead driver status', 3);
    if (c.status === 2 && mate && ov > mate.rating.overall + 1.5) add('Number two to a slower team mate', -7);
    if (mate && state.standings && state.standings.drivers && S.roundsDone(state) >= 4) {
      const a = (state.standings.drivers[d.id] || {}).points || 0, b = (state.standings.drivers[mate.id] || {}).points || 0;
      if (a + b >= 10) add(a >= b ? 'Ahead of his team mate' : 'Behind his team mate', clamp((a / (a + b) - 0.5) * 22, -7, 7));
    }
    if (c.end <= state.season && !d.next && !d.retiring && S.seasonProgress(state) > 0.55) add('No contract for next season', -6);   // a driver who is stopping is not waiting for one
    if (d.next && d.next.team === d.team) add('Future settled', 3);
    if (d.next && d.next.team !== d.team) add('Leaving at the end of the season', -4);
    if (d.form) add(d.form > 0 ? 'Strong recent results' : 'Poor recent results', clamp(d.form, -8, 9));
  } else if (d.role === 'reserve') {
    if (ov >= 80 && age(state, d) < 36) add('Wants a race seat', -clamp((ov - 78) * 1.5, 3, 14));
    if (d.fp1) add('Practice outings', Math.min(6, d.fp1 * 2));
    add('Part of the team', teamAppeal(state, d.team) >= 60 ? 4 : 1);
  } else if (d.role === 'academy') {
    add('Backed by an academy', 6);
    if (d.res && d.res[0] && d.res[0].p <= 3) add('Strong junior season', 5);
    if (d.fp1) add('Practice outings', Math.min(8, d.fp1 * 3));
    if (d.sl && ov >= 76 && age(state, d) >= 20) add('Ready for Formula 1', -5);
  } else {
    add('Without a seat', -8);
  }
  const target = clamp(62 + f.reduce((s, x) => s + x.value, 0), 5, 98);
  return { target, factors: f };
}
export function bumpMorale(d, by) { d.morale = clamp(Math.round((d.morale == null ? 65 : d.morale) + by), 1, 100); }

// ---------- development ----------
const growthRate = (a) => (a <= 17 ? 0.30 : a >= 28 ? 0.03 : [0.28, 0.26, 0.24, 0.22, 0.20, 0.17, 0.14, 0.11, 0.08, 0.05][a - 18]);
export function devEffect(state, d) {
  if (!d.team) return 0.92;
  return clamp(facilityEffect(state, d.team, 'driverDev') * (d.role === 'race' || d.role === 'reserve' ? staffDev(state, d.team) : 1), 0.8, 1.3);
}
let staffDevFn = null;                      // set by people.js so this file does not import staff.js
export function setStaffDev(fn) { staffDevFn = fn; }
const staffDev = (state, teamId) => (staffDevFn ? staffDevFn(state, teamId, 'driverDev') : 1);

function applyDelta(d, dOv, mix = {}) {
  if (!dOv) return;
  const r = d.rating; let sum = 0;
  for (const k of SUBS) { const dk = dOv * (mix[k] == null ? 1 : mix[k]); r[k] = r1(clamp(r[k] + dk, 20, 99.5)); sum += dk * OV_W[k]; }
  r.overall = r1(clamp(r.overall + sum, 20, 99.5));
  r.wet = r1(clamp((r.wet == null ? r.racecraft : r.wet) + dOv * 0.8, 20, 99.5));
}
const YOUNG_MIX = { pace: 1.1, racecraft: 1.0, consistency: 1.0, tyre: 0.9 };
// Growth towards potential for `share` of a season with `seat` quality of running (1 = a full Formula 1 race season).
export function grow(state, d, share, seat) {
  const a = age(state, d), room = d.potential - d.rating.overall;
  if (room <= 0 || a >= 31) return 0;
  const gain = room * growthRate(a) * seat * devEffect(state, d) * share;
  applyDelta(d, gain, YOUNG_MIX);
  return gain;
}
// Update 14, the user's call: age takes nothing from Lewis Hamilton until the 2032 season is over, and he does not stop before
// then. AGELESS[id] is the first season whose end may age him and in which he may announce his retirement.
export const AGELESS = { hamilton: 2032 };
export const ageless = (state, d) => !!(d && AGELESS[d.id] && state.season < AGELESS[d.id]);
// Nobody retires while this holds: Hamilton before 2032, and a driver on a final contract (comeback.js) until it has run out.
export const mustStay = (state, d) => ageless(state, d) || (d.final != null && d.final > state.season);
// The numbers a driver in the season data started the career with (null for anyone else).
export function startRating(id) {
  const b = DRIVERS.find((x) => x.id === id); if (!b) return null;
  const d = baseDriver(b, {});
  return { rating: d.rating, potential: potentialFor(id, d.rating.overall, ageOn(b.born, '2026-03-01')) };
}
// Yearly ageing: pace goes first, craft and tyre feel last.
export function decline(state, d) {
  const a = age(state, d); if (a < 33) return 0;
  const j = 0.8 + 0.4 * S.rand(state, STREAM);
  if (ageless(state, d)) return 0;          // the draw above is still made, so every other driver ages as he did before
  const late = Math.max(0, a - 39) * 0.3;
  const dp = -Math.min(3.2, 0.2 * (a - 32) + late) * j, dc = -Math.min(2.2, Math.max(0, 0.15 * (a - 34)) + late * 0.7) * j, dr = -Math.min(1.6, Math.max(0, 0.1 * (a - 35)) + late * 0.5) * j;
  const r = d.rating;
  r.pace = r1(Math.max(40, r.pace + dp)); r.consistency = r1(Math.max(40, r.consistency + dc)); r.racecraft = r1(Math.max(40, r.racecraft + dr)); r.tyre = r1(Math.max(40, r.tyre + dr));
  const dov = dp * OV_W.pace + dc * OV_W.consistency + dr * (OV_W.racecraft + OV_W.tyre);
  r.overall = r1(Math.max(40, r.overall + dov)); r.wet = r1(Math.max(40, (r.wet == null ? r.racecraft : r.wet) + dr));
  if (d.potential > r.overall + 1) d.potential = Math.max(Math.round(r.overall), d.potential - 1); else d.potential = Math.max(Math.round(r.overall), Math.min(d.potential, Math.round(r.overall)));
  return dov;
}

// After each Grand Prix: seat time for the race drivers, results into stats and morale, bonuses.
export function driversRoundEnd(state, rec) {
  const race = rec && rec.sessions && rec.sessions.race; if (!race || !race.classification) return;
  const n = Math.max(1, (state.calendar || []).length || 24);
  const quali = rec.sessions.quali;
  if (quali && quali.classification) { const pole = quali.classification.find((r) => r.pos === 1); const pd = pole && D(state, pole.driverId); if (pd) pd.stats.poles = (pd.stats.poles || 0) + 1; }
  const rows = race.classification;
  for (const row of rows) {
    const d = D(state, row.driverId); if (!d) continue;
    const started = row.status !== 'DNS';
    if (started) d.stats.starts = (d.stats.starts || 0) + 1;
    const fin = row.status === 'FIN' || row.status == null;
    if (fin && row.pos === 1) d.stats.wins = (d.stats.wins || 0) + 1;
    if (fin && row.pos <= 3) d.stats.podiums = (d.stats.podiums || 0) + 1;
    if (started) grow(state, d, 0.75 / n, 1);
    // form: result against what the car should do (grid slot of the car's pace rank), smoothed
    const exp = expectedFinish(state, row.teamId || d.team, rows.length);
    const delta = fin ? clamp((exp - row.pos) * 0.8, -6, 8) : (row.reason === 'crash' || row.reason === 'driver' ? -5 : -1.5);
    d.form = r1(clamp((d.form || 0) * 0.7 + delta * 0.6, -9, 10));
    const c = d.contract;
    if (c && c.team && fin && state.teams[c.team]) {
      const pay = row.pos === 1 ? c.win || 0 : row.pos <= 3 ? c.podium || 0 : 0;
      if (pay) S.charge(state, c.team, pay, { cat: 'drivers', label: `Result bonus, ${d.last}`, capped: false, force: true });
    }
  }
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired') continue;
    if (d.role !== 'race' && d.form) d.form = r1(d.form * 0.8);
    const row = d.role === 'race' ? rows.find((r) => r.driverId === d.id) : null;
    const t = moraleBreakdown(state, d.id).target;
    let m = (d.morale == null ? 65 : d.morale); m += (t - m) * 0.18;
    if (row && (row.status === 'FIN' || row.status == null)) m += row.pos === 1 ? 5 : row.pos <= 3 ? 2.5 : 0;
    d.morale = clamp(Math.round(m * 10) / 10, 1, 100);
  }
}
function expectedFinish(state, teamId, n) {
  const ids = Object.keys(state.teams).sort((a, b) => teamAppeal(state, b) - teamAppeal(state, a));
  const i = Math.max(0, ids.indexOf(teamId));
  return Math.min(n, i * 2 + 1.5);
}

// Winter: the rest of the year's growth for the race drivers, the reserves' quieter year, ageing for everyone.
export function driversWinter(state) {
  for (const d of Object.values(state.drivers)) {
    if (d.role === 'retired') continue;
    if (d.role === 'race') grow(state, d, 0.25, 1);
    else if (d.role === 'reserve' && !d.series) grow(state, d, 1, 0.3 + 0.08 * Math.min(4, d.fp1 || 0));
    else if (d.role === 'free' && !d.series) grow(state, d, 1, 0.1);
    decline(state, d);
    // a small unexplained swing, so careers are not on rails
    if (d.role === 'race' || d.role === 'reserve') { const swing = clamp(S.randGauss(state, STREAM, 0, 0.35), -0.8, 0.8); applyDelta(d, ageless(state, d) ? Math.max(0, swing) : swing); }
    if (d.rating.overall > d.potential) d.potential = Math.round(d.rating.overall);
  }
}

// ---------- seat bookkeeping (the only code that writes team.drivers, team.reserve, team.academy) ----------
export function detach(state, d) {
  const t = d.team && state.teams[d.team];
  if (t) {
    if (d.role === 'academy' || d.role === 'reserve') {
      const kind = d.role === 'academy' || d.acad ? 'academy' : 'reserve';
      const history = d.programmes || (d.programmes = []);
      const previous = history.find((r) => r.team === d.team && r.kind === kind);
      const until = Number(state.date?.slice(0, 4)) || state.season;
      if (previous) previous.until = until;
      else history.push({ team: d.team, kind, until });
    }
    const i = t.drivers.indexOf(d.id); if (i >= 0) t.drivers[i] = null;
    if (t.reserve === d.id) t.reserve = null;
    if (t.academy) t.academy = t.academy.filter((x) => x !== d.id);
  }
  d.team = null; d.role = 'free'; d.contract = null; delete d.acad; delete d.form;
}
export function seatRace(state, d, teamId, idx, contract) {
  const t = state.teams[teamId];
  if (d.team) detach(state, d);
  t.drivers[idx] = d.id; d.team = teamId; d.role = 'race'; d.contract = contract; d.sl = true;
  const table = state.standings?.drivers;
  if (table && Number(state.date?.slice(0, 4)) === state.season) {
    // Before the first start this is the entry list. After one, keep the departed driver's results.
    for (const [id, row] of Object.entries(table)) {
      if (!row.starts && !row.points && !row.poles && D(state, id)?.role !== 'race') delete table[id];
    }
    if (!table[d.id]) table[d.id] = { points: 0, wins: 0, podiums: 0, poles: 0 };
    table[d.id].team = teamId;
  }
  if (d.num == null || usedNumbers(state, d.id).has(d.num)) assignNumber(state, d);
  d.code = uniqueCode(state, d);
}
export function seatReserve(state, d, teamId, contract) {
  const t = state.teams[teamId];
  const wasAcademy = d.role === 'academy' && d.team === teamId;
  if (d.team) detach(state, d);
  t.reserve = d.id; d.team = teamId; d.role = 'reserve'; d.contract = contract; if (wasAcademy) d.acad = true;
  if (d.num == null || usedNumbers(state, d.id).has(d.num)) assignNumber(state, d);
  d.code = uniqueCode(state, d);
}
export function seatAcademy(state, d, teamId, end) {
  const t = state.teams[teamId];
  if (d.team) detach(state, d);
  if (!t.academy) t.academy = [];
  t.academy.push(d.id); d.team = teamId; d.role = 'academy';
  d.contract = { team: teamId, seat: 'academy', salary: 0, end, status: 0, win: 0, podium: 0, release: 0 };
}
// d.retired is the last season he was active.
export function retire(state, d) {
  detach(state, d); d.role = 'retired'; d.next = null; delete d.retiring; delete d.farewell; delete d.idle; delete d.wantsOut;
  // keep only what history and records need
  for (const k of ['morale', 'series', 'seriesTeam', 'level', 'yrs', 'slp', 'res', 'fp1', 'fp1Team', 'rookie', 'sk', 'skDue', 'cool', 'talk', 'prog', 'form', 'sl']) delete d[k];
  d.retired = state.season;
}

// Out of retirement: a free agent again, with the licence he held. His numbers are as he left them.
export function unretire(state, d) {
  if (d.role !== 'retired') return;
  d.role = 'free'; d.team = null; d.contract = null; d.next = null; d.sl = true; d.morale = 62; d.idle = 0; d.rookie = false;
}
// Time away costs a little sharpness, once: a point of everything for each full season out, RUST_MAX at most. d.rust is what has
// been taken already, so asking twice never takes it twice.
export const RUST_MAX = 4;
export const rustFor = (d, first) => (d.role === 'retired' ? Math.max(0, Math.min(RUST_MAX, first - (d.retired || first) - 1) - (d.rust || 0)) : 0);
export function applyRust(d, n) {
  if (!(n > 0)) return 0;
  const r = d.rating;
  for (const k of ['overall', ...SUBS, 'wet']) if (r[k] != null) r[k] = r1(Math.max(40, r[k] - n));
  d.potential = Math.max(Math.round(r.overall), Math.round((d.potential || r.overall) - n));
  d.rust = (d.rust || 0) + n;
  return n;
}
// A final contract agreed for next season is called off (cancelNext): he is where he was before he said yes.
export function finalCancelled(state, d) {
  if (d.final == null) return;
  const was = d.finalWas || {};
  if (d.finalFrom > state.season) {
    delete d.final; delete d.finalFrom; delete d.finalWas;
    if (was.retired != null && d.role === 'free' && !d.team) { retire(state, d); d.retired = was.retired; } else if (d.role === 'race') d.retiring = true;
  } else { d.final = state.season; if (d.role === 'race') d.retiring = true; }
}

// Salary a team offers without haggling (rival teams, stand-ins, promotions). ov: at another rating than today's (comeback.js).
export function standardTerms(state, d, teamId, seat, ov = d.rating.overall, appealOf = null) {
  const a = age(state, d);
  if (seat === 'reserve') return { salary: roundMoney(reserveSalary(ov)), years: 1, status: 0 };
  const appeal = typeof appealOf === 'number' ? appealOf : teamAppeal(state, teamId);   // appealOf: a team that does not exist yet (entry.js)
  const k = clamp(1.12 - appeal / 400, 0.85, 1.12);
  const years = a >= 36 ? 1 : a <= 23 ? 2 + (hash01(d.id + state.season) > 0.5 ? 1 : 0) : 2;
  return { salary: roundMoney(marketSalary(ov, { titles: d.stats.titles, years: a }) * k), years, status: 0 };
}

export { teamLabel, isPlayerTeam };
