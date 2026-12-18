// Update 13 (fm_car_dept): a saved career played on N times with different luck. Never writes the save.
// node dev/fm_car_dept-u13-his.mjs <save.json> <runs> <seasons> <routine|sharp>
import fs from 'node:fs';
import * as G from '../js/mgr/game.js'; import * as C from '../js/mgr/car.js';
import { career } from './fm_car_dept-run.mjs'; import { sharp } from './fm_car_dept-u13-sharp.mjs';
const [file, runs = '20', n = '2', how = 'routine'] = process.argv.slice(2);
const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw); const text = j.state ? JSON.stringify(j.state) : raw;
const rankOf = (p, id) => 1 + Object.keys(p).filter(x => p[x].pace > p[id].pace).length;
const rows = [];
for (let i = 1; i <= +runs; i++) {
  const state = G.deserialize(text); const team = state.teamId; state.rng.seed = (state.rng.seed + i * 7919) >>> 0;
  const r = []; let start = { rank: rankOf(C.gridPerf(state), team), gap: +((100 - C.gridPerf(state)[team].pace) * 0.054).toFixed(2) };
  const res = career({ from: state, seasons: +n, carPolicy: how === 'sharp' ? sharp : null, onSeason(st, row) {
    const p = C.gridPerf(st); const x = { rank: rankOf(p, team), gap: +((100 - p[team].pace) * 0.054).toFixed(2) };
    if (row) r.push({ season: st.season, start, end: x, pos: row.order.indexOf(team) + 1, pts: (row.sum.table.constructors.find(c => c.id === team) || {}).points }); else start = x;
  } });
  rows.push(r);
  console.log(`run ${i}${res.dismissals ? ' (dismissed)' : ''}: ` + r.map(s => `${s.season} car ${s.start.rank}>${s.end.rank} (${s.start.gap}s > ${s.end.gap}s) finished P${s.pos}`).join('   '));
}
const hist = (a) => { const o = {}; for (const x of a) o[x] = (o[x] || 0) + 1; return Object.keys(o).map(Number).sort((a, b) => a - b).map(k => `P${k}: ${o[k]}`).join('  '); };
rows[0].forEach((_, i) => {
  console.log(`${rows[0][i].season}: championship ${hist(rows.map(r => r[i].pos))}`);
  console.log(`      car on pace, first day ${hist(rows.map(r => r[i].start.rank))} | last day ${hist(rows.map(r => r[i].end.rank))}`);
  console.log(`      mean gap to the best car: first day ${(rows.reduce((s, r) => s + r[i].start.gap, 0) / rows.length).toFixed(2)} s, last day ${(rows.reduce((s, r) => s + r[i].end.gap, 0) / rows.length).toFixed(2)} s`);
});
