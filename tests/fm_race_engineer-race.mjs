// F1 Manager 26: full races from the race model at 25, 50 and 100 percent distance. Run: node tests/fm_race_engineer-race.mjs
import assert from 'node:assert/strict';
import { SIM, createRace, simulateSession, config, entries, lapsFor, mean } from './fm_race_engineer-helpers.mjs';

let n = 0; const ok = (name, f) => { f(); n++; console.log('ok  ' + name); };
const es = entries();
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

function checkRace(res, id, pct, ms) {
  const info = SIM.circuitInfo(id), N = lapsFor(id, pct), cl = res.classification;
  assert.equal(res.type, 'race'); assert.equal(res.circuitId, id); assert.equal(res.completed, true); assert.equal(res.laps, N);
  assert.equal(cl.length, 22);
  assert.equal(new Set(cl.map(r => r.driverId)).size, 22);
  assert.deepEqual(cl.map(r => r.pos), Array.from({ length: 22 }, (_, i) => i + 1));
  assert.deepEqual(cl.map(r => r.grid).slice().sort((a, b) => a - b), Array.from({ length: 22 }, (_, i) => i + 1));
  const fin = cl.filter(r => r.status === 'FIN'), out = cl.filter(r => r.status !== 'FIN');
  assert.ok(fin.length >= 14, `${fin.length} finishers`);
  assert.ok(out.length <= 8 && out.every(r => r.reason && r.pos > fin.length), 'retirements are classified last, each with a reason');
  // the winner: full distance, a believable race time
  const w = cl[0], e = es.find(x => x.driverId === w.driverId);
  assert.equal(w.laps, N); assert.equal(w.gap, 0);
  const ref = SIM.lapTime(info, e, { compound: 'M', mode: 'race', fuel: 0.5 }) * N + w.pits * info.pitLoss;
  const lo = 0.985, hi = 1.03 + res.safetyCars * (0.05 + 4 / N) + 12 / (ref || 1);
  assert.ok(w.time > ref * lo && w.time < ref * hi, `${id} ${pct}%: winner ${w.time.toFixed(0)} s vs ${ref.toFixed(0)} s (${res.safetyCars} safety cars)`);
  // gaps grow down the order; lapped cars come after cars on the lead lap
  let prev = 0, lapped = false;
  for (const r of fin) {
    if (r.laps === N) { assert.ok(!lapped, 'lead-lap cars first'); assert.ok(typeof r.gap === 'number' && r.gap >= prev - 1e-6, `gap order at P${r.pos}`); prev = r.gap; }
    else { lapped = true; assert.ok(r.laps < N && r.laps >= N - Math.max(3, Math.ceil(N * 0.08)), `P${r.pos} did ${r.laps} of ${N} laps`); assert.match(String(r.gap), /LAP/); }
  }
  assert.ok(fin.filter(r => r.laps === N).length >= 6, 'at least six cars on the lead lap');
  assert.ok(cl[1].gap < 60, `P2 is ${cl[1].gap} s back`);
  // points
  for (const r of cl) assert.equal(r.points, r.status === 'FIN' && r.pos <= 10 ? POINTS[r.pos - 1] : 0);
  // stops: a dry race needs two slick compounds, so every finisher stopped; nobody stops absurdly often
  const maxStops = Math.max(2, Math.ceil(N / 9)) + 2;
  for (const r of fin) {
    assert.ok(r.pits >= 1 && r.pits <= maxStops, `${r.driverId} made ${r.pits} stops in ${N} laps`);
    assert.ok(new Set(r.tyres.filter(c => 'SMH'.includes(c))).size >= 2, `${r.driverId} used ${r.tyres.join('')}`);
    assert.equal(res.stops.filter(s => s.driverId === r.driverId).length, r.pits);
  }
  for (const s of res.stops) assert.ok(s.time >= 1.8 && s.time < 40 && s.lap >= 1 && s.lap <= N && s.to, 'a stop has a lap, a time and a tyre');
  const st = res.stops.map(s => s.time).sort((x, y) => x - y);
  assert.ok(st[st.length >> 1] < 3.6 && mean(st) < 5.5, `stops: median ${st[st.length >> 1]} s, mean ${mean(st).toFixed(2)} s`);
  // fastest lap and events
  assert.ok(res.fastestLap && res.fastestLap.time > info.lap * 0.99 && res.fastestLap.time < info.lap * 1.08, 'fastest lap near the target');
  assert.equal(Math.min(...fin.map(r => r.best).filter(Boolean)), res.fastestLap.time);
  assert.ok(res.events.some(v => v.type === 'start') && res.events.some(v => v.type === 'finish'));
  assert.ok(res.overtakes >= 0 && res.overtakes < 4 * N + 40);
  assert.equal(res.conditions, 'dry');
  assert.ok(ms < 8000, `${id} ${pct}% took ${ms} ms`);
}

for (const [id, seed] of [['monza', 1], ['monaco', 2], ['silverstone', 3]]) for (const pct of [25, 50, 100]) {
  ok(`${id} at ${pct}%: finishes with plausible gaps, stops and retirements`, () => {
    const t0 = Date.now(), res = simulateSession(config({ circuitId: id, pct, seed })), ms = Date.now() - t0;
    checkRace(res, id, pct, ms);
    const fin = res.classification.filter(r => r.status === 'FIN');
    console.log(`      ${res.laps} laps in ${ms} ms: winner ${res.classification[0].driverId}, P2 +${res.classification[1].gap}, P10 ${typeof res.classification[9].gap === 'number' ? '+' : ''}${res.classification[9].gap}, ${fin.length} finishers, ${res.stops.length} stops, ${res.overtakes} overtakes, ${res.safetyCars} safety cars`);
  });
}

ok('a season of seeds: no race breaks, retirements and safety cars stay in range', () => {
  let dnf = 0, sc = 0, races = 0, ot = 0, t0 = Date.now();
  for (const id of ['spa', 'suzuka', 'baku', 'marina-bay', 'interlagos', 'red-bull-ring']) for (const seed of [11, 12]) {
    const res = simulateSession(config({ circuitId: id, pct: 50, seed }));
    checkRace(res, id, 50, 0); races++; dnf += res.classification.filter(r => r.status !== 'FIN').length; sc += res.safetyCars; ot += res.overtakes;
  }
  assert.ok(dnf / races >= 0.5 && dnf / races <= 5, `${(dnf / races).toFixed(1)} retirements a race`);
  assert.ok(sc / races <= 2.5, `${(sc / races).toFixed(1)} safety cars a race`);
  console.log(`      ${races} half-distance races in ${Date.now() - t0} ms: ${(dnf / races).toFixed(1)} retirements, ${(sc / races).toFixed(1)} safety cars, ${(ot / races).toFixed(0)} overtakes a race`);
});

ok('the same seed gives the same race, another seed a different one', () => {
  const a = simulateSession(config({ circuitId: 'silverstone', pct: 50, seed: 7 }));
  const b = simulateSession(config({ circuitId: 'silverstone', pct: 50, seed: 7 }));
  const c = simulateSession(config({ circuitId: 'silverstone', pct: 50, seed: 8 }));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.notEqual(JSON.stringify(a.classification), JSON.stringify(c.classification));
});

ok('the live race is the same model: stepping it at any frame size gives the instant result', () => {
  const cfg = () => ({ ...config({ circuitId: 'monza', pct: 25, seed: 9 }), autoPlayer: true });
  const ref = simulateSession(config({ circuitId: 'monza', pct: 25, seed: 9 }));
  for (const dt of [1 / 60, 16 / 60, 1.6]) {       // 1x at 60 Hz, 16x at 60 Hz, 16x at 10 Hz
    const race = createRace(cfg()); let guard = 0;
    while (!race.done && guard++ < 2e6) race.step(dt);
    assert.ok(race.done, `race finishes at dt ${dt}`);
    const res = race.result();
    assert.deepEqual(res.classification.map(r => r.driverId), ref.classification.map(r => r.driverId), `same order at dt ${dt.toFixed(3)}`);
    assert.ok(Math.abs(res.classification[0].time - ref.classification[0].time) < 0.11, 'same winning time');
  }
});

ok('the snapshot carries what the view and the HUD read', () => {
  const race = createRace(config({ circuitId: 'monza', pct: 25, seed: 3 }));
  let s = race.snapshot();
  assert.equal(s.phase, 'grid'); assert.equal(s.cars.length, 22); assert.equal(s.totalLaps, 13); assert.equal(s.ranking.length, 22);
  let sawLights = false;
  while (race.t < 200) { race.step(0.25); s = race.snapshot(); if (s.lights > 0) sawLights = true; }
  assert.ok(sawLights, 'five lights before the start');
  assert.equal(s.phase, 'racing'); assert.ok(s.lap >= 2);
  assert.equal(s.ranking[0], s.cars.find(c => c.pos === 1).driverId);
  const L = race.track.L;
  for (const c of s.cars) {
    assert.ok(typeof c.s === 'number' && c.s >= 0 && c.s < L + 1 && typeof c.d === 'number' && c.v >= 0, 'position on the track');
    assert.ok(c.out || (c.pos >= 1 && c.pos <= 22 && c.tyre && 'SMHIW'.includes(c.tyre.compound) && c.tyre.wear >= 0 && c.tyre.wear <= 1 && c.fuel >= 0 && c.fuel <= 1));
    assert.ok(['conserve', 'balanced', 'push', 'attack'].includes(c.pace) || c.out, 'pace mode');
  }
  const mine = s.cars.filter(c => c.isPlayer);
  assert.deepEqual(mine.map(c => c.driverId).sort(), ['hamilton', 'leclerc']);
  for (const c of mine) { assert.ok(Array.isArray(c.plan) && c.plan.length >= 2, 'a strategy plan'); assert.ok(c.advice && c.advice.window, 'pit window advice'); }
  assert.ok(s.weather && typeof s.weather.rain === 'number' && Array.isArray(s.weather.forecast));
  JSON.stringify(s);
});

console.log(`\n${n} race checks passed`);
