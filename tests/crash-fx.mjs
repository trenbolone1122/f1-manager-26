// Regression tests for crash FX in js/drive/fx.js:
//   1. Debris shrink curve: freshly spawned physics debris (life=0) renders at full scale (~1.0),
//      holds full scale through mid-life, and shrinks cleanly only in the final 18% of maxLife.
//   2. Livery tinting: front_wing and rear_wing debris receive the player team's livery RGB,
//      while raw carbon shards stay dark graphite.
//   3. Single contact burst per Rapier impact: emitting both 'contact' and 'hit' (with e.contact)
//      fires spawnContactBurst exactly once; legacy non-Rapier 'hit' (without e.contact) still works.
//   4. Onboard camera cooldown clock advances even when exhaust heat haze is hidden.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createDriveFX } from '../js/drive/fx.js';
import { teamById } from '../js/data/season.js';

// Minimal headless canvas shim for Three.js procedural FX textures
if (typeof globalThis.document === 'undefined') {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const ctx2d = new Proxy({
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1,
    createLinearGradient: () => grad, createRadialGradient: () => grad,
    getImageData: (_x, _y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop,
  }, { get(t, k) { return k in t ? t[k] : noop; } });
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') return { width: 256, height: 256, getContext: () => ctx2d, style: {} };
      return { style: {} };
    },
  };
}

let passed = 0;
function ok(msg) { passed++; console.log(`  PASS  ${msg}`); }

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.2, 5000);
camera.position.set(0, 2, -6);
camera.lookAt(0, 0.5, 0);
camera.updateMatrixWorld();

const teamId = 'mclaren';
const expectedCol = new THREE.Color(teamById[teamId].color);

const fakeWorld = {
  body: {
    x: 0, y: 0, z: 0, h: 0, vx: 0, vz: 25, speed: 25, throttle: 0.5, brake: 0, rpm: 0.6,
    teamId,
    damage: 0, damageFront: 0, damageRear: 0, damageFloor: 0, damageBody: 0,
    damageWheels: [0, 0, 0, 0], detachedParts: [],
    wheelSlip: [0, 0, 0, 0], wheelSurf: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
    wheelSpin: [0, 0, 0, 0],
    plankSpark: 0, brakeGlowMax: 0, lockup: 0, wheelspin: 0,
  },
  debris: [],
  cars: [],
  path: null,
};

const fx = createDriveFX({
  scene,
  camera,
  renderer: null,
  world: fakeWorld,
  quality: 'high',
  isNight: false,
  list: [],
  player: { teamId, hidden: true },
  track: null,
});

const dbMesh = scene.getObjectByName('fx-solid-debris');
assert.ok(dbMesh, 'fx-solid-debris InstancedMesh must exist in scene');

const mat = new THREE.Matrix4();
const pos = new THREE.Vector3();
const quat = new THREE.Quaternion();
const scale = new THREE.Vector3();
const col = new THREE.Color();

// --- 1. Debris shrink curve (life counts 0 -> maxLife) ---
{
  fakeWorld.debris = [
    { kind: 'front_wing', part: 'front_wing', pos: [0, 0.5, 5], quat: [0, 0, 0, 1], half: [0.85, 0.10, 0.35], life: 0.0, maxLife: 5.5 },
    { kind: 'rear_wing',  part: 'rear_wing',  pos: [2, 0.5, 5], quat: [0, 0, 0, 1], half: [0.55, 0.25, 0.25], life: 2.75, maxLife: 5.5 },
    { kind: 'carbon',     part: 'shard',      pos: [4, 0.5, 5], quat: [0, 0, 0, 1], half: [0.20, 0.05, 0.20], life: 5.0, maxLife: 5.5 },
    { kind: 'carbon',     part: 'shard',      pos: [6, 0.5, 5], quat: [0, 0, 0, 1], half: [0.20, 0.05, 0.20], life: 5.49, maxLife: 5.5 },
  ];
  fx.update(1 / 60, { camera, camName: 'chase', wet: 0 });

  // First 3 should be visible (fourth is at 99.8% ageFrac, shrink < 0.01 -> culled)
  assert.equal(dbMesh.count, 3, `expected 3 visible debris instances (4th faded out), got ${dbMesh.count}`);

  // Instance 0 (life=0): MUST be full scale (2 * half = [1.70, 0.20, 0.70])
  dbMesh.getMatrixAt(0, mat);
  mat.decompose(pos, quat, scale);
  assert.ok(Math.abs(scale.x - 1.70) < 0.01 && Math.abs(scale.y - 0.20) < 0.01 && Math.abs(scale.z - 0.70) < 0.01,
    `fresh front_wing (life=0) must spawn at full scale [1.70,0.20,0.70], got [${scale.x.toFixed(3)},${scale.y.toFixed(3)},${scale.z.toFixed(3)}]`);

  // Instance 1 (mid-life 50%): MUST still be full scale ([1.10, 0.50, 0.50])
  dbMesh.getMatrixAt(1, mat);
  mat.decompose(pos, quat, scale);
  assert.ok(Math.abs(scale.x - 1.10) < 0.01 && Math.abs(scale.y - 0.50) < 0.01,
    `mid-life rear_wing must stay at full scale [1.10,0.50,0.50], got [${scale.x.toFixed(3)},${scale.y.toFixed(3)}]`);

  // Instance 2 (90.9% ageFrac, inside final 18%): MUST be partially shrunk (~0.5x of 0.40 -> ~0.20)
  dbMesh.getMatrixAt(2, mat);
  mat.decompose(pos, quat, scale);
  assert.ok(scale.x > 0.12 && scale.x < 0.28,
    `expiring shard at 91% age must shrink partway (0.12..0.28), got ${scale.x.toFixed(3)}`);

  ok(`debris shrink curve verified: life=0 -> 100% scale, mid-life -> 100%, 91% age -> ${(scale.x / 0.40 * 100).toFixed(0)}%, 99.8% -> culled`);
}

// --- 2. Wing livery tinting ---
{
  dbMesh.getColorAt(0, col);
  const dFw = Math.hypot(col.r - expectedCol.r, col.g - expectedCol.g, col.b - expectedCol.b);
  assert.ok(dFw < 0.02, `front_wing debris must carry team livery RGB (${expectedCol.r.toFixed(2)},${expectedCol.g.toFixed(2)},${expectedCol.b.toFixed(2)}), got (${col.r.toFixed(2)},${col.g.toFixed(2)},${col.b.toFixed(2)})`);

  dbMesh.getColorAt(1, col);
  const dRw = Math.hypot(col.r - expectedCol.r, col.g - expectedCol.g, col.b - expectedCol.b);
  assert.ok(dRw < 0.02, `rear_wing debris must carry team livery RGB, got (${col.r.toFixed(2)},${col.g.toFixed(2)},${col.b.toFixed(2)})`);

  dbMesh.getColorAt(2, col);
  assert.ok(col.r < 0.12 && col.g < 0.12 && col.b < 0.14,
    `raw carbon shard must stay dark graphite, got (${col.r.toFixed(2)},${col.g.toFixed(2)},${col.b.toFixed(2)})`);

  ok('front_wing and rear_wing debris inherit team livery tint; raw carbon shards stay dark graphite');
}

// --- 3. Single contact burst per Rapier impact (no double-fire on 'contact' + 'hit') ---
{
  const hitsBefore = fx.stats().hits;
  const contactEv = {
    type: 'contact',
    point: [0, 0.4, 2.5],
    normal: [0, 0, -1],
    speed: 22,
    scrapeSpeed: 2,
    scraping: false,
    damageDelta: 0.25,
    kind: 'armco',
    detached: null,
  };
  // World.js emits 'contact' and then 'hit' carrying contact: ev on the exact same tick
  fx.event(contactEv);
  fx.event({ type: 'hit', strength: 22, x: 0, y: 0, z: 2.5, kind: 'armco', contact: contactEv });
  const hitsAfterRapier = fx.stats().hits;
  assert.equal(hitsAfterRapier - hitsBefore, 1,
    `Rapier contact + paired hit(e.contact) must fire spawnContactBurst exactly once, got ${hitsAfterRapier - hitsBefore}`);

  // Advance clock > 0.24s in cockpit mode (verifies heatClock ticks even when onboard)
  for (let i = 0; i < 20; i++) fx.update(1 / 60, { camera, camName: 'cockpit', wet: 0 });

  // Legacy non-Rapier 'hit' (no e.contact) must still fire once
  fx.event({ type: 'hit', strength: 12, x: 0, y: 0, z: 2.5, kind: 'wall' });
  const hitsAfterLegacy = fx.stats().hits;
  assert.equal(hitsAfterLegacy - hitsAfterRapier, 1,
    `legacy hit without e.contact must fire once after cooldown, got ${hitsAfterLegacy - hitsAfterRapier}`);

  // Immediate duplicate legacy 'hit' within cooldown must be throttled
  fx.event({ type: 'hit', strength: 12, x: 0, y: 0, z: 2.5, kind: 'wall' });
  assert.equal(fx.stats().hits, hitsAfterLegacy, 'duplicate legacy hit inside 0.24s cooldown must be ignored');

  ok('contact + paired hit fires spawnContactBurst once; legacy hit fires once with onboard cooldown active');
}

// --- 4. Step 4B: Tarmac skid & crash scuff ring buffer (single draw call) ---
{
  const skidMesh = scene.getObjectByName('fx-tarmac-skids');
  assert.ok(skidMesh && skidMesh.isMesh, 'fx-tarmac-skids single ring-buffered mesh must exist');

  fx.event({ type: 'reset' });
  fx.update(1 / 60, { camera, camName: 'chase', wet: 0 });
  assert.equal(fx.stats().skids, 0, 'skid count must reset to 0 on reset event');
  assert.equal(skidMesh.visible, false, 'skid mesh must be hidden when count is 0');

  // Heavy crash contact stamps tarmac scuff quads
  fx.event({
    type: 'contact',
    point: [0, 0.3, 4.0],
    normal: [0, 0, -1],
    speed: 26,
    scrapeSpeed: 10,
    scraping: false,
    damageDelta: 0.35,
    kind: 'armco',
    detached: 'front_wing',
  });
  fx.update(1 / 60, { camera, camName: 'chase', wet: 0 });
  const crashSkids = fx.stats().skids;
  assert.ok(crashSkids >= 2 && skidMesh.visible, `hard crash must stamp scuff quads, got skids=${crashSkids}`);
  assert.equal(skidMesh.geometry.drawRange.count, crashSkids * 6, 'skid drawRange must equal skids * 6 indices');

  // Verify reset clears all skid quads cleanly
  fx.event({ type: 'reset' });
  assert.equal(fx.stats().skids, 0, 'reset must clear skids back to 0');
  assert.equal(skidMesh.geometry.drawRange.count, 0, 'reset must zero skid drawRange');
  ok(`tarmac skid/scuff ring buffer verified: crash stamped ${crashSkids} quads in 1 draw call, reset cleared cleanly`);
}

// --- 5. Step 4B: Pooled impact flash PointLight ---
{
  const flash = scene.getObjectByName('fx-impact-flash');
  assert.ok(flash && flash.isPointLight, 'fx-impact-flash pooled PointLight must exist');
  fx.event({ type: 'reset' });
  assert.equal(flash.intensity, 0, 'impact flash must start at intensity 0');

  // Mild contact (< 10 m/s, no detach) should NOT flash
  fx.event({ type: 'contact', point: [0, 0.4, 2], normal: [0, 0, -1], speed: 6.5, scrapeSpeed: 1, scraping: false, damageDelta: 0.04, kind: 'armco', detached: null });
  assert.equal(flash.intensity, 0, 'mild impact (<10 m/s) must not trigger impact flash');

  // Heavy impact (> 10 m/s) fires peak flash intensity, then decays cleanly to 0 within 0.5 s
  fx.event({ type: 'contact', point: [1, 0.5, 3], normal: [0, 0, -1], speed: 28, scrapeSpeed: 2, scraping: false, damageDelta: 0.40, kind: 'armco', detached: null });
  const peak = flash.intensity;
  assert.ok(peak >= 8.0 && peak <= 14.0, `heavy impact flash peak expected 8..14, got ${peak.toFixed(2)}`);
  for (let i = 0; i < 36; i++) fx.update(1 / 60, { camera, camName: 'chase', wet: 0 });
  assert.equal(flash.intensity, 0, `impact flash must decay to 0 within 0.6s, got ${flash.intensity}`);
  ok(`impact flash PointLight verified: mild=0, heavy peak=${peak.toFixed(2)}, decayed to 0 in <0.6s`);
}

// --- 6. Step 4B: Near-camera smoke fade & screen-coverage overdraw guard ---
{
  fx.event({ type: 'reset' });
  camera.position.set(0, 1.4, -2.0);
  camera.lookAt(0, 0.8, 4.0);
  camera.updateMatrixWorld();

  // Trigger multiple bursts right in front of the camera to stress screen coverage
  for (let b = 0; b < 8; b++) {
    for (let t = 0; t < 16; t++) fx.update(1 / 60, { camera, camName: 'chase', wet: 0 });
    fx.event({
      type: 'contact',
      point: [0, 0.6, 0.5], // 2.5 m ahead of camera
      normal: [0, 0, -1],
      speed: 32,
      scrapeSpeed: 2,
      scraping: false,
      damageDelta: 0.5,
      kind: 'car',
      detached: null,
    });
  }
  fx.update(1 / 60, { camera, camName: 'chase', wet: 0 });
  const st = fx.stats();
  assert.ok(st.puffs > 0, `expected live crash puffs, got ${st.puffs}`);
  assert.ok(st.smokeCoverage <= 3.01, `smoke screen coverage must be capped <= 3.0, got ${st.smokeCoverage}`);
  ok(`smoke near-fade & coverage guard verified: livePuffs=${st.puffs}, cappedCoverage=${st.smokeCoverage.toFixed(2)} <= 3.00`);
}

fx.dispose();
console.log(`\nALL ${passed} CRASH FX REGRESSION CHECKS PASSED.`);
