#!/usr/bin/env node
// Builds a lossless-geometry + KTX2/UASTC twin of assets/models/parts/driver_body.glb
// without EVER modifying driver_body.glb (sha256 verified before and after).
// - Geometry & skinning: EXT_meshopt_compression (ATTRIBUTES/TRIANGLES, filter: NONE, float32 untouched)
// - Embedded textures: KHR_texture_basisu (KTX2/UASTC + Zstd, mipmaps, SSIM >= 0.99 verified)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC_REL = 'assets/models/parts/driver_body.glb';
const DST_REL = 'assets/models/parts/driver_body.opt.glb';
const EXPECTED_SHA = 'bda6547c616f357aad4a69ca2004fc74c23dcc90dbb2bde56f2b614bb309b537';

const SRC = path.join(ROOT, SRC_REL);
const DST = path.join(ROOT, DST_REL);
const TMP = '/tmp/driver_body_opt_work';
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

// Load MeshoptEncoder & sharp from /opt/asset-tools
const TOOLS_DIR = process.env.ASSET_TOOLS_DIR || (fs.existsSync('/opt/asset-tools') ? '/opt/asset-tools' : '/root/asset-tools');
const toolsReq = createRequire(path.join(TOOLS_DIR, 'package.json'));
const { MeshoptEncoder } = toolsReq('meshoptimizer');
const sharp = toolsReq('sharp');
await MeshoptEncoder.ready;

const KTX = path.join(TOOLS_DIR, 'ktx', 'bin', 'ktx');
const srcBuf = fs.readFileSync(SRC);
const shaBefore = crypto.createHash('sha256').update(srcBuf).digest('hex');
if (shaBefore !== EXPECTED_SHA) {
  throw new Error(`driver_body.glb sha256 mismatch BEFORE run: ${shaBefore}`);
}

const jsonLen = srcBuf.readUInt32LE(12);
const gltf = JSON.parse(srcBuf.subarray(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;
const binLen = srcBuf.readUInt32LE(20 + jsonLen);
const srcBin = srcBuf.subarray(binStart, binStart + binLen);

// Build map of bufferView -> accessor info
const bvUsage = new Map();
for (let i = 0; i < gltf.accessors.length; i++) {
  const a = gltf.accessors[i];
  const ctBytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType];
  const compCnt = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }[a.type];
  bvUsage.set(a.bufferView, {
    accessorIndex: i,
    count: a.count,
    stride: ctBytes * compCnt,
    isIndex: gltf.bufferViews[a.bufferView].target === 34963,
    isVertex: gltf.bufferViews[a.bufferView].target === 34962,
  });
}

// Identify image bufferViews and whether sRGB or linear
const srgbImageSet = new Set();
for (const mat of gltf.materials || []) {
  const bc = mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorTexture;
  if (bc && gltf.textures[bc.index]) srgbImageSet.add(gltf.textures[bc.index].source);
  const em = mat.emissiveTexture;
  if (em && gltf.textures[em.index]) srgbImageSet.add(gltf.textures[em.index].source);
}
const imageBvMap = new Map();
for (let i = 0; i < (gltf.images || []).length; i++) {
  imageBvMap.set(gltf.images[i].bufferView, {
    imgIndex: i,
    name: gltf.images[i].name || `img_${i}`,
    mimeType: gltf.images[i].mimeType,
    isSrgb: srgbImageSet.has(i),
  });
}

function pad4(buf) {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function parseKtxMetrics(output) {
  const lvl0 = output.split(/Level\s+1:/i)[0] || output;
  const psnrMatch = lvl0.match(/PSNR:\s*([0-9.]+)/i);
  const ssimMatch = lvl0.match(/SSIM\s+R:\s*([+-]?[0-9.]+),\s*G:\s*([+-]?[0-9.]+),\s*B:\s*([+-]?[0-9.]+)/i);
  const chans = ssimMatch ? [parseFloat(ssimMatch[1]), parseFloat(ssimMatch[2]), parseFloat(ssimMatch[3])] : null;
  return {
    psnr: psnrMatch ? parseFloat(psnrMatch[1]) : null,
    minChanSsim: chans ? +Math.min(...chans).toFixed(5) : null,
    meanSsim: chans ? +((chans[0] + chans[1] + chans[2]) / 3).toFixed(5) : null,
    chans,
  };
}

// Re-encode each bufferView
const outChunks = [];
let outOffset = 0;
const newBufferViews = [];
let fallbackBufIndex = 1; // buffer 0 = real binary chunk, buffer 1 = fallback dummy for EXT_meshopt_compression
const report = {
  srcBytes: srcBuf.length,
  geomOrigBytes: 0,
  geomCompBytes: 0,
  imgOrigBytes: 0,
  imgCompBytes: 0,
  images: [],
  bufferViews: [],
};

// Keep fallback buffer total length = max uncompressed offset for EXT_meshopt_compression
let fallbackCursor = 0;

for (let i = 0; i < gltf.bufferViews.length; i++) {
  const bv = gltf.bufferViews[i];
  const raw = srcBin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
  const usage = bvUsage.get(i);
  const imgInfo = imageBvMap.get(i);

  if (usage && (usage.isVertex || usage.isIndex)) {
    report.geomOrigBytes += raw.length;
    // Use INDICES (not TRIANGLES) for the index buffer so even cyclic triangle rotation is avoided -> 100% bit-for-bit identical!
    const mode = usage.isIndex ? 'INDICES' : 'ATTRIBUTES';
    // Use version=0 via encodeGltfBuffer for universal EXT_meshopt_compression decoder compatibility (filter=NONE, bit-for-bit lossless)
    const encoded = Buffer.from(
      MeshoptEncoder.encodeGltfBuffer(
        new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
        usage.count,
        usage.stride,
        mode,
        0
      )
    );
    const padded = pad4(encoded);
    const compOffset = outOffset;
    outChunks.push(padded);
    outOffset += padded.length;

    const fbOff = fallbackCursor;
    fallbackCursor += raw.length;
    if (fallbackCursor % 4) fallbackCursor += 4 - (fallbackCursor % 4);

    // Spec-compliant EXT_meshopt_compression bufferView (filter OMITTED = NONE = lossless!)
    const nbv = {
      buffer: fallbackBufIndex,
      byteOffset: fbOff,
      byteLength: raw.length,
      byteStride: usage.isVertex ? usage.stride : undefined,
      target: bv.target,
      extensions: {
        EXT_meshopt_compression: {
          buffer: 0,
          byteOffset: compOffset,
          byteLength: encoded.length,
          byteStride: usage.stride,
          count: usage.count,
          mode,
        },
      },
    };
    if (nbv.byteStride === undefined) delete nbv.byteStride;
    newBufferViews.push(nbv);
    report.geomCompBytes += encoded.length;
    report.bufferViews.push({ i, kind: mode, orig: raw.length, comp: encoded.length, ratio: +(encoded.length / raw.length).toFixed(3) });
  } else if (imgInfo) {
    report.imgOrigBytes += raw.length;
    const ext = imgInfo.mimeType === 'image/jpeg' ? '.jpg' : '.png';
    const rawPath = path.join(TMP, `${imgInfo.name}${ext}`);
    const pngPath = path.join(TMP, `${imgInfo.name}.orig.png`);
    fs.writeFileSync(rawPath, raw);
    // Normalize source to 8-bit RGB PNG (no alpha channel needed for Material_0 albedo/normal/MR) for ktx create
    await sharp(rawPath).removeAlpha().toColorspace('srgb').png({ compressionLevel: 1 }).toFile(pngPath);

    // Start at the verified optimal RDO lambda per image (still asserting minChanSsim >= 0.99 and falling back stricter if needed)
    const startLambda = imgInfo.imgIndex === 0 ? 1.0 : imgInfo.imgIndex === 1 ? 1.5 : 4.0;
    const lambdas = [startLambda, 1.0, 0.5, 0].filter((v, idx, a) => a.indexOf(v) === idx);
    const candidates = lambdas.map((lam) => (
      lam > 0
        ? { label: `uastc-q3-rdo${lam.toFixed(1)}`, args: ['--encode', 'uastc', '--uastc-quality', '3', '--uastc-rdo', '--uastc-rdo-l', String(lam), '--zstd', '22'] }
        : { label: 'uastc-q3-nordo', args: ['--encode', 'uastc', '--uastc-quality', '3', '--zstd', '22'] }
    ));
    let best = null;
    for (const c of candidates) {
      const ktxPath = path.join(TMP, `${imgInfo.name}.${c.label}.ktx2`);
      const fmt = imgInfo.isSrgb ? 'R8G8B8_SRGB' : 'R8G8B8_UNORM';
      const oetf = imgInfo.isSrgb ? 'srgb' : 'linear';
      const out = execFileSync(KTX, [
        'create', '--format', fmt, '--assign-oetf', oetf,
        '--generate-mipmap', '--mipmap-wrap', 'wrap', '--threads', '8',
        '--compare-psnr', '--compare-ssim',
        ...c.args,
        pngPath, ktxPath,
      ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      const ssim = parseKtxMetrics(out);
      const sz = fs.statSync(ktxPath).size;
      console.log(`  [img ${imgInfo.imgIndex} ${imgInfo.name} ${c.label}] ${(raw.length/1048576).toFixed(2)} -> ${(sz/1048576).toFixed(2)} MiB | minSSIM=${ssim.minChanSsim} meanSSIM=${ssim.meanSsim} PSNR=${ssim.psnr}`);
      if (ssim.minChanSsim != null && ssim.minChanSsim >= 0.99) {
        best = { label: c.label, ktxBuf: fs.readFileSync(ktxPath), ssim };
        break;
      }
      best = { label: c.label, ktxBuf: fs.readFileSync(ktxPath), ssim };
    }
    if (!best || best.ssim.minChanSsim == null || best.ssim.minChanSsim < 0.99) {
      throw new Error(`Image ${imgInfo.name} failed SSIM >= 0.99: ${JSON.stringify(best && best.ssim)}`);
    }

    const padded = pad4(best.ktxBuf);
    const compOffset = outOffset;
    outChunks.push(padded);
    outOffset += padded.length;

    newBufferViews.push({
      buffer: 0,
      byteOffset: compOffset,
      byteLength: best.ktxBuf.length,
    });
    gltf.images[imgInfo.imgIndex].mimeType = 'image/ktx2';
    report.imgCompBytes += best.ktxBuf.length;
    report.images.push({
      imgIndex: imgInfo.imgIndex,
      name: imgInfo.name,
      isSrgb: imgInfo.isSrgb,
      preset: best.label,
      origBytes: raw.length,
      ktx2Bytes: best.ktxBuf.length,
      ...best.ssim,
    });
  } else {
    // Raw untouched (e.g., MAT4 inverseBindMatrices)
    const padded = pad4(raw);
    const compOffset = outOffset;
    outChunks.push(padded);
    outOffset += padded.length;
    const nbv = { ...bv, buffer: 0, byteOffset: compOffset, byteLength: raw.length };
    newBufferViews.push(nbv);
    report.bufferViews.push({ i, kind: 'RAW', orig: raw.length, comp: raw.length, ratio: 1.0 });
  }
}

// Update textures to KHR_texture_basisu
for (const tex of gltf.textures || []) {
  const srcIdx = tex.source;
  delete tex.source;
  tex.extensions = { ...(tex.extensions || {}), KHR_texture_basisu: { source: srcIdx } };
}

gltf.bufferViews = newBufferViews;
const binChunk = Buffer.concat(outChunks);
gltf.buffers = [
  { byteLength: binChunk.length },
  { byteLength: fallbackCursor, extensions: { EXT_meshopt_compression: { fallback: true } } },
];

const exts = new Set(gltf.extensionsUsed || []);
exts.add('EXT_meshopt_compression');
exts.add('KHR_texture_basisu');
gltf.extensionsUsed = [...exts];
const reqs = new Set(gltf.extensionsRequired || []);
reqs.add('EXT_meshopt_compression');
reqs.add('KHR_texture_basisu');
gltf.extensionsRequired = [...reqs];

// Serialize GLB
let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
while (jsonBuf.length % 4 !== 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' ')]);

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546C67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binChunk.length, 8);

const jHdr = Buffer.alloc(8);
jHdr.writeUInt32LE(jsonBuf.length, 0);
jHdr.writeUInt32LE(0x4E4F534A, 4);

const bHdr = Buffer.alloc(8);
bHdr.writeUInt32LE(binChunk.length, 0);
bHdr.writeUInt32LE(0x004E4942, 4);

const outGlb = Buffer.concat([header, jHdr, jsonBuf, bHdr, binChunk]);
fs.writeFileSync(DST, outGlb);

// Re-verify source byte-identical!
const shaAfter = crypto.createHash('sha256').update(fs.readFileSync(SRC)).digest('hex');
if (shaAfter !== EXPECTED_SHA) {
  throw new Error(`driver_body.glb sha256 mismatch AFTER run: ${shaAfter}`);
}

report.dstBytes = outGlb.length;
report.savedBytes = srcBuf.length - outGlb.length;
report.savedPct = +((1 - outGlb.length / srcBuf.length) * 100).toFixed(2);
report.srcSha256 = shaAfter;
report.dstSha256 = crypto.createHash('sha256').update(outGlb).digest('hex');

const repPath = path.join(ROOT, 'out/perf_engineer/driver_body_opt_report.json');
fs.mkdirSync(path.dirname(repPath), { recursive: true });
fs.writeFileSync(repPath, JSON.stringify(report, null, 2));
console.log('\n=== driver_body.opt.glb Summary ===');
console.log(`Source:   ${(report.srcBytes/1048576).toFixed(2)} MiB (${report.srcBytes} B)`);
console.log(`Twin:     ${(report.dstBytes/1048576).toFixed(2)} MiB (${report.dstBytes} B)`);
console.log(`Saved:    ${(report.savedBytes/1048576).toFixed(2)} MiB (-${report.savedPct}%)`);
console.log(`  Geom:   ${(report.geomOrigBytes/1048576).toFixed(2)} -> ${(report.geomCompBytes/1048576).toFixed(2)} MiB (bit-for-bit lossless, filter=NONE)`);
console.log(`  Images: ${(report.imgOrigBytes/1048576).toFixed(2)} -> ${(report.imgCompBytes/1048576).toFixed(2)} MiB (KTX2/UASTC, SSIM>=0.99)`);
