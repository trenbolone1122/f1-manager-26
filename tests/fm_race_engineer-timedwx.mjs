// F1 Manager 26: the rival cars follow the weather in practice, and a race never loses half the field to failures.
// Run: node tests/fm_race_engineer-timedwx.mjs
import assert from 'node:assert/strict';
import { SIM, createRace, config, wx, mean, car } from './fm_race_engineer-helpers.mjs';
import * as WX from '../js/race/weather.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const rivals = (race) => race.R.cars.filter(c => !c.isPlayer && !c.out);
const best = (race, id) => car(race, id).q.best;

ok('practice on a drying track: the rivals come back out on slicks once the track is ready, so a late dry lap is not a free P1', () => {
  // rain for the first half of the hour, then it stops: the slick crossover comes with a few minutes to go
  const race = createRace(config({ type: 'practice', circuitId: 'albert-park', seed: 3, weather: wx([[-0.3, 0.6], [0.5, 0.6], [0.6, 0], [1.5, 0]]) }));
  const R = race.R, mine = ['leclerc', 'hamilton'].map(id => car(race, id)); race.step(0.5);
  for (const c of mine) assert.equal(c.tyre.compound, WX.bestClass(R.wx.line), 'in the garage before the first run the car waits on the tyre the track wants');
  let sent = false, dryAt = null;
  while (!race.done) {
    race.step(0.5);
    if (!sent && R.q.wxCls === 'slick') { sent = true; dryAt = R.session.clock; for (const c of mine) assert.equal(race.command({ type: 'sendOut', driverId: c.driverId, programme: 'qualiSim' }), true); }
  }
  assert.ok(sent && dryAt > 300, `the track was ready for slicks with ${Math.round(dryAt)} s left`);
  const res = race.result(); assert.equal(res.conditions, 'mixed');
  const onSlicks = rivals(race).filter(c => c.q.best != null && WX.isSlick(c.q.bestOn));
  assert.ok(onSlicks.length >= rivals(race).length - 3, `${onSlicks.length} of ${rivals(race).length} rivals set their best lap on slicks`);
  const top = Math.min(...rivals(race).map(c => c.q.best)), ours = Math.min(...mine.map(c => c.q.best));
  assert.ok(ours > top - 0.6, `our best ${ours.toFixed(3)} against the best rival ${top.toFixed(3)}: no free second`);
  assert.ok(mean(rivals(race).filter(c => c.q.best != null).map(c => c.q.best)) < top * 1.03, 'the field is on dry lap times, not wet ones');
  console.log(`      slicks ready with ${Math.round(dryAt)} s left; ${onSlicks.length} of ${rivals(race).length} rivals improved on slicks; best rival ${top.toFixed(3)}, Ferrari ${ours.toFixed(3)}`);
});

ok('practice with rain on the way: the rivals bring their one-lap run forward and bank a dry lap', () => {
  // dry for the first quarter of an hour, then rain to the end. A planned qualifying simulation at half an hour would be in the wet.
  const race = createRace(config({ type: 'practice', circuitId: 'albert-park', seed: 3, weather: wx([[-0.3, 0], [0.25, 0], [0.33, 0.5], [1.5, 0.5]]) }));
  while (!race.done) race.step(0.5);
  const all = rivals(race), dry = all.filter(c => c.q.best != null && WX.isSlick(c.q.bestOn));
  assert.equal(dry.length, all.length, 'every rival has a dry lap on the board');
  const quick = all.filter(c => c.q.pub.runs >= 2).length; assert.ok(quick >= all.length - 2, 'and they kept running in the rain afterwards');
  const top = Math.min(...all.map(c => c.q.best)), ref = createRace(config({ type: 'practice', circuitId: 'albert-park', seed: 3 })); while (!ref.done) ref.step(0.5);
  const topDry = Math.min(...rivals(ref).map(c => c.q.best));
  assert.ok(top < topDry * 1.012, `best lap before the rain ${top.toFixed(3)}, in a dry hour ${topDry.toFixed(3)}: a low fuel lap, not a set-up run`);
  console.log(`      best lap before the rain ${top.toFixed(3)}, best lap of a dry session ${topDry.toFixed(3)}`);
});

ok('reliability: about one and a half failures a Grand Prix on the 2026 grid, never more than three in one race', () => {
  const counts = []; for (let seed = 1; seed <= 400; seed++) counts.push(createRace(config({ circuitId: 'zandvoort', pct: 25, seed })).R.cars.filter(c => c.mech).length);
  assert.ok(Math.max(...counts) <= 3, `most failures drawn for one race: ${Math.max(...counts)}`);
  const m = mean(counts); assert.ok(m > 0.5 && m < 1.8, `mean ${m.toFixed(2)}`);
  assert.ok(counts.filter(x => x === 0).length > 40, 'and plenty of races with none');
  // sprint: a third of the distance, fewer still
  const sprint = mean(Array.from({ length: 200 }, (_, i) => createRace(config({ type: 'sprint', circuitId: 'zandvoort', laps: 24, seed: i + 1 })).R.cars.filter(c => c.mech).length));
  assert.ok(sprint < m * 0.6, `sprint mean ${sprint.toFixed(2)}`);
  console.log(`      failures drawn per race over 400 races: mean ${m.toFixed(2)}, none in ${counts.filter(x => x === 0).length}, three in ${counts.filter(x => x === 3).length}; sprint mean ${sprint.toFixed(2)}`);
});

console.log(`\n${n} timed weather checks passed`);
