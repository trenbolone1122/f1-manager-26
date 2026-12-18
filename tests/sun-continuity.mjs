import assert from 'node:assert/strict';
import * as T from 'three';
import { createSunShadow } from '../js/drive/look/shadows.js';
import { shadowVolumeFor } from '../js/drive/look/shadow-volume.js';
import { createTreeShadows } from '../js/drive/look/tree-shadows.js';
import { createCarLodManager } from '../js/drive/perf/lod.js';
import { createProceduralStructures } from '../js/drive/world/kit/runtime.js';
import { createBarriersRuntime } from '../js/drive/world/kit/barriers-runtime.js';

const scene = new T.Scene(), camera = new T.PerspectiveCamera(22, 16 / 9, 0.5, 3000);
const sun = new T.DirectionalLight();
sun.position.set(1, 0.72, 0);
scene.add(sun);
const renderer = { shadowMap: {} };
const shadow = createSunShadow({ renderer, scene, camera, sun });
const volume = shadowVolumeFor(camera);
assert.ok(volume && !shadowVolumeFor(camera.clone()));
const focus = new T.Vector3();
const tracker = { teleported: false, s: 0, speedS: 0 };
const matrix = (x, z) => new T.Matrix4().makeTranslation(x, 0, z).toArray();
const spots = [0, 192];
const instances = spots.map(s => ({
  category: 'grandstands', piece: 'grandstand_bay_12_roof', matrix: matrix(25, s), s,
}));
const track = { scenery: { propLayout: { instances } } };
const stands = createProceduralStructures({ track, group: scene, tracker });
const walls = createBarriersRuntime({
  group: scene, tracker, materials: stands.materials,
  sampledRuns: { concrete_wall_2m: {
    count: 2, mats: new Float32Array(spots.flatMap(z => matrix(9, z))), sValues: spots,
  } },
});
stands.prebuildAll(); walls.prebuildAll();
const treeChunks = spots.map(z => ({
  sphere: new T.Sphere(new T.Vector3(20, 10, z), 15),
  list: [{ x: 20, y: 0, z, sp: 'tree', h: 20, r: 6, rot: 0, sxy: 1, sy: 1, trackDist: 20 }],
}));
const forest = createTreeShadows(treeChunks, {
  cols: 24, rows: 1, cellSize: 256,
  metaById: { tree: { row: 0, halfW: 6, minY: 0, maxY: 20 } },
}, 2, { uWindDir: {}, uWindStrength: {}, uTime: {} });
const cfg = { shadowBark: true, shadowFoliage: true, nearTrackExemptDist: 26 };
function castingAt(runtime, z) {
  let found = false;
  runtime.group.traverseVisible(m => {
    if (!m.isInstancedMesh || !m.castShadow) return;
    for (let i = 0; i < m.count; i++) if (m.instanceMatrix.array[i * 16 + 14] === z) found = true;
  });
  return found;
}
const dt = 1 / 60;
let checks = 0;
const projected = new T.Vector3();
for (const mode of ['Watch', 'Drive']) {
  camera.position.set(0, 12, 490);
  camera.lookAt(0, 0, 0);
  let firstTexel = null;
  let wallVersion;
  for (let f = 0; f < 240; f++) {
    focus.z = -104 + f * 100 * dt; // 360 km/h
    if (mode === 'Drive') {
      camera.position.set(0, 1.6, focus.z - 5);
      camera.lookAt(0, 1, focus.z + 20);
    }
    if (f % 20 === 0) shadow.setScale(f % 40 ? 0.5 : 1, 3);
    shadow.update(focus);
    sun.shadow.updateMatrices(sun);
    stands.update(dt, camera); walls.update(dt, camera); forest.update(volume, cfg);
    if (mode === 'Watch') {
      const visibleWall = walls.group.getObjectByName('kit_bar_concrete_wall_2m_L1');
      if (f === 0) wallVersion = visibleWall.instanceMatrix.version;
      assert.equal(visibleWall.instanceMatrix.version, wallVersion, 'shadow changes re-uploaded a stationary visual pool');
    }
    const texel = projected.set(0, 0, 0).applyMatrix4(sun.shadow.matrix).x * sun.shadow.mapSize.x;
    if (firstTexel === null) firstTexel = texel;
    assert.ok(Math.abs((texel - firstTexel) - Math.round(texel - firstTexel)) < 1e-5, 'static receiver crawled');
    assert.equal(shadow.info().frustumSize, 128);
    assert.equal(renderer.shadowMap.needsUpdate, false, 'auxiliary passes must not consume a pending map');
    for (const z of spots) {
      const distance = Math.abs(focus.z - z);
      if (distance > 64 && distance < 140) continue;
      const expected = distance <= 64;
      const where = mode + ' at ' + focus.z + ', caster ' + z;
      assert.equal(castingAt(stands, z), expected, 'grandstand ' + where);
      assert.equal(castingAt(walls, z), expected, 'wall ' + where);
      const g = forest.mesh.geometry;
      let tree = false;
      for (let k = 0; k < g.instanceCount; k++) if (g.attributes.aOrigin.getZ(k) === z) tree = true;
      assert.equal(tree, expected, 'tree ' + where);
      checks++;
    }
  }
}
assert.ok(checks > 500);

// An upstream caster can lie outside every old radial cutoff and still cast
// exactly on the subject. Also check near-vertical alignment against Three.
focus.set(18, 4, 300);
for (const dir of [new T.Vector3(1, 0.12, 0), new T.Vector3(0.02, 1, 0.03)]) {
  shadow.setSunDirection(dir);
  shadow.update(focus);
  sun.shadow.updateMatrices(sun);
  const caster = focus.clone().addScaledVector(dir.normalize(), 125);
  assert.ok(sun.shadow.getFrustum().containsPoint(caster));
  assert.ok(volume.intersects(caster.x, caster.y, caster.z, 1));
}

// One full-detail slot plus cheaper silhouettes for cars in the same pack.
const cars = [0, 12, 35, 44].map((z, i) => {
  const group = new T.Group();
  group.position.z = z;
  scene.add(group);
  const legacy = new T.Mesh();
  legacy.name = 'contact-shadow';
  group.add(legacy);
  const contact = shadow.addContactShadow(group);
  assert.equal(legacy.parent, null);
  return { x: 0, y: 0, z, s: z, sunOn: false, lod: -1, isPlayer: i === 0, contact, legacy,
    car: { group, setLOD() {}, setSunShadow(on) { this.casting = on; } } };
});
const mgr = createCarLodManager({ maxShadowCars: 1 });
focus.set(0, 0, 0);
const opts = { shadowFocus: focus, fovScale: 0.2 };
function budget() {
  const stats = mgr.update(cars, 0, 12, 300, opts);
  shadow.update(focus);
  assert.equal(stats.shadowCars, 2);
}
budget();
assert.ok(cars[1].car.casting && !cars[3].car.casting, 'the TV camera stole the budget');
assert.equal(shadow.info().silhouetteCount, 2);
focus.z = 24;
budget();
assert.ok(cars[1].car.casting, 'a one-metre overtake should not churn shadow slots');
focus.z = 34;
budget();
assert.ok(cars[2].car.casting && cars[1].car.group.userData.sunSilhouette);
opts.tunnelAt = s => s === 44;
budget();
assert.equal(shadow.info().silhouetteCount, 1, 'tunnel leaked a replacement shadow');
shadow.setEnabled(false);
shadow.update(focus);
forest.update(volume, cfg);
assert.equal(forest.mesh.geometry.instanceCount, 0);
assert.equal(shadow.info().silhouetteCount, 0);
for (const c of cars) assert.ok(c.contact.visible, 'night must retain tyre contacts');
forest.dispose(); walls.dispose(); stands.dispose(); shadow.dispose();
assert.equal(shadowVolumeFor(camera), undefined);
for (const c of cars) assert.equal(c.legacy.parent, c.car.group);
console.log('Sun: %d caster checks across 480 frames at 360 km/h, stable texels, budget swaps and tunnel/night passed.', checks);
