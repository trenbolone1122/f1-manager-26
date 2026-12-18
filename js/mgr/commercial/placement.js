// Commercial department, logo placement and the team's look (fm_commercial_dept). Pure, Node safe.
// team.livery = { slots: { [slotId]: brandId | null }, colors, design, rev }. Every change bumps rev so the car painter repaints.
import { teamById, driverById, SLOT_IDS, slotHeld, slotById, defaultSlots, designsFor, TEAM_LOOKS, brandName, TIER_LABEL, tierRank, PERSONAL_MARKS, personalMark, lockReason } from './data.js';
import {
  deals, isActive, layoutSeason, layoutOpen, ownsSlot, isTobacco, dealOf, TIER_CLASSES, TIER_MAX_SLOTS, TIER_EXPOSURE,
  VIS_LABEL, visRank, slotVis, slotGroup, visOf, isAssociate, BOARD, BOARD_ROWS, BOARD_CAPACITY, boardOf,
} from './model.js';

export function liveryOf(state, teamId) {
  const t = state.teams[teamId];
  if (!t.livery) t.livery = { slots: defaultSlots(teamId), colors: null, design: null, rev: 0 };
  if (!t.livery.slots) t.livery.slots = defaultSlots(teamId);
  return t.livery;
}
export const bump = (state, teamId) => { const l = liveryOf(state, teamId); l.rev = (l.rev || 0) + 1; return l.rev; };

/**
 * Personal partners the team's drivers carry, whatever the team has sold: [{ driver, name, seat: 'race' | 'reserve', slot, brand, reason }].
 * Lewis Hamilton's helmet crown is Perplexity on every team, in a race seat or as reserve. It is read from the livery data and
 * the driver line-up, never from team.livery or team.sponsors, so no deal, placement, termination, exclusivity clause, rename,
 * migration or auto place can touch it, and it never counts as a deal of the team.
 */
export function personalMarks(state, teamId = state.teamId) {
  const out = [], t = (state.teams && state.teams[teamId]) || {};
  const seats = [...(t.drivers || []).map(id => [id, 'race']), [t.reserve, 'reserve']];
  for (const [id, seat] of seats) for (const slot of Object.keys((id && PERSONAL_MARKS[id]) || {})) {
    const brand = personalMark(id, slot); if (!brand || out.some(m => m.driver === id && m.slot === slot)) continue;
    const d = (state.drivers && state.drivers[id]) || {}, real = driverById[id] || {};
    const name = d.name || real.name || [d.first || real.first, d.last || real.last].filter(Boolean).join(' ') || id;
    const reason = seat === 'race' ? lockReason(id, slot)
      : `${name} carries ${brandName(brand)} on ${slot === 'helmetTop' ? 'the crown of his helmet' : `the ${slotById[slot].label.toLowerCase()}`} as a personal partner. The team position applies to both race drivers.`;
    out.push({ driver: id, name, seat, slot, brand, reason: reason || `${name} carries ${brandName(brand)} here as a personal partner.` });
  }
  return out;
}
/**
 * The partner board, row by row (update 11). Nobody is placed on it by hand and nobody can be taken off it.
 * Listed: every partner whose deal has a place on the board (a partner without a position of its own, or one whose deal names a
 * row) and every partner that still waits for its logo to be placed. Nicotine brands stay off, as they do on the rest of the
 * team's wear and garage.
 * The headline row holds the partners that pay for it, biggest first. Places nobody has bought are lent to the biggest names
 * of the standard row, which pay nothing more for it until they renew; the standard row holds everybody else.
 * -> { top: [{ brand, paid }], row: [{ brand, paid (false: it waits here until its logo is placed) }], places: { top, row }, free: { top, row } (places still for sale) }
 */
export function boardRows(state, teamId = state.teamId) {
  const season = layoutSeason(state);
  // Only this layout's signed partners can appear on the board.
  const speaks = (a, b) => tierRank(a.tier) !== tierRank(b.tier) ? tierRank(a.tier) < tierRank(b.tier) : a.value > b.value;
  const places = { top: BOARD.top.places, row: BOARD.row.places }, out = { top: [], row: [], places, free: { ...places } };
  const t = state.teams[teamId]; if (!t) return out;
  const lv = t.livery || {}, held = new Set(Object.values(lv.slots || {}).filter(Boolean)), best = new Map();
  for (const d of t.sponsors || []) {
    if (d.owner || isTobacco(d.brand) || !isActive(d, season)) continue;
    const cur = best.get(d.brand);
    if (!cur || speaks(d, cur)) best.set(d.brand, d);
  }
  const big = (a, b) => tierRank(a.tier) - tierRank(b.tier) || b.value - a.value || (a.brand < b.brand ? -1 : 1);
  const listed = [...best.values()].filter(d => boardOf(d) || !held.has(d.brand)).sort(big);
  const paidTop = listed.filter(d => boardOf(d) === 'top').slice(0, places.top), rest = listed.filter(d => !paidTop.includes(d));
  const lent = rest.slice(0, places.top - paidTop.length);
  out.top = [...paidTop.map(d => ({ brand: d.brand, paid: true })), ...lent.map(d => ({ brand: d.brand, paid: false }))];
  out.row = rest.slice(lent.length, lent.length + places.row).map(d => ({ brand: d.brand, paid: !!boardOf(d) }));
  // places for sale in the season being laid out: what the deals of that season have not bought
  for (const r of BOARD_ROWS) {
    const sold = new Set((t.sponsors || []).filter(d => isActive(d, season) && boardOf(d) === r).map(d => d.brand)).size;
    out.free[r] = Math.max(0, places[r] - sold);
  }
  return out;
}
/** Every name on the partner board as one list, the headline row first (at most BOARD_CAPACITY names). */
export function board(state, teamId = state.teamId) {
  const r = boardRows(state, teamId);
  return [...r.top, ...r.row].slice(0, BOARD_CAPACITY).map(x => x.brand);
}

/** The deal that guarantees a slot to the brand sitting in it, for the season being laid out. */
function guarantee(state, teamId, slotId, brandId, season) {
  return deals(state, teamId).find(d => d.brand === brandId && isActive(d, season) && (d.slots || []).includes(slotId)) || null;
}
/**
 * Who sits where. -> { [slotId]: { brand, deal (id), locked, owner, leaving } }
 * locked: the contract guarantees this position (or it is the owner's own branding). leaving: the brand's deal ends before the car being laid out.
 */
export function slotMap(state, teamId = state.teamId) {
  const lv = liveryOf(state, teamId), season = layoutSeason(state), out = {};
  for (const id of SLOT_IDS) {
    const brand = lv.slots[id] || null;
    if (!brand) { out[id] = { brand: null, deal: null, locked: false, owner: false, leaving: false }; continue; }
    const owner = ownsSlot(state, teamId, brand);
    const d = dealOf(state, teamId, brand, season);
    // Older December saves kept last season's logos until January. The original
    // positions remain available to the renewal quote, not on the next car.
    if (!owner && !d && season > state.season) {
      out[id] = { brand: null, deal: null, locked: false, owner: false, leaving: false };
      continue;
    }
    const g = guarantee(state, teamId, id, brand, season);
    const leaving = !owner && !dealOf(state, teamId, brand, season);
    out[id] = { brand, deal: d ? d.id : null, locked: owner || !!g, owner, leaving };
  }
  return out;
}
export const slotsOf = (state, teamId, brandId, { historical = false } = {}) => {
  if (!historical && state.phase === 'offseason' && !dealOf(state, teamId, brandId, layoutSeason(state)) && !ownsSlot(state, teamId, brandId)) return [];
  const s = liveryOf(state, teamId).slots;
  return SLOT_IDS.filter(id => s[id] === brandId);
};
export const exposureOfBrand = (state, teamId, brandId) => slotsOf(state, teamId, brandId).reduce((a, id) => a + slotById[id].exposure, 0);
/** Exposure a deal should receive: what its contract guarantees, or the floor for its tier. */
export function entitledExposure(deal) {
  const g = (deal.slots || []).reduce((a, id) => a + ((slotById[id] && slotById[id].exposure) || 0), 0);
  // deal.floor: what a partner accepted when it joined with less than its level usually gets (the real 2026 layouts)
  const floor = deal.floor != null ? deal.floor : ({ title: 25, principal: 4, partner: 0, supplier: 0 }[deal.tier] || 0);
  return Math.max(g, floor);
}

/**
 * A partner that signs for less exposure than its level usually gets has accepted that, and paid less for it:
 * from then on it is owed what its contract guarantees, not the usual share.
 */
export function acceptExposure(deal) {
  const usual = { title: 25, principal: 4 }[deal.tier] || 0;
  const g = (deal.slots || []).reduce((a, id) => a + ((slotById[id] && slotById[id].exposure) || 0), 0);
  if (g < usual && (deal.floor == null || deal.floor > g)) deal.floor = g;
  return deal;
}

/** Why a brand cannot take a slot, or null. Does not look at who is in the slot now. */
export function slotRule(state, teamId, slotId, deal) {
  const slot = slotById[slotId];
  if (slot.cls === 'board') return 'The partner board lists every partner whose deal has a place on it. Nobody is placed on it by hand.';
  if (!deal.owner) {
    // the fee followed what the partner was promised: it can sit in its own class of position or a less visible one
    const dv = visOf(deal), sv = slotVis(slotId);
    if (dv === 'associate') return `${brandName(deal.brand)} has no position in its deal. It is listed on the partner board.`;
    if (visRank(sv) < visRank(dv)) return `${slot.label} is ${sv === 'car' ? 'an on car position' : 'a driver and team wear position'}. ${brandName(deal.brand)} pays for ${VIS_LABEL[dv].toLowerCase()}.`;
  }
  if (!TIER_CLASSES[deal.tier].includes(slot.cls)) {
    const need = slot.cls === 'prime' ? 'title and principal partners' : 'official partners and above';
    return `${slot.label} is a ${slot.cls} position, reserved for ${need}.`;
  }
  if (isTobacco(deal.brand) && slot.area !== 'car') return 'Tobacco and nicotine brands cannot appear on drivers or team kit.';
  const held = slotsOf(state, teamId, deal.brand).filter(id => id !== slotId).length;
  if (held >= TIER_MAX_SLOTS[deal.tier]) return `${brandName(deal.brand)} already holds ${held} positions, the most a ${TIER_LABEL[deal.tier].toLowerCase()} gets.`;
  return null;
}

/**
 * Put a partner's logo in a slot, or clear it (brandId null). The player's team only.
 * Pre-season and off-season: anything not guaranteed by contract can move. During the season: only empty slots can be filled.
 */
export function assignSlot(state, slotId, brandId) {
  const teamId = state.teamId, slot = slotById[slotId];
  if (!slot) return { ok: false, reason: 'Unknown position.' };
  if (slot.cls === 'board') return { ok: false, reason: 'The partner board fills itself: a place in a row comes with the deal.' };
  const lv = liveryOf(state, teamId), cur = lv.slots[slotId] || null;
  if (cur === (brandId || null)) return { ok: true };
  const info = slotMap(state, teamId)[slotId];
  if (cur && info.owner) return { ok: false, reason: `${brandName(cur)} is the team's own branding and stays.` };
  if (cur && info.locked) return { ok: false, reason: `${slot.label} is guaranteed to ${brandName(cur)} by contract.` };
  if (cur && !layoutOpen(state)) return { ok: false, reason: 'During the season only empty positions can be filled. The full layout opens again in the off-season.' };
  if (brandId) {
    const deal = dealOf(state, teamId, brandId, layoutSeason(state));
    if (!deal) return { ok: false, reason: `${brandName(brandId)} is not a partner for ${layoutSeason(state)}.` };
    const why = slotRule(state, teamId, slotId, deal);
    if (why) return { ok: false, reason: why };
  }
  lv.slots[slotId] = brandId || null;
  bump(state, teamId);
  return { ok: true };
}

/**
 * Gives a deal its guaranteed slots, replacing whoever is there without a guarantee of their own. A deal that was agreed
 * for a less visible class than the brand had before (a renewal as an associate, say) gives up the positions it no longer pays for.
 */
export function takeSlots(state, teamId, deal, season = layoutSeason(state)) {
  const lv = liveryOf(state, teamId); let changed = false;
  // a partner that stepped up to the title (update 16): the positions its old deal held come free when the new one takes the car
  if (deal.frees) {
    for (const id of deal.frees) if (lv.slots[id] === deal.brand && !(deal.slots || []).includes(id)) { lv.slots[id] = null; changed = true; }
    delete deal.frees;
  }
  if (deal.vis && !deal.owner && isActive(deal, season)) {
    let room = TIER_MAX_SLOTS[deal.tier] - (deal.slots || []).length;
    for (const id of SLOT_IDS) {
      if (lv.slots[id] !== deal.brand || (deal.slots || []).includes(id)) continue;
      if (room > 0 && !isAssociate(deal) && visRank(slotVis(id)) >= visRank(deal.vis) && TIER_CLASSES[deal.tier].includes(slotById[id].cls)) { room--; continue; }
      lv.slots[id] = null; changed = true;
    }
  }
  for (const id of deal.slots || []) {
    const cur = lv.slots[id];
    if (cur === deal.brand || (cur && ownsSlot(state, teamId, cur))) continue;
    lv.slots[id] = deal.brand; changed = true;
  }
  if (changed) bump(state, teamId);
  return changed;
}
/** Switch the physical car to the next signed book. An unsigned partner can still
 * request its former positions in December, but no longer occupies them. */
export function prepareLayout(state, teamId, season) {
  const list = deals(state, teamId), lv = liveryOf(state, teamId);
  const active = new Set(list.filter(d => d.owner || isActive(d, season)).map(d => d.brand));
  let changed = false;
  for (const id of SLOT_IDS) {
    const brand = lv.slots[id];
    if (!brand || active.has(brand)) continue;
    const old = list.find(d => d.brand === brand && d.end === season - 1);
    if (old && !old.leaving && !(old.slots || []).length) {
      if (!old.lastSlots) old.lastSlots = [];
      if (!old.lastSlots.includes(id)) old.lastSlots.push(id);
    }
    lv.slots[id] = null; changed = true;
  }
  if (changed) bump(state, teamId);
  for (const d of list) if (!d.owner && d.start === season) takeSlots(state, teamId, d, season);
}
/** Removes a brand from every slot (when its last deal with the team has ended). */
export function clearBrand(state, teamId, brandId) {
  const lv = liveryOf(state, teamId); let changed = false;
  for (const id of SLOT_IDS) if (lv.slots[id] === brandId) { lv.slots[id] = null; changed = true; }
  if (changed) bump(state, teamId);
  return changed;
}
/**
 * Fills positions with partners that are owed one and have none, biggest deals first. Used for rival teams and offered to the
 * player as "auto place". Each partner goes into the most visible free position its class and level allow: a car partner on the
 * car, a wear partner on the drivers or the team, a paddock partner in the garage. Partners without a position in their deal stay on the partner board.
 * While the layout is open, a position held by a partner that has no contract for the car being laid out counts as free.
 * -> { changed, placed: [{ brand, slot, replaced: brandId | null }], waiting: partners with a position in their deal and still no logo }
 */
export function autoPlaceReport(state, teamId = state.teamId, { onlyBrands = null, skip = null } = {}) {
  const lv = liveryOf(state, teamId), season = layoutSeason(state), placed = [];
  const open = layoutOpen(state);
  const vacant = (id, tier) => {
    // thin positions are not for a title or principal partner; and the caller can keep positions out of it (the real 2026 layouts leave the update 11 and 16 positions empty)
    if (slotHeld(id, tier) || (skip && skip.includes(id))) return false;
    const cur = lv.slots[id];
    return !cur || (open && !ownsSlot(state, teamId, cur) && !dealOf(state, teamId, cur, season));
  };
  const all = deals(state, teamId).filter(d => isActive(d, season) && !d.owner).sort((a, b) => tierRank(a.tier) - tierRank(b.tier) || b.value - a.value);
  const seen = new Set(), owed = new Set();
  for (const d of all) {
    if (seen.has(d.brand)) continue; seen.add(d.brand);                 // one brand, one entry: its largest deal speaks for it
    if (isAssociate(d)) continue;
    owed.add(d.brand);
    if (onlyBrands && !onlyBrands.includes(d.brand)) continue;
    const want = { title: 4, principal: 2, partner: 1, supplier: 1 }[d.tier];
    let have = slotsOf(state, teamId, d.brand).length;
    if (have >= want || (have > 0 && d.tier !== 'title')) continue;
    while (have < want) {
      const mine = new Set(slotsOf(state, teamId, d.brand).map(slotGroup));
      const free = SLOT_IDS.filter(id => vacant(id, d.tier) && !slotRule(state, teamId, id, d))
        .filter(id => d.tier === 'supplier' ? slotById[id].exposure <= 2 : d.tier === 'partner' ? slotById[id].exposure <= 6 : true)
        // empty positions first, then the partner's own class, then a part of the team it is not on yet, then exposure
        .sort((a, b) => (lv.slots[a] ? 1 : 0) - (lv.slots[b] ? 1 : 0) || visRank(slotVis(a)) - visRank(slotVis(b))
          || (mine.has(slotGroup(a)) ? 1 : 0) - (mine.has(slotGroup(b)) ? 1 : 0) || slotById[b].exposure - slotById[a].exposure);
      if (!free.length) break;
      const id = free[0];
      placed.push({ brand: d.brand, slot: id, replaced: lv.slots[id] || null }); lv.slots[id] = d.brand; have++;
    }
  }
  if (placed.length) bump(state, teamId);
  const waiting = [...owed].filter(b => !slotsOf(state, teamId, b).length).length;
  return { changed: placed.length > 0, placed, waiting };
}
export const autoPlace = (state, teamId, opts) => autoPlaceReport(state, teamId, opts).changed;

/** Per partner brand: where it sits, its visibility class and how its exposure compares with what it is owed. One row per brand, for the sponsors and livery screens. */
export function placements(state, teamId = state.teamId) {
  const season = layoutSeason(state), rows = {};
  for (const d of deals(state, teamId)) {
    const next = isActive(d, season);
    if (!next) continue;
    const r = rows[d.brand];
    // the deal for the car being laid out speaks for the brand; with two of those, the higher level
    const better = !r || (next && !r.next) || (next === r.next && (tierRank(d.tier) < tierRank(r.tier) || (tierRank(d.tier) === tierRank(r.tier) && d.start > r.start)));
    const entitled = Math.max(entitledExposure(d), r && r.next === next ? r.entitled : 0);
    if (better) {
      const slots = slotsOf(state, teamId, d.brand);
      rows[d.brand] = { deal: d.id, brand: d.brand, tier: d.tier, vis: visOf(d), owner: !!d.owner, start: d.start, next, slots, exposure: slots.reduce((a, id) => a + slotById[id].exposure, 0), entitled, typical: TIER_EXPOSURE[d.tier], deals: [...(r ? r.deals : []), d.id] };
    } else { r.deals.push(d.id); if (r.next === next) r.entitled = entitled; }
  }
  // board: listed on the partner board with no logo anywhere else. row: the row of the board it is shown in ('top' | 'row' | null),
  // paid: its deal pays for that row. vis: the visibility class its deal is priced on.
  const br = boardRows(state, teamId), where = new Map();
  for (const r of BOARD_ROWS) for (const x of br[r]) where.set(x.brand, { row: r, paid: x.paid });
  return Object.values(rows).map(r => { const w = where.get(r.brand); return { ...r, board: !r.slots.length && !!w, row: w ? w.row : null, paid: !!(w && w.paid) }; });
}

/**
 * Everything the painter, the race view and the UI need to draw this team as it is now.
 * livery.slots: the team's positions. livery.boardRows: { top, row }, the brand ids in the headline row and the standard row of the partner board
 * (update 11); livery.board: the same names as one list, headline row first. livery.personal: { [driverId]: { [slotId]: brandId } },
 * the personal partners of the team's drivers, which win over livery.slots for that driver (see js/livery-slots.js personalMark).
 * look and logo (update 10): the identity the team carries instead of its real one, or null. color and color2 already follow it.
 */
export function teamVisual(state, teamId) {
  // a team founded in the career: its definition travels with the career (state.customTeams), the registered one is the fallback
  const base = ((state && state.customTeams) || []).find(d => d && d.id === teamId) || teamById[teamId] || { id: teamId, livery: {} };
  const t = (state && state.teams && state.teams[teamId]) || {};
  const lv = t.livery || {};
  const slots = {}; const def = defaultSlots(teamId);
  for (const id of SLOT_IDS) slots[id] = lv.slots && Object.prototype.hasOwnProperty.call(lv.slots, id) ? (lv.slots[id] || null) : def[id];
  const season = state && layoutSeason(state);
  const partners = Array.isArray(t.sponsors)
    ? new Set(t.sponsors.filter(d => d.owner || isActive(d, season)).map(d => d.brand))
    : new Set(Object.values(slots).filter(Boolean));
  for (const id of SLOT_IDS) if (slots[id] && !partners.has(slots[id])) slots[id] = null;
  for (const id of SLOT_IDS) if (slotById[id].cls === 'board') slots[id] = null;   // the board holds no single brand: it shows livery.boardRows
  const rows = state && state.teams && state.teams[teamId] ? boardRows(state, teamId) : { top: [], row: [] };
  const boardRowsOf = { top: rows.top.map(x => x.brand), row: rows.row.map(x => x.brand) };
  const personal = {};
  if (state && state.teams && state.teams[teamId]) for (const m of personalMarks(state, teamId)) (personal[m.driver] = personal[m.driver] || {})[m.slot] = m.brand;
  return {
    ...base, name: t.name || base.name, short: t.short || base.short, color: t.color || base.color, color2: t.color2 || base.color2,
    // A visual is a snapshot. A transfer must change the occupants, not the static entry or an earlier session.
    drivers: (t.drivers || base.drivers || []).slice(),
    look: t.look || null, logo: t.logo || null,
    livery: { ...(base.livery || {}), slots, partners: [...partners], board: [...boardRowsOf.top, ...boardRowsOf.row].slice(0, BOARD_CAPACITY), boardRows: boardRowsOf, personal,
      colors: lv.colors || null, design: lv.design || null, rev: lv.rev || 0 },
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
/** Repaint the car in other colours, or null for the real ones. Open in pre-season and the off-season. */
export function setColors(state, colors) {
  if (!layoutOpen(state)) return { ok: false, reason: 'The car can be repainted in pre-season and the off-season.' };
  const lv = liveryOf(state, state.teamId);
  if (colors == null) lv.colors = null;
  else {
    if (![colors.base, colors.secondary, colors.accent].every(c => HEX.test(String(c || '')))) return { ok: false, reason: 'Colours must be six-digit hex values.' };
    lv.colors = { base: colors.base.toUpperCase(), secondary: colors.secondary.toUpperCase(), accent: colors.accent.toUpperCase() };
  }
  bump(state, state.teamId);
  return { ok: true };
}
/** The look the team carries now (its entry in TEAM_LOOKS), or null. */
const lookIn = (state, teamId) => { const t = (state.teams && state.teams[teamId]) || {}; return (t.look && TEAM_LOOKS[teamId] && TEAM_LOOKS[teamId][t.look]) || null; };
/** Designs the team can choose. While a look applies its design comes first and is the default; 'real' is then the 2026 car. */
/** A team founded in the career has no 2026 car: the '2026 race livery' entry is not among its designs. */
const foundedIn = (state, teamId) => !!(((state.teams && state.teams[teamId]) || {}).custom || (teamById[teamId] || {}).custom || (state.customTeams || []).some(d => d && d.id === teamId));
export const designs = (state, teamId = state.teamId) => {
  const list = designsFor(teamId, (lookIn(state, teamId) || {}).id);
  return foundedIn(state, teamId) ? list.filter(d => d.id !== 'real') : list;
};
export function setDesign(state, designId) {
  if (!layoutOpen(state)) return { ok: false, reason: 'The design can be changed in pre-season and the off-season.' };
  const look = lookIn(state, state.teamId), list = designs(state, state.teamId);
  if (designId != null && !list.some(d => d.id === designId)) return { ok: false, reason: 'Unknown design.' };
  const lv = liveryOf(state, state.teamId);
  // a founded team always wears one of the generic designs: there is no default car to fall back to
  if (foundedIn(state, state.teamId)) { if (!designId) return { ok: false, reason: 'Choose a design.' }; lv.design = designId; bump(state, state.teamId); return { ok: true }; }
  // the default is stored as null: the look's own design while a look applies, the real car otherwise
  if (look) lv.design = !designId || designId === look.id ? null : designId;
  else lv.design = designId === 'real' ? null : (designId || null);
  bump(state, state.teamId);
  return { ok: true };
}
