// Commercial department, a team founded in the career (fm_commercial_dept, update 12). Pure, Node safe.
// Which brands would be title partner of a new team and what they would pay, and the commercial side of the entry itself:
// the title deal, a small set of starting partners, their positions and the livery record.
import { uid, posScore, yearOf, START_DATE } from '../services.js';
import { BRANDS, brandById, SLOT_IDS, hasLogo, isMultiTeam, TIERS } from './data.js';
import { com, deals, feeIn, isActive, brandIndex, stepMoney, cleanOffer, visOfOffer, isOwnerBrand, isTobacco, sectorName } from './model.js';
import { standing, valuation, preferredYears, askPackage, offerIssues, expectedPos, brandBudget, marketValue } from './market.js';
import { takeSlots, autoPlace, acceptExposure } from './placement.js';
import { fillVacancies } from './lifecycle.js';

const ID = 'team12';                    // CUSTOM_TEAM_ID of js/data/season.js
const HERITAGE_NEW = 20;                // as in js/mgr/game.js: a team founded in the career has no history at all
/** Share of its limit a brand pays to be title partner of a team that has not raced yet. The fee is quoted, not negotiated. */
export const ENTRY_TITLE_SHARE = 0.9;
/** Partners a new team opens its doors with, and the size its commercial team builds towards in its first seasons. */
export const ENTRY_START = { title: 1, principal: 1, partner: 3, supplier: 1 };
export const ENTRY_BASE = { title: 1, principal: 2, partner: 6, supplier: 2 };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const r1 = (v) => Math.round(v * 10) / 10;
const blankSlots = () => { const slots = {}; for (const id of SLOT_IDS) slots[id] = null; return slots; };

/**
 * The career with the new team as it stands on the day it is entered: no partners, no drivers, an empty car. The brands are asked
 * about this team before it exists, and again when it is entered; both times they look at the same blank team, so the fee in the
 * list is the fee that is signed. Nothing in the career is changed: the copy shares everything but the team table.
 */
function blank(state, season) {
  const real = state.teams[ID] || null;
  const n = Object.keys(state.teams).filter(id => id !== ID).length + 1;
  const prestige = real && real.form && typeof real.form.prestige === 'number' ? real.form.prestige : Math.round(0.55 * posScore(n, n) + 0.45 * HERITAGE_NEW);
  const team = {
    id: ID, name: (real && real.name) || 'The new team', short: (real && real.short) || 'the new team', custom: true, since: season,
    form: { prestige, lastPos: n, seasons: 0, recent: [] }, sponsors: [], drivers: [], livery: { slots: blankSlots(), colors: null, design: null, rev: 0 },
  };
  return { ...state, teams: { ...state.teams, [ID]: team } };
}

/** One brand's answer to the title position of the new team for a first season. -> { ok, reason, fee, years, offer, interest } */
function quote(g, brandId, season, idx) {
  const st = standing(g, ID, brandId, { index: idx });
  const out = { brand: brandId, ok: false, reason: '', fee: 0, years: 0, offer: null, interest: st.interest, hard: null };
  const hard = st.blockers.find(x => x.hard);
  // a brand under contract elsewhere stays in the list with its reason, and with what it would pay if it were free
  let held = null;
  if (hard && hard.code === 'contract') held = { hard: 'contract', reason: `${hard.text}.` };
  else if (hard) { out.hard = hard.code; out.reason = `${hard.text}.`; return out; }
  if (st.maxTier !== 'title') {
    const why = st.blockers.find(x => ['tobacco', 'betting', 'series'].includes(x.code));
    out.hard = why ? why.code : 'budget';
    out.reason = why ? `${why.text}.` : 'Its budget does not reach a title partnership.';
    return out;
  }
  if (!held && !st.starts.includes(season)) { const soft = st.blockers.find(x => x.code === 'leaving' || x.code === 'poach'); held = { hard: 'later', reason: soft ? `${soft.text}.` : `Not free for ${season}.` }; }
  const years = Math.max(2, Math.min(5, Math.round(preferredYears(g, ID, brandId, 'title'))));
  const pkg = askPackage(g, ID, brandId, 'title', season, { st, end: season + years - 1 });
  // the title partner of a new team also heads its partner board: a place in the headline row comes with the package
  // and the chest of the race suit, as the builder's preview shows it
  const slots = [...pkg.slots]; if (SLOT_IDS.includes('suitChest') && !slots.includes('suitChest')) slots.push('suitChest');
  const offer = cleanOffer(g, { tier: 'title', years, slots, board: pkg.board || 'top', naming: false, start: season, value: 1e6 }, brandId);
  const v = valuation(g, ID, brandId, offer, { index: idx });
  offer.value = stepMoney(v.W * ENTRY_TITLE_SHARE);
  if (!(offer.value >= 1e6) || (!held && offerIssues(g, ID, brandId, offer, st).length)) { out.hard = 'value'; out.reason = 'A new team is not worth a title partnership to it.'; return out; }
  if (held) return { ...out, ...held, fee: offer.value, years };
  return { ...out, ok: true, fee: offer.value, years, offer };
}

/**
 * Brands that would be title partner of a new team in its first season, with the fee each would pay: the best fits first, then
 * well known brands that cannot, each with the reason in one line.
 * -> [{ brand, name, fee, years, sector, ok, reason }]
 * The fee is a year, in the dollars of that season, for the title position without naming rights: the team keeps the name its
 * founder gave it. Asking again after the team is entered gives the same list, since every brand is asked about the blank team.
 */
export function entryTitles(state, season = null) {
  if (!state || !state.teams) return [];
  if (season == null) season = state.phase === 'offseason' ? state.season + 1 : state.season;
  // the form of the new team screen asks again on every change: the same career on the same day with the same deals gets the same list
  const key = `${season}|${state.date}|${state.phase}|${(state.rng && state.rng.seed) || 0}|` + Object.keys(state.teams).map(id => (id === ID ? '' : JSON.stringify(state.teams[id].sponsors || []))).join('|');
  if (memo && memo.key === key) return memo.list.map(r => ({ ...r }));
  const list = titleList(state, season);
  memo = { key, list };
  return list.map(r => ({ ...r }));
}
let memo = null;
function titleList(state, season) {
  const g = blank(state, season), idx = brandIndex(g);
  const ok = [], no = [];
  const floor = 0.6 * marketValue(g, ID, 'title', season);
  for (const b of BRANDS) {
    if (!hasLogo(b.id) || isOwnerBrand(ID, b.id) || isTobacco(b.id) || isMultiTeam(b.id)) continue;
    const big = brandBudget(g, b.id, season) >= floor;
    if (!big) continue;
    const q = quote(g, b.id, season, idx);
    const row = { brand: b.id, name: b.name, fee: q.fee, years: q.years, sector: sectorName(b.sector), ok: q.ok, reason: q.reason };
    if (q.ok) ok.push([row, q.interest]);
    else if ((q.hard === 'contract' || q.hard === 'later') && q.fee > 0) no.push([row, brandBudget(g, b.id, season)]);
  }
  ok.sort((a, b) => b[1] - a[1] || b[0].fee - a[0].fee || (a[0].brand < b[0].brand ? -1 : 1));
  no.sort((a, b) => b[1] - a[1] || (a[0].brand < b[0].brand ? -1 : 1));
  return [...ok.map(x => x[0]), ...no.slice(0, Math.max(12, 40 - ok.length)).map(x => x[0])];
}

/**
 * The commercial side of an entry (js/mgr/game.js foundTeam calls it after the car and the people):
 * the title deal with the brand chosen at the fee of entryTitles, a small set of starting partners signed by the team's own
 * commercial staff, every logo placed, the livery record, and the team's place in the tables of this department.
 * -> { title: deal | null, partners: [deal] }
 */
export function onTeamAdded(state, teamId, { def = null, season = null, form = null } = {}) {
  const t = state.teams && state.teams[teamId];
  if (!t) return null;
  const c = com(state);
  if (season == null) season = t.since || (state.phase === 'offseason' ? state.season + 1 : state.season);
  if (!Array.isArray(t.sponsors)) t.sponsors = [];
  if (!t.livery) t.livery = { slots: blankSlots(), colors: null, design: (def && def.livery && def.livery.design) || null, rev: 0 };
  if (!c.naming) c.naming = {};
  if (!c.base) c.base = {};

  // the title partner the founder chose, on the terms it was shown
  let title = t.sponsors.find(d => d.tier === 'title' && !d.owner) || null;
  const brand = form && form.title;
  if (!title && brand && brandById[brand]) {
    const g = blank(state, season), q = quote(g, brand, season, brandIndex(g));
    if (q.ok) {
      const o = q.offer;
      title = {
        id: uid(state, 'd'), brand, tier: 'title', value: o.value, start: season, end: season + q.years - 1, slots: [...o.slots], naming: false,
        bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null, signed: 'ai', satisfaction: 62, est: false,
        exp: r1(expectedPos(state, teamId)), vis: visOfOffer(o), ...(o.board ? { board: o.board } : {}),
      };
      acceptExposure(title);
      t.sponsors.push(title);
      takeSlots(state, teamId, title);
      autoPlace(state, teamId, { onlyBrands: [brand] });
    }
  }
  c.naming[teamId] = '';      // nobody has bought the name: the team races under the name its founder gave it

  // a few partners from day one, then the size the commercial team works towards
  c.base[teamId] = { ...ENTRY_START };
  const partners = fillVacancies(state, teamId, ENTRY_START.principal + ENTRY_START.partner + ENTRY_START.supplier, { tiers: TIERS.filter(x => x !== 'title') });
  c.base[teamId] = { ...ENTRY_BASE };
  autoPlace(state, teamId);
  t.livery.rev = 0;

  // entered with the year under way: the months already paid out to the other teams come with the first monthly payment
  const paid = c.paid || state.date.slice(0, 7);
  if (yearOf(state.date) === season && +paid.slice(0, 4) === season) {
    // a career starts in February 2026 and its first payment is March's: the months before that were paid to nobody
    const first = season === yearOf(START_DATE) ? +START_DATE.slice(5, 7) + 1 : 1, last = +paid.slice(5, 7);
    let sum = 0;
    for (const d of deals(state, teamId)) if (!d.owner && d.value > 0 && isActive(d, season)) sum += feeIn(d, season) / 12 * (last - first + 1);
    if (last >= first && sum > 0) {
      if (!c.arrears) c.arrears = {};
      c.arrears[teamId] = { season, amount: Math.round(sum), label: `Partner fees, ${last === first ? MONTHS[first - 1] : `${MONTHS[first - 1]} to ${MONTHS[last - 1]}`} ${season}` };
    }
  }
  return { title, partners };
}
