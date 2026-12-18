// fm_car_dept: car model at a new game. node tests/fm_car_dept-model.mjs
import assert from 'node:assert/strict';
import * as G from '../js/mgr/game.js';
import * as C from '../js/mgr/car.js';
import { TEAMS } from '../js/data/season.js';

const state = G.newGame({ manager: { name: 'Test', background: 'engineer' }, teamId: 'haas', seed: 7 });
for (const T of TEAMS) {
  const p = C.carPerf(state, T.id);
  for (const k of ['pace', 'reliability', 'power', 'aero', 'tyreWear']) assert.ok(Math.abs(p[k] - T.perf[k]) < 0.011, `${T.id}.${k}: ${p[k]} vs ${T.perf[k]}`);
  const car = state.teams[T.id].car;
  for (const pid in car.parts) for (const s in car.parts[pid]) assert.ok(Number.isFinite(car.parts[pid][s]), `${T.id} ${pid}.${s}`);
}
console.log('carPerf equals TEAMS[].perf for all', TEAMS.length, 'teams');
const o = C.devOverview(state, 'haas');
console.log(o.car.name, o.car.perf, 'gap', o.car.gapSec, 's');
for (const p of o.parts) console.log(' ', p.name.padEnd(22), 'rating', p.rating, p.stats.map(s => `${s.stat} ${s.value} (P${s.rank}, best ${s.best})`).join('  '));
console.log('JSON size of state', JSON.stringify(state).length);
JSON.parse(JSON.stringify(state));
console.log('ok');
