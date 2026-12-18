// Runtime asset load tracer & baseline metrics collector for F1 Manager 26 + Drive mode.
// Runs real Chromium GPU sessions (manager career flow + drive page across every quality tier)
// and compares every file on disk under assets/ against real HTTP requests + lazy career catalogs.
//
// Usage: node tools/trace_loads.mjs [--out out/perf_engineer/baseline_trace.json]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_FILE = path.resolve(arg('out', path.join(ROOT, 'out/perf_engineer/baseline_trace.json')));
fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

// Track all HTTP requests per active phase label.
let currentPhase = 'idle';
const phaseLogs = new Map();
const allRequested = new Map(); // relPath -> { bytes, count, phases: Set }

function recordReq(relPath, bytes, status) {
  if (!phaseLogs.has(currentPhase)) phaseLogs.set(currentPhase, { files: new Map(), bytes: 0, requests: 0, errors: [] });
  const pl = phaseLogs.get(currentPhase);
  pl.requests++;
  if (status === 200) {
    pl.bytes += bytes;
    const prev = pl.files.get(relPath);
    if (prev) { prev.count++; prev.bytes += bytes; }
    else pl.files.set(relPath, { bytes, count: 1, size: bytes });
    const g = allRequested.get(relPath);
    if (g) { g.count++; g.phases.add(currentPhase); }
    else allRequested.set(relPath, { size: bytes, count: 1, phases: new Set([currentPhase]) });
  } else {
    pl.errors.push({ relPath, status });
  }
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(req.url.split('?')[0]);
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const full = path.join(ROOT, rel);
  if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) {
      recordReq(rel, 0, 404);
      res.writeHead(404);
      return res.end('not found');
    }
    recordReq(rel, data.length, 200);
    res.writeHead(200, {
      'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

// Init script: exact WebGL2 GPU texture byte accounting (tracks live allocated textures, mipmaps, compressed formats).
const VRAM_INIT_SCRIPT = () => {
  const state = {
    textures: new Map(), // WebGLTexture -> { bytes, w, h, levels, compressed, internalFormat }
    peakBytes: 0,
    liveBytes: 0,
    totalUploads: 0,
    compressedUploads: 0,
  };
  window.__vramTrack = state;

  function compressedBppForFormat(fmt) {
    // WebGL compressed texture internalFormat enums (BC1/DXT1, BC3/DXT5, BPTC/BC7, ETC2, ASTC 4x4, PVRTC)
    switch (fmt) {
      case 0x83F0: case 0x83F1: case 0x8C4C: case 0x8C4D: // S3TC DXT1 / SRGB_DXT1 (4 bpp)
      case 0x9274: case 0x9275: case 0x8D64: // ETC2 RGB8 / SRGB8 / ETC1 (4 bpp)
      case 0x8C00: case 0x8C02: // PVRTC 4bpp
        return 0.5;
      case 0x83F2: case 0x83F3: case 0x8C4E: case 0x8C4F: // S3TC DXT3/DXT5 / SRGB (8 bpp)
      case 0x8E8C: case 0x8E8D: case 0x8E8E: case 0x8E8F: // BPTC BC7 / BC6H (8 bpp)
      case 0x9278: case 0x9279: // ETC2 RGBA8 / SRGB8_ALPHA8 (8 bpp)
      case 0x93B0: case 0x93D0: // ASTC 4x4 RGBA / SRGB8_ALPHA8 (8 bpp)
        return 1.0;
      default:
        return 0;
    }
  }

  function bppForInternalFormat(gl, fmt) {
    const comp = compressedBppForFormat(fmt);
    if (comp > 0) return comp;
    // Uncompressed bytes-per-pixel estimates for WebGL2 internal formats
    switch (fmt) {
      case gl.RGBA32F: return 16;
      case gl.RGB32F: return 12;
      case gl.RGBA16F: case gl.RG32F: return 8;
      case gl.RGB16F: return 6;
      case gl.RGBA: case gl.RGBA8: case gl.SRGB8_ALPHA8: case gl.RGB10_A2: case gl.R11F_G11F_B10F:
      case gl.RG16F: case gl.R32F: case gl.DEPTH24_STENCIL8: case gl.DEPTH_COMPONENT32F: return 4;
      case gl.RGB: case gl.RGB8: case gl.SRGB8: return 4; // GPUs pad RGB8 to RGBA8
      case gl.RG8: case gl.R16F: case gl.DEPTH_COMPONENT16: case gl.RGBA4: case gl.RGB5_A1: case gl.RGB565: return 2;
      case gl.R8: case gl.LUMINANCE: case gl.ALPHA: return 1;
      case gl.LUMINANCE_ALPHA: return 2;
      default: return 4;
    }
  }

  function recompute(texObj, rec) {
    let bytes = 0;
    for (const sz of rec.levels.values()) bytes += sz;
    if (rec.hasMipmap && rec.levels.size === 1 && rec.levels.has(0)) {
      bytes = Math.round(bytes * 1.3333333);
    }
    const delta = bytes - rec.bytes;
    rec.bytes = bytes;
    state.liveBytes += delta;
    if (state.liveBytes > state.peakBytes) state.peakBytes = state.liveBytes;
  }

  const hookProto = (proto) => {
    if (!proto || proto.__vramHooked) return;
    proto.__vramHooked = true;
    const bound = new WeakMap(); // gl -> Map(target -> tex)
    const getBound = (gl, target) => {
      const m = bound.get(gl);
      return m ? m.get(target) : null;
    };
    const oBind = proto.bindTexture;
    proto.bindTexture = function (target, tex) {
      let m = bound.get(this);
      if (!m) { m = new Map(); bound.set(this, m); }
      m.set(target, tex);
      return oBind.apply(this, arguments);
    };
    const oDel = proto.deleteTexture;
    proto.deleteTexture = function (tex) {
      const rec = state.textures.get(tex);
      if (rec) {
        state.liveBytes -= rec.bytes;
        state.textures.delete(tex);
      }
      return oDel.apply(this, arguments);
    };
    const ensureRec = (tex) => {
      let rec = state.textures.get(tex);
      if (!rec) {
        rec = { bytes: 0, w: 0, h: 0, levels: new Map(), hasMipmap: false, compressed: false, internalFormat: 0 };
        state.textures.set(tex, rec);
      }
      return rec;
    };
    const normTarget = (gl, target) => {
      if (target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X && target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z) return gl.TEXTURE_CUBE_MAP;
      return target;
    };
    const oTex2 = proto.texImage2D;
    proto.texImage2D = function () {
      const target = arguments[0];
      const level = arguments[1];
      const internalFormat = arguments[2];
      const tex = getBound(this, normTarget(this, target));
      if (tex) {
        let w = 0, h = 0;
        if (arguments.length >= 9) { w = arguments[3]; h = arguments[4]; }
        else if (arguments[5]) {
          const src = arguments[5];
          w = src.naturalWidth || src.videoWidth || src.width || 0;
          h = src.naturalHeight || src.videoHeight || src.height || 0;
        }
        const rec = ensureRec(tex);
        const key = `${target}:${level}`;
        const bpp = bppForInternalFormat(this, internalFormat);
        rec.levels.set(key, w * h * bpp);
        if (level === 0) { rec.w = w; rec.h = h; rec.internalFormat = internalFormat; }
        recompute(tex, rec);
        state.totalUploads++;
      }
      return oTex2.apply(this, arguments);
    };
    if (proto.texStorage2D) {
      const oStor2 = proto.texStorage2D;
      proto.texStorage2D = function (target, levels, internalFormat, w, h) {
        const tex = getBound(this, normTarget(this, target));
        if (tex) {
          const rec = ensureRec(tex);
          const compBpp = compressedBppForFormat(internalFormat);
          const bpp = compBpp > 0 ? compBpp : bppForInternalFormat(this, internalFormat);
          if (compBpp > 0) rec.compressed = true;
          const faces = target === this.TEXTURE_CUBE_MAP ? 6 : 1;
          let cw = w, ch = h;
          for (let l = 0; l < levels; l++) {
            const sz = compBpp > 0
              ? Math.max(compBpp === 0.5 ? 8 : 16, Math.ceil(cw / 4) * Math.ceil(ch / 4) * (compBpp === 0.5 ? 8 : 16)) * faces
              : cw * ch * bpp * faces;
            rec.levels.set(`${target}:${l}`, sz);
            cw = Math.max(1, cw >> 1);
            ch = Math.max(1, ch >> 1);
          }
          rec.w = w; rec.h = h; rec.internalFormat = internalFormat;
          recompute(tex, rec);
        }
        return oStor2.apply(this, arguments);
      };
    }
    const oComp2 = proto.compressedTexImage2D;
    proto.compressedTexImage2D = function (target, level, internalFormat, w, h, border, data) {
      const tex = getBound(this, normTarget(this, target));
      if (tex) {
        const rec = ensureRec(tex);
        const sz = data && data.byteLength ? data.byteLength : Math.ceil(w * h);
        rec.levels.set(`${target}:${level}`, sz);
        rec.compressed = true;
        if (level === 0) { rec.w = w; rec.h = h; rec.internalFormat = internalFormat; }
        recompute(tex, rec);
        state.totalUploads++;
        state.compressedUploads++;
      }
      return oComp2.apply(this, arguments);
    };
    if (proto.compressedTexSubImage2D) {
      const oCompSub2 = proto.compressedTexSubImage2D;
      proto.compressedTexSubImage2D = function (target, level, xoff, yoff, w, h, format, data) {
        const tex = getBound(this, normTarget(this, target));
        if (tex) {
          const rec = ensureRec(tex);
          const sz = data && data.byteLength ? data.byteLength : Math.ceil(w * h);
          rec.levels.set(`${target}:${level}`, sz);
          rec.compressed = true;
          if (level === 0) { rec.w = w; rec.h = h; rec.internalFormat = format; }
          recompute(tex, rec);
          state.totalUploads++;
          state.compressedUploads++;
        }
        return oCompSub2.apply(this, arguments);
      };
    }
    const oMip = proto.generateMipmap;
    proto.generateMipmap = function (target) {
      const tex = getBound(this, target);
      if (tex) {
        const rec = ensureRec(tex);
        rec.hasMipmap = true;
        recompute(tex, rec);
      }
      return oMip.apply(this, arguments);
    };
  };
  if (typeof WebGL2RenderingContext !== 'undefined') hookProto(WebGL2RenderingContext.prototype);
  if (typeof WebGLRenderingContext !== 'undefined') hookProto(WebGLRenderingContext.prototype);
};

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (e) { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = [
  '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
  '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars',
];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

const metrics = {
  manager: {},
  drive: {},
  consoleErrors: {},
};

async function readVram(page) {
  return page.evaluate(() => {
    const v = window.__vramTrack;
    if (!v) return null;
    let compressedBytes = 0, uncompressedBytes = 0, compressedCount = 0, uncompressedCount = 0;
    const top = [];
    for (const rec of v.textures.values()) {
      if (rec.compressed) { compressedBytes += rec.bytes; compressedCount++; }
      else { uncompressedBytes += rec.bytes; uncompressedCount++; }
      top.push({ w: rec.w, h: rec.h, mb: +(rec.bytes / 1048576).toFixed(2), compressed: rec.compressed });
    }
    top.sort((a, b) => b.mb - a.mb);
    return {
      liveMB: +(v.liveBytes / 1048576).toFixed(2),
      peakMB: +(v.peakBytes / 1048576).toFixed(2),
      textures: v.textures.size,
      compressedCount,
      compressedMB: +(compressedBytes / 1048576).toFixed(2),
      uncompressedCount,
      uncompressedMB: +(uncompressedBytes / 1048576).toFixed(2),
      top10: top.slice(0, 10),
    };
  });
}

function summarizePhase(name) {
  const pl = phaseLogs.get(name);
  if (!pl) return { bytes: 0, MB: 0, requests: 0, uniqueFiles: 0, errors: [] };
  const byCat = {};
  for (const [f, info] of pl.files) {
    const cat = f.startsWith('assets/') ? f.split('/').slice(0, 3).join('/') : f.split('/')[0];
    byCat[cat] = (byCat[cat] || 0) + info.bytes;
  }
  const byCatMB = {};
  for (const [k, v] of Object.entries(byCat).sort((a, b) => b[1] - a[1])) {
    byCatMB[k] = +(v / 1048576).toFixed(3);
  }
  return {
    bytes: pl.bytes,
    MB: +(pl.bytes / 1048576).toFixed(3),
    requests: pl.requests,
    uniqueFiles: pl.files.size,
    byCatMB,
    errors: pl.errors,
  };
}

// =========================================================================
// 1. MANAGER CAREER FLOW (index.html)
// =========================================================================
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 400)); });
  page.on('pageerror', e => errs.push(String(e).slice(0, 400)));
  await page.addInitScript(VRAM_INIT_SCRIPT);

  // Phase 1: First screen (title)
  currentPhase = 'manager:first_screen';
  const t0 = Date.now();
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !!window.__ready, null, { timeout: 20000 });
  await page.waitForTimeout(1500); // allow showroom canvas to render
  const firstScreenMs = Date.now() - t0;
  metrics.manager.firstScreen = {
    ms: firstScreenMs,
    ...summarizePhase('manager:first_screen'),
    vram: await readVram(page),
  };

  // Phase 2: Career menus (create career, visit all screens)
  currentPhase = 'manager:menus';
  await page.evaluate(() => {
    window.__game.career.create({ teamId: 'ferrari', manager: 'Perf Trace' });
  });
  await page.waitForTimeout(800);
  const screens = ['hub', 'inbox', 'car', 'development', 'facilities', 'drivers', 'staff', 'sponsors', 'finance', 'board', 'calendar', 'standings', 'livery', 'settings', 'about'];
  for (const sc of screens) {
    await page.evaluate((id) => {
      try { window.__shell.nav(id); } catch (e) {}
    }, sc);
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(800);
  metrics.manager.menus = {
    ...summarizePhase('manager:menus'),
    vram: await readVram(page),
  };

  // Phase 3: Advance to first race weekend & open watch session (high, then med, then low)
  const watchTiers = ['high', 'med', 'low'];
  metrics.manager.sessions = {};
  for (let i = 0; i < watchTiers.length; i++) {
    const q = watchTiers[i];
    currentPhase = `manager:session_${i + 1}_${q}`;
    const res = await page.evaluate(async (quality) => {
      const st = window.__shell.state;
      if (st && st.settings) st.settings.quality = quality;
      const g = window.__game.game;
      if (!st.weekend && g.advance) {
        let guard = 0;
        while (!st.weekend && guard++ < 80) {
          try { g.advance(st); } catch (e) { break; }
        }
      }
      if (!st.weekend) return { loaded: false, ttffMs: null, hasWeekend: false, err: 'no weekend reached' };
      const sessId = (st.weekend.sessions && st.weekend.sessions[0] && st.weekend.sessions[0].id) || 'fp1';
      const config = g.sessionConfig(st, sessId);
      config.settings = { ...(config.settings || {}), quality, sound: false };
      const mod = await import('./js/race/session.js');
      const tStart = performance.now();
      let ttffMs = null;
      // Fire via real shell.withSession path (unawaited so we can inspect live session then quit cleanly)
      window.__shell.withSession((container) => mod.runSession({ ...config, container, autoStart: true })).catch(() => {});
      const deadline = performance.now() + 30000;
      let loaded = false;
      let viewType = null;
      while (performance.now() < deadline) {
        if (window.__fm && window.__fm.ready) {
          ttffMs = Math.round(performance.now() - tStart);
          viewType = window.__fm.view ? (window.__fm.view.flat ? 'flat' : '3d') : 'none';
          loaded = true;
          break;
        }
        await new Promise(r => setTimeout(r, 50));
      }
      await new Promise(r => setTimeout(r, 1200)); // render frames
      return { loaded, ttffMs, viewType, hasWeekend: true, circuitId: config.circuitId, err: null };
    }, q).catch(e => ({ loaded: false, ttffMs: null, err: String(e) }));

    // Read VRAM while 3D race view is live!
    const vram = await readVram(page);
    metrics.manager.sessions[`session_${i + 1}_${q}`] = {
      ...res,
      ...summarizePhase(currentPhase),
      vram,
    };
    // Quit cleanly via window.__fm.api.quit() so next session runs on same page (testing cache reuse!)
    await page.evaluate(async () => {
      if (window.__fm && window.__fm.api && window.__fm.api.quit) {
        window.__fm.api.quit();
      }
      await new Promise(r => setTimeout(r, 400));
    });
  }
  metrics.consoleErrors.manager = errs;
  await page.close();
}

// =========================================================================
// 2. DRIVE PAGE ACROSS EVERY QUALITY TIER (drive.html)
// =========================================================================
const driveCases = [
  { id: 'drive_low_spa_dry',     url: '/drive.html?go=1&mute=1&hud=0&auto=1&circuit=spa&mode=race&quality=low&rain=0&cam=chase' },
  { id: 'drive_med_spa_dry',     url: '/drive.html?go=1&mute=1&hud=0&auto=1&circuit=spa&mode=race&quality=med&rain=0&cam=chase' },
  { id: 'drive_high_spa_rain',   url: '/drive.html?go=1&mute=1&hud=0&auto=1&circuit=spa&mode=race&quality=high&rain=0.85&cam=chase' },
  { id: 'drive_ultra_singapore', url: '/drive.html?go=1&mute=1&hud=0&auto=1&circuit=marina-bay&mode=race&quality=ultra&rain=0&cam=cockpit' },
];

for (const dc of driveCases) {
  currentPhase = dc.id;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 400)); });
  page.on('pageerror', e => errs.push(String(e).slice(0, 400)));
  await page.addInitScript(VRAM_INIT_SCRIPT);

  const t0 = Date.now();
  await page.goto(`${baseUrl}${dc.url}`, { waitUntil: 'domcontentloaded' });
  let started = false;
  for (let k = 0; k < 240; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      error: window.__drive && window.__drive.error,
    })).catch(() => ({ running: false, error: null }));
    if (st.running) { started = true; break; }
    if (st.error) { errs.push('[drive error] ' + st.error); break; }
    await page.waitForTimeout(250);
  }
  const ttffMs = Date.now() - t0;
  if (!started) console.error(`[trace] ${dc.id} did not start in ${ttffMs}ms; errs=`, errs.slice(0, 5));

  // Cycle cockpit, tcam, chase and trigger wet/inter tyre textures on high rain case
  await page.waitForTimeout(1000);
  await page.evaluate(async (id) => {
    const d = window.__drive;
    const v = d && d.view;
    if (v && v.setCamera) {
      v.setCamera('cockpit');
      await new Promise(r => setTimeout(r, 700));
      v.setCamera('tcam');
      await new Promise(r => setTimeout(r, 500));
      v.setCamera('chase');
      await new Promise(r => setTimeout(r, 500));
    }
    if (id.includes('rain') && v && v.materials && v.materials.preloadTyreMaps) {
      try { await v.materials.preloadTyreMaps(['S', 'I', 'W']); } catch {}
    }
    if (id.includes('rain') && d && d.world && d.world.player && d.world.player.setCompound) {
      try { d.world.player.setCompound('I'); await new Promise(r => setTimeout(r, 400)); } catch {}
      try { d.world.player.setCompound('W'); await new Promise(r => setTimeout(r, 400)); } catch {}
    }
  }, dc.id);
  await page.waitForTimeout(600);

  const sceneAudit = await page.evaluate(() => {
    try { return window.__drive && window.__drive.view && window.__drive.view.sceneAudit ? window.__drive.view.sceneAudit() : null; } catch { return null; }
  });

  metrics.drive[dc.id] = {
    ttffMs,
    ...summarizePhase(dc.id),
    vram: await readVram(page),
    auditTexMB: sceneAudit && sceneAudit.textures ? sceneAudit.textures.totalMB : null,
  };
  metrics.consoleErrors[dc.id] = errs;
  await page.close();
}

await browser.close();
server.close();

// =========================================================================
// 3. DISK VS RUNTIME DIFF (separate dead weight vs lazy career catalogs)
// =========================================================================
function walkFiles(dir) {
  let out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walkFiles(p));
    else out.push(p);
  }
  return out;
}

// Build lazy career catalog set from actual exported maps in js/data/assets.js, brand-assets.js, facilities.js
const assetsMod = await import(path.join(ROOT, 'js/data/assets.js'));
const catalogSet = new Set();
const addCatalogVal = (v) => {
  if (typeof v === 'string' && v.includes('assets/')) {
    catalogSet.add(v.replace(/^\.\//, ''));
  } else if (v && typeof v === 'object') {
    for (const sub of Object.values(v)) addCatalogVal(sub);
  }
};
for (const [k, v] of Object.entries(assetsMod)) {
  if (typeof v !== 'function') addCatalogVal(v);
}
// brand-assets.js
const brandSrc = fs.readFileSync(path.join(ROOT, 'js/data/brand-assets.js'), 'utf8');
for (const m of brandSrc.matchAll(/assets\/[A-Za-z0-9_./-]+/g)) catalogSet.add(m[0]);
// facilities.js dynamic image paths
const facMod = await import(path.join(ROOT, 'js/mgr/car/facilities.js'));
if (facMod.FACILITIES) {
  for (const f of Object.values(facMod.FACILITIES)) {
    if (f && f.id) catalogSet.add(`assets/img/facilities/${f.id}.jpg`);
  }
}
// audio packs & brand icons
for (const f of walkFiles(path.join(ROOT, 'assets/audio'))) catalogSet.add(path.relative(ROOT, f));
for (const f of walkFiles(path.join(ROOT, 'assets/brand'))) catalogSet.add(path.relative(ROOT, f));

// Scan all files under assets/
const allAssetFiles = walkFiles(path.join(ROOT, 'assets')).filter(f => !f.endsWith('.md'));
const requestedAssets = [];
const lazyCareerAssets = [];
const deadWeightAssets = [];
const orphanLogoOrFlagAssets = [];

for (const abs of allAssetFiles) {
  const rel = path.relative(ROOT, abs);
  const bytes = fs.statSync(abs).size;
  if (allRequested.has(rel)) {
    requestedAssets.push({ path: rel, bytes, phases: [...allRequested.get(rel).phases] });
  } else if (catalogSet.has(rel)) {
    lazyCareerAssets.push({ path: rel, bytes });
  } else if (rel.startsWith('assets/logos/') || rel.startsWith('assets/flags/') || rel.startsWith('assets/drivers/')) {
    orphanLogoOrFlagAssets.push({ path: rel, bytes });
  } else {
    deadWeightAssets.push({ path: rel, bytes });
  }
}

deadWeightAssets.sort((a, b) => b.bytes - a.bytes);
orphanLogoOrFlagAssets.sort((a, b) => b.bytes - a.bytes);

// Compute current runtime deploy size (index.html, drive.html, css/, js/, assets/ excluding *.md)
let deployBytes = fs.statSync(path.join(ROOT, 'index.html')).size + fs.statSync(path.join(ROOT, 'drive.html')).size;
for (const dir of ['css', 'js', 'assets']) {
  for (const f of walkFiles(path.join(ROOT, dir))) {
    if (!f.endsWith('.md')) deployBytes += fs.statSync(f).size;
  }
}

const sumBytes = arr => arr.reduce((s, x) => s + x.bytes, 0);
const result = {
  timestamp: new Date().toISOString(),
  deployTotalMB: +(deployBytes / 1048576).toFixed(2),
  deployTotalBytes: deployBytes,
  summary: {
    totalAssetFiles: allAssetFiles.length,
    requestedCount: requestedAssets.length,
    requestedMB: +(sumBytes(requestedAssets) / 1048576).toFixed(2),
    lazyCareerCount: lazyCareerAssets.length,
    lazyCareerMB: +(sumBytes(lazyCareerAssets) / 1048576).toFixed(2),
    deadWeightCount: deadWeightAssets.length,
    deadWeightMB: +(sumBytes(deadWeightAssets) / 1048576).toFixed(2),
    orphanLogoFlagDriverCount: orphanLogoOrFlagAssets.length,
    orphanLogoFlagDriverMB: +(sumBytes(orphanLogoOrFlagAssets) / 1048576).toFixed(2),
  },
  deadWeightAssets,
  orphanSummaryByDir: (() => {
    const m = {};
    for (const x of orphanLogoOrFlagAssets) {
      const d = x.path.split('/').slice(0, 3).join('/');
      if (!m[d]) m[d] = { count: 0, bytes: 0, sample: [] };
      m[d].count++; m[d].bytes += x.bytes;
      if (m[d].sample.length < 5) m[d].sample.push(x.path);
    }
    for (const v of Object.values(m)) v.MB = +(v.bytes / 1048576).toFixed(2);
    return m;
  })(),
  requestedAssets: requestedAssets.sort((a, b) => b.bytes - a.bytes),
  metrics,
};

fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2));

console.log('=== BASELINE RUNTIME LOAD TRACE ===');
console.log(`Deploy total (runtime files): ${result.deployTotalMB} MB`);
console.log(`Manager first screen: ${metrics.manager.firstScreen.MB} MB (${metrics.manager.firstScreen.ms} ms, VRAM ${metrics.manager.firstScreen.vram?.liveMB} MB)`);
console.log(`Manager menus delta:  ${metrics.manager.menus.MB} MB`);
for (const [k, v] of Object.entries(metrics.manager.sessions)) {
  console.log(`Manager ${k}: ${v.MB} MB, TTFF=${v.ttffMs} ms, loaded=${v.loaded}, VRAM=${v.vram?.liveMB} MB`);
}
for (const [k, v] of Object.entries(metrics.drive)) {
  console.log(`Drive ${k}: ${v.MB} MB, TTFF=${v.ttffMs} ms, VRAM=${v.vram?.liveMB} MB (audit=${v.auditTexMB} MB)`);
}
console.log(`Dead weight (non-logo/flag/driver): ${result.summary.deadWeightCount} files, ${result.summary.deadWeightMB} MB`);
for (const x of deadWeightAssets) console.log(`  DEAD  ${(x.bytes / 1048576).toFixed(2).padStart(6)} MB  ${x.path}`);
console.log(`Orphan logos/flags/drivers (not requested, not in catalog): ${result.summary.orphanLogoFlagDriverCount} files, ${result.summary.orphanLogoFlagDriverMB} MB`);
for (const [k, v] of Object.entries(result.orphanSummaryByDir)) {
  console.log(`  ORPHAN ${k}: ${v.count} files, ${v.MB} MB (e.g. ${v.sample.slice(0, 3).join(', ')})`);
}
console.log('Console errors:', Object.entries(metrics.consoleErrors).map(([k, v]) => `${k}=${v.length}`).join(', '));
