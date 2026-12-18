// Node-only. Inspect every material, not just triangles already called paint.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCanvas, pixels } from './support/node-canvas.mjs';
import { C, newGame } from './fm_commercial_dept-helpers.mjs';
import { ENTRY_DESIGNS, LIVERY_TEAMS, frameUV, paintLivery, preloadLiveryAssets } from '../js/livery.js';
import { prepareLiveryGeometry } from '../js/drive/look/livery-uv.js';
import { liveryFor } from '../js/drive/look/livery.js';
import { dequantizeScene } from '../js/drive/perf/loaders.js';
import { mergeStaticByMaterial, pruneLodInterior } from '../js/drive/perf/lod.js';
import { loadGlbGroup } from '../tools/audit-livery-uv.mjs';

const uv = (chart, x = 0, y = 0, z = 0) => frameUV(chart, x, y, z, []);
const [darkU, darkV] = uv('BLK');
const isHardware = (u, v) => Math.abs(u - darkU) < 0.001 && Math.abs(v - darkV) < 0.001;
const game = newGame({ seed: 11 });
await preloadLiveryAssets();
const teams = LIVERY_TEAMS.map(id => C.teamVisual(game, id));
assert.equal(teams.length, 11);
const colors = { base: '#f1521f', secondary: '#57acdf', accent: '#f2e34b' };
const atlas = createCanvas(768, 768);
for (const team of [...teams, ...ENTRY_DESIGNS.map(d => ({ id: 'custom', livery: { design: d.id, colors } }))]) {
  const data = pixels(paintLivery(atlas, team, [])), size = atlas.width;
  const rgb = ([u, v]) => {
    const p = 4 * (Math.floor(u * size) + size * Math.floor((1 - v) * size));
    return Array.from(data.subarray(p, p + 3));
  };
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) assert.fail(team.id + ': transparent atlas at pixel ' + (i >> 2));
  const base = rgb(uv('FNC'));
  assert.deepEqual(rgb(uv('L', 0, 1.18, 2.95)), base, team.id + ': floor coat');
  assert.deepEqual(rgb(uv('BR', 0, 0.218, 0.813)), base, team.id + ': bare fence');
  if (team.id === 'ferrari' || team.id === 'audi') {
    for (const x of [-0.133, 0.133]) assert.deepEqual(rgb(uv('T', x, 0, 2.24)), base, team.id + ': wing stripe on nose');
  }
}

// The editor/hero, player and distant rival all bind the same chart convention.
for (const opts of [{ hero: true }, { player: true, quality: 'med' }, { quality: 'low' }]) {
  const handle = liveryFor(teams.find(t => t.id === 'audi'), opts);
  await handle.ready;
  assert.equal(handle.map.channel, 2);
  assert.equal(handle.paintMaterial().map, handle.map);
  assert.equal(handle.canvas.getContext('2d').getImageData(handle.canvas.width - 1, handle.canvas.height - 1, 1, 1).data[3], 255);
  handle.release();
}

function audit(root, label, check = true) {
  root.updateMatrixWorld(true);
  const area = {}, a = new THREE.Vector3(), b = a.clone(), c = a.clone(), mid = a.clone();
  let total = 0, painted = 0, batches = 0;
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const mat = mesh.material.name, geo = mesh.geometry, pos = geo.attributes.position, tex = geo.attributes.uv2;
    if (mat === 'paint') batches++;
    if (check) assert.equal(!!tex, mat === 'paint', label + ': ' + mesh.name);
    const I = geo.index.array;
    for (let j = 0; j < I.length; j += 3) {
      const i0 = I[j], i1 = I[j + 1], i2 = I[j + 2];
      a.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);
      mid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
      const size = b.sub(a).cross(c.sub(a)).length() / 2;
      total += size;
      if (!check || size < 1e-10) continue;
      let coat = false;
      if (tex) {
        const u = (tex.getX(i0) + tex.getX(i1) + tex.getX(i2)) / 3;
        const v = (tex.getY(i0) + tex.getY(i1) + tex.getY(i2)) / 3;
        if (!(u > 0 && u < 1 && v > 0 && v < 1)) assert.fail(label + ': invalid paint UV');
        coat = !isHardware(u, v);
        if (coat) painted += size;
      }
      const x = Math.abs(mid.x), { y, z } = mid;
      // Sample both sides of the original substrate split and the hardware
      // immediately next to it. A missing part must not pass vacuously.
      let panel;
      if (z > 2.20 && y < 0.185) panel = 'front foil';
      else if (z < -1.96 && y > 0.62 && x < 0.47) panel = 'rear foil';
      else if (z > 2.12 && y > 0.29 && x < 0.13) panel = 'nose';
      else if (z > 1.98 && z < 2.16 && x > 0.20 && x < 0.31 && y > 0.43 && y < 0.50) panel = 'camera casings';
      else if (y > 1.02) panel = 'camera pod';
      else if (z > 0.54 && z < 1.12 && x > 0.77 && y > 0.14) panel = 'floor fences';
      else if (z > -0.94 && z < 1.05 && x > 0.57 && y > 0.09 && y < 0.123) panel = 'floor skin';
      else if (z > -0.5 && z < 0.45 && x < 0.14 && y < 0.055) panel = 'undertray';
      else if (z > 1.35 && z < 1.94 && x > 0.34 && x < 0.50 && y > 0.25) panel = 'suspension';
      if (panel) {
        const expected = panel !== 'suspension' && panel !== 'undertray';
        if (coat !== expected) assert.fail(label + ': ' + panel + ' misclassified at ' + mid.toArray());
        area[panel] = (area[panel] || 0) + size;
      }
    }
  });
  if (check) {
    assert.equal(batches, 1, label + ': paint draws');
    assert.equal(Object.keys(area).length, 9, label + ': missing panel ' + JSON.stringify(area));
    assert.ok(painted > 18, label + ': paint area ' + painted);
    console.log(label + ': ' + painted.toFixed(2) + ' m2 coated, ' + Object.keys(area).length + ' boundaries checked');
  }
  return total;
}
for (let lod = 0; lod < 3; lod++) {
  const root = await loadGlbGroup('assets/models/parts/car_body' + (lod ? '_lod' + lod : '') + '.glb');
  dequantizeScene(root);
  const label = 'LOD' + lod, before = audit(root, label, false);
  const shell = root.getObjectByName('Body_shell'), untouched = new Map();
  root.traverse(o => { if (o.isMesh && (o.parent !== shell || o.material.name === 'metal_dark')) untouched.set(o, o.geometry); });
  const opts = { attachNumberDecal: false };
  const summary = prepareLiveryGeometry(root, opts);
  assert.equal(prepareLiveryGeometry(root, opts), summary);
  for (const [o, g] of untouched) assert.equal(o.geometry, g, label + ': changed ' + o.name);
  const after = audit(root, label);
  assert.ok(Math.abs(before - after) < 0.001, label + ': lost or duplicated faces: ' + (after - before));
  if (lod === 2) {
    pruneLodInterior(root, 2);
    mergeStaticByMaterial(root, { mergeAll: true, collapseDark: 'far', tag: 'lod3' });
    audit(root, 'LOD3');
  }
}
console.log('Paint coverage passed for all team and custom designs.');
