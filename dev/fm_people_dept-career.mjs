#!/usr/bin/env node
// Headless career run with a people report (fm_people_dept): grids, seat changes, ages, staff, the junior ladder, invariants.
//   node dev/fm_people_dept-career.mjs --team haas --seasons 3 [--seed 26] [--hands-off] [--quiet] [--log]
import * as P from '../js/mgr/people.js';
import { runCareer } from '../tests/fm_people_dept-lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const QUIET = !!opt('quiet', false), SEASONS = +opt('seasons', 3) || 3;
const avg = (a) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1);
const t0 = Date.now();
const res = runCareer({ team: String(opt('team', 'haas')), seasons: SEASONS, seed: +opt('seed', 26) || 26, bg: String(opt('bg', 'racer')), handsOff: !!opt('hands-off', false), onGrid(state, g) {
  const nm = (id) => { const d = state.drivers[id]; return d ? `${d.last}${d.gen ? '*' : ''} ${P.age(state, d)}/${Math.round(d.rating.overall)}` : '-'; };
  if (!QUIET) {
    console.log(`\n--- ${state.season} grid (+ new in the seat, * generated, age/overall) ---`);
    for (const [id, t] of Object.entries(g.teams)) console.log(`  ${id.padEnd(12)} ${t.drivers.map((d) => (t.fresh.includes(d) ? '+' : ' ') + nm(d).padEnd(22)).join(' ')} res ${nm(t.reserve).padEnd(20)} acad ${t.academy.length}${id === state.teamId ? '  (player)' : ''}`);
  }
  const all = Object.values(state.drivers), by = {}, race = all.filter((d) => d.role === 'race');
  for (const d of all) if (d.series && d.role !== 'retired') by[d.series] = (by[d.series] || 0) + 1;
  const staff = Object.values(state.staff), act = staff.filter((p) => p.st === 'active'), sAges = act.map((p) => P.age(state, p));
  console.log(`  ${state.season}: seat changes ${g.changes}, rookies ${race.filter((d) => d.rookie).length}, generated on grid ${race.filter((d) => d.gen).length}, age avg ${avg(g.ages)} min ${Math.min(...g.ages)} max ${Math.max(...g.ages)}, overall avg ${avg(g.overall)} top ${Math.max(...g.overall).toFixed(1)} low ${Math.min(...g.overall).toFixed(1)} | drivers ${all.length} (retired ${all.filter((d) => d.role === 'retired').length}, gen ${all.filter((d) => d.gen).length}, free with licence ${all.filter((d) => d.role === 'free' && d.sl).length}) | ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')} | staff ${staff.length} (active ${act.length}, free ${staff.filter((p) => p.st === 'free').length}, gen ${staff.filter((p) => p.gen).length}) age avg ${avg(sAges)} max ${Math.max(...sAges)} | drivers ${JSON.stringify(state.drivers).length >> 10}K staff ${JSON.stringify(state.staff).length >> 10}K`);
} });
console.log(`\n${SEASONS} seasons in ${((Date.now() - t0) / 1000).toFixed(1)} s, save ${(res.bytes / 1024).toFixed(0)} KB`);
if (opt('log', false)) for (const l of (res.state.log || []).slice(-(+opt('log') || 80))) console.log('  ', JSON.stringify(l).slice(0, 220));
if (res.problems.length) { console.log(`PROBLEMS (${res.problems.length})`); for (const p of res.problems.slice(0, 40)) console.log('  ' + p); process.exit(1); }
console.log('No crashes, no broken invariants.');
