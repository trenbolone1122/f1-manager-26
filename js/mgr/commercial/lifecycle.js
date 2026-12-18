// Commercial department, the calendar (fm_commercial_dept). Pure, Node safe.
// New game set-up from the real 2026 deals, monthly fees, performance bonuses, partner satisfaction, renewals and exits,
// the rival teams' dealings and the season rollover.
import {
  inbox, log, uid, income, charge, fmtMoney, fmtDate, clamp, rand, chance, pickWeighted, yearOf, monthOf, addDays, daysBetween,
  constructorsPos, seasonProgress, ordinal,
} from '../services.js';
import { TEAMS, BRANDS, TEAM_DEALS, FUTURE_DEALS, brandById, brandName, defaultSlots, slotById, SLOT_IDS, SLOT_IDS_V1, SLOT_IDS_U5, SLOT_IDS_U11, SLOT_IDS_U16, SLOT_IDS_U17, slotHeld, TIERS, TIER_LABEL, tierRank, hasLogo, isMultiTeam } from './data.js';
import {
  com, brandState, nudgeRelationship, deals, isActive, feeIn, ownsSlot, brandIndex, stepMoney, hashUnit, layoutSeason, layoutOpen, TIER_CAPACITY, TIER_CLASSES, TIER_MAX_SLOTS, sectorExclusive, isOwnerBrand,
  isTobacco, VIS_PRICE, VIS_SERVICING, visOf, visOfSlots, visOfOffer, isAssociate, servicingRate, RETRY_DAYS, talkState, BOARD, boardOf, pricePoint, visPrice,
} from './model.js';
import { marketValue, expectedPos, expectedPerRound, standing, openingAsk, offerIssues, brandBudget, brandAppetite, valuation, preferredYears, freeSlots, packageFor, boardFree, levelTaken, growthIndex, teamChange, moodShare, sectorClash } from './market.js';
import { liveryOf, bump, takeSlots, clearBrand, autoPlace, exposureOfBrand, entitledExposure, slotsOf, acceptExposure, prepareLayout } from './placement.js';
import { syncNames, syncLooks, lookNames, lookNotes, settleAllWorks, settleReal } from './naming.js';
import { openTalks, propose, sign, renewals, failTalks, reopenRenewals, requoteTalks, renewalCtx, titleInterest, titleMarket, titleSeat } from './talks.js';

export const SERVICING = VIS_SERVICING.car;       // hospitality, activation and account management for an on car partner, as a share of the fee (see servicingRate)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const r1 = (x) => Math.round(x * 10) / 10;
const short = (state, teamId) => state.teams[teamId].short;
const paying = (d) => !d.owner && d.value > 0;
// a real 2026 deal, or its roll-over: its fee was set by the real agreement, not by a class price point
const realRate = (d) => d.signed === 'real' || d.rate === 'real';

// ---- new game ---------------------------------------------------------------------------------------------------
function realBonus(tier, value) {
  const k = (p) => Math.round(value * p / 10e3) * 10e3;
  if (tier === 'title') return { win: k(0.004), podium: k(0.001), points: 0, constructors: { 1: k(0.04), 2: k(0.02), 3: k(0.01) } };
  if (tier === 'principal') return { win: k(0.0025), podium: 0, points: 0, constructors: { 1: k(0.02) } };
  return { win: 0, podium: 0, points: 0, constructors: {} };
}
function realDeal(state, teamId, src, slotsNow) {
  const held = SLOT_IDS.filter(id => slotsNow[id] === src.brand).sort((a, b) => slotById[b].exposure - slotById[a].exposure);
  let slots = [];
  if (src.owner) slots = held;
  else if (src.tier === 'title') slots = held.filter(id => slotById[id].cls === 'prime' || id === 'suitChest');
  else if (src.tier === 'principal') slots = held.slice(0, 1);
  const d = {
    id: `${teamId}-${src.brand}`, brand: src.brand, tier: src.tier, value: Math.round(src.value || 0), start: src.start, end: src.end, slots,
    naming: !!src.naming, bonus: src.owner ? { win: 0, podium: 0, points: 0, constructors: {} } : realBonus(src.tier, src.value || 0), exclusive: null, signed: 'real',
    satisfaction: Math.round(56 + 18 * hashUnit(state, 'sat0', teamId, src.brand)), est: !!src.est,
  };
  if (src.owner) d.owner = true;
  if (src.coTitle) d.coTitle = true;
  // the visibility class follows where the brand really sits in 2026. A partner with no real position is an associate.
  d.vis = classFromSlots(d, held);
  if (d.vis === 'associate' && !isTobacco(d.brand)) d.board = 'row';        // a name in the standard row of the partner board
  return d;
}
/** Class of a deal read off the positions it holds or is promised. With none: a title or principal partner is owed the car, anyone else is an associate. */
function classFromSlots(d, slots) {
  if (d.owner) return 'car';
  return visOfSlots(slots) || (tierRank(d.tier) <= 1 ? 'car' : 'associate');
}
// commercial state revision: saves below it get the one-time repairs in migrate (3 = update 2: visibility classes, 57 positions;
// 4 = update 5: a second chance after failed talks; 5 = update 7: one position, one promise for the whole term of a deal;
// 6 = update 10: a team takes the look and the name its title partner brings, Gucci Racing at Alpine;
// 7 = update 11: the two rows of the partner board, more positions, a renewal that starts from today's fee)
const REV = 8;
function baseCounts(list) {
  const n = { title: 0, principal: 0, partner: 0, supplier: 0 };
  for (const d of list) if (!d.owner && n[d.tier] != null) n[d.tier]++;
  if (n.title > TIER_CAPACITY.title) { n.principal += n.title - TIER_CAPACITY.title; n.title = TIER_CAPACITY.title; }
  return n;
}
export function init(state) {
  const c = com(state);
  c.paid = state.date.slice(0, 7); c.naming = {}; c.base = {}; c.rev = REV;
  if (!state.brands) state.brands = {};
  for (const t of TEAMS) {
    const team = state.teams[t.id]; if (!team) continue;
    const slots = defaultSlots(t.id);
    team.livery = { slots, colors: null, design: null, rev: 0 };
    const seen = new Set();
    team.sponsors = (TEAM_DEALS[t.id] || []).filter(s => s.end >= state.season && !seen.has(s.brand) && seen.add(s.brand)).map(s => realDeal(state, t.id, s, slots));
    const exp = r1(expectedPos(state, t.id));
    for (const d of team.sponsors) if (!d.owner) d.exp = exp;
    c.base[t.id] = baseCounts(team.sponsors);
    // deals already announced for later years: signed, waiting for their first season
    for (const src of FUTURE_DEALS[t.id] || []) {
      if (!brandById[src.brand] || src.start <= state.season || team.sponsors.some(d => d.brand === src.brand && d.end >= src.start)) continue;
      const d = realDeal(state, t.id, src, slots);
      d.satisfaction = 62; d.exp = exp;
      const old = src.replaces && team.sponsors.find(x => x.brand === src.replaces && !x.owner);
      if (old) {
        old.leaving = true; if (old.end >= src.start) old.end = src.start - 1;
        // the successor takes over the positions of the partner it replaces
        d.slots = SLOT_IDS.filter(id => slots[id] === old.brand && TIER_CLASSES[d.tier].includes(slotById[id].cls)).sort((a, b) => slotById[b].exposure - slotById[a].exposure).slice(0, TIER_MAX_SLOTS[d.tier]);
        d.vis = classFromSlots(d, d.slots);
        if (d.vis !== 'associate') delete d.board;
      }
      team.sponsors.push(d);
    }
  }
  // real placements first. Title and principal partners the real layout leaves out take a free position; every other
  // partner without a real position is an associate on the garage partner board
  for (const t of TEAMS) if (state.teams[t.id]) {
    autoPlace(state, t.id, { skip: [...SLOT_IDS_U11, ...SLOT_IDS_U16, ...SLOT_IDS_U17] }); state.teams[t.id].livery.rev = 0;
    // the real layouts are settled: a partner that races with less exposure than its level usually gets has accepted that
    for (const d of state.teams[t.id].sponsors) {
      if (d.owner || d.start > state.season) continue;
      const have = exposureOfBrand(state, t.id, d.brand);
      if (have < entitledExposure(d)) d.floor = have;
    }
  }
  syncNames(state);     // records each team's naming partners; real names stay as they are
}
/** Old January transitions appended unsigned one-year extensions after the deals already on
 * the books. Remove only a conflicting extension, never an ordinary one-year contract,
 * an owner's mark, a works agreement or a shared title. Do not rewrite past payments. */
function reconcilePlayerBook(state) {
  const me = state.teamId, t = state.teams[me];
  if (!t) return;
  const list = t.sponsors, year = layoutSeason(state);
  const dropped = list.filter((d, i) => {
    if (d.owner || d.coTitle || d.source || d.signed !== 'player' || d.signedOn || d.start !== state.season || d.end !== d.start) return false;
    return list.some((x, j) => {
      if (d === x || x.owner || x.coTitle || !isActive(x, d.start)) return false;
      // The stock-rate flag was copied only by the automatic path. Otherwise require
      // an earlier signed booking of the same brand or title in the saved book.
      const same = x.brand === d.brand || (x.tier === 'title' && d.tier === 'title');
      if (d.rate !== 'real') return same && j < i && x.rate !== 'real';
      return (j < i || x.rate !== 'real') && (same || sectorClash(x, d.brand, d.tier));
    });
  });
  if (dropped.length) {
    t.sponsors = list.filter(d => !dropped.includes(d));
    for (const d of dropped) if (com(state).talks[d.brand]?.dealId === d.id) delete com(state).talks[d.brand];
    prepareLayout(state, me, year);
    if (dropped.some(d => d.naming)) syncNames(state);
  }
}
export function migrate(state) {
  const c = com(state);
  if (!c.naming) c.naming = {};
  if (!c.base) c.base = {};
  if (!state.brands) state.brands = {};
  for (const id of Object.keys(state.teams)) {
    const t = state.teams[id];
    if (!Array.isArray(t.sponsors)) t.sponsors = [];
    const lv = liveryOf(state, id);
    if ((c.rev || 0) < 3) newPositions(state, id);
    for (const s of SLOT_IDS) if (lv.slots[s] === undefined) lv.slots[s] = null;
    for (const s of Object.keys(lv.slots)) if (!slotById[s]) delete lv.slots[s];
    for (const s of SLOT_IDS) if (slotById[s].cls === 'board') lv.slots[s] = null;      // the partner board is never assigned: its rows list the partners with a place on it
    if (!c.base[id]) c.base[id] = baseCounts(t.sponsors);
  }
  if (!c.paid) c.paid = state.date.slice(0, 7);
  // saves from before deals carried a visibility class: each deal takes the class of what it holds or is promised.
  // Fees, terms, guarantees and placed logos are left exactly as they are.
  for (const id of Object.keys(state.teams)) for (const d of deals(state, id)) {
    if (d.vis || d.owner) continue;
    const held = SLOT_IDS.filter(s => state.teams[id].livery.slots[s] === d.brand);
    // a deal the player signed before classes existed was priced as a full package: it may still be placed anywhere its level allows
    d.vis = visOfSlots([...held, ...(d.slots || [])]) || (tierRank(d.tier) <= 1 || (d.signed === 'player' && id === state.teamId) ? 'car' : 'associate');
  }
  if ((c.rev || 0) < 4) secondChances(state);
  // Saves from before a promise was checked against the whole term of a deal get one repair, and only those: a career saved by
  // this build loads exactly as it was written. Works agreements are settled, a position promised to two partners for the same
  // year stays with one of them, and a real engine partner that has left the team's own branding is owed what it holds.
  const once = (c.rev || 0) < 5;
  if (once) settleAllWorks(state);
  const old = (c.rev || 0) < 2;
  // saves from before a deal recorded the exposure it was signed for
  if (old) for (const id of Object.keys(state.teams)) for (const d of deals(state, id)) if (!d.owner && d.signed !== 'real' && d.end >= state.season) acceptExposure(d);
  if (once) for (const id of Object.keys(state.teams)) {
    settleGuarantees(state, id);
    for (const d of deals(state, id)) if (!d.owner && d.source === 'engine' && d.signed === 'real' && d.floor == null && d.end >= state.season) settleReal(state, id, d);
  }
  if (old) {
    // and from before the layouts were settled: rival cars as they stand, and the real partners the player's car started with
    for (const id of Object.keys(state.teams)) {
      if (id !== state.teamId) { settleLayout(state, id); continue; }
      for (const d of deals(state, id)) {
        if (d.owner || d.signed !== 'real' || d.floor != null || !isActive(d, layoutSeason(state))) continue;
        const have = exposureOfBrand(state, id, d.brand);
        if (have < entitledExposure(d)) d.floor = have;
      }
    }
  }
  // update 10: a career in which the partner is already there takes the real name once, and the look that goes with it
  if ((c.rev || 0) < 6) lookNames(state);
  if ((c.rev || 0) < 7) { boardPlaces(state); lookNotes(state); oldNotes(state); reopenRenewals(state); }
  reconcilePlayerBook(state);
  if ((c.rev || 0) < 8) marketStep(state);
  syncLooks(state);
  c.rev = REV;
}
/**
 * Update 16, once per save: partner fees follow the fee index and the team's form. Nothing that is signed changes, at any team.
 * Opening terms the player has not answered are quoted again (talks.requoteTalks), a position a brand left earlier talks with is
 * priced under the new rules when it comes back, and the player gets one note. No random draw; a second load finds nothing to do.
 */
function marketStep(state) {
  if (!state.teamId || !state.teams[state.teamId]) return;
  const moved = requoteTalks(state);
  for (const id of Object.keys(state.brands || {})) { const b = state.brands[id]; if (b && b.mem && b.mem.offer && b.mem.frac != null) b.mem.season = null; }
  const top = moved.slice().sort((x, y) => y.now - x.now)[0];
  inbox(state, { from: 'Commercial director', cat: 'commercial', title: 'Partner fees follow the market',
    body: `Partner fees now grow with the sport and move with the team's results. A partner that renews starts from what it pays today, and new bids are measured against the going rate for the team.`
      + `${top ? ` ${brandName(top.brand)} has put new opening terms on the table: ${fmtMoney(top.now)} a year, up from ${fmtMoney(top.was)}.${moved.length > 1 ? ` ${moved.length - 1} other open ${moved.length === 2 ? 'offer has' : 'offers have'} been raised too.` : ''}` : ''}`
      + ` Signed deals are unchanged.`,
    link: { screen: 'sponsors', params: top ? { brand: top.brand } : { tab: 'renewals' } } });
}
/**
 * Update 5, once per save: a brand that is cooling off after failed talks gets the second chance the new rule gives. Its wait is
 * cut to RETRY_DAYS from the day the talks broke down, or ends today when that day has passed. The old save did not keep the day,
 * so it is read off the talks record when that is still there and otherwise off the shortest cooling-off period that fits the
 * date in the save (30, 45, 90 or 120 days). A wait of more than 120 days followed a partnership that ended: it stays.
 */
function secondChances(state) {
  const c = com(state);
  for (const id of Object.keys(state.brands || {})) {
    const b = state.brands[id];
    if (!b || !b.cooldownUntil || b.cooldownUntil <= state.date || b.fails || b.why) continue;
    const left = daysBetween(state.date, b.cooldownUntil);
    if (left > 120) { b.why = 'left'; continue; }
    const t = c.talks[id];
    const broke = t && t.status === 'walked' && (t.moved || t.opened) <= state.date ? (t.moved || t.opened) : addDays(b.cooldownUntil, -[30, 45, 90, 120].find(n => n >= left));
    const until = addDays(broke, RETRY_DAYS);
    // what is left of the old talks record is what the brand remembers: its last counter, or its opening position
    const pos = t && t.status === 'walked' ? (t.counter || t.ask) : null;
    b.fails = 1; b.failedOn = broke; b.mem = pos ? { offer: JSON.parse(JSON.stringify(pos)), frac: null, rounds: Math.min(6, t.round || 0), season: state.season } : null;
    if (until > state.date) { b.cooldownUntil = until; b.note = true; } else b.cooldownUntil = null;
    if (t && t.status === 'walked') delete c.talks[id];
  }
}
/**
 * Update 11, once per save: the partner board has two rows. Every partner without a position of its own, at every team, keeps its
 * place: it is in the standard row, at the fee it pays (the biggest names are shown in the headline row while nobody has bought
 * those places, and pay nothing more for it). Fees, terms, guarantees and placed logos are not touched. Terms that are on the
 * table or remembered from failed talks get the same reading, so an offer the brand made before still counts as its own.
 */
function boardPlaces(state) {
  const c = com(state);
  for (const id of Object.keys(state.teams)) for (const d of deals(state, id)) {
    if (d.owner || d.board || d.end < state.season || !isAssociate(d) || isTobacco(d.brand)) continue;
    d.board = 'row';
  }
  const fix = (o, brandId) => {
    if (!o || typeof o !== 'object' || Object.prototype.hasOwnProperty.call(o, 'board')) return;
    o.board = !(o.slots || []).length && tierRank(o.tier) >= 2 && !isTobacco(brandId) ? 'row' : null;
  };
  for (const id of Object.keys(c.talks || {})) { const t = c.talks[id]; for (const k of ['ask', 'last', 'counter', 'agreed']) fix(t[k], id); }
  for (const id of Object.keys(state.brands || {})) { const b = state.brands[id]; if (b && b.mem) fix(b.mem.offer, id); }
}
/** Update 11, once per save: the season note said a partner was "owed" a position its deal does not guarantee. It pays for one and has none yet. */
function oldNotes(state) {
  for (const m of state.inbox || []) {
    if (m.from !== 'Commercial director' || typeof m.body !== 'string') continue;
    m.body = m.body.replace(/(\d+) partner is owed a position and has no logo placed yet\./, '$1 partner pays for a position and has no logo placed yet.')
      .replace(/(\d+) partners are owed a position and have no logo placed yet\./, '$1 partners pay for a position and have no logo placed yet.');
  }
}
/**
 * Update 2 added 33 positions. In a save from before, each of them arrives with the team's real 2026 logo if that brand is
 * still a partner (or the team's own branding) and its level may sit there, and empty otherwise. Positions the save already
 * knows are not touched.
 */
function newPositions(state, teamId) {
  const lv = liveryOf(state, teamId), def = defaultSlots(teamId) || {}, season = layoutSeason(state);
  for (const s of SLOT_IDS) {
    if (lv.slots[s] !== undefined || SLOT_IDS_V1.includes(s)) continue;
    if (SLOT_IDS_U5.includes(s) || SLOT_IDS_U11.includes(s) || SLOT_IDS_U16.includes(s) || SLOT_IDS_U17.includes(s)) { lv.slots[s] = null; continue; }
    const brand = def[s] || null, slot = slotById[s];
    let ok = !!brand && slot.cls !== 'board';
    if (ok && !ownsSlot(state, teamId, brand)) {
      const d = deals(state, teamId).filter(x => x.brand === brand && (isActive(x, season) || isActive(x, state.season))).sort((a, b) => b.start - a.start)[0];
      ok = !!d && TIER_CLASSES[d.tier].includes(slot.cls) && !(isTobacco(brand) && slot.area !== 'car')
        && SLOT_IDS.filter(x => lv.slots[x] === brand).length < TIER_MAX_SLOTS[d.tier];
    }
    lv.slots[s] = ok ? brand : null;
  }
}

// ---- money -------------------------------------------------------------------------------------------------------
/** Contracted partner fees of a team for a season (base fees, no bonuses). */
export function sponsorIncome(state, teamId, season = state.season) {
  let sum = 0;
  for (const d of deals(state, teamId)) if (paying(d) && isActive(d, season)) sum += feeIn(d, season);
  return sum;
}
function payMonth(state, key) {
  const year = +key.slice(0, 4), month = +key.slice(5, 7);
  for (const teamId of Object.keys(state.teams)) {
    let sum = 0, serviced = 0;
    for (const d of deals(state, teamId)) if (paying(d) && isActive(d, year)) { const f = feeIn(d, year) / 12; sum += f; if (d.signed !== 'real') serviced += f * servicingRate(d); }
    if (sum > 0) income(state, teamId, sum, { cat: 'sponsors', label: `Partner fees, ${MONTHS[month - 1]} ${year}` });
    // a team entered with the year under way (update 12): the months it missed come with its first monthly payment
    const due = com(state).arrears && com(state).arrears[teamId];
    if (due) { if (due.season === year && due.amount > 0) income(state, teamId, due.amount, { cat: 'sponsors', label: due.label }); delete com(state).arrears[teamId]; if (!Object.keys(com(state).arrears).length) delete com(state).arrears; }
    if (teamId === state.teamId && serviced > 0) charge(state, teamId, serviced, { cat: 'commercial', label: `Partner servicing, ${MONTHS[month - 1]} ${year}`, capped: false, force: true });
  }
}
const nextMonth = (key) => { let y = +key.slice(0, 4), m = +key.slice(5, 7) + 1; if (m > 12) { m = 1; y++; } return `${y}-${String(m).padStart(2, '0')}`; };

// ---- vacancies and signings by the commercial teams ---------------------------------------------------------------
function needs(state, teamId, season) {
  const base = com(state).base[teamId] || baseCounts(deals(state, teamId));
  const have = { title: 0, principal: 0, partner: 0, supplier: 0 };
  const list = deals(state, teamId);
  for (const d of list) {
    if (d.owner) { if (d.tier === 'title' && d.end >= season) have.title++; continue; }
    if (isActive(d, season)) have[d.tier]++;
    // looking at next year: a partner in its last year that has not said it is leaving is expected to stay
    else if (season > state.season && d.end === state.season && !d.leaving && !list.some(x => x.brand === d.brand && x.start > d.end)) have[d.tier]++;
  }
  const out = {};
  for (const t of TIERS) out[t] = Math.max(0, (base[t] || 0) - have[t]);
  // a team always wants a title partner and a principal partner, whatever it started with
  if (!have.title) out.title = 1;
  if (!have.principal && !out.principal) out.principal = 1;
  return out;
}
/**
 * Partners of a team that could take its vacant title from season `from` (update 16): content, below title level, not on the
 * way out, with the means for the title there and no rule against it. The deal each one has is read as ending the season
 * before. -> [{ id, st, own (the deal it has), ctx }]
 */
export function titleFromWithin(state, teamId, from, idx = brandIndex(state)) {
  const out = [], list = deals(state, teamId);
  for (const d of list) {
    if (d.owner || d.tier === 'title' || d.source === 'engine' || d.leaving || d.start > from || d.end < from - 1 || d.end < state.season) continue;
    if ((d.satisfaction == null ? 60 : d.satisfaction) < 55 || !hasLogo(d.brand) || out.some(x => x.id === d.brand) || list.some(x => x !== d && x.brand === d.brand && x.end >= from)) continue;
    const ctx = { ...renewalCtx(state, d, teamId), end: from - 1, runs: d.end, step: d.end >= from };
    const st = standing(state, teamId, d.brand, { index: idx, renewal: ctx });
    if (st.open && st.maxTier === 'title') out.push({ id: d.brand, st, own: d, ctx });
  }
  return out;
}
/**
 * The team's commercial staff close deals on the brand's opening terms for open positions. Used for rival teams and for autoManage.
 * -> [deal]
 */
export function fillVacancies(state, teamId, max = 1, { tiers = TIERS } = {}) {
  const c = com(state), made = [], player = teamId === state.teamId;
  const season = layoutSeason(state);
  // open positions this year and next: a deal signed now must not crowd out what is already signed for next year
  let need = needs(state, teamId, season), needNext = needs(state, teamId, season + 1);
  const wanted = (t) => need[t] > 0 || needNext[t] > 0;
  if (!tiers.some(wanted)) return made;
  const idx = brandIndex(state);
  let cands = [];
  for (const b of BRANDS) {
    if (!hasLogo(b.id) || isOwnerBrand(teamId, b.id)) continue;
    if (!player && c.talks[b.id] && (c.talks[b.id].status === 'open' || c.talks[b.id].status === 'accepted')) continue;   // the player is at the table
    const st = standing(state, teamId, b.id, { index: idx });
    if (!st.open) continue;
    // a partner that is content where it is does not get poached by the game's own dealings
    if (st.withTeam === state.teamId && !player) { const d = deals(state, state.teamId).find(x => x.brand === b.id && x.end >= state.season); if (d && (d.satisfaction || 0) >= 50) continue; }
    cands.push({ id: b.id, st });
  }
  // a rival with no title partner may promote one of its own (update 16)
  if (!player && tiers.includes('title') && (need.title > 0 || needNext.title > 0)) {
    for (const x of titleFromWithin(state, teamId, need.title > 0 ? season : season + 1, idx)) if (!cands.some(y => y.id === x.id)) cands.push(x);
  }
  const dead = new Set();
  while (made.length < max) {
    const tier = tiers.find(t => wanted(t) && !dead.has(t));
    if (!tier) break;
    const rank = tierRank(tier);
    const startFor = (st) => st.starts.find(s => (s === season ? need[tier] > 0 : needNext[tier] > 0) && st.roomFor(tier, s));
    const pool = cands.filter(x => { const r = tierRank(x.st.maxTier); return (!x.own || tier === 'title') && r <= rank && rank - r <= 1 && startFor(x.st) != null; });
    const got = pickWeighted(state, 'commercial', pool, x => Math.pow(x.st.interest / 100, 2) * (x.st.maxTier === tier ? 1 : 0.3));
    if (!got) { dead.add(tier); continue; }
    cands = cands.filter(x => x !== got);
    const renewal = got.own ? got.ctx : null;
    const st = standing(state, teamId, got.id, renewal ? { renewal } : {});
    const start = st.open ? startFor(st) : null;
    if (start == null || tierRank(st.maxTier) > rank) continue;
    const ask = openingAsk(state, teamId, got.id, st, { tier, start, years: start === season && !(needNext[tier] > 0) ? 1 : null, ...(renewal ? { renewal } : {}) });
    const o = ask.offer;
    if (!o || o.tier !== tier) continue;
    // rival teams sell the headline row of the board with their biggest packages
    if (!player && headlineAddOn(state, teamId, got.id, o.tier, o.slots, o.board, o.start, o.start + o.years - 1)) { o.board = 'top'; ask.W = valuation(state, teamId, got.id, o, { index: idx, ...(renewal ? { renewal } : {}) }).W; }
    if (offerIssues(state, teamId, got.id, o, st).length) continue;
    const b = brandById[got.id];
    let value = player ? o.value : stepMoney(ask.W * (0.86 + 0.1 * rand(state, 'commercial')));
    if (o.naming && value < o.value) value = o.value;         // the name is not sold below its floor
    if (value < 100e3) continue;
    const deal = {
      id: uid(state, 'd'), brand: got.id, tier, value, start: o.start, end: o.start + o.years - 1, slots: [...o.slots], naming: !!o.naming,
      bonus: { win: 0, podium: 0, points: 0, constructors: {} }, exclusive: null,
      signed: player ? 'player' : 'ai', satisfaction: 62, est: false, exp: r1(expectedPos(state, teamId)), vis: visOfOffer(o),
      ...(o.board && !isTobacco(got.id) ? { board: o.board } : {}),
    };
    acceptExposure(deal);
    if (got.own) {
      // promoted: the deal it had ends the season before, and the positions it held and the title package does not name come free
      const old = got.own, frees = [...new Set([...(old.slots || []), ...slotsOf(state, teamId, got.id)])].filter(id => !deal.slots.includes(id));
      if (frees.length) deal.frees = frees;
      if (old.end >= deal.start) old.end = deal.start - 1;
      if (old.end < state.season) state.teams[teamId].sponsors = state.teams[teamId].sponsors.filter(x => x !== old);
    }
    state.teams[teamId].sponsors.push(deal);
    if (!isMultiTeam(got.id)) for (const r of (idx.get(got.id) || [])) if (r.teamId !== teamId && r.deal.end < deal.start && !r.deal.leaving) {
      r.deal.leaving = true;
      if (r.teamId === state.teamId) inbox(state, { from: 'Commercial director', cat: 'commercial', title: `${b.name} will leave at the end of ${r.deal.end}`,
        body: `${b.name} has agreed ${/^[aeio]/i.test(TIER_LABEL[tier]) ? 'an' : 'a'} ${lcFirst(TIER_LABEL[tier])} deal with ${short(state, teamId)} from ${deal.start}. Its ${fmtMoney(feeIn(r.deal, r.deal.end))} a year goes with it.`, link: { screen: 'sponsors', params: { tab: 'portfolio' } } });
    }
    if (deal.start <= season) { takeSlots(state, teamId, deal); autoPlace(state, teamId, { onlyBrands: [deal.brand] }); }
    need = needs(state, teamId, season); needNext = needs(state, teamId, season + 1);
    made.push(deal);
    if (!player && rank <= 1) log(state, `${short(state, teamId)} ${got.own ? 'promotes' : 'signs'} ${b.name} ${got.own ? 'to' : 'as'} ${lcFirst(TIER_LABEL[tier])}${deal.start > state.season ? ` from ${deal.start}` : ''}`);
  }
  return made;
}

/** Whether a rival team adds a place in the headline row to a package: title and principal partners with a position, while a place is free for the whole term. */
const headlineAddOn = (state, teamId, brandId, tier, slots, row, start, end) =>
  !row && tierRank(tier) <= 1 && (slots || []).length > 0 && !isTobacco(brandId) && boardFree(state, teamId, start, brandId, end).top > 0;
function extendRival(state, teamId, d) {
  const season = d.end, next = season + 1;
  const fee = feeIn(d, season);
  let vis = visOf(d), slots = [...(d.slots || [])], up = false, row = boardOf(d), lift = 1;
  // a rival team's name on the board takes a position of its own at renewal when one is free of any claim, and pays for the class
  // it moves into.
  if (vis === 'associate' && tierRank(d.tier) >= 2 && levelTaken(state, teamId, d.tier, next, d.brand) < TIER_CAPACITY[d.tier]) {
    const pkg = packageFor(state, teamId, d.brand, d.tier, next);
    if (pkg.length) { slots = pkg; vis = visOfSlots(pkg); up = true; row = null; }
  }
  // with no position to move into, a name in the standard row moves up to the headline row when a place is free there, for a little more
  if (!up && vis === 'associate' && row === 'row' && boardFree(state, teamId, next, d.brand).top > 0 && hashUnit(state, 'hl', d.brand, teamId, next) < 0.5) { row = 'top'; lift = 1.08; }
  // the going rate for what the partner gets: real 2026 deals are measured against the full rate card their fees were set on
  const fair = marketValue(state, teamId, d.tier, next) * (realRate(d) && !up ? 1 : visPrice(vis, row));
  // the same rule as at the player's table (update 16): the partner starts from what it pays today, moved by the fee index since
  // its fee was set and by how the team has changed since then, and by its mood. Where the going rate for what it gets has moved
  // past that, the fee goes half of the way there. It closes a little under that limit
  const from = Math.max(2026, Math.min(d.start, d.end)), first = feeIn(d, from);
  const growth = Math.max(1, first * growthIndex(next) / growthIndex(from) / Math.max(1, fee));
  const form = teamChange(state, teamId, d.tier, from), share = moodShare(d.satisfaction);
  const moved = fee * growth * form * share;
  const pull = clamp((fair / Math.max(1, moved) - 1) * 0.5, 0, 0.4);
  let value = moved * (1 + pull) * lift * (0.92 + 0.08 * rand(state, 'commercial'));
  // below today's fee only when the team has gone backwards or the partner is unhappy
  if (form >= 1 && share >= 1) value = Math.max(value, fee * lift);
  if (up && !realRate(d)) value = Math.max(value, fair * 0.85);
  value = stepMoney(Math.min(value, brandBudget(state, d.brand, next)));
  const n = clamp(preferredYears(state, teamId, d.brand, d.tier) - (rand(state, 'commercial') < 0.5 ? 1 : 0), 1, 5);
  // a rival team sells its headline row with its biggest packages: a title or principal partner that renews takes a place there too
  if (headlineAddOn(state, teamId, d.brand, d.tier, slots, row, next, next + n - 1)) { row = 'top'; value = stepMoney(Math.min(value * (1 + BOARD.top.addOn), brandBudget(state, d.brand, next))); }
  const k = fee > 0 ? value / fee : 1, bo = d.bonus || {};
  const sc = (v) => Math.round((v || 0) * k / 10e3) * 10e3;
  const cons = {}; for (const p of Object.keys(bo.constructors || {})) cons[p] = sc(bo.constructors[p]);
  const nd = {
    id: uid(state, 'd'), brand: d.brand, tier: d.tier, value, start: next, end: next + n - 1, slots, naming: !!d.naming,
    bonus: { win: sc(bo.win), podium: sc(bo.podium), points: sc(bo.points), constructors: cons }, exclusive: d.exclusive || null,
    signed: 'ai', satisfaction: Math.round(clamp(0.5 * (d.satisfaction || 60) + 31, 45, 80)), est: false, exp: r1(expectedPos(state, teamId)), vis,
  };
  if (row && !isTobacco(d.brand)) nd.board = row;     // its place on the partner board goes with it
  if (realRate(d) && !up) nd.rate = 'real';        // a real 2026 deal carried forward on its own fee, not on a class price point
  if (d.coTitle) nd.coTitle = true;
  if (d.floor != null) nd.floor = d.floor;
  if (d.source) nd.source = d.source;
  // a position promised to a newer partner while this deal was running out does not come back with the renewal
  const mine = nd.slots.filter(id => !deals(state, teamId).some(x => x.brand !== nd.brand && !x.owner && x.start <= nd.end && x.end >= nd.start && (x.slots || []).includes(id)));
  if (mine.length !== nd.slots.length) { nd.slots = mine; fitPromise(state, teamId, nd); }
  acceptExposure(nd);        // the renewal is signed on the positions the contract names
  state.teams[teamId].sponsors.push(nd);
  return nd;
}
/** A deal that lost a guaranteed position: a principal partner gets another one if the car has room, and no deal is owed more than it can be given. */
function fitPromise(state, teamId, d) {
  if (d.tier === 'principal' && !d.slots.length) {
    const free = freeSlots(state, teamId, d.brand, d.tier, Math.max(d.start, layoutSeason(state)), d.end).filter(id => slotById[id].cls !== 'prime' && !slotHeld(id, d.tier));
    if (free.length) d.slots = [free[0]];
  }
  acceptExposure(d);
}
/** A rival team's layout for the year is agreed with its partners: nobody on that car is owed more than it has. */
function settleLayout(state, teamId) {
  const season = layoutSeason(state);
  for (const d of deals(state, teamId)) {
    if (d.owner || !isActive(d, season)) continue;
    const have = exposureOfBrand(state, teamId, d.brand);
    if (have < entitledExposure(d)) { d.slots = (d.slots || []).filter(id => liveryOf(state, teamId).slots[id] === d.brand); d.floor = have; }
  }
}
/**
 * One position, one promise. Where two partners hold a guarantee on the same position for the same year, one of them gives it up:
 * the higher level keeps it, then the deal that starts first, then the larger fee, then the one signed first. The same save always
 * gives the same answer. Runs once on load for saves made before the term sheet checked the whole term (see migrate). Only the
 * promise is withdrawn. A rival team's car is laid out again; on the player's team no logo is moved.
 * -> number of guarantees withdrawn
 */
export function settleGuarantees(state, teamId) {
  const list = deals(state, teamId).filter(d => !d.owner && d.end >= state.season && (d.slots || []).length)
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || a.start - b.start || b.value - a.value);
  const kept = []; let n = 0;
  for (const d of list) {
    const keep = d.slots.filter(id => !kept.some(k => k.brand !== d.brand && k.start <= d.end && d.start <= k.end && k.slots.includes(id)));
    if (keep.length !== d.slots.length) { n += d.slots.length - keep.length; d.slots = keep; fitPromise(state, teamId, d); }
    kept.push(d);
  }
  if (n && teamId !== state.teamId) {
    const season = layoutSeason(state);
    for (const d of kept) if (d.start <= season && d.end >= season) takeSlots(state, teamId, d);
    autoPlace(state, teamId);
  }
  return n;
}
const renewChance = (d) => 0.66 + ((d.satisfaction || 60) - 60) * 0.008 + (d.tier === 'title' ? 0.06 : 0);

// ---- hooks -------------------------------------------------------------------------------------------------------
export function onDay(state) {
  const c = com(state), key = state.date.slice(0, 7);
  if (!c.paid) c.paid = key;
  let turned = false;
  while (c.paid < key) { c.paid = nextMonth(c.paid); payMonth(state, c.paid); turned = true; }
  // talks that nobody has touched for a month lapse
  for (const id of Object.keys(c.talks)) {
    const t = c.talks[id];
    if (daysBetween(t.moved || t.opened, state.date) > 30) {
      // talks in which a proposal was made and then left alone for a month have failed like any others, with the wait already served
      if (t.status === 'accepted' || (t.status === 'open' && t.round > 0)) {
        const second = talkState(state, id).fails >= 1 || t.attempt === 2;
        failTalks(state, t, 30, -1, 'lapsed', 'A month passed without a signature.');
        const bs = brandState(state, id, true);
        if (!second) { bs.cooldownUntil = null; delete bs.note; }
        inbox(state, { from: brandName(id), cat: 'commercial', title: `Talks with ${brandName(id)} have lapsed`,
          body: second ? `A month passed without a signature. ${t.next}` : `A month passed without a signature. You can sit down once more: ${brandName(id)} remembers where the talks ended.`,
          link: { screen: 'sponsors', params: { brand: id } } });
      }
      delete c.talks[id];
    }
  }
  retryNotes(state);
  if (TITLE_NOTE) titleNote(state);
  if (!turned) return;
  // once a month: rival teams look for partners, and a brand may approach the player
  const month = monthOf(state.date);
  if (state.phase !== 'offseason' || month >= 11) {
    for (const teamId of Object.keys(state.teams)) {
      if (teamId === state.teamId) continue;
      if (chance(state, 'commercial', 0.5)) fillVacancies(state, teamId, 1);
    }
  }
  for (const id of Object.keys(state.brands || {})) {
    const b = state.brands[id];
    if (!b.cooldownUntil && !b.relationship && !b.approached && !b.fails) delete state.brands[id];
  }
  approach(state);
}
/**
 * Once a week while the title place is open for next season (update 16): partners that want it say so, in one inbox note per
 * season. Nothing is drawn and nothing happens on load. The list itself is always read live (talks.titleInterest).
 */
const TITLE_NOTE = true;
function titleNote(state) {
  const c = com(state), S = state.season + 1;
  if (c.titleNote === S || +state.date.slice(8, 10) % 7 !== 1 || !state.teams[state.teamId]) return;
  if (state.phase !== 'offseason' && seasonProgress(state) < 0.2) return;
  const seat = titleSeat(state);
  if (!seat.open) return;
  const ti = titleInterest(state), keen = ti.list.filter(x => x.wants);
  if (!keen.length) {
    const bidders = titleMarket(state).slice(0, 3);
    if (!bidders.length) return;
    c.titleNote = S;
    inbox(state, { from: 'Commercial director', cat: 'commercial', decision: true, title: `Compare title offers for ${S}`,
      body: `The title is available from January ${S}. ${bidders.map(x => `${brandName(x.brand)} would open at ${fmtMoney(x.opens)} a year`).join(', ')}. Compare terms with your current partners on the Renewals tab. Sign by 31 December ${S - 1} to secure the deal.`,
      link: { screen: 'sponsors', params: { tab: 'renewals' } } });
    return;
  }
  c.titleNote = S;
  const names = keen.map(x => brandName(x.brand)), say = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const holder = seat.holder && !seat.holder.leaving ? brandName(seat.holder.brand) : null;
  inbox(state, { from: 'Commercial director', cat: 'commercial', decision: true, title: `${say} ${names.length === 1 ? 'wants' : 'want'} the title for ${S}`,
    body: `The title place is open for ${S}${holder ? ` until ${holder} renews` : ''}. ${keen.map(x => `${brandName(x.brand)} would open near ${fmtMoney(x.opens)} a year`).join(', ')}. `
      + `A promotion replaces the existing deal at the end of ${S - 1} at no fee. Compare these bids with outside offers on the Renewals tab. Only a signed deal secures the title.`,
    link: { screen: 'sponsors', params: { tab: 'renewals' } } });
}
/**
 * Every day: waits that are over. After a first failure the player gets one inbox note on the day the brand will talk again
 * (once per failure, and only when the brand can still be approached); after the long period the cycle starts again.
 */
function retryNotes(state) {
  for (const id of Object.keys(state.brands || {})) {
    const b = state.brands[id];
    if (!b.cooldownUntil || b.cooldownUntil > state.date) continue;
    b.cooldownUntil = null; delete b.why;
    if ((b.fails || 0) >= 2) { delete b.fails; delete b.mem; delete b.failedOn; delete b.note; continue; }
    if (b.fails !== 1 || !b.note) continue;
    delete b.note;
    if (!brandById[id] || !standing(state, state.teamId, id).open) continue;
    const name = brandName(id);
    inbox(state, { from: name, cat: 'commercial', title: `${name} will talk again`,
      body: `Talks with ${name} broke down${b.failedOn ? ` on ${fmtDate(b.failedOn)}` : ''}. You can sit down once more. If these talks fail too, ${name} will not listen again for one to four months.`,
      link: { screen: 'sponsors', params: { brand: id } } });
  }
}
/** Now and then a brand's agency calls the player first. */
function approach(state) {
  if (!chance(state, 'commercial', 0.3)) return;
  const teamId = state.teamId, c = com(state), idx = brandIndex(state), pool = [];
  for (const b of BRANDS) {
    if (!hasLogo(b.id) || isOwnerBrand(teamId, b.id) || c.talks[b.id]) continue;
    if (deals(state, teamId).some(d => d.brand === b.id && d.end >= state.season)) continue;
    const bs = brandState(state, b.id);
    if (bs.approached && daysBetween(bs.approached, state.date) < 240) continue;
    const st = standing(state, teamId, b.id, { index: idx });
    if (st.open && st.interest >= 50) pool.push({ id: b.id, st });
  }
  const got = pickWeighted(state, 'commercial', pool, x => Math.pow(x.st.interest / 100, 3));
  if (!got) return;
  const b = brandById[got.id], why = got.st.reasons.filter(r => r.d > 0).slice(0, 2).map(r => lcFirst(r.text));
  brandState(state, got.id, true).approached = state.date;
  inbox(state, { from: b.name, cat: 'commercial', title: `${b.name} wants to talk`,
    body: `${b.name} has asked about ${/^[aeio]/i.test(TIER_LABEL[got.st.maxTier]) ? 'an' : 'a'} ${lcFirst(TIER_LABEL[got.st.maxTier])} deal from ${got.st.starts[0]}.${why.length ? ` What draws it to the team: ${why.join(', ')}.` : ''}`,
    link: { screen: 'sponsors', params: { brand: got.id } } });
}

export function onRoundEnd(state, rec) {
  const race = rec && rec.sessions && rec.sessions.race;
  const rows = (race && race.classification) || [];
  if (!rows.length) return;
  const entry = (state.calendar || []).find(r => r.round === rec.round) || {};
  const by = {};
  for (const r of rows) {
    const t = by[r.teamId] || (by[r.teamId] = { pts: 0, wins: 0, podiums: 0, scored: 0 });
    t.pts += r.points || 0;
    if (r.status && r.status !== 'FIN') continue;
    if (r.pos === 1) t.wins++;
    if (r.pos <= 3) t.podiums++;
    if ((r.points || 0) > 0) t.scored++;
  }
  for (const teamId of Object.keys(state.teams)) {
    const res = by[teamId] || { pts: 0, wins: 0, podiums: 0, scored: 0 };
    let bonus = 0; const sour = [];
    for (const d of deals(state, teamId)) {
      if (d.owner || !isActive(d, state.season)) continue;
      const bo = d.bonus;
      if (bo) bonus += (bo.win || 0) * res.wins + (bo.podium || 0) * res.podiums + (bo.points || 0) * res.scored;
      const e = expectedPerRound(d.exp || expectedPos(state, teamId));
      // an associate asked for little and expects little: results move it half as much and it is owed no position
      const assoc = isAssociate(d);
      const perf = clamp((res.pts - e) / Math.max(6, e), -1, 1.5) * (assoc ? 0.45 : 0.9);
      const tv = Math.min(1.5, res.wins * 1.2 + res.podiums * 0.4) * (assoc ? 0.5 : 1);
      const due = entitledExposure(d), got = exposureOfBrand(state, teamId, d.brand);
      const ex = assoc ? 0 : due > 0 ? (got < due ? -(1 - got / due) * 1.5 : Math.min(0.3, (got / due - 1) * 0.3)) : (got > 0 ? 0.15 : -0.15);
      const before = d.satisfaction == null ? 60 : d.satisfaction;
      d.satisfaction = r1(clamp(before + perf + tv + ex + (60 - before) * 0.03, 0, 100));
      if (teamId === state.teamId && before >= 35 && d.satisfaction < 35 && d.warned !== state.season) { d.warned = state.season; sour.push(d); }
    }
    if (bonus > 0) income(state, teamId, bonus, { cat: 'sponsors', label: `Performance bonuses, ${entry.name || `round ${rec.round}`}` });
    for (const d of sour) {
      const none = !isAssociate(d) && !slotsOf(state, teamId, d.brand).length;
      inbox(state, { from: 'Commercial director', cat: 'commercial', title: `${brandName(d.brand)} is unhappy`,
        body: `${brandName(d.brand)} feels it is not getting what it pays ${fmtMoney(feeIn(d, state.season))} a year for. ${none ? 'Its logo has no position on the car or kit.' : 'Results are below what it signed up for.'} If this does not improve it will not renew, and may use its break clause.`,
        link: { screen: none ? 'livery' : 'sponsors', params: none ? null : { tab: 'portfolio' } } });
    }
  }
}

export function onSeasonEnd(state) {
  const season = state.season;
  for (const teamId of Object.keys(state.teams)) {
    const player = teamId === state.teamId, pos = constructorsPos(state, teamId);
    let bonus = 0;
    const list = deals(state, teamId);
    for (const d of list) {
      if (d.owner || !isActive(d, season)) continue;
      const cb = d.bonus && d.bonus.constructors && d.bonus.constructors[pos];
      if (cb) bonus += cb;
      // the year in review: where the team finished against what the partner signed up for, and what it pays against the going rate
      const exp = d.exp || pos, fair = marketValue(state, teamId, d.tier, season) * (realRate(d) ? 1 : pricePoint(d)), fee = feeIn(d, season);
      let s = (d.satisfaction == null ? 60 : d.satisfaction) + clamp((exp - pos) * 2, -8, 8);
      if (fee > fair * 1.3) s -= 3; else if (fee < fair * 0.8) s += 2;
      d.satisfaction = r1(clamp(s, 0, 100));
      d.exp = r1(0.5 * exp + 0.5 * pos);
      if (d.warned) delete d.warned;
    }
    if (bonus > 0) income(state, teamId, bonus, { cat: 'sponsors', label: `Championship bonuses, ${ordinal(pos)} in ${season}` });

    const going = [], staying = [];
    for (const d of list.slice()) {
      if (d.owner || !isActive(d, season)) continue;
      const successor = list.some(x => x.brand === d.brand && x.start > d.end);
      if (d.end > season) {
        // break clause: a partner that has given up on the team leaves early
        if (d.satisfaction < 20 && d.source !== 'engine') { d.end = season; d.leaving = true; going.push(d); }
        continue;
      }
      if (successor || d.leaving) { if (d.leaving) going.push(d); continue; }
      if (d.source === 'engine') { d.leaving = true; continue; }
      const appetite = brandAppetite(state, d.brand, season + 1);
      let p = renewChance(d) + (appetite - 50) * 0.005;
      if (player) {
        // the player negotiates renewals in person: at the end of the season a partner only decides whether it is still open to talk
        p = clamp(p + 0.2, 0.25, 0.97);
        if (d.satisfaction < 30 || !chance(state, 'commercial', p)) { d.leaving = true; going.push(d); } else staying.push(d);
      } else if (!(d.tier === 'title' && !d.coTitle && list.some(x => x.tier === 'title' && !x.owner && !x.coTitle && x.end > season)) && chance(state, 'commercial', clamp(p, 0.15, 0.9))) {
        const nd = extendRival(state, teamId, d);
        if (tierRank(d.tier) === 0) log(state, `${brandName(d.brand)} extends as title partner of ${short(state, teamId)} to ${nd.end}`);
      } else { d.leaving = true; going.push(d); }
    }
    if (!player) {
      const big = going.filter(d => tierRank(d.tier) <= 1);
      if (big.length) log(state, `${big.map(d => brandName(d.brand)).join(' and ')} will leave ${short(state, teamId)} at the end of ${season}`);
    } else if (going.length || staying.length) {
      const fee = (l) => fmtMoney(l.reduce((a, d) => a + feeIn(d, season), 0));
      const names = (l) => l.slice().sort((a, b) => b.value - a.value).slice(0, 6).map(d => brandName(d.brand)).join(', ') + (l.length > 6 ? ` and ${l.length - 6} more` : '');
      inbox(state, { from: 'Commercial director', cat: 'commercial', decision: true, title: `Partner contracts ending in ${season}`,
        body: `${staying.length ? `${staying.length} ${staying.length === 1 ? 'partner is' : 'partners are'} open to renewal talks, worth ${fee(staying)} a year: ${names(staying)}. Sign by 31 December ${season} to keep them. Agreed terms alone do not renew a contract. ` : ''}`
          + `${going.length ? `${going.length} will leave, taking ${fee(going)} a year: ${names(going)}. ` : ''}The car, suits and kit can be laid out again for ${season + 1} now.`,
        link: { screen: 'sponsors', params: { tab: 'renewals' } } });
    }
  }
  // The calendar sets phase to off-season just after this hook.
  if (state.teams[state.teamId]) prepareLayout(state, state.teamId, season + 1);
  for (const [id, t] of Object.entries(com(state).talks)) {
    const pos = t.agreed || t.counter || t.ask;
    if (!pos || pos.start <= season || (t.dealId && !deals(state, state.teamId).some(d => d.id === t.dealId && !d.leaving))) delete com(state).talks[id];
  }
}

export function onNewSeason(state) {
  const c = com(state), season = state.season, prev = season - 1;
  const me = state.teamId, before = sponsorIncome(state, me, prev);
  // Only a signature creates a successor. Neither an untouched expiry nor an accepted offer is a contract.
  for (const [id, t] of Object.entries(c.talks)) {
    const pos = t.agreed || t.counter || t.ask;
    if (t.kind === 'renewal' || !pos || pos.start < season) delete c.talks[id];
  }
  // a second chance nobody took up in eight months is old news: the next talks with that brand start a new cycle
  for (const id of Object.keys(state.brands || {})) {
    const b = state.brands[id];
    if (b.fails === 1 && !b.cooldownUntil && !c.talks[id] && (!b.failedOn || daysBetween(b.failedOn, state.date) > 240)) { delete b.fails; delete b.mem; delete b.failedOn; delete b.note; }
  }
  const lost = [];
  for (const teamId of Object.keys(state.teams)) {
    const t = state.teams[teamId], gone = t.sponsors.filter(d => d.end < season && !d.owner);
    if (!gone.length && !t.sponsors.some(d => d.start === season)) continue;
    t.sponsors = t.sponsors.filter(d => d.end >= season || d.owner);
    for (const d of gone) {
      if (t.sponsors.some(x => x.brand === d.brand && isActive(x, season))) continue;
      clearBrand(state, teamId, d.brand);
      if (teamId === me) {
        lost.push(d);
        nudgeRelationship(state, d.brand, d.satisfaction < 40 ? -15 : 5);
        if (d.satisfaction < 30) { const bs = brandState(state, d.brand, true); bs.cooldownUntil = addDays(state.date, 365); bs.why = 'unhappy'; delete bs.fails; delete bs.mem; delete bs.note; }
      }
    }
    prepareLayout(state, teamId, season);
    bump(state, teamId);
  }
  // rival teams fill the gaps for the new year and put the new logos on their cars
  for (const teamId of Object.keys(state.teams)) {
    if (teamId === me) continue;
    fillVacancies(state, teamId, 8);
    autoPlace(state, teamId);
    settleLayout(state, teamId);
  }
  syncNames(state);
  // relationships fade, in both directions
  for (const id of Object.keys(state.brands || {})) {
    const b = state.brands[id];
    if (b.relationship) b.relationship = Math.abs(b.relationship) < 4 ? 0 : Math.round(b.relationship * 0.8);
    if (b.approached && daysBetween(b.approached, state.date) > 240) delete b.approached;
  }
  const now = sponsorIncome(state, me, season), n = deals(state, me).filter(d => paying(d) && isActive(d, season)).length;
  const unplaced = deals(state, me).filter(d => !d.owner && isActive(d, season) && !isAssociate(d) && !slotsOf(state, me, d.brand).length);
  inbox(state, { from: 'Commercial director', cat: 'commercial', title: `Partner income for ${season}: ${fmtMoney(now)}`,
    body: `${n} partners are contracted for ${season}, worth ${fmtMoney(now)} in fees against ${fmtMoney(before)} last year.`
      + `${lost.length ? ` ${lost.length} ${lost.length === 1 ? 'partner has' : 'partners have'} left: ${lost.slice(0, 5).map(d => brandName(d.brand)).join(', ')}${lost.length > 5 ? ' and others' : ''}.` : ''}`
      + `${unplaced.length ? ` ${unplaced.length} ${unplaced.length === 1 ? 'partner pays' : 'partners pay'} for a position and ${unplaced.length === 1 ? 'has' : 'have'} no logo placed yet: ${unplaced.slice(0, 4).map(d => brandName(d.brand)).join(', ')}${unplaced.length > 4 ? ' and others' : ''}.` : ''}`
      + ' The layout stays open until the first race.',
    link: { screen: unplaced.length ? 'livery' : 'sponsors', params: null } });
}

/** The manager moved to another team: open talks and a pending rename stay behind. */
export function onTeamChange(state) {
  const c = com(state);
  c.talks = {}; c.pendingName = null;
  // a new team is a new table: waits and second chances from talks at the old team do not follow the manager (the relationship does)
  for (const id of Object.keys(state.brands || {})) { const b = state.brands[id]; b.cooldownUntil = null; delete b.fails; delete b.mem; delete b.note; delete b.why; delete b.failedOn; }
  // the new manager inherits a layout its partners have agreed to, with the logos of deals already signed for that car in place
  const me = state.teamId, season = layoutSeason(state);
  if (state.teams[me]) {
    if (season > state.season) prepareLayout(state, me, season);
    settleLayout(state, me);
  }
}

/**
 * Runs the player's commercial department on routine: renews partners that are willing, signs partners for open positions and places logos.
 * For headless careers and tests only; the game never calls it. Safe on any day, does nothing when there is nothing to do.
 */
export function autoManage(state) {
  const teamId = state.teamId, done = { renewed: 0, signed: 0, placed: false };
  if (state.phase === 'offseason' || seasonProgress(state) >= 0.6) {
    for (const d of renewals(state, teamId)) {
      if (d.leaving || d.source === 'engine') continue;
      const t = openTalks(state, d.brand);
      if (!t || t.status !== 'open') continue;
      const r = propose(state, t, t.ask);
      if (r.status === 'accepted' && sign(state, t)) done.renewed++;
    }
  }
  done.signed = fillVacancies(state, teamId, 2).length;
  done.placed = autoPlace(state, teamId);
  // like a rival team, the autopilot agrees the layout with its partners while the car is being laid out: nobody is owed more than the car gives
  if (layoutOpen(state)) settleLayout(state, teamId);
  return done;
}
export { valuation, yearOf };
