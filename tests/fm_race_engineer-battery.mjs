// F1 Manager 26, Update 16: every car starts a race and a sprint with a full battery.
// Run: node tests/fm_race_engineer-battery.mjs
import assert from 'node:assert/strict';
import { createRace, simulateSession, config, car, mean, PLAYERS } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const live = (o) => createRace(config({ live: true, ...o }));
const leadLap = (race) => Math.max(...race.R.cars.map((c) => c.lapsDone));

ok('race and sprint: 100% on the grid for all 22 cars, in the snapshot the HUD reads, until the lights go out', () => {
  for (const o of [{ circuitId: 'albert-park', pct: 25, seed: 3 }, { type: 'sprint', circuitId: 'shanghai', laps: 10, seed: 5 }, { circuitId: 'monaco', pct: 25, seed: 2, weather: { actual: { keys: [[-0.3, 0.5], [1.5, 0.5]] } } }]) {
    const race = live(o);
    assert.equal(race.R.cars.length, 22);
    let steps = 0;
    while (race.R.tGo == null) {
      const snap = race.snapshot();
      for (const c of snap.cars) assert.equal(c.battery, 1, `${o.circuitId} ${c.driverId}: ${c.battery} in the ${snap.phase} phase`);
      race.step(0.25); steps++; assert.ok(steps < 2000);
    }
    assert.ok(steps > 4, 'the wait before the lights was checked');
  }
});

ok('the player on Balanced: the charge is spent over six green-flag laps and settles', () => {
  const race = live({ circuitId: 'silverstone', pct: 25, seed: 1 });
  const c = car(race, PLAYERS[0]), seen = [];
  while (!race.done && !c.out && c.lapsDone < 6) {
    const l = c.lapsDone;
    race.step(0.25);
    assert.equal(race.R.flag, 'green', 'normal Balanced usage requires uninterrupted green running');
    if (c.lapsDone !== l && c.lapsDone >= 1) seen.push(c.battery);
  }
  assert.equal(seen.length, 6);
  assert.equal(c.energy, 'balanced');
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1] + 0.02, `falls towards its level: ${seen.map((x) => x.toFixed(2)).join(' ')}`);
  assert.ok(seen[0] > 0.8 && seen[0] < 0.95, `after lap 1: ${seen[0].toFixed(2)}`);
  assert.ok(seen[seen.length - 1] > 0.6 && seen[seen.length - 1] < 0.78, `after lap 6: ${seen[seen.length - 1].toFixed(2)}`);
  console.log(`      Balanced, end of laps 1 to 6: ${seen.map((x) => Math.round(x * 100) + '%').join(' ')}`);
});

ok('the player on Balanced: the safety car recharges the battery', () => {
  const race = live({ circuitId: 'silverstone', pct: 25, seed: 4 });
  const c = car(race, PLAYERS[0]);
  let recovered = 0;
  while (!race.done && !c.out && c.lapsDone < 6) {
    const flag = race.R.flag, before = c.battery;
    race.step(0.25);
    assert.equal(c.energy, 'balanced');
    if (race.R.flag !== flag) continue; // exclude steps that straddle a flag change
    if (flag === 'sc') recovered += c.battery - before;
    if (flag === 'green') assert.ok(c.battery <= before, 'no early recharge under green');
  }
  assert.equal(c.lapsDone, 6);
  assert.ok(race.R.safetyCars > 0, 'the safety car was deployed');
  assert.ok(recovered > 0.02, `charge gained under the safety car: ${recovered.toFixed(4)}`);
});

ok('the player on Overtake from the lights: just under four laps of it from a full battery', () => {
  const race = live({ circuitId: 'silverstone', pct: 25, seed: 4 });
  assert.equal(race.command({ type: 'energy', driverId: 'leclerc', mode: 'overtake' }), true);
  const c = car(race, 'leclerc'); let empty = null;
  while (!race.done && !c.out && c.lapsDone < 6 && empty == null) { race.step(0.25); if (c.battery < 0.04) empty = c.lapsDone + race.R.fwd(0, c.s) / race.R.L; }
  if (c.out) { console.log('      (car retired in this seed: skipped)'); return; }
  assert.ok(empty != null && empty > 3.2 && empty < 4.4, `empty after ${empty} laps`);
  console.log(`      empty after ${empty.toFixed(2)} laps`);
});

ok('the other pit walls: Overtake in the pack for the first three laps, nobody runs dry, then the same rhythm as before', () => {
  const share = {}, low = {};
  for (const circuitId of ['monza', 'suzuka', 'albert-park']) for (const seed of [1, 2]) {
    const race = createRace({ ...config({ circuitId, pct: 25, seed }), autoPlayer: true });
    let lead = 0;
    while (!race.done) {
      race.step(0.25);
      for (const c of race.R.cars) if (!c.out) assert.ok(c.battery >= 0 && c.battery <= 1);
      const l = leadLap(race);
      if (l !== lead) { lead = l; if (l <= 8) { const cs = race.R.cars.filter((c) => !c.out && !c.inPit); (share[l] = share[l] || []).push(cs.filter((c) => c.energy === 'overtake').length / cs.length); low[l] = Math.min(low[l] == null ? 1 : low[l], ...cs.map((c) => c.battery)); } }
    }
  }
  const s = (l) => mean(share[l]);
  assert.ok(s(1) > 0.7 && s(2) > 0.6 && s(3) > 0.5, `laps 1 to 3 on Overtake: ${[1, 2, 3].map((l) => s(l).toFixed(2)).join(' ')}`);
  assert.ok(low[1] > 0.6 && low[2] > 0.35, `lowest battery after laps 1 and 2: ${low[1].toFixed(2)} ${low[2].toFixed(2)}`);
  for (let l = 3; l <= 8; l++) assert.ok(low[l] > 0.1, `no car is run flat by its pit wall, lap ${l}: ${low[l].toFixed(2)}`);
  assert.ok(mean([5, 6, 7, 8].map(s)) < 0.65, 'after that the pack is no longer all on Overtake');
  console.log(`      share of the field on Overtake at the end of laps 1 to 8: ${[1, 2, 3, 4, 5, 6, 7, 8].map((l) => s(l).toFixed(2)).join(' ')}`);
});

ok('a simulated race still runs to the flag with plausible numbers', () => {
  // four seeds: one race has 0 to 4 passes on track here, so a single seed measured the seed
  let passes = 0;
  for (const seed of [6, 7, 8, 9]) {
    const res = simulateSession(config({ circuitId: 'albert-park', pct: 50, seed }));
    const fin = res.classification.filter((r) => r.status === 'FIN');
    assert.ok(fin.length >= 14, `seed ${seed}: ${fin.length} finishers`);
    passes += res.overtakes;
  }
  assert.ok(passes > 3, `${passes} overtakes in four races`);
});

ok('practice, qualifying and sprint qualifying: 100% in the garage and at the start of every run, for every car, and the lap times do not depend on it', () => {
  for (const o of [{ type: 'practice', circuitId: 'silverstone', seed: 4 }, { type: 'quali', circuitId: 'monza', seed: 3 }, { type: 'sprintQuali', circuitId: 'shanghai', seed: 5 }]) {
    const c0 = config(o); delete c0.laps; const race = createRace(c0), was = {}, runs = {}, back = {}; let low = 1, steps = 0;
    while (!race.done) {
      const snap = race.snapshot();
      for (const c of snap.cars) {
        const st = c.q.state;
        if (st === 'garage') { assert.equal(c.battery, 1, `${o.type} ${c.driverId}: ${c.battery} in the garage at ${Math.round(snap.t)} s`); if (was[c.driverId] && was[c.driverId] !== 'garage') back[c.driverId] = true; }
        else if (was[c.driverId] === 'garage') { assert.ok(c.battery > 0.99, `${o.type} ${c.driverId}: leaves the garage with ${c.battery}`); runs[c.driverId] = (runs[c.driverId] | 0) + 1; }
        else low = Math.min(low, c.battery);
        was[c.driverId] = st;
      }
      race.step(0.5); steps++; assert.ok(steps < 20000);
    }
    assert.ok(Object.keys(runs).length >= 20 && Object.values(runs).some((x) => x >= 2), `${o.type}: ${Object.keys(runs).length} cars went out`);
    assert.ok(Object.keys(back).length >= 18, `${o.type}: ${Object.keys(back).length} cars came back to the garage and were checked there`);
    assert.ok(low < 0.95 && low > 0.5, `${o.type}: the charge is used on a run, lowest ${low.toFixed(2)}`);
    // the battery is display only in a timed session: the same session with every car drained in the garage sets the same times
    const a = simulateSession(c0).classification.map((r) => [r.driverId, r.best]);
    const drained = createRace(c0); for (const c of drained.R.cars) c.battery = 0.3; while (!drained.done) drained.step(0.5);
    const full = createRace(c0); while (!full.done) full.step(0.5);
    assert.deepEqual(drained.finish().classification.map((r) => [r.driverId, r.best]), full.finish().classification.map((r) => [r.driverId, r.best]), `${o.type}: lap times with and without charge`);
    assert.equal(a.length, full.R.cars.length);
    console.log(`    ${o.type}: ${Object.keys(runs).length} cars, ${Object.values(runs).reduce((x, y) => x + y, 0)} runs, lowest charge on a run ${Math.round(low * 100)}%`);
  }
});

console.log(`\n${n} battery checks passed`);
