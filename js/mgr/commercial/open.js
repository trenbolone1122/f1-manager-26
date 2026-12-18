// Commercial department, open positions (fm_commercial_dept). Pure, Node safe.
// A position is open when nobody is in it for the car being laid out and somebody can take it: a partner that waits for a
// position, a current partner that may add a logo there, or a brand on the market that would sign for it. A position that is
// promised to a deal that starts later, or that nobody can take, is not open and is never counted as open.
import { BRANDS, SLOT_IDS, slotById, tierRank, hasLogo, brandName } from './data.js';
import {
  deals, layoutSeason, layoutOpen, isOwnerBrand, isTobacco, brandIndex, cleanOffer, talkState, com,
  TIER_CLASSES, SLOT_GROUPS, slotGroup, visOfOffer,
} from './model.js';
import { standing, freeSlots, valuation, band, preferredYears } from './market.js';
import { slotMap, slotRule, placements, boardRows } from './placement.js';

/** The deal that promises a position to a brand that is not sitting in it (a deal that starts next year, as a rule), or null. */
function promised(state, teamId, slotId, holder, season) {
  return deals(state, teamId).find(d => !d.owner && d.brand !== holder && d.end >= season && (d.slots || []).includes(slotId)) || null;
}

/** A free-positions lookup shared by every brand that has no deal with the team: only nicotine brands differ (car positions only). */
function freeLookup(state, teamId) {
  const cache = new Map();
  return (brandId, tier, start) => {
    const key = `${tier}|${start}|${isTobacco(brandId) ? 1 : 0}`;
    let set = cache.get(key);
    if (!set) { set = new Set(freeSlots(state, teamId, brandId, tier, start, start)); cache.set(key, set); }
    return set;
  };
}
// Levels that fit a position sold on its own, best fit first. A prime position is for a title or principal partner, a major one for
// a principal or an official partner. Anything smaller is an official partner's or a supplier's; a principal takes it alone only when
// no lower level has room. A title partner is never opened for less than a prime position (its level asks for one).
const FIT_LEVELS = { prime: ['title', 'principal'], major: ['principal', 'partner'], minor: ['partner', 'supplier', 'principal'], trim: ['partner', 'supplier', 'principal'] };
/** The level and start year at which a brand that is open to talks could be promised a position on its own, or null. Best fit first. */
function fitFor(state, teamId, brandId, st, slotId, free) {
  if (!st || !st.open || st.assocOnly) return null;
  const cls = slotById[slotId] && slotById[slotId].cls;
  if (!cls || cls === 'board') return null;
  const top = tierRank(st.maxTier);
  for (const tier of (FIT_LEVELS[cls] || []).filter(t => tierRank(t) >= top)) {
    if (!TIER_CLASSES[tier].includes(cls)) continue;
    for (const start of st.starts) {
      if (st.roomFor && !st.roomFor(tier, start, false)) continue;
      if (free(brandId, tier, start).has(slotId)) return { tier, start };
    }
  }
  return null;
}
/** Brands the team has no deal with and could talk to. */
function* candidates(state, teamId) {
  const idx = brandIndex(state), season = state.season;
  for (const b of BRANDS) {
    if (!hasLogo(b.id) || isOwnerBrand(teamId, b.id)) continue;
    if (deals(state, teamId).some(d => d.brand === b.id && d.end >= season)) continue;
    const st = standing(state, teamId, b.id, { index: idx });
    if (st.open && !st.assocOnly) yield { b, st, idx };
  }
}

/**
 * Open positions on the car and kit being laid out, and what fills each one.
 * -> {
 *   season, layoutOpen, total (open positions),
 *   areas: [{ id, label, vis, total, filled, open, held, slots: [open slot ids, best first], place: { brand, slot } | null, market (brands that would take one) }],
 *   slots: { [slotId]: { id, group, state: 'filled' | 'open' | 'held' | 'closed', brand, leaving, heldFor: { brand, from } | null,
 *                        place: [brandId], extra, market, action: 'place' | 'market' | 'extra' | null, text } },
 *   waiting: [{ brand, deal, owed, fits: [open slot ids it may take] }],
 *   board: { top: { places, sold, free, names }, row: { places, sold, free, names } } (update 11: the two rows of the partner board; free = places still for sale),
 * }
 * The rows of the partner board are not positions: they are counted in `board`, not in `total` or `areas`. market: false skips the count of brands on the market (0 everywhere).
 */
export function openPositions(state, teamId = state.teamId, { market = true } = {}) {
  const season = layoutSeason(state), isOpen = layoutOpen(state), map = slotMap(state, teamId);
  const byId = new Map(deals(state, teamId).map(d => [d.id, d]));
  const rows = placements(state, teamId).filter(p => p.next && !p.owner && p.vis !== 'associate' && byId.has(p.deal));
  const need = (p) => !p.slots.length || p.exposure < p.entitled;
  const waiting = rows.filter(need).sort((a, b) => (b.entitled - b.exposure) - (a.entitled - a.exposure) || tierRank(a.tier) - tierRank(b.tier) || byId.get(b.deal).value - byId.get(a.deal).value);
  const others = rows.filter(p => !need(p));
  const ids = SLOT_IDS.filter(id => slotById[id].cls !== 'board');
  const slots = {}, vacant = [];
  for (const id of ids) {
    const m = map[id], group = slotGroup(id);
    const empty = !m.brand || (isOpen && m.leaving);
    const row = slots[id] = { id, group, state: 'filled', brand: m.brand, leaving: !!(m.brand && m.leaving), heldFor: null, place: [], extra: 0, market: 0, action: null, text: '' };
    if (!empty) continue;
    const p = promised(state, teamId, id, m.brand && !m.leaving ? m.brand : null, season);
    if (p) { row.state = 'held'; row.heldFor = { brand: p.brand, from: Math.max(p.start, season) }; row.text = `Held for ${brandName(p.brand)} from ${row.heldFor.from}`; continue; }
    row.place = waiting.filter(w => !slotRule(state, teamId, id, byId.get(w.deal))).map(w => w.brand);
    row.extra = others.filter(o => !slotRule(state, teamId, id, byId.get(o.deal))).length;
    vacant.push(id);
  }
  // brands on the market that would sign for each vacant position
  const takers = Object.fromEntries(vacant.map(id => [id, 0])), areaTakers = {};
  if (market && vacant.length) {
    const free = freeLookup(state, teamId);
    for (const { b, st } of candidates(state, teamId)) {
      const seen = new Set();
      for (const id of vacant) if (fitFor(state, teamId, b.id, st, id, free)) { takers[id]++; seen.add(slots[id].group); }
      for (const g of seen) areaTakers[g] = (areaTakers[g] || 0) + 1;
    }
  }
  const leavingText = (row) => (row.leaving ? `${brandName(row.brand)} leaves after ${season - 1}. ` : '');
  const best = (a, b) => slotById[b].exposure - slotById[a].exposure || SLOT_IDS.indexOf(a) - SLOT_IDS.indexOf(b);
  for (const id of vacant) {
    const row = slots[id]; row.market = takers[id];
    if (!row.place.length && !row.market && !row.extra) {
      row.state = 'closed';
      row.text = `${leavingText(row)}${slotById[id].cls === 'prime' ? 'Reserved for a title or principal partner. None is free to take it' : 'No partner and no brand on the market can take it now'}`;
      continue;
    }
    row.state = 'open';
  }
  // a partner that waits needs one position: it is put forward for the best one it fits and nowhere else
  const named = {};
  for (const w of waiting) { const slot = vacant.filter(id => slots[id].state === 'open' && !named[id] && slots[id].place.includes(w.brand)).sort(best)[0]; if (slot) named[slot] = w.brand; }
  for (const id of vacant) {
    const row = slots[id]; if (row.state !== 'open') continue;
    if (named[id]) row.place = [named[id], ...row.place.filter(x => x !== named[id])];
    row.action = named[id] ? 'place' : row.market ? 'market' : row.extra ? 'extra' : 'place';
    row.text = leavingText(row) + (row.action === 'place' ? `${brandName(row.place[0])} is waiting for a position`
      : row.action === 'market' ? `${row.market === 1 ? '1 brand' : `${row.market} brands`} on the market would sign for it`
        : 'A current partner can add its logo here');
  }
  const areas = SLOT_GROUPS.map(g => {
    const mine = ids.filter(id => slots[id].group === g.id), open = mine.filter(id => slots[id].state === 'open').sort(best);
    let place = null;
    const slot = open.find(id => named[id]); if (slot) place = { brand: named[slot], slot };
    return { id: g.id, label: g.label, vis: g.vis, total: mine.length, filled: mine.filter(id => slots[id].state === 'filled').length, open: open.length,
      held: mine.filter(id => slots[id].state === 'held').length, slots: open, place, market: open.length ? (areaTakers[g.id] || 0) : 0 };
  });
  const br = boardRows(state, teamId), boardInfo = {};
  for (const r of ['top', 'row']) boardInfo[r] = { places: br.places[r], sold: br.places[r] - br.free[r], free: br.free[r], names: br[r].length };
  return {
    season, layoutOpen: isOpen, total: areas.reduce((a, g) => a + g.open, 0), areas, slots, board: boardInfo,
    waiting: waiting.map(w => ({ brand: w.brand, deal: w.deal, owed: w.exposure < w.entitled, fits: ids.filter(id => slots[id].state === 'open' && slots[id].place.includes(w.brand)).sort(best) })),
  };
}

/**
 * The package a brand is offered for one open position: that position and nothing else, at the level that fits it (FIT_LEVELS)
 * and has room, with the start year and the term. The player adds more by hand on the term sheet.
 * -> cleanOffer shape with value 0, or null when the brand cannot be promised the position.
 */
export function packageWith(state, teamId, brandId, slotId, { st = null, index = null, free = null } = {}) {
  st = st || standing(state, teamId, brandId, { index });
  const fit = fitFor(state, teamId, brandId, st, slotId, free || freeLookup(state, teamId));
  if (!fit) return null;
  const { tier, start } = fit;
  // the position is promised for the whole term: the term is cut to the years in which it is free
  let years = preferredYears(state, teamId, brandId, tier);
  while (years > 1 && !freeSlots(state, teamId, brandId, tier, start, start + years - 1).includes(slotId)) years--;
  return cleanOffer(state, { tier, years, slots: [slotId], start, naming: false, value: 0 }, brandId);
}

/**
 * The market for one or more open positions: brands that are open to talks and would sign for one of them, best fee first.
 * Rows have the shape of prospects() rows, for the package with that position in it, plus { slot, start, slots, years }.
 */
export function marketFor(state, teamId = state.teamId, slotIds = []) {
  const want = [...new Set((Array.isArray(slotIds) ? slotIds : [slotIds]).filter(id => slotById[id] && slotById[id].cls !== 'board'))]
    .sort((a, b) => slotById[b].exposure - slotById[a].exposure || SLOT_IDS.indexOf(a) - SLOT_IDS.indexOf(b));
  const out = [], free = freeLookup(state, teamId), c = com(state);
  if (!want.length) return out;
  for (const { b, st, idx } of candidates(state, teamId)) {
    let offer = null, slot = null;
    for (const id of want) { offer = packageWith(state, teamId, b.id, id, { st, index: idx, free }); if (offer) { slot = id; break; } }
    if (!offer) continue;
    const v = valuation(state, teamId, b.id, { ...offer, value: 1e6 }, { index: idx });
    const t = teamId === state.teamId && c.talks[b.id], ts = talkState(state, b.id);
    const est = band(state, teamId, b.id, v.W, Math.min(6, t ? (t.prior || 0) + (t.round || 0) : (ts.mem && ts.mem.rounds) || 0));
    out.push({ brand: b.id, interest: st.interest, maxTier: st.maxTier, tier: offer.tier, vis: visOfOffer(offer), estValue: est, blockers: st.blockers.map(x => x.text), hard: [],
      open: true, reasons: st.reasons, sector: b.sector, withTeam: st.withTeam, until: st.until, starts: st.starts, slot, start: offer.start, slots: offer.slots, years: offer.years });
  }
  return out.sort((a, b) => b.estValue[1] - a.estValue[1] || b.interest - a.interest || (a.brand < b.brand ? -1 : 1));
}
