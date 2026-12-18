// People department, shared helpers (fm_people_dept). Pure logic: Node 20 and browser, no DOM.
// Everything here reads the plain JSON game state. Data comes from season.js (race and reserve drivers) and world.js (juniors, staff, contracts).
import { retryImport } from '../../retry-import.js';
import { DRIVERS, TEAMS, driverById, teamById } from '../../data/season.js';
import * as S from '../services.js';
import * as CAR from '../car.js';

// world.js and paddock.js are written by the researchers during the build. A missing file must not stop the game from loading.
let WORLD = {};
try { WORLD = await retryImport('../../data/world.js', import.meta.url); } catch (e) { WORLD = {}; }
let PADDOCK = {};
try { PADDOCK = await retryImport('../../data/paddock.js', import.meta.url); } catch (e) { PADDOCK = {}; }

export const JUNIORS = WORLD.JUNIORS || [];
export const STAFF = WORLD.STAFF || [];
export const DRIVER_CONTRACTS = WORLD.DRIVER_CONTRACTS || {};
export const BACKGROUNDS = WORLD.BACKGROUNDS || [];
export const DRIVER_WET = WORLD.DRIVER_WET || {};
export const RULES_FIN = PADDOCK.RULES_FIN || {};
export const juniorById = Object.fromEntries(JUNIORS.map((j) => [j.id, j]));

// Career totals at the start of the game (16 Feb 2026): Grands Prix up to the end of 2025. season.js `stats` run to Round 20 of 2026,
// which the career then simulates again, so they are not the baseline. world.js CAREER_2025 is keyed by driver id; a driver of
// season.js without an entry made his debut in 2026 and starts on zero. Juniors and free agents keep the totals of their world.js row.
export const CAREER_2025 = WORLD.CAREER_2025 || null;
const STAT_KEYS = ['titles', 'wins', 'podiums', 'poles', 'starts'];
const statRow = (x) => {
  const o = {};
  STAT_KEYS.forEach((k, i) => { const v = Array.isArray(x) ? x[i] : x && x[k]; o[k] = Number.isFinite(v) && v > 0 ? Math.round(v) : 0; });
  return o;
};
// What the data files said before CAREER_2025 existed (used once, to rebase older saves).
export function careerBefore(id) {
  const b = driverById[id]; if (b) return statRow(b.stats);
  const j = juniorById[id]; return statRow(j || null);
}
export function careerBase(id) {
  if (CAREER_2025 && CAREER_2025[id]) return statRow(CAREER_2025[id]);
  if (CAREER_2025 && driverById[id]) return statRow(null);
  return careerBefore(id);
}
export { DRIVERS, TEAMS, driverById, teamById, S };

export const STREAM = 'people';
export const clamp = S.clamp;
export const r1 = (x) => Math.round(x * 10) / 10;
export const roundTo = (x, step) => Math.round(x / step) * step;
// Money rounded the way contracts are written: $50K steps under $2M, $100K to $10M, $250K above.
export const roundMoney = (x) => (x < 2e6 ? Math.max(50e3, roundTo(x, 50e3)) : x < 10e6 ? roundTo(x, 100e3) : roundTo(x, 250e3));

// Stable hash of a string to [0,1). Used for traits that must not change between loads (helmet colours, scouting error).
export function hash01(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export function ageOn(born, date) {
  if (!born || !date) return 0;
  let a = +date.slice(0, 4) - +born.slice(0, 4);
  if (date.slice(5) < born.slice(5)) a--;
  return a;
}
export const age = (state, p) => ageOn(p && p.born, state.date);

// ---------- cross-department access (the car department may still be a stub) ----------
export const facilityEffect = (state, teamId, key) => {
  if (teamId && typeof CAR.facilityEffect === 'function') { const v = CAR.facilityEffect(state, teamId, key); if (typeof v === 'number' && isFinite(v)) return v; }
  return 1;
};
export const facilityLevel = (state, teamId, id) => {
  if (teamId && typeof CAR.facilityLevel === 'function') { const v = CAR.facilityLevel(state, teamId, id); if (typeof v === 'number' && isFinite(v)) return v; }
  const t = state.teams && state.teams[teamId];
  const f = t && t.facilities && t.facilities[id];
  if (f && typeof f.level === 'number') return f.level;
  const p = PADDOCK.TEAM_PROFILE && PADDOCK.TEAM_PROFILE[teamId];
  const v = p && p.facilities && p.facilities[id];
  return typeof v === 'number' ? v : v && typeof v.level === 'number' ? v.level : 3;
};
export const carPace = (state, teamId) => {
  if (typeof CAR.carPerf === 'function') { try { const p = CAR.carPerf(state, teamId); if (p && typeof p.pace === 'number') return p.pace; } catch (e) { /* not ready */ } }
  const t = teamById[teamId];
  return t && t.perf ? t.perf.pace : 75;
};

// How attractive a team is to people, 0..100: half stature, half how fast the car is right now.
// Remembered per day and round, because the market asks thousands of times (a cache only, never saved).
const appealMemo = new WeakMap();
export function teamAppeal(state, teamId) {
  if (!teamId || !state.teams[teamId]) return 0;
  const stamp = `${state.date}|${state.round}|${state.season}|${state.teamId}`;
  let m = appealMemo.get(state); if (!m || m.stamp !== stamp) { m = { stamp, v: {} }; appealMemo.set(state, m); }
  if (m.v[teamId] != null) return m.v[teamId];
  const car = clamp((carPace(state, teamId) - 55) / 45 * 100, 0, 100);
  return (m.v[teamId] = Math.round(0.5 * S.prestige(state, teamId) + 0.5 * car));
}
export const teamLabel = (state, teamId) => { const t = state.teams[teamId]; return t ? (t.short || t.name || teamId) : ''; };

// Manager background perks: BACKGROUNDS[].effects, keys read with a default of 1.
export function perk(state, ...keys) {
  const b = BACKGROUNDS.find((x) => x.id === (state.manager && state.manager.background));
  const e = (b && b.effects) || {};
  for (const k of keys) if (typeof e[k] === 'number') return e[k];
  return 1;
}

// ---------- drivers: values ----------
// Open-market salary for a race seat, from overall rating (the scale of season.js). 97 is about $60M, 90 about $17M, 82 about $4M, 74 about $1M.
export function marketSalary(overall, { titles = 0, years = 28 } = {}) {
  let v = 1e6 * Math.exp((overall - 74) * 0.178);
  v *= 1 + Math.min(0.4, titles * 0.08);
  if (years >= 38) v *= 0.85;
  return clamp(v, 250e3, 80e6);
}
export const reserveSalary = (overall) => clamp(marketSalary(overall) * 0.15, 150e3, 2.5e6);
// What a driver thinks he deserves: 0 (happy with any seat) to 100 (title contender only).
export const ambition = (overall) => clamp((overall - 70) * 3.3, 0, 100);
// The standard a team of this appeal expects from a race driver.
export const teamStandard = (appeal) => 76 + appeal * 0.16;

// ---------- helmets for drivers that season.js has no design for ----------
const NATION = {
  gb: ['#1F3A93', '#D7202A', '#FFFFFF'], fr: ['#1E46C8', '#E3262B', '#FFFFFF'], it: ['#0B8E3F', '#E3262B', '#FFFFFF'], de: ['#111111', '#D7202A', '#FFCE00'],
  es: ['#D7202A', '#FFC72C', '#D7202A'], nl: ['#F36C21', '#1E46C8', '#FFFFFF'], be: ['#111111', '#FFD21F', '#E3262B'], br: ['#0B8E3F', '#FFD21F', '#1E46C8'],
  ar: ['#74ACDF', '#FFFFFF', '#F6B40E'], us: ['#1E3A8A', '#D7202A', '#FFFFFF'], mx: ['#0B6E4F', '#D7202A', '#FFFFFF'], ca: ['#D7202A', '#FFFFFF', '#D7202A'],
  au: ['#0B6E4F', '#FFC72C', '#1E3A8A'], nz: ['#111111', '#C0C5CC', '#FFFFFF'], jp: ['#FFFFFF', '#D7202A', '#111111'], cn: ['#D7202A', '#FFD21F', '#D7202A'],
  th: ['#1E3A8A', '#D7202A', '#FFFFFF'], in: ['#F28C28', '#0B8E3F', '#FFFFFF'], fi: ['#FFFFFF', '#1E4FA8', '#FFFFFF'], se: ['#1E5AA8', '#FFD21F', '#1E5AA8'],
  dk: ['#C8102E', '#FFFFFF', '#C8102E'], no: ['#BA0C2F', '#00205B', '#FFFFFF'], ch: ['#D7202A', '#FFFFFF', '#D7202A'], at: ['#D7202A', '#FFFFFF', '#D7202A'],
  mc: ['#D7202A', '#FFFFFF', '#D7202A'], pl: ['#FFFFFF', '#DC143C', '#FFFFFF'], cz: ['#11457E', '#D7141A', '#FFFFFF'], ie: ['#169B62', '#FF883E', '#FFFFFF'],
  pt: ['#0B6E4F', '#D7202A', '#FFD21F'], ee: ['#0072CE', '#111111', '#FFFFFF'], bg: ['#FFFFFF', '#00966E', '#D62612'], co: ['#FFD21F', '#1E3A8A', '#D7202A'],
  py: ['#D7202A', '#1E3A8A', '#FFFFFF'], pe: ['#D7202A', '#FFFFFF', '#D7202A'], kr: ['#FFFFFF', '#CD2E3A', '#0047A0'], ae: ['#0B8E3F', '#D7202A', '#111111'],
  il: ['#FFFFFF', '#0038B8', '#FFFFFF'], bb: ['#00267F', '#FFC726', '#111111'], ua: ['#0057B7', '#FFD700', '#0057B7'], tr: ['#E30A17', '#FFFFFF', '#E30A17'],
  sg: ['#EF3340', '#FFFFFF', '#EF3340'], ph: ['#0038A8', '#CE1126', '#FCD116'], id: ['#D7202A', '#FFFFFF', '#D7202A'], my: ['#010066', '#CC0001', '#FFCC00'],
  za: ['#007749', '#FFB81C', '#111111'], ro: ['#002B7F', '#FCD116', '#CE1126'], hu: ['#CE2939', '#477050', '#FFFFFF'], gr: ['#0D5EAF', '#FFFFFF', '#0D5EAF'],
  ru: ['#FFFFFF', '#0039A6', '#D52B1E'], lt: ['#FDB913', '#006A44', '#C1272D'], lv: ['#9E3039', '#FFFFFF', '#9E3039'],
};
// Shell colours that suit any accent pair: whites, near blacks, deep and bright solids. Kept short on purpose.
const SHELLS = ['#F4F5F7', '#15171C', '#FFFFFF', '#101B3B', '#E9ECEF', '#1B1E26', '#F2F2F2', '#0E2A47'];
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255; };
const near = (a, b) => Math.abs(lum(a) - lum(b)) < 0.12 && a.slice(1, 3) === b.slice(1, 3);
export function helmetFor(d) {
  const real = driverById[d.id];
  if (real && real.helmet) return real.helmet;
  const j = juniorById[d.id];
  if (j && j.helmet && j.helmet.base) return j.helmet;
  const nat = NATION[d.cc] || ['#1E46C8', '#E3262B', '#FFFFFF'];
  const k = hash01('helmet|' + d.id);
  // Two families: a national-colour shell with a neutral band, or a neutral shell carrying the national colours.
  let base, accent, accent2;
  if (k < 0.4) { base = nat[0]; accent = nat[1]; accent2 = nat[2]; }
  else { base = SHELLS[Math.floor(hash01('shell|' + d.id) * SHELLS.length)]; accent = nat[0]; accent2 = nat[1]; }
  if (near(base, accent)) accent = lum(base) > 0.5 ? '#15171C' : '#FFFFFF';
  if (near(base, accent2) || near(accent, accent2)) accent2 = lum(base) > 0.5 ? '#8E9196' : '#C9CED1';
  return { base, accent, accent2, estimated: true, generated: true };
}

// ---------- season phase helpers ----------
// The year a new deal for "next season" starts: next year during the season and the off-season, this year before round 1.
export const nextSeason = (state) => state.season + 1;
export const preseason = (state) => state.phase === 'preseason';
export const weekendLive = (state) => !!(state.weekend && (state.weekend.sessions || []).some((s) => s.status === 'done'));
// Share of this season's salary still to be paid (1 before round 1, 0 once the last race is run).
export const seasonLeft = (state) => (state.phase === 'offseason' ? 0 : state.phase === 'preseason' ? 1 : 1 - S.seasonProgress(state));

export const playerId = (state) => state.teamId;
export const isPlayerTeam = (state, teamId) => teamId === state.teamId;
export const teamList = (state) => Object.keys(state.teams);

// ---------- failed talks and the second chance (drivers and senior staff) ----------
// x is a driver or a member of staff. x.cool is the first day he talks to the player again (blocked while x.cool > state.date).
// x.talk = { n, on, y, note, key, floor, ask, over, hold }
//   n     failed talks in this cycle: 1 after the first failure (one more attempt after RETRY_DAYS), 2 after the second (COOL_DAYS, then the cycle starts again)
//   on    the day the talks ended;  y  the season;  note  1 until the inbox has said that he will talk again
//   key, floor, ask, over   what he remembers for the second attempt: the kind of deal, the least he takes, his last stated position,
//                           and how far that position was above what he needed (ask.salary / required)
//   hold  set when terms were agreed and not signed: he does not take less than those terms later
export const RETRY_DAYS = 14;
export const COOL_DAYS = 45;
export const talksBlocked = (state, x) => !!(x && x.cool && x.cool > state.date);
/** What a failure today would lead to: { n: 1 | 2, cool }. */
export function talksNext(state, x) {
  const second = !!(x.talk && x.talk.n === 1);
  return { n: second ? 2 : 1, cool: S.addDays(state.date, second ? COOL_DAYS : RETRY_DAYS) };
}
/** The one sentence shown wherever talks are blocked. The date is the last day of the wait. */
export function talksLine(n, cool, name) {
  const day = S.fmtDate(S.addDays(cool, -1));
  return n >= 2 ? `Talks broke down twice. ${name} will listen again after ${day}.` : `Talks broke down. You can come back once more after ${day}.`;
}
/** { n, until, line } while he will not talk, else null. */
export function talksWait(state, x, name) {
  if (!talksBlocked(state, x)) return null;
  const n = x.talk && x.talk.n >= 2 ? 2 : 1;
  return { n, until: x.cool, line: talksLine(n, x.cool, name) };
}
/** Records failed talks. mem = { key, floor, ask, over } is kept after a first failure only. Returns { n, cool, line }. */
export function talksFail(state, x, name, mem = null) {
  const nx = talksNext(state, x);
  x.cool = nx.cool;
  x.talk = nx.n === 1 ? { n: 1, on: state.date, y: state.season, note: 1, ...(mem || {}) } : { n: 2, on: state.date, y: state.season };
  return { ...nx, line: talksLine(nx.n, nx.cool, name) };
}
/** Terms were agreed and left unsigned: no wait, but he holds the player to them. */
export function talksHold(state, x, mem) {
  const t = x.talk || {};
  x.talk = { n: t.n === 1 ? 1 : 0, on: t.n === 1 ? t.on : state.date, y: state.season, ...mem };
}
/** What he remembers of earlier talks about the same deal this season, or null. */
export function talksMemory(state, x, key) {
  const t = x && x.talk;
  return t && t.n <= 1 && t.y === state.season && t.key === key && t.floor > 0 && t.ask ? t : null;
}
/** Second attempt of the cycle: one failure behind him and the wait is over. */
export const talksSecond = (state, x) => !!(x && x.talk && x.talk.n === 1 && !talksBlocked(state, x));
export function talksClear(x) { delete x.cool; delete x.talk; }
