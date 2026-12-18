#!/usr/bin/env node
// F1 Manager 26 (fm_race_engineer): how often it rains, measured on the career's own weather path.
// Plays careers headless (statistical results, so it is quick) and at every race weekend reads the weather exactly as the
// game hands it to the race: game.startWeekend -> state.weekend.weather -> game.sessionConfig(state, id).weather. Each race's
// timeline is then run through the race model's weather (createWeather with the model's own duration and compression).
//   node dev/fm_race_engineer-rain-seasons.mjs [--careers 4] [--seasons 6] [--team ferrari] [--model 6] [--json out.json]
// --model n: also runs the first n rain-hit races and n dry races through the full race model and checks result.conditions.
import { writeFileSync } from 'node:fs';
import * as G from '../js/mgr/game.js';
import * as SIM from '../js/sim.js';
import * as WX from '../js/race/weather.js';
import { simulateSession } from '../js/race/model.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const CAREERS = +opt('careers', 4) || 4, SEASONS = +opt('seasons', 6) || 6, TEAM = String(opt('team', 'ferrari')), MODEL = +opt('model', 0) || 0;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

/** What the race model's weather does with this config: { hit, wetStart, wetAll, share }. */
export function raceRain(cfg) {
  const info = SIM.circuitInfo(cfg.circuitId), N = cfg.laps || info.laps, dur = Math.round(N * info.lap * 1.07 + 60);
  const W = WX.createWeather(cfg.weather, { dur, compress: clamp(info.laps / N, 1, 8) });
  const T = N * info.lap * 1.04, wetStart = W.line >= WX.CROSSOVER.slickInter; let wetT = 0;
  for (let t = 0; t < T; t += 2) { W.step(2); if (W.line >= WX.CROSSOVER.slickInter) wetT += 2; }
  return { hit: wetT / T > 0.02, wetStart, wetAll: wetT / T > 0.02 && !W.everDry, share: wetT / T, kind: cfg.weather && cfg.weather.actual ? cfg.weather.actual.kind : 'dry' };
}

const seasons = [], byCircuit = {}, timed = { practice: [0, 0], quali: [0, 0], sprintQuali: [0, 0], sprint: [0, 0] }; let modelRuns = 0, modelDry = 0; const modelBad = [];
const t0 = Date.now();
for (let k = 0; k < CAREERS; k++) {
  const state = G.newGame({ manager: { name: 'Headless Run', cc: 'gb', background: 'engineer' }, teamId: TEAM, seed: 500 + k * 17, settings: { difficulty: 50 } });
  const last = state.season + SEASONS - 1; let cur = { season: state.season, career: k, races: 0, hit: 0, wetAll: 0, most: 0, wetStart: 0, list: [] }; let guard = 0;
  for (;;) {
    if (guard++ > 400 * SEASONS + 2000) throw new Error('the run did not finish');
    const r = G.advance(state, { maxDays: 7 });
    if (!r.stop) continue;
    if (r.stop === 'decision') { if (r.dismissed) { const o = G.jobOffers(state); G.acceptOffer(state, o[0].teamId); } for (const m of state.inbox) m.read = true; continue; }
    if (r.stop === 'weekend') {
      const w = G.weekend(state);
      for (const s of w.sessions) {
        if (s.status === 'done') continue;
        const cfg = G.sessionConfig(state, s.id);
        if (s.type === 'race') {
          const x = raceRain(cfg); cur.races++;
          const c = (byCircuit[cfg.circuitId] = byCircuit[cfg.circuitId] || [0, 0]); c[1]++;
          if (x.hit) { cur.hit++; c[0]++; if (x.wetAll) cur.wetAll++; if (x.share >= 0.6) cur.most++; if (x.wetStart) cur.wetStart++; cur.list.push(`${cfg.circuitId} ${x.kind}`); }
          if ((x.hit && modelRuns < MODEL) || (!x.hit && modelDry < MODEL)) {
            const res = simulateSession({ ...cfg, playerDrivers: [] }); const rainTyres = res.classification.filter(q => q.tyres.some(t => t === 'I' || t === 'W')).length;
            if (x.hit) { modelRuns++; if (res.conditions === 'dry' || rainTyres < 10) modelBad.push(`${cfg.circuitId} ${x.kind}: model says ${res.conditions}, ${rainTyres} cars on rain tyres`); if (x.wetAll !== (res.conditions === 'wet')) modelBad.push(`${cfg.circuitId} ${x.kind}: timeline wetAll ${x.wetAll}, model ${res.conditions}`); }
            else { modelDry++; if (res.conditions !== 'dry' || rainTyres) modelBad.push(`${cfg.circuitId} dry: model says ${res.conditions}, ${rainTyres} cars on rain tyres`); }
          }
        } else if (timed[s.type]) { timed[s.type][1]++; if (cfg.weather && cfg.weather.actual && cfg.weather.actual.kind !== 'dry') timed[s.type][0]++; }
        G.simSession(state, s.id, { engine: 'fast' });
      }
      G.finishWeekend(state); for (const m of state.inbox) m.read = true; continue;
    }
    if (r.stop === 'seasonEnd') { G.endSeason(state); seasons.push(cur); if (state.season >= last) break; continue; }
    if (r.stop === 'newSeason') { G.startNextSeason(state); cur = { season: state.season, career: k, races: 0, hit: 0, wetAll: 0, most: 0, wetStart: 0, list: [] }; continue; }
  }
}
const hits = seasons.map(s => s.hit);
const out = {
  seasons: seasons.length, racesPerSeason: mean(seasons.map(s => s.races)),
  hit: { mean: +mean(hits).toFixed(2), min: Math.min(...hits), max: Math.max(...hits) },
  wetAll: { mean: +mean(seasons.map(s => s.wetAll)).toFixed(2), share: +(seasons.reduce((a, s) => a + s.wetAll, 0) / Math.max(1, seasons.reduce((a, s) => a + s.hit, 0))).toFixed(2) },
  wetMost: { mean: +mean(seasons.map(s => s.most)).toFixed(2) },
  wetStart: { mean: +mean(seasons.map(s => s.wetStart)).toFixed(2), min: Math.min(...seasons.map(s => s.wetStart)) },
  timed: Object.fromEntries(Object.entries(timed).map(([k, v]) => [k, +(v[0] / Math.max(1, seasons.length)).toFixed(2)])),
  byCircuit: Object.fromEntries(Object.entries(byCircuit).sort((a, b) => b[1][0] / b[1][1] - a[1][0] / a[1][1]).map(([k, v]) => [k, +(v[0] / v[1]).toFixed(2)])),
  model: { wetRuns: modelRuns, dryRuns: modelDry, disagreements: modelBad },
};
console.log(`${out.seasons} seasons (${CAREERS} careers of ${SEASONS}), ${out.racesPerSeason.toFixed(1)} races a season, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`rain-hit races a season: mean ${out.hit.mean}, min ${out.hit.min}, max ${out.hit.max}  (${JSON.stringify(hits.reduce((h, x) => (h[x] = (h[x] || 0) + 1, h), {}))})`);
console.log(`wet from start to finish: ${out.wetAll.mean} a season (${Math.round(out.wetAll.share * 100)}% of rain-hit races); wet for 60% or more: ${out.wetMost.mean}; wet starts: mean ${out.wetStart.mean}, min ${out.wetStart.min}`);
console.log(`wet sessions a season: practice ${out.timed.practice}, qualifying ${out.timed.quali}, sprint qualifying ${out.timed.sprintQuali}, sprint ${out.timed.sprint}`);
console.log('rain-hit share by circuit: ' + Object.entries(out.byCircuit).map(([k, v]) => `${k} ${v}`).join(', '));
if (MODEL) console.log(`race model on ${modelRuns} rain-hit and ${modelDry} dry races: ${modelBad.length ? modelBad.join('; ') : 'agrees every time'}`);
for (const s of seasons.slice(0, 6)) console.log(`  career ${s.career} ${s.season}: ${s.hit} of ${s.races}: ${s.list.join(', ')}`);
if (opt('json', null)) writeFileSync(String(opt('json')), JSON.stringify({ ...out, perSeason: seasons }, null, 1));
if (out.hit.min < 2 || out.wetStart.min < 1 || modelBad.length) { console.error('FAILED: the season guarantee or the model check does not hold'); process.exit(1); }
