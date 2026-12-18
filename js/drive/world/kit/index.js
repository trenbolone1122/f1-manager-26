// Central registry & cached LOD prototype builder for all procedural trackside structures and props.
// Pure ES module: works identically in Node.js (geometry verification) and browser WebGL2.
import { GRANDSTAND_SPECS } from './grandstands.js';
import { PIT_SPECS } from './pitcomplex.js';
import { GANTRY_SPECS } from './gantries.js';
import { BARRIER_SPECS, BARRIER_PIECE_NAMES } from './barriers.js';
import { FLOODLIGHT_SPECS, FLOODLIGHT_GEO } from './floodlights.js';

export { createKitMaterials, buildNoiseData, createNoiseTexture } from './shaders.js';
export { FAM, SOLID, FACADE, CHANNEL, TINT_PRIMARY, TINT_SECONDARY, hexToSrgb } from './ids.js';
export { STAND_GEO } from './grandstands.js';
export { PIT_GEO } from './pitcomplex.js';
export { BARRIER_SPECS, BARRIER_PIECE_NAMES, BARRIER_LOD2_PROXY } from './barriers.js';
export { FLOODLIGHT_SPECS, FLOODLIGHT_GEO } from './floodlights.js';

export const PROTOTYPE_SPECS = Object.freeze({
  ...GRANDSTAND_SPECS,
  ...PIT_SPECS,
  ...GANTRY_SPECS,
  ...BARRIER_SPECS,
  ...FLOODLIGHT_SPECS,
});

export const PROTOTYPE_NAMES = Object.freeze(Object.keys(PROTOTYPE_SPECS));

let _cache = null;

// Build (and cache) one procedural prototype across LOD 0, 1, 2.
export function buildPrototype(name) {
  const spec = PROTOTYPE_SPECS[name];
  if (!spec) throw new Error(`[kit] Unknown procedural prototype: ${name}`);
  const lods = [];
  const lodTris = [];
  let bounds = null, frontage;
  for (let lod = 0; lod < 3; lod++) {
    const k = spec.build(lod);
    if (lod === 0) { bounds = k.b.bounds(); frontage = k.frontage; }
    const prims = k.b.toPrimitives();
    lods.push(prims);
    let t = 0;
    for (let i = 0; i < prims.length; i++) t += prims[i].tris;
    lodTris.push(t);
  }
  return {
    name,
    category: spec.category || 'structures',
    ...(frontage && { frontage }),
    length: spec.length || (bounds ? bounds.size[0] : 1),
    bounds,
    lods,
    lodTris,
  };
}

export function getProceduralKit() {
  if (_cache) return _cache;
  const pieces = {};
  for (const name of PROTOTYPE_NAMES) {
    pieces[name] = buildPrototype(name);
  }
  _cache = { pieces, names: PROTOTYPE_NAMES };
  return _cache;
}

export function disposeProceduralKit() {
  if (!_cache) return;
  for (const p of Object.values(_cache.pieces)) {
    for (const lod of p.lods) {
      for (const prim of lod) prim.geometry.dispose();
    }
  }
  _cache = null;
}
