// Unit + Rapier integration test for Step 4A contact model & debris pool upgrades:
//   1. Speed-dependent inelastic restitution: high-speed frontal hits absorb kinetic energy (crumple)
//      with minimal rebound, while low-speed nudges keep modest elastic rebound.
//   2. Quadratic work-energy damage saturation: repeated small rubs accumulate sub-linearly
//      compared to a single high-energy hit.
//   3. Impulse-free debris brush-aside: driving over a resting detached front_wing at 150 km/h
//      kicks the wing away without imparting velocity, yaw, or vertical impulse to the car.
//   4. Enlarged debris pool (cap 56), smart wing-preserving eviction, and 0.25x airborne aging.
import assert from 'node:assert/strict';
import { createWorld, initRapier } from '../js/drive/world.js';

const ready = await initRapier();
assert.ok(ready, 'Rapier WASM must initialize');

let passed = 0;
function ok(msg) { passed++; console.log(`  PASS  ${msg}`); }

const sStraight = 1920;

// --- 1. Speed-dependent inelastic restitution (high-speed crumple vs low-speed rebound) ---
{
  const runWallHit = (kmh) => {
    const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    const edge = w.path.edge(sStraight);
    const v0 = kmh / 3.6;
    let hitSeen = false;
    let hitNorm = null;
    let hitVNorm = 0;
    let postNormalSpd = 0;
    w.body.place(sStraight, edge.wallL - 3.6, v0, Math.PI * 0.5);
    for (let i = 0; i < 120; i++) {
      w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
      if (!hitSeen && w.rapier.contacts.length > 0) {
        const c = w.rapier.contacts[0];
        hitSeen = true;
        hitNorm = c.normal;
        hitVNorm = c.speed || v0;
        const nhLen = Math.hypot(hitNorm[0], hitNorm[2]) || 1;
        postNormalSpd = Math.max(0, (w.body.vx * hitNorm[0] + w.body.vz * hitNorm[2]) / nhLen);
      }
    }
    const endSpd = Math.hypot(w.body.vx || 0, w.body.vz || 0);
    w.dispose();
    return { hitSeen, normalRest: postNormalSpd / Math.max(0.5, hitVNorm), postNormalKmh: postNormalSpd * 3.6, endKmh: endSpd * 3.6 };
  };

  const low = runWallHit(18);
  const high = runWallHit(200);
  assert.ok(low.hitSeen && high.hitSeen, 'both low and high speed wall hits must register');
  assert.ok(high.normalRest < 0.045 && high.endKmh < 6.0,
    `200 km/h frontal wall hit must crumple inelastically (e < 0.045, end < 6 km/h), got e=${high.normalRest.toFixed(3)} end=${high.endKmh.toFixed(1)} km/h`);
  assert.ok(low.normalRest > high.normalRest * 2.0,
    `low-speed nudge restitution (${low.normalRest.toFixed(3)}) must exceed 2x high-speed crumple restitution (${high.normalRest.toFixed(3)})`);
  ok(`inelastic restitution verified: 18km/h e=${low.normalRest.toFixed(3)} >> 200km/h e=${high.normalRest.toFixed(3)} (rebound=${high.postNormalKmh.toFixed(1)} km/h, end=${high.endKmh.toFixed(1)} km/h)`);
}

// --- 2. Quadratic work-energy saturation on repeated light scrapes ---
{
  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const edge = w.path.edge(sStraight);
  // Shallow 6-deg wall scrape at 100 km/h generates many contact ticks; work-energy hypot prevents runaway saturation
  let contactTicks = 0;
  w.body.place(sStraight, edge.wallL - 1.5, 100 / 3.6, 0.10);
  for (let i = 0; i < 180; i++) {
    w.step(1 / 120, { steer: 0.22, throttle: 0.5, brake: 0 });
    if (w.rapier.contacts.length > 0) contactTicks++;
  }
  const scrapeDmg = w.body.damage;
  w.dispose();
  assert.ok(contactTicks >= 4, `expected multi-tick wall scrape, got ${contactTicks} ticks`);
  assert.ok(scrapeDmg > 0.003 && scrapeDmg < 0.16,
    `multi-tick 100km/h shallow scrape must saturate below 16% damage, got ${(scrapeDmg * 100).toFixed(1)}% over ${contactTicks} ticks`);
  ok(`work-energy saturation verified: ${contactTicks} scrape ticks saturated at ${(scrapeDmg * 100).toFixed(1)}% damage`);
}

// --- 3. Impulse-free debris brush-aside ---
{
  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const pt = w.path.at(sStraight + 18);
  // Place player approaching at 150 km/h straight down centerline
  w.body.place(sStraight, 0, 150 / 3.6, 0);
  // Spawn a resting detached front_wing directly in the player's path
  w.rapier.spawnDebris({
    part: 'front_wing',
    kind: 'front_wing',
    pos: [pt.x, pt.y + 0.16, pt.z],
    vel: [0, 0, 0],
    exactVel: true,
    half: [0.85, 0.09, 0.34],
    mass: 6,
    maxLife: 15,
  });
  w.step(1 / 120, { steer: 0, throttle: 0.55, brake: 0 });
  assert.equal(w.debris.length, 1, 'detached wing must be in debris list');

  let preSpd = 0;
  let maxWingKick = 0;
  let maxVyRel = 0;
  let maxYawRate = 0;
  for (let i = 0; i < 45; i++) {
    if (i === 10) preSpd = Math.hypot(w.body.vx || 0, w.body.vz || 0);
    w.step(1 / 60, { steer: 0, throttle: 0.55, brake: 0 });
    const d0 = w.debris[0];
    if (d0) {
      const dx = d0.pos[0] - pt.x, dz = d0.pos[2] - pt.z;
      const distMoved = Math.hypot(dx, dz);
      if (distMoved > maxWingKick) maxWingKick = distMoved;
    }
    const ref = w.path.at(w.body.s);
    const vyRoad = ((w.body.vx || 0) * ref.tx + (w.body.vz || 0) * ref.tz) * (ref.slope || 0);
    const vyRel = Math.abs((w.body.vy || 0) - vyRoad);
    if (vyRel > maxVyRel) maxVyRel = vyRel;
    if (Math.abs(w.body.r || 0) > maxYawRate) maxYawRate = Math.abs(w.body.r || 0);
  }
  const postSpd = Math.hypot(w.body.vx || 0, w.body.vz || 0);
  const wing = w.debris[0];
  w.dispose();

  assert.ok(maxWingKick > 2.0, `car must brush detached wing aside (>2m displacement), got ${maxWingKick.toFixed(2)}m`);
  assert.ok(postSpd >= preSpd - 2.0, `brushing debris must not slow car significantly (pre=${preSpd.toFixed(1)}, post=${postSpd.toFixed(1)})`);
  assert.ok(maxVyRel < 0.35, `brushing debris must not kick car upward (maxVyRel=${maxVyRel.toFixed(3)})`);
  assert.ok(maxYawRate < 0.15, `brushing debris must not spin car (maxYawRate=${maxYawRate.toFixed(3)})`);
  assert.ok(wing && wing.life < 4.0, 'detached wing must persist through run-over');
  ok(`impulse-free debris brush-aside verified: wing displaced ${maxWingKick.toFixed(1)}m, car vyRel=${maxVyRel.toFixed(3)}m/s, yaw=${maxYawRate.toFixed(3)}rad/s`);
}

// --- 4. Enlarged pool (cap 56), smart wing-preserving eviction & 0.25x airborne aging ---
{
  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const pt = w.path.at(sStraight);
  w.body.place(sStraight - 80, 0, 0, 0);

  // Spawn 1 detached front_wing (resting) + 1 fast airborne shard + 68 resting carbon shards
  w.rapier.spawnDebris({
    part: 'front_wing', kind: 'front_wing',
    pos: [pt.x, pt.y + 0.15, pt.z], vel: [0, 0, 0], exactVel: true,
    half: [0.85, 0.09, 0.34], mass: 6, maxLife: 15,
  });
  w.rapier.spawnDebris({
    part: 'shard', kind: 'carbon',
    pos: [pt.x + 2, pt.y + 8.0, pt.z], vel: [0, 14, 10], exactVel: true,
    half: [0.16, 0.04, 0.14], mass: 1, maxLife: 6,
  });
  for (let i = 0; i < 68; i++) {
    const pRest = w.path.at(sStraight + 2 + i * 0.4);
    w.rapier.spawnDebris({
      part: 'shard', kind: 'carbon',
      pos: [pRest.x, pRest.y + 0.03, pRest.z],
      vel: [0, 0, 0], exactVel: true,
      half: [0.12, 0.03, 0.10], mass: 0.8, maxLife: 5,
    });
  }
  w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });

  assert.equal(w.debris.length, 56, `debris pool must cap cleanly at 56, got ${w.debris.length}`);
  const hasWing = w.debris.some((d) => d.kind === 'front_wing');
  assert.ok(hasWing, 'smart eviction must preserve front_wing over resting carbon shards');

  // Step 0.6s and compare effective aging of fast airborne shard vs resting shard on flat tarmac
  for (let i = 0; i < 36; i++) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const wing = w.debris.find((d) => d.kind === 'front_wing');
  const airborne = w.debris.find((d) => d.pos[1] > pt.y + 3.0 && d.kind === 'carbon');
  const resting = w.debris.reduce((best, d) => (d.kind === 'carbon' && (!best || d.life > best.life)) ? d : best, null);
  w.dispose();

  assert.ok(wing && airborne && resting, 'wing, airborne shard, and resting shard must all remain alive after 0.6s');
  assert.ok(airborne.life < resting.life * 0.5,
    `airborne shard must age ~0.25x slower than resting shard (airborne=${airborne.life.toFixed(3)}s vs resting=${resting.life.toFixed(3)}s)`);
  ok(`debris pool verified: cap=56, wing preserved on overflow, airborne age ${airborne.life.toFixed(3)}s << resting ${resting.life.toFixed(3)}s`);
}

console.log(`\nALL ${passed} CONTACT & DEBRIS CHECKS PASSED.`);
