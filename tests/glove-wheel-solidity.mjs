// Regression test: exact skinned glove mesh vs steering wheel button/bridge/paddle solidity,
// wrapped rubber-grip seating, cockpit static clearance, and anatomical driver visibility
// across steering wheel lock angles (-140°..+140°) and paddle shift flicks.
// Run: node tests/glove-wheel-solidity.mjs
globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';
import {
  GRIP_KNUCKLE_OFFSET,
  buildSolidCollider,
  createHitResult,
  createRuntimeBodyRig,
  queryCapsuleBVH,
} from '../js/drive/cockpit/driver.js';
import { GLOVE_S_CUFF, reshapeRigGloves } from '../js/drive/cockpit/glove.js';
import { bindWheelPaddles } from '../js/drive/cockpit/wheel.js';
import { collectWheelHardwareTriangles } from '../js/drive/cockpit/wheel-detail.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEG = Math.PI / 180;
const WHEEL_TILT = 0.22;
const STEER_POS = new THREE.Vector3(0, 0.602, 0.632);

const EXPECTED_SHA = {
  'assets/models/parts/driver_body.glb': 'bda6547c616f357aad4a69ca2004fc74c23dcc90dbb2bde56f2b614bb309b537',
  'assets/models/parts/driver_lod1.glb': 'f6973d3eb384b2e4f05e57700d01549f0de098a5f8cb0d68dd1e30c5efa4b056',
};

// Angles cover normal cockpit lock (-60°..+60°) and full mechanical LUT lock (-140°..+140°).
const TEST_ANGLES = [-140, -120, -90, -60, -45, -30, -15, 0, 15, 30, 45, 60, 90, 120, 140];

async function loadGlb(relPath) {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(() => ({ name: 'KHR_texture_basisu', loadTexture: () => Promise.resolve(new THREE.Texture()) }));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

// ---------------------------------------------------------------------------
// Exact per-mesh BVH (vertex-to-triangle distance, ray-parity containment,
// and Möller triangle-triangle intersection).
// ---------------------------------------------------------------------------
function buildMeshBVH(tris) {
  const n = tris.length / 9;
  const order = new Int32Array(n);
  const cxs = new Float32Array(n), cys = new Float32Array(n), czs = new Float32Array(n);
  const bminX = new Float32Array(n), bminY = new Float32Array(n), bminZ = new Float32Array(n);
  const bmaxX = new Float32Array(n), bmaxY = new Float32Array(n), bmaxZ = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    order[i] = i;
    const o = i * 9;
    const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
    const bx = tris[o + 3], by = tris[o + 4], bz = tris[o + 5];
    const cx = tris[o + 6], cy = tris[o + 7], cz = tris[o + 8];
    bminX[i] = Math.min(ax, bx, cx); bmaxX[i] = Math.max(ax, bx, cx);
    bminY[i] = Math.min(ay, by, cy); bmaxY[i] = Math.max(ay, by, cy);
    bminZ[i] = Math.min(az, bz, cz); bmaxZ[i] = Math.max(az, bz, cz);
    cxs[i] = (ax + bx + cx) / 3; cys[i] = (ay + by + cy) / 3; czs[i] = (az + bz + cz) / 3;
  }
  const nodes = [];
  function build(start, count) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = start; i < start + count; i++) {
      const idx = order[i];
      if (bminX[idx] < minX) minX = bminX[idx]; if (bmaxX[idx] > maxX) maxX = bmaxX[idx];
      if (bminY[idx] < minY) minY = bminY[idx]; if (bmaxY[idx] > maxY) maxY = bmaxY[idx];
      if (bminZ[idx] < minZ) minZ = bminZ[idx]; if (bmaxZ[idx] > maxZ) maxZ = bmaxZ[idx];
    }
    const ni = nodes.length;
    nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, start, count, left: -1, right: -1 });
    if (count <= 8) return ni;
    const dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    const arr = dx >= dy && dx >= dz ? cxs : (dy >= dz ? cys : czs);
    const midVal = dx >= dy && dx >= dz ? (minX + maxX) * 0.5 : (dy >= dz ? (minY + maxY) * 0.5 : (minZ + maxZ) * 0.5);
    let l = start, r = start + count - 1;
    while (l <= r) {
      if (arr[order[l]] < midVal) l++;
      else { const t = order[l]; order[l] = order[r]; order[r] = t; r--; }
    }
    let leftCnt = l - start;
    if (leftCnt === 0 || leftCnt === count) leftCnt = count >> 1;
    nodes[ni].left = build(start, leftCnt);
    nodes[ni].right = build(start + leftCnt, count - leftCnt);
    nodes[ni].count = 0;
    return ni;
  }
  if (n > 0) build(0, n);
  const packed = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    const s = order[i] * 9, d = i * 9;
    for (let k = 0; k < 9; k++) packed[d + k] = tris[s + k];
  }
  return { nodes, tris: packed, count: n };
}

function pointTriDistSq(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = apx - v * abx, dy = apy - v * aby, dz = apz - v * abz;
    return dx * dx + dy * dy + dz * dz;
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = apx - w * acx, dy = apy - w * acy, dz = apz - w * acz;
    return dx * dx + dy * dy + dz * dz;
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const dx = bpx - w * (cx - bx), dy = bpy - w * (cy - by), dz = bpz - w * (cz - bz);
    return dx * dx + dy * dy + dz * dz;
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  const dx = apx - abx * v - acx * w, dy = apy - aby * v - acy * w, dz = apz - abz * v - acz * w;
  return dx * dx + dy * dy + dz * dz;
}

function queryPointDist(bvh, px, py, pz, maxD) {
  if (!bvh.count) return maxD;
  let bestSq = maxD * maxD;
  const { nodes, tris } = bvh;
  const st = [0];
  while (st.length) {
    const nd = nodes[st.pop()];
    const dx = px < nd.minX ? nd.minX - px : (px > nd.maxX ? px - nd.maxX : 0);
    const dy = py < nd.minY ? nd.minY - py : (py > nd.maxY ? py - nd.maxY : 0);
    const dz = pz < nd.minZ ? nd.minZ - pz : (pz > nd.maxZ ? pz - nd.maxZ : 0);
    if (dx * dx + dy * dy + dz * dz >= bestSq) continue;
    if (nd.count > 0) {
      for (let i = nd.start; i < nd.start + nd.count; i++) {
        const o = i * 9;
        const d2 = pointTriDistSq(px, py, pz, tris[o], tris[o + 1], tris[o + 2], tris[o + 3], tris[o + 4], tris[o + 5], tris[o + 6], tris[o + 7], tris[o + 8]);
        if (d2 < bestSq) bestSq = d2;
      }
    } else {
      st.push(nd.left, nd.right);
    }
  }
  return Math.sqrt(bestSq);
}

function isPointInsideBVH(bvh, px, py, pz) {
  if (!bvh.count) return false;
  const root = bvh.nodes[0];
  if (px < root.minX || px > root.maxX || py < root.minY || py > root.maxY || pz < root.minZ || pz > root.maxZ) return false;
  const dirs = [[0.9961, 0.0621, 0.0621], [0.0583, 0.9964, 0.0617], [0.0619, 0.0587, 0.9963]];
  let votes = 0;
  const { nodes, tris } = bvh;
  for (const [rx, ry, rz] of dirs) {
    let hits = 0;
    const invX = 1 / rx, invY = 1 / ry, invZ = 1 / rz;
    const st = [0];
    while (st.length) {
      const nd = nodes[st.pop()];
      let tmin = 0, tmax = Infinity;
      let t1 = (nd.minX - px) * invX, t2 = (nd.maxX - px) * invX;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      t1 = (nd.minY - py) * invY; t2 = (nd.maxY - py) * invY;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      t1 = (nd.minZ - pz) * invZ; t2 = (nd.maxZ - pz) * invZ;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmax < tmin) continue;
      if (nd.count > 0) {
        for (let i = nd.start; i < nd.start + nd.count; i++) {
          const o = i * 9;
          const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
          const e1x = tris[o + 3] - ax, e1y = tris[o + 4] - ay, e1z = tris[o + 5] - az;
          const e2x = tris[o + 6] - ax, e2y = tris[o + 7] - ay, e2z = tris[o + 8] - az;
          const hx = ry * e2z - rz * e2y, hy = rz * e2x - rx * e2z, hz = rx * e2y - ry * e2x;
          const a = e1x * hx + e1y * hy + e1z * hz;
          if (a > -1e-9 && a < 1e-9) continue;
          const f = 1 / a;
          const sx = px - ax, sy = py - ay, sz = pz - az;
          const u = f * (sx * hx + sy * hy + sz * hz);
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = f * (rx * qx + ry * qy + rz * qz);
          if (v < 0 || u + v > 1) continue;
          const t = f * (e2x * qx + e2y * qy + e2z * qz);
          if (t > 1e-6) hits++;
        }
      } else {
        st.push(nd.left, nd.right);
      }
    }
    if ((hits & 1) === 1) votes++;
  }
  return votes >= 2;
}

function segTriIntersect(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
  const det = e1x * hx + e1y * hy + e1z * hz;
  if (det > -1e-12 && det < 1e-12) return false;
  const inv = 1 / det;
  const sx = ox - ax, sy = oy - ay, sz = oz - az;
  const u = inv * (sx * hx + sy * hy + sz * hz);
  if (u < -1e-7 || u > 1 + 1e-7) return false;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = inv * (dx * qx + dy * qy + dz * qz);
  if (v < -1e-7 || u + v > 1 + 1e-7) return false;
  const t = inv * (e2x * qx + e2y * qy + e2z * qz);
  return t >= -1e-7 && t <= 1 + 1e-7;
}

function triTriIntersect(a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z) {
  return segTriIntersect(a0x, a0y, a0z, a1x - a0x, a1y - a0y, a1z - a0z, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z)
      || segTriIntersect(a1x, a1y, a1z, a2x - a1x, a2y - a1y, a2z - a1z, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z)
      || segTriIntersect(a2x, a2y, a2z, a0x - a2x, a0y - a2y, a0z - a2z, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z)
      || segTriIntersect(b0x, b0y, b0z, b1x - b0x, b1y - b0y, b1z - b0z, a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z)
      || segTriIntersect(b1x, b1y, b1z, b2x - b1x, b2y - b1y, b2z - b1z, a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z)
      || segTriIntersect(b2x, b2y, b2z, b0x - b2x, b0y - b2y, b0z - b2z, a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z);
}

function triIntersectsBVH(bvh, a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z) {
  if (!bvh.count) return false;
  const minX = Math.min(a0x, a1x, a2x), maxX = Math.max(a0x, a1x, a2x);
  const minY = Math.min(a0y, a1y, a2y), maxY = Math.max(a0y, a1y, a2y);
  const minZ = Math.min(a0z, a1z, a2z), maxZ = Math.max(a0z, a1z, a2z);
  const { nodes, tris } = bvh;
  const st = [0];
  while (st.length) {
    const nd = nodes[st.pop()];
    if (maxX < nd.minX || minX > nd.maxX || maxY < nd.minY || minY > nd.maxY || maxZ < nd.minZ || minZ > nd.maxZ) continue;
    if (nd.count > 0) {
      for (let i = nd.start; i < nd.start + nd.count; i++) {
        const o = i * 9;
        if (triTriIntersect(a0x, a0y, a0z, a1x, a1y, a1z, a2x, a2y, a2z,
          tris[o], tris[o + 1], tris[o + 2], tris[o + 3], tris[o + 4], tris[o + 5], tris[o + 6], tris[o + 7], tris[o + 8])) {
          return true;
        }
      }
    } else {
      st.push(nd.left, nd.right);
    }
  }
  return false;
}

const out = [];
const run = async (name, fn) => {
  const t0 = Date.now();
  const detail = await fn();
  out.push(`ok  ${name}${detail ? '  [' + detail + ']' : ''}  (${Date.now() - t0} ms)`);
};

// 1. Master GLB immutability & DRIVER_BODY_URL twin contract
await run('master driver GLBs byte-identical and DRIVER_BODY_URL import intact', () => {
  for (const [rel, expected] of Object.entries(EXPECTED_SHA)) {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(hash, expected, `${rel} sha256 mismatch`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/models/parts/driver_body.opt.glb')), 'driver_body.opt.glb twin missing');
  const drvSrc = fs.readFileSync(path.join(ROOT, 'js/drive/cockpit/driver.js'), 'utf8');
  const idxSrc = fs.readFileSync(path.join(ROOT, 'js/drive/cockpit/index.js'), 'utf8');
  assert.match(drvSrc, /\bDRIVER_BODY_URL\b/, 'driver.js must import DRIVER_BODY_URL');
  assert.match(idxSrc, /\bDRIVER_BODY_URL\b/, 'index.js must preload DRIVER_BODY_URL');
  return 'sha256 + opt twin + DRIVER_BODY_URL verified';
});

// Load real GLB assets once for geometry tests
const [bodyG, wheelG, cockpitG, carG, ctrlG] = await Promise.all([
  loadGlb('assets/models/parts/driver_body.glb'),
  loadGlb('assets/models/parts/steering_wheel.glb'),
  loadGlb('assets/models/parts/cockpit.glb'),
  loadGlb('assets/models/parts/car_body.glb'),
  loadGlb('assets/models/parts/cockpit_controls.glb'),
]);

// Verify steering wheel grip anchors from actual GLB
wheelG.scene.updateMatrixWorld(true);
const gripLNode = wheelG.scene.getObjectByName('Grip_L');
const gripRNode = wheelG.scene.getObjectByName('Grip_R');
assert.ok(gripLNode && gripRNode, 'steering_wheel.glb must define Grip_L and Grip_R anchors');
const GRIP_L = new THREE.Vector3();
const GRIP_R = new THREE.Vector3();
gripLNode.getWorldPosition(GRIP_L);
gripRNode.getWorldPosition(GRIP_R);

function wheelMeshBVH(o) {
  const pos = o.geometry.attributes.position;
  const idx = o.geometry.index;
  const count = idx ? idx.count : pos.count;
  const tris = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const vi = idx ? idx.getX(i) : i;
    v.fromBufferAttribute(pos, vi).applyMatrix4(o.matrixWorld);
    tris[i * 3] = v.x; tris[i * 3 + 1] = v.y; tris[i * 3 + 2] = v.z;
  }
  return { name: o.name, bvh: buildMeshBVH(tris) };
}

// Build per-mesh BVHs at rest, and additionally at half/full pull about the
// runtime hinges. The old rest-only test could not detect blade penetration.
const wheelMeshes = [];
wheelG.scene.traverse((o) => {
  if (o.isMesh && !o.name.startsWith('Wheel_ExteriorProxy')) wheelMeshes.push(wheelMeshBVH(o));
});
// Include the precision parts appended to the material buckets at runtime.
// They are deliberately not present in the GLB and used to escape this sweep.
const installedHardware = collectWheelHardwareTriangles(wheelG.scene);
for (const family of ['Static', 'Button_', 'Thumb_', 'Rotary_', 'Toggle_']) {
  assert.ok(installedHardware.some(({ name }) => name.startsWith('Wheel_Detail_' + family)),
    `missing procedural wheel hardware family ${family}`);
}
for (const { name, tris } of installedHardware) {
  assert.ok(tris.length > 0 && tris.length % 9 === 0, `invalid triangle set ${name}`);
  wheelMeshes.push({ name, bvh: buildMeshBVH(tris) });
}
const paddles = bindWheelPaddles(wheelG.scene);
for (const dir of [-1, 1]) {
  for (const pull of [0.5, 1]) {
    paddles.shift(dir, true);
    paddles.update(Math.asin(pull) / Math.PI * 0.16);
    paddles.setClutch(pull);
    wheelG.scene.updateMatrixWorld(true);
    const shiftName = dir > 0 ? 'Paddle_Up' : 'Paddle_Down';
    const clutchName = dir > 0 ? 'Clutch_R' : 'Clutch_L';
    for (const name of [shiftName, clutchName]) {
      wheelG.scene.getObjectByName(name).traverse(o => {
        if (!o.isMesh) return;
        const mesh = wheelMeshBVH(o);
        mesh.name += '@' + pull;
        wheelMeshes.push(mesh);
      });
    }
  }
}
paddles.shift(0);
paddles.setClutch(0);
wheelG.scene.updateMatrixWorld(true);
const rubberEntry = wheelMeshes.find(m => m.name === 'Wheel_Static_Body_3');
assert.ok(rubberEntry, 'Wheel_Static_Body_3 rubber grip mesh must exist in steering_wheel.glb');
const nonRubberMeshes = wheelMeshes.filter(m => m.name !== 'Wheel_Static_Body_3');
assert.ok(nonRubberMeshes.length >= 100, `expected >= 100 non-rubber wheel meshes, got ${nonRubberMeshes.length}`);

// Build real runtime rig with reshaped gloves & embedded BAKED_POSE_TABLE
const driverGroup = new THREE.Group();
driverGroup.add(bodyG.scene);
const rig = createRuntimeBodyRig(bodyG.scene, driverGroup, null);
assert.equal(rig.loadBakedPoseTable(), true, 'embedded BAKED_POSE_TABLE must load cleanly');
let sm = null;
bodyG.scene.traverse((o) => { if (o.isSkinnedMesh) sm = o; });
assert.ok(sm, 'driver_body.glb must contain SkinnedMesh');
assert.equal(sm.frustumCulled, false, 'driver SkinnedMesh must have frustumCulled = false');
reshapeRigGloves(sm);

const posAttr = sm.geometry.attributes.position;
const siAttr = sm.geometry.attributes.skinIndex;
const swAttr = sm.geometry.attributes.skinWeight;
const idxAttr = sm.geometry.index;
const bones = sm.skeleton.bones;
// The first pose recuts the material chart; keep the original anatomical
// distances from the middle knuckle so we always slice the same mesh bands.
const bindS = Float32Array.from({ length: posAttr.count }, (_, i) => sm.geometry.attributes.aGlove.getX(i));

const leftHandBones = new Set();
const rightHandBones = new Set();
const armTorsoBones = new Set();
bones.forEach((b, i) => {
  if (/^LeftHand|^mixamorigLeftHand/.test(b.name)) leftHandBones.add(i);
  if (/^RightHand|^mixamorigRightHand/.test(b.name)) rightHandBones.add(i);
  if (/Arm|Shoulder|Spine/.test(b.name)) armTorsoBones.add(i);
});

const gloveVertIdx = [];
const gloveVertSide = [];
const gloveVertBone = [];
const isGloveVert = new Uint8Array(posAttr.count);
const leftGloveVerts = [];
const rightGloveVerts = [];
const armTorsoVerts = [];
for (let v = 0; v < posAttr.count; v++) {
  let lw = 0, rw = 0, aw = 0, topW = 0, topB = -1;
  for (let k = 0; k < 4; k++) {
    const bi = siAttr.getComponent(v, k), w = swAttr.getComponent(v, k);
    if (leftHandBones.has(bi)) lw += w;
    if (rightHandBones.has(bi)) rw += w;
    if (armTorsoBones.has(bi)) aw += w;
    if (w > topW) { topW = w; topB = bi; }
  }
  if (lw > 0.35 || rw > 0.35) {
    isGloveVert[v] = 1;
    gloveVertIdx.push(v);
    gloveVertSide.push(lw >= rw ? 'L' : 'R');
    gloveVertBone.push(bones[topB]?.name || '');
    if (lw > 0.35) leftGloveVerts.push(v);
    if (rw > 0.35) rightGloveVerts.push(v);
  }
  if (aw > 0.35) armTorsoVerts.push(v);
}

const gloveTris = [];
const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
const vToLocal = new Int32Array(posAttr.count).fill(-1);
for (let i = 0; i < gloveVertIdx.length; i++) vToLocal[gloveVertIdx[i]] = i;
for (let t = 0; t < triCount; t++) {
  const a = idxAttr ? idxAttr.getX(t * 3) : t * 3;
  const b = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
  const c = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
  if (isGloveVert[a] && isGloveVert[b] && isGloveVert[c]) {
    gloveTris.push(vToLocal[a], vToLocal[b], vToLocal[c]);
  }
}

const steer = new THREE.Group();
steer.position.copy(STEER_POS);
steer.rotation.order = 'XZY';
const mCarToWheel = new THREE.Matrix4();
const skinnedWheel = new Float32Array(gloveVertIdx.length * 3);
const skinnedCar = new Float32Array(gloveVertIdx.length * 3);
const boneMatsWheel = bones.map(() => new THREE.Matrix4());
const boneMatsCar = bones.map(() => new THREE.Matrix4());

function skinPose(angleDeg, flick) {
  const rad = angleDeg * DEG;
  steer.rotation.set(WHEEL_TILT, 0, -rad, 'XZY');
  steer.updateMatrixWorld(true);
  mCarToWheel.copy(steer.matrixWorld).invert();

  rig.sampleLegLUT('Left', new THREE.Vector3(0.044, 0.440, 1.068), 0);
  rig.sampleLegLUT('Right', new THREE.Vector3(-0.045, 0.440, 1.072), 0);
  rig.sampleArmLUT(steer, GRIP_L, GRIP_R, rad, flick, flick, true);

  driverGroup.updateMatrixWorld(true);
  sm.skeleton.update();

  const invs = sm.skeleton.boneInverses;
  for (let b = 0; b < bones.length; b++) {
    boneMatsCar[b].copy(sm.matrixWorld).multiply(sm.bindMatrixInverse).multiply(bones[b].matrixWorld).multiply(invs[b]).multiply(sm.bindMatrix);
    boneMatsWheel[b].copy(mCarToWheel).multiply(boneMatsCar[b]);
  }
  for (let i = 0; i < gloveVertIdx.length; i++) {
    const v = gloveVertIdx[i];
    const px = posAttr.getX(v), py = posAttr.getY(v), pz = posAttr.getZ(v);
    let wx = 0, wy = 0, wz = 0, cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 4; k++) {
      const w = swAttr.getComponent(v, k);
      if (w === 0) continue;
      const bi = siAttr.getComponent(v, k);
      const mw = boneMatsWheel[bi].elements;
      wx += w * (mw[0] * px + mw[4] * py + mw[8] * pz + mw[12]);
      wy += w * (mw[1] * px + mw[5] * py + mw[9] * pz + mw[13]);
      wz += w * (mw[2] * px + mw[6] * py + mw[10] * pz + mw[14]);
      const mc = boneMatsCar[bi].elements;
      cx += w * (mc[0] * px + mc[4] * py + mc[8] * pz + mc[12]);
      cy += w * (mc[1] * px + mc[5] * py + mc[9] * pz + mc[13]);
      cz += w * (mc[2] * px + mc[6] * py + mc[10] * pz + mc[14]);
    }
    skinnedWheel[i * 3] = wx; skinnedWheel[i * 3 + 1] = wy; skinnedWheel[i * 3 + 2] = wz;
    skinnedCar[i * 3] = cx; skinnedCar[i * 3 + 1] = cy; skinnedCar[i * 3 + 2] = cz;
  }
}

// 2. Exact skinned glove mesh vs EVERY non-rubber steering wheel mesh across turns & flicks
await run('skinned glove mesh clears all buttons, shrouds, thumbwheels, bridge, and paddles across -140°..+140°', () => {
  const worst = new Map();
  for (const m of nonRubberMeshes) worst.set(m.name, { minClr: Infinity, inV: 0, triHits: 0, ang: 0, flk: 0, bone: '-' });

  for (const ang of TEST_ANGLES) {
    for (const flk of [0, 1]) {
      skinPose(ang, flk);
      for (const m of nonRubberMeshes) {
        const rec = worst.get(m.name);
        const root = m.bvh.nodes[0];
        let inV = 0, minClr = Infinity, worstBone = '-';
        for (let i = 0; i < gloveVertIdx.length; i++) {
          const x = skinnedWheel[i * 3], y = skinnedWheel[i * 3 + 1], z = skinnedWheel[i * 3 + 2];
          if (x < root.minX - 0.04 || x > root.maxX + 0.04 || y < root.minY - 0.04 || y > root.maxY + 0.04 || z < root.minZ - 0.04 || z > root.maxZ + 0.04) continue;
          const d = queryPointDist(m.bvh, x, y, z, 0.04);
          const inside = d < 0.025 && isPointInsideBVH(m.bvh, x, y, z);
          const s = inside ? -d : d;
          if (inside) inV++;
          if (s < minClr) { minClr = s; worstBone = gloveVertBone[i]; }
        }
        let triHits = 0;
        for (let t = 0; t < gloveTris.length; t += 3) {
          const a = gloveTris[t] * 3, b = gloveTris[t + 1] * 3, c = gloveTris[t + 2] * 3;
          const ax = skinnedWheel[a], ay = skinnedWheel[a + 1], az = skinnedWheel[a + 2];
          const bx = skinnedWheel[b], by = skinnedWheel[b + 1], bz = skinnedWheel[b + 2];
          const cx = skinnedWheel[c], cy = skinnedWheel[c + 1], cz = skinnedWheel[c + 2];
          if (Math.max(ax, bx, cx) < root.minX || Math.min(ax, bx, cx) > root.maxX ||
              Math.max(ay, by, cy) < root.minY || Math.min(ay, by, cy) > root.maxY ||
              Math.max(az, bz, cz) < root.minZ || Math.min(az, bz, cz) > root.maxZ) continue;
          if (triIntersectsBVH(m.bvh, ax, ay, az, bx, by, bz, cx, cy, cz)) triHits++;
        }
        if (inV > rec.inV) rec.inV = inV;
        if (triHits > rec.triHits) rec.triHits = triHits;
        if (minClr < rec.minClr) { rec.minClr = minClr; rec.ang = ang; rec.flk = flk; rec.bone = worstBone; }
      }
    }
  }

  let worstButton = Infinity, worstShroud = Infinity, worstThumb = Infinity;
  let worstBridge = Infinity, worstPaddle = Infinity, worstClutch = Infinity, worstDetail = Infinity;
  const failures = [];

  for (const [name, rec] of worst.entries()) {
    const clrMm = rec.minClr * 1000;
    if (rec.inV > 0 || rec.triHits > 0) {
      failures.push(`${name}: inVerts=${rec.inV} triHits=${rec.triHits} clr=${clrMm.toFixed(2)}mm @${rec.ang}° flk=${rec.flk} (${rec.bone})`);
    }
    if (name.startsWith('Wheel_Detail_')) {
      worstDetail = Math.min(worstDetail, clrMm);
      if (clrMm < 1.0) failures.push(`${name}: procedural detail clearance ${clrMm.toFixed(2)}mm < 1.0mm`);
    } else if (/^Button_/.test(name)) {
      if (clrMm < worstButton) worstButton = clrMm;
      if (clrMm < 10.0) failures.push(`${name}: button clearance ${clrMm.toFixed(2)}mm < 10.0mm`);
    } else if (name === 'Wheel_Static_Body_4') {
      worstShroud = clrMm;
      if (clrMm < 8.0) failures.push(`${name}: collar/shroud clearance ${clrMm.toFixed(2)}mm < 8.0mm`);
    } else if (/^Thumb_/.test(name)) {
      if (clrMm < worstThumb) worstThumb = clrMm;
      if (clrMm < 8.0) failures.push(`${name}: thumbwheel clearance ${clrMm.toFixed(2)}mm < 8.0mm`);
    } else if (/^(Rotary|Toggle)_/.test(name)) {
      if (clrMm < 25.0) failures.push(`${name}: rotary/toggle clearance ${clrMm.toFixed(2)}mm < 25.0mm`);
    } else if (name === 'Wheel_Static_Body_1') {
      worstBridge = clrMm;
      if (clrMm < 1.5) failures.push(`${name}: carbon shell/bridge clearance ${clrMm.toFixed(2)}mm < 1.5mm`);
    } else if (name === 'Wheel_Static_Body_11') {
      if (clrMm < 3.0) failures.push(`${name}: rear housing clearance ${clrMm.toFixed(2)}mm < 3.0mm`);
    } else if (/^Paddle_/.test(name)) {
      if (clrMm < worstPaddle) worstPaddle = clrMm;
      if (clrMm < 2.0) failures.push(`${name}: paddle clearance ${clrMm.toFixed(2)}mm < 2.0mm`);
    } else if (/^Clutch_/.test(name)) {
      if (clrMm < worstClutch) worstClutch = clrMm;
      if (clrMm < 0.5) failures.push(`${name}: clutch clearance ${clrMm.toFixed(2)}mm < 0.5mm`);
    }
  }
  assert.equal(failures.length, 0, `Glove vs wheel solidity failures:\n  ${failures.join('\n  ')}`);
  return `0 hits on ${nonRubberMeshes.length} meshes incl. ${installedHardware.length} detail groups>=${worstDetail.toFixed(1)}mm; btn>=${worstButton.toFixed(1)}mm, shroud=${worstShroud.toFixed(1)}mm, thumb>=${worstThumb.toFixed(1)}mm, bridge=${worstBridge.toFixed(1)}mm, paddle>=${worstPaddle.toFixed(1)}mm, clutch>=${worstClutch.toFixed(1)}mm`;
});

// 3. Genuine wrapped rubber-grip seating & knuckle tracking error across -140°..+140°
await run('both gloves stay genuinely seated on Wheel_Static_Body_3 rubber handles across -140°..+140°', () => {
  const bKnL = bones.find(b => b.name === 'LeftHandMiddle1');
  const bKnR = bones.find(b => b.name === 'RightHandMiddle1');
  assert.ok(bKnL && bKnR, 'LeftHandMiddle1 and RightHandMiddle1 bones must exist');
  const targetL = GRIP_L.clone().add(new THREE.Vector3(GRIP_KNUCKLE_OFFSET.Left.x, GRIP_KNUCKLE_OFFSET.Left.y, GRIP_KNUCKLE_OFFSET.Left.z));
  const targetR = GRIP_R.clone().add(new THREE.Vector3(GRIP_KNUCKLE_OFFSET.Right.x, GRIP_KNUCKLE_OFFSET.Right.y, GRIP_KNUCKLE_OFFSET.Right.z));
  const pW = new THREE.Vector3(), pT = new THREE.Vector3();

  let maxGripErrMm = 0;
  let minSeatedL = Infinity, minSeatedR = Infinity;
  for (const ang of TEST_ANGLES) for (const flick of [0, 1]) {
    skinPose(ang, flick);
    // Measure knuckle tracking error against wheel grip anchors
    bKnL.getWorldPosition(pW);
    pT.copy(targetL).applyMatrix4(steer.matrixWorld);
    maxGripErrMm = Math.max(maxGripErrMm, pW.distanceTo(pT) * 1000);
    bKnR.getWorldPosition(pW);
    pT.copy(targetR).applyMatrix4(steer.matrixWorld);
    maxGripErrMm = Math.max(maxGripErrMm, pW.distanceTo(pT) * 1000);

    // Measure wrapped contact count on Wheel_Static_Body_3 (rubber grip)
    let seatedL = 0, seatedR = 0;
    const pads = new Set();
    let palmMinL = Infinity, palmMinR = Infinity;
    for (let i = 0; i < gloveVertIdx.length; i++) {
      const x = skinnedWheel[i * 3], y = skinnedWheel[i * 3 + 1], z = skinnedWheel[i * 3 + 2];
      const d = queryPointDist(rubberEntry.bvh, x, y, z, 0.01);
      // Unsigned proximity counts fingers buried inside the rubber as contact.
      // Verify the actual side of the surface before accepting a seated point.
      assert.ok(!isPointInsideBVH(rubberEntry.bvh, x, y, z),
        `${gloveVertBone[i]} inside rubber @${ang}° flick=${flick}, vertex ${gloveVertIdx[i]}`);
      if (d <= 0.003) {
        if (gloveVertSide[i] === 'L') seatedL++; else seatedR++;
        if (/Hand(Thumb|Index|Pinky)3$/.test(gloveVertBone[i])) pads.add(gloveVertBone[i]);
      }
      if (gloveVertBone[i] === 'LeftHand' && d < palmMinL) palmMinL = d;
      if (gloveVertBone[i] === 'RightHand' && d < palmMinR) palmMinR = d;
    }
    // Broad web triangles can chord across the grip even when every corner
    // is outside. Test the complete skinned surface, not just the pad samples.
    const p = skinnedWheel;
    for (let t = 0; t < gloveTris.length; t += 3) {
      const a = gloveTris[t] * 3, b = gloveTris[t + 1] * 3, c = gloveTris[t + 2] * 3;
      assert.ok(!triIntersectsBVH(rubberEntry.bvh, p[a], p[a+1], p[a+2],
        p[b], p[b+1], p[b+2], p[c], p[c+1], p[c+2]),
        `glove triangle ${t / 3} intersects rubber @${ang}° flick=${flick}`);
    }
    if (seatedL < minSeatedL) minSeatedL = seatedL;
    if (seatedR < minSeatedR) minSeatedR = seatedR;
    assert.equal(pads.size, 6, `missing fingertip contact @${ang}° flick=${flick}: ${[...pads]}`);
    assert.ok(palmMinL <= 0.002, `Left palm lifted ${(palmMinL * 1000).toFixed(2)}mm off rubber grip @${ang}°`);
    assert.ok(palmMinR <= 0.002, `Right palm lifted ${(palmMinR * 1000).toFixed(2)}mm off rubber grip @${ang}°`);
  }
  assert.ok(maxGripErrMm <= 2.0, `maxGripErr=${maxGripErrMm.toFixed(2)}mm > 2.0mm`);
  assert.ok(minSeatedL >= 200, `Left hand seated rubber verts=${minSeatedL} < 200`);
  assert.ok(minSeatedR >= 200, `Right hand seated rubber verts=${minSeatedR} < 200`);
  return `maxGripErr=${maxGripErrMm.toFixed(2)}mm, seated verts<=3mm: L>=${minSeatedL} R>=${minSeatedR}, 6 hooked pads, no buried vertices or triangle hits with or without shifts`;
});

// 4. Exact skinned glove mesh vs cockpit/car static meshes (no sidewall/cowl/halo intersection)
await run('skinned glove mesh clears all cockpit and car-body static meshes across -140°..+140°', () => {
  const staticRoot = new THREE.Group();
  staticRoot.add(cockpitG.scene, carG.scene, ctrlG.scene);
  const staticBVH = buildSolidCollider(staticRoot, { isWheelSpace: false });
  const hit = createHitResult();
  const probeR = 0.05;
  let minStaticClrMm = Infinity, worstMesh = '-', worstAng = 0;
  for (const ang of TEST_ANGLES) {
    skinPose(ang, 0);
    for (let i = 0; i < gloveVertIdx.length; i++) {
      const x = skinnedCar[i * 3], y = skinnedCar[i * 3 + 1], z = skinnedCar[i * 3 + 2];
      const pen = queryCapsuleBVH(staticBVH, x, y, z, x, y, z, probeR, hit, 0);
      if (pen > 0) {
        const clrMm = (probeR - pen) * 1000;
        if (clrMm < minStaticClrMm) { minStaticClrMm = clrMm; worstMesh = hit.meshName; worstAng = ang; }
      }
    }
  }
  assert.ok(minStaticClrMm >= 2.0, `Glove vertex within ${minStaticClrMm.toFixed(2)}mm of ${worstMesh} @${worstAng}° (budget >= 2.0mm)`);
  return `min static clearance=${minStaticClrMm.toFixed(2)}mm (${worstMesh} @${worstAng}°)`;
});

// 5. Anatomical driver visibility across all wheel lock angles in real cockpit & T-cam frustums
await run('anatomical driver (both gloves, forearms, torso) stays visible in cockpit & T-cam across -140°..+140°', () => {
  function makeCamera(pos, pitchDown, fov) {
    const cam = new THREE.PerspectiveCamera(fov, 16 / 9, 0.05, 500);
    cam.position.fromArray(pos);
    cam.rotation.order = 'YXZ';
    cam.rotation.y = Math.PI;
    cam.rotation.x = -pitchDown;
    cam.updateMatrixWorld(true);
    return new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
    );
  }
  // Exact anchors from js/drive/vehicle.js
  const cockpitFrust = makeCamera([0, 0.750, 0.215], 0.15, 74);
  const tcamFrust = makeCamera([0, 1.16, -0.18], 0.34, 53);
  const pt = new THREE.Vector3();

  let minCockpitL = Infinity, minCockpitR = Infinity, minCockpitArm = Infinity;
  let minTcamL = Infinity, minTcamR = Infinity, minTcamArm = Infinity;

  for (const ang of TEST_ANGLES) {
    skinPose(ang, 0);
    let cL = 0, cR = 0, tL = 0, tR = 0;
    for (let i = 0; i < gloveVertIdx.length; i++) {
      const x = skinnedCar[i * 3], y = skinnedCar[i * 3 + 1], z = skinnedCar[i * 3 + 2];
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `Non-finite glove vertex @${ang}°`);
      pt.set(x, y, z);
      if (cockpitFrust.containsPoint(pt)) { if (gloveVertSide[i] === 'L') cL++; else cR++; }
      if (tcamFrust.containsPoint(pt)) { if (gloveVertSide[i] === 'L') tL++; else tR++; }
    }
    let cArm = 0, tArm = 0;
    for (const v of armTorsoVerts) {
      const px = posAttr.getX(v), py = posAttr.getY(v), pz = posAttr.getZ(v);
      let cx = 0, cy = 0, cz = 0;
      for (let k = 0; k < 4; k++) {
        const w = swAttr.getComponent(v, k);
        if (w === 0) continue;
        const mc = boneMatsCar[siAttr.getComponent(v, k)].elements;
        cx += w * (mc[0] * px + mc[4] * py + mc[8] * pz + mc[12]);
        cy += w * (mc[1] * px + mc[5] * py + mc[9] * pz + mc[13]);
        cz += w * (mc[2] * px + mc[6] * py + mc[10] * pz + mc[14]);
      }
      assert.ok(Number.isFinite(cx) && Number.isFinite(cy) && Number.isFinite(cz), `Non-finite arm/torso vertex @${ang}°`);
      pt.set(cx, cy, cz);
      if (cockpitFrust.containsPoint(pt)) cArm++;
      if (tcamFrust.containsPoint(pt)) tArm++;
    }
    minCockpitL = Math.min(minCockpitL, cL);
    minCockpitR = Math.min(minCockpitR, cR);
    minCockpitArm = Math.min(minCockpitArm, cArm);
    minTcamL = Math.min(minTcamL, tL);
    minTcamR = Math.min(minTcamR, tR);
    minTcamArm = Math.min(minTcamArm, tArm);
  }

  assert.ok(minCockpitL >= Math.floor(leftGloveVerts.length * 0.8), `Left glove cockpit visibility dropped to ${minCockpitL}/${leftGloveVerts.length}`);
  assert.ok(minCockpitR >= Math.floor(rightGloveVerts.length * 0.8), `Right glove cockpit visibility dropped to ${minCockpitR}/${rightGloveVerts.length}`);
  assert.ok(minCockpitArm >= 1500, `Arm/torso cockpit visibility dropped to ${minCockpitArm}/${armTorsoVerts.length}`);
  assert.ok(minTcamL >= Math.floor(leftGloveVerts.length * 0.9), `Left glove T-cam visibility dropped to ${minTcamL}/${leftGloveVerts.length}`);
  assert.ok(minTcamR >= Math.floor(rightGloveVerts.length * 0.9), `Right glove T-cam visibility dropped to ${minTcamR}/${rightGloveVerts.length}`);
  assert.ok(minTcamArm >= 3000, `Arm/torso T-cam visibility dropped to ${minTcamArm}/${armTorsoVerts.length}`);
  return `cockpit min L=${minCockpitL}/${leftGloveVerts.length} R=${minCockpitR}/${rightGloveVerts.length} arms=${minCockpitArm}; tcam arms=${minTcamArm}`;
});

// Contact alone can pass even with the hand almost perpendicular to the
// forearm on screen. Check the actual joints on the shipping pose table,
// not the nominal IK targets or the thumb (which flexes independently).
await run('both wrists follow the forearm in the cockpit throughout the visible steering range', () => {
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.025, 5);
  camera.position.set(0, 0.750, 0.215);
  camera.rotation.set(-0.15, Math.PI, 0, 'YXZ');
  camera.updateMatrixWorld(true);
  const project = p => {
    const v = p.clone().project(camera);
    return new THREE.Vector3(v.x * camera.aspect, v.y, 0);
  };
  const angle = (a, b, c) => b.clone().sub(a).angleTo(c.clone().sub(b)) / DEG;
  const values = [];
  for (const side of ['Left', 'Right']) {
    const joints = ['ForeArm', 'Hand', 'HandMiddle1'].map(name => bones.find(b => b.name === side + name));
    assert.ok(joints.every(Boolean), side + ' wrist landmarks missing');
    for (let deg = -60; deg <= 60; deg += 5) {
      skinPose(deg, 0);
      const [elbow, wrist, mcp] = joints.map(b => b.getWorldPosition(new THREE.Vector3()));
      // Use a short, forward-of-the-eye segment of the forearm. The elbow
      // itself can pass behind the eye and flip its perspective projection.
      const shaft = wrist.clone().lerp(elbow, 0.25);
      const bend = angle(elbow, wrist, mcp), screen = angle(project(shaft), project(wrist), project(mcp));
      assert.ok(Number.isFinite(bend) && Number.isFinite(screen));
      values.push({ side, deg, bend, screen });
    }
  }
  const show = ({side, deg, bend, screen}) =>
    side + '@' + deg + ': ' + bend.toFixed(1) + ' deg in 3D / ' + screen.toFixed(1) + ' deg projected';
  const neutral = values.filter(v => !v.deg);
  const peak = values.reduce((a,b) => a.bend > b.bend ? a : b);
  const onScreen = values.reduce((a,b) => a.screen > b.screen ? a : b);
  for (const v of neutral) assert.ok(v.bend < 24 && v.screen < 15, 'Neutral wrist kink: ' + show(v));
  assert.ok(peak.bend < 35, 'Excessive wrist flexion: ' + show(peak));
  assert.ok(onScreen.screen < 25, 'Projected wrist kink: ' + show(onScreen));
  return neutral.map(show).join('; ') + '; maximum ' + show(peak) + '; screen maximum ' + show(onScreen);
});

// The cuff and much of the wrist are driven by ForeArm, not the digit bones.
// Include those vertices even when the finger-contact mask excludes them.
function clothPoint(i) {
  const p = new THREE.Vector3().fromBufferAttribute(posAttr, i);
  const out = new THREE.Vector3();
  for (let k = 0; k < 4; k++) {
    const w = swAttr.getComponent(i, k);
    if (w) out.addScaledVector(p.clone().applyMatrix4(boneMatsCar[siAttr.getComponent(i, k)]), w);
  }
  return out;
}

const [suitGroup, gloveGroup] = sm.geometry.groups;
const verticesOf = g => new Set(idxAttr.array.subarray(g.start, g.start + g.count));
const gloveSide = sm.geometry.attributes.aGloveSide;

await run('both folded glove hems remain physically joined to the sleeves through lock', () => {
  const key = v => [posAttr.getX(v), posAttr.getY(v), posAttr.getZ(v)].join(',');
  const hems = new Map(), counts = [0, 0];
  for (const v of verticesOf(gloveGroup)) {
    if (Math.abs(bindS[v] - GLOVE_S_CUFF) > 1e-6) continue;
    counts[gloveSide.getX(v) > 0 ? 0 : 1]++;
    hems.set(key(v), { v, suit: [] });
  }
  // Do not let one missing half of a seam, or an empty scan, pass as zero gap.
  assert.ok(counts[0] >= 42 && counts[1] >= 44, 'Missing cuff anchors: ' + counts.join('/'));
  assert.equal(hems.size, counts[0] + counts[1], 'Duplicate return positions');
  for (const v of verticesOf(suitGroup)) hems.get(key(v))?.suit.push(v);
  const poses = new Set([...TEST_ANGLES, -35, 35]);
  let worst = 0;
  for (const deg of poses) {
    skinPose(deg, 0);
    for (const { v, suit } of hems.values()) {
      assert.ok(suit.length, 'No matching sleeve for cuff vertex ' + v);
      const hem = clothPoint(v);
      for (const i of suit) {
        const gap = 1000 * hem.distanceTo(clothPoint(i));
        assert.ok(gap < 0.01, 'Cuff gap at ' + deg + ' deg: ' + gap.toFixed(3) + ' mm');
        worst = Math.max(worst, gap);
      }
    }
  }
  return counts.join('/') + ' anchors, ' + poses.size + ' poses, max gap ' + worst.toFixed(3) + ' mm';
});

await run('neutral cockpit wrist sections retain volume and match on both sides', () => {
  skinPose(0, 0);
  const camera = new THREE.PerspectiveCamera(74, 16 / 9, 0.025, 5);
  camera.position.set(0, 0.750, 0.215);
  camera.rotation.set(-0.15, Math.PI, 0, 'YXZ');
  camera.updateMatrixWorld(true);
  const project = p => {
    const v = p.project(camera);
    return new THREE.Vector2(v.x * 960, -v.y * 540);
  };
  const across = ['Left', 'Right'].map(side => {
    const joint = name => bones.find(b => b.name === side + name).getWorldPosition(new THREE.Vector3());
    const wrist = joint('Hand');
    const shaft = project(wrist.clone()).sub(project(wrist.lerp(joint('ForeArm'), 0.2))).normalize();
    return new THREE.Vector2(-shaft.y, shaft.x);
  });
  const widths = [];
  for (const s of [-0.120, -0.110, -0.100, -0.090]) {
    // Intersect every mesh edge with the exact section, then measure its
    // projected width normal to the forearm (1920 x 1080 cockpit camera).
    const cuts = [[], []];
    const idx = idxAttr.array;
    for (let t = gloveGroup.start; t < gloveGroup.start + gloveGroup.count; t += 3) {
      for (let j = 0; j < 3; j++) {
        const a = idx[t + j], b = idx[t + (j + 1) % 3];
        if (bindS[a] > s || bindS[b] <= s) continue;
        const p = clothPoint(a).lerp(clothPoint(b), (s - bindS[a]) / (bindS[b] - bindS[a]));
        const side = gloveSide.getX(a) > 0 ? 0 : 1;
        cuts[side].push(project(p).dot(across[side]));
      }
    }
    const pair = cuts.map(c => Math.max(...c) - Math.min(...c));
    const report = pair.map(v => v.toFixed(1)).join('/') + ' px at ' + Math.round(s * 1000) + ' mm';
    assert.ok(pair.every(w => w >= 88 && w <= 116), 'Abnormal wrist width: ' + report);
    assert.ok(Math.abs(pair[0] - pair[1]) <= 5, 'Asymmetric wrists: ' + report);
    widths.push(report);
  }
  return widths.join('; ');
});

for (const line of out) console.log(line);
console.log(`\nPASS (${out.length}/${out.length})`);
