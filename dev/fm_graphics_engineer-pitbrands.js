// Dev only (fm_graphics_engineer): the pit brand atlas on its own, to check every logo cell. Query: q=low|med|high,
// team=<id>&slots=crewSuit:brand,... (the player team's choices). Hook: window.__ready, window.__info
import { TEAMS } from '../js/data/season.js';
import { buildSignAtlas } from '../js/scenery/signs.js';
import { buildPitBrandAtlas, PIT_SLOTS } from '../js/scenery/pitbrands.js';
import { pitBrandInputs } from '../js/race/pitcrew.js';

const q = new URLSearchParams(location.search), quality = q.get('q') || 'high';
window.__errors = [];
window.addEventListener('error', e => window.__errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason && e.reason.stack || e.reason)));
const teams = {};
if (q.get('slots')) {
  const t = TEAMS.find(x => x.id === (q.get('team') || 'ferrari')), slots = {};
  for (const part of q.get('slots').split(',')) { const [k, v] = part.split(':'); if (k) slots[k] = !v || v === 'none' ? null : v; }
  teams[t.id] = Object.assign({}, t, { livery: Object.assign({}, t.livery, { slots }) });
}
const signs = await buildSignAtlas(quality, 1);
const inp = pitBrandInputs(teams);
const atlas = await buildPitBrandAtlas({ teams: inp.teamsHere, slots: inp.slotsOf, surfaces: inp.surfaces, signs, quality });
document.body.appendChild(atlas.canvas);
window.__info = { size: [atlas.width, atlas.height], cells: atlas.cells, teams: inp.teamsHere.map((t, i) => t.id + ' ' + PIT_SLOTS.map(n => n + '=' + (atlas.brand(i, n) || '-')).join(' ')) };
window.__ready = true;
