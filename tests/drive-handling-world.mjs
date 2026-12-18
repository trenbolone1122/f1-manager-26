// Focused integration: the same manual shift and left/right correction
// through both body solvers. No autopilot or racing-line input.
import assert from 'node:assert/strict';
import { createWorld, initRapier, STEP } from '../js/drive/world.js';
import { createAI } from '../js/ai.js';
import { keyboard } from './support/drive-handling.mjs';

assert.ok(await initRapier());
function drive(useRapier) {
  const w = createWorld({ circuitId: 'monza', mode: 'trial', seed: 7, useRapier, assists: { gears: 'manual' } });
  const b = w.body, { input, key } = keyboard();
  try {
    assert.equal(w.rapierActive, useRapier);
    b.place(0, 0, 45);
    const startGear = b.gear, h = b.h;
    let contacts = 0, minYaw = 0, maxYaw = 0;
    w.onContact(() => contacts++);
    key('KeyE');
    assert.equal(w.step(STEP / 2, input.read(STEP / 2, b.speed)), 0);
    key('KeyE', false);
    assert.equal(w.step(STEP / 2, input.read(STEP / 2, b.speed)), 1);
    w.step(STEP * 4, input.read(STEP * 4, b.speed));
    assert.equal(b.gear, startGear + 1);
    assert.equal(w.drain().filter(e => e.type === 'shift').length, 1);
    key('KeyW');
    for (let i = 0; i < 70; i++) {
      key('KeyA', i >= 4 && i < 10);
      key('KeyD', i >= 12 && i < 18);
      w.step(1 / 60, input.read(1 / 60, b.speed));
      minYaw = Math.min(minYaw, b.r); maxYaw = Math.max(maxYaw, b.r);
    }
    assert.ok(maxYaw > 0.15 && minYaw < -0.15, 'both steering directions must take effect');
    assert.ok(Math.abs(b.h - h) < 0.004 && Math.abs(b.r) < 0.003, 'unwanted yaw after the correction');
    assert.equal(b.steerAngle, 0);
    assert.equal(b.damage, 0); assert.equal(contacts, 0);
    assert.equal(b.gear, startGear + 1);
    return { d: b.d, speed: b.speed };
  } finally {
    input.dispose(); w.dispose();
  }
}
const rapier = drive(true), fallback = drive(false);
assert.ok(Math.abs(rapier.d - fallback.d) < 0.02 && Math.abs(rapier.speed - fallback.speed) < 0.1);

// A rival crossing a straight at constant heading is not cornering.
// Heading wrap at the start of a bend must not reverse the steering.
{
  let h = Math.PI - 0.004;
  const path = { at: () => ({ x: 0, z: 0, y: 0, nx: 1, nz: 0, h, slope: 0 }) };
  const ai = createAI({ path, line: { at: () => 0 } });
  const car = { s: 0, d: 0, v: 45, dRate: 2 };
  ai.poseCar(car, 0);
  for (let i = 0; i < 30; i++) ai.poseCar(car, STEP);
  assert.equal(car.steerAngle, 0);
  for (let i = 0; i < 30; i++) {
    h += 0.003;
    if (h > Math.PI) h -= 2 * Math.PI;
    ai.poseCar(car, STEP);
    assert.ok(car.steerAngle > 0);
  }
  assert.ok(Math.abs(car.steerAngle - Math.atan(3.4 * 0.003 / (45 * STEP))) < 0.001);
  for (let i = 0; i < 30; i++) ai.poseCar(car, STEP);
  assert.equal(car.steerAngle, 0);
}
console.log('PASS: split-frame shift, steering recovery, Rapier parity, rival steering');
