// node tests/watch-race-dynamics.mjs [--races]
import assert from 'node:assert/strict';
import { config, createRace } from './fm_race_engineer-helpers.mjs';
import { SG } from '../js/race/model.js';
import { CAR } from '../js/pitmotion.js';
import { createCarSeparator, pushCarHistory, evalCarHistory, sampleCarMotion, resolveCarSteer } from '../js/race/view.js';

const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} +/- ${tol}`);
const rad = Math.PI / 180;

// Exact circular arcs, one of them crossing the heading seam. No centreline
// curvature is supplied to the steering routine, just the observed motion.
function pose({ k = 0, v = 75, offset = 0, lateral = 0, accel = 0, pit = false, rate = 1 }) {
  const path = {
    wrap: s => s, delta: (a, b) => b - a,
    at(s, a) {
      const h = Math.PI + s * k;
      a.h = h; a.k = k; a.tx = Math.sin(h); a.tz = Math.cos(h); a.nx = a.tz; a.nz = -a.tx;
      a.x = k ? (-1 - a.tz) / k : 0; a.z = k ? a.tx / k : -s;
      return a;
    },
  };
  const c = { id: 'test', pos: 1, v, inPit: pit, yaw: 0 };
  for (let i = -6; i <= 6; i++) {
    const t = i / 10;
    pushCarHistory(c, t, v * t, offset + lateral * t + 0.5 * accel * t * t, v, pit);
  }
  const mid = {};
  evalCarHistory(c, 0, path, mid);
  c.simS = mid.s; c.simD = sampleCarMotion(c, 0, path, mid, {}, {});
  const sep = createCarSeparator(path);
  sep.step([c], 1 / 60, { dts: rate / 60, phase: 'racing' });
  const steer = resolveCarSteer({ roadK: c.roadK, speed: v, steerIn: -1 });
  return { steer, yaw: c.yaw, k: c.roadK };
}

for (const rate of [1, 4, 16]) {
  const straight = pose({ rate, offset: 2.9 });
  close(straight.yaw, 0, 1e-8);
  close(straight.steer, 0, 1e-8);
  for (const sign of [-1, 1]) {
    const diagonal = pose({ rate, lateral: 2.1 * sign });
    close(diagonal.yaw, Math.atan2(2.1 * sign, 75), 1e-6);
    close(diagonal.steer, 0, 1e-7);
    const turn = pose({ rate, k: sign / 15, offset: sign, v: 14 });
    close(turn.k, sign / 14, 0.0005);
    close(turn.yaw, -Math.atan(CAR.rear * sign / 14), 0.014);
    assert.ok(sign * turn.steer > 13 * rad && Math.abs(turn.steer) <= CAR.lock);
    const pullOut = pose({ rate, lateral: sign, accel: 2.5 * sign });
    const tuckIn = pose({ rate, lateral: sign, accel: -2.5 * sign });
    assert.ok(sign * pullOut.steer > 0 && sign * tuckIn.steer < 0, 'steer into and unwind a lane change');
  }
}
assert.equal(pose({ k: 0.05, v: 12, pit: true }).k, null, 'pit pose remains in charge of the box entry');
console.log('PASS: straight, lane change, corner lock, rear slip and pit handoff at multiple playback rates');

// Compare the drawn body's direction with the velocity of its actual rear axle,
// including steering reversal and curvature changes on a full racing lap.
function checkLap() {
  const race = createRace(config({ circuitId: 'monza', seed: 1, pct: 25, autoPlayer: true }));
  const path = race.track.path, sep = createCarSeparator(path), c = { id: 'probe', pos: 1, yaw: 0 };
  const a = {}, mid = {}, tap = {}, slip = [];
  let last, angle = 0, straight = 0, corner = 0;
  const driver = race.R.cars.find(car => car.gridPos === 1);
  while (race.t < 104) {
    race.step(0.1);
    pushCarHistory(c, race.t, driver.s, driver.d, driver.v, driver.inPit, driver.out);
    for (let sub = 0; sub < 6; sub++) {
      const t = race.t - 0.4 + sub / 60;
      if (!evalCarHistory(c, t, path, mid) || mid.v < 12 || mid.inPit || mid.out) { last = null; continue; }
      c.simS = mid.s; c.v = mid.v;
      c.simD = sampleCarMotion(c, t, path, mid, tap, a);
      sep.step([c], 1 / 60, { dts: 1 / 60, phase: 'racing' });
      path.at(c.s, a);
      const h = a.h + c.yaw;
      const x = a.x + a.nx * c.d - CAR.rear * Math.sin(h), z = a.z + a.nz * c.d - CAR.rear * Math.cos(h);
      angle = resolveCarSteer({ roadK: c.roadK, speed: mid.v, prevSteer: angle, dt: 1 / 60 });
      if (last) {
        const m = last.h + 0.5 * Math.atan2(Math.sin(h - last.h), Math.cos(h - last.h));
        const dx = x - last.x, dz = z - last.z;
        slip.push(Math.abs(Math.atan2(dx * Math.cos(m) - dz * Math.sin(m), dx * Math.sin(m) + dz * Math.cos(m))) / rad);
      }
      if (Math.abs(c.roadK) < 0.00015 && Math.abs(angle) < 0.15 * rad) straight++;
      if (Math.abs(c.roadK) > 0.025 && angle * Math.sign(c.roadK) > 4 * rad) corner++;
      last = { x, z, h };
    }
  }
  slip.sort((a, b) => a - b);
  const p95 = slip[Math.floor(slip.length * 0.95)];
  console.log(`Monza: ${slip.length} moving frames, p95 rear slip ${p95.toFixed(2)} deg; ${straight} centred straight frames, ${corner} corner frames above 4 deg.`);
  assert.ok(slip.length > 4000 && p95 < 2 && straight > 500 && corner > 40);
}
checkLap();

// Optional seeded dry race comparison. Only overtakes where both cars actually
// reached overlap, stayed in separate lanes, then fully cleared qualify.
if (process.argv.includes('--races')) {
  for (const [circuitId, seed] of [['monza', 1], ['silverstone', 3], ['monaco', 2], ['sakhir', 7]]) {
    const race = createRace(config({ circuitId, pct: 25, seed, autoPlayer: true })), R = race.R;
    const moves = new Map();
    let count = 0, sides = 0, confirmed = 0;
    while (!race.done && race.t < 5000) {
      race.step(0.1);
      for (const car of R.cars) {
        const old = moves.get(car), pass = car.pass;
        if (old && old.pass !== pass) {
          const o = old.pass.o;
          if (old.side && R.path.delta(o.s, car.s) >= SG) confirmed++;
          moves.delete(car);
        }
        if (!pass || !pass.contest) continue;
        if (!moves.has(car)) { moves.set(car, { pass, side: false }); count++; }
        const state = moves.get(car), o = pass.o;
        if (Math.abs(R.path.delta(o.s, car.s)) < 5.3) {
          assert.ok(Math.abs(car.d - o.d) >= 1.9, 'overlapping cars have separate lanes');
          if (!state.side) { state.side = true; sides++; }
        }
      }
    }
    console.log(`${circuitId} seed ${seed}: ${count} attempts, ${sides} alongside, ${R.overtakes} passes, ${confirmed} physically clear`);
    assert.ok(race.done && race.result().completed);
    assert.equal(R.overtakes, confirmed);
    assert.ok(R.overtakes < count);
  }
}
