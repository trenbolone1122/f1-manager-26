// fm_race_engineer: how often it rains over a season. Run: node tests/fm_race_engineer-seasonrain.mjs
// The weather is drawn the way the game draws it: weekendWeather (with the season plan) -> sessionWeather -> config.weather,
// then run through the race model's own weather (createWeather) and, for a sample, through the whole race model.
import assert from 'node:assert/strict';
import { SIM, simulateSession, config, mean } from './fm_race_engineer-helpers.mjs';
import * as WX from '../js/race/weather.js';
import { CALENDAR } from '../js/data/season.js';
import * as G from '../js/mgr/game.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const idsOf = (e) => (e.sprint ? ['practice', 'sprintQuali', 'sprint', 'quali', 'race'] : ['practice', 'quali', 'race']);
const weekend = (seed, e, withSeason = true) => WX.weekendWeather({ circuitId: e.circuit, date: e.date, seed: SIM.hashSeed(seed, 'weekend', e.round), sessions: idsOf(e).map(id => ({ id, type: id })),
  season: withSeason ? { seed: SIM.hashSeed(seed, 'season'), round: e.round, rounds: CALENDAR } : null });
/** What the race model's weather makes of a race config: rain-hit, wet at the start, wet from start to finish, share of the race on a wet track. */
function raceRain(circuitId, weather, pct = 100) {
  const info = SIM.circuitInfo(circuitId), N = Math.max(5, Math.round(info.laps * pct / 100)), dur = Math.round(N * info.lap * 1.07 + 60);
  const W = WX.createWeather(weather, { dur, compress: clamp(info.laps / N, 1, 8) });
  const T = N * info.lap * 1.04, wetStart = W.line >= WX.CROSSOVER.slickInter; let wetT = 0;
  for (let t = 0; t < T; t += 2) { W.step(2); if (W.line >= WX.CROSSOVER.slickInter) wetT += 2; }
  return { hit: wetT / T > 0.02, wetStart, wetAll: wetT / T > 0.02 && !W.everDry, share: wetT / T };
}

const SEASONS = 60; const seasons = [];
for (let s = 0; s < SEASONS; s++) {
  const row = { hit: 0, wetAll: 0, most: 0, wetStart: 0, practice: 0, quali: 0, races: [] };
  for (const e of CALENDAR) {
    const ww = weekend(4000 + s, e); const w = WX.sessionWeather(ww, 'race'); const x = raceRain(e.circuit, w, [100, 50, 25][s % 3]);
    for (const id of ['practice', 'quali']) if (WX.sessionWeather(ww, id).actual.kind !== 'dry') row[id]++;
    row.races.push({ e, ww, w, x });
    if (x.hit) { row.hit++; if (x.wetAll) row.wetAll++; if (x.share >= 0.6) row.most++; if (x.wetStart) row.wetStart++; }
  }
  seasons.push(row);
}

ok('a season has about five rain-hit races, one or two of them wet from start to finish', () => {
  const hits = seasons.map(s => s.hit), all = mean(seasons.map(s => s.wetAll)), most = mean(seasons.map(s => s.most));
  console.log(`      ${SEASONS} seasons of the 2026 calendar: rain-hit races mean ${mean(hits).toFixed(2)}, min ${Math.min(...hits)}, max ${Math.max(...hits)}; wet throughout ${all.toFixed(2)} a season (${Math.round(100 * all / mean(hits))}%); wet for 60% or more ${most.toFixed(2)}; wet starts ${mean(seasons.map(s => s.wetStart)).toFixed(2)}`);
  assert.ok(mean(hits) > 4.3 && mean(hits) < 5.7, `mean ${mean(hits)}`);
  assert.ok(all >= 0.9 && all <= 2, `wet throughout ${all}`); assert.ok(most >= 1 && most <= 2.6, `mostly wet ${most}`);
  assert.ok(Math.max(...hits) <= 8, 'never more than eight');
  for (const s of seasons) for (const r of s.races) assert.equal(r.x.hit, r.w.actual.kind !== 'dry', `${r.e.circuit}: a ${r.w.actual.kind} race is ${r.x.hit ? '' : 'not '}rain-hit`);
});

ok('every season has at least two rain-hit races and at least one that starts on a wet track', () => {
  for (const s of seasons) { assert.ok(s.hit >= 2, `${s.hit} rain-hit races`); assert.ok(s.wetStart >= 1, 'no wet start'); }
  // the guarantee is the season plan's: a season with no rain drawn from the climate still gets its two
  const desert = ['lusail', 'yas-marina', 'las-vegas', 'sakhir', 'jeddah', 'baku'].map((c, i) => ({ round: i + 1, circuit: c, date: '2026-07-0' + (i + 1) }));
  for (let seed = 1; seed <= 40; seed++) { const k = Object.values(WX.seasonRain(seed, desert)); assert.ok(k.filter(x => x !== 'dry').length >= 2 && k.some(x => x === 'wet' || x === 'clearing'), `desert season ${seed}: ${k.join(',')}`); }
  assert.deepEqual(WX.seasonRain(77, CALENDAR), WX.seasonRain(77, CALENDAR.map(r => ({ round: r.round, circuitId: r.circuit, date: r.date }))), 'the same seed gives the same season');
  assert.notDeepEqual(WX.seasonRain(77, CALENDAR), WX.seasonRain(78, CALENDAR));
});

ok('rain follows the climate: Spa, Interlagos, Silverstone, Suzuka, Montreal, Zandvoort and Melbourne often, the desert almost never', () => {
  const rate = (c) => mean(seasons.map(s => (s.races.find(r => r.e.circuit === c).x.hit ? 1 : 0)));
  const wetPlaces = ['spa', 'interlagos', 'silverstone', 'suzuka', 'montreal', 'zandvoort', 'albert-park'], dryPlaces = ['las-vegas', 'lusail', 'yas-marina'];
  console.log('      ' + wetPlaces.concat(['monza', 'monaco', 'baku'], dryPlaces).map(c => `${c} ${Math.round(rate(c) * 100)}%`).join(', '));
  assert.ok(mean(wetPlaces.map(rate)) > 0.27, `wet circuits ${mean(wetPlaces.map(rate))}`);
  for (const c of wetPlaces) { assert.ok(rate(c) >= 0.15, `${c} ${rate(c)}`); const e = CALENDAR.find(r => r.circuit === c); assert.ok(WX.rainChance(c, +e.date.slice(5, 7)) >= 0.25, `${c} chance`); }
  for (const c of dryPlaces) { assert.ok(rate(c) <= 0.1, `${c} ${rate(c)}`); assert.ok(WX.rainChance(c, 11) <= 0.03, `${c} chance`); }
  for (const c of ['sakhir', 'jeddah']) for (const m of [3, 4, 11, 12]) assert.ok(WX.rainChance(c, m) <= 0.03, `${c} month ${m}`);
  assert.ok(mean(wetPlaces.map(rate)) > 2.5 * mean(['monza', 'monaco', 'barcelona', 'madring', 'baku', 'mexico-city'].map(rate)), 'wet circuits well above the dry European and summer rounds');
});

ok('practice and qualifying see rain too, mostly on the weekends of a wet race', () => {
  const p = mean(seasons.map(s => s.practice)), q = mean(seasons.map(s => s.quali));
  let both = 0, wetQ = 0;
  for (const s of seasons) for (const r of s.races) if (WX.sessionWeather(r.ww, 'quali').actual.kind !== 'dry') { wetQ++; if (r.x.hit) both++; }
  console.log(`      wet practice sessions ${p.toFixed(2)} a season, wet qualifying ${q.toFixed(2)}; ${Math.round(100 * both / wetQ)}% of wet qualifying sessions come before a rain-hit race`);
  assert.ok(p > 1.8 && p < 5.5, `practice ${p}`); assert.ok(q > 1.8 && q < 5.5, `quali ${q}`);
  assert.ok(both / wetQ > 0.45 && both / wetQ < 0.95, 'wet Saturdays and wet Sundays are linked, not identical');
});

ok('a weekend drawn before the season plan keeps its weather, and without a calendar the race is still drawn from the climate', () => {
  const e = CALENDAR.find(r => r.circuit === 'spa');
  const ww = weekend(31, e); assert.equal(ww.v, 2); assert.ok(['dry', 'wet', 'clearing', 'arriving', 'showers'].includes(ww.race));
  assert.equal(WX.sessionWeather(ww, 'race').actual.kind, ww.race);
  const old = { key: ww.key, circuitId: 'spa', month: 7, chance: 0.21, unsettled: true, sessions: ww.sessions };          // the shape saved before
  const a = WX.sessionWeather(old, 'race'), b = WX.sessionWeather(JSON.parse(JSON.stringify(old)), 'race');
  assert.deepEqual(a.actual, b.actual);
  let hit = 0; const N = 400;
  for (let s = 0; s < N; s++) { const w = weekend(9000 + s, e, false); if (w.race !== 'dry') hit++; assert.equal(WX.sessionWeather(w, 'race').actual.kind, w.race); }
  assert.ok(Math.abs(hit / N - WX.rainChance('spa', 7)) < 0.08, `spa without a calendar: ${hit / N} against ${WX.rainChance('spa', 7)}`);
});

ok('the race model agrees: planned rain puts the field on rain tyres, a dry plan is a dry race', () => {
  const s = seasons[1]; let wet = 0, dry = 0; const seen = [];
  for (const r of s.races) {
    if (r.x.hit ? wet >= 5 : dry >= 2) continue;
    const res = simulateSession(config({ circuitId: r.e.circuit, pct: 50, seed: 5 + r.e.round, weather: WX.sessionWeather(r.ww, 'race'), players: [] }));
    const rain = res.classification.filter(q => q.tyres.some(t => t === 'I' || t === 'W')).length;
    if (r.x.hit) { wet++; assert.notEqual(res.conditions, 'dry', `${r.e.circuit} ${r.w.actual.kind}`); assert.ok(rain >= 12, `${r.e.circuit}: ${rain} cars used rain tyres`); assert.equal(res.conditions === 'wet', r.x.wetAll, `${r.e.circuit}: wet throughout`); seen.push(`${r.e.circuit} ${r.w.actual.kind}: ${res.conditions}, ${rain} cars on rain tyres`); }
    else { dry++; assert.equal(res.conditions, 'dry'); assert.equal(rain, 0); }
  }
  assert.ok(wet >= 2);
  console.log('      ' + seen.join('; '));
  // showers are the lightest kind of race rain: even at quarter distance they are long enough to need the intermediate
  let showers = 0, least = 22;
  for (const q of seasons) for (const r of q.races) {
    if (r.w.actual.kind !== 'showers' || showers >= 6) continue; showers++;
    const res = simulateSession(config({ circuitId: r.e.circuit, pct: 25, seed: 40 + showers, weather: r.w, players: [] }));
    const rain = res.classification.filter(x => x.tyres.some(t => t === 'I' || t === 'W')).length; least = Math.min(least, rain);
    assert.ok(rain >= 12, `${r.e.circuit} showers ${JSON.stringify(r.w.actual.keys)}: ${rain} cars used rain tyres`);
  }
  console.log(`      ${showers} shower races at quarter distance: at least ${least} cars on rain tyres in each`);
});

ok('through the career: the game hands every season its rain (startWeekend and sessionConfig)', () => {
  // two seasons played headless with statistical results; the weather is read from the configs the game builds for Sim and Play
  const state = G.newGame({ manager: { name: 'Headless Run', cc: 'gb', background: 'engineer' }, teamId: 'williams', seed: 913, settings: { difficulty: 50 } });
  const last = state.season + 1; const out = []; let cur = { hit: 0, wetStart: 0, races: 0 }, guard = 0;
  for (;;) {
    assert.ok(guard++ < 3000, 'the career run finishes');
    const r = G.advance(state, { maxDays: 7 });
    if (!r.stop) continue;
    if (r.stop === 'decision') { if (r.dismissed) G.acceptOffer(state, G.jobOffers(state)[0].teamId); for (const m of state.inbox) m.read = true; continue; }
    if (r.stop === 'weekend') {
      for (const ses of G.weekend(state).sessions) {
        if (ses.status === 'done') continue;
        if (ses.type === 'race') { const cfg = G.sessionConfig(state, ses.id); assert.ok(cfg.weather && cfg.weather.actual, 'the race config carries its weather'); const info = SIM.circuitInfo(cfg.circuitId); const x = raceRain(cfg.circuitId, cfg.weather, 100 * (cfg.laps || info.laps) / info.laps); cur.races++; if (x.hit) cur.hit++; if (x.wetStart) cur.wetStart++; assert.equal(state.weekend.weather.v, 2); }
        G.simSession(state, ses.id, { engine: 'fast' });
      }
      G.finishWeekend(state); for (const m of state.inbox) m.read = true; continue;
    }
    if (r.stop === 'seasonEnd') { G.endSeason(state); out.push(cur); if (state.season >= last) break; continue; }
    if (r.stop === 'newSeason') { G.startNextSeason(state); cur = { hit: 0, wetStart: 0, races: 0 }; continue; }
  }
  console.log('      ' + out.map((s, i) => `season ${i + 1}: ${s.hit} rain-hit races of ${s.races}, ${s.wetStart} wet starts`).join('; '));
  for (const s of out) { assert.ok(s.races >= 20); assert.ok(s.hit >= 2 && s.hit <= 8, `${s.hit} rain-hit races`); assert.ok(s.wetStart >= 1, 'a wet start'); }
});

console.log(`\n${n} season rain checks passed`);
