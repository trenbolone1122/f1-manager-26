// F1 Manager 26: the pit wall's commands change the race. Run: node tests/fm_race_engineer-commands.mjs
import assert from 'node:assert/strict';
import { createRace, simulateSession, config, mean, car } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const live = (o) => createRace(config(o));
const toLap = (race, id, lap) => { const c = car(race, id); while (!race.done && c.lapsDone < lap && !c.out) race.step(0.25); return c; };
const cmd = (race, c) => assert.equal(race.command(c), true, `command ${JSON.stringify(c)} accepted`);

ok('pace: pushing wears the tyres faster and laps quicker, conserving does the opposite', () => {
  const wear = {}, laps = {}, kk = {}, elapsed = {};
  // A change to race order can put a different rival in an incident (in
  // Sakhir seed 4 only the Attack run drew a VSC). Never compare six green
  // laps to a neutralised run. Keep mode, stop and wear checks on every run.
  const seeds = [3, 4, 5, 6, 7, 8];
  for (const mode of ['attack', 'push', 'balanced', 'conserve']) {
    const w = [];
    elapsed[mode] = {};
    for (const seed of seeds) {
      const race = live({ circuitId: 'sakhir', pct: 50, seed });
      cmd(race, { type: 'pace', driverId: 'leclerc', mode });
      kk[mode] = car(race, 'leclerc').k;          // the pace factor: lap time relative to the ideal lap
      const c = toLap(race, 'leclerc', 6);
      assert.equal(c.pace, mode); assert.equal(c.out, false); assert.equal(c.stops, 0);
      assert.equal(race.snapshot().cars.find(x => x.driverId === 'leclerc').pace, mode);
      w.push(c.tyre.eff);
      if (!race.R.neutralId) elapsed[mode][seed] = c.lapStartT;
    }
    wear[mode] = mean(w);
  }
  const paired = seeds.filter(seed => Number.isFinite(elapsed.attack[seed]) && Number.isFinite(elapsed.conserve[seed]));
  assert.ok(paired.length >= 3, 'need at least three matched green races');
  for (const mode of ['attack', 'conserve']) laps[mode] = mean(paired.map(seed => elapsed[mode][seed]));
  console.log('      paired green runs:', paired.length, 'of', seeds.length);
  assert.ok(wear.attack > wear.push * 1.1 && wear.push > wear.balanced * 1.1 && wear.balanced > wear.conserve * 1.2, `tyre wear after six laps: ${JSON.stringify(wear)}`);
  assert.ok(kk.attack < kk.push && kk.push < kk.balanced && kk.balanced < kk.conserve, 'each step up in pace is a quicker lap');
  assert.ok((kk.conserve - kk.attack) / kk.balanced > 0.007, 'attack to conserve is worth more than 0.7 percent of a lap');
  assert.ok(laps.attack < laps.conserve - 0.3, `six laps took ${laps.attack.toFixed(1)} s attacking, ${laps.conserve.toFixed(1)} s conserving`);
  console.log(`      tyre age equivalent after 6 laps: attack ${wear.attack.toFixed(1)}, push ${wear.push.toFixed(1)}, balanced ${wear.balanced.toFixed(1)}, conserve ${wear.conserve.toFixed(1)}; attack is ${(laps.conserve - laps.attack).toFixed(1)} s up on conserve`);
  assert.equal(live({}).command({ type: 'pace', driverId: 'leclerc', mode: 'warp' }), false);
  assert.equal(live({}).command({ type: 'pace', driverId: 'norris', mode: 'push' }), false, 'only the player cars take orders');
});

ok('energy: Overtake Mode drains the battery, harvesting fills it', () => {
  const b = {};
  for (const mode of ['overtake', 'balanced', 'harvest']) {
    const race = live({ circuitId: 'monza', pct: 50, seed: 2 });
    toLap(race, 'hamilton', 1); cmd(race, { type: 'energy', driverId: 'hamilton', mode });
    const c = toLap(race, 'hamilton', 3); b[mode] = c.battery;
  }
  assert.ok(b.harvest > b.balanced + 0.05 && b.balanced > b.overtake + 0.05, `battery after two laps: ${JSON.stringify(b)}`);
});

ok('box, cancelBox and plan: the car does what the pit wall says', () => {
  // box now, for a named tyre
  let race = live({ circuitId: 'silverstone', pct: 50, seed: 2 });
  let c = toLap(race, 'leclerc', 4); const start = c.tyre.compound;
  cmd(race, { type: 'box', driverId: 'leclerc', compound: 'H', when: 'now' });
  assert.deepEqual(race.snapshot().cars.find(x => x.driverId === 'leclerc').box, { compound: 'H', when: 'now' });
  toLap(race, 'leclerc', 6);
  let st = race.R.stops.filter(s => s.driverId === 'leclerc');
  assert.equal(st.length, 1); assert.equal(st[0].lap, 5); assert.equal(st[0].to, 'H'); assert.equal(st[0].from, start); assert.equal(st[0].why, 'call');
  assert.equal(c.tyre.compound, 'H'); assert.equal(c.stops, 1);
  // box on a later lap
  race = live({ circuitId: 'silverstone', pct: 50, seed: 2 }); c = toLap(race, 'hamilton', 2);
  cmd(race, { type: 'box', driverId: 'hamilton', compound: 'S', when: 6 });
  toLap(race, 'hamilton', 7); st = race.R.stops.filter(s => s.driverId === 'hamilton');
  assert.equal(st.length, 1); assert.equal(st[0].lap, 6); assert.equal(st[0].to, 'S');
  // cancel
  race = live({ circuitId: 'silverstone', pct: 50, seed: 2 }); c = toLap(race, 'leclerc', 4);
  cmd(race, { type: 'box', driverId: 'leclerc', compound: 'H' }); cmd(race, { type: 'cancelBox', driverId: 'leclerc' });
  assert.equal(c.box, null); toLap(race, 'leclerc', 6);
  assert.equal(race.R.stops.filter(s => s.driverId === 'leclerc').length, 0, 'a cancelled stop does not happen');
  // a new plan: the car follows it without further calls
  race = live({ circuitId: 'silverstone', pct: 50, seed: 2 }); c = toLap(race, 'leclerc', 1);
  cmd(race, { type: 'plan', driverId: 'leclerc', stints: [{ compound: c.tyre.compound, laps: 7 }, { compound: 'H', laps: 10 }, { compound: 'S', laps: 9 }] });
  assert.deepEqual(race.snapshot().cars.find(x => x.driverId === 'leclerc').plan.map(s => s.laps), [7, 10, 9]);
  while (!race.done) race.step(0.5);          // no further calls: the car runs the plan itself
  const res = race.result(), mine = res.stops.filter(s => s.driverId === 'leclerc' && s.why === 'plan');
  if (!res.safetyCars && res.classification.find(r => r.driverId === 'leclerc').status === 'FIN') assert.deepEqual(mine.map(s => [s.lap, s.to]), [[7, 'H'], [17, 'S']]);
  else assert.ok(mine.length >= 1);
  console.log(`      plan followed: ${mine.map(s => `lap ${s.lap} to ${s.to}`).join(', ')}`);
});

// A green race is not necessarily clear air. The earlier stop may put the player
// behind a pack that will have pitted by the planned lap. Run the same experiment
// both alone (fresh-tyre benefit) and against the full field (actual race outcome).
function undercutPairs(clearAir) {
  const pairs = [], id = 'leclerc';
  for (let seed = 1; seed <= 80; seed++) {
    const runs = [];
    let lap0;
    for (const offset of [-2, 0]) {
      const cfg = config({ circuitId: 'sakhir', pct: 50, seed });
      if (clearAir) cfg.entries = cfg.entries.filter(e => e.driverId === id);
      const race = createRace(cfg);
      assert.equal(race.R.cars.length, clearAir ? 1 : 22);
      const c = toLap(race, id, 2);
      if (c.out || race.R.neutralId) break;
      lap0 ??= c.plan[0].laps;
      assert.equal(c.plan[0].laps, lap0, `seed ${seed}: same initial plan`);
      const stopLap = lap0 + offset, start = c.tyre.compound, next = c.plan[1].compound;
      cmd(race, { type: 'plan', driverId: id, stints: [{ compound: start, laps: stopLap }, { compound: next, laps: cfg.laps - stopLap }] });
      toLap(race, id, lap0 + 2);
      if (c.out || race.R.neutralId) break;
      // A missing, extra or mistimed stop is a failure, not an excluded sample.
      const stops = race.R.stops.filter(s => s.driverId === id);
      assert.deepEqual(stops.map(s => [s.lap, s.from, s.to, s.why]), [[stopLap, start, next, 'plan']], `seed ${seed}: planned stop on lap ${stopLap}`);
      assert.equal(c.stops, 1); assert.equal(c.tyre.compound, next);
      assert.equal(c.lapsDone, lap0 + 2); assert.ok(Number.isFinite(c.lapStartT) && c.lapStartT > 0);
      runs.push({ time: c.lapStartT, pos: c.pos });
    }
    if (runs.length === 2) {
      const [early, planned] = runs;
      pairs.push({ gain: planned.time - early.time, places: planned.pos - early.pos });
    }
  }
  assert.ok(pairs.length >= 40, `only ${pairs.length} green comparisons`);
  return pairs;
}

ok('an undercut in clear air gains time two laps after the planned stop', () => {
  const gains = undercutPairs(true).map(p => p.gain);
  const g = mean(gains), wins = gains.filter(x => x > 0).length;
  assert.ok(g > 0.4 && wins >= gains.length * 0.6, `undercut gain ${g.toFixed(2)} s, ahead in ${wins} of ${gains.length}`);
  console.log(`      clear air: mean gain ${g.toFixed(2)} s, ahead in ${wins} of ${gains.length} races`);
});

ok('in traffic an undercut can win or lose the player time and track position', () => {
  const pairs = undercutPairs(false);
  // Require a material swing in each direction in at least one race in five,
  // not just a rare slow stop or a few hundredths at the timing line.
  const wins = pairs.filter(p => p.gain > 0.4), losses = pairs.filter(p => p.gain < -0.4);
  assert.ok(wins.length >= pairs.length * 0.2 && losses.length >= pairs.length * 0.2,
    `full field: ${wins.length} gains and ${losses.length} losses over 0.4 s in ${pairs.length} races`);
  assert.ok(wins.some(p => p.places > 0), 'an early stop can gain a place');
  assert.ok(losses.some(p => p.places < 0), 'an early stop can cost a place');
  console.log(`      full field: mean gain ${mean(pairs.map(p => p.gain)).toFixed(2)} s, ${wins.length} gains and ${losses.length} losses over 0.4 s in ${pairs.length} races`);
});

ok('instructions, team orders and the automatic engineer', () => {
  const race = live({ circuitId: 'monza', pct: 25, seed: 3 });
  toLap(race, 'leclerc', 1);
  for (const kind of ['defend', 'noFight', 'kerbs', 'liftCoast']) { cmd(race, { type: 'instruction', driverId: 'leclerc', kind, on: true }); assert.equal(car(race, 'leclerc').instr[kind], true); cmd(race, { type: 'instruction', driverId: 'leclerc', kind, on: false }); assert.equal(car(race, 'leclerc').instr[kind], false); }
  assert.equal(race.command({ type: 'instruction', driverId: 'leclerc', kind: 'fly', on: true }), false);
  for (const kind of ['hold', 'swap', 'free']) { cmd(race, { type: 'order', kind }); assert.equal(race.snapshot().order, kind); }
  assert.equal(race.command({ type: 'order', kind: 'crash' }), false);
  cmd(race, { type: 'auto', driverId: 'leclerc', on: true }); cmd(race, { type: 'auto', driverId: 'hamilton', on: true });
  assert.equal(race.snapshot().cars.find(x => x.driverId === 'leclerc').auto, true);
  const res = race.finish();
  assert.equal(res.completed, true);
  for (const id of ['leclerc', 'hamilton']) { const r = res.classification.find(x => x.driverId === id); if (r.status === 'FIN') assert.ok(r.pits >= 1 && new Set(r.tyres).size >= 2, `${id}: the engineer made the stop (${r.tyres.join('')})`); }
  // lifting and coasting: slower laps, more charge
  const a = live({ circuitId: 'monza', pct: 50, seed: 3 }), b = live({ circuitId: 'monza', pct: 50, seed: 3 });
  cmd(b, { type: 'instruction', driverId: 'hamilton', kind: 'liftCoast', on: true });
  const ca = toLap(a, 'hamilton', 6), cb = toLap(b, 'hamilton', 6);
  assert.ok(cb.battery > ca.battery + 0.03 && cb.lapStartT > ca.lapStartT, 'lift and coast charges the battery and costs lap time');
});

ok('the instant sim plays the two player cars with the same engineer', () => {
  const res = simulateSession(config({ circuitId: 'silverstone', pct: 50, seed: 8 }));
  for (const id of ['leclerc', 'hamilton']) { const r = res.classification.find(x => x.driverId === id); assert.ok(r.status === 'DNF' || (r.pits >= 1 && new Set(r.tyres).size >= 2)); }
  const again = simulateSession(config({ circuitId: 'silverstone', pct: 50, seed: 8 }));
  assert.deepEqual(again.classification.map(r => [r.driverId, r.time]), res.classification.map(r => [r.driverId, r.time]));
});

ok('after the flag the pace setting is still the one the pit wall chose', () => {
  const race = live({ circuitId: 'monza', laps: 5, seed: 6 });
  toLap(race, 'leclerc', 1); cmd(race, { type: 'pace', driverId: 'leclerc', mode: 'push' }); cmd(race, { type: 'pace', driverId: 'hamilton', mode: 'balanced' });
  while (!race.done) race.step(0.5);
  for (let i = 0; i < 40; i++) race.step(0.5);          // the cool-down lap
  const snap = race.snapshot(), lec = snap.cars.find(x => x.driverId === 'leclerc'), ham = snap.cars.find(x => x.driverId === 'hamilton');
  if (!lec.out) { assert.equal(lec.finished, true); assert.equal(lec.pace, 'push'); }
  if (!ham.out) { assert.equal(ham.finished, true); assert.equal(ham.pace, 'balanced'); }
  assert.ok(!lec.out || !ham.out);
  const c = car(race, 'leclerc'); if (!c.out) assert.ok(c.v < 75, `the car slows on the cool-down lap: ${c.v.toFixed(0)} m/s`);
});

console.log(`\n${n} command checks passed`);
