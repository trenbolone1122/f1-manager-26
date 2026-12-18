// Checks the TIES block in docs/driver-ties.md against season.js and world.js ids
import fs from 'node:fs';
import { DRIVERS, TEAMS } from '../js/data/season.js';
import { JUNIORS } from '../js/data/world.js';
const md = fs.readFileSync(new URL('../docs/driver-ties.md', import.meta.url), 'utf8');
const js = md.match(/```js\n([\s\S]*?)```/)[1].replace('export const TIES', 'const TIES') + '\nreturn TIES;';
const TIES = new Function(js)();
const ids = new Set([...DRIVERS.map(d => d.id), ...JUNIORS.map(j => j.id)]);
const teams = new Set(TEAMS.map(t => t.id));
const kinds = new Set(['loan', 'academy', 'graduate', 'reserve', 'management', 'manufacturer', 'customer']);
let bad = 0;
for (const t of TIES) {
  const errs = [];
  if (!ids.has(t.driver)) errs.push('driver');
  if (!teams.has(t.team)) errs.push('team');
  if (!kinds.has(t.kind)) errs.push('kind');
  if (!(t.since === null || Number.isInteger(t.since))) errs.push('since');
  if (!(t.until === null || Number.isInteger(t.until))) errs.push('until');
  if (!/^https:\/\//.test(t.source)) errs.push('source');
  if (!t.note || /[\u2013\u2014!]/.test(t.note)) errs.push('note');
  if (Object.keys(t).join() !== 'driver,team,kind,since,until,note,source') errs.push('shape');
  if (errs.length) { bad++; console.log('BAD', t.driver, t.team, errs.join(' ')); }
}
// every driver id used in the tables must exist too
const rows = [...md.matchAll(/^\| ([a-z-]+) \|/gm)].map(m => m[1]).filter(x => !['kind','loan','academy','graduate','reserve','management','manufacturer','customer'].includes(x));
for (const r of new Set(rows)) if (!ids.has(r)) { bad++; console.log('BAD table id', r); }
const live = TIES.filter(t => t.until === null);
console.log(bad ? 'FAILED' : 'OK', 'ties', TIES.length, 'live', live.length, 'ended', TIES.length - live.length);
if (/[\u2013\u2014]/.test(md) || /[a-z]!/.test(md)) console.log('COPY: dash or exclamation found');
