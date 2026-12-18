// F1 Manager 26: the spine of the game (fm_core_engineer). State, time, season flow, money, standings, history and saving.
// Pure logic on plain JSON state: runs in the browser and under Node 20. The shell calls this module; departments are called from here
// in a fixed order (car, people, commercial).
import { retryImport } from '../retry-import.js';
import { TEAMS, DRIVERS, CALENDAR, POINTS, teamById, driverById, CUSTOM_TEAM_ID, MAX_TEAMS, registerTeam, unregisterTeam, isRealTeam } from '../data/season.js';
import * as PADDOCK from '../data/paddock.js';
import * as SIM from '../sim.js';
import * as S from './services.js';
import * as BOARD from './board.js';
import car, * as carMod from './car.js';
import people, * as peopleMod from './people.js';
import commercial, * as commercialMod from './commercial.js';

import * as WEEKEND from '../race/weather.js';   // weekendWeather, sessionWeather

// The race model is loaded on its own so that the management game still runs (on the statistical fallback in js/sim.js) if it fails to load.
let MODEL = {};
try { MODEL = await retryImport('../race/model.js', import.meta.url); } catch (e) { if (typeof console !== 'undefined') console.error('[race model] not loaded, sessions use the fallback', e && e.message); }
// The weekend helpers around it (practiceExpect), loaded the same way: without them the quick practice works the hour out itself.
let RACEWK = {};
try { RACEWK = await retryImport('../race/weekend.js', import.meta.url); } catch (e) { RACEWK = {}; }
import * as WORLD from '../data/world.js';       // BACKGROUNDS
import * as LIVERY from '../livery-slots.js';     // DESIGNS, SLOT_IDS, and autoLivery once the livery artist has it

export const VERSION = 1;
export const DEPARTMENTS = [car, people, commercial];
// driveMode: the race weekend screen offers Watch or Drive for every session. On by default; driveOffer marks careers that have been moved to that default.
export const DEFAULT_SETTINGS = { raceLength: 25, difficulty: 50, quality: 'auto', speed: 1, units: 'kmh', autosave: true, driveMode: true, driveOffer: 2 };
export const SESSION_LABEL = { practice: 'Practice', sprintQuali: 'Sprint Qualifying', sprint: 'Sprint', quali: 'Qualifying', race: 'Race' };
const SESSION_DAY = { standard: { practice: -2, quali: -1, race: 0 }, sprint: { practice: -2, sprintQuali: -2, sprint: -1, quali: -1, race: 0 } };
const WEEKEND_START = -2;   // days before race day (Friday of a Sunday race)

// Stature that results alone do not explain (game-design values on the 0..100 prestige scale, not data).
const HERITAGE = { ferrari: 100, mclaren: 92, mercedes: 92, redbull: 88, williams: 80, alpine: 62, audi: 62, astonmartin: 60, cadillac: 45, racingbulls: 40, haas: 35 };
const HERITAGE_NEW = 20;   // a team founded in the career: no history at all

const fn = (mod, name) => (typeof mod[name] === 'function' ? mod[name] : null);
let STRICT = false;
// Under test a department error should stop the run; in the game it is logged and the day carries on.
export function setStrict(on) { STRICT = !!on; }
function hook(state, name, ...args) {
  for (const dep of DEPARTMENTS) {
    if (!dep || typeof dep[name] !== 'function') continue;
    try { dep[name](state, ...args); } catch (e) {
      if (STRICT) throw e;
      if (typeof console !== 'undefined') console.error(`[${dep.id}.${name}]`, e);
    }
  }
}
const touch = (state) => { if (state.meta) state.meta.updated = Date.now(); };

// ---------- department queries with fallbacks (the stubs export nothing) ----------
const basePerf = (state, id) => { const d = S.teamDef(state, id); return (d && d.perf) || { pace: 70, reliability: 85, power: 85, aero: 80, tyreWear: 82 }; };
function carPerf(state, id) { const f = fn(carMod, 'carPerf'); const p = f && f(state, id); return p && Number.isFinite(p.pace) ? p : basePerf(state, id); }
const facEffect = (state, id, key) => { const f = fn(carMod, 'facilityEffect'); const v = f ? f(state, id, key) : 1; return Number.isFinite(v) ? v : 1; };
const staffEffect = (state, id, key) => { const f = fn(peopleMod, 'staffEffect'); const v = f ? f(state, id, key) : 1; return Number.isFinite(v) ? v : 1; };
export function lineup(state, id) {
  const f = fn(peopleMod, 'lineup'); const l = f && f(state, id);
  if (Array.isArray(l) && l.length >= 2) return l.slice(0, 2);
  const t = state.teams[id];
  return (t && Array.isArray(t.drivers) && t.drivers.length >= 2 ? t.drivers : ((S.teamDef(state, id) || {}).drivers || [])).slice(0, 2);
}
export function driverInfo(state, id) {
  const f = fn(peopleMod, 'driverInfo'); const d = f && f(state, id);
  if (d) return d;
  const b = driverById[id] || (state.drivers && state.drivers[id]) || {};
  return { id, first: b.first || '', last: b.last || id, code: b.code || String(id).slice(0, 3).toUpperCase(), num: b.num || 0, cc: b.cc || '', born: b.born || null, team: b.team || null, helmet: b.helmet || null, role: 'race' };
}
function driverRating(state, id) {
  const f = fn(peopleMod, 'driverRating'); const r = f && f(state, id);
  if (r && Number.isFinite(r.overall)) return r;
  return (driverById[id] && driverById[id].rating) || { overall: 70, pace: 70, racecraft: 70, consistency: 70, tyre: 70 };
}
export function teamName(state, id) {
  const f = fn(commercialMod, 'teamName'); const n = f && f(state, id);
  const t = state.teams[id] || {};
  return { name: (n && n.name) || t.name || id, short: (n && n.short) || t.short || t.name || id };
}
export function teamVisual(state, id) {
  const f = fn(commercialMod, 'teamVisual'); const v = f && f(state, id);
  if (v) {
    // a founded team's paint lives in the career: it answers even when its definition is not registered (another career was loaded since)
    if (!isRealTeam(id) && !(v.livery && v.livery.base)) { const d = S.teamDef(state, id); if (d) return { ...d, ...v, livery: { ...(d.livery || {}), ...(v.livery || {}) } }; }
    return v;
  }
  const n = teamName(state, id);
  return { ...(S.teamDef(state, id) || { id }), name: n.name, short: n.short };
}
const sponsorIncome = (state, id) => { const f = fn(commercialMod, 'sponsorIncome'); const v = f ? f(state, id) : 0; return Number.isFinite(v) ? v : 0; };
const salaryBill = (state, id) => { const f = fn(peopleMod, 'salaryBill'); const v = f ? f(state, id) : 0; return Number.isFinite(v) ? v : 0; };
const engineFee = (state, id) => { const f = fn(carMod, 'engineOf'); const e = f ? f(state, id) : null; return e && Number.isFinite(e.fee) ? e.fee : 0; };
const driverName = (state, id) => { const d = driverInfo(state, id); return `${d.first || ''} ${d.last || id}`.trim(); };
const background = (state) => (WORLD.BACKGROUNDS || []).find(b => b.id === state.manager.background) || null;
// A manager background perk (world.js BACKGROUNDS[].effects), or `dflt` when the background does not have it.
const perk = (state, key, dflt = 1) => { const b = background(state); return b && b.effects && Number.isFinite(b.effects[key]) ? b.effects[key] : dflt; };

// ---------- calendar ----------
// The same rounds every year, each moved to the same weekday of the same week one year on.
function shiftDate(date, season) {
  if (S.yearOf(date) === season) return date;
  const target = `${season}${date.slice(4)}`;
  const diff = ((S.weekday(date) - S.weekday(target) + 10) % 7) - 3;   // -3..3 days to the nearest same weekday
  return S.addDays(target, diff);
}
export function buildCalendar(season) {
  return CALENDAR.map(r => ({ round: r.round, id: r.id, name: r.name, official: r.official.replace(/\b2026\b/, String(season)), circuit: r.circuit, cc: r.cc,
    date: shiftDate(r.date, season), laps: r.laps, sprint: !!r.sprint, ...(r.sprintLaps ? { sprintLaps: r.sprintLaps } : {}) }));
}

// ---------- new game ----------
function makeId() { const a = 'abcdefghijkmnpqrstuvwxyz23456789'; let s = 'fm'; for (let i = 0; i < 12; i++) s += a[Math.floor(Math.random() * a.length)]; return s; }

// The player's title in a sentence. He is always chief executive, and team principal as well unless he has appointed one.
const postTitle = (state) => (state.manager && state.manager.post === 'ceo' ? 'CEO' : 'CEO and team principal');

export function newGame({ manager = {}, teamId = 'ferrari', settings = {}, seed, name } = {}) {
  if (!teamById[teamId]) throw new Error(`Unknown team ${teamId}`);
  const now = Date.now();
  const mName = String(manager.name || '').trim().slice(0, 40) || 'Team Principal';
  const state = {
    game: S.GAME_ID, v: VERSION,
    meta: { id: makeId(), created: now, updated: now, name: String(name || '').trim().slice(0, 40) || `${mName}, ${teamById[teamId].short}` },
    // Update 15: the player is always chief executive. post 'ceo': the team's real principal stays in his post; without it the
    // player is the team principal as well and the real one steps aside (people/staff.js reads the field when it seats the staff).
    manager: { name: mName, cc: manager.cc || '', background: manager.background || 'engineer', teamHistory: [{ teamId, from: 2026, date: S.START_DATE }], rep: 50, ...(manager.post === 'ceo' ? { post: 'ceo' } : {}) },
    teamId, season: 2026, date: S.START_DATE, phase: 'preseason', round: 0,
    calendar: buildCalendar(2026), weekend: null,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    rng: null,
    teams: {}, drivers: {}, staff: {}, brands: {}, engines: {},
    inbox: [], results: { 2026: [] },
    standings: { drivers: {}, constructors: {} },
    history: [], records: { drivers: {}, teams: {}, manager: { races: 0, wins: 0, podiums: 0, poles: 0, driverTitles: 0, constructorTitles: 0, seasons: 0 } },
    board: null,
  };
  S.seedRng(state, seed);
  unregisterTeam(CUSTOM_TEAM_ID);   // a new career is the real grid: nothing founded in another career carries over
  for (const t of TEAMS) {
    const prof = S.teamProfile(t.id) || {};
    const pos25 = prof.constructors2025 || 11;
    state.teams[t.id] = {
      id: t.id, name: t.name, short: t.short, origName: t.name, color: t.color, color2: t.color2, isPlayer: t.id === teamId,
      finance: { cash: Math.round(prof.cash0 != null ? prof.cash0 : 40e6), ledger: [], season: { income: {}, costs: {}, capSpend: 0 }, plan: null },
      form: { prestige: Math.round(0.55 * S.posScore(pos25) + 0.45 * (HERITAGE[t.id] || 50)), lastPos: pos25, seasons: 0, recent: [] },
    };
    state.standings.constructors[t.id] = { points: 0, wins: 0, podiums: 0 };
  }
  hook(state, 'init');
  for (const id of S.teamIds(state)) for (const d of lineup(state, id)) state.standings.drivers[d] = { points: 0, wins: 0, podiums: 0, poles: 0, team: id };
  for (const id of S.teamIds(state)) {
    planFinance(state, id, true);
    const t = state.teams[id]; const p = t.finance.plan;
    // The game starts in mid February: two months of running costs and the launch car are already paid for (and are inside the opening cash).
    t.finance.season.capSpend = Math.round(p.overheads * 2 / 12 + p.dev * 0.25);
    openingBooks(state, id);
    t.form.base = { rel: staffEffect(state, id, 'reliability') };
  }
  const extra = perk(state, 'startingCash', 0);
  if (extra > 0) S.income(state, teamId, extra, { cat: 'funding', label: 'Investment you brought with you' });
  state.grants = { ...GRANTS_NOW };
  BOARD.initBoard(state);
  const tn = teamName(state, teamId); const objs = BOARD.objectives(state);
  S.inbox(state, { from: 'Board', cat: 'board', title: `Welcome to ${tn.name}`, decision: true, link: { screen: 'board', params: null },
    body: `You are ${postTitle(state)} from today. Our objectives for 2026: ${objs.slice(0, 2).map(o => o.text.charAt(0).toLowerCase() + o.text.slice(1)).join(', and ')}. Round 1 is the ${state.calendar[0].name} on ${S.fmtDate(state.calendar[0].date)}.` });
  const p = state.teams[teamId].finance.plan;
  S.inbox(state, { from: 'Finance', cat: 'finance', title: 'Budget for 2026', link: { screen: 'finance', params: null },
    body: `Opening cash is ${S.fmtMoney(S.cash(state, teamId))}. Prize money of ${S.fmtMoney(p.prize)} for last season arrives in ten payments from March. The owners add ${S.fmtMoney(p.funding)} a year${p.invest ? `, ${S.fmtMoney(p.invest)} of it as an investment allowance for drivers, staff, facilities and the power unit` : ''}. The cost cap is ${S.fmtMoney(S.costCap(2026))}, of which ${S.fmtMoney(Math.max(0, S.capRoom(state, teamId)))} is still free for car development this season.` });
  { const f = fn(peopleMod, 'optionNotes'); if (f) f(state); }
  teamEntryNotice(state);
  return state;
}

// ---------- money plan ----------
// Yearly figures per team in team.finance.plan: { prize, funding, overheads, ops /* per round */, central, dev /* guidance for the car budget */, budget,
//   incomeBase /* prize and partner income the owner funding was sized against */, fundingBase /* player only: funding before any cut */ }.
// At new game they are sized from paddock.js so that a team's income and spending both come out near its real budget.
const OWNER_CLAWBACK = 0.75;   // share of the player's prize and partner income growth that comes off owner funding
const PLAYER_KEEP = 0.15;      // working capital the owners leave in the player's team, as a share of its budget
const teamScale = (id) => { const b = (S.teamProfile(id) || {}).budget || 300e6; return S.clamp((b - 250e6) / 300e6, 0, 1); };
// entry (a founded team's first plan): { season, prize, sponsors, works } for the season it first races in. works is what the maker of a
// founded works team pays a year: the owners put in half of that less (plan.worksCut) for as long as the maker pays.
function planFinance(state, id, first, entry = null) {
  const t = state.teams[id]; const f = t.finance; const prof = S.teamProfile(id) || {};
  const season = entry ? entry.season : state.season; const infl = S.inflation(season); const cap = S.costCap(season);
  const rounds = state.calendar.length; const prev = f.plan; const player = S.isPlayer(state, id);
  const n = S.teamIds(state).length;   // teams sharing the prize pool in the season it is paid
  const prize = entry ? entry.prize : first ? (prof.prize2025 != null ? prof.prize2025 : S.prizeFor(prof.constructors2025 || 11, 2026, id)) : S.prizeFor(t.form.lastPos || n, season, id, n);
  const sponsors = entry ? entry.sponsors : sponsorIncome(state, id); const salaries = salaryBill(state, id); const engine = engineFee(state, id);
  // a team entered in the off-season already has the plan of its first season: its figures are in that season's money
  const made = !!(prev && prev.entry === season && !entry);
  const worksNow = !!(t.engine && t.engine.works && t.engine.funding > 0);
  let plan;
  if (prev && player && !first) {
    // The player's running costs and owner funding are sticky: they move with inflation, not with what the team earns.
    const k = made ? 1 : 1 + S.INFLATION;
    // the owners' cut for a founded works team (worksCut) ends with the maker's money: they pay their full share again
    const cut = prev.worksCut ? Math.round(prev.worksCut * k) : 0; const back = cut && !worksNow ? cut : 0;
    const fundingBase = Math.round((prev.fundingBase != null ? prev.fundingBase : prev.funding) * k) + back;
    // incomeBase: what prize money and partners brought in when the owners agreed their contribution, moved with inflation
    const incomeBase = Math.round((prev.incomeBase != null ? prev.incomeBase : (prev.prize || 0) + sponsors) * k);
    plan = { ...prev, prize, overheads: Math.round(prev.overheads * k), ops: Math.round(prev.ops * k), central: Math.round(prev.central * k), funding: fundingBase, fundingBase, incomeBase, budget: Math.round(prev.budget * k),
      ...(prev.invest ? { invest: Math.round(prev.invest * k) } : {}) };
    delete plan.entry;
    if (cut && !back) plan.worksCut = cut; else delete plan.worksCut;
    const room = cap - plan.overheads - plan.ops * rounds;
    plan.dev = Math.round(S.clamp(prev.dev * k, 0.5 * room, room));
    // Owners pay in to cover what the team cannot earn. As prize money and partner income grow beyond that base they step back:
    // most of the growth comes off their contribution, so success pays for itself and cash stays tight.
    const growth = prize + sponsors - incomeBase;
    if (growth > 0) plan.funding = Math.max(0, plan.funding - growth * OWNER_CLAWBACK);
    // Nor do they keep paying into a team that is sitting on a pile of cash: half of anything above its working capital comes off this year's funding.
    const spare = f.cash - plan.budget * PLAYER_KEEP;
    if (spare > 0 && plan.funding > 0) plan.funding = Math.max(0, plan.funding - spare * 0.5);
    plan.funding = Math.round(plan.funding / 1e5) * 1e5;
  } else {
    const base = (prof.budget || 300e6) * infl;
    // Rival budgets follow their income over time; the real figure anchors them.
    // (a founded works team: the maker's money stands in for the part the owners hold back, so the budget is the one of a customer team)
    const kPrev = made ? 1 : 1 + S.INFLATION; const held = prev && prev.worksCut ? prev.worksCut * kPrev : 0;
    let less = entry ? (entry.works > 0 ? Math.round(entry.works / 2 / 1e5) * 1e5 : 0) : worksNow ? Math.round(held) : 0;
    const budget = prev ? 0.6 * base + 0.4 * (prize + sponsors + prev.funding * kPrev + held) : base;
    // Every team now runs close to the cap; the smallest ones sit a little under it.
    const capped = S.clamp(budget * 0.68, (first ? 0.76 : 0.84) * cap, 0.985 * cap);
    const ops = Math.round((0.9e6 + 0.4e6 * teamScale(id)) * infl / 1e4) * 1e4;
    const dev = Math.round(capped * 0.36 / 1e5) * 1e5;
    const overheads = Math.round((capped - ops * rounds - dev) / 1e5) * 1e5;
    let central = Math.round(Math.max(12e6 * infl, budget - capped - salaries - engine - budget * 0.03) / 1e5) * 1e5;
    const costs = capped + salaries + engine + central + budget * 0.03;
    let funding;
    if (first) {
      // Never start a team with a built-in loss: the owners cover the planned budget.
      funding = Math.max(prof.ownerFunding || 0, costs - prize - sponsors);
      less = Math.min(less, Math.max(0, funding)); funding -= less;
    } else {
      const target = (prof.cash0 != null ? prof.cash0 : 40e6) * infl;
      funding = Math.max(0, costs - prize - sponsors + (target - f.cash) * 0.4 - less);
    }
    // An investment allowance (paddock.js invest) is owner money that is not tied to running costs. The funding above was sized with it
    // inside the central costs; for the player it comes out of them again, so it is theirs to spend. A rival's stays where it is.
    let invest = 0;
    if (player && first && prof.invest) { invest = Math.min(Math.round(prof.invest * infl), Math.max(0, central - Math.round(12e6 * infl))); central -= invest; }
    plan = { prize: Math.round(prize), funding: Math.round(funding / 1e5) * 1e5, overheads, ops, central, dev, budget: Math.round(budget), incomeBase: Math.round(prize + sponsors), ...(invest ? { invest } : {}), ...(less ? { worksCut: less } : {}) };
  }
  if (player && first) {   // a financier wastes less: lower running costs for as long as this plan lives (it is carried forward with inflation)
    const k = perk(state, 'runningCosts');
    if (k !== 1) { plan.overheads = Math.round(plan.overheads * k / 1e5) * 1e5; plan.central = Math.round(plan.central * k / 1e5) * 1e5; plan.ops = Math.round(plan.ops * k / 1e4) * 1e4; }
  }
  f.plan = plan;
  return plan;
}

// ---------- one-time top-ups for careers started under older figures ----------
// state.grants records which of them a career already has (a new career starts with all of them, so nothing is paid twice).
//   financier20: the financier background brings $20M instead of $5M.
//   amBudget:    Aston Martin's owners fund the team at the level of the biggest budgets ($590M), with an investment allowance.
//   cap75:       one career, by request of its owner: $75M on top of the 2026 cost cap, that season only (CONTRACT.md, update 6).
//   dev35:       car projects cost 35% less for every team (services.js devCostK). Nothing is paid; the flag only sends the note once.
const GRANTS_NOW = { financier20: true, amBudget: true, cap75: true, dev35: true };
const CAP75 = { career: 'fm3b3ymuv2v2ii', season: 2026, amount: 75e6 };
const FINANCIER_TOPUP = 15e6;
// Owner funding payments made so far this season (the 1st of each month; the first career season starts in mid February).
const fundingPaymentsMade = (state) => {
  if (S.yearOf(state.date) !== state.season) return 0;
  const first = state.season === 2026 && !(state.history || []).length ? 3 : 1;
  return Math.max(0, S.monthOf(state.date) - first + 1);
};
function applyGrants(state) {
  const g = state.grants || (state.grants = {});
  const id = state.teamId; const t = state.teams[id]; const f = t && t.finance;
  if (!f || !f.plan) return;
  if (!g.financier20) {
    g.financier20 = true;
    if (state.manager.background === 'financier') {
      S.income(state, id, FINANCIER_TOPUP, { cat: 'funding', label: 'Investment you brought with you (raised to $20M)' });
      S.inbox(state, { from: 'Finance', cat: 'finance', title: 'Your investment is now $20M', link: { screen: 'finance', params: null },
        body: `A financier now brings ${S.fmtMoney(20e6)} into the team instead of ${S.fmtMoney(5e6)}. The other ${S.fmtMoney(FINANCIER_TOPUP)} has been paid into the team's account today.` });
    }
  }
  if (!g.cap75) {
    g.cap75 = true;
    if (state.meta && state.meta.id === CAP75.career && state.season === CAP75.season) {
      state.capBonus = { season: CAP75.season, teamId: id, amount: CAP75.amount };
      S.inbox(state, { from: 'Finance', cat: 'finance', title: `Cost cap raised by ${S.fmtMoney(CAP75.amount)} for ${CAP75.season}`, link: { screen: 'finance', params: null },
        body: `Your cost cap for ${CAP75.season} is now ${S.fmtMoney(S.capLimit(state, id))}: the published ${S.fmtMoney(S.costCap(CAP75.season))} plus a one-off allowance of ${S.fmtMoney(CAP75.amount)}. You have ${S.fmtMoney(Math.max(0, S.capRoom(state, id)))} of room after this season's committed costs. The allowance ends with the ${CAP75.season} season. From ${CAP75.season + 1} the normal cap applies again and car projects cost ${Math.round(S.DEV_DISCOUNT * 100)} percent less for every team.` });
    }
  }
  if (!g.dev35) {
    g.dev35 = true;
    if (!S.capBonus(state, id)) S.inbox(state, { from: 'Technical office', cat: 'car', title: `Car projects now cost ${Math.round(S.DEV_DISCOUNT * 100)} percent less`, link: { screen: 'development', params: null },
      body: `Upgrades, reliability work and research for next year's car now cost ${Math.round(S.DEV_DISCOUNT * 100)} percent less, in design and in manufacturing. The same budget and the same cost cap room buy about half as many projects again. The new prices apply to every team, so your rivals develop faster as well. Projects already under way keep the price you paid.` });
  }
  if (!g.amBudget) {
    g.amBudget = true;
    const prof = S.teamProfile(id) || {}; const hist = state.manager.teamHistory || [];
    // only a career that has run Aston Martin from the first day still carries the old plan
    if (id === 'astonmartin' && prof.invest && !f.plan.invest && hist.length === 1 && hist[0].teamId === id) {
      const p = f.plan; const k = S.inflation(state.season); const r = (x) => Math.round(x);
      const extra = r(prof.invest * k);
      p.budget = r(p.budget + extra); p.funding = r(p.funding + extra); p.invest = extra;
      if (p.fundingBase != null) p.fundingBase = r(p.fundingBase + extra);
      // what a career started today would already have: the higher opening cash and the payments since
      const back = r(extra / 12 * fundingPaymentsMade(state)); const open = 10e6;
      S.income(state, id, open + back, { cat: 'funding', label: 'Owner funding raised: opening cash and payments since the start of the season' });
      const pre = f.season && f.season.pre;
      if (pre && pre.income) { const add = r(extra * 2 / 12); pre.income.funding = (pre.income.funding || 0) + add; f.season.income.funding = (f.season.income.funding || 0) + add; }
      S.inbox(state, { from: 'Board', cat: 'finance', title: `The owners raise the budget to ${S.fmtMoney(p.budget)}`, link: { screen: 'finance', params: null },
        body: `Aston Martin is now funded at the level of the biggest teams on the grid. Owner funding rises by ${S.fmtMoney(extra)} a year to ${S.fmtMoney(p.funding)}. ${S.fmtMoney(open + back)} has been paid in today to bring the account to where it would stand. The cost cap of ${S.fmtMoney(S.costCap(state.season))} still limits car development, so the extra money is for drivers, staff, facilities and the power unit. The owners take back cash that sits unused at the end of a season.` });
    }
  }
}
// A team principal who takes over a team with an investment allowance gets it from then on (a rival's plan has it inside the central costs).
function takeInvestment(state, id) {
  const prof = S.teamProfile(id) || {}; const f = state.teams[id] && state.teams[id].finance; const p = f && f.plan;
  if (!p || !prof.invest || p.invest) return;
  const k = S.inflation(state.season);
  const invest = Math.min(Math.round(prof.invest * k), Math.max(0, p.central - Math.round(12e6 * k)));
  if (invest > 0) { p.central -= invest; p.invest = invest; }
}

function monthly(state) {
  const m = S.monthOf(state.date);
  for (const id of S.teamIds(state)) {
    const t = state.teams[id]; const p = t.finance.plan; if (!p) continue;
    if (p.prize && m >= 3) S.income(state, id, p.prize / 10, { cat: 'prize', label: `Prize money, payment ${m - 2} of 10` });
    if (p.funding) S.income(state, id, p.funding / 12, { cat: 'funding', label: 'Owner funding' });
    S.charge(state, id, p.overheads / 12, { cat: 'overheads', label: 'Workforce and factory', capped: true, force: true });
    S.charge(state, id, p.central / 12, { cat: 'central', label: 'Travel, marketing and central costs', capped: false, force: true });
    if (!S.isPlayer(state, id) && t.finance.cash < -25e6) S.income(state, id, 10e6 - t.finance.cash, { cat: 'funding', label: 'Owner cash injection' });
  }
  // The player's owners cover a deep overdraft, and the board remembers it.
  const c = S.cash(state, state.teamId);
  if (c < -30e6 && state.board && state.board.status !== 'dismissed') {
    S.income(state, state.teamId, -c, { cat: 'funding', label: 'Emergency owner funding' });
    S.inbox(state, { from: 'Board', cat: 'finance', title: 'The owners have covered a shortfall', decision: true, link: { screen: 'finance', params: null },
      body: `The team was ${S.fmtMoney(-c)} overdrawn. The owners have paid it off. They expect the budget to balance from here.` });
    BOARD.adjustConfidence(state, -10, `The owners had to cover a ${S.fmtMoney(-c)} shortfall.`, { hard: true });
  }
  BOARD.onMonth(state);
}

// January and February of the first season happened before the career began. Their income and costs go into the season totals (not the
// cash, which already reflects them) so that the year adds up on the finance screen: received + still to come = the yearly figure, and
// the costs so far include what the cost cap has already counted. finance.season.pre keeps the amounts so the screen can name them.
function openingBooks(state, id) {
  const f = state.teams[id].finance; const p = f.plan; if (!p || f.season.pre) return;
  const k = 2 / 12; const r = (x) => Math.round(x || 0);
  const pre = {
    income: { sponsors: r(sponsorIncome(state, id) * k), funding: r(p.funding * k) },
    costs: { overheads: r(p.overheads * k), development: r(p.dev * 0.25), central: r(p.central * k), engine: r(engineFee(state, id) * k) },
  };
  // salaries under the two headings the people department pays them under
  const t = state.teams[id]; const bill = salaryBill(state, id); let drv = 0;
  for (const d of [...(t.drivers || []), t.reserve, ...(t.academy || [])]) { const c = d && state.drivers && state.drivers[d] && state.drivers[d].contract; if (c && c.team === id) drv += c.salary || 0; }
  drv = S.clamp(drv, 0, bill);
  pre.costs.drivers = r(drv * k); pre.costs.staff = r((bill - drv) * k);
  for (const side of ['income', 'costs']) for (const [cat, v] of Object.entries(pre[side])) { if (v > 0) f.season[side][cat] = (f.season[side][cat] || 0) + v; else delete pre[side][cat]; }
  f.season.pre = pre;
}

// What the rest of the season looks like for a team's money. For the finance screen.
export function financeForecast(state, teamId = state.teamId) {
  const f = state.teams[teamId].finance; const p = f.plan || {};
  const m = S.monthOf(state.date); const inSeason = S.yearOf(state.date) === state.season;
  const monthsLeft = inSeason ? 12 - m : 0;
  const prizeLeft = inSeason ? Math.min(10, 12 - Math.max(2, m)) : 0;
  const racesLeft = S.isOffseason(state) ? 0 : Math.max(0, state.calendar.length - state.round - (state.weekend ? 1 : 0));
  const incomeLeft = { prize: Math.round((p.prize || 0) / 10 * prizeLeft), funding: Math.round((p.funding || 0) / 12 * monthsLeft), sponsors: Math.round(sponsorIncome(state, teamId) / 12 * monthsLeft) };
  const costsLeft = { overheads: Math.round((p.overheads || 0) / 12 * monthsLeft), central: Math.round((p.central || 0) / 12 * monthsLeft), operations: Math.round((p.ops || 0) * racesLeft),
    salaries: Math.round(salaryBill(state, teamId) / 12 * monthsLeft), engine: Math.round(engineFee(state, teamId) / 12 * monthsLeft) };
  // The car budget still unspent this year: what is left of the plan, as far as the cost cap allows. Without it the forecast
  // runs well above where a team that develops its car really ends the year.
  if (inSeason && !S.isOffseason(state)) {
    const spent = (f.season.costs.development || 0) + (f.season.costs.manufacturing || 0);
    const dev = Math.min((p.dev || 0) - spent, S.capRoom(state, teamId));
    if (dev > 0) costsLeft.development = Math.round(dev);
  }
  const inc = Object.values(incomeLeft).reduce((a, b) => a + b, 0); const out = Object.values(costsLeft).reduce((a, b) => a + b, 0);
  const cap = S.capLimit(state, teamId);
  return { cash: f.cash, incomeLeft, costsLeft, cashEnd: Math.round(f.cash + inc - out), cap, capBonus: S.capBonus(state, teamId), devCostK: S.devCostK(state, teamId), capSpend: S.capSpend(state, teamId), capCommitted: S.capCommitted(state, teamId), capRoom: S.capRoom(state, teamId),
    plan: { ...p }, income: { ...f.season.income }, costs: { ...f.season.costs }, incomeTotal: S.seasonIncome(state, teamId), costsTotal: S.seasonCosts(state, teamId), last: f.last || null,
    // { income, costs } booked for January and February before the career began (first season only), or null
    pre: f.season.pre || null };
}

// ---------- time ----------
function tick(state) {
  state.date = S.addDays(state.date, 1);
  if (S.dayOf(state.date) === 1) monthly(state);
  hook(state, 'onDay');
}
const weekendStartDate = (entry) => S.addDays(entry.date, WEEKEND_START);
const dismissalMessage = (state) => (state.inbox || []).slice().reverse().find(m => m.cat === 'board' && m.link && m.link.screen === 'board' && /dismissed/.test(m.title)) || null;

// What stops the clock right now, or null.
export function stopReason(state) {
  if (state.board && state.board.status === 'dismissed') return { stop: 'decision', message: dismissalMessage(state), dismissed: true };
  if (state.weekend) return { stop: 'weekend' };
  const msg = S.pendingDecision(state);
  if (msg) return { stop: 'decision', message: msg };
  if (state.phase === 'offseason') return state.date >= `${state.season}-12-31` ? { stop: 'newSeason' } : null;
  if (state.round >= state.calendar.length) return { stop: 'seasonEnd' };
  if (state.date >= weekendStartDate(state.calendar[state.round])) return { stop: 'weekend' };
  return null;
}
// Runs the days until something needs the player. { maxDays } limits the run (a "next day" button passes 1): stop is then null.
// On 'weekend' the weekend object is already open (startWeekend was called).
export function advance(state, { maxDays = 400 } = {}) {
  let days = 0;
  for (;;) {
    const r = stopReason(state);
    if (r) {
      if (r.stop === 'weekend' && !state.weekend) startWeekend(state);
      touch(state);
      return { days, ...r };
    }
    if (days >= maxDays) { touch(state); return { days, stop: null }; }
    tick(state); days++;
  }
}

// ---------- performance and entries ----------
export function teamPerf(state, teamId) {
  const c = carPerf(state, teamId); const t = state.teams[teamId];
  const base = (t.form && t.form.base) || { rel: 1 };
  const rel = staffEffect(state, teamId, 'reliability');
  const pitK = facEffect(state, teamId, 'pitStop') * staffEffect(state, teamId, 'pitStop');
  let strategy = 0.6 + (staffEffect(state, teamId, 'strategy') - 1) * 2.5;
  let pitBg = 1;
  // The people department folds the manager's background into staffEffect. Until it exports one, apply the perk here.
  if (S.isPlayer(state, teamId) && !fn(peopleMod, 'staffEffect')) { strategy += (perk(state, 'strategy') - 1) * 2.5; pitBg = perk(state, 'pitStop'); }
  return {
    pace: c.pace, power: c.power, aero: c.aero, tyreWear: c.tyreWear,
    reliability: S.clamp(c.reliability + (rel - base.rel) * 25, 30, 100),
    pit: S.clamp(0.6 + (pitK * pitBg - 1) * 2.5, 0.15, 1), strategy: S.clamp(strategy, 0.15, 1),
  };
}
// The grid in sim.buildEntries shape, from the state: car, staff, drivers, names and colours as they are today.
// { form: seed } applies the weekend's form so that every session of a weekend agrees. { swap } is practiceSwapFor(state), practice only.
export function entries(state, { form = null, swap = null } = {}) {
  const seats = []; const ovT = {}; const ovD = {}; const extra = {};
  const diff = ((state.settings && state.settings.difficulty != null ? state.settings.difficulty : 50) - 50) * 0.04;   // rival pace points, 50 = neutral
  for (const id of S.teamIds(state)) {
    const p = teamPerf(state, id); const t = state.teams[id];
    ovT[id] = { pace: p.pace + (S.isPlayer(state, id) ? 0 : diff), reliability: p.reliability, power: p.power, aero: p.aero, tyreWear: p.tyreWear };
    extra[id] = { pit: p.pit, strategy: p.strategy, color: t.color, teamName: teamName(state, id).short };
    for (const seat of lineup(state, id)) {
      // first practice: a booked rookie takes the car of the race driver he replaces (same car and team, his own name, number and ratings)
      const d = swap && swap.teamId === id && swap.replaces === seat ? swap.rookie : seat;
      const info = driverInfo(state, d); const r = driverRating(state, d);
      seats.push({ driverId: d, teamId: id });
      ovD[d] = { id: d, first: info.first, last: info.last, code: info.code, num: info.num, team: id, rating: { overall: r.overall, pace: r.pace, racecraft: r.racecraft, consistency: r.consistency, tyre: r.tyre } };
    }
  }
  let list = SIM.buildEntries({ grid: seats, overrides: { teams: ovT, drivers: ovD } }).map(e => ({ ...e, ...extra[e.teamId] }));
  if (form != null) list = SIM.applyForm(list, form);
  return list;
}

// ---------- standings ----------
export function standings(state) {
  const lead = (rows) => (rows.length ? rows[0].points || 0 : 0);
  const d = S.driversOrder(state); const c = S.constructorsOrder(state);
  const dl = lead(d), cl = lead(c);
  return {
    drivers: d.map((r, i) => {
      const info = driverInfo(state, r.id); const tid = r.team || info.team; const t = state.teams[tid] || {};
      return { pos: i + 1, id: r.id, name: `${info.first || ''} ${info.last || r.id}`.trim(), code: info.code, cc: info.cc, num: info.num, teamId: tid, teamName: tid ? teamName(state, tid).short : '', color: t.color || '#888888',
        points: r.points || 0, wins: r.wins || 0, podiums: r.podiums || 0, poles: r.poles || 0, gap: dl - (r.points || 0), isPlayer: tid === state.teamId };
    }),
    constructors: c.map((r, i) => {
      const t = state.teams[r.id]; const n = teamName(state, r.id);
      return { pos: i + 1, id: r.id, name: n.name, short: n.short, color: t.color, points: r.points || 0, wins: r.wins || 0, podiums: r.podiums || 0, gap: cl - (r.points || 0), isPlayer: r.id === state.teamId };
    }),
  };
}

// ---------- weekend ----------
const sessionIds = (entry) => (entry.sprint ? ['practice', 'sprintQuali', 'sprint', 'quali', 'race'] : ['practice', 'quali', 'race']);
const entryOfWeekend = (state) => state.calendar.find(r => r.round === state.weekend.round);
const sessionDate = (entry, id) => S.addDays(entry.date, SESSION_DAY[entry.sprint ? 'sprint' : 'standard'][id]);

// Opens the next round's weekend (idempotent). If the calendar has not reached its Friday yet, the days in between are run first.
export function startWeekend(state) {
  if (state.weekend) return state.weekend;
  if (state.phase === 'offseason') return null;
  const entry = state.calendar[state.round]; if (!entry) return null;
  const start = weekendStartDate(entry);
  while (state.date < start) tick(state);
  state.phase = 'season';
  const seed = S.seedFor(state, 'weekend', state.season, entry.round);
  const ids = sessionIds(entry);
  state.weekend = { round: entry.round, sessions: ids.map((id, i) => ({ id, type: id, label: SESSION_LABEL[id], status: i === 0 ? 'ready' : 'locked', result: null })), prep: {}, seed };
  const ww = fn(WEEKEND, 'weekendWeather');
  if (ww) { try { state.weekend.weather = ww({ circuitId: entry.circuit, date: entry.date, seed, sessions: ids.map(id => ({ id, type: id })),
    // the season's rain is drawn over the whole calendar, so that every year has some rain-hit races (js/race/weather.js seasonRain)
    season: { seed: S.seedFor(state, 'weather', state.season), round: entry.round, rounds: state.calendar } }); } catch (e) { if (STRICT) throw e; } }
  for (const id of S.teamIds(state)) { const p = state.teams[id].finance.plan; if (p) S.charge(state, id, p.ops * (entry.sprint ? 1.08 : 1), { cat: 'operations', label: `Race operations: ${entry.name}`, capped: true, force: true }); }
  touch(state);
  return state.weekend;
}
// The rookie booked into the player's car for this weekend's practice, or null: { rookie, replaces, round, teamId } (people.practiceSwap).
function practiceSwapFor(state) {
  const f = fn(peopleMod, 'practiceSwap'); const w = state.weekend;
  if (!f || !w) return null;
  const ps = w.sessions.find(s => s.type === 'practice'); if (!ps || ps.status === 'done') return null;
  let sw = null;
  try { sw = f(state, state.teamId, w.round); } catch (e) { if (STRICT) throw e; return null; }
  if (!sw || !sw.rookie || !sw.replaces) return null;
  if (!lineup(state, state.teamId).includes(sw.replaces)) return null;
  if (S.teamIds(state).some(id => lineup(state, id).includes(sw.rookie))) return null;
  return { rookie: sw.rookie, replaces: sw.replaces, round: w.round, teamId: state.teamId };
}
const rookieLine = (state) => { const f = fn(peopleMod, 'rookieNote'); try { return (f && f(state)) || null; } catch (e) { if (STRICT) throw e; return null; } };
// The weekend with everything a screen needs: round entry, session dates, which one is next, whether it can be closed.
export function weekend(state) {
  const w = state.weekend; if (!w) return null;
  const entry = entryOfWeekend(state);
  const sessions = w.sessions.map(s => ({ ...s, label: SESSION_LABEL[s.id], date: sessionDate(entry, s.id) }));
  const next = sessions.find(s => s.status === 'ready') || null;
  // rookie: { rookie, replaces, round, teamId, note } when a rookie drives (or drove) the player's car in practice this weekend, else null
  const live = w.rookie ? null : practiceSwapFor(state);
  const rookie = w.rookie || (live ? { ...live, note: rookieLine(state) } : null);
  return { ...w, entry, sessions, next: next ? next.id : null, allDone: sessions.every(s => s.status === 'done'), playerDrivers: lineup(state, state.teamId), rookie, rookieNote: rookie ? rookie.note || null : null };
}

function lapsFor(state, entry, type) {
  const pct = S.clamp((state.settings.raceLength || 100) / 100, 0.05, 1);
  if (type === 'sprint') return Math.max(3, Math.round((entry.sprintLaps || Math.round(entry.laps / 3)) * pct));
  if (type === 'race') return Math.max(5, Math.round(entry.laps * pct));
  return 0;
}
const gridFrom = (res) => (res ? res.classification.slice().sort((a, b) => (a.grid || a.pos) - (b.grid || b.pos)).map(r => r.driverId) : undefined);

// A strategy belongs to this weekend, session and seat, not the screen that edited it.
// Keep the original plans shape so careers with grid edits made before this update still work.
export function setSessionStrategy(state, sessionId, driverId, { stints, pace, auto } = {}) {
  const w = state.weekend, s = w && w.sessions.find(x => x.id === sessionId);
  if (!s || s.status === 'done' || !['sprint', 'race'].includes(s.type) || !lineup(state, state.teamId).includes(driverId)) return false;
  const plan = stints && SIM.raceStints(stints, lapsFor(state, entryOfWeekend(state), s.type));
  if ((stints !== undefined && !plan) || (pace !== undefined && !['attack', 'push', 'balanced', 'conserve'].includes(pace)) ||
      (auto !== undefined && typeof auto !== 'boolean')) return false;
  if (plan) ((w.plans ??= {})[sessionId] ??= {})[driverId] = plan;
  if (pace || auto !== undefined) {
    const controls = ((w.raceControls ??= {})[sessionId] ??= {})[driverId] ??= {};
    if (pace) controls.pace = pace;
    if (auto !== undefined) controls.auto = auto;
  }
  touch(state);
  return true;
}

// ---------- practice follows the people on each car (Update 16d) ----------
const PREP_KEYS = ['setup', 'knowledge', 'tyreData'];
const PREP_START = 0.34;   // where a bar opens for a car without practice terms (PREP0 in js/race/timed.js)
// One car's terms as the sessions read them, or null when they cannot be used: { start, yield, why, whyBy }. The numbers are the
// people department's, kept inside sane bounds and nothing else: start is where each bar opens (0..1), yield is the whole
// multiplier on what a lap of a programme adds to that bar (1 = grid average).
function practiceTerm(v) {
  if (!v || typeof v !== 'object') return null;
  const nums = (o, lo, hi) => { if (!o || typeof o !== 'object') return null; const out = {}; for (const k of PREP_KEYS) { if (!Number.isFinite(o[k])) return null; out[k] = r3(S.clamp(o[k], lo, hi)); } return out; };
  const start = nums(v.start, 0.05, 0.8), yld = nums(v.yield, 0.5, 1.5);
  if (!start || !yld) return null;
  const lines = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()).slice(0, 4) : []);
  const whyBy = {}; for (const k of PREP_KEYS) whyBy[k] = lines(v.whyBy && v.whyBy[k]);
  const why = lines(v.why);
  return { start, yield: yld, why: why.length ? why : whyBy.setup.slice(), whyBy };
}
// The terms of every car in a practice session: { [driverId]: { start, yield, why, whyBy } } (people.practiceStaff), or null when
// the people department has none. A rookie in the player's car is asked for with the seat he takes, so that car's race engineer counts.
function practiceFxFor(state, list, swap) {
  const f = fn(peopleMod, 'practiceStaff'); if (!f) return null;
  const out = {}; let any = false;
  for (const e of list) {
    let v = null;
    try { v = swap && e.driverId === swap.rookie ? f(state, e.driverId, { seat: swap.replaces }) : f(state, e.driverId); } catch (err) { if (STRICT) throw err; v = null; }
    const t = practiceTerm(v);
    if (!t && v != null && STRICT) throw new Error(`people.practiceStaff: unusable terms for ${e.driverId}.`);
    if (t) { out[e.driverId] = t; any = true; }
  }
  return any ? out : null;
}

// Everything a session needs, for the live session (runSession adds the container) and for the instant sim.
// Practice only: practiceFx = { [driverId]: { start: { setup, knowledge, tyreData }, yield: { setup, knowledge, tyreData }, why, whyBy } },
// where each car's bars open and how fast its laps build them. A car without an entry opens at 0.34 with setupFx on Setup, as before.
export function sessionConfig(state, sessionId) {
  const w = state.weekend; if (!w) throw new Error('No race weekend is open.');
  const ses = w.sessions.find(s => s.id === sessionId); if (!ses) throw new Error(`No session ${sessionId} this weekend.`);
  const entry = entryOfWeekend(state);
  const swap = ses.type === 'practice' ? practiceSwapFor(state) : null;
  const list = entries(state, { form: w.seed, swap });
  const teams = {}; const drivers = {}; const setupFx = {}; const carMeta = {};
  const rawPerfFn = fn(carMod, 'carPerfRaw');
  const engPerfFn = fn(carMod, 'enginePerfFor');
  const conceptFn = fn(carMod, 'conceptOf');
  const cGrid = fn(carMod, 'chassisGrid') ? carMod.chassisGrid(state) : null;
  let maxRawPace = 100;
  for (const id of S.teamIds(state)) {
    teams[id] = teamVisual(state, id);
    setupFx[id] = staffEffect(state, id, 'setup') * facEffect(state, id, 'setup');
    const raw = rawPerfFn ? rawPerfFn(state, id) : carPerf(state, id);
    const ep = engPerfFn ? engPerfFn(state, id) : null;
    const t = state.teams && state.teams[id];
    const parts = t && t.car && t.car.parts;
    const aeroEff = parts && parts.rearWing && parts.sidepods
      ? (parts.rearWing.power * 16 + parts.sidepods.power * 14) / 30
      : (raw.power ?? 85);
    const cg = cGrid && cGrid.by && cGrid.by[id];
    const chassisConcept = cg ? cg.concept : (conceptFn && t && t.car ? conceptFn(t.car) : 0);
    if (raw && Number.isFinite(raw.pace) && raw.pace > maxRawPace) maxRawPace = raw.pace;
    carMeta[id] = {
      rawPace: raw.pace,
      rawAero: raw.aero,
      rawPower: raw.power,
      rawTyreWear: raw.tyreWear,
      rawReliability: raw.reliability,
      aeroEff,
      engPower: ep ? ep.power : (raw.power ?? 85),
      engEnergy: ep ? ep.energy : (raw.power ?? 85),
      engRel: ep ? ep.reliability : (raw.reliability ?? 85),
      engDriv: ep ? ep.drivability : (raw.tyreWear ?? 85),
      chassisConcept,
      chassisRating: cg ? cg.rating : 95,
    };
  }
  const gridExcessPace = Math.max(0, maxRawPace - 100);
  for (const e of list) drivers[e.driverId] = driverInfo(state, e.driverId);
  const done = (id) => { const s = w.sessions.find(x => x.id === id); return s && s.status === 'done' ? s.result : null; };
  const cfg = {
    type: ses.type, sessionId, season: state.season, round: entry, circuitId: entry.circuit,
    entries: list, teams, drivers, carMeta, gridExcessPace,
    laps: lapsFor(state, entry, ses.type),
    playerTeamId: state.teamId, playerDrivers: lineup(state, state.teamId).map(d => (swap && d === swap.replaces ? swap.rookie : d)),
    prep: w.prep || {}, setupFx,
    settings: { raceLength: state.settings.raceLength, difficulty: state.settings.difficulty, quality: state.settings.quality, speed: state.settings.speed, units: state.settings.units },
    seed: SIM.hashSeed(w.seed, sessionId), weekendSeed: w.seed,
  };
  if (swap) cfg.practice = { rookies: [swap.rookie], swaps: [{ rookie: swap.rookie, replaces: swap.replaces, round: swap.round }] };
  if (ses.type === 'practice') { const fx = practiceFxFor(state, list, swap); if (fx) cfg.practiceFx = fx; }
  if (ses.type === 'race') cfg.grid = gridFrom(done('quali'));
  if (ses.type === 'sprint') cfg.grid = gridFrom(done('sprintQuali'));
  if (ses.type === 'race' || ses.type === 'sprint') {
    cfg.raceControls = {};
    for (const id of cfg.playerDrivers) {
      const plan = SIM.raceStints(w.plans?.[sessionId]?.[id], cfg.laps);
      if (plan) (cfg.plans ??= {})[id] = plan;
      const controls = w.raceControls?.[sessionId]?.[id];
      if (controls) cfg.raceControls[id] = { auto: controls.auto === true, pace: controls.pace };
    }
  }
  const sw = fn(WEEKEND, 'sessionWeather');
  if (sw && w.weather) { try { cfg.weather = sw(w.weather, sessionId); } catch (e) { if (STRICT) throw e; } }
  return cfg;
}

// The weather of this weekend as the player wants it (js/race/weather.js WEATHER_PICKS): 'auto' is the weekend the season drew.
// It holds for every session that has not been run yet; a session that is done keeps the weather it was run in.
export function weekendWeatherPick(state) { const po = fn(WEEKEND, 'pickOf'); return po && state && state.weekend ? po(state.weekend.weather) : 'auto'; }
export function setWeekendWeather(state, pick) {
  const w = state && state.weekend; if (!w) return { ok: false, reason: 'No race weekend is open.' };
  const picks = WEEKEND.WEATHER_PICKS || [];
  if (!picks.some(p => p.id === pick)) return { ok: false, reason: 'Unknown weather.' };
  if (!w.weather) return { ok: false, reason: 'This weekend has no weather to change.' };
  if (pick === 'auto') delete w.weather.pick; else w.weather.pick = pick;
  touch(state);
  return { ok: true, pick };
}

// The AI engineer's hour of practice as js/race/timed.js runs it in the dry, lap by lap: [flying laps, what a lap adds to each bar].
// Every car does set-up work, a second run (set-up work again or a tyre run), a qualifying simulation and a race simulation.
// The quick practice takes its spread from the two plans, and its mean too when the model's practiceExpect cannot be reached.
const PREP_RUN = { setup: [4, { setup: 0.036, knowledge: 0.008 }], tyreData: [6, { tyreData: 0.04, knowledge: 0.006 }], qualiSim: [2, { knowledge: 0.045, setup: 0.012 }], raceSim: [8, { tyreData: 0.022, knowledge: 0.014, setup: 0.006 }] };
const PREP_PLANS = [['setup', 'setup', 'qualiSim', 'raceSim'], ['setup', 'tyreData', 'qualiSim', 'raceSim']];
function prepAfter(start, mult, plan) {
  const v = {}; for (const k of PREP_KEYS) v[k] = start[k];
  for (const id of plan) { const [laps, adds] = PREP_RUN[id]; for (let i = 0; i < laps; i++) for (const k in adds) v[k] = S.clamp(v[k] + adds[k] * mult[k] * S.clamp(1.25 - v[k], 0.2, 1), 0, 1); }
  return v;
}

// The statistical fallback behind the same call: used when the race model cannot run, and by the headless balance tool ({ engine: 'fast' }).
function fastSim(cfg) {
  const { type, circuitId } = cfg; const list = cfg.entries;
  if (type === 'quali' || type === 'sprintQuali') return { ...SIM.simulateQualifying({ circuit: circuitId, entries: list, sprint: type === 'sprintQuali', seed: cfg.seed }), events: [], stops: [], conditions: 'dry' };
  if (type === 'practice') {
    const rng = SIM.makeRng(cfg.seed); const r3 = (x) => Math.round(x * 1000) / 1000;
    const rows = list.map(e => ({ e, best: r3(SIM.lapTime(circuitId, e, { compound: 'S', mode: 'quali' }) * (1.004 + Math.abs(rng.gauss()) * 0.004)), laps: rng.int(18, 30) })).sort((a, b) => a.best - b.best);
    // Where each car's bars end: the mean of the race model's hour for that car's people (practiceExpect), and around it the
    // spread the model has, which is the choice of the second run (set-up work or a tyre run, one car in two each).
    // prepInfo is recorded for every car as the model records it: where the bars opened, the yields and the reasons.
    const expect = fn(RACEWK, 'practiceExpect') || fn(MODEL, 'practiceExpect'); const startOf = fn(RACEWK, 'practiceStart') || fn(MODEL, 'practiceStart');
    const usable = (o) => !!o && typeof o === 'object' && PREP_KEYS.every((k) => Number.isFinite(o[k]));
    const prep = {}; const prepInfo = {};
    for (const e of list) {
      const fx = (cfg.practiceFx && cfg.practiceFx[e.driverId]) || null;
      let t = null;
      if (startOf) { try { t = startOf(cfg, e.driverId, e.teamId); } catch (err) { if (STRICT) throw err; t = null; } }
      if (!t || !usable(t.start) || !usable(t.yield)) t = { start: fx ? fx.start : { setup: PREP_START, knowledge: PREP_START, tyreData: PREP_START }, yield: fx ? fx.yield : { setup: (cfg.setupFx && cfg.setupFx[e.teamId]) || 1, knowledge: 1, tyreData: 1 }, why: fx ? fx.why : [], whyBy: fx ? fx.whyBy : {} };
      const a = prepAfter(t.start, t.yield, PREP_PLANS[0]), b = prepAfter(t.start, t.yield, PREP_PLANS[1]);
      let mean = null;
      if (expect) { try { mean = expect({ start: t.start, yield: t.yield }, { wet: false }); } catch (err) { if (STRICT) throw err; mean = null; } }
      if (!usable(mean)) mean = null;
      const side = rng() < 0.5 ? 0.5 : -0.5; const p = {};
      for (const k of PREP_KEYS) p[k] = r3(S.clamp(Math.max(t.start[k], (mean ? mean[k] : (a[k] + b[k]) / 2) + side * (a[k] - b[k])), 0, 1));
      prep[e.driverId] = { setup: p.setup, tyreData: p.tyreData, knowledge: p.knowledge };
      const lines = (x) => (Array.isArray(x) ? x.map(String) : []);
      prepInfo[e.driverId] = { start: Object.fromEntries(PREP_KEYS.map((k) => [k, r3(t.start[k])])), yield: Object.fromEntries(PREP_KEYS.map((k) => [k, r3(t.yield[k])])), why: lines(t.why), whyBy: Object.fromEntries(PREP_KEYS.map((k) => [k, lines(t.whyBy && t.whyBy[k])])) };
    }
    return { type, circuitId, completed: true, laps: 0, fastestLap: { driverId: rows[0].e.driverId, time: rows[0].best, lap: 0 }, events: [], stops: [], prep, prepInfo, conditions: 'dry', rookie: (cfg.practice && cfg.practice.rookies) || [],
      classification: rows.map((r, i) => ({ driverId: r.e.driverId, teamId: r.e.teamId, pos: i + 1, grid: i + 1, laps: r.laps, time: r.best, gap: i ? r3(r.best - rows[0].best) : 0, best: r.best, pits: 0, tyres: ['S'], status: 'FIN', penalty: 0, points: 0 })) };
  }
  const res = SIM.simulateRace({ circuit: circuitId, entries: list, grid: cfg.grid, laps: cfg.laps, sprint: type === 'sprint', seed: cfg.seed, plans: cfg.plans });
  return { ...res, events: (res.events || []).map((e, i) => ({ id: i + 1, lap: e.lap, t: 0, type: e.type === 'SC' ? 'sc' : e.type === 'DNF' ? 'retire' : 'penalty', driverId: e.driverId, text: e.text || (e.type === 'SC' ? 'Safety car deployed' : '') })), stops: [], conditions: 'dry' };
}
/** The quick statistical session for a config from sessionConfig, nothing recorded: what { engine: 'fast' } runs. For tools and tests. */
export const fastSession = (cfg) => fastSim(cfg);
// Simulates one session because the player asked for it, records it and returns the result.
export function simSession(state, sessionId, { engine = 'model' } = {}) {
  const w = state.weekend; if (!w) throw new Error('No race weekend is open.');
  const ses = w.sessions.find(s => s.id === sessionId);
  if (!ses) throw new Error(`No session ${sessionId} this weekend.`);
  if (ses.status === 'done') return ses.result;
  if (ses.status !== 'ready') throw new Error(`${SESSION_LABEL[sessionId]} is not open yet.`);
  const cfg = sessionConfig(state, sessionId);
  let result = null;
  if (engine !== 'fast' && typeof MODEL.simulateSession === 'function') {
    try { result = MODEL.simulateSession(cfg); } catch (e) { if (STRICT) throw e; if (typeof console !== 'undefined') console.error('[race model]', e); result = null; }
  }
  const model = !!(result && Array.isArray(result.classification));
  if (!model) result = fastSim(cfg);
  result.simulated = true; result.engine = model ? 'model' : 'fast';
  applyResult(state, sessionId, result);
  return ses.result;
}
export function simRestOfWeekend(state, opts) {
  const out = [];
  if (!state.weekend) return out;
  for (const s of state.weekend.sessions) if (s.status !== 'done') out.push(simSession(state, s.id, opts));
  return out;
}

// The same, one session per turn of the event loop, so that a screen can show which session is being simulated and stay responsive
// on a slow phone. onSession(id, 'start' | 'done', result?) is optional. Resolves to the list of results.
export async function simRestOfWeekendAsync(state, { engine, onSession } = {}) {
  const out = [];
  if (!state.weekend) return out;
  for (const s of state.weekend.sessions) {
    if (s.status === 'done') continue;
    if (onSession) onSession(s.id, 'start');
    await new Promise((r) => setTimeout(r, 30));
    if (!state.weekend || s.status === 'done') continue;
    const r = simSession(state, s.id, engine ? { engine } : undefined); out.push(r);
    if (onSession) onSession(s.id, 'done', r);
  }
  return out;
}

// What is kept of a result while the weekend is open: everything the results screens show, nothing per lap.
const KEEP = ['type', 'circuitId', 'completed', 'laps', 'classification', 'fastestLap', 'segments', 'events', 'stops', 'prep', 'prepInfo', 'rookie', 'conditions', 'overtakes', 'safetyCars', 'simulated', 'engine', 'weather'];
function slim(result) {
  const o = {}; for (const k of KEEP) if (result[k] !== undefined) o[k] = result[k];
  if (Array.isArray(o.events) && o.events.length > 120) o.events = o.events.filter(e => e.type !== 'pit' && e.type !== 'overtake' && e.type !== 'info').slice(0, 120);
  if (o.weather && typeof o.weather === 'object') { const { summary, chance } = o.weather; o.weather = { summary }; if (chance !== undefined) o.weather.chance = chance; }
  return o;
}
const KEY_EVENTS = new Set(['sc', 'vsc', 'red', 'retire', 'crash', 'penalty', 'weather']);
const r3 = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x);
// What is kept for the rest of the season.
function compact(result, pts) {
  const race = result.type === 'race' || result.type === 'sprint'; const q = result.type === 'quali' || result.type === 'sprintQuali';
  const fin = result.classification.filter(r => (r.status || 'FIN') === 'FIN');
  const rows = result.classification.map((r) => {
    const status = r.status || 'FIN';
    if (q) return { driverId: r.driverId, teamId: r.teamId, pos: r.pos, grid: r.grid || r.pos, time: r3(r.time), q1: r3(r.q1), q2: r3(r.q2), q3: r3(r.q3), status, points: 0 };
    const row = { driverId: r.driverId, teamId: r.teamId, pos: r.pos, grid: r.grid || r.pos, laps: r.laps || 0, time: r3(r.time), gap: r3(r.gap), best: r3(r.best), status,
      points: race && pts && status === 'FIN' ? (pts[fin.indexOf(r)] || 0) : 0 };
    if (race) { row.pits = r.pits || 0; row.tyres = r.tyres || []; if (r.penalty) row.penalty = r.penalty; if (r.reason) row.reason = r.reason; }
    return row;
  });
  const out = { type: result.type, cond: result.conditions || 'dry', laps: result.laps || 0, classification: rows, fastestLap: result.fastestLap ? { driverId: result.fastestLap.driverId, time: r3(result.fastestLap.time), lap: result.fastestLap.lap || 0 } : null };
  if (race) {
    out.events = (result.events || []).filter(e => KEY_EVENTS.has(e.type)).slice(0, 30).map(e => ({ lap: e.lap, type: e.type, ...(e.driverId ? { driverId: e.driverId } : {}), text: e.text || '' }));
    if (result.safetyCars) out.safetyCars = result.safetyCars;
    if (result.overtakes) out.overtakes = result.overtakes;
  }
  if (result.simulated) out.simulated = true;
  return out;
}
function recordOf(state, entry) {
  const list = state.results[state.season] || (state.results[state.season] = []);
  let rec = list.find(r => r.round === entry.round);
  if (!rec) { rec = { round: entry.round, id: entry.id, circuit: entry.circuit, sessions: {} }; list.push(rec); }
  return rec;
}
export const roundRecord = (state, round, season = state.season) => ((state.results[season] || []).find(r => r.round === round) || null);

const drvRow = (state, id, teamId) => state.standings.drivers[id] || (state.standings.drivers[id] = { points: 0, wins: 0, podiums: 0, poles: 0, team: teamId });
const recDrv = (state, id) => state.records.drivers[id] || (state.records.drivers[id] = { n: driverName(state, id), w: 0, p: 0, pl: 0, pts: 0, s: 0, t: 0 });
const recTeam = (state, id) => state.records.teams[id] || (state.records.teams[id] = { w: 0, p: 0, pl: 0, pts: 0, t: 0 });

function scoreRace(state, res, sprint) {
  const cons = state.standings.constructors; const scored = new Set();
  for (const r of res.classification) {
    const d = drvRow(state, r.driverId, r.teamId); d.team = r.teamId;
    const c = cons[r.teamId] || (cons[r.teamId] = { points: 0, wins: 0, podiums: 0 });
    d.points += r.points; c.points += r.points;
    const rd = recDrv(state, r.driverId); const rt = recTeam(state, r.teamId);
    rd.pts += r.points; rt.pts += r.points;
    if (sprint || r.status === 'DNS') continue;
    d.starts = (d.starts || 0) + 1; rd.s++;
    if (r.status !== 'FIN') { d.dnfs = (d.dnfs || 0) + 1; continue; }
    if (!d.best || r.pos < d.best) d.best = r.pos;
    if (!c.best || r.pos < c.best) c.best = r.pos;
    if (r.pos === 1) { d.wins++; c.wins++; rd.w++; rt.w++; }
    if (r.pos <= 3) { d.podiums++; c.podiums++; rd.p++; rt.p++; }
    if (r.points > 0) scored.add(r.teamId);
    if (r.teamId === state.teamId) { const m = state.records.manager; if (r.pos === 1) m.wins++; if (r.pos <= 3) m.podiums++; }
  }
  if (!sprint) for (const id of scored) cons[id].pointsRaces = (cons[id].pointsRaces || 0) + 1;
}

function completeRound(state, entry, rec, full) {
  const race = rec.sessions.race;
  state.records.manager.races++;
  // crash damage: a repair bill for every car that ended its race in the barriers
  for (const r of race.classification) {
    if (r.status === 'DNF' && (r.reason === 'Accident' || r.reason === 'Collision')) {
      S.charge(state, r.teamId, Math.round(S.randRange(state, 'damage', 0.5e6, 2.0e6) * S.inflation(state.season) / 1e4) * 1e4, { cat: 'manufacturing', label: `Crash damage: ${driverInfo(state, r.driverId).last}`, capped: true, force: true });
    }
  }
  for (const id of S.teamIds(state)) {
    const f = state.teams[id].form; const pts = race.classification.filter(r => r.teamId === id).reduce((a, r) => a + r.points, 0);
    (f.recent || (f.recent = [])).push(pts); if (f.recent.length > 5) f.recent.shift();
  }
  state.round = Math.max(state.round, state.calendar.findIndex(r => r.round === entry.round) + 1);
  hook(state, 'onRoundEnd', rec);
  BOARD.onRound(state, rec);
  // news and the race report
  const win = race.classification[0];
  if (win) S.log(state, `${driverName(state, win.driverId)} wins the ${entry.name} for ${teamName(state, win.teamId).short}`);
  const mine = race.classification.filter(r => r.teamId === state.teamId);
  if (mine.length) {
    const lbl = (r) => (r.status === 'FIN' ? `P${r.pos}` : r.status);
    const pts = mine.reduce((a, r) => a + r.points, 0);
    const sc = (full && full.safetyCars) || race.safetyCars || 0;
    S.inbox(state, { from: 'Race team', cat: 'race', title: `${entry.name}: ${mine.map(lbl).join(' and ')}`, link: { screen: 'standings', params: null },
      body: `${mine.map(r => `${driverInfo(state, r.driverId).last} ${r.status === 'FIN' ? `finished ${S.ordinal(r.pos)} from ${S.ordinal(r.grid)} on the grid` : `retired${r.reason ? ` (${String(r.reason).toLowerCase()})` : ''}`}`).join('. ')}. `
        + `${pts} ${pts === 1 ? 'point' : 'points'} for the team, now ${S.ordinal(S.constructorsPos(state, state.teamId))} in the constructors championship.`
        + `${race.cond && race.cond !== 'dry' ? ` Conditions: ${race.cond}.` : ''}${sc ? ` ${sc} safety car ${sc === 1 ? 'period' : 'periods'}.` : ''}` });
  }
}

// Records the result of a session (played or simulated) and unlocks the next one. Returns { ok, reason? }.
// A result with completed === false (the player left the session) is not recorded: the session stays open.
export function applyResult(state, sessionId, result) {
  const w = state.weekend; if (!w) return { ok: false, reason: 'No race weekend is open.' };
  const i = w.sessions.findIndex(s => s.id === sessionId); const ses = w.sessions[i];
  if (!ses) return { ok: false, reason: `No session ${sessionId} this weekend.` };
  if (ses.status === 'done') return { ok: false, reason: 'That session is already in the books.' };
  if (ses.status !== 'ready') return { ok: false, reason: `${SESSION_LABEL[sessionId]} is not open yet.` };
  if (!result || result.completed === false || !Array.isArray(result.classification) || !result.classification.length) return { ok: false, reason: 'The session was not completed.' };
  const entry = entryOfWeekend(state);
  const day = sessionDate(entry, sessionId);
  while (state.date < day) tick(state);
  const type = ses.type; const sprint = type === 'sprint';
  const swap = type === 'practice' ? practiceSwapFor(state) : null; const swapNote = swap ? rookieLine(state) : null;
  const res = compact({ ...result, type }, type === 'race' ? POINTS.race : sprint ? POINTS.sprint : null);
  ses.result = slim({ ...result, type });
  // the stored classification carries the points this game awards (the model's own are not trusted)
  const ptsBy = Object.fromEntries(res.classification.map(r => [r.driverId, r.points]));
  for (const r of ses.result.classification) r.points = ptsBy[r.driverId] || 0;
  ses.status = 'done';
  if (w.sessions[i + 1]) w.sessions[i + 1].status = 'ready';
  const rec = recordOf(state, entry);
  rec.sessions[sessionId] = res;
  if (type === 'practice') {
    if (result.prep) for (const [d, p] of Object.entries(result.prep)) w.prep[d] = { ...(w.prep[d] || {}), ...p };
    // A rookie drove one of the player's cars: the setup and tyre work belong to the car and pass to its race driver, who did not
    // drive it himself and so knows about half of what a session at the wheel would have taught him.
    if (swap && result.classification.some(r => r.driverId === swap.rookie)) {
      const rp = w.prep[swap.rookie];
      if (rp) { w.prep[swap.replaces] = { setup: rp.setup || 0, tyreData: rp.tyreData || 0, knowledge: r3((rp.knowledge || 0) * 0.5) }; delete w.prep[swap.rookie]; }
      w.rookie = { ...swap, note: swapNote };
    }
    const rr = fn(peopleMod, 'recordRookieOuting');
    if (rr && Array.isArray(result.rookie)) for (const d of result.rookie) { try { rr(state, d); } catch (e) { if (STRICT) throw e; } }
  } else if (type === 'quali') {
    const pole = res.classification[0];
    if (pole) { drvRow(state, pole.driverId, pole.teamId).poles++; recDrv(state, pole.driverId).pl++; recTeam(state, pole.teamId).pl++; if (pole.teamId === state.teamId) state.records.manager.poles++; }
  } else if (sprint) {
    scoreRace(state, res, true);
  } else if (type === 'race') {
    scoreRace(state, res, false);
    completeRound(state, entry, rec, result);
  }
  touch(state);
  return { ok: true };
}

// Closes the weekend once every session is done: the calendar moves to the Monday after the race.
export function finishWeekend(state) {
  const w = state.weekend; if (!w) return { ok: false, reason: 'No race weekend is open.' };
  if (!w.sessions.every(s => s.status === 'done')) return { ok: false, reason: 'There are sessions still to run.' };
  const entry = entryOfWeekend(state);
  state.weekend = null;
  const monday = S.addDays(entry.date, 1);
  while (state.date < monday) tick(state);
  touch(state);
  return { ok: true, seasonOver: state.round >= state.calendar.length };
}

// ---------- season end and rollover ----------
function tables(state) {
  const st = standings(state);
  return {
    drivers: st.drivers.map(r => ({ id: r.id, name: r.name, team: r.teamId, pos: r.pos, points: r.points, wins: r.wins, podiums: r.podiums, poles: r.poles })),
    constructors: st.constructors.map(r => ({ id: r.id, name: r.short, pos: r.pos, points: r.points, wins: r.wins, podiums: r.podiums })),
  };
}
// The season in one object, for the season review screen. Pure: can be called at any time.
export function seasonSummary(state) {
  const tb = tables(state); const id = state.teamId; const t = state.teams[id]; const f = t.finance;
  const mine = tb.constructors.find(r => r.id === id) || { pos: Math.max(11, S.teamIds(state).length), points: 0, wins: 0, podiums: 0 };
  const over = state.round >= state.calendar.length;
  const dch = tb.drivers[0] || null; const cch = tb.constructors[0] || null;
  const rounds = (state.results[state.season] || []).map((rec) => {
    const race = rec.sessions.race; const q = rec.sessions.quali; const e = state.calendar.find(c => c.round === rec.round) || {};
    const own = race ? race.classification.filter(r => r.teamId === id) : [];
    return { round: rec.round, id: rec.id, name: e.name || rec.id, cc: e.cc, winner: race && race.classification[0] ? race.classification[0].driverId : null, winnerTeam: race && race.classification[0] ? race.classification[0].teamId : null,
      pole: q && q.classification[0] ? q.classification[0].driverId : null, cond: race ? race.cond : null,
      own: own.map(r => ({ driverId: r.driverId, pos: r.pos, status: r.status, points: r.points })) };
  });
  const pos = mine.pos;
  return {
    season: state.season, complete: over,
    // driverTeam and driverTeamName are the team the champion drove for that year, whatever he does later
    champions: over && dch && cch ? { driver: dch.id, driverName: dch.name, driverTeam: dch.team, driverTeamName: dch.team ? teamName(state, dch.team).short : '', constructor: cch.id, constructorName: cch.name } : null,
    table: tb,
    team: { id, name: teamName(state, id).name, pos, points: mine.points, wins: mine.wins, podiums: mine.podiums, poles: tb.drivers.filter(r => r.team === id).reduce((a, r) => a + r.poles, 0),
      drivers: tb.drivers.filter(r => r.team === id) },
    // teams: how many share next season's pool (12 once a team has been entered for it)
    prize: { season: state.season + 1, pos, amount: S.prizeFor(pos, state.season + 1, id, S.teamIds(state).length), teams: S.teamIds(state).length },
    finance: { cash: f.cash, income: { ...f.season.income }, costs: { ...f.season.costs }, incomeTotal: S.seasonIncome(state, id), costsTotal: S.seasonCosts(state, id), capSpend: f.season.capSpend || 0, cap: S.capLimit(state, id) },
    // in the off-season the verdict already given stands; a team joined over the winter has not reviewed anything yet (null)
    review: state.phase === 'offseason' && state.board ? (state.board.lastReview && state.board.lastReview.season === state.season ? state.board.lastReview : (state.board.objectives || []).length ? BOARD.boardReview(state) : null) : BOARD.boardReview(state),
    rounds,
  };
}

// After the last round: history, prestige, the board's verdict, department hooks, then the off-season. Returns the summary.
export function endSeason(state) {
  if (state.phase === 'offseason') return seasonSummary(state);
  if (state.round < state.calendar.length) return null;
  if (state.weekend) { const r = finishWeekend(state); if (!r.ok) return null; }
  const season = state.season;
  // cost cap: an overspend brings a fine (paddock.js RULES_FIN.capBreach), and a material one also costs constructors' points before the tables are final
  const CB = (PADDOCK.RULES_FIN && PADDOCK.RULES_FIN.capBreach) || {};
  const perPct = CB.minorFinePerPct || 4.4e6; const minorPct = CB.minorPct || 5;
  for (const id of S.teamIds(state)) {
    const t = state.teams[id]; const cap = S.capLimit(state, id); const over = (t.finance.season.capSpend || 0) - cap;
    if (over > 0) {
      const pct = Math.round(over / cap * 1000) / 10; const material = pct >= minorPct;
      const fine = Math.round(Math.max(0.5e6, pct * perPct * (material ? 1.5 : 1)) * S.inflation(season) / 1e5) * 1e5;
      S.charge(state, id, fine, { cat: 'fines', label: `Cost cap breach ${season}`, capped: false, force: true });
      let lost = 0;
      if (material) { const c = state.standings.constructors[id]; lost = Math.round((c.points || 0) * 0.25); c.points -= lost; }
      t.form.capBreach = { season, over: Math.round(over), pct, material, fine, points: lost };
      if (S.isPlayer(state, id)) S.inbox(state, { from: 'FIA', cat: 'finance', title: 'Cost cap breach', link: { screen: 'finance', params: null },
        body: `The team spent ${S.fmtMoney(over)} more than the ${S.fmtMoney(cap)} cost cap in ${season}. The fine is ${S.fmtMoney(fine)} and aero testing time is cut next season.${lost ? ` The breach is material, so ${lost} constructors championship points are taken away.` : ''}` });
      else S.log(state, `${teamName(state, id).short} fined ${S.fmtMoney(fine)} for a cost cap breach${lost ? ` and loses ${lost} constructors points` : ''}`);
    } else if (t.form.capBreach) delete t.form.capBreach;
  }
  const sum = seasonSummary(state); const tb = sum.table;
  // titles and records
  if (sum.champions) {
    recDrv(state, sum.champions.driver).t++; recTeam(state, sum.champions.constructor).t++;
    const m = state.records.manager;
    if (sum.champions.constructor === state.teamId) m.constructorTitles++;
    if (sum.champions.driverTeam === state.teamId) m.driverTitles++;
  }
  state.records.manager.seasons++;
  // stature and next year's prize position
  for (const row of tb.constructors) {
    const f = state.teams[row.id].form;
    f.lastPos = row.pos; f.seasons = (f.seasons || 0) + 1;
    f.prestige = Math.round(S.clamp(f.prestige * 0.72 + S.posScore(row.pos, Math.max(11, tb.constructors.length)) * 0.28 + (row.pos === 1 ? 3 : 0), 0, 100) * 10) / 10;
  }
  const review = BOARD.applyReview(state);
  state.history.push({
    season, champions: sum.champions,
    table: { drivers: tb.drivers.map(r => ({ id: r.id, name: r.name, team: r.team, pos: r.pos, points: r.points, wins: r.wins })), constructors: tb.constructors.map(r => ({ id: r.id, name: r.name, pos: r.pos, points: r.points, wins: r.wins })) },
    teamSummary: { teamId: sum.team.id, name: sum.team.name, pos: sum.team.pos, points: sum.team.points, wins: sum.team.wins, podiums: sum.team.podiums, poles: sum.team.poles,
      cash: sum.finance.cash, income: sum.finance.incomeTotal, costs: sum.finance.costsTotal, capSpend: sum.finance.capSpend, grade: review ? review.grade : null, outcome: review ? review.outcome : null, target: review ? review.target : null },
    rounds: sum.rounds.map(r => [r.id, r.winner, r.pole, r.cond === 'wet' ? 'w' : r.cond === 'mixed' ? 'm' : 'd']),
  });
  const pz = sum.prize;
  S.inbox(state, { from: 'Finance', cat: 'finance', title: `Prize money for ${season}: ${S.fmtMoney(pz.amount)}`, link: { screen: 'finance', params: null },
    body: `${S.ordinal(pz.pos)} in the constructors championship earns an estimated ${S.fmtMoney(pz.amount)}, paid in ten instalments from March ${pz.season}.` });
  if (sum.champions) S.log(state, `${sum.champions.driverName} is the ${season} world champion. ${sum.champions.constructorName} takes the constructors title`);
  hook(state, 'onSeasonEnd');
  state.phase = 'offseason';
  teamEntryNotice(state);
  touch(state);
  return seasonSummary(state);
}

// Older seasons keep finishing orders only; the history holds the summaries.
function trimResults(state) {
  const cur = state.season;
  for (const y of Object.keys(state.results)) {
    const season = +y;
    if (season < cur - 1) { delete state.results[y]; continue; }
    if (season === cur - 1) {
      state.results[y] = state.results[y].map((rec) => {
        const sessions = {};
        for (const k of ['quali', 'sprint', 'race']) {
          const s = rec.sessions && rec.sessions[k]; if (!s) continue;
          if (s.order) { sessions[k] = s; continue; }
          const o = { order: s.classification.map(r => r.driverId), cond: s.cond };
          if (k !== 'quali') { const n = s.classification.findIndex(r => r.status !== 'FIN'); o.finishers = n < 0 ? s.classification.length : n; }
          sessions[k] = o;
        }
        return { round: rec.round, id: rec.id, circuit: rec.circuit, sessions };
      });
    }
  }
}

// Starts the next season: books close, the calendar moves a year on, standings reset, departments roll over, new objectives.
// Called on the 'newSeason' stop (31 December). If the calendar is not there yet, the remaining off-season days are run first.
// The game date is 1 January of the new season when it returns.
export function startNextSeason(state) {
  if (state.phase !== 'offseason') return { ok: false, reason: 'The season is not over yet.' };
  if (state.board && state.board.status === 'dismissed') return { ok: false, reason: 'You need a team first.' };
  const dec31 = `${state.season}-12-31`;
  let guard = 0;
  while (state.date < dec31 && guard++ < 400) tick(state);
  const prev = state.season; const prevPoints = {}; const champ = S.constructorsOrder(state)[0];
  for (const id of S.teamIds(state)) prevPoints[id] = (state.standings.constructors[id] || {}).points || 0;
  // close the books
  for (const id of S.teamIds(state)) {
    const f = state.teams[id].finance;
    f.last = { season: prev, income: f.season.income, costs: f.season.costs, capSpend: f.season.capSpend || 0, cash: f.cash };
    f.season = { income: {}, costs: {}, capSpend: 0 };
    f.ledger = [];
  }
  state.season = prev + 1; state.round = 0; state.weekend = null;
  state.calendar = buildCalendar(state.season);
  state.standings = { drivers: {}, constructors: {} };
  for (const id of S.teamIds(state)) state.standings.constructors[id] = { points: 0, wins: 0, podiums: 0 };
  state.results[state.season] = [];
  trimResults(state);
  state.phase = 'preseason';
  hook(state, 'onNewSeason');
  identityUpkeep(state);
  for (const id of S.teamIds(state)) {
    // Owners take a dividend from a team that has far more cash than it can use.
    const f0 = state.teams[id].finance; const bud = (f0.plan && f0.plan.budget) || 300e6;
    const player = S.isPlayer(state, id);
    const p0 = S.teamProfile(id) || {}; const keep = player ? bud * PLAYER_KEEP : Math.max(1.4 * (p0.cash0 != null ? p0.cash0 : 40e6) * S.inflation(prev), bud * 0.12);
    const spare = f0.cash - keep;
    if (spare > 5e6) {
      const div = Math.round(spare * (player ? 0.8 : 0.6) / 1e5) * 1e5;
      S.charge(state, id, div, { cat: 'dividend', label: `Dividend to the owners for ${prev}`, capped: false, force: true });
      if (S.isPlayer(state, id)) S.inbox(state, { from: 'Finance', cat: 'finance', title: `The owners take a ${S.fmtMoney(div)} dividend`, link: { screen: 'finance', params: null },
        body: `The team ended ${prev} with more cash than it needs to run. The owners have taken ${S.fmtMoney(div)} out. Money invested in facilities, people and the car stays in the team.` });
    }
    planFinance(state, id, false);
    const fee = typeof PADDOCK.entryFeeFor === 'function' ? PADDOCK.entryFeeFor(prevPoints[id], champ && champ.id === id, state.season - 2026) : Math.round(0.7e6 + prevPoints[id] * 7000);
    S.charge(state, id, fee, { cat: 'entry', label: `FIA entry fee ${state.season}`, capped: false, force: true });
    for (const d of lineup(state, id)) state.standings.drivers[d] = { points: 0, wins: 0, podiums: 0, poles: 0, team: id };
    state.teams[id].form.recent = [];
  }
  BOARD.onNewSeason(state);
  tick(state);   // 1 January: the first payments of the new year, on the new plan
  const id = state.teamId; const p = state.teams[id].finance.plan; const objs = BOARD.objectives(state);
  S.inbox(state, { from: 'Board', cat: 'board', title: `Objectives for ${state.season}`, decision: true, link: { screen: 'board', params: null },
    body: `${objs.map(o => o.text).join('. ')}. The board's confidence in you starts the year at ${Math.round(state.board.confidence)} percent. Prize money this year is ${S.fmtMoney(p.prize)} and the owners add ${S.fmtMoney(p.funding)}. The cost cap is ${S.fmtMoney(S.costCap(state.season))}.` });
  touch(state);
  return { ok: true, season: state.season };
}

// ---------- board (js/mgr/board.js) ----------
export const objectives = (state) => BOARD.objectives(state);
export const boardReview = (state) => BOARD.boardReview(state);
export const jobOffers = (state) => BOARD.jobOffers(state);
export const declineOffers = (state) => { const ok = BOARD.declineOffers(state); touch(state); return ok; };
// The manager takes the job at another team that has made an offer. The old team goes back to being run by the game.
// opts.post (Update 15): 'both', he is chief executive and team principal there and the team's principal steps aside; 'ceo', he is
// chief executive and its principal stays. Without it the post he holds now carries over.
export function acceptOffer(state, teamId, opts = null) {
  const had = state.manager.post;
  if (opts && (opts.post === 'ceo' || opts.post === 'both')) { if (opts.post === 'ceo') state.manager.post = 'ceo'; else delete state.manager.post; }
  const r = BOARD.acceptOffer(state, teamId);
  if (!r.ok) { if (had === undefined) delete state.manager.post; else state.manager.post = had; return r; }
  // the new team's money plan becomes the player's own from here; staff baselines stay as they are
  hook(state, 'onTeamChange', r.from, r.to);
  takeInvestment(state, r.to);
  touch(state);
  return r;
}

// ---------- a twelfth team (Update 12) ----------
// A career may add one team to the real eleven, between the last race of a season and the first session of the next season's first
// race weekend (so also inside that weekend while it is open and nothing has been run).
// Its definition (a TEAMS style entry) lives in state.customTeams and is registered in js/data/season.js while the career is loaded.
const ENTRY_FOLLOW = ['name', 'engine', 'title'];
const ENTRY_FINISHES = ['gloss', 'matte'];
const HEX6 = /^#[0-9a-f]{6}$/i;
const NAME_OK = /^[\p{L}\p{N} .&'-]+$/u;
const NOISE = new Set(['team', 'f1', 'formula', 'one', 'racing', 'grand', 'prix', 'gp', 'motorsport', 'motorsports', 'the', 'scuderia', 'ecurie', 'equipe', 'of', 'and']);
const squash = (x) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
const fold = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const same = (a, b) => fold(a).toLowerCase() === fold(b).toLowerCase();
const hashStr = (x) => { let h = 2166136261; const t = String(x || ''); for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };
const rgbOf = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
const lumOf = (hex) => { const [r, g, b] = rgbOf(hex).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const satOf = (hex) => { const c = rgbOf(hex); const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
function hslHex(h, sat, li) {
  h = ((h % 360) + 360) % 360; const a = sat * Math.min(li, 1 - li);
  const f = (n) => { const k = (n + h / 30) % 12; const v = li - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(v * 255).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
}
function hueOf(hex) {
  const [r, g, b] = rgbOf(hex); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const d = mx - mn;
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
// The two colours the screens use for the team (they sit on a dark background): the liveliest paint colour that can be read
// there, then another one that differs from it.
function uiColours(c) {
  const list = [c.base, c.secondary, c.accent].filter(x => HEX6.test(x || '')).map(x => x.toUpperCase());
  const score = (x) => (lumOf(x) < 0.06 ? -1 : satOf(x) * 2 + lumOf(x));
  const color = list.slice().sort((a, b) => score(b) - score(a))[0] || '#C8CCD0';
  const first = lumOf(color) < 0.06 ? '#C8CCD0' : color;
  const color2 = list.find(x => x !== color && lumOf(x) >= 0.06) || (lumOf(first) > 0.5 ? '#6B7480' : '#F2F2F0');
  return { color: first, color2 };
}

/** Can a team be entered today, and for which season. -> { ok, reason, season, teams, opens }
 *  opens: while the calendar keeps the window closed, when it opens next: { season (the entry season), afterRound (1-based, the last
 *  round of the running season), race (its name), date (ISO) }. null when a team can be entered, the grid is full or the manager is out of a job. */
export function teamEntry(state) {
  const teams = S.teamIds(state).length;
  const off = state.phase === 'offseason';
  // the first weekend may be open, as long as none of its sessions has been run
  const w = state.weekend; const untouched = !w || (!w.rookie && (w.sessions || []).every((s, i) => !s.result && s.status === (i === 0 ? 'ready' : 'locked')));
  const pre = (state.phase === 'preseason' || state.phase === 'season') && !state.round && untouched;
  const season = off ? state.season + 1 : state.season;
  const no = (reason, opens = null) => ({ ok: false, reason, season, teams, opens });
  if (teams >= MAX_TEAMS || state.teams[CUSTOM_TEAM_ID]) return no(`The grid is full: ${teams} teams.`);
  if (!off && !pre) {
    const last = (state.calendar || [])[state.calendar.length - 1] || null;
    return no('A team can be entered after the last race of a season and until the first session of the first race weekend of the next.',
      last ? { season: state.season + 1, afterRound: state.calendar.length, race: last.name, date: last.date } : null);
  }
  if (state.board && state.board.status === 'dismissed') return no('Take one of the open jobs first. A team can be entered once you run a team again.');
  return { ok: true, reason: '', season, teams, opens: null };
}

// Makers that would supply a new team: the car department's list, or a plain reading of the engine market until it has one.
function entryEngineList(state, season) {
  const f = fn(carMod, 'entryEngines');
  if (f) { const l = f(state, season); if (Array.isArray(l)) return l; }
  const el = fn(carMod, 'engineList'); const list = el ? el(state) : [];
  return list.map((e) => {
    const users = season === state.season ? e.teams || [] : e.nextTeams || e.teams || [];
    const reason = e.status !== 'supplier' ? `${e.name} does not build an F1 power unit.` : e.exit && e.exit < season ? `${e.name} leaves Formula 1 after ${e.exit}.`
      : users.length >= (e.capacity || 0) ? `${e.name} is at capacity (${users.length} teams).` : '';
    return { id: e.id, name: e.name, maker: e.maker, fee: e.fee || 0, power: Math.round(e.perf.power * 10) / 10, rating: e.rating, ok: !reason, reason };
  }).sort((a, b) => (b.ok ? 1 : 0) - (a.ok ? 1 : 0) || b.rating - a.rating);
}
// Brands that would be title partner of a new team: the commercial department's list, or brands with no team and a budget for it.
function entryTitleList(state, season) {
  const f = fn(commercialMod, 'entryTitles');
  if (f) { const l = f(state, season); if (Array.isArray(l)) return l; }
  const B = commercialMod.brandById || {}; const hasLogo = fn(commercialMod, 'hasLogo'); const nameOf = fn(commercialMod, 'brandName');
  const taken = new Set();
  for (const id of S.teamIds(state)) for (const d of state.teams[id].sponsors || []) if (d.end >= season) taken.add(d.brand);
  const k = S.inflation(season);
  return Object.values(B).filter(b => b && !taken.has(b.id) && !b.inF1 && b.budget >= 20e6 && (!hasLogo || hasLogo(b.id)))
    .map(b => ({ brand: b.id, name: (nameOf && nameOf(b.id)) || b.name, fee: Math.round(S.clamp(b.budget * 0.12, 5e6, 16e6) * k / 1e5) * 1e5, years: 3, sector: b.sector || null, ok: true, reason: '' }))
    .sort((a, b) => b.fee - a.fee || (a.name < b.name ? -1 : 1));
}
const entryDesigns = () => (LIVERY.DESIGNS || []).filter(d => d && d.id && d.id !== 'real').map(d => ({ id: d.id, label: d.label }));

/** A short name and a three letter code for a team name. -> { code, short } */
export function suggestTeamCode(name) {
  if (!squash(name)) return { code: '', short: '' };
  const words = squash(name).split(' ').filter(Boolean);
  const keep = words.filter(w => !NOISE.has(fold(w).toLowerCase().replace(/[^a-z0-9]/g, '')));
  const sig = keep.length ? keep : words;
  let short = sig.slice(0, 2).join(' '); if (short.length > 16) short = sig[0] || ''; short = short.slice(0, 16).trim();
  const letters = (list) => fold(list.join('')).toUpperCase().replace(/[^A-Z]/g, '');
  const code = (letters(sig) + letters(words) + 'XII').slice(0, 3);
  return { code, short };
}

// A livery when nobody has drawn one: the livery artist's generator, or three colours from the brand that is followed.
function brandColour(id) { const b = (commercialMod.brandById || {})[id]; return b && HEX6.test(b.color || '') ? b.color.toUpperCase() : null; }
function builtinLivery({ name, engine, title, follow, brand = null }) {
  const E = engine && PADDOCK.engineById ? PADDOCK.engineById[engine] : null;
  const lead = (brand && brandColour(brand)) || (follow === 'title' ? brandColour(title) : follow === 'engine' ? brandColour(E && E.brand) : null);
  const h = hashStr(fold(name).toLowerCase());
  const base = lead || hslHex(h % 360, 0.72, 0.42);
  const light = lumOf(base) > 0.35; let secondary; let accent;
  if (satOf(base) < 0.15) {   // a brand in black, white or silver stays that way
    secondary = light ? '#15171A' : '#F2F2F0'; accent = light ? '#F2F2F0' : '#8A9099';
  } else {                    // the brand colour, a neutral that sets it off, and a second tone of the same colour
    secondary = light ? '#15171A' : '#F2F2F0';
    const [r, g, b] = rgbOf(base); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const li = (mx + mn) / 2;
    accent = hslHex(hueOf(base) + (lead ? 0 : 28), 0.8, li > 0.5 ? li - 0.24 : li + 0.26);
  }
  const designs = entryDesigns();
  const colors = { base, secondary, accent };
  return { design: designs.length ? designs[h % designs.length].id : null, colors, finish: 'gloss', ...uiColours(colors) };
}
// The team colours of this career's grid (a team that carries another look has that look's colour), for a brand's interface colour to avoid.
function gridColoursOf(state) {
  return S.teamIds(state).filter(id => id !== CUSTOM_TEAM_ID).map(id => String((state.teams[id] && state.teams[id].color) || (teamById[id] && teamById[id].color) || '').toUpperCase()).filter(c => HEX6.test(c));
}
function autoLiveryFor(args) {
  const f = fn(LIVERY, 'autoLivery');
  if (f) {
    try {
      const l = f(args);
      if (l && l.colors && [l.colors.base, l.colors.secondary, l.colors.accent].every(x => HEX6.test(x || ''))) {
        const ui = uiColours(l.colors);
        return { design: l.design || null, colors: { base: l.colors.base, secondary: l.colors.secondary, accent: l.colors.accent }, finish: ENTRY_FINISHES.includes(l.finish) ? l.finish : 'gloss',
          color: HEX6.test(l.color || '') ? l.color : ui.color, color2: HEX6.test(l.color2 || '') ? l.color2 : ui.color2 };
      }
    } catch (e) { if (STRICT) throw e; if (typeof console !== 'undefined') console.error('[autoLivery]', e); }
  }
  return builtinLivery(args);
}

// ---- the brands of an entry (Update 14b) ----
// A team may be named after a brand that is part of its entry: the maker whose works team it is, or its title partner. That brand is
// the team's identity (def.identity): its racing colours, its logo in the leading positions and its logo as the team badge.
const engineDef = (id) => (id && PADDOCK.engineById ? PADDOCK.engineById[id] || null : null);
const brandRec = (id) => (id ? (commercialMod.brandById || {})[id] || null : null);
const groupOfBrand = (id) => { const b = brandRec(id); return (b && b.group) || id; };
const wordKey = (x) => fold(x).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Does a team name carry a brand name, as whole words and whatever the case. */
const carries = (name, brand) => { const b = wordKey(brand); return !!b && ` ${wordKey(name)} `.includes(` ${b} `); };
const isWorksRow = (row) => !!row && row.ok !== false && row.kind === 'works';
// The name a maker races under where the data has one (Toyota Gazoo Racing, BMW M Motorsport).
const racingName = (E) => (E && E.maker && !same(E.maker, E.name) && carries(E.maker, E.name) && /(Racing|Motorsport|Corse)$/.test(E.maker) ? E.maker : null);
// The title partners of a works team: its maker is on the car already, and a maker does not share its works team with a rival.
function entryTitlesFor(state, season, eng) {
  const list = entryTitleList(state, season); const E = isWorksRow(eng) ? engineDef(eng.id) : null;
  if (!E) return list;
  return list.map((r) => {
    const b = brandRec(r.brand);
    if (r.brand === E.brand) return { ...r, ok: false, reason: `${E.name} is the works maker of this team already.` };
    if (b && b.auto && groupOfBrand(r.brand) !== groupOfBrand(E.brand)) return { ...r, ok: false, reason: `${E.name} does not share its works team with another car maker.` };
    return r;
  });
}
// A car maker in a team name that has no part in the entry (no Ferrari Grand Prix on Mercedes engines). -> its name, or null
function strangerIn(name, allowed) {
  for (const E of PADDOCK.ENGINES || []) {
    if (!carries(name, E.name) || allowed.includes(E.brand)) continue;
    if (allowed.some(b => groupOfBrand(b) === groupOfBrand(E.brand) && brandRec(b) && carries(name, brandRec(b).name))) continue;
    return E.name;
  }
  return null;
}
// The three letter codes in use: one per team on the grid (from its short name, the real teams carry none) and the drivers' timing codes.
function entryCodes(state) {
  const teams = new Map(); const drivers = new Map();
  for (const id of S.teamIds(state)) { const sh = teamName(state, id).short; const d = S.teamDef(state, id); const c = (d && d.code) || suggestTeamCode(sh).code; if (c && !teams.has(c)) teams.set(c, sh); }
  for (const d of Object.values(state.drivers || {})) if (d && d.team && d.code && !drivers.has(String(d.code).toUpperCase())) drivers.set(String(d.code).toUpperCase(), d.name || `${d.first || ''} ${d.last || ''}`.trim());
  return { teams, drivers };
}
function freeCode(name, codes) {
  const words = squash(name).split(' ').filter(Boolean);
  const keep = words.filter(w => !NOISE.has(fold(w).toLowerCase().replace(/[^a-z0-9]/g, '')));
  const L = fold((keep.length ? keep : words).join('')).toUpperCase().replace(/[^A-Z]/g, '');
  const tries = [suggestTeamCode(name).code];
  for (let i = 1; i < L.length; i++) for (let j = i + 1; j < L.length; j++) tries.push(L[0] + L[i] + L[j]);
  const ok = tries.filter(c => /^[A-Z]{3}$/.test(c) && !codes.teams.has(c));
  return ok.find(c => !codes.drivers.has(c)) || ok[0] || '';
}
/** Ready-made names for an entry: after the maker (a works team only), after the title partner, both in the real pattern, and the
 *  manager's own. -> [{ name, short, code, from: 'engine' | 'title' | 'both' | 'manager', brand: brand id | null }] */
function entryIdeas(state, eng, ttl) {
  const full = squash(state.manager && state.manager.name); const last = full.split(' ').filter(Boolean).pop() || ''; const lastOk = !!last && NAME_OK.test(last);
  const E = isWorksRow(eng) ? engineDef(eng.id) : null; const M = E ? E.name : null; const T = ttl ? squash(ttl.name) : null;
  const allowed = [E && E.brand, ttl && ttl.brand].filter(Boolean);
  const others = S.teamIds(state).map(id => ({ name: teamName(state, id).name, short: teamName(state, id).short, orig: state.teams[id].origName || '' }));
  const codes = entryCodes(state); const out = [];
  const add = (name, from, brand, shortAs) => {
    name = squash(name);
    if (name.length < 3 || name.length > 40 || !NAME_OK.test(name) || !/\p{L}/u.test(name)) return;
    if (out.some(o => same(o.name, name)) || others.some(o => same(o.name, name) || same(o.short, name) || same(o.orig, name))) return;
    if (strangerIn(name, allowed)) return;
    let short = squash(shortAs || '') || suggestTeamCode(name).short;
    if (short.length > 16 || short.length < 2 || !NAME_OK.test(short) || !/\p{L}/u.test(short)) short = suggestTeamCode(name).short;
    if (short.length < 2 || others.some(o => same(o.short, short))) return;
    const code = freeCode(name, codes); if (!code) return;
    out.push({ name, short, code, from, brand: brand || null });
  };
  const racing = racingName(E);
  if (M && T) {
    add(`${M} F1 Team`, 'engine', E.brand, M); if (racing) add(racing, 'engine', E.brand, M);
    add(`${M} ${T} F1 Team`, 'both', E.brand, M); add(`${M} Grand Prix`, 'engine', E.brand, M);
    add(`${T} Racing`, 'title', ttl.brand, T); add(`${T} F1 Team`, 'title', ttl.brand, T); if (lastOk) add(`${T} ${last} Grand Prix`, 'title', ttl.brand);
  } else if (M) {
    add(`${M} F1 Team`, 'engine', E.brand, M); add(`${M} Grand Prix`, 'engine', E.brand, M); if (racing) add(racing, 'engine', E.brand, M);
    add(`${M} Racing`, 'engine', E.brand, M); add(`${M} Formula One Team`, 'engine', E.brand, M);
  } else if (T) {
    add(`${T} Racing`, 'title', ttl.brand, T); add(`${T} F1 Team`, 'title', ttl.brand, T); if (lastOk) add(`${T} ${last} Grand Prix`, 'title', ttl.brand);
    add(`${T} Grand Prix`, 'title', ttl.brand, T); add(`Team ${T}`, 'title', ttl.brand, T);
  }
  out.length = Math.min(out.length, 6);
  if (lastOk) for (const n of [`${last} Grand Prix`, `${last} Racing`, `Team ${last}`, `${last} Formula One Team`, `${full} Motorsport`]) add(n, 'manager', null);
  return out;
}

/** Everything the entry form offers. pick: { engine, title, manage } as chosen so far (any may be null).
 *  ideas are ready-made names, built from the chosen maker, the chosen title partner and the manager's own name, so nothing is invented.
 *  drivers (Update 16) is people.entryDrivers(state, { season, works, manage }): who can be picked for the entry season and who cannot,
 *  with the reason; works says the chosen engine row is a works entry, manage that the player runs the new team. null without that function.
 *  -> { season, engines, titles, designs, finishes, follow, suggest: { names, code, short }, ideas, drivers } */
export function teamEntryOptions(state, pick = null) {
  const { season } = teamEntry(state); const pk = pick || {};
  const engines = entryEngineList(state, season); const eng = (pk.engine && engines.find(e => e.id === pk.engine && e.ok !== false)) || null;
  const titles = entryTitlesFor(state, season, eng); const ttl = (pk.title && titles.find(t => t.brand === pk.title && t.ok)) || null;
  const ideas = entryIdeas(state, eng, ttl);
  const names = ideas.filter(i => i.from === 'manager').map(i => i.name);
  return { season, engines, titles, designs: entryDesigns(), finishes: ENTRY_FINISHES.slice(), follow: ENTRY_FOLLOW.slice(),
    suggest: { names, ...suggestTeamCode(names[0] || '') }, ideas, drivers: entryDriverList(state, { season, works: isWorksRow(eng), manage: !!pk.manage }) };
}
// The drivers a new team can be given (Update 16): the people department's list for the entry season, null without it.
function entryDriverList(state, ctx) {
  const f = fn(peopleMod, 'entryDrivers'); if (!f) return null;
  try { return f(state, ctx) || null; } catch (e) { if (STRICT) throw e; if (typeof console !== 'undefined') console.error('[people.entryDrivers]', e); return null; }
}
// The line-up picked in the builder, checked by the people department. Nothing picked: the game decides, as before Update 16.
// -> { error, picks, lineup, pay }: picks is plain JSON { race: [id, id], reserve: id | null, years: { id: n } } and travels on the form.
function entryPicks(state, ctx, drivers) {
  const none = { error: '', picks: null, lineup: null, pay: 0 };
  if (drivers == null) return none;
  const f = fn(peopleMod, 'entryLineup'); const bad = 'The drivers cannot be picked for this entry. Let the game decide.';
  if (!f || typeof drivers !== 'object' || Array.isArray(drivers)) return { ...none, error: bad };
  let r = null;
  try { r = f(state, ctx, drivers); } catch (e) { if (STRICT) throw e; if (typeof console !== 'undefined') console.error('[people.entryLineup]', e); }
  if (!r) return { ...none, error: bad };
  return { error: r.ok ? '' : r.reason || bad, picks: r.ok && r.picks ? r.picks : null, lineup: r.lineup || null, pay: Number.isFinite(r.pay) ? r.pay : 0 };
}

// Positions the title partner takes on a car nobody has laid out yet: the prime ones and the chest of the race suit.
function titleSlots() {
  const all = LIVERY.SLOTS || []; return all.filter(sl => sl && (sl.cls === 'prime' || sl.id === 'suitChest')).map(sl => sl.id);
}
// Positions of the brand a team is named after: the title partner's set, or the next best one beside a title partner.
function identitySlotIds(kind) {
  const ids = LIVERY.SLOT_IDS || []; const f = fn(LIVERY, 'identitySlots');
  if (f) { try { const l = f(kind); if (Array.isArray(l) && l.length) return l.filter(id => ids.includes(id)); } catch (e) { if (STRICT) throw e; } }
  if (kind === 'title') return titleSlots();
  const prime = titleSlots(); return ['engineCoverRear', 'airbox', 'nose', 'chassis'].filter(id => ids.includes(id) && !prime.includes(id));
}
// The maker a works team is named after: the brand, or null when the identity is the title partner or there is none.
const makerIdentity = (def, engine) => { const E = engineDef(engine); return def && def.identity && E && E.brand === def.identity ? def.identity : null; };
function previewVisual(def, title, maker = null) {
  const slots = {}; for (const id of LIVERY.SLOT_IDS || []) slots[id] = null;
  if (title) for (const id of titleSlots()) slots[id] = title;
  if (maker) for (const id of identitySlotIds(title ? 'second' : 'title')) if (id in slots && !slots[id]) slots[id] = maker;
  const partners = [title, maker].filter(Boolean);
  return { ...def, livery: { ...def.livery, slots, partners, board: [], personal: {}, colors: null, design: def.livery.design, rev: 0 } };
}

/**
 * Checks an entry form and shows what it would make. No state change, nothing is registered.
 * -> { ok, reason, errors: { name, short, code, engine, title, identity, livery, drivers }, warnings: { code }, def, visual, season, form (as it will be used),
 *      money, lineup, lineupPay }
 * form.drivers (Update 16): the line-up picked in the builder, an object in the shape people.entryLineup reads; null or absent lets
 * the game decide, as before. It is checked with people.entryLineup(state, { season, works, manage }, form.drivers): a refusal is
 * errors.drivers, the picks it accepts come back as form.drivers ({ race: [id, id], reserve: id | null, years: { id: n } }) and reach
 * people.onTeamAdded as ctx.form.drivers. lineup is the people department's rows for the confirm step and lineupPay their pay a
 * year (null and 0 when nothing is picked). The money below already counts them: it is read from a rehearsal with the same form.
 * form.identity (Update 14b): the brand the team is named after, the maker whose works team it is or the title partner. A brand id
 * is checked (errors.identity) and kept only while the name carries that brand; undefined lets the name decide (the works maker
 * first, then the title partner); null means none. What is used comes back as form.identity, def.identity and visual.identity.
 * A works team (an engine row of kind 'works') may be entered without a title partner.
 * warnings never stop an entry: code is set when a driver on the grid has the same three letters on the timing screen.
 * money (null until the form is complete) is what foundTeam books, read from a rehearsal of the entry on a copy of the career.
 * Dollars, all paid or received by the new team itself, no other team's cash moves:
 *   foundingCapital  paid in by the owners on confirmation
 *   entryFee         FIA entry fee of the first season; entryFeePaid true: taken on confirmation, false: due on 1 January with every team
 *   prizePaid        prize instalments of the running season already paid out, credited on confirmation (0 before March and in the off-season)
 *   operations       the trip to the first race when its weekend is already open, else 0
 *   openingCash      cash in the team's account right after the entry (equals S.cash(state, teamId) after foundTeam)
 *   ownerFunding     what the owners add a year, in monthly payments
 *   prize, sponsors  first season income: prize money of the last place (ten instalments from March) and partners
 *   budget           planned spending of the first season (not the room under the cost cap); costCap is the cap of that season
 *   capped           the part of budget that counts under the cost cap (overheads, race operations and development)
 *   engineFee        a year, to the engine maker (0 for a works team); titleFee: a year, from the title partner (income)
 *   worksFunding     a year, from the maker whose works team this is (income, monthly from the first season); 0 for a customer
 *   ownersLess       what the owners hold back a year because the maker pays: half of worksFunding, already taken off ownerFunding; 0 for a customer
 *   playerCash       change to the cash of the team the player runs today: always 0
 *   note             one plain sentence on who pays
 */
export function previewTeam(state, form) {
  const pv = entryCheck(state, form);
  pv.money = pv.ok ? entryMoney(state, pv) : null;
  return pv;
}
function entryMoney(state, pv) {
  try { return enterTeam(JSON.parse(JSON.stringify(state)), JSON.parse(JSON.stringify({ def: pv.def, season: pv.season, form: pv.form }))).money; }
  catch (e) { if (STRICT) throw e; return null; }
  finally { syncTeams(state); }   // the rehearsal registered the definition; the career in use has no such team
}
function entryCheck(state, form) {
  const can = teamEntry(state); const f = form || {};
  if (!can.ok) return { ok: false, reason: can.reason, errors: {}, warnings: {}, def: null, visual: null, season: can.season, form: null, lineup: null, lineupPay: 0 };
  const season = can.season; const errors = {}; const warnings = {};
  const others = S.teamIds(state).map(id => ({ id, name: teamName(state, id).name, short: teamName(state, id).short, orig: state.teams[id].origName || '' }));
  const name = squash(f.name);
  if (name.length < 3) errors.name = 'Give the team a name of at least 3 characters.';
  else if (name.length > 40) errors.name = 'The team name can be 40 characters at most.';
  else if (!NAME_OK.test(name) || !/\p{L}/u.test(name)) errors.name = 'Use letters, numbers, spaces and . & \' - in the team name.';
  else { const hit = others.find(o => same(o.name, name) || same(o.short, name) || same(o.orig, name)); if (hit) errors.name = `${hit.short} already races under that name.`; }
  const sug = suggestTeamCode(name);
  const short = squash(f.short) || sug.short;
  if (short.length < 2) errors.short = 'Give the team a short name of at least 2 characters.';
  else if (short.length > 16) errors.short = 'The short name can be 16 characters at most.';
  else if (!NAME_OK.test(short) || !/\p{L}/u.test(short)) errors.short = 'Use letters, numbers, spaces and . & \' - in the short name.';
  else if (others.some(o => same(o.short, short))) errors.short = 'Another team already uses that short name.';
  const code = (squash(f.code) || sug.code).toUpperCase();
  const codes = entryCodes(state);
  if (!/^[A-Z]{3}$/.test(code)) errors.code = 'The code is three letters, A to Z.';
  else if (codes.teams.has(code)) errors.code = `${code} would be read as ${codes.teams.get(code)}. Choose another code.`;
  else if (codes.drivers.has(code)) warnings.code = `${code} is also ${codes.drivers.get(code)} on the timing screen. Another code avoids a mix-up.`;
  const engines = entryEngineList(state, season); const eng = engines.find(e => e.id === f.engine) || null;
  if (!f.engine) errors.engine = 'Choose an engine maker.';
  else if (!eng) errors.engine = 'That maker is not on the list.';
  else if (!eng.ok) errors.engine = eng.reason || `${eng.name} will not supply a new team.`;
  // a works team: the maker enters Formula 1 with it, pays for it and is on the car, so a title partner is a choice
  const works = isWorksRow(eng); const E = eng ? engineDef(eng.id) : null; const makerBrand = works && E ? E.brand : null;
  const titles = entryTitlesFor(state, season, eng); const anyTitle = titles.some(t => t.ok); const ttl = f.title ? titles.find(t => t.brand === f.title) || null : null;
  if (!f.title) { if (anyTitle && !works) errors.title = 'Choose a title partner.'; }
  else if (!ttl) errors.title = 'That brand is not on the list.';
  else if (!ttl.ok) errors.title = ttl.reason || `${ttl.name} will not be title partner of a new team.`;
  const lv = f.livery || {}; const mode = lv.mode === 'own' ? 'own' : 'auto'; const designs = entryDesigns();
  const title = ttl && ttl.ok ? ttl.brand : null; const engine = eng ? eng.id : null;
  // the brand the team is named after
  const allowed = [makerBrand, title].filter(Boolean); const named = (b) => carries(name, b === makerBrand ? E.name : ttl.name);
  let identity = null;
  if (f.identity === undefined) identity = allowed.find(named) || null;
  else if (f.identity) {
    if (!allowed.includes(f.identity)) errors.identity = 'A team is named after the maker whose works team it is, or after its title partner.';
    else if (named(f.identity)) identity = f.identity;
  }
  if (!errors.name) { const who = strangerIn(name, allowed); if (who) errors.name = `${who} has no part in this entry. A team carries a car maker's name as its works team or with it as title partner.`; }
  let paint; let follow = null;
  if (mode === 'own') {
    const c = lv.colors || {}; const colors = { base: c.base, secondary: c.secondary, accent: c.accent };
    const okColours = [colors.base, colors.secondary, colors.accent].every(x => HEX6.test(x || ''));
    if (!okColours) errors.livery = 'Choose three colours for the car.';
    else if (designs.length && !designs.some(d => d.id === lv.design)) errors.livery = 'Choose a design for the car.';
    else if (lv.finish != null && !ENTRY_FINISHES.includes(lv.finish)) errors.livery = 'Choose a gloss or a matte finish.';
    const safe = okColours ? { base: colors.base.toUpperCase(), secondary: colors.secondary.toUpperCase(), accent: colors.accent.toUpperCase() } : builtinLivery({ name, engine, title, follow: 'name' }).colors;
    paint = { design: designs.some(d => d.id === lv.design) ? lv.design : (designs[0] ? designs[0].id : null), colors: safe, finish: ENTRY_FINISHES.includes(lv.finish) ? lv.finish : 'gloss', ...uiColours(safe) };
  } else {
    follow = ENTRY_FOLLOW.includes(lv.follow) ? lv.follow : identity ? (identity === title ? 'title' : 'engine') : (title ? 'title' : 'name');
    if (lv.follow != null && !ENTRY_FOLLOW.includes(lv.follow)) errors.livery = 'Choose what the livery follows: the team name, the engine maker or the title partner.';
    else if (follow === 'title' && !title) errors.livery = 'Choose a title partner first, or let the livery follow the team name.';
    else if (follow === 'engine' && !engine) errors.livery = 'Choose an engine maker first, or let the livery follow the team name.';
    // named after a brand: its racing colours, unless the player has the livery follow the other brand of the entry
    const other = identity && ((follow === 'title' && identity !== title) || (follow === 'engine' && identity !== (E && E.brand)));
    paint = autoLiveryFor({ name, engine, title, follow: (follow === 'title' && !title) || (follow === 'engine' && !engine) ? 'name' : follow, brand: identity && !other ? identity : null, taken: gridColoursOf(state) });
  }
  const slow = S.teamIds(state).map(id => carPerf(state, id)).sort((a, b) => a.pace - b.pace)[0] || basePerf(state, null);
  const def = {
    id: CUSTOM_TEAM_ID, name, short, code, chassis: `${/^[A-Z]{3}$/.test(code) ? code : 'XII'}01`, pu: (E && (E.pu || E.name)) || (eng && eng.name) || '', base: '', principal: f.manage ? squash(state.manager && state.manager.name) : '',
    color: paint.color, color2: paint.color2, drivers: [],
    perf: { pace: Math.round((slow.pace - 2.5) * 10) / 10, reliability: Math.round(slow.reliability || 85), power: Math.round(slow.power || 85), aero: Math.round(slow.aero || 80), tyreWear: Math.round(slow.tyreWear || 82) },
    sponsors: ttl && ttl.ok ? [ttl.name] : [],
    livery: { base: paint.colors.base, secondary: paint.colors.secondary, accent: paint.colors.accent, finish: paint.finish, design: paint.design },
    custom: true, since: season, follow, identity,
  };
  // the drivers picked in the builder: checked by the people department, signed by it when the team is added
  const pick = entryPicks(state, { season, works, manage: !!f.manage }, f.drivers);
  if (pick.error) errors.drivers = pick.error;
  const used = { name, short, code, engine, title, identity, manage: !!f.manage, ...(f.manage && f.post === 'ceo' ? { post: 'ceo' } : {}), drivers: pick.picks,
    livery: mode === 'own' ? { mode, follow: null, design: paint.design, colors: { ...paint.colors }, finish: paint.finish } : { mode, follow, design: paint.design, colors: { ...paint.colors }, finish: paint.finish } };
  const ok = !Object.keys(errors).length;
  const first = ['name', 'short', 'code', 'engine', 'title', 'identity', 'livery', 'drivers'].find(k => errors[k]);
  return { ok, reason: ok ? '' : errors[first] || Object.values(errors)[0], errors, warnings, def, visual: previewVisual(def, title, makerIdentity(def, engine)), season, form: used, lineup: pick.lineup, lineupPay: pick.pay };
}

/** Makes the definitions a career carries known by id, and forgets what another career left behind. deserialize and foundTeam do it;
 *  call it when the career in use changes without a load (two careers in one process). */
export function bindTeams(state) { syncTeams(state); return state; }
function syncTeams(state) {
  unregisterTeam(CUSTOM_TEAM_ID);
  if (!Array.isArray(state.customTeams)) return;
  for (const d of state.customTeams) if (d && d.id && !isRealTeam(d.id) && state.teams[d.id]) registerTeam(d);
}

// ---- what a department has not set up yet (each hook is followed by its check, so the team record is always complete) ----
function ensureCar(state, id, { def, season, form }) {
  const t = state.teams[id];
  const rivals = S.teamIds(state).filter(x => x !== id && state.teams[x].car).sort((a, b) => carPerf(state, a).pace - carPerf(state, b).pace);
  const slow = rivals[0] ? state.teams[rivals[0]] : null;
  if (!t.engine && state.engines && Object.keys(state.engines).length) {
    const list = entryEngineList(state, season); const e = list.find(x => x.id === form.engine && x.ok) || list.find(x => x.ok) || list[0];
    if (e) t.engine = { supplier: e.id, works: false, end: season + 2, fee: e.fee || 0, funding: 0, support: 0, fit: null, next: null };
  }
  if (!t.facilities && slow && slow.facilities) { t.facilities = {}; for (const k of Object.keys(slow.facilities)) t.facilities[k] = { level: k === 'academy' ? 1 : 2, condition: 100, project: null }; }
  if (!t.car && slow) {
    const c = JSON.parse(JSON.stringify(slow.car));
    c.name = def.chassis; c.projects = []; c.log = []; c.spent = 0; c.saved = 0; delete c.auto;
    delete c.owed; delete c.ask; delete c.bspec;   // the donor's open accounts and offers are its own (its rev stays: same car model)
    c.trim = { pace: 0, aero: 0, power: 0, tyreWear: 0, reliability: 0, ...(c.trim || {}) }; c.trim.pace = Math.round((c.trim.pace - 2.5) * 100) / 100;
    for (const k of Object.keys(c.next || {})) c.next[k] = { n: 0 };
    t.car = c;
  }
}
function ensurePeople(state, id, { season, form }) {
  const t = state.teams[id];
  if (state.drivers && !(Array.isArray(t.drivers) && t.drivers.length >= 2 && t.drivers[0] && t.drivers[1])) {
    const age = (d) => (d.born ? season - +String(d.born).slice(0, 4) : 25);
    const pool = Object.values(state.drivers).filter(d => d && d.role === 'free' && !d.team && !d.next && !d.retiring && d.rating && age(d) >= 18)
      .sort((a, b) => (b.sl ? 1 : 0) - (a.sl ? 1 : 0) || b.rating.overall - a.rating.overall || (a.id < b.id ? -1 : 1));
    const sign = (d, seat) => {
      if (!d) return null;
      const salary = seat === 'race' ? Math.round(S.clamp((d.rating.overall - 68) * 0.2e6, 0.5e6, 3e6) / 1e5) * 1e5 : 0.3e6;
      d.team = id; d.role = seat; if (seat === 'race') d.sl = true;
      d.contract = { team: id, seat, salary, end: season + 1, status: seat === 'race' ? 2 : 3, win: 0, podium: 0, release: salary * 2 };
      return d.id;
    };
    t.drivers = [sign(pool[0], 'race'), sign(pool[1], 'race')];
    if (t.reserve === undefined) t.reserve = sign(pool[2], 'reserve');
  }
  if (t.reserve === undefined) t.reserve = null;
  if (!Array.isArray(t.academy)) t.academy = [];
  if (state.staff && !t.staff) {
    const free = (role) => Object.values(state.staff).filter(p => p && p.role === role && !p.team && p.st === 'free').sort((a, b) => b.rating.overall - a.rating.overall || (a.id < b.id ? -1 : 1));
    const hire = (role) => { const p = free(role)[0]; if (!p) return null; p.team = id; p.st = 'active'; p.end = season + 2; p.next = null; return p.id; };
    t.staff = { tp: form.manage && form.post !== 'ceo' ? null : hire('tp'), td: hire('td'), aero: hire('aero'), re: [hire('re'), hire('re')], sd: hire('sd'), rap: [40, 40] };
  }
}
function ensureCommercial(state, id, { def, season, form }) {
  const t = state.teams[id];
  if (!Array.isArray(t.sponsors)) t.sponsors = [];
  const fresh = !t.livery;
  if (fresh) { const slots = {}; for (const s of LIVERY.SLOT_IDS || []) slots[s] = null; t.livery = { slots, colors: null, design: def.livery.design || null, rev: 0 }; }
  if (form.title && !t.sponsors.some(d => d.tier === 'title' && d.source !== 'engine')) {
    const o = entryTitleList(state, season).find(x => x.brand === form.title);
    if (o) {
      const held = fresh ? titleSlots().filter(s => s in t.livery.slots) : [];
      for (const s of held) t.livery.slots[s] = o.brand;
      t.sponsors.push({ id: `${id}-${o.brand}`, brand: o.brand, tier: 'title', value: o.fee, start: season, end: season + Math.max(1, o.years || 3) - 1, slots: held, naming: false,
        bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null, signed: 'ai', satisfaction: 62, est: false, exp: S.teamIds(state).length, vis: 'car' });
    }
  }
  const c = state.commercial;
  if (c) {
    if (c.naming && c.naming[id] === undefined) c.naming[id] = '';
    if (c.base && !c.base[id]) { const n = { title: 0, principal: 0, partner: 0, supplier: 0 }; for (const d of t.sponsors) if (!d.owner && n[d.tier] != null) n[d.tier]++; c.base[id] = n; }
  }
}
// The maker a works team is named after takes its place on the car through an agreement of its own, so its positions are held like
// any partner's: the title partner's set when the team has none, the next best set beside one. It is seated before the commercial
// department signs the first partners, so nobody has to make room. No money: the works funding is the engine deal's. It ends with
// the works deal (the car department ends agreements of source 'engine').
function seatMaker(state, id, { def, season, form }) {
  const t = state.teams[id]; const eo = fn(carMod, 'engineOf'); const eg = eo ? eo(state, id) : null; const E = eg ? engineDef(eg.id) : null;
  const brand = def.identity; const b = brandRec(brand);
  if (!brand || !b || !eg || !eg.works || !E || E.brand !== brand) return null;
  if (!Array.isArray(t.sponsors)) t.sponsors = [];
  if (!t.livery) { const slots = {}; for (const s of LIVERY.SLOT_IDS || []) slots[s] = null; t.livery = { slots, colors: null, design: (def.livery && def.livery.design) || null, rev: 0 }; }
  if (t.sponsors.some(d => d.brand === brand && d.source === 'engine')) return null;
  const tier = form.title ? 'principal' : 'title';
  const deal = { id: S.uid(state, 'd'), brand, tier, value: 0, start: season, end: eg.end || season + 4, slots: [], naming: true,
    bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: b.sector || null, signed: 'ai', satisfaction: 70, est: false, source: 'engine', vis: 'car' };
  const rule = fn(commercialMod, 'slotRule'); const info = commercialMod.slotById || {};
  deal.slots = identitySlotIds(form.title ? 'second' : 'title').filter(s => s in t.livery.slots && !t.livery.slots[s] && !(rule && rule(state, id, s, deal)));
  for (const s of deal.slots) t.livery.slots[s] = brand;
  // signed for less than its level usually shows: that is what it is owed (as the commercial department books it)
  const usual = { title: 25, principal: 4 }[tier]; const shown = deal.slots.reduce((a, s) => a + ((info[s] && info[s].exposure) || 0), 0);
  if (shown < usual) deal.floor = shown;
  t.sponsors.push(deal);
  return deal;
}
// A team is named after a brand for as long as that brand is its works maker or its title partner and the name still carries it.
function identityUpkeep(state) {
  for (const def of Array.isArray(state.customTeams) ? state.customTeams : []) {
    const t = def && state.teams[def.id]; if (!t || !def.identity) continue;
    const eo = fn(carMod, 'engineOf'); const eg = eo ? eo(state, def.id) : null; const E = eg ? engineDef(eg.id) : null;
    const maker = !!(eg && eg.works && E && E.brand === def.identity);
    const partner = (t.sponsors || []).some(d => d.brand === def.identity && !d.owner && d.tier === 'title' && d.source !== 'engine' && (d.start == null || d.start <= state.season) && (d.end == null || d.end >= state.season));
    const b = brandRec(def.identity); const label = maker ? E.name : (b && b.name) || def.identity;
    if ((maker || partner) && (carries(t.name, label) || carries(t.name, (b && b.name) || label))) continue;
    def.identity = null;
    if (teamById[def.id] && teamById[def.id] !== def) teamById[def.id].identity = null;
  }
}
const ADDERS = [[car, carMod, ensureCar], [people, peopleMod, ensurePeople], [commercial, commercialMod, ensureCommercial]];

// The FIA's yearly note that the grid has room. One per season a team could first race in (state.teamEntryNote), with an id of
// its own so that it does not move the id counter of a career that never enters a team.
export function teamEntryNotice(state) {
  const can = teamEntry(state);
  if (!can.ok || state.teamEntryNote === can.season) return null;
  state.teamEntryNote = can.season;
  return S.inbox(state, { id: `m-entry-${can.season}`, from: 'FIA', cat: 'news', title: `The FIA will accept a twelfth team for ${can.season}`, link: { screen: 'newteam', params: null },
    body: `The grid has room for one more entry. A new team can be entered until the first session of the first race weekend of ${can.season}: you choose its name, its engine maker, its title partner and its livery, and whether you run it yourself or stay where you are.` });
}

/**
 * Enters the team. -> { ok, teamId, reason, errors?, money (as in previewTeam) }. Nothing changes unless ok is true.
 * Order: definition, registration, the team record, the departments (car, people, commercial), money, tables, notes, and the move if form.manage.
 */
export function foundTeam(state, form) {
  const pv = entryCheck(state, form);
  if (!pv.ok) return { ok: false, teamId: null, reason: pv.reason || 'The entry is not complete.', errors: pv.errors };
  const backup = JSON.stringify(state);
  try {
    return enterTeam(state, pv);
  } catch (e) {
    // put the career back exactly as it was
    const old = JSON.parse(backup);
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, old); syncTeams(state);
    if (STRICT) throw e;
    if (typeof console !== 'undefined') console.error('[foundTeam]', e);
    return { ok: false, teamId: null, reason: 'The entry could not be completed. Nothing has changed.' };
  }
}
function enterTeam(state, pv) {
  const def = JSON.parse(JSON.stringify(pv.def)); const id = def.id; const season = pv.season; const form = pv.form;
  const from = state.teamId; const winter = S.isOffseason(state); const me = teamName(state, from);
  const n = S.teamIds(state).length + 1;
  state.customTeams = [def]; registerTeam(def);
  state.teams[id] = {
    id, name: def.name, short: def.short, origName: def.name, color: def.color, color2: def.color2, isPlayer: false, custom: true, since: season,
    finance: { cash: 0, ledger: [], season: { income: {}, costs: {}, capSpend: 0 }, plan: null },
    form: { prestige: Math.round(0.55 * S.posScore(n, n) + 0.45 * HERITAGE_NEW), lastPos: n, seasons: 0, recent: [] },
  };
  const t = state.teams[id]; const ctx = { def, season, form };
  for (const [dep, mod, ensure] of ADDERS) {
    if (mod === commercialMod) seatMaker(state, id, ctx);
    const h = dep && typeof dep.onTeamAdded === 'function' ? dep.onTeamAdded : fn(mod, 'onTeamAdded');
    if (h) { try { h(state, id, ctx); } catch (e) { if (STRICT) throw e; if (typeof console !== 'undefined') console.error(`[${dep.id}.onTeamAdded]`, e); } }
    ensure(state, id, ctx);
  }
  // the definition says what the departments decided
  const eo = fn(carMod, 'engineOf'); const eg = eo ? eo(state, id) : null; const E = eg && PADDOCK.engineById ? PADDOCK.engineById[eg.id] : null;
  if (E) def.pu = E.pu || E.name;
  const cp = carPerf(state, id); for (const k of ['pace', 'reliability', 'power', 'aero', 'tyreWear']) if (Number.isFinite(cp[k])) def.perf[k] = Math.round(cp[k] * 10) / 10;
  def.drivers = lineup(state, id).slice();
  const tp = t.staff && t.staff.tp && state.staff && state.staff[t.staff.tp];
  def.principal = (tp && tp.name) || (form.manage ? state.manager.name : '');
  const ttl = (t.sponsors || []).find(d => d.tier === 'title' && !d.owner && d.source !== 'engine') || null;
  const bn = fn(commercialMod, 'brandName'); const titleName = ttl ? (bn && bn(ttl.brand)) || ttl.brand : null;
  def.sponsors = titleName ? [titleName] : [];
  // the brand the team is named after is the one the departments signed: its works maker or its title partner
  const worksOf = eg && eg.works && E ? E.brand : null;
  if (def.identity && def.identity !== worksOf && !(ttl && ttl.brand === def.identity)) def.identity = null;

  // money: a budget like the smallest real team, opening cash from the owners, prize money as the last team of the table
  const prof = S.teamProfile(id) || {}; const infl = S.inflation(season);
  const prize = S.prizeFor(n, season, id, n);
  const si = fn(commercialMod, 'sponsorIncome'); const sponsors = si ? si(state, id, season) || 0 : 0;
  const plan = planFinance(state, id, true, { season, prize, sponsors, works: worksOf && eg.funding > 0 ? eg.funding : 0 });
  const cash0 = Math.round((prof.cash0 != null ? prof.cash0 : 20e6) * infl / 1e5) * 1e5;
  S.income(state, id, cash0, { cat: 'funding', label: 'Founding capital from the owners' });
  const fee = typeof PADDOCK.entryFeeFor === 'function' ? PADDOCK.entryFeeFor(0, false, season - 2026) : 0.7e6;
  const money = { foundingCapital: cash0, entryFee: Math.round(fee), entryFeePaid: !winter, prizePaid: 0, operations: 0 };
  if (winter) { plan.prize = 0; plan.entry = season; }   // prize money starts with the season the team races in (the new season's plan sets it)
  else {
    // the season's payments made before the entry: prize money from March; the entry fee every team paid on 1 January
    const missed = S.yearOf(state.date) === season ? S.clamp(S.monthOf(state.date) - 2, 0, 10) : 0;
    if (missed > 0) { money.prizePaid = Math.round(plan.prize / 10 * missed); S.income(state, id, plan.prize / 10 * missed, { cat: 'prize', label: `Prize money, ${missed === 1 ? 'payment 1' : `payments 1 to ${missed}`} of 10` }); }
    S.charge(state, id, fee, { cat: 'entry', label: `FIA entry fee ${season}`, capped: false, force: true });
    // on the grid this season: rows in both tables
    state.standings.constructors[id] = { points: 0, wins: 0, podiums: 0 };
    for (const d of lineup(state, id)) state.standings.drivers[d] = { points: 0, wins: 0, podiums: 0, poles: 0, team: id };
    // entered with the first weekend already open: the weekend keeps no entry list (every session builds it from the career), so the
    // two cars are in from the first session; the team pays for the trip like the others did when the weekend opened
    const w = state.weekend; const ev = w ? entryOfWeekend(state) : null;
    if (w && ev) { money.operations = Math.round(plan.ops * (ev.sprint ? 1.08 : 1)); S.charge(state, id, plan.ops * (ev.sprint ? 1.08 : 1), { cat: 'operations', label: `Race operations: ${ev.name}`, capped: true, force: true }); }
  }
  t.form.base = { rel: staffEffect(state, id, 'reliability') };
  recTeam(state, id);
  state.teamEntryNote = season;

  // news and notes
  const drv = lineup(state, id).map(d => driverName(state, d)); const engName = eg ? eg.name : def.pu;
  const supply = worksOf ? `${def.short} is the works team of ${engName}, which enters Formula 1 with it${titleName ? `. ${titleName} is title partner` : ''}` : `${def.short} runs ${engName} power units${titleName ? ` with ${titleName} as title partner` : ''}`;
  const facts = `${supply}.${drv.length === 2 ? ` ${drv[0]} and ${drv[1]} drive.` : ''}`;
  S.log(state, `${def.name} joins Formula 1 in ${season} as the twelfth team`, facts);
  let share = '';
  if (winter) {
    const pos = S.constructorsPos(state, from); const was = S.prizeFor(pos, season, from, n - 1); const now = S.prizeFor(pos, season, from, n);
    share = ` Prize money is shared between ${n} teams from ${season}: ${me.short} is paid ${S.fmtMoney(now)} for ${S.ordinal(pos)} place instead of ${S.fmtMoney(was)}.`;
  } else share = ` Prize money is shared between ${n} teams from ${season + 1}.`;
  S.inbox(state, { from: 'FIA', cat: 'news', title: `Entry accepted: ${def.name} races from ${season}`, link: { screen: 'standings', params: null },
    body: `The FIA has accepted the entry. ${facts} ${form.manage ? (form.post === 'ceo' && tp ? `You run the team as chief executive, with ${tp.name} as team principal.` : 'You run the team.') : def.principal ? `${def.principal} runs the team.` : 'The team is run by the game.'} Qualifying with 24 cars drops seven in each of the first two parts.${form.manage ? '' : share}` });
  if (form.manage) {
    state.board.offers = [{ teamId: id, reason: 'approach', date: state.date }];
    if (form.post === 'ceo') state.manager.post = 'ceo'; else delete state.manager.post;      // Update 15: his role at the team he founded
    const r = BOARD.acceptOffer(state, id, { founded: true });
    if (!r.ok) throw new Error(r.reason || 'The move to the new team failed.');
    hook(state, 'onTeamChange', r.from, r.to);
    takeInvestment(state, r.to);
    const p = t.finance.plan;
    S.inbox(state, { from: 'Finance', cat: 'finance', title: `Budget for ${season}`, link: { screen: 'finance', params: null },
      body: `The owners have put in ${S.fmtMoney(cash0)} of founding capital and add ${S.fmtMoney(p.funding)} a year. Prize money for a new entry is that of the last place: ${S.fmtMoney(prize)}, paid in ten instalments from March ${season}.${sponsors > 0 ? ` Partners bring ${S.fmtMoney(sponsors)} in ${season}.` : ''}${worksOf && eg.funding ? ` ${eg.name} supplies the power unit at no charge and funds ${S.fmtMoney(eg.funding)} a year${p.worksCut ? `, so the owners put in ${S.fmtMoney(p.worksCut)} less` : ''}.` : ''} The cost cap is ${S.fmtMoney(S.costCap(season))}.` });
  }
  touch(state);
  const p = t.finance.plan;
  Object.assign(money, {
    openingCash: S.cash(state, id), ownerFunding: Math.round(p.funding || 0), prize: Math.round(prize), sponsors: Math.round(sponsors),
    budget: Math.round(p.budget || 0), capped: Math.round((p.overheads || 0) + (p.ops || 0) * state.calendar.length + (p.dev || 0)), costCap: S.costCap(season),
    engineFee: Math.round(engineFee(state, id) || 0), worksFunding: Math.round((eg && eg.works && eg.funding) || 0), ownersLess: Math.round(p.worksCut || 0), titleFee: ttl ? Math.round(ttl.value || 0) : 0, playerCash: 0,
    note: `The new team pays for everything from its own account. Nothing is taken from ${me.short}.${worksOf ? ` ${eg.name} supplies the power unit at no charge${eg.funding ? ` and funds ${S.fmtMoney(eg.funding)} a year${p.worksCut ? `, so the owners put in ${S.fmtMoney(p.worksCut)} less` : ''}` : ''}.` : ''}`,
  });
  return { ok: true, teamId: id, reason: '', money };
}

// ---------- records and hall of fame ----------
// Champions by season, career tables (real career totals up to 2025 plus everything since) and the manager's own record.
export function hallOfFame(state) {
  // Baseline: real totals to the end of 2025 (people.careerBase, built on world.js CAREER_2025). state.records.drivers holds everything
  // since, so base + records equals state.drivers[id].stats. season.js stats run into 2026 and are only a fallback without people.js.
  const ZERO = { titles: 0, wins: 0, podiums: 0, poles: 0, starts: 0 };
  const cb = fn(peopleMod, 'careerBase');
  const base = (id) => ({ ...ZERO, ...((cb ? cb(id) : driverById[id] && driverById[id].stats) || {}) });
  const known = cb && WORLD.CAREER_2025 ? Object.keys(WORLD.CAREER_2025) : DRIVERS.map(d => d.id);
  const ids = new Set([...Object.keys(state.records.drivers), ...known.filter((id) => { const b = base(id); return b.wins || b.titles; })]);
  const nameOf = (id) => { const j = !driverById[id] && !(state.drivers && state.drivers[id]) && fn(WORLD, 'juniorById') ? WORLD.juniorById(id) : null; return j ? `${j.first} ${j.last}` : driverName(state, id); };
  const drivers = [...ids].map((id) => {
    const b = base(id); const r = state.records.drivers[id] || { w: 0, p: 0, pl: 0, s: 0, t: 0, n: null };
    return { id, name: r.n || nameOf(id), titles: b.titles + r.t, wins: b.wins + r.w, podiums: b.podiums + r.p, poles: b.poles + r.pl, starts: b.starts + r.s, gameTitles: r.t, gameWins: r.w };
  });
  const by = (k) => drivers.filter(d => d[k] > 0).sort((a, b) => b[k] - a[k] || b.wins - a.wins).slice(0, 10);
  const teams = Object.entries(state.records.teams).map(([id, r]) => ({ id, name: teamName(state, id).short, titles: r.t, wins: r.w, podiums: r.p, poles: r.pl, points: r.pts }));
  return {
    // each title with the team it was won with (driverTeam, driverTeamName), not the champion's team today
    champions: state.history.map((h) => { const c = h.champions || {}; return { season: h.season, ...c, ...(c.driver ? { driverTeamName: c.driverTeamName || (c.driverTeam ? teamName(state, c.driverTeam).short : '') } : {}) }; }),
    drivers: { titles: by('titles'), wins: by('wins'), podiums: by('podiums'), poles: by('poles') },
    teams: teams.sort((a, b) => b.titles - a.titles || b.wins - a.wins || b.points - a.points),
    manager: { name: state.manager.name, ...state.records.manager, teams: state.manager.teamHistory.map(h => ({ ...h, name: teamName(state, h.teamId).short })),
      seasons: state.history.map(h => ({ season: h.season, ...h.teamSummary })) },
  };
}

// ---------- saving ----------
export const serialize = (state) => JSON.stringify(state);
// One line for the saves list (kept small: the server caps it at 2 KB).
// logo, color and color2 are added only when the player's team wears another identity than the real team (a look such as Gucci Racing
// Alpine): the title screen and the saves list are drawn from this line alone, without the career being loaded.
export function saveMeta(state) {
  const n = teamName(state, state.teamId); const next = S.nextRound(state);
  // a founded team has no static entry to fall back on: its colours and code always travel with the line
  const t = state.teams[state.teamId] || {}; const custom = !isRealTeam(state.teamId); const real = custom ? {} : teamById[state.teamId] || {}; const look = {};
  if (custom) {
    const d = S.teamDef(state, state.teamId); look.custom = true; if (d && d.code) look.code = d.code;
    // the three paints of the entry: the badge on the saves list is drawn from them, like the badge inside the career
    const lv = d && d.livery; const paints = lv ? [lv.base, lv.secondary, lv.accent] : [];
    if (paints.length === 3 && paints.every(x => HEX6.test(x || ''))) look.badge = paints;
    if (d && d.identity) look.identity = d.identity;   // the brand the team is named after: its logo is the badge
  }
  if (typeof t.logo === 'string' && t.logo && t.logo !== state.teamId) look.logo = t.logo;
  for (const k of ['color', 'color2']) if (typeof t[k] === 'string' && t[k] && t[k].toLowerCase() !== String(real[k] || '').toLowerCase()) look[k] = t[k];
  return { name: state.meta.name, manager: state.manager.name, teamId: state.teamId, team: n.short, season: state.season, date: state.date, phase: state.phase,
    round: state.round, rounds: state.calendar.length, next: next ? next.name : null, pos: S.constructorsPos(state, state.teamId), cash: S.cash(state, state.teamId), seasons: state.history.length, v: state.v, ...(state.manager.post === 'ceo' ? { post: 'ceo' } : {}), ...look };
}
export function migrate(state) {
  if (!state || state.game !== S.GAME_ID || !state.manager || !state.teams) throw new Error('That is not an F1 Manager 26 save.');
  if (!state.v) state.v = 1;
  if (!state.settings) state.settings = { ...DEFAULT_SETTINGS };
  else {
    // Careers saved while driving was an opt-in get the Drive choice once; turning it off in Settings afterwards sticks.
    const moved = state.settings.driveOffer === 2;
    state.settings = { ...DEFAULT_SETTINGS, ...state.settings };
    if (!moved) { state.settings.driveMode = true; state.settings.driveOffer = 2; }
  }
  if (!state.inbox) state.inbox = [];
  if (!state.history) state.history = [];
  if (!state.results) state.results = {};
  if (!state.results[state.season]) state.results[state.season] = [];
  if (!state.records) state.records = { drivers: {}, teams: {}, manager: { races: 0, wins: 0, podiums: 0, poles: 0, driverTitles: 0, constructorTitles: 0, seasons: 0 } };
  if (!state.meta) state.meta = { id: makeId(), created: Date.now(), updated: Date.now(), name: state.manager.name };
  if (!state.rng) S.seedRng(state);
  syncTeams(state);   // a founded team answers by id from here on (before the board and the departments look at it)
  if (!state.board) BOARD.initBoard(state);
  for (const id of S.teamIds(state)) { const t = state.teams[id]; if (!t.form) t.form = { prestige: 50, lastPos: 11, seasons: 0, recent: [] }; if (t.finance && !t.finance.plan) planFinance(state, id, false); }
  for (const dep of DEPARTMENTS) if (dep && typeof dep.migrate === 'function') dep.migrate(state);
  // first season of an older save: January and February join the season totals (see openingBooks)
  if (state.season === 2026 && !state.history.length) for (const id of S.teamIds(state)) { const f = state.teams[id].finance; if (f && f.plan && f.season && !f.season.pre && !state.teams[id].custom) openingBooks(state, id); }   // a team entered in the career keeps books from its first day
  applyGrants(state);
  teamEntryNotice(state);   // a career loaded while the entry window is open hears about it once
  state.v = VERSION;
  return state;
}
// A separate copy of the career under a new id and name (a second slot). The original is not touched.
export function copyCareer(state, name) {
  const c = JSON.parse(JSON.stringify(state)); const now = Date.now();
  c.meta = { ...c.meta, id: makeId(), created: now, updated: now, name: String(name || '').trim().slice(0, 40) || `${state.meta.name} copy`.slice(0, 40) };
  return c;
}
export function deserialize(text) {
  let state;
  try { state = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { throw new Error('The save file could not be read.'); }
  return migrate(state);
}
