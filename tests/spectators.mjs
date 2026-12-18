import assert from 'node:assert/strict';
import { GRANDSTAND_SPECS, STAND_GEO } from '../js/drive/world/kit/grandstands.js';
import { FAM, SOLID } from '../js/drive/world/kit/ids.js';

const { rise, bayW, tread, aisleHalf } = STAND_GEO;
const height = v => v.y;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

for (const name of ['crowd_block_a', 'crowd_block_b']) {
  const spec = GRANDSTAND_SPECS[name];
  const low = spec.build(2).b;
  assert.equal(low.idxLen[FAM.SOLID], 32 * 3);
  for (let i = 0; i < low.count; i += 8) {
    assert.equal(low.mat[i * 4 + 2], 5);
    const u = Array.from(low.uv.slice(i * 2, i * 2 + 16)).filter((_, j) => j % 2 === 0);
    assert.deepEqual(u, [0, 0, 6, 6, 0, 0, 6, 6], 'six seats, front to top');
  }

  const b = spec.build(1).b;
  assert.ok(b.idxLen[FAM.SOLID] <= 5300 * 3 && b.count <= 4600);
  assert.deepEqual(b.idxLen.slice(1), [0, 0, 0]);
  const people = [];
  for (let i = 0; i < b.count; i++) {
    const [x, y, z] = b.pos.subarray(i * 3, i * 3 + 3);
    const [id, kind, pat, seed] = b.mat.subarray(i * 4, i * 4 + 4);
    assert.equal(id, SOLID.SKIN_CLOTH);
    assert.ok(Math.abs(x) < bayW / 2 && Math.abs(x) > aisleHalf && z > -0.02 && z < 4 * tread);
    const len = Math.hypot(...b.nrm.subarray(i * 3, i * 3 + 3));
    assert.ok(Math.abs(len - 1) < 1e-5);
    if (seed !== people.at(-1)?.seed) people.push({ seed, vertices: [] });
    people.at(-1).vertices.push({ x, y, z, kind, pat });
  }
  const idx = b.idx[FAM.SOLID];
  for (let i = 0; i < b.idxLen[FAM.SOLID]; i += 3) {
    const a = idx[i], j = idx[i + 1], k = idx[i + 2];
    assert.ok(a < b.count && j < b.count && k < b.count);
    for (let c = 1; c <= 3; c++) {
      const base = b.mat[a * 4 + c];
      assert.equal(b.mat[j * 4 + c], base, 'no material or animation seam across a triangle');
      assert.equal(b.mat[k * 4 + c], base);
    }
  }
  assert.ok(people.length >= 36 && people.length <= 48);
  for (const { vertices } of people) {
    const y0 = Math.min(...vertices.map(height)), y1 = Math.max(...vertices.map(height));
    const step = Math.round(y0 / rise) * rise;
    assert.ok(y1 - y0 >= 0.95 && y1 - y0 < 1.85);
    const feet = vertices.filter(v => Math.abs(v.y - step) < 0.01).map(v => v.x);
    assert.ok(feet.length >= 6 && Math.max(...feet) - Math.min(...feet) > 0.13, 'both legs reach their tread');
    const face = vertices.filter(v => v.kind === 0 && v.pat > 0);
    const shirt = vertices.slice(0, vertices.indexOf(face[0])).filter(v => v.kind === 1);
    const hair = vertices.slice(vertices.indexOf(face.at(-1)) + 1);
    assert.ok(face.length >= 18);
    const chin = Math.min(...face.map(height));
    assert.ok(face.some(v => v.y <= chin + 0.01 && shirt.some(t => gap(v, t) < 0.07)), 'collar touches neck');
    assert.ok(face.filter(v => hair.some(h => gap(v, h) < 1e-6)).length >= 6, 'hair or hat fits the brow');
  }
  console.log('ok', name, people.length, 'people,', b.idxLen[FAM.SOLID] / 3, 'triangles, 32 on low');
}
