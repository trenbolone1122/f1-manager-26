#!/usr/bin/env node
/**
 * F1 Manager 26 — Final 66s 1920x1080 60fps Demo Capture Script
 *
 * Implements the 11-beat Ferrari + Lewis Hamilton (#44) + Perplexity final showcase
 * (total 3,960f = 66.00s at 1920x1080, 60fps CFR, silent):
 *   Beat 1  ( 4.0s / 240f): Title screen over settled 3D Ferrari SF-26 CAD showroom -> New career
 *   Beat 2  ( 4.0s / 240f): New career -> Scuderia Ferrari HP (LEC #16, HAM #44) -> Hub -> Sign Perplexity
 *   Beat 3  ( 5.5s / 330f): Hero Shot A — Livery HAM #44: Helmet Top (Perplexity crown, 2.3s) + Interactive 3D Driver view dragged (2.4s)
 *   Beat 4  ( 6.0s / 360f): Hero Shot B — Livery Car #44: Place Perplexity on sidepod/nose/wheels + Front/Side/Top glide
 *   Beat 5  ( 6.0s / 360f): Silverstone Weekend -> Hero Shot C1 close #44 grid dolly (>=35% width) -> Lights Out & Launch
 *   Beat 6  ( 7.5s / 450f): Strategy call (Push + Box onto Hard/Med) on HAM #44 -> 3/4 Pit cam Perplexity sidepod & 37-figure pit crew stop
 *   Beat 7  ( 6.5s / 390f): Heavy Silverstone rain (wetness >= 0.85) -> Low wet-road mirror reflections (3.0s) + Collapsed-panel Watched Onboard (3.5s)
 *   Beat 8  ( 5.0s / 300f): Floodlit night race at Marina Bay (Singapore) — TV trackside (2.5s) -> Helicopter overhead (2.5s)
 *   Beat 9  ( 5.0s / 300f): Daylight scenic pass at Spa-Francorchamps (Eau Rouge/Raidillon/Kemmel trees & landmarks) — Chase (2.5s) -> TV (2.5s)
 *   Beat 10 (11.0s / 660f): Drive HAM #44 (Zandvoort): T-cam crown (2.2s) -> Cockpit driving hands + Tab Pit Wall (4.6s) -> Chase Tarzan crash (4.2s)
 *   Beat 11 ( 5.5s / 330f): Hand-back -> Chequered flag -> Race Results modal (#44 HAM) -> Standings finale
 *
 * Modes:
 *   --dry-run        Rehearse beats end-to-end, run 3D anti-fallback + WebGL + Perplexity paint guards,
 *                    and save 1920x1080 PNG stills to <out>/dryrun/. NO MP4 encode.
 *   --encode         Full 3,960-frame capture piped straight into FFmpeg (H.264, 1920x1080, 60fps CFR,
 *                    faststart, silent video-only) + automated ffprobe & frame-pacing verification + 1fps contact sheets (<1 MB each).
 *   --beat <1..11>   Rehearse a single beat in dry-run mode.
 *   --out <dir>      Output directory (default: out/demo_final).
 *   --url <url>      Use an already-running server URL instead of spawning an ephemeral local server.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

async function loadChromium() {
  try { return (await import('playwright-core')).chromium; } catch (_) { /* next */ }
  try {
    const g = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return createRequire(g + '/')('playwright-core').chromium;
  } catch (_) { /* next */ }
  try { return (await import('playwright')).chromium; } catch (_) { /* next */ }
  throw new Error('Could not resolve playwright-core or playwright');
}

const chromium = await loadChromium();

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const flagVal = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};

const MODE_ENCODE = flag('--encode');
const MODE_DRY = flag('--dry-run') || !MODE_ENCODE;
const ONLY_BEAT = flagVal('--beat', null) ? Number(flagVal('--beat')) : null;
const ONLY_BEATS_RAW = flagVal('--beats', null);
const ONLY_BEATS = ONLY_BEATS_RAW
  ? new Set(ONLY_BEATS_RAW.split(',').map((s) => Number(s.trim())).filter(Number.isFinite))
  : (ONLY_BEAT !== null ? new Set([ONLY_BEAT]) : null);
const IS_FULL_DEMO = ONLY_BEATS === null;
const BEAT_TAG = IS_FULL_DEMO ? 'full' : [...ONLY_BEATS].sort((a, b) => a - b).join('-');
const OUT_DIR = path.resolve(ROOT, flagVal('--out', 'out/demo_final'));
const EXT_URL = flagVal('--url', null);

const WIDTH = 1920;
const HEIGHT = 1080;
const FPS = 60;
const DT_MS = 1000 / FPS;

const DEMO_WEATHER_KEY = 244; // Deterministic js/race/weather.js seed: Dry through x=0.19 (Laps 1-2 pit stop), then heavy rain 0.95-1.00 -> wetness >= 0.90 standing water!

// Permanent 3D anti-fallback guard patterns (zero tolerance — never record a fallback)
const FALLBACK_PATTERNS = [
  /\[session\]\s*3D view not available/i,
  /\[drive-session\]\s*3D view unavailable/i,
  /using the overhead picture/i,
  /using overhead view/i,
  /\[figure-stage\]\s*WebGL init failed/i,
  /\[kit2d\]\s*3D (figure stage unavailable|render failed)/i,
  /\[shell\]\s*showroom failed/i,
  /WebGL context lost/i,
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        let rel = decodeURIComponent(u.pathname);
        if (rel === '/' || rel === '') rel = '/index.html';
        const fp = path.resolve(ROOT, '.' + rel);
        if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
        fs.stat(fp, (err, st) => {
          if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
          const ext = path.extname(fp).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
          });
          fs.createReadStream(fp).pipe(res);
        });
      } catch (e) {
        res.writeHead(500); res.end(String(e));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function findBin(name) {
  const paths = [`/opt/ffmpeg/bin/${name}`, `/usr/bin/${name}`, `/usr/local/bin/${name}`, name];
  for (const p of paths) {
    try {
      execFileSync(p, ['-version'], { stdio: 'ignore' });
      return p;
    } catch (_) { /* try next */ }
  }
  throw new Error(`Required binary not found: ${name}`);
}

function attachGuards(page) {
  const errors = [];
  const warnings = [];
  const FORBIDDEN_HOST_RE = /\.workers\.dev|cdn\.jsdelivr\.net/i;
  page.on('pageerror', (err) => {
    errors.push(`PAGEERROR: ${err && err.message ? err.message : String(err)}`);
  });
  page.on('console', (msg) => {
    const type = msg.type();
    const txt = msg.text();
    for (const rx of FALLBACK_PATTERNS) {
      if (rx.test(txt)) errors.push(`FALLBACK_GUARD(${type}): ${txt}`);
    }
    if (type === 'warning' && /cockpit|driver|livery|showroom|helmet|figure/i.test(txt)) {
      warnings.push(txt);
    }
    if (type === 'error') {
      errors.push(`CONSOLE_ERROR: ${txt}`);
    }
  });
  page.on('request', (req) => {
    const url = req.url();
    if (FORBIDDEN_HOST_RE.test(url)) {
      errors.push(`FORBIDDEN_HOST: ${url}`);
    }
  });
  page.on('response', (res) => {
    const url = res.url();
    const st = res.status();
    if (st >= 400 && url.startsWith('http://127.0.0.1')) {
      errors.push(`HTTP_${st}: ${url}`);
    }
  });
  return {
    errors,
    warnings,
    assertClean(label) {
      if (errors.length > 0) {
        throw new Error(`Guard failure at [${label}]:\n  - ${errors.join('\n  - ')}`);
      }
    },
  };
}

// Positive 3D WebGL verification for showroom canvases (Title, New Career, Hub, Livery)
async function assertShowroom3D(page, label) {
  const info = await page.evaluate(async () => {
    const t0 = performance.now();
    while (performance.now() - t0 < 5000) {
      const sr = window.__shell && window.__shell.showroom;
      const inst = sr && sr.instance;
      const st = inst && typeof inst.stats === 'function' ? inst.stats() : (inst && inst.stats);
      if (st && st.calls > 0 && st.triangles > 100) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    const sr = window.__shell && window.__shell.showroom;
    const inst = sr && sr.instance;
    const st = inst && typeof inst.stats === 'function' ? inst.stats() : (inst && inst.stats);
    const cv = document.getElementById('showroom') || document.querySelector('#stage canvas, .showroom-stage canvas');
    const stage = document.getElementById('stage') || document.querySelector('.showroom-stage');
    if (!sr || !sr.available) return { ok: false, reason: 'showroom-unavailable' };
    if (stage && /\b(still|is-still|fallback)\b/i.test(stage.className)) return { ok: false, reason: 'still-photo-fallback' };
    if (!cv || cv.width < 200 || cv.height < 150) return { ok: false, reason: 'no-showroom-canvas' };
    if (cv.getContext('2d') !== null) return { ok: false, reason: 'showroom-canvas-is-2d' };
    const calls = Number((st && st.calls) || 0);
    const tris = Number((st && st.triangles) || 0);
    const r = cv.getBoundingClientRect();
    return {
      ok: calls > 0 && tris > 100 && r.width >= 200 && r.height >= 150,
      calls,
      tris,
      view: (st && st.view) || '',
      livery: (st && st.livery) || '',
      w: Math.round(r.width),
      h: Math.round(r.height),
    };
  });
  if (!info.ok) {
    throw new Error(`3D Showroom check failed at [${label}]: ${JSON.stringify(info)}`);
  }
  return info;
}

// Positive assertion: Hamilton's helmet Perplexity crown is actually painted via js/helmet.js (never blank)
async function assertHamiltonHelmetCrownPainted(page, label) {
  const info = await page.evaluate(async () => {
    const H = await import('/js/helmet.js');
    const G = await import('/js/mgr/game.js');
    const st = window.__game && window.__game.state;
    if (!st) return { ok: false, reason: 'no-career-state' };
    const tv = G.teamVisual(st, 'ferrari');
    const ham = G.driverInfo(st, 'hamilton');
    if (!ham || ham.id !== 'hamilton') return { ok: false, reason: 'hamilton-not-found' };
    const ready = H.crownReady(ham);
    const skin = H.paintHelmetSkin(ham, tv, 1024);
    const ctx = skin.canvas.getContext('2d', { willReadFrequently: true });
    // Sample crown stack around HAMILTON_CROWN.zTop (where Perplexity mark + wordmark sit on yellow base)
    const [u0, v0] = H.helmetTopUV(0, H.HAMILTON_CROWN.zTop);
    const [u1, v1] = H.helmetTopUV(0, H.HAMILTON_CROWN.zTop - 0.10);
    const cx = Math.round(((u0 + u1) / 2) * 1024);
    const cy = Math.round(((v0 + v1) / 2) * 1024);
    const half = 110;
    const x0 = Math.max(0, cx - half);
    const y0 = Math.max(0, cy - half);
    const w = Math.min(1024 - x0, half * 2);
    const h = Math.min(1024 - y0, half * 2);
    const data = ctx.getImageData(x0, y0, w, h).data;
    let yellowPx = 0;
    let darkInkPx = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r > 180 && g > 140 && b < 100) yellowPx++;
      if (r < 75 && g < 75 && b < 75) darkInkPx++;
    }
    const sr = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    const srStats = sr && typeof sr.stats === 'function' ? sr.stats() : null;
    const crownPainted = skin.crown === 'file' || skin.crown === 'embedded';
    return {
      ok: !!(ready && crownPainted && yellowPx >= 1500 && darkInkPx >= 400 && srStats && srStats.calls > 0 && srStats.view === 'helmet-top'),
      ready,
      crown: skin.crown,
      yellowPx,
      darkInkPx,
      srView: srStats && srStats.view,
      srCalls: srStats && srStats.calls,
      srTris: srStats && srStats.triangles,
    };
  });
  if (!info.ok) {
    throw new Error(`Hamilton helmet crown painted assertion failed at [${label}]: ${JSON.stringify(info)}`);
  }
  return info;
}

// Positive assertion: Livery screen Driver view rendered interactive 3D standing Hamilton in #showroom (WebGL, no 2D fallback)
async function assertStandingDriver3D(page, label) {
  const info = await page.evaluate(async () => {
    const t0 = performance.now();
    let st = null;
    let pose = null;
    while (performance.now() - t0 < 10000) {
      const sr = window.__shell && window.__shell.showroom;
      const inst = sr && sr.instance;
      const cur = inst && typeof inst.stats === 'function' ? inst.stats() : null;
      if (cur && cur.driverActive && !cur.loading && cur.calls > 0 && cur.triangles > 100) {
        if (typeof inst.settle === 'function') await inst.settle();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        st = inst.stats();
        pose = typeof inst.pose === 'function' ? inst.pose() : null;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    const sr = window.__shell && window.__shell.showroom;
    const cv = document.getElementById('showroom');
    const hero = document.querySelector('.livery-hero');
    const heroRect = hero ? hero.getBoundingClientRect() : null;
    const isWebGL = !!(cv && cv.width >= 300 && cv.height >= 300 && cv.getContext('2d') === null);
    return {
      ok: !!(sr && sr.available && isWebGL && st && st.driverActive && !st.loading && st.calls > 0 && st.triangles > 100 && heroRect && heroRect.width >= 300 && heroRect.height >= 300),
      driverActive: !!(st && st.driverActive),
      loading: !!(st && st.loading),
      view: (st && st.view) || '',
      calls: (st && st.calls) || 0,
      tris: (st && st.triangles) || 0,
      az: pose && pose.cur ? Number(pose.cur.az.toFixed(1)) : null,
      el: pose && pose.cur ? Number(pose.cur.el.toFixed(1)) : null,
      heroBox: heroRect ? { x: Math.round(heroRect.x), y: Math.round(heroRect.y), w: Math.round(heroRect.width), h: Math.round(heroRect.height) } : null,
    };
  });
  if (!info.ok) {
    throw new Error(`Interactive 3D Driver assertion failed at [${label}]: ${JSON.stringify(info)}`);
  }
  return info;
}

// Positive assertion: Perplexity is signed into Ferrari's car slots AND visibly painted into the live car atlas
async function assertCarAtlasPerplexityPainted(page, label) {
  const info = await page.evaluate(async () => {
    const G = await import('/js/mgr/game.js');
    const LS = await import('/js/livery-slots.js');
    const DL = await import('/js/drive/look/livery.js');
    const L = await import('/js/livery.js');
    const st = window.__game && window.__game.state;
    if (!st) return { ok: false, reason: 'no-career-state' };
    const tv = G.teamVisual(st, 'ferrari');
    const slots = LS.resolveSlots(tv);
    const pplxSlots = Object.entries(slots).filter(([, b]) => b === 'perplexity').map(([k]) => k);
    await L.ensureLiveryAssets(tv);
    const livWith = DL.liveryFor(tv, { quality: 'high', number: '44', hero: true });
    await livWith.ready;
    // Compare against same team visual with Perplexity removed from sidepod & nose to prove real pixel paint
    const tvBare = JSON.parse(JSON.stringify(tv));
    tvBare.livery = tvBare.livery || {};
    tvBare.livery.slots = Object.assign({}, tvBare.livery.slots || {}, {
      sidepod: null,
      nose: null,
      frontWing: null,
      sidepodTop: null,
      sidepodInlet: null,
      haloFront: null,
    });
    tvBare.livery.rev = (tvBare.livery.rev || 1) + 999;
    const livBare = DL.liveryFor(tvBare, { quality: 'high', number: '44', hero: true });
    await livBare.ready;
    const c1 = livWith.canvas;
    const c2 = livBare.canvas;
    const w = Math.min(c1.width, c2.width);
    const h = Math.min(c1.height, c2.height);
    const d1 = c1.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const d2 = c2.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    let diffPx = 0;
    for (let i = 0; i < d1.length; i += 16) { // every 4th pixel for speed
      const dr = Math.abs(d1[i] - d2[i]);
      const dg = Math.abs(d1[i + 1] - d2[i + 1]);
      const db = Math.abs(d1[i + 2] - d2[i + 2]);
      if (dr + dg + db > 60) diffPx++;
    }
    try { livWith.release && livWith.release(); } catch (_) {}
    try { livBare.release && livBare.release(); } catch (_) {}
    const sr = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    const srStats = sr && typeof sr.stats === 'function' ? sr.stats() : null;
    const srHasPplx = !!(srStats && typeof srStats.livery === 'string' && srStats.livery.includes('perplexity'));
    return {
      ok: !!(slots.sidepod === 'perplexity' && slots.nose === 'perplexity' && slots.wheelCover === 'perplexity' && diffPx >= 1500 && srHasPplx),
      sidepod: slots.sidepod,
      nose: slots.nose,
      wheelCover: slots.wheelCover,
      pplxSlots,
      atlasSize: `${w}x${h}`,
      diffPxSampled: diffPx,
      srHasPplx,
      srCalls: srStats && srStats.calls,
    };
  });
  if (!info.ok) {
    throw new Error(`Ferrari Perplexity car atlas painted assertion failed at [${label}]: ${JSON.stringify(info)}`);
  }
  return info;
}

// Force 'high' tier, disable adaptive wall-clock frame governor, and guarantee 1.0 renderScale & 1920x1080 backbuffer.
// Re-applied whenever a 3D view is created or camera/layout switches, since new views spawn fresh governors.
async function lockHighQualityNoGovernor(page, label = '') {
  return page.evaluate(({ lbl, minW, minH }) => {
    const fm = window.__fm;
    const v = fm && fm.view;
    // Check showroom too in case a showroom governor is ever attached
    const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    if (sh && sh.perf && sh.perf.governor) {
      if (typeof sh.perf.governor.setTier === 'function') sh.perf.governor.setTier('high');
      if (typeof sh.perf.governor.setEnabled === 'function') sh.perf.governor.setEnabled(false);
    }
    if (!v) return { hasView: false, label: lbl };

    const gov = v.perf && v.perf.governor;
    if (v.perf && typeof v.perf.setTier === 'function') v.perf.setTier('high');
    if (gov) {
      if (typeof gov.setTier === 'function') gov.setTier('high');
      if (typeof gov.setEnabled === 'function') gov.setEnabled(false);
    }
    if (typeof v.setQuality === 'function') v.setQuality('high');
    if (gov && typeof gov.setEnabled === 'function') gov.setEnabled(false);
    if (v.post) {
      if (typeof v.post.setViewportScale === 'function') v.post.setViewportScale(1.0);
      if (typeof v.post.setMsaa === 'function') v.post.setMsaa(true);
      if (typeof v.post.setAO === 'function') v.post.setAO(true);
    }
    if (typeof v.resize === 'function') v.resize();

    const st = gov && typeof gov.state === 'function' ? gov.state() : null;
    const postInfo = v.post && typeof v.post.info === 'function' ? v.post.info() : null;
    const renderer = v.renderer;
    const cv = (renderer && renderer.domElement) || v.canvas || null;
    const gl = renderer && typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    const drawW = (gl && gl.drawingBufferWidth) || (cv && cv.width) || 0;
    const drawH = (gl && gl.drawingBufferHeight) || (cv && cv.height) || 0;
    return {
      hasView: true,
      label: lbl,
      hasGovernor: !!gov,
      tier: st ? st.tier : (v.tier || v.quality || null),
      enabled: st ? st.enabled : null,
      renderScale: st ? st.renderScale : (v.renderScale ?? null),
      viewRenderScale: v.renderScale ?? null,
      postRenderScale: postInfo ? postInfo.renderScale : null,
      postRenderSize: postInfo ? postInfo.renderSize : null,
      shedLevel: st ? st.shedLevel : 0,
      tierDrops: st ? st.tierDrops : 0,
      drawSize: [drawW, drawH],
      okSize: drawW >= minW && drawH >= minH,
    };
  }, { lbl: label, minW: WIDTH, minH: HEIGHT });
}

async function sampleGovernorAndAssert(page, beatName, beatFrame, globalFrame) {
  const sample = await page.evaluate(() => {
    const fm = window.__fm;
    const v = fm && fm.view;
    if (!v) return { hasView: false };
    const gov = v.perf && v.perf.governor;
    const st = gov && typeof gov.state === 'function' ? gov.state() : null;
    const postInfo = v.post && typeof v.post.info === 'function' ? v.post.info() : null;
    const renderer = v.renderer;
    const cv = (renderer && renderer.domElement) || v.canvas || null;
    const gl = renderer && typeof renderer.getContext === 'function' ? renderer.getContext() : null;
    const drawW = (gl && gl.drawingBufferWidth) || (cv && cv.width) || 0;
    const drawH = (gl && gl.drawingBufferHeight) || (cv && cv.height) || 0;
    return {
      hasView: true,
      hasGovernor: !!gov,
      mode: fm.mode || 'watch',
      tier: st ? st.tier : null,
      enabled: st ? st.enabled : null,
      renderScale: st ? st.renderScale : null,
      viewRenderScale: v.renderScale ?? null,
      postRenderScale: postInfo ? postInfo.renderScale : null,
      postRenderSize: postInfo ? postInfo.renderSize : null,
      msaa: postInfo ? postInfo.msaa : null,
      shedLevel: st ? st.shedLevel : null,
      tierDrops: st ? st.tierDrops : null,
      drawSize: [drawW, drawH],
    };
  });
  const recSample = { beatFrame, globalFrame, ...sample };
  const bad = [];
  if (!sample.hasView) bad.push('window.__fm.view missing');
  if (!sample.hasGovernor) bad.push('perf.governor missing');
  if (sample.tier !== 'high') bad.push(`tier=${sample.tier} (expected high)`);
  if (sample.enabled !== false) bad.push(`governor.enabled=${sample.enabled} (expected false)`);
  if (!(sample.renderScale >= 1.0)) bad.push(`governor.renderScale=${sample.renderScale} (< 1.0)`);
  if (sample.viewRenderScale != null && sample.viewRenderScale < 1.0) bad.push(`view.renderScale=${sample.viewRenderScale} (< 1.0)`);
  if (sample.postRenderScale != null && sample.postRenderScale < 1.0) bad.push(`post.renderScale=${sample.postRenderScale} (< 1.0)`);
  if (sample.shedLevel == null || sample.shedLevel > 0) bad.push(`shedLevel=${sample.shedLevel} (> 0)`);
  if (!sample.drawSize || sample.drawSize[0] < WIDTH || sample.drawSize[1] < HEIGHT) {
    bad.push(`drawSize=${JSON.stringify(sample.drawSize)} (< ${WIDTH}x${HEIGHT})`);
  }
  if (sample.postRenderSize && (sample.postRenderSize[0] < WIDTH || sample.postRenderSize[1] < HEIGHT)) {
    bad.push(`postRenderSize=${JSON.stringify(sample.postRenderSize)} (< ${WIDTH}x${HEIGHT})`);
  }
  if (bad.length > 0) {
    throw new Error(`Governor/resolution guard ABORT in [${beatName} @f${beatFrame} (global f${globalFrame})]: ${bad.join('; ')} | full=${JSON.stringify(recSample)}`);
  }
  return recSample;
}

// Positive 3D WebGL verification for live Watched Race or Driven Race sessions
async function assertSession3D(page, label) {
  await lockHighQualityNoGovernor(page, label);
  const info = await page.evaluate(() => {
    const fm = window.__fm;
    const v = fm && fm.view;
    if (!v) return { ok: false, reason: 'window.__fm.view missing (2D fallback?)' };
    if (v.flat) return { ok: false, reason: 'flat-2d-fallback' };
    const renderer = v.renderer;
    const cv = renderer && renderer.domElement;
    if (!cv || cv.width < 200 || cv.height < 150) return { ok: false, reason: 'no-webgl-canvas' };
    if (cv.getContext('2d') !== null) return { ok: false, reason: 'session-canvas-is-2d' };
    if (typeof v.render === 'function') {
      try { v.render(); } catch (_) { /* ignore */ }
    }
    const st = typeof v.stats === 'function' ? v.stats() : null;
    const calls = Number((st && st.calls) || (renderer.info && renderer.info.render && renderer.info.render.calls) || 0);
    const tris = Number((st && st.triangles) || (renderer.info && renderer.info.render && renderer.info.render.triangles) || 0);
    const gl = renderer.getContext ? renderer.getContext() : null;
    let uniqueColors = 0, nonBlack = 0;
    if (gl && !gl.isContextLost()) {
      const px = new Uint8Array(4);
      const seen = new Set();
      const W = gl.drawingBufferWidth || cv.width;
      const H = gl.drawingBufferHeight || cv.height;
      for (let gy = 1; gy <= 5; gy++) {
        for (let gx = 1; gx <= 5; gx++) {
          const x = Math.min(W - 1, Math.max(0, Math.floor((gx / 6) * W)));
          const y = Math.min(H - 1, Math.max(0, Math.floor((gy / 6) * H)));
          gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          seen.add(`${px[0] >> 3},${px[1] >> 3},${px[2] >> 3}`);
          if (px[0] > 8 || px[1] > 8 || px[2] > 8) nonBlack++;
        }
      }
      uniqueColors = seen.size;
    }
    const r = cv.getBoundingClientRect();
    const ok = calls > 0 && tris > 100 && r.width >= 900 && r.height >= 500 && uniqueColors >= 4 && nonBlack >= 5;
    return { ok, calls, tris, w: Math.round(r.width), h: Math.round(r.height), uniqueColors, nonBlack };
  });
  if (!info.ok) {
    throw new Error(`3D Session check failed at [${label}]: ${JSON.stringify(info)}`);
  }
  return info;
}

async function settleAnimations(page, ms = 120) {
  await page.evaluate(async () => {
    try {
      const anims = document.getAnimations ? document.getAnimations() : [];
      await Promise.allSettled(anims.filter((a) => {
        const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : null;
        return t && t.iterations !== Infinity;
      }).map((a) => a.finished));
    } catch (_) { /* ignore */ }
  });
  if (ms > 0) await page.waitForTimeout(ms);
}

async function settleShowroom(page, ms = 250) {
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    if (sh && typeof sh.settle === 'function') {
      try { await sh.settle(); } catch (_) {}
    }
  });
  await settleAnimations(page, ms);
}

async function initCursor(page) {
  await page.evaluate(() => {
    if (document.getElementById('demo-cursor')) return;
    const el = document.createElement('div');
    el.id = 'demo-cursor';
    el.style.cssText = [
      'position:fixed', 'left:0', 'top:0', 'width:26px', 'height:26px',
      'pointer-events:none', 'z-index:2147483647', 'opacity:0',
      'transform:translate(-100px,-100px)', 'transition:opacity 0.14s ease',
      'filter:drop-shadow(0 2px 4px rgba(0,0,0,0.45))',
    ].join(';');
    el.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" xmlns="http://www.w3.org/2000/svg">
      <path d="M4 2 L4 19 L8.8 14.6 L12.3 21.2 L15 19.8 L11.5 13.2 L18 13.2 Z"
            fill="#ffffff" stroke="#0d1117" stroke-width="1.6" stroke-linejoin="round"/>
    </svg>`;
    document.body.appendChild(el);
    window.__demoCursorPos = { x: 960, y: 540 };
  });
}

async function setCursor(page, x, y, visible = true, pressed = false) {
  await page.evaluate(({ x, y, visible, pressed }) => {
    const el = document.getElementById('demo-cursor');
    if (!el) return;
    window.__demoCursorPos = { x, y };
    el.style.opacity = visible ? '1' : '0';
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${pressed ? 0.86 : 1})`;
  }, { x, y, visible, pressed });
}

async function hideCursor(page) {
  await page.evaluate(() => {
    const el = document.getElementById('demo-cursor');
    if (el) el.style.opacity = '0';
  });
}

async function getTargetCenter(page, selector) {
  const loc = page.locator(selector).first();
  await loc.waitFor({ state: 'visible', timeout: 15000 });
  const box = await loc.boundingBox();
  if (!box) throw new Error(`Target not visible for cursor glide: ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, loc };
}

class Recorder {
  constructor(page, cdp, dryDir) {
    this.page = page;
    this.cdp = cdp;
    this.dryDir = dryDir;
    this.totalFrames = 0;
    this.beatFrames = {};
    this.beatSessionFrames = {};
    this.governorSamples = {};
    this.drySamples = [];
    this.frameBookmarks = {};
    this.ffmpeg = null;
    this.ffmpegDone = null;
    if (MODE_DRY) {
      if (IS_FULL_DEMO && fs.existsSync(dryDir)) {
        fs.rmSync(dryDir, { recursive: true, force: true });
      }
      fs.mkdirSync(dryDir, { recursive: true });
    }
  }

  startEncode(mp4Path) {
    const ffmpegBin = findBin('ffmpeg');
    const ffArgs = [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(FPS),
      '-i', 'pipe:0',
      '-vf', 'scale=in_range=pc:out_range=tv,format=yuv420p',
      '-c:v', 'libx264',
      '-profile:v', 'high',
      '-level:v', '4.2',
      '-preset', 'medium',
      '-crf', '18',
      '-maxrate', '16M',
      '-bufsize', '32M',
      '-pix_fmt', 'yuv420p',
      '-color_range', 'tv',
      '-colorspace', 'bt709',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-r', String(FPS),
      '-vsync', 'cfr',
      '-video_track_timescale', '60000',
      '-movflags', '+faststart',
      '-an',
      mp4Path,
    ];
    this.ffmpeg = spawn(ffmpegBin, ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderrBuf = '';
    this.ffmpeg.stderr.on('data', (d) => { stderrBuf += d.toString(); });
    this.ffmpegDone = new Promise((resolve, reject) => {
      this.ffmpeg.on('error', reject);
      this.ffmpeg.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited ${code}:\n${stderrBuf.slice(-2000)}`));
      });
    });
  }

  async writeFrame() {
    if (!MODE_ENCODE) {
      this.totalFrames++;
      return;
    }
    const { data } = await this.cdp.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 95,
      fromSurface: true,
    });
    const buf = Buffer.from(data, 'base64');
    if (!this.ffmpeg.stdin.write(buf)) {
      await new Promise((r) => this.ffmpeg.stdin.once('drain', r));
    }
    this.totalFrames++;
  }

  async saveDrySample(name) {
    if (!MODE_DRY) return;
    const outPath = path.join(this.dryDir, `${name}.png`);
    await this.page.screenshot({ path: outPath, type: 'png' });
    this.drySamples.push(path.relative(ROOT, outPath));
  }

  addBeatFrame(beatName) {
    this.beatFrames[beatName] = (this.beatFrames[beatName] || 0) + 1;
  }

  async recordMenuSegment(beatName, frames, { onFrame = null, sampleAt = [] } = {}) {
    const sampleMap = new Map(sampleAt);
    for (let i = 0; i < frames; i++) {
      if (onFrame) await onFrame(i);
      if (sampleMap.has(i)) this.frameBookmarks[sampleMap.get(i)] = this.totalFrames;
      if (MODE_ENCODE) {
        await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
        await this.writeFrame();
      } else {
        if (sampleMap.has(i)) {
          await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          await this.saveDrySample(sampleMap.get(i));
        } else if (i % 6 === 0) {
          await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
        }
        this.totalFrames++;
      }
      this.addBeatFrame(beatName);
    }
  }

  async recordSessionSegment(beatName, frames, { onFrame = null, afterTick = null, sampleAt = [] } = {}) {
    await lockHighQualityNoGovernor(this.page, `${beatName}:segStart`);
    const sampleMap = new Map(sampleAt);
    if (!this.governorSamples[beatName]) this.governorSamples[beatName] = [];
    for (let i = 0; i < frames; i++) {
      if (onFrame) await onFrame(i);
      await this.page.evaluate((dt) => {
        if (typeof window.advanceTime === 'function') {
          window.advanceTime(dt);
        }
      }, DT_MS);
      if (afterTick) await afterTick(i);
      const bsf = this.beatSessionFrames[beatName] || 0;
      if (i === 0 || bsf % 30 === 0 || i === frames - 1) {
        const gSample = await sampleGovernorAndAssert(this.page, beatName, bsf, this.totalFrames);
        this.governorSamples[beatName].push(gSample);
      }
      if (sampleMap.has(i)) this.frameBookmarks[sampleMap.get(i)] = this.totalFrames;
      if (MODE_ENCODE) {
        await this.writeFrame();
      } else {
        if (sampleMap.has(i)) {
          if (!afterTick) {
            await this.page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
          }
          await this.saveDrySample(sampleMap.get(i));
        }
        this.totalFrames++;
      }
      this.beatSessionFrames[beatName] = bsf + 1;
      this.addBeatFrame(beatName);
    }
  }

  summarizeGovernor() {
    const out = {};
    for (const [beat, arr] of Object.entries(this.governorSamples)) {
      if (!arr || !arr.length) continue;
      const tiers = [...new Set(arr.map((s) => s.tier))];
      const minScale = Math.min(...arr.map((s) => s.renderScale));
      const maxScale = Math.max(...arr.map((s) => s.renderScale));
      const postScales = arr.map((s) => s.postRenderScale).filter((v) => v != null);
      const minPostScale = postScales.length ? Math.min(...postScales) : null;
      const maxShed = Math.max(...arr.map((s) => s.shedLevel));
      const maxDrops = Math.max(...arr.map((s) => s.tierDrops));
      const minW = Math.min(...arr.map((s) => s.drawSize[0]));
      const minH = Math.min(...arr.map((s) => s.drawSize[1]));
      const maxW = Math.max(...arr.map((s) => s.drawSize[0]));
      const maxH = Math.max(...arr.map((s) => s.drawSize[1]));
      const postSizes = arr.map((s) => s.postRenderSize).filter((v) => Array.isArray(v));
      const minPostW = postSizes.length ? Math.min(...postSizes.map((s) => s[0])) : null;
      const minPostH = postSizes.length ? Math.min(...postSizes.map((s) => s[1])) : null;
      const msaaVals = [...new Set(arr.map((s) => s.msaa).filter((v) => v != null))];
      out[beat] = {
        mode: arr[0].mode,
        sessionFrames: this.beatSessionFrames[beat] || 0,
        samples: arr.length,
        tiers,
        governorEnabledAny: arr.some((s) => s.enabled !== false),
        minRenderScale: Number(minScale.toFixed(4)),
        maxRenderScale: Number(maxScale.toFixed(4)),
        minPostRenderScale: minPostScale != null ? Number(minPostScale.toFixed(4)) : null,
        maxShedLevel: maxShed,
        maxTierDrops: maxDrops,
        minDrawSize: `${minW}x${minH}`,
        maxDrawSize: `${maxW}x${maxH}`,
        minPostRenderSize: minPostW != null ? `${minPostW}x${minPostH}` : null,
        msaa: msaaVals,
      };
    }
    return out;
  }

  async glideAndClick(beatName, selector, moveFrames, { isSession = false, clickHoldFrames = 6, sampleBeforeClick = null } = {}) {
    const target = await getTargetCenter(this.page, selector);
    const start = await this.page.evaluate(() => window.__demoCursorPos || { x: 960, y: 540 });
    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

    const step = async (i, total) => {
      const t = total <= 1 ? 1 : ease(i / (total - 1));
      const x = start.x + (target.x - start.x) * t;
      const y = start.y + (target.y - start.y) * t;
      await setCursor(this.page, x, y, true, false);
      if (i === Math.floor(total / 2) || i === total - 1) {
        await this.page.mouse.move(x, y);
      }
    };

    const sampleList = sampleBeforeClick ? [[Math.max(0, moveFrames - 2), sampleBeforeClick]] : [];
    if (isSession) {
      await this.recordSessionSegment(beatName, moveFrames, {
        onFrame: (i) => step(i, moveFrames),
        sampleAt: sampleList,
      });
    } else {
      await this.recordMenuSegment(beatName, moveFrames, {
        onFrame: (i) => step(i, moveFrames),
        sampleAt: sampleList,
      });
    }

    await setCursor(this.page, target.x, target.y, true, true);
    await target.loc.click();
    if (isSession) {
      await this.recordSessionSegment(beatName, clickHoldFrames, {
        onFrame: (i) => {
          if (i === 2) return setCursor(this.page, target.x, target.y, true, false);
        },
      });
    } else {
      await this.recordMenuSegment(beatName, clickHoldFrames, {
        onFrame: (i) => {
          if (i === 2) return setCursor(this.page, target.x, target.y, true, false);
        },
      });
    }
  }

  async finishEncode() {
    if (!this.ffmpeg) return;
    this.ffmpeg.stdin.end();
    await this.ffmpegDone;
  }
}

// Create or bootstrap a clean 2026 Scuderia Ferrari HP career (for solo-beat runs)
async function bootstrapFerrariCareer(page, { signPerplexity = false, placeCarSlots = false } = {}) {
  await page.evaluate(async ({ signPerplexity, placeCarSlots }) => {
    const g = window.__game;
    if (!g || !g.game || !g.career) throw new Error('window.__game not ready');
    const C = await import('/js/mgr/commercial.js');
    const st = g.game.newGame({
      manager: { name: 'Alex Mercer' },
      teamId: 'ferrari',
      settings: { quality: 'high', sound: false, driveMode: true },
    });
    // Free Shell's sidepod contract lock in demo career setup so Perplexity can be placed on Ferrari's sidepod
    // directly through the real Livery screen UI (matching out/livery_engineer/sheets/ferrari-career-signed.png).
    const shellDeal = (st.teams.ferrari.sponsors || []).find((d) => d.brand === 'shell');
    if (shellDeal && Array.isArray(shellDeal.slots)) {
      shellDeal.slots = shellDeal.slots.filter((s) => s !== 'sidepod');
    }
    if (signPerplexity) {
      const talks = C.openTalks(st, 'perplexity');
      if (talks && talks.ask) {
        talks.status = 'accepted';
        talks.agreed = talks.ask;
        C.sign(st, talks);
      }
    }
    if (placeCarSlots) {
      for (const sl of ['sidepod', 'nose', 'frontWing', 'sidepodTop', 'wheelCover', 'haloFront']) {
        C.assignSlot(st, sl, 'perplexity');
      }
    }
    g.career.begin(st);
  }, { signPerplexity, placeCarSlots });
  await settleAnimations(page, 250);
  await initCursor(page);
}

// Advance the active 2026 Ferrari + Perplexity career cleanly to a target circuit Race ready (default: Silverstone)
async function prepareFerrariSilverstoneRace(page, { dryOnly = false, circuitId = 'silverstone', poleHamilton = true } = {}) {
  const info = await page.evaluate(({ dryOnly, weatherKey, circuitId, poleHamilton }) => {
    const g = window.__game;
    const st = g && g.state;
    if (!st) throw new Error('Active Ferrari career state missing');
    st.settings = st.settings || {};
    st.settings.quality = 'high';
    st.settings.sound = false;
    st.settings.driveMode = true;
    const roundIdx = st.calendar.findIndex((r) => r.circuit === circuitId);
    if (roundIdx < 0) throw new Error(`Circuit ${circuitId} not found in 2026 calendar`);
    st.round = roundIdx;
    st.date = st.calendar[roundIdx].date;
    st.phase = 'season';
    st.weekend = null;
    g.game.startWeekend(st);
    if (st.weekend && st.weekend.weather) {
      if (dryOnly) {
        st.weekend.weather.race = 'dry';
        st.weekend.weather.unsettled = false;
      } else {
        st.weekend.weather.v = 2;
        st.weekend.weather.key = weatherKey;
        st.weekend.weather.chance = 0.45;
        st.weekend.weather.unsettled = true;
        st.weekend.weather.race = 'arriving';
      }
    }
    const wk = g.game.weekend(st);
    for (const s of wk.sessions) {
      if (s.id !== 'race') g.game.simSession(st, s.id);
    }
    // Guarantee Hamilton #44 starts P1 (Pole Position) for consistent Hero Shot C1 grid framing
    // Note: sessionConfig() reads st.weekend.sessions (not the g.game.weekend(st) copy).
    if (poleHamilton && st.weekend && Array.isArray(st.weekend.sessions)) {
      const qSes = st.weekend.sessions.find((s) => s.id === 'quali');
      const cls = qSes && qSes.result && qSes.result.classification;
      if (Array.isArray(cls) && cls.length > 1) {
        const hamIdx = cls.findIndex((r) => r.driverId === 'hamilton');
        if (hamIdx > 0) {
          const pole = cls[0];
          const ham = cls[hamIdx];
          const pPos = pole.pos, pGrid = pole.grid;
          pole.pos = ham.pos; pole.grid = ham.grid;
          ham.pos = pPos; ham.grid = pGrid;
          cls[0] = ham;
          cls[hamIdx] = pole;
        }
      }
    }
    const cfg = g.game.sessionConfig(st, 'race');
    const fer = st.teams.ferrari;
    const pplxSlots = Object.entries((fer && fer.livery && fer.livery.slots) || {})
      .filter(([, b]) => b === 'perplexity')
      .map(([k]) => k);
    return {
      teamId: st.teamId,
      drivers: fer && fer.drivers,
      circuit: cfg && cfg.circuitId,
      laps: cfg && cfg.laps,
      gridP1: cfg && cfg.grid && cfg.grid[0],
      pplxSlots,
    };
  }, { dryOnly, weatherKey: DEMO_WEATHER_KEY, circuitId, poleHamilton });
  if (info.teamId !== 'ferrari' || !info.drivers || !info.drivers.includes('hamilton')) {
    throw new Error(`Expected Ferrari + Hamilton career at ${circuitId}, got: ${JSON.stringify(info)}`);
  }
  return info;
}

async function fastForwardRaceUntil(page, predicateExpr, { maxSimSec = 1800, chunkMs = 250, speed = 8 } = {}) {
  return page.evaluate(({ predicateExpr, maxSimSec, chunkMs, speed }) => {
    const fm = window.__fm;
    if (!fm || !fm.race || !fm.api) throw new Error('Watched race session missing');
    const fn = new Function('snap', 'race', `return (${predicateExpr});`);
    const prevSpeed = fm.speed || 1;
    fm.api.setSpeed(speed);
    window.__skipRender = true;
    let elapsed = 0;
    let hit = false;
    try {
      while (elapsed < maxSimSec) {
        const snap = fm.race.snapshot();
        if (fn(snap, fm.race)) { hit = true; break; }
        window.advanceTime(chunkMs);
        elapsed += (chunkMs / 1000) * speed;
        if (snap.phase === 'finished' || fm.race.done) break;
      }
    } finally {
      window.__skipRender = false;
      fm.api.setSpeed(prevSpeed);
      window.advanceTime(16.6667);
    }
    const finalSnap = fm.race.snapshot();
    return {
      hit,
      lap: finalSnap.lap,
      t: Math.round(finalSnap.t),
      rain: finalSnap.weather ? finalSnap.weather.rain : 0,
      wet: finalSnap.weather ? finalSnap.weather.wetness : 0,
      finished: finalSnap.phase === 'finished' || !!fm.race.done,
      flag: finalSnap.flag,
      sc: !!finalSnap.sc,
    };
  }, { predicateExpr, maxSimSec, chunkMs, speed });
}

function verifyMp4(mp4Path, expectedFrames = 3600) {
  const probeBin = findBin('ffprobe');
  const raw = execFileSync(probeBin, [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,profile,width,height,r_frame_rate,avg_frame_rate,nb_frames,duration,pix_fmt',
    '-show_entries', 'format=duration,size,bit_rate',
    '-of', 'json',
    mp4Path,
  ], { encoding: 'utf8' });
  const parsed = JSON.parse(raw);
  const v = (parsed.streams && parsed.streams[0]) || {};
  const f = parsed.format || {};

  const ptsOut = execFileSync(probeBin, [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'packet=pts_time,duration_time',
    '-of', 'csv=p=0',
    mp4Path,
  ], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);

  // H.264 High profile uses B-frames so packets are stored in decode (DTS) order; sort by PTS into presentation order.
  const ptsSorted = ptsOut
    .map((line) => Number(line.split(',')[0]))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  let nonNominal = 0;
  let dupPts = 0;
  for (let i = 1; i < ptsSorted.length; i++) {
    const dt = ptsSorted[i] - ptsSorted[i - 1];
    if (dt <= 0.0005) dupPts++;
    if (Math.abs(dt - 1 / FPS) > 0.0025) nonNominal++;
  }

  let vfrLine = '';
  try {
    const ffmpegBin = findBin('ffmpeg');
    const vfrRes = spawnSync(ffmpegBin, ['-i', mp4Path, '-vf', 'vfrdet', '-an', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = /VFR:[^\r\n]+/.exec(vfrRes.stderr || '');
    vfrLine = m ? m[0].trim() : '';
  } catch { /* best effort */ }

  const dur = Number(f.duration || v.duration || 0);
  const nb = Number(v.nb_frames || ptsSorted.length);
  const expectedDur = expectedFrames / FPS;
  return {
    width: Number(v.width),
    height: Number(v.height),
    codec: v.codec_name,
    profile: v.profile,
    pix_fmt: v.pix_fmt,
    r_frame_rate: v.r_frame_rate,
    avg_frame_rate: v.avg_frame_rate,
    nb_frames: nb,
    expected_frames: expectedFrames,
    duration_sec: Number(dur.toFixed(3)),
    size_mb: Number((Number(f.size || 0) / (1024 * 1024)).toFixed(2)),
    dup_pts: dupPts,
    non_nominal_intervals: nonNominal,
    vfrdet: vfrLine,
    pass: (
      Number(v.width) === WIDTH &&
      Number(v.height) === HEIGHT &&
      v.codec_name === 'h264' &&
      v.profile === 'High' &&
      v.pix_fmt === 'yuv420p' &&
      v.r_frame_rate === '60/1' &&
      v.avg_frame_rate === '60/1' &&
      nb === expectedFrames &&
      Math.abs(dur - expectedDur) <= 0.25 &&
      dupPts === 0 &&
      nonNominal === 0
    ),
  };
}

function extractFrameStill(mp4Path, frameIdx, outPath) {
  const ffmpegBin = findBin('ffmpeg');
  execFileSync(ffmpegBin, [
    '-y',
    '-v', 'error',
    '-i', mp4Path,
    '-vf', `select=eq(n\\,${frameIdx})`,
    '-frames:v', '1',
    '-vsync', 'vfr',
    '-q:v', '2',
    outPath,
  ]);
}

function buildReviewArtifacts(mp4Path, bookmarks, totalFrames, { fullDemo = true } = {}) {
  const ffmpegBin = findBin('ffmpeg');
  const stills = {};
  if (!fullDemo) {
    const recheckSpecs = [
      ['recheck_tcam.jpg', '10a_heroC2_drive_tcam_ham44_crown'],
      ['recheck_cockpit.jpg', '10c_drive_cockpit_driving_layout'],
    ];
    for (const [filename, key] of recheckSpecs) {
      if (Number.isInteger(bookmarks[key])) {
        const frameIdx = bookmarks[key];
        const outPath = path.join(OUT_DIR, filename);
        extractFrameStill(mp4Path, frameIdx, outPath);
        stills[filename] = { frame: frameIdx, sec: Number((frameIdx / FPS).toFixed(2)), path: path.relative(ROOT, outPath) };
      }
    }
    return { contactSheets: [], stills };
  }

  // Generate 1 fps JPEG contact sheets (<= 36 tiles per sheet, guaranteed < 1 MB per sheet)
  const totalSec = Math.max(1, Math.round(totalFrames / FPS));
  const PER_SHEET = 36;
  const cols = 6;
  const contactSheets = [];
  for (let s0 = 0, idx = 1; s0 < totalSec; s0 += PER_SHEET, idx++) {
    const s1 = Math.min(totalSec - 1, s0 + PER_SHEET - 1);
    const count = s1 - s0 + 1;
    const rows = Math.ceil(count / cols);
    const sheetName = `contact-sheet-${String(idx).padStart(2, '0')}.jpg`;
    const sheetPath = path.join(OUT_DIR, sheetName);
    let bytes = Infinity;
    let chosenQ = 4;
    for (const q of [4, 5, 6, 8, 10]) {
      execFileSync(ffmpegBin, [
        '-y',
        '-v', 'error',
        '-i', mp4Path,
        '-vf', `fps=1,select='between(n\\,${s0}\\,${s1})',setpts=N/TB,scale=320:180:flags=lanczos,tile=${cols}x${rows}`,
        '-frames:v', '1',
        '-q:v', String(q),
        sheetPath,
      ]);
      bytes = fs.statSync(sheetPath).size;
      chosenQ = q;
      if (bytes < 980 * 1024) break;
    }
    if (bytes >= 1024 * 1024) {
      throw new Error(`Contact sheet ${sheetName} exceeded 1 MB (${bytes} bytes)`);
    }
    contactSheets.push({
      path: path.relative(ROOT, sheetPath),
      fromSec: s0,
      toSec: s1,
      tiles: count,
      grid: `${cols}x${rows}`,
      q: chosenQ,
      bytes,
    });
  }

  // Extract full-size 1920x1080 hero stills straight from the final MP4 at exact recorded bookmark frames
  const stillSpecs = [
    ['still_hero_a_helmet.jpg', '03a_heroA_hamilton_helmet_crown1'],
    ['still_hero_a_driver_drag.jpg', '03d_heroA_driver_drag_mid'],
    ['still_hero_b_side.jpg', '04c_heroB_cad_ferrari44_side'],
    ['still_pit_stop.jpg', '06c_ham44_pit_tyre_change'],
    ['still_wet_reflection.jpg', '07b_heavy_rain_wet_mirror2'],
    ['still_night_tv.jpg', '08a_night_marinabay_tv1'],
    ['still_night_heli.jpg', '08c_night_marinabay_heli1'],
    ['still_spa_chase.jpg', '09b_spa_day_chase2'],
    ['still_spa_tv.jpg', '09c_spa_day_tv1'],
    ['still_cockpit_hands.jpg', '10c_drive_cockpit_driving_layout'],
  ];
  for (const [filename, key] of stillSpecs) {
    if (!Number.isInteger(bookmarks[key])) continue;
    const frameIdx = bookmarks[key];
    const outPath = path.join(OUT_DIR, filename);
    extractFrameStill(mp4Path, frameIdx, outPath);
    stills[filename] = { frame: frameIdx, sec: Number((frameIdx / FPS).toFixed(2)), path: path.relative(ROOT, outPath) };
  }
  return { contactSheets, stills };
}

async function run() {
  const tStart = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const dryDir = path.join(OUT_DIR, 'dryrun');
  const mp4Path = path.join(OUT_DIR, IS_FULL_DEMO ? 'f1m26_demo_final_silent.mp4' : `subset-beats-${BEAT_TAG}.mp4`);

  let srv = null;
  let baseUrl = EXT_URL;
  if (!baseUrl) {
    srv = await startStaticServer();
    baseUrl = srv.url;
  }

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: [
      '--use-angle=gl-egl',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--hide-scrollbars',
      `--window-size=${WIDTH},${HEIGHT}`,
    ],
  });

  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const guards = attachGuards(page);
  const rec = new Recorder(page, cdp, dryDir);

  if (MODE_ENCODE) {
    rec.startEncode(mp4Path);
  }

  const beatMeta = {};
  const wantBeat = (n) => ONLY_BEATS === null || ONLY_BEATS.has(n);

  try {
    // ------------------------------------------------------------------
    // BEAT 1 (0:00.0-0:04.0, 240f): Title screen + settled CAD Ferrari SF-26 showroom
    // ------------------------------------------------------------------
    if (wantBeat(1) || wantBeat(2)) {
      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForSelector('button:has-text("New career")', { timeout: 20000 });
      await settleShowroom(page, 600);
      await initCursor(page);
      const b1Showroom = await assertShowroom3D(page, 'Beat 1 Title Showroom');

      if (wantBeat(1)) {
        await hideCursor(page);
        await rec.recordMenuSegment('beat1', 186, {
          sampleAt: [[15, '01a_title_showroom'], [155, '01b_title_turntable']],
        });
        await rec.glideAndClick('beat1', 'button:has-text("New career")', 48, {
          clickHoldFrames: 6,
          sampleBeforeClick: '01c_title_click_newcareer',
        });
        beatMeta.beat1 = { frames: rec.beatFrames.beat1, showroom: b1Showroom };
        guards.assertClean('Beat 1');
        console.log(`[demo] Beat 1 ok (${rec.beatFrames.beat1}f) showroom=${JSON.stringify(b1Showroom)}`);
      } else {
        await page.locator('button:has-text("New career")').first().click();
      }
    }

    // ------------------------------------------------------------------
    // BEAT 2 (0:04.5-0:08.5, 240f): Pick Scuderia Ferrari HP -> Hub -> Sign Perplexity
    // ------------------------------------------------------------------
    if (wantBeat(2)) {
      await page.waitForSelector('button:has-text("Choose a team")', { timeout: 15000 });
      await settleAnimations(page, 200);
      const nameInput = page.locator('input[type="text"], input:not([type])').first();
      if (await nameInput.count()) {
        await nameInput.fill('Alex Mercer');
      }
      await rec.recordMenuSegment('beat2', 12, { sampleAt: [[6, '02a_newcareer_name']] });
      await rec.glideAndClick('beat2', 'button:has-text("Choose a team")', 18, { clickHoldFrames: 6 });

      await page.waitForSelector('button.ng-team[data-team="ferrari"]', { timeout: 15000 });
      await settleAnimations(page, 200);
      await rec.glideAndClick('beat2', 'button.ng-team[data-team="ferrari"]', 22, { clickHoldFrames: 6 });
      await settleShowroom(page, 200);
      const b2Fer = await assertShowroom3D(page, 'Beat 2 Ferrari Showroom');
      await rec.recordMenuSegment('beat2', 34, { sampleAt: [[24, '02b_team_ferrari_3d']] });

      await rec.glideAndClick('beat2', 'button:has-text("Career settings")', 18, { clickHoldFrames: 6 });
      // Off-camera: complete Start career & enable Drive mode + unlock Shell's sidepod guarantee for demo placement
      await page.waitForSelector('button:has-text("Start career")', { timeout: 15000 });
      await settleAnimations(page, 120);
      await page.locator('button:has-text("Start career")').first().click();
      await page.waitForFunction(() => !!(window.__game && window.__game.state && document.querySelector('[data-screen="hub"]')), { timeout: 20000 });
      await page.evaluate(() => {
        const st = window.__game && window.__game.state;
        if (!st) throw new Error('Ferrari career did not start');
        st.settings = st.settings || {};
        st.settings.quality = 'high';
        st.settings.sound = false;
        st.settings.driveMode = true;
        const shellDeal = (st.teams.ferrari.sponsors || []).find((d) => d.brand === 'shell');
        if (shellDeal && Array.isArray(shellDeal.slots)) {
          shellDeal.slots = shellDeal.slots.filter((s) => s !== 'sidepod');
        }
      });
      await settleShowroom(page, 400);
      await initCursor(page);
      const b2Hub = await assertShowroom3D(page, 'Beat 2 Ferrari Hub Showroom');
      await hideCursor(page);
      await rec.recordMenuSegment('beat2', 34, { sampleAt: [[20, '02c_ferrari_hub']] });

      // Open Partners -> Market -> Perplexity talks modal off-camera so the clean term sheet appears on screen
      await page.evaluate(() => window.__shell.nav('sponsors', { tab: 'market' }));
      await page.waitForSelector('.sponsors-search input', { timeout: 15000 });
      await page.locator('.sponsors-search input').first().fill('Perplexity');
      await page.waitForSelector('.sponsors-mt tr:has-text("Perplexity") button', { timeout: 10000 });
      await page.locator('.sponsors-mt tr:has-text("Perplexity") button').first().click();
      await page.waitForSelector('.sponsors-ts-foot button:has-text("Propose"), button:has-text("Accept these terms")', { timeout: 10000 });
      await settleAnimations(page, 200);

      // Show Perplexity's $21M Principal offer -> click Propose (or Accept) -> click Sign the deal!
      await rec.recordMenuSegment('beat2', 28, { sampleAt: [[14, '02d_sign_perplexity_terms']] });
      await rec.glideAndClick('beat2', '.sponsors-ts-foot button:has-text("Propose"), button:has-text("Accept these terms")', 22, { clickHoldFrames: 6 });
      await page.waitForSelector('button:has-text("Sign the deal")', { timeout: 10000 });
      await settleAnimations(page, 120);
      await rec.glideAndClick('beat2', 'button:has-text("Sign the deal")', 22, {
        clickHoldFrames: 6,
        sampleBeforeClick: '02e_sign_perplexity_confirm',
      });
      await settleAnimations(page, 200);

      const signedCheck = await page.evaluate(() => {
        const st = window.__game && window.__game.state;
        const deals = (st && st.teams && st.teams.ferrari && st.teams.ferrari.sponsors) || [];
        const d = deals.find((x) => x.brand === 'perplexity');
        return { ok: !!d, teamId: st && st.teamId, deal: d ? { tier: d.tier, value: d.value, slots: d.slots } : null };
      });
      if (!signedCheck.ok) {
        throw new Error(`Beat 2 Perplexity deal not signed: ${JSON.stringify(signedCheck)}`);
      }
      beatMeta.beat2 = { frames: rec.beatFrames.beat2, ferrari: b2Fer, hub: b2Hub, signedCheck };
      guards.assertClean('Beat 2');
      console.log(`[demo] Beat 2 ok (${rec.beatFrames.beat2}f) deal=${JSON.stringify(signedCheck.deal)}`);
    }

    // ------------------------------------------------------------------
    // BEAT 3 (0:08.0-0:13.5, 330f): Hero Shot A — Hamilton #44 Helmet Crown + Interactive 3D Driver View Dragged
    // ------------------------------------------------------------------
    if (wantBeat(3)) {
      if (!wantBeat(2)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: false });
      }
      // Open Livery screen -> Helmet -> HAM (#44) -> Top (helmet-top)
      await page.evaluate(() => window.__shell.nav('livery'));
      await page.waitForSelector('.livery-sw-main button:has-text("Helmet")', { timeout: 15000 });
      await page.locator('.livery-sw-main button:has-text("Helmet")').first().click();
      await page.waitForSelector('.livery-sub [aria-label="Driver"] button:has-text("HAM")', { timeout: 10000 });
      await page.locator('.livery-sub [aria-label="Driver"] button:has-text("HAM")').first().click();
      await page.locator('.livery-sub [aria-label="Angle"] button:has-text("Top")').first().click();
      await settleShowroom(page, 450);

      const b3Crown = await assertHamiltonHelmetCrownPainted(page, 'Beat 3 Hero Shot A1 Hamilton Helmet Crown');
      await hideCursor(page);

      // 2.30s (138f): Hero Shot A1 (mandatory) — Hamilton helmet crown close-up with Perplexity logo upright & legible
      await rec.recordMenuSegment('beat3', 138, {
        sampleAt: [[20, '03a_heroA_hamilton_helmet_crown1'], [110, '03b_heroA_hamilton_helmet_crown2']],
      });

      // Click Driver view -> full interactive 3D standing Hamilton figure (Ferrari suit, gloves, yellow/Perplexity helmet)
      await rec.glideAndClick('beat3', '.livery-sw-main button:has-text("Driver")', 18, { clickHoldFrames: 6 });
      const b3Figure = await assertStandingDriver3D(page, 'Beat 3 Hero Shot A2 Interactive 3D Driver');
      const heroBox = b3Figure.heroBox;
      const dragStartX = heroBox.x + Math.round(heroBox.w * 0.38);
      const dragEndX = heroBox.x + Math.round(heroBox.w * 0.72);
      const dragY = heroBox.y + Math.round(heroBox.h * 0.48);
      const dragStartPos = await page.evaluate(() => window.__demoCursorPos || { x: 960, y: 540 });
      let dragDown = false;
      const easeInOut = (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);

      // 2.40s (144f): Interactive 3D Driver view dragged cleanly across .livery-hero (12f front hold + 12f cursor glide + 108f live orbit drag + 12f settle hold)
      try {
        await rec.recordMenuSegment('beat3', 144, {
          onFrame: async (i) => {
            if (i < 12) {
              if (i === 0) await hideCursor(page);
              return;
            }
            if (i < 24) {
              const u = easeInOut((i - 12) / 11);
              const x = dragStartPos.x + (dragStartX - dragStartPos.x) * u;
              const y = dragStartPos.y + (dragY - dragStartPos.y) * u;
              await setCursor(page, x, y, true, false);
              if (i === 23) await page.mouse.move(x, y);
              return;
            }
            if (i === 24) {
              await page.mouse.move(dragStartX, dragY);
              await page.mouse.down();
              dragDown = true;
              await setCursor(page, dragStartX, dragY, true, true);
              return;
            }
            if (i > 24 && i < 132) {
              const u = easeInOut((i - 24) / 107);
              const x = dragStartX + (dragEndX - dragStartX) * u;
              const y = dragY - 18 * Math.sin(Math.PI * u);
              await page.mouse.move(x, y);
              await setCursor(page, x, y, true, true);
              if (MODE_DRY && i % 6 !== 0) {
                await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
              }
              return;
            }
            if (i === 132) {
              if (dragDown) {
                await page.mouse.up();
                dragDown = false;
              }
              await setCursor(page, dragEndX, dragY, true, false);
            }
          },
          sampleAt: [
            [6, '03c_heroA_driver_front'],
            [76, '03d_heroA_driver_drag_mid'],
            [136, '03e_heroA_driver_drag_end'],
          ],
        });
      } finally {
        if (dragDown) {
          await page.mouse.up().catch(() => {});
          dragDown = false;
        }
      }

      const b3DragPose = await page.evaluate(() => {
        const inst = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
        const p = inst && typeof inst.pose === 'function' ? inst.pose() : null;
        return p && p.cur ? { az: Number(p.cur.az.toFixed(1)), el: Number(p.cur.el.toFixed(1)) } : null;
      });
      const azDelta = b3DragPose && b3Figure.az != null ? Math.abs(b3DragPose.az - b3Figure.az) : 0;
      if (!b3DragPose || azDelta < 30) {
        throw new Error(`Beat 3 interactive 3D Driver drag did not orbit enough: before=${b3Figure.az} after=${b3DragPose && b3DragPose.az} delta=${azDelta}`);
      }

      // Click Car view (persists view.drv = HAM #44!)
      await rec.glideAndClick('beat3', '.livery-sw-main button:has-text("Car")', 18, { clickHoldFrames: 6 });
      await settleShowroom(page, 250);

      beatMeta.beat3 = {
        frames: rec.beatFrames.beat3,
        helmetCrown: b3Crown,
        standingFigure: b3Figure,
        driverDrag: { azBefore: b3Figure.az, azAfter: b3DragPose.az, azDelta: Number(azDelta.toFixed(1)) },
      };
      guards.assertClean('Beat 3');
      console.log(`[demo] Beat 3 ok (${rec.beatFrames.beat3}f) crown=${b3Crown.crown} darkInkPx=${b3Crown.darkInkPx} driverDragDelta=${azDelta.toFixed(1)}deg`);
    }

    // ------------------------------------------------------------------
    // BEAT 4 (0:13.5-0:19.5, 360f): Hero Shot B — Place Perplexity on Ferrari #44 + CAD Showcase
    // ------------------------------------------------------------------
    if (wantBeat(4)) {
      if (!wantBeat(3)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: false });
        await page.evaluate(() => window.__shell.nav('livery'));
        await page.waitForSelector('.livery-sw-main button:has-text("Helmet")', { timeout: 15000 });
        // Switch active driver to HAM #44 so the Car view shows #44!
        await page.locator('.livery-sw-main button:has-text("Helmet")').first().click();
        await page.locator('.livery-sub [aria-label="Driver"] button:has-text("HAM")').first().click();
        await page.locator('.livery-sw-main button:has-text("Car")').first().click();
        await settleShowroom(page, 350);
      }

      // Click Sidepod slot -> click Perplexity tile so the live 3D CAD Ferrari #44 repaints in place!
      await page.waitForSelector('.livery-slot[data-slot="sidepod"]', { timeout: 15000 });
      await page.locator('.livery-slot[data-slot="sidepod"]').first().scrollIntoViewIfNeeded();
      await rec.glideAndClick('beat4', '.livery-slot[data-slot="sidepod"]', 22, { clickHoldFrames: 6 });
      await page.waitForSelector('.livery-tile:has-text("Perplexity")', { timeout: 10000 });
      await page.locator('.livery-tile:has-text("Perplexity")').first().scrollIntoViewIfNeeded();
      await rec.glideAndClick('beat4', '.livery-tile:has-text("Perplexity")', 22, {
        clickHoldFrames: 6,
        sampleBeforeClick: '04a_livery_place_perplexity_sidepod',
      });

      // Also place Perplexity on nose, frontWing, sidepodTop, wheelCover, and haloFront (matching ferrari-career-signed)
      await page.evaluate(async () => {
        const C = await import('/js/mgr/commercial.js');
        const G = await import('/js/mgr/game.js');
        const st = window.__game && window.__game.state;
        for (const sl of ['nose', 'frontWing', 'sidepodTop', 'wheelCover', 'haloFront']) {
          C.assignSlot(st, sl, 'perplexity');
        }
        const tv = G.teamVisual(st, 'ferrari');
        window.__shell.showroom.show({ team: tv, teamId: 'ferrari', driverId: 'hamilton', view: 'car' });
      });
      // Sync livery.js internal angle state back to 'car' (Front 3/4) after clicking sidepod slot (which set view.ang.car='side')
      await page.locator('.livery-sub [aria-label="Angle"] button:has-text("Front")').first().click();
      await settleShowroom(page, 450);

      const b4Atlas = await assertCarAtlasPerplexityPainted(page, 'Beat 4 Hero Shot B Ferrari #44 Perplexity Atlas');
      await hideCursor(page);

      // 1.60s (96f): Front 3/4 CAD Ferrari #44 with Perplexity on sidepod, nose, front wing & wheels
      const b4FrontView = await page.evaluate(() => {
        const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
        const p = sh && typeof sh.pose === 'function' ? sh.pose() : null;
        return p ? { view: p.view, az: Math.round(p.cur.az), el: Math.round(p.cur.el) } : null;
      });
      if (!b4FrontView || b4FrontView.view !== 'car') {
        throw new Error(`Beat 4 Front 3/4 view check failed: ${JSON.stringify(b4FrontView)}`);
      }
      await rec.recordMenuSegment('beat4', 96, {
        sampleAt: [[48, '04b_heroB_cad_ferrari44_front34']],
      });

      // Side profile (28f click + 92f hold = 2.00s): Perplexity clearly readable along the full red sidepod
      await rec.glideAndClick('beat4', '.livery-sub [aria-label="Angle"] button:has-text("Side")', 22, { clickHoldFrames: 6 });
      await hideCursor(page);
      if (MODE_DRY) {
        await page.evaluate(async () => {
          const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
          if (sh && typeof sh.settle === 'function') await sh.settle();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
      }
      const b4SideView = await page.evaluate(() => {
        const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
        const p = sh && typeof sh.pose === 'function' ? sh.pose() : null;
        return p ? { view: p.view, gliding: p.gliding, az: Math.round(p.cur.az), el: Math.round(p.cur.el) } : null;
      });
      if (!b4SideView || b4SideView.view !== 'side') {
        throw new Error(`Beat 4 Side angle switch failed: ${JSON.stringify(b4SideView)}`);
      }
      await rec.recordMenuSegment('beat4', 92, {
        sampleAt: [[60, '04c_heroB_cad_ferrari44_side']],
      });

      // Top overhead view (28f click + 60f hold = 1.47s): Perplexity nose, front wing, sidepod top & Hamilton yellow helmet crown
      await rec.glideAndClick('beat4', '.livery-sub [aria-label="Angle"] button:has-text("Top")', 22, { clickHoldFrames: 6 });
      await hideCursor(page);
      if (MODE_DRY) {
        await page.evaluate(async () => {
          const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
          if (sh && typeof sh.settle === 'function') await sh.settle();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
      }
      const b4TopView = await page.evaluate(() => {
        const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
        const p = sh && typeof sh.pose === 'function' ? sh.pose() : null;
        return p ? { view: p.view, gliding: p.gliding, az: Math.round(p.cur.az), el: Math.round(p.cur.el) } : null;
      });
      if (!b4TopView || b4TopView.view !== 'top') {
        throw new Error(`Beat 4 Top angle switch failed: ${JSON.stringify(b4TopView)}`);
      }
      await rec.recordMenuSegment('beat4', 60, {
        sampleAt: [[45, '04d_heroB_cad_ferrari44_top']],
      });

      beatMeta.beat4 = { frames: rec.beatFrames.beat4, atlas: b4Atlas, sideView: b4SideView, topView: b4TopView };
      guards.assertClean('Beat 4');
      console.log(`[demo] Beat 4 ok (${rec.beatFrames.beat4}f) side=${b4SideView.az}/${b4SideView.el} top=${b4TopView.az}/${b4TopView.el} pplxSlots=${b4Atlas.pplxSlots.join(',')} diffPx=${b4Atlas.diffPxSampled}`);
    }

    // ------------------------------------------------------------------
    // BEAT 5 (0:19.5-0:25.5, 360f): Silverstone Weekend -> Hero C1 Close #44 Grid Dolly (>=35% width) -> Lights Out & Launch
    // ------------------------------------------------------------------
    if (wantBeat(5) || wantBeat(6) || wantBeat(7)) {
      if (!wantBeat(2) && !wantBeat(3) && !wantBeat(4)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: true });
      }
      const silInfo = await prepareFerrariSilverstoneRace(page, { dryOnly: false, circuitId: 'silverstone', poleHamilton: true });
      if (silInfo.gridP1 !== 'hamilton') {
        throw new Error(`Expected Hamilton P1 on Silverstone grid for Hero C1, got: ${JSON.stringify(silInfo)}`);
      }
      await page.evaluate(() => window.__shell.nav('weekend'));
      await page.waitForSelector('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")', { timeout: 15000 });
      await settleAnimations(page, 250);
      await initCursor(page);

      if (wantBeat(5)) {
        await hideCursor(page);
        await rec.recordMenuSegment('beat5', 15, { sampleAt: [[8, '05a_silverstone_weekend']] });
        await rec.glideAndClick('beat5', '.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")', 24, {
          clickHoldFrames: 6,
        });
      } else {
        await page.locator('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")').first().click();
      }

      await page.waitForFunction(() => !!(window.__fm && window.__fm.race && window.__fm.view), { timeout: 30000 });
      await page.waitForSelector('[data-start]', { timeout: 20000 });
      await page.evaluate(() => {
        window.__fm.api.focus('hamilton');
        window.advanceTime(16.6667);
      });
      const b5View = await assertSession3D(page, 'Beat 5 Watched Race Grid');

      if (wantBeat(5)) {
        await hideCursor(page);
        // Fold both driver panels cleanly during Hero C1 grid close-up so #44's sidepod, nose & tyres are unobstructed
        await page.evaluate(() => {
          document.querySelectorAll('.rc-panel').forEach((p) => {
            p.classList.add('is-folded');
            const f = p.querySelector('.rc-pn-fold');
            if (f) f.setAttribute('aria-expanded', 'false');
          });
        });

        // 1.75s (105f): Hero Shot C1 — tight low front-3/4 broadcast dolly on pole-sitter Hamilton #44 on Silverstone grid!
        // Override view.director.update during this hold so live rAF never snaps back to high-wide gridShot().
        // Perplexity sidepod + nose clearly readable, #44 projected screen width asserted >= 35% of frame width!
        const heroC1Widths = [];
        const HERO_C1_FRAMES = 105;
        await page.evaluate(() => {
          const v = window.__fm && window.__fm.view;
          if (!v || !v.director) throw new Error('Beat 5 Hero C1 view.director missing');
          window.__demoHeroC1U = 0;
          window.__demoOrigDirUpdate = v.director.update;
          v.director.update = function heroC1Override() {
            const ham = Array.isArray(v.cars) && v.cars.find((c) => c.id === 'hamilton');
            if (!ham || !v.camera3d || !v.path) return;
            const u = window.__demoHeroC1U || 0;
            const easeU = u * u * (3 - 2 * u);
            const sideS = v.path.gridSlot(0, {}).d >= 0 ? -1 : 1;
            const fwd = 7.2 - 2.4 * easeU;
            const sCam = v.path.wrap(ham.s + fwd);
            const a = v.path.at(sCam);
            const desiredLat = ham.d + sideS * (6.2 + 0.5 * easeU);
            const lat = Math.max(-a.halfW + 1.0, Math.min(a.halfW - 1.0, desiredLat));
            const cam = v.camera3d;
            cam.position.set(a.x + a.nx * lat, ham.y + 1.85 - 0.18 * easeU, a.z + a.nz * lat);
            cam.up.set(0, 1, 0);
            cam.lookAt(ham.x, ham.y + 0.65, ham.z);
            cam.fov = 34;
            cam.updateProjectionMatrix();
            cam.updateMatrixWorld(true);
            if (ham.lod !== 0 && typeof ham.car.setLOD === 'function') {
              ham.lod = 0;
              ham.car.setLOD(0);
            }
          };
          v.director.update();
          v.render();
        });

        try {
          const stepHeroC1 = async (frameIdx) => {
            const meas = await page.evaluate(({ frameIdx, total }) => {
              const v = window.__fm && window.__fm.view;
              const ham = v && Array.isArray(v.cars) && v.cars.find((c) => c.id === 'hamilton');
              if (!v || !ham || !ham.car || !ham.car.group || !v.camera3d) {
                return { ok: false, reason: 'missing hamilton/camera3d' };
              }
              window.__demoHeroC1U = total <= 1 ? 0 : frameIdx / (total - 1);
              v.director.update();
              v.render();

              const cam = v.camera3d;
              ham.car.group.updateMatrixWorld(true);
              const tmp = cam.position.clone();
              let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
              const xs = [-0.98, 0.98], ys = [0.02, 1.02], zs = [-2.82, 2.82];
              for (const lx of xs) {
                for (const ly of ys) {
                  for (const lz of zs) {
                    tmp.set(lx, ly, lz).applyMatrix4(ham.car.group.matrixWorld).project(cam);
                    if (tmp.x < minX) minX = tmp.x;
                    if (tmp.x > maxX) maxX = tmp.x;
                    if (tmp.y < minY) minY = tmp.y;
                    if (tmp.y > maxY) maxY = tmp.y;
                  }
                }
              }
              const clampedW = (Math.min(1, maxX) - Math.max(-1, minX)) / 2;
              return {
                ok: true,
                widthFrac: Number(clampedW.toFixed(4)),
                minX: Number(minX.toFixed(3)),
                maxX: Number(maxX.toFixed(3)),
                minY: Number(minY.toFixed(3)),
                maxY: Number(maxY.toFixed(3)),
              };
            }, { frameIdx, total: HERO_C1_FRAMES });
            if (!meas.ok) throw new Error(`Beat 5 Hero C1 camera failed: ${JSON.stringify(meas)}`);
            if (frameIdx === 0 || frameIdx % 15 === 0 || frameIdx === HERO_C1_FRAMES - 1) {
              heroC1Widths.push(meas);
            }
          };

          await rec.recordSessionSegment('beat5', HERO_C1_FRAMES, {
            afterTick: stepHeroC1,
            sampleAt: [[20, '05b_heroC1_grid_ham44_close1'], [88, '05c_heroC1_grid_ham44_close2']],
          });
        } finally {
          await page.evaluate(() => {
            const v = window.__fm && window.__fm.view;
            if (v && v.director && typeof window.__demoOrigDirUpdate === 'function') {
              v.director.update = window.__demoOrigDirUpdate;
              delete window.__demoOrigDirUpdate;
              delete window.__demoHeroC1U;
            }
          });
        }

        const minHeroC1W = Math.min(...heroC1Widths.map((m) => m.widthFrac));
        const maxHeroC1W = Math.max(...heroC1Widths.map((m) => m.widthFrac));
        if (minHeroC1W < 0.35 || maxHeroC1W > 0.90) {
          throw new Error(`Beat 5 Hero C1 #44 projected width assertion failed: min=${(minHeroC1W * 100).toFixed(1)}% max=${(maxHeroC1W * 100).toFixed(1)}% (need >=35% and unclipped): ${JSON.stringify(heroC1Widths)}`);
        }

        // Restore driver panels cleanly before Start race & Lights Out
        await page.evaluate(() => {
          document.querySelectorAll('.rc-panel').forEach((p) => {
            p.classList.remove('is-folded');
            const f = p.querySelector('.rc-pn-fold');
            if (f) f.setAttribute('aria-expanded', 'true');
          });
        });

        await rec.glideAndClick('beat5', '[data-start]', 24, { isSession: true, clickHoldFrames: 6 });
        await hideCursor(page);
        // Deterministically cue to 0.55s before R.goAt (with all 5 red lights blazing) so Lights Out ALWAYS
        // fires right around frame 33 (0:23.05) regardless of random 0.6..2.0s red-light hold duration!
        const preLightsInfo = await page.evaluate(() => {
          window.__fm.api.focus('hamilton');
          let steps = 0;
          while (steps < 720) {
            const s = window.__fm.race.snapshot();
            if (s.phase !== 'grid' || (s.lights || 0) >= 5) break;
            window.advanceTime(1000 / 60);
            steps++;
          }
          const R = window.__fm.race.R;
          while (steps < 960 && R && R.phase === 'grid' && R.goAt != null && R.t < R.goAt - 0.55) {
            window.advanceTime(1000 / 60);
            steps++;
          }
          const s = window.__fm.race.snapshot();
          return { steps, phase: s.phase, lights: s.lights, t: s.t, goAt: R ? R.goAt : null };
        });

        // 2.00s (120f): 5 red lights -> LIGHTS OUT & 22-car grid launch!
        let lightsOutFrameOffset = -1;
        await rec.recordSessionSegment('beat5', 120, {
          sampleAt: [[105, '05d_lights_out_ferrari44']],
          onFrame: async (i) => {
            if (lightsOutFrameOffset < 0) {
              const ph = await page.evaluate(() => window.__fm && window.__fm.race && window.__fm.race.snapshot().phase);
              if (ph === 'racing') lightsOutFrameOffset = i;
            }
          },
        });
        const postLaunchInfo = await page.evaluate(() => {
          const s = window.__fm.race.snapshot();
          const h = s.cars && s.cars.find((c) => c.driverId === 'hamilton');
          return { phase: s.phase, lights: s.lights, t: s.t, hamV: h ? Math.round((h.v || 0) * 3.6) : 0 };
        });
        if (postLaunchInfo.phase !== 'racing') {
          throw new Error(`Beat 5 Lights Out did not launch within 120f: pre=${JSON.stringify(preLightsInfo)} post=${JSON.stringify(postLaunchInfo)}`);
        }

        // 1.00s (60f): Close Chase shot on Hamilton #44 charging cleanly into Turn 1 at Silverstone
        await page.evaluate(() => {
          window.__fm.api.focus('hamilton');
          window.__fm.api.camera('chase');
          window.__fm.api.setSpeed(1);
          window.advanceTime(16.6667);
        });
        await rec.recordSessionSegment('beat5', 60, {
          sampleAt: [[40, '05e_race_chase_ham44']],
        });
        const chaseInfo = await page.evaluate(() => {
          const s = window.__fm.race.snapshot();
          const h = s.cars && s.cars.find((c) => c.driverId === 'hamilton');
          return { phase: s.phase, hamV: h ? Math.round((h.v || 0) * 3.6) : 0, hamS: h ? Math.round(h.s || 0) : 0 };
        });
        if (chaseInfo.hamV < 40) {
          throw new Error(`Beat 5 Chase Turn 1 car not launched: ${JSON.stringify(chaseInfo)}`);
        }

        beatMeta.beat5 = {
          frames: rec.beatFrames.beat5,
          silInfo,
          view3d: b5View,
          preLightsInfo,
          lightsOutFrameOffset,
          postLaunchInfo,
          chaseInfo,
          heroC1WidthPct: {
            min: Number((minHeroC1W * 100).toFixed(1)),
            max: Number((maxHeroC1W * 100).toFixed(1)),
          },
        };
        guards.assertClean('Beat 5');
        console.log(`[demo] Beat 5 ok (${rec.beatFrames.beat5}f) gridP1=${silInfo.gridP1} heroC1Width=${(minHeroC1W * 100).toFixed(1)}-${(maxHeroC1W * 100).toFixed(1)}% lightsOutAt=${lightsOutFrameOffset}f chase=${chaseInfo.hamV}km/h`);
      } else {
        await page.locator('[data-start]').first().click();
        await page.evaluate(() => window.advanceTime(6500));
      }
    }

    // ------------------------------------------------------------------
    // BEAT 6 (0:25.5-0:33.0, 450f): Strategy Call (Push + Box) & Live Pit Stop (HAM #44, 3/4 Pit Box Framing)
    // ------------------------------------------------------------------
    if (wantBeat(6)) {
      const ffPit = await fastForwardRaceUntil(
        page,
        `(() => {
          const ham = snap.cars.find(c => c.driverId === 'hamilton');
          const frac = ham ? ham.s / (race.L || 5891) : 0;
          return snap.phase === 'racing' && snap.t >= 40 && ham && ham.lap >= 1 && frac >= 0.72 && frac <= 0.86;
        })()`,
        { maxSimSec: 220, chunkMs: 200, speed: 8 },
      );
      await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.focus('hamilton');
        fm.api.camera('chase');
        fm.api.setSpeed(1);
        window.advanceTime(16.6667);
      });
      await assertSession3D(page, 'Beat 6 Pre-Pit');

      const altCompound = await page.evaluate(() => {
        const snap = window.__fm.race.snapshot();
        const ham = snap.cars.find((c) => c.driverId === 'hamilton');
        return ham && ham.compound === 'H' ? 'M' : 'H';
      });

      // Strategy calls on Hamilton #44: Push pace -> Box -> alternate compound -> Confirm (130f)
      await rec.glideAndClick('beat6', '.rc-panel[data-id="hamilton"] [data-kind="pace"] button:nth-child(2)', 20, {
        isSession: true,
        clickHoldFrames: 6,
      });
      await rec.glideAndClick('beat6', '.rc-panel[data-id="hamilton"] .rc-pn-race .rc-box', 22, {
        isSession: true,
        clickHoldFrames: 6,
      });
      await rec.recordSessionSegment('beat6', 12, { sampleAt: [[6, '06a_ham44_box_picker']] });
      await rec.glideAndClick('beat6', `.rc-panel[data-id="hamilton"] .rc-bp-tyres button[data-c="${altCompound}"]`, 20, {
        isSession: true,
        clickHoldFrames: 6,
      });
      await rec.glideAndClick('beat6', '.rc-panel[data-id="hamilton"] [data-bp="ok"]', 20, {
        isSession: true,
        clickHoldFrames: 6,
      });
      await hideCursor(page);
      await rec.recordSessionSegment('beat6', 12);

      // Advance off-camera cleanly right up to Hamilton entering his Ferrari pit box
      const ffStop = await fastForwardRaceUntil(
        page,
        `(() => {
          const ham = snap.cars.find(c => c.driverId === 'hamilton');
          return ham && (ham.pitPhase === 'stop' || (ham.pitPhase === 'in' && ham.v < 14));
        })()`,
        { maxSimSec: 180, chunkMs: 80, speed: 4 },
      );

      // Lock 3/4 pit-box camera (disable overhead top-down toggle) so entry, tyre change & release all use 3/4 pit framing!
      const pitCamInfo = await page.evaluate(() => {
        const fm = window.__fm;
        if (fm.view && fm.view.director) {
          fm.view.director.pitOverhead = false;
        }
        fm.api.focus('hamilton');
        fm.api.camera('pit');
        fm.api.setSpeed(1);
        window.advanceTime(16.6667);
        return { pitOverhead: !!(fm.view && fm.view.director && fm.view.director.pitOverhead) };
      });
      if (pitCamInfo.pitOverhead) {
        throw new Error(`Beat 6 pitOverhead should be false for 3/4 pit framing, got true`);
      }
      await assertSession3D(page, 'Beat 6 Live Pit Stop HAM #44');

      // 5.33s (320f): 3/4 Pit camera framing Ferrari #44 Perplexity sidepod + 37-figure pit crew tyre change & release
      await rec.recordSessionSegment('beat6', 320, {
        sampleAt: [[40, '06b_ham44_pit_entry'], [155, '06c_ham44_pit_tyre_change'], [295, '06d_ham44_pit_release']],
      });
      beatMeta.beat6 = { frames: rec.beatFrames.beat6, ffPit, ffStop, pitCamInfo };
      guards.assertClean('Beat 6');
      console.log(`[demo] Beat 6 ok (${rec.beatFrames.beat6}f) pitOverhead=${pitCamInfo.pitOverhead} ffStop=${JSON.stringify(ffStop)}`);
    }

    // ------------------------------------------------------------------
    // BEAT 7 (0:33.0-0:39.5, 390f): Heavy Silverstone Rain (wetness >= 0.85) -> Wet-Road Reflections (3.0s) + Watched Onboard Gloves (3.5s)
    // ------------------------------------------------------------------
    if (wantBeat(7)) {
      if (!wantBeat(5) && !wantBeat(6)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: true });
        await prepareFerrariSilverstoneRace(page, { dryOnly: false, circuitId: 'silverstone', poleHamilton: true });
        await page.evaluate(() => window.__shell.nav('weekend'));
        await page.waitForSelector('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")', { timeout: 15000 });
        await page.locator('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")').first().click();
        await page.waitForFunction(() => !!(window.__fm && window.__fm.race && window.__fm.view), { timeout: 30000 });
        await page.waitForSelector('[data-start]', { timeout: 20000 });
        await page.locator('[data-start]').first().click();
        await page.waitForFunction(() => window.__fm && !window.__fm.race.snapshot().waiting, { timeout: 15000 });
      }

      // Fast-forward cleanly to heavy rain + standing water (wetness >= 0.87) with Hamilton #44 racing at speed on open track (massive rooster-tail spray + wet mirror!)
      const ffRain = await fastForwardRaceUntil(
        page,
        `snap.weather && snap.weather.rain >= 0.82 && snap.weather.wetness >= 0.87 && (() => { const h = snap.cars && snap.cars.find(c => c.driverId === 'hamilton'); return !!(h && !h.inPit && (h.v || 0) >= 48); })()`,
        { maxSimSec: 1200, chunkMs: 250, speed: 16 },
      );

      // Settle visual weather state (rain.js smooths state.wet toward sim wetness) + fold both driver panels for unobstructed wet reflections & onboard gloves
      const b7Setup = await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.focus('hamilton');
        fm.api.setSpeed(1);
        fm.api.camera('chase');
        const panels = Array.from(document.querySelectorAll('.rc-panel'));
        panels.forEach((p) => {
          p.classList.add('is-folded');
          const f = p.querySelector('.rc-pn-fold');
          if (f) f.setAttribute('aria-expanded', 'false');
        });
        window.__skipRender = true;
        let settleSteps = 0;
        try {
          while (settleSteps < 240) {
            window.advanceTime(1000 / 60);
            settleSteps++;
            const st = fm.view && typeof fm.view.stats === 'function' ? fm.view.stats() : null;
            const visWet = st && st.weather ? st.weather.wet : 0;
            const simWet = fm.race && fm.race.snapshot().weather ? fm.race.snapshot().weather.wetness : 0;
            if (visWet >= 0.86 && simWet >= 0.86 && settleSteps >= 30) break;
          }
        } finally {
          window.__skipRender = false;
        }
        window.advanceTime(16.6667);
        const heights = panels.map((p) => Math.round(p.getBoundingClientRect().height));
        const allFolded = panels.length >= 2 && panels.every((p) => p.classList.contains('is-folded'));
        const st = fm.view && typeof fm.view.stats === 'function' ? fm.view.stats() : null;
        const w = fm.race && fm.race.snapshot().weather;
        return {
          settleSteps,
          simRain: w ? Number((w.rain || 0).toFixed(3)) : 0,
          simWet: w ? Number((w.wetness || 0).toFixed(3)) : 0,
          visRain: st && st.weather ? Number((st.weather.rain || 0).toFixed(3)) : 0,
          visWet: st && st.weather ? Number((st.weather.wet || 0).toFixed(3)) : 0,
          count: panels.length,
          allFolded,
          maxHeight: Math.max(0, ...heights),
          heights,
        };
      });
      if (!b7Setup.allFolded || b7Setup.maxHeight > 120) {
        throw new Error(`Beat 7 panel collapse check failed: ${JSON.stringify(b7Setup)}`);
      }
      if (b7Setup.simWet < 0.85 || b7Setup.visWet < 0.85) {
        throw new Error(`Beat 7 heavy-rain wetness >= 0.85 setup failed: ${JSON.stringify({ ffRain, b7Setup })}`);
      }
      const b7Chase = await assertSession3D(page, 'Beat 7 Heavy Rain Wet Reflections HAM #44');
      await hideCursor(page);

      // 3.00s (180f): Low rear-3/4 chase tracking camera on Hamilton #44 in heavy rain (wetness >= 0.85, standing water).
      // Grazing height (~1.12m) showcases planar mirror reflections of the red Ferrari, glowing red rear rain light,
      // stormy sky/surroundings, and heavy white rooster-tail spray across the wet Silverstone asphalt.
      const WET_HOLD_FRAMES = 180;
      const wetSamples = [];
      await page.evaluate(() => {
        const v = window.__fm && window.__fm.view;
        if (!v || !v.director) throw new Error('Beat 7 wet reflection view.director missing');
        const ham0 = Array.isArray(v.cars) && v.cars.find((c) => c.id === 'hamilton');
        window.__demoWetU = 0;
        window.__demoWetCamH = ham0 ? ham0.h : 0;
        window.__demoWetSlope = ham0 ? (ham0.slope || 0) : 0;
        window.__demoOrigDirUpdateB7 = v.director.update;
        const wrapPi = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
        const tmpA = {};
        const tmpB = {};
        v.director.update = function wetReflectionOverride(dt) {
          const ham = Array.isArray(v.cars) && v.cars.find((c) => c.id === 'hamilton');
          if (!ham || !v.camera3d || !v.path) return;
          const stepDt = dt > 0 ? Math.min(dt, 0.05) : 0;
          const k = stepDt <= 0 ? 1 : 1 - Math.exp(-7 * stepDt);
          window.__demoWetCamH += wrapPi(ham.h - window.__demoWetCamH) * k;
          if (Math.abs(wrapPi(ham.h - window.__demoWetCamH)) > 0.45) {
            window.__demoWetCamH = ham.h - Math.sign(wrapPi(ham.h - window.__demoWetCamH)) * 0.45;
          }
          window.__demoWetSlope += ((ham.slope || 0) - window.__demoWetSlope) * k;
          const u = window.__demoWetU || 0;
          const easeU = u * u * (3 - 2 * u);
          const camH = window.__demoWetCamH;
          const slope = window.__demoWetSlope;
          const fx = Math.sin(camH), fz = Math.cos(camH);
          const rx = Math.cos(camH), rz = -Math.sin(camH);
          const dist = 6.9 - 0.6 * easeU;
          const lat = 1.25 - 0.55 * easeU;
          const hgt = 1.14 - 0.06 * easeU;
          const px = ham.x - fx * dist + rx * lat;
          const pz = ham.z - fz * dist + rz * lat;
          let py = ham.y + hgt - slope * dist;
          const proj = v.path.project(px, pz, ham.s, tmpB);
          const g = v.path.at(proj.s, tmpA).y;
          if (py < g + 0.98) py = g + 0.98;
          const cam = v.camera3d;
          cam.position.set(px, py, pz);
          cam.up.set(0, 1, 0);
          cam.lookAt(ham.x + fx * 2.8, ham.y + 0.44 + slope * 2.8, ham.z + fz * 2.8);
          cam.fov = 38;
          cam.updateProjectionMatrix();
          cam.updateMatrixWorld(true);
          if (ham.lod !== 0 && typeof ham.car.setLOD === 'function') {
            ham.lod = 0;
            ham.car.setLOD(0);
          }
        };
        v.director.update(0);
        v.render();
      });

      try {
        await rec.recordSessionSegment('beat7', WET_HOLD_FRAMES, {
          onFrame: async (i) => {
            await page.evaluate(({ i, total }) => {
              window.__demoWetU = total <= 1 ? 0 : i / (total - 1);
            }, { i, total: WET_HOLD_FRAMES });
          },
          afterTick: async (i) => {
            if (i === 0 || i % 25 === 0 || i === WET_HOLD_FRAMES - 1) {
              const m = await page.evaluate(() => {
                const fm = window.__fm;
                const w = fm && fm.race && fm.race.snapshot().weather;
                const st = fm && fm.view && typeof fm.view.stats === 'function' ? fm.view.stats() : null;
                const road = fm && fm.view && fm.view.stage && fm.view.stage.road;
                const mf = road && typeof road.mirrorFrames === 'function' ? road.mirrorFrames(1) : null;
                return {
                  simRain: w ? Number((w.rain || 0).toFixed(3)) : 0,
                  simWet: w ? Number((w.wetness || 0).toFixed(3)) : 0,
                  visRain: st && st.weather ? Number((st.weather.rain || 0).toFixed(3)) : 0,
                  visWet: st && st.weather ? Number((st.weather.wet || 0).toFixed(3)) : 0,
                  mirrorBudget: fm && fm.view && fm.view.stage ? fm.view.stage.mirrorBudget : null,
                  mirrorFramesLen: Array.isArray(mf) ? mf.length : null,
                };
              });
              wetSamples.push(m);
            }
          },
          sampleAt: [[40, '07a_heavy_rain_wet_mirror1'], [140, '07b_heavy_rain_wet_mirror2']],
        });
      } finally {
        await page.evaluate(() => {
          const v = window.__fm && window.__fm.view;
          if (v && v.director && typeof window.__demoOrigDirUpdateB7 === 'function') {
            v.director.update = window.__demoOrigDirUpdateB7;
            delete window.__demoOrigDirUpdateB7;
            delete window.__demoWetU;
            delete window.__demoWetCamH;
            delete window.__demoWetSlope;
          }
        });
      }

      const minSimWet = Math.min(...wetSamples.map((s) => s.simWet));
      const minVisWet = Math.min(...wetSamples.map((s) => s.visWet));
      const minRain = Math.min(...wetSamples.map((s) => s.simRain));
      if (minSimWet < 0.85 || minVisWet < 0.85 || minRain < 0.75) {
        throw new Error(`Beat 7 wet-reflection assertion failed (need wetness >= 0.85, rain >= 0.75): minSimWet=${minSimWet} minVisWet=${minVisWet} minRain=${minRain} samples=${JSON.stringify(wetSamples)}`);
      }

      // 3.50s (210f): Switch to Watched Onboard cockpit on Hamilton #44 in heavy rain (panels collapsed <=120px, driver rig asserted visible!)
      const b7PanelsFolded = await page.evaluate(() => {
        window.__fm.api.focus('hamilton');
        window.__fm.api.camera('onboard');
        const panels = Array.from(document.querySelectorAll('.rc-panel'));
        panels.forEach((p) => {
          p.classList.add('is-folded');
          const f = p.querySelector('.rc-pn-fold');
          if (f) f.setAttribute('aria-expanded', 'false');
        });
        window.advanceTime(16.6667);
        const heights = panels.map((p) => Math.round(p.getBoundingClientRect().height));
        const allFolded = panels.length >= 2 && panels.every((p) => p.classList.contains('is-folded'));
        const st = window.__fm.view && typeof window.__fm.view.stats === 'function' ? window.__fm.view.stats() : null;
        return {
          count: panels.length,
          allFolded,
          maxHeight: Math.max(0, ...heights),
          heights,
          cockpit: !!(st && st.cockpit),
          onboardAvailable: !!(st && st.onboardAvailable),
        };
      });
      if (!b7PanelsFolded.allFolded || b7PanelsFolded.maxHeight > 120) {
        throw new Error(`Beat 7 onboard panel collapse check failed: ${JSON.stringify(b7PanelsFolded)}`);
      }
      if (!b7PanelsFolded.cockpit || !b7PanelsFolded.onboardAvailable) {
        throw new Error(`Beat 7 watched onboard driver cockpit check failed (never cockpit without driver): ${JSON.stringify(b7PanelsFolded)}`);
      }
      const b7Onboard = await assertSession3D(page, 'Beat 7 Rain Onboard Cockpit HAM #44');
      await rec.recordSessionSegment('beat7', 210, {
        sampleAt: [[45, '07c_rain_onboard_ferrari_gloves1'], [165, '07d_rain_onboard_ferrari_gloves2']],
      });
      // Restore both driver panels cleanly after Beat 7
      await page.evaluate(() => {
        document.querySelectorAll('.rc-panel').forEach((p) => {
          p.classList.remove('is-folded');
          const f = p.querySelector('.rc-pn-fold');
          if (f) f.setAttribute('aria-expanded', 'true');
        });
      });
      beatMeta.beat7 = {
        frames: rec.beatFrames.beat7,
        ffRain,
        setup: b7Setup,
        wetHold: { frames: WET_HOLD_FRAMES, minSimWet, minVisWet, minRain, samples: wetSamples },
        chase: b7Chase,
        onboard: b7Onboard,
        panelsFolded: b7PanelsFolded,
      };
      guards.assertClean('Beat 7');
      console.log(`[demo] Beat 7 ok (${rec.beatFrames.beat7}f) minWet=${minSimWet}/${minVisWet} minRain=${minRain} cockpit=${b7PanelsFolded.cockpit} foldedMaxH=${b7PanelsFolded.maxHeight}px`);
    }

    // ------------------------------------------------------------------
    // BEAT 8 (0:39.5-0:44.5, 300f): Floodlit Night Race at Marina Bay (Singapore) — TV (2.5s) -> Helicopter (2.5s)
    // ------------------------------------------------------------------
    if (wantBeat(8)) {
      if (!wantBeat(2) && !wantBeat(3) && !wantBeat(4) && !wantBeat(5) && !wantBeat(6) && !wantBeat(7)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: true });
      }
      await page.evaluate(() => {
        if (window.__fm && window.__fm.api && typeof window.__fm.api.quit === 'function') {
          window.__fm.api.quit();
        }
      });
      await page.waitForFunction(() => !window.__fm, { timeout: 10000 }).catch(() => {});

      await prepareFerrariSilverstoneRace(page, { dryOnly: true, circuitId: 'marina-bay', poleHamilton: true });
      await page.evaluate(() => window.__shell.nav('weekend'));
      await page.waitForSelector('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")', { timeout: 15000 });
      await page.locator('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")').first().click();
      await page.waitForFunction(() => !!(window.__fm && window.__fm.race && window.__fm.view), { timeout: 30000 });
      await page.waitForSelector('[data-start]', { timeout: 20000 });
      await page.locator('[data-start]').first().click();
      await page.waitForFunction(() => window.__fm && !window.__fm.race.snapshot().waiting, { timeout: 15000 });

      const ffNight = await fastForwardRaceUntil(
        page,
        `(() => {
          const h = snap.cars && snap.cars.find(c => c.driverId === 'hamilton');
          return snap.phase === 'racing' && snap.t >= 34 && h && !h.inPit && (h.v || 0) >= 35;
        })()`,
        { maxSimSec: 70, chunkMs: 100, speed: 4 },
      );

      await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.focus('hamilton');
        fm.api.camera('tv');
        fm.api.setSpeed(1);
        document.querySelectorAll('.rc-panel').forEach((p) => {
          p.classList.add('is-folded');
          const f = p.querySelector('.rc-pn-fold');
          if (f) f.setAttribute('aria-expanded', 'false');
        });
        window.advanceTime(16.6667);
      });
      // Let any start-of-race banner ("Lights out") expire naturally off-camera before Beat 8 begins
      const b8BannerDeadline = Date.now() + 4500;
      while (Date.now() < b8BannerDeadline) {
        const hasStartBanner = await page.evaluate(() => {
          const b = document.querySelector('.rc-banner');
          return !!(b && /lights out/i.test(b.textContent || '') && getComputedStyle(b).opacity !== '0');
        });
        if (!hasStartBanner) break;
        await page.waitForTimeout(250);
        await page.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(16.6667); });
      }
      const b8Tv = await assertSession3D(page, 'Beat 8 Marina Bay Night TV');
      await hideCursor(page);

      // 2.50s (150f): Trackside TV broadcast under Marina Bay floodlights with close-cars pack
      await rec.recordSessionSegment('beat8', 150, {
        sampleAt: [[45, '08a_night_marinabay_tv1'], [120, '08b_night_marinabay_tv2']],
      });

      // 2.50s (150f): Helicopter overhead sweeping the floodlit Marina Bay street circuit & skyline
      await page.evaluate(() => {
        window.__fm.api.focus('hamilton');
        window.__fm.api.camera('heli');
        window.__fm.api.setSpeed(1);
        window.advanceTime(16.6667);
      });
      const b8Heli = await assertSession3D(page, 'Beat 8 Marina Bay Night Helicopter');
      await rec.recordSessionSegment('beat8', 150, {
        sampleAt: [[45, '08c_night_marinabay_heli1'], [120, '08d_night_marinabay_heli2']],
      });

      beatMeta.beat8 = { frames: rec.beatFrames.beat8, circuit: 'marina-bay', ffNight, tv: b8Tv, heli: b8Heli };
      guards.assertClean('Beat 8');
      console.log(`[demo] Beat 8 ok (${rec.beatFrames.beat8}f) marina-bay night tv+heli ff=${JSON.stringify(ffNight)}`);
    }

    // ------------------------------------------------------------------
    // BEAT 9 (0:44.5-0:49.5, 300f): Daylight Scenic Pass at Spa-Francorchamps (Rebuilt Trees & Landmarks) — Chase (2.5s) -> TV (2.5s)
    // ------------------------------------------------------------------
    if (wantBeat(9)) {
      if (!wantBeat(2) && !wantBeat(3) && !wantBeat(4) && !wantBeat(5) && !wantBeat(6) && !wantBeat(7) && !wantBeat(8)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: true });
      }
      await page.evaluate(() => {
        if (window.__fm && window.__fm.api && typeof window.__fm.api.quit === 'function') {
          window.__fm.api.quit();
        }
      });
      await page.waitForFunction(() => !window.__fm, { timeout: 10000 }).catch(() => {});

      await prepareFerrariSilverstoneRace(page, { dryOnly: true, circuitId: 'spa', poleHamilton: true });
      await page.evaluate(() => window.__shell.nav('weekend'));
      await page.waitForSelector('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")', { timeout: 15000 });
      await page.locator('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")').first().click();
      await page.waitForFunction(() => !!(window.__fm && window.__fm.race && window.__fm.view), { timeout: 30000 });
      await page.waitForSelector('[data-start]', { timeout: 20000 });
      await page.locator('[data-start]').first().click();
      await page.waitForFunction(() => window.__fm && !window.__fm.race.snapshot().waiting, { timeout: 15000 });

      // Fast-forward cleanly right to Hamilton #44 blasting down toward Eau Rouge / Raidillon (s ~ 840..980m)
      const ffSpa = await fastForwardRaceUntil(
        page,
        `(() => {
          const h = snap.cars && snap.cars.find(c => c.driverId === 'hamilton');
          return snap.phase === 'racing' && h && !h.inPit && h.lap >= 1 && h.s >= 840 && h.s <= 980 && (h.v || 0) >= 45;
        })()`,
        { maxSimSec: 120, chunkMs: 80, speed: 4 },
      );

      await page.evaluate(() => {
        const fm = window.__fm;
        fm.api.focus('hamilton');
        fm.api.camera('chase');
        fm.api.setSpeed(1);
        document.querySelectorAll('.rc-panel').forEach((p) => {
          p.classList.add('is-folded');
          const f = p.querySelector('.rc-pn-fold');
          if (f) f.setAttribute('aria-expanded', 'false');
        });
        window.advanceTime(16.6667);
      });
      const b9Chase = await assertSession3D(page, 'Beat 9 Spa Daylight Scenic Chase');
      await hideCursor(page);

      // 2.50s (150f): Chase camera climbing Eau Rouge & Raidillon past grandstands and rebuilt Ardennes conifers
      await rec.recordSessionSegment('beat9', 150, {
        sampleAt: [[40, '09a_spa_day_chase1'], [120, '09b_spa_day_chase2']],
      });

      // 2.50s (150f): Trackside TV broadcast cresting Raidillon onto Kemmel Straight framed by forest & landmarks
      await page.evaluate(() => {
        window.__fm.api.focus('hamilton');
        window.__fm.api.camera('tv');
        window.__fm.api.setSpeed(1);
        window.advanceTime(16.6667);
      });
      const b9Tv = await assertSession3D(page, 'Beat 9 Spa Daylight Scenic TV');
      await rec.recordSessionSegment('beat9', 150, {
        sampleAt: [[40, '09c_spa_day_tv1'], [120, '09d_spa_day_tv2']],
      });

      beatMeta.beat9 = { frames: rec.beatFrames.beat9, circuit: 'spa', ffSpa, chase: b9Chase, tv: b9Tv };
      guards.assertClean('Beat 9');
      console.log(`[demo] Beat 9 ok (${rec.beatFrames.beat9}f) spa daylight chase+tv ff=${JSON.stringify(ffSpa)}`);
    }

    // ------------------------------------------------------------------
    // BEAT 10 (0:49.5-1:00.5, 660f): Drive HAM #44 — T-cam Crown, Cockpit Hands + Pit Wall Toggle & Crash
    // ------------------------------------------------------------------
    if (wantBeat(10) || wantBeat(11)) {
      if (!wantBeat(2) && !wantBeat(3) && !wantBeat(4) && !wantBeat(5) && !wantBeat(6) && !wantBeat(7) && !wantBeat(8) && !wantBeat(9)) {
        await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForFunction(() => !!(window.__game && window.__game.career), { timeout: 20000 });
        await bootstrapFerrariCareer(page, { signPerplexity: true, placeCarSlots: true });
      }
      // Cleanly close any active watched session before launching Drive on Zandvoort
      await page.evaluate(() => {
        if (window.__fm && window.__fm.api && typeof window.__fm.api.quit === 'function') {
          window.__fm.api.quit();
        }
      });
      await page.waitForFunction(() => !window.__fm, { timeout: 10000 }).catch(() => {});

      // Keep the EXACT Ferrari + Perplexity career; launch crisp dry Zandvoort Race for Drive
      // (Zandvoort Turn 1 Tarzan is the proven ~175 km/h non-fatal front-wing-off crash corner).
      await prepareFerrariSilverstoneRace(page, { dryOnly: true, circuitId: 'zandvoort', poleHamilton: true });
      await page.evaluate(() => window.__shell.nav('weekend'));
      await page.waitForSelector('[data-drive-choice="1"] button:has-text("Drive")', { timeout: 15000 });
      await page.locator('[data-drive-choice="1"] button:has-text("Drive")').first().click();
      await page.waitForSelector('[data-drive-choice="1"] button:has-text("Hamilton")', { timeout: 10000 });
      await page.locator('[data-drive-choice="1"] button:has-text("Hamilton")').first().click();
      await page.waitForSelector('.wk-ses-actions button:has-text("Drive")', { timeout: 10000 });
      await page.locator('.wk-ses-actions button:has-text("Drive")').first().click();

      await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.view), { timeout: 30000 });
      await page.waitForSelector('[data-start]', { timeout: 20000 });
      await page.evaluate(() => window.advanceTime(16.6667));
      const b10Boot = await assertSession3D(page, 'Beat 10 Drive HAM #44 Boot');

      const drivenId = await page.evaluate(() => (window.__fm && window.__fm.driverId) || (window.__fm && window.__fm.world && window.__fm.world.playerId) || '');
      if (drivenId && drivenId !== 'hamilton') {
        throw new Error(`Expected driven car to be hamilton (#44), got: ${drivenId}`);
      }

      // Start race with autopilot ON during showcase driving segments (10a/10b) so Hamilton
      // carves Zandvoort's racing line cleanly at race speed, then hand over to manual control in 10c
      // on the straight into Turn 1 Tarzan for the controlled ~175 km/h non-fatal crash.
      await page.locator('[data-start]').first().click();
      await hideCursor(page);
      const launchInfo = await page.evaluate(async () => {
        const fm = window.__fm;
        if (fm && fm.api && typeof fm.api.toggleAuto === 'function') fm.api.toggleAuto(true);
        const w = fm && fm.world;
        const ck = fm && fm.view && fm.view.cockpit;
        if (ck && ck.ready) { try { await ck.ready; } catch (_) {} }
        for (let i = 0; i < 600; i++) {
          window.advanceTime(1000 / 60);
          if (w && w.phase === 'racing' && w.body && w.body.speed >= 48) break;
        }
        return {
          phase: w && w.phase,
          kmh: w && w.body ? Math.round(w.body.speed * 3.6) : 0,
          cockpitStats: ck && ck.stats ? ck.stats() : null,
          hudMode: typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()).hudMode : null,
        };
      });

      if (wantBeat(10)) {
        // 10a (2.20s / 132f): Hero Shot C2 — T-cam on Hamilton's #44 Ferrari showing Perplexity helmet crown + halo at race speed!
        await page.evaluate(() => {
          window.__fm.api.camera('tcam');
          window.advanceTime(16.6667);
        });
        await assertSession3D(page, 'Beat 10a Drive T-cam HAM #44 Crown');
        await rec.recordSessionSegment('beat10', 132, {
          sampleAt: [[40, '10a_heroC2_drive_tcam_ham44_crown'], [105, '10b_heroC2_drive_tcam_speed']],
        });

        // 10b (4.60s / 276f): Cockpit in compact Driving layout (driver hands asserted!) + brief Tab Pit wall toggle (1.30s) + back to Driving layout
        const cockpitDiag = await page.evaluate(() => {
          window.__fm.api.camera('cockpit');
          window.advanceTime(16.6667);
          const v = window.__fm.view;
          const ck = v && v.cockpit;
          return {
            cam: v && v.camera,
            hudMode: typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()).hudMode : null,
            driverTris: ck && ck.stats ? ck.stats().driverTris : 0,
          };
        });
        if (!cockpitDiag || !(cockpitDiag.driverTris > 0)) {
          throw new Error(`Beat 10b cockpit driver rig missing (never cockpit without driver): ${JSON.stringify(cockpitDiag)}`);
        }
        await assertSession3D(page, 'Beat 10b Drive Cockpit HAM #44');

        let pitWallShown = false;
        let pitWallClosed = false;
        await rec.recordSessionSegment('beat10', 276, {
          onFrame: async (i) => {
            // Open Pit wall layout via Tab for 1.30s (f150..f228), then return to compact Driving layout
            if (i === 150) await page.keyboard.press('Tab');
            if (i === 151) {
              pitWallShown = await page.evaluate(() => !!(window.__fm && window.__fm.ui && window.__fm.ui.pitWall));
              await lockHighQualityNoGovernor(page, 'Beat 10b PitWall open');
            }
            if (i === 228) await page.keyboard.press('Tab');
            if (i === 229) {
              pitWallClosed = await page.evaluate(() => !(window.__fm && window.__fm.ui && window.__fm.ui.pitWall));
              await lockHighQualityNoGovernor(page, 'Beat 10b PitWall close');
            }
          },
          sampleAt: [
            [40, '10c_drive_cockpit_driving_layout'],
            [190, '10d_drive_cockpit_pitwall_toggle'],
            [256, '10e_drive_cockpit_back_to_drive'],
          ],
        });
        if (!pitWallShown || !pitWallClosed) {
          throw new Error(`Beat 10 Tab Pit wall toggle failed: shown=${pitWallShown}, closed=${pitWallClosed}`);
        }

        // Off-camera: advance autopilot cleanly around Lap 1 onto Zandvoort's main straight approaching Turn 1 Tarzan (s ~ 225m),
        // then switch to manual and pre-approach ~118 frames off-camera at ~176 km/h so the recorded 10c Chase segment
        // impacts Tarzan within ~50 frames (~0.83s), leaving >= 180 frames (>= 3.0s) of clean aftermath hold!
        const preTarzanInit = await page.evaluate(() => {
          const fm = window.__fm;
          const w = fm && fm.world;
          if (!w || !w.body) throw new Error('Drive world missing before Tarzan setup');
          if (fm.api && typeof fm.api.toggleAuto === 'function') fm.api.toggleAuto(true);
          window.__skipRender = true;
          let steps = 0;
          try {
            while (steps < 7000) {
              window.advanceTime(1000 / 60);
              steps++;
              const b = w.body;
              if (b.lap >= 2 && b.s >= 225 && b.s <= 270) break;
              if (b.out) break;
            }
          } finally {
            window.__skipRender = false;
          }
          fm.api.toggleAuto(false);
          fm.api.camera('chase');
          window.advanceTime(16.6667);
          const b = w.body;
          return { steps, lap: b.lap, s: Math.round(b.s), kmh: Math.round((b.speed || 0) * 3.6) };
        });

        let brakeHeld = false;
        let throttleHeld = false;
        await page.evaluate(() => { window.__skipRender = true; });
        try {
          for (let pre = 0; pre < 118; pre++) {
            const st = await page.evaluate(() => {
              const b = window.__fm && window.__fm.world && window.__fm.world.body;
              return { kmh: b ? Math.round((b.speed || 0) * 3.6) : 0, dmg: b ? (b.damage || 0) : 0 };
            });
            if (st.dmg >= 0.05) break;
            if (st.kmh > 182) {
              if (throttleHeld) { throttleHeld = false; await page.keyboard.up('KeyW'); }
              if (!brakeHeld) { brakeHeld = true; await page.keyboard.down('KeyS'); }
            } else if (st.kmh < 172) {
              if (brakeHeld) { brakeHeld = false; await page.keyboard.up('KeyS'); }
              if (!throttleHeld) { throttleHeld = true; await page.keyboard.down('KeyW'); }
            } else {
              if (brakeHeld) { brakeHeld = false; await page.keyboard.up('KeyS'); }
              if (throttleHeld) { throttleHeld = false; await page.keyboard.up('KeyW'); }
            }
            await page.evaluate((dt) => window.advanceTime(dt), DT_MS);
          }
        } finally {
          await page.evaluate(() => { window.__skipRender = false; window.advanceTime(16.6667); });
        }

        const preTarzan = await page.evaluate((initSteps) => {
          const fm = window.__fm;
          const b = fm && fm.world && fm.world.body;
          return {
            steps: initSteps,
            lap: b.lap,
            s: Math.round(b.s),
            d: Number((b.d || 0).toFixed(2)),
            kmh: Math.round((b.speed || 0) * 3.6),
            dmgPct: Math.round((b.damage || 0) * 100),
            out: !!b.out,
            pitWall: !!(fm.ui && fm.ui.pitWall),
          };
        }, preTarzanInit.steps);
        await assertSession3D(page, 'Beat 10c Drive Chase Crash Tarzan');

        // 10c (4.20s / 252f): Chase cam, compact Driving layout -> coast straight into Zandvoort Tarzan barrier at ~175 km/h!
        // Keeps session LIVE (~60-88% damage, front wing detached, debris in frame, NO Results modal) and holds >= 3.0s (>=180f) on the aftermath!
        let crashFrame = -1;
        let hitKmh = 0;
        let prevKmh = preTarzan.kmh;
        let peakDebris = 0;
        let impactShotSaved = false;
        let midShotSaved = false;
        const CRASH_SEG_FRAMES = 252;

        await rec.recordSessionSegment('beat10', CRASH_SEG_FRAMES, {
          onFrame: async (i) => {
            const st = await page.evaluate(() => {
              const fm = window.__fm;
              const b = fm && fm.world && fm.world.body;
              const ds = b && b.damageState;
              const dmg = b && typeof b.damage === 'number' ? b.damage : 0;
              return {
                kmh: b ? Math.round((b.speed || 0) * 3.6) : 0,
                s: b ? b.s : 0,
                dmg,
                fwDet: !!(ds && ds.detached && ds.detached.frontWing),
                debris: b && Array.isArray(b.debris) ? b.debris.length : 0,
                out: !!(b && b.out),
                modal: (fm && fm.ui && fm.ui.modal) || '',
              };
            });
            if (st.debris > peakDebris) peakDebris = st.debris;

            if (crashFrame < 0) {
              if (st.kmh > 182) {
                if (throttleHeld) { throttleHeld = false; await page.keyboard.up('KeyW'); }
                if (!brakeHeld) { brakeHeld = true; await page.keyboard.down('KeyS'); }
              } else if (st.kmh < 172) {
                if (brakeHeld) { brakeHeld = false; await page.keyboard.up('KeyS'); }
                if (!throttleHeld) { throttleHeld = true; await page.keyboard.down('KeyW'); }
              } else {
                if (brakeHeld) { brakeHeld = false; await page.keyboard.up('KeyS'); }
                if (throttleHeld) { throttleHeld = false; await page.keyboard.up('KeyW'); }
              }
              if (st.dmg >= 0.25) {
                crashFrame = i;
                hitKmh = prevKmh;
                if (brakeHeld) { brakeHeld = false; await page.keyboard.up('KeyS'); }
                if (throttleHeld) { throttleHeld = false; await page.keyboard.up('KeyW'); }
              }
              prevKmh = st.kmh;
            }
            if (MODE_DRY && crashFrame >= 0 && !impactShotSaved && i >= crashFrame + 6) {
              impactShotSaved = true;
              await rec.saveDrySample('10f_drive_crash_impact');
            }
            if (MODE_DRY && crashFrame >= 0 && !midShotSaved && i >= crashFrame + 60) {
              midShotSaved = true;
              await rec.saveDrySample('10g_drive_crash_debris');
            }
          },
          sampleAt: [[CRASH_SEG_FRAMES - 5, '10h_drive_crash_hold3s']],
        });

        await page.keyboard.up('KeyS');
        await page.keyboard.up('KeyD');
        await page.keyboard.up('KeyA');
        await page.keyboard.up('Space');
        await page.keyboard.up('KeyW');

        const crashSnap = await page.evaluate(() => {
          const fm = window.__fm;
          const b = fm && fm.world && fm.world.body;
          const ds = b && b.damageState;
          const p = ds && ds.parts;
          const scalar = b && typeof b.damage === 'number' ? b.damage : 0;
          return {
            dmgPct: Math.round(scalar * 100),
            fwDet: !!(ds && ds.detached && ds.detached.frontWing),
            rwDet: !!(ds && ds.detached && ds.detached.rearWing),
            wheelGone: !!(ds && ds.detached && Array.isArray(ds.detached.wheels) && ds.detached.wheels.some(Boolean)),
            debrisNow: b && Array.isArray(b.debris) ? b.debris.length : 0,
            out: !!(b && b.out),
            modal: (fm && fm.ui && fm.ui.modal) || '',
            pitWall: !!(fm && fm.ui && fm.ui.pitWall),
            parts: p ? {
              front: Math.round((p.front || 0) * 100),
              rear: Math.round((p.rear || 0) * 100),
              body: Math.round((p.body || 0) * 100),
              floor: Math.round((p.floor || 0) * 100),
            } : null,
          };
        });
        const postImpactHoldFrames = crashFrame >= 0 ? (CRASH_SEG_FRAMES - crashFrame) : 0;
        if (
          crashFrame < 0 ||
          postImpactHoldFrames < 180 ||
          crashSnap.out ||
          crashSnap.modal !== '' ||
          crashSnap.pitWall ||
          crashSnap.dmgPct < 40 ||
          crashSnap.dmgPct >= 98 ||
          !crashSnap.fwDet ||
          peakDebris < 3
        ) {
          throw new Error(
            `Beat 10c non-fatal Tarzan crash check failed: pre=${JSON.stringify(preTarzan)} crashFrame=${crashFrame} holdF=${postImpactHoldFrames} hitKmh=${hitKmh} peakDebris=${peakDebris} snap=${JSON.stringify(crashSnap)}`
          );
        }
        beatMeta.beat10 = {
          frames: rec.beatFrames.beat10,
          boot: b10Boot,
          launchInfo,
          cockpitDiag,
          pitWallShown,
          pitWallClosed,
          preTarzan,
          crashFrame,
          postImpactHoldFrames,
          hitKmh,
          peakDebris,
          crashSnap,
        };
        guards.assertClean('Beat 10');
        console.log(`[demo] Beat 10 ok (${rec.beatFrames.beat10}f) driverTris=${cockpitDiag.driverTris} hit=${hitKmh}km/h dmg=${crashSnap.dmgPct}% fwDet=${crashSnap.fwDet} peakDeb=${peakDebris} hold=${(postImpactHoldFrames / FPS).toFixed(2)}s`);
      } else {
        await page.keyboard.up('KeyW');
      }
    }

    // ------------------------------------------------------------------
    // BEAT 11 (1:00.5-1:06.0, 330f): Hand-back -> Chequered Flag -> Results -> Standings Finale
    // ------------------------------------------------------------------
    if (wantBeat(11)) {
      const b11Init = await page.evaluate(() => ({
        mode: window.__fm && window.__fm.mode,
        modal: window.__fm && window.__fm.ui && window.__fm.ui.modal,
      }));
      let ffFinish = null;
      if (b11Init.modal !== 'results') {
        if (b11Init.mode === 'drive') {
          await page.locator('.rc-menu').first().click();
          await page.waitForSelector('[data-a="handback"]', { timeout: 10000 });
          await page.locator('[data-a="handback"]').first().click();
          await page.waitForFunction(() => window.__fm && window.__fm.mode === 'watch' && window.__fm.view, { timeout: 25000 });
          await page.evaluate(() => window.advanceTime(16.6667));
          await lockHighQualityNoGovernor(page, 'Beat 11 Hand-back Watch Boot');
        }

        // Two-stage fast-forward using real snapshot/race fields (race.totalLaps, race.track.L, c.pos === 1, snap.phase === 'finished')
        await fastForwardRaceUntil(
          page,
          `(() => {
            const lead = snap.cars && snap.cars.find(c => c.pos === 1);
            const L = (race.track && race.track.L) || 4259;
            return snap.phase === 'finished' || race.done || (lead && lead.lap >= race.totalLaps && lead.s / L >= 0.72);
          })()`,
          { maxSimSec: 2600, chunkMs: 250, speed: 16 },
        );
        ffFinish = await fastForwardRaceUntil(
          page,
          `(() => {
            const lead = snap.cars && snap.cars.find(c => c.pos === 1);
            const L = (race.track && race.track.L) || 4259;
            return snap.phase === 'finished' || race.done || (lead && lead.lap >= race.totalLaps && lead.s / L >= 0.982);
          })()`,
          { maxSimSec: 120, chunkMs: 50, speed: 2 },
        );

        await page.evaluate(() => {
          const fm = window.__fm;
          const snap = fm.race.snapshot();
          const lead = (snap.cars && snap.cars.find((c) => c.pos === 1)) || (snap.cars && snap.cars[0]);
          if (lead) fm.api.focus(lead.driverId);
          fm.api.camera('chase');
          fm.api.setSpeed(1);
          document.querySelectorAll('.rc-panel').forEach((p) => {
            p.classList.add('is-folded');
            const f = p.querySelector('.rc-pn-fold');
            if (f) f.setAttribute('aria-expanded', 'false');
          });
          window.advanceTime(16.6667);
        });
        await assertSession3D(page, 'Beat 11 Chequered Flag');
        const preFlagModal = await page.evaluate(() => {
          const m = document.querySelector('.rc-modal');
          return !!(m && !m.hidden && m.offsetHeight > 0);
        });
        if (preFlagModal) {
          throw new Error(`Beat 11 Results modal opened before 3D chequered flag shot: ffFinish=${JSON.stringify(ffFinish)}`);
        }
        await hideCursor(page);

        // 1.3s (78f): Chequered flag crossing in 3D TV camera (before the 2.2s wall-time Results modal delay)
        await rec.recordSessionSegment('beat11', 78, {
          sampleAt: [[32, '11a_chequered_flag_3d']],
        });

        // Ensure race finishes cleanly and pump wall-time ui.update() so the official Results modal opens
        await fastForwardRaceUntil(page, `snap.phase === 'finished' || race.done`, {
          maxSimSec: 120,
          chunkMs: 200,
          speed: 8,
        });
        const waitResDeadline = Date.now() + 15000;
        while (Date.now() < waitResDeadline) {
          const isRes = await page.evaluate(() => {
            if (typeof window.advanceTime === 'function') window.advanceTime(100);
            return !!(window.__fm && window.__fm.ui && window.__fm.ui.modal === 'results');
          });
          if (isRes) break;
          await page.waitForTimeout(150);
        }
      }
      await page.waitForFunction(() => !!(window.__fm && window.__fm.ui && window.__fm.ui.modal === 'results'), { timeout: 15000 });
      await settleAnimations(page, 200);

      // 2.5s (120f hold + 30f click Continue = 150f): Official Race Results classification modal
      const resHold = b11Init.modal === 'results' ? 198 : 120;
      await rec.recordMenuSegment('beat11', resHold, {
        sampleAt: [[40, '11b_race_results_modal']],
      });
      await rec.glideAndClick('beat11', '.rc-modal .rc-btn.primary', 24, { clickHoldFrames: 6 });

      await page.waitForSelector('.rail-link, .top-team', { timeout: 15000 });
      await page.evaluate(() => window.__shell.nav('standings'));
      await settleAnimations(page, 250);
      await hideCursor(page);

      // 1.7s (102f): Championship Standings finale
      await rec.recordMenuSegment('beat11', 102, {
        sampleAt: [[50, '11c_standings_finale']],
      });
      beatMeta.beat11 = { frames: rec.beatFrames.beat11, ffFinish };
      guards.assertClean('Beat 11');
      console.log(`[demo] Beat 11 ok (${rec.beatFrames.beat11}f)`);
    }

    const totalFrames = Object.values(rec.beatFrames).reduce((a, b) => a + b, 0);
    const governorSummary = rec.summarizeGovernor();
    let probe = null;
    let artifacts = null;
    if (MODE_ENCODE) {
      await rec.finishEncode();
      probe = verifyMp4(mp4Path, totalFrames);
      if (!probe.pass) {
        throw new Error(`MP4 ffprobe verification FAILED: ${JSON.stringify(probe)}`);
      }
      artifacts = buildReviewArtifacts(mp4Path, rec.frameBookmarks, totalFrames, { fullDemo: IS_FULL_DEMO });
      console.log(`[demo] MP4 verified: ${JSON.stringify(probe)}`);
      console.log(`[demo] Review artifacts: ${JSON.stringify(artifacts)}`);
    }

    const report = {
      mode: MODE_ENCODE ? 'encode' : 'dry-run',
      onlyBeat: ONLY_BEAT,
      onlyBeats: ONLY_BEATS ? [...ONLY_BEATS].sort((a, b) => a - b) : null,
      resolution: `${WIDTH}x${HEIGHT}`,
      fps: FPS,
      audio: 'silent (no PulseAudio/PipeWire on GPU pod; wall-clock Web Audio MP3s incompatible with deterministic 60fps capture)',
      totalFrames,
      nominalSeconds: Number((totalFrames / FPS).toFixed(2)),
      elapsedSec: Number(((Date.now() - tStart) / 1000).toFixed(1)),
      errors: guards.errors,
      warnings: guards.warnings,
      governor: governorSummary,
      beats: beatMeta,
      frameBookmarks: rec.frameBookmarks,
      drySamples: rec.drySamples,
      mp4: MODE_ENCODE ? path.relative(ROOT, mp4Path) : null,
      ffprobe: probe,
      artifacts,
    };
    const reportName = IS_FULL_DEMO
      ? (MODE_ENCODE ? 'capture-report.json' : 'dryrun-report.json')
      : `subset-beats-${BEAT_TAG}-${MODE_ENCODE ? 'capture' : 'dryrun'}-report.json`;
    const reportPath = path.join(OUT_DIR, reportName);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log('\n[demo] Governor & drawing-buffer summary per 3D beat:');
    for (const [b, g] of Object.entries(governorSummary)) {
      console.log(`  ${b} (${g.mode}, ${g.sessionFrames}f, ${g.samples} samples): tier=${g.tiers.join(',')} enabledAny=${g.governorEnabledAny} scale=${g.minRenderScale}..${g.maxRenderScale} postScale=${g.minPostRenderScale} shed=${g.maxShedLevel} drops=${g.maxTierDrops} draw=${g.minDrawSize} postSize=${g.minPostRenderSize} msaa=${g.msaa.join(',')}`);
    }
    console.log(`\n=== DEMO ${report.mode.toUpperCase()} PASS: ${totalFrames}f (${report.nominalSeconds}s) in ${report.elapsedSec}s | 0 errors -> ${reportPath} ===`);
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }
}

run().catch((err) => {
  console.error(`\n[demo] FAILED: ${err && err.stack ? err.stack : String(err)}`);
  process.exit(1);
});
