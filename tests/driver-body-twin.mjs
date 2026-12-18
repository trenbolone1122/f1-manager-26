// Bit-for-bit geometry/skinning proof & glove-v2 measurement equality test
// comparing assets/models/parts/driver_body.glb (untouched original) vs driver_body.opt.glb (lossless twin).
// Run: node tests/driver-body-twin.mjs
globalThis.self = globalThis;

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';
import { reshapeRigGloves } from '../js/drive/cockpit/glove.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIG_REL = 'assets/models/parts/driver_body.glb';
const TWIN_REL = 'assets/models/parts/driver_body.opt.glb';
const EXPECTED_ORIG_SHA = 'bda6547c616f357aad4a69ca2004fc74c23dcc90dbb2bde56f2b614bb309b537';

async function loadGlbRaw(relPath) {
  await MeshoptDecoder.ready;
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  // Skip texture image decode in Node; we verify geometry/skinning/hierarchy bit-for-bit here
  loader.register(() => ({
    name: 'KHR_texture_basisu',
    loadTexture: async () => null,
  }));
  loader.register(() => ({
    name: 'noopTex',
    loadTexture: async () => null,
  }));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

function getSkinned(scene) {
  let sm = null;
  scene.traverse((o) => { if (o.isSkinnedMesh && !sm) sm = o; });
  return sm;
}

function bytesOf(typedArr) {
  return Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
}

const out = [];
const run = async (name, fn) => {
  const t0 = Date.now();
  const detail = await fn();
  out.push(`ok  ${name}${detail ? '  [' + detail + ']' : ''}  (${Date.now() - t0} ms)`);
};

await run('driver_body.glb on disk stays byte-identical (sha256)', () => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, ORIG_REL))).digest('hex');
  assert.equal(hash, EXPECTED_ORIG_SHA, 'driver_body.glb sha256 mismatch');
  return hash.slice(0, 16) + '...';
});

await run('every accessor (position, normal, uv, skinIndex, skinWeight, index, inverseBindMatrices) decodes BIT-FOR-BIT identically', async () => {
  const orig = await loadGlbRaw(ORIG_REL);
  const twin = await loadGlbRaw(TWIN_REL);

  const smA = getSkinned(orig.scene);
  const smB = getSkinned(twin.scene);
  assert.ok(smA && smB, 'both must contain a SkinnedMesh');

  const gA = smA.geometry;
  const gB = smB.geometry;
  const keysA = Object.keys(gA.attributes).sort();
  const keysB = Object.keys(gB.attributes).sort();
  assert.deepEqual(keysB, keysA, 'attribute key sets must match');

  let totalBytesCompared = 0;
  for (const k of keysA) {
    const a = gA.attributes[k];
    const b = gB.attributes[k];
    assert.equal(b.count, a.count, `${k} count`);
    assert.equal(b.itemSize, a.itemSize, `${k} itemSize`);
    assert.equal(b.normalized, a.normalized, `${k} normalized`);
    assert.equal(b.array.constructor.name, a.array.constructor.name, `${k} TypedArray constructor`);
    assert.equal(!!b.isInterleavedBufferAttribute, !!a.isInterleavedBufferAttribute, `${k} interleaved`);
    const bufA = bytesOf(a.array);
    const bufB = bytesOf(b.array);
    assert.equal(Buffer.compare(bufA, bufB), 0, `${k} raw bytes must be bit-for-bit identical`);
    totalBytesCompared += bufA.length;
  }

  // Indices
  assert.ok(gA.index && gB.index, 'both geometries must be indexed');
  assert.equal(gB.index.array.constructor.name, gA.index.array.constructor.name, 'index TypedArray constructor');
  const idxA = bytesOf(gA.index.array);
  const idxB = bytesOf(gB.index.array);
  assert.equal(Buffer.compare(idxA, idxB), 0, 'index buffer must be bit-for-bit identical');
  totalBytesCompared += idxA.length;

  // Skeleton bones + inverseBindMatrices + local transforms
  assert.equal(smB.skeleton.bones.length, smA.skeleton.bones.length, 'bone count');
  for (let i = 0; i < smA.skeleton.bones.length; i++) {
    const bA = smA.skeleton.bones[i];
    const bB = smB.skeleton.bones[i];
    assert.equal(bB.name, bA.name, `bone[${i}] name`);
    assert.deepEqual(bB.position.toArray(), bA.position.toArray(), `bone[${i}] pos`);
    assert.deepEqual(bB.quaternion.toArray(), bA.quaternion.toArray(), `bone[${i}] quat`);
    assert.deepEqual(bB.scale.toArray(), bA.scale.toArray(), `bone[${i}] scale`);
    const ibmA = bytesOf(new Float32Array(smA.skeleton.boneInverses[i].elements));
    const ibmB = bytesOf(new Float32Array(smB.skeleton.boneInverses[i].elements));
    assert.equal(Buffer.compare(ibmA, ibmB), 0, `boneInverses[${i}] bit-for-bit identical`);
    totalBytesCompared += ibmA.length;
  }

  // Raw parser accessors 0..7 check too
  const accCountA = orig.parser.json.accessors.length;
  const accCountB = twin.parser.json.accessors.length;
  assert.equal(accCountB, accCountA, 'accessor count');
  for (let i = 0; i < accCountA; i++) {
    const aA = await orig.parser.getDependency('accessor', i);
    const aB = await twin.parser.getDependency('accessor', i);
    assert.equal(aB.array.constructor.name, aA.array.constructor.name, `accessor[${i}] type`);
    assert.equal(Buffer.compare(bytesOf(aA.array), bytesOf(aB.array)), 0, `accessor[${i}] bit-for-bit`);
  }

  return `${accCountA} accessors, ${smA.skeleton.bones.length} bones, ${totalBytesCompared} bytes = 0 bit diffs`;
});

await run('reshapeRigGloves produces bit-for-bit identical output & measurements on both GLBs', async () => {
  const orig = await loadGlbRaw(ORIG_REL);
  const twin = await loadGlbRaw(TWIN_REL);
  orig.scene.updateMatrixWorld(true);
  twin.scene.updateMatrixWorld(true);
  const smA = getSkinned(orig.scene);
  const smB = getSkinned(twin.scene);

  const infoA = reshapeRigGloves(smA);
  const infoB = reshapeRigGloves(smB);

  assert.deepEqual(infoB.groups, infoA.groups, 'glove groups identical');
  assert.equal(smB.geometry.groups.length, smA.geometry.groups.length);
  for (let i = 0; i < smA.geometry.groups.length; i++) {
    assert.deepEqual(smB.geometry.groups[i], smA.geometry.groups[i], `geometry.groups[${i}]`);
  }
  for (const attr of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'aGlove']) {
    const a = smA.geometry.attributes[attr];
    const b = smB.geometry.attributes[attr];
    assert.ok(a && b, `attr ${attr} exists on both`);
    assert.equal(Buffer.compare(bytesOf(a.array), bytesOf(b.array)), 0, `shaped ${attr} bit-for-bit identical`);
  }
  assert.equal(Buffer.compare(bytesOf(smA.geometry.index.array), bytesOf(smB.geometry.index.array)), 0, 'shaped index bit-for-bit identical');
  assert.deepEqual(JSON.stringify(infoB), JSON.stringify(infoA), 'reshapeRigGloves info object identical');

  return `shaped verts=${smA.geometry.attributes.position.count}, tris=${smA.geometry.index.count / 3}, info JSON identical`;
});

for (const line of out) console.log(line);
console.log(`\nPASS (${out.length}/${out.length})`);
