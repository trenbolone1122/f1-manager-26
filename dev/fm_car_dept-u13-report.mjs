// Update 13 (fm_car_dept): distribution report from dev/fm_car_dept-u13-stats.mjs output. node dev/fm_car_dept-u13-report.mjs <stats.json>
import fs from 'node:fs';
const runs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')); const SEC = 0.054;
const rankOf = (g) => { const ids = Object.keys(g).sort((a, b) => g[b].pace - g[a].pace); return Object.fromEntries(ids.map((id, i) => [id, i + 1])); };
const hist = (arr) => { const h = {}; for (const x of arr) h[x] = (h[x] || 0) + 1; return Object.keys(h).map(Number).sort((a, b) => a - b).map(k => `${k > 0 ? '+' : ''}${k}: ${(100 * h[k] / arr.length).toFixed(0)}%`).join('  '); };
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length); const pct = (a, f) => (100 * a.filter(f).length / Math.max(1, a.length)).toFixed(0) + '%';
const winter = [], season = [], yearly = [], spread = {}, winRel = { back: [], mid: [], front: [] }, seaRel = { back: [], mid: [], front: [] };
const podium = [];
for (const r of runs) {
  let prevEnd = null; const first = {};
  r.seasons.forEach((s, i) => {
    const rs = rankOf(s.start), re = rankOf(s.end);
    const paces = Object.values(s.start).map(x => x.pace); (spread[i] = spread[i] || []).push((Math.max(...paces) - Math.min(...paces)) * SEC);
    for (const id in s.end) {
      season.push(rs[id] - re[id]);
      const grp = rs[id] >= 9 ? 'back' : rs[id] >= 5 ? 'mid' : 'front';
      seaRel[grp].push((s.end[id].pace - s.start[id].pace));
      if (prevEnd) { const rp = rankOf(prevEnd); winter.push(rp[id] - rs[id]); const g2 = rp[id] >= 9 ? 'back' : rp[id] >= 5 ? 'mid' : 'front'; winRel[g2].push(s.start[id].pace - prevEnd[id].pace); yearly.push(rp[id] - re[id]); }
    }
    prevEnd = s.end;
  });
  // back to podium pace: teams ranked 8th or lower on day one; first season end with a top 3 car
  const d1 = rankOf(r.seasons[0].start);
  for (const id in d1) if (d1[id] >= 8) { let hit = null; r.seasons.forEach((s, i) => { if (hit == null && rankOf(s.end)[id] <= 3) hit = i + 1; }); podium.push({ id, hit, fac: r.seasons[r.seasons.length - 1].end[id].fac }); }
}
console.log(`${runs.length} careers, ${runs[0].seasons.length} seasons each`);
console.log('places gained (+) or lost (-) on pace over a winter (end of season -> first day of the next):\n ', hist(winter), `\n  no move ${pct(winter, x => x === 0)}, 1 or 2 ${pct(winter, x => Math.abs(x) >= 1 && Math.abs(x) <= 2)}, 3 or more ${pct(winter, x => Math.abs(x) >= 3)}`);
console.log('places gained or lost on pace inside a season:\n ', hist(season), `\n  3 or more ${pct(season, x => Math.abs(x) >= 3)}`);
console.log('places gained or lost end of season to end of next:\n ', hist(yearly), `\n  3 or more ${pct(yearly, x => Math.abs(x) >= 3)}`);
for (const g of ['front', 'mid', 'back']) console.log(`pace change against the fastest car, ${g}: winter mean ${mean(winRel[g]).toFixed(1)} (best ${Math.max(...winRel[g]).toFixed(1)}, worst ${Math.min(...winRel[g]).toFixed(1)}) points; in season mean ${mean(seaRel[g]).toFixed(1)} (best ${Math.max(...seaRel[g]).toFixed(1)}, worst ${Math.min(...seaRel[g]).toFixed(1)})`);
console.log('spread first to last, seconds a lap at the start of each season:', Object.keys(spread).map(i => `${2026 + +i}: ${mean(spread[i]).toFixed(2)} (${Math.min(...spread[i]).toFixed(2)} to ${Math.max(...spread[i]).toFixed(2)})`).join('  '));
const hits = podium.filter(p => p.hit != null);
console.log(`teams 8th or lower on day one that built a top 3 car within ${runs[0].seasons.length} seasons: ${hits.length} of ${podium.length}; seasons taken: ${hist(hits.map(p => p.hit))}`);
const by = {}; for (const p of podium) { by[p.id] = by[p.id] || { n: 0, hit: 0, t: 0 }; by[p.id].n++; if (p.hit != null) { by[p.id].hit++; by[p.id].t += p.hit; } }
console.log('  by team:', Object.entries(by).map(([id, x]) => `${id} ${x.hit}/${x.n}${x.hit ? ` (mean ${(x.t / x.hit).toFixed(1)} seasons)` : ''}`).join(', '));
// ---- update 13 extras: grid by season, chassis choices, units, outlook accuracy ----
if (runs[0].seasons[0].choices) {
  const ids = Object.keys(runs[0].seasons[0].end); const nS = runs[0].seasons.length;
  const gapOf = (g, id) => (Math.max(...Object.values(g).map(x => x.pace)) - g[id].pace) * SEC;
  console.log('\nmean place on pace at the start of each season (gap to the best in seconds):');
  for (const id of ids) console.log('  ' + id.padEnd(12), Array.from({ length: nS }, (_, i) => { const rk = runs.map(r => rankOf(r.seasons[i].start)[id]); const gp = runs.map(r => gapOf(r.seasons[i].start, id)); return `${mean(rk).toFixed(1)} (${mean(gp).toFixed(2)})`; }).join('  '));
  const pick = { carry: 0, evolution: 0, concept: 0 }, pickReset = { carry: 0, evolution: 0, concept: 0 }; let bs = 0, n = 0, nR = 0; const byTeam = {};
  for (const r of runs) r.seasons.forEach((s, i) => { const nextReset = r.seasons[i + 1] ? r.seasons[i + 1].reset : (s.season + 1 === 2030); for (const id of ids) { if (id === r.team) continue; const c = s.choices[id]; if (nextReset) { pickReset[c.chassis]++; nR++; } else { pick[c.chassis]++; n++; } if (c.bspec) bs++; const b = byTeam[id] = byTeam[id] || { carry: 0, evolution: 0, concept: 0, bspec: 0, n: 0 }; b[c.chassis]++; b.n++; if (c.bspec) b.bspec++; } });
  console.log(`\nAI chassis choice for next year, ordinary winters (${n} team seasons): ` + Object.entries(pick).map(([k, v]) => `${k} ${(100 * v / n).toFixed(0)}%`).join(', '));
  if (nR) console.log(`  before a rules reset (${nR}): ` + Object.entries(pickReset).map(([k, v]) => `${k} ${(100 * v / nR).toFixed(0)}%`).join(', '));
  console.log(`  B specification: ${bs} in ${n + nR} team seasons (${(100 * bs / (n + nR)).toFixed(0)}%)`);
  console.log('  by team: ' + Object.entries(byTeam).map(([id, b]) => `${id} c${b.carry}/e${b.evolution}/n${b.concept}/B${b.bspec}`).join('  '));
  console.log('\npower unit, seconds a lap behind the best unit at the start of each season (mean; supplier in the last season of run 1):');
  for (const id of ids) console.log('  ' + id.padEnd(12), Array.from({ length: nS }, (_, i) => mean(runs.map(r => { const g = r.seasons[i].start; if (g[id].unit == null) return 0; return (Math.max(...Object.values(g).map(x => x.unit)) - g[id].unit) * SEC; })).toFixed(2)).join('  '), ' ', [...new Set(runs.map(r => r.seasons[nS - 1].start[id].sup))].join('/'));
  for (const [k, label] of [['lookEnd', 'at the season end (nothing left to do)'], ['lookEarly', 'after round 2 (typical programme)'], ['lookMid', 'after round 12 (typical programme)']]) {
    const err = [], inside = [], bias = [], w = [];
    for (const r of runs) r.seasons.forEach((s, i) => { const nx = r.seasons[i + 1]; if (!nx || !s[k]) return; const rk = rankOf(nx.start); for (const id of ids) { const o = s[k][id]; if (!o || o.err) continue; err.push(Math.abs(o.e - rk[id])); inside.push(rk[id] >= o.lo && rk[id] <= o.hi ? 1 : 0); w.push(o.hi - o.lo); bias.push((nx.start[id].raw - o.raw) * SEC - o.tot); } });
    if (err.length) console.log(`outlook ${label}: mean miss ${mean(err).toFixed(2)} places, real place inside the range ${(100 * mean(inside)).toFixed(0)}%, mean range width ${mean(w).toFixed(1)} places, real gain minus forecast gain ${mean(bias).toFixed(3)} s (n ${err.length})`);
  }
  const errs = runs.flatMap(r => r.seasons.flatMap(s => ['lookEnd', 'lookEarly', 'lookMid'].flatMap(k => s[k] ? Object.values(s[k]).filter(o => o.err).map(o => o.err) : []))); if (errs.length) console.log('outlook errors:', [...new Set(errs)].slice(0, 5));
}
if (runs[0].seasons[0].lookEarly) {
  const ids = Object.keys(runs[0].seasons[0].end);
  for (const k of ['lookEarly', 'lookMid', 'lookEnd']) {
    let sxx = 0, sxy = 0, fxx = 0, fxy = 0, n = 0, restMean = [];
    for (const r of runs) r.seasons.forEach((s, i) => { const nx = r.seasons[i + 1]; if (!nx || !s[k]) return; const ok = ids.filter(id => s[k][id] && !s[k][id].err);
      const act = Object.fromEntries(ok.map(id => [id, (nx.start[id].raw - s[k][id].raw) * SEC])); const mA = mean(Object.values(act)), mF = mean(ok.map(id => s[k][id].tot)), mR = mean(ok.map(id => s[k][id].restSec));
      for (const id of ok) { const a = act[id] - mA, f = s[k][id].tot - mF, rr = s[k][id].restSec - mR; fxx += f * f; fxy += f * a; sxx += rr * rr; sxy += rr * (a - (f - rr)); n++; restMean.push(s[k][id].restSec); } });
    console.log(`outlook ${k}: real gain against the grid = ${(fxy / Math.max(1e-9, fxx)).toFixed(2)} x forecast; rest of year term slope ${(sxy / Math.max(1e-9, sxx)).toFixed(2)} (mean rest term ${mean(restMean).toFixed(3)} s, n ${n})`);
  }
}
