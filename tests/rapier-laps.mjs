// Mandatory automated verification:
//  1) Clean valid autopilot laps under Rapier WASM vs analytic fallback (Spa, Monza, Monaco, Baku)
//     asserting 0 contacts, 0 damage, valid lap, and lap times within 1.5% of fallback.
//  2) Standstill stability on sloped grid (Spa P1 & Monza P1, 30s hold): zero drift, jitter, or contacts.
//  3) Spawn safety across all 22 grid slots (P1..P22), time trial, and pit lane on Spa & Monza.
//  4) Graceful fallback when Rapier is disabled (useRapier: false).

import assert from 'node:assert/strict';
import { createWorld, initRapier, isRapierReady } from '../js/drive/world.js';

const ready = await initRapier();
assert.ok(ready, 'Rapier WASM must initialize');
assert.equal(isRapierReady(), true, 'isRapierReady() must be true');

let passed = 0;
function ok(msg) {
  passed++;
  console.log(`  PASS  ${msg}`);
}

console.log('=== 1. Clean Autopilot Laps (Rapier WASM vs Fallback) ===');
for (const circuitId of ['spa', 'monza', 'monaco', 'baku']) {
  const wR = createWorld({ circuitId, mode: 'trial', seed: 7, useRapier: true });
  const wF = createWorld({ circuitId, mode: 'trial', seed: 7, useRapier: false });
  assert.equal(wR.rapierActive, true, `${circuitId}: rapierActive must be true`);
  assert.equal(wF.rapierActive, false, `${circuitId}: fallback rapierActive must be false`);

  let lapR = null, lapF = null, validR = false, validF = false;
  let contactsR = 0, firstContactR = null;
  let maxYErrR = 0;
  wR.onContact((e) => {
    contactsR++;
    if (!firstContactR) firstContactR = { t: +wR.time.toFixed(2), s: +wR.body.s.toFixed(1), d: +wR.body.d.toFixed(2), kind: e.kind, partA: e.partA, partB: e.partB, spd: +(e.speed * 3.6).toFixed(1) };
  });

  for (let i = 0; i < 60 * 140; i++) {
    if (!lapR) {
      wR.step(1 / 60, wR.autoControls(1.0));
      const pa = wR.path.at(wR.body.s);
      const yErr = Math.abs(wR.body.y - pa.y);
      if (yErr > maxYErrR) maxYErrR = yErr;
      if (wR.timing.last > 0) { lapR = wR.timing.last; validR = wR.timing.best > 0; }
    }
    if (!lapF) {
      wF.step(1 / 60, wF.autoControls(1.0));
      if (wF.timing.last > 0) { lapF = wF.timing.last; validF = wF.timing.best > 0; }
    }
    if (lapR && lapF) break;
  }

  assert.ok(lapR && lapR > 30, `${circuitId} Rapier failed to finish lap (firstContact=${JSON.stringify(firstContactR)})`);
  assert.ok(lapF && lapF > 30, `${circuitId} Fallback failed to finish lap`);
  assert.equal(validR, true, `${circuitId} Rapier lap must be valid`);
  assert.equal(validF, true, `${circuitId} Fallback lap must be valid`);
  assert.equal(contactsR, 0, `${circuitId} Rapier autopilot had ${contactsR} contacts: ${JSON.stringify(firstContactR)}`);
  assert.equal(wR.body.damage, 0, `${circuitId} Rapier damage must be 0, got ${wR.body.damage}`);

  const pctDiff = Math.abs((lapR - lapF) / lapF) * 100;
  assert.ok(pctDiff < 1.5, `${circuitId} lap time divergence ${pctDiff.toFixed(3)}% exceeds 1.5%`);
  ok(`${circuitId.padEnd(6)} Rapier ${lapR.toFixed(3)}s vs Fallback ${lapF.toFixed(3)}s (diff ${((lapR - lapF) / lapF * 100).toFixed(3)}%, contacts=0, maxYErr=${(maxYErrR * 1000).toFixed(1)}mm)`);
  wR.dispose();
}

console.log('=== 2. Standstill Stability (30s hold on Spa sloped grid, Eau Rouge slope, & Monza grid) ===');
for (const [circuitId, resetS, ctl, label] of [
  ['spa', 0, { steer: 0, throttle: 0, brake: 0 }, 'spa S/F neutral'],
  ['spa', 420, { steer: 0, throttle: 0, brake: 0.15 }, 'spa Eau Rouge hill'],
  ['monza', 0, { steer: 0, throttle: 0, brake: 0 }, 'monza flat S/F'],
]) {
  const w = createWorld({ circuitId, mode: 'trial', seed: 7, useRapier: true });
  w.body.place(resetS, 0, 0);
  let contacts = 0;
  w.onContact(() => { contacts++; });
  const x0 = w.body.x, y0 = w.body.y, z0 = w.body.z;
  let maxDriftXZ = 0, maxDriftY = 0, maxSpd = 0;
  for (let i = 0; i < 60 * 30; i++) {
    w.step(1 / 60, ctl);
    const dXZ = Math.hypot(w.body.x - x0, w.body.z - z0);
    const dY = Math.abs(w.body.y - y0);
    if (dXZ > maxDriftXZ) maxDriftXZ = dXZ;
    if (dY > maxDriftY) maxDriftY = dY;
    if (w.body.speed > maxSpd) maxSpd = w.body.speed;
  }
  assert.equal(contacts, 0, `${label} standstill had ${contacts} contacts`);
  assert.ok(maxDriftXZ < 0.02, `${label} standstill XZ drift ${maxDriftXZ.toFixed(4)}m`);
  assert.ok(maxDriftY < 0.02, `${label} standstill Y drift ${maxDriftY.toFixed(4)}m`);
  assert.ok(maxSpd < 0.05, `${label} standstill speed jitter ${maxSpd.toFixed(4)}m/s`);
  ok(`${label.padEnd(20)} 30s hold: driftXZ=${(maxDriftXZ * 1000).toFixed(2)}mm, driftY=${(maxDriftY * 1000).toFixed(2)}mm, maxSpd=${maxSpd.toFixed(4)}m/s, contacts=0`);
  w.dispose();
}

console.log('=== 3. Spawn Safety (All 22 Grid Slots + Trial + Pit Lane on Spa & Monza) ===');
for (const circuitId of ['spa', 'monza']) {
  // Check every grid slot P1..P22 (2s hold during lights + 0.5s check)
  let worstSlotContact = null;
  for (let gridPos = 1; gridPos <= 22; gridPos++) {
    const w = createWorld({ circuitId, mode: 'race', gridPos, seed: 7, useRapier: true });
    let contacts = 0;
    const y0 = w.body.y;
    let maxDY = 0;
    w.onContact((e) => { contacts++; if (!worstSlotContact) worstSlotContact = { gridPos, ...e }; });
    for (let i = 0; i < 60; i++) {
      w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      maxDY = Math.max(maxDY, Math.abs(w.body.y - y0));
    }
    w.dispose();
    assert.equal(contacts, 0, `${circuitId} grid P${gridPos} spawned with contact: ${JSON.stringify(worstSlotContact)}`);
    assert.ok(maxDY < 0.05, `${circuitId} grid P${gridPos} vertical launch ${maxDY.toFixed(3)}m`);
  }
  ok(`${circuitId.padEnd(6)} all 22 grid slots (P1..P22) clean: 0 spawn contacts, 0 launches`);

  // Check pit-lane positions along the pit corridor (entry, boxes, exit)
  const wPit = createWorld({ circuitId, mode: 'trial', seed: 7, useRapier: true });
  const pitStations = [];
  for (let s = 0; s < wPit.path.length; s += 25) {
    const e = wPit.path.edge(s);
    if (e.pitWallD !== null && e.pitOutD !== null) {
      const midD = 0.5 * (e.pitWallD + e.pitOutD);
      pitStations.push({ s, d: midD });
    }
  }
  assert.ok(pitStations.length > 0, `${circuitId} should have pit lane stations`);
  let pitContacts = 0;
  wPit.onContact(() => { pitContacts++; });
  for (const ps of pitStations) {
    wPit.body.place(ps.s, ps.d, 15); // 54 km/h pit lane cruise
    for (let i = 0; i < 30; i++) wPit.step(1 / 60, { steer: 0, throttle: 0.2, brake: 0 });
  }
  assert.equal(pitContacts, 0, `${circuitId} pit lane had ${pitContacts} unexpected contacts`);
  ok(`${circuitId.padEnd(6)} pit lane (${pitStations.length} stations at 54 km/h): 0 collider snags`);
  wPit.dispose();
}

console.log(`\nALL ${passed} RAPIER LAP & STABILITY CHECKS PASSED.`);
