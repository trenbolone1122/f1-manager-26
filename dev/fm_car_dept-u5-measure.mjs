// fm_car_dept (update 5): measures the works-pitch moods at the start of a career and how often makers enter over a long run.
//   node dev/fm_car_dept-u5-measure.mjs moods [fixture.json]
//   node dev/fm_car_dept-u5-measure.mjs run [seasons=20] [team=haas] [seed=26]
import { readFileSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as C from '../js/mgr/car.js';
import { ENGINES } from '../js/data/paddock.js';
import { TEAMS } from '../js/data/season.js';
import { career } from './fm_car_dept-run.mjs';

const mode = process.argv[2] || 'moods';
const ids = TEAMS.map(t => t.id);
const pros = () => ENGINES.filter(E => E.prospect && !E.prospect.committed).map(E => E.id);
if (mode === 'moods') {
  const fx = process.argv[3];
  const state = fx ? G.deserialize(readFileSync(fx, 'utf8')) : G.newGame({ manager: { name: 'Measure', cc: 'gb', background: 'engineer' }, teamId: 'haas', seed: 26 });
  console.log(`${fx || 'new game'}  ${state.date}  player ${state.teamId}`);
  console.log('maker        int  ' + ids.map(id => id.slice(0, 6).padStart(8)).join(''));
  const tally = {};
  for (const p of pros()) {
    const row = ids.map(id => { const v = C.pitchView(state, id, p); tally[v.mood] = (tally[v.mood] || 0) + 1; return `${v.score.toFixed(0)} ${v.mood.slice(0, 4)}`.padStart(8); });
    console.log(p.padEnd(12) + String(state.engines[p].interest).padStart(4) + '  ' + row.join(''));
  }
  console.log('moods', JSON.stringify(tally));
} else {
  const N = +process.argv[3] || 20; const TEAM = process.argv[4] || 'haas'; const SEED = +process.argv[5] || 26;
  let prevSup = null; let prevEng = null; const ev = { entries: [], exits: [], switches: 0, forced: 0 };
  const out = career({ teamId: TEAM, seasons: N, seed: SEED, onSeason(state, row) {
    if (row) return;
    const sup = {}; for (const id of ids) sup[id] = state.teams[id].engine.supplier;
    const act = new Set(Object.values(state.engines).filter(e => e.status === 'supplier').map(e => e.id));
    if (prevSup) {
      for (const id of ids) if (sup[id] !== prevSup[id]) ev.switches++;
      for (const e of act) if (!prevEng.has(e)) ev.entries.push(`${state.season} ${e}>${ids.filter(id => sup[id] === e).join('+')}`);
      for (const e of prevEng) if (!act.has(e)) ev.exits.push(`${state.season} ${e}`);
    }
    prevSup = sup; prevEng = act;
  } });
  const st = out.state;
  console.log(`seed ${SEED} team ${TEAM} ${N} seasons: entries ${ev.entries.length} (non-GM ${ev.entries.filter(x => !/ gm>/.test(x)).length}), exits ${ev.exits.length}, team engine changes ${ev.switches}`);
  console.log('  entries: ' + ev.entries.join(', '));
  console.log('  exits:   ' + ev.exits.join(', '));
  console.log('  makers at end: ' + Object.values(st.engines).filter(e => e.status === 'supplier').map(e => e.id).join(' ') + ' | prospects interest: ' + Object.values(st.engines).filter(e => e.status === 'prospect').map(e => `${e.id} ${e.interest}`).join(', '));
}
