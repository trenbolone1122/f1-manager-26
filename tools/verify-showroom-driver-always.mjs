// GPU-pod visual, functional & performance verification for showroom seated-driver fix (js/showroom.js).
// Usage:
//   POD=rp-render-1201-0716 bash tools/pod.sh run livery_engineer "node tools/verify-showroom-driver-always.mjs"
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT_ROOT = path.resolve(ROOT, 'out/livery_engineer');
const OUT = path.resolve(OUT_ROOT, 'showroom-driver');
fs.mkdirSync(OUT, { recursive: true });

const BASELINE_PATH = path.resolve(ROOT, 'tools/_tmp_baseline_showroom.js');
const BASELINE_SRC = fs.existsSync(BASELINE_PATH) ? fs.readFileSync(BASELINE_PATH, 'utf8') : null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ktx2': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, {
      'content-type': MIME[path.extname(f)] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': 'no-store',
    });
    res.end(data);
  });
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE = `http://127.0.0.1:${port}`;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const summary = { checks: [], errors: [], metrics: {} };
const record = (name, ok, detail = '') => {
  summary.checks.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ` (${detail})` : ''));
};

async function attachGuards(page, errBucket, { trackUrls = null } = {}) {
  await page.addInitScript(() => {
    window.__shaderLinks = 0;
    for (const Ctor of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
      if (!Ctor || !Ctor.prototype || Ctor.prototype.__linkSpied) continue;
      const orig = Ctor.prototype.linkProgram;
      Ctor.prototype.linkProgram = function (...args) {
        if (this && this.canvas && this.canvas.id === 'showroom') {
          window.__shaderLinks = (window.__shaderLinks || 0) + 1;
        }
        return orig.apply(this, args);
      };
      Ctor.prototype.__linkSpied = true;
    }
  });
  await page.route(/^https?:\/\/(localhost|127\.0\.0\.1):8003\//, r =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: r.request().method() === 'GET' ? '[]' : '{}',
    })
  );
  page.on('console', m => {
    if (m.type() === 'error') {
      const s = `[console.error] ${m.text()}`;
      errBucket.push(s);
      console.error(s);
    }
  });
  page.on('pageerror', e => {
    const s = `[pageerror] ${e.stack || e}`;
    errBucket.push(s);
    console.error(s);
  });
  if (trackUrls) page.on('request', r => trackUrls.push(r.url()));
}

async function measureFps(page, frames = 90) {
  return page.evaluate((count) => new Promise((resolve) => {
    const times = [];
    let last = performance.now();
    function tick(now) {
      times.push(now - last);
      last = now;
      if (times.length >= count) {
        times.sort((a, b) => a - b);
        const avg = times.reduce((a, b) => a + b, 0) / times.length;
        const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
        resolve({ fps: +(1000 / avg).toFixed(1), avgMs: +avg.toFixed(2), p95Ms: +p95.toFixed(2) });
        return;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(() => { last = performance.now(); requestAnimationFrame(tick); });
  }), frames);
}

async function clickAngle(page, label) {
  const clicked = await page.evaluate((lbl) => {
    const btns = [...document.querySelectorAll('.livery-sub .livery-sw button, .livery-bar button')];
    const b = btns.find(el => el.textContent.trim().toLowerCase() === lbl.toLowerCase());
    if (!b) return false;
    b.click();
    return true;
  }, label);
  if (!clicked) throw new Error(`Angle button not found: ${label}`);
}

async function selectDriverOnLivery(page, driverCodeOrName) {
  return page.evaluate((needle) => {
    const btns = [...document.querySelectorAll('.livery-sub .livery-sw button, .livery-bar button')];
    const b = btns.find(el => el.textContent.trim().toLowerCase().includes(needle.toLowerCase()));
    if (!b) return false;
    b.click();
    return true;
  }, driverCodeOrName);
}

try {
  // =========================================================================
  // 1. Baseline vs Fixed cold first car frame time (1600x900)
  // =========================================================================
  async function measureFirstCarFrame(useBaseline) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errs = [];
    await attachGuards(page, errs);
    if (useBaseline && BASELINE_SRC) {
      await page.route(/\/js\/showroom\.js(\?.*)?$/, r => r.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: BASELINE_SRC }));
    }
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
    const res = await page.evaluate(async () => {
      const inst = window.__shell.showroom.instance;
      await inst.ready;
      const navToReadyMs = Math.round(performance.now());
      const st = inst.stats();
      return { navToReadyMs, showroomBuildMs: st.firstCarFrameMs ?? null, stats: st };
    });
    await ctx.close();
    return { ...res, errs };
  }

  let baselineMs = null;
  if (BASELINE_SRC) {
    // Warm one throwaway context then measure cold-browser-cache navToReadyMs identically for baseline vs fixed
    await measureFirstCarFrame(true);
    const baseRes = await measureFirstCarFrame(true);
    baselineMs = baseRes.navToReadyMs;
    summary.metrics.baselineFirstCarFrameMs = baselineMs;
    console.log(`METRIC baseline navToReadyMs = ${baselineMs} ms`);
  }
  await measureFirstCarFrame(false);
  const fixedRes = await measureFirstCarFrame(false);
  summary.metrics.fixedFirstCarFrameMs = fixedRes.navToReadyMs;
  summary.metrics.fixedShowroomBuildMs = fixedRes.showroomBuildMs;
  if (baselineMs != null) {
    summary.metrics.firstCarFrameDeltaMs = fixedRes.navToReadyMs - baselineMs;
    console.log(`METRIC fixed navToReadyMs = ${fixedRes.navToReadyMs} ms (showroomBuildMs=${fixedRes.showroomBuildMs} ms, delta: +${fixedRes.navToReadyMs - baselineMs} ms)`);
  }
  record('Cold boot ready waits for seated driver on frame 1', fixedRes.stats.driverSeated === true && fixedRes.stats.modelled === true && fixedRes.errs.length === 0, JSON.stringify({ navToReadyMs: fixedRes.navToReadyMs, showroomBuildMs: fixedRes.showroomBuildMs, baselineMs, deltaMs: summary.metrics.firstCarFrameDeltaMs, driverSeated: fixedRes.stats.driverSeated }));

  // =========================================================================
  // 2. Main 1600x900 Verification: Title, Hub, Ferrari/Hamilton (5 views),
  //    McLaren/Norris (5 views), Helmet/Crown, #44 Perplexity, 3D Picking,
  //    Shader link count after ready, & High-tier FPS
  // =========================================================================
  const mainErrs = [];
  const menuUrls = [];
  const ctxMain = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctxMain.newPage();
  await attachGuards(page, mainErrs, { trackUrls: menuUrls });

  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true && !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });

  const afterReadyMeta = await page.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    await inst.ready;
    await inst.settle();
    inst.renderOnce();
    return { stats: inst.stats(), shaderLinks: window.__shaderLinks || 0 };
  });
  const afterReadyStats = afterReadyMeta.stats;
  const programsAtReady = afterReadyStats.programs;
  const linksAtReady = afterReadyMeta.shaderLinks;
  summary.metrics.programsAtReady = programsAtReady;
  summary.metrics.shaderLinksAtReady = linksAtReady;
  await page.screenshot({ path: path.join(OUT, 'title-screen.png') });
  record('Title screen renders CAD car with seated driver on first frame', afterReadyStats.modelled && afterReadyStats.driverSeated, JSON.stringify(afterReadyStats));

  // Start Ferrari career -> Hub check
  await page.evaluate(async () => {
    window.__game.career.create({ teamId: 'ferrari', name: 'Proof Run' });
    await new Promise(r => setTimeout(r, 150));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  const hubStats = await page.evaluate(() => window.__shell.showroom.instance.stats());
  await page.screenshot({ path: path.join(OUT, 'hub-screen.png') });
  record('Hub screen renders Ferrari car with seated driver', hubStats.modelled && hubStats.driverSeated, JSON.stringify(hubStats));

  // Verify zero race-world assets loaded in menus
  const forbiddenMenu = menuUrls.filter(u =>
    /\/js\/scenery\/(?!quality\.js)/i.test(u) ||
    /\/js\/drive\/(road|world|sim|rapier|track|physics|ai|scenery)/i.test(u) ||
    /\/js\/race\/(view|pitlane|director|environment|audio)/i.test(u) ||
    /rapier.*\.wasm/i.test(u)
  );
  record('Menu showroom loads zero race-world modules', forbiddenMenu.length === 0, forbiddenMenu.length ? forbiddenMenu.join(', ') : `${menuUrls.length} menu requests clean`);

  // Navigate to Livery -> Helmet tab -> select HAM (#44) -> verify Hamilton crown & 3D helmet picking -> switch to Car tab (keeps HAM #44!)
  await page.evaluate(async () => {
    window.__shell.nav('livery');
    await new Promise(r => setTimeout(r, 180));
    const hBtn = [...document.querySelectorAll('.livery-sw-main button')].find(b => /helmet/i.test(b.textContent));
    if (hBtn) hBtn.click();
    await new Promise(r => setTimeout(r, 120));
  });
  const hamSelected = await selectDriverOnLivery(page, 'HAM');
  await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 120));
    const topBtn = [...document.querySelectorAll('.livery-sub .livery-sw button')].find(b => b.textContent.trim().toLowerCase() === 'top');
    if (topBtn) topBtn.click();
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  await page.screenshot({ path: path.join(OUT, 'hamilton-helmet-crown.png') });
  const helmetPick = await page.evaluate(() => {
    const hero = document.querySelector('.livery-hero');
    const inst = window.__shell.showroom.instance;
    const r = hero.getBoundingClientRect();
    const hits = new Set();
    for (let gy = 0.22; gy <= 0.78; gy += 0.05) {
      for (let gx = 0.25; gx <= 0.75; gx += 0.05) {
        const h = inst.pick(r.left + r.width * gx, r.top + r.height * gy);
        if (h && h.slotId) hits.add(h.slotId);
      }
    }
    return [...hits];
  });
  record('3D helmet slot picking intact (Hamilton crown)', hamSelected && helmetPick.includes('helmetTop'), `ham=${hamSelected}, slots=${helmetPick.join(', ')}`);

  // Switch back to Car tab (retains Hamilton #44!) and capture all 5 views at 1600x900
  await page.evaluate(async () => {
    const cBtn = [...document.querySelectorAll('.livery-sw-main button')].find(b => /^car$/i.test(b.textContent.trim()));
    if (cBtn) cBtn.click();
    await new Promise(r => setTimeout(r, 150));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });

  const VIEW_LIST = [
    ['car', 'Front'],
    ['side', 'Side'],
    ['top', 'Top'],
    ['rear', 'Rear'],
    ['onboard', 'On board'],
  ];
  const ferrariViewStats = {};
  for (const [viewId, btnLabel] of VIEW_LIST) {
    await clickAngle(page, btnLabel);
    const st = await page.evaluate(async () => {
      const inst = window.__shell.showroom.instance;
      await inst.settle();
      inst.renderOnce();
      return inst.stats();
    });
    ferrariViewStats[viewId] = st;
    await page.screenshot({ path: path.join(OUT, `ferrari-${viewId}.png`) });
  }
  const ferrariIs44 = /^ferrari\|44\|/.test(ferrariViewStats.car.livery || '');
  const ferrariAllSeated = ferrariIs44 && VIEW_LIST.every(([v]) => ferrariViewStats[v].driverSeated === true && ferrariViewStats[v].view === v);
  record('Ferrari/Hamilton (#44) all 5 car views have seated driver', ferrariAllSeated, JSON.stringify({ is44: ferrariIs44, views: Object.fromEntries(VIEW_LIST.map(([v]) => [v, { view: ferrariViewStats[v].view, driverSeated: ferrariViewStats[v].driverSeated, programs: ferrariViewStats[v].programs }])) }));

  // Verify FPS on high tier (1600x900) in 'car' and 'onboard'
  await clickAngle(page, 'Front');
  await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
  const fpsHighCar = await measureFps(page, 90);
  await clickAngle(page, 'On board');
  await page.evaluate(async () => { await window.__shell.showroom.instance.settle(); });
  const fpsHighOnboard = await measureFps(page, 90);
  summary.metrics.fpsHigh = { car: fpsHighCar, onboard: fpsHighOnboard };
  record('High tier (1600x900) holds ~60 fps in car & onboard views', fpsHighCar.fps >= 55 && fpsHighOnboard.fps >= 55, `car=${fpsHighCar.fps} fps, onboard=${fpsHighOnboard.fps} fps`);

  // Verify 3D slot picking on car (including steeringWheel & car body slots)
  await clickAngle(page, 'Front');
  await page.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.setCamera(inst.pose().cur);
    inst.renderOnce();
  });
  const carPick = await page.evaluate(() => {
    const hero = document.querySelector('.livery-hero');
    const inst = window.__shell.showroom.instance;
    const r = hero.getBoundingClientRect();
    const hits = new Set();
    for (let gy = 0.20; gy <= 0.85; gy += 0.05) {
      for (let gx = 0.15; gx <= 0.85; gx += 0.05) {
        const h = inst.pick(r.left + r.width * gx, r.top + r.height * gy);
        if (h && h.slotId) hits.add(h.slotId);
      }
    }
    return [...hits];
  });
  record('3D car slot picking intact with seated driver', carPick.length >= 4 && carPick.some(s => /sidepod|nose|engineCover|frontWing|rearWing|wheelCover/.test(s)), carPick.join(', '));

  // Switch career to McLaren -> select Norris (NOR, driver 0) on Helmet then Car -> capture all 5 views at 1600x900
  await page.evaluate(async () => {
    window.__game.career.create({ teamId: 'mclaren', name: 'McLaren Proof' });
    await new Promise(r => setTimeout(r, 150));
    window.__shell.nav('livery');
    await new Promise(r => setTimeout(r, 150));
    const hBtn = [...document.querySelectorAll('.livery-sw-main button')].find(b => /helmet/i.test(b.textContent));
    if (hBtn) hBtn.click();
    await new Promise(r => setTimeout(r, 100));
  });
  await selectDriverOnLivery(page, 'NOR');
  await page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 100));
    const cBtn = [...document.querySelectorAll('.livery-sw-main button')].find(b => /^car$/i.test(b.textContent.trim()));
    if (cBtn) cBtn.click();
    await new Promise(r => setTimeout(r, 150));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });

  const mclarenViewStats = {};
  for (const [viewId, btnLabel] of VIEW_LIST) {
    await clickAngle(page, btnLabel);
    const st = await page.evaluate(async () => {
      const inst = window.__shell.showroom.instance;
      await inst.settle();
      inst.renderOnce();
      return inst.stats();
    });
    mclarenViewStats[viewId] = st;
    await page.screenshot({ path: path.join(OUT, `mclaren-${viewId}.png`) });
  }
  const mclarenIsNor = /^mclaren\|(1|4)\|/.test(mclarenViewStats.car.livery || '');
  const mclarenAllSeated = mclarenIsNor && VIEW_LIST.every(([v]) => mclarenViewStats[v].driverSeated === true && mclarenViewStats[v].view === v);
  record('McLaren/Norris all 5 car views have seated driver', mclarenAllSeated, JSON.stringify({ isNor: mclarenIsNor, liveryHead: (mclarenViewStats.car.livery || '').slice(0, 18), views: Object.fromEntries(VIEW_LIST.map(([v]) => [v, { view: mclarenViewStats[v].view, driverSeated: mclarenViewStats[v].driverSeated, programs: mclarenViewStats[v].programs }])) }));

  // Verify Drivers page renders cleanly
  await page.evaluate(async () => {
    window.__shell.nav('drivers');
    await new Promise(r => setTimeout(r, 200));
  });
  await page.screenshot({ path: path.join(OUT, 'drivers-page.png') });

  // Verify ZERO WebGL linkProgram calls after ready across all views, helmet tab, drivers page, and team swap
  const endMeta = await page.evaluate(() => ({
    programs: window.__shell.showroom.instance.stats().programs,
    shaderLinks: window.__shaderLinks || 0,
  }));
  summary.metrics.programsAtEnd = endMeta.programs;
  summary.metrics.shaderLinksAtEnd = endMeta.shaderLinks;
  summary.metrics.postReadyShaderLinks = endMeta.shaderLinks - linksAtReady;
  record('Zero shader links after ready across all views and swaps', endMeta.shaderLinks === linksAtReady, `linkProgram ready=${linksAtReady} end=${endMeta.shaderLinks} delta=${endMeta.shaderLinks - linksAtReady} (progs ${programsAtReady}->${endMeta.programs})`);
  record('Main 1600x900 run has 0 console/page errors', mainErrs.length === 0, mainErrs.length ? mainErrs.join(' | ') : '0 errors');
  await ctxMain.close();

  // =========================================================================
  // 3. Cold-Cache 4 Mbit/s Throttled "On board" Click Captured at t = 0.2 s
  // =========================================================================
  const throttleErrs = [];
  const ctxSlow = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  const slowPage = await ctxSlow.newPage();
  await attachGuards(slowPage, throttleErrs);
  const cdpSlow = await ctxSlow.newCDPSession(slowPage);
  await cdpSlow.send('Network.enable');
  await cdpSlow.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdpSlow.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 40,
    downloadThroughput: 500000,
    uploadThroughput: 250000,
  });

  await slowPage.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await slowPage.waitForFunction(() => window.__ready === true && !!window.__game && !!window.__shell, null, { timeout: 120000 });
  await slowPage.evaluate(() => {
    window.__game.career.create({ teamId: 'ferrari', name: 'Cold 4Mbps' });
    window.__shell.nav('livery');
  });
  // Wait for showroom module to instantiate while ~14 MB driver/car GLBs are STILL downloading at 4 Mbit/s
  await slowPage.waitForFunction(() => !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
  await slowPage.waitForSelector('.livery-sub .livery-sw button', { timeout: 60000 });
  // Click "On board" immediately while cold 4 Mbit/s download is in flight
  await clickAngle(slowPage, 'On board');
  // Capture EXACTLY 0.2 s (200 ms) after clicking "On board"
  await slowPage.waitForTimeout(200);
  const stateAt200ms = await slowPage.evaluate(() => {
    const inst = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    const ov = document.querySelector('.sr-stage-state');
    const ovVisible = !!(ov && !ov.hidden);
    const ovText = ov ? ov.textContent.trim() : '';
    return {
      hasInst: !!inst,
      stats: inst ? inst.stats() : null,
      overlayVisible: ovVisible,
      overlayText: ovText,
    };
  });
  await slowPage.screenshot({ path: path.join(OUT, 'cold-4mbps-onboard-0.2s.png') });
  const neverEmptyAt200ms = !!(stateAt200ms.stats && (
    (stateAt200ms.stats.view === 'onboard' && stateAt200ms.stats.driverSeated === true) ||
    (stateAt200ms.stats.view !== 'onboard' && stateAt200ms.overlayVisible === true && stateAt200ms.stats.overlay === 'loading')
  ));
  record('Cold-cache 4 Mbit/s: 0.2 s after clicking On board shows loader or seated driver, never empty tub', neverEmptyAt200ms, JSON.stringify(stateAt200ms));

  // Now wait for the 4 Mbit/s download to finish and confirm full seated cockpit appears cleanly!
  await slowPage.waitForFunction(() => {
    const inst = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
    if (!inst) return false;
    const st = inst.stats();
    return st.driverSeated === true && st.view === 'onboard' && !st.loading;
  }, null, { timeout: 120000 });
  await slowPage.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  const stateAfterSlow = await slowPage.evaluate(() => window.__shell.showroom.instance.stats());
  await slowPage.screenshot({ path: path.join(OUT, 'cold-4mbps-onboard-ready.png') });
  record('Cold-cache 4 Mbit/s: On board resolves cleanly with seated driver', stateAfterSlow.driverSeated === true && stateAfterSlow.view === 'onboard' && throttleErrs.length === 0, JSON.stringify({ stateAfterSlow, errs: throttleErrs.length }));
  await ctxSlow.close();

  // =========================================================================
  // 4. Retry Recovery & Permanent Failure Surfacing (No Silent Catch!)
  // =========================================================================
  // 4a. Fail driver_body twice (503), succeed on 3rd attempt -> driver seats!
  const ctxRetry = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const retryPage = await ctxRetry.newPage();
  const retryErrs = [];
  await attachGuards(retryPage, retryErrs);
  let failCount = 0;
  await retryPage.route(/driver_body/i, route => {
    failCount++;
    if (failCount <= 2) return route.fulfill({ status: 503, body: 'transient' });
    return route.continue();
  });
  await retryPage.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await retryPage.waitForFunction(() => !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
  const retryStats = await retryPage.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    await inst.ready;
    await inst.settle();
    return inst.stats();
  });
  record('Transient driver failure retries automatically and seats driver', failCount >= 3 && retryStats.driverSeated === true, `requests=${failCount}, driverSeated=${retryStats.driverSeated}`);
  await ctxRetry.close();

  // 4b. Fail ALL driver_body requests (503) -> never shows empty cockpit, surfaces error reason!
  const ctxFail = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const failPage = await ctxFail.newPage();
  await attachGuards(failPage, []); // 503 console resource errors expected in fault-injection test only
  let permanentFails = 0;
  await failPage.route(/driver_body/i, route => {
    permanentFails++;
    return route.fulfill({ status: 503, body: 'offline' });
  });
  await failPage.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await failPage.waitForFunction(() => window.__ready === true && !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
  await failPage.evaluate(async () => {
    window.__game.career.create({ teamId: 'ferrari', name: 'Fault Check' });
    window.__shell.nav('livery');
    await window.__shell.showroom.instance.ready;
  });
  await failPage.waitForSelector('.livery-sub .livery-sw button', { timeout: 30000 });
  await clickAngle(failPage, 'On board');
  await failPage.waitForFunction(() => {
    const ov = document.querySelector('.sr-stage-state');
    return ov && !ov.hidden && ov.dataset.mode === 'error';
  }, null, { timeout: 30000 });
  const failState = await failPage.evaluate(() => {
    const inst = window.__shell.showroom.instance;
    const ov = document.querySelector('.sr-stage-state');
    return {
      stats: inst.stats(),
      mode: ov ? ov.dataset.mode : null,
      text: ov ? ov.textContent.trim() : '',
    };
  });
  await failPage.screenshot({ path: path.join(OUT, 'fault-onboard-unavailable.png') });
  record('Permanent driver failure retries, blocks onboard, and surfaces reason', permanentFails >= 8 && permanentFails <= 64 && failState.stats.view !== 'onboard' && failState.stats.driverSeated === false && failState.mode === 'error' && /unavailable|failed/i.test(failState.text), JSON.stringify({ permanentFails, view: failState.stats.view, mode: failState.mode, text: failState.text }));
  await ctxFail.close();

  // =========================================================================
  // 5. Tier FPS Checks: med (1600x900), low (1600x900), and Phone (375x812)
  // =========================================================================
  async function verifyTier(label, qParam, viewport, capturePrefix = null) {
    const errs = [];
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    await attachGuards(p, errs);
    await p.goto(`${BASE}/index.html?q=${qParam}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await p.waitForFunction(() => window.__ready === true && !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
    await p.evaluate(async () => {
      window.__game.career.create({ teamId: 'ferrari', name: 'Tier Test' });
      window.__shell.nav('livery');
      const inst = window.__shell.showroom.instance;
      await inst.ready;
      await inst.settle();
    });
    const beforeMeta = await p.evaluate(() => {
      const inst = window.__shell.showroom.instance;
      inst.renderOnce();
      return { stats: inst.stats(), shaderLinks: window.__shaderLinks || 0 };
    });
    const stCar = beforeMeta.stats;
    if (capturePrefix) await p.screenshot({ path: path.join(OUT, `${capturePrefix}-car.png`) });
    const fpsCar = await measureFps(p, 75);
    await p.evaluate(async () => {
      const inst = window.__shell.showroom.instance;
      inst.show({ teamId: 'ferrari', driverId: 'hamilton', view: 'onboard' });
      await inst.settle();
      inst.renderOnce();
    });
    const afterMeta = await p.evaluate(() => ({
      stats: window.__shell.showroom.instance.stats(),
      shaderLinks: window.__shaderLinks || 0,
    }));
    const stOnboard = afterMeta.stats;
    if (capturePrefix) await p.screenshot({ path: path.join(OUT, `${capturePrefix}-onboard.png`) });
    const fpsOnboard = await measureFps(p, 75);
    await ctx.close();
    const linkDelta = afterMeta.shaderLinks - beforeMeta.shaderLinks;
    const ok = stCar.driverSeated && stOnboard.driverSeated && fpsCar.fps >= 55 && fpsOnboard.fps >= 55 && linkDelta === 0 && errs.length === 0;
    record(`${label} tier: driver seated, 60 fps, 0 post-ready shader links, 0 errors`, ok, `car=${fpsCar.fps} fps, onboard=${fpsOnboard.fps} fps, lodCar=${stCar.lod}, linkDelta=${linkDelta}, progs=${stCar.programs}->${stOnboard.programs}, errs=${errs.length}`);
    summary.metrics[`tier_${label}`] = { fpsCar, fpsOnboard, stCar, stOnboard, linkDelta, errs: errs.length };
  }

  await verifyTier('med', 'med', { width: 1600, height: 900 });
  await verifyTier('low', 'low', { width: 1600, height: 900 });
  await verifyTier('phone375', 'low', { width: 375, height: 812 }, 'phone-375');

  // =========================================================================
  // 6. Assemble Labeled Proof Contact Sheet -> out/livery_engineer/showroom-driver-proof.png
  // =========================================================================
  const PANELS = [
    ['ferrari-car.png', 'Ferrari / Hamilton - Front'],
    ['ferrari-side.png', 'Ferrari / Hamilton - Side'],
    ['ferrari-top.png', 'Ferrari / Hamilton - Top'],
    ['ferrari-rear.png', 'Ferrari / Hamilton - Rear'],
    ['ferrari-onboard.png', 'Ferrari / Hamilton - On board'],
    ['cold-4mbps-onboard-0.2s.png', 'Cold 4 Mbit/s - 0.2 s after On board click'],
    ['mclaren-car.png', 'McLaren / Norris - Front'],
    ['mclaren-side.png', 'McLaren / Norris - Side'],
    ['mclaren-top.png', 'McLaren / Norris - Top'],
    ['mclaren-rear.png', 'McLaren / Norris - Rear'],
    ['mclaren-onboard.png', 'McLaren / Norris - On board'],
    ['cold-4mbps-onboard-ready.png', 'Cold 4 Mbit/s - On board ready (seated driver)'],
  ];

  const ctxSheet = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const sheetPage = await ctxSheet.newPage();
  const dataUrls = PANELS.map(([file, label]) => ({
    label,
    url: 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, file)).toString('base64'),
  }));
  const sheetB64 = await sheetPage.evaluate(async (items) => {
    const cols = 3, rows = 4;
    const cw = 640, ch = 360, labelH = 34, gap = 12, pad = 16;
    const W = pad * 2 + cols * cw + (cols - 1) * gap;
    const H = pad * 2 + rows * (ch + labelH) + (rows - 1) * gap + 44;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const x = cv.getContext('2d');
    x.fillStyle = '#08090c';
    x.fillRect(0, 0, W, H);
    x.fillStyle = '#ffffff';
    x.font = 'bold 22px system-ui, sans-serif';
    x.fillText('Showroom Seated Driver Proof (1600x900 captures + 4 Mbit/s cold-cache 0.2 s check)', pad, 34);
    for (let i = 0; i < items.length; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      const ox = pad + col * (cw + gap);
      const oy = 48 + pad + row * (ch + labelH + gap);
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = items[i].url;
      });
      x.fillStyle = '#14161e';
      x.fillRect(ox, oy, cw, ch + labelH);
      x.drawImage(img, ox, oy, cw, ch);
      x.fillStyle = '#0e1017';
      x.fillRect(ox, oy + ch, cw, labelH);
      x.fillStyle = '#f2f4f8';
      x.font = '600 15px system-ui, sans-serif';
      x.fillText(items[i].label, ox + 10, oy + ch + 22);
      x.strokeStyle = 'rgba(255,255,255,0.16)';
      x.strokeRect(ox + 0.5, oy + 0.5, cw - 1, ch + labelH - 1);
    }
    return cv.toDataURL('image/png').split(',')[1];
  }, dataUrls);
  fs.writeFileSync(path.join(OUT_ROOT, 'showroom-driver-proof.png'), Buffer.from(sheetB64, 'base64'));
  await ctxSheet.close();

  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  const failed = summary.checks.filter(c => !c.ok);
  console.log(`\nSUMMARY: ${summary.checks.length - failed.length}/${summary.checks.length} PASS`);
  if (failed.length) {
    console.error('FAILED CHECKS:', failed);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
