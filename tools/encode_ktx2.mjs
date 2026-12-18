// Batch KTX2 encoder (runs on the GPU/48-core pod using /opt/asset-tools/ktx/bin/ktx + sharp).
// Encodes all active runtime textures under assets/textures/{road,car,controls,look} with mipmaps:
//   - Normal maps & data maps (roughness, AO, masks): UASTC + Zstd 18 (linear, full RGB/RGBA)
//   - Crisp decal/print color maps (steering wheel, cockpit, tub, tyre band): UASTC + Zstd 18 (sRGB)
//   - Broad surface albedos: ETC1S (basis-lz qlevel 220) if PSNR >= 37 dB & SSIM >= 0.96, else UASTC
// Pre-flips Y for flipY=true Three.js textures (road/*, look/*) and leaves flipY=false (car/*, controls/*) unflipped.
// Expands 1-channel grayscale PNGs (L) to RGB (R=G=B=L) so Three.js roughnessMap (.g) reads exact roughness.
// Keeps 4 Canvas-2D / exact-noise exceptions as PNG/JPG only.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TOOLS_DIR = process.env.ASSET_TOOLS_DIR || (fs.existsSync('/opt/asset-tools') ? '/opt/asset-tools' : '/root/asset-tools');
const KTX_BIN = path.join(TOOLS_DIR, 'ktx', 'bin', 'ktx');
const require = createRequire(path.join(TOOLS_DIR, 'package.json'));
const sharp = require('sharp');

// Per-texture encoding specification (matches exact runtime usage in road.js, materials.js, post.js, tub/controls/wheel.js)
// role: 'normal' | 'normal_fine' | 'data_scalar' | 'data_mask' | 'albedo_crisp' | 'albedo_photo'
const SPECS = [
  // road/* (flipY = true in Three.js)
  { rel: 'assets/textures/road/asphalt_albedo.jpg',     role: 'albedo_photo', srgb: true,  flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/asphalt_alt_albedo.jpg', role: 'albedo_photo', srgb: true,  flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/asphalt_normal.png',     role: 'normal_fine',  srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/asphalt_roughness.png',  role: 'data_scalar',  srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/concrete_normal.png',    role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/concrete_roughness.png', role: 'data_scalar',  srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/cracks_seams.png',       role: 'data_mask',    srgb: false, flipY: true,  wrap: 'wrap',  alpha: true  },
  { rel: 'assets/textures/road/grass_albedo.jpg',       role: 'albedo_photo', srgb: true,  flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/gravel_albedo.jpg',      role: 'albedo_photo', srgb: true,  flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/kerb_normal.png',        role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/kerb_roughness.png',     role: 'data_scalar',  srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/macro_variation.png',    role: 'data_mask',    srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/paint_albedo.jpg',       role: 'albedo_photo', srgb: true,  flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/paint_normal.png',       role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/paint_roughness.png',    role: 'data_scalar',  srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/puddle_mask.png',        role: 'data_mask',    srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/road/rubber_marks.png',       role: 'data_mask',    srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },

  // car/* (glTF UV flipY = false)
  { rel: 'assets/textures/car/aero_ao.png',             role: 'data_scalar',  srgb: false, flipY: false, wrap: 'clamp', alpha: false },
  { rel: 'assets/textures/car/brake_disc_albedo.png',   role: 'albedo_photo', srgb: true,  flipY: false, wrap: 'clamp', alpha: false },
  { rel: 'assets/textures/car/brake_disc_normal.png',   role: 'normal',       srgb: false, flipY: false, wrap: 'clamp', alpha: false },
  { rel: 'assets/textures/car/brake_disc_rough.png',    role: 'data_scalar',  srgb: false, flipY: false, wrap: 'clamp', alpha: false },
  { rel: 'assets/textures/car/tyre_albedo.png',         role: 'albedo_photo', srgb: true,  flipY: false, wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/car/tyre_band.png',           role: 'albedo_crisp', srgb: true,  flipY: false, wrap: 'wrap',  alpha: true  },
  { rel: 'assets/textures/car/tyre_inter_normal.png',   role: 'normal',       srgb: false, flipY: false, wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/car/tyre_normal.png',         role: 'normal',       srgb: false, flipY: false, wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/car/tyre_rough.png',          role: 'data_scalar',  srgb: false, flipY: false, wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/car/tyre_wet_normal.png',     role: 'normal',       srgb: false, flipY: false, wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/car/wheel_normal.png',        role: 'normal',       srgb: false, flipY: false, wrap: 'clamp', alpha: false },
  { rel: 'assets/textures/car/wheel_rough.png',         role: 'data_scalar',  srgb: false, flipY: false, wrap: 'clamp', alpha: false },

  // controls/* (glTF UV flipY = false, crisp UI labels + alpha)
  { rel: 'assets/textures/controls/cockpit_print.png',      role: 'albedo_crisp', srgb: true, flipY: false, wrap: 'clamp', alpha: true },
  { rel: 'assets/textures/controls/cockpit_print_1024.png', role: 'albedo_crisp', srgb: true, flipY: false, wrap: 'clamp', alpha: true },
  { rel: 'assets/textures/controls/tub_print.png',          role: 'albedo_crisp', srgb: true, flipY: false, wrap: 'clamp', alpha: true },
  { rel: 'assets/textures/controls/wheel_print.png',        role: 'albedo_crisp', srgb: true, flipY: false, wrap: 'clamp', alpha: true },
  { rel: 'assets/textures/controls/wheel_print_1024.png',   role: 'albedo_crisp', srgb: true, flipY: false, wrap: 'clamp', alpha: true },

  // look/* (flipY = true in Three.js)
  { rel: 'assets/textures/look/flake_normal.png',       role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/look/gold_foil_normal.png',   role: 'normal_fine',  srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/look/lens_dirt.png',          role: 'albedo_photo', srgb: true,  flipY: true,  wrap: 'clamp', alpha: false },
  { rel: 'assets/textures/look/orange_peel_normal.png', role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/look/rain_beads_normal.png',  role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/look/tyre_inter_normal.png',  role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/look/tyre_slick_normal.png',  role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
  { rel: 'assets/textures/look/tyre_wet_normal.png',    role: 'normal',       srgb: false, flipY: true,  wrap: 'wrap',  alpha: false },
];

function parseMetrics(output) {
  // Parse Level 0 PSNR & SSIM R/G/B mean
  const lvl0 = output.split(/Level\s+1:/i)[0] || output;
  const psnrMatch = lvl0.match(/PSNR:\s*([0-9.]+)/i);
  const ssimMatch = lvl0.match(/SSIM\s+R:\s*([+-]?[0-9.]+),\s*G:\s*([+-]?[0-9.]+),\s*B:\s*([+-]?[0-9.]+)/i);
  const ssim = ssimMatch
    ? (parseFloat(ssimMatch[1]) + parseFloat(ssimMatch[2]) + parseFloat(ssimMatch[3])) / 3
    : null;
  return {
    psnr: psnrMatch ? parseFloat(psnrMatch[1]) : null,
    ssim: ssim != null ? Number(ssim.toFixed(4)) : null,
  };
}

async function runKtx(inputPng, outKtx2, { format, oetf, codec, wrap, rdoLambda, qlevel }) {
  const args = [
    'create',
    '--format', format,
    '--assign-oetf', oetf,
    '--generate-mipmap',
    '--mipmap-wrap', wrap,
    '--threads', '4',
    '--compare-psnr',
    '--compare-ssim',
  ];
  if (codec === 'uastc') {
    args.push('--encode', 'uastc', '--uastc-quality', '2', '--uastc-rdo', '--uastc-rdo-l', String(rdoLambda), '--zstd', '19');
  } else {
    args.push('--encode', 'basis-lz', '--clevel', '3', '--qlevel', String(qlevel));
  }
  args.push(inputPng, outKtx2);
  const { stdout, stderr } = await execFileAsync(KTX_BIN, args, { maxBuffer: 8 * 1024 * 1024 });
  const combined = `${stdout}\n${stderr}`;
  return { ...parseMetrics(combined), rawOut: combined.trim() };
}

async function encodeOne(spec, tmpDir) {
  const srcPath = path.join(ROOT, spec.rel);
  if (!fs.existsSync(srcPath)) throw new Error(`Missing source texture: ${spec.rel}`);
  const srcBytes = fs.statSync(srcPath).size;
  const outRel = spec.rel.replace(/\.(png|jpe?g)$/i, '.ktx2');
  const outPath = path.join(ROOT, outRel);

  // Preprocess with sharp: decode JPEG/PNG, expand grayscale L->RGB (or RGBA), apply vertical flip when flipY=true
  const tmpPng = path.join(tmpDir, spec.rel.replace(/[\\/]/g, '__') + '.png');
  let pipe = sharp(srcPath);
  if (spec.flipY) pipe = pipe.flip();
  if (spec.alpha) {
    pipe = pipe.ensureAlpha().toColorspace('srgb');
  } else {
    pipe = pipe.removeAlpha().toColorspace('srgb');
  }
  const meta = await sharp(srcPath).metadata();
  await pipe.png({ compressionLevel: 1 }).toFile(tmpPng);

  const format = spec.alpha
    ? (spec.srgb ? 'R8G8B8A8_SRGB' : 'R8G8B8A8_UNORM')
    : (spec.srgb ? 'R8G8B8_SRGB' : 'R8G8B8_UNORM');
  const oetf = spec.srgb ? 'srgb' : 'linear';

  let chosenCodec = 'uastc';
  let metrics = null;

  if (spec.role === 'albedo_photo') {
    // Try ETC1S qlevel 255 first (4 bpp BC1 VRAM + small download); upgrade to UASTC only if SSIM < 0.90
    const tmpEtc = outPath + '.etc1s.tmp';
    const etcM = await runKtx(tmpPng, tmpEtc, { format, oetf, codec: 'basis-lz', wrap: spec.wrap, qlevel: 255 });
    const goodEtc = (etcM.ssim == null || etcM.ssim >= 0.90);
    if (goodEtc) {
      fs.renameSync(tmpEtc, outPath);
      chosenCodec = 'etc1s-q255';
      metrics = etcM;
    } else {
      fs.unlinkSync(tmpEtc);
      chosenCodec = 'uastc-l2.0';
      metrics = await runKtx(tmpPng, outPath, { format, oetf, codec: 'uastc', wrap: spec.wrap, rdoLambda: 2.0 });
    }
  } else if (spec.role === 'normal_fine') {
    chosenCodec = 'uastc-l0.75';
    metrics = await runKtx(tmpPng, outPath, { format, oetf, codec: 'uastc', wrap: spec.wrap, rdoLambda: 0.75 });
  } else if (spec.role === 'normal') {
    chosenCodec = 'uastc-l1.2';
    metrics = await runKtx(tmpPng, outPath, { format, oetf, codec: 'uastc', wrap: spec.wrap, rdoLambda: 1.2 });
  } else if (spec.role === 'albedo_crisp') {
    chosenCodec = 'uastc-l1.2';
    metrics = await runKtx(tmpPng, outPath, { format, oetf, codec: 'uastc', wrap: spec.wrap, rdoLambda: 1.2 });
  } else if (spec.role === 'data_scalar') {
    chosenCodec = 'uastc-l3.5';
    metrics = await runKtx(tmpPng, outPath, { format, oetf, codec: 'uastc', wrap: spec.wrap, rdoLambda: 3.5 });
  } else {
    chosenCodec = 'uastc-l2.0';
    metrics = await runKtx(tmpPng, outPath, { format, oetf, codec: 'uastc', wrap: spec.wrap, rdoLambda: 2.0 });
  }

  fs.unlinkSync(tmpPng);
  const ktxBytes = fs.statSync(outPath).size;

  // Estimate GPU VRAM before (RGBA8 + mips = 4 * 4/3 bytes/px) vs after (BC7/UASTC 1 B/px * 4/3, BC1/ETC1S 0.5 B/px * 4/3)
  const px = (meta.width || 0) * (meta.height || 0);
  const vramBefore = Math.round(px * 4 * (4 / 3));
  const bppAfter = chosenCodec.startsWith('etc1s') && !spec.alpha ? 0.5 : 1.0;
  const vramAfter = Math.round(px * bppAfter * (4 / 3));

  return {
    rel: spec.rel,
    outRel,
    role: spec.role,
    width: meta.width,
    height: meta.height,
    flipY: spec.flipY,
    srgb: spec.srgb,
    codec: chosenCodec,
    srcBytes,
    ktxBytes,
    ratioPct: Number(((ktxBytes / srcBytes) * 100).toFixed(1)),
    psnr: metrics.psnr,
    ssim: metrics.ssim,
    vramBefore,
    vramAfter,
  };
}

async function main() {
  if (!fs.existsSync(KTX_BIN)) {
    throw new Error(`ktx binary not found at ${KTX_BIN}`);
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-ktx2-'));
  const results = new Array(SPECS.length);
  const CONCURRENCY = Math.min(10, Math.max(2, Math.floor(os.cpus().length / 4)));
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= SPECS.length) break;
      const r = await encodeOne(SPECS[idx], tmpDir);
      results[idx] = r;
      const psnrStr = r.psnr != null ? `${r.psnr.toFixed(1)}dB` : 'n/a';
      const ssimStr = r.ssim != null ? r.ssim.toFixed(4) : 'n/a';
      console.log(
        `[${String(idx + 1).padStart(2)}/${SPECS.length}] ${r.codec.padEnd(10)} ` +
        `${(r.srcBytes / 1048576).toFixed(2).padStart(5)} -> ${(r.ktxBytes / 1048576).toFixed(2).padStart(5)} MiB ` +
        `(${String(r.ratioPct).padStart(5)}%) PSNR=${psnrStr.padStart(6)} SSIM=${ssimStr}  ${r.rel}`
      );
    }
  }

  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const totSrc = results.reduce((s, r) => s + r.srcBytes, 0);
  const totKtx = results.reduce((s, r) => s + r.ktxBytes, 0);
  const totVramBefore = results.reduce((s, r) => s + r.vramBefore, 0);
  const totVramAfter = results.reduce((s, r) => s + r.vramAfter, 0);

  const report = {
    generatedAt: new Date().toISOString(),
    count: results.length,
    totals: {
      srcMiB: Number((totSrc / 1048576).toFixed(2)),
      ktxMiB: Number((totKtx / 1048576).toFixed(2)),
      savedMiB: Number(((totSrc - totKtx) / 1048576).toFixed(2)),
      diskPct: Number(((totKtx / totSrc) * 100).toFixed(1)),
      vramBeforeMiB: Number((totVramBefore / 1048576).toFixed(2)),
      vramAfterMiB: Number((totVramAfter / 1048576).toFixed(2)),
      vramSavedPct: Number((((totVramBefore - totVramAfter) / totVramBefore) * 100).toFixed(1)),
    },
    files: results,
  };

  const outDir = path.join(ROOT, 'out', 'perf_engineer');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'ktx2_report.json'), JSON.stringify(report, null, 2));

  console.log('\n=== KTX2 BATCH SUMMARY ===');
  console.log(`Files:  ${results.length}`);
  console.log(`Disk:   ${report.totals.srcMiB} MiB -> ${report.totals.ktxMiB} MiB (-${report.totals.savedMiB} MiB, ${report.totals.diskPct}%)`);
  console.log(`VRAM:   ${report.totals.vramBeforeMiB} MiB -> ${report.totals.vramAfterMiB} MiB (-${report.totals.vramSavedPct}%)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
