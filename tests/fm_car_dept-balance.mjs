// fm_car_dept: balance run. node tests/fm_car_dept-balance.mjs [seasons=3] [team=haas] [seed=26]
// Prints each team's car pace at the start and the end of every season, the engine makers, and checks the long-run rules.
import assert from 'node:assert/strict';
import { career } from '../dev/fm_car_dept-run.mjs';
import * as C from '../js/mgr/car.js';
import * as S from '../js/mgr/services.js';
import { TEAMS } from '../js/data/season.js';

const N = +process.argv[2] || 3; const TEAM = process.argv[3] || 'haas'; const SEED = +process.argv[4] || 26;
const ids = TEAMS.map(t => t.id); const col = (s, n = 6) => String(s).padStart(n);
const rows = []; let startPerf = null; const leaders = []; const stats = { spread: [], top3: [], pinned: 0, relMin: 100, relMax: 0 };
console.log(`${N} seasons, player ${TEAM}, seed ${SEED}`);
console.log('season      ' + ids.map(id => col(id.slice(0, 5))).join('') + '  spread  engines (power)');
const t0 = Date.now();
const out = career({ teamId: TEAM, seasons: N, seed: SEED, onSeason(state, row) {
  const perf = C.gridPerf(state);
  const eng = C.engineList(state).filter(e => e.status === 'supplier').map(e => `${e.id.slice(0, 4)} ${e.perf.power.toFixed(0)}/${e.perf.reliability.toFixed(0)}x${e.teams.length}`).join(' ');
  const paces = ids.map(id => perf[id].pace); const spread = Math.max(...paces) - Math.min(...paces);
  console.log(`${state.season} ${row ? 'end  ' : 'start'}  ` + ids.map(id => col(perf[id].pace.toFixed(1))).join('') + col(spread.toFixed(1), 8) + '  ' + eng + (row ? '' : `  regs ${state.regs.next} ${state.regs.kind}`));
  if (row) {
    rows.push({ season: state.season, perf, order: row.order });
    leaders.push(ids.reduce((a, id) => (perf[id].pace > perf[a].pace ? id : a), ids[0]));
    stats.spread.push(spread);
    for (const id of ids) { const p = perf[id]; stats.relMin = Math.min(stats.relMin, p.reliability); stats.relMax = Math.max(stats.relMax, p.reliability);
      for (const k of ['tyreWear', 'reliability']) if (p[k] >= 99.9) stats.pinned++;
      for (const k of ['pace', 'aero', 'power', 'tyreWear', 'reliability']) assert.ok(Number.isFinite(p[k]) && p[k] > 20 && p[k] <= 100, `${id}.${k} = ${p[k]} in ${state.season}`); }
  }
} });
const state = out.state;
console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s, save ${(out.seasons[out.seasons.length - 1].bytes / 1024).toFixed(0)} KB, dismissals ${out.dismissals}`);
console.log('\nconstructors order by season:');
for (const r of rows) console.log(`  ${r.season}  ${r.order.map(id => id.slice(0, 4)).join(' ')}`);
console.log('\nreliability / tyre wear / aero / power at the end:');
for (const id of ids) { const p = rows[rows.length - 1].perf[id]; const f = state.teams[id].facilities; console.log(`  ${id.padEnd(12)} pace ${col(p.pace.toFixed(1))} aero ${col(p.aero.toFixed(1))} power ${col(p.power.toFixed(1))} tyre ${col(p.tyreWear.toFixed(1))} rel ${col(p.reliability.toFixed(1))}  engine ${state.teams[id].engine.supplier}${state.teams[id].engine.works ? ' (works)' : ''}  facilities ${Object.values(f).map(x => x.level).join('')}`); }
const counts = {}; for (const l of leaders) counts[l] = (counts[l] || 0) + 1;
console.log('\nfastest car at season end:', Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '));
let run = 1, best = 1; for (let i = 1; i < leaders.length; i++) { run = leaders[i] === leaders[i - 1] ? run + 1 : 1; best = Math.max(best, run); }
console.log(`longest run as fastest car: ${best} seasons; spread min ${Math.min(...stats.spread).toFixed(1)} max ${Math.max(...stats.spread).toFixed(1)}; reliability range ${stats.relMin.toFixed(0)}..${stats.relMax.toFixed(0)}; pinned stats ${stats.pinned}`);
console.log('makers in F1 at the end:', C.engineList(state).filter(e => e.status === 'supplier').map(e => e.name).join(', '));
if (N >= 20) {
  assert.ok(best <= 8, `one team was fastest ${best} seasons running`);
  assert.ok(Object.keys(counts).length >= 4, 'fewer than four different teams built the fastest car');
  assert.ok(Math.max(...stats.spread.slice(3)) < 40, 'the field spread ran away');
  assert.ok(Math.min(...stats.spread.slice(3)) > 6, 'the field collapsed into one lap time');
  assert.ok(out.seasons[out.seasons.length - 1].bytes < 1.5e6, 'save over 1.5 MB');
}
console.log('ok');
