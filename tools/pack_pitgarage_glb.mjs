// Packs the Blender pit-garage raw GLBs (single-pass meshopt + quantize + __origTRS)
// and encodes the single shared 2048px baked PBR texture atlas to KTX2 (UASTC+Zstd19+mips) + PNG fallback.
// Runs on the GPU pod with /opt/asset-tools.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC_DIR = path.join(ROOT, 'assets-src/blender/pitgarage');
const SRC_TEX_DIR = path.join(SRC_DIR, 'textures');
const OUT_GLB_DIR = path.join(ROOT, 'assets/models/parts');
const OUT_TEX_DIR = path.join(ROOT, 'assets/textures/pitgarage');

fs.mkdirSync(OUT_GLB_DIR, { recursive: true });
fs.mkdirSync(OUT_TEX_DIR, { recursive: true });

const TOOLS_ROOT = fs.existsSync('/opt/asset-tools') ? '/opt/asset-tools' : '/root/asset-tools';
const KTX_BIN = path.join(TOOLS_ROOT, 'ktx', 'bin', 'ktx');
const req = createRequire(path.join(TOOLS_ROOT, 'package.json'));
const { NodeIO } = req('@gltf-transform/core');
const { ALL_EXTENSIONS } = req('@gltf-transform/extensions');
const { meshopt } = req('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder } = req('meshoptimizer');
const sharp = req('sharp');

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });

const MAX_BYTES = 9 * 1024 * 1024;

async function packGlb(inName, outName) {
  const inPath = path.join(SRC_DIR, inName);
  const outPath = path.join(OUT_GLB_DIR, outName);
  const rawBytes = fs.readFileSync(inPath);
  const doc = await io.readBinary(rawBytes);

  for (const node of doc.getRoot().listNodes()) {
    const extras = { ...(node.getExtras() || {}) };
    extras.__origTRS = [
      Array.from(node.getTranslation()),
      Array.from(node.getRotation()),
      Array.from(node.getScale()),
    ];
    node.setExtras(extras);
  }

  // Single-pass meshopt (exact convention matching compress_safetycar_glb.mjs & loaders.js dequantizeScene)
  await doc.transform(
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
      quantizePosition: 15,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
      quantizeColor: 8,
    }),
  );

  const outBytes = await io.writeBinary(doc);
  if (outBytes.byteLength >= MAX_BYTES) {
    throw new Error(`${outName} exceeds 9 MiB budget (${outBytes.byteLength} bytes)`);
  }
  fs.writeFileSync(outPath, outBytes);

  // Round-trip verify with MeshoptDecoder
  const verifyDoc = await io.readBinary(outBytes);
  const meshes = {};
  let totalTris = 0;
  for (const node of verifyDoc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    let tris = 0;
    const attrs = new Set();
    let colorRange = { rMax: 0, gMax: 0, bMin: 1, bMax: 0 };
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      tris += Math.floor((idx ? idx.getCount() : (pos ? pos.getCount() : 0)) / 3);
      for (const s of prim.listSemantics()) attrs.add(s);
      const col = prim.getAttribute('COLOR_0');
      if (col) {
        const tmp = [0, 0, 0, 0];
        for (let i = 0; i < col.getCount(); i++) {
          col.getElement(i, tmp);
          if (tmp[0] > colorRange.rMax) colorRange.rMax = Number(tmp[0].toFixed(3));
          if (tmp[1] > colorRange.gMax) colorRange.gMax = Number(tmp[1].toFixed(3));
          if (tmp[2] < colorRange.bMin) colorRange.bMin = Number(tmp[2].toFixed(3));
          if (tmp[2] > colorRange.bMax) colorRange.bMax = Number(tmp[2].toFixed(3));
        }
      }
    }
    if (!attrs.has('POSITION') || !attrs.has('NORMAL') || !attrs.has('TEXCOORD_0') || !attrs.has('COLOR_0')) {
      throw new Error(`${outName}/${node.getName()} missing required attribute: ${[...attrs].join(',')}`);
    }
    if (attrs.has('COLOR_1')) {
      throw new Error(`${outName}/${node.getName()} has unwanted COLOR_1 attribute!`);
    }
    totalTris += tris;
    meshes[node.getName()] = { tris, attrs: [...attrs].sort(), colorRange };
  }
  return {
    outName,
    inKiB: Number((rawBytes.byteLength / 1024).toFixed(1)),
    outKiB: Number((outBytes.byteLength / 1024).toFixed(1)),
    totalTris,
    meshes,
  };
}

const TEX_SPECS = [
  { name: 'garage_albedo',   srgb: true,  rdoLambda: 1.5 },
  { name: 'garage_normal',   srgb: false, rdoLambda: 1.0 },
  { name: 'garage_orm',      srgb: false, rdoLambda: 1.2 },
  { name: 'garage_emissive', srgb: true,  rdoLambda: 0.9 },
];

async function packTextures() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitgarage-ktx-'));
  const results = [];
  try {
    for (const spec of TEX_SPECS) {
      const srcPng = path.join(SRC_TEX_DIR, `${spec.name}.png`);
      const outPng = path.join(OUT_TEX_DIR, `${spec.name}.png`);
      const outKtx = path.join(OUT_TEX_DIR, `${spec.name}.ktx2`);
      if (!fs.existsSync(srcPng)) throw new Error(`Missing baked texture: ${srcPng}`);

      // glTF UVs use flipY = false, so do NOT vertically flip. Strip alpha -> clean 24-bit RGB.
      const tmpPng = path.join(tmpDir, `${spec.name}.png`);
      await sharp(srcPng).removeAlpha().toColorspace('srgb').png({ compressionLevel: 1 }).toFile(tmpPng);

      // Write optimized PNG fallback for ?ktx2=0 / non-WebGL2 fallback
      await sharp(srcPng)
        .removeAlpha()
        .toColorspace('srgb')
        .png({ compressionLevel: 9, palette: false, effort: 8 })
        .toFile(outPng);

      // Encode KTX2 (UASTC + Zstd 19 + mipmaps, clamp wrap for non-tiling atlas)
      const format = spec.srgb ? 'R8G8B8_SRGB' : 'R8G8B8_UNORM';
      const oetf = spec.srgb ? 'srgb' : 'linear';
      const args = [
        'create',
        '--format', format,
        '--assign-oetf', oetf,
        '--generate-mipmap',
        '--mipmap-wrap', 'clamp',
        '--threads', '4',
        '--encode', 'uastc',
        '--uastc-quality', '2',
        '--uastc-rdo',
        '--uastc-rdo-l', String(spec.rdoLambda),
        '--zstd', '19',
        tmpPng,
        outKtx,
      ];
      await execFileAsync(KTX_BIN, args, { maxBuffer: 8 * 1024 * 1024 });

      const pngBytes = fs.statSync(outPng).size;
      const ktxBytes = fs.statSync(outKtx).size;
      if (pngBytes >= MAX_BYTES || ktxBytes >= MAX_BYTES) {
        throw new Error(`${spec.name} exceeds 9 MiB budget`);
      }
      results.push({
        name: spec.name,
        pngKiB: Number((pngBytes / 1024).toFixed(1)),
        ktx2KiB: Number((ktxBytes / 1024).toFixed(1)),
        srgb: spec.srgb,
      });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return results;
}

const glbs = [];
glbs.push(await packGlb('pit_garage_bay_raw.glb', 'pit_garage_bay.glb'));
glbs.push(await packGlb('pit_garage_bay_lod1_raw.glb', 'pit_garage_bay_lod1.glb'));
glbs.push(await packGlb('pit_end_bay_raw.glb', 'pit_end_bay.glb'));
const textures = await packTextures();

console.log(JSON.stringify({ glbs, textures }, null, 2));
