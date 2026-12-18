// Trace of a founded team through its seasons (fm_car_dept, update 12). usage: node dev/fm_car_dept-u12-trace.mjs [haas] [26] [seasons] [out.json]
import fs from 'node:fs';
import * as G from '../js/mgr/game.js'; import * as C from '../js/mgr/car.js'; import * as P from '../js/mgr/people.js'; import * as K from '../js/mgr/commercial.js'; import * as S from '../js/mgr/services.js';
import * as MODEL from '../js/mgr/car/model.js';
const [team = 'haas', seed = '26', seasons = '2', out = '', when = 'off'] = process.argv.slice(2);
const T12 = 'team12';
const state = G.newGame({ manager: { name: 'Same', cc: 'gb', background: 'engineer' }, teamId: team, seed: +seed });
const run = () => { for (const m of [C, P, K]) if (typeof m.autoManage === 'function') m.autoManage(state); };
const found = () => {
  const opt = G.teamEntryOptions(state); const eng = process.env.ENGINE ? opt.engines.find(e => e.id === process.env.ENGINE) : opt.engines.find(e => e.ok); const title = (opt.titles || []).find(t => t.ok !== false);
  const r = G.foundTeam(state, { name: 'Northwind Racing', short: 'Northwind', code: 'NWR', engine: eng.id, title: title ? title.brand : null, livery: { mode: 'auto', follow: 'name' }, manage: process.env.MANAGE === '1' });
  console.log('founded', state.date, JSON.stringify(r), eng.id, JSON.stringify(eng.car));
  if (process.env.SAVE0) fs.writeFileSync(process.env.SAVE0, G.serialize(state));
};
const line = (label) => {
  const perf = C.gridPerf(state); const order = Object.keys(perf).sort((a, b) => perf[b].pace - perf[a].pace); const i = order.indexOf(T12); const t = state.teams[T12]; const c = t.car;
  const raw = MODEL.carPerfRaw(state, T12); const prev = order[i - 1];
  console.log(label.padEnd(16), state.date, `rank ${i + 1}`, `gap ${(MODEL.carPerfRaw(state, prev).pace - raw.pace).toFixed(2)} to ${prev}`, `raw ${raw.pace.toFixed(2)} aero ${raw.aero.toFixed(1)} pow ${raw.power.toFixed(1)} rel ${raw.reliability.toFixed(1)}`,
    `log ${c.log.length} proj ${c.projects.length} spent ${(c.spent / 1e6).toFixed(1)}M`, `devleft ${(S.devBudgetLeft(state, T12) / 1e6).toFixed(1)}M cash ${(S.cash(state, T12) / 1e6).toFixed(1)}M caproom ${(S.capRoom(state, T12) / 1e6).toFixed(1)}M`,
    `pts ${(state.standings.constructors[T12] || {}).points || 0} pos ${S.constructorsPos(state, T12)}`);
};
let done = 0, guard = 0, since = 0, founded = false, saved = false; run();
if (when === 'pre') { found(); founded = true; line('founded'); }
while (done < +seasons + 1) {
  if (guard++ > 9000) throw new Error('stuck');
  const r = G.advance(state, { maxDays: 7 }); since += r.days || 0;
  if (since >= 7 || r.stop) { run(); since = 0; }
  if (!r.stop) continue;
  for (const m of state.inbox) m.read = true;
  if (r.stop === 'decision') { if (r.dismissed) G.acceptOffer(state, G.jobOffers(state)[0].teamId); }
  else if (r.stop === 'weekend') { const w = G.weekend(state); for (const s of w.sessions) if (s.status !== 'done') G.simSession(state, s.id, { engine: 'fast' }); G.finishWeekend(state); if (founded && state.teams[T12].car && (state.round % 4 === 1 || state.round === 24)) line(`r${state.round} ${state.season}`); if (founded && process.env.SAVE_ROUND && +process.env.SAVE_ROUND === state.round && S.onGrid(state, T12) && !saved) { saved = true; fs.writeFileSync(process.env.SAVE_ROUND_TO, G.serialize(state)); console.log('saved', state.date); } }
  else if (r.stop === 'seasonEnd') { G.endSeason(state); done++; if (!founded && when === 'off') { found(); founded = true; line('founded'); } else if (founded) line('season end'); }
  else if (r.stop === 'newSeason') { if (done >= +seasons + 1) break; G.startNextSeason(state); run(); if (founded) line('new season'); }
}
const c = state.teams[T12].car;
console.log(c.log.slice(-40).map(l => JSON.stringify(l)).join('\n').slice(0, 6000));
if (out) fs.writeFileSync(out, G.serialize(state));
