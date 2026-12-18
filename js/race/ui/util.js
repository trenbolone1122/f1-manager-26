// F1 Manager 26 race HUD: shared helpers (fm_race_hud_builder). DOM only, no Three.js.
import { driverById, teamById } from '../../data/season.js';
import { TEAM_LOGO, FLAG, DRIVER_PHOTO, F1_LOGO_WHITE, resolveAsset } from '../../data/assets.js';
import * as LS from '../../livery-slots.js';          // teamBadge is read off the namespace: the HUD still loads while that export is missing

/** Mark for a team with no logo file: its code on its own colours. Used only when livery-slots has no teamBadge for it. */
function monogram(code, color, color2) {
  const hex = (c, d) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c || '') ? c : d);
  const bg = hex(color, '#8e8ea0'), ac = hex(color2, '#ffffff');
  const n = parseInt(bg.length === 4 ? bg.slice(1).replace(/./g, '$&$&') : bg.slice(1), 16);
  const lum = (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255;
  const tx = String(code || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><clipPath id="m"><rect x="2" y="2" width="60" height="60" rx="14"/></clipPath></defs><g clip-path="url(#m)"><rect width="64" height="64" fill="${bg}"/><rect y="51" width="64" height="13" fill="${ac}"/></g><text x="32" y="${tx.length > 2 ? 37 : 39}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="${tx.length > 2 ? 21 : 26}" fill="${lum > 0.6 ? '#101014' : '#ffffff'}">${tx}</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
/**
 * Logo of a team as the session shows it: the file of its logo key (a look such as 'alpine-gucci'), else the file of its id.
 * A team with no file (a founded one) gets teamBadge from livery-slots, and a monogram of its code if that gives nothing.
 */
function teamLogo(id, t, code) {
  const file = (t.logo && TEAM_LOGO[t.logo]) || TEAM_LOGO[id];
  if (file) return resolveAsset(file);
  if (typeof LS.teamBadge === 'function') { try { const b = LS.teamBadge({ id, ...t }); if (typeof b === 'string' && b) return resolveAsset(b); } catch (e) { /* the monogram below */ } }
  return code ? monogram(code, t.color, t.color2) : null;
}

export const COMPOUND = {
  S: { id: 'S', name: 'Soft', color: '#ff3333', slick: true },
  M: { id: 'M', name: 'Medium', color: '#ffd400', slick: true },
  H: { id: 'H', name: 'Hard', color: '#f4f4f4', slick: true },
  I: { id: 'I', name: 'Intermediate', color: '#3ecf5a', slick: false },
  W: { id: 'W', name: 'Wet', color: '#2d7dff', slick: false },
};
export const COMPOUND_ORDER = ['S', 'M', 'H', 'I', 'W'];
export const compound = (c) => COMPOUND[c] || COMPOUND.M;

export const PACE = [
  { id: 'attack', label: 'Attack', short: 'ATK', note: 'Fastest, heavy on tyres and fuel' },
  { id: 'push', label: 'Push', short: 'PSH', note: 'Quick, more tyre wear' },
  { id: 'balanced', label: 'Balanced', short: 'BAL', note: 'Standard race pace' },
  { id: 'conserve', label: 'Conserve', short: 'CON', note: 'Saves tyres and fuel' },
];
export const ENERGY = [
  { id: 'overtake', label: 'Overtake', short: 'OVT', note: 'Full deployment, drains the battery' },
  { id: 'balanced', label: 'Balanced', short: 'BAL', note: 'Deploy and harvest in balance' },
  { id: 'harvest', label: 'Harvest', short: 'HRV', note: 'Charges the battery, slower on straights' },
];
export const INSTRUCTIONS = [
  { id: 'defend', label: 'Defend', note: 'Hold position against the car behind' },
  { id: 'noFight', label: 'Do not fight', note: 'Let faster cars go, save time' },
  { id: 'kerbs', label: 'Use kerbs', note: 'Quicker, more tyre wear and track limits risk' },
  { id: 'liftCoast', label: 'Lift and coast', note: 'Saves fuel and brakes' },
];
export const ORDERS = [
  { id: 'free', label: 'Free to race', short: 'Free' },
  { id: 'hold', label: 'Hold position', short: 'Hold' },
  { id: 'swap', label: 'Swap cars', short: 'Swap' },
];
export const CAMERAS = [
  { id: 'auto', label: 'Auto' }, { id: 'tv', label: 'TV' }, { id: 'chase', label: 'Chase' },
  { id: 'onboard', label: 'Onboard' }, { id: 'heli', label: 'Heli' }, { id: 'pit', label: 'Pit' },
];
export const SPEEDS = [1, 2, 4, 8, 16];
export const SESSION_LABEL = { race: 'Race', sprint: 'Sprint', quali: 'Qualifying', sprintQuali: 'Sprint Qualifying', practice: 'Practice' };

// ---------------------------------------------------------------- dom
export function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
export function setText(n, v) { if (n && n._v !== v) { n.textContent = v; n._v = v; } }
export function setHTML(n, v) { if (n && n._h !== v) { n.innerHTML = v; n._h = v; } }
export function setCls(n, v) { if (n && n._c !== v) { n.className = v; n._c = v; } }
export function setVar(n, name, v) { const k = '_' + name; if (n && n[k] !== v) { n.style.setProperty(name, v); n[k] = v; } }
export function setHidden(n, v) { v = !!v; if (n && n._hd !== v) { n.hidden = v; n._hd = v; } }
export function setAttr(n, name, v) { const k = '_a' + name; if (n && n[k] !== v) { if (v == null || v === false) n.removeAttribute(name); else n.setAttribute(name, v === true ? '' : v); n[k] = v; } }
export function toggle(n, cls, on) { on = !!on; const k = '_t' + cls; if (n && n[k] !== on) { n.classList.toggle(cls, on); n[k] = on; } }
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Delegated click: handler(target element matching selector, event). Returns an unsubscribe function. */
export function on(root, type, selector, handler) {
  const fn = (e) => { const t = e.target.closest ? e.target.closest(selector) : null; if (t && root.contains(t)) handler(t, e); };
  root.addEventListener(type, fn);
  return () => root.removeEventListener(type, fn);
}

// ---------------------------------------------------------------- formatting
const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
/** 83.4567 -> "1:23.456" */
export function fmtLap(t, dec = 3) {
  if (t == null || !isFinite(t) || t <= 0) return '';
  const scale = Math.pow(10, dec); const total = Math.floor(t * scale + 1e-6) / scale;
  const m = Math.floor(total / 60), s = total - m * 60;
  return m ? m + ':' + (s < 10 ? '0' : '') + s.toFixed(dec) : s.toFixed(dec);
}
export function fmtRaceTime(t) {
  if (t == null || !isFinite(t)) return '';
  const h = Math.floor(t / 3600), m = Math.floor((t - h * 3600) / 60), s = t - h * 3600 - m * 60;
  return (h ? h + ':' + pad2(m) : m) + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
}
export function fmtClock(t) { t = Math.max(0, Math.ceil(t || 0)); return Math.floor(t / 60) + ':' + pad2(t % 60); }
/** Tower gap: "+1.2" under a minute, "+1:02.3" above, strings (laps down) as they come. */
export function fmtGap(v, dec = 1) {
  if (v == null || v === '') return '';
  if (typeof v === 'string') return v;
  if (!isFinite(v)) return '';
  const a = Math.abs(v); const sign = v < 0 ? '-' : '+';
  if (a >= 60) { const m = Math.floor(a / 60), s = a - m * 60; return sign + m + ':' + (s < 10 ? '0' : '') + s.toFixed(dec); }
  return sign + a.toFixed(dec);
}
export const pct = (x) => Math.round(Math.max(0, Math.min(1, x || 0)) * 100);
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

// ---------------------------------------------------------------- people and teams
/** Lookup built from the session config, with season.js as the fallback so a missing entry never breaks a row. */
// Session data can come from a save made on another device, so nothing from it goes into markup as is: fields with a
// fixed format are reduced to that format here, free text is escaped where it is written (esc()).
const safeCode = (s) => String(s == null ? '' : s).toUpperCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 4);
const safeNum = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : String(n == null ? '' : n).replace(/[^0-9]/g, '').slice(0, 3));
export const safeColor = (c, d = '#8e8ea0') => (typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.trim()) ? c.trim() : d);
const safeUrl = (u) => (typeof u === 'string' ? u.replace(/["'<>`\s]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')) : null);

export function createDirectory(config) {
  const drivers = (config && config.drivers) || {}; const teams = (config && config.teams) || {};
  const dCache = new Map(), tCache = new Map();
  function driver(id) {
    if (dCache.has(id)) return dCache.get(id);
    const d = drivers[id] || driverById[id] || {};
    const last = d.last || d.name || id || '';
    const out = { id, first: d.first || '', last, code: safeCode(d.code || String(last).slice(0, 3)), num: safeNum(d.num != null ? d.num : (d.number != null ? d.number : '')), cc: d.cc || '',
      photo: DRIVER_PHOTO[id] ? resolveAsset(DRIVER_PHOTO[id]) : null, flag: d.cc && FLAG[d.cc] ? resolveAsset(FLAG[d.cc]) : null };
    dCache.set(id, out); return out;
  }
  function team(id) {
    if (tCache.has(id)) return tCache.get(id);
    const t = teams[id] || teamById[id] || {};
    const name = t.name || id || '', short = t.short || t.name || id || '';
    const code = String(t.code || String(short).replace(/[^A-Za-z0-9]/g, '').slice(0, 3)).toUpperCase();
    const out = { id, name, short, code: safeCode(code), color: safeColor(t.color), logo: safeUrl(teamLogo(id, t, code)) };
    tCache.set(id, out); return out;
  }
  return { driver, team, f1Logo: resolveAsset(F1_LOGO_WHITE) };
}

/** Tyre disc: coloured ring with the compound letter, Pirelli style. */
export function tyreHTML(c, extra = '') { const k = compound(c); return `<span class="rc-ty ${extra}" data-c="${k.id}" style="--tc:${k.color}"><b>${k.id}</b></span>`; }
export function setTyre(n, c) { if (n && n._ty !== c) { const k = compound(c); n.dataset.c = k.id; n.style.setProperty('--tc', k.color); n.firstChild.textContent = k.id; n._ty = c; } }

/** Readable ink on a team colour. */
export function inkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return '#fff';
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#0b0b0f' : '#fff';
}

export const ICON = {
  panels: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v7h14V6H5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="2.4" rx="1"/><rect x="3" y="10.8" width="18" height="2.4" rx="1"/><rect x="3" y="16.6" width="18" height="2.4" rx="1"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg>',
  up: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1.5l4 6H1z"/></svg>',
  down: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 8.5l4-6H1z"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10a2 2 0 0 1 2 2v1.5l4-2.5v8l-4-2.5V15a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/></svg>',
  radio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a8 8 0 0 0-8 8v5a3 3 0 0 0 3 3h1v-7H6v-1a6 6 0 0 1 12 0v1h-2v7h1a3 3 0 0 0 3-3v-5a8 8 0 0 0-8-8z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z"/></svg>',
  rain: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 15a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 7.5 3.8 3.8 0 0 1 17.5 15z"/><path d="M8 18l-1 3M12.5 18l-1 3M17 18l-1 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/></svg>',
  sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
  cloud: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5 3.8 3.8 0 0 1 17.5 18z"/></svg>',
  strategy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="9" height="4" rx="1"/><rect x="13" y="5" width="8" height="4" rx="1" opacity=".55"/><rect x="3" y="11" width="5" height="4" rx="1" opacity=".55"/><rect x="9" y="11" width="12" height="4" rx="1"/><rect x="3" y="17" width="12" height="2.4" rx="1" opacity=".35"/></svg>',
  warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 17.5H2z" /><path d="M12 10v5M12 17.4v.2" stroke="#0b0b0f" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>',
};

// Sector state from the model: 0 set, 1 personal best, 2 best of the session (older fixtures use '', 'pb', 'sb').
export const secClass = (v) => (v === 2 || v === 'sb' ? 'sb' : v === 1 || v === 'pb' ? 'pb' : 'done');
