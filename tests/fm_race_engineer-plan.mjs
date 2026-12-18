// F1 Manager 26: the player's plan, set on the grid or during the race, is the plan the car runs.
// Run: node tests/fm_race_engineer-plan.mjs
import assert from 'node:assert/strict';
import { createRace, simulateSession, config, car, row, wx } from './fm_race_engineer-helpers.mjs';
import { onGrid } from '../js/race/pitwall.js';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const live = (o) => createRace(config({ live: true, ...o }));
const cmd = (race, c) => assert.equal(race.command(c), true, `command ${JSON.stringify(c)} accepted`);
const snapCar = (race, id) => race.snapshot().cars.find((x) => x.driverId === id);
const planOf = (race, id) => snapCar(race, id).plan.map((s) => s.compound + s.laps).join('-');
const stopsOf = (res, id) => res.stops.filter((s) => s.driverId === id);
const toLap = (race, id, lap) => { const c = car(race, id); while (!race.done && c.lapsDone < lap && !c.out) race.step(0.25); return c; };
const toGreen = (race) => { while (!race.done && race.R.tGo == null) race.step(0.1); };
const finish = (race) => { while (!race.done) race.step(0.25); return race.result(); };
const P1 = [{ compound: 'S', laps: 6 }, { compound: 'M', laps: 10 }, { compound: 'H', laps: 10 }];          // two stops, starts on softs
const P2 = [{ compound: 'H', laps: 15 }, { compound: 'M', laps: 11 }];                                       // one stop, starts on hards
const key = (p) => p.map((s) => s.compound + s.laps).join('-');

ok('on the grid: each car takes its own start tyre and stop count, and runs them', () => {
  let clean = 0;
  for (const seed of [2, 3, 4, 5, 6, 7]) {
    const race = live({ circuitId: 'silverstone', pct: 50, seed });
    assert.equal(race.R.N, 26);
    const a = car(race, 'leclerc'), b = car(race, 'hamilton');
    race.step(1);          // the cars stand on the grid, the lights have not started
    assert.ok(onGrid(race.R, a) && onGrid(race.R, b));
    assert.notEqual(planOf(race, 'leclerc'), key(P1)); assert.notEqual(planOf(race, 'hamilton'), key(P2));
    assert.notEqual(a.tyre.compound, 'S'); assert.notEqual(b.tyre.compound, 'H');
    cmd(race, { type: 'plan', driverId: 'leclerc', stints: P1 });
    assert.equal(planOf(race, 'hamilton') === key(P2), false, 'one car at a time: the other car is untouched');
    cmd(race, { type: 'plan', driverId: 'hamilton', stints: P2 });
    // the car is refitted where it stands: the tyre on it, the list of sets used and the plan all agree
    assert.equal(a.tyre.compound, 'S'); assert.equal(b.tyre.compound, 'H');
    assert.deepEqual(a.used, ['S']); assert.deepEqual(b.used, ['H']);
    assert.equal(a.tyre.age, 0); assert.equal(a.stops, 0); assert.equal(b.stops, 0);
    assert.equal(planOf(race, 'leclerc'), key(P1)); assert.equal(planOf(race, 'hamilton'), key(P2));
    assert.equal(snapCar(race, 'leclerc').tyre.compound, 'S'); assert.equal(snapCar(race, 'hamilton').tyre.compound, 'H');
    // the pit wall does not put its own plan back: lap after lap the plan is still the player's
    let held = true, lap = 0;
    while (!race.done) {
      race.step(0.25);
      if (a.lapsDone !== lap) { lap = a.lapsDone; if (!a.out && a.stops === 0 && planOf(race, 'leclerc') !== key(P1)) held = false; if (!b.out && b.stops === 0 && planOf(race, 'hamilton') !== key(P2)) held = false; }
    }
    assert.ok(held, `seed ${seed}: the plan stayed the player's until the first stop`);
    const res = race.result(), ra = row(res, 'leclerc'), rb = row(res, 'hamilton');
    assert.equal(ra.tyres[0], 'S', 'the result shows the start tyre'); assert.equal(rb.tyres[0], 'H');
    if (ra.status !== 'FIN' || rb.status !== 'FIN') continue;          // a retirement ends the plan early: not this check
    // (a safety car does not move a plan the player set: the pit wall only advises him)
    clean++;
    assert.deepEqual(stopsOf(res, 'leclerc').map((s) => [s.lap, s.from, s.to, s.why]), [[6, 'S', 'M', 'plan'], [16, 'M', 'H', 'plan']], `seed ${seed} leclerc`);
    assert.deepEqual(stopsOf(res, 'hamilton').map((s) => [s.lap, s.from, s.to, s.why]), [[15, 'H', 'M', 'plan']], `seed ${seed} hamilton`);
    assert.deepEqual(ra.tyres, ['S', 'M', 'H']); assert.deepEqual(rb.tyres, ['H', 'M']);
    assert.equal(ra.pits, 2); assert.equal(rb.pits, 1);
    assert.ok(!res.penalties || !res.penalties.some((p) => p.driverId === 'leclerc' || p.driverId === 'hamilton'), 'two compounds each: no penalty');
  }
  assert.ok(clean >= 4, `${clean} of 6 seeds had both cars at the flag`);
  console.log(`      ${clean} races with both cars at the flag: leclerc S6-M10-H10 stopped laps 6 and 16, hamilton H15-M11 stopped lap 15`);
});

ok('on the grid: the start tyre can be changed again, and back, without leaving a trace', () => {
  const race = live({ circuitId: 'silverstone', pct: 50, seed: 3 }); race.step(0.5);
  const a = car(race, 'leclerc'), first = a.tyre.compound, plan0 = planOf(race, 'leclerc');
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: P1 }); assert.deepEqual(a.used, ['S']);
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: [{ compound: 'I', laps: 5 }, { compound: 'M', laps: 21 }] });
  assert.equal(a.tyre.compound, 'I'); assert.deepEqual(a.used, ['I']); assert.equal(race.R.usedRain, true);
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: plan0.split('-').map((x) => ({ compound: x[0], laps: +x.slice(1) })) });
  assert.equal(a.tyre.compound, first); assert.deepEqual(a.used, [first]); assert.equal(planOf(race, 'leclerc'), plan0);
  assert.equal(race.R.usedRain, false, 'a rain tyre taken off again on the grid does not waive the two compound rule');
  // the same plan twice is no change
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: P1 }); cmd(race, { type: 'plan', driverId: 'leclerc', stints: P1 });
  assert.deepEqual(a.used, ['S']); assert.equal(planOf(race, 'leclerc'), key(P1));
  // rival cars take no orders, and a plan with no known tyre is refused or repaired, never a crash
  assert.equal(race.command({ type: 'plan', driverId: 'norris', stints: P1 }), false);
  assert.equal(race.command({ type: 'plan', driverId: 'leclerc', stints: [] }), false);
});

ok('after lights out the tyre on the car is the first stint, as before', () => {
  const race = live({ circuitId: 'silverstone', pct: 50, seed: 3 });
  toGreen(race); race.step(0.5);
  const a = car(race, 'leclerc'), on = a.tyre.compound;
  assert.equal(onGrid(race.R, a), false);
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: [{ compound: on === 'S' ? 'H' : 'S', laps: 8 }, { compound: 'H', laps: 18 }] });
  assert.equal(a.tyre.compound, on, 'no refit once the race is on'); assert.deepEqual(a.used, [on]);
  assert.equal(planOf(race, 'leclerc'), `${on}8-H18`);
});

ok('a plan applied during the race still works: the stops come on the planned laps', () => {
  let clean = 0;
  for (const seed of [2, 3, 4, 5]) {
    const race = live({ circuitId: 'silverstone', pct: 50, seed });
    const c = toLap(race, 'hamilton', 3); const on = c.tyre.compound;
    cmd(race, { type: 'plan', driverId: 'hamilton', stints: [{ compound: on, laps: 9 }, { compound: 'S', laps: 8 }, { compound: 'H', laps: 9 }] });
    assert.equal(planOf(race, 'hamilton'), `${on}9-S8-H9`);
    const res = finish(race);
    if (row(res, 'hamilton').status !== 'FIN') continue;
    clean++;
    assert.deepEqual(stopsOf(res, 'hamilton').map((s) => [s.lap, s.to, s.why]), [[9, 'S', 'plan'], [17, 'H', 'plan']], `seed ${seed}`);
  }
  assert.ok(clean >= 3, `${clean} races finished`);
});

ok('a stint the player made longer than the tyre lasts is still his: the crew does not box the car early for worn tyres', () => {
  let clean = 0;
  for (const seed of [2, 3, 4, 5, 6, 7]) {
    for (const [circuitId, pct, plan] of [['silverstone', 50, [{ compound: 'S', laps: 14 }, { compound: 'H', laps: 12 }]], ['albert-park', 25, [{ compound: 'S', laps: 7 }, { compound: 'H', laps: 4 }, { compound: 'M', laps: 4 }]]]) {
      const race = live({ circuitId, pct, seed }); race.step(0.5);
      const id = race.R.cars.filter((x) => x.isPlayer)[0].driverId, c = car(race, id);
      cmd(race, { type: 'plan', driverId: id, stints: plan });
      assert.equal(planOf(race, id), key(plan));
      while (!race.done && c.stops < 1 && !c.out) race.step(0.25);
      if (c.out) continue;
      clean++;
      const first = race.R.stops.find((s) => s.driverId === id);
      assert.deepEqual([first.lap, first.from, first.to, first.why], [plan[0].laps, 'S', 'H', 'plan'], `${circuitId} seed ${seed}: first stop ${JSON.stringify(first)}`);
    }
  }
  assert.ok(clean >= 8, `${clean} of 12 races reached the first stop`);
  console.log(`      ${clean} races: softs kept on to the planned lap every time`);
  // with no stop left in the plan the crew's last resort is still there: dead tyres and no call bring the car in
  const race = live({ circuitId: 'silverstone', pct: 50, seed: 3, weather: wx([[-0.3, 0], [1.5, 0]]) }); race.step(0.5);
  const id = race.R.cars.filter((x) => x.isPlayer)[0].driverId, c = car(race, id);
  cmd(race, { type: 'plan', driverId: id, stints: [{ compound: 'S', laps: 26 }] });
  while (!race.done && c.stops < 1 && !c.out && c.lapsDone < 20) race.step(0.25);
  if (!c.out) { const s = race.R.stops.find((x) => x.driverId === id); assert.ok(s && s.why === 'worn', `one stint of softs to the flag: the crew still boxes the car, ${JSON.stringify(s)}`); }
});

ok('a plan kept from an earlier visit to this grid is on the cars when the session opens again', () => {
  const plans = { leclerc: P1, hamilton: P2 };
  const race = live({ circuitId: 'silverstone', pct: 50, seed: 4, plans });
  const a = car(race, 'leclerc'), b = car(race, 'hamilton');
  assert.equal(planOf(race, 'leclerc'), key(P1)); assert.equal(planOf(race, 'hamilton'), key(P2));
  assert.equal(a.tyre.compound, 'S'); assert.equal(b.tyre.compound, 'H'); assert.deepEqual(a.used, ['S']); assert.deepEqual(b.used, ['H']);
  // the same race as one where the player sets the plans by hand on the grid
  const hand = live({ circuitId: 'silverstone', pct: 50, seed: 4 });
  cmd(hand, { type: 'plan', driverId: 'leclerc', stints: P1 }); cmd(hand, { type: 'plan', driverId: 'hamilton', stints: P2 });
  const r1 = finish(race), r2 = finish(hand);
  assert.deepEqual(r1.classification.map((r) => [r.driverId, r.time, r.pits]), r2.classification.map((r) => [r.driverId, r.time, r.pits]));
  // one car only, and rubbish, are both fine
  const one = live({ circuitId: 'silverstone', pct: 50, seed: 4, plans: { hamilton: P2, leclerc: 'x', norris: P1 } });
  assert.equal(planOf(one, 'hamilton'), key(P2)); assert.notEqual(planOf(one, 'leclerc'), key(P1)); assert.notEqual(car(one, 'norris').tyre.compound === 'S' && planOf(one, 'norris') === key(P1), true);
  // a simulated race never reads them
  const base = config({ circuitId: 'silverstone', pct: 50, seed: 4 });
  const s1 = simulateSession(base), s2 = simulateSession({ ...base, plans });
  assert.deepEqual(s2.classification, s1.classification, 'simulated: same result with and without kept plans');
  assert.deepEqual(s2.stops, s1.stops);
});

ok('rain in the plan: a planned stop for intermediates keeps the stints after it', () => {
  // dry at the start, rain from about a third of the way: the player plans slicks, intermediates, then slicks again
  const weather = wx([[-0.3, 0], [0.25, 0], [0.33, 0.45], [0.6, 0.45], [0.7, 0], [1.5, 0]]);
  const race = live({ circuitId: 'silverstone', pct: 50, seed: 3, weather }); race.step(0.5);
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: [{ compound: 'M', laps: 9 }, { compound: 'I', laps: 9 }, { compound: 'S', laps: 8 }] });
  const c = car(race, 'leclerc');
  while (!race.done && c.stops < 1 && !c.out) race.step(0.25);
  if (c.out) { console.log('      (car retired before the stop in this seed: skipped)'); return; }
  const first = race.R.stops.find((s) => s.driverId === 'leclerc');
  assert.equal(first.to, 'I');
  const p = snapCar(race, 'leclerc').plan;
  assert.equal(p.length, 3, `the third stint is still planned after the stop: ${p.map((s) => s.compound + s.laps).join('-')}`);
  assert.equal(p[2].compound, 'S'); assert.equal(p.reduce((a, s) => a + s.laps, 0), race.R.N);
});

console.log(`\n${n} plan checks passed`);
