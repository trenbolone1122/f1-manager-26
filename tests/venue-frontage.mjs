// CPU only. Check the actual indexed solids, not just placement or detail counters.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { CIRCUITS } from '../js/circuits/index.js';
import { getPitSkinForCircuit, PIT_SKINS } from '../js/drive/world/kit/pit-skins.js';
import { getSkinnedPitPieces } from '../js/drive/world/kit/pitcomplex.js';
import { buildPrototype, FAM, STAND_GEO } from '../js/drive/world/kit/index.js';
import { PropKit } from '../js/drive/world/kit/propkit.js';
import { pitFrontage, standFrontage } from '../js/drive/world/kit/venue-frontage.js';

let checks = 0;
function check(piece, build, expected, min, max) {
  assert.deepEqual(piece.frontage, expected, piece.name);
  const kit = new PropKit();
  assert.deepEqual(build(kit), expected);
  const primitives = kit.b.toPrimitives();
  assert.equal(primitives.length, 1);
  const [{ geometry, family, tris }] = primitives;
  assert.equal(family, FAM.SOLID);
  assert.equal(tris, expected.triangles);
  const { position, normal } = geometry.attributes;
  const idx = geometry.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map(j => new Vector3().fromBufferAttribute(position, idx[i + j]));
    const n = new Vector3().fromBufferAttribute(normal, idx[i]);
    assert(b.sub(a).cross(c.sub(a)).normalize().dot(n) > 0.9999, piece.name + ': invalid winding or normal');
  }
  for (let i = 0; i < position.array.length; i++) {
    const v = position.array[i];
    assert(v >= min[i % 3] - 1e-5 && v <= max[i % 3] + 1e-5, piece.name + ': outside shell');
  }
  // Match the indexed section within each compiled LOD, independent of the
  // number of preceding vertices and of other details changing between LODs.
  assert.equal(piece.lods.length, 3);
  for (const lod of piece.lods) {
    const solid = lod.find(p => p.family === FAM.SOLID).geometry;
    const p = solid.attributes.position.array;
    const offset = p.findIndex((v, i) => i % 3 === 0 && v === position.array[0]
      && position.array.every((value, j) => p[i + j] === value));
    assert(offset >= 0, piece.name + ': missing frontage');
    const base = offset / 3;
    const first = solid.index.array.indexOf(base);
    assert(first >= 0);
    assert(idx.every((v, i) => solid.index.array[first + i] === base + v));
    checks++;
  }
  geometry.dispose();
}

const skins = new Set(CIRCUITS.map(c => getPitSkinForCircuit(c.id)));
assert.equal(CIRCUITS.length, 25);
assert.deepEqual(skins, new Set(Object.values(PIT_SKINS)));
for (const skin of skins) {
  const pieces = getSkinnedPitPieces(skin);
  for (const end of [false, true]) {
    const piece = pieces[end ? 'pit_end_skin_crown' : 'pit_bay_skin_crown'];
    const hw = end ? 4.70 : 8.25;
    check(piece, k => pitFrontage(k, skin, end),
      { frames: end ? 5 : 9, fins: 0, soffits: 2, braces: 2, vents: 0, triangles: end ? 70 : 94 },
      [-hw, 4.70, -2.22], [hw, 9.60, 0.05]);
  }
}
for (const name of ['grandstand_bay_22', 'grandstand_bay_12_roof', 'grandstand_bay_12']) {
  const { bayW, skirtDrop } = STAND_GEO;
  check(buildPrototype(name), k => standFrontage(k, bayW / 2, skirtDrop),
    { frames: 0, fins: 6, soffits: 0, braces: 0, vents: 2, triangles: 54 },
    [-bayW / 2, -skirtDrop, 0.02], [bayW / 2, 2.42, 0.42]);
}
console.log(`Venue frontage: ${CIRCUITS.length} circuit mappings, ${skins.size} skins, ${checks} indexed prototype LODs verified.`);
