#!/usr/bin/env node
// One-command car LOD + mesh quantization + texture compression pipeline.
// Never overwrites source GLBs or source PNG/JPG textures.
//
// Outputs written beside originals in assets/models/:
//   f1car_lod0_opt.glb  (lossless merged + WebP + 16-bit quantized normals/UVs)
//   f1car_lod1.glb      (40-60k tris, round 40-seg wheels, flaps + Helmet, 16-bit normals)
//   f1car_lod2.glb      (6-10k tris, round 24-seg spinning wheels, Helmet, 8-bit normals)
//   f1car_lod3.glb      (~2-3k tris, 4-5 draw calls imposter-free far 3D, 8-bit normals)
//   f1car_lods.json     (manifest with verified tri/primitive/rig/UV1/size stats)
//
// Usage:
//   node assets-src/pipeline/run_pipeline.mjs --pod [--skip-qa] [--skip-textures] [--include-driver]
//   node assets-src/pipeline/run_pipeline.mjs --local [--blender=/path/to/blender] [--skip-qa]
//   node assets-src/pipeline/run_pipeline.mjs --quantize-only
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { optimizeGlbFile } from './optimize_glb.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const MODELS = path.join(ROOT, 'assets', 'models');
const OUT_PERF = path.join(ROOT, 'out', 'perf');

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const val = (flag, fallback) => {
  const hit = args.find((a) => a.startsWith(flag + '='));
  return hit ? hit.slice(flag.length + 1) : fallback;
};

const usePod = has('--pod');
const quantizeOnly = has('--quantize-only');
const skipQa = has('--skip-qa');
const skipTextures = has('--skip-textures');
const includeDriver = has('--include-driver');
const emitHalfTex = has('--half-textures');
const worker = val('--worker', 'perf');
const blenderBin = val('--blender', 'blender');

function run(cmd, cmdArgs, opts = {}) {
  console.log('[pipeline] $', cmd, cmdArgs.join(' '));
  execFileSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', ...opts });
}

const LOD_SPECS = [
  { key: 'lod0_opt', file: 'f1car_lod0_opt.glb', normalBits: 16 },
  { key: 'lod1',     file: 'f1car_lod1.glb',     normalBits: 16 },
  { key: 'lod2',     file: 'f1car_lod2.glb',     normalBits: 8 },
  { key: 'lod3_far', file: 'f1car_lod3.glb',     normalBits: 8 },
];

// 1. Run Blender LOD generation (either on pod via queued tools/pod.sh or locally)
if (!quantizeOnly) {
  const pyArgs = [];
  if (includeDriver) pyArgs.push('--include-driver');
  if (skipQa) pyArgs.push('--skip-qa');

  if (usePod) {
    run('bash', ['tools/pod.sh', 'push', worker]);
    run('bash', ['tools/pod.sh', 'blender', worker, 'assets-src/pipeline/build_car_lods.py', ...pyArgs]);
    const pullList = [
      ...LOD_SPECS.map((s) => `assets/models/${s.file}`),
      'out/perf/car_lods_report.json',
    ];
    if (!skipQa) pullList.push('out/perf/car_lods_qa.png', 'out/perf/car_lods_side_qa.png');
    run('bash', ['tools/pod.sh', 'pull', worker, ...pullList]);
  } else {
    run(blenderBin, ['-b', '--python-exit-code', '1', '-P', 'assets-src/pipeline/build_car_lods.py', '--', ...pyArgs]);
  }
}

// 2. Quantise and validate all generated LOD GLBs in place (pure local Node, zero pod use)
const quantResults = {};
for (const spec of LOD_SPECS) {
  const fullPath = path.join(MODELS, spec.file);
  if (!fs.existsSync(fullPath)) {
    console.warn('[pipeline] Skipping missing LOD:', spec.file);
    continue;
  }
  quantResults[spec.key] = optimizeGlbFile(fullPath, fullPath, { normalBits: spec.normalBits });
  console.log('[pipeline] quantized:', JSON.stringify(quantResults[spec.key]));
}

// 3. Optional standalone texture WebP compression (never overwrites source PNG/JPG)
let textureSummary = null;
if (!skipTextures && !quantizeOnly) {
  const texArgs = ['assets-src/pipeline/compress_textures.py'];
  if (emitHalfTex) texArgs.push('--half');
  try {
    run('python3', texArgs);
    const texRep = path.join(OUT_PERF, 'textures_report.json');
    if (fs.existsSync(texRep)) {
      const full = JSON.parse(fs.readFileSync(texRep, 'utf8'));
      textureSummary = {
        count: full.count,
        totalSrcMB: full.totalSrcMB,
        totalWebpMB: full.totalWebpMB,
        savedPct: full.savedPct,
        totalHalfMB: full.totalHalfMB,
      };
    }
  } catch (e) {
    console.warn('[pipeline] Texture compression skipped (Pillow/WebP unavailable locally):', e.message);
  }
}

// 4. Emit unified manifest beside the LOD GLBs
const blenderRepPath = path.join(OUT_PERF, 'car_lods_report.json');
const blenderRep = fs.existsSync(blenderRepPath) ? JSON.parse(fs.readFileSync(blenderRepPath, 'utf8')) : {};

const manifest = {
  generatedAt: new Date().toISOString(),
  sources: blenderRep.sources || [],
  lods: {},
  textures: textureSummary,
};
for (const spec of LOD_SPECS) {
  const br = blenderRep[spec.key] || {};
  const qr = quantResults[spec.key] || {};
  const fullPath = path.join(MODELS, spec.file);
  if (!fs.existsSync(fullPath)) continue;
  manifest.lods[spec.key] = {
    file: spec.file,
    tris: qr.tris ?? br.tris ?? 0,
    primitives: qr.primitives ?? br.primitives ?? 0,
    kb: qr.outKB ?? br.kb ?? 0,
    preQuantKB: qr.inKB ?? br.kb ?? 0,
    savedPct: qr.savedPct ?? 0,
    quantized: !!qr.quantized,
    valid: qr.valid !== false,
    paint_has_uv1: !!br.paint_has_uv1,
    rig_nodes: br.rig_nodes ?? 0,
    rig_sample: br.rig_sample || [],
  };
}

const manifestPath = path.join(MODELS, 'f1car_lods.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log('[pipeline] Manifest written ->', path.relative(ROOT, manifestPath));
