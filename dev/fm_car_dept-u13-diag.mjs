// Update 13 diagnosis (fm_car_dept): where each car's pace comes from, in pace points relative to the best car on each term.
import fs from 'node:fs';
import * as G from '../js/mgr/game.js'; import * as C from '../js/mgr/car.js'; import * as M from '../js/mgr/car/model.js'; import * as D from '../js/mgr/car/dev.js'; import * as S from '../js/mgr/services.js';
const load = (f) => { const raw = fs.readFileSync(f, 'utf8'); const j = JSON.parse(raw); return G.deserialize(j.state ? JSON.stringify(j.state) : raw); };
export function split(st) {
  const ids = Object.keys(st.teams).filter(id => st.teams[id].car); const rows = {};
  for (const id of ids) {
    const car = st.teams[id].car; const e = M.enginePerfFor(st, id); const raw = M.carPerfRaw(st, id);
    const pu = M.W.power.pu * M.puPower(e); const body = raw.power - pu;
    rows[id] = { id, pace: raw.pace, aeroP: M.PACE_PER.aero * raw.aero, puP: M.PACE_PER.power * pu, bodyP: M.PACE_PER.power * body, tyreP: M.PACE_PER.tyreWear * raw.tyreWear, trim: car.trim.pace || 0,
      aero: raw.aero, power: raw.power, tyre: raw.tyreWear, rel: raw.reliability, unit: st.teams[id].engine.supplier, puPower: M.puPower(e) };
  }
  const best = (k) => Math.max(...ids.map(id => rows[id][k]));
  const b = { pace: best('pace'), aeroP: best('aeroP'), puP: best('puP'), bodyP: best('bodyP'), tyreP: best('tyreP'), trim: best('trim') };
  const order = ids.slice().sort((x, y) => rows[y].pace - rows[x].pace);
  return { rows, b, order };
}
export function show(st, label) {
  const { rows, b, order } = split(st);
  console.log(`\n== ${label}  ${st.date} ${st.phase} round ${st.round}  (pace points behind the best car on each term; 1 point = 0.054 s on a 90 s lap)`);
  console.log('rk team         pace   total   aero   unit   body   tyre  concept | aero  power tyre  rel  | unit        puPower trim');
  order.forEach((id, i) => { const r = rows[id]; const f = (x) => x.toFixed(1).padStart(6);
    console.log(String(i + 1).padStart(2), id.padEnd(12), (100 + r.pace - b.pace).toFixed(1).padStart(5), f(r.pace - b.pace), f(r.aeroP - b.aeroP), f(r.puP - b.puP), f(r.bodyP - b.bodyP), f(r.tyreP - b.tyreP), f(r.trim - b.trim), ' |', r.aero.toFixed(1), r.power.toFixed(1), r.tyre.toFixed(1), r.rel.toFixed(1), '|', r.unit.padEnd(11), r.puPower.toFixed(1), r.trim.toFixed(2)); });
  return { rows, b, order };
}
if (process.argv[1].endsWith('fm_car_dept-u13-diag.mjs')) {
  const fresh = G.newGame({ manager: { name: 'T', background: 'engineer' }, teamId: 'astonmartin', seed: 26 });
  show(fresh, 'new career, day one of 2026');
  for (const f of ['save-TEST0002', 'save-TEST0001', 'save-TEST0001-mar05']) { const st = load(`/tmp/u10/${f}.json`); show(st, f);
    const am = st.teams.astonmartin; console.log('aston car', am.car.name, 'spent', am.car.spent, 'saved', am.car.saved, 'log', am.car.log.length, 'projects', am.car.projects.map(p => `${p.kind}:${p.part}`).join(','), 'next', JSON.stringify(am.car.next), 'engine', JSON.stringify(am.engine)); console.log('engines', Object.entries(st.engines).filter(([k, e]) => e.status === 'supplier').map(([k, e]) => `${k} P${e.perf.power} E${e.perf.energy} R${e.perf.reliability} D${e.perf.drivability}`).join(' | ')); }
}
