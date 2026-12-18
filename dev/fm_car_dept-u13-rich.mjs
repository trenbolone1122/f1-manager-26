// Update 13 (fm_car_dept): one team played from day one, by the routine manager or the well run policy.
// node dev/fm_car_dept-u13-rich.mjs <team> <seedFrom> <seedTo> <seasons> <routine|sharp>
import { career } from './fm_car_dept-run.mjs'; import { sharp } from './fm_car_dept-u13-sharp.mjs';
import * as C from '../js/mgr/car.js';
const [team = 'astonmartin', a = '1', b = '4', n = '6', how = 'sharp'] = process.argv.slice(2);
const rankOf = (p, id) => 1 + Object.keys(p).filter(x => p[x].pace > p[id].pace).length;
const rows = [];
for (let seed = +a; seed <= +b; seed++) {
  const r = []; let st = null;
  const res = career({ teamId: team, seasons: +n, seed, carPolicy: how === 'sharp' ? sharp : null, onSeason(state, row) {
    const p = C.gridPerf(state); const x = { rank: rankOf(p, team), gap: +((100 - p[team].pace) * 0.054).toFixed(2) };
    if (row) { st.end = x; st.pos = row.order.indexOf(team) + 1; r.push(st); } else st = { season: state.season, start: x };
    if (row && !r.length) { /* first season has no start snapshot */ }
  }, onWeek(state) { if (!st) st = { season: state.season, start: { rank: rankOf(C.gridPerf(state), team), gap: +((100 - C.gridPerf(state)[team].pace) * 0.054).toFixed(2) } }; } });
  rows.push(r);
  console.log(`seed ${seed} ${team} ${how}${res.dismissals ? ' (dismissed ' + res.dismissals + ')' : ''}: ` + r.map(s => `${s.season} car ${s.start.rank}>${s.end.rank} (${s.end.gap}s) P${s.pos}`).join('  '));
}
const N = rows.length; const first = rows.map(r => { const i = r.findIndex(s => s.end.rank <= 3); return i < 0 ? null : i + 1; });
console.log(`top 3 car by the end of season: ${first.filter(x => x != null).length} of ${N}; seasons taken ${first.map(x => x == null ? '-' : x).join(' ')}`);
console.log('mean car rank at season end: ' + rows[0].map((_, i) => (rows.reduce((s, r) => s + r[i].end.rank, 0) / N).toFixed(1)).join('  ') + '   mean gap: ' + rows[0].map((_, i) => (rows.reduce((s, r) => s + r[i].end.gap, 0) / N).toFixed(2)).join('  '));
