// Watch-mode performance benchmark (Task B) + driver_body.opt.glb cockpit visual pair.
// Runs under tools/pod.sh exclusive GPU slot (filename matches perf.mjs).
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'out/perf_engineer/watch_perf');
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
  const clean = (req.url || '/').split('?')[0].replace(/^\/+/, '');
  const full = path.join(ROOT, clean || 'index.html');
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404); res.end('Not found'); return;
  }
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

// Shared WebGL2 shader-link, upload, and VRAM byte-accounting init script
const DIAG_INIT_SCRIPT = () => {
  const state = {
    phase: 'boot',
    links: [],
    uploads: [],
    canvas2d: 0,
    shaderSrc: new WeakMap(),
    progShaders: new WeakMap(),
    vram: { liveBytes: 0, peakBytes: 0, textures: new Map() },
  };
  window.__perfDiag = state;

  const proto = WebGL2RenderingContext.prototype;
  const origShaderSource = proto.shaderSource;
  proto.shaderSource = function(sh, src) {
    state.shaderSrc.set(sh, src);
    return origShaderSource.call(this, sh, src);
  };
  const origAttach = proto.attachShader;
  proto.attachShader = function(prog, sh) {
    let arr = state.progShaders.get(prog);
    if (!arr) { arr = []; state.progShaders.set(prog, arr); }
    arr.push(sh);
    return origAttach.call(this, prog, sh);
  };
  const origLink = proto.linkProgram;
  proto.linkProgram = function(prog) {
    const t0 = performance.now();
    const r = origLink.call(this, prog);
    const dt = performance.now() - t0;
    if (state.phase !== 'boot') {
      const shs = state.progShaders.get(prog) || [];
      const tags = shs.map(sh => {
        const s = state.shaderSrc.get(sh) || '';
        const nm = s.match(/#define SHADER_NAME ([^\n]+)/);
        const type = s.includes('gl_Position') ? 'VS' : 'FS';
        return `${type}:${nm ? nm[1] : 'custom'}`;
      });
      state.links.push({ phase: state.phase, dt: +dt.toFixed(2), tags });
    }
    return r;
  };

  // Texture VRAM byte accounting (handles both uncompressed texImage2D and compressedTexImage2D)
  const bound = new WeakMap();
  const getBound = (gl, target) => { const m = bound.get(gl); return m ? m.get(target) : null; };
  const normTarget = (gl, target) =>
    (target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X && target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z) ? gl.TEXTURE_CUBE_MAP : target;
  const bppOf = (gl, fmt) => {
    switch (fmt) {
      case gl.RGBA32F: case gl.RGBA32I: case gl.RGBA32UI: return 16;
      case gl.RGBA16F: case gl.RGBA16I: case gl.RGBA16UI: case gl.RG32F: return 8;
      case gl.RG8: case gl.R16F: case gl.DEPTH_COMPONENT16: case gl.RGBA4: case gl.RGB5_A1: case gl.RGB565: return 2;
      case gl.R8: case gl.LUMINANCE: case gl.ALPHA: return 1;
      default: return 4;
    }
  };
  const ensureRec = (tex) => {
    let rec = state.vram.textures.get(tex);
    if (!rec) { rec = { bytes: 0, w: 0, h: 0, levels: new Map(), hasMipmap: false, compressed: false }; state.vram.textures.set(tex, rec); }
    return rec;
  };
  const recompute = (rec) => {
    let bytes = 0;
    for (const sz of rec.levels.values()) bytes += sz;
    if (rec.hasMipmap && rec.levels.size === 1 && rec.levels.has(0)) bytes = Math.round(bytes * 1.3333333);
    state.vram.liveBytes += (bytes - rec.bytes);
    rec.bytes = bytes;
    if (state.vram.liveBytes > state.vram.peakBytes) state.vram.peakBytes = state.vram.liveBytes;
  };
  const oBind = proto.bindTexture;
  proto.bindTexture = function(target, tex) {
    let m = bound.get(this); if (!m) { m = new Map(); bound.set(this, m); }
    m.set(target, tex);
    return oBind.apply(this, arguments);
  };
  const oDel = proto.deleteTexture;
  proto.deleteTexture = function(tex) {
    const rec = state.vram.textures.get(tex);
    if (rec) { state.vram.liveBytes -= rec.bytes; state.vram.textures.delete(tex); }
    return oDel.apply(this, arguments);
  };
  const oMip = proto.generateMipmap;
  proto.generateMipmap = function(target) {
    const tex = getBound(this, target);
    if (tex) { const rec = ensureRec(tex); rec.hasMipmap = true; recompute(rec); }
    return oMip.apply(this, arguments);
  };
  const origTex2D = proto.texImage2D;
  proto.texImage2D = function(...args) {
    const t0 = performance.now();
    const r = origTex2D.apply(this, args);
    const dt = performance.now() - t0;
    const target = args[0], level = args[1], internalFormat = args[2];
    const src = args[args.length - 1];
    const w = args.length >= 9 ? args[3] : (src && (src.naturalWidth || src.videoWidth || src.width)) || 0;
    const h = args.length >= 9 ? args[4] : (src && (src.naturalHeight || src.videoHeight || src.height)) || 0;
    const tex = getBound(this, normTarget(this, target));
    if (tex && w > 0 && h > 0) {
      const rec = ensureRec(tex);
      const faceMult = (target >= this.TEXTURE_CUBE_MAP_POSITIVE_X && target <= this.TEXTURE_CUBE_MAP_NEGATIVE_Z) ? 6 : 1;
      rec.levels.set(level, w * h * bppOf(this, internalFormat) * faceMult);
      if (level === 0) { rec.w = w; rec.h = h; }
      recompute(rec);
    }
    if (state.phase !== 'boot') {
      state.uploads.push({ phase: state.phase, op: 'texImage2D', w, h, dt: +dt.toFixed(2) });
    }
    return r;
  };
  const origComp2D = proto.compressedTexImage2D;
  if (origComp2D) {
    proto.compressedTexImage2D = function(...args) {
      const r = origComp2D.apply(this, args);
      const target = args[0], level = args[1], w = args[3], h = args[4], data = args[6];
      const tex = getBound(this, normTarget(this, target));
      if (tex && data && data.byteLength) {
        const rec = ensureRec(tex);
        rec.compressed = true;
        rec.levels.set(level, data.byteLength);
        if (level === 0) { rec.w = w; rec.h = h; }
        recompute(rec);
      }
      return r;
    };
  }
  const origCompSub2D = proto.compressedTexSubImage2D;
  if (origCompSub2D) {
    proto.compressedTexSubImage2D = function(...args) {
      const r = origCompSub2D.apply(this, args);
      const target = args[0], level = args[1], w = args[4], h = args[5], data = args[7];
      const tex = getBound(this, normTarget(this, target));
      if (tex && data && data.byteLength) {
        const rec = ensureRec(tex);
        rec.compressed = true;
        rec.levels.set(level, data.byteLength);
        if (level === 0) { rec.w = w; rec.h = h; }
        recompute(rec);
      }
      return r;
    };
  }
  const origGetCtx = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, ...rest) {
    if (type === '2d' && state.phase !== 'boot') state.canvas2d++;
    return origGetCtx.call(this, type, ...rest);
  };
};

async function profileTier(label, { tier, weather = 'dry', vp = { width: 1920, height: 1080 }, dpr = 1, shot = false, cuts = true }) {
  const ctx = await browser.newContext({
    viewport: vp,
    deviceScaleFactor: dpr,
    hasTouch: tier === 'phone',
    isMobile: tier === 'phone',
  });
  const page = await ctx.newPage();
  const postReadyReqs = [];
  const consoleMsgs = [];
  let isReady = false;
  let bootBytes = 0;
  let driverBodyUrl = null;
  page.on('console', msg => {
    if (msg.type() === 'error' || msg.type() === 'warning') consoleMsgs.push(`[${msg.type()}] ${msg.text()}`);
  });
  page.on('pageerror', err => consoleMsgs.push(`[pageerror] ${err}`));
  page.on('request', req => {
    const u = req.url().replace(`http://127.0.0.1:${port}`, '');
    if (u.includes('driver_body')) driverBodyUrl = u;
    if (isReady) postReadyReqs.push({ url: u, type: req.resourceType(), t: Date.now() });
  });
  page.on('response', async res => {
    if (!isReady) {
      try { const b = await res.body(); bootBytes += b.length; } catch {}
    }
  });

  await page.addInitScript(DIAG_INIT_SCRIPT);
  const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=spa&laps=12&cars=24&weather=${weather}&q=${tier}&autostart=1`;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  const timeline = [];
  let ready = false;
  for (let k = 0; k < 600; k++) {
    const st = await page.evaluate(() => ({
      ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
      err: window.__sessionError || null,
      loadText: document.querySelector('.rc-load-sub')?.textContent || document.querySelector('.rc-loading')?.textContent?.slice(0, 80) || '',
    }));
    if (timeline.length === 0 || timeline[timeline.length - 1].text !== st.loadText) {
      timeline.push({ ms: Date.now() - t0, text: st.loadText });
    }
    if (st.ready) { ready = true; break; }
    if (st.err) throw new Error(st.err);
    await page.waitForTimeout(100);
  }
  if (!ready) throw new Error(`Timeout waiting for ready on ${label}`);
  const readyMs = Date.now() - t0;
  isReady = true;

  const res = await page.evaluate(async (doCuts) => {
    const fm = window.__fm;
    const view = fm.view;
    const diag = window.__perfDiag;
    const summarize = arr => {
      if (!arr.length) return { avgMs: 0, fps: 0, p95: 0, worst: 0, n: 0 };
      const s = arr.slice().sort((a, b) => a - b);
      const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
      return {
        avgMs: +avg.toFixed(2),
        fps: +(1000 / Math.max(0.1, avg)).toFixed(1),
        p95: +s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(2),
        worst: +s[s.length - 1].toFixed(2),
        n: arr.length,
      };
    };
    const sampleFrames = (durationMs) => new Promise(resolve => {
      const dts = []; let last = performance.now(); const end = last + durationMs;
      function tick(now) { dts.push(now - last); last = now; if (now < end) requestAnimationFrame(tick); else resolve(dts); }
      requestAnimationFrame(tick);
    });

    diag.phase = 'steady';
    await new Promise(r => setTimeout(r, 800));
    const steady1x = summarize(await sampleFrames(2000));

    const cutResults = [];
    if (doCuts) {
      const carsList = view.cars;
      const d1 = carsList[0]?.id, d2 = carsList[5]?.id, d3 = carsList[12]?.id;
      const seq = [
        { label: 'tv', cam: 'tv', focus: d1 },
        { label: 'chase', cam: 'chase', focus: d1 },
        { label: 'onboard-1', cam: 'onboard', focus: d1 },
        { label: 'onboard-2', cam: 'onboard', focus: d2 },
        { label: 'heli', cam: 'heli', focus: d2 },
        { label: 'pit', cam: 'pit', focus: d3 },
        { label: 'tv-2', cam: 'tv', focus: d3 },
        { label: 'onboard-3', cam: 'onboard', focus: d3 },
      ];
      for (const step of seq) {
        diag.phase = step.label;
        const link0 = diag.links.length;
        const up0 = diag.uploads.length;
        const c2d0 = diag.canvas2d;
        const tCall0 = performance.now();
        if (step.focus) fm.api.focus(step.focus);
        fm.api.camera(step.cam);
        const callMs = performance.now() - tCall0;
        const frames = await new Promise(resolve => {
          const arr = []; let prev = performance.now(); let left = 6;
          function tick(now) { arr.push(+(now - prev).toFixed(2)); prev = now; if (--left > 0) requestAnimationFrame(tick); else resolve(arr); }
          requestAnimationFrame(tick);
        });
        cutResults.push({
          label: step.label,
          callMs: +callMs.toFixed(2),
          frames,
          worstMs: Math.max(...frames),
          linksAdded: diag.links.length - link0,
          linkSamples: diag.links.slice(link0, link0 + 6),
          uploadsAdded: diag.uploads.length - up0,
          canvas2dAdded: diag.canvas2d - c2d0,
        });
      }
    }

    diag.phase = 'speed16x';
    fm.api.camera('tv');
    fm.api.setSpeed(16);
    const speed16x = summarize(await sampleFrames(2000));

    diag.phase = 'pause';
    fm.api.pause(true);
    const pause = summarize(await sampleFrames(1000));
    fm.api.pause(false);
    fm.api.setSpeed(1);

    let compBytes = 0, uncompBytes = 0;
    for (const rec of diag.vram.textures.values()) {
      if (rec.compressed) compBytes += rec.bytes; else uncompBytes += rec.bytes;
    }

    const st = view.stats();
    let loaderStats = null;
    try {
      const lm = await import('/js/drive/perf/loaders.js');
      loaderStats = lm.getLoaderCacheStats ? lm.getLoaderCacheStats() : null;
    } catch {}

    return {
      stats: st,
      loaderStats,
      vram: {
        liveMB: +(diag.vram.liveBytes / 1048576).toFixed(2),
        peakMB: +(diag.vram.peakBytes / 1048576).toFixed(2),
        compressedMB: +(compBytes / 1048576).toFixed(2),
        uncompressedMB: +(uncompBytes / 1048576).toFixed(2),
        texCount: diag.vram.textures.size,
      },
      steady1x,
      cuts: cutResults,
      speed16x,
      pause,
      totalPostLinks: diag.links.length,
      postLinkSamples: diag.links.slice(0, 8),
    };
  }, cuts);

  let shotPath = null;
  if (shot) {
    shotPath = path.join(OUT_DIR, `${label}.png`);
    await page.screenshot({ path: shotPath });
  }
  await ctx.close();
  return {
    label, tier, weather, vp, dpr, readyMs,
    bootMB: +(bootBytes / 1048576).toFixed(2),
    driverBodyUrl,
    timeline, postReadyReqs, consoleMsgs, shotPath,
    ...res,
  };
}

// Also capture before/after cockpit frame pair: driver_body.glb (?ktx2=0) vs driver_body.opt.glb (default KTX2)
async function captureDriverBodyPair() {
  const pairDir = path.join(ROOT, 'out/perf_engineer/driver_body_pair');
  fs.mkdirSync(pairDir, { recursive: true });
  const results = {};
  for (const [tag, queryExtra] of [['orig', '&ktx2=0'], ['twin', '']]) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = [];
    let bodyUrl = null;
    let bodyBytes = 0;
    page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', e => errs.push(String(e)));
    page.on('response', async res => {
      if (res.url().includes('driver_body')) {
        bodyUrl = res.url().replace(`http://127.0.0.1:${port}`, '');
        try { bodyBytes = (await res.body()).length; } catch {}
      }
    });
    await page.addInitScript(DIAG_INIT_SCRIPT);
    await page.goto(`http://127.0.0.1:${port}/drive.html?go=1&mute=1&hud=0&auto=0&circuit=spa&mode=trial&quality=high&rain=0&cam=cockpit${queryExtra}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__drive && window.__drive.running), { timeout: 60000 });
    await page.evaluate(() => {
      const v = window.__drive && window.__drive.view;
      if (v && v.setCamera) v.setCamera('cockpit');
    });
    await page.waitForTimeout(1000);
    const outPng = path.join(pairDir, `cockpit_${tag}.png`);
    await page.screenshot({ path: outPng });
    const vram = await page.evaluate(() => {
      const v = window.__perfDiag && window.__perfDiag.vram;
      return v ? { liveMB: +(v.liveBytes / 1048576).toFixed(2), peakMB: +(v.peakBytes / 1048576).toFixed(2) } : null;
    });
    const loaderStats = await page.evaluate(async () => {
      try { const m = await import('/js/drive/perf/loaders.js'); return m.getLoaderCacheStats(); } catch { return null; }
    });
    results[tag] = { bodyUrl, bodyBytes, vram, loaderStats, errors: errs, png: outPng };
    await ctx.close();
  }
  return results;
}

const cases = [
  ['phone_dry',  { tier: 'phone', weather: 'dry', vp: { width: 375, height: 667 }, dpr: 2, shot: true, cuts: true }],
  ['low_dry',    { tier: 'low',   weather: 'dry', vp: { width: 1920, height: 1080 }, dpr: 1, shot: false, cuts: true }],
  ['med_dry',    { tier: 'med',   weather: 'dry', vp: { width: 1920, height: 1080 }, dpr: 1, shot: false, cuts: true }],
  ['high_wet',   { tier: 'high',  weather: 'wet', vp: { width: 1920, height: 1080 }, dpr: 1, shot: true, cuts: true }],
  ['ultra_dry',  { tier: 'ultra', weather: 'dry', vp: { width: 1920, height: 1080 }, dpr: 1, shot: false, cuts: false }],
  ['auto_dry',   { tier: 'auto',  weather: 'dry', vp: { width: 1920, height: 1080 }, dpr: 1, shot: false, cuts: false }],
];

const report = { watch: {}, driverBodyPair: null };
for (const [label, cfg] of cases) {
  const r = await profileTier(label, cfg);
  report.watch[label] = r;
  const maxCutMs = r.cuts.length ? Math.max(...r.cuts.map(c => c.worstMs)) : 0;
  const maxCutLinks = r.cuts.length ? Math.max(...r.cuts.map(c => c.linksAdded)) : 0;
  console.log(
    `[${label.padEnd(10)}] tier=${String(r.stats.tier || r.stats.quality).padEnd(5)} ready=${String(r.readyMs).padStart(5)}ms` +
    ` boot=${r.bootMB}MB vram=${r.vram.liveMB}MB(c=${r.vram.compressedMB})` +
    ` 1x=${r.steady1x.fps}fps(p95=${r.steady1x.p95}ms) 16x=${r.speed16x.fps}fps pause=${r.pause.fps}fps` +
    ` cutMax=${maxCutMs}ms postLinks=${r.totalPostLinks}(cutMax=+${maxCutLinks}) postReqs=${r.postReadyReqs.length} msgs=${r.consoleMsgs.length}`
  );
  if (r.stats.warmup && r.stats.warmup.steps) {
    console.log('   warmup:', r.stats.warmup.steps.map(s => `${s.name}=${s.ms}ms(+${s.progsDelta})`).join(' | '));
  }
  if (r.totalPostLinks > 0) console.log('   LINKS:', r.postLinkSamples);
  if (r.postReadyReqs.length > 0) console.log('   REQS:', r.postReadyReqs.slice(0, 5));
  if (r.consoleMsgs.length > 0) console.log('   MSGS:', r.consoleMsgs.slice(0, 5));
}

report.driverBodyPair = await captureDriverBodyPair();
console.log('\n=== driver_body.glb vs driver_body.opt.glb cockpit pair ===');
console.log(JSON.stringify(report.driverBodyPair, null, 2));

const outPath = path.join(OUT_DIR, 'watch_perf_report.json');
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log('\nSaved:', outPath);

await browser.close();
server.close();
