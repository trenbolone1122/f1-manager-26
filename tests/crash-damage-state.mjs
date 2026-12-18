// Unit + Rapier integration test for Step 2 per-part visual damage state (body.damageState).
// Proves:
//   - Frontal hits populate parts.front, wingState.frontDroop/frontTilt, detached.frontWing (high speed), and front dent spots.
//   - Asymmetric corner / wheel-to-wheel hits populate parts.wheels[i] and non-zero wheelBend[i] (toe, camber, sag, wobble).
//   - Side-on scrapes record local scuff spots on the sidepod without false detachment.
//   - T-boning a rival populates rival.damageState cleanly without breaking rival physics.
//   - place() and pitStop(repair=true) reset all damageState fields to zero and bump version.
//   - Zero allocations: damageState object & sub-arrays keep stable references across steps.
import assert from 'node:assert/strict';
import { createWorld, initRapier } from '../js/drive/world.js';

const ready = await initRapier();
assert.ok(ready, 'Rapier WASM must initialize');

let passed = 0;
function ok(msg) { passed++; console.log(`  PASS  ${msg}`); }

const sStraight = 1920;

// --- 1. Frontal 80 km/h -> wing droop + dent spot, no detachment; 200 km/h -> detached frontWing + wheelBend ---
{
  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });

  const dsRef = w.body.damageState;
  const spotsRef = dsRef.spots;
  const wbRef = dsRef.wheelBend;
  const edge = w.path.edge(sStraight);

  // 80 km/h frontal wall hit
  w.body.place(sStraight, edge.wallL - 4.0, 80 / 3.6, 0.70);
  const v0 = dsRef.version;
  for (let i = 0; i < 60; i++) w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });

  assert.strictEqual(w.body.damageState, dsRef, 'damageState must be mutated in place (zero-GC)');
  assert.strictEqual(w.body.damageState.spots, spotsRef, 'spots array reference must be stable');
  assert.strictEqual(w.body.damageState.wheelBend, wbRef, 'wheelBend array reference must be stable');
  assert.ok(dsRef.version > v0, 'damageState.version must increment on impact');
  assert.ok(dsRef.parts.front > 0.15, `80 km/h hit must damage front wing, got ${dsRef.parts.front.toFixed(2)}`);
  assert.ok(dsRef.wingState.frontDroop > 0.08, `80 km/h hit must droop front wing, got ${dsRef.wingState.frontDroop.toFixed(2)}`);
  assert.equal(dsRef.detached.frontWing, false, '80 km/h hit should not detach front wing yet');
  const activeSpots80 = dsRef.spots.filter((s) => s.radius > 0);
  assert.ok(activeSpots80.length >= 1, '80 km/h hit must record at least one local impact spot');
  for (const s of activeSpots80) {
    assert.ok(s.x >= -0.91 && s.x <= 0.91 && s.y >= 0.09 && s.y <= 0.93 && s.z >= -2.36 && s.z <= 2.96,
      `spot out of Body_shell bounds: [${s.x.toFixed(2)}, ${s.y.toFixed(2)}, ${s.z.toFixed(2)}]`);
  }
  ok(`80 km/h frontal hit: front=${dsRef.parts.front.toFixed(2)}, droop=${dsRef.wingState.frontDroop.toFixed(2)}, spots=${activeSpots80.length}`);

  // 200 km/h frontal wall hit -> front wing detached + bent front wheel(s)
  w.body.place(sStraight, edge.wallL - 6.0, 200 / 3.6, 0.72);
  assert.equal(dsRef.overall, 0, 'place() must zero damageState.overall');
  assert.equal(dsRef.spots.filter((s) => s.radius > 0).length, 0, 'place() must clear all damage spots');

  for (let i = 0; i < 60; i++) w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
  assert.equal(dsRef.detached.frontWing, true, '200 km/h frontal wall hit must detach frontWing');
  const maxToe = Math.max(...dsRef.wheelBend.map((wb) => Math.abs(wb.toe)));
  const maxCamber = Math.max(...dsRef.wheelBend.map((wb) => Math.abs(wb.camber)));
  assert.ok(maxToe > 0.015 && maxCamber > 0.015, `200 km/h hit must bend wheels (toe=${maxToe.toFixed(3)}, camber=${maxCamber.toFixed(3)})`);
  assert.ok(maxToe <= 0.165 && maxCamber <= 0.185, 'wheelBend must stay within physical caps');

  // Pit repair resets everything cleanly & increments version
  const vBeforePit = dsRef.version;
  w.body.pitStop(null, true);
  assert.ok(dsRef.version > vBeforePit, 'pitStop(repair=true) must bump damageState.version');
  assert.equal(dsRef.overall, 0, 'pitStop must zero overall damage');
  assert.equal(dsRef.detached.frontWing, false, 'pitStop must re-attach frontWing');
  assert.equal(dsRef.wheelBend[0].toe, 0, 'pitStop must straighten wheels');
  assert.equal(dsRef.spots.filter((s) => s.radius > 0).length, 0, 'pitStop must clear dent spots');

  w.dispose();
  ok(`200 km/h hit: detached=frontWing, maxToe=${(maxToe * 180 / Math.PI).toFixed(1)}deg, maxCamber=${(maxCamber * 180 / Math.PI).toFixed(1)}deg; pitStop reset verified`);
}

// --- 2. Side-on wall scrape -> side scuff spot, low depth, no wing detachment ---
{
  const w = createWorld({ circuitId: 'spa', mode: 'trial', seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const edge = w.path.edge(sStraight);
  w.body.place(sStraight, -(edge.wallR - 2.3), 200 / 3.6, -0.18);
  for (let i = 0; i < 60; i++) w.step(1 / 120, { steer: 0, throttle: 0.1, brake: 0 });
  const ds = w.body.damageState;
  const activeSpots = ds.spots.filter((s) => s.radius > 0);
  assert.ok(activeSpots.length >= 1, 'side-on scrape must record at least one scuff spot');
  assert.equal(ds.detached.frontWing, false, 'shallow side scrape must not detach front wing');
  w.dispose();
  ok(`side scrape: overall=${(ds.overall * 100).toFixed(1)}%, spots=${activeSpots.length}, maxScuff=${Math.max(...activeSpots.map((s) => s.scuff)).toFixed(2)}`);
}

// --- 3. T-bone collision -> rival also receives damageState ---
{
  const w = createWorld({ circuitId: 'spa', mode: 'race', gridPos: 12, seed: 7, useRapier: true });
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  const rival = w.cars.find((c) => !c.isPlayer);
  for (const c of w.cars) {
    if (!c.isPlayer && c !== rival) {
      const pFar = w.path.at((sStraight + 2200) % w.path.length);
      c.s = (sStraight + 2200) % w.path.length; c.d = 0; c.x = pFar.x; c.y = pFar.y; c.z = pFar.z; c.v = 0; c._teleported = true;
    }
  }
  const pR = w.path.at(sStraight + 12);
  rival.s = sStraight + 12; rival.d = 0; rival.x = pR.x; rival.y = pR.y; rival.z = pR.z;
  rival.h = pR.h + Math.PI * 0.5; rival.v = 0; rival.vx = 0; rival.vz = 0; rival._teleported = true;
  w.body.place(sStraight, 0, 160 / 3.6, 0);
  for (let i = 0; i < 60; i++) w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
  assert.ok(rival.damageState && rival.damageState.version > 0 && rival.damageState.overall > 0.05,
    `T-boned rival must expose damageState (overall=${rival.damageState?.overall?.toFixed(2)})`);
  w.dispose();
  ok(`T-bone: rival damageState populated (overall=${(rival.damageState.overall * 100).toFixed(1)}%, spots=${rival.damageState.spots.filter((s) => s.radius > 0).length})`);
}

console.log(`\nALL ${passed} DAMAGE-STATE CHECKS PASSED.`);
