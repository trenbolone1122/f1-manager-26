#!/usr/bin/env node
// Pure-Node GLB post-processor:
//   - Applies KHR_mesh_quantization to NORMAL (normalized INT16 for hero/LOD0-1, INT8 for LOD2-3)
//     and TEXCOORD_0/1 (normalized UINT16 when UVs lie in [0, 1]).
//   - Compacts 32-bit indices (UNSIGNED_INT) to 16-bit (UNSIGNED_SHORT) whenever max index <= 65535.
//   - Strips unused buffer slack and outputs a valid 4-byte-aligned GLB.
//
// Zero external dependencies and zero runtime decoder needed (Three.js r160 GLTFLoader natively
// supports KHR_mesh_quantization out of the box).
//
// Usage:
//   node assets-src/pipeline/optimize_glb.mjs <input.glb> [output.glb] [--normal-bits=16|8]
import fs from 'node:fs';
import path from 'node:path';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const COMP_BYTE = 5120;
const COMP_UBYTE = 5121;
const COMP_SHORT = 5122;
const COMP_USHORT = 5123;
const COMP_UINT = 5125;
const COMP_FLOAT = 5126;

const COMP_SIZE = {
  [COMP_BYTE]: 1,
  [COMP_UBYTE]: 1,
  [COMP_SHORT]: 2,
  [COMP_USHORT]: 2,
  [COMP_UINT]: 4,
  [COMP_FLOAT]: 4,
};

const TYPE_COMPS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

function align4(n) {
  return (n + 3) & ~3;
}

function readAccessorValues(json, bin, accIdx) {
  const acc = json.accessors[accIdx];
  const bv = json.bufferViews[acc.bufferView];
  const comps = TYPE_COMPS[acc.type];
  const compBytes = COMP_SIZE[acc.componentType];
  const stride = bv.byteStride || (comps * compBytes);
  const baseOff = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Float64Array(acc.count * comps);

  for (let i = 0; i < acc.count; i++) {
    const row = baseOff + i * stride;
    for (let c = 0; c < comps; c++) {
      const off = row + c * compBytes;
      let v = 0;
      if (acc.componentType === COMP_FLOAT) v = dv.getFloat32(off, true);
      else if (acc.componentType === COMP_UINT) v = dv.getUint32(off, true);
      else if (acc.componentType === COMP_USHORT) v = dv.getUint16(off, true);
      else if (acc.componentType === COMP_SHORT) v = dv.getInt16(off, true);
      else if (acc.componentType === COMP_UBYTE) v = dv.getUint8(off);
      else if (acc.componentType === COMP_BYTE) v = dv.getInt8(off);
      out[i * comps + c] = v;
    }
  }
  return { acc, comps, values: out };
}

export function optimizeGlbFile(inPath, outPath, { normalBits = 16 } = {}) {
  const raw = fs.readFileSync(inPath);
  if (raw.readUInt32LE(0) !== GLB_MAGIC) throw new Error('Not a GLB: ' + inPath);
  const jsonLen = raw.readUInt32LE(12);
  const json = JSON.parse(raw.subarray(20, 20 + jsonLen).toString('utf8'));
  const binHeader = 20 + jsonLen;
  const binLen = raw.readUInt32LE(binHeader);
  const bin = raw.subarray(binHeader + 8, binHeader + 8 + binLen);

  // Classify how each accessor is referenced across primitives
  const roles = new Map();
  for (const m of json.meshes || []) {
    for (const pr of m.primitives || []) {
      if (pr.indices != null) roles.set(pr.indices, 'INDEX');
      for (const [attr, idx] of Object.entries(pr.attributes || {})) {
        if (!roles.has(idx)) roles.set(idx, attr);
      }
    }
  }

  // Rebuild buffer views cleanly into a fresh packed BIN buffer
  const chunks = [];
  let byteCursor = 0;
  const appendBytes = (buf, target) => {
    const pad = align4(byteCursor) - byteCursor;
    if (pad > 0) {
      chunks.push(Buffer.alloc(pad));
      byteCursor += pad;
    }
    const byteOffset = byteCursor;
    chunks.push(buf);
    byteCursor += buf.length;
    const bv = { buffer: 0, byteOffset, byteLength: buf.length };
    if (target != null) bv.target = target;
    return bv;
  };

  const newBufferViews = [];
  const oldToNewImageBv = new Map();
  let usedQuantization = false;

  // 1. Copy image bufferViews unchanged (already WebP/PNG)
  for (const img of json.images || []) {
    if (img.bufferView == null) continue;
    if (oldToNewImageBv.has(img.bufferView)) {
      img.bufferView = oldToNewImageBv.get(img.bufferView);
      continue;
    }
    const oldBv = json.bufferViews[img.bufferView];
    const slice = bin.subarray(oldBv.byteOffset || 0, (oldBv.byteOffset || 0) + oldBv.byteLength);
    const newIdx = newBufferViews.length;
    newBufferViews.push(appendBytes(Buffer.from(slice)));
    oldToNewImageBv.set(img.bufferView, newIdx);
    img.bufferView = newIdx;
  }

  // 2. Rebuild each accessor, quantising NORMAL and TEXCOORD_* and compacting 32->16-bit indices
  for (let i = 0; i < (json.accessors || []).length; i++) {
    const acc = json.accessors[i];
    if (acc.bufferView == null) continue;
    const role = roles.get(i) || 'OTHER';
    const oldBv = json.bufferViews[acc.bufferView];
    const target = oldBv.target;

    // Compact UNSIGNED_INT indices -> UNSIGNED_SHORT if max index <= 65535
    if (role === 'INDEX' && acc.componentType === COMP_UINT) {
      const { values } = readAccessorValues(json, bin, i);
      let maxV = 0;
      for (let k = 0; k < values.length; k++) if (values[k] > maxV) maxV = values[k];
      if (maxV <= 65535) {
        const out = Buffer.alloc(acc.count * 2);
        for (let k = 0; k < acc.count; k++) out.writeUInt16LE(values[k], k * 2);
        const bvIdx = newBufferViews.length;
        newBufferViews.push(appendBytes(out, target || 34963));
        acc.bufferView = bvIdx;
        acc.byteOffset = 0;
        acc.componentType = COMP_USHORT;
        continue;
      }
    }

    // Quantise FLOAT VEC3 NORMAL -> normalized SHORT (4-byte aligned stride 8) or BYTE (stride 4)
    if (role === 'NORMAL' && acc.type === 'VEC3' && acc.componentType === COMP_FLOAT) {
      const { values } = readAccessorValues(json, bin, i);
      if (normalBits === 8) {
        const out = Buffer.alloc(acc.count * 4); // 4-byte aligned stride for WebGL2 VEC3 BYTE
        for (let k = 0; k < acc.count; k++) {
          const nx = values[k * 3], ny = values[k * 3 + 1], nz = values[k * 3 + 2];
          out.writeInt8(Math.max(-127, Math.min(127, Math.round(nx * 127))), k * 4);
          out.writeInt8(Math.max(-127, Math.min(127, Math.round(ny * 127))), k * 4 + 1);
          out.writeInt8(Math.max(-127, Math.min(127, Math.round(nz * 127))), k * 4 + 2);
        }
        const bv = appendBytes(out, target || 34962);
        bv.byteStride = 4;
        const bvIdx = newBufferViews.length;
        newBufferViews.push(bv);
        acc.bufferView = bvIdx;
        acc.byteOffset = 0;
        acc.componentType = COMP_BYTE;
        acc.normalized = true;
        delete acc.min;
        delete acc.max;
        usedQuantization = true;
        continue;
      } else {
        const out = Buffer.alloc(acc.count * 8); // 4-byte aligned stride 8 for VEC3 SHORT
        for (let k = 0; k < acc.count; k++) {
          const nx = values[k * 3], ny = values[k * 3 + 1], nz = values[k * 3 + 2];
          out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(nx * 32767))), k * 8);
          out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(ny * 32767))), k * 8 + 2);
          out.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(nz * 32767))), k * 8 + 4);
        }
        const bv = appendBytes(out, target || 34962);
        bv.byteStride = 8;
        const bvIdx = newBufferViews.length;
        newBufferViews.push(bv);
        acc.bufferView = bvIdx;
        acc.byteOffset = 0;
        acc.componentType = COMP_SHORT;
        acc.normalized = true;
        delete acc.min;
        delete acc.max;
        usedQuantization = true;
        continue;
      }
    }

    // Quantise FLOAT VEC2 TEXCOORD_* -> normalized UNSIGNED_SHORT when values fit in [0, 1]
    if (role.startsWith('TEXCOORD_') && acc.type === 'VEC2' && acc.componentType === COMP_FLOAT) {
      const { values } = readAccessorValues(json, bin, i);
      let inUnit = true;
      for (let k = 0; k < values.length; k++) {
        if (values[k] < -1e-4 || values[k] > 1.0001 || !Number.isFinite(values[k])) {
          inUnit = false;
          break;
        }
      }
      if (inUnit) {
        const out = Buffer.alloc(acc.count * 4);
        for (let k = 0; k < acc.count; k++) {
          const u = Math.max(0, Math.min(65535, Math.round(values[k * 2] * 65535)));
          const v = Math.max(0, Math.min(65535, Math.round(values[k * 2 + 1] * 65535)));
          out.writeUInt16LE(u, k * 4);
          out.writeUInt16LE(v, k * 4 + 2);
        }
        const bvIdx = newBufferViews.length;
        newBufferViews.push(appendBytes(out, target || 34962));
        acc.bufferView = bvIdx;
        acc.byteOffset = 0;
        acc.componentType = COMP_USHORT;
        acc.normalized = true;
        delete acc.min;
        delete acc.max;
        usedQuantization = true;
        continue;
      }
    }

    // Default: copy accessor tightly packed
    const comps = TYPE_COMPS[acc.type];
    const compBytes = COMP_SIZE[acc.componentType];
    const elemBytes = comps * compBytes;
    const oldStride = oldBv.byteStride || elemBytes;
    const baseOff = (oldBv.byteOffset || 0) + (acc.byteOffset || 0);
    const out = Buffer.alloc(acc.count * elemBytes);
    for (let k = 0; k < acc.count; k++) {
      bin.copy(out, k * elemBytes, baseOff + k * oldStride, baseOff + k * oldStride + elemBytes);
    }
    const bvIdx = newBufferViews.length;
    newBufferViews.push(appendBytes(out, target));
    acc.bufferView = bvIdx;
    acc.byteOffset = 0;
  }

  // Pad final BIN chunk to 4-byte boundary
  const binPad = align4(byteCursor) - byteCursor;
  if (binPad > 0) {
    chunks.push(Buffer.alloc(binPad));
    byteCursor += binPad;
  }
  const newBin = Buffer.concat(chunks);

  json.bufferViews = newBufferViews;
  json.buffers = [{ byteLength: newBin.length }];

  if (usedQuantization) {
    const used = new Set(json.extensionsUsed || []);
    const req = new Set(json.extensionsRequired || []);
    used.add('KHR_mesh_quantization');
    req.add('KHR_mesh_quantization');
    json.extensionsUsed = [...used];
    json.extensionsRequired = [...req];
  }

  // Encode JSON chunk (space-padded to 4 bytes)
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const jPad = align4(jsonBuf.length) - jsonBuf.length;
  if (jPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + newBin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jHdr = Buffer.alloc(8);
  jHdr.writeUInt32LE(jsonBuf.length, 0);
  jHdr.writeUInt32LE(CHUNK_JSON, 4);

  const bHdr = Buffer.alloc(8);
  bHdr.writeUInt32LE(newBin.length, 0);
  bHdr.writeUInt32LE(CHUNK_BIN, 4);

  const finalBuf = Buffer.concat([header, jHdr, jsonBuf, bHdr, newBin]);
  const check = validateGlbBuffer(finalBuf);
  if (!check.ok) throw new Error('GLB validation failed for ' + outPath + ': ' + check.errors.join('; '));
  fs.writeFileSync(outPath, finalBuf);

  return {
    inFile: path.basename(inPath),
    outFile: path.basename(outPath),
    inKB: Math.round((raw.length / 1024) * 10) / 10,
    outKB: Math.round((finalBuf.length / 1024) * 10) / 10,
    savedPct: Math.round((1 - finalBuf.length / raw.length) * 1000) / 10,
    quantized: usedQuantization,
    valid: check.ok,
    tris: check.tris,
    primitives: check.primitives,
  };
}

export function validateGlbBuffer(buf) {
  const errors = [];
  if (buf.length < 28) return { ok: false, errors: ['file too small'], tris: 0, primitives: 0 };
  if (buf.readUInt32LE(0) !== GLB_MAGIC) errors.push('bad GLB magic');
  if (buf.readUInt32LE(4) !== 2) errors.push('unsupported glTF version');
  if (buf.readUInt32LE(8) !== buf.length) errors.push('header length mismatch');

  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== CHUNK_JSON) errors.push('missing JSON chunk');
  if (jsonLen % 4 !== 0) errors.push('JSON chunk unaligned');

  let json;
  try {
    json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  } catch (e) {
    return { ok: false, errors: ['invalid JSON chunk: ' + e.message], tris: 0, primitives: 0 };
  }

  const binHdr = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binHdr);
  if (buf.readUInt32LE(binHdr + 4) !== CHUNK_BIN) errors.push('missing BIN chunk');
  if (binHdr + 8 + binLen !== buf.length) errors.push('BIN chunk length mismatch');

  for (let i = 0; i < (json.bufferViews || []).length; i++) {
    const bv = json.bufferViews[i];
    if ((bv.byteOffset || 0) % 4 !== 0) errors.push(`bufferView[${i}] byteOffset unaligned`);
    if ((bv.byteOffset || 0) + bv.byteLength > binLen) errors.push(`bufferView[${i}] out of BIN bounds`);
  }

  let tris = 0;
  let primitives = 0;
  for (const m of json.meshes || []) {
    for (const pr of m.primitives || []) {
      primitives++;
      const idxAcc = pr.indices != null ? json.accessors[pr.indices] : json.accessors[pr.attributes.POSITION];
      if (!idxAcc) errors.push('missing index/position accessor');
      else tris += Math.floor(idxAcc.count / 3);
    }
  }
  return { ok: errors.length === 0, errors, tris, primitives };
}

// CLI entry
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  const pos = args.filter(a => !a.startsWith('--'));
  const bitsArg = args.find(a => a.startsWith('--normal-bits='));
  const normalBits = bitsArg ? Number(bitsArg.split('=')[1]) : 16;
  if (!pos.length) {
    console.error('Usage: node assets-src/pipeline/optimize_glb.mjs <input.glb> [output.glb] [--normal-bits=16|8]');
    process.exit(1);
  }
  const inPath = pos[0];
  const outPath = pos[1] || inPath;
  const res = optimizeGlbFile(inPath, outPath, { normalBits });
  console.log('[optimize_glb]', JSON.stringify(res));
}
