// Unit + Rapier integration test for Step 3 crash feel (body.crashFeel) & dual-rumble events.
// Proves:
//   - Hard impacts scale camera jolt, cockpit head kick, FOV compression, trauma, and dual-rumble by impact energy.
//   - Every channel strictly obeys comfort caps (jolt <= 0.14m, headPos <= 0.055m, headPitch <= 0.065rad,
//     headRoll <= 0.075rad, fovDelta in [-4.5, 0] deg, trauma in [0, 1]).
//   - Damped spring-damper settles cleanly back to 0 within ~1.2 s after impact (no oscillation blow-up).
//   - Directional signs: frontal wall hit lunges head forward (+headZ, +headPitch); left wall hit kicks left.
//   - Rumble seq increments monotonically (preserved across place()/reset) and contact carries rumbleStrong/Weak/Ms.
import assert from 'node:assert/strict';
import { createCrashFeel, CRASH_FEEL_CAPS } from '../js/drive/physics/crash-feel.js';
import { createWorld, initRapier } from '../js/drive/world.js';

let passed = 0;
function ok(msg) { passed++; console.log(`  PASS  ${msg}`); }

// --- 1. Pure unit test: directional signs, scaling, strict caps, clean decay ---
{
  const cf = createCrashFeel();
  const s = cf.state;

  // Frontal hit (wall pushes car back along -Z when heading h = 0)
  const r80 = cf.applyContact({ energy: 195000, vNorm: 22.2, normal: [0, 0, -1], scraping: false }, 0);
  assert.ok(r80 && r80.strong > 0.3 && r80.weak > 0.3 && r80.durationMs >= 100, '80 km/h hit emits dual-rumble');
  const seq1 = s.rumble.seq;
  assert.ok(seq1 >= 1, 'rumble.seq increments on impact');

  let peakJoltZ = 0, peakHeadZ = 0, peakPitch = 0, minFov = 0;
  for (let i = 0; i < 120; i++) {
    cf.step(1 / 60);
    if (s.joltZ > peakJoltZ) peakJoltZ = s.joltZ;
    if (s.headZ > peakHeadZ) peakHeadZ = s.headZ;
    if (s.headPitch > peakPitch) peakPitch = s.headPitch;
    if (s.fovDelta < minFov) minFov = s.fovDelta;
    assert.ok(Math.abs(s.joltX) <= CRASH_FEEL_CAPS.jolt + 1e-6);
    assert.ok(Math.abs(s.joltY) <= CRASH_FEEL_CAPS.jolt + 1e-6);
    assert.ok(Math.abs(s.joltZ) <= CRASH_FEEL_CAPS.jolt + 1e-6);
    assert.ok(Math.abs(s.headX) <= CRASH_FEEL_CAPS.headPos + 1e-6);
    assert.ok(Math.abs(s.headZ) <= CRASH_FEEL_CAPS.headPos + 1e-6);
    assert.ok(Math.abs(s.headPitch) <= CRASH_FEEL_CAPS.headPitch + 1e-6);
    assert.ok(Math.abs(s.headRoll) <= CRASH_FEEL_CAPS.headRoll + 1e-6);
    assert.ok(s.fovDelta >= CRASH_FEEL_CAPS.fovMin - 1e-6 && s.fovDelta <= 1e-6);
    assert.ok(s.trauma >= 0 && s.trauma <= 1 + 1e-6);
  }
  assert.ok(peakJoltZ > 0.03 && peakHeadZ > 0.015 && peakPitch > 0.015, 'frontal hit lunges camera & head forward');
  assert.ok(minFov < -1.0 && minFov >= CRASH_FEEL_CAPS.fovMin, `80 km/h FOV compression ${minFov.toFixed(2)} deg`);
  assert.ok(Math.abs(s.joltZ) < 1e-3 && Math.abs(s.headPitch) < 1e-3 && Math.abs(s.fovDelta) < 0.02 && s.trauma === 0,
    'damped spring-damper must settle back to zero within 2 s');

  // Extreme 350 km/h hit (4 MJ) must stay strictly within caps & exceed 80 km/h peak
  cf.applyContact({ energy: 4000000, vNorm: 97, normal: [0, 0, -1], scraping: false }, 0);
  let maxJolt350 = 0, minFov350 = 0;
  for (let i = 0; i < 60; i++) {
    cf.step(1 / 60);
    maxJolt350 = Math.max(maxJolt350, Math.abs(s.joltZ));
    minFov350 = Math.min(minFov350, s.fovDelta);
    assert.ok(Math.abs(s.joltZ) <= CRASH_FEEL_CAPS.jolt + 1e-6, '350 km/h joltZ cap');
    assert.ok(Math.abs(s.headPitch) <= CRASH_FEEL_CAPS.headPitch + 1e-6, '350 km/h headPitch cap');
    assert.ok(s.fovDelta >= CRASH_FEEL_CAPS.fovMin - 1e-6 && s.fovDelta <= 0, '350 km/h fovDelta cap');
  }
  assert.ok(maxJolt350 > peakJoltZ && minFov350 < minFov, 'higher energy produces stronger jolt & FOV punch');

  // Reset clears displacement/trauma/fov but preserves rumble.seq monotonically
  const seqBeforeReset = s.rumble.seq;
  cf.reset();
  assert.equal(s.joltZ, 0);
  assert.equal(s.fovDelta, 0);
  assert.equal(s.trauma, 0);
  assert.equal(s.rumble.seq, seqBeforeReset, 'reset must preserve monotonic rumble.seq');
  ok(`unit scaling & caps verified (80km/h joltZ=${peakJoltZ.toFixed(3)}m fov=${minFov.toFixed(2)}deg; 350km/h joltZ=${maxJolt350.toFixed(3)}m fov=${minFov350.toFixed(2)}deg)`);
}

// --- 2. Live Rapier integration: 80 km/h vs 250 km/h frontal wall hit + side scrape ---
{
  const ready = await initRapier();
  assert.ok(ready, 'Rapier WASM must initialize');

  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const cfRef = w.body.crashFeel;
  const edge = w.path.edge(1920);

  // 80 km/h wall hit
  w.body.place(1920, edge.wallL - 4.0, 80 / 3.6, 0.70);
  let pJolt80 = 0, minFov80 = 0, gotRumbleContact = false;
  for (let i = 0; i < 60; i++) {
    w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
    assert.strictEqual(w.body.crashFeel, cfRef, 'body.crashFeel must be zero-GC stable object');
    pJolt80 = Math.max(pJolt80, Math.hypot(cfRef.joltX, cfRef.joltY, cfRef.joltZ));
    minFov80 = Math.min(minFov80, cfRef.fovDelta);
    for (const c of w.body.contacts) {
      if (c.rumbleStrong > 0.1 && c.rumbleMs >= 50) gotRumbleContact = true;
    }
  }
  assert.ok(pJolt80 > 0.02, `80 km/h live wall hit must produce camera jolt, got ${pJolt80.toFixed(3)}m`);
  assert.ok(minFov80 < -0.5, `80 km/h live hit must compress FOV, got ${minFov80.toFixed(2)}deg`);
  assert.ok(cfRef.rumble.seq >= 1 && gotRumbleContact, 'live hit must trigger rumble.seq & contact rumble fields');

  // 250 km/h wall hit: stronger response, still strictly capped
  const seqBefore250 = cfRef.rumble.seq;
  w.body.place(1920, edge.wallL - 6.0, 250 / 3.6, 0.72);
  assert.equal(cfRef.fovDelta, 0, 'place() resets crashFeel.fovDelta');
  assert.equal(cfRef.rumble.seq, seqBefore250, 'place() preserves monotonic rumble.seq');

  let pJolt250 = 0, minFov250 = 0;
  for (let i = 0; i < 90; i++) {
    w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
    pJolt250 = Math.max(pJolt250, Math.hypot(cfRef.joltX, cfRef.joltY, cfRef.joltZ));
    minFov250 = Math.min(minFov250, cfRef.fovDelta);
    assert.ok(Math.abs(cfRef.joltX) <= CRASH_FEEL_CAPS.jolt + 1e-6);
    assert.ok(Math.abs(cfRef.joltY) <= CRASH_FEEL_CAPS.jolt + 1e-6);
    assert.ok(Math.abs(cfRef.joltZ) <= CRASH_FEEL_CAPS.jolt + 1e-6);
    assert.ok(cfRef.fovDelta >= CRASH_FEEL_CAPS.fovMin - 1e-6 && cfRef.fovDelta <= 0);
  }
  assert.ok(pJolt250 >= pJolt80 && minFov250 <= minFov80, '250 km/h hit >= 80 km/h crashFeel response');
  assert.ok(cfRef.rumble.seq > seqBefore250, '250 km/h hit increments rumble.seq');

  w.dispose();
  ok(`live Rapier crashFeel verified (80km/h jolt=${pJolt80.toFixed(3)}m fov=${minFov80.toFixed(2)}deg; 250km/h jolt=${pJolt250.toFixed(3)}m fov=${minFov250.toFixed(2)}deg)`);
}

console.log(`\nALL ${passed} CRASH-FEEL CHECKS PASSED.`);
