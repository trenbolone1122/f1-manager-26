// fm_car_dept: writes a career saved under the car model before update 13, for the migration tests.
//   node dev/fm_car_dept-u13-oldsave.mjs <root of a 9b65cf3 tree> <team> <seed> <season> <round> <out.json>
// Plays with every department's routine decisions up to the given round of the given season and stops between weekends.
import path from 'node:path'; import fs from 'node:fs'; import { pathToFileURL } from 'node:url';
const [root, teamId = 'astonmartin', seed = '26', season = '2027', round = '8', out] = process.argv.slice(2);
const imp = (f) => import(pathToFileURL(path.join(root, 'js/mgr', f)).href);
const G = await imp('game.js'); const C = await imp('car.js'); const P = await imp('people.js'); const K = await imp('commercial.js');
const state = G.newGame({ manager: { name: 'Team Principal', cc: 'gb', background: 'engineer' }, teamId, seed: +seed });
const manage = () => { for (const m of [C, P, K]) if (typeof m.autoManage === 'function') m.autoManage(state); };
let guard = 0, since = 0, last = null; manage();
for (;;) {
  if (guard++ > 6000) throw new Error('stuck ' + state.date + ' ' + state.phase + ' ' + state.round + ' ' + JSON.stringify(last));
  if (state.season === +season && state.phase === 'season' && (state.round || 0) >= +round) break;
  const r = G.advance(state, { maxDays: 7 }); last = r; since += r.days || 0;
  if (since >= 7 || r.stop) { manage(); since = 0; }
  if (!r.stop) continue;
  if (r.stop === 'decision') { if (r.dismissed) { const o = G.jobOffers(state); G.acceptOffer(state, o[0].teamId); } for (const m of state.inbox) m.read = true; continue; }
  if (r.stop === 'weekend') { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); for (const m of state.inbox) m.read = true; continue; }
  if (r.stop === 'seasonEnd') { G.endSeason(state); for (const m of state.inbox) m.read = true; continue; }
  if (r.stop === 'newSeason') { G.startNextSeason(state); manage(); for (const m of state.inbox) m.read = true; continue; }
}
fs.writeFileSync(out, G.serialize(state));
console.log(`${teamId} seed ${seed}: ${state.date}, ${state.season} round ${state.round}, phase ${state.phase}, ${fs.statSync(out).size} bytes, rev ${state.teams[teamId].car.rev}`);
