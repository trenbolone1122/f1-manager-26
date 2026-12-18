import assert from 'node:assert/strict';
import { createKit } from '../js/scenery/placekit.js';
import { ASHLAR_SPAN } from '../js/scenery/textures.js';

for (const quality of ['low', 'med', 'high']) {
  const scn = { seed: 1 }, path = { n: 0, lay: { wall: [[], []] } };
  const kit = createKit({ scn, path, quality, circuit: { id: 'test' } });
  const wall = { mat: 'ashlar', x: 3, y: -1, z: 4, h: 10, reserve: false };
  kit.box({ ...wall, rot: 0.34, w: 2.5, d: 10 });
  kit.cylinder({ ...wall, r: 4.6, sides: 24, near: true });
  assert.equal(kit.finish({}, {}).calls, 1, 'one draw for walls and drums');
  assert.equal(scn.placeBuildings.length, 1);
  assert.equal(scn.placeBuildings[0].hx, 1.25);
  const { geometry, material } = kit.group.getObjectByName('pk_ashlar');
  const { position, uv, normal } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (normal.getY(i) === 0) {
      assert.ok(Math.abs(uv.getY(i) * ASHLAR_SPAN - position.getY(i)) < 1e-5, 'beds are level');
    }
  }
  assert.equal(uv.getX(20 + 24) - uv.getX(20), 5, 'integer wraps around the drum');
  assert.equal(!!material.normalMap, quality !== 'low');
  let disposed = 0;
  for (const item of [geometry, material, material.map, material.normalMap]) {
    item?.addEventListener('dispose', () => disposed++);
  }
  kit.dispose();
  assert.equal(disposed, quality === 'low' ? 3 : 4);
}
console.log('ok  masonry: seam, dimensions, alignment, tier cost and disposal');
