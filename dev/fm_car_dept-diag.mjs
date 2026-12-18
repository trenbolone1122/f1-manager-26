// fm_car_dept: diagnostics for tuning. node dev/fm_car_dept-diag.mjs [seasons] [team] [seed]
import { career } from './fm_car_dept-run.mjs';
import * as C from '../js/mgr/car.js';
import * as S from '../js/mgr/services.js';
import { carPerfRaw } from '../js/mgr/car/model.js';
import { TEAMS } from '../js/data/season.js';
const N = +process.argv[2] || 3; const TEAM = process.argv[3] || 'haas'; const SEED = +process.argv[4] || 26;
const ids = TEAMS.map(t => t.id); const col = (s, n = 7) => String(s).padStart(n);
let raw0 = null; const cnt = {}; const seen = new Set();
console.log('            ' + ids.map(id => col(id.slice(0, 5))).join(''));
career({ teamId: TEAM, seasons: N, seed: SEED,
  onWeek(state) { for (const id of ids) for (const p of state.teams[id].car.projects) if (!seen.has(id + p.id + state.season)) { seen.add(id + p.id + state.season); const c = cnt[id] || (cnt[id] = { upgrade: 0, research: 0, reliability: 0 }); c[p.kind]++; } },
  onSeason(state, row) {
    const raw = Object.fromEntries(ids.map(id => [id, carPerfRaw(state, id).pace]));
    if (!row) { raw0 = raw; for (const id of ids) cnt[id] = { upgrade: 0, research: 0, reliability: 0 }; console.log(`${state.season} start  ` + ids.map(id => col(C.carPerf(state, id).pace.toFixed(1))).join('')); return; }
    if (raw0) console.log(`${state.season} in-season raw gain ` + ids.map(id => col((raw[id] - raw0[id]).toFixed(1))).join(''));
    console.log(`${state.season} projects U/N/R  ` + ids.map(id => col(`${cnt[id] ? cnt[id].upgrade : 0}/${cnt[id] ? cnt[id].research : 0}/${cnt[id] ? cnt[id].reliability : 0}`)).join(''));
    console.log(`${state.season} dev spend $M    ` + ids.map(id => col((((state.teams[id].finance.season.costs.development || 0) + (state.teams[id].finance.season.costs.manufacturing || 0)) / 1e6).toFixed(0))).join(''));
    console.log(`${state.season} plan.dev  cap%  ` + ids.map(id => col(`${(state.teams[id].finance.plan.dev / 1e6).toFixed(0)}/${Math.round(100 * state.teams[id].finance.season.capSpend / S.costCap(state.season))}`)).join(''));
    console.log(`${state.season} banked pace     ` + ids.map(id => col(C.devOverview(state, id).next.pace.toFixed(1))).join(''));
    console.log(`${state.season} cash $M         ` + ids.map(id => col((state.teams[id].finance.cash / 1e6).toFixed(0))).join(''));
    console.log(`${state.season} end    ` + ids.map(id => col(C.carPerf(state, id).pace.toFixed(1))).join(''));
  } });
