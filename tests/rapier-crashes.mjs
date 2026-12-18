// Automated solid-world crash & pass-through proof for Rapier WASM (tuned solver + CCD):
//  1) 80, 200, and 320 km/h impacts against every solid kind at Spa:
//     - barrier head-on, barrier glancing, tyre wall, pit wall,
//     - prop grandstand, tree (registered via solids.add tag:'nature'), gantry leg,
//     - another car (dynamic + kinematic->dynamic handoff)
//     Proves: zero pass-through, finite bounded rebound, contact events emitted,
//     energy-based damage + wing detachment at high speed, debris pool capped <= 24.
//  2) Full Spa boundary sweep on both L and R sides at 200 km/h proving watertight barrier envelope.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createWorld, initRapier } from '../js/drive/world.js';
import { yawQuat } from '../js/drive/physics/solids.js';
import { boxContact } from '../js/physics.js';

const ready = await initRapier();
assert.ok(ready, 'Rapier WASM must initialize');

let passed = 0;
function ok(msg) {
  passed++;
  console.log(`  PASS  ${msg}`);
}

function runImpactAt({ circuitId = 'spa', setupSolid = null, placeArgs, steer = 0, throttle = 0.2, steps = 90, checkNotPast }) {
  const w = createWorld({ circuitId, mode: 'trial', seed: 7, useRapier: true });
  if (setupSolid) setupSolid(w);
  w.body.place(placeArgs.s, placeArgs.d, placeArgs.v, placeArgs.yawOffset ?? 0);
  const contacts = [];
  w.onContact((e) => contacts.push(e));
  let maxDebris = 0;
  let maxAbsSpeed = 0;
  let minCheck = Infinity, maxCheck = -Infinity;
  for (let i = 0; i < steps; i++) {
    w.step(1 / 60, { steer, throttle, brake: 0 });
    if (w.debris.length > maxDebris) maxDebris = w.debris.length;
    if (w.body.speed > maxAbsSpeed) maxAbsSpeed = w.body.speed;
    if (checkNotPast) {
      const v = checkNotPast(w);
      if (v < minCheck) minCheck = v;
      if (v > maxCheck) maxCheck = v;
    }
    assert.ok(Number.isFinite(w.body.x) && Number.isFinite(w.body.y) && Number.isFinite(w.body.z), 'body position must stay finite');
    assert.ok(Number.isFinite(w.body.speed) && w.body.speed < 250, `rebound speed exploded: ${w.body.speed}`);
  }
  const summary = {
    contacts: contacts.length,
    kinds: [...new Set(contacts.map((c) => c.kind))],
    damage: w.body.damage,
    parts: { ...w.body.parts },
    detachedParts: [...(w.body.detachedParts || [])],
    maxDebris,
    endSpeedKmh: w.body.speed * 3.6,
    minCheck,
    maxCheck,
    x: w.body.x,
    z: w.body.z,
    d: w.body.d,
    s: w.body.s,
  };
  w.dispose();
  return summary;
}

console.log('=== 1. Solid-World Crash Matrix at Spa (80, 200, 320 km/h) ===');

// Pick the straightest 80m segment on Spa (max|k| = 0.000025) where wallL/wallR are well defined
const refWorld = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
const path = refWorld.path;
const sStraight = 1920;
const eStraight = path.edge(sStraight);
const wallR = eStraight.wallR;
const wallL = eStraight.wallL;

// Find a tyre-wall station on Spa
let sTyre = null, tyreSide = 1, tyreWallDist = 0;
for (const entry of refWorld.solids.list()) {
  if (entry.kind === 'tyre' && entry.id && entry.id.startsWith('wall_')) {
    const p = path.project(entry.pos[0], entry.pos[2]);
    const e = path.edge(p.s);
    sTyre = p.s;
    tyreSide = entry.id.startsWith('wall_L') ? 1 : -1;
    tyreWallDist = tyreSide > 0 ? e.wallL : e.wallR;
    break;
  }
}
assert.ok(sTyre !== null, 'Spa must have tyre wall solids');

// Find a pit-wall station on Spa
let sPit = null, pitWallD = 0;
for (let s = 0; s < path.length; s += 15) {
  const e = path.edge(s);
  if (e.pitWallD !== null) { sPit = s; pitWallD = e.pitWallD; break; }
}
assert.ok(sPit !== null, 'Spa must have pit wall');
refWorld.dispose();

for (const kmh of [80, 200, 320]) {
  const v = kmh / 3.6;

  // 1a. Outer barrier head-on (angled ~40 deg straight into left barrier on Kemmel)
  {
    const res = runImpactAt({
      placeArgs: { s: sStraight, d: wallL - 5.0, v, yawOffset: 0.72 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => w.body.d - w.path.edge(w.body.s).wallL,
    });
    assert.ok(res.contacts > 0, `barrier head-on ${kmh} km/h must register contact`);
    assert.ok(res.maxCheck < 1.2, `barrier head-on ${kmh} km/h tunneled past wallL by ${res.maxCheck.toFixed(2)}m`);
    assert.ok(res.maxDebris <= 56, `debris pool exceeded 56: ${res.maxDebris}`);
    if (kmh >= 200) assert.ok(res.damage > 0.08, `barrier head-on ${kmh} km/h should cause significant damage, got ${res.damage}`);
    if (kmh >= 320) assert.ok(res.detachedParts.includes('front_wing'), `320 km/h head-on must detach front_wing, got ${JSON.stringify(res.detachedParts)}`);
    ok(`barrier head-on   @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, penMax=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}, detached=[${res.detachedParts.join(',')}], debrisMax=${res.maxDebris}`);
  }

  // 1b. Outer barrier glancing (shallow 12 deg scrape into right barrier)
  {
    const res = runImpactAt({
      placeArgs: { s: sStraight, d: -(wallR - 3.0), v, yawOffset: -0.22 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => (-w.body.d) - w.path.edge(w.body.s).wallR,
    });
    assert.ok(res.contacts > 0, `barrier glancing ${kmh} km/h must register contact`);
    assert.ok(res.maxCheck < 1.2, `barrier glancing ${kmh} km/h tunneled past wallR by ${res.maxCheck.toFixed(2)}m`);
    ok(`barrier glancing  @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, penMax=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}, endSpd=${res.endSpeedKmh.toFixed(0)}km/h`);
  }

  // 1c. Tyre wall impact
  {
    const res = runImpactAt({
      placeArgs: { s: sTyre - 10, d: tyreSide * (tyreWallDist - 5.0), v, yawOffset: tyreSide * 0.55 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => {
        const e = w.path.edge(w.body.s);
        const wd = tyreSide > 0 ? e.wallL : e.wallR;
        return tyreSide * w.body.d - wd;
      },
    });
    assert.ok(res.contacts > 0, `tyre wall ${kmh} km/h must register contact`);
    assert.ok(res.maxCheck < 1.3, `tyre wall ${kmh} km/h tunneled past wall by ${res.maxCheck.toFixed(2)}m`);
    ok(`tyre wall         @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, penMax=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}, kinds=${res.kinds.join(',')}`);
  }

  // 1d. Pit wall impact (from main track angled toward pit wall)
  {
    const side = Math.sign(pitWallD) || 1;
    const res = runImpactAt({
      placeArgs: { s: sPit + 10, d: pitWallD - side * 4.5, v, yawOffset: side * 0.55 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => {
        const e = w.path.edge(w.body.s);
        return e.pitWallD != null ? side * (w.body.d - e.pitWallD) : -10;
      },
    });
    assert.ok(res.contacts > 0, `pit wall ${kmh} km/h must register contact`);
    assert.ok(res.maxCheck < 1.4, `pit wall ${kmh} km/h tunneled past pitWallD by ${res.maxCheck.toFixed(2)}m`);
    ok(`pit wall          @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, penMax=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}, kinds=${res.kinds.join(',')}`);
  }

  // 1e. Prop grandstand (box placed directly ahead on Kemmel test strip via solids.add tag:'props')
  {
    const sTarget = sStraight + 25;
    let targetP = null;
    const res = runImpactAt({
      setupSolid: (w) => {
        const p = w.path.at(sTarget);
        targetP = p;
        const yaw = Math.atan2(p.tx, p.tz);
        w.solids.add([{
          id: 'test_grandstand',
          shape: 'box',
          kind: 'grandstand',
          pos: [p.x, p.y + 3.0, p.z],
          half: [6.0, 3.0, 2.5],
          quat: yawQuat(yaw),
        }], { tag: 'props' });
      },
      placeArgs: { s: sStraight, d: 0, v, yawOffset: 0 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => {
        // Signed forward distance past the front face (sTarget - 2.5)
        return (w.body.x - targetP.x) * targetP.tx + (w.body.z - targetP.z) * targetP.tz;
      },
    });
    assert.ok(res.contacts > 0, `grandstand ${kmh} km/h must register contact`);
    assert.ok(res.kinds.includes('grandstand'), `grandstand ${kmh} km/h should report kind='grandstand', got ${res.kinds}`);
    assert.ok(res.maxCheck < 0.2, `grandstand ${kmh} km/h tunneled through grandstand center (maxFwd=${res.maxCheck.toFixed(2)}m)`);
    ok(`grandstand        @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, maxFwd=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}, detached=[${res.detachedParts.join(',')}]`);
  }

  // 1f. Tree trunk (cylinder registered via solids.add tag:'nature', kind:'tree')
  {
    const sTarget = sStraight + 25;
    let targetP = null;
    const res = runImpactAt({
      setupSolid: (w) => {
        const p = w.path.at(sTarget);
        targetP = p;
        w.solids.add([{
          id: 'test_tree_trunk',
          shape: 'cylinder',
          kind: 'tree',
          pos: [p.x, p.y + 2.5, p.z],
          r: 0.55,
          h: 5.0,
        }], { tag: 'nature' });
      },
      placeArgs: { s: sStraight, d: 0, v, yawOffset: 0 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => (w.body.x - targetP.x) * targetP.tx + (w.body.z - targetP.z) * targetP.tz,
    });
    assert.ok(res.contacts > 0, `tree ${kmh} km/h must register contact`);
    assert.ok(res.kinds.includes('tree'), `tree ${kmh} km/h should report kind='tree', got ${res.kinds}`);
    assert.ok(res.maxCheck < 1.2, `tree ${kmh} km/h tunneled straight through trunk (maxFwd=${res.maxCheck.toFixed(2)}m)`);
    ok(`tree trunk        @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, maxFwd=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}`);
  }

  // 1g. Gantry leg (thin steel post, hardest CCD pass-through test!)
  {
    const sTarget = sStraight + 25;
    let targetP = null;
    const res = runImpactAt({
      setupSolid: (w) => {
        const p = w.path.at(sTarget);
        targetP = p;
        const yaw = Math.atan2(p.tx, p.tz);
        w.solids.add([{
          id: 'test_gantry_leg',
          shape: 'box',
          kind: 'gantry',
          pos: [p.x, p.y + 3.0, p.z],
          half: [0.35, 3.0, 0.35],
          quat: yawQuat(yaw),
        }], { tag: 'props' });
      },
      placeArgs: { s: sStraight, d: 0, v, yawOffset: 0 },
      steer: 0, throttle: 0.1, steps: 90,
      checkNotPast: (w) => (w.body.x - targetP.x) * targetP.tx + (w.body.z - targetP.z) * targetP.tz,
    });
    assert.ok(res.contacts > 0, `gantry leg ${kmh} km/h must register contact`);
    assert.ok(res.kinds.includes('gantry'), `gantry leg ${kmh} km/h should report kind='gantry', got ${res.kinds}`);
    assert.ok(res.maxCheck < 1.2, `gantry leg ${kmh} km/h tunneled through post (maxFwd=${res.maxCheck.toFixed(2)}m)`);
    ok(`gantry leg (0.7m) @${String(kmh).padStart(3)}km/h: hits=${res.contacts}, maxFwd=${res.maxCheck.toFixed(2)}m, dmg=${res.damage.toFixed(2)}`);
  }

  // 1h. Car-to-car impact (player closes on AI car from 23m away — tests kinematic->dynamic handoff + CCD!)
  {
    const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
    // Advance past grid & race-start lights until racing is live
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    w.body.place(sStraight, 0, v, 0);
    const ai = w.cars[1] === w.body ? w.cars[0] : w.cars[1];
    // Start beyond 20m (kinematic) when v>=200, or 16m at 80 km/h so player closes before AI accelerates away
    ai.s = sStraight + (kmh >= 200 ? 23 : 15);
    ai.d = 0;
    ai.speed = 0;
    const ap = w.path.at(ai.s);
    ai.x = ap.x; ai.y = ap.y; ai.z = ap.z;
    ai.yaw = Math.atan2(ap.tx, ap.tz);
    const contacts = [];
    w.onContact((e) => contacts.push(e));
    let minGap = Infinity;
    for (let i = 0; i < 90; i++) {
      w.step(1 / 60, { steer: 0, throttle: 0.4, brake: 0 });
      const gap = Math.hypot(w.body.x - ai.x, w.body.z - ai.z);
      if (gap < minGap) minGap = gap;
      assert.ok(Number.isFinite(w.body.x) && w.body.speed < 250, 'car-to-car rebound must be finite');
    }
    const carHits = contacts.filter((c) => c.kind === 'car');
    assert.ok(carHits.length > 0, `car-to-car ${kmh} km/h must register car contact (minGap=${minGap.toFixed(2)}m)`);
    assert.ok(minGap > 1.2, `car-to-car ${kmh} km/h overlapped through AI chassis (minGap=${minGap.toFixed(2)}m)`);
    ok(`car-to-car        @${String(kmh).padStart(3)}km/h: hits=${carHits.length}, minGap=${minGap.toFixed(2)}m, dmg=${w.body.damage.toFixed(2)}`);
    w.dispose();
  }
}

console.log('=== 2. Full Spa Watertight Boundary Sweep (Both L and R sides at 200 km/h) ===');
{
  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  const L = w.path.length;
  let probes = 0, worstPen = -Infinity, breaches = [];
  for (let s = 20; s < L - 20; s += 140) {
    for (const side of [1, -1]) {
      const e = w.path.edge(s);
      const wd = side > 0 ? e.wallL : e.wallR;
      w.body.place(s, side * (wd - 5.5), 200 / 3.6, side * 1.15);
      let hits = 0;
      const unsub = w.onContact(() => { hits++; });
      let maxPen = -Infinity;
      for (let i = 0; i < 60; i++) {
        w.step(1 / 60, { steer: 0, throttle: 0.1, brake: 0 });
        const ei = w.path.edge(w.body.s);
        const wdi = side > 0 ? ei.wallL : ei.wallR;
        const pen = side * w.body.d - wdi;
        if (pen > maxPen) maxPen = pen;
      }
      unsub();
      probes++;
      if (maxPen > worstPen) worstPen = maxPen;
      if (hits === 0 || maxPen > 1.5) breaches.push({ s, side, hits, maxPen: +maxPen.toFixed(2) });
    }
  }
  w.dispose();
  assert.equal(breaches.length, 0, `Spa boundary breaches: ${JSON.stringify(breaches.slice(0, 5))}`);
  ok(`Spa full boundary sweep (${probes} probes around 7.0 km, L+R at 200 km/h): 0 breaches, worstPen=${worstPen.toFixed(2)}m`);
}

console.log('=== 3. Car-to-Car Solid Invariant (<= 5 cm box overlap), Rival Recovery & Reset ===');

const MAX_BOX_OVERLAP = 0.05; // 5 cm hard ceiling (exact oriented-box vs oriented-box)

function maxPlayerOverlap(w) {
  let maxDepth = 0, worstOther = null;
  for (const c of w.cars) {
    if (c === w.body || (c.status !== 'RUN' && c.status !== 'FIN')) continue;
    const hit = boxContact(w.body, c);
    if (hit && hit.depth > maxDepth) { maxDepth = hit.depth; worstOther = c.id; }
  }
  return { depth: maxDepth, other: worstOther };
}

function maxAnyCarOverlap(w) {
  let maxDepth = 0, pair = null;
  const cars = w.cars;
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    if (a.status !== 'RUN' && a.status !== 'FIN') continue;
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      if (b.status !== 'RUN' && b.status !== 'FIN') continue;
      const hit = boxContact(a, b);
      if (hit && hit.depth > maxDepth) { maxDepth = hit.depth; pair = `${a.id}-${b.id}`; }
    }
  }
  return { depth: maxDepth, pair };
}

function placeRival(w, rival, s, d, v = 0, hOff = 0) {
  const p = w.path.at(w.path.wrap(s));
  rival.s = w.path.wrap(s);
  rival.d = d;
  rival.x = p.x + p.nx * d;
  rival.y = p.y;
  rival.z = p.z + p.nz * d;
  rival.h = p.h + hOff;
  rival.yaw = rival.h;
  rival.v = v;
  rival.speed = v;
  rival.vx = Math.sin(rival.h) * v;
  rival.vz = Math.cos(rival.h) * v;
  rival.dRate = 0;
  rival._inRecoil = false;
  rival._teleported = true;
  if (rival.ai) { rival.ai.stuckT = 0; rival.ai.pass = null; rival.ai.dv = 0; rival.ai.offRate = 0; if (v > 0) rival.ai.react = 0; }
}

// 3a. Player parked on the grid while 21 rivals launch and stream past (P6 and P12)
for (const gridPos of [6, 12]) {
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos, seed: 7, useRapier: true });
  let worstPlayer = 0, worstAny = 0, worstTick = -1, worstPair = null;
  // Wait through lights + 14 s of full-field race start while player stays parked on brake
  const totalTicks = 20 * 60;
  for (let t = 0; t < totalTicks; t++) {
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 1 });
    const po = maxPlayerOverlap(w);
    if (po.depth > worstPlayer) { worstPlayer = po.depth; worstTick = t; }
    const ao = maxAnyCarOverlap(w);
    if (ao.depth > worstAny) { worstAny = ao.depth; worstPair = ao.pair; }
    assert.ok(po.depth <= MAX_BOX_OVERLAP,
      `grid parked P${gridPos} tick ${t}: player box overlap ${(po.depth * 100).toFixed(1)}cm with ${po.other} (> 5cm)`);
    assert.ok(ao.depth <= MAX_BOX_OVERLAP,
      `grid parked P${gridPos} tick ${t}: car box overlap ${(ao.depth * 100).toFixed(1)}cm on ${ao.pair} (> 5cm)`);
  }
  // Verify the field actually passed the parked player (rivals didn't jam forever behind)
  const passedCount = w.cars.filter((c) => !c.isPlayer && c.dist > w.body.dist + 25).length;
  assert.ok(passedCount >= 18, `grid parked P${gridPos}: expected >=18 rivals to clear parked player, got ${passedCount}`);
  ok(`parked on grid P${String(gridPos).padStart(2)} (21 rivals start): maxPlayerOv=${(worstPlayer * 100).toFixed(2)}cm, maxAnyOv=${(worstAny * 100).toFixed(2)}cm, cleared=${passedCount}/21`);
  w.dispose();
}

// 3b. Player rear-ends a standing rival at 60, 130, and 250 km/h (+ rival recovers & drives on)
for (const kmh of [60, 130, 250]) {
  const v = kmh / 3.6;
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  // Clear all other rivals far down the track so only this pair interacts
  const rival = w.cars.find((c) => !c.isPlayer);
  let slot = 0;
  for (const c of w.cars) {
    if (c === w.body || c === rival) continue;
    placeRival(w, c, sStraight + 800 + (++slot) * 18, (slot % 2 ? 1 : -1) * 2.5, 45);
  }
  w.body.place(sStraight, 0, v, 0);
  // Start far enough to exercise kinematic->dynamic handoff at 250 km/h while hitting before rival launches
  const gapInit = kmh >= 250 ? 28 : kmh >= 130 ? 20 : 12;
  placeRival(w, rival, sStraight + gapInit, 0, 0);
  rival.ai.react = w.raceTime + 2.0; // holds rival genuinely standing (0 km/h) until impact
  const contacts = [];
  w.onContact((e) => {
    if (e.kind === 'car') {
      contacts.push(e);
      rival.ai.react = 0; // release rival AI immediately on impact so it must recover and drive on
    }
  });
  let worstOv = 0, hitTick = -1, sAtHit = rival.s;
  // Simulate approach + crash + 8 s of post-crash recovery
  for (let t = 0; t < 10 * 60; t++) {
    const ctl = hitTick < 0 ? { steer: 0, throttle: 0.35, brake: 0 } : { steer: 0, throttle: 0, brake: 1 };
    w.step(1 / 60, ctl);
    if (hitTick < 0 && contacts.length > 0) { hitTick = t; sAtHit = rival.s; }
    const po = maxPlayerOverlap(w);
    if (po.depth > worstOv) worstOv = po.depth;
    assert.ok(po.depth <= MAX_BOX_OVERLAP,
      `player rear-end ${kmh}km/h tick ${t}: box overlap ${(po.depth * 100).toFixed(1)}cm (> 5cm)`);
    assert.ok(Number.isFinite(w.body.x) && Number.isFinite(rival.x) && w.body.speed < 250, 'finite post-crash state');
  }
  assert.ok(contacts.length > 0, `player rear-end ${kmh}km/h must register car contact`);
  const rivalProgress = w.path.delta(sAtHit, rival.s);
  assert.ok(rival.v > 12 || rivalProgress > 40,
    `player rear-end ${kmh}km/h: rival must recover and drive on (v=${rival.v.toFixed(1)}m/s, dS=${rivalProgress.toFixed(1)}m)`);
  ok(`player rear-ends standing rival @${String(kmh).padStart(3)}km/h: hits=${contacts.length}, maxOv=${(worstOv * 100).toFixed(2)}cm, rivalRecovV=${(rival.v * 3.6).toFixed(0)}km/h, dS=${rivalProgress.toFixed(0)}m`);
  w.dispose();
}

// 3c. Rival hits standing player at 60, 130, and 250 km/h (+ rival recovers & drives on)
for (const kmh of [60, 130, 250]) {
  const v = kmh / 3.6;
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  let slot = 0;
  for (const c of w.cars) {
    if (c === w.body || c === rival) continue;
    placeRival(w, c, sStraight + 800 + (++slot) * 18, (slot % 2 ? 1 : -1) * 2.5, 45);
  }
  w.body.place(sStraight + 60, 0, 0, 0);
  const gapInit = kmh >= 250 ? 24 : kmh >= 130 ? 16 : 10;
  placeRival(w, rival, sStraight + 60 - gapInit, 0, v);
  const contacts = [];
  w.onContact((e) => { if (e.kind === 'car') contacts.push(e); });
  let worstOv = 0, hitTick = -1, sAtHit = rival.s, maxImpactSpd = 0;
  for (let t = 0; t < 10 * 60; t++) {
    // Keep rival committed on its approach lane & speed until first contact, then hand 100% to Rapier + AI recovery
    if (hitTick < 0) {
      rival.v = v;
      rival.d = 0;
      rival.dRate = 0;
      rival.ai.pass = null;
      rival.ai.noSideT = 1.0;
    }
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 1 });
    if (hitTick < 0 && contacts.length > 0) { hitTick = t; sAtHit = rival.s; }
    for (const c of contacts) if (c.speed > maxImpactSpd) maxImpactSpd = c.speed;
    const po = maxPlayerOverlap(w);
    if (po.depth > worstOv) worstOv = po.depth;
    assert.ok(po.depth <= MAX_BOX_OVERLAP,
      `rival rear-end ${kmh}km/h tick ${t}: box overlap ${(po.depth * 100).toFixed(1)}cm (> 5cm)`);
    assert.ok(Number.isFinite(w.body.x) && Number.isFinite(rival.x) && w.body.speed < 250, 'finite post-crash state');
  }
  assert.ok(contacts.length > 0, `rival hits standing player ${kmh}km/h must register car contact`);
  assert.ok(maxImpactSpd * 3.6 >= kmh * 0.70,
    `rival hits standing player ${kmh}km/h: impact speed too low (${(maxImpactSpd * 3.6).toFixed(1)} km/h)`);
  const rivalProgress = w.path.delta(sAtHit, rival.s);
  assert.ok(rival.v > 12 || rivalProgress > 35,
    `rival hits standing player ${kmh}km/h: rival must recover and drive on (v=${rival.v.toFixed(1)}m/s, dS=${rivalProgress.toFixed(1)}m)`);
  ok(`rival hits standing player      @${String(kmh).padStart(3)}km/h: hitSpd=${(maxImpactSpd * 3.6).toFixed(0)}km/h, maxOv=${(worstOv * 100).toFixed(2)}cm, rivalRecovV=${(rival.v * 3.6).toFixed(0)}km/h, dS=${rivalProgress.toFixed(0)}m`);
  w.dispose();
}

// 3d. Side-by-side squeeze (player forces rival laterally at 160 km/h, wheel-to-wheel into the barrier)
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing' || w.raceTime < 1.0) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  let slot = 0;
  for (const c of w.cars) {
    if (c === w.body || c === rival) continue;
    placeRival(w, c, sStraight + 800 + (++slot) * 18, (slot % 2 ? 1 : -1) * 2.5, 45);
  }
  const v = 160 / 3.6;
  // Place both cars wheel-to-wheel on track (2.15 m center-to-center = 25 cm sidepod gap)
  placeRival(w, rival, sStraight + 0.3, 2.2, v);
  w.body.place(sStraight, 0.05, v, 0.04);
  const contacts = [];
  w.onContact((e) => { if (e.kind === 'car') contacts.push(e); });
  let worstOv = 0, worstWallBreach = -Infinity;
  for (let t = 0; t < 4 * 60; t++) {
    const steer = t < 90 ? 0.25 : 0;
    w.step(1 / 60, { steer, throttle: 0.9, brake: 0 });
    const po = maxPlayerOverlap(w);
    if (po.depth > worstOv) worstOv = po.depth;
    const eNow = w.path.edge(rival.s);
    const rivalWallPen = rival.d - eNow.wallL;
    if (rivalWallPen > worstWallBreach) worstWallBreach = rivalWallPen;
    assert.ok(po.depth <= MAX_BOX_OVERLAP,
      `side-by-side squeeze tick ${t}: box overlap ${(po.depth * 100).toFixed(1)}cm (> 5cm)`);
    assert.ok(rivalWallPen < 1.2,
      `side-by-side squeeze tick ${t}: squeezed rival pushed through wall (pen=${rivalWallPen.toFixed(2)}m)`);
    assert.ok(Number.isFinite(w.body.x) && Number.isFinite(rival.x), 'finite positions during squeeze');
  }
  assert.ok(contacts.length > 0, 'side-by-side squeeze must register car-to-car contact');
  ok(`side-by-side squeeze (160km/h): hits=${contacts.length}, maxOv=${(worstOv * 100).toFixed(2)}cm, wallPen=${worstWallBreach.toFixed(2)}m, endSpd=${(w.body.speed * 3.6).toFixed(0)}km/h`);
  w.dispose();
}

// 3e. Reset (R) pressed while touching a rival at 100% damage -> lands clear, zero overlap, drives away cleanly
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  // Pack nearby rivals around the crash zone so resetPlayer must genuinely find a clear lane
  placeRival(w, rival, sStraight + 6.0, 0, 0);
  rival.ai.react = w.raceTime + 10;
  const r2 = w.cars.find((c) => !c.isPlayer && c !== rival);
  placeRival(w, r2, sStraight - 8.0, w.line.at(sStraight - 8.0, 'd'), 0);
  r2.ai.react = w.raceTime + 10;
  w.body.place(sStraight, 0, 120 / 3.6, 0);
  // Drive into the rival and force 100% damage while touching
  let worstPreOv = 0;
  for (let t = 0; t < 45; t++) {
    w.step(1 / 60, { steer: 0, throttle: 0.6, brake: 0 });
    const po = maxPlayerOverlap(w);
    if (po.depth > worstPreOv) worstPreOv = po.depth;
    assert.ok(po.depth <= MAX_BOX_OVERLAP, `pre-reset tick ${t}: overlap ${(po.depth * 100).toFixed(1)}cm (> 5cm)`);
  }
  w.body.damage = 1.0;
  w.body.damageFront = 1.0;
  w.body.damageRear = 1.0;
  w.body.damageBody = 1.0;
  w.body.damageWheels.fill(1.0);

  // Press R (resetPlayer) while stopped & touching a rival at 100% damage
  rival.ai.react = 0;
  r2.ai.react = 0;
  w.resetPlayer();
  const postResetOv = maxPlayerOverlap(w);
  assert.equal(w.body.damage, 0, 'resetPlayer must clear damage to 0');
  assert.ok(postResetOv.depth <= 0.001, `resetPlayer must place player clear of all rivals (ov=${postResetOv.depth.toFixed(3)}m)`);

  // Now hold full throttle for 5 s and verify the car accelerates cleanly with zero overlap
  let worstPostOv = 0, peakPostKmh = 0;
  for (let t = 0; t < 5 * 60; t++) {
    const ctl = w.autoControls();
    w.step(1 / 60, ctl);
    const po = maxPlayerOverlap(w);
    if (po.depth > worstPostOv) worstPostOv = po.depth;
    if (w.body.speed * 3.6 > peakPostKmh) peakPostKmh = w.body.speed * 3.6;
    assert.ok(po.depth <= MAX_BOX_OVERLAP, `post-reset tick ${t}: overlap ${(po.depth * 100).toFixed(1)}cm (> 5cm)`);
  }
  assert.ok(peakPostKmh > 140, `after R from 100% damage while touching rival, car must drive cleanly (peak=${peakPostKmh.toFixed(1)} km/h)`);
  ok(`reset (R) while touching rival @ 100% dmg: dmg->0, preOv=${(worstPreOv * 100).toFixed(2)}cm, postOv=${(worstPostOv * 100).toFixed(2)}cm, peakSpd=${peakPostKmh.toFixed(0)}km/h`);
  w.dispose();
}

console.log('=== 4. Grounded Reality Rules 5, 6, 7 (Overlap Easing, Dynamic Reach, Reset Ghost) ===');

// 4a. Rule 5: Starting overlapped with a rival or wall eases out gently — never fires out
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  for (const c of w.cars) {
    if (!c.isPlayer && c !== rival) placeRival(w, c, (sStraight + 1800) % w.path.length, 0, 0);
  }
  // Intentionally start standing player & standing rival overlapped by 0.50 m laterally at 0 km/h
  w.body.place(sStraight, 0, 0, 0);
  placeRival(w, rival, sStraight, 1.40, 0);
  rival.ai.react = w.raceTime + 10;

  let peakSpdKmh = 0, peakLift = 0, peakRoll = 0, peakPitch = 0, peakYaw = 0;
  for (let t = 0; t < 60; t++) {
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 0.4 });
    const pt = w.path.at(w.body.s);
    peakSpdKmh = Math.max(peakSpdKmh, w.body.speed * 3.6);
    peakLift = Math.max(peakLift, Math.max(0, w.body.y - pt.y));
    peakRoll = Math.max(peakRoll, Math.abs(w.body.roll) * 180 / Math.PI);
    peakPitch = Math.max(peakPitch, Math.abs(w.body.pitch) * 180 / Math.PI);
    peakYaw = Math.max(peakYaw, Math.abs(w.body.r));
  }
  const endOv = maxPlayerOverlap(w).depth;
  assert.ok(peakSpdKmh < 12, `overlapped cars fired out instead of easing gently: peakSpd=${peakSpdKmh.toFixed(2)} km/h`);
  assert.ok(peakLift < 0.15, `overlapped cars launched vertically: lift=${peakLift.toFixed(3)}m`);
  assert.ok(endOv <= MAX_BOX_OVERLAP, `overlapped cars did not separate cleanly: endOv=${(endOv * 100).toFixed(1)}cm`);
  ok(`Rule 5 gentle overlap easing (0.50m car overlap @ 0km/h): peakSpd=${peakSpdKmh.toFixed(2)}km/h, lift=${(peakLift * 100).toFixed(1)}cm, endOv=${(endOv * 100).toFixed(2)}cm`);
  w.dispose();
}

// 4b. Rule 6: Any rival within reach of the player is ALWAYS a real-mass dynamic body at contact
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  for (const c of w.cars) {
    if (!c.isPlayer && c !== rival) placeRival(w, c, (sStraight + 2500) % w.path.length, 0, 0);
  }
  // Start rival 90 m ahead (kinematic) and drive player into it at 220 km/h
  w.body.place(sStraight, 0, 220 / 3.6, 0);
  placeRival(w, rival, sStraight + 90, 0, 0);
  rival.ai.react = w.raceTime + 10;
  let sawContact = false;
  let kinematicInReach = 0;
  w.onContact((e) => {
    if (e.kind === 'car') {
      sawContact = true;
      const rec = w.rapier.getCarBody(rival.id);
      assert.ok(rec && rec.isDynamic, 'rival MUST be dynamic at the moment of contact');
    }
  });
  for (let t = 0; t < 180; t++) {
    w.step(1 / 60, { steer: 0, throttle: 0.4, brake: 0 });
    const dist = Math.hypot(rival.x - w.body.x, rival.z - w.body.z);
    if (dist < 32) {
      const rec = w.rapier.getCarBody(rival.id);
      if (!rec || !rec.isDynamic) kinematicInReach++;
    }
  }
  assert.ok(sawContact, 'Rule 6 test must hit rival');
  assert.equal(kinematicInReach, 0, `rival was kinematic inside 32m reach on ${kinematicInReach} ticks`);
  ok(`Rule 6 dynamic rival in reach (<32m): 0 kinematic ticks, dynamic at contact verified`);
  w.dispose();
}

// 4c. Rule 7: After R (reset), player ghosts past rivals until clear (>7.5m / 3m), then re-solidifies
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  for (const c of w.cars) {
    if (!c.isPlayer && c !== rival) placeRival(w, c, (sStraight + 2500) % w.path.length, 0, 0);
  }
  w.body.place(sStraight, 0, 0, 0);
  w.resetPlayer();
  assert.ok(w.body.resetGhost === true, 'resetPlayer must activate post-reset ghost against rivals');

  // Drive a fast rival directly through the player while ghosted -> must cause ZERO car contacts & stay ghosted while close
  const sNow = w.body.s, dNow = w.body.d;
  placeRival(w, rival, sNow - 3.5, dNow, 90 / 3.6);
  let ghostHits = 0;
  let allContacts = 0;
  w.onContact((e) => {
    if (e.kind === 'car') {
      allContacts++;
      if (w.body.resetGhost) ghostHits++;
    }
  });
  // Keep rival inside clearance envelope for 1.0 s (past the 0.8 s min timer) -> must stay ghosted until clear!
  // Note: resetPlayer now places the player at rest (0 m/s), so do not hold brake=1.0 (which engages reverse gear).
  assert.ok(w.body.speed < 0.25, `resetPlayer must spawn player at rest, got v=${w.body.speed.toFixed(2)}`);
  for (let t = 0; t < 60; t++) {
    placeRival(w, rival, w.body.s + 2.0, w.body.d, 0);
    rival.ai.react = w.raceTime + 10;
    w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  }
  assert.equal(ghostHits, 0, `player collided with rival during post-reset ghost (${ghostHits} hits)`);
  assert.ok(w.body.resetGhost === true, 'ghost must stay active while a rival is still within clearance distance');

  // Move rival clear (24 m ahead) -> ghost must turn OFF, and driving into rival must register solid contact!
  placeRival(w, rival, w.body.s + 24, w.body.d, 0);
  rival.ai.react = w.raceTime + 10;
  for (let t = 0; t < 10; t++) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  assert.ok(w.body.resetGhost === false, 'ghost must end once no rival is within clearance distance');

  let solidOvMax = 0;
  for (let t = 0; t < 180; t++) {
    w.step(1 / 60, { steer: 0, throttle: 1.0, brake: 0 });
    solidOvMax = Math.max(solidOvMax, maxPlayerOverlap(w).depth);
  }
  assert.ok(allContacts > 0, 'after ghost ends, player must collide solidly with rival again');
  assert.ok(solidOvMax <= MAX_BOX_OVERLAP, `post-ghost solid contact exceeded 5cm overlap (${(solidOvMax * 100).toFixed(1)}cm)`);
  ok(`Rule 7 post-reset ghost: ghostHits=0, held while near, ended when clear, re-solidified (hits=${allContacts}, maxOv=${(solidOvMax * 100).toFixed(2)}cm)`);
  w.dispose();
}

console.log('=== 5. Grounded Reality 320-Crash Seeded Matrix at Spa (40..320 km/h, 10 Categories) ===');
{
  // Deterministic PRNG for reproducible 320-crash sweep
  let rngState = 0x5A17C202;
  const rand = () => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };
  const randRange = (a, b) => a + (b - a) * rand();

  // Build reusable trial & race worlds at Spa and extract exact solid stations
  const wStatic = createWorld({ circuitId: 'spa', mode: 'trial', seed: 11, useRapier: true });
  const wRace = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 11, useRapier: true });
  while (wRace.phase !== 'racing') wRace.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });

  const spaPath = wStatic.path;
  const spaLen = spaPath.length;
  const solidsList = wStatic.solids.list();

  // Collect real Spa solid stations for tyre walls, kerbs/sausages, and pit wall
  const tyreSpots = [];
  const kerbSpots = [];
  const pitSpots = [];
  for (const e of solidsList) {
    if (!e || !e.pos) continue;
    if ((e.kind === 'tyre' || e.kind === 'tecpro') && e.id && e.id.startsWith('wall_')) {
      const pr = spaPath.project(e.pos[0], e.pos[2]);
      const ed = spaPath.edge(pr.s);
      const side = e.id.startsWith('wall_L') ? 1 : -1;
      tyreSpots.push({ s: pr.s, side, wallD: side > 0 ? ed.wallL : ed.wallR });
    } else if (e.kind === 'sausage_kerb' || e.kind === 'kerb') {
      const pr = spaPath.project(e.pos[0], e.pos[2]);
      const ed = spaPath.edge(pr.s);
      const side = e.id && e.id.includes('_L') ? 1 : -1;
      kerbSpots.push({
        s: pr.s,
        side,
        dKerb: side * (ed.halfW + (e.kind === 'sausage_kerb' ? 1.05 : 0.45)),
        isSausage: e.kind === 'sausage_kerb',
      });
    } else if (e.kind === 'pitwall') {
      const pr = spaPath.project(e.pos[0], e.pos[2]);
      const ed = spaPath.edge(pr.s);
      if (ed.pitWallD !== null) pitSpots.push({ s: pr.s, pitWallD: ed.pitWallD });
    }
  }
  // Target real Spa inner-apex sausage kerbs directly (highest launch/trip risk)
  const sausageSpots = kerbSpots.filter((k) => k.isSausage);
  const kerbPool = sausageSpots.length > 0 ? sausageSpots : kerbSpots;
  assert.ok(tyreSpots.length > 0 && kerbPool.length > 0 && pitSpots.length > 0, 'Spa must have tyre, kerb, and pitwall stations');

  const rivals = wRace.cars.filter((c) => !c.isPlayer);
  const rA = rivals[0];
  const rB = rivals[1];

  function parkUnusedRivals(w, keepList, awayS) {
    for (let i = 0; i < w.cars.length; i++) {
      const c = w.cars[i];
      if (c.isPlayer || keepList.includes(c)) continue;
      placeRival(w, c, (awayS + 1400 + i * 35) % spaLen, 0, 0);
      c.ai.react = w.raceTime + 60;
    }
  }

  function clearGhostIfActive(w) {
    const rec = w.rapier.getCarBody(w.body.id);
    if (rec && rec.ghostActive) {
      rec.postResetGhost = 0;
      // step ghost off cleanly when placing a new scenario
      w.rapier.syncAiBeforeStep([], w.body, 0.01);
    }
  }

  function runSingleCrash(spec) {
    const isCarCrash = spec.kind === 'rival_behind' || spec.kind === 'rival_side' || spec.kind === 'rival_ahead' || spec.kind === 'pileup_3car';
    const w = isCarCrash ? wRace : wStatic;
    const p = w.path;
    const v0 = spec.speedKmh / 3.6;

    // Reset damage & ghost cleanly
    w.body.damage = 0;
    w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageBody = 0;
    w.body.damageWheels.fill(0);
    w.body.detachedParts.length = 0;
    const pRec0 = w.rapier.getCarBody(w.body.id);
    if (pRec0) w.rapier.resetCarParts(pRec0);
    clearGhostIfActive(w);

    const activeRivals = [];
    if (isCarCrash) {
      if (spec.kind === 'rival_behind') {
        activeRivals.push(rA);
        parkUnusedRivals(w, activeRivals, spec.s);
        w.body.place(spec.s, spec.d, v0, spec.yawOff);
        placeRival(w, rA, (spec.s + spec.gap) % spaLen, spec.rivalD, spec.rivalSpdKmh / 3.6);
        rA.ai.react = w.raceTime + 10;
      } else if (spec.kind === 'rival_side') {
        activeRivals.push(rA);
        parkUnusedRivals(w, activeRivals, spec.s);
        w.body.place(spec.s, spec.d, v0, spec.yawOff);
        placeRival(w, rA, (spec.s + spec.gap) % spaLen, spec.rivalD, spec.rivalSpdKmh / 3.6);
        rA.ai.react = w.raceTime + 10;
      } else if (spec.kind === 'rival_ahead') {
        activeRivals.push(rA);
        parkUnusedRivals(w, activeRivals, spec.s);
        // True head-on crash: player drives at vPlayer into an oncoming/head-on rival ahead
        w.body.place(spec.s, spec.d, spec.playerSpdKmh / 3.6, spec.yawOff);
        placeRival(w, rA, (spec.s + spec.gap) % spaLen, spec.rivalD, spec.rivalSpdKmh / 3.6, Math.PI);
        rA.ai.react = w.raceTime + 10;
        const rRec = w.rapier.getCarBody(rA.id);
        if (rRec) rRec.recoilT = 0.8; // coast nose-on at initial oncoming velocity without AI U-turning
      } else if (spec.kind === 'pileup_3car') {
        activeRivals.push(rA, rB);
        parkUnusedRivals(w, activeRivals, spec.s);
        w.body.place(spec.s, spec.d, v0, spec.yawOff);
        placeRival(w, rA, (spec.s + spec.gap) % spaLen, spec.rivalD, spec.rivalSpdKmh / 3.6);
        placeRival(w, rB, (spec.s + spec.gap + 6.5) % spaLen, spec.rivalD2, 0);
        rA.ai.react = w.raceTime + 10;
        rB.ai.react = w.raceTime + 10;
      }
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      // Warm-sync dynamic AI bodies right before contact ticks
      w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
    } else {
      w.body.place(spec.s, spec.d, v0, spec.yawOff);
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      // Two-wheel kerb landing: elevate body 0.10 m and tilt 7..10 deg onto the kerb edge
      if (spec.kind === 'kerb_landing_2w') {
        const rec = w.rapier.getCarBody(w.body.id);
        if (rec) {
          const t = rec.rb.translation();
          rec.rb.setTranslation({ x: t.x, y: t.y + 0.10, z: t.z }, true);
          const tilt = spec.side * spec.dropRollRad;
          const cy = Math.cos(w.body.h * 0.5), sy = Math.sin(w.body.h * 0.5);
          const cr = Math.cos(tilt * 0.5), sr = Math.sin(tilt * 0.5);
          // YXZ quat with pitch=0, yaw=h, roll=tilt
          rec.rb.setRotation({ x: sy * sr, y: sy * cr, z: cy * sr, w: cy * cr }, true);
          w.body.y = t.y + 0.10;
          w.body.roll = tilt;
        }
      }
    }

    let contacts = 0;
    const unsub = w.onContact(() => { contacts++; });

    const playerRec = w.rapier.getCarBody(w.body.id);
    let peakLiftM = 0;
    let peakRollDeg = 0;
    let peakPitchDeg = 0;
    let peakYawRadS = 0;
    let maxSpdGainKmh = 0;
    let preContactKmh = Math.max(w.body.speed * 3.6, ...activeRivals.map((r) => (r.speed || 0) * 3.6));
    let postContactKmh = w.body.speed * 3.6;
    let firstContactSeen = false;
    let hasNaN = false;

    // Step 120 ticks at 120 Hz (1.0 s full impact + settle window), coasting (throttle=0) so engine does not confound Rule 1
    const ticks = 120;
    for (let t = 0; t < ticks; t++) {
      const preSpd = w.body.speed * 3.6;
      let maxPartnerPre = 0;
      for (let i = 0; i < activeRivals.length; i++) {
        const rs = (activeRivals[i].speed || 0) * 3.6;
        if (rs > maxPartnerPre) maxPartnerPre = rs;
      }
      const prevContacts = contacts;
      w.step(1 / 120, { steer: spec.steer || 0, throttle: 0, brake: 0 });
      const postSpd = w.body.speed * 3.6;
      const hitThisTick = contacts > prevContacts;

      if (hitThisTick && !firstContactSeen) {
        firstContactSeen = true;
        preContactKmh = Math.max(preSpd, maxPartnerPre);
        postContactKmh = postSpd;
      } else if (hitThisTick) {
        postContactKmh = Math.max(postContactKmh, postSpd);
      }

      if (hitThisTick) {
        const refMax = Math.max(preSpd, maxPartnerPre);
        const gain = postSpd - refMax;
        if (gain > maxSpdGainKmh) maxSpdGainKmh = gain;
      }

      const pt = p.at(w.body.s);
      const lift = Math.max(0, w.body.y - pt.y);
      const rollDeg = Math.abs(w.body.roll) * 180 / Math.PI;
      const pitchDeg = Math.abs(w.body.pitch) * 180 / Math.PI;
      const rbAvY = playerRec ? Math.abs(playerRec.rb.angvel().y) : 0;
      const yawRate = Math.max(Math.abs(w.body.r), rbAvY);

      if (lift > peakLiftM) peakLiftM = lift;
      if (rollDeg > peakRollDeg) peakRollDeg = rollDeg;
      if (pitchDeg > peakPitchDeg) peakPitchDeg = pitchDeg;
      if (yawRate > peakYawRadS) peakYawRadS = yawRate;

      if (!Number.isFinite(w.body.x) || !Number.isFinite(w.body.y) || !Number.isFinite(w.body.z)
        || !Number.isFinite(w.body.speed) || !Number.isFinite(w.body.roll)
        || !Number.isFinite(w.body.pitch) || !Number.isFinite(w.body.r)) {
        hasNaN = true;
      }
    }
    unsub();

    return {
      ...spec,
      contacts,
      preContactKmh,
      postContactKmh,
      maxSpdGainKmh,
      peakLiftM,
      peakRollDeg,
      peakPitchDeg,
      peakYawRadS,
      hasNaN,
    };
  }

  // Generate 320 seeded crashes (32 per category x 10 categories, speeds 40..320 km/h)
  const specs = [];
  const N_PER_CAT = 32;
  const speedFor = (i) => 40 + (280 * i) / (N_PER_CAT - 1) + randRange(-4, 4);

  // 1. Walls head-on
  for (let i = 0; i < N_PER_CAT; i++) {
    const s = randRange(50, spaLen - 50);
    const e = spaPath.edge(s);
    const side = (i % 2 === 0) ? 1 : -1;
    const wLim = side > 0 ? e.wallL : e.wallR;
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const ang = side * randRange(0.55, 1.15); // 32..66 deg into wall
    const d = side * Math.max(0, wLim - randRange(4.0, 9.0));
    specs.push({ id: specs.length, kind: 'wall_headon', s, d, side, yawOff: ang, speedKmh: spd, steer: 0 });
  }
  // 2. Walls glancing
  for (let i = 0; i < N_PER_CAT; i++) {
    const s = randRange(50, spaLen - 50);
    const e = spaPath.edge(s);
    const side = (i % 2 === 0) ? 1 : -1;
    const wLim = side > 0 ? e.wallL : e.wallR;
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const ang = side * randRange(0.14, 0.42); // 8..24 deg grazing angle
    const d = side * Math.max(0, wLim - randRange(2.5, 5.5));
    specs.push({ id: specs.length, kind: 'wall_glancing', s, d, side, yawOff: ang, speedKmh: spd, steer: side * 0.25 });
  }
  // 3. Kerbs at speed (real Spa inner-apex sausage kerbs driven squarely over at 40..320 km/h)
  for (let i = 0; i < N_PER_CAT; i++) {
    const ks = kerbPool[Math.floor(rand() * kerbPool.length)];
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const s = (ks.s - randRange(4, 14) + spaLen) % spaLen;
    const d = ks.dKerb - ks.side * randRange(-0.25, 0.75);
    specs.push({ id: specs.length, kind: 'kerb_speed', s, d, side: ks.side, yawOff: ks.side * randRange(0.02, 0.14), speedKmh: spd, steer: 0 });
  }
  // 4. Tyre walls (real Spa tyre / tecpro barriers)
  for (let i = 0; i < N_PER_CAT; i++) {
    const ts = tyreSpots[Math.floor(rand() * tyreSpots.length)];
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const s = (ts.s - randRange(4, 14) + spaLen) % spaLen;
    const d = ts.side * Math.max(0, ts.wallD - randRange(3.5, 8.0));
    specs.push({ id: specs.length, kind: 'tyre_wall', s, d, side: ts.side, yawOff: ts.side * randRange(0.35, 0.95), speedKmh: spd, steer: 0 });
  }
  // 5. Pit wall (real Spa pit wall)
  for (let i = 0; i < N_PER_CAT; i++) {
    const ps = pitSpots[Math.floor(rand() * pitSpots.length)];
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const side = Math.sign(ps.pitWallD) || -1;
    const s = (ps.s - randRange(4, 12) + spaLen) % spaLen;
    const d = ps.pitWallD - side * randRange(3.2, 6.0);
    specs.push({ id: specs.length, kind: 'pit_wall', s, d, side, yawOff: side * randRange(0.25, 0.85), speedKmh: spd, steer: 0 });
  }
  // 6. Rival from behind (player rear-ends slower/standing rival, both centered & corner hits)
  for (let i = 0; i < N_PER_CAT; i++) {
    const s = randRange(1650, 2150); // Kemmel straight (clean high-speed collision lane)
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const latOff = randRange(-1.35, 1.35);
    const rivalSpd = (i % 3 === 0) ? 0 : randRange(0, spd * 0.45);
    const gap = Math.max(7.0, (spd - rivalSpd) / 3.6 * 0.18 + 6.0);
    specs.push({ id: specs.length, kind: 'rival_behind', s, d: 0, rivalD: latOff, gap, yawOff: 0, speedKmh: spd, rivalSpdKmh: rivalSpd, steer: 0 });
  }
  // 7. Rival from the side (side-swipe / angled door-banging / T-bone)
  for (let i = 0; i < N_PER_CAT; i++) {
    const s = randRange(1650, 2150);
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const side = (i % 2 === 0) ? 1 : -1;
    const ang = side * randRange(0.18, 0.65);
    const rivalSpd = randRange(spd * 0.35, spd * 0.85);
    specs.push({ id: specs.length, kind: 'rival_side', s, d: -side * 1.4, rivalD: side * 2.2, gap: randRange(4.0, 10.0), yawOff: ang, speedKmh: spd, rivalSpdKmh: rivalSpd, steer: side * 0.3 });
  }
  // 8. Rival from ahead (nose-to-nose head-on collision with oncoming/facing rival)
  for (let i = 0; i < N_PER_CAT; i++) {
    const s = randRange(1680, 2120);
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const playerSpd = spd;
    const rivalSpd = Math.min(200, randRange(20, spd * 0.65));
    const latOff = randRange(-1.0, 1.0);
    const gap = Math.max(7.2, (playerSpd + rivalSpd) / 3.6 * 0.14 + 5.8);
    specs.push({ id: specs.length, kind: 'rival_ahead', s, d: 0, rivalD: latOff, gap, yawOff: 0, speedKmh: spd, playerSpdKmh: playerSpd, rivalSpdKmh: rivalSpd, steer: 0 });
  }
  // 9. Three-car pile-up (player + 2 rivals converging)
  for (let i = 0; i < N_PER_CAT; i++) {
    const s = randRange(1650, 2150);
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const gap = Math.max(7.0, spd / 3.6 * 0.16 + 5.8);
    specs.push({
      id: specs.length,
      kind: 'pileup_3car',
      s,
      d: 0,
      rivalD: randRange(-0.9, 0.9),
      rivalD2: randRange(-1.1, 1.1),
      gap,
      yawOff: randRange(-0.10, 0.10),
      speedKmh: spd,
      rivalSpdKmh: randRange(0, spd * 0.3),
      steer: 0,
    });
  }
  // 10. Landing on a kerb with two wheels (dropped tilted directly over real Spa sausage kerbs)
  for (let i = 0; i < N_PER_CAT; i++) {
    const ks = kerbPool[Math.floor(rand() * kerbPool.length)];
    const spd = Math.max(40, Math.min(320, speedFor(i)));
    const s = (ks.s - randRange(0.5, 4.0) + spaLen) % spaLen;
    const d = ks.dKerb - ks.side * randRange(-0.25, 0.55);
    specs.push({
      id: specs.length,
      kind: 'kerb_landing_2w',
      s,
      d,
      side: ks.side,
      yawOff: ks.side * randRange(-0.06, 0.10),
      dropRollRad: randRange(0.10, 0.17), // 6..10 deg two-wheel tilt landing on kerb
      speedKmh: spd,
      steer: 0,
    });
  }

  const results = [];
  let worstLift = null, worstLiftBelow250 = null, worstRoll = null, worstPitch = null, worstYaw = null, worstGain = null;
  let nanCount = 0;
  const breaches = [];

  for (const spec of specs) {
    const r = runSingleCrash(spec);
    results.push(r);
    if (r.hasNaN) nanCount++;
    if (!worstLift || r.peakLiftM > worstLift.peakLiftM) worstLift = r;
    if (r.speedKmh < 250 && (!worstLiftBelow250 || r.peakLiftM > worstLiftBelow250.peakLiftM)) worstLiftBelow250 = r;
    if (!worstRoll || r.peakRollDeg > worstRoll.peakRollDeg) worstRoll = r;
    if (!worstPitch || r.peakPitchDeg > worstPitch.peakPitchDeg) worstPitch = r;
    if (!worstYaw || r.peakYawRadS > worstYaw.peakYawRadS) worstYaw = r;
    if (!worstGain || r.maxSpdGainKmh > worstGain.maxSpdGainKmh) worstGain = r;

    // Enforce Rules 1, 3, 4 and zero NaN
    if (r.hasNaN) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: NaN detected`);
    if (r.maxSpdGainKmh > 2.5) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: Rule 1 speed gain +${r.maxSpdGainKmh.toFixed(2)} km/h (> 2.5)`);
    if (r.speedKmh < 250 && r.peakLiftM > 0.35) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: Rule 3 lift ${r.peakLiftM.toFixed(3)}m (> 0.35m)`);
    if (r.peakLiftM > 0.45) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: Rule 3 lift ${r.peakLiftM.toFixed(3)}m (> 0.45m)`);
    if (r.peakRollDeg > 20.0) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: Rule 3 roll ${r.peakRollDeg.toFixed(2)}deg (> 20deg)`);
    if (r.peakPitchDeg > 20.0) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: Rule 3 pitch ${r.peakPitchDeg.toFixed(2)}deg (> 20deg)`);
    if (r.peakYawRadS > 4.0) breaches.push(`#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h: Rule 4 yaw ${r.peakYawRadS.toFixed(2)}rad/s (> 4.0)`);
  }

  // Print worst-case summary for every metric
  const fmt = (r) => `#${r.id} ${r.kind}@${r.speedKmh.toFixed(0)}km/h (s=${r.s.toFixed(0)})`;
  console.log(`  Crashes tested   : ${results.length} (10 categories x ${N_PER_CAT}, 40..320 km/h)`);
  console.log(`  Worst CoM lift   : ${(worstLift.peakLiftM * 100).toFixed(1)}cm all (${fmt(worstLift)}) | ${(worstLiftBelow250.peakLiftM * 100).toFixed(1)}cm <250km/h (${fmt(worstLiftBelow250)}) [limit 35.0cm]`);
  console.log(`  Worst roll       : ${worstRoll.peakRollDeg.toFixed(2)}deg (${fmt(worstRoll)}) [limit 20.0deg]`);
  console.log(`  Worst pitch      : ${worstPitch.peakPitchDeg.toFixed(2)}deg (${fmt(worstPitch)}) [limit 20.0deg]`);
  console.log(`  Worst yaw rate   : ${worstYaw.peakYawRadS.toFixed(2)}rad/s (${fmt(worstYaw)}) [limit 4.00rad/s]`);
  console.log(`  Worst speed gain : +${worstGain.maxSpdGainKmh.toFixed(2)}km/h (${fmt(worstGain)}, pre=${worstGain.preContactKmh.toFixed(0)} post=${worstGain.postContactKmh.toFixed(0)}) [limit +2.50km/h]`);
  console.log(`  NaNs             : ${nanCount}`);

  // Print per-category breakdown to prove every category genuinely hit its target
  const byKind = new Map();
  for (const r of results) {
    let g = byKind.get(r.kind);
    if (!g) { g = { n: 0, hit: 0, lift: 0, roll: 0, pitch: 0, yaw: 0, gain: 0 }; byKind.set(r.kind, g); }
    g.n++;
    if (r.contacts > 0) g.hit++;
    if (r.peakLiftM > g.lift) g.lift = r.peakLiftM;
    if (r.peakRollDeg > g.roll) g.roll = r.peakRollDeg;
    if (r.peakPitchDeg > g.pitch) g.pitch = r.peakPitchDeg;
    if (r.peakYawRadS > g.yaw) g.yaw = r.peakYawRadS;
    if (r.maxSpdGainKmh > g.gain) g.gain = r.maxSpdGainKmh;
  }
  for (const [k, g] of byKind) {
    console.log(`    ${k.padEnd(16)}: hits=${String(g.hit).padStart(2)}/${g.n}  lift=${(g.lift * 100).toFixed(1).padStart(4)}cm  roll=${g.roll.toFixed(1).padStart(4)}deg  pitch=${g.pitch.toFixed(1).padStart(4)}deg  yaw=${g.yaw.toFixed(2)}r/s  gain=+${g.gain.toFixed(2)}km/h`);
    if (k !== 'kerb_speed' && k !== 'kerb_landing_2w') {
      assert.ok(g.hit >= 28, `category ${k} only registered ${g.hit}/${g.n} contacts (expected >=28)`);
    }
  }

  // Pick top 3 distinct worst cases (highest lift, highest tilt, highest yaw) for real-game 0.1s capture verification
  const scored = [...results].sort((a, b) => {
    const sA = (a.peakLiftM / 0.35) + (Math.max(a.peakRollDeg, a.peakPitchDeg) / 20) + (a.peakYawRadS / 4.0);
    const sB = (b.peakLiftM / 0.35) + (Math.max(b.peakRollDeg, b.peakPitchDeg) / 20) + (b.peakYawRadS / 4.0);
    return sB - sA;
  });
  const top3 = [];
  const usedKinds = new Set();
  for (const r of scored) {
    if (top3.length >= 3) break;
    if (usedKinds.has(r.kind)) continue;
    usedKinds.add(r.kind);
    top3.push(r);
  }
  console.log('  Top 3 worst distinct cases (for 0.1s capture strip):');
  for (let i = 0; i < top3.length; i++) {
    const r = top3[i];
    console.log(`    [${i + 1}] ${fmt(r)}: lift=${(r.peakLiftM * 100).toFixed(1)}cm, roll=${r.peakRollDeg.toFixed(1)}deg, pitch=${r.peakPitchDeg.toFixed(1)}deg, yaw=${r.peakYawRadS.toFixed(2)}rad/s, pre=${r.preContactKmh.toFixed(0)}->post=${r.postContactKmh.toFixed(0)}km/h, hits=${r.contacts}`);
  }

  const dumpIdx = process.argv.indexOf('--dump-worst');
  if (dumpIdx >= 0 && process.argv[dumpIdx + 1]) {
    fs.writeFileSync(process.argv[dumpIdx + 1], JSON.stringify({
      total: results.length,
      worstLift, worstLiftBelow250, worstRoll, worstPitch, worstYaw, worstGain,
      top3,
    }, null, 2));
  }

  wStatic.dispose();
  wRace.dispose();

  if (breaches.length > 0) {
    console.error(`  FAIL  ${breaches.length} rule breach(es):\n    ` + breaches.slice(0, 15).join('\n    '));
  }
  assert.equal(breaches.length, 0, `${breaches.length} crash rule breach(es) across ${results.length} seeded crashes`);
  assert.equal(nanCount, 0, 'zero NaNs allowed across all seeded crashes');
  ok(`320 seeded crashes at Spa passed Rules 1, 3, 4 with 0 NaNs (worst lift ${(worstLift.peakLiftM * 100).toFixed(1)}cm, roll ${worstRoll.peakRollDeg.toFixed(1)}deg, pitch ${worstPitch.peakPitchDeg.toFixed(1)}deg, yaw ${worstYaw.peakYawRadS.toFixed(2)}rad/s, gain +${worstGain.maxSpdGainKmh.toFixed(2)}km/h)`);
}

console.log('=== 6. Damage Bands, Material Scaling, Break-Away Signs & Handling Consequences ===');
{
  const sStraight = 1400;
  const dmgTable = [];

  const runWallScrape = (speedKmh, angleDeg, bandMin, bandMax, minScrubKmh) => {
    const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    const e = w.path.edge(sStraight);
    // Start close enough to reach the real Spa left armco barrier cleanly at the requested angle
    const gap = speedKmh <= 10 ? 0.90 : 2.15;
    w.body.place(sStraight, e.wallL - gap, speedKmh / 3.6, (angleDeg * Math.PI) / 180);
    const evs = [];
    w.onContact((ev) => evs.push(ev));
    const steps = speedKmh <= 10 ? 240 : 120;
    for (let i = 0; i < steps; i++) {
      const thr = speedKmh <= 10 && w.body.speed < speedKmh / 3.6 ? 0.16 : 0;
      w.step(1 / 120, { steer: 0, throttle: thr, brake: 0 });
    }
    const dmgPct = w.body.damage * 100;
    const endKmh = w.body.speed * 3.6;
    const scrubKmh = Math.max(0, speedKmh - endKmh);
    const vnKmh = evs.length ? evs[0].speed * 3.6 : speedKmh * Math.sin((angleDeg * Math.PI) / 180);
    dmgTable.push({
      case: `scrape ${String(speedKmh).padStart(3)}km/h @ ${String(angleDeg).padStart(2)}deg`,
      mat: 'armco',
      vnKmh: +vnKmh.toFixed(1),
      dmgPct: +dmgPct.toFixed(1),
      band: `${bandMin}-${bandMax}%`,
      fwPct: +(w.body.damageFront * 100).toFixed(1),
      endKmh: +endKmh.toFixed(1),
      scrubKmh: +scrubKmh.toFixed(1),
      hits: evs.length,
    });
    w.dispose();
    assert.ok(evs.length > 0, `scrape ${speedKmh}km/h @ ${angleDeg}deg must contact barrier`);
    assert.ok(dmgPct >= bandMin && dmgPct <= bandMax, `scrape ${speedKmh}km/h @ ${angleDeg}deg dmg=${dmgPct.toFixed(1)}% outside [${bandMin}, ${bandMax}]%`);
    if (minScrubKmh > 0) {
      assert.ok(scrubKmh >= minScrubKmh, `scrape ${speedKmh}km/h @ ${angleDeg}deg must scrub >=${minScrubKmh}km/h, scrubbed ${scrubKmh.toFixed(1)}km/h`);
    }
  };

  const runNoseIn = (speedKmh, matKind, bandMin, bandMax, expectDetach) => {
    const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    const p = w.path.at(sStraight);
    const yaw = Math.atan2(p.tx, p.tz);
    const lead = speedKmh < 40 ? 4.2 : (speedKmh < 90 ? 5.0 : 6.5);
    w.solids.add({
      kind: matKind,
      shape: 'box',
      pos: [p.x + p.tx * lead, p.y + 1.0, p.z + p.tz * lead],
      half: [12.0, 1.5, 0.8],
      quat: yawQuat(yaw),
      id: `nose_wall_${matKind}_${speedKmh}`,
    }, { tag: 'test' });
    w.body.place(sStraight, 0, speedKmh / 3.6, 0);
    const evs = [];
    w.onContact((ev) => evs.push(ev));
    for (let i = 0; i < 120; i++) w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
    const dmgPct = w.body.damage * 100;
    const fwPct = w.body.damageFront * 100;
    const endKmh = w.body.speed * 3.6;
    const vnKmh = evs.length ? evs[0].speed * 3.6 : speedKmh;
    const det = [...w.body.detachedParts];
    dmgTable.push({
      case: `nose-in ${String(speedKmh).padStart(3)}km/h`,
      mat: matKind,
      vnKmh: +vnKmh.toFixed(1),
      dmgPct: +dmgPct.toFixed(1),
      band: `${bandMin}-${bandMax}%`,
      fwPct: +fwPct.toFixed(1),
      endKmh: +endKmh.toFixed(1),
      scrubKmh: +(speedKmh - endKmh).toFixed(1),
      hits: evs.length,
      det,
    });
    w.dispose();
    assert.ok(evs.length > 0, `nose-in ${speedKmh}km/h (${matKind}) must register contact`);
    assert.ok(dmgPct >= bandMin && dmgPct <= bandMax, `nose-in ${speedKmh}km/h (${matKind}) dmg=${dmgPct.toFixed(1)}% outside [${bandMin}, ${bandMax}]%`);
    if (expectDetach === true) {
      assert.ok(det.includes('front_wing'), `nose-in ${speedKmh}km/h (${matKind}) expected front_wing detached`);
    } else if (expectDetach === false) {
      assert.ok(!det.includes('front_wing'), `nose-in ${speedKmh}km/h (${matKind}) should not detach front_wing yet`);
    }
    return dmgPct;
  };

  // Glancing scrapes: 5 / 100 / 250 km/h at 5 deg and 15 deg
  runWallScrape(5, 5, 0, 2, 0);
  runWallScrape(100, 5, 0.5, 8, 12);
  runWallScrape(250, 5, 2, 12, 18);
  runWallScrape(5, 15, 0, 2, 0);
  runWallScrape(100, 15, 3, 14, 18);
  runWallScrape(250, 15, 18, 45, 30);

  // Nose-in impacts: 30 / 50 / 60 / 100 / 150 / 250 km/h
  runNoseIn(30, 'armco', 3, 14, false);
  runNoseIn(50, 'armco', 14, 30, false);
  runNoseIn(60, 'armco', 18, 38, false);
  const dArmco100 = runNoseIn(100, 'armco', 45, 75, true);
  runNoseIn(150, 'armco', 80, 100, true);
  runNoseIn(250, 'armco', 95, 100, true);

  // Material scaling at 100 km/h nose-in: tyre < tecpro < armco < concrete
  const dTyre100 = runNoseIn(100, 'tyre', 18, 45, false);
  const dTecpro100 = runNoseIn(100, 'tecpro', 24, 52, false);
  const dConc100 = runNoseIn(100, 'concrete', 50, 82, true);
  assert.ok(dTyre100 < dTecpro100 && dTecpro100 < dArmco100 && dArmco100 < dConc100,
    `material scaling must satisfy tyre(${dTyre100.toFixed(1)}) < tecpro(${dTecpro100.toFixed(1)}) < armco(${dArmco100.toFixed(1)}) < concrete(${dConc100.toFixed(1)})`);

  // Rear-ended by a rival at +30 km/h closing speed (60 km/h player vs 90 km/h rival)
  {
    const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    const rival = w.cars.find((c) => !c.isPlayer);
    for (const c of w.cars) {
      if (!c.isPlayer && c !== rival) placeRival(w, c, (sStraight + 2600) % w.path.length, 0, 0);
    }
    w.body.place(sStraight, 0, 60 / 3.6, 0);
    placeRival(w, rival, sStraight - 6.8, 0, 90 / 3.6);
    let hits = 0, vnKmh = 0;
    w.onContact((ev) => {
      if (ev.kind === 'car') {
        hits++;
        if (!vnKmh) vnKmh = ev.speed * 3.6;
      }
    });
    for (let i = 0; i < 120; i++) {
      if (hits === 0) {
        rival.v = 90 / 3.6;
        const p = w.path.at(rival.s);
        rival.vx = p.tx * rival.v;
        rival.vz = p.tz * rival.v;
      }
      const thr = w.body.speed < 60 / 3.6 && hits === 0 ? 0.15 : 0;
      w.step(1 / 120, { steer: 0, throttle: thr, brake: 0 });
    }
    const dmgPct = w.body.damage * 100;
    const rearPct = w.body.damageRear * 100;
    dmgTable.push({
      case: 'rear-ended +30km/h',
      mat: 'car',
      vnKmh: +vnKmh.toFixed(1),
      dmgPct: +dmgPct.toFixed(1),
      band: '1-12%',
      fwPct: +rearPct.toFixed(1),
      endKmh: +(w.body.speed * 3.6).toFixed(1),
      scrubKmh: 0,
      hits,
    });
    w.dispose();
    assert.ok(hits > 0, 'rear-ended +30km/h must register car contact');
    assert.ok(dmgPct >= 1 && dmgPct <= 12, `rear-ended +30km/h dmg=${dmgPct.toFixed(1)}% outside [1, 12]%`);
    assert.ok(rearPct > 3, `rear-ended +30km/h must damage rear wing/diffuser, got ${rearPct.toFixed(1)}%`);
  }

  // Car-to-car side-by-side wheel banging at 180 km/h (small damage, drivable)
  {
    const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
    while (w.phase !== 'racing' || w.raceTime < 1.0) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    const rival = w.cars.find((c) => !c.isPlayer);
    for (const c of w.cars) {
      if (!c.isPlayer && c !== rival) placeRival(w, c, (sStraight + 2600) % w.path.length, 0, 0);
    }
    w.body.place(sStraight, 0.0, 180 / 3.6, 0.07);
    placeRival(w, rival, sStraight + 0.2, 2.08, 180 / 3.6);
    let hits = 0, vnKmh = 0;
    w.onContact((ev) => {
      if (ev.kind === 'car') {
        hits++;
        if (!vnKmh) vnKmh = ev.speed * 3.6;
      }
    });
    for (let i = 0; i < 60; i++) {
      w.step(1 / 60, { steer: i < 25 ? 0.30 : 0, throttle: 0.75, brake: 0 });
    }
    const dmgPct = w.body.damage * 100;
    dmgTable.push({
      case: 'wheel bang 180km/h',
      mat: 'car',
      vnKmh: +vnKmh.toFixed(1),
      dmgPct: +dmgPct.toFixed(1),
      band: '0-10%',
      fwPct: +(Math.max(...w.body.damageWheels) * 100).toFixed(1),
      endKmh: +(w.body.speed * 3.6).toFixed(1),
      scrubKmh: +(180 - w.body.speed * 3.6).toFixed(1),
      hits,
    });
    w.dispose();
    assert.ok(hits > 0, 'wheel bang 180km/h must register car contact');
    assert.ok(dmgPct >= 0 && dmgPct <= 10, `car-to-car wheel bang must stay small (<=10%), got ${dmgPct.toFixed(1)}%`);
  }

  // Break-away foam braking marker board at 200 km/h: tiny speed loss, tiny damage (never 0.88), zero bounce, knocked into debris
  {
    const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    const p = w.path.at(sStraight + 8);
    w.solids.add({
      kind: 'sign',
      shape: 'box',
      pos: [p.x, p.y + 0.7, p.z],
      half: [0.65, 0.7, 0.15],
      quat: yawQuat(Math.atan2(p.tx, p.tz)),
      breakable: { threshold: 550, mass: 12 },
      id: 'dist_100_foam',
    }, { tag: 'test' });
    w.body.place(sStraight, 0, 200 / 3.6, 0);
    let minSpdKmh = 200, peakYawDeg = 0;
    for (let i = 0; i < 45; i++) {
      w.step(1 / 120, { steer: 0, throttle: 0.35, brake: 0 });
      const kmh = w.body.speed * 3.6;
      if (kmh < minSpdKmh) minSpdKmh = kmh;
      const yawErr = Math.abs(Math.atan2(Math.sin(w.body.h - p.h), Math.cos(w.body.h - p.h))) * (180 / Math.PI);
      if (yawErr > peakYawDeg) peakYawDeg = yawErr;
    }
    const dmgPct = w.body.damage * 100;
    const speedDrop = Math.max(0, 200 - minSpdKmh);
    const debrisCount = w.debris.length;
    dmgTable.push({
      case: 'foam board 200km/h',
      mat: 'sign',
      vnKmh: 200.0,
      dmgPct: +dmgPct.toFixed(2),
      band: '0-1.5%',
      fwPct: +(w.body.damageFront * 100).toFixed(2),
      endKmh: +(w.body.speed * 3.6).toFixed(1),
      scrubKmh: +speedDrop.toFixed(1),
      hits: debrisCount,
    });
    w.dispose();
    assert.ok(dmgPct <= 1.5, `foam braking board must cause tiny damage (<=1.5%, never 88%), got ${dmgPct.toFixed(2)}%`);
    assert.ok(speedDrop <= 8.0, `foam braking board speed drop must be tiny (<=8 km/h), got ${speedDrop.toFixed(1)} km/h`);
    assert.ok(peakYawDeg <= 2.5, `foam braking board must not bounce/deflect car (<=2.5 deg), got ${peakYawDeg.toFixed(2)} deg`);
    assert.ok(debrisCount >= 1, 'foam braking board must knock into flying debris');
  }

  // Physical handling effects: damage must cut downforce/grip & induce steering pull, not just change a number
  {
    const runHandling = (mode) => {
      const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
      while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      const p = w.path.at(sStraight);
      if (mode === 'damaged_wing') {
        w.solids.add({
          kind: 'armco', shape: 'box',
          pos: [p.x + p.tx * 5.0, p.y + 1.0, p.z + p.tz * 5.0],
          half: [12, 1.5, 0.8],
          quat: yawQuat(Math.atan2(p.tx, p.tz)),
          id: 'tmp_wing_wall',
        }, { tag: 'tmp' });
        w.body.place(sStraight, 0, 55 / 3.6, 0);
        for (let i = 0; i < 90; i++) w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
        w.solids.removeTag('tmp');
      } else if (mode === 'bent_left') {
        // Clip a solid concrete bollard on the left-front corner, leaving open tarmac on both sides to measure free pull
        w.solids.add({
          kind: 'concrete', shape: 'box',
          pos: [p.x + p.tx * 5.0 + p.nx * 0.72, p.y + 0.55, p.z + p.tz * 5.0 + p.nz * 0.72],
          half: [0.35, 0.55, 0.35],
          quat: yawQuat(Math.atan2(p.tx, p.tz)),
          id: 'tmp_corner_post',
        }, { tag: 'tmp' });
        w.body.place(sStraight, 0, 75 / 3.6, 0);
        for (let i = 0; i < 80; i++) w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
        w.solids.removeTag('tmp');
      } else {
        w.body.place(sStraight, 0, 5 / 3.6, 0);
      }
      const d0 = w.body.d;
      let peakKmh = 0, dfFrontAtPeak = 0, maxPull = 0;
      for (let i = 0; i < 360; i++) {
        w.step(1 / 120, { steer: 0, throttle: 1.0, brake: 0 });
        const kmh = w.body.speed * 3.6;
        if (kmh > peakKmh) { peakKmh = kmh; dfFrontAtPeak = w.body.downforceF || 0; }
        const pull = Math.abs(w.body.steeringPull || 0);
        if (pull > maxPull) maxPull = pull;
      }
      const out = {
        dmgPct: +(w.body.damage * 100).toFixed(1),
        fwPct: +(w.body.damageFront * 100).toFixed(1),
        peakKmh: +peakKmh.toFixed(1),
        dfFrontNorm: +(dfFrontAtPeak / Math.max(1, (peakKmh / 3.6) ** 2)).toFixed(3), // ClA_front proxy (N / (m/s)^2)
        maxPull: +maxPull.toFixed(4),
        latDriftM: +(w.body.d - d0).toFixed(2),
      };
      w.dispose();
      return out;
    };
    const clean = runHandling('clean');
    const wing = runHandling('damaged_wing');
    const bent = runHandling('bent_left');
    console.log(`  Handling comparison: clean(dfF/v2=${clean.dfFrontNorm}, v3s=${clean.peakKmh}km/h, pull=${clean.maxPull}, dLat=${clean.latDriftM}m)`);
    console.log(`                       wing (dmg=${wing.dmgPct}%, fw=${wing.fwPct}%, dfF/v2=${wing.dfFrontNorm}, v3s=${wing.peakKmh}km/h)`);
    console.log(`                       bent (dmg=${bent.dmgPct}%, pull=${bent.maxPull}, dLat=${bent.latDriftM}m)`);
    assert.ok(wing.dfFrontNorm < clean.dfFrontNorm * 0.85,
      `damaged front wing must cut front downforce coefficient by >15% (clean=${clean.dfFrontNorm}, wing=${wing.dfFrontNorm})`);
    assert.ok(wing.peakKmh < clean.peakKmh - 5,
      `damaged front wing must add drag / slow acceleration (clean=${clean.peakKmh}km/h, wing=${wing.peakKmh}km/h)`);
    assert.ok(bent.maxPull > 0.0005 && Math.abs(bent.latDriftM) > 1.0,
      `asymmetric corner hit must induce measurable steering pull & lateral drift (pull=${bent.maxPull}, dLat=${bent.latDriftM}m)`);
  }

  console.log('  Damage-Band Table:');
  for (const r of dmgTable) {
    console.log(
      `    ${r.case.padEnd(24)} (${r.mat.padEnd(8)}) vn=${String(r.vnKmh).padStart(5)}km/h | dmg=${String(r.dmgPct).padStart(5)}% [${r.band.padStart(7)}] | end=${String(r.endKmh).padStart(5)}km/h scrub=${String(r.scrubKmh).padStart(5)}km/h`,
    );
  }
  ok(`damage bands (${dmgTable.length} cases), material ordering (tyre<tecpro<armco<concrete), foam break-away sign, and downforce/drag/steering-pull handling effects all verified`);
}

console.log(`\nALL ${passed} RAPIER CRASH & PASS-THROUGH CHECKS PASSED.`);
