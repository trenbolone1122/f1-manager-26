/**
 * Solid-road & R-reset invariant test suite.
 *
 * Verifies:
 *   1. Terrain trimesh upward (+Y) normals and 100% solid Rapier raycast + free-drop support
 *      for both player (CHASSIS) and dynamic NPC (AI_CAR) bodies across all 25 circuits
 *      (road, kerbs, grass/gravel run-off, and pit lane).
 *   2. Seeded fuzz across 5 circuits (spa, monaco, suzuka, las-vegas, red-bull-ring),
 *      22 cars, 60 resets each (300 resets total) including mid-crash resets, followed by
 *      10 s of simulation each, asserting zero below-ground / above-ground / NaN / reset
 *      invariant violations on every physics tick.
 *   3. Dedicated edge cases: repeated rapid R spam, R during crash, R while airborne,
 *      R while upside down, R in pit lane, R on Eau Rouge crest, R in Monaco tunnel,
 *      and R with rivals queued closely behind.
 */
import assert from 'node:assert/strict';
import { getRapier } from '../js/drive/physics/rapier-loader.js';
import { createWorld, initRapier } from '../js/drive/world.js';
import { CIRCUITS } from '../js/circuits/index.js';
import { getTrack } from '../js/race/tracks.js';
import { createSolidsRegistry, COLLISION_GROUPS as CG, packGroups } from '../js/drive/physics/solids.js';
import { buildTrackSolids } from '../js/drive/physics/track-solids.js';
import { createRapierWorld } from '../js/drive/physics/rapier-world.js';

const ready = await initRapier();
assert.ok(ready, 'Rapier WASM must initialize');
const RAPIER = getRapier();

const DT = 1 / 120;
const BELOW_TOL = 0.04;   // hard invariant: no car ever below roadY - 0.04 m
const ABOVE_TOL = 0.40;   // hard invariant: no car ever above roadY + 0.40 m (unless airborne)
const RESET_Y_TOL = 0.03; // immediately after R: player on tarmac

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function wrapPi(a) {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
}

function satCarOverlap2D(ax, az, ah, bx, bz, bh) {
  const hw = 0.95, hl = 2.65;
  const sa = Math.sin(ah), ca = Math.cos(ah);
  const sb = Math.sin(bh), cb = Math.cos(bh);
  const dx = bx - ax, dz = bz - az;
  const axes = [
    [ca, -sa], [sa, ca],
    [cb, -sb], [sb, cb],
  ];
  let minOv = Infinity;
  for (let i = 0; i < 4; i++) {
    const ux = axes[i][0], uz = axes[i][1];
    const dist = Math.abs(dx * ux + dz * uz);
    const rA = hw * Math.abs(ca * ux - sa * uz) + hl * Math.abs(sa * ux + ca * uz);
    const rB = hw * Math.abs(cb * ux - sb * uz) + hl * Math.abs(sb * ux + cb * uz);
    const ov = rA + rB - dist;
    if (ov <= 0) return 0;
    if (ov < minOv) minOv = ov;
  }
  return minOv;
}

function checkAllCarsStep(world, stats) {
  const path = world.path;
  for (let i = 0; i < world.cars.length; i++) {
    const c = world.cars[i];
    if (c.status !== 'RUN' && c.status !== 'FIN') continue;
    if (
      !Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.z)
      || !Number.isFinite(c.h) || !Number.isFinite(c.pitch) || !Number.isFinite(c.roll)
    ) {
      stats.nanCount++;
      continue;
    }
    const pr = path.project(c.x, c.z, c.s);
    const pt = path.at(pr.s);
    const dy = c.y - pt.y;
    if (dy < stats.worstBelow) stats.worstBelow = dy;
    if (dy > stats.worstAbove) stats.worstAbove = dy;
    if (dy < -BELOW_TOL) stats.below++;
    if (dy > ABOVE_TOL && !c.airborne) stats.above++;
  }
}

function verifyResetPostConditions(world, preRivalY, label) {
  const b = world.body;
  const path = world.path;
  const pr = path.project(b.x, b.z, b.s);
  const pt = path.at(pr.s);
  const edge = path.edge(pr.s);
  const issues = [];

  if (!Number.isFinite(b.x) || !Number.isFinite(b.y) || !Number.isFinite(b.z)) issues.push('player NaN');
  if (Math.abs(b.y - pt.y) > RESET_Y_TOL) issues.push(`yOff=${(b.y - pt.y).toFixed(3)}`);
  if (Math.abs(pr.d) > (edge.halfW || 6) + 0.5) issues.push(`offRoad d=${pr.d.toFixed(2)}`);
  const roadPitch = -Math.atan(pt.slope || 0);
  if (Math.abs(b.pitch - roadPitch) > 0.08) issues.push(`pitch=${b.pitch.toFixed(3)} vs ${roadPitch.toFixed(3)}`);
  if (Math.abs(b.roll) > 0.08) issues.push(`roll=${b.roll.toFixed(3)}`);
  if (Math.abs(wrapPi(b.h - pt.h)) > 0.06) issues.push(`relH=${wrapPi(b.h - pt.h).toFixed(3)}`);
  if ((b.speed || 0) > 0.05) issues.push(`speed=${(b.speed || 0).toFixed(2)}`);

  for (let i = 0; i < world.cars.length; i++) {
    const c = world.cars[i];
    if (c.isPlayer || (c.status !== 'RUN' && c.status !== 'FIN')) continue;
    const ov = satCarOverlap2D(b.x, b.z, b.h, c.x, c.z, c.h);
    if (ov > 0.005) issues.push(`overlap ${c.id} depth=${ov.toFixed(3)}`);
    const yBefore = preRivalY.get(c.id);
    if (yBefore != null && Math.abs(c.y - yBefore) > 0.02) {
      issues.push(`rivalVertDisp ${c.id} dy=${(c.y - yBefore).toFixed(3)}`);
    }
  }
  return issues;
}

// =========================================================================
// PART 1: Terrain Solidity across ALL 25 circuits (normals, raycasts, drops)
// =========================================================================
console.log('=== PART 1: Solid Road/Runoff/Pit Terrain Audit (All 25 Circuits) ===');
let totalRays = 0, totalRayMisses = 0, badNormals = 0, badDrops = 0;
const aiFilter = packGroups(CG.AI_CAR, CG.TERRAIN | CG.KERB | CG.KERB_HIGH);
const chFilter = packGroups(CG.CHASSIS, CG.TERRAIN | CG.KERB | CG.KERB_HIGH);

for (const circuit of CIRCUITS) {
  const path = getTrack(circuit.id).path;
  const solids = createSolidsRegistry();
  const trackSolids = buildTrackSolids(path);
  const terr = trackSolids.find(s => s.id === 'track_terrain_ribbon');
  assert.ok(terr, `${circuit.id}: missing track_terrain_ribbon`);

  // Verify every terrain triangle normal points upward (+Y)
  const pos = terr.positions, idx = terr.indices;
  let invTris = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const ny = uz * vx - ux * vz;
    const len = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
    if (len > 1e-5 && ny / len < 0.2) invTris++;
  }
  if (invTris > 0) {
    badNormals += invTris;
    console.error(`  FAIL ${circuit.id}: ${invTris} inverted terrain triangles`);
  }

  for (const s of trackSolids) solids.add(s);
  const rw = createRapierWorld(RAPIER, { solids, path, dt: DT });
  rw.syncSpatialWindow(0, 0, true);
  rw.step(DT);

  // Sample 24 stations around track + pit lane across center, edges, kerbs, run-off, pit lane
  const samples = [];
  for (let i = 0; i < 24; i++) {
    // Slight offset (0.37) avoids exact integer vertex coordinates while also testing s=0 explicitly
    const s = (i === 0 ? 0.0 : ((i + 0.37) / 24) * path.length);
    const a = path.at(s);
    const e = path.edge(s);
    const offsets = [0, e.halfW * 0.9, -e.halfW * 0.9, Math.min(e.wallL - 0.8, e.halfW + 1.5), -Math.min(e.wallR - 0.8, e.halfW + 1.5)];
    if (path.pit && typeof path.pit.laneD === 'function') {
      const ld = path.pit.laneD(s);
      if (ld != null && Number.isFinite(ld)) offsets.push(ld);
    }
    for (const d of offsets) {
      samples.push({ s, d, x: a.x + d * a.nx, y: a.y, z: a.z + d * a.nz });
    }
  }

  for (const pt of samples) {
    const ray = new RAPIER.Ray({ x: pt.x, y: pt.y + 4.0, z: pt.z }, { x: 0, y: -1, z: 0 });
    const hCh = rw.world.castRay(ray, 12.0, true, undefined, chFilter);
    const hAi = rw.world.castRay(ray, 12.0, true, undefined, aiFilter);
    totalRays += 2;
    if (!hCh) {
      totalRayMisses++;
      console.error(`  MISS CHASSIS ${circuit.id} s=${pt.s.toFixed(1)} d=${pt.d.toFixed(2)}`);
    }
    if (!hAi) {
      totalRayMisses++;
      console.error(`  MISS AI_CAR  ${circuit.id} s=${pt.s.toFixed(1)} d=${pt.d.toFixed(2)}`);
    }
  }

  // Free gravity drop test of dynamic AI_CAR body onto track surface (must stop solidly on road!)
  const a0 = path.at(path.length * 0.25);
  const aiRec = rw.createAiBody('drop_ai', { x: a0.x, y: a0.y + 1.2, z: a0.z, h: a0.h, s: path.length * 0.25 });
  aiRec.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
  aiRec.rb.setEnabled(true);
  const aiMaskSolid = packGroups(CG.AI_CAR, CG.TERRAIN | CG.KERB | CG.KERB_HIGH | CG.WALL | CG.PROP);
  for (const col of aiRec.cols) { col.setCollisionGroups(aiMaskSolid); col.setSolverGroups(aiMaskSolid); }
  aiRec.rb.setTranslation({ x: a0.x, y: a0.y + 1.2, z: a0.z }, true);
  aiRec.rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
  for (let k = 0; k < 120; k++) rw.world.step(); // pure Rapier physics, NO enforceGrounded clamp!
  const dropY = aiRec.rb.translation().y;
  // AI collider bottom is local +0.12 m, terrain top is a0.y - 0.02 m -> resting y ~ a0.y - 0.14 m (never falling!)
  if (!Number.isFinite(dropY) || dropY < a0.y - 0.25) {
    badDrops++;
    console.error(`  DROP FAIL ${circuit.id}: pure-gravity AI_CAR fell to dy=${(dropY - a0.y).toFixed(3)} m`);
  }

  rw.dispose();
}
console.log(`  25 circuits checked: rays=${totalRays} misses=${totalRayMisses} badNormals=${badNormals} badDrops=${badDrops}`);
assert.equal(badNormals, 0, 'Every terrain triangle normal must point +Y');
assert.equal(totalRayMisses, 0, 'Road, kerbs, runoff, and pit lane must be 100% solid to player & AI raycasts');
assert.equal(badDrops, 0, 'Pure-gravity dynamic AI_CAR drop must stop solidly on the road on all 25 circuits');

// =========================================================================
// PART 2: Seeded Fuzz — 5 circuits, 22 cars, 60 resets each, 10 s after each
// =========================================================================
console.log('\n=== PART 2: Seeded Fuzz (5 circuits x 22 cars x 60 resets x 10 s) ===');
const FUZZ_CIRCUITS = ['spa', 'monaco', 'suzuka', 'las-vegas', 'red-bull-ring'];
const RESETS_PER_CIRCUIT = 60;
const POST_RESET_SEC = 10;
const POST_RESET_TICKS = Math.round(POST_RESET_SEC / DT);

let grandBelow = 0, grandAbove = 0, grandNan = 0, grandResetBad = 0;
let grandBelowFixes = 0, grandAboveFixes = 0;

for (let ci = 0; ci < FUZZ_CIRCUITS.length; ci++) {
  const cid = FUZZ_CIRCUITS[ci];
  const rng = makeRng(20260410 + ci * 997);
  const w = createWorld({ circuitId: cid, mode: 'race', seed: 11 + ci, useRapier: true, gridPos: 12 });
  w.phase = 'racing';

  const stats = { below: 0, above: 0, nanCount: 0, resetBad: 0, worstBelow: 0, worstAbove: 0 };
  const sampleIssues = [];

  // Warm up race start into pack traffic (4 s)
  for (let t = 0; t < 480; t++) {
    w.step(DT, w.autoControls());
    checkAllCarsStep(w, stats);
  }

  for (let r = 0; r < RESETS_PER_CIRCUIT; r++) {
    // Random drive interval between 0.25 s and 2.5 s; mix driving, mid-crash, close traffic, and random track jumps
    const modePick = r % 6;
    if (modePick === 1) {
      // High-speed swipe into barrier / traffic before R
      const steerDir = r % 2 ? 0.55 : -0.55;
      for (let t = 0; t < 90; t++) {
        w.step(DT, { throttle: 1, brake: 0, steer: steerDir });
        checkAllCarsStep(w, stats);
      }
    } else if (modePick === 2) {
      // Teleport player near a random rival to create close-quarters traffic + contact before R
      const riv = w.cars[1 + Math.floor(rng() * (w.cars.length - 1))];
      if (riv && (riv.status === 'RUN' || riv.status === 'FIN')) {
        w.body.place(w.path.wrap(riv.s - 12), riv.d, Math.min(80, (riv.v || 30) + 18), 0);
        for (let t = 0; t < 60; t++) {
          w.step(DT, w.autoControls());
          checkAllCarsStep(w, stats);
        }
      }
    } else if (modePick === 3) {
      // Random position jump around the circuit
      const sRand = rng() * w.path.length;
      const eR = w.path.edge(sRand);
      const dRand = (rng() * 2 - 1) * Math.max(1, (eR.halfW || 5) - 1.5);
      w.body.place(sRand, dRand, 25 + rng() * 45, 0);
      for (let t = 0; t < 40; t++) {
        w.step(DT, w.autoControls());
        checkAllCarsStep(w, stats);
      }
    } else {
      const waitTicks = 30 + Math.floor(rng() * 240);
      for (let t = 0; t < waitTicks; t++) {
        w.step(DT, w.autoControls());
        checkAllCarsStep(w, stats);
      }
    }

    // Snapshot rival Y immediately before R
    const preRivalY = new Map();
    for (const c of w.cars) {
      if (!c.isPlayer && (c.status === 'RUN' || c.status === 'FIN')) preRivalY.set(c.id, c.y);
    }

    // Press R!
    w.resetPlayer();

    const issues = verifyResetPostConditions(w, preRivalY, `${cid}#${r}`);
    if (issues.length > 0) {
      stats.resetBad++;
      if (sampleIssues.length < 3) sampleIssues.push(`r=${r}: ${issues.join(', ')}`);
    }

    // Simulate full 10 seconds after R, checking every car every tick
    for (let t = 0; t < POST_RESET_TICKS; t++) {
      w.step(DT, w.autoControls());
      checkAllCarsStep(w, stats);
    }
  }

  const ps = w.physicsStats || {};
  const bFix = ps.belowGroundFixes || 0;
  const aFix = ps.aboveGroundFixes || 0;
  grandBelow += stats.below;
  grandAbove += stats.above;
  grandNan += stats.nanCount;
  grandResetBad += stats.resetBad;
  grandBelowFixes += bFix;
  grandAboveFixes += aFix;

  console.log(
    `  ${cid.padEnd(14)} below=${stats.below} (worst=${stats.worstBelow.toFixed(4)}m) `
    + `above=${stats.above} (worst=+${stats.worstAbove.toFixed(4)}m) `
    + `nan=${stats.nanCount} resetBad=${stats.resetBad} `
    + `guardFixes(below=${bFix}, above=${aFix})`
    + (sampleIssues.length ? ` | issues: ${sampleIssues.join('; ')}` : ''),
  );
  w.dispose();
}

console.log(
  `  TOTAL AFTER:   below=${grandBelow} above=${grandAbove} nan=${grandNan} resetBad=${grandResetBad} `
  + `guardFixes(below=${grandBelowFixes}, above=${grandAboveFixes})`,
);
assert.equal(grandBelow, 0, 'Zero cars may ever be below roadY - 0.04 m');
assert.equal(grandAbove, 0, 'Zero grounded cars may ever be above roadY + 0.40 m');
assert.equal(grandNan, 0, 'Zero NaN states allowed');
assert.equal(grandResetBad, 0, 'All 300 R-reset post-conditions must hold');

// =========================================================================
// PART 3: Dedicated Edge Cases
// =========================================================================
console.log('\n=== PART 3: Dedicated R-Reset Edge Cases ===');

async function runEdgeCase(name, circuitId, setupFn, afterSec = 8) {
  const w = createWorld({ circuitId, mode: 'race', seed: 19, useRapier: true, gridPos: 12 });
  w.phase = 'racing';
  for (let t = 0; t < 360; t++) w.step(DT, w.autoControls()); // 3 s into race
  const stats = { below: 0, above: 0, nanCount: 0, resetBad: 0, worstBelow: 0, worstAbove: 0 };

  await setupFn(w, stats);

  const preRivalY = new Map();
  for (const c of w.cars) {
    if (!c.isPlayer && (c.status === 'RUN' || c.status === 'FIN')) preRivalY.set(c.id, c.y);
  }
  w.resetPlayer();
  const issues = verifyResetPostConditions(w, preRivalY, name);
  assert.equal(issues.length, 0, `${name}: post-reset issues: ${issues.join(', ')}`);

  // Simulate post-reset & verify nearby rivals keep moving normally
  const rivalDist0 = new Map();
  for (const c of w.cars) if (!c.isPlayer) rivalDist0.set(c.id, c.dist);
  const ticks = Math.round(afterSec / DT);
  for (let t = 0; t < ticks; t++) {
    w.step(DT, w.autoControls());
    checkAllCarsStep(w, stats);
  }
  let movingRivals = 0;
  for (const c of w.cars) {
    if (!c.isPlayer && (c.dist - (rivalDist0.get(c.id) || 0)) > 20) movingRivals++;
  }
  const ps = w.physicsStats || {};
  console.log(
    `  PASS ${name.padEnd(32)} below=${stats.below} above=${stats.above} nan=${stats.nanCount} `
    + `worstBelow=${stats.worstBelow.toFixed(4)}m movingRivals=${movingRivals}/21 fixes=${ps.belowGroundFixes || 0}`,
  );
  assert.equal(stats.below, 0, `${name}: below-ground violation`);
  assert.equal(stats.above, 0, `${name}: above-ground violation`);
  assert.equal(stats.nanCount, 0, `${name}: NaN violation`);
  assert.ok(movingRivals >= 16, `${name}: rivals stalled after reset (${movingRivals}/21)`);
  w.dispose();
}

// 1. Repeated rapid R spam (10 resets across 0.5 s in Spa traffic)
await runEdgeCase('Repeated R spam (10x in 0.5 s)', 'spa', (w, stats) => {
  for (let k = 0; k < 10; k++) {
    w.resetPlayer();
    for (let t = 0; t < 6; t++) { w.step(DT, w.autoControls()); checkAllCarsStep(w, stats); }
  }
});

// 2. R mid-crash at 180 km/h into barrier
await runEdgeCase('R mid-crash (180 km/h wall)', 'monaco', (w, stats) => {
  w.body.place(350, 0, 52, 0.38);
  for (let t = 0; t < 45; t++) {
    w.step(DT, { throttle: 1, brake: 0, steer: 0.3 });
    checkAllCarsStep(w, stats);
  }
});

// 3. R while airborne (+3 m above track, rising)
await runEdgeCase('R while airborne (+3 m)', 'spa', (w) => {
  const rb = w.rapier.getCarBody(w.body.id).rb;
  const pt = w.path.at(850);
  w.body.place(850, 0, 45, 0);
  rb.setTranslation({ x: pt.x, y: pt.y + 3.0, z: pt.z }, true);
  rb.setLinvel({ x: pt.tx * 40, y: 4.5, z: pt.tz * 40 }, true);
  w.body.y = pt.y + 3.0;
  w.body.airborne = true;
});

// 4. R while upside down (rolled 180 deg)
await runEdgeCase('R while upside down (180 deg)', 'red-bull-ring', (w) => {
  const rb = w.rapier.getCarBody(w.body.id).rb;
  w.body.place(1200, 0, 20, 0);
  rb.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true); // 180 deg roll
  w.body.roll = Math.PI;
  w.body.pitch = 0.85;
});

// 5. R inside the pit lane (Spa & Monza)
await runEdgeCase('R in pit lane (Spa)', 'spa', (w) => {
  const pitS = 6850;
  const ld = w.path.pit && w.path.pit.laneD ? w.path.pit.laneD(pitS) : -14;
  w.body.place(pitS, ld != null ? ld : -14, 22, 0);
  w.body.inPitLane = true;
});

await runEdgeCase('R in pit lane (Monza)', 'monza', (w) => {
  const pitS = 5700;
  const ld = w.path.pit && w.path.pit.laneD ? w.path.pit.laneD(pitS) : -15;
  w.body.place(pitS, ld != null ? ld : -15, 22, 0);
  w.body.inPitLane = true;
});

// 6. R on Eau Rouge / Raidillon crest in traffic (Spa s=860 m)
await runEdgeCase('R on Eau Rouge crest (Spa)', 'spa', (w, stats) => {
  w.body.place(860, 0, 75, 0);
  let idx = 0;
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    if (idx < 6) {
      const cs = 820 + idx * 18;
      const p = w.path.at(cs);
      c.s = cs; c.d = (idx % 2 ? 2.2 : -2.2); c.x = p.x + p.nx * c.d; c.y = p.y; c.z = p.z + p.nz * c.d; c.v = 62;
      c._teleported = true;
      idx++;
    }
  }
  for (let t = 0; t < 30; t++) { w.step(DT, w.autoControls()); checkAllCarsStep(w, stats); }
});

// 7. R inside Monaco tunnel (s=2100 m) in traffic
await runEdgeCase('R in Monaco tunnel (s=2100 m)', 'monaco', (w, stats) => {
  w.body.place(2100, 0, 68, 0);
  let idx = 0;
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    if (idx < 6) {
      const cs = 2060 + idx * 18;
      const p = w.path.at(cs);
      c.s = cs; c.d = (idx % 2 ? 1.8 : -1.8); c.x = p.x + p.nx * c.d; c.y = p.y; c.z = p.z + p.nz * c.d; c.v = 60;
      c._teleported = true;
      idx++;
    }
  }
  for (let t = 0; t < 30; t++) { w.step(DT, w.autoControls()); checkAllCarsStep(w, stats); }
});

// 8. R while 6 rivals are queued directly behind at closing speed
await runEdgeCase('R with 6 rivals queued behind', 'spa', (w, stats) => {
  w.body.place(1500, 0, 10, 0);
  let idx = 0;
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    if (idx < 6) {
      const cs = 1485 - idx * 9;
      const p = w.path.at(cs);
      c.s = cs; c.d = (idx % 3 - 1) * 1.4; c.x = p.x + p.nx * c.d; c.y = p.y; c.z = p.z + p.nz * c.d; c.v = 58;
      c._teleported = true;
      idx++;
    }
  }
  for (let t = 0; t < 20; t++) { w.step(DT, w.autoControls()); checkAllCarsStep(w, stats); }
});

console.log('\nALL SOLID-ROAD & R-RESET INVARIANTS PASSED.');
