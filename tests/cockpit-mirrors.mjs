// Real livery-prepared CAD, cameras and render targets; spy renderer only.
// This verifies framing, pass scheduling and resources, not GPU image quality.
// Run: node tests/cockpit-mirrors.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { createGLTFLoader } from '../js/drive/perf/loaders.js';
import { prepareLiveryGeometry } from '../js/drive/look/livery-uv.js';
import { createMirrorRig } from '../js/drive/cockpit/tub.js';
import { TIERS } from '../js/drive/perf/gpu.js';
import { CK, FALLBACK_TIER } from '../js/race/stage.js';

globalThis.self ??= globalThis;
const bytes = fs.readFileSync(new URL('../assets/models/parts/car_body.glb', import.meta.url));
const loader = createGLTFLoader();
const { scene: model } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
prepareLiveryGeometry(model);
const car = { group: model.clone(true) }, other = { group: model.clone(true) };
const scene = new THREE.Scene();
const skip = new THREE.Group();
skip.userData.skipMirror = true;
scene.add(car.group, other.group, skip);
scene.updateMatrixWorld(true);
scene.matrixWorldAutoUpdate = false;
const eye = new THREE.PerspectiveCamera(CK.fov, 16 / 9, 0.03, 60);
eye.position.fromArray(CK.eye);
eye.rotation.set(CK.pitch, Math.PI, 0);
eye.updateMatrixWorld(true);
const glass = c => ['L', 'R'].map(side => c.group.getObjectByName('MirrorGlass_' + side));
const shell = c => c.group.getObjectByName('Body_shell_1');
const original = shell(car).geometry;
const rest = glass(car).map(mesh => mesh.position.clone());
const originalMat = glass(car).map(mesh => mesh.material);

const passes = [];
const gl = {
  FRAMEBUFFER_COMPLETE: 1, rejectHalf: false,
  checkFramebufferStatus() { return this.rejectHalf && renderer.target.texture.type === THREE.HalfFloatType ? 0 : 1; },
};
let active = car, before = 0, after = 0;
const renderer = {
  capabilities: { isWebGL2: true, getMaxAnisotropy: () => 16 },
  extensions: { has: k => k === 'EXT_color_buffer_float' },
  shadowMap: { autoUpdate: true }, xr: { enabled: true }, autoClear: false,
  target: null,
  getContext() { return gl; },
  getRenderTarget() { return this.target; },
  setRenderTarget(target) { this.target = target; },
  render(world, camera) {
    assert.equal(world, scene);
    assert.ok(!active.group.visible && !skip.visible, 'mirror cannot include itself or ignored helpers');
    assert.ok(!this.shadowMap.autoUpdate && !this.xr.enabled && this.autoClear);
    passes.push({ camera, target: this.target });
  },
};
let frameIndex = 1;
function tick(rig) {
  const start = passes.length;
  rig.noteLiveTick();
  rig.render(renderer, scene, eye, active, {
    frameIndex: frameIndex++, beforeRender() { before++; }, afterRender() { after++; },
  });
  const status = rig.debugInfo();
  assert.equal(status.failed, false, status.fallbackReason);
  assert.equal(before, after);
  assert.equal(renderer.target, null);
  assert.ok(renderer.shadowMap.autoUpdate && renderer.xr.enabled && !renderer.autoClear);
  assert.ok(skip.visible && active.group.visible, 'render pass leaked visibility');
  return passes.slice(start);
}

const rig = createMirrorRig(TIERS.ultra.cockpitMirror.size, 'high', renderer);
assert.equal(tick(rig).length, 2, 'warmup');
assert.equal(shell(car).geometry, original, 'warmup may not move exterior mounts');
rig.setView('cockpit');
assert.equal(rig.debugInfo().quality, 'ultra', 'legacy high must not cap Ultra');
for (let i = 0; i < 5; i++) rig.noteLiveTick();
const pair = tick(rig);
assert.equal(pair.length, 2);
assert.notEqual(shell(car).geometry, original);
assert.equal(shell(other).geometry, original, 'never change the shared body');
assert.deepEqual(shell(car).geometry.attributes.uv2.array, original.attributes.uv2.array);
const ray = new THREE.Raycaster();
let clear = 0;
for (const [i, mesh] of glass(car).entries()) {
  const { camera, target } = pair[i];
  assert.deepEqual([target.width, target.height], [1024, 256]);
  assert.equal(target.texture.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(target.texture.magFilter, THREE.LinearFilter);
  assert.equal(target.texture.anisotropy, 4);
  assert.ok(target.texture.generateMipmaps);
  assert.equal(mesh.material.uniforms.tMirror.value, target.texture);
  assert.deepEqual(mesh.material.uniforms.uFlip.value.toArray(), [1, 1], 'reflection must stay upright and left/right correct');
  assert.ok(camera.getWorldDirection(new THREE.Vector3()).z < -0.95);
  const sideSign = i === 0 ? 1 : -1;
  for (const [x, y, z] of [[0, 0.5, -12], [2.8 * sideSign, 0.5, -5]]) {
    const ndc = new THREE.Vector3(x, y, z).project(camera);
    assert.ok(Math.abs(ndc.x) < 0.9 && Math.abs(ndc.y) < 0.5, 'retain rear centre and passing lane');
  }
  const corners = Array.from({ length: 4 }, (_, k) =>
    new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, k).applyMatrix4(mesh.matrixWorld));
  for (const p of corners) {
    const ndc = p.clone().project(eye);
    const edge = -ndc.x * sideSign;
    assert.ok(edge > 0.5 && edge < 0.96 && Math.abs(ndc.y) < 0.35, '16:9: outer edge clear of crop, inner clear of wheel');
  }
  // A framing-only test would miss a housing occluding its own mirror.
  for (let j = 0; j < 5; j++) for (let k = 0; k < 12; k++) {
    const u = (k + 0.5) / 12, v = (j + 0.5) / 5;
    const p = corners[0].clone().lerp(corners[1], u).lerp(corners[3].clone().lerp(corners[2], u), v);
    ray.set(eye.position, p.sub(eye.position).normalize());
    assert.ok(ray.intersectObjects([mesh, shell(car)])[0]?.object === mesh, 'glass blocked by bodywork');
    clear++;
  }
}
console.log('PASS cockpit CAD: both panes in frame at 16:9, ' + clear + '/120 clear samples; rear and flanks visible');

let retired = 0;
for (const p of pair) p.target.addEventListener('dispose', () => retired++);
for (const [tier, full] of [['high', 768], ['med', 512], ['low', 320], ['ultra', 1024]]) {
  if (tier !== 'ultra') assert.equal(FALLBACK_TIER[tier].mirror, full);
  rig.setQuality(tier);
  for (const level of [0, 1, 2, 0]) {
    rig.setBudget(level);
    const targets = tick(rig);
    assert.equal(targets.length, 2);
    const info = rig.debugInfo();
    for (const [i, s] of info.sides.entries()) {
      assert.equal(s.w, level === 0 ? full : full * (level === 1 ? 0.8125 : 0.6875));
      assert.equal(s.h, s.w / 4);
      assert.ok(s.usingLive && s.mipmaps && s.lastFrame === frameIndex - 1);
      assert.equal(glass(car)[i].material.uniforms.tMirror.value, targets[i].target.texture);
    }
    assert.deepEqual(info.sides[0].frames, info.sides[1].frames);
    assert.equal(info.offCount, 0);
  }
}
assert.equal(retired, 2);
active = other;
tick(rig);
assert.equal(shell(car).geometry, original);
assert.notEqual(shell(other).geometry, original);
for (const [i, m] of glass(car).entries()) {
  assert.ok(m.position.equals(rest[i]));
  assert.equal(m.material, originalMat[i]);
}
rig.setView('chase');
assert.equal(shell(other).geometry, original);
assert.equal(tick(rig).length, 0);
rig.setView('cockpit');
assert.equal(tick(rig).length, 2);
rig.setQuality('phone');
assert.equal(tick(rig).length, 0);
assert.ok(rig.debugInfo().sides.every(s => s.usingOrig));
rig.setQuality('low');
assert.equal(tick(rig).length, 2);
rig.dispose();
assert.equal(shell(other).geometry, original);
console.log('PASS paired updates, tier/budget changes, resource retirement, driver & camera cuts, phone disabled');

gl.rejectHalf = true;
const fallback = createMirrorRig(768, 'high', renderer);
fallback.setView('cockpit');
assert.ok(tick(fallback).every(p => p.target.texture.type === THREE.UnsignedByteType));
assert.ok(fallback.debugInfo().sides.every(s => s.usingLive && s.rtType === 'UnsignedByte'));
fallback.dispose();
renderer.capabilities.isWebGL2 = false;
const legacy = createMirrorRig(320, 'low', renderer);
legacy.setView('cockpit');
assert.ok(tick(legacy).every(p => !p.target.texture.generateMipmaps && p.target.texture.minFilter === THREE.LinearFilter));
legacy.dispose();
console.log('PASS incomplete HDR framebuffer fallback and WebGL1 non-mip filtering');
