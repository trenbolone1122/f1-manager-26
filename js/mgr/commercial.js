// Commercial department (fm_commercial_dept): sponsors, the deal market, logo placement, team names. Pure, Node safe.
// The parts live in js/mgr/commercial/: data (catalogues), model (shared helpers), market (values, interest, walk-away),
// talks (negotiation), placement (slots and the team's look), naming (team names), lifecycle (payments and the calendar).
import { TIERS, TIER_LABEL, tierRank, brandById, sectorById, brandName, hasLogo, slotById, SLOT_IDS, SLOT_IDS_V1, SLOT_IDS_U5, SLOTS, dealInfo, isMultiTeam, personalMark, lockReason } from './commercial/data.js';
import { deals, isActive, feeIn, layoutSeason, layoutOpen, relationship, MAX_ROUNDS, TIER_CLASSES, TIER_MAX_SLOTS, TIER_CAPACITY, TIER_EXPOSURE, BONUS_LIMIT, dealOf, sectorName, restriction,
  VIS, VIS_LABEL, VIS_PRICE, VIS_SERVICING, visOf, visOfOffer, visOfSlots, slotVis, slotGroup, SLOT_GROUPS, BOARD_CAPACITY, servicingRate, isAssociate, RETRY_DAYS, talkState,
  BOARD, BOARD_ROWS, boardOf, pricePoint, visPrice, cleanOffer } from './commercial/model.js';
import { stature, marketValue, interest, valuation, standing, prospects, freeSlots, brandBudget, brandAppetite, expectedPos, expectedBonus, titleDealIn, packageFor, boardCount, waitText,
  boardFree, levelLimits, levelLimit, levelTaken, cleanSlots, askPackage, KEEP_MAX, GROWTH, growthIndex, teamForm, teamChange, moodShare } from './commercial/market.js';
import { slotMap, assignSlot, autoPlace, autoPlaceReport, placements, teamVisual, setColors, designs, setDesign, slotsOf, entitledExposure, slotRule, board, boardRows, personalMarks } from './commercial/placement.js';
import { teamName, canRename, renameTeam, checkTeamName, cancelPendingName, offerNaming, endNaming, nameSuggestions, renameThreshold, namingDeals, namingSeason, syncLooks, lookFor, titleName } from './commercial/naming.js';
import { TEAM_LOOKS, lookOf, paintOf, SLOT_IDS_U11, SLOT_IDS_U16, SLOT_IDS_U17, SLOT_HOLD, slotHeld, SLOT_VIEW } from './commercial/data.js';
import { openTalks, talksWith, assess, propose, closeTalks, sign, renewals, renewalOutlook, terminate, terminationCost, roundsKnown, failTalks, renewalCtx, lostPositions, requoteTalks,
  titleSeat, titleOffer, titleInterest, titleMarket, runningDeal, TITLE_WISH } from './commercial/talks.js';
import { openPositions, marketFor, packageWith } from './commercial/open.js';
import { entryTitles, onTeamAdded, ENTRY_START, ENTRY_BASE, ENTRY_TITLE_SHARE } from './commercial/entry.js';
import { init, migrate, onDay, onRoundEnd, onSeasonEnd, onNewSeason, onTeamChange, sponsorIncome, autoManage, fillVacancies, titleFromWithin, SERVICING } from './commercial/lifecycle.js';

/** True when the brand has a deal with the team that covers this season or a later one. */
export const hasPartner = (state, teamId, brandId) => deals(state, teamId).some(d => d.brand === brandId && d.end >= state.season);

/** A team's deals for the screens: the current season's and those already signed for later, best tier first. */
export function portfolio(state, teamId = state.teamId) {
  return deals(state, teamId).filter(d => d.end >= state.season)
    .sort((a, b) => (b.owner ? 0 : 1) - (a.owner ? 0 : 1) || tierRank(a.tier) - tierRank(b.tier) || b.value - a.value || (a.brand < b.brand ? -1 : 1));
}
/**
 * Contracted fees for this season and the next `years - 1`, by tier, with what runs out at the end of each year.
 * -> [{ season, total, byTier: { title, principal, partner, supplier }, count, expiring: [{ id, brand, tier, value }] }]
 */
export function forecast(state, teamId = state.teamId, years = 5) {
  const out = [];
  for (let y = state.season; y < state.season + years; y++) {
    const byTier = { title: 0, principal: 0, partner: 0, supplier: 0 }; let total = 0, count = 0; const expiring = [];
    for (const d of deals(state, teamId)) {
      if (d.owner || !isActive(d, y)) continue;
      const fee = feeIn(d, y); byTier[d.tier] += fee; total += fee; count++;
      if (d.end === y && !deals(state, teamId).some(x => x.brand === d.brand && x.start > d.end)) expiring.push({ id: d.id, brand: d.brand, tier: d.tier, value: fee });
    }
    out.push({ season: y, total, byTier, count, expiring: expiring.sort((a, b) => b.value - a.value) });
  }
  return out;
}

export {
  // contract
  sponsorIncome, teamName, teamVisual, prospects, openTalks, propose, sign, renewals, terminate, slotMap, assignSlot, canRename, renameTeam, offerNaming, setColors,
  // agreed with other departments
  endNaming, autoManage, designs, setDesign,
  // for the screens and tests
  talksWith, assess, closeTalks, renewalOutlook, terminationCost, autoPlace, autoPlaceReport, placements, slotsOf, entitledExposure, slotRule, freeSlots, cancelPendingName, checkTeamName, nameSuggestions, renameThreshold,
  namingDeals, namingSeason, stature, marketValue, interest, valuation, standing, brandBudget, brandAppetite, expectedPos, expectedBonus, titleDealIn, fillVacancies, relationship,
  layoutSeason, layoutOpen, feeIn, isActive, dealOf, sectorName, restriction, brandName, hasLogo, dealInfo,
  // update 2: visibility classes, the garage partner board, personal partners of drivers
  VIS, VIS_LABEL, VIS_PRICE, VIS_SERVICING, visOf, visOfOffer, visOfSlots, slotVis, slotGroup, SLOT_GROUPS, BOARD_CAPACITY, servicingRate, isAssociate, packageFor, boardCount,
  board, personalMarks, personalMark, lockReason, isMultiTeam, SLOT_IDS_V1,
  // update 5: a second chance after failed talks, 16 more positions
  RETRY_DAYS, talkState, waitText, roundsKnown, failTalks, SLOT_IDS_U5,
  // update 10: open positions and what fills them
  openPositions, marketFor, packageWith,
  // update 11: the two rows of the partner board, limits per level, a renewal that starts from today's fee, more positions
  BOARD, BOARD_ROWS, boardOf, boardRows, boardFree, pricePoint, visPrice, levelLimits, levelLimit, levelTaken, cleanSlots, askPackage, renewalCtx, lostPositions, KEEP_MAX,
  cleanOffer, SLOT_IDS_U11, SLOT_VIEW,
  // update 16: the fee index, the team's form, what a renewal starts from, opening terms quoted again on load
  GROWTH, growthIndex, teamForm, teamChange, moodShare, requoteTalks, SLOT_IDS_U16, SLOT_IDS_U17, SLOT_HOLD, slotHeld,
  // update 16: a current partner steps up to the title
  titleSeat, titleOffer, titleInterest, titleMarket, runningDeal, TITLE_WISH, titleFromWithin,
  // update 12: a team founded in the career
  entryTitles, onTeamAdded, ENTRY_START, ENTRY_BASE, ENTRY_TITLE_SHARE,
  // update 10: the look and the name a title partner brings (Gucci Racing at Alpine)
  syncLooks, lookFor, titleName, TEAM_LOOKS, lookOf, paintOf,
  TIERS, TIER_LABEL, tierRank, MAX_ROUNDS, TIER_CLASSES, TIER_MAX_SLOTS, TIER_CAPACITY, TIER_EXPOSURE, BONUS_LIMIT, SERVICING, brandById, sectorById, slotById, SLOT_IDS, SLOTS,
};

export default { id: 'commercial', init, onDay, onRoundEnd, onSeasonEnd, onNewSeason, migrate, onTeamChange };
