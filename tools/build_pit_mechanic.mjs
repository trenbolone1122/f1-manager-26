// Run with node tools/build_pit_mechanic.mjs <original textured A-pose.glb>.
// The original is read only. Set ASSET_TOOLS_DIR for an external install of
// meshoptimizer 1.3.0. ImageMagick is needed only to encode the PBR maps.
import fs from 'node:fs';
import {readModel} from './restore-mechanic.mjs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBind } from './pit_mechanic_bind.mjs';
const require = createRequire(process.env.ASSET_TOOLS_DIR
  ? path.resolve(process.env.ASSET_TOOLS_DIR, 'package.json') : import.meta.url);
const { MeshoptEncoder: enc, MeshoptSimplifier: simp } = require('meshoptimizer');
await Promise.all([enc.ready, simp.ready]);
const out = fileURLToPath(new URL('../assets/models/parts/', import.meta.url));
const f = readModel(process.argv[2]);
const size = f.readUInt32LE(12);
const gltf = JSON.parse(f.subarray(20, 20 + size));
const prim = gltf.meshes[0].primitives[0];
function read(i) {
  const a = gltf.accessors[i], b = gltf.bufferViews[a.bufferView];
  const Type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
  const n = { VEC3: 3, VEC2: 2, VEC4:4, MAT4:16, SCALAR: 1 }[a.type];
  if (!n || !Type || b.byteStride && b.byteStride !== n * Type.BYTES_PER_ELEMENT) throw Error('Unexpected layout');
  return new Type(f.buffer, f.byteOffset + 28 + size + (b.byteOffset || 0) + (a.byteOffset || 0), n * a.count);
}
const { POSITION, NORMAL, TEXCOORD_0 } = prim.attributes;
const p = read(POSITION).slice(), n = read(NORMAL).slice(), uv = read(TEXCOORD_0);
const { min, max, count } = gltf.accessors[POSITION];
const indices = Uint32Array.from(read(prim.indices));
if (Math.abs(max[1] - min[1] - 1.82) > .0001) throw Error('Wrong unit scale');
const {joints,weights,grip,flex}=readBind(gltf,read,prim);
const attrs = new Float32Array(count * 5);
const pins = new Uint8Array(count);
for (let i = 0; i < count; i++) {
  const j = 3 * i;
  // Keep contact patches and thin digits sampled at every distance.
  if ((p[j+1]<.027 && i%32===0) || (Math.abs(p[j])>.403 && p[j+1]<.982 && i%24===0)) pins[i]=1;
  attrs.set([n[j], n[j + 1], n[j + 2], uv[2 * i], uv[2 * i + 1]], i * 5);
}
function exportTier(name, target) {
  const [idx, err] = simp.simplifyWithAttributes(indices, p, 3, attrs, 5,
    [0.003, 0.003, 0.003, 0.13, 0.13], pins, 3 * target, 0.018, ['RegularizeLight']);
  const [remap, len] = enc.reorderMesh(idx, true, true);
  const pos = new Float32Array(len * 3), normal = new Float32Array(len * 3);
  const tex = new Uint16Array(len * 2), bones = new Uint8Array(len * 4);
  const blend = new Uint8Array(len*4), delta=new Int16Array(len*4);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  // The vertex remap ends at the largest index the simplifier retained.
  // Reading beyond it would write unrelated joint data into vertex zero.
  for (let i = 0; i < remap.length; i++) {
    const k = remap[i];
    if (k >= len) continue;
    for (let d = 0; d < 3; d++) {
      const v = pos[3 * k + d] = Math.round(p[3 * i + d] * 8192) / 8192;
      normal[3 * k + d] = Math.round(n[3 * i + d] * 1024) / 1024;
      lo[d] = Math.min(lo[d], v); hi[d] = Math.max(hi[d], v);
    }
    for (let t = 0; t < 2; t++) tex[2 * k + t] = Math.round(Math.min(1, Math.max(0, uv[2 * i + t])) * 65535);
    let rem=255;
    for (let d=3; d>=0; d--) {
      const w=d===0?rem:Math.round(255*weights[4*i+d]);
      blend[4*k+d]=w; rem-=w;
      bones[4*k+d]=w?joints[4*i+d]:joints[4*i];
    }
    // The two corrective shapes never overlap: one on hands, one below the belt.
    for(let d=0;d<3;d++) {
      const off=3*i+d;
      if(grip[off]&&flex[off])throw Error('Overlapping work shapes');
      delta[4*k+d]=Math.round(32767*(grip[off]+flex[off]));
    }
    delta[4*k+3]=Math.abs(p[3*i])>.30 && p[3*i+1]>.76 ? 1 : 0;
  }
  const ext = 'EXT_meshopt_compression', parts = [], bufferViews = [], accessors = [];
  let offset = 0, fallback = 0;
  function push(data, type, componentType, extra = {}) {
    const index = type === 'SCALAR';
    const count = index ? data.length : len, stride = data.byteLength / count;
    const mode = index ? 'TRIANGLES' : 'ATTRIBUTES';
    const packed = enc.encodeGltfBuffer(new Uint8Array(data.buffer), count, stride, mode, 0);
    const bufferView = bufferViews.length;
    bufferViews.push({
      buffer: 1, byteOffset: fallback, byteLength: data.byteLength, target: index ? 34963 : 34962,
      ...(index ? {} : { byteStride: stride }),
      extensions: { [ext]: { buffer: 0, byteOffset: offset, byteLength: packed.length, byteStride: stride, count, mode } },
    });
    const pad = (-packed.length) & 3;
    parts.push(packed, Buffer.alloc(pad)); offset += packed.length + pad;
    fallback += (data.byteLength + 3) & ~3;
    return accessors.push({ bufferView, componentType, count, type, ...extra }) - 1;
  }
  const attributes = {
    POSITION: push(pos, 'VEC3', 5126, { min: lo, max: hi }),
    NORMAL: push(normal, 'VEC3', 5126),
    TEXCOORD_0: push(tex, 'VEC2', 5123, { normalized: true }),
    _LINK: push(bones, 'VEC4', 5121),
    _MIX: push(blend, 'VEC4', 5121, { normalized:true }),
    _SHAPE: push(delta, 'VEC4', 5122),
  };
  const index = push(idx, 'SCALAR', 5125);
  const meta = JSON.stringify({
    asset: { version: '2.0' }, extensionsRequired: [ext], extensionsUsed: [ext],
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Mechanic' }],
    meshes: [{ primitives: [{ attributes, indices: index }] }],
    accessors, bufferViews, buffers: [{ byteLength: offset }, { byteLength: fallback, extensions: { [ext]: { fallback: true } } }],
  });
  const json = Buffer.from(meta.padEnd((meta.length + 3) & ~3));
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
  const packed = Buffer.concat([words(0x46546c67, 2, 28 + json.length + offset, json.length, 0x4e4f534a),
    json, words(offset, 0x004e4942), ...parts]);
  fs.writeFileSync(path.join(out, name + '.glb'), packed);
  console.log(name, len, 'vertices', idx.length / 3, 'triangles', packed.length, 'bytes', err.toFixed(5), 'relative error');
}
exportTier('mechanic_close', 48000);
exportTier('mechanic_medium', 23500);
exportTier('mechanic_distance', 8500);
if (!process.argv.includes('--mesh-only')) {
  const mat = gltf.materials[prim.material];
  function map(name, tex, args) {
    const img = gltf.images[gltf.textures[tex.index].source], b = gltf.bufferViews[img.bufferView];
    const start = 28 + size + (b.byteOffset || 0);
    execFileSync('magick', ['-', ...args, '-strip', path.join(out, 'mechanic_' + name + '.webp')],
      { input: f.subarray(start, start + b.byteLength) });
  }
  map('cloth', mat.pbrMetallicRoughness.baseColorTexture, ['-quality', '95']);
  map('normal', mat.normalTexture, ['-quality', '95']);
  map('surface', mat.pbrMetallicRoughness.metallicRoughnessTexture, ['-quality', '92']);
}
