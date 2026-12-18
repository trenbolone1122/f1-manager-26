// F1 Manager 26 UI kit (fm_shell_builder). Every screen in the game is built with this file and css/app.css.
// Usage notes with one example per component: dev/KIT.md. Harness: dev/screen.html?screen=<id>&team=<teamId>&nogl=1
//
//   import { h, ui, registerScreen } from '../kit.js';
//   registerScreen({ id: 'drivers', title: 'Drivers', group: 'people', order: 1, render(root, ctx) { root.append(ui.page({ title: 'Drivers' }, ...)); } });

import { retryImport } from '../retry-import.js';
import { TEAMS, DRIVERS, teamById, driverById, CUSTOM_TEAM_ID, isRealTeam, registerTeam, unregisterTeam } from '../data/season.js';
import * as ASSETS from '../data/assets.js';
import * as LIVERY_SLOTS from '../livery-slots.js';
import { ICONS } from './kit-icons.js';

// Optional data modules. They land during the build; the kit works without them.
const optional = async (path) => { try { return await retryImport(path, import.meta.url); } catch (e) { return null; } };
const BRAND_ASSETS = await optional('../data/brand-assets.js');
const SPONSOR_DATA = await optional('../data/sponsors.js');
const brandMeta = {};
if (SPONSOR_DATA && Array.isArray(SPONSOR_DATA.BRANDS)) for (const b of SPONSOR_DATA.BRANDS) brandMeta[b.id] = b;

// ---------------------------------------------------------------------------------------------------------------------
// DOM builder
// ---------------------------------------------------------------------------------------------------------------------
const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'g', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'ellipse', 'use', 'title']);

function append(el, child) {
  if (child == null || child === false || child === true) return;
  if (Array.isArray(child)) { for (const c of child) append(el, c); return; }
  if (child instanceof Node) { el.appendChild(child); return; }
  el.appendChild(document.createTextNode(String(child)));
}

/**
 * h('div.card.big', { class, style, dataset, onClick, attrs, title, ... }, ...children) -> Element
 * The tag may carry classes and an id ('button.btn#go'). props is optional. Children: nodes, strings, numbers, arrays, null.
 * style accepts a string or an object (custom properties allowed: { '--tc': '#f00' }). SVG tags are created in the SVG namespace.
 */
export function h(tag, props, ...children) {
  let name = tag, id = null; const classes = [];
  if (/[.#]/.test(tag)) {
    const parts = tag.split(/(?=[.#])/); name = parts[0] || 'div';
    for (const p of parts.slice(1)) { if (p[0] === '.') classes.push(p.slice(1)); else id = p.slice(1); }
  }
  const svg = SVG_TAGS.has(name) && name !== 'title';
  const el = svg ? document.createElementNS(SVG_NS, name) : document.createElement(name || 'div');
  if (id) el.id = id;
  const isProps = props != null && typeof props === 'object' && !(props instanceof Node) && !Array.isArray(props);
  if (isProps) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class' || k === 'className') { for (const c of [].concat(v)) if (c) classes.push(...String(c).split(/\s+/).filter(Boolean)); }
      else if (k === 'style') { if (typeof v === 'string') el.setAttribute('style', v); else for (const [sk, sv] of Object.entries(v)) { if (sv == null) continue; if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'attrs') { for (const [ak, av] of Object.entries(v)) if (av != null && av !== false) el.setAttribute(ak, av === true ? '' : av); }
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (svg || k.includes('-') || k === 'role' || k === 'for' || k === 'list') el.setAttribute(k === 'for' ? 'for' : k, v === true ? '' : v);
      else if (k in el) { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
  } else append(el, props);
  if (classes.length) el.setAttribute('class', classes.join(' '));
  for (const c of children) append(el, c);
  return el;
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const mount = (el, ...children) => { clear(el); for (const c of children) append(el, c); return el; };

// ---------------------------------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------------------------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const trim0 = (s) => s.replace(/\.0+$/, '');
/** $12.4M, $850K, $1.25B, -$3.1M. Integer dollars in. */
export function fmtMoney(n, { sign = false } = {}) {
  if (n == null || !isFinite(n)) return '';
  const a = Math.abs(n); const pre = n < 0 ? '-' : sign && n > 0 ? '+' : '';
  let body;
  if (a >= 999.95e6) body = trim0((a / 1e9).toFixed(2)) + 'B';
  else if (a >= 999500) body = trim0((a / 1e6).toFixed(1)) + 'M';
  else if (a >= 1000) body = Math.round(a / 1000) + 'K';
  else body = String(Math.round(a));
  return `${pre}$${body}`;
}
const parseISO = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return { y, m, d, t: Date.UTC(y, (m || 1) - 1, d || 1) }; };
/** '2026-03-08' -> '8 Mar 2026' (short: '8 Mar', weekday: 'Sun 8 Mar 2026'). */
export function fmtDate(iso, { short = false, weekday = false } = {}) {
  if (!iso) return '';
  const p = parseISO(iso); if (!p.y) return String(iso);
  const wd = weekday ? DAYS[new Date(p.t).getUTCDay()] + ' ' : '';
  return `${wd}${p.d} ${MONTHS[p.m - 1]}${short ? '' : ' ' + p.y}`;
}
export const daysBetween = (a, b) => Math.round((parseISO(b).t - parseISO(a).t) / 86400000);
/** 78.518 -> '1:18.518' */
export function fmtLap(sec) {
  if (sec == null || !isFinite(sec)) return '';
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return m > 0 ? `${m}:${s.toFixed(3).padStart(6, '0')}` : s.toFixed(3);
}
export const fmtGap = (sec) => (sec == null || !isFinite(sec) ? '' : `+${sec.toFixed(3)}`);
export const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------------------------------------------------
function rgb(hex) {
  let s = String(hex || '').replace('#', ''); if (s.length === 3) s = s.split('').map((c) => c + c).join('');
  const n = parseInt(s, 16); return isNaN(n) ? [142, 142, 160] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const lum = (hex) => { const [r, g, b] = rgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Black or white ink that reads on the given fill. */
export const inkOn = (hex) => (lum(hex) > 0.36 ? '#0b0b0f' : '#ffffff');
/** The colour itself when it reads on the dark UI, otherwise a lightened version (dark navy and black team colours). */
export function readable(hex) {
  let [r, g, b] = rgb(hex); let guard = 0;
  while (lum('#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')) < 0.16 && guard++ < 20) { r += (255 - r) * 0.15; g += (255 - g) * 0.15; b += (255 - b) * 0.15; }
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}
export const alpha = (hex, a) => { const [r, g, b] = rgb(hex); return `rgba(${r}, ${g}, ${b}, ${a})`; };

// ---------------------------------------------------------------------------------------------------------------------
// Current game state (so components can resolve renamed teams and moved drivers without every call passing state)
// ---------------------------------------------------------------------------------------------------------------------
let boundState = null;
let boundTeamVisual = null;
const portraitTeams = new Map();
/**
 * The shell calls this whenever the state object changes. Components read team names, colours, logos and driver seats from it.
 * A team founded in that career (state.customTeams) is registered so teamById answers for it; one left over from another career is forgotten.
 */
export function bindState(state, teamVisual = null) {
  boundState = state || null;
  boundTeamVisual = teamVisual;
  portraitTeams.clear();
  const defs = (boundState && Array.isArray(boundState.customTeams) ? boundState.customTeams : []).filter((d) => d && d.id && !isRealTeam(d.id));
  if (!defs.some((d) => d.id === CUSTOM_TEAM_ID)) unregisterTeam(CUSTOM_TEAM_ID);
  for (const d of defs) registerTeam(d);
}
export const currentState = () => boundState;

/**
 * Team as shown in the UI. The live record in the state wins: name and short name after a rename, and colour, second colour, logo key and look after a
 * change of identity (Gucci Racing Alpine). Static season data is the fallback. Always has id, name, short, color, color2.
 * logo: key into the team logo tables, null means the team id. look: the named identity the team carries, or null.
 * record: a team record to read instead of the career in play (see savedTeam), for a team shown outside the bound career.
 */
export function teamInfo(teamId, record) {
  const base = teamById[teamId] || { id: teamId, name: String(teamId || ''), short: String(teamId || ''), color: '#8e8ea0', color2: '#ffffff', drivers: [] };
  const live = record !== undefined ? record : boundState && boundState.teams && boundState.teams[teamId];
  if (!live) return base;
  return { ...base, ...live, color: live.color || base.color, color2: live.color2 || base.color2, name: live.name || base.name, short: live.short || base.short, logo: live.logo || null, look: live.look || null };
}
const HEX6 = /^#[0-9a-f]{6}$/i;
/**
 * savedTeam(meta) -> the team record of a career that is not loaded, from its line in the saves list (game.saveMeta).
 * The line carries logo, color and color2 only when the team wears another identity than the real team; anything absent is the real team's.
 */
// The career's label follows the manager to another team while it still is the one the game wrote ("Big Dawg, Aston Martin"). A name
// the player typed is never touched. Call careerLabelBefore(state) before the move and followCareerLabel(state, before) after it.
export function careerLabelBefore(state) {
  if (!state || !state.manager) return null;
  const t = teamInfo(state.teamId); const real = teamById[state.teamId] || {};
  return { teamId: state.teamId, names: [...new Set([real.short, real.name, t.short, t.name].filter(Boolean))] };
}
/** When a closed entry window for a twelfth team opens next -> { season (the first season of the entry), year (of the race), afterRound, race, date }.
 *  null while the entry is open, when the grid is full, or when something other than the calendar keeps it closed. Uses `entry.opens`
 *  of game.teamEntry when the game gives it, else the last race on the calendar of the running season. */
export function teamEntryOpens(state, entry) {
  if (!state || !entry || entry.ok) return null;
  const cal = state.calendar || []; const lastRace = cal[cal.length - 1] || null;
  if (entry.opens !== undefined) {
    const o = entry.opens; if (!o) return null;
    const r = (o.afterRound && cal[o.afterRound - 1]) || lastRace || {};
    return { season: o.season || entry.season || state.season + 1, year: o.year || state.season, afterRound: o.afterRound || cal.length, race: o.race || r.name || '', date: o.date || r.date || '' };
  }
  if ((entry.teams || 0) >= 12 || (state.teams && state.teams[CUSTOM_TEAM_ID])) return null;   // the grid is full
  if (state.phase !== 'season' || !lastRace) return null;                                      // not the calendar that closes it
  return { season: state.season + 1, year: state.season, afterRound: cal.length, race: lastRace.name || '', date: lastRace.date || '' };
}
/** "Entry opens after the last race of 2027" (short), or with the race, its date and how long the window stays open (long). */
export function teamEntryOpensText(o, { long = false } = {}) {
  if (!o) return '';
  const head = `Entry opens after the last race of ${o.year}`;
  if (!long) return head;
  const race = String(o.race || '').replace(/ Grand Prix$/, ''); const day = o.date ? fmtDate(o.date).replace(/ /g, '\u00a0') : '';
  const where = [race, day].filter(Boolean).join(', ');
  return `${head}${where ? ` (${where})` : ''} and stays open until the first session of the ${o.season} season.`;
}
export function followCareerLabel(state, before) {
  if (!state || !state.meta || !state.manager || !before || before.teamId === state.teamId) return false;
  const who = state.manager.name; const cur = String(state.meta.name || '').trim();
  if (!before.names.some((n) => cur === `${who}, ${n}`.slice(0, 40))) return false;
  const t = teamInfo(state.teamId); const real = isRealTeam(state.teamId);
  const full = `${who}, ${t.name}`; const label = (real || full.length > 40 ? `${who}, ${t.short}` : full).slice(0, 40);
  if (!label || label === cur) return false;
  state.meta.name = label; return true;
}
export function savedTeam(meta) {
  const m = meta || {}; const rec = {};
  if (typeof m.logo === 'string' && m.logo) { rec.logo = m.logo; if (typeof m.team === 'string' && m.team) rec.name = m.team; }
  for (const k of ['color', 'color2']) if (typeof m[k] === 'string' && HEX6.test(m[k])) rec[k] = m[k];
  if (typeof m.code === 'string' && /^[A-Za-z0-9]{1,3}$/.test(m.code)) rec.code = m.code.toUpperCase();   // a founded team: the letters on its badge
  if (Array.isArray(m.badge) && m.badge.length === 3 && m.badge.every((c) => HEX6.test(c))) rec.livery = { base: m.badge[0], secondary: m.badge[1], accent: m.badge[2] };   // and its three paints
  if (typeof m.identity === 'string' && /^[a-z0-9_-]{1,40}$/i.test(m.identity)) rec.identity = m.identity;   // and the brand it is named after: that brand's logo is its badge
  if (typeof m.team === 'string' && m.team) { rec.short = m.team; if (m.teamId && !isRealTeam(m.teamId)) rec.name = m.team; }   // a founded team has no entry in the season data
  return rec;
}
// The icon of a founded team, which has no logo file: the livery module draws it (teamBadge). Should that ever fail, a plain plate with
// the three letter code on the team colour, cached by what it shows.
const badgeCache = new Map();
const xml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const BADGE_WIDE = 6;
function foundedBadge(t, { on = 'dark', small = true } = {}) {
  const code = String(t.code || (t.short || t.name || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 3) || '').toUpperCase().slice(0, 3);
  const c1 = HEX6.test(t.color) ? t.color : '#8e8ea0', c2 = HEX6.test(t.color2) ? t.color2 : '#ffffff';
  // the livery module draws the badge from the record (its livery paints, else its colours) and keeps its own cache
  // A team named after a brand (t.identity) wears that brand's real logo: the livery module picks the file (compact mark first) and
  // keeps the drawn badge, in the brand's colours, where the logo is a wordmark too wide to read in a badge box. small: false is for
  // a place with room for a short wordmark (size xl).
  if (!small && t.identity && typeof LIVERY_SLOTS.identityLogo === 'function') {
    // the largest badge box is 104 px wide: a logo wider than 6:1 would stand under 18 px tall in it and thinner on a phone
    try { const l = LIVERY_SLOTS.identityLogo(t, { on: on === 'light' ? 'light' : 'dark', small: false }); if (l && l.url && l.aspect <= BADGE_WIDE) return l.url; } catch (e) { /* the badge below */ }
  }
  if (typeof LIVERY_SLOTS.teamBadge === 'function') { try { const u = LIVERY_SLOTS.teamBadge(t, { on: on === 'light' ? 'light' : 'dark' }); if (u) return u; } catch (e) { /* the plate below */ } }
  const key = [code, c1, c2, t.name].join('|');
  if (badgeCache.has(key)) return badgeCache.get(key);
  let url = null;
  if (!url && code) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><defs><clipPath id="p"><rect x="1" y="1" width="118" height="78" rx="12"/></clipPath></defs>`
      + `<g clip-path="url(#p)"><rect width="120" height="80" fill="${c1}"/><rect y="66" width="120" height="14" fill="${c2}"/></g>`
      + `<rect x="1" y="1" width="118" height="78" rx="12" fill="none" stroke="#ffffff" stroke-opacity="0.22" stroke-width="2"/>`
      + `<text x="60" y="50" text-anchor="middle" font-family="'Arial Narrow', 'Helvetica Neue', Arial, sans-serif" font-weight="800" font-size="${code.length > 2 ? 38 : 44}" letter-spacing="2" fill="${inkOn(c1)}">${xml(code)}</text></svg>`;
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }
  badgeCache.set(key, url); if (badgeCache.size > 200) badgeCache.delete(badgeCache.keys().next().value);
  return url;
}
// What the badge of a founded team is drawn from: its name, code and the three paints of its entry (def.livery.base, secondary, accent),
// the same record the car and the kit take, so the badge is one picture everywhere. A repaint of the car later does not change it.
// A record that carries no paints (an older line of the saves list) falls back to the team's two UI colours.
function badgeRecord(teamId, t, record) {
  const paints = (r) => (r && r.livery && HEX6.test(r.livery.base || '') ? { base: r.livery.base, secondary: r.livery.secondary, accent: r.livery.accent } : null);
  const livery = record !== undefined ? paints(record) : paints(teamById[teamId]);
  // the brand the team is named after: from the record given (a preview, a line of the saves list), else from the definition of the
  // career in play. A record of another career carries no id, so the livery module does not read the bound definition for it.
  const own = record !== undefined; const identity = (own ? record && record.identity : teamById[teamId] && teamById[teamId].identity) || null;
  return { ...(own && !identity ? {} : { id: teamId }), name: t.name, short: t.short, code: t.code, color: t.color, color2: t.color2, ...(identity ? { identity } : {}), ...(livery ? { livery } : {}) };
}
const LOGO_TABLE = { dark: 'TEAM_LOGO', light: 'TEAM_LOGO_LIGHT', white: 'TEAM_LOGO_WHITE' };
/**
 * teamLogoUrl(teamId, { on = 'dark' | 'light' | 'white', record, small }) -> URL or null.
 * The logo file of the team's current identity: its logo key (for example 'alpine-gucci') when it carries one and the file exists, else the team id.
 * A founded team has no file: it gets the real logo of the brand it is named after (def.identity; js/livery-slots.js identityBadge),
 * else its badge, drawn from its code and colours. small: false (size xl) allows a wide wordmark that a badge box cannot hold.
 */
export function teamLogoUrl(teamId, { on = 'dark', record, small = false } = {}) {
  const t = teamInfo(teamId, record); const table = ASSETS[LOGO_TABLE[on] || 'TEAM_LOGO'] || ASSETS.TEAM_LOGO;
  // small: a logo with fine lettering has a simpler mark for small sizes, filed under '<logo>-mark'
  const mark = small && t.logo ? table[`${t.logo}-mark`] || ASSETS.TEAM_LOGO[`${t.logo}-mark`] : null;
  return mark || (t.logo && (table[t.logo] || ASSETS.TEAM_LOGO[t.logo])) || table[t.id] || ASSETS.TEAM_LOGO[t.id] || (teamId && !isRealTeam(teamId) ? foundedBadge(badgeRecord(teamId, t, record), { on, small }) : null);
}
/** Driver as shown in the UI: state.drivers entry over season data. Always has first, last, code, num, cc. */
export function driverInfo(driverId) {
  const base = driverById[driverId] || null;
  const live = boundState && boundState.drivers && boundState.drivers[driverId];
  const d = { ...(base || {}), ...(live || {}) };
  if (!d.id) d.id = driverId;
  if (!d.last && d.name) { const parts = String(d.name).split(' '); d.first = parts.slice(0, -1).join(' '); d.last = parts[parts.length - 1]; }
  d.first = d.first || ''; d.last = d.last || String(driverId || '');
  d.code = d.code || d.last.slice(0, 3).toUpperCase();
  d.name = d.name || `${d.first} ${d.last}`.trim();
  return d;
}
/** Team a driver races for right now (state first), or null. */
export function teamOfDriver(driverId) {
  if (boundState && boundState.teams) {
    for (const t of Object.values(boundState.teams)) if ((t.drivers || []).includes(driverId) || t.reserve === driverId) return t.id;
    const live = boundState.drivers && boundState.drivers[driverId]; if (live && live.team) return live.team;
    return null;
  }
  const d = driverById[driverId]; return d ? d.team : null;
}
/** Display name of a brand id ('googlegemini' -> 'Google Gemini' when sponsors.js knows it). */
export function brandName(brandId) {
  const m = brandMeta[brandId]; if (m && m.name) return m.name;
  if (brandId === 'perplexity') return 'Perplexity';
  return String(brandId || '').replace(/(^|[-_ ])(\w)/g, (_, a, b) => (a ? ' ' : '') + b.toUpperCase());
}

// ---------------------------------------------------------------------------------------------------------------------
// Screen registry
// ---------------------------------------------------------------------------------------------------------------------
const registry = new Map();
export const GROUPS = [
  { id: 'home', label: 'Chief executive' },
  { id: 'race', label: 'Racing' },
  { id: 'car', label: 'Car' },
  { id: 'people', label: 'People' },
  { id: 'commercial', label: 'Commercial' },
  { id: 'team', label: 'Club' },
];
/**
 * registerScreen({ id, title, group, order, icon?, render(root, ctx) -> cleanup | void, badge?(state), hidden?(state), nav? })
 * nav: false keeps a screen out of the navigation (flows such as title or season end). icon is a name from ui.icon.
 */
export function registerScreen(def) {
  if (!def || !def.id || typeof def.render !== 'function') throw new Error('registerScreen needs { id, render }');
  registry.set(def.id, { group: 'team', order: 50, nav: true, ...def });
  return def;
}
export const getScreen = (id) => registry.get(id) || null;
export const listScreens = () => [...registry.values()].sort((a, b) => (GROUPS.findIndex((g) => g.id === a.group) - GROUPS.findIndex((g) => g.id === b.group)) || (a.order - b.order));

// ---------------------------------------------------------------------------------------------------------------------
// Icons (Lucide, inlined)
// ---------------------------------------------------------------------------------------------------------------------
function icon(name, { size = 18, cls = '' } = {}) {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', '0 0 24 24'); el.setAttribute('width', size); el.setAttribute('height', size);
  el.setAttribute('fill', 'none'); el.setAttribute('stroke', 'currentColor'); el.setAttribute('stroke-width', '2'); el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round');
  el.setAttribute('class', `ico ${cls}`.trim()); el.setAttribute('aria-hidden', 'true');
  el.innerHTML = ICONS[name] || '';
  return el;
}

// ---------------------------------------------------------------------------------------------------------------------
// Images: logos, badges, flags, portraits
// ---------------------------------------------------------------------------------------------------------------------
/** Resolves './assets/...' against the project root, so it also works from dev/ pages. */
export const asset = (url) => ASSETS.resolveAsset(url);
function img(src, { alt = '', cls = '', fallback = null, lazy = true } = {}) {
  const el = h('img', { class: cls, alt, decoding: 'async', draggable: false });
  if (lazy) el.loading = 'lazy';
  el.addEventListener('error', () => { if (fallback) el.replaceWith(typeof fallback === 'function' ? fallback() : fallback); else el.style.visibility = 'hidden'; }, { once: true });
  el.src = asset(src);
  return el;
}

function logoUrl(brandId, on) {
  const key = String(brandId || '');
  const dark = on !== 'light' && !(typeof on === 'string' && on[0] === '#' && lum(on) > 0.36);
  if (BRAND_ASSETS) {
    // The asset module picks the variant that reads on the surface (reversed artwork on dark, mono when the colours clash).
    if (typeof BRAND_ASSETS.brandLogo === 'function') { try { const r = BRAND_ASSETS.brandLogo(key, typeof on === 'string' && on[0] === '#' ? on : dark ? '#15151e' : '#ffffff'); if (r && r.url) return r; } catch (e) { /* fall through */ } }
    const e = BRAND_ASSETS.BRAND_LOGO && BRAND_ASSETS.BRAND_LOGO[key];
    if (e) { const variant = dark ? (e.onDark || 'white') : (e.onLight || 'color'); const url = e[variant] || e.color || e.white; if (url) return { url, plate: variant === 'color' && e.plate && on === 'plate' ? e.plate : null }; }
  }
  if (key === 'perplexity') return { url: dark ? ASSETS.PPLX.wordmark : ASSETS.PPLX.wordmarkInk };
  const url = dark ? (ASSETS.SPONSOR_LOGO_ON_DARK[key] || ASSETS.SPONSOR_LOGO_WHITE[key] || ASSETS.SPONSOR_LOGO[key]) : ASSETS.SPONSOR_LOGO[key];
  return url ? { url } : null;
}
/** True when a clean logo file exists for the brand. */
export const hasLogo = (brandId) => !!logoUrl(brandId, 'dark');

/**
 * ui.logo(brandId, { h = 24, on = 'dark' | 'light' | '#hex', plate = false, maxW }) -> Element
 * The real logo file, height h px, width from the artwork. plate: true puts it on a neutral chip (for mixed rows of logos).
 * Brands without a file render their name as text, never a redrawn mark.
 */
function logo(brandId, { h: height = 24, on = 'dark', plate = false, maxW = null, title = true } = {}) {
  const name = brandName(brandId); const found = logoUrl(brandId, on);
  const text = () => h('span.logo-text', { style: { fontSize: Math.max(11, Math.round(height * 0.62)) + 'px' } }, name);
  const inner = found ? img(found.url, { alt: name, cls: 'logo-img', fallback: text }) : text();
  if (found) { inner.style.height = height + 'px'; inner.style.maxWidth = (maxW || Math.round(height * 5.2)) + 'px'; }
  const bg = found && found.plate ? found.plate : null;
  const el = h('span.logo', { class: [plate && 'logo-plate', on === 'light' && 'logo-on-light'], style: { '--logo-h': height + 'px', background: bg || null }, title: title ? name : null }, inner);
  return el;
}

/**
 * ui.teamBadge(teamId, { size = 'md' | 'sm' | 'lg' | 'xl', name = false | true | 'short' | 'full' | 'auto', sub, record, compact }) -> Element
 * The team's logo as it is today (the official file, or the logo of the look it carries), with the live team name when asked, so a renamed team
 * shows its new name. record: a definition to draw instead of the registered team (a preview, a saves line). compact: the badge used
 * at small sizes even at xl, for an xl box that CSS shrinks.
 */
function teamBadge(teamId, { size = 'md', name = false, sub = null, record, compact = false } = {}) {
  const t = teamInfo(teamId, record);
  const initials = t.short.split(/\s+/).map((w) => w[0]).join('').slice(0, 3).toUpperCase();
  const fb = () => h('span.tbadge-txt', { style: { background: t.color, color: inkOn(t.color) } }, initials);
  const url = teamLogoUrl(teamId, { record, small: compact || size !== 'xl' });
  const mark = h('span.tbadge-mark', url ? img(url, { alt: t.short, fallback: fb, lazy: false }) : fb());
  const el = h('span.tbadge', { class: `tbadge-${size}`, style: { '--tc': t.color, '--tcr': readable(t.color) }, title: name ? null : t.name }, mark);
  if (t.logo) el.dataset.logo = t.logo;
  // name: true -> short name, 'full' -> full name, 'auto' -> full name on desktop and the short one on phones
  if (name) el.append(h('span.tbadge-name', name === 'auto' ? h('b', h('span.hide-sm', t.name), h('span.hide-lg', t.short)) : h('b', name === 'full' ? t.name : t.short), sub ? h('small', sub) : null));
  return el;
}
/** ui.teamLogo(teamId, { size }) -> the logo alone (ui.teamBadge without a name). */
const teamLogo = (teamId, opts = {}) => teamBadge(teamId, { ...opts, name: false });
/** ui.teamChip(teamId) -> the F1 TV colour bar plus the live short name (for dense tables). */
function teamChip(teamId, { full = false } = {}) {
  const t = teamInfo(teamId);
  return h('span.tchip', { style: { '--tc': t.color }, title: t.short }, h('i'), h('span', full ? t.name : t.short));
}

function flag(cc, { size = 18 } = {}) {
  const code = String(cc || '').toLowerCase(); if (!code) return null;
  const url = ASSETS.FLAG[code]; const txt = () => h('span.flag.flag-txt', code.toUpperCase());
  if (!url) return txt();
  const el = img(url, { alt: code.toUpperCase(), cls: 'flag', fallback: txt }); el.style.height = size + 'px'; el.style.width = Math.round(size * 4 / 3) + 'px';
  return el;
}

// Lazy 3D portrait bridge for photo-less people (academy/regen/custom drivers, staff, player manager).
// Real driver photos stay untouched; zero GLBs are downloaded for portraits; initials remain instant fallback.
let _portraitModPromise = null;
let _portraitQueue = Promise.resolve();
function loadPortraitMod() {
  if (_portraitModPromise) return _portraitModPromise;
  _portraitModPromise = retryImport('../figure-stage.js', import.meta.url).catch(() => null);
  return _portraitModPromise;
}
export function portraitTeamVisual(teamId) {
  const tid = teamId || (boundState && boundState.teamId) || null;
  if (!tid) return null;
  const base = teamById[tid] || {};
  const live = boundState && boundState.teams && boundState.teams[tid];
  if (live && boundTeamVisual) {
    if (!portraitTeams.has(tid)) portraitTeams.set(tid, boundTeamVisual(boundState, tid));
    if (portraitTeams.get(tid)) return portraitTeams.get(tid);
  }
  const merged = Object.assign({}, base, live || {});
  if (!merged.id) merged.id = tid;
  return merged;
}
function inferPortraitContext(name, roleHint, driverHint, teamIdHint) {
  let role = roleHint || null;
  let drv = driverHint || null;
  let tid = teamIdHint || null;
  const nLow = String(name || '').trim().toLowerCase();
  if (boundState) {
    const mgr = boundState.manager;
    if (!role && mgr && (nLow === 'you' || (mgr.name && mgr.name.toLowerCase() === nLow))) {
      role = 'manager';
      tid = tid || boundState.teamId;
    }
    if (!drv && boundState.drivers) {
      for (const d of Object.values(boundState.drivers)) {
        if (d && d.name && d.name.toLowerCase() === nLow) { drv = d; tid = tid || d.team; role = role || 'driver'; break; }
      }
    }
    if (!drv && Array.isArray(boundState.academy)) {
      const ac = boundState.academy.find((a) => a && a.name && a.name.toLowerCase() === nLow);
      if (ac) { drv = ac; tid = tid || boundState.teamId; role = role || 'driver'; }
    }
  }
  return { role: role || 'driver', driver: drv, teamVisual: portraitTeamVisual(tid) };
}
function attachRenderedPortrait(el, name, color, size, opts) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try { if (new URLSearchParams(window.location.search).get('nogl') === '1') return; } catch (e) { /* ignore */ }
  const ctx = inferPortraitContext(name, opts && opts.role, opts && opts.driver, opts && opts.teamId);
  const px = Math.max(72, Math.min(168, Math.round(size * 2)));
  _portraitQueue = _portraitQueue.then(async () => {
    const mod = await loadPortraitMod();
    if (!mod || !mod.renderPortraitDataUrl || !mod.isWebGLStageAvailable || !mod.isWebGLStageAvailable()) return;
    if (!el.isConnected && !document.body.contains(el)) {
      // Allow off-DOM newly created nodes a tick to attach before checking
      await new Promise((r) => setTimeout(r, 0));
      if (!el.isConnected && !document.body.contains(el)) return;
    }
    const url = await mod.renderPortraitDataUrl({
      name,
      color,
      teamVisual: ctx.teamVisual,
      driver: ctx.driver,
      role: ctx.role,
      size: px,
    });
    if (!url) return;
    const im = h('img', { alt: name, decoding: 'async' });
    im.src = url;
    el.replaceChildren(im);
  }).catch(() => null);
}

/** ui.avatar(name, color, { size = 36, photo }) -> real photo when given, else 3D kit/helmet render with initials fallback. */
function avatar(name, color = '#3a3a4a', { size = 36, photo = null, role = null, driver: drvObj = null, teamId = null } = {}) {
  const initials = String(name || '').split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const fb = () => h('span.avatar-txt', initials);
  const el = h('span.avatar', { style: { width: size + 'px', height: size + 'px', '--tc': color, color: inkOn(color), fontSize: Math.round(size * 0.4) + 'px' }, title: name });
  if (photo) {
    el.append(img(photo, { alt: name, fallback: () => { el.replaceChildren(fb()); attachRenderedPortrait(el, name, color, size, { role, driver: drvObj, teamId }); return el.firstChild; } }));
  } else {
    el.append(fb());
    attachRenderedPortrait(el, name, color, size, { role, driver: drvObj, teamId });
  }
  return el;
}
/** ui.driver(driverId, { size, photo = true, team = true, sub }) -> portrait (real photo when licensed) with name and team colour. */
function driver(driverId, { size = 36, photo = true, team = true, sub = null, code = false } = {}) {
  const d = driverInfo(driverId); const tid = teamOfDriver(driverId); const t = tid ? teamInfo(tid) : null;
  const el = h('span.drv', { style: { '--tc': t ? t.color : '#5a5a6a' } });
  if (photo) el.append(avatar(d.name, t ? t.color : '#3a3a4a', { size, photo: ASSETS.DRIVER_PHOTO[driverId] || null, role: 'driver', driver: d, teamId: tid }));
  else el.append(h('i.drv-bar'));
  el.append(h('span.drv-name', h('b', code ? d.code : [h('span.drv-first', d.first + ' '), d.last]), sub != null ? h('small', sub) : team && t ? h('small', t.short) : null));
  return el;
}
/**
 * ui.person({ name, sub, meta, cc, color, photo, rating, badge, size = 44 }) -> the head of a person card: portrait, name, one or two lines under it and
 * a rating badge. The name wraps to two lines and is never cut; the badge keeps its own column, so nothing can sit on top of anything at any width.
 * sub and meta take strings or nodes. rating is a number (drawn with ui.rating) or a ready node; badge is any extra node (a pill) under the rating.
 */
function person({ name, sub = null, meta = null, cc = null, color = '#3a3a4a', photo: src = null, rating: rt = null, badge = null, size = 44, cls = '', role = null } = {}) {
  const subTxt = typeof sub === 'string' ? sub.toLowerCase() : '';
  const inferredRole = role || (/(driver|academy|reserve|f2|f3|junior|prospect)/.test(subTxt) ? 'driver' : 'staff');
  return h('div.person', { class: cls },
    avatar(name, color, { size, photo: src, role: inferredRole }),
    h('div.person-id', h('b.person-name', name), sub != null || cc ? h('span.person-sub', cc ? flag(cc, { size: 13 }) : null, sub != null ? h('span', sub) : null) : null, meta != null ? h('span.person-meta', meta) : null),
    rt != null || badge ? h('div.person-side', rt != null ? (typeof rt === 'number' ? rating(rt, { size: 'lg' }) : rt) : null, badge) : null);
}
/** ui.actions(...buttons) -> a row of buttons that wraps inside its card. ui.actions({ align: 'end' | 'between' | 'stretch' }, ...buttons) to align it. */
function actions(first, ...rest) {
  const isOpts = first && typeof first === 'object' && !(first instanceof Node) && !Array.isArray(first);
  const opts = isOpts ? first : {}; const kids = isOpts ? rest : [first, ...rest];
  return h('div.actions', { class: [opts.align && `actions-${opts.align}`, opts.cls] }, kids);
}
/** ui.photo({ src, ratio = '16 / 9', alt, label }) -> image slot that falls back to a clean gradient when the file is missing. */
function photo({ src, ratio = '16 / 9', alt = '', label = null, cls = '' } = {}) {
  const el = h('div.photo', { class: cls, style: { aspectRatio: ratio } });
  if (src) { const i = h('img', { alt, decoding: 'async', loading: 'lazy' }); i.addEventListener('error', () => i.remove(), { once: true }); i.src = asset(src); el.append(i); }
  if (label) el.append(h('span.photo-label', label));
  return el;
}

// ---------------------------------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------------------------------
/** ui.page({ title, sub, actions, kicker, back, wide }, ...children) -> the standard screen frame with its header. */
function page({ title, sub = null, actions = null, kicker = null, back = null, wide = false, cls = '' } = {}, ...children) {
  const head = h('header.page-head',
    h('div.page-titles',
      back ? h('button.page-back', { type: 'button', onClick: back.onClick, 'aria-label': back.label || 'Back' }, icon('chevron-left', { size: 16 }), back.label || 'Back') : null,
      kicker ? h('div.page-kicker', kicker) : null,
      h('h1.page-title', title),
      sub ? h('p.page-sub', sub) : null),
    actions ? h('div.page-actions', actions) : null);
  return h('section.page', { class: [wide && 'page-wide', cls] }, title ? head : null, h('div.page-body', children));
}
/** ui.card({ title, sub, actions, pad = true, onClick, cls, tone }, ...children) */
function card({ title = null, sub = null, actions = null, pad = true, onClick = null, cls = '', tone = null, foot = null } = {}, ...children) {
  const el = h(onClick ? 'button.card.card-click' : 'div.card', { class: [cls, tone && `card-${tone}`, !pad && 'card-flush'], onClick, type: onClick ? 'button' : null });
  if (title || actions) el.append(h('div.card-head', h('div.card-titles', title ? h('h2.card-title', title) : null, sub ? h('span.card-sub', sub) : null), actions ? h('div.card-actions', actions) : null));
  el.append(h('div.card-body', children));
  if (foot) el.append(h('div.card-foot', foot));
  return el;
}
/** ui.grid({ cols = 2 | 3 | 4 | '2-1' | '1-2' | 'auto', min = 260, gap }, ...children) -> responsive grid, one column on phones. */
function grid({ cols = 2, min = 260, gap = null, cls = '' } = {}, ...children) {
  const auto = cols === 'auto';
  return h('div.grid', { class: [auto ? 'grid-auto' : `grid-${cols}`, cls], style: { '--min': auto ? min + 'px' : null, gap: gap != null ? gap + 'px' : null } }, children);
}
/** ui.section('Title', ...children) -> an unboxed block with a small heading, for use inside cards and pages. */
function section(title, ...children) { return h('div.section', title ? h('h3.section-title', title) : null, children); }

/** ui.stat({ label, value, sub, delta, tone = 'pos' | 'neg' | 'warn', size = 'md' | 'lg' | 'sm', icon }) -> big number with a label. */
function stat({ label, value, sub = null, delta = null, tone = null, size = 'md' } = {}) {
  return h('div.stat', { class: [`stat-${size}`, tone && `tone-${tone}`] },
    h('span.stat-label', label),
    h('span.stat-value', value),
    delta != null || sub != null ? h('span.stat-sub', delta != null ? h('b', { class: typeof delta === 'number' ? (delta >= 0 ? 'tone-pos' : 'tone-neg') : null }, typeof delta === 'number' ? (delta > 0 ? '+' : '') + delta : delta) : null, sub != null ? [delta != null ? ' ' : '', sub] : null) : null);
}
/** ui.kv([[label, value], ...] | { label: value }) -> definition list. */
function kv(rows, { dense = false } = {}) {
  const list = Array.isArray(rows) ? rows : Object.entries(rows);
  return h('dl.kv', { class: dense && 'kv-dense' }, list.filter(Boolean).map(([k, v]) => h('div.kv-row', h('dt', k), h('dd', v))));
}

// ---------------------------------------------------------------------------------------------------------------------
// Data display
// ---------------------------------------------------------------------------------------------------------------------
/**
 * ui.table({ columns, rows, onRow, rowClass, empty, dense, sortBy, sortDir, maxHeight, caption })
 * columns: [{ key, label, align: 'left' | 'right' | 'center', width, render(row, index) -> node | string, sort: true | (row) => value, num: true, hide: 'sm' }]
 * num: true sets the cell in the display face with tabular figures. hide: 'sm' drops the column when the content area is under 600 px wide, hide: 'md' under 900 px.
 * Sortable columns sort in place when their header is clicked. The table scrolls sideways inside its own box on narrow screens.
 */
function table({ columns, rows, onRow = null, rowClass = null, empty: emptyText = 'Nothing to show.', dense = false, sortBy = null, sortDir = 'desc', maxHeight = null, caption = null, cls = '' } = {}) {
  const wrap = h('div.tbl-wrap', { class: cls, style: { maxHeight: maxHeight ? maxHeight + 'px' : null } });
  let sKey = sortBy, sDir = sortDir;
  const valueOf = (col, row) => (typeof col.sort === 'function' ? col.sort(row) : row[col.key]);
  function draw() {
    let data = rows || [];
    const sCol = sKey ? columns.find((c) => c.key === sKey) : null;
    if (sCol) data = [...data].sort((a, b) => { const x = valueOf(sCol, a), y = valueOf(sCol, b); const r = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : (x ?? -Infinity) - (y ?? -Infinity); return sDir === 'asc' ? r : -r; });
    const thead = h('thead', h('tr', columns.map((c) => {
      const th = h('th', { class: [c.align && `al-${c.align}`, c.num && 'al-right', c.hide && `hide-${c.hide}`, c.sort && 'sortable', sKey === c.key && `sorted-${sDir}`], style: { width: c.width ? (typeof c.width === 'number' ? c.width + 'px' : c.width) : null }, scope: 'col' }, c.label || '');
      if (c.sort) { th.tabIndex = 0; const go = () => { if (sKey === c.key) sDir = sDir === 'asc' ? 'desc' : 'asc'; else { sKey = c.key; sDir = c.sortFirst || 'desc'; } draw(); }; th.addEventListener('click', go); th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }); }
      return th;
    })));
    const tbody = h('tbody', data.length ? data.map((row, i) => {
      const tr = h('tr', { class: [onRow && 'row-click', rowClass ? rowClass(row, i) : null] }, columns.map((c) => h('td', { class: [c.align && `al-${c.align}`, c.num && 'num al-right', c.hide && `hide-${c.hide}`, c.cls] }, c.render ? c.render(row, i) : row[c.key])));
      if (onRow) { tr.tabIndex = 0; tr.addEventListener('click', (e) => { if (e.target.closest('button, a, input, select')) return; onRow(row, i); }); tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') onRow(row, i); }); }
      return tr;
    }) : h('tr.tbl-empty', h('td', { colSpan: columns.length }, emptyText)));
    mount(wrap, h('table.tbl', { class: dense && 'tbl-dense' }, caption ? h('caption', caption) : null, thead, tbody));
  }
  draw();
  return wrap;
}

/**
 * ui.tabs({ tabs: [{ id, label, badge, render?() -> node }], active, onChange(id), kind = 'line' | 'pill' })
 * With render functions the tabs own their panel: the returned element holds the bar and the active panel.
 * Without them it returns just the bar and calls onChange.
 */
function tabs({ tabs: list, active = null, onChange = null, kind = 'line', cls = '' } = {}) {
  let cur = active != null && list.some((t) => t.id === active) ? active : list[0] && list[0].id;
  const owns = list.some((t) => typeof t.render === 'function');
  const bar = h('div.tabs', { class: [`tabs-${kind}`, !owns && cls], role: 'tablist' });
  const panel = owns ? h('div.tab-panel', { role: 'tabpanel' }) : null;
  function draw() {
    mount(bar, list.map((t) => h('button.tab', { type: 'button', role: 'tab', class: t.id === cur && 'on', 'aria-selected': t.id === cur ? 'true' : 'false', onClick: () => { if (t.id === cur) return; cur = t.id; draw(); if (onChange) onChange(cur); } }, t.label, t.badge != null && t.badge !== 0 && t.badge !== '' ? h('span.tab-badge', t.badge) : null)));
    if (panel) { const t = list.find((x) => x.id === cur); mount(panel, t && t.render ? t.render() : null); }
  }
  // a row wider than its box scrolls sideways: fade the edge that hides more tabs and keep the active tab in view
  const hint = () => { const max = bar.scrollWidth - bar.clientWidth; bar.classList.toggle('more-l', bar.scrollLeft > 2); bar.classList.toggle('more-r', max - bar.scrollLeft > 2); };
  const reveal = () => {
    const on = bar.querySelector('.tab.on');
    if (on && bar.scrollWidth > bar.clientWidth) {
      const l = on.offsetLeft - bar.offsetLeft, r = l + on.offsetWidth;
      if (l - 24 < bar.scrollLeft) bar.scrollLeft = Math.max(0, l - 24);
      else if (r + 24 > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = r + 24 - bar.clientWidth;
    }
    hint();
  };
  bar.addEventListener('scroll', hint, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(reveal).observe(bar);
  bar.addEventListener('click', () => requestAnimationFrame(reveal));
  draw();
  return owns ? h('div.tabbed', { class: cls }, bar, panel) : bar;
}

/**
 * ui.btn(label, { kind = 'secondary' | 'primary' | 'ghost' | 'danger' | 'team', size = 'md' | 'sm' | 'lg', icon, iconRight, onClick, disabled, title, block, href })
 * A disabled button with a title explains itself on hover and on tap.
 */
function btn(label, { kind = 'secondary', size = 'md', icon: ic = null, iconRight = null, onClick = null, disabled = false, title = null, block = false, cls = '', type = 'button' } = {}) {
  const el = h('button.btn', { type, class: [`btn-${kind}`, `btn-${size}`, block && 'btn-block', !label && 'btn-icon', cls], disabled: !!disabled, title, 'aria-label': !label && title ? title : null },
    ic ? icon(ic, { size: size === 'sm' ? 14 : 16 }) : null, label ? h('span', label) : null, iconRight ? icon(iconRight, { size: size === 'sm' ? 14 : 16 }) : null);
  if (onClick) el.addEventListener('click', (e) => { if (el.disabled) return; onClick(e); });
  return el;
}

/**
 * ui.bar({ value, max = 100, color, label, right, segments: [{ value, color, label }], marker, height = 8, tone })
 * A progress or budget bar. segments stack several values; marker draws a tick at a value (a cap or a target).
 */
function bar({ value = 0, max = 100, color = null, label = null, right = null, segments = null, marker = null, height = 8, tone = null, cls = '' } = {}) {
  const pct = (v) => clamp((v / (max || 1)) * 100, 0, 100);
  const track = h('div.bar-track', { style: { height: height + 'px' } });
  if (segments) for (const s of segments) track.append(h('i', { style: { width: pct(s.value) + '%', background: s.color || null }, title: s.label || null }));
  else track.append(h('i', { style: { width: pct(value) + '%', background: color || null } }));
  if (marker != null) track.append(h('b.bar-marker', { style: { left: pct(marker) + '%' } }));
  return h('div.bar', { class: [tone && `tone-${tone}`, cls], role: 'progressbar', 'aria-valuenow': Math.round(value), 'aria-valuemax': max },
    label != null || right != null ? h('div.bar-head', h('span', label), h('span.bar-right', right)) : null, track);
}

const ratingTone = (v) => (v >= 90 ? 'elite' : v >= 80 ? 'high' : v >= 68 ? 'mid' : v >= 55 ? 'low' : 'poor');
/** ui.rating(value, { size = 'md' | 'sm' | 'lg', label, max = 100, delta }) -> the 0..100 rating chip used for cars, drivers, staff and facilities. */
function rating(value, { size = 'md', label = null, delta = null } = {}) {
  const v = value == null || !isFinite(value) ? null : Math.round(value);
  const el = h('span.rating', { class: [`rating-${size}`, v != null ? `rating-${ratingTone(v)}` : 'rating-na'] }, v != null ? v : '?');
  if (label == null && delta == null) return el;
  return h('span.rating-wrap', el, label != null ? h('span.rating-label', label) : null, delta ? h('span', { class: delta > 0 ? 'tone-pos' : 'tone-neg' }, (delta > 0 ? '+' : '') + delta) : null);
}
/** ui.pill(text, tone = 'neutral' | 'pos' | 'neg' | 'warn' | 'info' | 'team' | 'red', { icon }) */
function pill(text, tone = 'neutral', { icon: ic = null, title = null } = {}) {
  return h('span.pill', { class: `pill-${tone}`, title }, ic ? icon(ic, { size: 12 }) : null, text);
}
/** ui.money(n, { sign, tone }) -> formatted dollars in the number face. tone: true colours gains green and losses red. */
function money(n, { sign = false, tone = false, cls = '' } = {}) {
  return h('span.money', { class: [cls, tone && n > 0 && 'tone-pos', tone && n < 0 && 'tone-neg'] }, fmtMoney(n, { sign }));
}
/** ui.date(iso, { short, weekday }) */
function date(iso, opts) { return h('time.date', { dateTime: iso || '' }, fmtDate(iso, opts)); }
/** ui.tyre('S' | 'M' | 'H' | 'I' | 'W') -> Pirelli compound ring. */
function tyre(c, { size = 22 } = {}) {
  const names = { S: 'Soft', M: 'Medium', H: 'Hard', I: 'Intermediate', W: 'Wet' };
  return h('span.tyre', { class: `tyre-${c}`, style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.5) + 'px' }, title: names[c] || c }, c);
}
/** ui.pos(3) -> position number, podium places tinted. */
function pos(n) { return h('span.pos', { class: n >= 1 && n <= 3 ? `pos-${n}` : null }, n == null ? '' : n); }

/** ui.empty({ title, text, action, icon }) -> a real empty state with a next step. */
function empty({ title, text = null, action = null, icon: ic = null } = {}) {
  return h('div.empty', ic ? icon(ic, { size: 28 }) : null, h('b', title), text ? h('p', text) : null, action || null);
}
/** ui.timeline([{ date, title, text, tone, done, now }]) */
function timeline(items) {
  return h('ol.timeline', (items || []).map((it) => h('li', { class: [it.done && 'done', it.now && 'now', it.tone && `tone-${it.tone}`] },
    h('i.timeline-dot'), h('div.timeline-body', it.date ? h('span.timeline-date', typeof it.date === 'string' && /^\d{4}-\d\d-\d\d/.test(it.date) ? fmtDate(it.date, { short: true }) : it.date) : null, h('b', it.title), it.text ? h('p', it.text) : null))));
}
/** ui.tooltip(el, text) -> el with a hover and focus tooltip (also set as title for touch). */
function tooltip(el, text) { if (el && text) { el.classList.add('has-tip'); el.setAttribute('data-tip', text); if (!el.hasAttribute('tabindex') && !/^(BUTTON|A|INPUT|SELECT)$/.test(el.tagName)) el.tabIndex = 0; } return el; }
/** ui.note(text, tone = 'info' | 'warn' | 'neg' | 'pos') -> one calm inline notice. */
function note(text, tone = 'info') {
  const ic = { info: 'info', warn: 'triangle-alert', neg: 'circle-alert', pos: 'circle-check' }[tone] || 'info';
  return h('div.note', { class: `note-${tone}` }, icon(ic, { size: 16 }), h('span', text));
}
/** ui.steps(['Review', 'Prize money', ...], activeIndex) -> progress through a guided flow. */
function steps(labels, active = 0, { onPick = null } = {}) {
  return h('ol.steps', labels.map((l, i) => h('li', { class: [i < active && 'done', i === active && 'on'], onClick: onPick && i <= active ? () => onPick(i) : null }, h('i', i < active ? icon('check', { size: 12 }) : i + 1), h('span', l))));
}

// ---------------------------------------------------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------------------------------------------------
let uid = 0; const nextId = (p) => `${p}-${++uid}`;
function field(label, control, hint) {
  if (!label && !hint) return control;
  const id = control.id || (control.id = nextId('f'));
  return h('div.field', label ? h('label.field-label', { for: id }, label) : null, control, hint ? h('span.field-hint', hint) : null);
}
/** ui.slider({ label, min, max, step, value, onInput(v), onChange(v), format(v), hint }) -> range input with its live value. */
function slider({ label = null, min = 0, max = 100, step = 1, value = 0, onInput = null, onChange = null, format = (v) => v, hint = null, disabled = false } = {}) {
  const out = h('output.slider-value', format(value));
  const input = h('input.slider-input', { type: 'range', min, max, step, value, disabled, id: nextId('sl') });
  const paint = () => input.style.setProperty('--fill', ((input.value - min) / ((max - min) || 1)) * 100 + '%');
  paint();
  input.addEventListener('input', () => { paint(); mount(out, format(Number(input.value))); if (onInput) onInput(Number(input.value)); });
  if (onChange) input.addEventListener('change', () => onChange(Number(input.value)));
  const el = h('div.field.slider', h('div.slider-head', label ? h('label.field-label', { for: input.id }, label) : h('span'), out), input, hint ? h('span.field-hint', hint) : null);
  el.input = input; el.set = (v) => { input.value = v; paint(); mount(out, format(Number(v))); };
  return el;
}
/** ui.select({ label, options: [{ value, label, disabled }] | ['a', 'b'], value, onChange(v), hint }) */
function select({ label = null, options = [], value = null, onChange = null, hint = null, disabled = false } = {}) {
  const sel = h('select.select', { disabled, id: nextId('se') }, options.map((o) => { const v = typeof o === 'object' ? o.value : o; return h('option', { value: v, selected: String(v) === String(value), disabled: typeof o === 'object' && o.disabled }, typeof o === 'object' ? o.label : o); }));
  if (onChange) sel.addEventListener('change', () => { const o = options.find((x) => String(typeof x === 'object' ? x.value : x) === sel.value); onChange(o !== undefined && typeof o === 'object' ? o.value : o !== undefined ? o : sel.value); });
  const el = field(label, h('div.select-wrap', sel, icon('chevron-down', { size: 14 })), hint); el.input = sel;
  return el;
}
/** ui.input({ label, value, placeholder, onInput(v), onChange(v), type, maxlength, hint, min, max, step }) */
function input({ label = null, value = '', placeholder = '', onInput = null, onChange = null, type = 'text', maxlength = null, hint = null, min = null, max = null, step = null, disabled = false, onEnter = null } = {}) {
  const el = h('input.input', { type, value, placeholder, maxLength: maxlength || undefined, attrs: { min, max, step }, disabled, id: nextId('in'), autocomplete: 'off', spellcheck: false });
  const val = () => (type === 'number' ? Number(el.value) : el.value);
  if (onInput) el.addEventListener('input', () => onInput(val()));
  if (onChange) el.addEventListener('change', () => onChange(val()));
  if (onEnter) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') onEnter(val()); });
  const wrap = field(label, el, hint); wrap.input = el;
  return wrap;
}
/** ui.segmented({ label, options: [{ value, label, sub }], value, onChange(v) }) -> a row of exclusive choices (race length, tier, view). */
function segmented({ label = null, options = [], value = null, onChange = null, hint = null, block = false } = {}) {
  let cur = value;
  const row = h('div.seg', { class: block && 'seg-block', role: 'radiogroup' });
  const draw = () => mount(row, options.map((o) => { const v = typeof o === 'object' ? o.value : o; return h('button.seg-opt', { type: 'button', role: 'radio', class: v === cur && 'on', 'aria-checked': v === cur ? 'true' : 'false', disabled: typeof o === 'object' && o.disabled, title: typeof o === 'object' ? o.title : null, onClick: () => { if (v === cur) return; cur = v; draw(); if (onChange) onChange(v); } }, typeof o === 'object' ? o.label : o, typeof o === 'object' && o.sub ? h('small', o.sub) : null); }));
  draw();
  const el = field(label, row, hint); el.set = (v) => { cur = v; draw(); };
  balanceSeg(row, el);
  return el;
}
/* When the options of a segmented control do not fit on one line they are set in even rows (4 options: 2 by 2, 5: 3 and 2), never one orphan on its own line. */
function balanceSeg(row, host) {
  if (typeof ResizeObserver === 'undefined') return;
  let lastW = -1;
  const fit = () => {
    row.classList.remove('seg-grid'); row.style.removeProperty('--seg-cols');
    const kids = [...row.children]; if (kids.length < 3 || !row.clientWidth) return;
    const rowsNow = new Set(kids.map((k) => k.offsetTop)).size; if (rowsNow < 2) return;
    for (let rows = rowsNow; rows <= kids.length; rows += 1) {
      const cols = Math.ceil(kids.length / rows); row.style.setProperty('--seg-cols', String(cols)); row.classList.add('seg-grid');
      if (cols === 1 || kids.every((k) => k.scrollWidth <= k.clientWidth + 1)) break;
    }
  };
  new ResizeObserver(() => { const w = host.clientWidth; if (w === lastW) return; lastW = w; fit(); }).observe(host);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (host.isConnected) fit(); });
}
/** ui.toggle({ label, value, onChange(bool), hint }) */
function toggle({ label, value = false, onChange = null, hint = null, disabled = false } = {}) {
  const box = h('input', { type: 'checkbox', checked: !!value, disabled, id: nextId('tg') });
  if (onChange) box.addEventListener('change', () => onChange(box.checked));
  return h('label.toggle', { for: box.id }, box, h('i.toggle-track'), h('span.toggle-text', h('b', label), hint ? h('small', hint) : null));
}

// ---------------------------------------------------------------------------------------------------------------------
// Charts (SVG, drawn at the box's real pixel size so text stays crisp at any width)
// ---------------------------------------------------------------------------------------------------------------------
function sized(el, draw) {
  let w = 0;
  const run = () => { const nw = Math.round(el.clientWidth); if (nw > 0 && nw !== w) { w = nw; draw(w); } };
  if (typeof ResizeObserver === 'function') new ResizeObserver(run).observe(el);
  requestAnimationFrame(run);
  return el;
}
const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
/**
 * ui.chart.line({ series: [{ name, color, values: [n, ...] }], labels: [...], height = 180, format(v), min, area })
 * Lines over shared x labels (rounds, months). The last value of each series is labelled at the right edge.
 */
function lineChart({ series = [], labels = [], height = 180, format = (v) => v, min = null, area = false, legend = true } = {}) {
  const box = h('div.chart', { style: { height: height + 'px' } });
  const el = h('div.chart-wrap', legend && series.length > 1 ? h('div.chart-legend', series.map((s) => h('span', h('i', { style: { background: s.color || 'var(--team)' } }), s.name))) : null, box);
  sized(box, (W) => {
    const H = height, padL = 44, padR = 12, padT = 8, padB = 22;
    const all = series.flatMap((s) => s.values.filter((v) => v != null));
    const lo = min != null ? min : Math.min(0, ...all); const hi = niceMax(Math.max(1e-9, ...all) - lo) + lo;
    const n = Math.max(1, ...series.map((s) => s.values.length), labels.length);
    const X = (i) => padL + (n <= 1 ? 0.5 : i / (n - 1)) * (W - padL - padR); const Y = (v) => padT + (1 - (v - lo) / ((hi - lo) || 1)) * (H - padT - padB);
    const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img' });
    for (let g = 0; g <= 4; g++) { const v = lo + ((hi - lo) * g) / 4; svg.append(h('line', { x1: padL, x2: W - padR, y1: Y(v), y2: Y(v), class: 'chart-grid' }), h('text', { x: padL - 6, y: Y(v) + 4, class: 'chart-axis', 'text-anchor': 'end' }, format(v))); }
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((W - padL - padR) / 44))));
    labels.forEach((l, i) => { if (i % every === 0 || i === labels.length - 1 && (labels.length - 1) % every > every / 2) svg.append(h('text', { x: X(i), y: H - 6, class: 'chart-axis', 'text-anchor': 'middle' }, l)); });
    for (const s of series) {
      const pts = s.values.map((v, i) => (v == null ? null : [X(i), Y(v)])).filter(Boolean); if (!pts.length) continue;
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
      if (area) svg.append(h('path', { d: `${d}L${pts[pts.length - 1][0].toFixed(1)} ${Y(lo)}L${pts[0][0].toFixed(1)} ${Y(lo)}Z`, fill: s.color || 'var(--team)', opacity: 0.12 }));
      svg.append(h('path', { d, class: 'chart-line', stroke: s.color || 'var(--team)', 'stroke-dasharray': s.dash ? '4 4' : null }));
      const last = pts[pts.length - 1]; svg.append(h('circle', { cx: last[0], cy: last[1], r: 3, fill: s.color || 'var(--team)' }));
    }
    mount(box, svg);
  });
  return el;
}
/** ui.chart.bars({ items: [{ label, value, color, sub }], format(v), max }) -> horizontal bars, sorted as given. Good for cost breakdowns. */
function barChart({ items = [], format = (v) => v, max = null } = {}) {
  const top = max != null ? max : Math.max(1e-9, ...items.map((i) => Math.abs(i.value)));
  return h('div.hbars', items.map((it) => h('div.hbar', h('span.hbar-label', it.label), h('div.hbar-track', h('i', { style: { width: clamp((Math.abs(it.value) / top) * 100, 0, 100) + '%', background: it.color || null } })), h('span.hbar-value', format(it.value)))));
}
/** ui.chart.columns({ items: [{ label, value, color, value2 }], height, format }) -> vertical columns (monthly cash flow, points per round). */
function columnChart({ items = [], height = 160, format = (v) => v } = {}) {
  const box = h('div.chart', { style: { height: height + 'px' } });
  sized(box, (W) => {
    const H = height, padL = 44, padR = 8, padT = 8, padB = 22;
    const vals = items.map((i) => i.value); const hi = niceMax(Math.max(1e-9, ...vals)); const lo = Math.min(0, ...vals) < 0 ? -niceMax(-Math.min(...vals)) : 0;
    const Y = (v) => padT + (1 - (v - lo) / ((hi - lo) || 1)) * (H - padT - padB); const bw = (W - padL - padR) / Math.max(1, items.length);
    const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img' });
    for (let g = 0; g <= 4; g++) { const v = lo + ((hi - lo) * g) / 4; svg.append(h('line', { x1: padL, x2: W - padR, y1: Y(v), y2: Y(v), class: 'chart-grid' }), h('text', { x: padL - 6, y: Y(v) + 4, class: 'chart-axis', 'text-anchor': 'end' }, format(v))); }
    const every = Math.max(1, Math.ceil(items.length / Math.max(2, Math.floor((W - padL - padR) / 36))));
    items.forEach((it, i) => {
      const x = padL + i * bw + bw * 0.18, w = Math.max(2, bw * 0.64), y0 = Y(0), y1 = Y(it.value);
      svg.append(h('rect', { x, y: Math.min(y0, y1), width: w, height: Math.max(1, Math.abs(y1 - y0)), rx: 1.5, fill: it.color || (it.value < 0 ? 'var(--c-red)' : 'var(--team)') }, h('title', `${it.label}: ${format(it.value)}`)));
      if (i % every === 0) svg.append(h('text', { x: x + w / 2, y: H - 6, class: 'chart-axis', 'text-anchor': 'middle' }, it.label));
    });
    mount(box, svg);
  });
  return box;
}
/** ui.chart.spark([values], { color, w = 96, h = 28 }) -> small trend line. */
function spark(values, { color = null, w = 96, h: hh = 28 } = {}) {
  const v = (values || []).filter((x) => x != null); if (v.length < 2) return h('span.spark');
  const lo = Math.min(...v), hi = Math.max(...v); const X = (i) => 2 + (i / (v.length - 1)) * (w - 4), Y = (x) => 3 + (1 - (x - lo) / ((hi - lo) || 1)) * (hh - 6);
  return h('svg.spark', { viewBox: `0 0 ${w} ${hh}`, width: w, height: hh }, h('path', { d: v.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x).toFixed(1)}`).join(''), fill: 'none', stroke: color || 'var(--team)', 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }), h('circle', { cx: X(v.length - 1), cy: Y(v[v.length - 1]), r: 2.2, fill: color || 'var(--team)' }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Overlays: toast, modal, ask. They live in #overlay (created on demand) above everything, the race view included.
// ---------------------------------------------------------------------------------------------------------------------
function overlayRoot() {
  let el = document.getElementById('overlay');
  if (!el) { el = h('div#overlay'); document.body.appendChild(el); }
  return el;
}
/** toast('Saved', 'pos' | 'neg' | 'warn' | 'info', { ms, sub }): sub is one line or an array of lines under the message (a longer toast). */
export function toast(text, kind = 'info', { ms = 3200, sub = null } = {}) {
  const root = overlayRoot(); let stack = root.querySelector('.toasts');
  if (!stack) { stack = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); root.appendChild(stack); }
  const ic = { pos: 'circle-check', neg: 'circle-alert', warn: 'triangle-alert', info: 'info' }[kind] || 'info';
  const hide = (el) => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
  // the same message again while it is still on screen: keep the one toast and give it its full time back
  const lines = (Array.isArray(sub) ? sub : sub ? [sub] : []).filter(Boolean); const key = [text, ...lines].join('\n');
  const same = [...stack.children].find((t) => !t.classList.contains('out') && t.dataset.kind === kind && t.dataset.text === key);
  if (same) { clearTimeout(same._timer); same._timer = setTimeout(() => hide(same), ms); stack.appendChild(same); return; }
  const el = h('div.toast', { class: [`toast-${kind}`, lines.length && 'toast-long'], dataset: { kind, text: key } }, icon(ic, { size: 16 }),
    lines.length ? h('span.toast-body', h('b', text), lines.map((l) => h('small', l))) : h('span', text));
  stack.appendChild(el);
  while (stack.children.length > 3) stack.firstChild.remove();
  el._timer = setTimeout(() => hide(el), ms);
}
/**
 * modal({ title, body, actions: [{ label, kind, onClick(close) -> false keeps it open, disabled }], wide, sheet, onClose, dismiss = true }) -> close()
 * body: node, string or array. On phones it rises from the bottom as a sheet.
 */
export function modal({ title = null, body = null, actions = null, wide = false, onClose = null, dismiss = true, kicker = null, cls = '' } = {}) {
  const root = overlayRoot(); const prev = document.activeElement;
  let closed = false;
  const close = () => { if (closed) return; closed = true; document.removeEventListener('keydown', onKey, true); back.classList.add('out'); setTimeout(() => back.remove(), 160); if (onClose) onClose(); if (prev && prev.focus && document.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch (e) { /* gone */ } } };
  const onKey = (e) => {
    if (root.lastElementChild !== back && !(root.lastElementChild && root.lastElementChild.classList.contains('toasts') && back.nextElementSibling === root.lastElementChild)) return;
    if (e.key === 'Escape' && dismiss) { e.stopPropagation(); close(); }
    if (e.key === 'Tab') { const f = [...box.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null); if (!f.length) return; const first = f[0], last = f[f.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
  };
  const box = h('div.modal', { class: [wide && 'modal-wide', cls], role: 'dialog', 'aria-modal': 'true', 'aria-label': typeof title === 'string' ? title : null },
    title || dismiss ? h('div.modal-head', h('div', kicker ? h('span.modal-kicker', kicker) : null, title ? h('h2', title) : null), dismiss ? h('button.modal-x', { type: 'button', 'aria-label': 'Close', onClick: close }, icon('x', { size: 18 })) : null) : null,
    h('div.modal-body', typeof body === 'string' ? h('p', body) : body),
    actions && actions.length ? h('div.modal-actions', { class: dismiss && actions.length === 1 && !actions[0].onClick && 'modal-actions-close' }, actions.map((a) => btn(a.label, { kind: a.kind || 'secondary', icon: a.icon, disabled: a.disabled, title: a.title, onClick: () => { const r = a.onClick ? a.onClick(close) : undefined; if (r !== false) close(); } }))) : null);
  const back = h('div.modal-back', { onMousedown: (e) => { if (e.target === back && dismiss) close(); } }, box);
  root.insertBefore(back, root.querySelector('.toasts'));
  document.addEventListener('keydown', onKey, true);
  requestAnimationFrame(() => { const f = box.querySelector('.modal-body input') || box.querySelector('.modal-actions .btn-primary') || box.querySelector('.modal-actions .btn') || box.querySelector('button'); if (f) { try { f.focus({ preventScroll: true }); } catch (e) { /* not focusable */ } } });
  return close;
}
/** ask({ title, text, yes = 'Confirm', no = 'Cancel', danger }) -> Promise<boolean>. The in-page replacement for a confirm dialog. */
export function ask({ title, text = null, yes = 'Confirm', no = 'Cancel', danger = false, body = null } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    modal({ title, body: body || (text ? h('p', text) : null), onClose: () => resolve(answer), actions: [{ label: no, kind: 'ghost' }, { label: yes, kind: danger ? 'danger' : 'primary', onClick: () => { answer = true; } }] });
  });
}

/**
 * makeCtx({ state, params, nav, refresh, changed, showroom }) -> the ctx handed to screen.render.
 * The shell (js/main.js) and the dev harness both build ctx with this, so screens behave the same in both.
 */
export function makeCtx({ state, params = {}, nav = () => {}, refresh = () => {}, changed = () => {}, showroom = null } = {}) {
  const noShowroom = { show() {}, hide() {}, available: false };
  return { state, params, nav, refresh, changed, toast, modal, ask, showroom: showroom || noShowroom };
}

// ---------------------------------------------------------------------------------------------------------------------
export const ui = {
  page, card, grid, section, stat, table, tabs, btn, bar, rating, pill, money, date, logo, teamBadge, teamLogo, teamChip, flag, avatar, driver, person, actions, photo,
  slider, select, input, segmented, toggle, empty, kv, timeline, tooltip, note, steps, tyre, pos, icon,
  chart: { line: lineChart, bars: barChart, columns: columnChart, spark },
};
export { TEAMS, DRIVERS, teamById, driverById };
export default ui;
