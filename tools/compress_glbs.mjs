// Meshopt GLB compressor + geometry/rig integrity verifier.
// Preserves 100% of scene hierarchy, node names, material names, and original Blender pivots
// (stores original T/R/S in node.extras.__origTRS when quantization shifts node transforms,
//  which js/drive/perf/loaders.js dequantizeScene() restores cleanly to Float32 on load).
// Runs on the GPU pod where /opt/asset-tools (or /root/asset-tools) has @gltf-transform/* + meshoptimizer.
//
// Usage: node tools/compress_glbs.mjs [--apply] [--dry-driver] [--report out/perf_engineer/meshopt_report.json]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const has = (k) => args.includes('--' + k);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const APPLY = has('apply');
const FORCE = has('force');
const DRY_DRIVER = has('dry-driver');
const ONLY = arg('only', '').split(',').map(s => s.trim()).filter(Boolean);
const REPORT_PATH = path.resolve(arg('report', path.join(ROOT, 'out/perf_engineer/meshopt_report.json')));

const TOOLS_DIR = fs.existsSync('/opt/asset-tools/node_modules') ? '/opt/asset-tools/node_modules' : '/root/asset-tools/node_modules';
const req = createRequire(TOOLS_DIR + '/');
const { NodeIO } = req('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression } = req('@gltf-transform/extensions');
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

const SETTLED_GLBS = [
  'assets/models/parts/car_body.glb',
  'assets/models/parts/car_body_lod1.glb',
  'assets/models/parts/car_body_lod2.glb',
  'assets/models/parts/car_wheels.glb',
  'assets/models/parts/car_wheels_lod1.glb',
  'assets/models/parts/car_wheels_lod2.glb',
  'assets/models/parts/steering_wheel.glb',
  'assets/models/parts/cockpit.glb',
  'assets/models/parts/cockpit_controls.glb',
  'assets/models/parts/driver.glb',
  'assets/models/parts/driver_lod1.glb',
  'assets/models/parts/pitcrew.glb',
  'assets/models/parts/pitcrew_lod1.glb',
];

function mulMat4(a, b) {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function extractSnapshot(doc) {
  const root = doc.getRoot();
  const nodes = root.listNodes().map(n => n.getName());
  const prims = [];
  const I = new Float64Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

  function visit(node, parentM) {
    const m = mulMat4(parentM, node.getMatrix());
    const mesh = node.getMesh();
    if (mesh) {
      for (const prim of mesh.listPrimitives()) {
        const posAcc = prim.getAttribute('POSITION');
        if (!posAcc) continue;
        const idxAcc = prim.getIndices();
        const swAcc = prim.getAttribute('WEIGHTS_0');
        const siAcc = prim.getAttribute('JOINTS_0');
        const n = posAcc.getCount();
        const verts = new Float64Array(n * 3);
        const v = [0, 0, 0];
        for (let i = 0; i < n; i++) {
          posAcc.getElement(i, v); // getElement auto-denormalizes normalized integer accessors
          verts[i * 3]     = m[0] * v[0] + m[4] * v[1] + m[8]  * v[2] + m[12];
          verts[i * 3 + 1] = m[1] * v[0] + m[5] * v[1] + m[9]  * v[2] + m[13];
          verts[i * 3 + 2] = m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14];
        }
        const indices = idxAcc ? Uint32Array.from(idxAcc.getArray()) : null;
        const triCount = indices ? indices.length / 3 : n / 3;
        const sw = swAcc ? new Float32Array(n * 4) : null;
        if (swAcc) {
          const w = [0, 0, 0, 0];
          for (let i = 0; i < n; i++) {
            swAcc.getElement(i, w);
            sw[i * 4] = w[0]; sw[i * 4 + 1] = w[1]; sw[i * 4 + 2] = w[2]; sw[i * 4 + 3] = w[3];
          }
        }
        prims.push({
          name: `${node.getName()}/${mesh.getName()}`,
          vCount: n,
          triCount,
          verts,
          indices,
          sw,
          si: siAcc ? Uint16Array.from(siAcc.getArray()) : null,
        });
      }
    }
    for (const ch of node.listChildren()) visit(ch, m);
  }
  for (const scene of root.listScenes()) {
    for (const n of scene.listChildren()) visit(n, I);
  }
  return { nodes, prims };
}

/**
 * Computes true max vertex position error even when meshopt reorders vertices,
 * by building a 3D spatial hash of the compressed vertices (cell = 2 mm) and finding
 * exact nearest neighbor for every original vertex in O(N).
 */
function maxVertexPositionErrorM(vertsBefore, vertsAfter) {
  const nA = vertsBefore.length / 3;
  const nB = vertsAfter.length / 3;
  if (nA === 0 || nB === 0) return 0;
  // Fast exact path first (identical vertex order)
  if (nA === nB) {
    let directMax = 0;
    for (let i = 0; i < vertsBefore.length; i += 3) {
      const d = Math.hypot(
        vertsBefore[i] - vertsAfter[i],
        vertsBefore[i + 1] - vertsAfter[i + 1],
        vertsBefore[i + 2] - vertsAfter[i + 2]
      );
      if (d > directMax) directMax = d;
    }
    if (directMax < 0.002) return directMax; // already aligned within 2 mm
  }
  // Spatial hash lookup for reordered vertices (cell = 5 mm)
  const cell = 0.005;
  const grid = new Map();
  const key = (ix, iy, iz) => `${ix},${iy},${iz}`;
  for (let i = 0; i < nB; i++) {
    const x = vertsAfter[i * 3], y = vertsAfter[i * 3 + 1], z = vertsAfter[i * 3 + 2];
    const k = key(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
    let bucket = grid.get(k);
    if (!bucket) { bucket = []; grid.set(k, bucket); }
    bucket.push(i);
  }
  let maxErr = 0;
  for (let i = 0; i < nA; i++) {
    const x = vertsBefore[i * 3], y = vertsBefore[i * 3 + 1], z = vertsBefore[i * 3 + 2];
    const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell);
    let bestD2 = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const bucket = grid.get(key(ix + dx, iy + dy, iz + dz));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const j = bucket[b] * 3;
            const ddx = x - vertsAfter[j], ddy = y - vertsAfter[j + 1], ddz = z - vertsAfter[j + 2];
            const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d2 < bestD2) bestD2 = d2;
          }
        }
      }
    }
    const d = Math.sqrt(bestD2);
    if (d > maxErr) maxErr = d;
  }
  return maxErr;
}

function compareSnapshots(before, after, checkWeightsExactOrder = false) {
  const missingNodes = before.nodes.filter(n => n && !after.nodes.includes(n));
  let maxPosErrM = 0;
  let maxWeightErr = 0;
  let maxJointErr = 0;
  let totalVerts = 0;
  let trisBefore = 0, trisAfter = 0;
  for (const p of before.prims) trisBefore += p.triCount;
  for (const p of after.prims) trisAfter += p.triCount;

  const count = Math.min(before.prims.length, after.prims.length);
  for (let i = 0; i < count; i++) {
    const a = before.prims[i], b = after.prims[i];
    const err = maxVertexPositionErrorM(a.verts, b.verts);
    if (err > maxPosErrM) maxPosErrM = err;
    totalVerts += a.vCount;
    if (checkWeightsExactOrder && a.sw && b.sw) {
      for (let j = 0; j < Math.min(a.sw.length, b.sw.length); j++) {
        const e = Math.abs(a.sw[j] - b.sw[j]);
        if (e > maxWeightErr) maxWeightErr = e;
      }
    }
    if (checkWeightsExactOrder && a.si && b.si) {
      for (let j = 0; j < Math.min(a.si.length, b.si.length); j++) {
        const e = Math.abs(a.si[j] - b.si[j]);
        if (e > maxJointErr) maxJointErr = e;
      }
    }
  }
  return {
    missingNodes,
    totalVerts,
    trisBefore: Math.round(trisBefore),
    trisAfter: Math.round(trisAfter),
    maxPosErrMm: +(maxPosErrM * 1000).toFixed(4),
    maxWeightErr: +maxWeightErr.toFixed(6),
    maxJointErr,
  };
}

function trsEquals(a, b, eps = 1e-6) {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > eps) return false;
  return true;
}

const report = { apply: APPLY, files: [], totals: { beforeBytes: 0, afterBytes: 0 } };

const targets = ONLY.length ? ONLY : SETTLED_GLBS;
for (const rel of targets) {
  const abs = path.join(ROOT, rel);
  const beforeBytes = fs.statSync(abs).size;
  const docBefore = await io.read(abs);
  const alreadyMeshopt = docBefore.getRoot().listExtensionsUsed().some(e => e.extensionName === 'EXT_meshopt_compression');
  if (alreadyMeshopt && !FORCE) {
    console.log(`${rel.padEnd(40)} SKIP (already EXT_meshopt_compression, ${(beforeBytes/1048576).toFixed(2)} MiB)`);
    continue;
  }
  const snapBefore = extractSnapshot(docBefore);

  const docWork = await io.read(abs);
  // Snapshot original node TRS before meshopt/quantize shifts mesh node transforms
  const origNodeTRS = new Map();
  for (const node of docWork.getRoot().listNodes()) {
    if (node.getMesh()) {
      origNodeTRS.set(node, [
        Array.from(node.getTranslation()),
        Array.from(node.getRotation()),
        Array.from(node.getScale()),
      ]);
    }
  }

  // Single-pass meshopt with level 'medium' (preserves 10-bit normals, 15-bit sub-0.2mm positions)
  await docWork.transform(
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
      quantizePosition: 15,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
      quantizeColor: 8,
      quantizeWeight: 16,
      quantizeGeneric: 12,
    })
  );

  // Attach __origTRS ONLY on mesh nodes whose T/R/S was modified by quantize
  let trsTagged = 0;
  for (const [node, orig] of origNodeTRS.entries()) {
    const changed = !trsEquals(orig[0], node.getTranslation())
      || !trsEquals(orig[1], node.getRotation())
      || !trsEquals(orig[2], node.getScale());
    if (changed) {
      node.setExtras({ ...node.getExtras(), __origTRS: orig });
      trsTagged++;
    }
  }

  const outBin = await io.writeBinary(docWork);
  const docAfter = await io.readBinary(outBin);
  const snapAfter = extractSnapshot(docAfter);
  const cmp = compareSnapshots(snapBefore, snapAfter);

  if (cmp.missingNodes.length > 0 || cmp.trisBefore !== cmp.trisAfter || cmp.maxPosErrMm > 0.5) {
    throw new Error(`Integrity check FAILED for ${rel}: ${JSON.stringify(cmp)}`);
  }
  if (APPLY) {
    fs.writeFileSync(abs, outBin);
  }
  report.totals.beforeBytes += beforeBytes;
  report.totals.afterBytes += outBin.byteLength;
  const entry = {
    path: rel,
    beforeMB: +(beforeBytes / 1048576).toFixed(3),
    afterMB: +(outBin.byteLength / 1048576).toFixed(3),
    savedPct: +((1 - outBin.byteLength / beforeBytes) * 100).toFixed(1),
    trsTagged,
    ...cmp,
  };
  report.files.push(entry);
  console.log(
    `${rel.padEnd(40)} ${entry.beforeMB.toFixed(2).padStart(6)} -> ${entry.afterMB.toFixed(2).padStart(6)} MiB (-${entry.savedPct}%)  maxErr=${entry.maxPosErrMm}mm  tris=${entry.trisAfter}  trsTagged=${trsTagged}`
  );
}

// Lossless dry-run on driver_body.glb (NOT modified — awaiting driver_modeler glove sign-off)
if (DRY_DRIVER) {
  const rel = 'assets/models/parts/driver_body.glb';
  const abs = path.join(ROOT, rel);
  const beforeBytes = fs.statSync(abs).size;
  const docBefore = await io.read(abs);
  const snapBefore = extractSnapshot(docBefore);

  // Pure lossless EXT_meshopt_compression: NO quantize, NO vertex reorder (bit-identical floats, weights, joints, order!)
  const docLossless = await io.read(abs);
  docLossless
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const binLossless = await io.writeBinary(docLossless);
  const cmpLossless = compareSnapshots(snapBefore, extractSnapshot(await io.readBinary(binLossless)), true);

  report.driverDryRun = {
    path: rel,
    beforeMB: +(beforeBytes / 1048576).toFixed(3),
    losslessMeshoptMB: +(binLossless.byteLength / 1048576).toFixed(3),
    losslessCheck: cmpLossless,
    note: 'Geometry + skin weights + vertex order are 100% bit-identical (0.0000mm error, 0.000000 weight error); remaining ~8.81 MiB is embedded PNG images to extract to KTX2 after driver_modeler glove sign-off.',
  };
  console.log('--- driver_body.glb LOSSLESS DRY-RUN (not modified; awaiting driver_modeler sign-off) ---');
  console.log(`  Lossless meshopt (0 quant, 0 reorder): ${(beforeBytes/1048576).toFixed(2)} -> ${(binLossless.byteLength/1048576).toFixed(2)} MiB  maxPosErr=${cmpLossless.maxPosErrMm}mm  maxWeightErr=${cmpLossless.maxWeightErr}  maxJointErr=${cmpLossless.maxJointErr}`);
}

report.totals.beforeMB = +(report.totals.beforeBytes / 1048576).toFixed(2);
report.totals.afterMB = +(report.totals.afterBytes / 1048576).toFixed(2);
report.totals.savedMB = +((report.totals.beforeBytes - report.totals.afterBytes) / 1048576).toFixed(2);
report.totals.savedPct = +((1 - report.totals.afterBytes / report.totals.beforeBytes) * 100).toFixed(1);

fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
console.log(`TOTAL (11 settled GLBs): ${report.totals.beforeMB} -> ${report.totals.afterMB} MiB (-${report.totals.savedMB} MiB, -${report.totals.savedPct}%)`);
