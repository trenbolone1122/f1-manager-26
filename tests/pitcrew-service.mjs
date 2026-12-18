// Exercise the same instanced meshes, actor coordinates and stop snapshots used in the two live views.
// node tests/pitcrew-service.mjs
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { loadPitModels, createPitService, HUBS } from '../js/race/pitcrew-service.js';
import { landmarks, BONE_COUNT } from '../js/race/mechanic-rig.js';
import { JOINT } from '../js/race/mechanic-bind.js';
import { inspectSurfaces } from './support/pit-surface.mjs';
import {
  buildDrivePitSnapshot, createTeamBoxState, stepTeamBoxState,
} from '../js/race/pitstop-choreo.js';

const path = { pit: { sign: 1, entryS: -200 }, delta: (a, b) => b - a };
const box = { i: 0, s: 0, x: 0, y: 0, z: 0, h: 0, slope: 0, front: 3.20, gntBoxLat: 0, gntSz: 1 };
const c = new THREE.Color('#1e90ff');
const colsOf = [{ kit: c, helm: c, stripe: c, glove: c, accent: c }];
const teamsHere = [{ id: 'test' }];
const mat = new THREE.Matrix4();
function pos(pool, i = 0) {
  pool.getMatrixAt(i, mat);
  return new THREE.Vector3().setFromMatrixPosition(mat);
}
const fetchBefore = globalThis.fetch;
async function localModels(quality) {
  globalThis.fetch = async url => new Response(readFileSync(new URL(url)));
  try { return await loadPitModels(quality); }
  finally { globalThis.fetch = fetchBefore; }
}

// Decode the exact bone palette sent to the vertex shader. Testing the
// requested motion alone cannot catch an offset between a tool and its hand.
function skinPoint(pool, instance, id, point) {
  const row = pool.userData.team.getZ(instance);
  const data = pool.material.userData.uniforms.uJoints.value.image.data;
  const start = (row * BONE_COUNT + id) * 8;
  const rot = new THREE.Quaternion().fromArray(data, start);
  assert(Math.abs(rot.length() - 1) < 1e-5);
  const delta = new THREE.Quaternion().fromArray(data, start + 4).multiply(rot.clone().conjugate());
  pool.getMatrixAt(instance, mat);
  return point.clone().applyQuaternion(rot)
    .add(new THREE.Vector3(delta.x, delta.y, delta.z).multiplyScalar(2)).applyMatrix4(mat);
}

for (const quality of ['high', 'med', 'low']) {
  const surfaces=inspectSurfaces();
  const group = new THREE.Group();
  const resources = [];
  const service = await createPitService({
    ctx: { quality, path, hasPitKit: true }, teamsHere, colsOf, group,
    meshes: await localModels(quality), own: value => (resources.push(value), value), pushLed() {},
  });
  const S = createTeamBoxState(0, 'test');
  const get = name => group.getObjectByName(name);
  const drive = { id: 'a', teamId: 'test', s: -20, w: { isPlayer: true, tyres: { compound: 'S' } } };
  const pit = { phase: 'in', selected: 'H', workElapsed: 0, baseStopDuration: 2.4, fromCompound: 'S' };
  const world = { pit, time: 0 }, actor = { x: 0.12, y: 0, z: 0.05, h: 0, pitch: 0 };
  let adapter;
  const jack = get('crew-JackLift');
  const lastPad = new Map(), lastBoot = new Map(), plants = new Set(), air = new Set();
  const hit = Array.from({ length: 4 }, () => new Set());
  function serviceContacts() {
    if (S.stage !== 'work') return;
    const guns = get('crew-GunnerWork'), tools = get('Eq_WheelGun'), C = S.choreo;
    for (let i = 0; i < 4; i++) {
      const side = i % 2 ? -1 : 1, axle = i >> 1, hub = HUBS[axle];
      const wheels = get(axle ? 'Eq_WheelR' : 'Eq_WheelF');
      for (const l of landmarks) {
        const key = i + ':' + l.s;
        const pad = skinPoint(guns, i, l.first, l.knee);
        if (lastPad.has(key)) assert(pad.distanceTo(lastPad.get(key)) < .001, 'knee drift');
        lastPad.set(key, pad);
        tools.getMatrixAt(i, mat);
        const grip = (l.s > 0 ? new THREE.Vector3(.094,-.032,.012) :
          new THREE.Vector3(-.013,-.078,-.092)).applyMatrix4(mat);
        assert(skinPoint(guns,i,l.first+5,l.palm).distanceTo(grip) < .001, 'wheel tool grip');
        for (const role of ['TyreHold','TyreEmpty']) {
          const person = get('crew-'+role), footKey = role + key;
          const boot = skinPoint(person,i,l.first+2,l.ankle), prev = lastBoot.get(footKey);
          if (boot.y > .09175 + .032) air.add(footKey);
          if (prev && prev.y < .09185 && boot.y < .09185) {
            assert(prev.distanceTo(boot) < .002, 'sliding boot ' + footKey);
            plants.add(footKey);
          }
          lastBoot.set(footKey,boot);
          if (C.wheelInHands[i]) {
            const wheel = pos(wheels, (i % 2) * 2 + (role === 'TyreHold' ? 0 : 1));
            const palm = skinPoint(person,i,l.first+5,l.palm).sub(wheel);
            assert(Math.abs(palm.x) < .150 && Math.abs(Math.hypot(palm.y,palm.z) - .378) < .002,
              role + ' hand off tread');
          }
        }
      }
      if (C.gunIn[i] >= .55) {
        tools.getMatrixAt(i,mat);
        const socket = new THREE.Vector3(0,0,.265).applyMatrix4(mat);
        const target = new THREE.Vector3(actor.x + side * (hub.x + (axle ? .196 : .162)),
          actor.y + hub.y + S.lift - S.pitch * hub.z, actor.z + hub.z);
        assert(socket.distanceTo(target) < .005, 'missed hub during torque');
        hit[i].add(C.swapCommitted ? 'on' : 'off');
      }
    }
    if (C.steadyIn === 1 && C.wingIn === 1) {
      for (const l of landmarks) for (let i=0; i<2; i++) {
        const side = i === 0 ? 1 : -1;
        const hand = skinPoint(get('crew-Stabilizer'),i,l.first+5,l.palm);
        const wing = skinPoint(get('crew-GunnerReady'),i,l.first+5,l.palm);
        assert(Math.abs((hand.x-actor.x)*side-.56)<.003);
        assert(Math.abs(hand.y-S.lift-(l.s*side>0?.656:.533))<.004);
        assert(Math.abs(wing.y-S.lift-.328)<.004 && Math.abs(wing.z-actor.z-2.47)<.065);
      }
    }
  }
  function testGrip() {
    // Palm centres in the supplied JackLift pose follow both bar grips over
    // the whole stroke, including the diagonal step clear for release.
    for (let i = 0; i < 2; i++) {
      const bar = get(i ? 'Eq_JackRearArm' : 'Eq_JackFrontArm');
      for (const side of [-1, 1]) {
        bar.getMatrixAt(0, mat);
        const grip = new THREE.Vector3(side * (i ? 0.220 : 0.209), i ? 0.64 : 0.66, i ? -0.94 : -0.82).applyMatrix4(mat);
        const bind = landmarks.find(l => l.s === side);
        const hand = skinPoint(jack, i, bind.first + 5, bind.palm);
        assert(hand.distanceTo(grip) < 0.015, 'jack grip separated from hand');
      }
    }
  }
  function testSkin() {
    const rows = new Set();
    for (const role of ['GunnerWork', 'TyreHold', 'TyreEmpty', 'GunnerReady', 'Stabilizer', 'JackLift', 'StandReady']) {
      const pool = get('crew-' + role);
      const u = pool.material.userData.uniforms;
      for (let i = 0; i < pool.count; i++) {
        const row = pool.userData.team.getZ(i);
        assert(!rows.has(row), 'two mechanics share a pose slot');
        rows.add(row);
        const start = row * BONE_COUNT * 8;
        assert(u.uJoints.value.image.data.subarray(start, start + BONE_COUNT * 8).every(Number.isFinite));
        if(S.stage==='work'&& pit.penaltyRemaining===0)surfaces.evaluate(pool,i,role);
        for (const l of landmarks) {
          const bone = (j, v) => skinPoint(pool, i, l.first + j, v);
          assert(bone(3, l.elbow).distanceTo(bone(4, l.elbow)) < .002, role + ' elbow separates');
          assert(bone(4, l.wrist).distanceTo(bone(5, l.wrist)) < .002, role + ' wrist separates');
          assert(bone(0, l.knee).distanceTo(bone(1, l.knee)) < .006, role + ' knee separates');
          if (role.startsWith('Gunner')) {
            const pad = bone(0, l.knee), foot = bone(2, l.ankle);
            assert(Math.abs(pad.y - .086) < .002 && Math.abs(foot.y - .224) < .002,
              role + ' contact heights: knee ' + pad.y + ', ankle ' + foot.y);
          }
        }
      }
    }
    assert.equal(rows.size, 19);
  }
  function frame(dt = 1 / 60, distance = 5) {
    world.time += dt;
    adapter = buildDrivePitSnapshot(world, [drive], adapter);
    stepTeamBoxState(S, { ...adapter, path, box, dts: dt, isDriveMode: true });
    service.begin(0);
    service.draw(box, S, distance, world.time, actor);
    service.endFrame(false);
    for (const pool of get('pit-service').children) {
      assert(pool.count <= pool.instanceMatrix.count, pool.name);
      assert(pool.instanceMatrix.array.subarray(0, pool.count * 16).every(Number.isFinite), pool.name);
      for (const a of pool.userData.attributes) assert(a.array.every(Number.isFinite), a.name);
    }
    if (distance < 180 && S.crewAlpha === 1) {
      assert.equal(service.stats.figures, 19);
      assert.equal(get('Eq_WheelGun').count, 4);
      assert.equal(get('Eq_JackFrontArm').count, 1);
      assert.equal(get('Eq_JackRearArm').count, 1);
      assert.equal(service.stats.tyres + S.choreo.wheelInHands.filter(v => !v).length, 8);
      testGrip();
      serviceContacts();
      testSkin();
    }
  }
  frame();
  assert.equal(S.stage, 'ready');
  assert.equal(S.to, 'H');
  assert(Math.abs(pos(get('Eq_JackRearBase')).x) > 1.4);
  assert.equal(service.stats.nearFigures, quality === 'low' ? 0 : 19);
  for (const role of ['JackLift', 'TyreHold', 'TyreEmpty']) {
    const { position, _link, _mix, _shape } = get('crew-' + role).geometry.attributes;
    assert.equal(_shape.count,position.count);
    assert.equal(_mix.count,position.count);
    const seen = new Set();
    let kneePoints = 0;
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      let sum=0;
      for (let c=0; c<4; c++) {
        const id=_link.array[4*i+c], weight=_mix.array[4*i+c];
        assert(id<BONE_COUNT);
        sum+=weight;
        if(!weight)continue;
        seen.add(id);
        if(y<.61 && y>.32) {
          const leg=position.getX(i)>0?JOINT.LeftThigh:JOINT.RightThigh;
          assert(id===leg||id===leg+1,role+' knee must not follow hand target');
          kneePoints++;
        }
      }
      assert.equal(sum,255);
    }
    assert(kneePoints > 100);
    // The fourth node in each digit chain is its unweighted fingertip marker.
    assert.equal(BONE_COUNT,63);
    for(const [key,id] of Object.entries(JOINT)) {
      if (!key.endsWith('4')) assert(seen.has(id),role+' missing painted influence: '+key);
    }
  }
  const waitingHands = get('crew-GunnerWork').userData.motion.array.slice();
  drive.s = 0; pit.phase = 'stop'; pit.penaltyRemaining = 2;
  for (let i = 0; i < 60; i++) frame();
  assert.equal(S.choreo.phase, 'penalty');
  assert.equal(S.own, 0);
  assert.equal(S.lift, 0);
  assert.equal(S.choreo.displayCompound, 'S');
  assert.equal(service.stats.tyres, 4);
  pit.penaltyRemaining = 0;
  for (let k = 1; k <= 26; k++) {
    pit.workElapsed = k * .01;
    frame(.01);
  }
  assert(S.lift > 0.04);
  assert.notDeepEqual(get('crew-GunnerWork').userData.motion.array, waitingHands);
  assert(Math.abs(pos(get('Eq_JackRearBase')).x - actor.x) < 0.30);
  const camFreeze = get('crew-JackLift').instanceMatrix.array.slice();
  frame(0);
  assert.deepEqual(get('crew-JackLift').instanceMatrix.array, camFreeze);

  // Find both boundaries of each handoff and compare the free wheel's location with
  // the corresponding signed vehicle hub. No duplicate set on the car in transit.
  let detached = 0, attached = 0;
  for (let t = 0.27; t <= 2.4; t += 0.01) {
    const prev = S.choreo.wheelInHands.slice();
    const saved = [0, 1].map(i => pos(get(i ? 'Eq_WheelR' : 'Eq_WheelF')));
    pit.workElapsed = t;
    frame(0.01);
    for (const axle of [0, 1]) {
      const k = axle * 2, wheel = get(axle ? 'Eq_WheelR' : 'Eq_WheelF');
      const held = S.choreo.wheelInHands[k];
      if (held) {
        assert.equal(wheel.count, 4);
        assert(pos(wheel, 0).distanceTo(pos(wheel, 1)) > 0.90);
        if (!prev[k]) {
          const p = pos(wheel, 1);
          assert(Math.abs(p.x - actor.x - HUBS[axle].x - S.choreo.wheelOut[k]) < 0.01);
          assert(Math.abs(p.z - actor.z - HUBS[axle].z) < 0.01);
          detached++;
        }
      } else if (prev[k]) {
        assert(Math.abs(saved[axle].x - actor.x - HUBS[axle].x - S.choreo.wheelOut[k]) < 0.03);
        assert(Math.abs(saved[axle].z - actor.z - HUBS[axle].z) < 0.01);
        attached++;
      }
    }
  }
  assert.equal(detached, 2);
  assert.equal(attached, 2);
  assert.equal(air.size,16);
  assert.equal(plants.size,16);
  surfaces.verify();
  for (const phases of hit) assert.deepEqual([...phases],['off','on']);
  assert.equal(S.choreo.displayCompound, 'H');
  pit.holdTraffic = true; pit.workElapsed = 2.4;
  frame();
  assert.equal(S.choreo.phase, 'hold_traffic');
  assert.equal(S.lift, 0);
  pit.phase = 'out'; drive.s = 2;
  frame();
  assert.equal(S.stage, 'hold');
  assert.equal(S.choreo.active, false);
  for (const which of ['Front', 'Rear']) assert(Math.abs(pos(get('Eq_Jack' + which + 'Base')).x) > 1.4);
  frame(1 / 60, 275);
  assert.equal(service.stats.calls, 0);
  assert(!get('pit-service').visible);
  service.dispose();
  for (const r of resources) r?.dispose?.();
  console.log(quality + ': ready, penalty, lift, pause, tyre exchange, traffic hold, clear and cull passed');
}

// Watch consumes total stationary time. The model clears penalty on arrival,
// so retain the penalty observed on approach but do not add it to Drive's work clock.
const S = createTeamBoxState(0, 'test');
const car = { id: 'b', teamId: 'test', inPit: true, s: -18, pitPhase: 'in', compound: 'M', penalty: 5 };
const step = () => stepTeamBoxState(S, { path, box, cars: [car], dts: 1 / 60 });
step();
Object.assign(car, { s: 0, pitPhase: 'stop', penalty: 0, pit: { t: 2.1, dur: 7.5, to: 'H' } });
step();
assert(S.choreo.servingPenalty);
assert.equal(S.lift, 0);
car.pit.t = 6.15;
step();
assert(S.lift > 0);
assert(S.choreo.wheelInHands.every(Boolean));
console.log('watch: total stop clock and penalty carry-over passed');
