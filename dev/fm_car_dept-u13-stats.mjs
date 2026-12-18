// Update 13 (fm_car_dept): AI careers, pace of every car at the start and end of every season. node dev/fm_car_dept-u13-stats.mjs <seedFrom> <seedTo> <seasons> <out.json>
import fs from 'node:fs';
import { career } from './fm_car_dept-run.mjs';
import * as M from '../js/mgr/car/model.js'; import * as C from '../js/mgr/car.js';
import { TEAMS } from '../js/data/season.js'; import * as S from '../js/mgr/services.js';
const [a = '1', b = '2', n = '3', out = '/tmp/fm_car_dept-u13-stats.json'] = process.argv.slice(2);
const ids = TEAMS.map(t => t.id); const runs = [];
const snap = (state) => { const p = C.gridPerf(state); const o = {}; for (const id of ids) { const raw = M.carPerfRaw(state, id); o[id] = { pace: p[id].pace, raw: +raw.pace.toFixed(2), aero: +raw.aero.toFixed(2), power: +raw.power.toFixed(2), tyre: +raw.tyreWear.toFixed(2), rel: +raw.reliability.toFixed(1), trim: state.teams[id].car.trim.pace || 0, spent: state.teams[id].car.spent || 0,
  fac: Object.values(state.teams[id].facilities).reduce((s, f) => s + f.level, 0) / 8,
  unit: +M.unitTerm(M.enginePerfFor(state, id)).toFixed(2), sup: (state.teams[id].engine || {}).supplier, chassis: +M.conceptOf(state.teams[id].car).toFixed(2), cash: Math.round(S.cash ? S.cash(state, id) / 1e6 : 0) }; } return o; };
const look = (state, rest) => { const o = {}; for (const id of ids) { try { const x = C.nextCarOutlook(state, id, { rest }); o[id] = { e: x.expected, lo: x.lo, hi: x.hi, tot: x.gain.total, grid: x.gain.grid, restSec: x.gain.rest, raw: +M.carPerfRaw(state, id).pace.toFixed(2) }; } catch (e) { o[id] = { err: String(e.message) }; } } return o; };
const choices = (state) => { const o = {}; for (const id of ids) { const car = state.teams[id].car; const ch = car.next && car.next.chassis; o[id] = { chassis: ch && ch.kind ? ch.kind : 'carry', bspec: car.bspec === state.season, ask: car.ask || null }; } return o; };
for (let seed = +a; seed <= +b; seed++) {
  const team = ids[seed % ids.length]; const rec = { seed, team, seasons: [] }; let cur = { season: 2026, start: Object.fromEntries(TEAMS.map(t => [t.id, { pace: t.perf.pace }])) };
  const t0 = Date.now();
  career({ teamId: team, seasons: +n, seed, onSeason(state, row) {
    if (row) { cur.end = snap(state); cur.order = row.order; cur.choices = choices(state); cur.lookEnd = look(state, 'none'); rec.seasons.push(cur); cur = null; }
    else cur = { season: state.season, start: snap(state), reset: state.regs && state.regs.last === state.season };
  }, onWeek(state) { if (cur && !cur.lookMid && state.phase === 'season' && state.round >= 12) cur.lookMid = look(state, 'typical'); if (cur && !cur.lookEarly && state.phase === 'season' && state.round >= 2) cur.lookEarly = look(state, 'typical'); } });
  runs.push(rec); console.log('seed', seed, team, ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  fs.writeFileSync(out, JSON.stringify(runs));
}
