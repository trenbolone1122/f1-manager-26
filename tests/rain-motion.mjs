// Unit tests for speed-driven rain, visor droplet, car water bead, and watch-mode motion logic.
import assert from 'node:assert/strict';
import {
  signedFlowDirection,
  extractFocusVelocity,
  isRainCameraCut,
  createRainCamVelState,
  resolveRainCameraVelocity,
  createVisorRainState,
  stepVisorDropletState,
  createCarWaterBeadsState,
  stepCarWaterBeadsState,
} from '../js/drive/look/rain-motion.js';

const KM_TO_MS = 1 / 3.6;

function makeFocus(signedSpeed, heading = 0, { x = 0, y = 0, z = 0, usePhysicsBody = true } = {}) {
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const vx = fx * signedSpeed;
  const vz = fz * signedSpeed;
  if (usePhysicsBody) {
    return {
      x, y, z, h: heading, v: Math.abs(signedSpeed),
      w: { isPlayer: true, u: signedSpeed, vx, vy: 0, vz, speed: Math.abs(signedSpeed), h: heading },
    };
  }
  return { x, y, z, h: heading, v: signedSpeed };
}

// 1. signedFlowDirection deadzone & smooth ramp to +/-1
assert.equal(signedFlowDirection(0), 0);
assert.equal(signedFlowDirection(0.2), 0);
assert.equal(signedFlowDirection(-0.2), 0);
assert.ok(Math.abs(signedFlowDirection(2.5) - 0.8) < 1e-6);
assert.ok(Math.abs(signedFlowDirection(-2.5) + 0.8) < 1e-6);
assert.equal(signedFlowDirection(3.5), 1);
assert.equal(signedFlowDirection(-3.5), -1);

// 2. extractFocusVelocity handles drive physics body (signed u, vx/vz) and watch snapshot (v + heading)
{
  const revFocus = makeFocus(-12, 0.7, { usePhysicsBody: true });
  const v = extractFocusVelocity(revFocus);
  assert.equal(v.valid, true);
  assert.ok(v.signedSpeed < -11.9 && v.signedSpeed > -12.1);
  const dotFwd = v.vx * Math.sin(0.7) + v.vz * Math.cos(0.7);
  assert.ok(dotFwd < -11.9, 'reverse velocity vector must point opposite car heading');

  const watchFocus = makeFocus(70, 1.1, { usePhysicsBody: false });
  const wv = extractFocusVelocity(watchFocus);
  assert.equal(wv.valid, true);
  assert.ok(Math.abs(wv.signedSpeed - 70) < 1e-6);
  assert.ok(Math.abs(wv.vx - Math.sin(1.1) * 70) < 1e-6);
  assert.ok(Math.abs(wv.vz - Math.cos(1.1) * 70) < 1e-6);
}

// 3. Accelerating from rest (0 -> 250 km/h) -> monotone forward phase, +1 direction
{
  const visor = createVisorRainState();
  const beads = createCarWaterBeadsState();
  const camVel = createRainCamVelState();
  const dt = 1 / 60;
  let prevAeroV = visor.aeroPhase;
  let prevAeroB = beads.aeroPhase;
  for (let i = 0; i <= 240; i++) {
    const vMs = (250 * KM_TO_MS) * (i / 240);
    const focus = makeFocus(vMs, 0);
    stepVisorDropletState(visor, { dt, speed: 1, paused: false, rain: 0.9, spray: 0.4, focus });
    stepCarWaterBeadsState(beads, { dt, speed: 1, paused: false, rain: 0.9, signedSpeed: vMs });
    const rv = resolveRainCameraVelocity(camVel, {
      dt, speed: 1, paused: false, cut: i === 0, onboard: true,
      shot: { onboard: true, type: 'onboard' }, focus,
      camPos: { x: 0, y: 1.0, z: i * vMs * dt },
    });
    assert.ok(visor.aeroPhase >= prevAeroV, `visor aeroPhase decreased during accel at step ${i}`);
    assert.ok(beads.aeroPhase >= prevAeroB, `beads aeroPhase decreased during accel at step ${i}`);
    if (vMs > 8) {
      assert.equal(visor.flowDir, 1);
      assert.equal(beads.flowDir, 1);
      assert.ok(rv.vz > 0, 'rain cam velocity must stay forward during accel');
    } else if (vMs > 2.6) {
      assert.ok(visor.flowDir > 0, 'visor flowDir must be strictly positive when accelerating');
      assert.ok(beads.flowDir > 0, 'beads flowDir must be strictly positive when accelerating');
    }
    prevAeroV = visor.aeroPhase;
    prevAeroB = beads.aeroPhase;
  }
  assert.ok(visor.aeroPhase > 5, 'visor aeroPhase must accumulate substantially during accel');
  assert.ok(beads.aeroPhase > 5, 'car beads aeroPhase must accumulate substantially during accel');
}

// 4. Heavy braking 300 -> 80 km/h late in session (after 600s of driving)
//    NEVER reverses aeroPhase, NEVER flips flowDir, and rain camera velocity NEVER reverses
//    even if cockpit head-bob shifts the camera backward relative to the car under braking.
{
  const visor = createVisorRainState();
  const beads = createCarWaterBeadsState();
  const camVel = createRainCamVelState();
  const dt = 1 / 60;
  const v300 = 300 * KM_TO_MS;
  const v80 = 80 * KM_TO_MS;

  // Simulate 600s of steady 300 km/h driving (where old t * rSpeed(speed) would explode backward on brake)
  for (let i = 0; i < 600 * 60; i++) {
    const focus = makeFocus(v300, 0);
    stepVisorDropletState(visor, { dt, speed: 1, paused: false, rain: 1.0, spray: 0.5, focus });
    stepCarWaterBeadsState(beads, { dt, speed: 1, paused: false, rain: 1.0, signedSpeed: v300 });
  }
  resolveRainCameraVelocity(camVel, {
    dt, speed: 1, paused: false, cut: true, onboard: true,
    shot: { onboard: true, type: 'onboard' }, focus: makeFocus(v300, 0),
    camPos: { x: 0, y: 1.0, z: 0 },
  });

  // Heavy -5G braking zone: 300 km/h -> 80 km/h over 1.25s (75 frames)
  let prevVisorAero = visor.aeroPhase;
  let prevVisorGrav = visor.gravPhase;
  let prevBeadAero = beads.aeroPhase;
  let prevBeadGrav = beads.gravPhase;
  let prevBeadRoll = beads.rollClock;
  let firstDelta = null;
  let lastDelta = null;
  let zPos = 0;

  for (let i = 1; i <= 75; i++) {
    const frac = i / 75;
    const vMs = v300 + (v80 - v300) * frac;
    zPos += vMs * dt;
    // Inject strong cockpit braking head-bob jitter into camPos to prove onboard rain ignores camera spring bob
    const headBobZ = -0.18 * Math.sin(frac * Math.PI);
    const focus = makeFocus(vMs, 0);

    stepVisorDropletState(visor, { dt, speed: 1, paused: false, rain: 1.0, spray: 0.5, focus });
    stepCarWaterBeadsState(beads, { dt, speed: 1, paused: false, rain: 1.0, signedSpeed: vMs });
    const rv = resolveRainCameraVelocity(camVel, {
      dt, speed: 1, paused: false, cut: false, onboard: true,
      shot: { onboard: true, type: 'onboard' }, focus,
      camPos: { x: 0, y: 0.92, z: zPos + headBobZ },
    });

    const dVisorAero = visor.aeroPhase - prevVisorAero;
    const dVisorGrav = visor.gravPhase - prevVisorGrav;
    const dBeadAero = beads.aeroPhase - prevBeadAero;
    const dBeadGrav = beads.gravPhase - prevBeadGrav;
    const dBeadRoll = beads.rollClock - prevBeadRoll;

    assert.ok(dVisorAero > 0, `visor aeroPhase reversed during 300->80 braking at frame ${i}: delta=${dVisorAero}`);
    assert.ok(dVisorGrav >= 0, `visor gravPhase reversed during braking at frame ${i}`);
    assert.equal(visor.flowDir, 1, `visor flowDir flipped during forward braking at frame ${i}`);
    assert.ok(dBeadAero > 0, `car bead aeroPhase reversed during 300->80 braking at frame ${i}: delta=${dBeadAero}`);
    assert.ok(dBeadGrav >= 0, `car bead gravPhase reversed during braking at frame ${i}`);
    assert.ok(dBeadRoll >= 0, `car bead rollClock reversed during braking at frame ${i}`);
    assert.equal(beads.flowDir, 1, `car bead flowDir flipped during forward braking at frame ${i}`);
    assert.ok(Math.abs(rv.vz - vMs) < 1e-4, `onboard rain camera velocity must match car speed ${vMs}, got ${rv.vz}`);
    assert.ok(rv.vz > 20, 'onboard rain camera velocity must remain strictly forward during 300->80 braking');

    if (i === 2) firstDelta = dVisorAero;
    if (i === 75) lastDelta = dVisorAero;

    prevVisorAero = visor.aeroPhase;
    prevVisorGrav = visor.gravPhase;
    prevBeadAero = beads.aeroPhase;
    prevBeadGrav = beads.gravPhase;
    prevBeadRoll = beads.rollClock;
  }
  assert.ok(lastDelta < firstDelta, 'visor streak rate must slow down as speed drops from 300 to 80 km/h');
}

// 5. Braking to dead stop (80 -> 0 km/h) and holding standstill: zero overshoot, gravity runs down
{
  const visor = createVisorRainState();
  const beads = createCarWaterBeadsState();
  const camVel = createRainCamVelState();
  const dt = 1 / 60;
  const v80 = 80 * KM_TO_MS;

  for (let i = 0; i < 60; i++) {
    stepVisorDropletState(visor, { dt, speed: 1, paused: false, rain: 0.85, spray: 0, focus: makeFocus(v80) });
    stepCarWaterBeadsState(beads, { dt, speed: 1, paused: false, rain: 0.85, signedSpeed: v80 });
  }

  let prevVisorAero = visor.aeroPhase;
  let prevBeadAero = beads.aeroPhase;
  for (let i = 1; i <= 120; i++) {
    const vMs = i <= 40 ? v80 * (1 - i / 40) : 0;
    const focus = makeFocus(vMs, 0);
    stepVisorDropletState(visor, { dt, speed: 1, paused: false, rain: 0.85, spray: 0, focus });
    stepCarWaterBeadsState(beads, { dt, speed: 1, paused: false, rain: 0.85, signedSpeed: vMs });
    const rv = resolveRainCameraVelocity(camVel, {
      dt, speed: 1, paused: false, cut: false, onboard: true,
      shot: { onboard: true, type: 'onboard' }, focus,
      camPos: { x: 0, y: 1, z: 0 },
    });
    assert.ok(visor.vSmooth >= 0, `visor vSmooth overshot negative at standstill frame ${i}: ${visor.vSmooth}`);
    assert.ok(beads.vSmooth >= 0, `car beads vSmooth overshot negative at standstill frame ${i}: ${beads.vSmooth}`);
    assert.ok(visor.aeroPhase >= prevVisorAero, `visor aeroPhase went backward stopping at frame ${i}`);
    assert.ok(beads.aeroPhase >= prevBeadAero, `beads aeroPhase went backward stopping at frame ${i}`);
    assert.ok(visor.flowDir >= 0, 'visor flowDir must never become -1 while stopping from forward');
    assert.ok(beads.flowDir >= 0, 'beads flowDir must never become -1 while stopping from forward');
    if (vMs === 0) {
      assert.equal(rv.vx, 0);
      assert.equal(rv.vy, 0);
      assert.equal(rv.vz, 0);
    }
    prevVisorAero = visor.aeroPhase;
    prevBeadAero = beads.aeroPhase;
  }
  const gravBefore = visor.gravPhase;
  stepVisorDropletState(visor, { dt: 0.5, speed: 1, paused: false, rain: 0.85, spray: 0, focus: makeFocus(0) });
  assert.ok(visor.gravPhase > gravBefore, 'standstill visor beads must keep running down with gravity');
  assert.equal(visor.flowDir, 0, 'standstill visor flowDir must settle to 0');
}

// 6. Genuine reverse (0 -> -36 km/h): direction flips cleanly to -1
{
  const visor = createVisorRainState();
  const beads = createCarWaterBeadsState();
  const camVel = createRainCamVelState();
  const dt = 1 / 60;
  let prevVisorAero = visor.aeroPhase;
  let prevBeadAero = beads.aeroPhase;

  for (let i = 1; i <= 90; i++) {
    const vMs = -10 * Math.min(1, i / 30);
    const focus = makeFocus(vMs, 0);
    stepVisorDropletState(visor, { dt, speed: 1, paused: false, rain: 0.9, spray: 0, focus });
    stepCarWaterBeadsState(beads, { dt, speed: 1, paused: false, rain: 0.9, signedSpeed: vMs });
    const rv = resolveRainCameraVelocity(camVel, {
      dt, speed: 1, paused: false, cut: i === 1, onboard: true,
      shot: { onboard: true, type: 'onboard' }, focus,
      camPos: { x: 0, y: 1, z: -i * 0.1 },
    });
    if (i >= 30) {
      assert.equal(visor.flowDir, -1, `visor flowDir must flip to -1 when reversing (frame ${i})`);
      assert.equal(beads.flowDir, -1, `beads flowDir must flip to -1 when reversing (frame ${i})`);
      assert.ok(visor.aeroPhase < prevVisorAero, `visor aeroPhase must reverse only while moving backward (frame ${i})`);
      assert.ok(beads.aeroPhase < prevBeadAero, `beads aeroPhase must reverse only while moving backward (frame ${i})`);
      assert.ok(rv.vz < -2, 'rain camera velocity must point backward when reversing');
    } else if (i >= 12) {
      assert.ok(visor.flowDir < 0, `visor flowDir must trend negative once reversing (frame ${i})`);
      assert.ok(beads.flowDir < 0, `beads flowDir must trend negative once reversing (frame ${i})`);
    }
    prevVisorAero = visor.aeroPhase;
    prevBeadAero = beads.aeroPhase;
  }
}

// 7. Pause freeze & FPS-drop stability (huge dt = 0.4s)
{
  const visor = createVisorRainState();
  const beads = createCarWaterBeadsState();
  const focus = makeFocus(65, 0);
  stepVisorDropletState(visor, { dt: 1 / 60, speed: 1, paused: false, rain: 0.8, spray: 0.3, focus });
  stepCarWaterBeadsState(beads, { dt: 1 / 60, speed: 1, paused: false, rain: 0.8, signedSpeed: 65 });

  const snapV = { ...visor };
  const snapB = { ...beads };
  for (let i = 0; i < 30; i++) {
    stepVisorDropletState(visor, { dt: 1 / 60, speed: 16, paused: true, rain: 0.8, spray: 0.3, focus });
    stepCarWaterBeadsState(beads, { dt: 1 / 60, speed: 16, paused: true, rain: 0.8, signedSpeed: 65 });
  }
  assert.equal(visor.aeroPhase, snapV.aeroPhase, 'visor aeroPhase must freeze on pause');
  assert.equal(visor.gravPhase, snapV.gravPhase, 'visor gravPhase must freeze on pause');
  assert.equal(visor.simTime, snapV.simTime, 'visor simTime must freeze on pause');
  assert.equal(beads.aeroPhase, snapB.aeroPhase, 'beads aeroPhase must freeze on pause');
  assert.equal(beads.gravPhase, snapB.gravPhase, 'beads gravPhase must freeze on pause');
  assert.equal(beads.rollClock, snapB.rollClock, 'beads rollClock must freeze on pause');

  // Heavy FPS hiccup during hard braking (dt = 0.4s)
  const beforeHiccup = visor.aeroPhase;
  stepVisorDropletState(visor, { dt: 0.4, speed: 1, paused: false, rain: 0.8, spray: 0.3, focus: makeFocus(20, 0) });
  assert.ok(Number.isFinite(visor.aeroPhase));
  assert.ok(visor.aeroPhase > beforeHiccup, 'FPS drop during braking must remain strictly non-reversing');
  assert.ok(visor.aeroPhase - beforeHiccup < 3.0, 'FPS drop phase jump must stay clamped');
}

// 8. Watch mode 16x stability & camera cut detection + stationary TV shot
{
  const camVel = createRainCamVelState();
  const dt = 1 / 60;
  // 330 km/h (91.7 m/s) car at 16x watch mode moves 91.7 * 16 / 60 = 24.44 m per frame -> NOT a camera cut
  assert.equal(
    isRainCameraCut({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 24.44 }, dt, 16),
    false,
    '330 km/h car at 16x watch mode must not trigger false camera cut'
  );
  // Real camera cut across track (140 m jump in one frame) -> MUST be a camera cut
  assert.equal(
    isRainCameraCut({ x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 140 }, dt, 16),
    true,
    'genuine 140 m camera cut must be detected even at 16x'
  );

  // Onboard / chase at 16x uses physical car velocity (90 m/s), NOT 16x-magnified 1440 m/s
  const rv16 = resolveRainCameraVelocity(camVel, {
    dt, speed: 16, paused: false, cut: false, onboard: false,
    shot: { onboard: false, type: 'chase' }, focus: makeFocus(90, 0, { usePhysicsBody: false }),
    camPos: { x: 0, y: 2.5, z: 24 },
  });
  assert.ok(Math.abs(rv16.vz - 90) < 1e-4, `chase rain cam velocity at 16x must stay 90 m/s, got ${rv16.vz}`);

  // Stationary TV camera returns zero camera velocity even when focus car is at 320 km/h
  const rvTv = resolveRainCameraVelocity(camVel, {
    dt, speed: 16, paused: false, cut: false, onboard: false,
    shot: { onboard: false, type: 'tv' }, focus: makeFocus(89, 0, { usePhysicsBody: false }),
    camPos: { x: 20, y: 6, z: 100 },
  });
  assert.equal(rvTv.vx, 0);
  assert.equal(rvTv.vy, 0);
  assert.equal(rvTv.vz, 0);

  // Helicopter camera moving at 60 m/s in sim time (moves 60 * 16 / 60 = 16 m per frame at 16x)
  const heliState = createRainCamVelState();
  resolveRainCameraVelocity(heliState, {
    dt, speed: 16, paused: false, cut: true, onboard: false,
    shot: { onboard: false, type: 'heli' }, focus: null,
    camPos: { x: 0, y: 40, z: 0 },
  });
  const rvHeli = resolveRainCameraVelocity(heliState, {
    dt, speed: 16, paused: false, cut: false, onboard: false,
    shot: { onboard: false, type: 'heli' }, focus: null,
    camPos: { x: 0, y: 40, z: 16 },
  });
  assert.ok(rvHeli.vz > 0 && rvHeli.vz <= 65, `heli cam velocity at 16x must be physical m/s (<= 65), got ${rvHeli.vz}`);
}

console.log('rain-motion tests: ALL PASSED');
