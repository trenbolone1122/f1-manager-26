// Offline. node --expose-gc tests/track-asset-integrity.mjs [--dist path]
// Build one lightweight scene per circuit by default and check every kit LOD
// independently. --quality med|high|all for larger builds, --catalog-only to
// check packaging and prototype data without baking any circuit scenes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createCanvas, ImageData } from '@napi-rs/canvas';
import { MeshoptDecoder } from '../js/vendor/meshopt/meshopt_decoder.module.js';
import { CHUNKED_MANIFEST, chunkPartSuffix } from '../js/drive/perf/chunked-manifest.js';
import { GLB_TWIN_MANIFEST, KTX2_MANIFEST, SESSION_PREFETCH_EXTRA_TEXTURES,
  SESSION_PREFETCH_GLBS, ktx2UrlFor } from '../js/drive/perf/loaders.js';
import { CIRCUITS } from '../js/circuits/index.js';
import { buildTrack } from '../js/track.js';
import { PLACE_IDS, loadPlace } from '../js/scenery/places/index.js';
import { eventPalette } from '../js/scenery/event-architecture.js';
import { teamBoardLogo, teamPaints } from '../js/scenery/teamlook.js';
import { BARRIER_PIECE_NAMES, BARRIER_LOD2_PROXY, getProceduralKit, disposeProceduralKit } from '../js/drive/world/kit/index.js';
import { buildBarrierLod2FenceProxy, buildBarrierLod2SolidProxy } from '../js/drive/world/kit/barriers.js';
import { KIT_TIERS } from '../js/drive/world/kit/runtime.js';
import { BARRIER_TIERS } from '../js/drive/world/kit/barriers-runtime.js';
import { FLOOD_TIERS } from '../js/drive/world/kit/floodlights.js';
import { FAM } from '../js/drive/world/kit/ids.js';
import { CIRCUIT_PIT_SKIN, PIT_SKINS, getPitSkinForCircuit } from '../js/drive/world/kit/pit-skins.js';
import { getSkinnedPitPieces } from '../js/drive/world/kit/pitcomplex.js';
import { getCircuitPalette } from '../js/drive/world/flora/biomes.js';
import { resolveGenericSpecies, ROLLOUT_SPECIES_IDS } from '../js/drive/world/flora/index.js';
import { buildProceduralFloraFamily } from '../js/drive/world/flora/species.js';
import { crownFrame } from '../js/drive/world/flora/geometry.js';
import { buildImpostorQuadGeometry } from '../js/drive/world/flora/materials.js';

const { values: opts } = parseArgs({ options: {
  dist: { type: 'string' }, quality: { type: 'string', default: 'low' }, 'catalog-only': { type: 'boolean' },
} });
const tiers = ['low', 'med', 'high'];
assert.ok(opts.quality === 'all' || tiers.includes(opts.quality), 'Unknown construction tier');
const ids = new Set(CIRCUITS.map(c => c.id));
assert.equal(CIRCUITS.length, 25);
assert.equal(ids.size, CIRCUITS.length);
assert.deepEqual(ids, PLACE_IDS);
assert.deepEqual(ids, new Set(Object.keys(CIRCUIT_PIT_SKIN)));

function finite(values, label) {
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) throw new Error(`${label}: non-finite value at ${i}`);
  }
}

function geometry(g, label) {
  const p = g?.attributes.position;
  assert.ok(p?.count >= 3 && p.itemSize === 3, label + ': no positions');
  for (const [name, attr] of Object.entries(g.attributes)) {
    if (!attr.isInstancedBufferAttribute) assert.equal(attr.count, p.count, label + ': ' + name);
    finite(attr.array, label + ': ' + name);
  }
  const count = g.index?.count ?? p.count;
  assert.ok(count >= 3 && count % 3 === 0, label + ': no triangles');
  if (g.index) {
    const idx = g.index.array;
    for (let i = 0; i < idx.length; i++) {
      if (!(idx[i] >= 0 && idx[i] < p.count)) throw new Error(label + ': invalid vertex index');
    }
  }
  return count / 3;
}

const kit = getProceduralKit(), skins = new Map();
const families = new Set(Object.values(FAM));
// 'ultra' shares the high track build, but has its own runtime LOD selectors.
for (const tier of [...tiers, 'ultra']) {
  const lods = [KIT_TIERS[tier].minLod, KIT_TIERS[tier].crowdMinLod, BARRIER_TIERS[tier].minLod, FLOOD_TIERS[tier].lod];
  for (const lod of lods) assert.ok([0, 1, 2].includes(lod), tier + ': invalid LOD');
}
let levels = 0, primitives = 0;
function checkKit(pieces, prefix) {
  for (const [name, p] of Object.entries(pieces)) {
    assert.equal(p.lods.length, 3, name);
    for (const [lod, group] of p.lods.entries()) {
      const label = prefix + '/' + name + '/' + lod;
      assert.ok(group.length, label + ': missing LOD');
      let tris = 0;
      for (const piece of group) {
        assert.ok(families.has(piece.family), label + ': unknown material family');
        tris += geometry(piece.geometry, label);
      }
      assert.equal(tris, p.lodTris[lod], label);
      primitives += group.length;
      levels++;
    }
  }
}
checkKit(kit.pieces, 'base');
assert.deepEqual(new Set(BARRIER_PIECE_NAMES), new Set(Object.keys(BARRIER_LOD2_PROXY)));
for (const build of [buildBarrierLod2FenceProxy, buildBarrierLod2SolidProxy]) {
  const proxy = build();
  geometry(proxy.geometry, build.name);
  proxy.geometry.dispose();
}
for (const [name, skin] of Object.entries(PIT_SKINS)) {
  const pieces = getSkinnedPitPieces(skin);
  for (const key of ['pit_garage_bay', 'pit_end_bay', 'race_control_tower', 'pit_bay_skin_crown', 'pit_end_skin_crown'])
    assert.ok(pieces[key], name + ': ' + key);
  checkKit(pieces, name);
  skins.set(name, pieces);
}
const flora = buildProceduralFloraFamily(THREE);
for (const [id, species] of Object.entries(flora.species)) {
  assert.equal(species.lods.length, 2, id);
  for (const lod of species.lods) {
    geometry(lod.wood, id + '/wood');
    geometry(lod.foliage, id + '/foliage');
  }
  if (species.category === 'tree') {
    const frame = crownFrame(species.bounds);
    assert.ok(frame.halfW > 0 && frame.maxY > frame.minY, id + ': invalid far card');
    const quad = buildImpostorQuadGeometry(THREE, frame);
    assert.equal(geometry(quad, id + '/far'), 2, id);
    quad.dispose();
  }
}
flora.dispose();
console.log(`Kit: ${kit.names.length} base, ${skins.size} regions, ${levels} LODs, ${primitives} primitives; ${flora.ids.length} flora species x 2 LODs, ${flora.treeIds.length} far cards.`);

const circuits = [], palettes = new Set(), regions = new Set(), sections = new Set();
for (const row of CIRCUITS) {
  const { id } = row;
  assert.equal(row.available, true, id);
  const circuit = await row.load(), place = await loadPlace(id);
  assert.equal(circuit?.id, id);
  assert.equal(place?.id, id);
  assert.equal(typeof place.build, 'function', id);
  assert.equal(getPitSkinForCircuit(id), PIT_SKINS[CIRCUIT_PIT_SKIN[id]], id);
  regions.add(CIRCUIT_PIT_SKIN[id]);
  const palette = eventPalette(id);
  sections.add(palette.section);
  palettes.add(JSON.stringify(palette));
  circuits.push(circuit);
}
assert.equal(palettes.size, ids.size, 'Missing or duplicated venue palette');
assert.deepEqual(regions, new Set(skins.keys()));
console.log(`Catalog: ${ids.size} circuits and places, ${palettes.size} palettes, ${sections.size} canopy profiles.`);

// Check the actual entry point, even when the release uses a versioned JS
// directory. Source and distribution may legitimately differ in fallback
// texture resolution and split GLBs need not have a monolithic copy.
const root = fileURLToPath(new URL('../', import.meta.url));
const target = opts.dist ? resolve(opts.dist) : root;
const read = rel => readFileSync(join(target, rel));
const entry = read('drive.html').toString().match(/src=["'](?:\.\/)?([^"']+)\/drive\/main\.js["']/);
assert.ok(entry, 'No Drive entry point');
const js = entry[1];
const modules = ['drive/main.js', 'track.js', 'drive/look/road.js', 'drive/perf/loaders.js',
  'drive/perf/chunked-manifest.js', 'race/pitcrew-service.js', 'vendor/basis/basis_transcoder.js',
  'vendor/basis/basis_transcoder.wasm', 'vendor/meshopt/meshopt_decoder.module.js'];
for (const dir of ['circuits', 'scenery', 'drive/world']) {
  for (const f of readdirSync(join(root, 'js', dir), { recursive: true }))
    if (f.endsWith('.js')) modules.push(join(dir, f));
}
const changed = [];
for (const f of modules) {
  const bytes = read(join(js, f));
  assert.ok(bytes.length > 0, 'Empty module: ' + f);
  if (opts.dist && !bytes.equals(readFileSync(join(root, 'js', f)))) changed.push(f);
}
if (changed.length) console.log('Module differences vs source:', changed.join(', '));

const models = new Set([...SESSION_PREFETCH_GLBS, ...GLB_TWIN_MANIFEST.values(), ...CHUNKED_MANIFEST.keys()]);
const images = new Set([...KTX2_MANIFEST, ...SESSION_PREFETCH_EXTRA_TEXTURES]);
for (const file of KTX2_MANIFEST) images.add(ktx2UrlFor(file));
for (const p of teamPaints()) images.add(teamBoardLogo(p).replace(/^\.\//, ''));
for (const file of readdirSync(join(root, 'assets/models'), { recursive: true }))
  if (file.endsWith('.glb')) models.add('assets/models/' + file);

// Include lazy garage, signage, road and service assets, not just prefetches.
for (const mod of ['drive/world/kit/garage-glb.js', 'scenery/safetycar.js', 'race/pitcrew-service.js']) {
  const code = read(join(js, mod)).toString();
  for (const [, rel] of code.matchAll(/new URL\(['"]([^'"]+\.(?:glb|png|jpe?g|webp))['"]/g)) {
    const file = join(js, dirname(mod), rel);
    (file.endsWith('.glb') ? models : images).add(file);
  }
}
const road = read(join(js, 'drive/look/road.js')).toString();
const roadBase = road.match(/TEX_BASE\s*=\s*new URL\(['"]([^'"]+)['"]/)[1];
const roadFiles = [...road.matchAll(/loadTex\(loader,\s*['"]([^'"]+)['"]/g)];
assert.ok(roadFiles.length >= 19, 'Incomplete road texture references');
for (const [, file] of roadFiles) images.add(join(js, 'drive/look', roadBase, file));
for (const part of ['distance', 'medium', 'close']) models.add('assets/models/parts/mechanic_' + part + '.glb');
for (const part of ['cloth', 'normal', 'surface']) images.add('assets/models/parts/mechanic_' + part + '.webp');

function imageHeader(b, file) {
  if (file.endsWith('.ktx2')) {
    assert.ok(b.subarray(0, 12).equals(Buffer.from('ab4b5458203230bb0d0a1a0a', 'hex')), file);
    const count = b.readUInt32LE(40);
    assert.ok(b.readUInt32LE(20) && b.readUInt32LE(24) && count && 80 + count * 24 <= b.length, file);
    for (let i = 0; i < count; i++) {
      const off = 80 + i * 24;
      const start = b.readBigUInt64LE(off), length = b.readBigUInt64LE(off + 8);
      assert.ok(start >= 80 && length > 0 && start + length <= b.length, file + ': truncated mip level ' + i);
    }
  } else if (file.endsWith('.png')) {
    assert.ok(b.readUInt32BE() === 0x89504e47 && b.toString('ascii', b.length - 8, b.length - 4) === 'IEND', file);
  } else if (file.endsWith('.webp')) {
    assert.ok(b.toString('ascii', 8, 12) === 'WEBP' && b.readUInt32LE(4) + 8 === b.length, file);
  } else {
    assert.ok(b.readUInt16BE() === 0xffd8 && b.readUInt16BE(b.length - 2) === 0xffd9, file);
  }
}
for (const file of images) imageHeader(read(file), file);

const equipment = ['JackFrontArm', 'JackFrontBase', 'JackRearArm', 'JackRearBase', 'WheelGun',
  'WheelF', 'WheelR', 'WheelF_Band', 'WheelR_Band'].map(key => 'Eq_' + key);
const expected = {
  'pit_garage_bay.glb': ['GarageLOD0_Main', 'GarageLOD0_Emissive'],
  'pit_garage_bay_lod1.glb': ['GarageLOD1_Main', 'GarageLOD1_Emissive'],
  'pit_end_bay.glb': ['PitEndBay_Main', 'PitEndBay_Emissive'],
  'safetycar.glb': ['SC_Body_LOD0', 'SC_Wheel_LOD0', 'SC_Body_LOD1', 'SC_Wheel_LOD1', 'SC_Merged_LOD2'],
  'pitcrew.glb': equipment, 'pitcrew_lod1.glb': equipment,
  'mechanic_distance.glb': ['Mechanic'], 'mechanic_medium.glb': ['Mechanic'], 'mechanic_close.glb': ['Mechanic'],
};
let chunks = 0, decoded = 0;
function modelBytes(file) {
  const entry = CHUNKED_MANIFEST.get(file);
  if (!entry) return read(file);
  const b = Buffer.concat(entry.parts.map((size, i) => {
    const part = read(file + chunkPartSuffix(i));
    assert.equal(part.length, size, file + ': part ' + i);
    chunks++;
    return part;
  }));
  assert.equal(b.length, entry.size, file);
  assert.ok(createHash('sha256').update(b).digest('hex') === entry.sha256, file + ': incorrect reconstruction');
  assert.ok(b.equals(readFileSync(join(root, file))), file + ': chunks do not match original');
  return b;
}

// Use real Meshopt decompression, but no renderer, network or image transcoding.
// Check embedded images separately so that materials can be skipped in Node.
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).register(() => ({
  name: 'geometry-only', loadMaterial: async () => new THREE.MeshBasicMaterial(),
}));
// Count the default scene only. Some GLBs contain detached, unused nodes.
function sceneMeshes(doc) {
  const names = [];
  function visit(i) {
    const node = doc.nodes[i];
    if (node.mesh != null) {
      const mesh = doc.meshes[node.mesh];
      for (const prim of mesh.primitives) {
        assert.ok(prim.attributes.POSITION != null, 'Missing mesh positions');
        names.push(node.name || mesh.name || '');
      }
    }
    for (const child of node.children || []) visit(child);
  }
  for (const i of doc.scenes[doc.scene ?? 0].nodes) visit(i);
  return names.sort();
}
for (const file of models) {
  const b = modelBytes(file);
  assert.ok(b.toString('ascii', 0, 4) === 'glTF' && b.readUInt32LE(4) === 2 && b.readUInt32LE(8) === b.length, file);
  const end = 20 + b.readUInt32LE(12);
  const doc = JSON.parse(b.toString('utf8', 20, end));
  const active = sceneMeshes(doc);
  if (opts.dist && !CHUNKED_MANIFEST.has(file)) {
    const src = readFileSync(join(root, file));
    const original = JSON.parse(src.toString('utf8', 20, 20 + src.readUInt32LE(12)));
    assert.deepEqual(active, sceneMeshes(original), file + ': deployed mesh inventory differs');
  }
  assert.ok(doc.buffers.every(buf => !buf.uri), file + ': external buffer');
  for (const img of doc.images || []) {
    const view = doc.bufferViews[img.bufferView];
    assert.ok(view && view.buffer === 0 && !img.uri, file + ': external image');
    const start = end + 8 + (view.byteOffset || 0);
    imageHeader(b.subarray(start, start + view.byteLength), file + '.' + img.mimeType.split('/')[1]);
  }
  const gltf = await loader.parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
  const names = new Set();
  let meshes = 0;
  gltf.scene.traverse(o => {
    if (!o.isMesh) return;
    geometry(o.geometry, file + '/' + o.name);
    names.add(o.name);
    meshes++;
    o.geometry.dispose();
    o.material.dispose();
  });
  assert.ok(meshes > 0, file + ': no renderable meshes');
  assert.equal(meshes, active.length, file + ': incomplete scene decode');
  for (const key of expected[basename(file)] || []) assert.ok(names.has(key), file + ': missing ' + key);
  decoded += meshes;
}
console.log(`Assets: ${modules.length} modules/decoders, ${roadFiles.length} road maps, ${images.size} external images, ${models.size} GLBs (${chunks} parts), ${decoded} decoded meshes.`);

// The real builder deliberately recovers from some missing scenery. A generic
// fallback, an ignored exception, or an unbound batch is a failure here.
globalThis.document = { createElement: () => createCanvas(128, 128), fonts: { ready: Promise.resolve() } };
globalThis.ImageData = ImageData;
const matrix = new THREE.Matrix4();
function placement(item, label) {
  assert.equal(item.matrix.length, 16, label);
  finite(item.matrix, label);
  assert.ok(matrix.fromArray(item.matrix).determinant() > 0, label + ': collapsed or reflected');
}

async function checkScene(circuit, quality, total) {
  const id = circuit.id, label = id + '/' + quality;
  const warn = console.warn, warnings = [];
  console.warn = (...args) => {
    const msg = String(args[0]);
    if (!/^\[places\].*(over budget|placement warnings)/.test(msg)) warnings.push(msg);
  };
  let t;
  try {
    t = await buildTrack(circuit, { quality });
    assert.equal(warnings.length, 0, label + ': ' + warnings[0]);
    const { scenery, place, group } = t;
    assert.ok(place?.id === id && place.stats?.ok && place.stats.tris > 0, label + ': no authored scenery');
    assert.equal(t.quality, quality);
    if (place.stats.over) total.over.push({ id, calls: place.stats.calls, tris: place.stats.tris });
    total.placementWarnings += place.stats.warnings.length;
    const names = new Set(), seen = new Set();
    group.traverse(o => {
      if (!o.isMesh) return;
      const key = label + '/' + o.name;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      assert.ok(mats.length && mats.every(m => m?.isMaterial), key + ': no material');
      if (!seen.has(o.geometry)) {
        geometry(o.geometry, key);
        seen.add(o.geometry);
      }
      names.add(o.name);
      total.meshes++;
    });
    for (const name of ['ground', 'paint', 'kerb', 'prop', 'sign'])
      assert.ok(names.has(name), label + ': no ' + name);
    const palette = getCircuitPalette(scenery);
    for (const species of [...palette.broads, ...palette.palms, ...palette.conifers, ...palette.bushes]) {
      const key = resolveGenericSpecies(species);
      assert.ok(ROLLOUT_SPECIES_IDS.includes(key) && flora.species[key], label + ': ' + species);
    }
    const { instances, barriers, structures } = scenery.propLayout;
    const region = skins.get(CIRCUIT_PIT_SKIN[id]);
    assert.ok(instances.length && barriers.length, label + ': no layout');
    for (const item of instances) {
      assert.ok(region[item.piece] || kit.pieces[item.piece], label + ': ' + item.piece);
      placement(item, label + ': ' + item.piece);
    }
    for (const run of barriers) {
      assert.ok(kit.pieces[run.piece] && BARRIER_LOD2_PROXY[run.piece], label + ': ' + run.piece);
      assert.ok(run.pts.length >= 8 && run.pts.length % 4 === 0, label + ': short barrier');
      finite(run.pts, label + ': ' + run.piece);
    }
    for (const lamp of structures.floodlights) {
      assert.ok(kit.pieces[lamp.roofMount ? 'floodlight_roof' : 'floodlight_mast']);
      placement(lamp, label + ': floodlight');
    }
    total.props += instances.length;
    total.barrierRuns += barriers.length;
    total.lights += structures.floodlights.length;
    total.scenes++;
  } finally {
    console.warn = warn;
    t?.dispose();
  }
}
if (!opts['catalog-only']) {
  for (const tier of opts.quality === 'all' ? tiers : [opts.quality]) {
    const total = { scenes: 0, meshes: 0, props: 0, barrierRuns: 0, lights: 0, over: [], placementWarnings: 0 };
    for (const c of circuits) {
      await checkScene(c, tier, total);
      globalThis.gc?.();
      if (total.scenes % 5 === 0) console.log(tier, total.scenes, 'scenes validated');
    }
    console.log(tier, JSON.stringify(total));
  }
}
disposeProceduralKit();
