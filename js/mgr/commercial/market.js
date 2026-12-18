// Commercial department, the sponsorship market (fm_commercial_dept). Pure, Node safe.
// What a team's inventory is worth, how interested a brand is, what it would pay for a given package (its walk-away value),
// and who is free to talk. Everything is a pure query of the state: nothing here is stored, so the same question always
// gets the same answer within a save and no random stream is advanced.
import { retryImport } from '../../retry-import.js';
import { clamp, prestige, seasonProgress, fmtMoney, fmtDate, addDays, constructorsPos, posScore } from '../services.js';
import {
  BRANDS, brandById, TEAM_DEALS, TEAM_PROFILE, TEAMS, teamById, driverById, slotById, SLOT_IDS, slotHeld, TIERS, tierRank, hasLogo, brandName,
  teamTags, TEAM_MARQUE, teamCountries, lc, ENGINES, BACKGROUNDS, isSeries, groupOf, OWNER_BRANDS, isMultiTeam,
} from './data.js';
import {
  hashUnit, relationship, brandState, deals, isActive, layoutSeason, isOwnerBrand, sectorOf, sectorExclusive, sectorName, isTobacco, isBetting,
  brandIndex, cleanOffer, ownsSlot, stepMoney, TIER_CLASSES, TIER_MAX_SLOTS, TIER_CAPACITY, TIER_EXPOSURE, BONUS_LIMIT, dealOf, feeIn, com,
  VIS, VIS_PRICE, visRank, slotVis, visOfOffer, isAssociate, talkState, BOARD, BOARD_ROWS, boardOf, visPrice,
} from './model.js';

// Facility effects come from the car department. It is loaded lazily (it may import this department too);
// until it is there the hospitality level in the state is read directly.
let CAR = null;
retryImport('../car.js', import.meta.url).then(m => { CAR = m; }).catch(() => {});

// ---- team side ---------------------------------------------------------------------------------------------
// Annual value of a standard package at each tier, for the weakest and the strongest commercial property on the grid (2026 dollars).
const RATE = { title: [25e6, 100e6], principal: [10.5e6, 34e6], partner: [3.5e6, 8e6], supplier: [0.6e6, 2.6e6] };
// The fee index (update 16, an estimate from fm_sponsor_researcher's market note): like for like partner fees grow 9% a year
// for 2027 to 2030 and 6% a year after that, compounding from 2026. Fair values and brand budgets carry the same index.
export const GROWTH = { rate: 0.09, until: 2030, later: 0.06 };
export const growthIndex = (season) => {
  const y = Math.max(2026, Math.round(season || 2026));
  return Math.pow(1 + GROWTH.rate, Math.min(y, GROWTH.until) - 2026) * Math.pow(1 + GROWTH.later, Math.max(0, y - GROWTH.until));
};
export const INFLATION = GROWTH.rate;
export const inflation = growthIndex;

// Each team's commercial pull in 2026, read off its real partner income (log scale, 0 = smallest, 1 = largest).
const ANCHOR = (() => {
  const tot = {};
  for (const t of TEAMS) {
    const sum = (TEAM_DEALS[t.id] || []).reduce((a, d) => a + (d.value || 0), 0);
    tot[t.id] = sum > 0 ? sum : ((TEAM_PROFILE[t.id] && TEAM_PROFILE[t.id].budget) || 300e6) * 0.4;
  }
  const v = Object.values(tot).map(Math.log), lo = Math.min(...v), hi = Math.max(...v);
  const out = {};
  for (const id of Object.keys(tot)) out[id] = hi > lo ? (Math.log(tot[id]) - lo) / (hi - lo) : 0.5;
  return out;
})();

// A team founded in the career (update 12) has no fan base to sell: it starts where the smallest real team stood in 2026 and
// builds a following with every season it races, up to the middle of the grid. Results count on top, as for everyone.

// ---- team form (update 16) ---------------------------------------------------------------------------------
// What the team has done on track lately: the last two finished seasons of the career and the season in progress, whose weight
// grows with the rounds run. Each season is its constructors' position on the scale the standing reputation uses (first 1, last 0),
// moved a little by how its points share, wins and podiums compare with what that position usually brings. A team on the way up
// is worth more than its average says, one on the way down less. Nothing is stored: it is read off the history and the table.
export const CLIMB = { from: 0.04, rate: 1.25, most: 0.24 };
const expShare = (pos, n) => { let sum = 0; for (let i = 1; i <= n; i++) sum += at(EXP.perRound, i); return sum > 0 ? at(EXP.perRound, pos) / sum : 0; };
function seasonScore(pos, n, points, total, wins, podiums, frac) {
  let s = (n - pos) / Math.max(1, n - 1);
  if (total > 0) s += 0.35 * ((points || 0) / total - expShare(pos, n)) / 0.27;
  if (wins != null) s += 0.03 * clamp(wins - at(EXP.wins, pos) * frac, -3, 3);
  if (podiums != null) s += 0.01 * clamp(podiums - at(EXP.podiums, pos) * frac, -5, 5);
  return clamp(s, 0, 1);
}
const tableOf = (state, season) => { const h = (state.history || []).find(x => x.season === season); return (h && h.table && h.table.constructors) || null; };
function pastScore(state, teamId, season) {
  const rows = tableOf(state, season), row = rows && rows.find(r => r.id === teamId);
  if (!row) return null;
  const total = rows.reduce((a, r) => a + (r.points || 0), 0);
  return { season, pos: row.pos, points: row.points || 0, wins: row.wins || 0, score: seasonScore(row.pos, Math.max(2, rows.length), row.points, total, row.wins == null ? null : row.wins, row.podiums == null ? null : row.podiums, 1) };
}
function liveScore(state, teamId) {
  const t = state.teams[teamId], c = (state.standings && state.standings.constructors) || {}, me = c[teamId];
  if (!t || t.since > state.season || !me || state.phase === 'preseason') return null;
  const p = seasonProgress(state); if (!(p > 0)) return null;
  const ids = Object.keys(state.teams).filter(id => !(state.teams[id].since > state.season));
  const total = ids.reduce((a, id) => a + ((c[id] && c[id].points) || 0), 0), pos = constructorsPos(state, teamId);
  return { season: state.season, pos, points: me.points || 0, wins: me.wins || 0, podiums: me.podiums || 0, rounds: state.round || 0,
    ramp: Math.min(1, p / 0.4), score: seasonScore(pos, Math.max(2, ids.length), me.points, total, me.wins || 0, me.podiums || 0, p) };
}
/**
 * The team's form at the start of season `at`, or today with `live`. -> null when the career has no results for it yet, else
 * { score 0..1, trust 0..0.8 (how much of the results half of the stature it carries: it needs two seasons to count in full),
 *   now, last, prev (the seasons behind it: { season, pos, points, wins, podiums?, score }), trend,
 *   rise (how far above its reputation and its other seasons the team is), climb (what that adds to the score), steady (the score without it) }
 */
export function teamForm(state, teamId, { at: asOf = state.season, live = asOf === state.season } = {}) {
  const now = live ? liveScore(state, teamId) : null, r = now ? now.ramp : 0;
  const last = pastScore(state, teamId, asOf - 1), prev = pastScore(state, teamId, asOf - 2);
  // the weights slide as the season runs, so that nothing jumps when a season ends: 2 to 1 for the two most recent seasons
  const wn = now ? 2 * r : 0, wl = last ? 2 - r : 0, wp = prev ? 1 - r : 0, w = wn + wl + wp;
  if (!(w > 0)) return null;
  const avg = ((now ? wn * now.score : 0) + (last ? wl * last.score : 0) + (prev ? wp * prev.score : 0)) / w;
  const trend = (now && last ? r * (now.score - last.score) : 0) + (last && prev ? (1 - r) * (last.score - prev.score) : 0);
  const seen = (r + (last ? 1 - 0.5 * r : 0) + (prev ? 0.5 * (1 - r) : 0)) / 1.5;
  // a real climb is priced ahead of the average: partners pay for where the team is heading. Only new ground counts: results above
  // the team's standing reputation and above its other seasons in the record. A team that holds its place, falls, or only comes
  // back to where it was gets nothing from it, and the premium fades once the new level has been held for a season.
  const p0 = clamp(((asOf <= state.season ? prestigeAt(state, teamId, asOf) : prestige(state, teamId)) - 12) / 88, 0, 1);
  const sc = (x) => (x ? x.score : 0);
  const rise = (now ? r * Math.max(0, now.score - Math.max(sc(last), sc(prev), p0)) : 0) + (last ? (1 - r) * Math.max(0, last.score - Math.max(sc(prev), p0)) : 0);
  const climb = clamp(CLIMB.rate * (rise - CLIMB.from), 0, CLIMB.most);
  const steady = clamp(avg + clamp(0.3 * trend, -0.12, 0.12), 0, 1);
  return { score: clamp(steady + climb, 0, 1), steady, trust: 0.8 * clamp(seen, 0, 1), now, last, prev, trend, rise, climb };
}
/** The standing reputation (services.prestige, 0..100) the team had when season `asOf` began, walked back through the finished seasons since. */
function prestigeAt(state, teamId, asOf) {
  const t = state.teams[teamId];
  let p = t && t.form && typeof t.form.prestige === 'number' ? t.form.prestige : null;
  if (p == null) return prestige(state, teamId);
  for (let y = state.season - 1; y >= asOf; y--) {
    const rows = tableOf(state, y), row = rows && rows.find(r => r.id === teamId);
    if (!row) continue;
    p = clamp((p - 0.28 * posScore(row.pos, Math.max(11, rows.length)) - (row.pos === 1 ? 3 : 0)) / 0.72, 0, 100);
  }
  return p;
}
/**
 * 0..1: how strong a commercial property the team is. Half heritage and fan base (its real 2026 partner income), half results:
 * its standing reputation (prestige) and, as the career builds a record, its form (teamForm). `at`: the start of an earlier season.
 * `climb: false` leaves out the premium for a team on the way up (what a renewal's own fee is moved by, see teamChange).
 */
export function stature(state, teamId, { at: asOf = null, climb = true } = {}) {
  const then = asOf != null && asOf <= state.season;
  const t = state.teams && state.teams[teamId], since = (t && t.custom && (t.since || state.season)) || null;
  const a = ANCHOR[teamId] == null ? (t && t.custom ? clamp(0.05 * Math.max(0, (then ? asOf : state.season) - since), 0, 0.4) : 0.4) : ANCHOR[teamId];
  let p = clamp(((then ? prestigeAt(state, teamId, asOf) : prestige(state, teamId)) - 12) / 88, 0, 1);
  const f = then ? teamForm(state, teamId, { at: asOf, live: false }) : teamForm(state, teamId);
  if (f) p = (1 - f.trust) * p + f.trust * (climb ? f.score : f.steady);
  return clamp(0.5 * a + 0.5 * p, 0, 1);
}
/** Fair annual fee of a standard package of a tier at this team, in the dollars of `season`. */
export function marketValue(state, teamId, tier, season = state.season) {
  const [lo, hi] = RATE[tier] || RATE.partner;
  return lo * Math.pow(hi / lo, stature(state, teamId)) * growthIndex(season);
}
/** How much more (or less) a package of a tier is worth at the team today than when season `since` began, the fee index left out. 1 = unchanged. `climb`: with the premium for a team on the way up. */
export function teamChange(state, teamId, tier, since, { climb = false } = {}) {
  if (since == null || since > state.season) return 1;
  const [lo, hi] = RATE[tier] || RATE.partner;
  // a renewal's own fee moves with what the team has shown, not with what a climb promises: that premium is in the open-market
  // value (`climb: true`), which a renewal pays when it is higher
  return Math.pow(hi / lo, stature(state, teamId, { climb }) - stature(state, teamId, { at: Math.max(2026, since), climb }));
}
function hospitality(state, teamId) {
  try { if (CAR && CAR.facilityEffect) { const e = CAR.facilityEffect(state, teamId, 'sponsorAppeal'); if (typeof e === 'number' && isFinite(e)) return e; } } catch (e) { /* fall through */ }
  const f = state.teams[teamId] && state.teams[teamId].facilities && state.teams[teamId].facilities.hospitality;
  const level = f && typeof f.level === 'number' ? f.level : ((TEAM_PROFILE[teamId] && TEAM_PROFILE[teamId].facilities && TEAM_PROFILE[teamId].facilities.hospitality && TEAM_PROFILE[teamId].facilities.hospitality.level) || 3);
  return 0.94 + 0.03 * level;
}
function lineupOf(state, teamId) {
  const t = state.teams[teamId];
  return ((t && t.drivers) || (teamById[teamId] && teamById[teamId].drivers) || []).map(id => {
    const s = (state.drivers && state.drivers[id]) || {}, d = driverById[id] || {};
    return { id, cc: lc(s.cc || d.cc), overall: (s.rating && s.rating.overall) || (d.rating && d.rating.overall) || 70, titles: (d.stats && d.stats.titles) || 0, last: s.last || d.last || id };
  });
}
function managerEdge(state, teamId) {
  if (teamId !== state.teamId || !state.manager || state.manager.background !== 'commercial') return 0;
  const bg = BACKGROUNDS.find(b => b.id === 'commercial'), e = (bg && bg.effects) || {};
  const v = e.sponsorValue || e.sponsors || e.sponsorIncome || e.commercial;
  return typeof v === 'number' ? (v > 0.5 ? v - 1 : v) : 0.06;
}
// Expected results by constructors' position (index 0 = champion): wins, podium finishes and points finishes per season, points per round.
const EXP = {
  wins: [10, 6, 4, 2.5, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0, 0],
  podiums: [26, 17, 12, 9, 2, 1, 0.5, 0.3, 0.1, 0.05, 0.02, 0.01],
  points: [44, 42, 40, 37, 26, 22, 18, 15, 11, 7, 3, 2],
  perRound: [27, 21, 17, 13, 6.5, 5, 4, 3, 2, 1.2, 0.5, 0.3],
};
// the twelfth entry of each row is only reached in a career with twelve teams (update 12): with eleven the place stops at 11th
const at = (arr, pos) => { const last = arr.length - 1, p = clamp(pos, 1, last + 1) - 1, i = Math.floor(p), f = p - i; return arr[i] + (arr[Math.min(last, i + 1)] - arr[i]) * f; };
const gridSize = (state) => Math.max(11, Object.keys(state.teams || {}).filter(id => !(state.teams[id].since > state.season)).length);
export const expectedPos = (state, teamId) => { const n = gridSize(state); return clamp(1 + (100 - prestige(state, teamId)) / (88 / (n - 1)), 1, n); };
export const expectedPerRound = (pos) => at(EXP.perRound, pos);
/** What a brand expects a bonus schedule to cost per season at this team. It prices the team half a place better than its record. */
export function expectedBonus(state, teamId, bonus) {
  if (!bonus) return 0;
  const pos = Math.max(1, expectedPos(state, teamId) - 0.5);
  let e = (bonus.win || 0) * at(EXP.wins, pos) + (bonus.podium || 0) * at(EXP.podiums, pos) + (bonus.points || 0) * at(EXP.points, pos);
  const pLE = (k) => 1 / (1 + Math.exp((pos - k - 0.5) / 0.9));
  for (const k of Object.keys(bonus.constructors || {})) { const p = +k; e += bonus.constructors[k] * (pLE(p) - (p > 1 ? pLE(p - 1) : 0)); }
  return e;
}

// ---- brand side --------------------------------------------------------------------------------------------
// Budgets and appetite drift year by year (a slow random walk that pulls back to the brand's real 2026 level).
const driftCache = new Map();
function drift(state, brandId, season) {
  if (season <= 2026) return { budget: 1, appetite: 0 };
  const key = `${(state.rng && state.rng.seed) || 0}|${brandId}|${season}`;
  let d = driftCache.get(key);
  if (d) return d;
  let lb = 0, ap = 0;
  for (let y = 2027; y <= season; y++) {
    lb = lb * 0.9 + (hashUnit(state, 'bd', brandId, y) - 0.5) * 0.22;
    ap = ap * 0.88 + (hashUnit(state, 'ba', brandId, y) - 0.5) * 16;
  }
  d = { budget: Math.exp(lb), appetite: ap };
  if (driftCache.size > 20000) driftCache.clear();
  driftCache.set(key, d);
  return d;
}
/** The brand's maximum annual motorsport spend in the dollars of `season`. */
export function brandBudget(state, brandId, season = state.season) {
  const b = brandById[brandId]; if (!b) return 0;
  return (b.budget || 0) * inflation(season) * drift(state, brandId, season).budget;
}
export function brandAppetite(state, brandId, season = state.season) {
  const b = brandById[brandId]; if (!b) return 0;
  return clamp((b.appetite == null ? 40 : b.appetite) + drift(state, brandId, season).appetite, 0, 100);
}
const WANT = [0.6, 0.45, 0.32, 0.2, 0.1];   // the team stature a brand of spending tier 1..5 looks for

const TAG_LABEL = {
  us: 'the United States', uk: 'the United Kingdom', europe: 'Europe', mideast: 'the Middle East', latam: 'Latin America', asia: 'Asia', ai: 'AI', b2b: 'business customers',
  ev: 'electric cars', tech: 'technology', works: 'a works programme', mass: 'a mass audience', youth: 'a young audience', premium: 'premium positioning', wealth: 'wealthy fans',
};
const tagLabel = (t) => TAG_LABEL[t] || (['australia', 'germany', 'canada', 'france', 'china', 'netherlands', 'korea', 'japan', 'india', 'italy', 'spain', 'brazil', 'mexico', 'malaysia', 'thailand', 'argentina'].includes(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const listOf = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
/**
 * How keen a brand is on this team right now, 0..100, with the reasons a commercial director would hear.
 * -> { value, reasons: [{ text, d (points) }] }
 */
export function interest(state, teamId, brandId, { index = null, renewal = null } = {}) {
  const b = brandById[brandId]; if (!b) return { value: 0, reasons: [] };
  const reasons = [], add = (d, text) => { if (Math.abs(d) >= 1) reasons.push({ d: Math.round(d), text }); return d; };
  const season = state.season, s = stature(state, teamId), short = (state.teams[teamId] && state.teams[teamId].short) || teamId;
  let x = 10 + 0.58 * brandAppetite(state, brandId, season);
  const want = WANT[clamp((b.tier || 3), 1, 5) - 1];
  if (s < want - 0.05) x += add(-(want - s) * 35, `Wants a bigger stage than ${short} offers today`);
  else if (s > want + 0.35) x += add(-(s - want - 0.35) * 25, 'A front-running team is a stretch for its budget');
  else if (s >= want) x += add(4, 'The team is the right size of property for the brand');
  const lu = lineupOf(state, teamId), cc = lc(b.cc);
  const home = lu.find(d => d.cc && d.cc === cc);
  if (home) x += add(8, `${home.last} is a home-market driver`);
  if ((b.tier || 3) <= 2 && lu.some(d => d.overall >= 92 || d.titles > 0)) x += add(3, 'A star driver line-up');
  if (teamCountries(teamId).includes(cc)) x += add(6, 'Home-market team');
  const tt = teamTags(teamId, lu.map(d => d.cc));
  const tags = (b.fit || []).map(lc).filter(t => tt.has(t));
  if (tags.length) x += add(Math.min(10, tags.length * 3), `Shared ground: ${listOf(tags.slice(0, 3).map(tagLabel))}`);
  const rel = relationship(state, brandId);
  if (teamId === state.teamId && rel) x += add(rel * 0.15, rel > 0 ? 'Good relationship with you' : 'Bruised by earlier talks');
  const hosp = hospitality(state, teamId);
  x += add((hosp - 1) * 120, hosp >= 1 ? 'Strong hospitality and partner servicing' : 'Hospitality is below what partners expect');
  const edge = managerEdge(state, teamId);
  if (edge) x += add(edge * 85, 'Your commercial background');
  const form = prestige(state, teamId) - (state.teams[teamId].form && typeof state.teams[teamId].form.prestige === 'number' ? state.teams[teamId].form.prestige : prestige(state, teamId));
  if (Math.abs(form) >= 2) x += add(clamp(form * 0.5, -6, 6), form > 0 ? 'Results are on the way up' : 'Results have dipped this season');
  const idx = index || brandIndex(state);
  const others = (idx.get(brandId) || []).filter(r => r.teamId !== teamId && r.deal.end >= season);
  if (isMultiTeam(brandId)) { /* partners with as many teams as it likes: a deal elsewhere changes nothing */ }
  else if (others.length) {
    if (isSeries(brandId)) x += add(-18, 'Already backs another team alongside its series deal');
    else { const sat = Math.max(...others.map(r => r.deal.satisfaction || 60)); x += add(-sat / 4, `Settled at ${state.teams[others[0].teamId].short}`); }
  } else if (isSeries(brandId)) x += add(-5, 'Most of its Formula 1 budget goes into its series partnership');
  if (renewal) x += add((renewal.satisfaction - 55) * 0.5, renewal.satisfaction >= 55 ? 'Happy with the partnership so far' : 'Unhappy with what the partnership has delivered');
  x += (hashUnit(state, 'int', brandId, teamId, season) - 0.5) * 10;
  return { value: Math.round(clamp(x, 0, 100)), reasons: reasons.sort((p, q) => Math.abs(q.d) - Math.abs(p.d)) };
}

/** Years the brand would like to commit for a tier. */
export function preferredYears(state, teamId, brandId, tier) {
  const b = brandById[brandId] || {};
  const base = { title: 4, principal: 3, partner: 2, supplier: 2 }[tier] || 2;
  const big = (b.tier || 3) <= 2 ? 1 : (b.tier || 3) >= 5 ? -1 : 0;
  const n = hashUnit(state, 'yrs', brandId, teamId);
  return clamp(base + big + (n < 0.25 ? -1 : n > 0.8 ? 1 : 0), 1, 5);
}

const USUAL = { title: 1, principal: 2, partner: 6, supplier: 4 }, CROWD = { principal: 0.08, partner: 0.03, supplier: 0.03 };
// Suppliers to the whole grid stay neutral.
const NEUTRAL = { pirelli: 'Sole tyre supplier to every team. It does not back one of them' };
/**
 * Partners with a place on the team's partner board in a season (other than `brandId`): every partner without a position of its
 * own, and every partner whose deal names a row. row: 'top' | 'row' counts one row only.
 */
export function boardCount(state, teamId, season, brandId = null, row = null) {
  const seen = new Set();
  for (const d of deals(state, teamId)) {
    if (d.owner || d.brand === brandId || !isActive(d, season)) continue;
    const b = boardOf(d);
    if (b && (!row || b === row)) seen.add(d.brand);
  }
  return seen.size;
}
/** Free places in each row of the partner board for every year from `start` to `end`. -> { top, row } */
export function boardFree(state, teamId, start, brandId = null, end = start) {
  const out = {};
  for (const r of BOARD_ROWS) {
    let most = 0;
    for (let y = start; y <= Math.max(start, end || start); y++) most = Math.max(most, boardCount(state, teamId, y, brandId, r));
    out[r] = Math.max(0, BOARD[r].places - most);
  }
  return out;
}
/** The most a better package adds to a renewal through the keep rule, as a multiple of today's fee moved forward. */
export const KEEP_MAX = 1.15;
/** How a partner's mood moves what it renews for: nothing off while it is content (55 or more), down to 70% of the fee when it is unhappy, a little on top when it is delighted. */
export const moodShare = (sat) => { const x = sat == null ? 60 : sat; return x >= 55 ? 1 + 0.002 * clamp(x - 70, 0, 30) : Math.max(0.7, 1 - 0.012 * (55 - x)); };
/** How the placements of a package move its value within its class: thin exposure for the level pays less, a strong package a little more. */
export const placeTerm = (vis, tier, exposure) => (vis === 'associate' ? 1 : clamp(0.80 + 0.22 * Math.min(1.6, exposure / TIER_EXPOSURE[tier]), 0.8, 1.15));
const exposureOf = (slots) => (slots || []).reduce((a, id) => a + ((slotById[id] && slotById[id].exposure) || 0), 0);
export { exposureOf };

/**
 * The brand's walk-away value for a package: the most it would pay per year as a guaranteed fee.
 * offer = cleanOffer shape. -> { W, total, cap, capped, eb, interest, parts }
 */
export function valuation(state, teamId, brandId, offer, { index = null, renewal = null } = {}) {
  const b = brandById[brandId];
  const season = offer.start || state.season;
  const mv = marketValue(state, teamId, offer.tier, season);
  const int = interest(state, teamId, brandId, { index, renewal });
  // how much of the going rate the brand will pay, by how keen it is. A title or principal place is scarce: even a lukewarm brand
  // bids close to the going rate for it, a keen one above (update 16)
  const fit = tierRank(offer.tier) <= 1 ? 0.93 + 0.32 * int.value / 100 : 0.72 + 0.5 * int.value / 100;
  const pref = preferredYears(state, teamId, brandId, offer.tier);
  const term = offer.years < pref ? 1 - 0.035 * (pref - offer.years) : 1 - 0.05 * (offer.years - pref);
  // the class of the package sets the price point (a name on the partner board: the row it is in); within a class, more exposure is worth a little more
  const vis = visOfOffer(offer), row = boardOf({ ...offer, brand: brandId }), price = visPrice(vis, row);
  const exp = exposureOf(offer.slots);
  const place = placeTerm(vis, offer.tier, exp);
  const naming = offer.tier === 'title' ? (offer.naming ? 1 : 0.82) : 1;
  const excl = !offer.exclusive ? 1 : sectorExclusive(b.sector) && tierRank(offer.tier) <= 1 ? 1.03 : 1.06;
  const mood = 1 + (hashUnit(state, 'w', brandId, teamId, state.season) - 0.5) * 0.14;
  // a partner that stays pays a little more for it, or less when it is unhappy. Stepping up to the title is new money, not staying
  const loyal = renewal && !(offer.tier === 'title' && renewal.tier !== 'title') ? 0.9 + 0.3 * (renewal.satisfaction || 60) / 100 : 1;
  // a crowded car: every partner beyond the team's usual number at a tier shares the attention and is worth less
  const peers = deals(state, teamId).filter(d => !d.owner && d.tier === offer.tier && d.brand !== brandId && isActive(d, season)).length;
  const usual = Math.max(((com(state).base || {})[teamId] || {})[offer.tier] || 0, USUAL[offer.tier] || 0);
  const extra = Math.max(0, peers + 1 - usual);
  let crowd = clamp(1 - (CROWD[offer.tier] || 0) * extra, 0.7, 1);
  // a long standing row: every name beyond the usual number is one more on the same wall. The headline row has eight places and is never crowded
  const listed = vis === 'associate' && row === 'row' ? boardCount(state, teamId, season, brandId, 'row') : 0;
  if (listed > BOARD.row.usual) crowd *= clamp(1 - BOARD.row.crowd * (listed - BOARD.row.usual), 0.5, 1);
  let total = mv * price * fit * term * place * naming * excl * mood * loyal * crowd;
  const cap = brandBudget(state, brandId, season) * (0.9 + 0.1 * int.value / 100);
  const capped = total > cap;
  if (capped) total = cap;
  // A partner that renews starts from what it pays today (updates 11 and 16), moved by the fee index since its fee was set and
  // by how the team has changed since then, not from a cold valuation. A content partner pays all of that for the same package
  // at the same level; an unhappy one 70% of it. The fee follows the package when it changes: the level by the going rates,
  // the class by the price points, the placements by their exposure (never more than 15% up through this path), the term as
  // for any deal. Where the package is worth more than that on the open market, the market value counts.
  let keep = null;
  const market = total;
  if (renewal && renewal.value > 0) {
    const from = Math.max(2026, renewal.from || 2026), first = renewal.first > 0 ? renewal.first : renewal.value;
    const growth = Math.max(1, first * growthIndex(season) / growthIndex(Math.min(from, season)) / renewal.value);
    const form = teamChange(state, teamId, renewal.tier, from);
    const share = moodShare(renewal.satisfaction);
    const level = offer.tier === renewal.tier ? 1 : mv / Math.max(1, marketValue(state, teamId, renewal.tier, season));
    const cls = clamp(price / (renewal.price || price), 0.25, KEEP_MAX);
    // placements are compared only between two packages that both have a position, and against what the contract names
    const pl = vis === 'associate' || renewal.vis === 'associate' || !renewal.place ? 1 : clamp(place / renewal.place, 0.75, 1.05);
    const nm = renewal.naming && !offer.naming ? 0.82 : 1;
    const pkg = Math.min(KEEP_MAX, level * cls * pl * nm) * Math.min(1, term);
    const moved = renewal.value * growth * form * share * pkg;
    const worth = Math.min(cap, moved);
    keep = { share, growth, form, from, level, cls, place: pl, naming: nm, pkg, moved, worth, used: worth > total, capped: moved > cap };
    if (keep.used) total = worth;
  }
  const eb = expectedBonus(state, teamId, offer.bonus);
  // the escalator raises what is paid in later years: the brand looks at the average annual fee over the term
  let k = 0; for (let y = 0; y < offer.years; y++) k += Math.pow(1 + (offer.esc || 0) / 100, y); k /= offer.years;
  const W = Math.max(0, (total - 0.85 * eb) / k);
  // where the number comes from (update 16), for the talks view: what it pays today moved forward, or the team's own fair value
  // for the package, with the fee index, the team's form and the brand's ceiling
  // a partner that steps up a level and is priced by the going rate for that level reads like new business, with what it pays today
  const up = !!(keep && !keep.used && tierRank(offer.tier) < tierRank(renewal.tier));
  const basis = keep && !up ? { kind: 'renewal', today: renewal.value, from: keep.from, to: season, growth: keep.growth, form: keep.form, mood: keep.share, pkg: keep.pkg, moved: keep.moved,
      market, ceiling: cap, by: keep.used ? (keep.capped ? 'ceiling' : 'today') : capped ? 'ceiling' : 'market' }
    : { kind: 'new', fair: mv * price, to: season, growth: growthIndex(season), form: teamChange(state, teamId, offer.tier, 2026, { climb: true }), fit, market, ceiling: cap, by: capped ? 'ceiling' : 'market',
      ...(up ? { step: { tier: renewal.tier, today: renewal.today || renewal.value } } : {}) };
  return { W, total, cap, capped, eb, interest: int, pref, peers, vis, board: row, listed, keep, basis, parts: { market: mv, price, fit, term, place, naming, excl, loyal, crowd, escalator: k } };
}

/** The range the commercial team believes the brand's limit sits in. It narrows as talks go on and with a commercial background. */
export function band(state, teamId, brandId, W, round = 0) {
  let u = 0.2 - 0.05 * round;
  if (teamId === state.teamId && state.manager && state.manager.background === 'commercial') u -= 0.07;
  if (relationship(state, brandId) > 30) u -= 0.03;
  u = clamp(u, 0.04, 0.25);
  const e = (hashUnit(state, 'band', brandId, teamId, state.season) - 0.5) * 2;
  const c = W * (1 + e * u * 0.5);
  return [stepMoney(c * (1 - u)), stepMoney(c * (1 + u))];
}

// ---- who can talk, and about what ---------------------------------------------------------------------------
export const titleDealIn = (state, teamId, season) => deals(state, teamId).find(d => d.tier === 'title' && !d.owner && isActive(d, season) && !(d.leaving && d.end < season)) || null;
function engineBrandOf(state, teamId) {
  const e = state.teams[teamId] && state.teams[teamId].engine;
  const def = e && ENGINES.find(x => x.id === e.supplier);
  return def ? def.brand : null;
}

/**
 * The sentence for a brand the player has to wait for (no full stop: the screens add it). The date is the last blocked day:
 * talks work again from the day after.
 */
export function waitText(brandId, ts) {
  const name = brandName(brandId), day = fmtDate(addDays(ts.until, -1));
  if (ts.why === 'ended') return `The partnership was ended early. ${name} will listen again after ${day}`;
  if (ts.why === 'unhappy') return `${name} left unhappy with the partnership. It will listen again after ${day}`;
  if (ts.why === 'left') return `${name} and the team parted ways. It will listen again after ${day}`;
  if (ts.fails === 1) return `Talks broke down. You can come back once more after ${day}`;
  if (ts.fails >= 2) return `Talks broke down twice. ${name} will listen again after ${day}`;
  return `${name} will listen again after ${day}`;
}

/** Deals with a position of their own at a level in a season (other than the brand's own). */
export const levelTaken = (state, teamId, tier, season, brandId = null) =>
  deals(state, teamId).filter(d => d.tier === tier && isActive(d, season) && d.brand !== brandId && !d.owner && !isAssociate(d)).length;
/**
 * How many deals with a position a team can hold at a level. The player's team always has room for one more principal partner
 * than it has signed: the limit is 10, or one more than the number signed when that is higher.
 */
export function levelLimit(state, teamId, tier, taken = 0) {
  const base = TIER_CAPACITY[tier] || 0;
  return tier === 'principal' && teamId === state.teamId ? Math.max(base, taken + 1) : base;
}
const LEVEL_NAME = { title: 'Title partner', principal: 'Principal partners', partner: 'Official partners', supplier: 'Suppliers' };
/**
 * The limits of a team in a season, level by level, then the two rows of the partner board.
 * With `brandId` the brand's own deals are left out of the count, and with `renewal` (talks.js renewalCtx) its own level is always open.
 * -> [{ id: tier | 'boardTop' | 'boardRow', tier | null, row: 'top' | 'row' | null, label, taken, limit, open (places left), own, why (one line, when it needs saying) }]
 */
export function levelLimits(state, teamId = state.teamId, season = state.season, { brandId = null, renewal = null } = {}) {
  const out = [];
  for (const tier of TIERS) {
    const own = !!(renewal && renewal.tier === tier && (tier !== 'title' || !titleDealIn(state, teamId, season)));
    let taken, limit, why = null;
    if (tier === 'title') {
      const t = titleDealIn(state, teamId, season), mine = !!t && t.brand === brandId;
      taken = t && !mine ? 1 : 0; limit = 1;
      if (taken && !own) why = `${brandName(t.brand)} holds the title position until the end of ${t.end}.`;
    } else {
      taken = levelTaken(state, teamId, tier, season, brandId); limit = levelLimit(state, teamId, tier, taken);
      if (limit > TIER_CAPACITY[tier]) why = `The usual limit is ${TIER_CAPACITY[tier]}. One more place is always open to you.`;
      else if (taken >= limit && !own) why = `All ${limit} places with a position are taken in ${season}.${tierRank(tier) >= 2 ? ' The partner board has its own places.' : ''}`;
    }
    if (own) why = 'A renewal does not count against the limit of its own level.';
    out.push({ id: tier, tier, row: null, label: LEVEL_NAME[tier], taken, limit, open: own ? Math.max(1, limit - taken) : Math.max(0, limit - taken), own, why });
  }
  const free = boardFree(state, teamId, season, brandId);
  for (const r of BOARD_ROWS) {
    const limit = BOARD[r].places, open = free[r];
    out.push({ id: BOARD[r].slot, tier: null, row: r, label: `Partner board, ${BOARD[r].label.toLowerCase()}`, taken: limit - open, limit, open, own: !!(renewal && renewal.board === r),
      why: open ? null : `Every place in the ${BOARD[r].label.toLowerCase()} is sold for ${season}.` });
  }
  return out;
}

export function sectorClash(d, brandId, tier) {
  const sector = sectorOf(brandId);
  return !d.owner && !!sector && d.brand !== brandId && sectorOf(d.brand) === sector && groupOf(d.brand) !== groupOf(brandId)
    && (d.exclusive === sector || (sectorExclusive(sector) && tierRank(d.tier) <= 1 && tierRank(tier) <= 1));
}

/**
 * Where a brand stands with a team: blockers (hard ones stop talks), the highest tier it could take, the seasons a deal could start.
 * -> { blockers: [{ code, text, hard }], open, maxTier, starts: [season], interest, reasons, withTeam, until }
 */
export function standing(state, teamId, brandId, { index = null, renewal = null } = {}) {
  const b = brandById[brandId];
  const blockers = [], block = (code, text, hard = true) => blockers.push({ code, text, hard });
  if (!b) return { blockers: [{ code: 'unknown', text: 'Unknown brand', hard: true }], open: false, maxTier: null, starts: [], interest: 0, reasons: [] };
  const idx = index || brandIndex(state), season = state.season, mine = state.teams[teamId];
  const int = interest(state, teamId, brandId, { index: idx, renewal });
  let starts = state.phase === 'offseason' ? [season + 1] : [season, season + 1];
  let withTeam = null, until = null;

  if (!hasLogo(brandId)) block('logo', 'No approved logo artwork');
  if (NEUTRAL[brandId]) block('neutral', NEUTRAL[brandId]);
  const parentOf = Object.keys(OWNER_BRANDS).find(id => id !== teamId && OWNER_BRANDS[id].includes(brandId) && !(OWNER_BRANDS[teamId] || []).includes(brandId));
  if (parentOf && state.teams[parentOf]) block('owner', `Part of the ownership of ${state.teams[parentOf].short}`);
  const own = deals(state, teamId).filter(d => d.brand === brandId && d.end >= season);
  if (!renewal && own.length) block('partner', `Already a partner of ${mine.short}`);
  if (renewal) starts = [renewal.end + 1];

  const others = (idx.get(brandId) || []).filter(r => r.teamId !== teamId && r.deal.end >= season);
  if (others.length && !isSeries(brandId) && !isMultiTeam(brandId)) {
    const long = others.filter(r => r.deal.end > season);
    const r0 = (long[0] || others[0]); withTeam = r0.teamId; until = Math.max(...others.map(r => r.deal.end));
    const rival = state.teams[r0.teamId].short;
    const tied = others.find(r => r.deal.owner);
    if (tied) block('contract', `Tied to ${state.teams[tied.teamId].short} as part of the team`);
    else if (long.length) block('contract', `Under contract with ${rival} until the end of ${until}`);
    else if (others.every(r => r.deal.leaving) || state.phase === 'offseason') { starts = [season + 1]; block('leaving', `Leaving ${rival} at the end of ${season}. Free from ${season + 1}`, false); }
    else if (seasonProgress(state) >= 0.5) { starts = [season + 1]; block('poach', `In the last year of its ${rival} deal. Open to offers for ${season + 1}`, false); }
    else block('contract', `With ${rival} until the end of ${season}. Talks open from mid-season`);
  }
  // series partners and kit suppliers may back several teams, but only one of them at principal level or above
  let maxRank = 0;
  if (others.length && isSeries(brandId) && !isMultiTeam(brandId)) {
    const top = others.find(r => tierRank(r.deal.tier) <= 1 && !(r.deal.leaving && r.deal.end <= season));
    if (top) { maxRank = 2; block('series', `Already ${top.deal.tier} partner of ${state.teams[top.teamId].short}. Official partner level at most elsewhere`, false); }
  }
  // failed talks: a short wait and one more attempt after the first, the long cooling-off period after the second (the player's team only)
  const ts = teamId === state.teamId ? talkState(state, brandId) : null;
  if (ts && ts.waiting) block('cooldown', waitText(brandId, ts));
  else if (ts && ts.retry) blockers.unshift({ code: 'retry', text: `Second and last attempt. ${b.name} remembers where the talks ended`, hard: false });

  // sector rules
  const sector = b.sector, future = starts[starts.length - 1];
  const live = deals(state, teamId).filter(d => d.brand !== brandId && d.end >= starts[0] && !(d.leaving && d.end < future));
  const sameSector = live.filter(d => sectorOf(d.brand) === sector && isActive(d, future) && !d.owner && groupOf(d.brand) !== groupOf(brandId));
  const holder = sameSector.find(d => d.exclusive === sector);
  if (holder) block('exclusive', `${brandName(holder.brand)} holds ${lc(sectorName(sector))} exclusivity until ${holder.end}`);
  else if (sectorExclusive(sector)) {
    const top = sameSector.find(d => tierRank(d.tier) <= 1);
    if (top) { maxRank = Math.max(maxRank, 2); block('sector', `${brandName(top.brand)} is the team's ${lc(sectorName(sector))} partner. Official partner level at most`, false); }
  }
  if (b.auto) {
    const marque = TEAM_MARQUE[teamId], eng = engineBrandOf(state, teamId);
    const kin = (x) => groupOf(x) === groupOf(brandId);
    const ownerAuto = deals(state, teamId).find(d => d.owner && brandById[d.brand] && brandById[d.brand].auto && !kin(d.brand));
    if (marque && !kin(marque)) block('marque', `${mine.short} is a car maker and will not carry a rival marque`);
    else if (ownerAuto) block('marque', `${brandName(ownerAuto.brand)} is tied to the team and excludes other car makers`);
    else if (eng && !kin(eng) && mine.engine && mine.engine.works) block('works', 'The works engine partner excludes other car makers');
  }
  if (isTobacco(brandId)) { maxRank = Math.max(maxRank, 1); block('tobacco', 'Tobacco and nicotine brands cannot be title partners or appear on drivers and team kit', false); }
  if (isBetting(brandId)) { maxRank = Math.max(maxRank, 1); block('betting', 'Betting brands cannot be title partners', false); }

  // what it can afford and what the team has room for
  const budget = brandBudget(state, brandId, starts[0]);
  let rank = maxRank;
  while (rank < TIERS.length && budget < 0.6 * marketValue(state, teamId, TIERS[rank], starts[0])) rank++;
  // a budget below supplier level still buys a name in the standard row of the partner board and the right to use the team's
  let assocOnly = false;
  if (rank >= TIERS.length) {
    rank = TIERS.length - 1;
    if (budget >= 0.6 * VIS_PRICE.associate * marketValue(state, teamId, 'supplier', starts[0])) assocOnly = true;
    else block('budget', `Its budget does not reach associate level at ${mine.short}`);
  }
  /**
   * Room at a level in a season. assoc: true = as a name on the partner board, false = with a position of its own
   * (the level's servicing limit, see levelLimit), undefined = either. A renewal always has room at the level it holds.
   */
  const roomFor = (tier, s, assoc) => {
    // A sector opening next year cannot be sold early while the incumbent still has it.
    if (s < future && deals(state, teamId).some(d => isActive(d, s) && sectorClash(d, brandId, tier))) return false;
    // the title: free when nobody is signed for it, and the holder's own renewal has room unless another brand has taken it since
    if (tier === 'title') { if (assoc === true) return false; const t = titleDealIn(state, teamId, s); return !t || (!!(renewal && renewal.tier === 'title') && t.brand === brandId); }
    let board = false;
    if (tierRank(tier) >= 2 && assoc !== false) { const f = isTobacco(brandId) ? null : boardFree(state, teamId, s, brandId); board = !f || f.top + f.row > 0; }
    if (assoc === true) return board;
    const taken = levelTaken(state, teamId, tier, s, brandId);
    const pos = !!(renewal && renewal.tier === tier) || taken < levelLimit(state, teamId, tier, taken);
    return assoc === false ? pos : pos || board;
  };
  if (rank === 0 && !starts.some(s => roomFor('title', s))) {
    const t = titleDealIn(state, teamId, starts[starts.length - 1]);
    block('title', `${t ? brandName(t.brand) : 'The title partner'} holds the title position until ${t ? t.end : season}`, false); rank = 1;
  }
  while (rank < TIERS.length - 1 && !starts.some(s => roomFor(TIERS[rank], s))) rank++;
  // a partner can always renew at the level it holds (update 11): it pays for that level today, and a renewal does not count against its limit
  if (renewal && tierRank(renewal.tier) < rank && tierRank(renewal.tier) >= maxRank && starts.some(s => roomFor(renewal.tier, s))) rank = tierRank(renewal.tier);
  if (int.value < 20 && !renewal) block('interest', 'Not looking at a Formula 1 team deal right now');
  // a partner whose deal still runs can only be talked to about the title (update 16): `only` says so to offerIssues and the sheet
  const only = renewal && renewal.step ? { tier: 'title', runs: renewal.runs } : null;
  return { blockers, open: !blockers.some(x => x.hard), maxTier: TIERS[rank], starts, interest: int.value, reasons: int.reasons, withTeam, until, roomFor, assocOnly, only, replaces: renewal && renewal.step ? renewal.id : null };
}

/**
 * Slots that a new deal running from `start` to `end` could be guaranteed: car positions first, then wear, then garage and paddock,
 * best exposure first in each. A position promised to another partner for any year of that term is not free, whether that
 * promise runs now or starts in a later season. Without `end` only the first year is looked at.
 */
export function freeSlots(state, teamId, brandId, tier, start, end = start) {
  end = Math.max(start, end || start);
  const t = state.teams[teamId], cur = (t.livery && t.livery.slots) || {}, out = [];
  const inSeasonNow = state.phase === 'season' && start === state.season;
  for (const id of SLOT_IDS) {
    const slot = slotById[id];
    if (!TIER_CLASSES[tier].includes(slot.cls)) continue;
    if (isTobacco(brandId) && slot.area !== 'car') continue;
    const holder = cur[id];
    // promised to another brand for a year of the term, whoever sits there today
    if (deals(state, teamId).some(d => d.brand !== brandId && d.start <= end && d.end >= start && (d.slots || []).includes(id))) continue;
    if (holder && holder !== brandId) {
      if (ownsSlot(state, teamId, holder)) continue;
      if (inSeasonNow) continue;                                             // only empty slots during a season
      if (deals(state, teamId).some(d => d.brand === holder && isActive(d, start) && (d.slots || []).includes(id))) continue;   // guaranteed to someone else
    } else if (!holder && deals(state, teamId).some(d => d.brand !== brandId && d.start > state.season && isActive(d, start) && (d.slots || []).includes(id))) continue;
    out.push(id);
  }
  return out.sort((a, b) => visRank(slotVis(a)) - visRank(slotVis(b)) || slotById[b].exposure - slotById[a].exposure || SLOT_IDS.indexOf(a) - SLOT_IDS.indexOf(b));
}

/** Can a deal of this level starting in `start` be given the placement its level requires? */
export function placeable(state, teamId, brandId, tier, start) {
  if (tier !== 'title' && tier !== 'principal') return true;
  const free = freeSlots(state, teamId, brandId, tier, start);
  return tier === 'title' ? free.some(id => slotById[id].cls === 'prime') : free.length > 0;
}

/** Why an offer cannot be put to the brand at all (these do not use up a round). -> [text] */
/**
 * Annual fee from which a title partner can buy its way into the team's name. Scales with the team's stature.
 * A partner that already holds the name keeps it at renewal: for that brand the floor is 0.
 */
export const namingFloor = (state, teamId, season) => stepMoney(0.6 * marketValue(state, teamId, 'title', season));
export function namingFloorFor(state, teamId, brandId, season) {
  if (deals(state, teamId).some(d => d.brand === brandId && d.naming && d.end >= season - 1)) return 0;
  return namingFloor(state, teamId, season);
}

export function offerIssues(state, teamId, brandId, offer, st) {
  const issues = [], b = brandById[brandId], t = state.teams[teamId];
  if (!st.starts.includes(offer.start)) issues.push(`A deal with ${b.name} can only start in ${st.starts.join(' or ')}.`);
  if (st.only && offer.tier !== st.only.tier) issues.push(`${b.name} has a deal that runs to ${st.only.runs}. Only the title is on the table before it ends.`);
  if (tierRank(offer.tier) < tierRank(st.maxTier)) {
    const why = st.blockers.find(x => !x.hard && ['sector', 'series', 'title', 'tobacco', 'betting'].includes(x.code));
    issues.push(why ? `${why.text}.` : `${b.name} cannot fund a ${offer.tier} deal at ${t.short}.`);
  } else if (st.roomFor && !st.roomFor(offer.tier, offer.start)) issues.push(offer.tier === 'title' ? `The title position is taken in ${offer.start}.` : `No room for another ${offer.tier} deal in ${offer.start}.`);
  else if (st.roomFor && offer.tier !== 'title') {
    const assoc = visOfOffer(offer) === 'associate';
    if (!assoc && !st.roomFor(offer.tier, offer.start, false)) {
      const taken = levelTaken(state, teamId, offer.tier, offer.start, brandId);
      issues.push(`${t.short} already services ${taken} ${offer.tier === 'partner' ? 'official partners' : `${offer.tier}s`} with a position in ${offer.start}, the most it can.${tierRank(offer.tier) >= 2 ? ` ${b.name} can take a place on the partner board instead.` : ''}`);
    }
  }
  const end = offer.start + offer.years - 1;
  const overlap = deals(state, teamId).filter(d => !d.owner && d.start <= end && d.end >= offer.start);
  const same = overlap.find(d => d.brand === brandId && d.id !== st.replaces);
  if (same) issues.push(`${b.name} already has a signed deal for ${same.start} to ${same.end}.`);
  const reserved = overlap.find(d => sectorClash(d, brandId, offer.tier));
  if (reserved) issues.push(`${brandName(reserved.brand)} has conflicting ${lc(sectorName(b.sector))} rights in ${Math.max(offer.start, reserved.start)}.`);
  if (offer.tier === 'title') {
    const other = overlap.find(d => d.tier === 'title' && d.brand !== brandId);
    if (other) issues.push(`${brandName(other.brand)} holds the title in ${Math.max(offer.start, other.start)}. Choose a term that does not overlap.`);
  }
  // the partner board: a place in a row for every year of the term
  if (offer.board && isTobacco(brandId)) issues.push('Tobacco and nicotine brands are not listed on the partner board.');
  else if (offer.board) {
    const places = boardFree(state, teamId, offer.start, brandId, end), row = BOARD[offer.board];
    if (places[offer.board] < 1) {
      const other = offer.board === 'top' ? 'row' : 'top', span = offer.years > 1 ? `from ${offer.start} to ${end}` : `in ${offer.start}`;
      issues.push(`All ${row.places} places in the ${row.label.toLowerCase()} of the partner board are sold ${span}. ${places[other] > 0 ? `Offer the ${BOARD[other].label.toLowerCase()}` : 'Guarantee a position'}${offer.slots.length ? ' or leave the board out' : ''}.`);
    }
  }
  const free = freeSlots(state, teamId, brandId, offer.tier, offer.start, end);
  const bad = offer.slots.filter(id => !free.includes(id));
  if (bad.length) {
    // free in the first year of the term, promised to another partner from a later one
    const first = freeSlots(state, teamId, brandId, offer.tier, offer.start);
    const later = bad.filter(id => first.includes(id)), plain = bad.filter(id => !first.includes(id));
    if (plain.length) issues.push(`Not available to guarantee: ${plain.map(id => slotById[id].label).join(', ')}.`);
    if (later.length) {
      const who = (id) => deals(state, teamId).filter(d => d.brand !== brandId && d.start > offer.start && d.start <= end && (d.slots || []).includes(id)).sort((x, y) => x.start - y.start)[0];
      issues.push(`Promised to another partner in a later year: ${later.map(id => { const d = who(id); return `${slotById[id].label}${d ? ` (${brandName(d.brand)} from ${d.start})` : ''}`; }).join(', ')}. Shorten the term or choose another position.`);
    }
  }
  if (offer.slots.length > TIER_MAX_SLOTS[offer.tier]) issues.push(`A ${offer.tier} deal can hold ${TIER_MAX_SLOTS[offer.tier]} placements at most.`);
  if (offer.tier === 'title' && !offer.slots.some(id => slotById[id].cls === 'prime')) issues.push('A title partner needs the sidepod, the engine cover or the rear wing.');
  if (offer.tier === 'principal' && !offer.slots.length) issues.push(free.length ? 'A principal partner needs at least one guaranteed placement.'
    : `No principal position on the car is free in ${offer.start}. ${st.starts.some(s => s !== offer.start && placeable(state, teamId, brandId, 'principal', s)) ? `Start the deal in ${st.starts.find(s => s !== offer.start && placeable(state, teamId, brandId, 'principal', s))} or offer official partner level.` : 'Offer official partner level.'}`);
  if (offer.value < 100e3) issues.push('Enter an annual fee.');
  if (offer.tier === 'title' && offer.naming && offer.value >= 100e3) {
    const floor = namingFloorFor(state, teamId, brandId, offer.start);
    if (offer.value < floor) issues.push(`Naming rights at ${t.short} start at ${fmtMoney(floor)} a year. Raise the fee or leave naming rights out.`);
  }
  const v = offer.value, bo = offer.bonus;
  if (bo.win > v * BONUS_LIMIT.win) issues.push(`Win bonus is capped at ${fmtMoney(v * BONUS_LIMIT.win)} (3% of the fee).`);
  if (bo.podium > v * BONUS_LIMIT.podium) issues.push(`Podium bonus is capped at ${fmtMoney(v * BONUS_LIMIT.podium)} (1.5% of the fee).`);
  if (bo.points > v * BONUS_LIMIT.points) issues.push(`Points bonus is capped at ${fmtMoney(v * BONUS_LIMIT.points)} (0.5% of the fee).`);
  if (Object.values(bo.constructors).some(x => x > v * BONUS_LIMIT.constructors)) issues.push(`Championship bonus is capped at ${fmtMoney(v * BONUS_LIMIT.constructors)} (20% of the fee).`);
  if (offer.exclusive) {
    // two brands of one company (J.P. Morgan and Chase) never stand in each other's way
    const clash = overlap.find(d => d.brand !== brandId && sectorOf(d.brand) === b.sector && groupOf(d.brand) !== groupOf(brandId));
    if (clash) issues.push(`Exclusivity cannot be granted while ${brandName(clash.brand)} is a partner in the same sector.`);
  }
  return issues;
}

/**
 * Positions of freeSlots that nobody else has a claim on (update 11): empty, or carrying the logo of a partner that is gone before
 * the term starts. A position with another partner's logo on it is not clean while that partner has a deal for a year of the
 * term, or is in its last year and has not said it will leave. The player may still offer such a position by hand.
 */
export function cleanSlots(state, teamId, brandId, tier, start, end = start) {
  end = Math.max(start, end || start);
  const cur = (state.teams[teamId].livery && state.teams[teamId].livery.slots) || {}, list = deals(state, teamId);
  return freeSlots(state, teamId, brandId, tier, start, end).filter(id => {
    const h = cur[id];
    if (!h || h === brandId) return true;
    return !list.some(d => d.brand === h && ((d.start <= end && d.end >= start) || (d.end === start - 1 && !d.leaving)));
  });
}
/** The class a partner that had `vis` looks at first, then the nearest ones (the more visible of two equally near first). */
const nearest = (vis) => (vis === 'wear' ? ['wear', 'car', 'paddock'] : vis === 'paddock' ? ['paddock', 'wear', 'car'] : ['car', 'wear', 'paddock']);
/**
 * The package a brand asks for at a level. -> { slots, board: 'top' | 'row' | null }
 * A title partner asks for two prime positions and one more, a principal partner for two big ones, an official partner for one
 * good position and a supplier for a small one, each in the most visible class that still has one nobody else has a claim on
 * (cleanSlots). A partner that renews asks first for what it has: its own positions that are still free, or its row of the
 * partner board. Where those have gone it asks for a clean position of the same class, then of the nearest class, then for
 * the headline row of the partner board, then for the standard row. It never asks for a position that carries the logo of a
 * partner that stays. A partner that steps up to the title (update 16) asks for the title package like any new title partner:
 * the positions it has come free when the title deal starts.
 */
export function askPackage(state, teamId, brandId, tier, start, { renewal = null, st = null, end = start } = {}) {
  const all = freeSlots(state, teamId, brandId, tier, start, end);
  const free = all.filter(id => !slotHeld(id, tier));          // a title or principal partner does not ask by itself for a thin position
  const places = isTobacco(brandId) ? { top: 0, row: 0 } : boardFree(state, teamId, start, brandId, end);
  const row = (first) => [first, first === 'top' ? 'row' : 'top'].find(r => places[r] > 0) || null;
  if (renewal && !(tier === 'title' && renewal.tier !== 'title')) {
    // what its contract names, or (a real 2026 partner whose contract names nothing) the positions its logo is on today
    const best = (ids) => (ids || []).filter(id => all.includes(id)).sort((a, b) => slotById[b].exposure - slotById[a].exposure);
    let own = best(renewal.slots); if (!own.length) own = best(renewal.held);
    if (own.length && (tier !== 'title' || own.some(id => slotById[id].cls === 'prime'))) {
      // the holder of the title that stays on as principal partner (update 16): what is left of its own positions, made up to
      // the standard two with the best that are free and nobody has a claim on
      if (renewal.tier === 'title' && tier === 'principal' && own.filter(id => slotById[id].cls !== 'prime').length < 2) {
        const keep = own.filter(id => slotById[id].cls !== 'prime'), cl = new Set(cleanSlots(state, teamId, brandId, tier, start, end));
        const more = free.filter(id => slotById[id].cls !== 'prime' && cl.has(id) && !keep.includes(id)).sort((a, b) => visRank(slotVis(a)) - visRank(slotVis(b)) || slotById[b].exposure - slotById[a].exposure);
        return { slots: [...keep, ...more].slice(0, 2), board: renewal.board && places[renewal.board] > 0 ? renewal.board : null };
      }
      return { slots: own.slice(0, TIER_MAX_SLOTS[tier]), board: renewal.board && places[renewal.board] > 0 ? renewal.board : null };
    }
  }
  const clean = new Set(cleanSlots(state, teamId, brandId, tier, start, end));
  if (tier === 'title') {
    const pool = [...free.filter(id => clean.has(id)), ...free.filter(id => !clean.has(id))];
    const p = pool.filter(id => slotById[id].cls === 'prime').slice(0, 2);
    return { slots: [...p, ...pool.filter(id => !p.includes(id)).slice(0, 3 - p.length)], board: null };
  }
  if (tier === 'principal') {
    // big positions first; of two alike the one nobody has a claim on. A partner that renews only looks at those
    const CLS = ['major', 'minor', 'trim'];
    const pool = free.filter(id => slotById[id].cls !== 'prime' && (!renewal || clean.has(id)))
      .map((id, i) => [id, i]).sort((x, y) => visRank(slotVis(x[0])) - visRank(slotVis(y[0])) || CLS.indexOf(slotById[x[0]].cls) - CLS.indexOf(slotById[y[0]].cls)
        || (clean.has(x[0]) ? 0 : 1) - (clean.has(y[0]) ? 0 : 1) || x[1] - y[1]).map(x => x[0]);
    const p = pool.slice(0, 2);
    return { slots: p.length || renewal ? p : free.slice(0, 1), board: null };
  }
  if (st && ((st.assocOnly && !renewal) || (st.roomFor && !st.roomFor(tier, start, false)))) return { slots: [], board: row(st.assocOnly ? 'row' : 'top') };
  // a name on the board renews as a name on the board, in the row it has
  if (renewal && renewal.vis === 'associate') return { slots: [], board: row(renewal.board || 'row') };
  const pick = hashUnit(state, 'pk', brandId, teamId);
  for (const v of nearest(renewal ? renewal.vis : 'car')) {
    const of = free.filter(id => clean.has(id) && slotVis(id) === v);
    if (!of.length) continue;
    // not every brand asks for the same one: an official partner one of the four best, a supplier one of the four smallest
    const n = Math.min(4, of.length), i = Math.min(n - 1, Math.floor(pick * n));
    return { slots: [tier === 'partner' ? of[i] : of[of.length - n + i]], board: null };
  }
  return { slots: [], board: row('top') };
}
/** The positions of askPackage (kept for callers that only place logos). */
export const packageFor = (state, teamId, brandId, tier, start, opts) => askPackage(state, teamId, brandId, tier, start, opts).slots;

/** The package a brand has in mind when it first sits down: its tier, term, placements and row of the partner board, priced below its limit. */
export function openingAsk(state, teamId, brandId, st, { tier = null, renewal = null, index = null, start = null, years = null } = {}) {
  let tr = tier || st.maxTier;
  if (start == null) {
    // the brand only opens with a package the team can actually deliver: the first start year with room and a position to
    // guarantee, and one level down when the car is sold out at its level in every year it could start
    const room = (t, s) => !st.roomFor || st.roomFor(t, s, tierRank(t) <= 1 ? false : undefined);
    let pick = null;
    for (const t of (tier ? [tier] : TIERS.slice(tierRank(st.maxTier)))) {
      const s = st.starts.find(y => room(t, y) && placeable(state, teamId, brandId, t, y));
      if (s != null) { pick = [t, s]; break; }
    }
    if (pick) { tr = pick[0]; start = pick[1]; }
    else start = st.starts.find(s => room(tr, s)) || st.starts[0];
  }
  // the package is promised for the whole term. Where a position the level needs is promised to another partner from a later
  // year, the brand opens with a shorter term rather than with a package the team cannot deliver
  let yrs = clamp(Math.round(years || preferredYears(state, teamId, brandId, tr)), 1, 5);
  for (const d of deals(state, teamId)) {
    if (d.start <= start || d.start >= start + yrs || d.owner || d.brand === brandId) continue;
    if ((tr === 'title' && d.tier === 'title') || sectorClash(d, brandId, tr)) yrs = d.start - start;
  }
  const pack = () => askPackage(state, teamId, brandId, tr, start, { renewal, st, end: start + yrs - 1 });
  const thin = (p) => (tr === 'title' ? !p.slots.some(id => slotById[id].cls === 'prime') : tr === 'principal' ? !p.slots.length : false);
  let pkg = pack();
  while (!years && yrs > 1 && thin(pkg)) { yrs--; pkg = pack(); }
  // a principal partner that renews and finds its positions gone, with no other position that is free of a claim, does not ask
  // for somebody else's: it opens one level down, on the partner board. The player can still offer it a position by hand
  if (renewal && tr === 'principal' && thin(pkg)) { tr = 'partner'; yrs = clamp(Math.round(years || preferredYears(state, teamId, brandId, tr)), 1, 5); pkg = pack(); }
  const offer = cleanOffer(state, { tier: tr, years: yrs, slots: pkg.slots, board: pkg.board, naming: tr === 'title', start, value: 1e6 }, brandId);
  let v = valuation(state, teamId, brandId, offer, { index, renewal });
  // a brand opens below its limit: by a little for a title or principal place, where it has rivals, and for a partner that renews
  // on what it pays today, which is not shopping around. A content partner whose team has not gone backwards never opens below
  // today's fee for the same package (update 16)
  const open = (val) => {
    const k = val.keep && val.keep.used ? 0.82 : tierRank(offer.tier) <= 1 ? 0.84 : 0.8;
    let x = val.W * (k + 0.06 * val.interest.value / 100);
    const kp = val.keep;
    // A continuing partner offers part of the upside up front. A flat bid every year
    // otherwise hides moderate growth behind the opening negotiation discount.
    if (kp && kp.share >= 1 && kp.pkg >= 0.995 && renewal.tier === offer.tier) {
      const uplift = Math.min(kp.moved, val.W) - renewal.value;
      if (uplift >= 0 || kp.form >= 1) x = Math.max(x, Math.min(val.W, renewal.value + 0.46 * Math.max(0, uplift)));
    }
    const stepped = stepMoney(x);
    return stepped > val.W ? Math.floor(val.W / 10e3) * 10e3 : stepped;
  };
  offer.value = open(v);
  if (offer.naming) {
    // the name has a price: a brand that can pay it opens there, one that cannot asks for the title position without the name
    const floor = namingFloorFor(state, teamId, brandId, offer.start);
    if (offer.value < floor) {
      if (v.W >= floor) offer.value = floor;
      else { offer.naming = false; v = valuation(state, teamId, brandId, offer, { index, renewal }); offer.value = open(v); }
    }
  }
  return { offer, W: v.W };
}

/**
 * Brands a team could talk to, most promising first.
 * -> [{ brand, interest, maxTier, tier, vis, board (level, visibility class and row of the partner board of the package it would open with), estValue: [lo, hi], blockers: [text], open, reasons, sector, withTeam, until, starts }]
 */
export function prospects(state, teamId = state.teamId) {
  const idx = brandIndex(state), out = [], season = state.season, c = com(state);
  for (const b of BRANDS) {
    if (!hasLogo(b.id) || isOwnerBrand(teamId, b.id)) continue;
    if (deals(state, teamId).some(d => d.brand === b.id && d.end >= season)) continue;     // current partners live in the portfolio and renewals
    const st = standing(state, teamId, b.id, { index: idx });
    let est = [0, 0], vis = null, tier = st.maxTier, row = null;
    if (!st.blockers.some(x => x.code === 'budget' || x.code === 'logo')) {
      const ask = openingAsk(state, teamId, b.id, st, { index: idx });
      vis = visOfOffer(ask.offer); tier = ask.offer.tier; row = ask.offer.board;
      const t = teamId === state.teamId && c.talks[b.id];
      { const ts = talkState(state, b.id); est = band(state, teamId, b.id, ask.W, Math.min(6, t ? (t.prior || 0) + (t.round || 0) : (ts.mem && ts.mem.rounds) || 0)); }
    }
    out.push({ brand: b.id, interest: st.interest, maxTier: st.maxTier, tier, vis, board: row, estValue: est, blockers: st.blockers.map(x => x.text), hard: st.blockers.filter(x => x.hard).map(x => x.text),
      open: st.open, reasons: st.reasons, sector: b.sector, withTeam: st.withTeam, until: st.until, starts: st.starts });
  }
  return out.sort((a, b) => (b.open - a.open) || b.interest - a.interest || (a.brand < b.brand ? -1 : 1));
}
