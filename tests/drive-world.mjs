// Node checks for the driving session logic (js/drive/world.js). Run: node tests/drive-world.mjs
import assert from 'node:assert/strict';
import { createWorld, wetGrip, tyreFor, STEP } from '../js/drive/world.js';

const finite = c => ['x', 'y', 'z', 'h', 'vx', 'vz'].every(k => Number.isFinite(c[k]));
const run = (w, seconds, ctl, until) => { const ev = []; for (let t = 0; t < seconds; t += STEP) { w.step(STEP, typeof ctl === 'function' ? ctl(w) : ctl); ev.push(...w.drain()); assert.ok(w.cars.every(finite), 'non-finite car state'); if (until && until(w, ev)) break; } return ev; };
const results = [];
const test = (name, fn) => { const t0 = Date.now(); const info = fn(); results.push(`ok  ${name}${info ? '  [' + info + ']' : ''}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`); };

test('time trial: autopilot sets a valid lap, sectors add up', () => {
  const w = createWorld({ circuitId: 'spa', mode: 'trial' });
  const ev = run(w, 260, x => x.autoControls(1.0), (x, e) => e.filter(q => q.type === 'lap').length >= 1);
  const lap = ev.find(e => e.type === 'lap'), secs = ev.filter(e => e.type === 'sector').slice(-3);
  assert.ok(lap, 'no lap completed');
  assert.ok(lap.time > 100 && lap.time < 112, 'lap time out of range: ' + lap.time);
  assert.equal(secs.length, 3);
  assert.ok(Math.abs(secs.reduce((a, s) => a + s.time, 0) - lap.time) < 0.02, 'sectors do not add up to the lap');
  assert.equal(w.timing.best, lap.valid ? lap.time : null);
  return `spa ${lap.time.toFixed(3)} valid=${lap.valid} sectors ${secs.map(s => s.time.toFixed(2)).join('/')}`;
});

test('race: lights, launch hold, 22 cars, two laps to the flag', () => {
  const w = createWorld({ circuitId: 'monza', mode: 'race', laps: 2, gridPos: 10, difficulty: 50 });
  assert.equal(w.cars.length, 22); assert.equal(w.phase, 'grid'); assert.equal(w.timing.pos, 10);
  const pre = run(w, 20, { throttle: 1 }, x => x.phase === 'racing');
  assert.deepEqual(pre.filter(e => e.type === 'lights').map(e => e.n), [1, 2, 3, 4, 5]);
  assert.ok(pre.some(e => e.type === 'go'));
  assert.ok(w.body.speed < 0.5, 'the car moved before the lights went out');
  const ev = run(w, 400, x => x.autoControls(0.985), x => x.timing.finished);
  assert.ok(w.timing.finished, 'race did not finish');
  const laps = ev.filter(e => e.type === 'lap'), res = w.timing.result;
  assert.equal(res.length, 22); assert.equal(res.filter(r => r.isPlayer).length, 1);
  const ai = w.cars.filter(c => !c.isPlayer), minLap = Math.min(...ai.map(c => c.lap));
  assert.ok(minLap >= 1, 'an AI car did not complete a lap');
  return `player P${w.timing.pos}/22, laps ${laps.map(l => l.time.toFixed(2)).join(', ')}, hits ${ev.filter(e => e.type === 'hit').length}, damage ${w.body.damage.toFixed(2)}`;
});

test('wet road: slicks lose grip, the right tyre is quicker than slicks, slower than dry', () => {
  for (let x = 0; x < 1; x += 0.1) assert.ok(wetGrip('S', x + 0.1) <= wetGrip('S', x) + 1e-9);
  assert.equal(tyreFor(0), null); assert.equal(tyreFor(0.4), 'I'); assert.equal(tyreFor(0.9), 'W');
  const lap = (opt) => { const w = createWorld({ circuitId: 'monza', mode: 'trial', ...opt }); const ev = run(w, 330, x => x.autoControls(1.0), (x, e) => e.some(q => q.type === 'lap')); const l = ev.find(e => e.type === 'lap'); return l ? l.time : Infinity; };
  const dry = lap({}), inter = lap({ weather: { rain: 0.4, wet: 0.45 }, compound: 'I' }), slickWet = lap({ weather: { rain: 0.4, wet: 0.45 }, compound: 'M' });
  assert.ok(inter > dry + 2, `intermediates in the wet should be slower than dry (${inter} vs ${dry})`);
  assert.ok(slickWet > inter, `slicks in the wet should be slower than intermediates (${slickWet} vs ${inter})`);
  return `monza dry ${dry.toFixed(2)}, wet on I ${inter.toFixed(2)}, wet on M ${slickWet.toFixed(2)}`;
});

test('walls hold: flat out with full lock never leaves the circuit', () => {
  const w = createWorld({ circuitId: 'monaco', mode: 'trial', assists: { steering: 0, braking: 0, traction: 0 } });
  let hits = 0, maxOut = 0; const e = {};
  for (let t = 0; t < 40; t += STEP) {
    w.step(STEP, { throttle: 1, steer: Math.sin(t * 0.7) > 0 ? 1 : -1 });
    hits += w.drain().filter(x => x.type === 'hit').length;
    assert.ok(finite(w.body));
    const ed = w.path.edge(w.body.s, e); maxOut = Math.max(maxOut, w.body.d - ed.wallL, -w.body.d - ed.wallR);
  }
  assert.ok(hits > 0, 'expected wall contact'); assert.ok(maxOut < 0.5, 'car passed a wall by ' + maxOut.toFixed(2) + ' m');
  return `${hits} wall hits, damage ${w.body.damage.toFixed(2)}`;
});

test('reset puts the car back on the line and voids the lap', () => {
  const w = createWorld({ circuitId: 'spa', mode: 'trial' });
  run(w, 5, { throttle: 1, steer: 1 });
  w.resetPlayer();
  assert.ok(Math.abs(w.body.d - w.line.at(w.body.s, 'd')) < 0.01); assert.equal(w.timing.valid, false);
  assert.ok(w.drain().some(e => e.type === 'reset'));
});

console.log(results.join('\n'));
