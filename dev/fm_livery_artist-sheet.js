// fm_livery_artist: contact sheet of race suits or team kit for several teams.
// Query: what=suit|kit  teams=a,b,c (default all)  w= h= (CSS px per canvas)  swap=slot:brand,..  di=0|1 (driver index)  colors= design=
import { TEAMS, teamById, driverById } from '../js/data/season.js';
import { defaultSlots } from '../js/livery-slots.js';
import { renderSuit, renderKit } from '../js/kit2d.js';
const Q = new URLSearchParams(location.search), what = Q.get('what') || 'suit';
const W = +(Q.get('w') || 300), H = +(Q.get('h') || 372), di = +(Q.get('di') || 0);
const ids = Q.get('teams') ? Q.get('teams').split(',') : TEAMS.map(t => t.id);
window.__errors = []; window.addEventListener('error', e => window.__errors.push(String(e.message)));
const GROUP = { title: ['sidepod', 'engineCover', 'rearWing', 'nose', 'frontWing', 'halo', 'mirror', 'suitChest', 'helmetVisor', 'garage', 'cap'] };
const jobs = [];
for (const id of ids) {
  const t = teamById[id], slots = defaultSlots(id);
  GROUP.all = Object.keys(slots);
  if (Q.get('swap')) for (const kv of Q.get('swap').split(',')) { const [k, v] = kv.split(':'); for (const s of GROUP[k] || [k]) slots[s] = v === 'none' ? null : v; }
  const livery = Object.assign({}, t.livery, { slots, rev: 1 });
  if (Q.get('colors')) { const c = Q.get('colors').split(',').map(x => '#' + x); livery.colors = { base: c[0], secondary: c[1], accent: c[2] }; }
  if (Q.get('design')) livery.design = Q.get('design');
  if (Q.get('partners')) livery.partners = Q.get('partners').split(',');
  const tv = Object.assign({}, t, { livery });
  const cell = document.createElement('div'); cell.className = 'cell';
  const cv = document.createElement('canvas'); cv.style.width = W + 'px'; cv.style.height = H + 'px'; cell.appendChild(cv);
  document.getElementById('grid').appendChild(cell);
  jobs.push(what === 'kit' ? renderKit(cv, tv) : renderSuit(cv, tv, driverById[t.drivers[di]]));
}
Promise.all(jobs).then(() => { window.__ready = true; });
