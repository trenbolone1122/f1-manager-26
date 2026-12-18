// Node unit tests for js/drive/look/damage.js (analytic bodywork damage packing, watch-mode synthesis, reset).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DAMAGE_MAX_SPOTS,
  DAMAGE_KIND,
  DAMAGE_BOUNDS,
  createDamageUniforms,
  resetDamageUniforms,
  packDamageState,
  DAMAGE_VERTEX_GLSL,
  DAMAGE_FRAGMENT_GLSL,
} from '../js/drive/look/damage.js';
import {
  createDamageState,
  createSpotSlots,
  recordImpactSpot,
  syncDamageState,
  resetDamageState,
} from '../js/drive/physics/damage-state.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

test('createDamageUniforms starts completely zeroed', () => {
  const bag = createDamageUniforms();
  assert.equal(bag.uDamageSpots.value.length, DAMAGE_MAX_SPOTS);
  assert.equal(bag.uDamageParams.value.length, DAMAGE_MAX_SPOTS);
  assert.equal(bag.uDamageMeta.value.x, 0);
  assert.equal(bag.uDamageMeta.value.y, 0);
  assert.equal(bag.uDamageWing.value.x, 0);
  assert.equal(bag.uDamageWing.value.y, 0);
  for (let i = 0; i < DAMAGE_MAX_SPOTS; i++) {
    assert.equal(bag.uDamageSpots.value[i].w, 0);
    assert.equal(bag.uDamageParams.value[i].x, 0);
  }
});

test('packs physics damage-state FL 160 km/h impact, side scrape, and wheel-to-wheel tyre smear', () => {
  const ds = createDamageState();
  const slots = createSpotSlots();
  const bag = createDamageUniforms();

  // Front-left impact at ~160 km/h + front wing damage/tilt
  recordImpactSpot(slots, 0.78, 0.30, 2.68, 0.88, 0.82, DAMAGE_KIND.WALL, 1);
  // Side scrape along left sidepod
  recordImpactSpot(slots, 0.86, 0.44, 0.12, 0.45, 0.85, DAMAGE_KIND.WALL, 2);
  // Wheel-to-wheel rubber smear on right sidepod
  recordImpactSpot(slots, -0.82, 0.36, 0.45, 0.35, 0.88, DAMAGE_KIND.CAR_CONTACT, 3);

  syncDamageState(ds, {
    overall: 0.78,
    front: 0.72,
    rear: 0.15,
    floor: 0.30,
    body: 0.55,
    wheels: [0.55, 0, 0, 0],
    wingTiltFront: 0.85,
    wingTiltRear: -0.30,
    spots: slots,
    dirty: true,
  });

  const changed = packDamageState(ds, bag);
  assert.equal(changed, true);
  assert.ok(bag.uDamageMeta.value.x > 0.7, 'overall active strength should reflect heavy impact');
  assert.ok(bag.uDamageMeta.value.y > 0.7, 'front damage uniform should reflect front wing damage');
  assert.ok(bag.uDamageWing.value.x > 0.5, 'front droop should be non-zero');
  assert.ok(bag.uDamageWing.value.y > 0.4, 'front tilt should preserve positive FL sign');

  // Spot 0: FL front impact bounded inside Body_shell
  const s0 = bag.uDamageSpots.value[0];
  const p0 = bag.uDamageParams.value[0];
  assert.ok(s0.x >= DAMAGE_BOUNDS.xMin && s0.x <= DAMAGE_BOUNDS.xMax);
  assert.ok(s0.y >= DAMAGE_BOUNDS.yMin && s0.y <= DAMAGE_BOUNDS.yMax);
  assert.ok(s0.z >= DAMAGE_BOUNDS.zMin && s0.z <= DAMAGE_BOUNDS.zMax);
  assert.ok(s0.w >= DAMAGE_BOUNDS.rMin && s0.w <= DAMAGE_BOUNDS.rMax);
  assert.ok(p0.x > 0.8, 'depth preserved');
  assert.ok(p0.y > 0.7, 'scuff preserved');
  assert.equal(p0.z, DAMAGE_KIND.WALL);

  // Spot 1: side scrape stretched longitudinally
  const p1 = bag.uDamageParams.value[1];
  assert.ok(p1.w > 1.5, `side scrape zAspect should be stretched, got ${p1.w}`);

  // Spot 2: wheel-to-wheel tyre smear carries kind=3 and stretched streak aspect
  const p2 = bag.uDamageParams.value[2];
  assert.equal(p2.z, DAMAGE_KIND.CAR_CONTACT);
  assert.ok(p2.w >= 2.0, `car tyre-smear zAspect should be elongated, got ${p2.w}`);

  // Calling again with unchanged version skips redundant packing
  assert.equal(packDamageState(ds, bag), false);
});

test('clean reset on pit repair / place() restores exact zero damage uniforms', () => {
  const ds = createDamageState();
  const slots = createSpotSlots();
  const bag = createDamageUniforms();
  recordImpactSpot(slots, 0.70, 0.35, 2.40, 0.85, 0.90, DAMAGE_KIND.WALL, 1);
  syncDamageState(ds, { overall: 0.8, front: 0.8, rear: 0.4, body: 0.6, floor: 0.5, wingTiltFront: 1, spots: slots, dirty: true });
  assert.equal(packDamageState(ds, bag), true);
  assert.ok(bag.uDamageMeta.value.x > 0.7);
  assert.ok(bag.uDamageSpots.value[0].w > 0);

  // Pit repair / place() calls resetDamageState(ds)
  resetDamageState(ds);
  assert.equal(packDamageState(ds, bag), true);
  assert.equal(bag.uDamageMeta.value.x, 0);
  assert.equal(bag.uDamageMeta.value.y, 0);
  assert.equal(bag.uDamageMeta.value.z, 0);
  assert.equal(bag.uDamageMeta.value.w, 0);
  assert.equal(bag.uDamageWing.value.x, 0);
  assert.equal(bag.uDamageWing.value.y, 0);
  assert.equal(bag.uDamageWing.value.z, 0);
  assert.equal(bag.uDamageWing.value.w, 0);
  for (let i = 0; i < DAMAGE_MAX_SPOTS; i++) {
    assert.equal(bag.uDamageSpots.value[i].w, 0);
    assert.equal(bag.uDamageParams.value[i].x, 0);
    assert.equal(bag.uDamageParams.value[i].y, 0);
  }

  // Re-applying null after already clean is a no-op
  assert.equal(packDamageState(null, bag), false);

  // Direct reset via null from damaged state
  recordImpactSpot(slots, -0.75, 0.40, 0.20, 0.65, 0.75, DAMAGE_KIND.TYRE_BARRIER, 2);
  syncDamageState(ds, { overall: 0.65, body: 0.65, spots: slots, dirty: true });
  assert.equal(packDamageState(ds, bag), true);
  assert.equal(packDamageState(null, bag), true);
  assert.equal(bag.uDamageMeta.value.x, 0);
  assert.equal(bag.uDamageSpots.value[0].w, 0);
});

test('synthesizes side-consistent spots for watched-race makeCrashDamageState (no spots array)', () => {
  const bagL = createDamageUniforms();
  const bagR = createDamageUniforms();
  const watchCrashLeft = {
    version: 1,
    frontWing: 0.85,
    rearWing: 0.25,
    sidepod: 0.62,
    floor: 0.40,
    wingState: { frontDroop: 0.70, frontTilt: 0.65, rearDroop: 0.20, rearTilt: 0.15 },
    detached: { frontWing: false, rearWing: false, wheels: [false, false, false, false] },
    wheelBend: [{ camber: 0.14, toe: 0.12, sag: 0.03, wobble: 0.03 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }],
  };
  const watchCrashRight = {
    version: 1,
    frontWing: 0.85,
    rearWing: 0.25,
    sidepod: 0.62,
    floor: 0.40,
    wingState: { frontDroop: 0.70, frontTilt: -0.65, rearDroop: 0.20, rearTilt: -0.15 },
    detached: { frontWing: false, rearWing: false, wheels: [false, false, false, false] },
    wheelBend: [{ camber: 0, toe: 0, sag: 0, wobble: 0 }, { camber: -0.14, toe: -0.12, sag: 0.03, wobble: 0.03 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }, { camber: 0, toe: 0, sag: 0, wobble: 0 }],
  };

  assert.equal(packDamageState(watchCrashLeft, bagL), true);
  assert.equal(packDamageState(watchCrashRight, bagR), true);
  assert.ok(bagL.uDamageSpots.value[0].w > 0 && bagL.uDamageSpots.value[1].w > 0 && bagL.uDamageSpots.value[2].w > 0, 'synthesizes front, side, rear spots');
  assert.ok(bagL.uDamageSpots.value[0].x > 0, 'FL crash spot should land on +X left side');
  assert.ok(bagR.uDamageSpots.value[0].x < 0, 'FR crash spot should land on -X right side');
  assert.ok(bagL.uDamageWing.value.y > 0);
  assert.ok(bagR.uDamageWing.value.y < 0);

  // Tilt-only watch crash (no wheelBend) also picks matching side
  const bagTiltOnly = createDamageUniforms();
  packDamageState({
    version: 2,
    frontWing: 0.75,
    wingState: { frontDroop: 0.6, frontTilt: -0.5, rearDroop: 0, rearTilt: 0 },
  }, bagTiltOnly);
  assert.ok(bagTiltOnly.uDamageSpots.value[0].x < 0, 'negative frontTilt places synthesized spot on right (-X)');
});

test('supports scalar damage fallback and clean zero reset', () => {
  const bag = createDamageUniforms();
  assert.equal(packDamageState(0.75, bag), true);
  assert.ok(bag.uDamageMeta.value.x >= 0.74);
  assert.ok(bag.uDamageSpots.value[0].w > 0 && bag.uDamageSpots.value[1].w > 0);
  assert.equal(packDamageState(0, bag), true);
  assert.equal(bag.uDamageMeta.value.x, 0);
  assert.equal(bag.uDamageSpots.value[0].w, 0);
  resetDamageUniforms(bag);
  assert.equal(bag.uDamageMeta.value.x, 0);
});

test('propagates front-corner wing tip impact onto same-side nose shoulder when body damaged', () => {
  const bag = createDamageUniforms();
  packDamageState({
    parts: { front: 0.72, rear: 0, floor: 0.25, body: 0.45 },
    overall: 0.50,
    wingState: { frontDroop: 0.65, frontTilt: 0.45, rearDroop: 0, rearTilt: 0 },
    spots: [
      { x: 0.89, y: 0.48, z: 2.86, radius: 0.44, depth: 0.75, scuff: 0.90, kind: 1 },
    ],
  }, bag);
  // Spot 0 = explicit FL wing tip, Spot 1 = propagated FL nose shoulder (+x, z ~ 2.26)
  assert.ok(bag.uDamageSpots.value[0].x > 0.80 && bag.uDamageSpots.value[0].z > 2.5);
  assert.ok(bag.uDamageSpots.value[1].x > 0.10 && bag.uDamageSpots.value[1].x < 0.35);
  assert.ok(bag.uDamageSpots.value[1].z > 2.0 && bag.uDamageSpots.value[1].w > 0.30);
  assert.equal(bag.uDamageSpots.value[2].w, 0);
  // Reset clears both spots
  resetDamageUniforms(bag);
  assert.equal(bag.uDamageSpots.value[0].w, 0);
  assert.equal(bag.uDamageSpots.value[1].w, 0);
});

test('projects outer AABB/wheel-plane flank scrapes inward onto tapered CAD Body_shell panels', () => {
  const bag = createDamageUniforms();
  packDamageState({
    parts: { front: 0.2, rear: 0.1, floor: 0.2, body: 0.3 },
    overall: 0.25,
    spots: [
      { x: -0.90, y: 0.15, z: -1.86, radius: 0.48, depth: 0.17, scuff: 0.78, kind: 1 },
      { x: -0.90, y: 0.15, z: -2.35, radius: 0.48, depth: 0.17, scuff: 0.78, kind: 1 },
      { x: 0.90, y: 0.20, z: 0.15, radius: 0.44, depth: 0.30, scuff: 0.80, kind: 3 },
    ],
  }, bag);
  // Rear engine-cover scrape projected onto coke-bottle flank (|x| <= 0.44, y >= 0.48) with longitudinal stretch
  assert.ok(Math.abs(bag.uDamageSpots.value[0].x) <= 0.45 && bag.uDamageSpots.value[0].x < 0);
  assert.ok(bag.uDamageSpots.value[0].y >= 0.45);
  assert.ok(bag.uDamageParams.value[0].w >= 2.0);
  // Rear endplate scrape projected onto endplate plane (|x| <= 0.54, y >= 0.60)
  assert.ok(Math.abs(bag.uDamageSpots.value[1].x) <= 0.55 && bag.uDamageSpots.value[1].y >= 0.60);
  // Sidepod rub projected onto painted sidepod surface (|x| <= 0.72, y >= 0.38)
  assert.ok(bag.uDamageSpots.value[2].x <= 0.73 && bag.uDamageSpots.value[2].y >= 0.36);

  // Continuous front+rear barrier side-scrape propagates a stretched mid-sidepod streak into free slot 3
  const bag2 = createDamageUniforms();
  packDamageState({
    parts: { front: 0.25, rear: 0.0, floor: 0.12, body: 0.12 },
    overall: 0.14,
    spots: [
      { x: -0.90, y: 0.48, z: 2.95, radius: 0.33, depth: 0.14, scuff: 0.16, kind: 1 },
      { x: -0.90, y: 0.15, z: -1.86, radius: 0.48, depth: 0.17, scuff: 0.78, kind: 1 },
      { x: -0.90, y: 0.15, z: -2.35, radius: 0.48, depth: 0.17, scuff: 0.78, kind: 1 },
    ],
  }, bag2);
  assert.ok(bag2.uDamageSpots.value[3].x < -0.50 && bag2.uDamageSpots.value[3].w > 0.40);
  assert.ok(bag2.uDamageSpots.value[3].z > -0.5 && bag2.uDamageSpots.value[3].z < 0.2);
  assert.ok(bag2.uDamageParams.value[3].w >= 2.4);
});

test('GLSL snippets expose required entrypoints, clone guards exist, and no forbidden storage APIs', () => {
  assert.match(DAMAGE_VERTEX_GLSL, /vec3 evalDamageWingDeform\(/);
  assert.match(DAMAGE_FRAGMENT_GLSL, /BodyworkDamage evalBodyworkDamage\(/);
  assert.match(DAMAGE_FRAGMENT_GLSL, /float dmgCarbonTwill\(/);
  for (const rel of ['js/drive/look/damage.js', 'js/drive/look/paint.js', 'js/drive/look/materials.js']) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(/(localStorage|sessionStorage|indexedDB|document\.cookie)/.test(src), false, rel);
  }
  const paintSrc = fs.readFileSync(path.resolve('js/drive/look/paint.js'), 'utf8');
  const matSrc = fs.readFileSync(path.resolve('js/drive/look/materials.js'), 'utf8');
  assert.match(paintSrc, /clonePaintMaterial/);
  assert.match(matSrc, /cloneCarbonMaterial/);
});

console.log(`ALL ${passed} damage-look tests passed.`);
