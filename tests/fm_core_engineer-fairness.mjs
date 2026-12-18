// F1 Manager 26: does the player's team get a hidden advantage in simulated sessions? (fm_core_engineer)
// Round 1 on the model engine, N seeds. For each seed the same weekend is simulated twice from the same state:
// once with the watched team as the player's team and once with it run by the game (the player is moved to another team).
// A third run starts a career with another team from the start, so that everything a career does for its own team is included.
// Run: node tests/fm_core_engineer-fairness.mjs [--team ferrari] [--seeds 20] [--engine model|fast] [--other haas]
import * as G from '../js/mgr/game.js';

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const CAREER = !args.includes('--no-career');
const TEAM = opt('team', 'ferrari'); const N = +opt('seeds', 20); const ENGINE = opt('engine', 'model'); const OTHER = opt('other', 'haas');
const readAll = (st) => { for (const m of st.inbox) m.read = true; };
const toWeekend = (st) => { for (let i = 0; i < 400; i++) { const r = G.advance(st); if (r.stop === 'weekend') return; if (r.stop === 'decision') readAll(st); } throw new Error('no weekend'); };
function play(st) {
  const out = {};
  for (const s of G.weekend(st).sessions) {
    const r = G.simSession(st, s.id, { engine: ENGINE });
    if (s.id === 'quali' || s.id === 'race') out[s.id] = r.classification.filter(x => x.teamId === TEAM).map(x => (x.status && x.status !== 'FIN' && s.id === 'race' ? 21 : x.pos)).sort((a, b) => a - b);
    if (s.id === 'race') { out.cond = r.conditions; out.winner = r.classification[0].teamId; out.dnf = r.classification.filter(x => x.teamId === TEAM && x.status !== 'FIN').length; }
  }
  return out;
}
const mean = (l) => l.reduce((x, y) => x + y, 0) / l.length; const f = (x) => x.toFixed(2);
const rows = { player: [], rivalSameWeekend: [], rivalCareer: [] };
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const seed = 1000 + i * 37;
  const a = G.newGame({ manager: { name: 'Fair Test', cc: 'gb', background: 'engineer' }, teamId: TEAM, seed }); toWeekend(a);
  const b = JSON.parse(JSON.stringify(a)); b.teamId = OTHER; if (b.manager) b.manager.teamId = OTHER;   // same weekend, same seed, the watched team is now a rival
  rows.player.push(play(a)); rows.rivalSameWeekend.push(play(b));
  if (CAREER) { const c = G.newGame({ manager: { name: 'Fair Test', cc: 'gb', background: 'engineer' }, teamId: OTHER, seed }); toWeekend(c); rows.rivalCareer.push(play(c)); }
}
{
  const d = rows.player.map((r, i) => (rows.rivalSameWeekend[i].race[0] + rows.rivalSameWeekend[i].race[1] - r.race[0] - r.race[1]) / 2);
  const m = mean(d); const sd = Math.sqrt(mean(d.map(x => (x - m) ** 2)) * d.length / (d.length - 1));
  console.log(`Paired race difference, places per car gained by being the player's team: ${f(m)} (standard error ${f(sd / Math.sqrt(d.length))}, ${d.length} seeds)`);
}
console.log(`${TEAM}, round 1, ${N} seeds, engine ${ENGINE}, ${((Date.now() - t0) / 1000).toFixed(0)} s. Positions are the team's two cars, best first; a retirement counts as 21st in the race averages.`);
for (const [name, list] of Object.entries(rows)) {
  if (!list.length) continue;
  const q = list.flatMap(r => r.quali), rc = list.flatMap(r => r.race);
  console.log(`\n${name}`);
  console.log(`  qualifying: mean ${f(mean(q))}, best car mean ${f(mean(list.map(r => r.quali[0])))}, poles ${list.filter(r => r.quali[0] === 1).length}, front-row lockouts ${list.filter(r => r.quali[1] <= 2).length}`);
  console.log(`  race:       mean ${f(mean(rc))}, best car mean ${f(mean(list.map(r => r.race[0])))}, wins ${list.filter(r => r.race[0] === 1).length}, one-twos ${list.filter(r => r.race[1] === 2 && r.race[0] === 1).length}, retirements ${list.reduce((x, r) => x + r.dnf, 0)}`);
  console.log(`  quali by seed: ${list.map(r => r.quali.join('/')).join(' ')}`);
  console.log(`  race by seed:  ${list.map(r => r.race.join('/')).join(' ')}`);
  console.log(`  winners: ${Object.entries(list.reduce((m, r) => { m[r.winner] = (m[r.winner] || 0) + 1; return m; }, {})).map(([k, v]) => `${k} ${v}`).join(', ')}; conditions: ${list.map(r => r.cond[0]).join('')}`);
}
