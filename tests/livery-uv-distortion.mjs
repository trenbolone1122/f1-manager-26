// Pure-logic Node test for CAD livery UV2 mapping, unified car factory, and showroom 3D picking.
// Owner: livery_engineer. Run with: node tests/livery-uv-distortion.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runAudit } from '../tools/audit-livery-uv.mjs';
import { pickCarSlotAtUV, frameUV } from '../js/livery.js';
import { createCar, preloadCarAssets, isCadCarReady, CAR_DIMS } from '../js/car.js';
import { createShowroom, SHOWROOM_VIEWS, GLIDE, pickHelmetSlotFromPoint } from '../js/showroom.js';

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('PASS:', name);
  } catch (err) {
    console.error('FAIL:', name, err && err.message ? err.message : err);
    process.exitCode = 1;
  }
}

// 1. CAD Body UV2 audit (LOD0 and LOD1)
const lod0 = await runAudit('assets/models/parts/car_body.glb');
const lod1 = await runAudit('assets/models/parts/car_body_lod1.glb');
const summarizeAudit = (res) => {
  const all = [...res.rows, ...res.numRows];
  const ok = all.filter(r => r.status === 'OK').length;
  const mirrored = all.filter(r => (r.mirroredPct || 0) > 0).length;
  return { total: all.length, ok, mirrored };
};
const s0 = summarizeAudit(lod0);
const s1 = summarizeAudit(lod1);

test('LOD0 CAD body UV2: zero mirrored slots and zero failing slots', () => {
  assert.equal(s0.mirrored, 0, `expected 0 mirrored on LOD0, got ${s0.mirrored}`);
  assert.equal(s0.ok, s0.total, `expected all ${s0.total} slots OK on LOD0, got ${s0.ok}`);
});

test('LOD1 CAD body UV2: zero mirrored slots and >= 60 slots OK', () => {
  assert.equal(s1.mirrored, 0, `expected 0 mirrored on LOD1, got ${s1.mirrored}`);
  assert.ok(s1.ok >= 60, `expected >= 60 OK slots on LOD1, got ${s1.ok}/${s1.total}`);
});

// 2. Car UV2 slot picking (empty-slot GEOM fallback)
test('pickCarSlotAtUV resolves key car body slots from UV2 coordinates', () => {
  const cases = [
    ['sidepod', 'R', [0, 0.382, 0.01]],
    ['sidepodLower', 'R', [0, 0.545, 0.35]],
    ['sidepodInlet', 'R', [0, 0.562, 0.50]],
    ['engineCover', 'R', [0, 0.70, -0.95]],
    ['airbox', 'R', [0, 0.897, -0.66]],
    ['rearCrash', 'R', [0, 0.455, -2.26]],
    ['nose', 'T', [0, 0, 1.72]],
    ['rearWing', 'W', [0, 0.905, 0]],
    ['rwEndplate', 'R', [0, 0.775, -2.25]],
    ['fwEndplate', 'R', [0, 0.185, 2.36]],
  ];
  const uv = [0, 0];
  for (const [expected, frame, pt] of cases) {
    frameUV(frame, pt[0], pt[1], pt[2], uv, 0);
    const got = pickCarSlotAtUV(uv[0], uv[1], { teamId: 'redbull' });
    assert.equal(got, expected, `frame=${frame} pt=${pt} uv=[${uv[0].toFixed(3)},${uv[1].toFixed(3)}] expected ${expected}, got ${got}`);
  }
});

// 3. Hero helmet 3D slot picking
test('pickHelmetSlotFromPoint resolves all 7 helmet sponsor slots', () => {
  assert.equal(pickHelmetSlotFromPoint(0, 0.125, 0.0, 'Helmet_Shell'), 'helmetTop');
  assert.equal(pickHelmetSlotFromPoint(0, 0.015, 0.16, 'Helmet_Shell_1'), 'helmetVisor');
  assert.equal(pickHelmetSlotFromPoint(0, -0.04, 0.16, 'Helmet_Shell'), 'helmetFront');
  assert.equal(pickHelmetSlotFromPoint(0, 0.02, -0.15, 'Helmet_Shell'), 'helmetRear');
  assert.equal(pickHelmetSlotFromPoint(0.11, 0.02, 0.0, 'Helmet_Shell'), 'helmetSide');
  assert.equal(pickHelmetSlotFromPoint(0.10, -0.05, 0.08, 'Helmet_Shell'), 'helmetChinSide');
  assert.equal(pickHelmetSlotFromPoint(0.10, -0.05, -0.04, 'Helmet_Shell'), 'helmetLowerSide');
});

// 4. Unified car factory and showroom contracts + menu-only loading rule
test('js/car.js exports unified CAD car factory contract', () => {
  assert.equal(typeof createCar, 'function');
  assert.equal(typeof preloadCarAssets, 'function');
  assert.equal(typeof isCadCarReady, 'function');
  assert.equal(CAR_DIMS.wheelbase, 3.4);
});

test('js/showroom.js exports contract and never imports race-world modules', () => {
  assert.equal(typeof createShowroom, 'function');
  assert.equal(GLIDE, 0.9);
  for (const v of ['car', 'side', 'top', 'rear', 'onboard', 'helmet', 'helmet-top', 'helmet-front', 'helmet-side', 'helmet-rear']) {
    assert.ok(SHOWROOM_VIEWS.includes(v), `missing showroom view ${v}`);
  }
  const src = fs.readFileSync('js/showroom.js', 'utf8');
  assert.ok(!/from\s+['"][^'"]*(scenery\/|drive\/road|drive\/world|drive\/sim|rapier|pitlane)/i.test(src), 'showroom must not statically import race-world modules');
  assert.ok(!/import\s*\(\s*['"][^'"]*(scenery\/|drive\/road|drive\/world|drive\/sim|rapier|pitlane)/i.test(src), 'showroom must not dynamically import race-world modules');
});

if (process.exitCode) {
  console.error(`livery-uv-distortion: FAILED (${passed} passed)`);
  process.exit(1);
}
console.log(`livery-uv-distortion: ALL ${passed} TESTS PASSED`);
