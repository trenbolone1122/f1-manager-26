// Pure-logic unit tests for watch-mode stage helpers, WatchFX (sim-time scaling, pause freeze, 16x stability,
// staged crash smoke and tyre marks), and the TV director's cockpit onboard camera.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWatchFX, resolveFlagPanelMode } from '../js/race/watchfx.js';
import {
  createDirector,
  buildTrackCams,
  CAMERA_MODES,
  validateCamHeight,
  buildAnalyticRefinerWorld,
  buildTreeGrid,
  evaluateCamTreeClearance,
  heliRayCanopyScore,
  shouldCutToIncident,
  springSet,
  springStep,
  TRACKSIDE_CLEARANCE,
} from '../js/race/director.js';
import {
  resolveCarSteer,
  enforceVisualSpacing,
  normalizeTyreTempC,
  CAR_FOOTPRINT,
  SC_FOOTPRINT,
  obbOverlap2D,
  computeTrackBounds,
  applySmoothWallCorridor,
  createCarSeparator,
  buildCrashDamageState,
  resetCarHistory,
  pushCarHistory,
  evalCarHistory,
} from '../js/race/view.js';
import { createDamageUniforms, packDamageState } from '../js/drive/look/damage.js';
import { prepareRigSuitUv1, prepareExtSuitUv1 } from '../js/drive/look/livery-suit.js';
import { getTrack, CIRCUIT_MODULES } from '../js/race/tracks.js';
import { createRace, config as raceConfig } from './fm_race_engineer-helpers.mjs';
import { CAMERAS as DRIVE_CAMERAS } from '../js/drive/view.js';
import { wrapCockpitDownClamp, L_WORLD, L_NEAR, CK, FALLBACK_TIER } from '../js/race/stage.js';
import { TrackPath } from '../js/trackpath.js';
import { circuitById } from '../js/circuits/index.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('PASS', name);
}

const spa = await circuitById.spa.load();
const path = new TrackPath(spa);

test('stage constants and wrapCockpitDownClamp clone vs shared idempotency', () => {
  assert.equal(L_WORLD, 0);
  assert.equal(L_NEAR, 1);
  assert.deepEqual(CK.eye, [0, 0.74, 0.30]);
  assert.ok(FALLBACK_TIER.low && FALLBACK_TIER.med && FALLBACK_TIER.high);

  const uClamp = { value: 0 }, uFloor = { value: 0.7 };
  const paintMat = new THREE.MeshStandardMaterial({ name: 'look-paint-body', color: 0xcc0000 });
  const mirrorMat = new THREE.MeshStandardMaterial({ name: 'mirror_glass', color: 0xffffff });
  const grp = new THREE.Group();
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), paintMat);
  const mirrorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mirrorMat);
  mirrorMesh.name = 'MirrorGlass_L';
  grp.add(bodyMesh, mirrorMesh);

  // Clone mode (drive): leaves source material untouched and returns cloned material on mesh
  const clonedHandle = wrapCockpitDownClamp(grp, uClamp, uFloor, { clone: true });
  assert.notEqual(bodyMesh.material, paintMat);
  assert.equal(bodyMesh.material.userData._ckDownClampWrapped, true);
  assert.equal(paintMat.userData._ckDownClampWrapped, undefined);
  assert.equal(mirrorMesh.material, mirrorMat);
  clonedHandle.dispose();

  // Shared mode (watch): wraps in place once, idempotent on second call
  const sharedGrp = new THREE.Group();
  const sharedMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), paintMat);
  sharedGrp.add(sharedMesh);
  wrapCockpitDownClamp(sharedGrp, uClamp, uFloor, { clone: false });
  assert.equal(sharedMesh.material, paintMat);
  assert.equal(paintMat.userData._ckDownClampWrapped, true);
  const key1 = paintMat.customProgramCacheKey();
  wrapCockpitDownClamp(sharedGrp, uClamp, uFloor, { clone: false });
  assert.equal(paintMat.customProgramCacheKey(), key1);
  paintMat.dispose();
  mirrorMat.dispose();
  bodyMesh.geometry.dispose();
  mirrorMesh.geometry.dispose();
  sharedMesh.geometry.dispose();
});

test('watchfx emits staged crash/mechanical smoke and tyre skids, freezes on pause, stays finite at 16x', () => {
  const scene = new THREE.Scene();
  const fx = createWatchFX({ scene, path, quality: 'high' });
  const a = path.at(400, {});
  const cars = [
    { id: 'c1', x: a.x, y: a.y, z: a.z, h: a.h, v: 0, out: true, hidden: false, smokeKind: 'crash', damage: 0.85, brake: 0, yaw: 0, inPit: false, garage: false },
    { id: 'c2', x: a.x + 8, y: a.y, z: a.z, h: a.h, v: 55, out: false, hidden: false, smokeKind: null, damage: 0, brake: 0.9, yaw: 0.18, inPit: false, garage: false },
    { id: 'c3', x: a.x + 16, y: a.y, z: a.z, h: a.h, v: 0, out: true, hidden: false, smokeKind: 'mech', damage: 0.25, brake: 0, yaw: 0, inPit: false, garage: false },
  ];

  // Advance simulation time: smoke and skids must populate
  for (let i = 0; i < 20; i++) {
    cars[1].x += 2.5;
    fx.update(0.05, { cars, paused: false, speed: 1 });
  }
  const s1 = fx.stats();
  assert.ok(s1.smokeActive > 0, 'expected active smoke puffs on retired cars');
  assert.ok(s1.skidActive > 0, 'expected tyre skid marks on hard-braking/sliding car');

  // Snapshot instance matrices and verify complete freeze on pause
  const smokeMesh = fx.group.children[0];
  const before = Float32Array.from(smokeMesh.instanceMatrix.array.slice(0, 64));
  for (let i = 0; i < 10; i++) fx.update(0.05, { cars, paused: true, speed: 16 });
  const afterPause = smokeMesh.instanceMatrix.array.slice(0, 64);
  for (let i = 0; i < 64; i++) assert.equal(afterPause[i], before[i], 'smoke must freeze identically while paused');

  // 16x speed stress: bounded counts and zero NaN matrices
  for (let i = 0; i < 40; i++) {
    cars[1].x += 4.0;
    fx.update(0.05, { cars, paused: false, speed: 16 });
  }
  const s16 = fx.stats();
  assert.ok(s16.smokeActive <= s16.smokeMax && s16.skidActive <= s16.skidMax);
  for (let i = 0; i < smokeMesh.count * 16; i++) {
    assert.ok(Number.isFinite(smokeMesh.instanceMatrix.array[i]), 'smoke matrix must remain finite at 16x');
  }

  // Low quality tier shrinks particle budgets
  fx.setQuality('low');
  fx.update(0.05, { cars, paused: false, speed: 1 });
  assert.ok(fx.stats().smokeMax < s16.smokeMax, 'low tier must cut smoke budget');

  fx.clear();
  assert.equal(fx.stats().smokeActive, 0);
  assert.equal(fx.stats().skidActive, 0);
  fx.dispose();
});

test('director cockpit onboard mounts in car chassis space and all 6 modes produce valid cameras', () => {
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 9000);
  const makeMockCar = (id, s, d, v) => {
    const group = new THREE.Group();
    const chassis = new THREE.Group();
    group.add(chassis);
    const a = path.at(s, {});
    const x = a.x + a.nx * d, y = a.y, z = a.z + a.nz * d;
    group.position.set(x, y, z);
    group.rotation.set(0, a.h, 0);
    group.updateMatrixWorld(true);
    const tcam = new THREE.Object3D(); tcam.position.set(0, 1.05, -0.3); tcam.userData.fov = 66;
    chassis.add(tcam);
    return {
      id, teamId: 'ferrari', x, y, z, h: a.h, s, d, v, k: a.k, acc: 0, steer: 0.12,
      pos: 1, interval: 0, inPit: false, pitPhase: null, out: false, hidden: false, isPlayer: true,
      car: { group, chassis, anchors: { tcam, nose: tcam } },
    };
  };
  const cars = [makeMockCar('leclerc', 500, 0, 72), makeMockCar('hamilton', 480, 1.5, 71)];
  const director = createDirector({ camera, path, scenery: {}, cars, teamIndex: () => 0, playerIds: ['leclerc', 'hamilton'] });

  // Test cockpit onboard
  director.setFocus('leclerc');
  director.setCamera('onboard');
  director.update(0.016, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
  assert.equal(director.shot.type, 'onboard');
  assert.equal(director.shot.onboard, true);
  assert.equal(director.shot.kind, 'cockpit');
  // Camera should sit within 1.1m of car origin (eye at [0, 0.75, 0.24]) with un-stretched FOV <= 54 deg
  const distToCar = Math.hypot(camera.position.x - cars[0].x, camera.position.y - cars[0].y, camera.position.z - cars[0].z);
  assert.ok(distToCar > 0.6 && distToCar < 1.05, `expected cockpit eye near chassis, got ${distToCar.toFixed(3)}m`);
  assert.ok(camera.fov >= 48 && camera.fov <= 54, `expected cockpit FOV 48..54, got ${camera.fov}`);

  // Verify pause freezes cockpit head motion
  const camPosPaused = camera.position.clone();
  const camQuatPaused = camera.quaternion.clone();
  director.update(0.05, { phase: 'racing', lights: 0, speed: 16, paused: true, lap: 1, totalLaps: 10 });
  assert.ok(camera.position.distanceTo(camPosPaused) < 1e-6, 'cockpit camera must freeze on pause');
  assert.ok(camera.quaternion.angleTo(camQuatPaused) < 1e-6, 'cockpit rotation must freeze on pause');

  // Verify all 6 camera modes produce finite transforms and mode/camera aliases stay in sync
  for (const mode of CAMERA_MODES) {
    director.setCamera(mode);
    assert.equal(director.camera, mode);
    assert.equal(director.mode, mode);
    director.update(0.032, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
    assert.ok(Number.isFinite(camera.position.x) && Number.isFinite(camera.position.y) && Number.isFinite(camera.position.z), `${mode} pos finite`);
    assert.ok(camera.fov > 1 && camera.fov <= 105, `${mode} fov valid (${camera.fov})`);
  }

  // Verify grid opener beats sit cleanly over tarmac (high 3/4 then low head-on) with zero verge drop
  director.setCamera('auto');
  director.setFocus(null);
  director.update(0.016, { phase: 'grid', lights: 0, speed: 1, paused: false, lap: 0, totalLaps: 10 });
  assert.equal(director.shot.type, 'grid');
  const gA = path.at(path.project(camera.position.x, camera.position.z, 5, {}).s, {});
  assert.ok(camera.position.y - gA.y >= 4.5, `expected high 3/4 grid opener >= 4.5m, got ${(camera.position.y - gA.y).toFixed(2)}m`);
  director.update(9.0, { phase: 'grid', lights: 0, speed: 1, paused: false, lap: 0, totalLaps: 10 });
  const gB = path.at(path.project(camera.position.x, camera.position.z, 5, {}).s, {});
  assert.ok(camera.position.y - gB.y >= 1.8 && camera.position.y - gB.y <= 2.6, `expected low head-on beat ~2.05m, got ${(camera.position.y - gB.y).toFixed(2)}m`);
});

test('validateCamHeight clears verge foliage on permanent and street circuits', () => {
  assert.ok(validateCamHeight(1.6, 11.0, 6.5, { walls: false, tunnel: false }) >= 4.4);
  assert.ok(validateCamHeight(2.0, 7.5, 6.5, { walls: false, tunnel: false }) >= 3.8);
  assert.ok(validateCamHeight(1.5, 8.0, 6.0, { walls: true, tunnel: false }) >= 3.6);
  assert.ok(validateCamHeight(1.8, 7.0, 6.0, { walls: false, tunnel: true }) >= 2.2);
  assert.equal(validateCamHeight(6.5, 11.0, 6.5, { walls: false, tunnel: false }), 6.5);
});

test('resolveCarSteer scales normalized snapshot steer to road-wheel radians and smooths cleanly', () => {
  // Full normalized right input (-1.0) on La Source entry should stay well inside [-0.24..0.24]
  const sMax = resolveCarSteer({ steerIn: -1.0, k: -0.025, d: 0, prevSteer: 0, dt: 0 });
  assert.ok(sMax < 0 && sMax >= -0.24, `expected bounded right wheel rad, got ${sMax}`);
  // Straight road with gentle lane change (+0.15 left): modest road-wheel angle (<0.05 rad)
  const sMild = resolveCarSteer({ steerIn: 0.15, k: 0, d: 0, prevSteer: 0, dt: 0 });
  assert.ok(sMild > 0 && sMild < 0.05, `expected gentle left wheel rad, got ${sMild}`);
  // Smoothing approaches target monotonically without jumping in one frame
  const sStep = resolveCarSteer({ steerIn: 1.0, k: 0.03, d: 0, prevSteer: 0, dt: 0.016 });
  assert.ok(sStep > 0 && sStep < 0.06, `expected smoothed single-frame step, got ${sStep}`);
});

test('enforceVisualSpacing separates bunched cars lateral-first within track width with zero OBB overlap', () => {
  const bunched = [
    { id: 'a', pos: 1, s: 100, d: 0.0, out: false, hidden: false, inPit: false },
    { id: 'b', pos: 2, s: 98.0, d: 0.3, out: false, hidden: false, inPit: false },
    { id: 'c', pos: 3, s: 95.5, d: -0.2, out: false, hidden: false, inPit: false },
    { id: 'side', pos: 4, s: 100.0, d: 3.2, out: false, hidden: false, inPit: false },
  ];
  const adj = enforceVisualSpacing(bunched, path);
  assert.ok(adj >= 2, 'expected overlapping bunched cars to be separated');
  // Check exact 2D OBB overlap across all pairs is 0.000 m
  const poses = bunched.map(c => {
    const a = path.at(c.s, {});
    return { x: a.x + a.nx * c.d, z: a.z + a.nz * c.d, h: a.h };
  });
  for (let i = 0; i < poses.length; i++) {
    for (let j = i + 1; j < poses.length; j++) {
      const ov = obbOverlap2D(
        poses[i].x, poses[i].z, poses[i].h, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ,
        poses[j].x, poses[j].z, poses[j].h, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ,
      );
      assert.equal(ov, 0, `expected 0 OBB overlap between ${bunched[i].id} and ${bunched[j].id}, got ${ov}`);
    }
  }
  assert.equal(bunched[3].s, 100.0, 'already-clear side-by-side car must remain untouched');
});

test('normalizeTyreTempC and resolveFlagPanelMode cover all telemetry & flag states', () => {
  assert.equal(normalizeTyreTempC(0.8), 93);
  assert.equal(normalizeTyreTempC(98), 98);
  assert.equal(resolveFlagPanelMode({ flag: 'green', phase: 'grid' }), 'off');
  assert.equal(resolveFlagPanelMode({ flag: 'green', phase: 'racing' }), 'green');
  assert.equal(resolveFlagPanelMode({ flag: 'green', phase: 'racing', blue: true }), 'blue');
  assert.equal(resolveFlagPanelMode({ flag: 'yellow', phase: 'racing' }), 'yellow');
  assert.equal(resolveFlagPanelMode({ flag: 'sc', phase: 'racing' }), 'sc');
  assert.equal(resolveFlagPanelMode({ flag: 'vsc', phase: 'racing' }), 'vsc');
  assert.equal(resolveFlagPanelMode({ flag: 'red', phase: 'racing' }), 'red');
  assert.equal(resolveFlagPanelMode({ flag: 'green', phase: 'finished' }), 'chequered');
  assert.equal(resolveFlagPanelMode({ flag: 'green', phase: 'racing', localYellow: true }), 'yellow');
  assert.equal(resolveFlagPanelMode({ flag: 'sc', phase: 'racing', localYellow: true }), 'sc');
});

test('watchfx spawns crash debris, activates local yellow incident post, and clears cleanly on recovery', () => {
  const scene = new THREE.Scene();
  const fx = createWatchFX({ scene, path, quality: 'high' });
  const a = path.at(650, {});
  const car = { id: 'rus', s: 650, d: 7.5, x: a.x + a.nx * 7.5, y: a.y, z: a.z + a.nz * 7.5, h: a.h, v: 0, out: true, hidden: false, smokeKind: 'crash', damage: 0.9, team: { color: '#00d2be' } };
  fx.spawnDebris('rus', car.x, car.y, car.z, car.h, '#00d2be', 7);
  for (let i = 0; i < 12; i++) fx.update(0.05, { cars: [car], paused: false, speed: 1, flag: 'green', phase: 'racing' });
  const st = fx.stats();
  assert.ok(st.debrisActive >= 12, `expected active crash debris, got ${st.debrisActive}`);
  assert.equal(st.flagMode, 'yellow', 'local stopped crash car must light yellow LED flag panels');
  assert.equal(st.incidentPanelsActive, 1, 'incident marshal yellow LED post must be active');
  const postObj = fx.group.getObjectByName('watch-incident-yellow-panel');
  assert.ok(postObj && postObj.visible, 'incident yellow LED post mesh must be visible in scene');
  assert.ok(Number.isFinite(postObj.position.x) && Number.isFinite(postObj.position.y) && Number.isFinite(postObj.position.z), 'incident yellow LED post position must be finite');

  // Recovery / clear: hiding the retired car must clear debris and hide the incident post
  car.hidden = true;
  fx.update(0.05, { cars: [car], paused: false, speed: 1, flag: 'green', phase: 'racing' });
  const stClr = fx.stats();
  assert.equal(stClr.debrisActive, 0, 'debris must clear on car recovery');
  assert.equal(stClr.incidentPanelsActive, 0, 'incident yellow LED post must hide on recovery');
  assert.equal(stClr.flagMode, 'green', 'marshal panels must return to green after recovery');
  fx.dispose();
});

test('tree clearance grid catches near-camera pine crowns and director.setTrees relocates blocked TV cams', () => {
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 9000);
  const a = path.at(300, {});
  const cars = [{ id: 'lec', teamId: 'ferrari', x: a.x, y: a.y, z: a.z, h: a.h, s: 300, d: 0, v: 60, pos: 1, out: false, hidden: false, isPlayer: true, car: { group: new THREE.Group() } }];
  const director = createDirector({ camera, path, scenery: {}, cars, teamIndex: () => 0, playerIds: ['lec'] });
  const cam0 = director.cams[0];
  // Plant a tall pine right next to cam0 (simulating the Spa conifer crown intruding into top-left lens corner)
  const trees = [
    { x: cam0.x + 2.5, y: cam0.y - 4.0, z: cam0.z + 2.0, h: 14, r: 4.5, sxy: 1.2, sy: 1.1 },
    { x: cam0.x - 3.0, y: cam0.y - 4.0, z: cam0.z - 2.0, h: 15, r: 4.5, sxy: 1.2, sy: 1.1 },
  ];
  const grid = buildTreeGrid(trees, 40);
  const before = evaluateCamTreeClearance(cam0, [{ x: a.x, y: a.y + 0.6, z: a.z }], grid);
  assert.equal(before.clear, false, 'cam surrounded by pine crowns must fail clearance');
  assert.ok(before.nearHits >= 1, 'expected nearHits >= 1');

  const res = director.setTrees(trees);
  assert.ok(res.moved >= 1, 'setTrees must relocate blocked TV cam into open trackside corridor');
  const audit = director.auditTreeClearance();
  assert.equal(audit[0].clear, true, `relocated cam 0 must be clear, got ${JSON.stringify(audit[0])}`);

  // Heli canopy check: low-angle ray through pine crown scores > 0, steep clear ray scores 0
  const t0 = trees[0];
  const lowPen = heliRayCanopyScore(t0.x + 15, t0.y + 12, t0.z + 10, t0.x - 15, t0.y + 1, t0.z - 10, grid);
  assert.ok(lowPen > 0, 'low-angle heli ray intersecting pine canopy must incur penalty');
  const highPen = heliRayCanopyScore(a.x, a.y + 75, a.z, a.x, a.y + 0.6, a.z, grid);
  assert.equal(highPen, 0, 'high clear heli ray over tarmac must score 0');
});

test('Auto camera incident cut qualification and 8x/16x anti-cut-storm cooldown', () => {
  const players = new Set(['lec', 'ham']);
  // Player car always cuts (even P20)
  assert.equal(shouldCutToIncident({ car: { id: 'ham', pos: 20, incidentPrePos: 20, out: true, hidden: false }, players, speedF: 1, realTime: 20, lastIncidentCutRealT: -999 }), true);
  // Top-10 non-player qualifies even after pos dropped to 22
  assert.equal(shouldCutToIncident({ car: { id: 'rus', pos: 22, incidentPrePos: 4, out: true, hidden: false }, players, speedF: 1, realTime: 20, lastIncidentCutRealT: -999 }), true);
  // Backmarker near player qualifies
  assert.equal(shouldCutToIncident({ car: { id: 'col', pos: 22, incidentPrePos: 19, out: true, hidden: false }, players, nearPlayer: true, speedF: 1, realTime: 20, lastIncidentCutRealT: -999 }), true);
  // Backmarker far from player does NOT cut
  assert.equal(shouldCutToIncident({ car: { id: 'col', pos: 22, incidentPrePos: 19, out: true, hidden: false }, players, nearPlayer: false, speedF: 1, realTime: 20, lastIncidentCutRealT: -999 }), false);
  // Anti-cut-storm at 8x / 16x: second non-player incident 5s later is blocked (requires >= 14s real cooldown)
  assert.equal(shouldCutToIncident({ car: { id: 'nor', pos: 22, incidentPrePos: 2, out: true, hidden: false }, players, speedF: 16, realTime: 25, lastIncidentCutRealT: 20 }), false);
  assert.equal(shouldCutToIncident({ car: { id: 'nor', pos: 22, incidentPrePos: 2, out: true, hidden: false }, players, speedF: 16, realTime: 35, lastIncidentCutRealT: 20 }), true);
  // Never interrupts locked focus, manual modes, or grid/finished
  assert.equal(shouldCutToIncident({ car: { id: 'lec', pos: 1, out: true, hidden: false }, players, locked: true, realTime: 20 }), false);
  assert.equal(shouldCutToIncident({ car: { id: 'lec', pos: 1, out: true, hidden: false }, players, mode: 'tv', realTime: 20 }), false);

  // End-to-end director Auto cut -> hold -> return to live race
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 9000);
  const a1 = path.at(900, {}), a2 = path.at(840, {});
  const cars = [
    { id: 'lec', teamId: 'ferrari', x: a1.x, y: a1.y, z: a1.z, h: a1.h, s: 900, d: 0, v: 65, pos: 1, incidentPrePos: 1, out: false, hidden: false, isPlayer: true, car: { group: new THREE.Group() } },
    { id: 'rus', teamId: 'mercedes', x: a2.x + a2.nx * 7, y: a2.y, z: a2.z + a2.nz * 7, h: a2.h, s: 840, d: 7, v: 62, pos: 4, incidentPrePos: 4, out: false, hidden: false, isPlayer: false, car: { group: new THREE.Group() } },
  ];
  const director = createDirector({ camera, path, scenery: {}, cars, teamIndex: () => 0, playerIds: ['lec'] });
  director.setCamera('auto');
  director.update(0.1, { phase: 'racing', speed: 1, paused: false, lap: 2, totalLaps: 10 });
  // Trigger crash for RUS (P4)
  cars[1].out = true; cars[1].pos = 22; cars[1].v = 0;
  director.update(0.1, { phase: 'racing', speed: 1, paused: false, lap: 2, totalLaps: 10 });
  assert.equal(director.shot.type, 'incident', 'Auto camera must cut immediately to top-10 incident');
  assert.equal(director.focusId, 'rus', 'Auto incident cut must focus the crashed car');
  // Hold ~5s real time -> must return cleanly to live race (lec)
  for (let i = 0; i < 60; i++) director.update(0.1, { phase: 'racing', speed: 1, paused: false, lap: 2, totalLaps: 10 });
  assert.notEqual(director.shot.type, 'incident', 'Auto camera must return to live race after incident hold');
  assert.equal(director.focusId, 'lec', 'Auto camera must return focus to live leader');
});

test('Drive CAMERAS includes nose (DR-04) and heli mode under SC focuses leader with SC in frame', () => {
  for (const id of ['chase', 'cockpit', 'tcam', 'nose']) {
    assert.ok(DRIVE_CAMERAS.includes(id), `Drive CAMERAS must include ${id}`);
  }
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 9000);
  const aLead = path.at(1200, {}), aSc = path.at(1235, {}), aPlayer = path.at(1120, {});
  const cars = [
    { id: 'rus', teamId: 'mercedes', x: aLead.x, y: aLead.y, z: aLead.z, h: aLead.h, s: 1200, d: 0, v: 34, pos: 1, out: false, hidden: false, isPlayer: false, car: { group: new THREE.Group() } },
    { id: 'lec', teamId: 'ferrari', x: aPlayer.x, y: aPlayer.y, z: aPlayer.z, h: aPlayer.h, s: 1120, d: 0, v: 34, pos: 3, out: false, hidden: false, isPlayer: true, car: { group: new THREE.Group() } },
  ];
  const director = createDirector({ camera, path, scenery: {}, cars, teamIndex: () => 0, playerIds: ['lec'] });
  director.setCamera('heli');
  director.update(0.1, { phase: 'racing', speed: 1, paused: false, lap: 2, totalLaps: 10, safetyCar: { x: aSc.x, y: aSc.y, z: aSc.z } });
  assert.equal(director.shot.type, 'heli');
  assert.equal(director.focusId, 'rus', 'unlocked heli under SC must focus race leader ahead of pack');
  assert.ok(camera.position.y > aLead.y + 45, 'heli camera must maintain clear overhead altitude');
});

test('obbOverlap2D and computeTrackBounds enforce exact 2D SAT geometry and pit-wall boundaries', () => {
  // Identical cars -> exact width overlap (2.0 m)
  const full = obbOverlap2D(0, 0, 0, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ, 0, 0, 0, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ);
  assert.ok(Math.abs(full - 2.0) < 1e-6, `expected 2.0 m overlap on coincident OBBs, got ${full}`);
  // Side by side 2.02 m apart -> 0 overlap
  assert.equal(obbOverlap2D(0, 0, 0, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ, 2.02, 0, 0, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ), 0);
  // Rotated 15 deg side-by-side car swings corners laterally -> detected by SAT
  const yawed = obbOverlap2D(0, 0, 0, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ, 2.20, 0, 0.26, CAR_FOOTPRINT.halfL, CAR_FOOTPRINT.halfW, CAR_FOOTPRINT.centerZ);
  assert.ok(yawed > 0.3, `expected rotated corner overlap > 0.3 m, got ${yawed}`);
  // Track bounds respect pit wall at Spa s=300
  const bnd = { min: 0, max: 0 };
  const e = path.edge(300, {});
  computeTrackBounds(path, 300, false, -10.0, bnd, {});
  assert.ok(bnd.min >= e.pitWallD + 0.30 + CAR_FOOTPRINT.halfW, `on-track dMin (${bnd.min}) must clear pitWallD (${e.pitWallD})`);
});

// Helper to run full dead-reckoning + createCarSeparator loop against live createRace snapshots
function runSolidScenario(cid, opts = {}) {
  const speed = opts.speed || 1;
  const race = createRace(raceConfig({ circuitId: cid, laps: 5, seed: opts.seed || 7 }));
  const { path: cPath } = getTrack(cid);
  const sep = createCarSeparator(cPath);
  for (let k = 0; k < 240 && race.snapshot().phase === 'grid'; k++) race.step(0.1);
  let snap = race.snapshot();
  const list = snap.cars.map((sc, i) => ({
    id: sc.driverId, idx: i, pos: sc.pos, s: sc.s, d: sc.d || 0, simS: sc.s, simD: sc.d || 0,
    v: sc.v || 0, ts: sc.s, td: sc.d || 0, tv: sc.v || 0, tt: snap.t || 0,
    x: 0, y: 0, z: 0, h: 0, yaw: 0, crashYaw: 0,
    sepS: 0, sepD: 0, sepSVel: 0, sepDVel: 0, sepSide: (sc.d || 0) >= 0 ? 1 : -1,
    inPit: !!sc.inPit, pitPhase: sc.pitPhase || null, pit: sc.pit || null,
    out: !!sc.out, reason: sc.reason || null, hidden: !!sc.hidden, garage: false, gar: 0,
    crashT: 0, contactWith: null,
  }));
  const byId = new Map(list.map(c => [c.id, c]));
  const A = {}, edgeScratch = {}, bnd = { min: -5, max: 5, wMin: -5, wMax: 5 };
  const dtReal = 1 / 60, simDt = dtReal * speed;
  const tStart = snap.t, tEnd = tStart + (opts.maxTime || 160);
  let simClock = tStart, accSim = 0, pausedSteps = 0, pitBoxed = false, scDeployed = false, scActiveFrames = 0;
  let maxWallBreach = 0, maxPauseDrift = 0, maxSepStepM = 0, fastLatRev = 0, fastLonRev = 0, tWall = 0;
  const pitVisited = new Set();
  const prevSepD = new Map(), prevSepS = new Map();
  const lastLatSign = new Map(), lastLatT = new Map();
  const lastLonSign = new Map(), lastLonT = new Map();
  const scObj = { visible: false, s: 0, d: 0, x: 0, z: 0, h: 0 };

  while (race.snapshot().t < tEnd) {
    const paused = !!(opts.testPause && race.snapshot().t > tStart + 20 && pausedSteps < 15);
    if (paused) pausedSteps++;
    const dts = paused ? 0 : simDt;
    if (!paused) {
      tWall += dtReal;
      accSim += dts;
      while (accSim >= 0.05) { race.step(0.05); accSim -= 0.05; }
      snap = race.snapshot();
      if (opts.doubleStack && !pitBoxed && snap.t > tStart + 20) {
        pitBoxed = true;
        for (const tc of snap.cars.filter(c => c.teamId === 'ferrari')) {
          race.command({ type: 'box', driverId: tc.driverId, compound: 'H', when: 'now' });
        }
      }
      if (opts.safetyCar && !scDeployed && snap.t > tStart + 18) {
        scDeployed = true;
        race.R.deploySC('Safety car deployed', true);
      }
      for (const sc of snap.cars) {
        const c = byId.get(sc.driverId);
        if (!c) continue;
        c.ts = sc.s; c.td = sc.d || 0; c.tv = sc.v || 0; c.tt = snap.t;
        c.pos = sc.pos; c.inPit = !!sc.inPit; c.pitPhase = sc.pitPhase || null; c.pit = sc.pit || null;
        c.out = !!sc.out; c.reason = sc.reason || null; c.hidden = !!(sc.hidden && sc.out);
        if (sc.inPit && sc.teamId === 'ferrari') pitVisited.add(sc.driverId);
      }
    }
    simClock += dts;
    const kS = 1 - Math.exp(-10 * dtReal), kD = 1 - Math.exp(-7 * Math.max(dtReal, Math.min(dts, 0.2)));
    const prevS = paused ? list.map(c => c.s) : null;
    const prevD = paused ? list.map(c => c.d) : null;
    for (const c of list) {
      c.v += (c.tv - c.v) * (dts > 0 ? Math.min(1, kS * 2) : 0);
      if (dts > 0) {
        c.simS += c.v * dts;
        const target = c.ts + c.tv * Math.max(0, Math.min(0.14, simClock - c.tt));
        const e = cPath.delta(cPath.wrap(c.simS), cPath.wrap(target));
        c.simS = cPath.wrap(Math.abs(e) > 45 + 0.6 * c.v * speed * 0.1 ? target : c.simS + e * kS);
        c.simD += (c.td - c.simD) * kD;
      }
    }
    if (snap.sc && snap.sc.out && snap.sc.type === 'sc') {
      scObj.visible = true;
      scObj.s = snap.sc.s; scObj.d = snap.sc.d || 0;
      const a = cPath.at(scObj.s, A);
      scObj.x = a.x + a.nx * scObj.d; scObj.z = a.z + a.nz * scObj.d; scObj.h = a.h;
      scActiveFrames++;
    } else {
      scObj.visible = false;
    }
    sep.step(list, dtReal, { dts, paused, phase: snap.phase, sc: scObj.visible ? scObj : null, scWaiting: !!(snap.sc && snap.sc.waiting) });
    for (const c of list) {
      const a = cPath.at(c.s, A);
      c.x = a.x + a.nx * c.d; c.z = a.z + a.nz * c.d; c.h = a.h + c.yaw + c.crashYaw;
      if (!c.hidden && !c.out) {
        computeTrackBounds(cPath, c.s, c.inPit, c.simD, bnd, edgeScratch);
        const breach = Math.max(0, bnd.wMin - c.d, c.d - bnd.wMax);
        if (breach > maxWallBreach) maxWallBreach = breach;
        if (!paused && snap.phase === 'racing') {
          const pD = prevSepD.get(c.id), pS = prevSepS.get(c.id);
          if (pD != null && pS != null && c.v >= 1.0) {
            const dSD = c.sepD - pD, dSS = c.sepS - pS;
            const st = Math.hypot(dSD, dSS);
            if (st > maxSepStepM) maxSepStepM = st;
            if (Math.abs(dSD) > 0.002) {
              const sg = dSD > 0 ? 1 : -1;
              const prevSg = lastLatSign.get(c.id) || 0;
              if (prevSg !== 0 && sg !== prevSg && (tWall - (lastLatT.get(c.id) || -99)) < 1.0) fastLatRev++;
              lastLatSign.set(c.id, sg); lastLatT.set(c.id, tWall);
            }
            if (Math.abs(dSS) > 0.003) {
              const sg = dSS > 0 ? 1 : -1;
              const prevSg = lastLonSign.get(c.id) || 0;
              if (prevSg !== 0 && sg !== prevSg && (tWall - (lastLonT.get(c.id) || -99)) < 1.0) fastLonRev++;
              lastLonSign.set(c.id, sg); lastLonT.set(c.id, tWall);
            }
          }
          prevSepD.set(c.id, c.sepD); prevSepS.set(c.id, c.sepS);
        }
      }
    }
    if (paused) {
      for (let i = 0; i < list.length; i++) {
        const d = Math.max(Math.abs(list[i].d - prevD[i]), Math.abs(cPath.delta(prevS[i], list[i].s)));
        if (d > maxPauseDrift) maxPauseDrift = d;
      }
    }
    sep.measure(list, scObj.visible ? scObj : null, snap.t);
    const leader = snap.cars.find(c => c.pos === 1);
    if (!opts.doubleStack && !opts.safetyCar && leader && leader.lap >= 2) break;
    if (opts.doubleStack && pitVisited.size === 2 && snap.cars.every(c => !c.inPit) && snap.t > tStart + 100) break;
    if (opts.safetyCar && scActiveFrames > 600 && snap.t > tStart + 140) break;
  }
  return { ...sep.getStats(), maxWallBreach, maxPauseDrift, maxSepStepM, fastLatRev, fastLonRev, pitVisited: pitVisited.size, scActiveFrames };
}

test('smooth velocity-field separator keeps 0 rest overlap, 0 wall breach, 0 teleports, and 0 fast reversals across Spa (1x/16x/pause), Monaco, Marina Bay, and Baku', () => {
  for (const sc of [
    { cid: 'spa', opts: { speed: 1, testPause: true } },
    { cid: 'spa', opts: { speed: 16 } },
    { cid: 'monaco', opts: { speed: 1 } },
    { cid: 'marina-bay', opts: { speed: 1 } },
    { cid: 'baku', opts: { speed: 1 } },
  ]) {
    const r = runSolidScenario(sc.cid, sc.opts);
    assert.equal(r.restMaxOverlapM, 0, `${sc.cid} x${sc.opts.speed} restMaxOverlapM must be 0, got ${r.restMaxOverlapM}`);
    assert.equal(r.maxWallBreach, 0, `${sc.cid} x${sc.opts.speed} wall breach must be 0, got ${r.maxWallBreach}`);
    assert.equal(r.fastLatRev, 0, `${sc.cid} x${sc.opts.speed} fastLatRev must be 0, got ${r.fastLatRev}`);
    assert.equal(r.fastLonRev, 0, `${sc.cid} x${sc.opts.speed} fastLonRev must be 0, got ${r.fastLonRev}`);
    assert.ok(r.maxSepStepM < 0.15, `${sc.cid} x${sc.opts.speed} max separator step per frame must be < 0.15 m, got ${r.maxSepStepM.toFixed(4)}`);
    assert.ok(r.lateralResolutions > 0, `${sc.cid} must resolve traffic laterally within track width`);
    if (sc.opts.testPause) assert.ok(r.maxPauseDrift < 1e-6, `pause must freeze separation cleanly, got ${r.maxPauseDrift}`);
  }
});

test('smooth velocity-field separator handles pit-lane double stack and safety-car queues with 0 rest overlap, 0 jumps, and 0 fast reversals', () => {
  const pit = runSolidScenario('spa', { doubleStack: true, speed: 4, maxTime: 220 });
  assert.equal(pit.pitVisited, 2, 'both Ferrari cars must execute the pit double stack');
  assert.equal(pit.restMaxOverlapM, 0, `pit double stack restMaxOverlapM must be 0, got ${pit.restMaxOverlapM}`);
  assert.equal(pit.maxWallBreach, 0, `pit double stack wall breach must be 0, got ${pit.maxWallBreach}`);
  assert.equal(pit.fastLatRev, 0, `pit double stack fastLatRev must be 0, got ${pit.fastLatRev}`);
  assert.equal(pit.fastLonRev, 0, `pit double stack fastLonRev must be 0, got ${pit.fastLonRev}`);

  for (const cid of ['spa', 'monaco']) {
    const sc = runSolidScenario(cid, { safetyCar: true, speed: 4, maxTime: 180 });
    assert.ok(sc.scActiveFrames >= 600, `${cid} SC queue must run >= 600 active frames, got ${sc.scActiveFrames}`);
    assert.equal(sc.restMaxOverlapM, 0, `${cid} SC queue restMaxOverlapM must be 0, got ${sc.restMaxOverlapM}`);
    assert.equal(sc.maxWallBreach, 0, `${cid} SC queue wall breach must be 0, got ${sc.maxWallBreach}`);
    assert.equal(sc.fastLatRev, 0, `${cid} SC queue fastLatRev must be 0, got ${sc.fastLatRev}`);
    assert.equal(sc.fastLonRev, 0, `${cid} SC queue fastLonRev must be 0, got ${sc.fastLonRev}`);
  }
});

test('staged contact incidents touch without physical hull overlap and buildCrashDamageState feeds setDamage spots', () => {
  const sep = createCarSeparator(path);
  const a = { id: 'ver', pos: 1, s: 400, d: 0.0, simS: 400, simD: 0.0, v: 30, yaw: 0, crashYaw: 0, sepS: 0, sepD: 0, sepSVel: 0, sepDVel: 0, inPit: false, out: false, hidden: false, contactWith: 'nor' };
  const b = { id: 'nor', pos: 2, s: 399.5, d: 1.5, simS: 399.5, simD: 1.5, v: 30, yaw: 0, crashYaw: 0, sepS: 0, sepD: 0, sepSVel: 0, sepDVel: 0, inPit: false, out: false, hidden: false, contactWith: 'ver' };
  sep.step([a, b], 1 / 60, { dts: 1 / 60, paused: false, phase: 'racing' });
  const A = {};
  for (const c of [a, b]) { const p = path.at(c.s, A); c.x = p.x + p.nx * c.d; c.z = p.z + p.nz * c.d; c.h = p.h + c.yaw; }
  const physOv = obbOverlap2D(a.x, a.z, a.h, CAR_FOOTPRINT.contactHalfL, CAR_FOOTPRINT.contactHalfW, CAR_FOOTPRINT.centerZ, b.x, b.z, b.h, CAR_FOOTPRINT.contactHalfL, CAR_FOOTPRINT.contactHalfW, CAR_FOOTPRINT.centerZ);
  assert.equal(physOv, 0, `staged contact pair must touch with 0 physical hull overlap, got ${physOv}`);
  const sepLat = Math.abs(b.d - a.d);
  assert.ok(sepLat >= CAR_FOOTPRINT.contactHalfW * 2 - 1e-3 && sepLat < (CAR_FOOTPRINT.halfW + CAR_FOOTPRINT.marginW) * 2, `staged contact should touch closely (~1.95 m), got ${sepLat}`);

  // Verify buildCrashDamageState populates all 4 car-local spots for look_engineer setDamage
  const ds = buildCrashDamageState({ d: 7.2, crashSeed: 0.42, reason: 'Crash' });
  assert.equal(ds.spots.length, 4, 'staged crash damage state must supply 4 car-local paint/carbon spots');
  const u = createDamageUniforms();
  const changed = packDamageState(ds, u);
  assert.equal(changed, true, 'packDamageState must accept staged crash damage state');
  assert.ok(u.uDamageMeta.value.x > 0.7, `expected activeStrength > 0.7, got ${u.uDamageMeta.value.x}`);
  for (let i = 0; i < 4; i++) {
    assert.ok(u.uDamageSpots.value[i].w > 0.4, `spot ${i} radius must be active (> 0.4 m)`);
    assert.ok(u.uDamageParams.value[i].x > 0.5 && u.uDamageParams.value[i].y > 0.7, `spot ${i} depth/scuff must be strong`);
  }
});

test('multi-session hygiene: wrapCockpitDownClamp restores cleanly across 3 cycles and suit uv1 survives geometry.clone()', () => {

  // 1. wrapCockpitDownClamp(clone:false) restores original material hooks on dispose() across 3 cycles
  const baseMat = new THREE.MeshPhysicalMaterial({ name: 'look-paint-ferrari' });
  const origOBC = baseMat.onBeforeCompile;
  const origKey = baseMat.customProgramCacheKey;
  const origUD = baseMat.userData;
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), baseMat));

  for (let cyc = 1; cyc <= 3; cyc++) {
    const uClamp = { value: cyc * 0.25 };
    const uFloor = { value: 0.7 };
    const h = wrapCockpitDownClamp(g, uClamp, uFloor, { clone: false });
    assert.equal(baseMat.userData._ckDownClampWrapped, true, `cycle ${cyc} wrapped`);
    const fakeShader = {
      uniforms: {},
      vertexShader: '#include <common>\n#include <beginnormal_vertex>\n',
      fragmentShader: '#include <common>\n#include <lights_fragment_end>\n',
    };
    baseMat.onBeforeCompile(fakeShader, null);
    assert.equal(fakeShader.uniforms.uCockpitDownClamp, uClamp, `cycle ${cyc} binds current session uniform`);
    // Calling onBeforeCompile twice must never duplicate declarations
    baseMat.onBeforeCompile(fakeShader, null);
    assert.equal((fakeShader.vertexShader.match(/varying vec3 vDownClampN;/g) || []).length, 1, 'no duplicate vDownClampN');
    assert.equal((fakeShader.fragmentShader.match(/uniform float uCockpitDownClamp;/g) || []).length, 1, 'no duplicate uCockpitDownClamp');
    h.dispose();
    assert.equal(baseMat.onBeforeCompile, origOBC, `cycle ${cyc} dispose restores onBeforeCompile`);
    assert.equal(baseMat.customProgramCacheKey, origKey, `cycle ${cyc} dispose restores customProgramCacheKey`);
    assert.equal(baseMat.userData, origUD, `cycle ${cyc} dispose restores userData`);
    assert.equal(baseMat.userData._ckDownClampWrapped, undefined, `cycle ${cyc} clears _ckDownClampWrapped`);
  }

  // 2. Cloned template geometry without uv1 still builds uv1 on Session 2 even if userData had stale flag
  const tmpl = new THREE.BufferGeometry();
  tmpl.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 1.2, 0, 0.25, 1.1, 0.05, -0.25, 1.1, 0.05]), 3));
  const clone1 = tmpl.clone();
  const sm1 = { geometry: clone1, skeleton: { bones: [] } };
  prepareRigSuitUv1(sm1, null);
  assert.ok(clone1.attributes.uv1, 'session 1 rig geometry has uv1');
  assert.equal(tmpl.userData._liveryRigSuitUv1, undefined, 'template userData must not be mutated in place');
  // Even if a broken caller copies _liveryRigSuitUv1=3 onto a geometry lacking uv1, prepareRigSuitUv1 must still build uv1
  const clone2 = tmpl.clone();
  clone2.userData = { _liveryRigSuitUv1: 3 };
  prepareRigSuitUv1({ geometry: clone2, skeleton: { bones: [] } }, null);
  assert.ok(clone2.attributes.uv1, 'session 2 rig geometry with stale flag still gets uv1');

  const ext2 = tmpl.clone();
  ext2.userData = { _liverySuitUv1: 3 };
  prepareExtSuitUv1(ext2);
  assert.ok(ext2.attributes.uv1, 'session 2 ext geometry with stale flag still gets uv1');
});

test('critically damped spring is dt-invariant across uneven 12/21/40 ms frames and C1 Hermite never overshoots pit stop', () => {
  // 1. Exact analytical dt-invariance of springStep
  const sUniform = { x: 0, v: 0 };
  const sUneven = { x: 0, v: 0 };
  const target = 10;
  const omega = 4.2;
  const totalT = 1.2;
  // Uniform 60 Hz steps
  const nU = 72;
  for (let i = 0; i < nU; i++) springStep(sUniform, target, omega, totalT / nU);
  // Uneven 12 / 21 / 40 ms steps summing to exact totalT
  const pattern = [0.012, 0.021, 0.012, 0.021, 0.040, 0.014];
  let acc = 0, idx = 0;
  while (acc < totalT - 1e-9) {
    const step = Math.min(pattern[idx % pattern.length], totalT - acc);
    springStep(sUneven, target, omega, step);
    acc += step;
    idx++;
  }
  assert.ok(Math.abs(sUniform.x - sUneven.x) < 1e-9, `spring x mismatch: ${sUniform.x} vs ${sUneven.x}`);
  assert.ok(Math.abs(sUniform.v - sUneven.v) < 1e-9, `spring v mismatch: ${sUniform.v} vs ${sUneven.v}`);

  // 2. C1 Hermite braking into pit box never overshoots boxS and keeps v >= 0
  const car = {};
  const boxS = 200;
  resetCarHistory(car, 0.0, 194.0, -5.0, 20.0);
  pushCarHistory(car, 0.1, 195.8, -5.8, 16.0);
  pushCarHistory(car, 0.2, 197.2, -6.5, 12.0);
  pushCarHistory(car, 0.3, 198.2, -7.0, 8.0);
  pushCarHistory(car, 0.4, 199.0, -7.3, 5.0);
  pushCarHistory(car, 0.5, 199.6, -7.5, 2.5);
  pushCarHistory(car, 0.6, 200.0, -7.5, 0.0);
  pushCarHistory(car, 0.7, 200.0, -7.5, 0.0);
  const out = { s: 0, d: 0, v: 0, latVel: 0, acc: 0 };
  let prevS = 194.0;
  for (let t = 0.0; t <= 0.7001; t += 0.005) {
    assert.ok(evalCarHistory(car, t, path, out));
    assert.ok(out.s >= prevS - 1e-6, `Hermite s stepped backwards at t=${t.toFixed(3)}: ${out.s} < ${prevS}`);
    assert.ok(out.s <= boxS + 1e-6, `Hermite s overshot pit box at t=${t.toFixed(3)}: ${out.s} > ${boxS}`);
    assert.ok(out.v >= 0, `Hermite v negative at t=${t.toFixed(3)}: ${out.v}`);
    assert.ok(out.d <= -4.999 && out.d >= -7.501, `Hermite d overshot lane at t=${t.toFixed(3)}: ${out.d}`);
    prevS = out.s;
  }
});

test('director enforces constant chase/onboard FOV, null-cockpit onboard lockout, and zero heli yaw reversals under canopy', () => {
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 9000);
  const makeCar = (id, s, d, v) => {
    const group = new THREE.Group();
    const chassis = new THREE.Group();
    group.add(chassis);
    const a = path.at(s, {});
    const x = a.x + a.nx * d, y = a.y, z = a.z + a.nz * d;
    group.position.set(x, y, z);
    group.rotation.set(0, a.h, 0);
    group.updateMatrixWorld(true);
    return {
      id, teamId: 'ferrari', x, y, z, h: a.h, s, d, v, vx: a.tx * v, vy: a.slope * v, vz: a.tz * v, k: a.k, acc: 0, steer: 0,
      pos: 1, interval: 0, inPit: false, pitPhase: null, out: false, hidden: false, isPlayer: true,
      car: { group, chassis, anchors: {} },
    };
  };
  const cars = [makeCar('leclerc', 400, 0, 75), makeCar('hamilton', 385, 1.5, 74)];
  // Place dense trees along the straight so heli canopy avoidance is actively tested
  const trees = [];
  for (let s = 410; s <= 760; s += 18) {
    const a = path.at(s, {});
    trees.push({ x: a.x + a.nx * 16, y: a.y, z: a.z + a.nz * 16, r: 5.5, h: 17 });
    trees.push({ x: a.x - a.nx * 16, y: a.y, z: a.z - a.nz * 16, r: 5.5, h: 17 });
  }
  const director = createDirector({ camera, path, scenery: { trees }, cars, teamIndex: () => 0, playerIds: ['leclerc', 'hamilton'] });

  // 1. Constant chase FOV in [50, 55] across speed changes
  director.setFocus('leclerc');
  director.setCamera('chase');
  director.update(0.016, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
  const chaseFov0 = camera.fov;
  assert.ok(chaseFov0 >= 50 && chaseFov0 <= 55, `chase FOV out of range: ${chaseFov0}`);
  for (const v of [30, 88, 45, 92]) {
    cars[0].v = v;
    director.update(0.032, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
    assert.ok(Math.abs(camera.fov - chaseFov0) < 1e-4, `chase FOV pumped from ${chaseFov0} to ${camera.fov}`);
  }

  // 2. Null-cockpit onboard lockout: setCamera('onboard') rejected & Auto never cuts to onboard
  director.setOnboardAvailable(false, 'driver missing');
  assert.equal(director.onboardAvailable, false);
  const resMode = director.setCamera('onboard');
  assert.notEqual(resMode, 'onboard', 'setCamera(onboard) must be rejected when onboardAvailable is false');
  assert.notEqual(director.shot.type, 'onboard', 'shot must not be onboard when disabled');
  director.setCamera('auto');
  for (let i = 0; i < 180; i++) {
    for (const c of cars) {
      c.s = path.wrap(c.s + c.v * 0.1);
      const a = path.at(c.s, {});
      c.x = a.x + a.nx * c.d; c.y = a.y; c.z = a.z + a.nz * c.d; c.h = a.h;
      c.vx = a.tx * c.v; c.vy = a.slope * c.v; c.vz = a.tz * c.v;
    }
    director.update(0.1, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
    assert.notEqual(director.shot.type, 'onboard', 'Auto must never cut to onboard when disabled');
  }

  // 3. Heli monotonic yaw with uneven 12/21/40 ms frames under trees: 0 yaw reversals
  cars[0].s = 400; cars[1].s = 385;
  director.setCamera('heli');
  const dts = [0.012, 0.021, 0.012, 0.021, 0.040, 0.016];
  const yaws = [];
  const fwd = new THREE.Vector3();
  for (let i = 0; i < 240; i++) {
    const dt = dts[i % dts.length];
    for (const c of cars) {
      c.s = path.wrap(c.s + c.v * dt);
      const a = path.at(c.s, {});
      c.x = a.x + a.nx * c.d; c.y = a.y; c.z = a.z + a.nz * c.d; c.h = a.h;
      c.vx = a.tx * c.v; c.vy = a.slope * c.v; c.vz = a.tz * c.v;
    }
    director.update(dt, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
    camera.getWorldDirection(fwd);
    yaws.push(Math.atan2(fwd.x, fwd.z) * 180 / Math.PI);
  }
  let prevSign = 0, reversals = 0;
  for (let i = 2; i < yaws.length; i++) {
    let dy = yaws[i] - yaws[i - 1];
    while (dy > 180) dy -= 360;
    while (dy < -180) dy += 360;
    const rate = dy / dts[(i) % dts.length];
    if (Math.abs(rate) > 1.5) {
      const sgn = rate > 0 ? 1 : -1;
      if (prevSign && sgn !== prevSign) reversals++;
      prevSign = sgn;
    }
  }
  assert.equal(reversals, 0, `expected 0 heli yaw reversals under trees, got ${reversals}`);
});

test('trackside TV zoom rate stays <= 6 deg/s with >= 0.5 s reversal cooldown at 1x and constant lens at 2x/4x', () => {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.5, 5000);
  const cars = [
    { id: 'c0', s: 120, d: 0, v: 84, x: 0, y: 0, z: 0, h: 0, pos: 1, out: false, hidden: false, inPit: false, car: { group: new THREE.Group(), chassis: new THREE.Group() } },
    { id: 'c1', s: 108, d: 1.5, v: 84, x: 0, y: 0, z: 0, h: 0, pos: 2, out: false, hidden: false, inPit: false, car: { group: new THREE.Group(), chassis: new THREE.Group() } },
  ];
  const syncCars = (simRate, dt) => {
    for (const c of cars) {
      c.s = path.wrap(c.s + c.v * simRate * dt);
      const a = path.at(c.s, {});
      c.x = a.x + a.nx * c.d; c.y = a.y; c.z = a.z + a.nz * c.d; c.h = a.h;
      c.vx = a.tx * c.v * simRate; c.vy = a.slope * c.v * simRate; c.vz = a.tz * c.v * simRate;
    }
  };
  syncCars(1, 0);
  const director = createDirector({ camera, path, cars, playerIds: ['c0'], onboardAvailable: true });
  director.setFocus('c0');
  director.setCamera('tv');
  const dts = [0.012, 0.021, 0.012, 0.021, 0.040, 0.016];

  // 1x: track max zoom rate & reversal gap outside camera cuts
  let prevFov = null, prevCam = null, tWall = 0, lastDir = 0, lastMoveT = -99, maxRate1x = 0, fastRev1x = 0;
  for (let i = 0; i < 420; i++) {
    const dt = dts[i % dts.length];
    syncCars(1, dt);
    director.update(dt, { phase: 'racing', lights: 0, speed: 1, paused: false, lap: 1, totalLaps: 10 });
    tWall += dt;
    const camId = director.shot && director.shot.cam ? director.shot.cam.id : -1;
    if (director.cut || camId !== prevCam) {
      prevFov = camera.fov; prevCam = camId; lastDir = 0; lastMoveT = -99;
      continue;
    }
    const dfov = camera.fov - prevFov;
    const rate = Math.abs(dfov) / dt;
    if (rate > maxRate1x) maxRate1x = rate;
    if (Math.abs(dfov) > 1e-5) {
      const dir = dfov > 0 ? 1 : -1;
      if (lastDir !== 0 && dir !== lastDir && (tWall - lastMoveT) < 0.5) fastRev1x++;
      lastDir = dir;
      lastMoveT = tWall;
    }
    prevFov = camera.fov;
  }
  assert.ok(maxRate1x <= 5.0, `1x TV zoom rate exceeded 5 deg/s: ${maxRate1x.toFixed(2)}`);
  assert.equal(fastRev1x, 0, `1x TV had ${fastRev1x} zoom reversals within 0.5 s`);

  // 2x & 4x: constant lens per shot (0 deg/s outside cuts)
  for (const spd of [2, 4]) {
    director.setCamera('tv');
    director.update(0, { phase: 'racing', lights: 0, speed: spd, paused: false, lap: 1, totalLaps: 10 });
    let pFov = camera.fov, pCam = director.shot && director.shot.cam ? director.shot.cam.id : -1, maxR = 0;
    for (let i = 0; i < 240; i++) {
      const dt = dts[i % dts.length];
      syncCars(spd, dt);
      director.update(dt, { phase: 'racing', lights: 0, speed: spd, paused: false, lap: 1, totalLaps: 10 });
      const cid = director.shot && director.shot.cam ? director.shot.cam.id : -1;
      if (director.cut || cid !== pCam) { pFov = camera.fov; pCam = cid; continue; }
      const r = Math.abs(camera.fov - pFov) / dt;
      if (r > maxR) maxR = r;
      pFov = camera.fov;
    }
    assert.ok(maxR <= 0.05, `${spd}x TV should hold constant lens per shot, got ${maxR.toFixed(3)} deg/s`);
  }
});

test('zero-phase car history & smooth separator keep close pairs (<8 m) jitter-free, jump-free, and wall-safe at 1x and 4x', () => {
  // 1. Verify inPit and out flags are preserved and synchronized through evalCarHistory
  const hCar = {};
  resetCarHistory(hCar, 0.0, 100.0, -4.0, 40.0, false, false);
  pushCarHistory(hCar, 0.1, 104.0, -5.0, 35.0, true, false);
  pushCarHistory(hCar, 0.2, 107.2, -6.0, 28.0, true, true);
  const ho = { s: 0, d: 0, v: 0, latVel: 0, acc: 0, inPit: false, out: false };
  evalCarHistory(hCar, 0.05, path, ho);
  assert.equal(ho.inPit, true, 'inPit should become active across pit-entry interval');
  assert.equal(ho.out, false, 'out must remain false before retirement tick');
  evalCarHistory(hCar, 0.15, path, ho);
  assert.equal(ho.out, true, 'out should propagate cleanly on retirement interval');

  // 2. 4th-order zero-phase Butterworth >= 1.5 Hz HP filter helper
  const hp4 = (vals, fs) => {
    const n = vals.length;
    if (n < 16) return new Float64Array(n);
    const mean = vals.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0, mid = (n - 1) * 0.5;
    for (let i = 0; i < n; i++) { const x = i - mid; num += x * (vals[i] - mean); den += x * x; }
    const slope = den > 0 ? num / den : 0;
    const det = new Float64Array(n);
    for (let i = 0; i < n; i++) det[i] = vals[i] - mean - slope * (i - mid);
    const K = Math.tan(Math.PI * 1.5 / fs), K2 = K * K, s2 = Math.SQRT2;
    const norm = 1 / (1 + s2 * K + K2);
    const b0 = norm, b1 = -2 * norm, b2 = norm, a1 = 2 * (K2 - 1) * norm, a2 = (1 - s2 * K + K2) * norm;
    const filt = (inp) => {
      const y = new Float64Array(inp.length);
      let x1 = inp[0], x2 = inp[0], y1 = 0, y2 = 0;
      for (let i = 0; i < inp.length; i++) {
        const x0 = inp[i];
        y[i] = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x0; y2 = y1; y1 = y[i];
      }
      return y;
    };
    const f1 = filt(det);
    const rev = new Float64Array(n);
    for (let i = 0; i < n; i++) rev[i] = f1[n - 1 - i];
    const f2 = filt(rev);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = f2[n - 1 - i];
    return out;
  };

  for (const [cid, speed] of [['spa', 1], ['spa', 4], ['monaco', 1], ['monaco', 4]]) {
    const { path: cPath } = getTrack(cid);
    const race = createRace(raceConfig({ circuitId: cid, laps: 5, seed: 42 }));
    for (let k = 0; k < 240 && race.snapshot().phase === 'grid'; k++) race.step(0.1);
    let snap = race.snapshot();
    const sep = createCarSeparator(cPath);
    const cars = snap.cars.map((sc, i) => {
      const c = {
        id: sc.driverId, pos: sc.pos, s: sc.s, d: sc.d || 0, simS: sc.s, simD: sc.d || 0, prevSimD: sc.d || 0,
        simDVelWall: 0, wallCorr: 0, wallCorrV: 0, v: sc.v || 0, latVel: 0, yaw: 0, crashYaw: 0,
        yawS: { x: 0, v: 0 }, sepS: 0, sepD: 0, sepSVel: 0, sepDVel: 0,
        sepSide: (sc.d || 0) >= 0 ? 1 : -1, sepDDir: 0, sepDQuiet: 10, sepSDir: 0, sepSQuiet: 10,
        lastPushDAge: 10, lastPushSAge: 10, _sepSeen: false, inPit: !!sc.inPit, inPitNow: !!sc.inPit,
        out: !!sc.out, outNow: !!sc.out, hidden: false, contactWith: null, x: 0, z: 0, h: 0,
      };
      resetCarHistory(c, snap.t, cPath.wrap(sc.s), sc.d || 0, sc.v || 0, sc.inPit, sc.out);
      return c;
    });
    const byId = new Map(cars.map(c => [c.id, c]));
    const G_TAPS = [-3, -2, -1, 0, 1, 2, 3];
    const G_WTS = [0.036, 0.112, 0.218, 0.268, 0.218, 0.112, 0.036];
    const hOut = { s: 0, d: 0, v: 0, latVel: 0, acc: 0, inPit: false, out: false };
    const hTap = { s: 0, d: 0, v: 0, latVel: 0, acc: 0, inPit: false, out: false };
    const bnd = { min: -5, max: 5, wMin: -5, wMax: 5 };
    const bndF = { min: -5, max: 5, wMin: -5, wMax: 5 };
    const edge = cPath._newEdge ? cPath._newEdge() : {};
    const A = {};
    const dtReal = 1 / 60;
    let accSim = 0, renderClock = snap.t, lastT = snap.t;
    const frames = 900; // 15 s real time across race start pack + T1/Eau Rouge or Sainte Devote
    const histMap = new Map(cars.map(c => [c.id, { sepD: [], yaw: [], close: [] }]));
    let jumps = 0, hiddenRunning = 0, maxWall = 0;

    for (let f = 0; f < frames; f++) {
      const dts = dtReal * speed;
      accSim += dts;
      while (accSim >= 0.1 - 1e-9) {
        accSim -= 0.1;
        race.step(0.1);
        snap = race.snapshot();
        lastT = snap.t;
        for (const sc of snap.cars) {
          const c = byId.get(sc.driverId);
          if (!c) continue;
          c.pos = sc.pos; c.inPit = !!sc.inPit; c.out = !!sc.out;
          c.hidden = !!(sc.hidden && c.out);
          if (!c.out && c.hidden) hiddenRunning++;
          pushCarHistory(c, snap.t, cPath.wrap(sc.s), sc.d || 0, sc.v || 0, sc.inPit, sc.out);
        }
      }
      if (cars[0].histLen >= 2) {
        const lagLo = Math.min(0.62, 0.34 + 0.05 * speed);
        const lagHi = lagLo + 0.16 + 0.05 * speed;
        const lag = lastT - renderClock;
        let rate = 1.0;
        if (lag < lagLo) rate = Math.max(0.72, 1.0 - (lagLo - lag) * 2.2);
        else if (lag > lagHi) rate = Math.min(1.35, 1.0 + (lag - lagHi) * 2.2);
        renderClock += dts * rate;
        if (renderClock > lastT + 0.10) renderClock = lastT + 0.10;
      }
      const prevPos = cars.map(c => ({ x: c.x, z: c.z, v: c.v, k: cPath.at(c.s, A).k || 0, d: c.d }));
      for (const c of cars) {
        evalCarHistory(c, renderClock, cPath, hOut);
        c.simS = hOut.s; c.v = hOut.v; c.inPitNow = hOut.inPit; c.outNow = hOut.out || c.out;
        let rawSm = hOut.d;
        if (c.histLen >= 3) {
          const oldestT = c.hist[(c.histHead - (c.histLen - 1) + 28) % 28].t;
          const newestT = c.hist[c.histHead].t;
          const hEff = Math.min(0.11, Math.max(0, (newestT - renderClock) / 3), Math.max(0, (renderClock - oldestT) / 3));
          if (hEff > 1e-4) {
            let sumD = 0;
            for (let ti = 0; ti < 7; ti++) { evalCarHistory(c, renderClock + G_TAPS[ti] * hEff, cPath, hTap); sumD += G_WTS[ti] * hTap.d; }
            rawSm = sumD;
          }
        }
        c.simD = applySmoothWallCorridor(cPath, c, hOut.s, rawSm, hOut.v, c.inPitNow, c.inPit, Math.max(dtReal, dts), bnd, bndF, edge);
        c.simDVelWall = Math.max(-8, Math.min(8, (c.simD - c.prevSimD) / dtReal));
        c.prevSimD = c.simD;
        c.latVel = hOut.latVel;
      }
      sep.step(cars, dtReal, { dts, paused: false, phase: 'racing' });
      for (let i = 0; i < cars.length; i++) {
        const c = cars[i];
        const a = cPath.at(c.s, A);
        c.x = a.x + a.nx * c.d; c.z = a.z + a.nz * c.d; c.h = a.h + c.yaw;
        computeTrackBounds(cPath, c.s, c.inPitNow, c.simD, bnd, edge);
        const wb = Math.max(0, bnd.wMin - c.d, c.d - bnd.wMax);
        if (wb > maxWall) maxWall = wb;
        if (f > 10 && !c.hidden && !c.out) {
          const dist = Math.hypot(c.x - prevPos[i].x, c.z - prevPos[i].z);
          const vMax = Math.max(c.v, prevPos[i].v) * (1 + Math.abs(prevPos[i].k) * Math.abs(prevPos[i].d));
          if (dist > vMax * dts * 1.45 + 0.30) jumps++;
        }
      }
      sep.measure(cars, null, snap.t);
      for (let i = 0; i < cars.length; i++) {
        let minD = 999;
        for (let j = 0; j < cars.length; j++) {
          if (i === j) continue;
          const dist = Math.hypot(cars[i].x - cars[j].x, cars[i].z - cars[j].z);
          if (dist < minD) minD = dist;
        }
        const rec = histMap.get(cars[i].id);
        rec.sepD.push(cars[i].sepD);
        rec.yaw.push(cars[i].yaw * 180 / Math.PI);
        rec.close.push(minD < 8.0);
      }
    }
    let sumSq = 0, cnt = 0, pkSepMm = 0, pkYawDeg = 0;
    for (const rec of histMap.values()) {
      const hpSep = hp4(rec.sepD, 60);
      const hpYaw = hp4(rec.yaw, 60);
      for (let f = 60; f < frames - 30; f++) {
        if (!rec.close[f]) continue;
        const mm = hpSep[f] * 1000;
        sumSq += mm * mm; cnt++;
        if (Math.abs(mm) > pkSepMm) pkSepMm = Math.abs(mm);
        if (Math.abs(hpYaw[f]) > pkYawDeg) pkYawDeg = Math.abs(hpYaw[f]);
      }
    }
    const rmsSepMm = cnt > 0 ? Math.sqrt(sumSq / cnt) : 0;
    assert.ok(cnt > 200, `${cid} ${speed}x must have close-pair samples, got ${cnt}`);
    assert.equal(hiddenRunning, 0, `${cid} ${speed}x hid a running car`);
    assert.equal(jumps, 0, `${cid} ${speed}x had ${jumps} frame jumps`);
    assert.equal(maxWall, 0, `${cid} ${speed}x wall breach ${maxWall}`);
    assert.equal(sep.getStats().restMaxOverlapM, 0, `${cid} ${speed}x rest overlap must be 0`);
    assert.equal(sep.getStats().maxOverlapM, 0, `${cid} ${speed}x peak OBB overlap must be 0`);
    assert.ok(rmsSepMm <= 15, `${cid} ${speed}x sepD RMS ${rmsSepMm.toFixed(1)} mm > 15 mm`);
    assert.ok(pkSepMm <= 60, `${cid} ${speed}x sepD peak ${pkSepMm.toFixed(1)} mm > 60 mm`);
    assert.ok(pkYawDeg <= 0.30, `${cid} ${speed}x yaw HP peak ${pkYawDeg.toFixed(3)} deg > 0.30 deg`);
  }
});

test('model.js wall clamp prevents push-apart from pushing cars past track walls across tight circuits', () => {
  const circuits = ['spa', 'monaco', 'las-vegas', 'jeddah', 'madring', 'baku', 'marina-bay'];
  const A = {};
  for (const cid of circuits) {
    const tr = getTrack(cid);
    const cPath = tr.path;
    const race = createRace(raceConfig({ circuitId: cid, laps: 3, seed: 3, fullGrid: true }));
    let worstExcursion = 0;
    let violCount = 0;
    for (let step = 0; step < 320; step++) {
      race.step(0.1);
      const snap = race.snapshot();
      for (const sc of snap.cars) {
        if (sc.inPit || sc.out) continue;
        cPath.at(cPath.wrap(sc.s), A);
        const lim = A.halfW - 1.05;
        const exc = Math.abs(sc.d || 0) - lim;
        if (exc > 1e-6) {
          violCount++;
          if (exc > worstExcursion) worstExcursion = exc;
        }
      }
    }
    assert.equal(violCount, 0, `${cid}: model.js pushed cars past wall limit ${violCount} times (worst +${worstExcursion.toFixed(3)} m)`);
  }
});

test('race start car OBB non-penetration holds for every active pair on every frame (Spa & Monaco)', () => {
  const GLB_HULL = { halfL: 2.697, halfW: 0.954, centerZ: 0.302 };
  const A = {};
  const bnd = { wMin: -6, wMax: 6, rMin: -5, rMax: 5 };
  const bndF = { wMin: -6, wMax: 6, rMin: -5, rMax: 5 };
  for (const cid of ['spa', 'monaco']) {
    const tr = getTrack(cid);
    const cPath = tr.path;
    const edge = cPath._newEdge();
    const race = createRace(raceConfig({ circuitId: cid, laps: 3, seed: 3, fullGrid: true }));
    const sep = createCarSeparator(cPath);
    let snap = race.snapshot();
    const cars = snap.cars.map(sc => {
      const s0 = cPath.wrap(sc.s);
      const d0 = sc.d || 0;
      const a = cPath.at(s0, A);
      const c = {
        id: sc.driverId, pos: sc.pos, s: s0, d: d0, simS: s0, simD: d0, prevSimD: d0,
        simDVelWall: 0, latVel: 0, sepS: 0, sepD: 0, sepSVel: 0, sepDVel: 0, yaw: 0,
        v: sc.v || 0, inPit: !!sc.inPit, inPitNow: !!sc.inPit, out: !!sc.out, outNow: !!sc.out,
        hidden: false, x: a.x + a.nx * d0, z: a.z + a.nz * d0, h: a.h,
      };
      resetCarHistory(c, snap.t, s0, d0, sc.v || 0, sc.inPit, sc.out);
      return c;
    });
    const byId = new Map(cars.map(c => [c.id, c]));
    const hOut = { s: 0, d: 0, v: 0, latVel: 0, acc: 0, inPit: false, out: false };
    let renderClock = snap.t, lastT = snap.t, accSim = 0;
    let maxFpOv = 0, maxHullOv = 0;
    const dtReal = 1 / 60;
    for (let f = 0; f < 420; f++) {
      accSim += dtReal;
      while (accSim >= 0.1 - 1e-9) {
        accSim -= 0.1;
        race.step(0.1);
        snap = race.snapshot();
        lastT = snap.t;
        for (const sc of snap.cars) {
          const c = byId.get(sc.driverId);
          if (!c) continue;
          c.pos = sc.pos; c.inPit = !!sc.inPit; c.out = !!sc.out;
          c.hidden = !!(sc.hidden && c.out);
          pushCarHistory(c, snap.t, cPath.wrap(sc.s), sc.d || 0, sc.v || 0, sc.inPit, sc.out);
        }
      }
      if (cars[0].histLen >= 2) {
        const lag = lastT - renderClock;
        const rate = lag < 0.39 ? Math.max(0.72, 1 - (0.39 - lag) * 2.2) : lag > 0.60 ? Math.min(1.35, 1 + (lag - 0.60) * 2.2) : 1.0;
        renderClock = Math.min(lastT + 0.10, renderClock + dtReal * rate);
      }
      for (const c of cars) {
        evalCarHistory(c, renderClock, cPath, hOut);
        c.simS = hOut.s; c.v = hOut.v; c.inPitNow = hOut.inPit; c.outNow = hOut.out || c.out;
        c.simD = applySmoothWallCorridor(cPath, c, hOut.s, hOut.d, hOut.v, c.inPitNow, c.inPit, dtReal, bnd, bndF, edge);
        c.simDVelWall = Math.max(-8, Math.min(8, (c.simD - c.prevSimD) / dtReal));
        c.prevSimD = c.simD;
        c.latVel = hOut.latVel;
      }
      sep.step(cars, dtReal, { dts: dtReal, paused: false, phase: 'racing' });
      for (const c of cars) {
        const a = cPath.at(c.s, A);
        c.x = a.x + a.nx * c.d; c.z = a.z + a.nz * c.d; c.h = a.h + c.yaw;
      }
      for (let i = 0; i < cars.length; i++) {
        const ci = cars[i];
        if (ci.hidden || ci.out) continue;
        for (let j = i + 1; j < cars.length; j++) {
          const cj = cars[j];
          if (cj.hidden || cj.out) continue;
          const dx = ci.x - cj.x, dz = ci.z - cj.z;
          if (dx * dx + dz * dz > 64) continue;
          const ovFp = obbOverlap2D(ci.x, ci.z, ci.h, CAR_FOOTPRINT, cj.x, cj.z, cj.h, CAR_FOOTPRINT);
          const ovHull = obbOverlap2D(ci.x, ci.z, ci.h, GLB_HULL, cj.x, cj.z, cj.h, GLB_HULL);
          if (ovFp > maxFpOv) maxFpOv = ovFp;
          if (ovHull > maxHullOv) maxHullOv = ovHull;
        }
      }
    }
    assert.equal(maxFpOv, 0, `${cid} race start CAR_FOOTPRINT OBB overlap ${maxFpOv.toFixed(4)} m > 0`);
    assert.equal(maxHullOv, 0, `${cid} race start GLB_HULL OBB overlap ${maxHullOv.toFixed(4)} m > 0`);
  }
});

const allCircuitIds = Object.keys(circuitById);
const allLoadedTracks = [];
for (const cid of allCircuitIds) {
  allLoadedTracks.push({ cid, tr: await circuitById[cid].load() });
}

test('23. Analytic TV camera refinement clears walls/colliders without touching scene meshes & guards tight-pass FOV', () => {
  assert.ok(allLoadedTracks.length === 25, `expected 25 circuits, got ${allLoadedTracks.length}`);
  let lvPath = null;
  for (const { cid, tr } of allLoadedTracks) {
    const p = new TrackPath(tr);
    if (cid === 'las-vegas') lvPath = p;
    const cams = buildTrackCams(p, null);
    assert.ok(cams.length > 0, `${cid} has no track cams`);
    const E = p._newEdge ? p._newEdge() : {};
    const pr = {};
    for (const cam of cams) {
      if (cam.tunnel) continue;
      p.project(cam.x, cam.z, cam.s, pr);
      p.edge(pr.s, E);
      const w = pr.d >= 0 ? E.wallL : E.wallR;
      const clearWall = w - Math.abs(pr.d);
      const minAllow = cam.hgt >= TRACKSIDE_CLEARANCE.HIGH_THRESH_H
        ? TRACKSIDE_CLEARANCE.HIGH_WALL_CLEAR - 0.08
        : TRACKSIDE_CLEARANCE.LOW_WALL_CLEAR - 0.08;
      assert.ok(
        clearWall >= minAllow,
        `${cid} cam[${cam.id}] clearWall=${clearWall.toFixed(2)}m < ${minAllow.toFixed(2)}m (hgt=${cam.hgt.toFixed(2)}m)`
      );
    }
  }

  // Verify pure-analytic refineWithScene relocates an obstructed camera and NEVER touches scene/meshes
  assert.ok(lvPath, 'expected las-vegas path');
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.6, 4000);
  const a0 = lvPath.at(120, {});
  const dummyCars = [{ id: 'VER', s: 120, d: 0, x: a0.x, y: a0.y, z: a0.z, v: 65, h: a0.h, pos: 1, inPit: false, out: false, hidden: false }];
  const dir = createDirector({ camera, path: lvPath, scenery: null, cars: dummyCars, onboardAvailable: false });
  const targetCam = dir.cams[1];
  const oldPos = { x: targetCam.x, y: targetCam.y, z: targetCam.z };
  const poisonScene = new Proxy({}, {
    get(_t, prop) { throw new Error(`refineWithScene must never access scene.${String(prop)}`); },
  });
  const res = dir.refineWithScene({
    scene: poisonScene,
    props: {
      colliders: [{
        id: 'test_obstructing_gantry',
        pos: [oldPos.x, oldPos.y, oldPos.z],
        half: [2.2, 4.0, 2.2],
        quat: [0, 0, 0, 1],
      }],
    },
    scenery: null,
    trees: [],
  });
  assert.ok(res.moved >= 1, `expected obstructed cam to relocate, got moved=${res.moved}`);
  assert.equal(res.dead, 0, `expected 0 dead cams after analytic refine, got ${res.dead}`);
  assert.ok(res.refineMs < 200, `analytic refine took ${res.refineMs}ms`);
  const movedDist = Math.hypot(targetCam.x - oldPos.x, targetCam.y - oldPos.y, targetCam.z - oldPos.z);
  assert.ok(movedDist > 2.0, `expected cam to move clear of collider, moved only ${movedDist.toFixed(2)}m`);

  // Verify Las Vegas close-pass min-FOV guard keeps tight street cameras from starting over-zoomed
  const tightCam = dir.cams.find(c => {
    const ap = lvPath.at(c.s, {});
    return Math.hypot(c.x - ap.x, c.y - (ap.y + 0.55), c.z - ap.z) < 13.5;
  });
  assert.ok(tightCam, 'expected at least one tight (<13.5m) street cam on las-vegas');
  const farS = lvPath.wrap(tightCam.s0 + 10);
  const af = lvPath.at(farS, {});
  dummyCars[0].s = farS; dummyCars[0].x = af.x; dummyCars[0].y = af.y; dummyCars[0].z = af.z;
  dir.setCamera('tv');
  dir.update(1 / 60, { phase: 'racing', speed: 1, dt: 1 / 60 });
  assert.ok(camera.fov >= 18.0, `tight street cam FOV ${camera.fov.toFixed(2)} deg < 18 deg min-FOV guard`);
  // At 2x speed, FOV remains strictly constant (0 deg/s)
  dir.update(1 / 60, { phase: 'racing', speed: 2, dt: 1 / 60 });
  const fov2x0 = camera.fov;
  dir.update(1 / 60, { phase: 'racing', speed: 2, dt: 1 / 60 });
  assert.ok(Math.abs(camera.fov - fov2x0) < 1e-6, `2x TV FOV drifted from ${fov2x0} to ${camera.fov}`);
});

test('Analytic building OBB LOS guards block rooftop occlusion, steer heli clear, and fail over to chase when boxed in', () => {
  // 1) Verify rotated building OBB rayHit matches batch.js rotation convention and bldOnly filtering
  const rot = Math.PI / 4;
  const world = buildAnalyticRefinerWorld({
    colliders: [{ id: 'barrier_test', pos: [0, 1, 20], half: [2, 1, 2], quat: [0, 0, 0, 1] }],
    scenery: {
      placeBuildings: [{ x: 10, z: 0, y0: 0, y1: 24, hx: 6, hz: 2, rot }],
      backdropBuildings: [{ x: -12, z: 0, y0: 0, y1: 30, hx: 4, hz: 4, rot: 0 }],
    },
  });
  assert.equal(world.bldCount, 2, 'expected 2 building OBB primitives');
  assert.equal(world.rayHit(0, 10, 0, 1, 0, 0, 0.1, 25, true), true, 'ray through placeBuilding must hit with bldOnly=true');
  assert.equal(world.rayHit(0, 28, 0, 1, 0, 0, 0.1, 25, true), false, 'ray clearing roof y1=24 must not hit');
  assert.equal(world.rayHit(0, 1, 0, 0, 0, 1, 0.1, 25, false), true, 'ray through collider must hit with bldOnly=false');
  assert.equal(world.rayHit(0, 1, 0, 0, 0, 1, 0.1, 25, true), false, 'bldOnly=true must ignore non-building collider');

  // 2) Heli fully boxed in (tall flanking towers + overhead overhang): fails over cleanly to chase (0 occluded frames)
  const monacoPath = getTrack('monaco').path;
  const sTest = 3050;
  const p = monacoPath.at(sTest, {});
  const towers = [
    { x: p.x, z: p.z, y0: p.y + 6, y1: p.y + 180, hx: 30, hz: 30, rot: 0 },
  ];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    towers.push({ x: p.x + Math.cos(ang) * 24, z: p.z + Math.sin(ang) * 24, y0: p.y - 5, y1: p.y + 180, hx: 16, hz: 16, rot: 0 });
  }
  const sceneryBoxed = { placeBuildings: towers, backdropBuildings: [] };
  const cars = [{ id: 'VER', pos: 1, s: sTest, d: 0, x: p.x, y: p.y, z: p.z, h: p.h, v: 50, out: false, hidden: false, inPit: false }];
  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 4000);
  const dir = createDirector({ camera, path: monacoPath, scenery: sceneryBoxed, cars, onboardAvailable: false });
  dir.refineWithScene({ scenery: sceneryBoxed, trees: [] });
  dir.setCamera('heli');
  dir.setFocus('VER');
  dir.update(1 / 60, { phase: 'racing', speed: 1, t: 10 });
  assert.equal(dir.shot.type, 'chase', `boxed-in heli must fail over to chase, got ${dir.shot.type}`);

  // 3) Narrow shaft / one-side canyon: heli raises elevation / picks clear azimuth without rooftop occlusion
  const oneSide = [{ x: p.x + p.nx * 24, z: p.z + p.nz * 24, y0: p.y - 5, y1: p.y + 120, hx: 16, hz: 16, rot: 0 }];
  const sceneryOne = { placeBuildings: oneSide, backdropBuildings: [] };
  const bWorldOne = buildAnalyticRefinerWorld({ scenery: sceneryOne, buildingsOnly: true });
  const cam2 = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 4000);
  const dir2 = createDirector({ camera: cam2, path: monacoPath, scenery: sceneryOne, cars, onboardAvailable: false });
  dir2.refineWithScene({ scenery: sceneryOne, trees: [] });
  dir2.setCamera('heli');
  dir2.setFocus('VER');
  dir2.update(1 / 60, { phase: 'racing', speed: 1, t: 10 });
  assert.equal(dir2.shot.type, 'heli', `one-sided canyon heli should pick open azimuth, got ${dir2.shot.type}`);
  const dx = p.x - cam2.position.x, dy = (p.y + 0.7) - cam2.position.y, dz = p.z - cam2.position.z;
  const dist = Math.hypot(dx, dy, dz);
  assert.equal(bWorldOne.rayHit(cam2.position.x, cam2.position.y, cam2.position.z, dx / dist, dy / dist, dz / dist, 0.2, dist - 0.8, true), false, 'open-side heli LOS must be clear of building');

  // 4) Wall-hug framing check: las-vegas TV2 (cam#4) lifts clear of tight street wall + catch fence
  const lvPath = getTrack('las-vegas').path;
  const pLv = lvPath.at(120, {});
  const lvCars = [{ id: 'VER', pos: 1, s: 120, d: 0, x: pLv.x, y: pLv.y, z: pLv.z, h: pLv.h, v: 65, out: false, hidden: false, inPit: false }];
  const lvCam = new THREE.PerspectiveCamera(35, 16 / 9, 0.6, 4000);
  const lvDir = createDirector({ camera: lvCam, path: lvPath, scenery: null, cars: lvCars, onboardAvailable: false });
  lvDir.refineWithScene({ scenery: null, trees: [] });
  const tv2 = lvDir.cams[4];
  const a4 = lvPath.at(tv2.s, {}), e4 = lvPath.edge(tv2.s, {});
  const w4 = tv2.side > 0 ? e4.wallL : e4.wallR;
  const d4 = (tv2.x - a4.x) * a4.nx + (tv2.z - a4.z) * a4.nz;
  const clear4 = w4 - Math.abs(d4);
  const hgt4 = tv2.y - a4.y;
  assert.ok(clear4 >= 1.25 || hgt4 >= 6.4, `las-vegas TV2 (cam#4) must not hug wall/fence: clearWall=${clear4.toFixed(2)}m, hgt=${hgt4.toFixed(2)}m`);
});

// 25. Extended analytic solid occluder guard: Jeddah skybridge underside soffit + non-building solids
//     (grandstands, pit building, gantries, road overpasses, extraSolids, solid barrier plinths vs wire mesh).
test('analytic solid occluder world blocks Jeddah skybridge underside and all non-building registered solids', () => {
  const jedPath = getTrack('jeddah').path;
  // 1) Jeddah Hospitality Skybridge #2 (lounge y0=8.30..13.20 spanning x=-132..-16, z=206; underside girder at y=6.75..7.70)
  //    The offending cand-23 cam#13 sat at (-83.1, 7.32, 198.45) looking toward focusS=4268.
  const a4268 = jedPath.at(4268, {});
  const skyScenery = {
    placeBuildings: [
      { x: -74, z: 206, y0: 8.30, y1: 13.20, hx: 57.25, hz: 6.24, rot: 0 },
      { x: -74, z: 206, y0: 9.30, y1: 12.05, hx: 57.20, hz: 8.075, rot: 0 },
    ],
    backdropBuildings: [],
    propLayout: {
      structures: {
        stands: [
          { x: 50, y: 0, z: 0, len: 36, depth: 14, rows: 14, roof: true, bx: 1, bz: 0, top: 9.5, sk: 1.0 },
        ],
        startGantry: { x: 0, y: 0, z: -40, dl: 10, dr: 10, H: 6.4, beam: 1.1, nx: 1, nz: 0, tx: 0, tz: 1 },
      },
      extraSolids: [
        { id: 'bigscreen_0_panel', kind: 'building', pos: [-50, 5.5, 0], half: [0.4, 2.2, 4.0], quat: [0, 0, 0, 1] },
        { id: 'pole_test', kind: 'pole', pos: [0, 4, 50], half: [0.2, 4, 0.2], quat: [0, 0, 0, 1] },
      ],
      barriers: [
        { piece: 'debris_fence_ground_3m', pts: [-10, 0, 30, 0, 10, 0, 30, 0] },
      ],
    },
  };
  const world = buildAnalyticRefinerWorld({ scenery: skyScenery, path: jedPath });
  assert.ok(world.solidCount >= 7, `expected all non-building solids registered, got solidCount=${world.solidCount}`);

  // Ray from Jeddah cut #12 camera (-83.1, 7.32, 198.45) toward focusS=4268 MUST be blocked by expanded skybridge soffit
  const dx = a4268.x - (-83.1), dy = (a4268.y + 0.7) - 7.32, dz = a4268.z - 198.45;
  const dist = Math.hypot(dx, dy, dz);
  assert.equal(
    world.rayHit(-83.1, 7.32, 198.45, dx / dist, dy / dist, dz / dist, 0.05, dist - 1.4, 'solid'),
    true,
    'Jeddah skybridge underside girder/soffit envelope must block cam#13 LOS to focusS=4268',
  );
  // Grandstand back (x=50..64, y=-1..13.3, z=-18..18) blocks in solid mode
  assert.equal(world.rayHit(40, 6, 0, 1, 0, 0, 0.1, 35, 'solid'), true, 'structures.stands must block ray in solid mode');
  // Start gantry overhead span (z=-40, y=6.15..7.75) blocks in solid mode
  assert.equal(world.rayHit(0, 7.0, -50, 0, 0, 1, 0.1, 25, 'solid'), true, 'startGantry beam must block ray in solid mode');
  // extraSolids bigscreen panel blocks, while thin pole is skipped in solid mode
  assert.equal(world.rayHit(-40, 5.5, 0, -1, 0, 0, 0.1, 20, 'solid'), true, 'extraSolids bigscreen panel must block in solid mode');
  assert.equal(world.rayHit(0, 4, 40, 0, 0, 1, 0.1, 20, 'solid'), false, 'kind=pole must not block live solid LOS');
  // Catch-fence concrete plinth (y=0.5 <= solidY1 0.90) blocks solid LOS, while transparent wire mesh above (y=2.2) stays clear
  assert.equal(world.rayHit(0, 0.5, 25, 0, 0, 1, 0.1, 10, 'solid'), true, 'debris_fence concrete plinth must block solid LOS');
  assert.equal(world.rayHit(0, 2.2, 25, 0, 0, 1, 0.1, 10, 'solid'), false, 'transparent upper wire mesh must not block solid LOS');
  assert.equal(world.rayHit(0, 2.2, 25, 0, 0, 1, 0.1, 10, false), true, 'placement mode (filter=false) must still avoid full wire fence');

  // 2) Live director on Jeddah with Hospitality Skybridge #2: trackside cam near s=4268 moves clear of soffit,
  //    and director shot at focusS=4268 has completely unobstructed solid LOS to Leclerc.
  const cars = [{ id: 'leclerc', pos: 1, s: 4268, d: 0, x: a4268.x, y: a4268.y, z: a4268.z, h: a4268.h, v: 76, out: false, hidden: false, inPit: false }];
  const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 4000);
  const dir = createDirector({ camera: cam, path: jedPath, scenery: skyScenery, cars, onboardAvailable: false });
  dir.refineWithScene({ scenery: skyScenery, trees: [] });
  dir.setCamera('auto');
  dir.setFocus('leclerc');
  dir.update(1 / 60, { phase: 'racing', speed: 4, t: 82 });
  const lx = a4268.x - cam.position.x, ly = (a4268.y + 0.7) - cam.position.y, lz = a4268.z - cam.position.z;
  const lDist = Math.hypot(lx, ly, lz);
  assert.equal(
    world.rayHit(cam.position.x, cam.position.y, cam.position.z, lx / lDist, ly / lDist, lz / lDist, 0.05, lDist - 1.4, 'solid'),
    false,
    `Jeddah focusS=4268 live shot (${dir.shot.type}) must have unobstructed LOS clear of skybridge`,
  );

  // 3) Non-building solid wall (grandstand) directly enclosing every camera view triggers clean chase failover
  const standCage = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    standCage.push({
      x: a4268.x + Math.cos(ang) * 14, y: a4268.y, z: a4268.z + Math.sin(ang) * 14,
      len: 30, depth: 12, rows: 20, roof: true, bx: Math.cos(ang), bz: Math.sin(ang), top: 40, sk: 2,
    });
  }
  const standScn = {
    placeBuildings: [{ x: a4268.x, z: a4268.z, y0: a4268.y + 8, y1: a4268.y + 120, hx: 30, hz: 30, rot: 0 }],
    propLayout: { structures: { stands: standCage } },
  };
  const camCage = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 4000);
  const dirCage = createDirector({ camera: camCage, path: jedPath, scenery: standScn, cars, onboardAvailable: false });
  dirCage.refineWithScene({ scenery: standScn, trees: [] });
  dirCage.setCamera('tv');
  dirCage.setFocus('leclerc');
  dirCage.update(1 / 60, { phase: 'racing', speed: 1, t: 10 });
  assert.equal(dirCage.shot.type, 'chase', `trackside TV blocked by grandstand cage must fail over to chase, got ${dirCage.shot.type}`);
});

console.log(`ALL ${passed} TESTS PASSED`);
