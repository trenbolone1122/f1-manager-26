// Commercial department, shared model helpers (fm_commercial_dept). Pure, Node safe.
// State owned here: team.sponsors, team.livery, team.name/short, state.brands and state.commercial
// (state.commercial = { paid: 'YYYY-MM', talks: { [brandId]: talks }, offers: [namingOffer], pendingName: null | { name, short, season } }).
import { clamp, seedFor } from '../services.js';
import { brandById, sectorById, OWNER_BRANDS, TIERS, tierRank, slotById, SLOT_IDS, SLOT_VIEW, lc } from './data.js';

export const MAX_ROUNDS = 3;
// The first failed talks with a brand cost a short wait and leave one more attempt; the second costs the long cooling-off period.
export const RETRY_DAYS = 14;
// Slot classes a tier may hold, and how many placements one deal may hold in total (57 positions since update 2, 73 since update 5, more of the car, the garage and the pit wall since update 11).
export const TIER_CLASSES = { title: ['prime', 'major', 'minor', 'trim'], principal: ['prime', 'major', 'minor', 'trim'], partner: ['major', 'minor', 'trim'], supplier: ['minor', 'trim'] };
export const TIER_MAX_SLOTS = { title: 16, principal: 8, partner: 4, supplier: 3 };
// Most deals with a position of their own that a team can service at each level (update 11: 10 principal partners, 40 official
// partners, 24 suppliers). A renewal never counts against the limit of its own level, and the player's team always has room for
// one more principal partner than it has signed (market.js levelLimit). Names on the partner board sit outside these limits.
export const TIER_CAPACITY = { title: 1, principal: 10, partner: 40, supplier: 24 };
/**
 * The partner board (update 11) has two rows, each with a fixed number of places and a price of its own:
 * the headline row (8 large places along the top) and the standard row (52 names below it).
 * price: the share of an on car package at the brand's level that a name in the row pays when it has no position of its own.
 * addOn: what a place in the row adds to the price of a package that has a position. servicing: share of the fee, a year.
 * usual and crowd: the standard row is worth its full price up to `usual` names; every name beyond shares the wall and pays `crowd` less.
 */
const places = (id, n) => { const s = slotById[id]; return s && s.places > 0 ? Math.round(s.places) : n; };
export const BOARD = {
  top: { id: 'top', slot: 'boardTop', label: 'Headline row', places: places('boardTop', 8), price: 0.40, addOn: 0.03, servicing: 0.015 },
  row: { id: 'row', slot: 'boardRow', label: 'Standard row', places: places('boardRow', 52), price: 0.25, addOn: 0.01, servicing: 0.01, usual: 24, crowd: 0.02 },
};
export const BOARD_ROWS = ['top', 'row'];
/** Names the partner board can carry in all. */
export const BOARD_CAPACITY = BOARD.top.places + BOARD.row.places;
// Exposure (slot exposure units) a deal of each tier normally receives. Used for the placement term and for partner satisfaction.
export const TIER_EXPOSURE = { title: 46, principal: 13, partner: 4, supplier: 1.5 };

// ---- visibility classes -----------------------------------------------------------------------------------------
// What a partner gets decides what it pays. The class of a deal is the most visible kind of position its contract names;
// a deal that names none is an associate: a name on the partner board (see BOARD above).
export const VIS = ['car', 'wear', 'paddock', 'associate'];
export const VIS_LABEL = { car: 'On car (TV)', wear: 'Driver and team wear', paddock: 'Garage and paddock', associate: 'Partner board' };
/** Price point of each class: the share of what the brand would pay for a car position at its level. */
export const VIS_PRICE = { car: 1, wear: 0.75, paddock: 0.5, associate: 0.25 };
/** Hospitality, activation and account management a year, as a share of the fee. */
export const VIS_SERVICING = { car: 0.04, wear: 0.03, paddock: 0.02, associate: 0.01 };
export const visRank = (v) => { const i = VIS.indexOf(v); return i < 0 ? VIS.length : i; };
// Team wear by id: the team shirt and jacket (every position on them), the cap, the pit crew and the pit wall headsets.
const TEAM_WEAR = /^(teamShirt|teamJacket|cap|crew|headset)/;
// The groups the screens list positions in. Since update 11 the garage, the pit wall and the paddock are groups of their own
// (they follow the view the livery data gives each position); with livery data from before, they are one group.
const KIT_VIEWS = ['garage', 'pitwall', 'paddock'];
const SPLIT = Object.values(SLOT_VIEW).some(v => v === 'pitwall' || v === 'paddock');
const kitGroup = (slotId) => (SPLIT && KIT_VIEWS.includes(SLOT_VIEW[slotId]) ? SLOT_VIEW[slotId] : 'paddock');
/** 'car' | 'helmet' | 'suit' | 'teamwear' | 'garage' | 'pitwall' | 'paddock', or 'board' for the rows of the partner board. */
export function slotGroup(slotId) {
  const s = slotById[slotId]; if (!s) return null;
  if (s.cls === 'board') return 'board';
  if (s.area === 'car' || s.area === 'helmet') return s.area;
  if (s.area === 'suit' || s.area === 'wear') return 'suit';
  return TEAM_WEAR.test(slotId) ? 'teamwear' : kitGroup(slotId);
}
export const SLOT_GROUPS = [
  { id: 'car', label: 'Car', vis: 'car' }, { id: 'helmet', label: 'Helmet', vis: 'wear' }, { id: 'suit', label: 'Race suit and driver wear', vis: 'wear' },
  { id: 'teamwear', label: 'Team wear', vis: 'wear' },
  ...(SPLIT ? [{ id: 'garage', label: 'Garage', vis: 'paddock' }, { id: 'pitwall', label: 'Pit wall', vis: 'paddock' }, { id: 'paddock', label: 'Paddock', vis: 'paddock' }]
    : [{ id: 'paddock', label: 'Garage and paddock', vis: 'paddock' }]),
].filter(g => SLOT_IDS.some(id => slotGroup(id) === g.id));
/** Visibility class a position belongs to: 'car' | 'wear' | 'paddock', or null for the partner board (which nobody holds). */
export function slotVis(slotId) {
  const s = slotById[slotId]; if (!s || s.cls === 'board') return null;
  const g = slotGroup(slotId);
  return g === 'car' ? 'car' : KIT_VIEWS.includes(g) ? 'paddock' : 'wear';
}
/** The most visible class among a list of positions, or null for an empty list. */
export function visOfSlots(slots) {
  let best = null;
  for (const id of slots || []) { const v = slotVis(id); if (v && (best == null || visRank(v) < visRank(best))) best = v; }
  return best;
}
/** Class of an offer (cleanOffer shape): a title partner is always on the car, a package without a position is an associate. */
export const visOfOffer = (o) => (o.tier === 'title' ? 'car' : visOfSlots(o.slots) || 'associate');
/** Class of a signed deal. Stored on the deal when it is signed (deal.vis); older records fall back to their positions and level. */
export function visOf(deal) {
  if (!deal) return 'associate';
  if (deal.vis && VIS.includes(deal.vis)) return deal.vis;
  if (deal.owner) return 'car';
  return visOfSlots(deal.slots) || (deal.tier === 'title' || deal.tier === 'principal' ? 'car' : 'associate');
}
export const isAssociate = (deal) => visOf(deal) === 'associate';
const classOf = (x) => (x.id ? visOf(x) : x.vis && VIS.includes(x.vis) ? x.vis : visOfOffer(x));
const rowId = (v) => (v === 'top' || v === 'row' ? v : null);
/**
 * The row of the partner board a deal or an offer has a place in: 'top' | 'row' | null.
 * A partner without a position of its own is by definition on the board (the standard row unless its deal names the headline row);
 * a partner with a position has a place only when its deal names one. Nicotine brands are never listed.
 */
export function boardOf(x) {
  if (!x || x.owner || (x.brand && isTobacco(x.brand))) return null;
  const b = rowId(x.board);
  if (classOf(x) !== 'associate') return b;
  return b || (tierRank(x.tier) >= 2 ? 'row' : null);
}
/** Price point of a class with or without a place on the board: the share of an on car package at the brand's level. */
export function visPrice(vis, board = null) {
  const b = rowId(board);
  if (vis === 'associate') return b === 'top' ? BOARD.top.price : VIS_PRICE.associate;
  return (VIS_PRICE[vis] || VIS_PRICE.car) * (1 + (b ? BOARD[b].addOn : 0));
}
/** Price point of a deal or an offer (cleanOffer shape): 1 = an on car package. */
export const pricePoint = (x) => visPrice(classOf(x), boardOf(x));
export function servicingRate(dealOrOffer) {
  const vis = classOf(dealOrOffer);
  return vis === 'associate' && boardOf(dealOrOffer) === 'top' ? BOARD.top.servicing : VIS_SERVICING[vis];
}
export const BONUS_LIMIT = { win: 0.03, podium: 0.015, points: 0.005, constructors: 0.2 };   // share of the annual fee, per event

export const unit = (n) => (n >>> 0) / 4294967296;
/** Deterministic 0..1 value for this save and these keys. Never advances a random stream, so asking twice gives the same answer. */
export const hashUnit = (state, ...parts) => unit(seedFor(state, ...parts));

export function com(state) {
  if (!state.commercial) state.commercial = { paid: null, talks: {}, offers: [], pendingName: null };
  const c = state.commercial;
  if (!c.talks) c.talks = {};
  if (!c.offers) c.offers = [];
  return c;
}
/**
 * What the save remembers about a brand and the player: { cooldownUntil, relationship, approached?,
 *   fails (failed talks in the current cycle: 1 = one more attempt is left, 2 = the long cooling-off period), failedOn (ISO date of the last failure),
 *   why ('ended' when the wait follows a terminated deal, 'unhappy' when a partner left unhappy), note (true while the "will talk again" inbox note is due),
 *   mem (what the brand remembers of the first talks: { offer, frac, rounds, season }) }.
 * A brand the save has never met has no record: it reads as the defaults.
 */
export function brandState(state, brandId, create = false) {
  if (!state.brands) state.brands = {};
  let b = state.brands[brandId];
  if (!b && create) b = state.brands[brandId] = { cooldownUntil: null, relationship: 0 };
  return b || { cooldownUntil: null, relationship: 0 };
}
/**
 * Where the player stands with a brand after failed talks. Pure: reads the save, changes nothing.
 * -> { fails: 0 | 1 | 2, waiting (a wait is running), until (ISO date or null), retry (the second and last attempt is open now), why, mem }
 */
export function talkState(state, brandId) {
  const b = brandState(state, brandId);
  const waiting = !!b.cooldownUntil && b.cooldownUntil > state.date;
  // the long period is over: the cycle starts again
  const fails = (b.fails || 0) >= 2 && !waiting ? 0 : (b.fails || 0);
  return { fails, waiting, until: waiting ? b.cooldownUntil : null, retry: fails === 1 && !waiting, why: waiting ? (b.why || null) : null, mem: fails === 1 ? (b.mem || null) : null };
}
export const relationship = (state, brandId) => brandState(state, brandId).relationship || 0;
export function nudgeRelationship(state, brandId, d) {
  const b = brandState(state, brandId, true);
  b.relationship = clamp(Math.round((b.relationship || 0) + d), -100, 100);
}

export const deals = (state, teamId) => (state.teams[teamId] && state.teams[teamId].sponsors) || [];
export const isActive = (deal, season) => deal.start <= season && deal.end >= season;
/** The season whose car is being laid out: next year's in the off-season, this year's otherwise. */
export const layoutSeason = (state) => (state.phase === 'offseason' ? state.season + 1 : state.season);
export const layoutOpen = (state) => state.phase === 'preseason' || state.phase === 'offseason';
/** Annual fee of a deal in a given season (the escalator steps the fee up each year). */
export function feeIn(deal, season) {
  const k = Math.max(0, season - deal.start);
  return Math.round(deal.value * Math.pow(1 + (deal.esc || 0) / 100, k));
}
export const isOwnerBrand = (teamId, brandId) => (OWNER_BRANDS[teamId] || []).includes(brandId);
/** Owner and parent brands: by the fixed list, or because the team's deal with the brand is flagged owner in the data. */
export const ownsSlot = (state, teamId, brandId) => isOwnerBrand(teamId, brandId) || deals(state, teamId).some(d => d.brand === brandId && d.owner);
export const sectorOf = (brandId) => (brandById[brandId] && brandById[brandId].sector) || null;
export const sectorExclusive = (sectorId) => !!(sectorById[sectorId] && sectorById[sectorId].exclusive);
export const sectorName = (sectorId) => (sectorById[sectorId] && sectorById[sectorId].name) || String(sectorId || '');
/** 'alcohol' | 'nicotine' | 'betting' | null: categories with advertising limits (SECTORS[].restricted). */
export const restriction = (brandId) => { const s = sectorById[sectorOf(brandId)]; return (s && s.restricted) || null; };
export const isTobacco = (brandId) => restriction(brandId) === 'nicotine';
export const isBetting = (brandId) => restriction(brandId) === 'betting';

export function findDeal(state, dealId) {
  for (const teamId of Object.keys(state.teams)) {
    const d = deals(state, teamId).find(x => x.id === dealId);
    if (d) return { teamId, deal: d };
  }
  return null;
}
/** Every deal in the paddock by brand: Map brandId -> [{ teamId, deal }]. */
export function brandIndex(state) {
  const m = new Map();
  for (const teamId of Object.keys(state.teams)) for (const deal of deals(state, teamId)) {
    if (!m.has(deal.brand)) m.set(deal.brand, []);
    m.get(deal.brand).push({ teamId, deal });
  }
  return m;
}
/** Deals of a team that count for a season, best tier and value first. */
export function dealsIn(state, teamId, season) {
  return deals(state, teamId).filter(d => isActive(d, season)).sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || b.value - a.value);
}
/** The deal of a brand with a team that covers the season (the latest one when a renewal overlaps). */
export function dealOf(state, teamId, brandId, season) {
  let best = null;
  for (const d of deals(state, teamId)) if (d.brand === brandId && isActive(d, season) && (!best || d.start > best.start)) best = d;
  return best;
}
export const cleanBonus = (b) => {
  const n = (v) => Math.max(0, Math.round(+v || 0));
  const out = { win: n(b && b.win), podium: n(b && b.podium), points: n(b && b.points), constructors: {} };
  if (b && b.constructors) for (const k of Object.keys(b.constructors)) { const p = Math.round(+k), v = n(b.constructors[k]); if (p >= 1 && p <= 11 && v > 0) out.constructors[p] = v; }
  return out;
};
export const hasBonus = (b) => !!b && (b.win > 0 || b.podium > 0 || b.points > 0 || Object.keys(b.constructors || {}).length > 0);
export const stepMoney = (v) => { const s = v >= 20e6 ? 250e3 : v >= 5e6 ? 100e3 : v >= 1e6 ? 50e3 : 10e3; return Math.max(0, Math.round(v / s) * s); };

/**
 * Normalises an offer from the UI or the AI into the shape the valuation works on.
 * board (update 11, always the last key): the row of the partner board the package includes, 'top' | 'row' | null. A package
 * of an official partner or a supplier without a position is a name on the board: it takes the standard row unless the offer
 * names the headline row. Pass the brand so that a nicotine brand, which is never listed, gets none.
 */
export function cleanOffer(state, o = {}, brandId = null) {
  const tier = TIERS.includes(o.tier) ? o.tier : 'partner';
  const slots = [...new Set((o.slots || []).filter(id => slotById[id] && slotById[id].cls !== 'board'))];
  slots.sort((a, b) => SLOT_IDS.indexOf(a) - SLOT_IDS.indexOf(b));
  const startMin = state.phase === 'offseason' ? state.season + 1 : state.season;
  let board = o.board === 'top' || o.board === 'row' ? o.board : null;
  if (!slots.length && !board && tierRank(tier) >= 2) board = 'row';
  if (brandId && isTobacco(brandId)) board = null;
  return {
    tier, value: Math.max(0, Math.round(+o.value || 0)), years: clamp(Math.round(+o.years || 1), 1, 5), slots,
    naming: tier === 'title' && !!o.naming, bonus: cleanBonus(o.bonus), exclusive: !!o.exclusive,
    esc: clamp(Math.round((+o.esc || 0) * 2) / 2, 0, 10), start: clamp(Math.round(+o.start || startMin), startMin, state.season + 1),
    board,
  };
}
export const sameOffer = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
