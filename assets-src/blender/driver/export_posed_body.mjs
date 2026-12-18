#!/usr/bin/env node
// Read-only extractor: evaluates the exact collision-free 0-degree seated pose from
// assets/models/parts/driver_body.glb using the baked pose table in js/drive/cockpit/driver.js,
// and extracts Wheel_ExteriorProxy from assets/models/parts/steering_wheel.glb in the exact
// car-frame mount transform used by js/drive/cockpit/index.js.
// NEVER modifies driver_body.glb or steering_wheel.glb.

globalThis.self = globalThis;
if (typeof globalThis.createImageBitmap === 'undefined') {
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createRuntimeBodyRig } from '../../../js/drive/cockpit/driver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const BODY_GLB = path.join(ROOT, 'assets/models/parts/driver_body.glb');
const WHEEL_GLB = path.join(ROOT, 'assets/models/parts/steering_wheel.glb');
const OUT_DIR = __dirname;

const STEER_POS = new THREE.Vector3(0, 0.602, 0.632);
const WHEEL_TILT = 0.22;
const GRIP_L = new THREE.Vector3(0.1412, -0.0080, -0.0015);
const GRIP_R = new THREE.Vector3(-0.1412, -0.0080, -0.0015);

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function loadGLB(filePath) {
  return new Promise((resolve, reject) => {
    const buf = fs.readFileSync(filePath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    new GLTFLoader().parse(ab, '', resolve, reject);
  });
}

async function main() {
  const [bodyGltf, wheelGltf] = await Promise.all([loadGLB(BODY_GLB), loadGLB(WHEEL_GLB)]);

  const root = new THREE.Group();
  root.add(bodyGltf.scene);

  const steer = new THREE.Group();
  steer.position.copy(STEER_POS);
  steer.rotation.order = 'XZY';
  steer.rotation.x = WHEEL_TILT;
  steer.rotation.z = 0;
  steer.updateMatrixWorld(true);

  const rig = createRuntimeBodyRig(bodyGltf.scene, root);
  const loaded = rig.loadBakedPoseTable();
  if (!loaded) {
    throw new Error('Failed to load BAKED_POSE_TABLE_B64 from driver.js');
  }
  rig.sampleLegLUT('Left', new THREE.Vector3(0.065, 0.245, 1.135), 0);
  rig.sampleLegLUT('Right', new THREE.Vector3(-0.072, 0.252, 1.138), 0);
  rig.sampleArmLUT(steer, GRIP_L, GRIP_R, 0, 0, 0, true);
  root.updateMatrixWorld(true);

  const sm = rig.skinnedMesh;
  sm.skeleton.update();
  const geo = sm.geometry;
  const posAttr = geo.attributes.position;
  const uvAttr = geo.attributes.uv;
  const si = geo.attributes.skinIndex;
  const sw = geo.attributes.skinWeight;
  const idxAttr = geo.index;
  const n = posAttr.count;

  // Region classifier matching buildBodyColorMasks in driver.js + balaclava neck mask
  const bones = sm.skeleton.bones;
  const invs = sm.skeleton.boneInverses;
  const leftArmIds = new Set();
  const rightArmIds = new Set();
  const headNeckIds = new Set();
  let leftHandIdx = -1;
  let rightHandIdx = -1;
  for (let i = 0; i < bones.length; i++) {
    const nm = bones[i].name;
    if (nm === 'LeftHand') leftHandIdx = i;
    if (nm === 'RightHand') rightHandIdx = i;
    if (/Left(ForeArm|Hand)/.test(nm)) leftArmIds.add(i);
    if (/Right(ForeArm|Hand)/.test(nm)) rightArmIds.add(i);
    if (/^(neck|head|bone_019)/i.test(nm)) headNeckIds.add(i);
  }
  const mLeftHand = leftHandIdx >= 0
    ? new THREE.Matrix4().multiplyMatrices(invs[leftHandIdx], sm.bindMatrix)
    : null;
  const mRightHand = rightHandIdx >= 0
    ? new THREE.Matrix4().multiplyMatrices(invs[rightHandIdx], sm.bindMatrix)
    : null;

  const posedPos = new Float32Array(n * 3);
  const uv0 = new Float32Array(n * 2);
  // regionTag: 0 = suit, 1 = glove, 2 = harness/accent, 3 = balaclava/neck/carbon
  const region = new Uint8Array(n);
  const v = new THREE.Vector3();
  const vBind = new THREE.Vector3();
  const bb = new THREE.Box3();
  const gloveBB = new THREE.Box3();

  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(posAttr, i);
    sm.applyBoneTransform(i, v);
    v.applyMatrix4(sm.matrixWorld);
    posedPos[i * 3] = v.x;
    posedPos[i * 3 + 1] = v.y;
    posedPos[i * 3 + 2] = v.z;
    bb.expandByPoint(v);

    uv0[i * 2] = uvAttr ? uvAttr.getX(i) : 0;
    uv0[i * 2 + 1] = uvAttr ? uvAttr.getY(i) : 0;

    let wLA = 0, wRA = 0, wHN = 0;
    for (let j = 0; j < 4; j++) {
      const bi = si.getComponent(i, j);
      const wt = sw.getComponent(i, j);
      if (leftArmIds.has(bi)) wLA += wt;
      if (rightArmIds.has(bi)) wRA += wt;
      if (headNeckIds.has(bi)) wHN += wt;
    }
    let gm = 0;
    if (wLA > 0.5 && mLeftHand) {
      vBind.fromBufferAttribute(posAttr, i).applyMatrix4(mLeftHand);
      gm = smoothstep(-0.027, -0.021, vBind.y);
    } else if (wRA > 0.5 && mRightHand) {
      vBind.fromBufferAttribute(posAttr, i).applyMatrix4(mRightHand);
      gm = smoothstep(-0.042, -0.036, vBind.y);
    }

    if (gm > 0.5) {
      region[i] = 1; // glove
      gloveBB.expandByPoint(v);
    } else if (wHN > 0.25 || (v.y > 0.595 && Math.abs(v.x) < 0.088 && v.z < 0.19)) {
      region[i] = 3; // dark balaclava neck under helmet skirt
    } else {
      region[i] = 0; // team racing suit
    }
  }

  // Filter out invisible triangles:
  //   1) Shrunk head crown inside opaque helmet (y > 0.642 && z < 0.28)
  //   2) Lower shins/boots buried deep inside closed monocoque nose (z > 0.86 && y < 0.44)
  const rawIdx = idxAttr ? idxAttr.array : null;
  const triCount = rawIdx ? rawIdx.length / 3 : n / 3;
  const keptTris = [];
  let droppedHead = 0, droppedFeet = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = rawIdx ? rawIdx[t * 3] : t * 3;
    const i1 = rawIdx ? rawIdx[t * 3 + 1] : t * 3 + 1;
    const i2 = rawIdx ? rawIdx[t * 3 + 2] : t * 3 + 2;
    const cy = (posedPos[i0 * 3 + 1] + posedPos[i1 * 3 + 1] + posedPos[i2 * 3 + 1]) / 3;
    const cz = (posedPos[i0 * 3 + 2] + posedPos[i1 * 3 + 2] + posedPos[i2 * 3 + 2]) / 3;
    if (cy > 0.642 && cz < 0.28) { droppedHead++; continue; }
    if (cz > 0.84) { droppedFeet++; continue; }
    keptTris.push(i0, i1, i2);
  }

  // Compact kept body vertices
  const remap = new Int32Array(n).fill(-1);
  const outPos = [];
  const outUv0 = [];
  const outReg = [];
  const outIdx = new Uint32Array(keptTris.length);
  let nextV = 0;
  for (let k = 0; k < keptTris.length; k++) {
    const oldI = keptTris[k];
    let ni = remap[oldI];
    if (ni < 0) {
      ni = nextV++;
      remap[oldI] = ni;
      outPos.push(posedPos[oldI * 3], posedPos[oldI * 3 + 1], posedPos[oldI * 3 + 2]);
      outUv0.push(uv0[oldI * 2], uv0[oldI * 2 + 1]);
      outReg.push(region[oldI]);
    }
    outIdx[k] = ni;
  }

  const fPos = new Float32Array(outPos);
  const fUv0 = new Float32Array(outUv0);
  const uReg = new Uint8Array(outReg);
  fs.writeFileSync(path.join(OUT_DIR, '_posed_body_0deg.json'), JSON.stringify({
    vertexCount: nextV,
    triCount: outIdx.length / 3,
    droppedHead,
    droppedFeet,
    byteLengths: { pos: fPos.byteLength, uv0: fUv0.byteLength, reg: uReg.byteLength, idx: outIdx.byteLength },
  }, null, 2));
  fs.writeFileSync(
    path.join(OUT_DIR, '_posed_body_0deg.bin'),
    Buffer.concat([Buffer.from(fPos.buffer), Buffer.from(fUv0.buffer), Buffer.from(uReg.buffer), Buffer.from(outIdx.buffer)])
  );

  // Extract Wheel_ExteriorProxy from steering_wheel.glb in exact car-frame mount transform
  steer.add(wheelGltf.scene);
  steer.updateMatrixWorld(true);
  const wPos = [];
  const wReg = []; // 1 = carbon faceplate, 2 = rubber grips
  const wIdx = [];
  const wheelBB = new THREE.Box3();
  let wVertBase = 0;

  wheelGltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const isProxy = o.name === 'Wheel_ExteriorProxy' || o.name.startsWith('Wheel_ExteriorProxy_');
    if (!isProxy) return;
    const matName = (o.material && o.material.name) || '';
    const regVal = /rubber|grip|alcantara/i.test(matName) ? 2 : 1;
    const g = o.geometry;
    const pa = g.attributes.position;
    const ia = g.index;
    const m = o.matrixWorld;
    for (let i = 0; i < pa.count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(m);
      wPos.push(v.x, v.y, v.z);
      wReg.push(regVal);
      wheelBB.expandByPoint(v);
    }
    if (ia) {
      for (let i = 0; i < ia.count; i++) wIdx.push(wVertBase + ia.getX(i));
    } else {
      for (let i = 0; i < pa.count; i++) wIdx.push(wVertBase + i);
    }
    wVertBase += pa.count;
  });

  const wfPos = new Float32Array(wPos);
  const wuReg = new Uint8Array(wReg);
  const wuIdx = new Uint32Array(wIdx);
  fs.writeFileSync(path.join(OUT_DIR, '_wheel_proxy_0deg.json'), JSON.stringify({
    vertexCount: wVertBase,
    triCount: wuIdx.length / 3,
    byteLengths: { pos: wfPos.byteLength, reg: wuReg.byteLength, idx: wuIdx.byteLength },
  }, null, 2));
  fs.writeFileSync(
    path.join(OUT_DIR, '_wheel_proxy_0deg.bin'),
    Buffer.concat([Buffer.from(wfPos.buffer), Buffer.from(wuReg.buffer), Buffer.from(wuIdx.buffer)])
  );

  let rSuit = 0, rGlove = 0, rNeck = 0;
  for (let i = 0; i < uReg.length; i++) {
    if (uReg[i] === 0) rSuit++;
    else if (uReg[i] === 1) rGlove++;
    else rNeck++;
  }
  console.log(`[export_posed_body] body: verts=${nextV} tris=${outIdx.length / 3} (suit=${rSuit}, glove=${rGlove}, neck=${rNeck})`);
  console.log(`[export_posed_body] gloveBB=[(${gloveBB.min.x.toFixed(3)},${gloveBB.min.y.toFixed(3)},${gloveBB.min.z.toFixed(3)})..(${gloveBB.max.x.toFixed(3)},${gloveBB.max.y.toFixed(3)},${gloveBB.max.z.toFixed(3)})]`);
  console.log(`[export_posed_body] wheelProxy: verts=${wVertBase} tris=${wuIdx.length / 3} bb=[(${wheelBB.min.x.toFixed(3)},${wheelBB.min.y.toFixed(3)},${wheelBB.min.z.toFixed(3)})..(${wheelBB.max.x.toFixed(3)},${wheelBB.max.y.toFixed(3)},${wheelBB.max.z.toFixed(3)})]`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
