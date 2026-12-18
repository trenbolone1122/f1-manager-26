// Boot & menu-3D audit tool for F1 Manager 26 (GPU pod).
// Samples every animation frame from navigation start until 5 s after the title screen is interactive,
// checks cold cache, warm cache, ~5 Mbit/s throttle, single random asset retry, and immediate Liveries
// (Car, Driver, Helmet, plus Team/Garage/Paddock) transitions, and builds a 0.25 s-step JPEG contact sheet.
//
// Usage (on GPU pod via /root/gpuq):
//   node tools/boot-audit.mjs --dir /tmp/boot-dist --out out/boot_engineer --tag baseline
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync, execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function parseArgs(argv) {
  const args = {
    dir: ROOT,
    out: path.join(ROOT, 'out', 'boot_engineer'),
    tag: 'after',
    modes: ['cold', 'warm', 'throttle', 'retry', 'liveries', 'liveries-immediate', 'nogl'],
    contact: true,
    strict: true,
    viewport: '1280x720',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir' && argv[i + 1]) args.dir = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (a === '--tag' && argv[i + 1]) args.tag = argv[++i];
    else if (a === '--modes' && argv[i + 1]) args.modes = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--no-contact') args.contact = false;
    else if (a === '--no-strict') args.strict = false;
    else if (a === '--viewport' && argv[i + 1]) args.viewport = argv[++i];
  }
  const [vw, vh] = args.viewport.split('x').map((n) => parseInt(n, 10));
  args.width = vw || 1280;
  args.height = vh || 720;
  return args;
}

const ARGS = parseArgs(process.argv.slice(2));
fs.mkdirSync(ARGS.out, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

// Server-side fault controller for the single-asset fail-once retry test.
const fault = {
  armed: false,
  targetIndex: 3, // fail the Nth matching asset request once
  seenCount: 0,
  failedUrl: null,
  retriedOk: false,
  cacheControl: 'public, max-age=3600',
};

function resetFault({ armed = false, targetIndex = 2, cacheControl = 'public, max-age=3600' } = {}) {
  fault.armed = armed;
  fault.targetIndex = targetIndex;
  fault.seenCount = 0;
  fault.failedUrl = null;
  fault.retriedOk = false;
  fault.cacheControl = cacheControl;
}

const ASSET_RE = /\.(glb|bin|ktx2|png|jpg|jpeg|webp)$/i;
const MODEL_ASSET_RE = /assets\/(models|textures)\/.*\.(glb|bin|ktx2|png|jpg)$/i;

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const full = path.resolve(ARGS.dir, rel);
  if (!full.startsWith(ARGS.dir)) { res.writeHead(403); return res.end('forbidden'); }

  if (fault.armed && (MODEL_ASSET_RE.test(urlPath) || ASSET_RE.test(urlPath))) {
    if (!fault.failedUrl && MODEL_ASSET_RE.test(urlPath)) {
      fault.seenCount++;
      if (fault.seenCount >= fault.targetIndex) {
        fault.failedUrl = urlPath;
        res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        return res.end('simulated transient asset failure');
      }
    } else if (urlPath === fault.failedUrl) {
      fault.retriedOk = true;
    }
  }

  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': fault.cacheControl,
    });
    res.end(data);
  });
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE_URL = `http://127.0.0.1:${port}/`;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--headless=new --no-sandbox --use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization --mute-audio --disable-background-timer-throttling --disable-renderer-backgrounding')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

// Injected before any page script executes so rAF sampling starts at navigationStart.
function installProbeInitScript() {
  const SW = 320, SH = 180;
  // Car region in normalized canvas coords (full title & livery showroom stage)
  const BOX = { x0: Math.floor(SW * 0.20), x1: Math.ceil(SW * 0.94), y0: Math.floor(SH * 0.22), y1: Math.ceil(SH * 0.84) };
  const probe = {
    samples: [],
    shaderLinks: [],
    showroomShaderLinks: 0,
    totalShaderLinks: 0,
    contextLostEvents: 0,
    contexts: [],
    startedAt: performance.now(),
    stopped: false,
    canvasMode: 'showroom', // 'showroom' | 'flat'
  };
  window.__bootAudit = probe;

  // Preserve drawing buffer on #showroom ONLY for readback accuracy; also monitor webglcontextlost.
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const isGL = type === 'webgl2' || type === 'webgl';
    const next = (isGL && this && this.id === 'showroom')
      ? Object.assign({}, attrs || {}, { preserveDrawingBuffer: true })
      : attrs;
    const ctx = origGetContext.call(this, type, next);
    if (isGL && ctx && this && !this.__bootAuditCtxTracked) {
      this.__bootAuditCtxTracked = true;
      probe.contexts.push(ctx);
      this.addEventListener('webglcontextlost', () => { probe.contextLostEvents++; }, false);
    }
    return ctx;
  };

  for (const Ctor of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!Ctor || !Ctor.prototype || Ctor.prototype.__bootAuditLinkSpied) continue;
    const origLink = Ctor.prototype.linkProgram;
    Ctor.prototype.linkProgram = function (...args) {
      const isShowroom = !!(this && this.canvas && this.canvas.id === 'showroom');
      probe.totalShaderLinks++;
      if (isShowroom) probe.showroomShaderLinks++;
      probe.shaderLinks.push({ t: performance.now(), showroom: isShowroom });
      return origLink.apply(this, args);
    };
    Ctor.prototype.__bootAuditLinkSpied = true;
  }

  let off = null, ctx2d = null;
  function sampleCanvasPixels(canvas, box) {
    if (!canvas || canvas.width < 2 || canvas.height < 2) return { nonBg: 0, bright: 0, meanLuma: 0 };
    if (!off) {
      off = document.createElement('canvas');
      off.width = SW;
      off.height = SH;
      ctx2d = off.getContext('2d', { willReadFrequently: true });
    }
    try {
      ctx2d.clearRect(0, 0, SW, SH);
      ctx2d.drawImage(canvas, 0, 0, SW, SH);
      const data = ctx2d.getImageData(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0).data;
      let nonBg = 0, bright = 0, lumaSum = 0;
      const n = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const chroma = mx - mn;
        lumaSum += 0.299 * r + 0.587 * g + 0.114 * b;
        // Empty studio backdrop + additive floor pool stays cool blue-grey: R<=66, G<=80, B<=104,
        // chroma<=38, R<=B. Any lit car paint, tyres, speculars, driver suit, or helmet exceeds these bounds.
        if (r > 72 || g > 86 || b > 112 || chroma > 40 || (r > b + 16 && r > 32)) nonBg++;
        if (mx > 115) bright++;
      }
      return { nonBg, bright, meanLuma: n > 0 ? +(lumaSum / n).toFixed(2) : 0 };
    } catch (e) {
      return { nonBg: 0, bright: 0, meanLuma: 0 };
    }
  }

  function readProgress() {
    const bar = document.querySelector('.boot-bar, [role="progressbar"]');
    if (bar) {
      const av = bar.getAttribute('aria-valuenow');
      if (av != null && av !== '' && Number.isFinite(Number(av))) return Number(av);
      const dp = bar.getAttribute('data-progress');
      if (dp != null && dp !== '' && Number.isFinite(Number(dp))) return Number(dp);
    }
    const root = document.querySelector('[data-boot-progress]');
    if (root) {
      const v = Number(root.getAttribute('data-boot-progress'));
      if (Number.isFinite(v)) return v;
    }
    return null;
  }

  function tick() {
    if (probe.stopped) return;
    const t = performance.now();
    const app = document.getElementById('app');
    const stage = document.getElementById('stage');
    const canvas = document.getElementById('showroom');
    const bootEl = document.querySelector('.boot');
    const titleEl = document.querySelector('.title-panel, .title');
    const spinnerEl = document.querySelector('.sr-stage-state');

    let bootOpacity = 0, bootVisible = false;
    if (bootEl && bootEl.isConnected) {
      const cs = getComputedStyle(bootEl);
      const r = bootEl.getBoundingClientRect();
      bootOpacity = parseFloat(cs.opacity);
      if (!Number.isFinite(bootOpacity)) bootOpacity = 1;
      bootVisible = cs.display !== 'none' && cs.visibility !== 'hidden' && bootOpacity > 0.05 && r.width > 100 && r.height > 100;
    }

    let menuOpacity = 0, menuMounted = false, menuVisible = false;
    if (titleEl && titleEl.isConnected) {
      const cs = getComputedStyle(titleEl);
      const appCs = app ? getComputedStyle(app) : null;
      const r = titleEl.getBoundingClientRect();
      menuMounted = r.width > 50 && r.height > 50;
      const appOp = appCs ? parseFloat(appCs.opacity) : 1;
      menuOpacity = Math.min(parseFloat(cs.opacity) || 0, Number.isFinite(appOp) ? appOp : 1);
      // Menu is visually visible to user when mounted, non-transparent, and not covered by opaque boot overlay.
      menuVisible = menuMounted && cs.display !== 'none' && cs.visibility !== 'hidden' && menuOpacity > 0.05 && bootOpacity < 0.98;
    }

    let canvasOpacity = 0;
    if (canvas && stage) {
      const csC = getComputedStyle(canvas);
      const csS = getComputedStyle(stage);
      const opC = parseFloat(csC.opacity);
      const opS = parseFloat(csS.opacity);
      if (csC.display !== 'none' && csC.visibility !== 'hidden' && csS.display !== 'none' && csS.visibility !== 'hidden') {
        canvasOpacity = (Number.isFinite(opC) ? opC : 1) * (Number.isFinite(opS) ? opS : 1);
      }
    }

    let spinnerVisible = false;
    if (spinnerEl && spinnerEl.isConnected && !spinnerEl.hidden) {
      const cs = getComputedStyle(spinnerEl);
      spinnerVisible = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05 && bootOpacity < 0.98;
    }

    const raw = sampleCanvasPixels(canvas, BOX);
    // Visible car pixels on screen: zero when canvas is invisible or fully hidden behind opaque boot screen.
    const visibleFactor = bootOpacity >= 0.98 ? 0 : canvasOpacity;
    const carPixels = visibleFactor > 0.05 ? Math.round(raw.nonBg * Math.min(1, visibleFactor)) : 0;

    // Also measure active flat canvas when in Liveries flat views (Team/Garage/Pitwall/Paddock)
    let flatPixels = 0;
    let flatVisible = false;
    if (probe.canvasMode === 'flat') {
      const flatCv = document.querySelector('.livery-flat:not([hidden]) canvas');
      if (flatCv) {
        const fcs = getComputedStyle(flatCv);
        const fop = parseFloat(fcs.opacity);
        flatVisible = fcs.display !== 'none' && fcs.visibility !== 'hidden' && (!Number.isFinite(fop) || fop > 0.05);
        const fBox = { x0: Math.floor(SW * 0.05), x1: Math.ceil(SW * 0.95), y0: Math.floor(SH * 0.08), y1: Math.ceil(SH * 0.92) };
        flatPixels = sampleCanvasPixels(flatCv, fBox).nonBg;
      }
    }

    let stats = null;
    try {
      const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
      if (sh && typeof sh.stats === 'function') {
        const s = sh.stats();
        stats = { frames: s.frames, loading: !!s.loading, modelled: !!s.modelled, driverSeated: !!s.driverSeated, driverActive: !!s.driverActive, view: s.view };
      }
    } catch (_) {}

    const menuInteractive = menuVisible && !bootVisible && window.__ready === true;

    probe.samples.push({
      t: +t.toFixed(1),
      dataScreen: app ? app.getAttribute('data-screen') || '' : '',
      bootVisible,
      bootOpacity: +bootOpacity.toFixed(3),
      menuMounted,
      menuVisible,
      menuInteractive,
      canvasOpacity: +canvasOpacity.toFixed(3),
      spinnerVisible,
      progress: readProgress(),
      carPixels,
      rawCarPixels: raw.nonBg,
      brightPixels: raw.bright,
      meanLuma: raw.meanLuma,
      flatPixels,
      flatVisible,
      showroomShaderLinks: probe.showroomShaderLinks,
      totalShaderLinks: probe.totalShaderLinks,
      stats,
    });

    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// Minimum non-background pixels in the car screen area (320x180 downsample) to consider subject rendered.
// Empty studio backdrop/floor measures ~0..10 pixels; a lit car measures ~1500..6000+ pixels.
const CAR_VISIBLE_MIN_PX = 250;
const SUBJECT_VISIBLE_MIN_PX = 120; // Helmet / standing driver closeups are smaller than full car

function analyzeTitleSamples(samples, errors, modeName, retryInfo = null, glHealth = null) {
  const firstMenu = samples.find((s) => s.menuVisible);
  const firstInteractive = samples.find((s) => s.menuInteractive);
  const firstCarVis = samples.find((s) => s.menuVisible && s.carPixels >= CAR_VISIBLE_MIN_PX);
  const firstRawCar = samples.find((s) => s.rawCarPixels >= CAR_VISIBLE_MIN_PX);

  const timeToTitleMs = firstMenu ? firstMenu.t : null;
  const timeToInteractiveMs = firstInteractive ? firstInteractive.t : null;
  const timeToCarVisibleMs = firstCarVis ? firstCarVis.t : null;
  const firstRawCarMs = firstRawCar ? firstRawCar.t : null;
  const gapMs = (timeToTitleMs != null && timeToCarVisibleMs != null)
    ? +(timeToCarVisibleMs - timeToTitleMs).toFixed(1)
    : null;

  const menuSamples = samples.filter((s) => s.menuVisible);
  const emptyMenuSamples = menuSamples.filter((s) => s.carPixels < CAR_VISIBLE_MIN_PX);
  const spinnerSamples = menuSamples.filter((s) => s.spinnerVisible);

  // Check post-reveal pixel stability:
  // 1) Right from reveal (first frame where bootOpacity <= 0.05 and menuVisible, i.e. fade finished,
  //    AND also compare first menuVisible frame's rawCarPixels against steady-state so we know the car
  //    was already fully drawn and at full exposure before reveal started!).
  const revealedSamples = samples.filter((s) => s.menuInteractive);
  let revealRawPx = firstMenu ? firstMenu.rawCarPixels : 0;
  let revealVisPx = firstInteractive ? firstInteractive.carPixels : (firstMenu ? firstMenu.carPixels : 0);
  let postMinPx = Infinity, postMaxPx = 0, maxStepJumpPct = 0;
  // Also measure short-window (first 1.5s after reveal, before orbit turns far) vs full 5s window.
  let shortMinPx = Infinity, shortMaxPx = 0;
  const tRev = firstInteractive ? firstInteractive.t : (firstMenu ? firstMenu.t : 0);
  for (let i = 0; i < revealedSamples.length; i++) {
    const px = revealedSamples[i].carPixels;
    if (px < postMinPx) postMinPx = px;
    if (px > postMaxPx) postMaxPx = px;
    if (revealedSamples[i].t <= tRev + 1500) {
      if (px < shortMinPx) shortMinPx = px;
      if (px > shortMaxPx) shortMaxPx = px;
    }
    if (i > 0) {
      const prev = revealedSamples[i - 1].carPixels;
      const denom = Math.max(prev, px, 1);
      const jump = Math.abs(px - prev) / denom;
      if (jump > maxStepJumpPct) maxStepJumpPct = jump;
    }
  }
  if (!Number.isFinite(postMinPx)) postMinPx = 0;
  if (!Number.isFinite(shortMinPx)) shortMinPx = 0;

  // Relative drift over first 1.5s after reveal (catches fade-in, late driver/texture/car pop-in;
  // slow 0.10 rad/s turntable orbit rotates ~8.5 deg in 1.5s, changing silhouette area by < ~10%).
  const shortWindowDeltaPct = revealVisPx > 0
    ? +(((shortMaxPx - shortMinPx) / Math.max(revealVisPx, 1)) * 100).toFixed(1)
    : 100;
  const full5sDeltaPct = revealVisPx > 0
    ? +(((postMaxPx - postMinPx) / Math.max(revealVisPx, 1)) * 100).toFixed(1)
    : 100;
  const revealFirstVsShortPeakPct = shortMaxPx > 0
    ? +((Math.abs(shortMaxPx - revealVisPx) / shortMaxPx) * 100).toFixed(1)
    : 100;

  // Progress bar monotonicity & liveness during boot (before reveal)
  const bootProgressSamples = samples.filter((s) => s.bootVisible && s.progress !== null);
  let progressPresent = bootProgressSamples.length > 0;
  let progressMonotonic = progressPresent;
  let progressDrops = 0;
  const distinctProgress = new Set();
  let firstMoveMs = null;
  let first100Ms = null;
  for (let i = 0; i < bootProgressSamples.length; i++) {
    const p = bootProgressSamples[i].progress;
    distinctProgress.add(Math.round(p));
    if (p > 0 && firstMoveMs === null) firstMoveMs = bootProgressSamples[i].t;
    if (p >= 100 && first100Ms === null) first100Ms = bootProgressSamples[i].t;
    if (i > 0 && p + 0.01 < bootProgressSamples[i - 1].progress) {
      progressMonotonic = false;
      progressDrops++;
    }
  }
  const stuckAt100Ms = (first100Ms != null && timeToTitleMs != null)
    ? +(Math.max(0, timeToTitleMs - first100Ms)).toFixed(1)
    : 0;
  // Measure longest stall where displayed rounded % stayed unchanged during boot (while < 100%).
  let maxProgressStallMs = 0;
  let maxProgressStallPct = null;
  const progressCheckpoints = [];
  let runPct = null;
  let runStartT = null;
  for (let i = 0; i < bootProgressSamples.length; i++) {
    const s = bootProgressSamples[i];
    const p = Math.round(s.progress);
    if (runPct === null) {
      runPct = p;
      runStartT = s.t;
      progressCheckpoints.push({ t: s.t, pct: p });
    } else if (p !== runPct) {
      if (runPct < 100) {
        const dur = s.t - runStartT;
        if (dur > maxProgressStallMs) {
          maxProgressStallMs = dur;
          maxProgressStallPct = runPct;
        }
      }
      runPct = p;
      runStartT = s.t;
      progressCheckpoints.push({ t: s.t, pct: p });
    } else if (i === bootProgressSamples.length - 1 && runPct < 100) {
      const endT = timeToTitleMs != null ? timeToTitleMs : s.t;
      const dur = endT - runStartT;
      if (dur > maxProgressStallMs) {
        maxProgressStallMs = dur;
        maxProgressStallPct = runPct;
      }
    }
  }
  maxProgressStallMs = +maxProgressStallMs.toFixed(1);
  const progressMovesEarly = progressPresent && firstMoveMs !== null && firstMoveMs <= Math.max(1000, (timeToTitleMs || 1000));
  const progressDistinctCount = distinctProgress.size;

  // Shader links after reveal (starting from first frame menu becomes visible!)
  const linksAtReveal = firstMenu ? firstMenu.showroomShaderLinks : 0;
  const linksAtEnd = samples.length ? samples[samples.length - 1].showroomShaderLinks : 0;
  const totalLinksAtReveal = firstMenu ? firstMenu.totalShaderLinks : 0;
  const totalLinksAtEnd = samples.length ? samples[samples.length - 1].totalShaderLinks : 0;
  const showroomLinksAfterReveal = linksAtEnd - linksAtReveal;
  const totalLinksAfterReveal = totalLinksAtEnd - totalLinksAtReveal;

  // Check driver seated at reveal
  const revealStats = firstInteractive?.stats || firstMenu?.stats || null;
  const driverSeatedAtReveal = !!(revealStats && revealStats.modelled && revealStats.driverSeated);

  const glOk = !glHealth || (glHealth.contextLostEvents === 0 && glHealth.anyContextLost === false);
  const checks = {
    titleReached: timeToTitleMs !== null && timeToInteractiveMs !== null,
    webglHealthy: glOk,
    noEmptyMenuFrame: emptyMenuSamples.length === 0,
    noSpinnerVisible: spinnerSamples.length === 0,
    carPresentAtReveal: revealRawPx >= CAR_VISIBLE_MIN_PX && revealVisPx >= CAR_VISIBLE_MIN_PX,
    driverSeatedAtReveal,
    stableAfterReveal: maxStepJumpPct <= 0.12 && shortWindowDeltaPct <= 22 && revealFirstVsShortPeakPct <= 22,
    progressMonotonic: progressPresent && progressMonotonic && progressDrops === 0 && progressDistinctCount >= 3 && progressMovesEarly && stuckAt100Ms <= 1200,
    zeroConsoleErrors: errors.length === 0,
    zeroShaderLinksAfterReveal: showroomLinksAfterReveal === 0 && totalLinksAfterReveal === 0,
  };
  if (retryInfo) {
    checks.retryTriggeredAndRecovered = !!(retryInfo.failedUrl && retryInfo.retriedOk);
  }
  const pass = Object.values(checks).every(Boolean);

  return {
    mode: modeName,
    pass,
    checks,
    metrics: {
      totalSamples: samples.length,
      timeToTitleMs,
      timeToInteractiveMs,
      timeToCarVisibleMs,
      firstRawCarMs,
      gapMs,
      emptyMenuSampleCount: emptyMenuSamples.length,
      spinnerSampleCount: spinnerSamples.length,
      revealRawPx,
      revealVisPx,
      shortWindowMinPx: shortMinPx,
      shortWindowMaxPx: shortMaxPx,
      shortWindowDeltaPct,
      full5sMinPx: postMinPx,
      full5sMaxPx: postMaxPx,
      full5sDeltaPct,
      revealFirstVsShortPeakPct,
      maxStepJumpPct: +(maxStepJumpPct * 100).toFixed(2),
      progressPresent,
      progressDrops,
      progressDistinctCount,
      firstProgressMoveMs: firstMoveMs,
      stuckAt100Ms,
      maxProgressStallMs,
      maxProgressStallPct,
      progressCheckpoints,
      showroomLinksBeforeReveal: linksAtReveal,
      showroomLinksAfterReveal,
      totalLinksBeforeReveal: totalLinksAtReveal,
      totalLinksAfterReveal,
      consoleErrorCount: errors.length,
      errors: errors.slice(0, 10),
      retryInfo,
      glHealth,
    },
  };
}

async function runTitleMode(modeName, { context, throttle = false, failOnce = false } = {}) {
  const ownContext = !context;
  const ctx = context || await browser.newContext({ viewport: { width: ARGS.width, height: ARGS.height } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);

  if (throttle) {
    // ~5 Mbit/s download (625 KB/s), 1.5 Mbit/s upload, 40 ms RTT
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 40,
      downloadThroughput: Math.round((5 * 1000 * 1000) / 8),
      uploadThroughput: Math.round((1.5 * 1000 * 1000) / 8),
    });
  }

  // Randomize which 3D model/texture asset request fails once (between 1st and 5th) for retry mode
  const targetIdx = failOnce ? (1 + Math.floor(Math.random() * 5)) : 0;
  resetFault({ armed: failOnce, targetIndex: targetIdx, cacheControl: 'public, max-age=3600' });

  const errors = [];
  const expectedFaultErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (failOnce && /503 \(Service Unavailable\)/.test(txt)) {
        expectedFaultErrors.push(txt);
        return;
      }
      errors.push(`[console.error] ${txt}`);
    }
  });
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err && err.message ? err.message : String(err)}`);
  });

  // Mock legacy localhost:8003 if anything probes it
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' })
  );

  await page.addInitScript(installProbeInitScript);

  const timeoutMs = throttle ? 180000 : 60000;
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: timeoutMs });

  // Wait until title is interactive (or timeout)
  const interactiveOk = await page.waitForFunction(() => {
    const p = window.__bootAudit;
    if (!p || !p.samples.length) return false;
    return p.samples.some((s) => s.menuInteractive);
  }, { timeout: timeoutMs }).then(() => true).catch(() => false);

  // Sample for 5.0 seconds after title becomes interactive.
  // If car still hasn't appeared (e.g. baseline slow lazy load), wait up to extra time so gapMs is measured accurately.
  await page.waitForTimeout(5100);
  const carAlreadyVis = await page.evaluate((minPx) => {
    const p = window.__bootAudit;
    return !!(p && p.samples.some((s) => s.menuVisible && s.carPixels >= minPx));
  }, CAR_VISIBLE_MIN_PX);
  if (!carAlreadyVis) {
    const extraWait = throttle ? 45000 : 25000;
    await page.waitForFunction((minPx) => {
      const p = window.__bootAudit;
      return !!(p && p.samples.some((s) => s.menuVisible && s.carPixels >= minPx));
    }, CAR_VISIBLE_MIN_PX, { timeout: extraWait }).catch(() => {});
    await page.waitForTimeout(1500);
  }

  const result = await page.evaluate(() => {
    const p = window.__bootAudit;
    p.stopped = true;
    const anyContextLost = p.contexts.some((c) => {
      try { return typeof c.isContextLost === 'function' && c.isContextLost(); } catch (_) { return true; }
    });
    return {
      samples: p.samples,
      shaderLinks: p.shaderLinks,
      glHealth: {
        contextLostEvents: p.contextLostEvents,
        anyContextLost,
        contextCount: p.contexts.length,
      },
    };
  });

  const retryInfo = failOnce ? { targetIndex: targetIdx, failedUrl: fault.failedUrl, retriedOk: fault.retriedOk, expected503Logs: expectedFaultErrors.length } : null;
  const report = analyzeTitleSamples(result.samples, errors, modeName, retryInfo, result.glHealth);
  report.interactiveOk = interactiveOk;

  await page.close();
  if (ownContext) await ctx.close();
  return report;
}

async function runLiveriesMode({ immediate = false } = {}) {
  resetFault({ armed: false, cacheControl: 'public, max-age=3600' });
  const ctx = await browser.newContext({ viewport: { width: ARGS.width, height: ARGS.height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err && err.message ? err.message : String(err)}`);
  });
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' })
  );
  await page.addInitScript(installProbeInitScript);
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });

  // Wait until title is interactive
  await page.waitForFunction(() => {
    const p = window.__bootAudit;
    return !!(p && p.samples.some((s) => s.menuInteractive));
  }, { timeout: 45000 });

  let idleWaitMs = 0;
  if (!immediate) {
    // Enter a career (Hub) just like a real player, which automatically triggers background
    // idle preloading of Driver, Helmet, Team Wear, Garage, and Paddock views.
    const tIdle0 = Date.now();
    await page.evaluate(() => {
      window.__game.career.create({ teamId: 'ferrari', manager: { name: 'Audit' } });
    });
    await page.waitForFunction(() => window.__bootIdleReady === true, { timeout: 30000 });
    idleWaitMs = Date.now() - tIdle0;
  }

  const viewReports = {};

  async function measureView(viewKey, triggerFn, { flat = false, holdMs = 1500, requireZeroLinks = !immediate } = {}) {
    await page.evaluate((isFlat) => {
      window.__bootAudit.canvasMode = isFlat ? 'flat' : 'showroom';
      window.__bootAudit._markStart = window.__bootAudit.samples.length;
    }, flat);

    const errBefore = errors.length;
    await triggerFn();
    await page.waitForTimeout(holdMs);
    await page.waitForFunction(() => {
      const p = window.__bootAudit;
      return !!(p && (p.samples.length - (p._markStart || 0)) >= 8);
    }, { timeout: 3000 }).catch(() => {});

    const slice = await page.evaluate(() => {
      const p = window.__bootAudit;
      const start = p._markStart || 0;
      return {
        before: start > 0 ? p.samples[start - 1] : null,
        samples: p.samples.slice(start),
      };
    });

    const samples = slice.samples;
    const baseLinks = slice.before ? slice.before.showroomShaderLinks : (samples[0] ? samples[0].showroomShaderLinks : 0);
    const endLinks = samples.length ? samples[samples.length - 1].showroomShaderLinks : baseLinks;
    const baseTotalLinks = slice.before ? slice.before.totalShaderLinks : (samples[0] ? samples[0].totalShaderLinks : 0);
    const endTotalLinks = samples.length ? samples[samples.length - 1].totalShaderLinks : baseTotalLinks;

    const minPx = flat ? 80 : SUBJECT_VISIBLE_MIN_PX;
    const pxKey = flat ? 'flatPixels' : 'carPixels';
    const emptySamples = flat
      ? samples.filter((s) => s.flatVisible && s[pxKey] < minPx)
      : samples.filter((s) => s[pxKey] < minPx);
    const spinnerSamples = samples.filter((s) => s.spinnerVisible);
    const firstPx = samples.length ? samples[0][pxKey] : 0;
    const peakPx = samples.reduce((m, s) => Math.max(m, s[pxKey]), 0);
    const minObservedPx = samples.reduce((m, s) => Math.min(m, s[pxKey]), Infinity);
    const firstNonEmpty = flat
      ? samples.find((s) => s.flatVisible && s[pxKey] >= minPx)
      : samples.find((s) => s[pxKey] >= minPx);
    const t0 = samples.length ? samples[0].t : 0;
    const timeToVisibleMs = firstNonEmpty ? +(firstNonEmpty.t - t0).toFixed(1) : null;
    const newErrors = errors.slice(errBefore);

    const checks = {
      hasSamples: samples.length > 5,
      subjectRendered: firstNonEmpty != null && peakPx >= minPx,
      noEmptyFrame: emptySamples.length === 0,
      noSpinner: spinnerSamples.length === 0,
      zeroConsoleErrors: newErrors.length === 0,
      ...(requireZeroLinks ? {
        zeroShowroomShaderLinks: (endLinks - baseLinks) === 0,
        zeroTotalShaderLinks: (endTotalLinks - baseTotalLinks) === 0,
      } : {}),
    };
    viewReports[viewKey] = {
      pass: Object.values(checks).every(Boolean),
      checks,
      metrics: {
        sampleCount: samples.length,
        emptySampleCount: emptySamples.length,
        spinnerSampleCount: spinnerSamples.length,
        firstPx,
        minPx: Number.isFinite(minObservedPx) ? minObservedPx : 0,
        peakPx,
        timeToVisibleMs,
        showroomShaderLinks: endLinks - baseLinks,
        totalShaderLinks: endTotalLinks - baseTotalLinks,
        newErrors,
      },
    };
  }

  // 1. Open Liveries (Car view)
  await measureView('car', async () => {
    await page.evaluate((needCreate) => {
      if (needCreate) window.__game.career.create({ teamId: 'ferrari', manager: { name: 'Audit' } });
      window.__shell.nav('livery');
    }, immediate);
  }, { flat: false, holdMs: 1400 });

  // 2. Click Driver view
  await measureView('driver', async () => {
    const btn = page.locator('.livery-sw-main button', { hasText: /^Driver$/i });
    await btn.waitFor({ state: 'visible', timeout: 5000 });
    await btn.click();
  }, { flat: false, holdMs: immediate ? 2600 : 1400 });

  // 3. Click Helmet view
  await measureView('helmet', async () => {
    const btn = page.locator('.livery-sw-main button', { hasText: /^Helmet$/i });
    await btn.waitFor({ state: 'visible', timeout: 5000 });
    await btn.click();
  }, { flat: false, holdMs: immediate ? 2200 : 1400 });

  // 4. Check Team Wear, Garage, and Paddock (figure-stage 3D canvases)
  for (const [key, label] of [['teamwear', 'Team'], ['garage', 'Garage'], ['paddock', 'Paddock']]) {
    await measureView(key, async () => {
      const btn = page.locator('.livery-sw-main button', { hasText: new RegExp(`^${label}$`, 'i') });
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      await btn.click();
    }, { flat: true, holdMs: immediate ? 2600 : 1200 });
  }

  const glHealth = await page.evaluate(() => {
    const p = window.__bootAudit;
    p.stopped = true;
    const anyContextLost = p.contexts.some((c) => {
      try { return typeof c.isContextLost === 'function' && c.isContextLost(); } catch (_) { return true; }
    });
    return { contextLostEvents: p.contextLostEvents, anyContextLost, contextCount: p.contexts.length };
  });
  await page.close();
  await ctx.close();

  const glOk = glHealth.contextLostEvents === 0 && !glHealth.anyContextLost;
  const corePass = glOk && ['car', 'driver', 'helmet'].every((k) => viewReports[k] && viewReports[k].pass);
  const allPass = glOk && ['car', 'driver', 'helmet', 'teamwear', 'garage', 'paddock'].every((k) => viewReports[k] && viewReports[k].pass);
  return {
    mode: immediate ? 'liveries-immediate' : 'liveries',
    pass: allPass,
    corePass,
    allViewsPass: allPass,
    idleWaitMs,
    glHealth,
    views: viewReports,
  };
}

async function runNoGlMode() {
  resetFault({ armed: false, cacheControl: 'public, max-age=3600' });
  const ctx = await browser.newContext({ viewport: { width: ARGS.width, height: ARGS.height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    errors.push(`[pageerror] ${err && err.message ? err.message : String(err)}`);
  });
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' })
  );
  await page.addInitScript(installProbeInitScript);
  await page.goto(`${BASE_URL}?nogl=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const interactiveOk = await page.waitForFunction(() => {
    const p = window.__bootAudit;
    return !!(p && p.samples.some((s) => s.menuInteractive));
  }, { timeout: 30000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const stage = document.getElementById('stage');
    const still = document.querySelector('#stage .stage-still');
    const title = document.querySelector('.title');
    const boot = document.getElementById('boot');
    const stillCs = still ? getComputedStyle(still) : null;
    const stillRect = still ? still.getBoundingClientRect() : null;
    return {
      ready: window.__ready === true,
      bootPresent: !!boot,
      titleVisible: !!(title && title.getBoundingClientRect().width > 50),
      stageStillClass: !!(stage && stage.classList.contains('still')),
      stillVisible: !!(still && stillCs && stillCs.display !== 'none' && parseFloat(stillCs.opacity) > 0.5 && stillRect && stillRect.width > 100),
      stillBg: stillCs ? stillCs.backgroundImage : '',
    };
  });
  await page.close();
  await ctx.close();
  const checks = {
    titleReached: interactiveOk && info.ready && info.titleVisible && !info.bootPresent,
    stillFallbackVisible: info.stageStillClass && info.stillVisible && /hq\.jpg/.test(info.stillBg),
    zeroConsoleErrors: errors.length === 0,
  };
  return { mode: 'nogl', pass: Object.values(checks).every(Boolean), checks, metrics: { ...info, consoleErrorCount: errors.length, errors } };
}

async function captureContactSheet(tag) {
  resetFault({ armed: false, cacheControl: 'no-store' });
  const ctx = await browser.newContext({ viewport: { width: ARGS.width, height: ARGS.height } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);

  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '[]' })
  );
  await page.addInitScript(installProbeInitScript);

  const tmpDir = path.join('/tmp', `boot_frames_${tag}_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  const frames = [];
  let revealT = null;
  const startWall = Date.now();
  const navPromise = page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });

  // Capture at 0.25 s steps from navigation start until 2.0 s after reveal (max 15 s)
  const STEP_MS = 250;
  let stepIdx = 0;
  while (true) {
    const targetWall = startWall + stepIdx * STEP_MS;
    const wait = targetWall - Date.now();
    if (wait > 2) await new Promise((r) => setTimeout(r, wait));
    const elapsedMs = Date.now() - startWall;
    stepIdx++;

    let state = { boot: true, menu: false, progress: null, carPx: 0 };
    try {
      state = await page.evaluate(() => {
        const p = window.__bootAudit;
        const last = p && p.samples.length ? p.samples[p.samples.length - 1] : null;
        if (!last) return { boot: true, menu: false, progress: null, carPx: 0 };
        return { boot: last.bootVisible, menu: last.menuVisible, interactive: last.menuInteractive, progress: last.progress, carPx: last.carPixels };
      });
    } catch (_) {}

    try {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 });
      const fname = path.join(tmpDir, `f_${String(frames.length).padStart(3, '0')}.jpg`);
      fs.writeFileSync(fname, Buffer.from(data, 'base64'));
      frames.push({ file: fname, tMs: elapsedMs, ...state });
    } catch (_) {}

    if (revealT === null && state.menu) revealT = elapsedMs;
    if (revealT !== null && elapsedMs >= revealT + 2050) break;
    if (elapsedMs >= 20000) break;
  }

  await navPromise.catch(() => {});
  await page.close();
  await ctx.close();

  // Stitch into a labeled JPEG contact sheet using Pillow on pod
  const outSheet = path.join(ARGS.out, `boot-contact-${tag}.jpg`);
  const manifestPath = path.join(tmpDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({ frames, outSheet, revealT, tag }));

  const py = `
import json, math
from PIL import Image, ImageDraw, ImageFont

with open(${JSON.stringify(manifestPath)}) as f:
    meta = json.load(f)

frames = meta['frames']
if not frames:
    raise SystemExit('no frames')

TW, TH = 320, 180
HEADER = 24
COLS = 4
ROWS = math.ceil(len(frames) / COLS)
PAD = 6
TITLE_H = 32
W = COLS * (TW + PAD) + PAD
H = TITLE_H + ROWS * (TH + HEADER + PAD) + PAD

sheet = Image.new('RGB', (W, H), (14, 15, 20))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', 12)
    tfont = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 15)
except Exception:
    font = ImageFont.load_default()
    tfont = font

rev_str = f"{meta['revealT']/1000:.2f}s" if meta['revealT'] is not None else "n/a"
draw.text((10, 7), f"Boot sequence ({meta['tag']}) — 0.25s steps | first menu: {rev_str} | frames: {len(frames)}", fill=(240, 242, 248), font=tfont)

for i, fr in enumerate(frames):
    c = i % COLS
    r = i // COLS
    x = PAD + c * (TW + PAD)
    y = TITLE_H + PAD + r * (TH + HEADER + PAD)
    tag_txt = 'MENU' if fr.get('menu') else ('BOOT' if fr.get('boot') else 'INIT')
    bg = (26, 92, 54) if (fr.get('menu') and fr.get('carPx', 0) >= 250) else ((155, 36, 36) if fr.get('menu') else (38, 42, 54))
    draw.rectangle([x, y, x + TW, y + HEADER], fill=bg)
    p_str = f" {int(fr['progress'])}%" if fr.get('progress') is not None else ""
    label = f"t={fr['tMs']/1000:.2f}s [{tag_txt}{p_str}] px={fr.get('carPx', 0)}"
    draw.text((x + 6, y + 5), label, fill=(255, 255, 255), font=font)
    im = Image.open(fr['file']).convert('RGB').resize((TW, TH), Image.Resampling.LANCZOS)
    sheet.paste(im, (x, y + HEADER))

sheet.save(meta['outSheet'], 'JPEG', quality=86, optimize=True)
print('wrote', meta['outSheet'], W, 'x', H)
`;
  execFileSync('python3', ['-c', py], { stdio: 'inherit' });
  fs.rmSync(tmpDir, { recursive: true, force: true });
  return { sheet: outSheet, frameCount: frames.length, revealT };
}

const results = {
  tag: ARGS.tag,
  dir: ARGS.dir,
  viewport: `${ARGS.width}x${ARGS.height}`,
  timestamp: new Date().toISOString(),
  runs: {},
};

try {
  // Warm cache requires a primed browser context
  if (ARGS.modes.includes('cold')) {
    console.log('\n--- Running mode: cold ---');
    results.runs.cold = await runTitleMode('cold');
    console.log(JSON.stringify(results.runs.cold, null, 2));
  }

  if (ARGS.modes.includes('warm')) {
    console.log('\n--- Running mode: warm (priming HTTP cache first) ---');
    const warmCtx = await browser.newContext({ viewport: { width: ARGS.width, height: ARGS.height } });
    // Prime cache with a full load
    await runTitleMode('warm-prime', { context: warmCtx });
    // Measure fresh page load from warm HTTP cache
    results.runs.warm = await runTitleMode('warm', { context: warmCtx });
    await warmCtx.close();
    console.log(JSON.stringify(results.runs.warm, null, 2));
  }

  if (ARGS.modes.includes('throttle')) {
    console.log('\n--- Running mode: throttle (~5 Mbit/s) ---');
    results.runs.throttle = await runTitleMode('throttle', { throttle: true });
    console.log(JSON.stringify(results.runs.throttle, null, 2));
  }

  if (ARGS.modes.includes('retry')) {
    console.log('\n--- Running mode: retry (fail one random asset once) ---');
    results.runs.retry = await runTitleMode('retry', { failOnce: true });
    console.log(JSON.stringify(results.runs.retry, null, 2));
  }

  if (ARGS.modes.includes('liveries')) {
    console.log('\n--- Running mode: liveries (preloaded: car, driver, helmet, teamwear, garage, paddock) ---');
    results.runs.liveries = await runLiveriesMode({ immediate: false });
    console.log(JSON.stringify(results.runs.liveries, null, 2));
  }

  if (ARGS.modes.includes('liveries-immediate')) {
    console.log('\n--- Running mode: liveries-immediate (0ms post-reveal hidden build: all 6 views) ---');
    results.runs.liveriesImmediate = await runLiveriesMode({ immediate: true });
    console.log(JSON.stringify(results.runs.liveriesImmediate, null, 2));
  }

  if (ARGS.modes.includes('nogl')) {
    console.log('\n--- Running mode: nogl (still-image fallback) ---');
    results.runs.nogl = await runNoGlMode();
    console.log(JSON.stringify(results.runs.nogl, null, 2));
  }

  if (ARGS.contact) {
    console.log(`\n--- Capturing contact sheet (${ARGS.tag}) ---`);
    results.contact = await captureContactSheet(ARGS.tag);
  }
} finally {
  await browser.close();
  server.close();
}

const allPassed = Object.values(results.runs).every((r) => r && r.pass);
results.overallPass = allPassed;

const jsonOut = path.join(ARGS.out, `boot-audit-${ARGS.tag}.json`);
fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));
console.log(`\n=== SUMMARY (${ARGS.tag}) overallPass=${allPassed} ===`);
for (const [k, r] of Object.entries(results.runs)) {
  if (r.metrics) {
    const m = r.metrics;
    console.log(`  ${k.padEnd(18)} ${r.pass ? 'PASS' : 'FAIL'} | title=${m.timeToTitleMs}ms carVis=${m.timeToCarVisibleMs}ms gap=${m.gapMs}ms empty=${m.emptyMenuSampleCount} spinner=${m.spinnerSampleCount} linksAfter=${m.showroomLinksAfterReveal} errs=${m.consoleErrorCount} prog=${m.progressPresent ? (m.progressDrops === 0 ? 'mono' : 'drop') : 'none'} maxStall=${m.maxProgressStallMs}ms@${m.maxProgressStallPct}%`);
  } else if (r.views) {
    const vs = Object.entries(r.views).map(([vk, vr]) => `${vk}:${vr.pass ? 'PASS' : 'FAIL'}(empty=${vr.metrics.emptySampleCount},links=${vr.metrics.totalShaderLinks})`).join(' ');
    console.log(`  ${k.padEnd(18)} ${r.pass ? 'PASS' : 'FAIL'} | ${vs}`);
  }
}
console.log(`Report saved: ${jsonOut}`);

if (ARGS.strict && !allPassed) {
  process.exitCode = 1;
}
