// Single-pass meshopt compressor + integrity verifier for assets/models/parts/safetycar.glb.
// Runs on the GPU pod where /opt/asset-tools (or /root/asset-tools) has @gltf-transform/* + meshoptimizer.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const IN_GLB = path.resolve(process.argv[2] || path.join(ROOT, 'assets/models/parts/safetycar_raw.glb'));
const OUT_GLB = path.resolve(process.argv[3] || path.join(ROOT, 'assets/models/parts/safetycar.glb'));

const TOOLS_DIR = fs.existsSync('/opt/asset-tools/node_modules')
  ? '/opt/asset-tools/node_modules'
  : '/root/asset-tools/node_modules';
const req = createRequire(TOOLS_DIR + '/');
const { NodeIO } = req('@gltf-transform/core');
const { ALL_EXTENSIONS } = req('@gltf-transform/extensions');
const { meshopt } = req('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder } = req('meshoptimizer');

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });

const rawBytes = fs.readFileSync(IN_GLB);
const doc = await io.readBinary(rawBytes);

// Stamp original node TRS into extras.__origTRS so js/drive/perf/loaders.js dequantizeScene()
// restores exact Float32 geometry positions & pivots after meshopt quantization.
const beforeMeshes = {};
for (const node of doc.getRoot().listNodes()) {
  const extras = { ...(node.getExtras() || {}) };
  extras.__origTRS = [
    Array.from(node.getTranslation()),
    Array.from(node.getRotation()),
    Array.from(node.getScale()),
  ];
  node.setExtras(extras);
  const mesh = node.getMesh();
  if (mesh) {
    let tris = 0;
    let hasColor0 = false;
    let hasUV = false;
    let colorMin = [9, 9, 9, 9];
    let colorMax = [-9, -9, -9, -9];
    for (const prim of mesh.listPrimitives()) {
      const idx = prim.getIndices();
      const pos = prim.getAttribute('POSITION');
      tris += Math.floor((idx ? idx.getCount() : (pos ? pos.getCount() : 0)) / 3);
      if (prim.getAttribute('TEXCOORD_0')) hasUV = true;
      const col = prim.getAttribute('COLOR_0');
      if (col) {
        hasColor0 = true;
        const tmp = [0, 0, 0, 0];
        for (let i = 0; i < col.getCount(); i++) {
          col.getElement(i, tmp);
          for (let c = 0; c < 4; c++) {
            if (tmp[c] < colorMin[c]) colorMin[c] = tmp[c];
            if (tmp[c] > colorMax[c]) colorMax[c] = tmp[c];
          }
        }
      }
    }
    beforeMeshes[node.getName()] = { tris, hasColor0, hasUV, colorMin, colorMax };
  }
}

// Single-pass meshopt (no preceding quantize() call!)
await doc.transform(
  meshopt({
    encoder: MeshoptEncoder,
    level: 'medium',
    quantizePosition: 15,
    quantizeNormal: 10,
    quantizeTexcoord: 12,
    quantizeColor: 8,
  })
);

const outBytes = await io.writeBinary(doc);
fs.writeFileSync(OUT_GLB, outBytes);

// Round-trip verify through MeshoptDecoder
const verifyDoc = await io.readBinary(outBytes);
const summary = {
  inBytes: rawBytes.byteLength,
  outBytes: outBytes.byteLength,
  ratio: Number((outBytes.byteLength / rawBytes.byteLength).toFixed(3)),
  meshes: {},
};
for (const node of verifyDoc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  let tris = 0;
  let prims = 0;
  let hasColor0 = false;
  let hasUV = false;
  let colorMin = [9, 9, 9, 9];
  let colorMax = [-9, -9, -9, -9];
  let rBuckets = { z00: 0, z25: 0, z50: 0, z75: 0, z100: 0 };
  for (const prim of mesh.listPrimitives()) {
    prims++;
    const idx = prim.getIndices();
    const pos = prim.getAttribute('POSITION');
    tris += Math.floor((idx ? idx.getCount() : (pos ? pos.getCount() : 0)) / 3);
    if (prim.getAttribute('TEXCOORD_0')) hasUV = true;
    const col = prim.getAttribute('COLOR_0');
    if (col) {
      hasColor0 = true;
      const tmp = [0, 0, 0, 0];
      for (let i = 0; i < col.getCount(); i++) {
        col.getElement(i, tmp);
        for (let c = 0; c < 4; c++) {
          if (tmp[c] < colorMin[c]) colorMin[c] = Number(tmp[c].toFixed(3));
          if (tmp[c] > colorMax[c]) colorMax[c] = Number(tmp[c].toFixed(3));
        }
        const r = tmp[0];
        if (r < 0.125) rBuckets.z00++;
        else if (r < 0.375) rBuckets.z25++;
        else if (r < 0.625) rBuckets.z50++;
        else if (r < 0.875) rBuckets.z75++;
        else rBuckets.z100++;
      }
    }
  }
  if (!hasColor0) {
    throw new Error(`Missing COLOR_0 on ${node.getName()}!`);
  }
  summary.meshes[node.getName()] = {
    prims,
    tris,
    hasColor0,
    hasUV,
    colorMin,
    colorMax,
    rBuckets,
    origTRS: Boolean(node.getExtras() && node.getExtras().__origTRS),
  };
}
console.log(JSON.stringify(summary, null, 2));
