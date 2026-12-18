// Commercial department, data access (fm_commercial_dept). Pure, Node safe.
// Gathers the data files this department reads and indexes them once. Files that land later in the build are optional:
// a missing module gives an empty catalogue instead of a crash, a broken one is reported on the console.
import { retryImport } from '../../retry-import.js';
import { TEAMS, teamById, driverById } from '../../data/season.js';
import * as LS from '../../livery-slots.js';
const { SLOTS, SLOT_IDS, slotById, defaultSlots, DESIGNS, designsFor, PAINTED_DETAIL } = LS;

async function optional(path) {
  try { return await retryImport(path, import.meta.url); } catch (e) {
    const msg = String((e && e.message) || e);
    if (!/Cannot find module|Failed to fetch|not found|404|Importing a module script failed|error loading dynamically imported module/i.test(msg)) {
      console.warn(`[commercial] could not load ${path}: ${msg}`);
    }
    return {};
  }
}
const SP = await optional('../../data/sponsors.js');
const BA = await optional('../../data/brand-assets.js');
const PD = await optional('../../data/paddock.js');
const WD = await optional('../../data/world.js');

export { TEAMS, teamById, driverById, SLOTS, SLOT_IDS, slotById, defaultSlots, DESIGNS, designsFor, PAINTED_DETAIL };
// Update 10: a look is a named identity a real team takes while one partner holds its name (Gucci Racing at Alpine from 2027).
// The livery data owns what a look is and how it is painted; this department decides when it applies (naming.js syncLooks).
export const TEAM_LOOKS = LS.TEAM_LOOKS || {};
export const lookOf = LS.lookOf || (() => null);
export const paintOf = LS.paintOf || ((tv) => (tv && tv.livery && tv.livery.design) || 'real');
/** Position ids that saves from the released build know. Everything else arrived with update 2. */
export const SLOT_IDS_V1 = LS.SLOT_IDS_V1 || ['sidepod', 'engineCover', 'rearWing', 'nose', 'frontWing', 'airbox', 'halo', 'chassis', 'sidepodLower', 'rwEndplate', 'fwEndplate',
  'cockpit', 'engineCoverRear', 'noseSide', 'rwEndplateLower', 'floor', 'mirror', 'suitChest', 'suitArm', 'helmetVisor', 'helmetSide', 'garage', 'cap', 'teamShirt'];
/** Position ids added in update 5. A save made before it gets every one of them empty. */
export const SLOT_IDS_U5 = LS.SLOT_IDS_U5 || [];
/** Position ids added in update 11 (more of the car, the garage, the pit wall, the two rows of the partner board). Empty in every real layout and in every older save. */
export const SLOT_IDS_U11 = LS.SLOT_IDS_U11 || [];
/** Position ids added in update 16 (the onboard positions: the front of the halo, the cockpit in front of the driver, the steering wheel). Empty in every real layout and in every older save. */
export const SLOT_IDS_U16 = LS.SLOT_IDS_U16 || [];
export const SLOT_IDS_U17 = LS.SLOT_IDS_U17 || [];
/**
 * Positions with thin exposure that a title or principal partner never gets from the game itself: not in its opening package,
 * not in a counter, not from auto place, not as a replacement for a lost position (the update 16 positions on the halo hoop, ahead
 * of the cockpit and on the steering wheel). Official partners and suppliers ask for them and are placed on them like any other
 * position, and the player can sell and place them by hand at every level.
 */
export const SLOT_HOLD = new Set(SLOT_IDS_U16);
export const slotHeld = (id, tier) => SLOT_HOLD.has(id) && (tier === 'title' || tier === 'principal');
/** Where each position is best seen (owned by the livery data). The kit positions say 'garage', 'pitwall', 'paddock' or 'board' since update 11. */
export const SLOT_VIEW = LS.SLOT_VIEW || {};
// A driver's personal partner in a position (Lewis Hamilton carries Perplexity on the crown of his helmet). Owned by the livery data:
// it is not in the save, not a team position and not a team deal, so nothing in this department can change it.
export const personalMark = LS.personalMark || (() => null);
export const PERSONAL_MARKS = LS.PERSONAL_MARKS || {};
export const lockReason = (driverId, slotId) => ((LS.LOCK_REASON || {})[driverId] || {})[slotId] || null;
// Brands that partner with any number of teams at once: a deal elsewhere never blocks a new one, at any level.
export const MULTI_TEAM = new Set(['perplexity']);
export const isMultiTeam = (brandId) => MULTI_TEAM.has(brandId);

export const BRANDS = SP.BRANDS || [];
export const TEAM_DEALS = SP.TEAM_DEALS || {};
export const FUTURE_DEALS = SP.FUTURE_DEALS || {};
export const SECTORS = SP.SECTORS || [];
export const brandById = Object.fromEntries(BRANDS.map(b => [b.id, b]));
export const sectorById = Object.fromEntries(SECTORS.map(s => [s.id, s]));
export const BRAND_LOGO = BA.BRAND_LOGO || null;
export const ENGINES = PD.ENGINES || [];
export const TEAM_PROFILE = PD.TEAM_PROFILE || {};
export const BACKGROUNDS = WD.BACKGROUNDS || [];
export const SERIES_PARTNERS = SP.SERIES_PARTNERS || [];
export const isSeries = (brandId) => SERIES_PARTNERS.includes(brandId) || (brandById[brandId] && brandById[brandId].inF1 === 'series');
export const groupOf = (brandId) => (brandById[brandId] && brandById[brandId].group) || brandId;

/** True when the brand ships with a clean logo. While the logo catalogue is missing every brand counts. */
export const hasLogo = (brandId) => (BA.hasBrandLogo ? !!BA.hasBrandLogo(brandId) : !BRAND_LOGO || !!BRAND_LOGO[brandId]);

/** Display name of a brand id, also for ids that only exist on a real car and not in the brand pool. */
export function brandName(brandId) {
  const b = brandById[brandId];
  if (b) return b.name;
  const t = teamById[brandId];
  return t ? t.short : String(brandId || '');
}

/**
 * The real designation of a partner at a team ("Official cloud partner"), with the press note behind its value when there is one.
 * Read from the data file each time, never stored in the save. -> { role, reported, related } | null
 */
export function dealInfo(teamId, brandId) {
  const src = (TEAM_DEALS[teamId] || []).find(d => d.brand === brandId) || (FUTURE_DEALS[teamId] || []).find(d => d.brand === brandId);
  return src ? { role: src.role || null, reported: src.reported || null, related: !!src.related, est: !!src.est } : null;
}

export const TIERS = ['title', 'principal', 'partner', 'supplier'];
export const TIER_LABEL = { title: 'Title partner', principal: 'Principal partner', partner: 'Official partner', supplier: 'Official supplier' };
export const tierRank = (tier) => { const i = TIERS.indexOf(tier); return i < 0 ? TIERS.length : i; };

// ---- team constants that are not in the data files -----------------------------------------------------------
// Brands that belong to the team's owner or parent. Their logos stay on the car, their deals do not expire and cannot be ended.
export const OWNER_BRANDS = {
  mclaren: ['mclaren'], ferrari: ['ferrari'], redbull: ['redbull'], racingbulls: ['redbull'], mercedes: ['mercedesbenz', 'amg', 'mercedes', 'ineos'],
  astonmartin: ['astonmartin'], williams: ['williams'], audi: ['audi'], alpine: ['alpine', 'renault'], haas: ['haasautomation'], cadillac: ['cadillac', 'gm', 'twgai'],
};
// Car makers behind a team. Another car maker cannot be a title or principal partner there, and never a works engine badge.
export const TEAM_MARQUE = {
  mclaren: 'mclaren', ferrari: 'ferrari', mercedes: 'mercedesbenz', astonmartin: 'astonmartin', audi: 'audi', alpine: 'renault', cadillac: 'cadillac',
  redbull: null, racingbulls: null, williams: null, haas: null,
};
// How each team builds its official name around a title partner ({t}) and what it is called without one.
export const NAME_FORMS = {
  mclaren: { core: 'McLaren', title: 'McLaren {t} F1 Team', plain: 'McLaren F1 Team' },
  ferrari: { core: 'Ferrari', title: 'Scuderia Ferrari {t}', plain: 'Scuderia Ferrari' },
  redbull: { core: 'Red Bull Racing', title: '{t} Red Bull Racing', plain: 'Red Bull Racing' },
  mercedes: { core: 'Mercedes', title: 'Mercedes-AMG {t} Formula One Team', plain: 'Mercedes-AMG Formula One Team' },
  astonmartin: { core: 'Aston Martin', title: 'Aston Martin {t} Formula One Team', plain: 'Aston Martin Formula One Team' },
  williams: { core: 'Williams', title: '{t} Williams F1 Team', plain: 'Williams F1 Team' },
  audi: { core: 'Audi', title: 'Audi {t} F1 Team', plain: 'Audi F1 Team' },
  alpine: { core: 'Alpine', title: '{t} Alpine Formula One Team', plain: 'Alpine Formula One Team' },
  haas: { core: 'Haas', title: '{t} Haas F1 Team', plain: 'Haas F1 Team' },
  racingbulls: { core: 'Racing Bulls', title: '{t} Racing Bulls Formula One Team', plain: 'Racing Bulls Formula One Team' },
  cadillac: { core: 'Cadillac', title: '{t} Cadillac Formula 1 Team', plain: 'Cadillac Formula 1 Team' },
};
// What a brand can expect to be associated with at each team, matched against BRANDS[].fit tags.
export const TEAM_TAGS = {
  mclaren: ['tech', 'ai', 'heritage', 'youth', 'uk', 'europe', 'performance', 'premium', 'b2b'],
  ferrari: ['luxury', 'heritage', 'italy', 'europe', 'fashion', 'premium', 'performance', 'wealth'],
  redbull: ['youth', 'lifestyle', 'energy', 'performance', 'mass', 'gaming', 'media', 'europe'],
  mercedes: ['luxury', 'premium', 'tech', 'germany', 'europe', 'heritage', 'b2b', 'engineering', 'wealth'],
  astonmartin: ['luxury', 'premium', 'uk', 'europe', 'fashion', 'mideast', 'wealth'],
  williams: ['heritage', 'uk', 'europe', 'tech', 'b2b', 'engineering', 'data'],
  audi: ['premium', 'germany', 'europe', 'tech', 'engineering', 'sustainability', 'ev'],
  alpine: ['france', 'europe', 'lifestyle', 'sustainability', 'mass', 'consumer'],
  haas: ['us', 'industrial', 'engineering', 'japan', 'mass'],
  racingbulls: ['youth', 'lifestyle', 'fashion', 'italy', 'europe', 'gaming', 'media', 'consumer', 'creative'],
  cadillac: ['us', 'luxury', 'premium', 'tech', 'mass', 'consumer', 'media'],
};
// Fit tag a driver's nationality brings to the team (BRANDS[].fit uses these words).
export const CC_TAG = { gb: 'uk', nl: 'netherlands', es: 'spain', it: 'italy', fr: 'france', de: 'germany', au: 'australia', ca: 'canada', jp: 'japan', th: 'thailand',
  br: 'brazil', ar: 'argentina', mx: 'mexico', us: 'us', cn: 'china', kr: 'korea', in: 'india', my: 'malaysia' };
const LATAM = ['br', 'ar', 'mx', 'co'], ASIA = ['jp', 'cn', 'kr', 'th', 'in', 'my', 'sg'];
/** Fit tags of a team with a given driver line-up (country codes). */
export function teamTags(teamId, driverCcs = []) {
  const out = new Set(TEAM_TAGS[teamId] || []);
  for (const cc of driverCcs) { if (CC_TAG[cc]) out.add(CC_TAG[cc]); if (LATAM.includes(cc)) out.add('latam'); if (ASIA.includes(cc)) out.add('asia'); }
  return out;
}
const BASE_CC = { 'United Kingdom': 'gb', Italy: 'it', Switzerland: 'ch', 'United States': 'us', Germany: 'de', France: 'fr' };
/** Lowercase ISO country codes a brand would call "home" at this team: the factory base and the owner's country. */
export function teamCountries(teamId) {
  const t = teamById[teamId]; const out = new Set();
  if (t && t.base) { const c = BASE_CC[t.base.split(',').pop().trim()]; if (c) out.add(c); }
  const extra = { ferrari: ['it'], mercedes: ['de'], audi: ['de'], alpine: ['fr'], haas: ['us'], cadillac: ['us'], redbull: ['at'], racingbulls: ['at', 'it'], astonmartin: ['gb'], mclaren: ['gb'], williams: ['gb'] };
  for (const c of extra[teamId] || []) out.add(c);
  return [...out];
}
export const lc = (s) => String(s || '').toLowerCase();
