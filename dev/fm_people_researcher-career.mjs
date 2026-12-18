// Dev tool: build end-of-2025 Formula 1 career totals from saved Wikipedia revisions.
// Inputs: Template:F1stat (rev 1337252234, 8 Feb 2026, "updated for the 2025 Abu Dhabi Grand Prix") and
// List of Formula One drivers (rev 1340438493, 25 Feb 2026). Output: dev/fm_people_researcher-career.json
import { readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('./fm_people_researcher-wiki/', import.meta.url);
const tpl = readFileSync(new URL('Template_F1stat_rev1337252234.txt', dir), 'utf8');
const list = readFileSync(new URL('List_of_Formula_One_drivers_rev1340438493.txt', dir), 'utf8');
const { DRIVERS } = await import('../js/data/season.js');
const { JUNIORS } = await import('../js/data/world.js');

const stat = {};
for (const m of tpl.matchAll(/\| ([A-Z]{3}) = \{\{safesubst:<noinclude \/>#switch: \{\{\{2\|\}\}\}\n([\s\S]*?)\n\}\}/g)) {
  const o = {};
  for (const l of m[2].split('\n')) { const k = l.match(/\| (\w+)\s*= (.*)$/); if (k) o[k[1]] = k[2].trim(); }
  stat[m[1]] = o;
}
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/[^A-Za-z ]/g, '').toLowerCase().trim();
const rows = {};
const table = list.slice(list.indexOf('==Drivers'), list.indexOf('==By country'));
for (const row of table.split('\n|-')) {
  const cells = row.split('\n').filter((l) => l.startsWith('|') && !l.startsWith('|+') && !l.startsWith('|}'));
  if (cells.length < 11) continue;
  const n = cells[0];
  let name = null;
  const sn = n.match(/\{\{sortname\|([^|}]+)\|([^|}]+)/); if (sn) name = `${sn[1]} ${sn[2]}`;
  if (!name) { const l = n.match(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/); if (l) name = l[1].replace(/ \(.*\)$/, ''); }
  if (!name) continue;
  const val = (c) => {
    let v = c.replace(/^\|(?:[^|{}\[\]]*\|)?/, '');
    const f = v.match(/\{\{F1stat\|([A-Z]{3})\|(\w+)\}\}/i); if (f) return stat[f[1]]?.[f[2]];
    v = v.replace(/\{\{efn[^}]*\}\}/g, '').replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, '');
    const s = v.match(/\{\{sort\|[^|]*\|([^}<]*)/); if (s) v = s[1];
    return v.replace(/<br.*$/, '').trim();
  };
  const [, , seasons, titles, entries, starts, poles, wins, podiums, fl, pts] = cells.map(val);
  rows[norm(name)] = { name, seasons, titles, entries, starts, poles, wins, podiums, fastestLaps: fl, points: pts };
}
const num = (x) => { const v = Number(String(x).replace(/[^0-9.]/g, '')); if (!Number.isFinite(v) || String(x).trim() === '') throw new Error('bad number ' + x); return v; };
const pick = (r) => ({ starts: num(r.starts), wins: num(r.wins), podiums: num(r.podiums), poles: num(r.poles), fastestLaps: num(r.fastestLaps), titles: num(r.titles), points: num(r.points), entries: num(r.entries) });
const find = (first, last) => rows[norm(`${first} ${last}`)] || rows[norm(`${last} ${first}`)] || rows[norm(`${first} ${last} Jr`)];
const out = { drivers: {}, juniors: {}, missing: [] };
for (const d of DRIVERS) {
  const r = find(d.first, d.last);
  if (r) out.drivers[d.id] = pick(r); else { out.missing.push(d.id); out.drivers[d.id] = { starts: 0, wins: 0, podiums: 0, poles: 0, fastestLaps: 0, titles: 0, points: 0, entries: 0 }; }
}
for (const j of JUNIORS) { const r = find(j.first, j.last); if (r) out.juniors[j.id] = { ...pick(r), _name: r.name, _seasons: r.seasons.replace(/\{\{F1\|(\d+)\}\}/g, '$1') }; }
writeFileSync(new URL('./fm_people_researcher-career.json', import.meta.url), JSON.stringify(out, null, 1));
console.log('list rows', Object.keys(rows).length, 'template codes', Object.keys(stat).length);
console.log('season.js drivers not in list (zero rows):', out.missing.join(' '));
for (const [k, v] of Object.entries(out.drivers)) console.log(k.padEnd(12), JSON.stringify(v));
console.log('--- juniors with F1 entries');
for (const [k, v] of Object.entries(out.juniors)) console.log(k.padEnd(14), v._name, '|', v._seasons, '|', JSON.stringify({ ...v, _name: undefined, _seasons: undefined }));
