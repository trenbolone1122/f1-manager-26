// F1 Manager 26 shared services (fm_core_engineer). A leaf module: it imports data only, so every department can import it.
// Pure logic, runs under Node 20 and in the browser. All functions take the plain JSON game state and mutate it in place.
//
// Who books what, so nothing is charged twice:
//   core        prize money (income, 'prize'), owner or works funding ('funding'), factory workforce and running costs ('overheads', capped),
//               race operations and freight per round ('operations', capped), FIA entry fee ('entry', not capped), board fines.
//   car         development and manufacturing ('development', 'manufacturing', capped), facilities ('facilities', not capped: capital),
//               engine supply ('engine', not capped).
//   people      driver salaries ('drivers', not capped), senior staff salaries ('staff'), severance, academy ('academy').
//   commercial  sponsor fees and bonuses (income, 'sponsors'), activation and hospitality costs ('commercial', not capped).
// Categories are free text: the finance screen groups by whatever cat it is given. CATS below is the list the shell knows labels for.
import { TEAMS, CALENDAR, RULES, teamById, CUSTOM_TEAM_ID } from '../data/season.js';

import * as PADDOCK from '../data/paddock.js';

const RULES_FIN = PADDOCK.RULES_FIN || {};
const TEAM_PROFILE = PADDOCK.TEAM_PROFILE || {};
export const INFLATION = 0.03;   // yearly growth of the cost cap and of running costs once the published figures run out

export const GAME_ID = 'f1-manager-26';
export const START_DATE = '2026-02-16';
export const CATS = {
  income: { prize: 'Prize money', sponsors: 'Sponsors', funding: 'Owner funding', engine: 'Works engine funding', transfers: 'Transfers', other: 'Other income' },
  costs: { overheads: 'Workforce and factory', operations: 'Race operations', development: 'Car development', manufacturing: 'Manufacturing', facilities: 'Facilities',
    engine: 'Engine supply', drivers: 'Driver salaries', staff: 'Senior staff', academy: 'Academy', commercial: 'Partner servicing', entry: 'Entry fee', severance: 'Severance', central: 'Travel, marketing and central costs', fines: 'Fines', dividend: 'Dividend to the owners', other: 'Other costs' },
};
const AI_CASH_FLOOR = -60e6;   // rival teams may run this deep into the red before a charge is refused
const LEDGER_MAX = 600;        // entries kept for the player's team within a season (rolled up at rollover)
const INBOX_MAX = 160;         // read, non-decision messages beyond this are dropped oldest first

// ---------- small maths ----------
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const round = (x, step = 1) => Math.round(x / step) * step;

// ---------- deterministic random numbers ----------
// state.rng = { seed, n: { [stream]: count } }. Each stream is its own sequence, so a department drawing more or fewer numbers
// never changes what another department gets. The value is a hash of (seed, stream, count): nothing but two integers is saved.
const strHashCache = new Map();
function strHash(s) {
  let h = strHashCache.get(s);
  if (h !== undefined) return h;
  h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h >>>= 0;
  if (strHashCache.size > 5000) strHashCache.clear();
  strHashCache.set(s, h);
  return h;
}
function mix(a, b) {
  let h = (a ^ Math.imul(b + 0x9E3779B9, 0x85EBCA6B)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x21F0AAAD); h ^= h >>> 15; h = Math.imul(h, 0x735A2D97); h ^= h >>> 15;
  return h >>> 0;
}
export function seedRng(state, seed) {
  state.rng = { seed: (seed == null ? Math.floor(Math.random() * 4294967296) : seed) >>> 0, n: {} };
  return state.rng;
}
export function rand(state, stream = 'main') {
  const r = state.rng || seedRng(state);
  const n = (r.n[stream] = (r.n[stream] || 0) + 1);
  return mix(mix(r.seed, strHash(stream)), n) / 4294967296;
}
export const randInt = (state, stream, lo, hi) => lo + Math.floor(rand(state, stream) * (hi - lo + 1));   // inclusive
export const randRange = (state, stream, lo, hi) => lo + (hi - lo) * rand(state, stream);
export function randGauss(state, stream, mean = 0, sd = 1) {
  const u = Math.max(1e-12, rand(state, stream)); const v = rand(state, stream);
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const pick = (state, stream, arr) => (arr && arr.length ? arr[Math.floor(rand(state, stream) * arr.length)] : undefined);
export const chance = (state, stream, p) => rand(state, stream) < p;
// Weighted pick: items with weight(item) >= 0. Returns undefined when every weight is zero.
export function pickWeighted(state, stream, arr, weight) {
  let total = 0; const w = arr.map((x) => { const v = Math.max(0, +weight(x) || 0); total += v; return v; });
  if (!(total > 0)) return undefined;
  let x = rand(state, stream) * total;
  for (let i = 0; i < arr.length; i++) { x -= w[i]; if (x < 0) return arr[i]; }
  return arr[arr.length - 1];
}
// A seed for a one-off simulation (a session, a negotiation), stable for the same state and key.
export const seedFor = (state, ...parts) => mix((state.rng && state.rng.seed) || 1, strHash(parts.join('|')));
// Short unique id inside this save, for messages, deals, projects: uid(state, 'deal') -> 'deal-1f'.
export function uid(state, prefix = 'id') {
  const r = state.rng || seedRng(state);
  r.uid = (r.uid || 0) + 1;
  return `${prefix}-${r.uid.toString(36)}`;
}

// ---------- dates (ISO strings in, ISO strings out; no Date objects in state) ----------
const MS = 86400000;
const toMs = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const pad = (n) => (n < 10 ? '0' + n : '' + n);
const iso = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
export const addDays = (date, n) => iso(toMs(date) + Math.round(n) * MS);
export const daysBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / MS);   // b - a
export const yearOf = (date) => +date.slice(0, 4);
export const monthOf = (date) => +date.slice(5, 7);
export const dayOf = (date) => +date.slice(8, 10);
export const weekday = (date) => new Date(toMs(date)).getUTCDay();   // 0 = Sunday
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// fmtDate('2026-03-08') -> '8 Mar 2026'; { year: false } -> '8 Mar'; { day: true } -> 'Sun 8 Mar 2026'
export function fmtDate(date, { year = true, day = false } = {}) {
  if (!date) return '';
  return `${day ? DAYS[weekday(date)] + ' ' : ''}${dayOf(date)} ${MONTHS[monthOf(date) - 1]}${year ? ' ' + yearOf(date) : ''}`;
}
// fmtMoney(12400000) -> '$12.4M', 850000 -> '$850K', 1250000000 -> '$1.25B', -3200000 -> '-$3.2M'. { sign: true } adds '+' to gains.
export function fmtMoney(n, { sign = false } = {}) {
  n = Math.round(+n || 0);
  const a = Math.abs(n); const pre = n < 0 ? '-' : sign && n > 0 ? '+' : '';
  const trim = (x, dp) => { const s = x.toFixed(dp); return dp ? s.replace(/\.?0+$/, '') : s; };
  if (a >= 999.5e6) return `${pre}$${trim(a / 1e9, 2)}B`;
  if (a >= 99.95e6) return `${pre}$${Math.round(a / 1e6)}M`;
  if (a >= 999.5e3) return `${pre}$${trim(a / 1e6, 1)}M`;
  if (a >= 1e3) return `${pre}$${Math.round(a / 1e3)}K`;
  return `${pre}$${a}`;
}
export const ordinal = (n) => { const v = n % 100; return n + (v > 10 && v < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };

// ---------- teams ----------
export const teamIds = (state) => Object.keys(state.teams || {});
// The definition of a team: a founded team's lives in the career (state.customTeams), a real team's in the season data.
export const teamDef = (state, id) => ((state && Array.isArray(state.customTeams) && state.customTeams.find(d => d && d.id === id)) || teamById[id] || null);
// A founded team is on the grid from its first racing season (team.since). Before that it exists (people, partners, a car being
// built) but is in no table of the season being raced or just finished.
export const onGrid = (state, id) => { const t = state.teams && state.teams[id]; return !!t && !(t.since > state.season); };
export const gridIds = (state) => teamIds(state).filter(id => onGrid(state, id));
export const isPlayer = (state, teamId) => teamId === state.teamId;
export const playerTeam = (state) => state.teams[state.teamId];

// ---------- season and calendar ----------
export const isOffseason = (state) => state.phase === 'offseason';
export const isPreseason = (state) => state.phase === 'preseason';
export function nextRound(state) {
  if (!state.calendar || state.phase === 'offseason') return null;
  return state.calendar[state.round] || null;
}
// Whole days from today to race day of the next round (0 on race day). null when the season is over.
export function daysToNextRound(state) {
  const r = nextRound(state);
  return r ? daysBetween(state.date, r.date) : null;
}
export const roundsDone = (state) => Math.min(state.round || 0, (state.calendar || []).length);
export const roundsLeft = (state) => Math.max(0, (state.calendar || []).length - (state.round || 0));
export const seasonProgress = (state) => { const n = (state.calendar || []).length; return n ? clamp((state.round || 0) / n, 0, 1) : 0; };

// ---------- financial rules (paddock.js when present) ----------
const lastOf = (obj, season) => {
  if (!obj || typeof obj !== 'object') return undefined;
  if (obj[season] != null) return obj[season];
  const ys = Object.keys(obj).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!ys.length) return undefined;
  let y = ys[0]; for (const k of ys) if (k <= season) y = k;
  return obj[y];
};
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : v && typeof v === 'object' && typeof v.value === 'number' ? v.value : undefined);
// Cost cap of a season. Published years come from paddock.js; later years grow with inflation.
export function costCap(season) {
  const table = RULES_FIN.costCap;
  if (table && typeof table === 'object') {
    if (num(table[season])) return num(table[season]);
    const ys = Object.keys(table).map(Number).filter(Number.isFinite).sort((x, y) => x - y);
    if (ys.length) { const y = ys[ys.length - 1]; if (season > y) return Math.round(num(table[y]) * Math.pow(1 + INFLATION, season - y) / 5e5) * 5e5; return num(lastOf(table, season)); }
  }
  return num(RULES_FIN.costCap) || RULES.costCapUSD || 215e6;
}
// Growth factor of everyday costs since 2026 (workforce, freight, entry fees).
export const inflation = (season) => Math.pow(1 + INFLATION, Math.max(0, season - 2026));
// Estimated prize money paid during `seasonPaid` for finishing `pos` (1..11) the season before. teamId adds that team's historic payments.
// teams: how many teams share the pool in the season it is paid. With 12 the pool is the same size: the twelfth place is paid
// LAST_SHARE of the eleventh and every position gives up the same share to make room for it.
const PRIZE_FALLBACK = [156e6, 146e6, 137e6, 127e6, 118e6, 108e6, 99e6, 89e6, 80e6, 70e6, 60e6];
const LAST_SHARE = 0.9;
export function prizeFor(pos, seasonPaid = 2027, teamId = null, teams = 11) {
  if (teams > 11) {
    const w = []; for (let k = 1; k <= 11; k++) w.push(prizeFor(k, seasonPaid, null, 11));
    w.push(w[10] * LAST_SHARE);
    const sum11 = w.slice(0, 11).reduce((a, b) => a + b, 0); const i12 = clamp(Math.round(pos) || 12, 1, 12);
    const money = Math.round(w[i12 - 1] * sum11 / (sum11 + w[11]) / 1e5) * 1e5;
    const fixed = teamId ? prizeFor(Math.min(i12, 11), seasonPaid, teamId, 11) - w[Math.min(i12, 11) - 1] : 0;
    return money + fixed;
  }
  const i = clamp(Math.round(pos) || 11, 1, 11);
  if (typeof PADDOCK.prizeForPosition === 'function') {
    let money = PADDOCK.prizeForPosition(i, seasonPaid, 11);
    // the fixed columns a team is paid whatever the result
    const fixed = teamId && typeof PADDOCK.prizeForTeam === 'function' ? PADDOCK.prizeForTeam(teamId, i, seasonPaid, 11) - money : 0;
    // The published pool ends in 2027. After that the paddock estimate grows it faster than the cost cap and running costs, which over a
    // long career leaves every team with more money than it can spend. From the last published year, position money moves with inflation.
    const P = PADDOCK.RULES_FIN && PADDOCK.RULES_FIN.prize; const years = P && P.pool ? Object.keys(P.pool).map(Number).filter(Number.isFinite) : [];
    if (years.length && P.poolGrowth > INFLATION) {
      const first = Math.min(...years), lastPub = Math.max(...years);
      if (seasonPaid > lastPub) {
        const est = P.pool[first] * Math.pow(1 + P.poolGrowth, seasonPaid - first);
        const want = P.pool[lastPub] * Math.pow(1 + INFLATION, seasonPaid - lastPub);
        if (est > want) money = Math.round(money * want / est / 1e5) * 1e5;
      }
    }
    return money + fixed;
  }
  return Math.round(PRIZE_FALLBACK[i - 1] * Math.pow(1.05, Math.max(0, seasonPaid - 2027)));
}
// A founded team is sized like the smallest real team (budget, opening cash, what its owners put in). It has no past: no prize
// money for 2025, no constructors' position. Facilities are those of a new operation.
let NEW_TEAM = null;
function newTeamProfile() {
  if (NEW_TEAM) return NEW_TEAM;
  const small = Object.values(TEAM_PROFILE).filter(p => p && p.budget > 0).sort((a, b) => a.budget - b.budget)[0] || { budget: 215e6, cash0: 20e6, ownerFunding: 65e6 };
  const F = (level) => ({ level, basis: 'New operation.' });
  NEW_TEAM = { budget: small.budget, cash0: small.cash0, ownerFunding: small.ownerFunding, owner: 'Founding investors', works: false, custom: true,
    prize2025: null, constructors2025: null, points2025: 0, staffCount: small.staffCount || 400, expectation: 12, objective: 'Finish the season.',
    facilities: { factory: F(2), design: F(2), windTunnel: F(2), simulator: F(2), dyno: F(2), pitCrew: F(2), academy: F(1), hospitality: F(2) }, est: true, notes: 'A new entry.', sources: [] };
  return NEW_TEAM;
}
export const teamProfile = (teamId) => TEAM_PROFILE[teamId] || (teamId === CUSTOM_TEAM_ID || (teamById[teamId] && teamById[teamId].custom) ? newTeamProfile() : null);

// ---------- money ----------
function fin(state, teamId) {
  const t = state.teams[teamId];
  if (!t) throw new Error(`Unknown team ${teamId}`);
  if (!t.finance) t.finance = { cash: 0, ledger: [], season: { income: {}, costs: {}, capSpend: 0 } };
  const f = t.finance;
  if (!f.season) f.season = { income: {}, costs: {}, capSpend: 0 };
  if (!f.ledger) f.ledger = [];
  return f;
}
export const cash = (state, teamId = state.teamId) => fin(state, teamId).cash;
export const capSpend = (state, teamId = state.teamId) => fin(state, teamId).season.capSpend || 0;
// Capped costs the team is already committed to for the rest of this season: workforce and factory each month, race operations each round.
// game.js keeps the yearly figures in team.finance.plan.
export function capCommitted(state, teamId = state.teamId) {
  const p = fin(state, teamId).plan; if (!p) return 0;
  const monthsLeft = Math.max(0, 12 - monthOf(state.date)) * (yearOf(state.date) === state.season ? 1 : 0);
  const racesLeft = isOffseason(state) ? 0 : Math.max(0, (state.calendar || []).length - (state.round || 0) - (state.weekend ? 1 : 0));
  return Math.round((p.overheads || 0) / 12 * monthsLeft + (p.ops || 0) * racesLeft);
}
// Dollars the team can still choose to spend under this season's cost cap, after the committed running costs.
// A one-off allowance on top of one season's cost cap for one team: state.capBonus = { season, teamId, amount }. It ends with that season.
export const capBonus = (state, teamId = state.teamId) => { const b = state.capBonus; return b && b.season === state.season && b.teamId === teamId ? (b.amount || 0) : 0; };
// The cost cap that applies to this team this season: the published cap plus any one-off allowance.
export const capLimit = (state, teamId = state.teamId) => costCap(state.season) + capBonus(state, teamId);
export const capRoom = (state, teamId = state.teamId) => capLimit(state, teamId) - capSpend(state, teamId) - capCommitted(state, teamId);
// Price factor on car projects (upgrades, reliability work, next year's research; design and build): every team, the player's and
// the rivals', pays 35% less than the list price. A career-season with a cost cap allowance keeps the list price for the whole
// grid: the allowance is the help for that year, and the player and the rivals always pay the same prices.
export const DEV_DISCOUNT = 0.35;
export const devCostK = (state, teamId = state.teamId) => { const b = state.capBonus; return b && b.season === state.season && b.amount ? 1 : 1 - DEV_DISCOUNT; };
export const canAfford = (state, teamId, amount) => cash(state, teamId) - amount >= (isPlayer(state, teamId) ? 0 : AI_CASH_FLOOR);
// Why a charge would be refused: { ok, reason: null | 'cash' | 'cap', short /* dollars missing */ }.
export function chargeCheck(state, teamId, amount, { capped = true } = {}) {
  amount = Math.max(0, Math.round(amount));
  if (capped) { const room = capRoom(state, teamId); if (amount > room) return { ok: false, reason: 'cap', short: amount - room }; }
  if (!canAfford(state, teamId, amount)) return { ok: false, reason: 'cash', short: amount - (cash(state, teamId) - (isPlayer(state, teamId) ? 0 : AI_CASH_FLOOR)) };
  return { ok: true, reason: null, short: 0 };
}
function book(state, teamId, amount, cat, label, capped) {
  const f = fin(state, teamId);
  f.cash += amount;
  const side = amount >= 0 ? f.season.income : f.season.costs;
  side[cat] = (side[cat] || 0) + Math.abs(amount);
  if (capped && amount < 0) f.season.capSpend = (f.season.capSpend || 0) - amount;
  if (isPlayer(state, teamId)) {
    // one line per day, category and label: repeated small charges on a day merge into it
    const last = f.ledger[f.ledger.length - 1];
    if (last && last.date === state.date && last.cat === cat && last.label === label && !!last.capped === !!capped && (last.amount < 0) === (amount < 0)) last.amount += amount;
    else f.ledger.push({ date: state.date, amount, cat, label, capped: !!capped });
    if (f.ledger.length > LEDGER_MAX) f.ledger.splice(0, f.ledger.length - LEDGER_MAX);
  }
}
// Spend money. Returns false and changes nothing when the team cannot pay or (capped) the cost cap has no room.
// { force: true } books the cost regardless: for payments that are owed whatever the bank balance says (salaries, fines).
export function charge(state, teamId, amount, { cat = 'other', label = '', capped = true, force = false } = {}) {
  amount = Math.max(0, Math.round(amount));
  if (!amount) return true;
  if (!force && !chargeCheck(state, teamId, amount, { capped }).ok) return false;
  book(state, teamId, -amount, cat, label || CATS.costs[cat] || cat, capped);
  return true;
}
export function income(state, teamId, amount, { cat = 'other', label = '' } = {}) {
  amount = Math.max(0, Math.round(amount));
  if (!amount) return;
  book(state, teamId, amount, cat, label || CATS.income[cat] || cat, false);
}
// Hand back part of an earlier capped charge (a cancelled project). Lowers the cap spend as well.
export function refund(state, teamId, amount, { cat = 'other', label = '', capped = true } = {}) {
  amount = Math.max(0, Math.round(amount));
  if (!amount) return;
  const f = fin(state, teamId);
  f.cash += amount;
  f.season.costs[cat] = Math.max(0, (f.season.costs[cat] || 0) - amount);
  if (capped) f.season.capSpend = Math.max(0, (f.season.capSpend || 0) - amount);
  if (isPlayer(state, teamId)) f.ledger.push({ date: state.date, amount, cat, label: label || 'Refund', capped: !!capped });
}
// What is left of the season's car budget (development plus manufacturing) that game.js planned for this team. Rival teams size their
// development by this, not by cap room: a small team has cap room it cannot afford to use.
export function devBudgetLeft(state, teamId = state.teamId) {
  const f = fin(state, teamId); const p = f.plan; if (!p) return Math.max(0, capRoom(state, teamId));
  const c = f.season.costs;
  return Math.max(0, Math.min(capRoom(state, teamId), (p.dev || 0) + capBonus(state, teamId) - (c.development || 0) - (c.manufacturing || 0)));
}
export const seasonIncome = (state, teamId = state.teamId) => Object.values(fin(state, teamId).season.income).reduce((a, b) => a + b, 0);
export const seasonCosts = (state, teamId = state.teamId) => Object.values(fin(state, teamId).season.costs).reduce((a, b) => a + b, 0);

// ---------- inbox ----------
// decision: true makes Continue stop until the player has opened the message. Returns the message.
// `id` is for a note that must not move the id counter (one that reaches careers saved by an older build on load).
export function inbox(state, { from = '', cat = 'news', title, body = '', decision = false, link = null, id = null } = {}) {
  if (!state.inbox) state.inbox = [];
  const msg = { id: id || uid(state, 'm'), date: state.date, from, cat, title: String(title || ''), body: String(body || ''), read: false, decision: !!decision, link: link || null };
  state.inbox.push(msg);
  if (state.inbox.length > INBOX_MAX) {
    // oldest first: read messages, then unread news, then anything that is not a pending decision
    let over = state.inbox.length - INBOX_MAX;
    for (const test of [(m) => m.read, (m) => m.cat === 'news', (m) => !m.decision]) {
      if (over <= 0) break;
      state.inbox = state.inbox.filter((m) => { if (over > 0 && m !== msg && test(m)) { over--; return false; } return true; });
    }
  }
  return msg;
}
// A paddock news line (cat 'news', never a decision).
export const log = (state, text, body = '') => inbox(state, { from: 'Paddock', cat: 'news', title: text, body });
export const unread = (state) => (state.inbox || []).filter(m => !m.read).length;
export const pendingDecision = (state) => (state.inbox || []).find(m => m.decision && !m.read) || null;
export function markRead(state, id) { const m = (state.inbox || []).find(x => x.id === id); if (m) m.read = true; return m || null; }

// ---------- standings and prestige ----------
const ORDER_2025 = Object.fromEntries(TEAMS.map((t, i) => [t.id, i + 1]));
const lastPos = (state, teamId) => {
  const f = state.teams[teamId] && state.teams[teamId].form;
  return (f && f.lastPos) || (TEAM_PROFILE[teamId] && TEAM_PROFILE[teamId].constructors2025) || ORDER_2025[teamId] || Math.max(11, teamIds(state).length);
};
// Constructors' order right now: points, then wins, podiums, best finish this season, and last season's position while nobody has scored.
export function constructorsOrder(state) {
  const c = (state.standings && state.standings.constructors) || {};
  return gridIds(state).map(id => ({ id, ...(c[id] || { points: 0, wins: 0, podiums: 0 }) })).sort((a, b) =>
    (b.points || 0) - (a.points || 0) || (b.wins || 0) - (a.wins || 0) || (b.podiums || 0) - (a.podiums || 0) || (a.best || 99) - (b.best || 99) || lastPos(state, a.id) - lastPos(state, b.id));
}
// Position 1..n this season, or the final position of a past season from state.history. A team not on the grid yet is last.
export function constructorsPos(state, teamId, season) {
  if (season != null && season !== state.season) {
    const h = (state.history || []).find(x => x.season === season);
    const row = h && h.table && h.table.constructors && h.table.constructors.find(r => r.id === teamId);
    if (row) return row.pos;
    if (season === 2025) return (TEAM_PROFILE[teamId] && TEAM_PROFILE[teamId].constructors2025) || lastPos(state, teamId);
    return lastPos(state, teamId);
  }
  const i = constructorsOrder(state).findIndex(r => r.id === teamId);
  return i < 0 ? teamIds(state).length : i + 1;
}
export function driversOrder(state) {
  const d = (state.standings && state.standings.drivers) || {};
  return Object.keys(d).map(id => ({ id, ...d[id] })).sort((a, b) =>
    (b.points || 0) - (a.points || 0) || (b.wins || 0) - (a.wins || 0) || (b.podiums || 0) - (a.podiums || 0) || (a.best || 99) - (b.best || 99) || (a.id < b.id ? -1 : 1));
}
export function driversPos(state, driverId) { const i = driversOrder(state).findIndex(r => r.id === driverId); return i < 0 ? null : i + 1; }
// 0..100. A slow-moving stature (team.form.prestige: history and recent seasons) blended with this season's form as it builds.
export const posScore = (pos, n = 11) => clamp(100 - (pos - 1) * (88 / Math.max(1, n - 1)), 0, 100);   // 1st = 100, last = 12
export function prestige(state, teamId) {
  const t = state.teams[teamId]; if (!t) return 50;
  const n = Math.max(11, gridIds(state).length);
  const base = t.form && typeof t.form.prestige === 'number' ? t.form.prestige : posScore(lastPos(state, teamId), n);
  if (!onGrid(state, teamId)) return Math.round(clamp(base, 0, 100));
  const w = 0.3 * seasonProgress(state) * (state.phase === 'preseason' ? 0 : 1);
  return Math.round(clamp(base * (1 - w) + posScore(constructorsPos(state, teamId), n) * w, 0, 100));
}
