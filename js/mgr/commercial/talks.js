// Commercial department, negotiations (fm_commercial_dept). Pure, Node safe.
// Talks are a term sheet passed back and forth: tier, annual fee, escalator, term, guaranteed placements, performance bonuses,
// sector exclusivity and naming rights. The brand has a walk-away value for every package (market.valuation). The team gets
// three proposals; after that, or after an offer far from the brand's world, talks end. The first time that costs a wait of
// RETRY_DAYS and leaves one more attempt, in which the brand takes up its last position again; the second time the brand
// cools off for months. When that period is over the cycle starts again.
import { inbox, log, uid, addDays, fmtMoney, charge, chargeCheck, roundsLeft, clamp } from '../services.js';
import { BRANDS, brandById, brandName, hasLogo, slotById, slotHeld, defaultSlots, TIER_LABEL, tierRank, TIERS, isMultiTeam } from './data.js';
import {
  com, brandState, nudgeRelationship, deals, isActive, feeIn, cleanOffer, sameOffer, stepMoney, hasBonus, findDeal, sectorExclusive, sectorName, sectorOf, isTobacco,
  MAX_ROUNDS, TIER_EXPOSURE, relationship, brandIndex, dealOf, layoutSeason, VIS_PRICE, visOf, visOfOffer, slotVis, RETRY_DAYS, talkState,
  BOARD, boardOf, pricePoint, visPrice, servicingRate, VIS_LABEL, ownsSlot, visOfSlots, isOwnerBrand,
} from './model.js';
import {
  standing, valuation, band, offerIssues, openingAsk, namingFloorFor, expectedBonus, expectedPos, freeSlots, cleanSlots, exposureOf, preferredYears, marketValue, waitText,
  boardFree, levelLimits, placeTerm, KEEP_MAX, titleDealIn, placeable, brandAppetite, brandBudget,
} from './market.js';
import { takeSlots, clearBrand, bump, acceptExposure, slotsOf, liveryOf } from './placement.js';
import { canRename, nameSuggestions, releaseNaming, syncLooks } from './naming.js';

const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
/** The player's deal with a brand that runs out this season and has no successor yet. */
function expiringDeal(state, brandId) {
  const list = deals(state, state.teamId).filter(d => d.brand === brandId);
  const cur = list.find(d => d.end === state.season && !d.owner);
  return cur && !list.some(d => d.start > cur.end) ? cur : null;
}
/**
 * What a renewal starts from: the deal that runs out, what the partner pays for it today (value), the class and price point of
 * what it has (vis, price), its row of the partner board (board), the positions its logo is on (held) and what they are worth
 * within the class (place). The valuation keeps the fee close to `value` for the same package (market.js, the keep rule).
 */
export function renewalCtx(state, deal, teamId = state.teamId) {
  if (!deal) return null;
  const held = deal.lastSlots || (state.teams[teamId] ? slotsOf(state, teamId, deal.brand, { historical: true }) : []), vis = visOf(deal);
  // the placements a renewal is measured against are the ones the contract names (update 16): a logo that sits on more positions
  // than that today is there on goodwill and does not mark the renewal down. A contract that names none is read off the car
  const has = (deal.slots || []).length ? deal.slots : held;
  // and the class it is measured against is the class of those positions: a real 2026 deal that names a position on the drivers
  // is not marked down for renewing without the car positions its logo sits on today
  const named = (deal.slots || []).length ? visOfSlots(deal.slots) : null;
  // from, first: the season its fee was set for (2026 for a real deal from before the career) and the fee in that season
  const from = Math.max(2026, Math.min(deal.start, deal.end));
  return { satisfaction: deal.satisfaction, tier: deal.tier, end: deal.end, slots: deal.slots || [], id: deal.id, from, first: feeIn(deal, from),
    value: feeIn(deal, deal.end), vis, board: boardOf(deal), price: named ? visPrice(named, boardOf(deal)) : pricePoint(deal), held, place: placeTerm(vis, deal.tier, exposureOf(has)), naming: !!deal.naming };
}
/** Positions a partner used to have (named in its contract, or its real 2026 positions) that carry another brand's logo now. -> [{ slot, brand }] */
export function lostPositions(state, deal, teamId = state.teamId) {
  if (!deal) return [];
  const cur = liveryOf(state, teamId).slots, ids = new Set(deal.slots || []);
  if (deal.signed === 'real' || deal.rate === 'real') { const def = defaultSlots(teamId) || {}; for (const id of Object.keys(def)) if (def[id] === deal.brand) ids.add(id); }
  return [...ids].filter(id => slotById[id] && cur[id] && cur[id] !== deal.brand).map(id => ({ slot: id, brand: cur[id], own: ownsSlot(state, teamId, cur[id]) }));
}

// ---- a current partner steps up to the title (update 16) -------------------------------------------------------
// The title place is open for next season when nobody is signed as title partner for it: the title deal ends this season and
// is not renewed yet, or there is none. Any current partner below title level can then be offered it. Talks run as for a
// renewal; on agreement the title deal starts next season, the partner's running deal ends with this one at no fee, and the
// positions that deal named come free. Nothing is stored for this: every read below is made from the deals in the save.
/** -> { season (the season the title could change hands from), open, holder (title deal this season), next (title deal signed for `season`) } */
export function titleSeat(state, teamId = state.teamId) {
  const S = state.season + 1;
  const holder = deals(state, teamId).find(d => d.tier === 'title' && !d.owner && isActive(d, state.season)) || null;
  const next = titleDealIn(state, teamId, S);
  return { season: S, open: !next, holder, next };
}
/** The deal a step up would replace: the brand's deal that runs this season, below title level, with nothing signed to follow it. */
export function runningDeal(state, brandId, teamId = state.teamId) {
  const list = deals(state, teamId).filter(d => d.brand === brandId && !d.owner);
  const cur = list.find(d => isActive(d, state.season) && d.tier !== 'title' && d.source !== 'engine');
  return cur && !list.some(d => d !== cur && d.start > state.season) ? cur : null;
}
/** renewalCtx for a step up: a deal that runs beyond this season is read as ending with it (`step`, `runs`: its real last year). */
export function stepCtx(state, deal, teamId = state.teamId) {
  const rc = renewalCtx(state, deal, teamId);
  if (rc && deal.end > state.season) { rc.runs = deal.end; rc.end = state.season; rc.step = true; rc.today = rc.value = feeIn(deal, state.season); }
  return rc;
}
/**
 * Can this partner be offered the title for next season? -> { ok, season, reason (when not), deal, rc, st }
 * It needs the title place to be open, a partner that is not on its way out, the budget for the title at this team, and no
 * rule against it (tobacco, betting, a sector or series tie).
 */
export function titleOffer(state, brandId, teamId = state.teamId, { index = null } = {}) {
  const b = brandById[brandId], seat = titleSeat(state, teamId), S = seat.season, t = state.teams[teamId];
  const no = (reason) => ({ ok: false, season: S, reason });
  if (!b || !t) return no('Unknown brand.');
  const deal = runningDeal(state, brandId, teamId);
  if (!deal) return no(`${b.name} is not a partner below title level this season.`);
  if (!seat.open) return no(`${brandName(seat.next.brand)} holds the title position ${seat.next.end > S ? `until ${seat.next.end}` : `in ${S}`}.`);
  if (deal.leaving) return no(`${b.name} has decided to leave at the end of ${deal.end}.`);
  if ((deal.satisfaction == null ? 60 : deal.satisfaction) < 30) return no(`${b.name} is unhappy with the partnership and will not take on more.`);
  const rc = stepCtx(state, deal, teamId), st = standing(state, teamId, brandId, { renewal: rc, index });
  if (!st.open) return no(st.blockers.find(x => x.hard).text + '.');
  if (st.maxTier !== 'title') {
    const why = st.blockers.find(x => !x.hard && ['sector', 'series', 'tobacco', 'betting'].includes(x.code));
    return no(why ? `${why.text}.` : `${b.name} does not have the budget for the title at ${t.short}.`);
  }
  if (!placeable(state, teamId, brandId, 'title', S)) return no(`No title position on the car is free in ${S}.`);
  return { ok: true, season: S, deal, rc, st };
}
/**
 * A partner asks for the title by itself when it is content, keen on the team, still growing its spend and able to pay close to
 * the going rate (`worth`, share of the team's fair title value). At most `most` ask at once, the best openers.
 */
export const TITLE_WISH = { interest: 65, satisfaction: 60, appetite: 60, worth: 0.9, most: 3 };
/**
 * Who among the team's partners could be title partner next season, best opening fee first.
 * -> { season, open, holder, incumbent, list: [{ brand, deal, tier, today, wants, interest, opens, years, naming, W }] }
 * `incumbent`: the title partner whose deal ends this season, with what its renewal opens at (null when it is leaving).
 * `wants`: the partner has said so itself (the tag on its card, the list next to the incumbent's renewal). The others can
 * still be offered the title from their card.
 */
export function titleInterest(state, teamId = state.teamId) {
  const t = state.teams[teamId], seat = titleSeat(state, teamId), out = { season: seat.season, open: seat.open, holder: seat.holder, incumbent: null, list: [] };
  if (!seat.open || !t) return out;
  const index = brandIndex(state), seen = new Set();
  const h = seat.holder;
  if (h && h.end === state.season) {
    const next = dealOf(state, teamId, h.brand, seat.season);
    out.incumbent = { brand: h.brand, deal: h, today: feeIn(h, state.season), leaving: !!h.leaving || h.source === 'engine' || h.satisfaction < 30, next, opens: null, years: null };
    if (!out.incumbent.leaving && !next) {
      const rc = renewalCtx(state, h, teamId), st = standing(state, teamId, h.brand, { renewal: rc, index });
      const ask = st.open && st.maxTier === 'title' ? openingAsk(state, teamId, h.brand, st, { tier: 'title', renewal: rc, index }) : null;
      if (ask && ask.offer && ask.offer.tier === 'title' && !offerIssues(state, teamId, h.brand, ask.offer, st).length) {
        Object.assign(out.incumbent, { opens: ask.offer.value, years: ask.offer.years, interest: st.interest, offer: ask.offer });
      }
    }
  }
  for (const d of deals(state, teamId)) {
    if (d.owner || seen.has(d.brand) || !isActive(d, state.season) || d.tier === 'title') continue; seen.add(d.brand);
    const r = titleOffer(state, d.brand, teamId, { index });
    if (!r.ok) continue;
    const ask = openingAsk(state, teamId, d.brand, r.st, { tier: 'title', renewal: r.rc, index, start: seat.season });
    if (!ask || !ask.offer || ask.offer.tier !== 'title' || offerIssues(state, teamId, d.brand, ask.offer, r.st).length) continue;
    const wants = r.st.interest >= TITLE_WISH.interest && (d.satisfaction == null ? 60 : d.satisfaction) >= TITLE_WISH.satisfaction && brandAppetite(state, d.brand, seat.season) >= TITLE_WISH.appetite
      && ask.W >= TITLE_WISH.worth * marketValue(state, teamId, 'title', seat.season);
    out.list.push({ brand: d.brand, deal: r.deal, tier: r.deal.tier, today: feeIn(r.deal, state.season), wants, interest: r.st.interest, opens: ask.offer.value, years: ask.offer.years, naming: !!ask.offer.naming, W: ask.W, offer: ask.offer });
  }
  out.list.sort((a, b) => (b.wants - a.wants) || b.opens - a.opens || (a.brand < b.brand ? -1 : 1));
  out.list.forEach((x, i) => { if (i >= TITLE_WISH.most) x.wants = false; });
  return out;
}

/** New bidders for the same title season as the incumbent and current partners.
 * Reading the shortlist never opens talks, advances a round or reserves inventory. */
export function titleMarket(state, teamId = state.teamId) {
  const { season, open } = titleSeat(state, teamId);
  if (!open || !state.teams[teamId]) return [];
  const index = brandIndex(state), out = [];
  const min = 0.6 * marketValue(state, teamId, 'title', season);
  const own = new Set(deals(state, teamId).filter(d => d.end >= state.season).map(d => d.brand));
  for (const { id } of BRANDS) {
    if (own.has(id) || isOwnerBrand(teamId, id) || !hasLogo(id) || brandBudget(state, id, season) < min) continue;
    const st = standing(state, teamId, id, { index });
    const talks = talksWith(state, id), live = talks && (talks.agreed || talks.counter || talks.ask);
    const current = !!live && live.tier === 'title' && live.start === season;
    if (!st.open || (!current && st.interest < 42) || st.maxTier !== 'title' || !st.starts.includes(season) || !st.roomFor('title', season)) continue;
    const ask = openingAsk(state, teamId, id, st, { index, tier: 'title', start: season });
    if (offerIssues(state, teamId, id, ask.offer, st).length) continue;
    out.push({ brand: id, interest: st.interest, opens: ask.offer.value, years: ask.offer.years, naming: ask.offer.naming, offer: ask.offer, current });
  }
  return out.sort((a, b) => b.opens - a.opens || b.interest - a.interest || a.brand.localeCompare(b.brand)).filter((x, i) => i < 8 || x.current);
}

/**
 * Sit down with a brand. Returns the talks record (kept in the save, so the dialog can be closed and reopened).
 * talks = { id, brand, teamId, kind: 'new' | 'renewal', dealId?, round, max, status: 'open' | 'accepted' | 'walked' | 'lapsed' | 'blocked',
 *           opened, moved, ask (the brand's opening position), last, counter, agreed, log: [{ round, by, value, text }], reason? }
 */
export function openTalks(state, brandId, { title = false } = {}) {
  const c = com(state), teamId = state.teamId, b = brandById[brandId];
  if (!b) return { status: 'blocked', brand: brandId, reason: 'Unknown brand.' };
  let old = c.talks[brandId];
  // talks about a step up to the title that the title place has since gone from under are over
  if (old && old.step && !titleSeat(state, teamId).open) { delete c.talks[brandId]; old = null; }
  if ((title && runningDeal(state, brandId)) || (old && old.step && (old.status === 'open' || old.status === 'accepted'))) return openTitleTalks(state, brandId, old);
  const ren = expiringDeal(state, brandId);
  const rc = renewalCtx(state, ren);
  const st = standing(state, teamId, brandId, { renewal: rc });
  if (ren && (ren.leaving || ren.source === 'engine' || ren.satisfaction < 30)) {
    delete c.talks[brandId];
    return { status: 'blocked', brand: brandId, reason: renewalOutlook(state, ren).text };
  }
  if (old && (old.status === 'open' || old.status === 'accepted')) {
    // opening terms that the team can no longer deliver (a position went to someone else since) are drawn up again
    const stale = old.status === 'open' && old.round === 0 && !old.counter && st.open &&
      ((title && (old.ask.tier !== 'title' || old.ask.start !== state.season + 1)) || offerIssues(state, teamId, brandId, old.ask, st).length > 0);
    if (!stale) return old;
  }
  if (!st.open) return { status: 'blocked', brand: brandId, reason: st.blockers.find(x => x.hard).text + '.' };
  const ask = openingAsk(state, teamId, brandId, st, { tier: title ? 'title' : ren && tierRank(ren.tier) >= tierRank(st.maxTier) ? ren.tier : null, renewal: rc, start: title ? state.season + 1 : null });
  if (title) {
    const issues = offerIssues(state, teamId, brandId, ask.offer, st);
    if (issues.length) return { status: 'blocked', brand: brandId, reason: issues[0] };
  }
  // the second and last attempt: the brand takes up the position it left the first talks with, no softer and no harsher
  const ts = talkState(state, brandId), back = ts.retry ? resume(state, brandId, st, ask, ts.mem, rc) : null;
  const first = back && (!title || (back.offer.tier === 'title' && back.offer.start === ask.offer.start)) ? back.offer : ask.offer;
  const t = {
    id: uid(state, 't'), brand: brandId, teamId, kind: ren ? 'renewal' : 'new', dealId: ren ? ren.id : null, round: 0, max: MAX_ROUNDS, status: 'open',
    opened: state.date, moved: state.date, ask: first, last: null, counter: null, agreed: null,
    log: [{ round: 0, by: 'brand', value: first.value, text: back ? `${b.name} is back at the table. ${back.same ? 'Its last position stands' : 'It holds the line it left the first talks with'}: ${fmtMoney(first.value)} a year for a ${first.years}-year ${lcFirst(TIER_LABEL[first.tier])} deal.`
      : `${b.name} opens at ${fmtMoney(first.value)} a year for a ${first.years}-year ${lcFirst(TIER_LABEL[first.tier])} deal.` }],
  };
  if (ts.retry) { t.attempt = 2; t.prior = (ts.mem && ts.mem.rounds) || 0; t.hold = back ? back.frac : 0; }
  c.talks[brandId] = t;
  return t;
}
/**
 * The title for a season has just been signed (update 16). Talks with other brands about that title are over, and the partner
 * that holds the title until then is told: it stays open to a renewal as principal partner when it is content and there is
 * room at that level for it, otherwise it leaves at the end of its deal. One inbox note says which.
 */
function titleTaken(state, teamId, deal) {
  const c = com(state), S = deal.start, name = brandName(deal.brand);
  for (const id of Object.keys(c.talks)) {
    const k = c.talks[id]; if (id === deal.brand || k.teamId !== teamId) continue;
    const pos = k.agreed || k.counter || k.last || k.ask;
    if (pos && pos.tier === 'title' && pos.start <= deal.end && pos.start + pos.years - 1 >= S) delete c.talks[id];
  }
  const holder = deals(state, teamId).find(d => d.tier === 'title' && !d.owner && d.brand !== deal.brand && d.end === S - 1 && !deals(state, teamId).some(x => x.brand === d.brand && x.start > d.end));
  if (!holder || holder.leaving || holder.source === 'engine') return;
  const hn = brandName(holder.brand), st = standing(state, teamId, holder.brand, { renewal: renewalCtx(state, holder, teamId) });
  const room = st.open && st.maxTier === 'principal', content = (holder.satisfaction == null ? 60 : holder.satisfaction) >= 50;
  if (room && content) {
    inbox(state, { from: 'Commercial director', cat: 'commercial', decision: true, title: `${hn} loses the title to ${name} from ${S}`,
      body: `${hn} is open to staying as a principal partner from ${S}. Renewal talks start again at that level.`, link: { screen: 'sponsors', params: { tab: 'renewals' } } });
  } else {
    holder.leaving = true;
    const sec = sectorOf(holder.brand), same = sec === sectorOf(deal.brand) && sectorExclusive(sec);
    const why = !content ? `${hn} does not want a smaller role.`
      : same ? `Only one ${lcFirst(sectorName(sec))} brand can be a principal partner or higher, and ${hn} will not drop below that.`
        : `There is no principal partner place ${hn} can take.`;
    inbox(state, { from: 'Commercial director', cat: 'commercial', title: `${hn} will leave at the end of ${holder.end}`,
      body: `${name} takes the title from ${S}. ${why}`, link: { screen: 'sponsors', params: { tab: 'renewals' } } });
  }
}
/**
 * Talks with a current partner about the title for next season (update 16). The record is a renewal record with `step`:
 * { tier: 'title', from (the level it holds), runs (the last year of its running deal) }. Talks that already stand are returned
 * as they are, except an unanswered opening at its own level, which is drawn up again for the title.
 */
function openTitleTalks(state, brandId, old) {
  const c = com(state), teamId = state.teamId, b = brandById[brandId];
  const live = old && (old.status === 'open' || old.status === 'accepted');
  if (live && (old.step || old.status === 'accepted' || old.round > 0 || old.counter)) return old;
  const r = titleOffer(state, brandId, teamId);
  if (!r.ok) return { status: 'blocked', brand: brandId, reason: r.reason };
  const ask = openingAsk(state, teamId, brandId, r.st, { tier: 'title', renewal: r.rc, start: r.season });
  if (!ask || !ask.offer || ask.offer.tier !== 'title') return { status: 'blocked', brand: brandId, reason: `${b.name} cannot be given a title package in ${r.season}.` };
  const issues = offerIssues(state, teamId, brandId, ask.offer, r.st);
  if (issues.length) return { status: 'blocked', brand: brandId, reason: issues[0] };
  const first = ask.offer;
  const t = {
    id: uid(state, 't'), brand: brandId, teamId, kind: 'renewal', dealId: r.deal.id, step: { tier: 'title', from: r.deal.tier, runs: r.deal.end }, round: 0, max: MAX_ROUNDS, status: 'open',
    opened: state.date, moved: state.date, ask: first, last: null, counter: null, agreed: null,
    log: [{ round: 0, by: 'brand', value: first.value, text: `${b.name} opens at ${fmtMoney(first.value)} a year for a ${first.years}-year title partner deal from ${first.start}.` }],
  };
  c.talks[brandId] = t;
  return t;
}
/**
 * Update 11, once per save: renewal talks that still stand at the brand's opening ask (no proposal from the player yet) are drawn
 * up again under the rules of this build: the partner starts from what it pays today and never asks for a position that is
 * somebody else's. Talks in which the player has already made a proposal are left exactly as they are. -> brands re-opened
 */
export function reopenRenewals(state) {
  const c = com(state), teamId = state.teamId, out = [];
  for (const brandId of Object.keys(c.talks || {})) {
    const t = c.talks[brandId], b = brandById[brandId];
    if (!t || !b || t.kind !== 'renewal' || t.status !== 'open' || t.round !== 0 || t.last || t.counter || t.agreed || t.attempt === 2 || t.teamId !== teamId) continue;
    const ren = expiringDeal(state, brandId); if (!ren || ren.id !== t.dealId || ren.leaving) continue;
    const rc = renewalCtx(state, ren), st = standing(state, teamId, brandId, { renewal: rc });
    if (!st.open) continue;
    const ask = openingAsk(state, teamId, brandId, st, { tier: tierRank(ren.tier) >= tierRank(st.maxTier) ? ren.tier : null, renewal: rc });
    if (!ask || !ask.offer) continue;
    t.ask = ask.offer;
    t.log = [{ round: 0, by: 'brand', value: ask.offer.value, text: `${b.name} opens at ${fmtMoney(ask.offer.value)} a year for a ${ask.offer.years}-year ${lcFirst(TIER_LABEL[ask.offer.tier])} deal.` }];
    out.push(brandId);
  }
  return out;
}
/**
 * Update 16, once per save: talks the player has not answered yet (no proposal, first attempt) are quoted again under the rules
 * of this build, renewals and new business alike. The new terms replace the old ones only when they pay more, so nothing on the
 * table gets worse by loading. Talks with a proposal in them stay exactly as they are. -> [{ brand, was, now, kind }]
 */
export function requoteTalks(state) {
  const c = com(state), teamId = state.teamId, out = [];
  for (const brandId of Object.keys(c.talks || {})) {
    const t = c.talks[brandId], b = brandById[brandId];
    if (!t || !b || !t.ask || t.status !== 'open' || t.round !== 0 || t.last || t.counter || t.agreed || t.attempt === 2 || t.teamId !== teamId) continue;
    const ren = t.kind === 'renewal' ? expiringDeal(state, brandId) : null;
    if (t.kind === 'renewal' && (!ren || ren.id !== t.dealId || ren.leaving)) continue;
    const rc = renewalCtx(state, ren), st = standing(state, teamId, brandId, { renewal: rc });
    if (!st.open) continue;
    const ask = openingAsk(state, teamId, brandId, st, { tier: ren && tierRank(ren.tier) >= tierRank(st.maxTier) ? ren.tier : null, renewal: rc });
    if (!ask || !ask.offer || ask.offer.value <= t.ask.value || offerIssues(state, teamId, brandId, ask.offer, st).length) continue;
    const was = t.ask.value;
    t.ask = ask.offer;
    t.log = [{ round: 0, by: 'brand', value: ask.offer.value, text: `${b.name} opens at ${fmtMoney(ask.offer.value)} a year for a ${ask.offer.years}-year ${lcFirst(TIER_LABEL[ask.offer.tier])} deal.` }];
    out.push({ brand: brandId, was, now: ask.offer.value, kind: t.kind });
  }
  return out;
}
/**
 * The brand's opening position in the second attempt. Its last position from the first talks, unchanged, when the team can
 * still deliver that package this season; otherwise the package it would ask for today, priced at the same share of its limit.
 */
function resume(state, brandId, st, ask, mem, renewal) {
  if (!mem || !mem.offer) return null;
  const teamId = state.teamId, o = cleanOffer(state, mem.offer, brandId);
  // a save from before update 5 kept the position but not how far it stood from the brand's limit: read it off today
  let frac = +mem.frac;
  if (mem.frac == null) { const w = valuation(state, teamId, brandId, o, { renewal }).W; frac = w > 0 ? Math.min(1, Math.ceil(o.value / w * 1e4) / 1e4) : 0; }
  frac = clamp(frac || 0, 0, 1);
  if (mem.season === state.season && sameOffer(o, mem.offer) && !offerIssues(state, teamId, brandId, o, st).length) return { offer: o, frac, same: true };
  const f = { ...ask.offer }, v = valuation(state, teamId, brandId, f, { renewal });
  f.value = Math.max(f.value, Math.min(stepMoney(v.W * frac), Math.floor(v.W / 10e3) * 10e3));
  return { offer: f, frac, same: false };
}
/** Rounds of talks the commercial team has already sat through with a brand in this cycle: its read of the brand's limit keeps what it learnt. */
export function roundsKnown(state, brandId) {
  const t = com(state).talks[brandId], ts = talkState(state, brandId);
  return Math.min(6, t ? (t.prior || 0) + (t.round || 0) : (ts.mem && ts.mem.rounds) || 0);
}
export const talksWith = (state, brandId) => com(state).talks[brandId] || null;
function currentTalks(state, talks) {
  if (talks.teamId !== state.teamId || talksWith(state, talks.brand) !== talks) return false;
  if (talks.kind !== 'renewal') return true;
  const prior = talks.step ? runningDeal(state, talks.brand) : expiringDeal(state, talks.brand);
  return !!prior && prior.id === talks.dealId && !prior.leaving && prior.source !== 'engine' && !(prior.satisfaction < 30);
}
const ctxOf = (state, talks) => { const f = talks.dealId ? findDeal(state, talks.dealId) : null; return talks.step ? stepCtx(state, f && f.deal) : renewalCtx(state, f && f.deal); };

const lowerFirst = (s) => (/^[A-Z][a-z]/.test(s) ? lcFirst(s) : s);
const sameSet = (a, b) => a.length === b.length && a.every(id => b.includes(id));
const rowName = (r) => `the ${BOARD[r].label.toLowerCase()} of the partner board`;
/**
 * What the partner can be given, each with what it is worth (update 11): what it has today when it renews, the best position in each
 * class that nobody else has a claim on, and the two rows of the partner board. Every other term of the offer stays as it is.
 * -> [{ id, kind: 'own' | 'slot' | 'top' | 'row', slots, board, label, sub, band: [lo, hi], free, why (when it cannot be offered), current (it is what the offer holds now), had }]
 */
function choicesFor(state, teamId, brandId, o, { renewal, index, rounds, free, clean, places }) {
  const out = [], b = brandById[brandId];
  if (o.tier === 'title') return out;
  const worth = (slots, board) => {
    const x = cleanOffer(state, { ...o, slots, board }, brandId);
    return band(state, teamId, brandId, valuation(state, teamId, brandId, x, { renewal, index }).W, rounds);
  };
  const add = (c) => { c.band = c.free ? worth(c.slots, c.board) : [0, 0]; c.current = sameSet(o.slots, c.slots) && (o.board || null) === (c.board || null); out.push(c); };
  const pct = (x) => `${Math.round(x * 100)}%`;
  let own = [];
  if (renewal) {
    const best = (ids) => (ids || []).filter(id => free.includes(id)).sort((x, y) => slotById[y].exposure - slotById[x].exposure);
    own = best(renewal.slots); if (!own.length) own = best(renewal.held);
    if (own.length) add({ id: 'own', kind: 'own', slots: own, board: renewal.board && places[renewal.board] > 0 ? renewal.board : null, had: true, free: true,
      label: own.length === 1 ? slotById[own[0]].label : `${slotById[own[0]].label} and ${own.length - 1} more`, sub: `What ${b.name} has today. ${VIS_LABEL[renewal.vis]}` });
  }
  for (const v of ['car', 'wear', 'paddock']) {
    const id = clean.find(x => slotVis(x) === v && !own.includes(x));
    if (id) add({ id: `slot:${id}`, kind: 'slot', slots: [id], board: null, had: false, free: true, label: slotById[id].label, sub: `${VIS_LABEL[v]}, ${pct(VIS_PRICE[v])} price point. Nobody holds it` });
  }
  if (tierRank(o.tier) >= 2 && !isTobacco(brandId)) for (const r of ['top', 'row']) {
    const n = places[r], had = !!renewal && renewal.vis === 'associate' && renewal.board === r;
    add({ id: r, kind: r, slots: [], board: r, had, free: n > 0, label: `Partner board, ${BOARD[r].label.toLowerCase()}`,
      sub: `${had ? `What ${b.name} has today. ` : ''}${pct(BOARD[r].price)} price point. ${n} of ${BOARD[r].places} places free ${o.years > 1 ? `from ${o.start} to ${o.start + o.years - 1}` : `in ${o.start}`}`,
      why: n > 0 ? null : `Every place in ${rowName(r)} is sold for the term.` });
  }
  // what is on the sheet is always one of the choices, so the player sees what the others are worth next to it
  if (!out.some(c => c.current) && o.slots.length) {
    const c = { id: 'sheet', kind: 'sheet', slots: [...o.slots], board: o.board || null, had: false, free: true,
      label: o.slots.length === 1 ? slotById[o.slots[0]].label : `${slotById[o.slots[0]].label} and ${o.slots.length - 1} more`, sub: `On the sheet now. ${VIS_LABEL[visOfOffer(o)]}` };
    c.band = worth(c.slots, c.board); c.current = true; out.unshift(c);
  }
  return out;
}

/**
 * Live read of an offer before it is sent: what blocks it, where the commercial team thinks the brand's limit is, and how each term moves it.
 * -> { issues, band: [lo, hi], verdict: 'low' | 'fair' | 'stretch' | 'high', levers: [{ key, tone: 'good' | 'flat' | 'bad', text }], bonusExpected, total, maxTier, starts, free,
 *      vis (visibility class of the package), board (its row of the partner board), price (its price point, 1 = an on car package), servicing (share of the fee),
 *      update 11: clean (free positions nobody else has a claim on), places ({ top, row }: free places on the partner board for the term),
 *      choices (see choicesFor), limits (market.levelLimits for the start year), note (one line when a position the partner had now carries another logo),
 *      keep (the fee a renewal starts from: { fee, share, used }) }
 */
export function assess(state, talks, offer) {
  const teamId = state.teamId, brandId = talks.brand, b = brandById[brandId];
  const o = cleanOffer(state, offer, brandId), renewal = ctxOf(state, talks), index = brandIndex(state);
  const st = standing(state, teamId, brandId, { renewal, index });
  const issues = offerIssues(state, teamId, brandId, o, st);
  const v = valuation(state, teamId, brandId, o, { renewal, index });
  const rounds = (talks.prior || 0) + (talks.round || 0);
  const bd = band(state, teamId, brandId, v.W, rounds);
  const levers = [], lever = (key, tone, text) => levers.push({ key, tone, text });
  const exp = exposureOf(o.slots), typical = TIER_EXPOSURE[o.tier];
  // the visibility class comes first: it is the biggest single step in the price
  const vis = visOfOffer(o), row = boardOf({ ...o, brand: brandId }), pc = (x) => `${Math.round(x * 100)}%`, vp = (x) => pc(VIS_PRICE[x]);
  if (vis === 'car') lever('vis', 'good', `On car (TV) is the top price point. Driver and team wear pays ${vp('wear')} of it, the garage, pit wall and paddock ${vp('paddock')}, the headline row of the partner board ${pc(BOARD.top.price)}, the standard row ${pc(BOARD.row.price)}.`);
  else if (vis === 'wear') lever('vis', 'flat', `Driver and team wear pays ${vp('wear')} of an on car package. A position on the car lifts ${b.name} to the full price.`);
  else if (vis === 'paddock') lever('vis', 'bad', `The garage, pit wall and paddock pay ${vp('paddock')} of an on car package. A position on the drivers or team wear pays ${vp('wear')}, one on the car the full price.`);
  else if (row === 'top') lever('vis', 'flat', `The headline row of the partner board pays ${pc(BOARD.top.price)} of an on car package: one of ${BOARD.top.places} large places along the top. A position of its own pays more.`);
  else if (row === 'row') lever('vis', 'bad', `The standard row of the partner board pays ${pc(BOARD.row.price)} of an on car package. The headline row pays ${pc(BOARD.top.price)}, a position of its own more.`);
  else lever('vis', 'bad', `Without a position ${b.name} pays ${vp('associate')} of an on car package for the rights alone. Guarantee a position on the car to raise the fee.`);
  if (vis !== 'associate' && row) lever('board', 'good', `A place in ${rowName(row)} comes with the package and adds ${pc(BOARD[row].addOn)} to what it is worth.`);
  if (vis === 'associate' && row === 'row' && v.listed > BOARD.row.usual) lever('board', 'bad', `The standard row already lists ${v.listed} names. Each one beyond ${BOARD.row.usual} is worth ${pc(BOARD.row.crowd)} less.`);
  if (o.years === v.pref) lever('term', 'good', `${o.years} ${o.years === 1 ? 'year is' : 'years are'} the term ${b.name} wants.`);
  else if (o.years < v.pref) lever('term', 'bad', `${b.name} would pay more for ${v.pref} years.`);
  else lever('term', 'bad', `Longer than ${b.name} wants to commit. ${v.pref} years suits it best.`);
  if (v.capped && !(v.keep && v.keep.used)) lever('budget', 'flat', `This is the top of the ${b.name} budget. A bigger package will not raise the fee.`);
  if (vis === 'associate') { /* nothing to weigh: there is no placement */ }
  else if (exp >= typical * 1.25) lever('placement', 'good', 'A strong package of placements for this tier.');
  else if (exp >= typical * 0.8) lever('placement', 'flat', 'A standard package of placements for this tier.');
  else lever('placement', 'bad', 'Thin exposure for this tier. Guaranteeing more raises what the brand will pay.');
  if (v.parts.crowd < 1 && !(v.keep && v.keep.used)) lever('crowd', 'bad', `With ${v.peers} other ${o.tier === 'principal' ? 'principal partners' : o.tier === 'partner' ? 'official partners' : 'suppliers'} the brand shares the attention and pays ${Math.round((1 - v.parts.crowd) * 100)}% less.`);
  const nameFloor = o.tier === 'title' ? namingFloorFor(state, teamId, brandId, o.start) : 0;
  if (o.tier === 'title') lever('naming', o.naming ? 'good' : 'bad', o.naming ? `Naming rights are in. ${b.name} goes into the team name, and you choose the name once the deal is signed.`
    : `Without naming rights the brand values a title deal about a fifth lower.${nameFloor ? ` The name costs ${fmtMoney(nameFloor)} a year or more at this team.` : ''}`);
  if (o.exclusive) lever('exclusive', 'good', `Sector exclusivity adds value for ${b.name}, and closes ${lcFirst(sectorName(b.sector))} to other brands.`);
  else if (sectorExclusive(b.sector) && tierRank(o.tier) <= 1) {
    const small = deals(state, teamId).filter(d => d.brand !== brandId && !d.owner && d.end >= o.start && sectorOf(d.brand) === b.sector).map(d => brandName(d.brand));
    lever('exclusive', 'flat', `Only one ${lcFirst(sectorName(b.sector))} brand can be a principal partner or higher, so no rival of that size joins.${small.length ? ` ${small.slice(0, 2).join(' and ')} ${small.length === 1 ? 'stays' : 'stay'} at official partner level.` : ''}`);
  }
  if (hasBonus(o.bonus)) lever('bonus', 'flat', `${b.name} prices this bonus schedule at about ${fmtMoney(stepMoney(v.eb))} a year and takes it off the fee.`);
  if (o.esc > 0) lever('esc', 'flat', `The ${o.esc}% escalator lifts later years. The brand looks at the average, ${fmtMoney(stepMoney(o.value * v.parts.escalator))} a year.`);
  if (renewal && v.keep && v.keep.used) {
    // the renewal is priced off today's fee: say what moves it (update 16: the fee index, the team's form, how the partner feels, the package)
    const k = v.keep, down = [], pct = (x) => `${+Math.abs((x - 1) * 100).toFixed(1)}%`;
    if (k.level < 0.995) down.push('the lower level'); if (k.cls < 0.995) down.push('the less visible package'); if (k.place < 0.995) down.push('the thinner placements');
    if (k.naming < 0.995) down.push('the team name');
    const up = k.cls > 1.005 || k.level > 1.005 || k.place > 1.005;
    const all = k.growth * k.form * k.share * k.pkg;
    const moves = [];
    if (k.growth > 1.005) moves.push(`The market has grown ${pct(k.growth)} since ${k.from} (estimate).`);
    if (k.form > 1.005) moves.push(`The team's results since then add ${pct(k.form)}.`);
    else if (k.form < 0.995) moves.push(`The team's results since then take ${pct(k.form)} off.`);
    if (k.share < 0.995) moves.push(`As it feels about the partnership, it keeps ${Math.round(k.share * 100)}% of that.`);
    else if (k.share > 1.005) moves.push(`A delighted partner adds ${pct(k.share)}.`);
    if (down.length) moves.push(`${down.join(' and ').replace(/^t/, 'T')} ${down.length === 1 ? 'takes' : 'take'} it down${k.naming < 0.995 && down.length === 1 ? ' when it is left out' : ''}.`);
    else if (up) moves.push(`A better package lifts it, by ${Math.round((KEEP_MAX - 1) * 100)}% at most.`);
    if (k.capped) moves.push(`That is more than ${b.name} can spend: its ceiling is ${fmtMoney(stepMoney(v.cap))} a year.`);
    lever('renewal', down.length || all < 0.995 ? 'bad' : all > 1.005 ? 'good' : 'flat', `${b.name} pays ${fmtMoney(renewal.value)} a year today. ${moves.length ? moves.join(' ') : 'It keeps that fee for the same package.'}`);
  } else if (renewal && v.keep) {
    const g = v.keep.growth > 1.005 ? ` The market has grown ${+((v.keep.growth - 1) * 100).toFixed(1)}% since ${v.keep.from} (estimate).` : '';
    lever('renewal', 'good', `${b.name} pays ${fmtMoney(renewal.value)} a year today.${g} The open market now pays more than that for this package, so the going rate counts.`);
  }
  else if (renewal) lever('renewal', renewal.satisfaction >= 60 ? 'good' : 'bad', renewal.satisfaction >= 60 ? 'A satisfied partner pays to stay.' : 'Delivery so far weakens your hand.');
  const verdict = o.value < bd[0] ? 'low' : o.value <= (bd[0] + bd[1]) / 2 ? 'fair' : o.value <= bd[1] ? 'stretch' : 'high';
  let total = 0; for (let y = 0; y < o.years; y++) total += feeIn({ ...o, start: 0 }, y);
  // the team's own, unbiased expectation of what the bonus schedule pays
  const own = expectedBonus({ ...state, teams: state.teams }, teamId, o.bonus);
  const end = o.start + o.years - 1;
  const free = freeSlots(state, teamId, brandId, o.tier, o.start, end), clean = cleanSlots(state, teamId, brandId, o.tier, o.start, end);
  const places = isTobacco(brandId) ? { top: 0, row: 0 } : boardFree(state, teamId, o.start, brandId, end);
  const choices = choicesFor(state, teamId, brandId, o, { renewal, index, rounds, free, clean, places });
  // a position the partner had that carries another logo now: say so, and what is free and comparable
  let note = null;
  const f = talks.dealId ? findDeal(state, talks.dealId) : null, lost = f ? lostPositions(state, f.deal, teamId) : [];
  if (lost.length) {
    const alt = choices.filter(c => c.free && !c.had && c.kind !== 'sheet').slice(0, 2).map(c => (c.kind === 'slot' ? `the ${lowerFirst(c.label)}` : rowName(c.kind)));
    const first = lost[0], more = lost.length - 1;
    note = `The ${lowerFirst(slotById[first.slot].label)}${more ? ` and ${more === 1 ? 'one more position' : `${more} more positions`} it had` : ''} now ${more ? 'carry other logos' : `carries ${first.own ? "the team's own branding" : brandName(first.brand)}`}.`
      + `${alt.length ? ` Free and comparable: ${alt.join(' or ')}.` : ''}`;
  }
  return { offer: o, issues, band: bd, verdict, levers, bonusExpected: Math.round(own), total, maxTier: st.maxTier, starts: st.starts, vis, board: row, price: visPrice(vis, row), servicing: servicingRate({ ...o, brand: brandId }),
    namingFloor: nameFloor, room: Object.fromEntries(TIERS.map(t => [t, Object.fromEntries(st.starts.map(s => [s, !st.roomFor || !!st.roomFor(t, s)]))])),
    free, clean, places, choices, limits: levelLimits(state, teamId, o.start, { brandId, renewal }), note,
    keep: renewal && v.keep ? { fee: renewal.value, share: v.keep.share, used: v.keep.used } : null,
    basis: v.basis,                                       // where the number comes from (update 16)
    only: st.only || null,                                // a step up to the title: no other level is on the table
    pref: v.pref, interest: st.interest, reasons: st.reasons, expectedPos: expectedPos(state, teamId) };
}

/**
 * Talks have failed. The first time in a cycle: a wait of RETRY_DAYS, one more attempt, no hard feelings, and the brand keeps
 * its last position in mind. The second time: the long cooling-off period (`days`) and the dent in the relationship (`rel`).
 * talks.reason says why the talks ended, talks.next what happens now.
 */
export function failTalks(state, talks, days, rel, status, reason) {
  const brandId = talks.brand, bs = brandState(state, brandId, true), ts = talkState(state, brandId);
  const second = ts.fails >= 1 || talks.attempt === 2;
  if (!second) {
    // what the brand remembers: the terms it had agreed to, else its last counter, else its opening position, and how far that stood from its limit
    const pos = (talks.status === 'accepted' && talks.agreed) || talks.counter || talks.ask;
    let frac = 0;
    if (pos) { const v = valuation(state, state.teamId, brandId, pos, { renewal: ctxOf(state, talks) }); frac = v.W > 0 ? clamp(pos.value / v.W, 0, 1) : 0; }
    bs.fails = 1; bs.cooldownUntil = addDays(state.date, RETRY_DAYS); bs.note = true;
    bs.mem = pos ? { offer: JSON.parse(JSON.stringify(pos)), frac: Math.min(1, Math.ceil(frac * 1e4) / 1e4), rounds: Math.min(6, (talks.prior || 0) + (talks.round || 0)), season: state.season } : null;
  } else {
    bs.fails = 2; bs.cooldownUntil = addDays(state.date, days); delete bs.mem; delete bs.note;
    if (rel) nudgeRelationship(state, brandId, rel);
  }
  bs.failedOn = state.date; delete bs.why;
  talks.status = status; talks.reason = reason; talks.counter = null;
  talks.next = `${waitText(brandId, talkState(state, brandId))}.`;
  return talks.next;
}

/**
 * Put an offer to the brand. -> { status: 'accepted' | 'counter' | 'rejected' | 'walked', counter?, reason, invalid?, roundsLeft }
 * 'rejected' with invalid: true means the offer could not be tabled (see reason) and no round was used.
 */
export function propose(state, talks, offer) {
  const teamId = state.teamId, brandId = talks.brand, b = brandById[brandId];
  if (!currentTalks(state, talks)) return { status: 'rejected', invalid: true, reason: 'These talks are no longer current. Open a new term sheet.', roundsLeft: 0 };
  if (talks.status !== 'open') return { status: talks.status === 'accepted' ? 'accepted' : 'walked', reason: talks.reason || 'These talks are closed.', roundsLeft: 0 };
  const o = cleanOffer(state, offer, brandId), renewal = ctxOf(state, talks);
  const st = standing(state, teamId, brandId, { renewal });
  if (!st.open) return { status: 'rejected', invalid: true, reason: st.blockers.find(x => x.hard).text + '.', roundsLeft: talks.max - talks.round };
  const issues = offerIssues(state, teamId, brandId, o, st);
  if (issues.length) return { status: 'rejected', invalid: true, reason: issues[0], issues, roundsLeft: talks.max - talks.round };
  talks.moved = state.date;
  const v = valuation(state, teamId, brandId, o, { renewal });
  const accept = (text) => {
    talks.status = 'accepted'; talks.agreed = o; talks.last = o; talks.counter = null; talks.reason = text;
    talks.log.push({ round: talks.round + 1, by: 'team', value: o.value, text: `You proposed ${fmtMoney(o.value)} a year. ${text}` });
    return { status: 'accepted', reason: text, roundsLeft: talks.max - talks.round };
  };
  if (sameOffer(o, talks.counter) || sameOffer(o, talks.ask)) return accept(`${b.name} agrees. These are its own terms.`);
  if (o.value <= v.W) return accept(o.value < v.W * 0.85 ? `${b.name} agrees at once.` : `${b.name} agrees after a short internal review.`);

  const over = o.value / Math.max(1, v.W) - 1;
  talks.round += 1; talks.last = o;
  const left = talks.max - talks.round;
  if (over > 0.7) {
    failTalks(state, talks, 120, -8, 'walked', `${b.name} has ended the talks. Your number was far beyond anything it can justify.`);
    talks.log.push({ round: talks.round, by: 'team', value: o.value, text: `You proposed ${fmtMoney(o.value)} a year. ${b.name} walked away.` });
    return { status: 'walked', reason: talks.reason, next: talks.next, roundsLeft: 0 };
  }
  if (left <= 0) {
    failTalks(state, talks, over < 0.12 ? 45 : 90, -3, 'walked', `No agreement after ${talks.max} rounds. ${b.name} has closed the talks.`);
    talks.log.push({ round: talks.round, by: 'team', value: o.value, text: `You proposed ${fmtMoney(o.value)} a year. ${b.name} declined and closed the talks.` });
    return { status: 'walked', reason: talks.reason, next: talks.next, roundsLeft: 0 };
  }
  // the brand's counter: its own tweaks to the package, priced below its limit and closer to it each round
  const c = { ...o, bonus: { ...o.bonus, constructors: { ...o.bonus.constructors } }, slots: [...o.slots] };
  const notes = [];
  if (Math.abs(c.years - v.pref) >= 2) { c.years += c.years < v.pref ? 1 : -1; notes.push(`a ${c.years}-year term`); }
  const floor = c.tier === 'title' ? namingFloorFor(state, teamId, brandId, c.start) : 0;
  const addName = c.tier === 'title' && !c.naming && o.value >= floor;
  if (addName) { c.naming = true; notes.push('naming rights'); }
  if (v.parts.place < 0.98 && !v.capped && visOfOffer(c) !== 'associate') {
    // one more placement, and only one that nobody else has a claim on
    const more = cleanSlots(state, teamId, brandId, c.tier, c.start, c.start + c.years - 1).find(id => !c.slots.includes(id) && !slotHeld(id, c.tier));
    if (more) { c.slots.push(more); notes.push(`the ${lcFirst(slotById[more].label)}`); }
  }
  let cc = cleanOffer(state, c, brandId);
  let vc = valuation(state, teamId, brandId, cc, { renewal });
  let noName = '';
  if (cc.naming && vc.W < floor) {
    // the brand cannot pay what the name costs at this team: it stays in the talks for the title position alone
    cc = cleanOffer(state, { ...c, naming: false }, brandId); vc = valuation(state, teamId, brandId, cc, { renewal });
    if (addName) notes.splice(notes.indexOf('naming rights'), 1);
    else noName = ` It cannot reach the ${fmtMoney(floor)} a year that naming rights cost here and leaves them out.`;
  }
  // in the second attempt the brand never falls back behind the share of its limit it had already offered
  const frac = Math.max((talks.round === 1 ? 0.84 : 0.93) + 0.04 * vc.interest.value / 100, talks.hold || 0);
  cc.value = Math.min(o.value, stepMoney(vc.W * frac));
  if (cc.naming && cc.value < floor) cc.value = floor;
  if (cc.value > vc.W) cc.value = Math.floor(vc.W / 10e3) * 10e3;
  talks.counter = cc;
  const gap = over < 0.1 ? 'We are close.' : over < 0.3 ? 'There is still a gap.' : 'We are a long way apart.';
  const ask = notes.length ? ` It asks for ${notes.join(' and ')}.` : '';
  const last = left === 1 ? ' This is its final position: one more proposal from you ends the talks either way.' : '';
  const reason = `${gap} ${b.name} comes back at ${fmtMoney(cc.value)} a year.${ask}${noName}${last}`;
  talks.log.push({ round: talks.round, by: 'team', value: o.value, text: `You proposed ${fmtMoney(o.value)} a year.` });
  talks.log.push({ round: talks.round, by: 'brand', value: cc.value, text: reason });
  return { status: 'counter', counter: cc, reason, roundsLeft: left };
}

/**
 * Walk away from open talks without a deal. Talks in which a proposal was made count as failed (see failTalks), agreed terms
 * left unsigned included; closing a sheet nobody has proposed on costs nothing. -> { ok, failed, next (what happens now, when the talks counted as failed) }
 */
export function closeTalks(state, talks) {
  if (talksWith(state, talks.brand) !== talks) return { ok: false, failed: false, next: null };
  let next = null;
  if ((talks.status === 'open' && talks.round > 0) || talks.status === 'accepted') next = failTalks(state, talks, 30, -1, 'walked', 'You ended the talks.');
  delete com(state).talks[talks.brand];
  return { ok: true, failed: !!next, next };
}

function makeDeal(state, teamId, brandId, o, extra = {}) {
  const b = brandById[brandId];
  return {
    id: uid(state, 'd'), brand: brandId, tier: o.tier, value: o.value, start: o.start, end: o.start + o.years - 1, slots: [...o.slots], naming: !!o.naming,
    bonus: o.bonus, exclusive: o.exclusive ? b.sector : null, signed: 'player', satisfaction: 62, est: false, vis: visOfOffer(o),
    ...(o.board && !isTobacco(brandId) ? { board: o.board } : {}), ...(o.esc ? { esc: o.esc } : {}), exp: Math.round(expectedPos(state, teamId) * 10) / 10, ...extra,
  };
}
/** Sign what was agreed. -> the new Deal, or null when the agreement no longer stands (see talks.reason). */
export function sign(state, talks) {
  const teamId = state.teamId, brandId = talks.brand, b = brandById[brandId], c = com(state);
  if (talks.status !== 'accepted' || !talks.agreed) { talks.reason = 'Nothing has been agreed yet.'; return null; }
  if (!currentTalks(state, talks)) { talks.status = 'lapsed'; talks.reason = 'These terms are no longer current. Open a new term sheet.'; return null; }
  const o = talks.agreed, renewal = ctxOf(state, talks);
  const st = standing(state, teamId, brandId, { renewal });
  const issues = st.open ? offerIssues(state, teamId, brandId, o, st) : [st.blockers.find(x => x.hard).text + '.'];
  if (issues.length) { talks.status = 'open'; talks.agreed = null; talks.reason = `The agreed terms no longer work: ${issues[0]}`; return null; }
  const v = valuation(state, teamId, brandId, o, { renewal });
  const deal = makeDeal(state, teamId, brandId, o, { signedOn: state.date });
  const prev = talks.dealId ? findDeal(state, talks.dealId) : null;
  if (prev && prev.deal && prev.deal.floor != null && prev.deal.tier === deal.tier) deal.floor = prev.deal.floor;      // a renewal keeps the exposure the partner had accepted
  acceptExposure(deal);
  deal.satisfaction = Math.round(clamp(58 + 45 * (1 - o.value / Math.max(1, v.W)) + (renewal ? (renewal.satisfaction - 60) * 0.5 : 0), 40, 85));
  // a step up to the title (update 16): the deal it replaces ends the season before at no fee, and the positions that deal held
  // and the new one does not name come free when the new deal takes the car (placement.takeSlots reads `frees`)
  const stepped = prev && prev.deal.tier !== 'title' && deal.tier === 'title' ? prev.deal : null;
  if (prev) {
    deal.replaces = prev.deal.id;
    const held = new Set([...(prev.deal.slots || []), ...(prev.deal.tier !== deal.tier ? slotsOf(state, teamId, brandId) : [])]);
    const frees = [...held].filter(id => !(deal.slots || []).includes(id));
    if (frees.length) deal.frees = frees;
    if (stepped && stepped.end >= deal.start) { stepped.cut = stepped.end; stepped.end = deal.start - 1; }
  }
  state.teams[teamId].sponsors.push(deal);
  // a brand in the last year of a rival deal will not renew there
  if (!isMultiTeam(brandId)) for (const r of (brandIndex(state).get(brandId) || [])) if (r.teamId !== teamId && r.deal.end < deal.start) r.deal.leaving = true;
  if (deal.start <= layoutSeason(state)) takeSlots(state, teamId, deal);
  bump(state, teamId);
  if (deal.naming) syncLooks(state);          // a title partner that brings a look (Gucci Racing at Alpine)
  nudgeRelationship(state, brandId, 12);
  const bs = brandState(state, brandId, true);
  bs.cooldownUntil = null; delete bs.fails; delete bs.mem; delete bs.note; delete bs.why; delete bs.failedOn;      // a signature closes the cycle
  delete c.talks[brandId];
  const t = state.teams[teamId], span = deal.start === deal.end ? `${deal.start}` : `${deal.start} to ${deal.end}`;
  const promoted = talks.kind === 'renewal' && deal.tier === 'title' && prev && prev.deal && prev.deal.tier !== 'title';
  log(state, promoted ? `${t.short} promotes ${b.name} to title partner from ${deal.start}` : talks.kind === 'renewal' ? `${b.name} extends with ${t.short} to ${deal.end}` : `${t.short} signs ${b.name} as ${lcFirst(TIER_LABEL[deal.tier])}`,
    `${TIER_LABEL[deal.tier]}, ${span}.${stepped && stepped.cut ? ` Its ${lcFirst(TIER_LABEL[stepped.tier])} deal, which ran to ${stepped.cut}, ends with ${stepped.end} at no fee.` : ''}`);
  if (deal.tier === 'title') titleTaken(state, teamId, deal);
  if (deal.naming) {
    const can = canRename(state);
    const available = can.ok && isActive(deal, can.season);
    inbox(state, { from: 'Commercial director', cat: 'commercial', title: available ? `Naming rights: the team can take the ${b.name} name` : `${b.name} naming rights for ${span}`,
      body: available ? `The ${b.name} deal carries naming rights${can.when === 'now' ? '' : ` from ${can.season}`}. Choose the new team name on the Livery screen${can.suggestions.length ? `, for example ${can.suggestions[0]}` : ''}.` : `The deal includes naming rights for ${span}. ${can.ok ? 'The current name is unaffected.' : can.reason}`,
      link: { screen: 'livery', params: { tab: 'name' } } });
  }
  return deal;
}

/** Deals of a team that end with this season and have no successor signed. */
export function renewals(state, teamId = state.teamId) {
  const list = deals(state, teamId);
  return list.filter(d => d.end === state.season && !d.owner && !list.some(x => x.brand === d.brand && x.start > d.end))
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || b.value - a.value);
}
/** How a partner in its last year feels about staying. -> { stance: 'keen' | 'open' | 'reluctant' | 'leaving', text } */
export function renewalOutlook(state, deal) {
  const s = deal.satisfaction || 0, n = brandName(deal.brand);
  if (deal.source === 'engine') return { stance: 'leaving', text: `${n} branding follows the engine agreement. Negotiate it with the engine supplier.` };
  // the title has gone to another brand for next season (update 16)
  const f = deal.tier === 'title' && deal.id ? findDeal(state, deal.id) : null, nt = f ? titleDealIn(state, f.teamId, deal.end + 1) : null;
  if (nt && nt.brand !== deal.brand) {
    return deal.leaving ? { stance: 'leaving', text: `${n} loses the title to ${brandName(nt.brand)} and will leave at the end of ${deal.end}.` }
      : { stance: s < 50 ? 'reluctant' : 'open', text: `${n} loses the title to ${brandName(nt.brand)} in ${nt.start}. It is open to staying as a principal partner.` };
  }
  if (deal.leaving) return { stance: 'leaving', text: `${n} has said it will leave at the end of ${deal.end}.` };
  if (s < 30) return { stance: 'leaving', text: `${n} is unhappy and will not renew.` };
  if (s < 50) return { stance: 'reluctant', text: `${n} wants better value to stay.` };
  if (s < 70) return { stance: 'open', text: `${n} is open to a renewal.` };
  return { stance: 'keen', text: `${n} is keen to extend.` };
}

/** What ending a deal early costs: a quarter of the fees still to come, at least one month's fee. */
export function terminationCost(state, dealId) {
  const f = findDeal(state, dealId); if (!f) return 0;
  const d = f.deal; let rest = 0;
  if (d.start > state.season) return stepMoney(feeIn(d, d.start) * 0.25);
  for (let y = Math.max(d.start, state.season); y <= d.end; y++) rest += feeIn(d, y) * (y === state.season && state.phase === 'season' ? Math.max(1, roundsLeft(state)) / Math.max(1, (state.calendar || []).length || 24) : 1);
  return stepMoney(Math.max(feeIn(d, state.season) / 12, rest * 0.25));
}
/** End a deal of the player's team now. Returns the cost paid, or null when it cannot be done (owner deal, or the cash is not there). */
export function terminate(state, dealId) {
  const teamId = state.teamId, list = deals(state, teamId), d = list.find(x => x.id === dealId);
  if (!d || d.owner) return null;
  const cost = terminationCost(state, dealId);
  if (!chargeCheck(state, teamId, cost, { capped: false }).ok) return null;
  charge(state, teamId, cost, { cat: 'commercial', label: `Early termination, ${brandName(d.brand)}`, capped: false });
  state.teams[teamId].sponsors = list.filter(x => x.id !== dealId);
  delete com(state).talks[d.brand];
  if (!dealOf(state, teamId, d.brand, layoutSeason(state))) clearBrand(state, teamId, d.brand);
  bump(state, teamId);
  if (d.naming) releaseNaming(state, d);
  nudgeRelationship(state, d.brand, -35);
  const bs = brandState(state, d.brand, true);
  bs.cooldownUntil = addDays(state.date, 540); bs.why = 'ended'; delete bs.fails; delete bs.mem; delete bs.note;
  log(state, `${state.teams[teamId].short} and ${brandName(d.brand)} part ways`, 'The agreement was ended early.');
  return cost;
}
export { preferredYears, marketValue, TIERS, isActive, dealOf, relationship, nameSuggestions, talkState, waitText, RETRY_DAYS };
