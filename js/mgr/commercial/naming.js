// Commercial department, team names (fm_commercial_dept). Pure, Node safe.
// A team's official name follows its naming partners: the title partner with naming rights and, when there is one, a works
// manufacturer. The player types the name; rival teams follow their real naming pattern.
import { inbox, log, uid, fmtMoney } from '../services.js';
import { teamById, brandById, brandName, NAME_FORMS, slotById, SLOT_IDS, lc, TEAM_MARQUE, groupOf, OWNER_BRANDS, TEAM_LOOKS } from './data.js';
import { com, deals, isActive, feeIn, layoutOpen, layoutSeason, ownsSlot, nudgeRelationship, slotVis, TIER_CLASSES } from './model.js';
import { titleDealIn, namingFloor } from './market.js';
import { bump, liveryOf, takeSlots, slotsOf, autoPlace, acceptExposure } from './placement.js';

const squash = (s) => lc(s).replace(/[^a-z0-9]/g, '');
export function teamName(state, teamId) {
  const t = (state.teams && state.teams[teamId]) || {}, b = teamById[teamId] || {};
  return { name: t.name || b.name || teamId, short: t.short || b.short || teamId };
}
/** Season a rename decided today applies to: this one in pre-season, the next one otherwise. */
export const namingSeason = (state) => (state.phase === 'preseason' ? state.season : state.season + 1);

/** Deals that carry naming rights for a season: title partners first (largest first), then a works manufacturer. */
export function namingDeals(state, teamId, season) {
  const list = deals(state, teamId).filter(d => d.naming && !d.owner && isActive(d, season) && !(d.leaving && d.end < season));
  const titles = list.filter(d => d.source !== 'engine').sort((a, b) => (a.coTitle ? 1 : 0) - (b.coTitle ? 1 : 0) || b.value - a.value);
  const works = list.filter(d => d.source === 'engine');
  return { titles, works, all: [...titles, ...works] };
}
const namingKey = (nd) => nd.all.map(d => d.brand).join('+');
/**
 * What a title partner is called in a team's name. A partner that brings a look brings the name of it: Gucci enters as
 * Gucci Racing at Alpine ("Gucci Racing Alpine Formula One Team"). Everywhere else it is the brand's own name.
 */
export const titleName = (teamId, brand) => { const lk = TEAM_LOOKS[teamId] && TEAM_LOOKS[teamId][brand]; return (lk && lk.label) || brandName(brand); };

/** The naming pattern of a team founded in the career (update 12): the name its founder gave it, with a title partner in front. */
function foundedForm(teamId) {
  const d = teamById[teamId] || {}, plain = d.name || teamId, core = d.short || plain;
  return { core, title: '{t} ' + plain, plain };
}
/** The name a team would carry by its real naming pattern for a set of naming partners. */
export function patternName(teamId, titleNames = [], worksName = null) {
  const f = NAME_FORMS[teamId] || foundedForm(teamId);
  let name = titleNames.length ? f.title.replace('{t}', titleNames.join(' ')) : f.plain;
  // a founded team whose own name already carries the partner keeps it as it is
  if (!NAME_FORMS[teamId] && titleNames.length && titleNames.every(n => squash(f.plain).includes(squash(n)))) name = f.plain;
  if (worksName && !lc(name).includes(lc(worksName))) name = titleNames.length ? name.replace(f.core, `${f.core} ${worksName}`) : `${worksName} ${name}`;
  return name;
}
export function nameSuggestions(state, teamId = state.teamId, season = namingSeason(state)) {
  const nd = namingDeals(state, teamId, season), f = NAME_FORMS[teamId] || { core: (teamById[teamId] && teamById[teamId].short) || teamName(state, teamId).short };
  const t = nd.titles.map(d => titleName(teamId, d.brand)), w = nd.works[0] ? brandName(nd.works[0].brand) : null;
  const out = new Set();
  out.add(patternName(teamId, t, w));
  const racing = (x) => (/racing$/i.test(x) ? x : `${x} Racing`);
  if (t.length) { out.add(`${t[0]} ${f.core} F1 Team`); out.add(`${f.core} ${racing(t[0])}`); out.add(`Team ${t[0]} ${f.core}`); }
  if (w) { out.add(`${w} ${f.core} F1 Team`); out.add(`${f.core} ${racing(w)}`); if (t.length) out.add(`${t[0]} ${w} ${f.core}`); }
  out.delete(teamName(state, teamId).name);
  // only names the partners would accept: each must carry every brand that pays for the name
  const must = mustCarry(state, teamId, season);
  return [...out].filter(n => must.every(m => squash(n).includes(squash(m)))).slice(0, 5);
}
/** Brands a new team name has to carry: the title partner that bought the name, and a works manufacturer. */
function mustCarry(state, teamId, season) {
  const nd = namingDeals(state, teamId, season);
  return [nd.titles[0], nd.works[0]].filter(Boolean).map(d => brandName(d.brand));
}

/** Annual title fee from which naming rights are sold at this team (market.namingFloor). Scales with the team's stature. */
export const renameThreshold = (state, teamId = state.teamId, season = namingSeason(state)) => namingFloor(state, teamId, season);

/** Can the player rename the team? -> { ok, deal, reason, threshold, season, when: 'now' | 'nextSeason', must: [brand names], suggestions } */
export function canRename(state) {
  const teamId = state.teamId, season = namingSeason(state), threshold = renameThreshold(state, teamId, season);
  const nd = namingDeals(state, teamId, season);
  const when = layoutOpen(state) ? 'now' : 'nextSeason';
  const title = nd.titles[0] || null, works = nd.works[0] || null;
  const base = { threshold, season, when, suggestions: [], must: [] };
  // a partner that bought naming rights has them: the price of the name is settled when the deal is made (market.namingFloor)
  if (title || works) return { ...base, ok: true, deal: title || works, reason: null, must: mustCarry(state, teamId, season), suggestions: nameSuggestions(state, teamId, season) };
  const plain = titleDealIn(state, teamId, season);
  // a title partner that already pays the price of the name (the title partner a founded team starts with): the name is settled with its next agreement
  if (plain && feeIn(plain, Math.max(season, plain.start)) >= threshold) return { ...base, ok: false, deal: plain, reason: `${brandName(plain.brand)} is title partner without naming rights. The name can be part of its next agreement, from ${plain.end + 1}.` };
  if (plain) return { ...base, ok: false, deal: plain, reason: `${brandName(plain.brand)} is title partner without naming rights. The name costs a title partner ${fmtMoney(threshold)} a year or more at this team.` };
  return { ...base, ok: false, deal: null, reason: `A title partner that pays ${fmtMoney(threshold)} a year or more can buy naming rights at this team. So can a works manufacturer.` };
}

function checkName(state, teamId, name, short, must) {
  if (name.length < 4 || name.length > 48) return 'The name needs 4 to 48 characters.';
  if (!/^[\p{L}\p{N} .&'’\-]+$/u.test(name)) return 'Use letters, numbers, spaces and . & \' - only.';
  if (short.length < 2 || short.length > 16) return 'The short name needs 2 to 16 characters.';
  if (!/^[\p{L}\p{N} .&'’\-]+$/u.test(short)) return 'Use letters, numbers and spaces in the short name.';
  for (const id of Object.keys(state.teams)) if (id !== teamId && (squash(state.teams[id].name) === squash(name) || squash(state.teams[id].short) === squash(short))) return `${state.teams[id].short} already races under that name.`;
  const missing = must.filter(m => !squash(name).includes(squash(m)));
  if (missing.length) return `The name must carry ${missing.join(' and ')}: the naming rights are what the partner pays for.`;
  return null;
}
function applyName(state, teamId, name, short) {
  const t = state.teams[teamId], old = t.name;
  if (!t.origName) t.origName = old;
  t.name = name; t.short = short;
  com(state).naming = com(state).naming || {};
  com(state).naming[teamId] = namingKey(namingDeals(state, teamId, namingSeason(state)));
  bump(state, teamId);
  if (old !== name) log(state, `${old} becomes ${name}`, `The team will be entered as ${name} (${short}).`);
}
/** Rename the player's team. At once in pre-season and the off-season, otherwise from the start of next season. */
export function renameTeam(state, { name, short } = {}) {
  const can = canRename(state), teamId = state.teamId;
  if (!can.ok) return { ok: false, reason: can.reason };
  name = String(name || '').replace(/\s+/g, ' ').trim();
  short = String(short || state.teams[teamId].short || '').replace(/\s+/g, ' ').trim();
  const bad = checkName(state, teamId, name, short, can.must);
  if (bad) return { ok: false, reason: bad };
  const c = com(state);
  if (can.when === 'now') { c.pendingName = null; applyName(state, teamId, name, short); return { ok: true, effective: 'now', season: can.season }; }
  c.pendingName = { name, short, season: can.season };
  return { ok: true, effective: 'nextSeason', season: can.season };
}
/** Why a name would be refused, or null. The same check renameTeam makes, without changing anything. */
export function checkTeamName(state, { name, short } = {}) {
  const can = canRename(state), teamId = state.teamId;
  if (!can.ok) return can.reason;
  name = String(name || '').replace(/\s+/g, ' ').trim();
  short = String(short || state.teams[teamId].short || '').replace(/\s+/g, ' ').trim();
  return checkName(state, teamId, name, short, can.must);
}
export function cancelPendingName(state) { com(state).pendingName = null; return { ok: true }; }

// Preserve the player's own short name, but do not leave a departed sponsor on the timing tower.
function carriesBrand(name, brand) {
  const label = squash(brandName(brand));
  return !!label && (squash(name) === label || (label.length >= 4 ? squash(name).includes(label) : lc(name).split(/\W+/).includes(label)));
}

/** End a naming deal. The current race entry stays fixed in season, but a cancelled deal cannot rename next year's team. */
export function releaseNaming(state, deal) {
  const c = com(state), me = state.teamId, p = c.pendingName;
  if (p && isActive(deal, p.season)) {
    const remaining = namingDeals(state, me, p.season).all;
    if (!remaining.length || (!remaining.some(d => d.brand === deal.brand) && carriesBrand(p.name, deal.brand))) c.pendingName = null;
  }
  const year = layoutSeason(state);
  if (layoutOpen(state) && isActive(deal, year)) syncNames(state, me, year);
  else syncLooks(state);
}

/**
 * Brings every team's name in line with its naming partners for the season that has just started.
 * Rivals follow their real pattern. The player's own choice stands while its partner is still there.
 */
export function syncNames(state, onlyTeam = null, season = state.season) {
  const c = com(state); c.naming = c.naming || {};
  for (const teamId of onlyTeam ? [onlyTeam] : Object.keys(state.teams)) {
    const t = state.teams[teamId], nd = namingDeals(state, teamId, season), key = namingKey(nd);
    const player = teamId === state.teamId;
    if (player && c.pendingName && c.pendingName.season <= state.season) {
      const p = c.pendingName; c.pendingName = null;
      if (nd.all.length && !checkName(state, teamId, p.name, p.short, nd.all.map(d => brandName(d.brand)))) { applyName(state, teamId, p.name, p.short); continue; }
    }
    if (c.naming[teamId] === undefined) { c.naming[teamId] = key; continue; }
    if (c.naming[teamId] === key) continue;
    const before = (c.naming[teamId] || '').split('+').filter(Boolean), now = nd.all.map(d => d.brand);
    const lost = before.filter(b => !now.includes(b));
    if (player && !lost.length && before.length) { c.naming[teamId] = key; continue; }   // the player's name still carries a current partner
    const name = patternName(teamId, nd.titles.map(d => titleName(teamId, d.brand)), nd.works[0] ? brandName(nd.works[0].brand) : null);
    const old = t.name;
    const keepShort = player && !lost.some(b => carriesBrand(t.short, b));
    applyName(state, teamId, name, keepShort ? t.short : teamById[teamId]?.short || t.short);
    if (player && old !== name) {
      inbox(state, { from: 'Commercial director', cat: 'commercial', title: `The team is now ${name}`,
        body: lost.length ? `${lost.map(brandName).join(' and ')} no longer holds naming rights, so the entry has been changed to ${name}.${nd.all.length ? ' You can choose a different name on the Livery screen.' : ''}` : `The entry has been changed to ${name}. You can choose a different name on the Livery screen.`,
        link: { screen: 'livery', params: { tab: 'name' } } });
    }
  }
  syncLooks(state);
}

// ---------------------------------------------------------------------------------------------------------------------
// Looks (update 10). Alpine is Gucci Racing in every season in which Gucci is its title partner with naming rights.
// ---------------------------------------------------------------------------------------------------------------------
/** The season a team's identity is read for: the one that is running, for every team. It turns with the name on 1 January. */
const lookSeason = (state) => state.season;
/** The look a team should carry now: the entry of TEAM_LOOKS that its title partner with naming rights brings, or null. */
export function lookFor(state, teamId) {
  const m = TEAM_LOOKS[teamId]; if (!m || !state.teams || !state.teams[teamId]) return null;
  const d = namingDeals(state, teamId, lookSeason(state, teamId)).titles[0];
  return (d && m[d.brand]) || null;
}
/**
 * Puts each team's look in line with its title partner: state.teams[id].look, logo, color and color2 while the look applies, the
 * real ones again when the partner has gone. A rival's car is painted in the look. The player's own repaint or design stands.
 * Changes nothing when nothing has changed, so a career without such a partner is never touched.
 */
export function syncLooks(state) {
  let changed = false;
  for (const teamId of Object.keys(TEAM_LOOKS)) {
    const t = state.teams && state.teams[teamId]; if (!t) continue;
    const look = lookFor(state, teamId), base = teamById[teamId] || {};
    if (look) {
      if (t.look === look.id && t.logo === look.logo && t.color === look.color && t.color2 === look.color2) continue;
      t.look = look.id; t.logo = look.logo; t.color = look.color; t.color2 = look.color2;
      if (teamId !== state.teamId) { const lv = liveryOf(state, teamId); lv.colors = null; lv.design = null; }
    } else if (t.look) {
      delete t.look; delete t.logo;
      if (base.color) t.color = base.color; if (base.color2) t.color2 = base.color2;
      const lv = liveryOf(state, teamId); if (lv.design === 'real') lv.design = null;       // 'real' was only stored to turn the look down
    } else continue;
    bump(state, teamId); changed = true;
  }
  return changed;
}
/**
 * Once, for a career saved before looks existed: a team that already races under the plain form of the name its partner brings
 * ("Gucci Alpine Formula One Team") takes the real one ("Gucci Racing Alpine Formula One Team"). A rival's name was always set
 * by the game. The player's own team is renamed only when the game chose that name (its note is in the inbox), never a name
 * the player typed.
 */
export function lookNames(state) {
  for (const teamId of Object.keys(TEAM_LOOKS)) {
    const t = state.teams && state.teams[teamId]; if (!t || !lookFor(state, teamId)) continue;
    const nd = namingDeals(state, teamId, lookSeason(state, teamId)), w = nd.works[0] ? brandName(nd.works[0].brand) : null;
    const plain = patternName(teamId, nd.titles.map(d => brandName(d.brand)), w), real = patternName(teamId, nd.titles.map(d => titleName(teamId, d.brand)), w);
    if (plain === real || t.name !== plain) continue;
    if (teamId === state.teamId && !(state.inbox || []).some(m => m.title === `The team is now ${plain}`)) continue;
    t.name = real; bump(state, teamId);
  }
}
/**
 * Update 11, once per save: notes written before a team took the real form of the name its partner brings still carry the plain
 * one ("Gucci Alpine Formula One Team"). They are brought in line with the name the team races under.
 */
export function lookNotes(state) {
  for (const teamId of Object.keys(TEAM_LOOKS)) {
    const t = state.teams && state.teams[teamId]; if (!t || !lookFor(state, teamId)) continue;
    const nd = namingDeals(state, teamId, lookSeason(state, teamId)), w = nd.works[0] ? brandName(nd.works[0].brand) : null;
    const plain = patternName(teamId, nd.titles.map(d => brandName(d.brand)), w), real = patternName(teamId, nd.titles.map(d => titleName(teamId, d.brand)), w);
    if (plain === real || t.name !== real) continue;
    for (const m of state.inbox || []) for (const k of ['title', 'body']) if (typeof m[k] === 'string' && m[k].includes(plain)) m[k] = m[k].split(plain).join(real);
  }
}

/**
 * A works manufacturer wants its name on a team (called by the car department when an engine partnership is agreed).
 * value is the annual fee for naming and branding, paid as sponsor income. -> { ok, dealId, reason }
 */
/**
 * Settles a works agreement into the team's partner list: one brand, one contract, and a badge on the car.
 * An ordinary partner deal with the same brand is folded in (fee and guaranteed positions), and when the agreement has no position
 * of its own it takes one: the rear of the engine cover first, a prime position if the title is open. A position counts as free when
 * it is empty, already the brand's, or (for a car still to be laid out) held by a partner without a guarantee for that year.
 * -> annual fee folded in
 */
export function settleWorks(state, teamId, deal) {
  const t = state.teams[teamId], lv = liveryOf(state, teamId), brand = deal.brand, start = deal.start;
  let folded = 0; const keep = [];
  for (const d of deals(state, teamId).filter(x => x !== deal && x.brand === brand && !x.owner && x.source !== deal.source && x.end >= start)) {
    folded += feeIn(d, Math.max(start, d.start)); for (const id of d.slots || []) if (!keep.includes(id)) keep.push(id);
    if (d.start >= start) t.sponsors.splice(t.sponsors.indexOf(d), 1); else d.end = start - 1;
  }
  deal.value += Math.round(folded);
  const laterCar = start > state.season || layoutOpen(state), mine = teamId === state.teamId;
  const takeable = (id) => {
    const cur = lv.slots[id];
    // promised to another partner for a year of the agreement, whoever sits there today
    if (deals(state, teamId).some(d => d.brand !== brand && !d.owner && d.start <= deal.end && d.end >= start && (d.slots || []).includes(id))) return false;
    if (!cur || cur === brand) return true;
    // on the player's car nothing that has been placed moves: the badge takes an empty position or waits for one
    if (mine || !laterCar || ownsSlot(state, teamId, cur)) return false;
    return true;
  };
  let slots = [...new Set([...(deal.slots || []), ...keep])].filter(id => slotById[id] && takeable(id));
  if (!slots.length) {
    const order = (deal.tier === 'title' ? ['engineCover', 'sidepod', 'rearWing'] : []).concat(['engineCoverRear', 'airbox', 'chassis', 'nose', 'halo', 'cockpit', 'noseSide', 'rwEndplate']);
    const free = order.filter(id => slotById[id] && SLOT_IDS.includes(id) && takeable(id));
    const held = free.filter(id => lv.slots[id] === brand), empty = free.filter(id => !lv.slots[id]), taken = free.filter(id => lv.slots[id] && lv.slots[id] !== brand);
    slots = [...held, ...empty, ...taken].slice(0, deal.tier === 'title' ? 2 : 1);
    // the player's car with all of those in use: any other empty position on the car that the level may hold, the most visible first
    if (!slots.length && mine) {
      slots = SLOT_IDS.filter(id => slotVis(id) === 'car' && slotById[id].cls !== 'prime' && TIER_CLASSES[deal.tier].includes(slotById[id].cls) && takeable(id))
        .sort((x, y) => slotById[y].exposure - slotById[x].exposure).slice(0, 1);
    }
  }
  deal.slots = slots.slice(0, 4);
  acceptExposure(deal);
  // the logo goes on at once when the car being laid out is the one the agreement starts with; otherwise at the season turn
  if (start <= layoutSeason(state)) {
    const bumped = [...new Set(deal.slots.map(id => lv.slots[id]).filter(x => x && x !== brand))];
    takeSlots(state, teamId, deal);
    const left = bumped.filter(x => !slotsOf(state, teamId, x).length);
    if (left.length) autoPlace(state, teamId, { onlyBrands: left });
  }
  return Math.round(folded);
}
/**
 * A real engine partner that came with the team stops being part of the team's own branding when its engine deal ends. From then
 * on it is a partner like any other, owed the positions its logo is on and no more than that.
 */
export function settleReal(state, teamId, d) {
  const held = slotsOf(state, teamId, d.brand);
  d.slots = (d.slots || []).filter(id => held.includes(id));
  d.floor = held.reduce((a, id) => a + slotById[id].exposure, 0);
}
/** Saves made before works agreements were settled: fold doubled brands and give a works partner without a logo its badge. */
export function settleAllWorks(state) {
  for (const teamId of Object.keys(state.teams)) for (const d of deals(state, teamId).slice()) {
    if (d.source !== 'engine' || d.owner || d.end < state.season) continue;
    const twin = deals(state, teamId).some(x => x !== d && x.brand === d.brand && !x.owner && x.source !== d.source && x.end >= d.start);
    if (twin || (!(d.slots || []).length && !slotsOf(state, teamId, d.brand).length)) settleWorks(state, teamId, d);
  }
}

export function offerNaming(state, { teamId = state.teamId, brand, source = 'engine', value = 0, years = 3, start = null } = {}) {
  const b = brandById[brand], t = state.teams[teamId];
  if (!b || !t) return { ok: false, reason: 'Unknown brand or team.' };
  start = Math.max(state.phase === 'offseason' ? state.season + 1 : state.season, Math.round(start || namingSeason(state)));
  const old = deals(state, teamId).find(d => d.source === source && d.brand === brand && d.end >= start);
  if (old) return { ok: true, dealId: old.id, reason: null };
  // a team that is a car maker itself keeps its own name: the engine partner gets its badge on the car and nothing more
  const carMaker = !!TEAM_MARQUE[teamId] && groupOf(TEAM_MARQUE[teamId]) !== groupOf(brand);
  const tier = carMaker || titleDealIn(state, teamId, start) ? 'principal' : 'title';
  const deal = {
    id: uid(state, 'd'), brand, tier, value: Math.max(0, Math.round(value)), start, end: start + Math.max(1, Math.round(years)) - 1,
    slots: [], naming: !carMaker, bonus: { win: 0, podium: 0, points: 0, constructors: {} },
    exclusive: b.sector || null, signed: teamId === state.teamId ? 'player' : 'ai', satisfaction: 70, est: false, source,
    vis: 'car',           // a works badge is always on the car
  };
  t.sponsors.push(deal);
  const folded = settleWorks(state, teamId, deal);
  if (teamId === state.teamId) {
    nudgeRelationship(state, brand, 15);
    const where = deal.slots.length ? `the ${b.name} badge goes on the ${deal.slots.map(id => lc(slotById[id].label)).join(' and the ')}`
      : `the ${b.name} badge waits for a free position on the car, to be placed on the Livery screen`;
    const one = folded ? ` The existing partner deal with ${b.name} is folded into this agreement, ${fmtMoney(folded)} a year included.` : '';
    const sug = nameSuggestions(state, teamId, start);
    if (carMaker) inbox(state, { from: b.name, cat: 'commercial', title: `${b.name} joins as engine partner`,
      body: `The engine agreement with ${b.name} includes branding rights${deal.value ? ` worth ${fmtMoney(deal.value)} a year` : ''} from ${start} to ${deal.end}. ${t.short} keeps its own name, and ${where}.${one}`,
      link: { screen: 'livery', params: null } });
    else inbox(state, { from: b.name, cat: 'commercial', decision: true, title: `${b.name} wants its name on the team`,
      body: `The works agreement with ${b.name} includes naming and branding rights${deal.value ? ` worth ${fmtMoney(deal.value)} a year` : ''} from ${start} to ${deal.end}. `
        + `The team name can now be changed on the Livery screen${sug.length ? `, for example ${sug[0]}` : ''}, and ${where}.${one}`,
      link: { screen: 'livery', params: { tab: 'name' } } });
  } else log(state, carMaker ? `${b.name} becomes engine partner of ${t.short} from ${start}` : `${b.name} takes naming rights at ${t.short} from ${start}`);
  return { ok: true, dealId: deal.id, reason: null, naming: !carMaker };
}
/** The works deal behind a naming agreement has ended: the naming deal stops with the current season. */
export function endNaming(state, { teamId = state.teamId, brand, source = 'engine' } = {}) {
  for (const d of deals(state, teamId)) if (d.source === source && d.brand === brand && d.end >= state.season) { d.end = Math.max(d.start, state.season); d.leaving = true; }
  // a real engine partner that came with the team (Ford at Red Bull, Honda at Aston Martin) leaves the same way
  if (source === 'engine' && !(OWNER_BRANDS[teamId] || []).includes(brand)) {
    for (const d of deals(state, teamId)) if (d.owner && d.brand === brand) { delete d.owner; d.source = 'engine'; d.end = Math.max(d.start, state.season); d.leaving = true; settleReal(state, teamId, d); }
  }
}
export { ownsSlot };
