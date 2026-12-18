// Run with node tests/drive-handling.mjs. The pad has no line, target
// speed or barriers: every change of heading has to come from tyre forces.
import assert from 'node:assert/strict';
import { createInput } from '../js/drive/input.js';
import { createDriveCar, SPEC_2026 as spec } from '../js/drive/physics/index.js';
import { ackermannOffset } from '../js/drive/physics/assists.js';
import { keyboard } from './support/drive-handling.mjs';

const step = 1 / 120, deg = 180 / Math.PI;
const surface = { type: 'track', grip: 1, drag: 0, rumble: 0 };
const path = {
  length: 50000, wrap: s => s, surface: () => surface,
  project: (x, z) => ({ s: z, d: x }),
  edge: () => ({ halfW: 1000 }),
  at: (s, out = {}) => Object.assign(out, {
    x: 0, y: 0, z: s, tx: 0, tz: 1, nx: 1, nz: 0, h: 0, slope: 0, k: 0, halfW: 1000,
  }),
};
function carAt(speed, assists) {
  const car = createDriveCar({ path, compound: 'S', assists });
  car.place(100, 0, speed);
  return car;
}
// Press actual digital controls at render cadence, integrate at the world's
// fixed step and watch the car for another 750 ms after steering is released.
function corner(speed, hold, fps, direction = 'KeyA') {
  const car = carAt(speed), { input, key } = keyboard();
  const release = Math.round(hold * fps);
  key('KeyW'); key(direction);
  let peakSlip = 0, recoveryYaw = 0, peakRack = 0;
  for (let frame = 0; frame < release + 0.75 * fps; frame++) {
    if (frame === release) key(direction, false);
    const ctl = input.read(1 / fps, car.speed);
    for (let i = 0; i < 120 / fps; i++) {
      car.step(step, ctl, { noWalls: true });
      peakSlip = Math.max(peakSlip, Math.abs(car.slipAngle) * deg);
      peakRack = Math.max(peakRack, Math.abs(car.steerAngle) * deg);
      if ((frame - release) / fps >= 0.35) recoveryYaw = Math.max(recoveryYaw, Math.abs(car.r) * deg);
    }
    if ((frame - release) / fps >= 0.16) assert.equal(car.steerAngle, 0, 'released rack still turned');
  }
  const heading = car.h * deg;
  input.dispose();
  assert.ok(Math.abs(car.slipAngle) * deg < 0.2, 'car keeps sliding after release');
  assert.ok(car.speed > speed * 0.9, 'a steering correction must not stop the car');
  assert.ok(heading * (direction === 'KeyA' ? 1 : -1) > 0, 'wrong turn direction');
  console.log(`${speed} m/s, ${hold}s ${direction}, ${fps} Hz: heading ${heading.toFixed(2)}, peak slip ${peakSlip.toFixed(2)}, recovery yaw ${recoveryYaw.toFixed(2)} deg/s`);
  return { heading, peakSlip, peakRack, recoveryYaw };
}

const taps = [30, 60, 120].map(fps => corner(80, 0.1, fps).heading);
assert.ok(Math.min(...taps) > 0.6 && Math.max(...taps) < 1.4, 'fast correction too weak or too sharp');
assert.ok(Math.max(...taps) - Math.min(...taps) < 0.2, 'frame-dependent keyboard correction');
for (const speed of [35, 60, 80]) {
  const { heading, peakSlip, recoveryYaw } = corner(speed, 0.3, 30);
  assert.ok(heading > 5 && heading < 17, 'medium turn must be useful without a lurch');
  assert.ok(peakSlip < 3.2 && recoveryYaw < 6, 'rear axle did not settle');
}
const fast = corner(60, 1, 60, 'KeyD'), slow = corner(15, 1, 60);
assert.ok(fast.heading < -23 && fast.peakSlip < 4.2, 'sustained turn must retain corner authority');
assert.ok(slow.heading > 42 && slow.peakRack > 11, 'low-speed steering lock lost');

// Reverse the steering across centre on a long frame. A short first
// press must not turn into a kick at the faster return-to-centre rate.
{
  const { input, key, blur } = keyboard();
  key('KeyA'); input.read(1 / 60, 70);
  key('KeyA', false); key('KeyD');
  const cross = input.read(1 / 30, 70).steer;
  assert.ok(cross < 0 && cross > -0.09);
  key('KeyE'); key('KeyW'); blur();
  const ctl = input.read(step, 70);
  assert.equal(ctl.steer, 0); assert.equal(ctl.throttle, 0); assert.equal(ctl.gearUp, false);
  input.dispose();
}

// A centred stick with small hardware drift must reach exact neutral even
// under throttle. No need for a browser or a physical controller here.
{
  const pad = { mapping: 'standard', connected: true, axes: [-0.65], buttons: [] };
  pad.buttons[7] = { value: 0.56 }; pad.buttons[5] = { pressed: true };
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [pad] } });
  try {
    const input = createInput(null), car = carAt(52);
    for (let i = 0; i < 60; i++) {
      if (i === 16) pad.axes[0] = 0.085;
      const ctl = input.read(1 / 60, car.speed);
      assert.equal(ctl.gearUp, i === 0);
      assert.equal(ctl.throttle, 0.56);
      for (let j = 0; j < 2; j++) car.step(step, ctl, { noWalls: true });
      if (i === 15) assert.ok(car.steerAngle > 0.03 && car.r > 0.15);
      if (i >= 26) assert.equal(car.steerAngle, 0);
    }
    assert.ok(Math.abs(car.r) < 0.01 && car.h > 0.04);
    input.dispose();
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    else delete globalThis.navigator;
  }
}

// No steering aid, TC, ABS or line-following in manual. Full lock remains
// available even at speed. Check the same inner/outer offsets as the hubs.
{
  const car = carAt(62, { steering: 0, braking: 0, traction: 0, gears: 'manual', aero: 'manual' });
  const env = { noWalls: true, lineSteer: 0.22, brakeAssistV: 3 };
  for (const steer of [1, -1, 0]) {
    car.step(step, { steer }, env);
    assert.equal(car.steerAngle, spec.steerLock * steer);
    assert.equal(car.brake, 0); assert.equal(car.tcActive, 0); assert.equal(car.absActive, 0);
    assert.equal(car.wheels[0].steerAngle, car.steerAngle + ackermannOffset(car.steerAngle, true) - spec.toeF);
    assert.equal(car.wheels[1].steerAngle, car.steerAngle + ackermannOffset(car.steerAngle, false) + spec.toeF);
  }
  car.setKinematicPose({ steerAngle: -0.15 });
  assert.ok(car.wheels[1].steerAngle < car.wheels[0].steerAngle);
  car.place(100, 0, 21);
  assert.equal(car.steerAngle, 0);
  assert.equal(car.wheels[0].steerAngle, -spec.toeF);
  car.step(step, { gearUp: true }, env);
  assert.equal(car.gear, 2);
  for (let i = 0; i < 30; i++) car.step(step, { throttle: 1 }, env);
  assert.equal(car.gear, 2);
  assert.equal(car.tcActive, 0);
}
// Selecting R with a paddle must leave the pedals in their normal roles.
// Test both gearbox settings, independently of the lap validation report.
for (const gears of ['manual', 'auto']) {
  const car = carAt(0, { gears, braking: gears === 'manual' ? 0 : 1 });
  const tick = ctl => car.step(step, ctl, { noWalls: true });
  tick({ gearDown: true });
  assert.equal(car.reverse, true);
  for (let i = 0; i < 60; i++) tick({ brake: 1 });
  assert.ok(car.speed < 0.01 && car.clutch === 0, 'braking must not drive paddle-selected R');
  for (let i = 0; i < 180; i++) tick({ throttle: 0.8 });
  assert.ok(car.u < -6 && car.z < 96 && car.clutch > 0.9 && car.rpmRaw > spec.pu.idleRpm);
  tick({ gearUp: true });
  assert.equal(car.reverse, true, 'must not select first while backing up fast');
  for (let i = 0; i < 180; i++) tick({ brake: 1 });
  assert.ok(car.reverse && car.speed < 0.01 && car.clutch === 0, 'manual reverse failed to brake to a stop');
  tick({ gearUp: true });
  assert.equal(car.reverse, false);
  assert.equal(car.gear, 1, 'one upshift out of R must not skip first');
  for (let i = 0; i < 60; i++) tick({ throttle: 1 });
  assert.ok(car.u > 1, 'failed to pull away in first');
}
{
  const car = carAt(0);
  for (let i = 0; i < 30; i++) car.step(step, { brake: 1 }, { noWalls: true });
  assert.equal(car.reverse, false, 'brief stop should not select automatic R');
  for (let i = 0; i < 150; i++) car.step(step, { brake: 1 }, { noWalls: true });
  assert.ok(car.reverse && car.u < -4, 'hold-brake automatic R no longer drives backwards');
  car.step(step, { throttle: 1 }, { noWalls: true });
  assert.equal(car.reverse, false, 'throttle should release automatic R');
}
console.log('PASS: keyboard, gamepad, rack geometry, recovery, manual controls, paddle and automatic reverse');
