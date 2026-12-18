// Update 13 (fm_car_dept): a career saved in mid-season under the old car model, loaded (the re-rating comes in over two rounds)
// and played on to mid-season N times with different luck. Never writes the save.
// node dev/fm_car_dept-u13-mar26.mjs <save.json> <runs> <until round> <programme|routine>
//   programme: the car department starts nothing new for the player's team, only what is running finishes
//   routine:   the routine manager also runs the player's car department
import fs from 'node:fs';
import * as G from '../js/mgr/game.js'; import * as C from '../js/mgr/car.js'; import * as P from '../js/mgr/people.js'; import * as K from '../js/mgr/commercial.js';
const [file, runs = '20', until = '12', how = 'programme'] = process.argv.slice(2);
const raw = fs.readFileSync(file, 'utf8'); const j = JSON.parse(raw); const text = j.state ? JSON.stringify(j.state) : raw;
const look = (st, id) => { const p = C.gridPerf(st); const top = Math.max(...Object.values(p).map(x => x.pace)); return { rank: 1 + Object.keys(p).filter(x => p[x].pace > p[id].pace).length, gap: (top - p[id].pace) * 0.054 }; };
const rows = [];
for (let i = 1; i <= +runs; i++) {
  const st = G.deserialize(text); const me = st.teamId; st.rng.seed = (st.rng.seed + i * 7919) >>> 0;
  const manage = () => { for (const m of how === 'routine' ? [C, P, K] : [P, K]) if (typeof m.autoManage === 'function') m.autoManage(st); };
  const row = { load: look(st, me), rounds: {} }; let guard = 0, since = 0; manage();
  for (;;) {
    if (guard++ > 3000) throw new Error('stuck');
    const r = G.advance(st, { maxDays: 7 }); since += r.days || 0;
    if (since >= 7 || r.stop) { manage(); since = 0; }
    if (!r.stop) continue;
    if (r.stop === 'decision') { if (r.dismissed) throw new Error('dismissed'); for (const m of st.inbox) m.read = true; continue; }
    if (r.stop === 'weekend') {
      const w = G.weekend(st); const rec = { before: look(st, me) };
      for (const s of w.sessions) if (s.status !== 'done') { const out = G.simSession(st, s.id, { engine: 'fast' }); if (s.id === 'quali' || s.id === 'race') rec[s.id] = out.classification.filter(c => c.teamId === me).map(c => (c.status === 'FIN' || s.id === 'quali' ? c.pos : 'R')); }
      G.finishWeekend(st); rec.after = look(st, me);
      const t = G.standings(st).constructors; const k = t.findIndex(x => x.id === me); rec.pos = k + 1; rec.pts = t[k].points;
      row.rounds[st.round] = rec;
      if (st.round >= +until) break; continue;
    }
    throw new Error('unexpected stop ' + r.stop);
  }
  rows.push(row);
}
const first = Math.min(...Object.keys(rows[0].rounds).map(Number));
const hist = (a) => { const o = {}; for (const x of a) o[x] = (o[x] || 0) + 1; return Object.keys(o).sort((a, b) => (a === 'R') - (b === 'R') || a - b).map(k => `${k === 'R' ? 'retired' : 'P' + k}: ${o[k]}`).join('  '); };
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
console.log(`${file}: ${runs} runs to round ${until}, car department: ${how}`);
console.log(`on loading: car P${rows[0].load.rank} on pace, ${rows[0].load.gap.toFixed(2)} s a lap off the fastest`);
for (const rd of [...new Set([first, first + 1, +until])]) {
  const R = rows.map(r => r.rounds[rd]); if (!R[0]) continue;
  console.log(`round ${rd}:`);
  console.log(`  car on pace going in ${hist(R.map(r => r.before.rank))}, mean ${mean(R.map(r => r.before.gap)).toFixed(2)} s off; after the round ${hist(R.map(r => r.after.rank))}, mean ${mean(R.map(r => r.after.gap)).toFixed(2)} s off`);
  console.log(`  qualifying, both cars: ${hist(R.flatMap(r => r.quali))} (mean ${mean(R.flatMap(r => r.quali)).toFixed(1)})`);
  console.log(`  race, both cars: ${hist(R.flatMap(r => r.race))}`);
  console.log(`  constructors after the round: ${hist(R.map(r => r.pos))}, mean ${mean(R.map(r => r.pts)).toFixed(0)} points`);
}
