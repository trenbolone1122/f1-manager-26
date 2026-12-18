// The floor of the pit garages: a car over a garage bay stands on the bay's apron, floor and mat, never under them.
//   node tests/pit-floor.mjs
// 1. js/pitfloor.js agrees with the garage model as the game loads it (the highest surface a wheel can stand on).
// 2. A car that is driven into a garage is lifted onto the floor by the vehicle physics, and comes down again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { sanitizePitGarageGeometry } from '../js/drive/world/kit/garage-glb.js';
import { bayFloor, createPitFloor, carOnFloor, APRON_EDGE, APRON_Y, FLOOR_Y, MAT_Y, MAT_X, MAT_Z } from '../js/pitfloor.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

await MeshoptDecoder.ready;
function loadBay(file) {
  const b = fs.readFileSync(new URL(file, import.meta.url)), jl = b.readUInt32LE(12), j = JSON.parse(b.slice(20, 20 + jl).toString()), bin = b.slice(20 + jl + 8);
  const node = j.nodes.find((x) => /Main/.test(x.name)), prim = j.meshes[node.mesh].primitives[0];
  const dec = (i) => { const e = j.bufferViews[i].extensions.EXT_meshopt_compression, out = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, new Uint8Array(bin.buffer, bin.byteOffset + (e.byteOffset || 0), e.byteLength), e.mode, e.filter); return { out, stride: e.byteStride }; };
  const pa = j.accessors[prim.attributes.POSITION], pv = dec(pa.bufferView), dv = new DataView(pv.out.buffer), S = node.scale || [1, 1, 1], T = node.translation || [0, 0, 0];
  const P = new Float32Array(pa.count * 3);
  for (let i = 0; i < pa.count; i++) for (let k = 0; k < 3; k++) P[i * 3 + k] = Math.max(dv.getInt16(i * pv.stride + k * 2, true) / 32767, -1) * S[k] + T[k];
  const ia = j.accessors[prim.indices], iv = dec(ia.bufferView), I = iv.stride === 2 ? new Uint16Array(iv.out.buffer.slice(0)) : new Uint32Array(iv.out.buffer.slice(0));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setIndex(new THREE.BufferAttribute(I, 1));
  sanitizePitGarageGeometry(geo, {});
  const pos = geo.getAttribute('position'), idx = geo.index, tris = [];
  for (let t = 0; t < idx.count; t += 3) {
    const q = [0, 1, 2].map((k) => { const i = idx.getX(t + k); return [pos.getX(i), pos.getY(i), pos.getZ(i)]; });
    const [a, b2, c] = q, ux = b2[0] - a[0], uy = b2[1] - a[1], uz = b2[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    if (l > 1e-9 && ny / l > 0.9 && Math.max(a[1], b2[1], c[1]) < 0.25) tris.push(q);
  }
  // highest floor surface of the model at (x, z)
  return (x, z) => {
    let best = 0;
    for (const [a, b2, c] of tris) {
      const d = (b2[2] - c[2]) * (a[0] - c[0]) + (c[0] - b2[0]) * (a[2] - c[2]); if (Math.abs(d) < 1e-12) continue;
      const w0 = ((b2[2] - c[2]) * (x - c[0]) + (c[0] - b2[0]) * (z - c[2])) / d, w1 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      best = Math.max(best, w0 * a[1] + w1 * b2[1] + w2 * c[1]);
    }
    return best;
  };
}

for (const file of ['../assets/models/parts/pit_garage_bay.glb', '../assets/models/parts/pit_garage_bay_lod1.glb']) {
  const model = loadBay(file), name = file.split('/').pop();
  ok(`${name}: where a car's wheels go, the floor of js/pitfloor.js is the floor of the model`, () => {
    // the strip a car uses: its door is at |x| = 4.3, its wheels are 0.8 m either side, it parks 3.65 m inside
    let worstUnder = 0, worstOver = 0, checked = 0;
    for (const sx of [-1, 1]) for (const off of [-0.8, 0, 0.8]) for (let z = -1.6; z <= 6.3; z += 0.05) {
      const x = sx * (4.3 + off), m = model(x, z), f = Math.max(0, bayFloor(x, z));
      // a wheel is a third of a metre long where it meets the ground: it stands on the highest thing under it
      let mNear = m; for (const dz of [-0.2, -0.1, 0.1, 0.2]) mNear = Math.max(mNear, model(x, z + dz));
      if (Math.abs(off) < 0.1 && z > 3.3 && z < 4.0) continue;      // the plate under the middle of the car: no wheel reaches it
      worstUnder = Math.max(worstUnder, m - f); worstOver = Math.max(worstOver, f - mNear); checked++;
    }
    assert.ok(checked > 500);
    assert.ok(worstUnder <= 0.02, `a wheel would be ${(worstUnder * 1000).toFixed(0)} mm under the floor of the model`);
    // the far model has the floor without the mats: a car seen from that far stands 4 cm over it
    assert.ok(worstOver <= (/lod1/.test(name) ? 0.045 : 0.02), `a wheel would float ${(worstOver * 1000).toFixed(0)} mm over the floor of the model`);
  });
}

ok('the heights: lane, apron, floor, mat', () => {
  assert.equal(bayFloor(4.3, APRON_EDGE - 0.01), -1);
  assert.equal(bayFloor(4.3, -0.6), APRON_Y);
  assert.equal(bayFloor(1.0, 2.0), FLOOR_Y);
  assert.equal(bayFloor(4.3, 3.65), MAT_Y);
  assert.equal(bayFloor(-4.3, 3.65), MAT_Y);
  assert.ok(MAT_X[0] < 4.3 - 1 && MAT_X[1] > 4.3 + 1 && MAT_Z[0] < 3.65 - 1.9 && MAT_Z[1] > 3.65 + 1.6, 'a parked car has all four wheels on its mat');
});

// a bay placed like js/scenery/structures.js places it: origin (100, 5, 200), z axis along (0.6, 0.8), scales 0.99, 1.0024, 1
const zx = 0.6, zz = 0.8, sx = 0.99, sy = 1.0024, sz = 1.0;
const inst = { piece: 'pit_garage_bay', matrix: [zz * sx, 0, -zx * sx, 0, 0, sy, 0, 0, zx * sz, 0, zz * sz, 0, 100, 5, 200, 1] };
const floor = createPitFloor([{ piece: 'pit_wall_stand', matrix: inst.matrix }, inst]);
const W = (lx, lz) => [100 + zz * sx * lx + zx * sz * lz, 200 - zx * sx * lx + zz * sz * lz];
ok('a placed bay: world points land on the right part of the floor, the lane in front of it is the lane', () => {
  assert.equal(floor.count, 1);
  const y = (lx, lz, yLane = 5) => floor.yAt(...W(lx, lz), yLane);
  assert.equal(y(4.3, -3.25), 5, 'the pit box is on the lane');
  assert.ok(Math.abs(y(4.3, -0.6) - (5 + sy * APRON_Y)) < 1e-9);
  assert.ok(Math.abs(y(4.3, 3.65) - (5 + sy * MAT_Y)) < 1e-9);
  assert.ok(Math.abs(y(-4.3, 3.65) - (5 + sy * MAT_Y)) < 1e-9);
  assert.equal(y(9.5, 3.0), 5, 'beside the bay');
  assert.equal(y(4.3, 3.65, 5.4), 5.4, 'where the lane is higher than the bay floor the lane is what shows');
  // no jump anywhere on the way in: under 1 cm per 2 cm travelled
  let prev = y(4.3, -2), worst = 0;
  for (let lz = -2; lz <= 6.3; lz += 0.02) { const v = y(4.3, lz); worst = Math.max(worst, Math.abs(v - prev)); prev = v; }
  assert.ok(worst < 0.01, `a step of ${(worst * 1000).toFixed(1)} mm`);
});
ok('a car: parked on its mat it is level and 16 cm up; half out of the door its nose is lower than its tail', () => {
  const hOut = Math.atan2(-zx, -zz);      // nose towards the lane
  const p = carOnFloor(floor, ...W(4.3, 3.65), hOut, 5, {});
  assert.ok(Math.abs(p.lift - sy * MAT_Y) < 1e-6 && Math.abs(p.pitch) < 1e-6, JSON.stringify(p));
  const q = carOnFloor(floor, ...W(4.3, 0.2), hOut, 5, {});      // front axle on the lane, rear axle on the mat
  assert.ok(q.lift > 0.03 && q.lift < MAT_Y && q.pitch > 0.02, JSON.stringify(q));
  const far = carOnFloor(floor, ...W(4.3, -30), hOut, 5, {});
  assert.equal(far.lift, 0); assert.equal(far.pitch, 0);
});

// ---- the car that is driven (the rigid-body solver the game runs with): parked in a garage, then out again
const { createWorld, initRapier, STEP } = await import('../js/drive/world.js');
await initRapier();
for (const circuitId of ['monza', 'spa']) {
  ok(`driven car at ${circuitId}: parked in a garage it stands on the mat, driving out it comes down onto the lane`, () => {
    const w = createWorld({ circuitId, mode: 'trial', useRapier: true });
    w.solids.removeTag('track-pit-front');      // the garages are open once their bays are placed (js/drive/world/props.js)
    const path = w.path, sg = path.pit.sign, sb = w.pit.box.s, e = path.edge(sb, {}), wall = Math.abs(sg > 0 ? e.wallL : e.wallR), a = path.at(sb, {});
    // the bay of this box, as js/scenery/structures.js places it: on the wall line, z axis away from the track
    const bzx = sg * a.nx, bzz = sg * a.nz;
    path.pit.floor = createPitFloor([{ piece: 'pit_garage_bay', matrix: [bzz, 0, -bzx, 0, 0, 1, 0, 0, bzx, 0, bzz, 0, a.x + sg * wall * a.nx, a.y, a.z + sg * wall * a.nz, 1] }]);
    // door x = +4.3 of the bay: along its x axis (bzz, -bzx)
    const px = a.x + sg * wall * a.nx + bzz * 4.3 + bzx * 3.65, pz = a.z + sg * wall * a.nz - bzx * 4.3 + bzz * 3.65;
    const pr = path.project(px, pz, sb), hOut = Math.atan2(-bzx, -bzz), ap = path.at(pr.s, {});
    w.body.setKinematicPose({ s: pr.s, d: pr.d, x: px, y: ap.y, z: pz, h: hOut, pitch: 0, roll: 0, speed: 0, inPitLane: true, gear: 1 }, STEP);
    for (let t = 0; t < 1.0; t += STEP) w.step(STEP, { throttle: 0, brake: 0, steer: 0 });
    const up = w.body.y - a.y;      // above the ground the bay stands on
    assert.ok(Math.abs(up - MAT_Y) < 0.015, `parked, the car is ${(up * 1000).toFixed(0)} mm above the bay's ground, the mat is ${(MAT_Y * 1000).toFixed(0)}`);
    assert.ok(Math.hypot(w.body.x - px, w.body.z - pz) < 0.3, 'the car moved while it stood');
    let maxStep = 0, prevUp = up, out = false, maxUp = 0;
    for (let t = 0; t < 6 && !out; t += STEP) {
      w.step(STEP, { throttle: 0.35, brake: 0, steer: 0 });
      const depth = (w.body.x - (a.x + sg * wall * a.nx)) * bzx + (w.body.z - (a.z + sg * wall * a.nz)) * bzz;
      const lane = path.at(w.body.s, {}).y, u = w.body.y - a.y;
      maxStep = Math.max(maxStep, Math.abs(u - prevUp)); prevUp = u; maxUp = Math.max(maxUp, u);
      // neither axle is ever under the floor it is over (nose-up pitch is negative)
      for (const [off, name] of [[1.836, 'front'], [-1.564, 'rear']]) {
        const dAx = depth - off, yAx = u - w.body.pitch * off, f = Math.max(lane - a.y, bayFloor(4.3, dAx));
        if (dAx > -1.0 && dAx < 6.2) assert.ok(yAx > f - 0.025, `${name} axle at depth ${dAx.toFixed(2)} is ${(yAx * 1000).toFixed(0)} mm up, the floor ${(f * 1000).toFixed(0)}`);
      }
      if (depth < -4.2) { out = true; prevUp = w.body.y - lane; }
    }
    assert.ok(out, 'the car did not drive out of the garage');
    assert.ok(Math.abs(prevUp) < 0.02, `back on the lane the car is ${(prevUp * 1000).toFixed(0)} mm off it`);
    assert.ok(maxStep < 0.02, `the car jumps ${(maxStep * 1000).toFixed(0)} mm in one step`);
    assert.ok(maxUp < MAT_Y + 0.04);
  });
}
console.log(`pit-floor: ${n} checks passed`);
