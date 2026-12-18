// Pure-logic & asset integrity unit tests for js/scenery/safetycar.js.
// Run: node tests/body_modeler-safetycar.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {
  createSafetyCar,
  computeLightbarState,
  createBrakeState,
  stepBrakeLightState,
  selectSafetyCarLod,
  SC_TYRE_RADIUS,
} from '../js/scenery/safetycar.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  const info = await fn();
  results.push(`ok  ${name}${info ? '  [' + info + ']' : ''}  (${Date.now() - t0} ms)`);
}

await test('lightbar state machine: off / amber wig-wag / waiting / green ending', () => {
  const off1 = computeLightbarState(null, 0.2, 0);
  const off2 = computeLightbarState({ type: 'vsc', out: true, s: 0, d: 0, v: 40 }, 0.2, 0);
  const off3 = computeLightbarState({ type: 'sc', out: false, s: 0, d: 0, v: 40 }, 0.2, 0);
  assert.equal(off1.mode, 'off');
  assert.equal(off2.mode, 'off');
  assert.equal(off3.mode, 'off');
  assert.deepEqual(off1.left, [0, 0, 0]);

  // Deployed amber wig-wag: left fires in first half-cycle, right fires in second half-cycle
  const scDep = { type: 'sc', out: true, ending: false, waiting: false, s: 100, d: 0, v: 50 };
  const tL = 0.05 / 1.65; // cyc = 0.05 -> left double-pulse ON, right OFF
  const tR = 0.55 / 1.65; // cyc = 0.55 -> right double-pulse ON, left OFF
  const bL = computeLightbarState(scDep, tL, 0);
  const bR = computeLightbarState(scDep, tR, 0);
  assert.equal(bL.mode, 'amber');
  assert.ok(bL.left[0] > 3.0 && bL.left[1] > 1.0 && bL.left[2] < 0.2, 'left bank must be FIA amber');
  assert.deepEqual(bL.right, [0, 0, 0], 'right bank must be off during left pulse');
  assert.deepEqual(bR.left, [0, 0, 0], 'left bank must be off during right pulse');
  assert.ok(bR.right[0] > 3.0 && bR.right[1] > 1.0, 'right bank must be FIA amber');

  // Waiting standby: synchronized amber
  const scWait = { type: 'sc', out: true, ending: false, waiting: true, s: 100, d: 0, v: 0 };
  const bW = computeLightbarState(scWait, 0.05 / 1.25, 0);
  assert.equal(bW.mode, 'waiting');
  assert.deepEqual(bW.left, bW.right, 'waiting standby flashes left & right together');
  assert.ok(bW.left[0] > 3.0);

  // Ending (wave-by / SC in this lap): amber OFF, vivid FIA emerald green ON
  const scEnd = { type: 'sc', out: true, ending: true, waiting: false, s: 100, d: 0, v: 55 };
  const bG = computeLightbarState(scEnd, tL, 0);
  assert.equal(bG.mode, 'green');
  assert.ok(bG.left[1] > 3.0 && bG.left[1] > bG.left[0] * 10, 'ending mode must be pure FIA green');
  assert.ok(bG.center[1] > 3.0 && bG.center[1] > bG.center[0] * 10, 'center bank must glow green');

  // Night boost increases emissive gain cleanly
  const bNight = computeLightbarState(scDep, tL, 1.0);
  assert.ok(bNight.left[0] > bL.left[0] * 1.4, 'night gain should boost lightbar radiance');
  return 'off/amber/waiting/green/night verified';
});

await test('brake lights: speed-derivative, 1x vs 16x invariance, pause freeze', () => {
  const sc = { type: 'sc', out: true, ending: false, waiting: false, s: 100, d: 0, v: 62 };

  // Constant cruise -> brake lights off
  const bCruise = createBrakeState();
  for (let i = 0; i < 30; i++) stepBrakeLightState(bCruise, sc, 1 / 60, { speed: 1, paused: false, snapT: i / 60 });
  assert.ok(bCruise.level < 0.02, `expected brake off on cruise, got ${bCruise.level}`);

  // Identical physical braking ramp (62 -> 24 m/s over 4 s sim time) at 1x vs 16x
  const b1x = createBrakeState();
  const b16x = createBrakeState();
  const dur = 4.0;
  for (let t = 0; t <= dur; t += 1 / 60) {
    const v = 62 - (38 * t) / dur;
    stepBrakeLightState(b1x, { ...sc, v }, 1 / 60, { speed: 1, paused: false, snapT: t });
  }
  const dt16 = 1 / 60;
  const steps16 = Math.round(dur / (dt16 * 16));
  for (let i = 0; i <= steps16; i++) {
    const t = Math.min(dur, i * dt16 * 16);
    const v = 62 - (38 * t) / dur;
    stepBrakeLightState(b16x, { ...sc, v }, dt16, { speed: 16, paused: false, snapT: t });
  }
  assert.ok(b1x.level > 0.85, `1x heavy braking should light brake lamps (got ${b1x.level})`);
  assert.ok(b16x.level > 0.85, `16x heavy braking should light brake lamps (got ${b16x.level})`);
  assert.ok(Math.abs(b1x.level - b16x.level) < 0.08, `1x (${b1x.level}) vs 16x (${b16x.level}) mismatch`);

  // Pause must freeze brake light & thermal state completely
  const snapBefore = { ...b1x };
  for (let i = 0; i < 20; i++) {
    stepBrakeLightState(b1x, { ...sc, v: 62 }, 1 / 60, { speed: 1, paused: true, snapT: dur + i });
  }
  assert.deepEqual(b1x, snapBefore, 'pause must freeze brake state');

  // Waiting / stationary holds brake lights illuminated
  const bStop = createBrakeState();
  for (let i = 0; i < 20; i++) {
    stepBrakeLightState(bStop, { ...sc, v: 0, waiting: true }, 1 / 30, { speed: 1, paused: false, snapT: i / 30 });
  }
  assert.ok(bStop.level > 0.75, 'stationary waiting SC must keep brake lights lit');
  return `1x=${b1x.level.toFixed(2)} 16x=${b16x.level.toFixed(2)} stop=${bStop.level.toFixed(2)}`;
});

await test('3-LOD selector: distance tiers, hysteresis band, telephoto scaling', () => {
  assert.equal(selectSafetyCarLod(0, 14, 46, 'high'), 0);
  assert.equal(selectSafetyCarLod(0, 80, 46, 'high'), 1);
  assert.equal(selectSafetyCarLod(0, 210, 46, 'high'), 2);

  // Hysteresis around high lod0=42m (eff at 46deg ~ dist * 1.011):
  // Moving out: 44m stays LOD0; 50m switches to LOD1
  assert.equal(selectSafetyCarLod(0, 44, 46, 'high'), 0, 'hysteresis must hold LOD0 near threshold');
  assert.equal(selectSafetyCarLod(0, 50, 46, 'high'), 1, 'should switch to LOD1 past hysteresis band');
  // Moving back in: 40m stays LOD1; 34m returns to LOD0
  assert.equal(selectSafetyCarLod(1, 40, 46, 'high'), 1, 'hysteresis must hold LOD1 near threshold');
  assert.equal(selectSafetyCarLod(1, 34, 46, 'high'), 0, 'should return to LOD0 inside hysteresis band');

  // Telephoto TV lens (18 deg) keeps higher detail at 65m than wide lens (65 deg)
  assert.equal(selectSafetyCarLod(0, 65, 18, 'high'), 0, 'telephoto TV shot at 65m stays LOD0');
  assert.equal(selectSafetyCarLod(0, 65, 65, 'high'), 1, 'wide lens at 65m steps down to LOD1');

  // Low tier drops detail earlier than high tier
  assert.equal(selectSafetyCarLod(0, 28, 46, 'low'), 1);
  assert.equal(selectSafetyCarLod(0, 28, 46, 'high'), 0);
  return 'LOD0/1/2 + hysteresis + lens/tier scaling verified';
});

await test('meshopt GLB artifact exists, under 1.5 MiB, valid glTF with all 5 named meshes', () => {
  const glbPath = path.join(ROOT, 'assets/models/parts/safetycar.glb');
  assert.ok(fs.existsSync(glbPath), 'assets/models/parts/safetycar.glb missing');
  const buf = fs.readFileSync(glbPath);
  assert.ok(buf.byteLength > 20_000 && buf.byteLength < 1.5 * 1024 * 1024, `GLB byte size out of budget: ${buf.byteLength}`);
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'glTF', 'invalid GLB header magic');
  const jsonLen = buf.readUInt32LE(12);
  const jsonChunk = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const meshNames = (jsonChunk.meshes || []).map(m => m.name);
  for (const reqName of ['SC_Body_LOD0', 'SC_Wheel_LOD0', 'SC_Body_LOD1', 'SC_Wheel_LOD1', 'SC_Merged_LOD2']) {
    assert.ok(meshNames.includes(reqName), `missing mesh ${reqName} in GLB (found: ${meshNames.join(', ')})`);
  }
  const exts = jsonChunk.extensionsUsed || [];
  assert.ok(exts.includes('EXT_meshopt_compression'), 'GLB must use EXT_meshopt_compression');
  for (const m of jsonChunk.meshes) {
    assert.equal(m.primitives.length, 1, `${m.name} must have exactly 1 primitive (1 draw call)`);
    assert.ok(m.primitives[0].attributes.COLOR_0 !== undefined, `${m.name} missing COLOR_0 attribute`);
    assert.ok(m.primitives[0].attributes.TEXCOORD_0 !== undefined, `${m.name} missing TEXCOORD_0 attribute`);
  }
  return `${buf.byteLength} bytes (${(buf.byteLength / 1024).toFixed(1)} KiB), 5 single-prim meshopt meshes`;
});

await test('headless createSafetyCar: interface, draw-call counts, 16x & pause stability, dispose', async () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.5, 5000);
  camera.position.set(0, 4, -12);
  camera.updateMatrixWorld(true);
  const L = 5000;
  const mockPath = {
    len: L,
    wrap: (s) => ((s % L) + L) % L,
    delta: (a, b) => { let d = ((b - a + L / 2) % L + L) % L - L / 2; return d; },
    at: (s, out = {}) => { out.x = 0; out.y = 0; out.z = s; out.nx = 1; out.nz = 0; out.h = 0; out.slope = 0; out.k = 0.004; return out; },
  };
  const sc = await createSafetyCar({ scene, path: mockPath, camera, quality: 'high', isNight: false });
  assert.ok(sc.group && sc.group.isObject3D, 'group exposed');
  assert.equal(sc.group.visible, false, 'hidden before deployment');

  // Deploy in daylight close to camera -> LOD0 (2 draw calls, beams hidden)
  sc.update(1 / 60, { t: 10, sc: { type: 'sc', out: true, ending: false, waiting: false, s: 0, d: 0, v: 52 }, weather: { rain: 0, wetness: 0 } }, { speed: 1, paused: false });
  let st = sc.getStats();
  assert.equal(st.visible, true);
  assert.equal(st.lod, 0);
  assert.equal(st.drawCalls, 2, 'LOD0 daylight must be exactly 2 draw calls');
  assert.equal(st.beamsVisible, false, 'daylight beams must stay hidden');

  // Force LOD1 (2 draw calls) & LOD2 (1 draw call)
  sc.setLOD(1);
  assert.equal(sc.getStats().drawCalls, 2, 'LOD1 daylight must be 2 draw calls');
  sc.setLOD(2);
  assert.equal(sc.getStats().drawCalls, 1, 'LOD2 must be exactly 1 draw call');
  sc.setLOD(-1);

  // Far TV shot at 220m switches automatically to LOD2 (1 draw call)
  camera.position.set(0, 24, -220);
  camera.updateMatrixWorld(true);
  sc.update(1 / 60, { t: 10.02, sc: { type: 'sc', out: true, ending: false, waiting: false, s: 1, d: 0, v: 52 } }, { speed: 1, paused: false });
  assert.equal(sc.getStats().lod, 2, '220m shot must auto-select LOD2');
  assert.equal(sc.getStats().drawCalls, 1, 'far LOD2 must be 1 draw call');

  // Stable at 16x over 120 frames (finite coords, wheel spin advances cleanly)
  camera.position.set(0, 4, -12);
  camera.updateMatrixWorld(true);
  for (let i = 1; i <= 120; i++) {
    const t = 10 + i * (16 / 60);
    const s = (t - 10) * 52;
    sc.update(1 / 60, { t, sc: { type: 'sc', out: true, ending: i > 90, waiting: false, s, d: 0.4, v: 52 } }, { speed: 16, paused: false });
  }
  assert.ok(Number.isFinite(sc.group.position.x) && Number.isFinite(sc.group.position.z));
  assert.ok(sc.state.wheelSpin > (120 * (16 / 60) * 52) / SC_TYRE_RADIUS * 0.8);
  assert.equal(sc.getStats().lightMode, 'green', 'sc.ending switches lightbar to green');

  // Pause freeze
  const posSnap = sc.group.position.toArray();
  const spinSnap = sc.state.wheelSpin;
  const clkSnap = sc.state.clock;
  sc.update(1 / 60, { t: 50, sc: { type: 'sc', out: true, ending: true, waiting: false, s: 2500, d: 0, v: 52 } }, { speed: 16, paused: true });
  assert.deepEqual(sc.group.position.toArray(), posSnap, 'pause must freeze position');
  assert.equal(sc.state.wheelSpin, spinSnap, 'pause must freeze wheel rotation');
  assert.equal(sc.state.clock, clkSnap, 'pause must freeze lightbar clock');

  // Night mode turns on beams at LOD0
  const scNight = await createSafetyCar({ scene, path: mockPath, camera, quality: 'high', isNight: true });
  scNight.update(1 / 60, { t: 1, sc: { type: 'sc', out: true, ending: false, waiting: false, s: 0, d: 0, v: 45 } }, { speed: 1, paused: false });
  assert.equal(scNight.getStats().beamsVisible, true, 'night mode must activate headlight beams');

  sc.dispose();
  scNight.dispose();
  assert.equal(scene.children.filter(c => c.name === 'safety-car').length, 0, 'dispose removes group from scene');
  return 'LOD0=2dc LOD1=2dc LOD2=1dc, 16x & pause & night & dispose verified';
});

await test('platform rules: zero forbidden APIs or OEM names in js/scenery/safetycar.js', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js/scenery/safetycar.js'), 'utf8');
  const forbidden = [
    'local' + 'Storage',
    'session' + 'Storage',
    'indexed' + 'DB',
    'document.' + 'cookie',
    'requestPointer' + 'Lock',
    'requestFull' + 'screen',
    'navigator.' + 'gpu',
    'mercedes',
    'aston martin',
    'porsche',
    'ferrari',
    'mclaren',
  ];
  const lower = src.toLowerCase();
  for (const bad of forbidden) {
    assert.ok(!lower.includes(bad.toLowerCase()), `forbidden token found in safetycar.js: ${bad}`);
  }
  return 'clean';
});

for (const r of results) console.log(r);
console.log(`PASS tests/body_modeler-safetycar.mjs (${results.length} tests)`);
