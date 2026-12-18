#!/usr/bin/env node
// Pure-Node offline LOD fallback generator for car body parts (until modeller _lod1/_lod2 GLBs land)
// plus lightweight 2-draw AI helmet extraction from parts/driver_lod1.glb.
// Zero Blender or pod required; never modifies any source GLB in assets/models/parts/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { optimizeGlbFile, validateGlbBuffer } from './optimize_glb.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PARTS_DIR = path.join(ROOT, 'assets/models/parts');
const OUT_DIR = path.join(ROOT, 'assets/models');

function loadGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader();
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

function simplifyGeo(geom, keepRatio) {
  const src = geom.clone();
  // Remove UV attributes only if not present; SimplifyModifier handles position+normal+uv cleanly
  const welded = BufferGeometryUtils.mergeVertices(src, 1e-4);
  const vertCount = welded.attributes.position.count;
  const removeCount = Math.max(0, Math.min(vertCount - 24, Math.floor(vertCount * (1 - keepRatio))));
  if (removeCount <= 0) return welded;
  const mod = new SimplifyModifier();
  const simplified = mod.modify(welded, removeCount);
  simplified.computeVertexNormals();
  return simplified;
}

// Minimal, spec-compliant GLB 2.0 writer for static meshes (position, normal, optional uv, optional indices)
function writeGlbFromMeshes(rootName, meshSpecs) {
  const buffers = [];
  let byteOffset = 0;
  const bufferViews = [];
  const accessors = [];
  const materials = [];
  const matIndex = new Map();
  const meshes = [];
  const nodes = [];
  const childIndices = [];

  const pad4 = (n) => (n + 3) & ~3;

  function appendBuffer(typedArr, target) {
    const raw = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
    const padLen = pad4(raw.length) - raw.length;
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
      ...(target ? { target } : {}),
    });
    buffers.push(raw);
    if (padLen) buffers.push(Buffer.alloc(padLen));
    byteOffset += raw.length + padLen;
    return bvIdx;
  }

  function addAccessor(typedArr, componentType, type, target, computeMinMax = false) {
    const bv = appendBuffer(typedArr, target);
    const itemSize = type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : type === 'VEC3' ? 3 : 4;
    const count = Math.floor(typedArr.length / itemSize);
    const acc = { bufferView: bv, componentType, count, type };
    if (computeMinMax && count > 0) {
      const min = new Array(itemSize).fill(Infinity);
      const max = new Array(itemSize).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < itemSize; k++) {
          const v = typedArr[i * itemSize + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    const idx = accessors.length;
    accessors.push(acc);
    return idx;
  }

  function getMat(name) {
    const key = name || 'paint';
    if (matIndex.has(key)) return matIndex.get(key);
    const idx = materials.length;
    materials.push({
      name: key,
      pbrMetallicRoughness: { baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0.05, roughnessFactor: 0.4 },
    });
    matIndex.set(key, idx);
    return idx;
  }

  for (const spec of meshSpecs) {
    const g = spec.geometry;
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) continue;
    const posArr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      posArr[i * 3] = pos.getX(i);
      posArr[i * 3 + 1] = pos.getY(i);
      posArr[i * 3 + 2] = pos.getZ(i);
    }
    const norm = g.attributes.normal;
    let normArr = null;
    if (norm) {
      normArr = new Float32Array(norm.count * 3);
      for (let i = 0; i < norm.count; i++) {
        let x = norm.getX(i), y = norm.getY(i), z = norm.getZ(i);
        const l = Math.hypot(x, y, z) || 1;
        normArr[i * 3] = x / l;
        normArr[i * 3 + 1] = y / l;
        normArr[i * 3 + 2] = z / l;
      }
    }
    const uv = g.attributes.uv;
    let uvArr = null;
    if (uv) {
      uvArr = new Float32Array(uv.count * 2);
      for (let i = 0; i < uv.count; i++) {
        uvArr[i * 2] = uv.getX(i);
        uvArr[i * 2 + 1] = uv.getY(i);
      }
    }

    const attributes = {
      POSITION: addAccessor(posArr, 5126, 'VEC3', 34962, true),
    };
    if (normArr) attributes.NORMAL = addAccessor(normArr, 5126, 'VEC3', 34962, false);
    if (uvArr) attributes.TEXCOORD_0 = addAccessor(uvArr, 5126, 'VEC2', 34962, false);

    const prim = { attributes, material: getMat(spec.materialName), mode: 4 };
    if (g.index) {
      const idxArr = pos.count <= 65535
        ? Uint16Array.from(g.index.array)
        : Uint32Array.from(g.index.array);
      prim.indices = addAccessor(idxArr, pos.count <= 65535 ? 5123 : 5125, 'SCALAR', 34963, false);
    }

    const meshIdx = meshes.length;
    meshes.push({ name: spec.name, primitives: [prim] });
    const nodeIdx = nodes.length;
    nodes.push({ name: spec.name, mesh: meshIdx });
    childIndices.push(nodeIdx);
  }

  const rootIdx = nodes.length;
  nodes.push({ name: rootName, children: childIndices });

  const jsonObj = {
    asset: { version: '2.0', generator: 'f1-drive-local-lod-builder' },
    scene: 0,
    scenes: [{ name: rootName, nodes: [rootIdx] }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(jsonObj), 'utf8');
  const jsonPad = pad4(jsonBuf.length) - jsonBuf.length;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binBuf = Buffer.concat(buffers);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); // glTF
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // JSON
  jsonBuf.copy(out, 20);
  const binHeader = 20 + jsonBuf.length;
  out.writeUInt32LE(binBuf.length, binHeader);
  out.writeUInt32LE(0x004e4942, binHeader + 4); // BIN
  binBuf.copy(out, binHeader + 8);
  return out;
}

async function buildBodyAutoLods(stem) {
  const srcPath = path.join(PARTS_DIR, `${stem}.glb`);
  if (!fs.existsSync(srcPath)) return;
  const gltf = await loadGlb(srcPath);
  gltf.scene.updateMatrixWorld(true);

  const shells = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    // Skip tiny interior ducts on LOD1/LOD2
    if (/duct/i.test(o.name)) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    shells.push({
      name: o.name,
      materialName: (o.material && o.material.name) || 'paint',
      geometry: g,
    });
  });
  if (!shells.length) return;

  for (const [tag, ratio] of [['lod1', 0.32], ['lod2', 0.10]]) {
    const outPath = path.join(OUT_DIR, `f1car_${stem}_${tag}_auto.glb`);
    const specs = shells.map((s) => ({
      name: s.name,
      materialName: s.materialName,
      geometry: simplifyGeo(s.geometry, ratio),
    }));
    const raw = writeGlbFromMeshes(`${stem}_${tag}`, specs);
    fs.writeFileSync(outPath, raw);
    optimizeGlbFile(outPath, outPath);
    const opt = fs.readFileSync(outPath);
    const val = validateGlbBuffer(opt);
    if (!val.ok) throw new Error(`Validation failed for ${outPath}: ${val.errors.join('; ')}`);
    const tris = specs.reduce((a, s) => a + Math.floor((s.geometry.index ? s.geometry.index.count : s.geometry.attributes.position.count) / 3), 0);
    console.log(`[local-lod] wrote ${path.basename(outPath)}: ${tris} tris, ${(opt.length / 1024).toFixed(1)} KB`);
  }
}

async function buildAiHelmet() {
  const srcPath = path.join(PARTS_DIR, 'driver_lod1.glb');
  if (!fs.existsSync(srcPath)) return;
  const gltf = await loadGlb(srcPath);
  gltf.scene.updateMatrixWorld(true);
  const h = gltf.scene.getObjectByName('Helmet_LOD1') || gltf.scene.getObjectByName('Helmet');
  if (!h) return;

  const specs = [];
  h.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    const mName = (o.material && o.material.name) || '';
    // Keep only helmet shell and visor for AI cars (2 draw calls total!)
    if (mName !== 'helmet' && mName !== 'visor') return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    const simp = simplifyGeo(g, mName === 'helmet' ? 0.24 : 0.22);
    specs.push({
      name: mName === 'helmet' ? 'Helmet_Shell' : 'Helmet_Visor',
      materialName: mName,
      geometry: simp,
    });
  });
  if (!specs.length) return;

  const outPath = path.join(OUT_DIR, 'f1car_ai_helmet.glb');
  const raw = writeGlbFromMeshes('Helmet', specs);
  fs.writeFileSync(outPath, raw);
  optimizeGlbFile(outPath, outPath);
  const opt = fs.readFileSync(outPath);
  const val = validateGlbBuffer(opt);
  if (!val.ok) throw new Error(`Validation failed for ${outPath}: ${val.errors.join('; ')}`);
  const tris = specs.reduce((a, s) => a + Math.floor((s.geometry.index ? s.geometry.index.count : s.geometry.attributes.position.count) / 3), 0);
  console.log(`[local-lod] wrote ${path.basename(outPath)}: ${tris} tris, ${specs.length} draws, ${(opt.length / 1024).toFixed(1)} KB`);
}

for (const stem of ['car_body', 'car_sidepods', 'car_floor']) {
  await buildBodyAutoLods(stem);
}
await buildAiHelmet();
