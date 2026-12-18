import assert from 'node:assert/strict';
import { createFrameGovernor } from '../js/drive/perf/governor.js';

const budget = 1000 / 60;
function drive(g, count, frame, gpuMs, overrides = {}) {
  for (let i = 0; i < count; i++) {
    const frameMs = frame(i);
    g.tick(frameMs / 1000, { frameMs, cpuMs: 5, gpuMs, ...overrides });
  }
}
const create = (opts = {}) => createFrameGovernor({
  tier: 'high', hooks: { setViewportScale: () => true }, ...opts
});
const missed = i => i % 6 === 0 ? 2 * budget : budget;
const g = create();
drive(g, 300, missed, 16.35);
assert.ok(g.renderScale < 1, 'recurring GPU-bound missed presents need a response');
assert.equal(g.tier, 'high');
assert.equal(g.shedLevel, 0, 'use viewport headroom before dropping effects');
drive(g, 1800, () => budget, 10);
assert.equal(g.renderScale, 1, 'restore with sustained headroom');
for (const scenario of [
  [() => budget, 16.35, {}],
  [i => i % 35 ? budget : 49, 16.35, {}],
  [missed, 8, {}],
  [missed, 16.35, { hidden: true }],
  [missed, 16.35, { paused: true }],
  [i => i % 2 ? budget / 2 : budget * 1.5, 15.9, {}],
]) {
  const stable = create();
  drive(stable, 350, ...scenario);
  assert.equal(stable.state().changes, 0);
}
const pause = create();
drive(pause, 200, () => budget, 9);
drive(pause, 1, () => 1200, 9);
drive(pause, 100, () => budget, 9);
assert.equal(pause.state().changes, 0);
const collapse = create();
drive(collapse, 12, () => 550, 9);
assert.ok(collapse.state().changes > 0, 'sustained visible collapse is not a tab switch');
const fixed = create({ lockedScale: 1 });
drive(fixed, 300, missed, 16.35);
assert.equal(fixed.state().changes, 0);
console.log('pacing: missed presents, recovery, isolated hitches, cadence, pause, collapse, lock passed');
