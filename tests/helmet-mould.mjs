// Geometry, mounting and hit targets without a WebGL context.
// Run: node tests/helmet-mould.mjs
import './support/node-canvas.mjs';
import assert from 'node:assert/strict';
import { Box3, Group, MeshPhysicalMaterial, Raycaster, Vector3 } from 'three';
import { createHelmet, HELMET_DIMS } from '../js/helmet.js';
import { pickHelmetSlotFromPoint } from '../js/showroom.js';
import { mountStandingHelmet } from '../js/stage/helmet-mount.js';

const build = () => createHelmet(null, { detail: 'hero', quality: 'low' });
const helmet = build(), twin = build();
await Promise.all([helmet.userData.ready, twin.userData.ready]);
const bounds = obj => new Box3().setFromObject(obj, true);
const shell = helmet.getObjectByName('helmet-shell');
const { x: width, y: height, z: depth } = bounds(shell).getSize(new Vector3());
assert.ok(Math.abs(width / height - 0.92) < 0.04, 'rounded frontal profile');
assert.ok(Math.abs(depth / height - 1.28) < 0.045, 'compact side profile');
assert.ok(Math.abs(bounds(shell).min.y - HELMET_DIMS.rim) < 0.001, 'rim rests on plinth');
assert.equal(helmet.children.length, 3);
const a = new Vector3(), b = new Vector3(), c = new Vector3();
let count = 0;
for (const { name, geometry } of helmet.children) {
  assert.equal(geometry, twin.getObjectByName(name).geometry, 'reuse geometry');
  const { position, uv, normal } = geometry.attributes;
  assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
  if (name !== 'helmet-hardware') {
    assert.equal(uv.count, position.count);
    assert.ok(uv.array.every(v => v >= 0 && v <= 1), 'inside paint chart');
  }
  const triangles = geometry.index.array;
  for (let i = 0; i < triangles.length; i += 3) {
    a.fromBufferAttribute(position, triangles[i]);
    b.fromBufferAttribute(position, triangles[i + 1]);
    c.fromBufferAttribute(position, triangles[i + 2]);
    assert.ok(b.sub(a).cross(c.sub(a)).lengthSq() > 1e-25, name + ' non-degenerate faces');
    count++;
  }
}
assert.ok(count < 22000, 'hero triangle budget');

// Cast against the rendered surfaces, including hardware and visor, rather
// than calling the slot classifier on hand-picked points inside the volume.
helmet.updateMatrixWorld(true);
for (const [slot, origin, direction] of [
  ['helmetVisor', [0, 0, 1], [0, 0, -1]],
  ['helmetFront', [0, -0.07, 1], [0, 0, -1]],
  ['helmetChinSide', [0.075, -0.07, 1], [0, 0, -1]],
  ['helmetLowerSide', [-1, -0.06, 0], [1, 0, 0]],
  ['helmetSide', [1, 0.072, 0], [-1, 0, 0]],
  ['helmetRear', [0, -0.036, -1], [0, 0, 1]],
  ['helmetTop', [0, 1, 0], [0, -1, 0]],
]) {
  const ray = new Raycaster(new Vector3(...origin), new Vector3(...direction));
  const [hit] = ray.intersectObject(helmet, true);
  assert.ok(hit, slot + ' has a visible surface');
  assert.equal(pickHelmetSlotFromPoint(...hit.point.toArray(), hit.object.name), slot);
  if (slot === 'helmetTop') assert.ok(hit.uv.distanceToSquared({ x: 0.5, y: 0.5 }) < 1e-8, 'centred crown');
  if (slot === 'helmetVisor') assert.equal(hit.object.name, 'helmet-visor');
}

for (const compact of [false, true]) {
  const holder = new Group(), suit = new MeshPhysicalMaterial();
  const { helmetMount, neckHans } = mountStandingHelmet(holder, suit, compact);
  helmetMount.add(helmet);
  holder.updateMatrixWorld(true);
  const band = holder.getObjectByName('standing-suit-collar');
  const cap = bounds(helmet), collar = bounds(band);
  const knit = bounds(holder.getObjectByName('standing-balaclava'));
  const clearance = cap.min.y - collar.max.y;
  assert.ok(clearance > 0.005 && clearance < 0.008, '5 to 8 mm of knit below chin');
  const restraint = holder.getObjectByName('standing-head-restraint');
  assert.ok(bounds(restraint).max.z < 0, 'restraint clears the front of the suit');
  assert.ok(knit.min.y < collar.max.y && knit.max.y > cap.min.y + 0.035, 'no gap through throat');
  assert.ok(cap.max.y < 1.78 && cap.max.y > 1.72, 'standing frame');
  assert.ok(cap.max.x - cap.min.x < 0.236, 'head width at shoulders');
  const { position, uv } = band.geometry.attributes;
  for (let i = 0; i < uv.count; ++i) {
    if (position.getZ(i) > 0.0001) assert.ok(uv.getY(i) >= 1.424, 'keep chest art off the collar');
  }
  for (const [sign, y] of [[1, 1.460], [-1, 1.439]]) {
    const origin = neckHans.position.clone().add(new Vector3(0, y, sign));
    const [hit] = new Raycaster(origin, new Vector3(0, 0, -sign)).intersectObject(band);
    assert.ok(hit && Math.abs(hit.uv.x) < 1e-4 && Math.abs(hit.uv.y - y) < 1e-4, 'centred collar mark');
  }
  helmetMount.remove(helmet);
  neckHans.userData.dispose();
  suit.dispose();
}
let disposed = 0;
assert.equal(helmet.userData.texture, twin.userData.texture, 'shared paint');
helmet.userData.texture.addEventListener('dispose', () => disposed++);
helmet.userData.dispose();
helmet.userData.dispose();
assert.equal(disposed, 0, 'other viewer still using the paint');
twin.userData.dispose();
assert.equal(disposed, 1, 'release after last viewer');
console.log('Helmet mould: %d triangles, 7 pick zones, both mounts and cache lifetime passed.', count);
