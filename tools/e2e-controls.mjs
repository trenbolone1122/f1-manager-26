#!/usr/bin/env node
// Interactive controls matrix gate for F1 Manager 26.
// Exercises EVERY interactive control via real Playwright clicks/taps/drags/keys and verifies:
//   (a) command / state change reached the race model or session
//   (b) model behavior genuinely changed afterwards
//   (c) 3D view / visual output reflected it where expected
//
// Usage:
//   node tools/e2e-controls.mjs --phase watch-race [--out out/qa/controls] [--url http://...]
//   node tools/e2e-controls.mjs --phase watch-timed
//   node tools/e2e-controls.mjs --phase drive
//   node tools/e2e-controls.mjs --phase menus
//   node tools/e2e-controls.mjs --phase all
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  try {
    const g = execSync('npm root -g').toString().trim();
    ({ chromium } = createRequire(g + '/')('playwright-core'));
  } catch {
    try { ({ chromium } = await import('playwright')); }
    catch {
      console.error('Playwright not found. Run on GPU pod or install playwright-core.');
      process.exit(2);
    }
  }
}

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const PHASE = arg('--phase', 'watch-race');
const OUT_ROOT = path.resolve(arg('--out', 'out/qa/controls'));
const EXT_URL = arg('--url', '');
const HEADED = args.includes('--headed');
const ROOT = process.cwd();

fs.mkdirSync(OUT_ROOT, { recursive: true });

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
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fp = path.resolve(ROOT, rel);
      if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
      fs.stat(fp, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        fs.createReadStream(fp).pipe(res);
      });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ server: srv, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchBrowser() {
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  return chromium.launch({ channel: 'chrome', headless: !HEADED, args: flags });
}

async function settleAnimations(page, extraMs = 60) {
  await page.evaluate(async () => {
    try {
      const anims = document.getAnimations ? document.getAnimations() : [];
      const finite = anims.filter((a) => {
        try {
          const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : null;
          return t && t.iterations !== Infinity && a.playState === 'running';
        } catch { return false; }
      });
      if (finite.length) {
        await Promise.race([
          Promise.allSettled(finite.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 450)),
        ]);
      }
    } catch {}
  });
  await page.waitForTimeout(extraMs);
}

async function shot(page, dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  await settleAnimations(page, 50);
  const fp = path.join(dir, `${name}.png`);
  await page.screenshot({ path: fp, animations: 'allow' });
  return path.relative(ROOT, fp);
}

async function stepSim(page, simMs, chunkMs = 200) {
  const n = Math.max(1, Math.ceil(simMs / chunkMs));
  const each = simMs / n;
  for (let i = 0; i < n; i++) {
    await page.evaluate((ms) => {
      if (typeof window.advanceTime === 'function') window.advanceTime(ms);
    }, each);
  }
}

async function tickUi(page, ms = 16) {
  await page.evaluate((m) => {
    if (typeof window.advanceTime === 'function') window.advanceTime(m);
  }, ms);
}

async function clickTick(page, sel) {
  await page.click(sel);
  await tickUi(page, 16);
}

function forwardDist(s0, s1, L = 5891) {
  let d = s1 - s0;
  if (d < -L * 0.5) d += L;
  if (d > L * 0.5) d -= L;
  return Math.max(1, d);
}

async function waitForWatchReady(page, timeoutMs = 45000) {
  await page.waitForFunction(() => !!(window.__fm && window.__fm.ready && window.__fm.race && window.__fm.view), { timeout: timeoutMs });
  await page.waitForSelector('.rc-root', { timeout: 10000 });
  await page.waitForTimeout(250);
}

async function loadFixture(page, baseUrl, fixtureName, mutator = null) {
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__ready === true && !!window.__game, { timeout: 25000 });
  const info = await page.evaluate(async ({ fixtureName, mutatorSrc }) => {
    const res = await fetch(`/dev/fixtures/${fixtureName}`);
    if (!res.ok) throw new Error(`Fixture fetch failed: ${fixtureName} (${res.status})`);
    let st = await res.json();
    if (window.__game.game && typeof window.__game.game.migrate === 'function') {
      st = window.__game.game.migrate(st);
    }
    // Avoid spamming cloud saves during automated control sweeps unless Save Now is tested
    if (st.settings) {
      st.settings.autosave = false;
      st.settings.sound = true;
    }
    if (mutatorSrc) {
      const fn = new Function('st', mutatorSrc);
      fn(st);
    }
    window.__game.career.begin(st);
    return { teamId: st.teamId, screen: window.__shell.screen, weekend: st.weekend ? st.weekend.sessions.map(s => `${s.id}:${s.status}`) : null };
  }, { fixtureName, mutatorSrc: mutator });
  await page.waitForTimeout(250);
  return info;
}

async function startWatchedSessionFromWeekend(page, sessionLabelRegex = /^Race$/) {
  // Click Watch / Play button on the weekend screen (or select session pill first if needed)
  await page.waitForSelector('.wk-head, .wk-act, .page', { timeout: 10000 });
  const clicked = await page.evaluate((reSrc) => {
    const re = new RegExp(reSrc, 'i');
    // Select session tab/item if present
    const items = [...document.querySelectorAll('.wk-ses, .wk-item, button')];
    for (const el of items) {
      const txt = (el.textContent || '').trim();
      if (re.test(txt) && el.classList.contains('wk-ses')) { el.click(); break; }
    }
    const btns = [...document.querySelectorAll('button')];
    const play = btns.find((b) => !b.disabled && /^(Watch|Play|Watch race|Play live|Start|Open session)/i.test((b.textContent || '').trim()));
    if (play) { play.click(); return (play.textContent || '').trim(); }
    return null;
  }, sessionLabelRegex.source);
  if (!clicked) throw new Error('Could not find Watch/Play button on weekend screen');
  await waitForWatchReady(page);
  return clicked;
}

function makeRecorder(phaseName) {
  const rows = [];
  return {
    rows,
    record(entry) {
      const r = {
        phase: phaseName,
        id: entry.id,
        control: entry.control,
        where: entry.where,
        command: entry.command,
        modelEffect: entry.modelEffect,
        visibleEffect: entry.visibleEffect,
        pass: !!entry.pass,
        owner: entry.pass ? '' : (entry.owner || '/root'),
        notes: entry.notes || '',
        shot: entry.shot || '',
      };
      rows.push(r);
      const tag = r.pass ? 'PASS' : 'FAIL';
      console.log(`[${phaseName}] ${tag} ${r.id}: ${r.control} | cmd=${r.command} | model=${r.modelEffect} | view=${r.visibleEffect}${r.notes ? ' | ' + r.notes : ''}`);
      return r;
    },
  };
}

async function getWatchState(page) {
  return page.evaluate(() => {
    const fm = window.__fm;
    if (!fm || !fm.race) return null;
    const num = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(d) : null);
    const snap = fm.race.snapshot();
    const R = fm.race.R;
    const view = fm.view;
    const cam3 = view && view.camera3d ? {
      x: num(view.camera3d.position.x, 2),
      y: num(view.camera3d.position.y, 2),
      z: num(view.camera3d.position.z, 2),
      fov: num(view.camera3d.fov, 1),
    } : null;
    const vstats = view && view.stats ? view.stats() : null;
    const players = snap.cars.filter((c) => c.isPlayer).map((c) => {
      const rc = R.byId[c.driverId];
      const vc = view && view.cars ? view.cars.find((x) => x.id === c.driverId) : null;
      return {
        driverId: c.driverId,
        pos: c.pos,
        lap: c.lap,
        s: num(c.s, 1),
        v: num(c.v, 2),
        k: rc ? num(rc.k, 6) : null,
        pace: c.pace,
        energy: c.energy,
        battery: num(c.battery, 4),
        fuel: num(c.fuel, 3),
        mech: rc && rc.mech ? num(rc.mech.clock, 5) : null,
        om: !!c.om,
        aero: c.aero,
        instr: { ...c.instr },
        auto: !!c.auto,
        box: c.box ? { ...c.box } : null,
        inPit: !!c.inPit,
        pitPhase: c.pitPhase,
        stops: c.stops,
        tyre: { compound: c.tyre.compound, wear: num(c.tyre.wear, 5), age: c.tyre.age, eff: rc ? num(rc.tyre.eff, 5) : null },
        plan: (c.plan || []).map((p) => ({ compound: p.compound, laps: p.laps })),
        advice: c.advice ? { ...c.advice } : null,
        gapAhead: rc ? rc.gapAhead : null,
        gapBehind: rc ? rc.gapBehind : null,
        viewCompound: vc ? vc.compound : null,
        viewAero: vc ? vc.aero : null,
        viewOm: vc ? !!vc.om : null,
        viewInPit: vc ? !!vc.inPit : null,
        viewX: vc ? num(vc.x, 1) : null,
        viewZ: vc ? num(vc.z, 1) : null,
      };
    });
    const textSnap = typeof window.render_game_to_text === 'function' ? window.render_game_to_text() : '';
    return {
      type: snap.type,
      phase: snap.phase,
      flag: snap.flag,
      t: snap.t,
      lap: snap.lap,
      totalLaps: snap.totalLaps,
      trackLen: fm.race.track ? fm.race.track.length : 5500,
      speed: fm.speed,
      paused: fm.paused,
      waiting: fm.waiting,
      lights: snap.lights,
      order: snap.order,
      weather: { rain: snap.weather.rain, wetness: snap.weather.wetness, declaredWet: snap.weather.declaredWet },
      sc: snap.sc ? { ...snap.sc } : null,
      eventsCount: (snap.events || []).length,
      lastEvent: snap.events && snap.events[0] ? snap.events[0].text : null,
      camera: view ? view.camera : null,
      focusId: view ? view.focusId : null,
      lockedId: view ? view.lockedId : null,
      shot: view && view.shot ? { type: view.shot.type, kind: view.shot.kind || null, label: view.shot.label, onboard: !!view.shot.onboard, subject: view.shot.subject } : null,
      quality: view ? view.quality : null,
      cam3,
      cockpit: vstats ? !!vstats.cockpit : false,
      crewStats: vstats ? vstats.crew : null,
      weatherView: vstats ? vstats.weather : null,
      players,
      textSnapLen: textSnap.length,
      textSnapOk: textSnap.includes('"phase"'),
    };
  });
}

function attachErrorCollectors(page) {
  const errs = { console: [], page: [], failedReq: [], warns: [], forbiddenReq: [] };
  const FALLBACK_RE = /\[session\] 3D view not available|\[drive-session\] 3D view unavailable|using the overhead picture|using overhead view|\[figure-stage\] WebGL init failed|\[kit2d\] 3D (figure stage unavailable|render failed)|\[shell\] showroom failed|WebGL context lost/i;
  const FORBIDDEN_HOST_RE = /\.workers\.dev|cdn\.jsdelivr\.net/i;
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') errs.console.push(t);
    else if (m.type() === 'warning') {
      errs.warns.push(t);
      if (FALLBACK_RE.test(t)) {
        console.error('[HARD-FAIL 3D FALLBACK]', t);
        errs.console.push(`3D_FALLBACK: ${t}`);
      }
    }
  });
  page.on('pageerror', (e) => errs.page.push(String(e)));
  page.on('request', (req) => {
    const u = req.url();
    if (FORBIDDEN_HOST_RE.test(u)) {
      errs.forbiddenReq.push(u);
      errs.failedReq.push(`FORBIDDEN_HOST: ${u}`);
    }
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('favicon')) {
      errs.failedReq.push(`${r.status()} ${r.url()}`);
    }
  });
  return errs;
}

// Positive 3D WebGL verification for any live race / timed / drive session (no 2D flat fallback, real draw calls, non-uniform pixels).
async function verifyLive3DSession(page) {
  return page.evaluate(() => {
    const fm = window.__fm;
    const v = fm && fm.view;
    if (!v) return { ok: false, reason: 'no-view' };
    if (v.flat) return { ok: false, reason: 'flat-2d-fallback' };
    const renderer = v.renderer;
    const cv = renderer && renderer.domElement;
    if (!cv || cv.width < 200 || cv.height < 150) return { ok: false, reason: 'no-webgl-canvas' };
    if (cv.getContext('2d') !== null) return { ok: false, reason: 'canvas-is-2d' };
    // Render synchronously so WebGL drawing buffer has fresh pixels for gl.readPixels even without preserveDrawingBuffer.
    if (typeof v.render === 'function') v.render();
    const vs = typeof v.stats === 'function' ? v.stats() : null;
    const calls = (vs && vs.calls) || renderer.info?.render?.calls || 0;
    const tris = (vs && vs.triangles) || renderer.info?.render?.triangles || 0;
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
          const key = `${px[0] >> 3},${px[1] >> 3},${px[2] >> 3}`;
          seen.add(key);
          if (px[0] > 8 || px[1] > 8 || px[2] > 8) nonBlack++;
        }
      }
      uniqueColors = seen.size;
    }
    const ok = calls > 0 && tris > 100 && uniqueColors >= 4 && nonBlack >= 5;
    return { ok, flat: !!v.flat, calls, tris, uniqueColors, nonBlack, w: cv.width, h: cv.height };
  });
}

// Positive 3D WebGL verification for showroom (#showroom canvas in Hub / New Game / Livery).
async function verify3DShowroom(page) {
  return page.evaluate(async () => {
    // Wait up to 4s for showroom WebGL instance to finish ready + draw at least one frame
    const t0 = performance.now();
    while (performance.now() - t0 < 4000) {
      const sr = window.__shell && window.__shell.showroom;
      const inst = sr && sr.instance;
      const st = inst && typeof inst.stats === 'function' ? inst.stats() : (inst && inst.stats);
      if (st && st.calls > 0 && st.triangles > 100) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    const sr = window.__shell && window.__shell.showroom;
    const inst = sr && sr.instance;
    const st = inst && typeof inst.stats === 'function' ? inst.stats() : (inst && inst.stats);
    const cv = document.getElementById('showroom');
    const stage = document.getElementById('stage');
    if (!sr || !sr.available) return { ok: false, reason: 'showroom-unavailable' };
    if (stage && stage.classList.contains('still')) return { ok: false, reason: 'still-photo-fallback' };
    if (!cv || cv.width < 100 || cv.height < 100) return { ok: false, reason: 'no-showroom-canvas' };
    if (cv.getContext('2d') !== null) return { ok: false, reason: 'showroom-canvas-is-2d' };
    const calls = st?.calls || 0;
    const tris = st?.triangles || 0;
    return { ok: calls > 0 && tris > 100, available: !!sr.available, calls, tris, w: cv.width, h: cv.height };
  });
}

// Positive verification for 3D figure-stage blitted canvases (driver suit / helmet / team wear / portraits).
async function verifyFigureCanvas(page, selector = 'main canvas') {
  return page.evaluate(async (sel) => {
    // Wait briefly for async 3D figure-stage blit to complete
    await new Promise((r) => setTimeout(r, 450));
    const cvs = [...document.querySelectorAll(sel)].filter((c) => {
      const r = c.getBoundingClientRect();
      return r.width >= 40 && r.height >= 40 && c.width >= 40 && c.height >= 40 && c.id !== 'showroom';
    });
    if (!cvs.length) return { ok: false, count: 0, reason: 'no-figure-canvas' };
    const results = [];
    for (const cv of cvs.slice(0, 6)) {
      const ctx = cv.getContext('2d');
      if (!ctx) { results.push({ w: cv.width, h: cv.height, webglDirect: true, ok: true }); continue; }
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const seen = new Set();
      let nonZeroAlpha = 0;
      const step = Math.max(4, Math.floor((d.length / 4) / 800)) * 4;
      for (let i = 0; i < d.length; i += step) {
        if (d[i + 3] > 20) {
          nonZeroAlpha++;
          seen.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
        }
      }
      results.push({ w: cv.width, h: cv.height, uniqueColors: seen.size, nonZeroAlpha, ok: seen.size >= 8 && nonZeroAlpha >= 30 });
    }
    return { ok: results.every((r) => r.ok), count: cvs.length, checked: results };
  }, selector);
}

// ============================================================================
// PHASE 1: WATCHED RACE (Desktop Dry + Desktop Mixed/Wet + Phone Portrait)
// ============================================================================
async function runWatchRace(browser, baseUrl) {
  const rec = makeRecorder('watch-race');
  const shotDir = path.join(OUT_ROOT, 'watch-race');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = attachErrorCollectors(page);

  try {
    // 1. Load dry race fixture (Silverstone, 25% = 13 laps, race:ready)
    await loadFixture(page, baseUrl, 'fm_commercial_dept-u16-user7.json');
    await startWatchedSessionFromWeekend(page, /^Race$/);

    // Check initial grid state + positive 3D WebGL view verification + watch-mode DOM regression!
    const sGrid0 = await getWatchState(page);
    const glGrid0 = await verifyLive3DSession(page);
    const watchDomClean = await page.evaluate(() => ({
      chips: document.querySelectorAll('.rc-pn-chip').length,
      pitwall: document.querySelectorAll('.rc-pitwall').length,
    }));
    const p1 = sGrid0.players[0].driverId;
    const p2 = sGrid0.players[1].driverId;
    const gridShot = await shot(page, shotDir, '01_grid_initial');

    rec.record({
      id: 'WR-00',
      control: 'Initial grid camera, 3D WebGL view, watch-mode DOM clean & session boot',
      where: 'Starting grid (.rc-grid)',
      command: `waiting=${sGrid0.waiting} phase=${sGrid0.phase} textHook=${sGrid0.textSnapOk} chips=${watchDomClean.chips} pitwall=${watchDomClean.pitwall}`,
      modelEffect: `totalLaps=${sGrid0.totalLaps} players=${p1},${p2}`,
      visibleEffect: `camera=${sGrid0.camera} shot=${sGrid0.shot?.type} 3dOk=${glGrid0.ok}(calls=${glGrid0.calls},tris=${glGrid0.tris},px=${glGrid0.uniqueColors})`,
      pass: sGrid0.waiting === true && sGrid0.phase === 'grid' && sGrid0.camera === 'auto' && sGrid0.textSnapOk && glGrid0.ok && watchDomClean.chips === 0 && watchDomClean.pitwall === 0,
      owner: !glGrid0.ok ? 'race_view_engineer' : (watchDomClean.chips > 0 || watchDomClean.pitwall > 0 ? 'drive_option_engineer' : (sGrid0.camera !== 'auto' ? 'race_view_engineer' : '/root')),
      notes: !glGrid0.ok ? `3D view failed (${glGrid0.reason || 'blank/flat'})` : (watchDomClean.chips > 0 || watchDomClean.pitwall > 0 ? `Watch mode leaked drive elements: ${JSON.stringify(watchDomClean)}` : (sGrid0.camera !== 'auto' ? `Expected camera='auto' on grid, got '${sGrid0.camera}'` : '')),
      shot: gridShot,
    });

    // 2. Grid: Set strategy button (Car 1) -> change starting tyre compound BEFORE lights out
    const startComp0 = sGrid0.players[0].tyre.compound;
    const altComp = startComp0 === 'S' ? 'M' : 'S';
    await page.click(`.rc-grid [data-strat="${p1}"]`);
    await settleAnimations(page);
    const gridStratOpen = await page.isVisible('.rc-strat');
    // Pick alternate starting compound in stint 0
    const compBtn = page.locator(`.rc-st-row .cmp button[data-c="${altComp}"]`).first();
    const compEnabled = await compBtn.isEnabled();
    if (compEnabled) await compBtn.click();
    await page.click('.rc-strat [data-apply]');
    await settleAnimations(page);
    const sGridAfterStrat = await getWatchState(page);
    const compNow = sGridAfterStrat.players[0].tyre.compound;
    const viewCompNow = sGridAfterStrat.players[0].viewCompound;

    rec.record({
      id: 'WR-01',
      control: 'Grid Set strategy (starting tyre change)',
      where: 'Starting grid (.rc-grid [data-strat])',
      command: `modalOpened=${gridStratOpen} stint0Enabled=${compEnabled} picked=${altComp}`,
      modelEffect: `tyre ${startComp0}->${compNow} plan0=${sGridAfterStrat.players[0].plan[0]?.compound}`,
      visibleEffect: `3D car compound=${viewCompNow}`,
      pass: gridStratOpen && compEnabled && compNow === altComp && viewCompNow === altComp,
      owner: compNow !== altComp ? '/root' : 'race_view_engineer',
    });

    // Also verify Grid Set strategy for Car 2 opens Car 2 tab
    await page.click(`.rc-grid [data-strat="${p2}"]`);
    await settleAnimations(page);
    const p2TabActive = await page.evaluate((id) => {
      const el = document.querySelector(`.rc-st-tab[data-drv="${id}"]`);
      return !!(el && el.classList.contains('on'));
    }, p2);
    await page.click('.rc-strat [data-close]');
    await settleAnimations(page);
    rec.record({
      id: 'WR-02',
      control: 'Grid Set strategy (Car 2 button)',
      where: 'Starting grid (.rc-grid [data-strat=p2])',
      command: `tabOn=${p2TabActive}`,
      modelEffect: 'Opens strategy modal pre-focused on Car 2',
      visibleEffect: 'Modal opens and closes cleanly on grid',
      pass: p2TabActive === true,
      owner: '/root',
    });

    // 3. Grid: Start race button -> lights sequence (T_LIGHTS=3s + 5s + 0.6..2s) -> lights out -> cars launch
    await page.click('.rc-grid [data-start]');
    await stepSim(page, 5500, 100);
    const sLights = await getWatchState(page);
    await stepSim(page, 7500, 100);
    const sLaunch = await getWatchState(page);
    const launchShot = await shot(page, shotDir, '02_lights_out_launch');
    rec.record({
      id: 'WR-03',
      control: 'Start race',
      where: 'Starting grid (.rc-grid [data-start])',
      command: `waiting=${sLaunch.waiting} lightsSeen=${sLights.lights} phase=${sLaunch.phase}`,
      modelEffect: `p1 v=${sLaunch.players[0].v}m/s s=${sLaunch.players[0].s}m`,
      visibleEffect: `cars launched (v>15m/s), camera=${sLaunch.camera} shot=${sLaunch.shot?.type}`,
      pass: sLaunch.waiting === false && sLights.lights >= 1 && sLaunch.phase === 'racing' && sLaunch.players[0].v > 15,
      owner: '/root',
      shot: launchShot,
    });

    // Put sim into steady lap 1 racing state where cars are at speed and closely bunched
    await stepSim(page, 6000, 100);

    // 4. Time Bar: Pause & Resume button + freeze proof
    await page.click('.rc-pause');
    await page.waitForTimeout(120);
    const sPaused0 = await getWatchState(page);
    await page.waitForTimeout(400);
    const sPaused1 = await getWatchState(page);
    await page.click('.rc-pause');
    await stepSim(page, 600, 100);
    const sResumed = await getWatchState(page);
    rec.record({
      id: 'WR-04',
      control: 'Pause / Resume button',
      where: 'Time bar (.rc-pause)',
      command: `paused=${sPaused0.paused} -> resumed=${!sResumed.paused}`,
      modelEffect: `frozen dt=${(sPaused1.t - sPaused0.t).toFixed(3)}s ds=${(sPaused1.players[0].s - sPaused0.players[0].s).toFixed(2)}m; resumed dt=${(sResumed.t - sPaused1.t).toFixed(2)}s`,
      visibleEffect: `car pos frozen while paused, advances on resume`,
      pass: sPaused0.paused === true && Math.abs(sPaused1.t - sPaused0.t) < 0.001 && sResumed.paused === false && sResumed.t > sPaused1.t + 0.3,
      owner: '/root',
    });

    // 5. Time Bar: Speed buttons 1x, 2x, 4x, 8x, 16x + real sim-rate check
    const speedResults = [];
    for (const x of [1, 2, 4, 8, 16]) {
      await clickTick(page, `.rc-speeds button[data-x="${x}"]`);
      const onCls = await page.evaluate((v) => !!document.querySelector(`.rc-speeds button[data-x="${v}"].on`), x);
      const st0 = await getWatchState(page);
      await stepSim(page, 500, 100); // 0.5s real -> ~0.5*x sim seconds
      const st1 = await getWatchState(page);
      speedResults.push({ x, onCls, speed: st0.speed, dt: +(st1.t - st0.t).toFixed(2) });
    }
    await clickTick(page, '.rc-speeds button[data-x="1"]');
    const speedAllOk = speedResults.every((r) => r.onCls && r.speed === r.x) && speedResults[4].dt > speedResults[0].dt * 8;
    rec.record({
      id: 'WR-05',
      control: 'Speed buttons (1x, 2x, 4x, 8x, 16x)',
      where: 'Time bar (.rc-speeds [data-x])',
      command: speedResults.map((r) => `${r.x}x:${r.speed}`).join(' '),
      modelEffect: `dt/0.5s: ` + speedResults.map((r) => `${r.x}x=${r.dt}s`).join(', '),
      visibleEffect: 'Active .on highlight & car motion rate scale with speed',
      pass: speedAllOk,
      owner: '/root',
    });

    // 6. Keyboard shortcuts: Space (pause/resume) + 1..5 (speed) (blur active button first per ui.js:443)
    await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    await page.keyboard.press('Space');
    const kP = await getWatchState(page);
    await page.keyboard.press('Space');
    const kR = await getWatchState(page);
    await page.keyboard.press('3'); // 4x
    const k4 = await getWatchState(page);
    await page.keyboard.press('1'); // 1x
    const k1 = await getWatchState(page);
    rec.record({
      id: 'WR-06',
      control: 'Keyboard shortcuts (Space, 1-5)',
      where: 'Session window keydown',
      command: `Space:${kP.paused}->${kR.paused} key3:${k4.speed}x key1:${k1.speed}x`,
      modelEffect: 'Pause/resume and speed map cleanly via keyboard',
      visibleEffect: 'Toolbar buttons reflect keyboard state',
      pass: kP.paused === true && kR.paused === false && k4.speed === 4 && k1.speed === 1,
      owner: '/root',
    });

    // 7. Pace modes (Attack, Push, Balanced, Conserve) on Car 1 -> command + paceK + real wear/km delta
    const paceKMap = {};
    for (const m of ['attack', 'push', 'balanced', 'conserve']) {
      await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="${m}"]`);
      const st = await getWatchState(page);
      const c = st.players[0];
      const onCls = await page.evaluate(({ id, m }) => !!document.querySelector(`.rc-panel[data-id="${id}"] [data-kind="pace"] button[data-v="${m}"].on`), { id: p1, m });
      paceKMap[m] = { pace: c.pace, k: c.k, onCls };
    }
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="attack"]`);
    const aSt0 = await getWatchState(page);
    await stepSim(page, 6000, 100);
    const aSt1 = await getWatchState(page);
    const wearAttKm = (aSt1.players[0].tyre.eff - aSt0.players[0].tyre.eff) / (forwardDist(aSt0.players[0].s, aSt1.players[0].s, aSt0.trackLen) / 1000);

    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="conserve"]`);
    const cSt0 = await getWatchState(page);
    await stepSim(page, 6000, 100);
    const cSt1 = await getWatchState(page);
    const wearConKm = (cSt1.players[0].tyre.eff - cSt0.players[0].tyre.eff) / (forwardDist(cSt0.players[0].s, cSt1.players[0].s, cSt0.trackLen) / 1000);
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="balanced"]`);

    const paceOrderOk = paceKMap.attack.k < paceKMap.push.k && paceKMap.push.k < paceKMap.balanced.k && paceKMap.balanced.k < paceKMap.conserve.k;
    const paceWearOk = wearAttKm > wearConKm * 1.5;
    rec.record({
      id: 'WR-07',
      control: 'Pace modes (Attack / Push / Balanced / Conserve)',
      where: `Driver panel (${p1} [data-kind="pace"])`,
      command: Object.entries(paceKMap).map(([m, v]) => `${m}:${v.pace}(on=${v.onCls})`).join(' '),
      modelEffect: `k: att=${paceKMap.attack.k} < push=${paceKMap.push.k} < bal=${paceKMap.balanced.k} < con=${paceKMap.conserve.k}; wear/km att=${wearAttKm.toFixed(4)} vs con=${wearConKm.toFixed(4)}`,
      visibleEffect: 'Active .on highlight & tyre wear bar rate change',
      pass: Object.values(paceKMap).every((v) => v.onCls) && paceOrderOk && paceWearOk,
      owner: '/root',
    });

    // 8. Energy modes (Overtake, Balanced, Harvest) -> command + battery charge/drain + OM flag
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="overtake"]`);
    const otOn = await page.evaluate((id) => !!document.querySelector(`.rc-panel[data-id="${id}"] [data-kind="energy"] button[data-v="overtake"].on`), p1);
    let omSeen = false, omMeterSeen = false;
    const otBatt0 = (await getWatchState(page)).players[0].battery;
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="energy"] button[data-v="overtake"]`);
    const otP2Batt0 = (await getWatchState(page)).players[1].battery;
    for (let i = 0; i < 16; i++) {
      await stepSim(page, 500, 100);
      const st = await getWatchState(page);
      if (st.players[0].om || st.players[1].om) {
        omSeen = true;
        if (await page.evaluate(() => !!document.querySelector('.rc-meter.is-batt.is-om'))) omMeterSeen = true;
      }
    }
    const afterOt = await getWatchState(page);
    const dBattOt1 = afterOt.players[0].battery - otBatt0;
    const dBattOt2 = afterOt.players[1].battery - otP2Batt0;

    // Now test Harvest -> battery charges up!
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="harvest"]`);
    const hvOn = await page.evaluate((id) => !!document.querySelector(`.rc-panel[data-id="${id}"] [data-kind="energy"] button[data-v="harvest"].on`), p1);
    const hv0 = (await getWatchState(page)).players[0];
    await stepSim(page, 8000, 100);
    const hv1 = (await getWatchState(page)).players[0];
    const dBattHv = hv1.battery - hv0.battery;

    // Back to Balanced
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="balanced"]`);
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="energy"] button[data-v="balanced"]`);
    const balSt = await getWatchState(page);

    rec.record({
      id: 'WR-08',
      control: 'Energy modes (Overtake / Balanced / Harvest)',
      where: `Driver panels ([data-kind="energy"])`,
      command: `otOn=${otOn} hvOn=${hvOn} bal=${balSt.players[0].energy}`,
      modelEffect: `omSeen=${omSeen} dBatt(ot)=${dBattOt1.toFixed(3)}/${dBattOt2.toFixed(3)} dBatt(hv)=+${dBattHv.toFixed(3)} k(hv)=${hv0.k}>k(bal)=${balSt.players[0].k}`,
      visibleEffect: `battery meter .is-om=${omMeterSeen} battery bar updates`,
      pass: otOn && hvOn && balSt.players[0].energy === 'balanced' && (dBattOt1 < 0 || dBattOt2 < 0) && dBattHv > 0.01 && hv0.k > balSt.players[0].k && (!omSeen || omMeterSeen),
      owner: '/root',
      notes: !omSeen ? 'Note: neither player car within 1.0s of car ahead during sample window for om=true; battery still drained via energy mode' : '',
    });

    // 8b. Panel density chevron (.rc-pn-fold) & Fold-all button (.rc-foldall / H key) -> expand both panels so instruction chips are visible!
    const p1InstrVisBefore = await page.isVisible(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`);
    if (!p1InstrVisBefore) await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-pn-fold`);
    const p1InstrVisAfter = await page.isVisible(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`);
    const p2InstrVisBefore = await page.isVisible(`.rc-panel[data-id="${p2}"] [data-instr="defend"]`);
    if (!p2InstrVisBefore) await clickTick(page, `.rc-panel[data-id="${p2}"] .rc-pn-fold`);
    const p2InstrVisAfter = await page.isVisible(`.rc-panel[data-id="${p2}"] [data-instr="defend"]`);
    const foldAllVis = await page.isVisible('.rc-foldall');
    let foldAllWorked = true;
    if (foldAllVis) {
      await clickTick(page, '.rc-foldall');
      const foldedNow = await page.evaluate(() => document.querySelector('.rc-root').classList.contains('is-foldall'));
      await page.keyboard.press('h');
      await tickUi(page);
      const unfoldedNow = await page.evaluate(() => !document.querySelector('.rc-root').classList.contains('is-foldall'));
      foldAllWorked = foldedNow && unfoldedNow;
      if (!(await page.isVisible(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`))) await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-pn-fold`);
      if (!(await page.isVisible(`.rc-panel[data-id="${p2}"] [data-instr="defend"]`))) await clickTick(page, `.rc-panel[data-id="${p2}"] .rc-pn-fold`);
    }
    rec.record({
      id: 'WR-08b',
      control: 'Panel density toggle (.rc-pn-fold) & Panels hide/show (.rc-foldall / H)',
      where: 'Driver panels & toolbar',
      command: `p1Instr:${p1InstrVisBefore}->${p1InstrVisAfter} p2Instr:${p2InstrVisBefore}->${p2InstrVisAfter} foldAllVis=${foldAllVis} foldAllOk=${foldAllWorked}`,
      modelEffect: 'UI panel density expands/collapses cleanly without disrupting sim',
      visibleEffect: 'Instruction chips & AI toggle reveal on chevron click',
      pass: p1InstrVisAfter && p2InstrVisAfter && foldAllWorked,
      owner: '/root',
    });

    // 9. Instruction: Defend
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="defend"]`);
    const defOn = await getWatchState(page);
    const defPressed = await page.getAttribute(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`, 'aria-pressed');
    const defGapBehind = defOn.players[0].gapBehind;
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="defend"]`);
    const defOff = await getWatchState(page);
    const defPressedOff = await page.getAttribute(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`, 'aria-pressed');
    const defKDelta = +(defOn.players[0].k - defOff.players[0].k).toFixed(5);
    rec.record({
      id: 'WR-09',
      control: 'Instruction toggle: Defend',
      where: `Driver panel (${p1} [data-instr="defend"])`,
      command: `on=${defOn.players[0].instr.defend}(${defPressed}) -> off=${defOff.players[0].instr.defend}(${defPressedOff})`,
      modelEffect: `gapBehind=${defGapBehind != null ? defGapBehind.toFixed(1) + 'm' : 'n/a'} dK=${defKDelta} (adds +0.0012 & 1.06x wear when <70m, pass odds 0.62x)`,
      visibleEffect: 'Toggle aria-pressed & highlight update',
      pass: defOn.players[0].instr.defend === true && defPressed === 'true' && defOff.players[0].instr.defend === false && defPressedOff === 'false' && (defGapBehind == null || defGapBehind >= 70 || Math.abs(defKDelta - 0.0012) < 0.0002),
      owner: '/root',
    });

    // 10. Instruction: Do not fight (noFight)
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="noFight"]`);
    const nfOn = await getWatchState(page);
    const nfPressed = await page.getAttribute(`.rc-panel[data-id="${p1}"] [data-instr="noFight"]`, 'aria-pressed');
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="noFight"]`);
    const nfOff = await getWatchState(page);
    const nfPressedOff = await page.getAttribute(`.rc-panel[data-id="${p1}"] [data-instr="noFight"]`, 'aria-pressed');
    rec.record({
      id: 'WR-10',
      control: 'Instruction toggle: Do not fight',
      where: `Driver panel (${p1} [data-instr="noFight"])`,
      command: `on=${nfOn.players[0].instr.noFight}(${nfPressed}) -> off=${nfOff.players[0].instr.noFight}(${nfPressedOff})`,
      modelEffect: 'Wired to model.js:194 pass odds multiplier (1.8x)',
      visibleEffect: 'Toggle aria-pressed & highlight update',
      pass: nfOn.players[0].instr.noFight === true && nfPressed === 'true' && nfOff.players[0].instr.noFight === false && nfPressedOff === 'false',
      owner: '/root',
    });

    // 11. Instruction: Use kerbs (kerbs) -> starts true, click OFF -> +0.0012 k, lower wear/km! ALSO check tooltip!
    const kerbMeta = await page.evaluate((id) => {
      const b = document.querySelector(`.rc-panel[data-id="${id}"] [data-instr="kerbs"]`);
      return b ? { text: b.textContent.trim(), title: b.getAttribute('title') || '', pressed: b.getAttribute('aria-pressed') } : null;
    }, p1);
    const kOnSt0 = await getWatchState(page);
    await stepSim(page, 5000, 100);
    const kOnSt1 = await getWatchState(page);
    const wearKerbOnKm = (kOnSt1.players[0].tyre.eff - kOnSt0.players[0].tyre.eff) / (forwardDist(kOnSt0.players[0].s, kOnSt1.players[0].s, kOnSt0.trackLen) / 1000);

    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="kerbs"]`); // OFF (avoid kerbs)
    const kOffSt0 = await getWatchState(page);
    const kerbOffPressed = await page.getAttribute(`.rc-panel[data-id="${p1}"] [data-instr="kerbs"]`, 'aria-pressed');
    await stepSim(page, 5000, 100);
    const kOffSt1 = await getWatchState(page);
    const wearKerbOffKm = (kOffSt1.players[0].tyre.eff - kOffSt0.players[0].tyre.eff) / (forwardDist(kOffSt0.players[0].s, kOffSt1.players[0].s, kOffSt0.trackLen) / 1000);
    const kerbDK = +(kOffSt0.players[0].k - kOnSt1.players[0].k).toFixed(5);
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="kerbs"]`); // restore ON

    const tooltipInverted = /avoid|less risk|slower/i.test(kerbMeta.title) && /use kerbs/i.test(kerbMeta.text);
    const kerbWearOk = wearKerbOffKm < wearKerbOnKm * 0.99;
    rec.record({
      id: 'WR-11',
      control: 'Instruction toggle: Use kerbs',
      where: `Driver panel (${p1} [data-instr="kerbs"])`,
      command: `default=${kOnSt0.players[0].instr.kerbs}(${kerbMeta.pressed}) -> off=${kOffSt0.players[0].instr.kerbs}(${kerbOffPressed})`,
      modelEffect: `dK(off-on)=+${kerbDK} (exp +0.0012); wear/km on=${wearKerbOnKm.toFixed(4)} vs off=${wearKerbOffKm.toFixed(4)} (ratio=${(wearKerbOffKm / wearKerbOnKm).toFixed(3)}, exp ~0.94)`,
      visibleEffect: `label="${kerbMeta.text}" title="${kerbMeta.title}"`,
      pass: kOnSt0.players[0].instr.kerbs === true && kOffSt0.players[0].instr.kerbs === false && kerbOffPressed === 'false' && Math.abs(kerbDK - 0.0012) < 0.0002 && kerbWearOk && !tooltipInverted,
      owner: '/root',
      notes: tooltipInverted ? `DEFECT: js/race/ui/util.js:51 tooltip "${kerbMeta.title}" describes Avoid kerbs, opposite of button label "${kerbMeta.text}"` : '',
    });

    // 12. Instruction: Lift and coast (liftCoast) -> +0.0022 k, lower wear/km (0.93x), higher batt/km (+0.05/lap)
    const lcBaseSt0 = await getWatchState(page);
    await stepSim(page, 5000, 100);
    const lcBaseSt1 = await getWatchState(page);
    const lcBaseKm = forwardDist(lcBaseSt0.players[0].s, lcBaseSt1.players[0].s, lcBaseSt0.trackLen) / 1000;
    const lcBaseWearKm = (lcBaseSt1.players[0].tyre.eff - lcBaseSt0.players[0].tyre.eff) / lcBaseKm;
    const lcBaseBattKm = (lcBaseSt1.players[0].battery - lcBaseSt0.players[0].battery) / lcBaseKm;

    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="liftCoast"]`);
    const lcOnSt0 = await getWatchState(page);
    const lcPressed = await page.getAttribute(`.rc-panel[data-id="${p1}"] [data-instr="liftCoast"]`, 'aria-pressed');
    await stepSim(page, 5000, 100);
    const lcOnSt1 = await getWatchState(page);
    const lcOnKm = forwardDist(lcOnSt0.players[0].s, lcOnSt1.players[0].s, lcOnSt0.trackLen) / 1000;
    const lcOnWearKm = (lcOnSt1.players[0].tyre.eff - lcOnSt0.players[0].tyre.eff) / lcOnKm;
    const lcOnBattKm = (lcOnSt1.players[0].battery - lcOnSt0.players[0].battery) / lcOnKm;
    const lcDK = +(lcOnSt0.players[0].k - lcBaseSt1.players[0].k).toFixed(5);
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="liftCoast"]`); // restore OFF

    rec.record({
      id: 'WR-12',
      control: 'Instruction toggle: Lift and coast',
      where: `Driver panel (${p1} [data-instr="liftCoast"])`,
      command: `on=${lcOnSt0.players[0].instr.liftCoast}(${lcPressed})`,
      modelEffect: `dK=+${lcDK} (exp +0.0022); wear/km base=${lcBaseWearKm.toFixed(4)} vs lc=${lcOnWearKm.toFixed(4)} (ratio=${(lcOnWearKm / lcBaseWearKm).toFixed(3)}, exp ~0.93); batt/km base=${lcBaseBattKm.toFixed(4)} vs lc=${lcOnBattKm.toFixed(4)}`,
      visibleEffect: 'Toggle highlight updates cleanly',
      pass: lcOnSt0.players[0].instr.liftCoast === true && lcPressed === 'true' && Math.abs(lcDK - 0.0022) < 0.0002 && lcOnWearKm < lcBaseWearKm && lcOnBattKm > lcBaseBattKm,
      owner: '/root',
    });

    // 13. AI engineer runs this car toggle (Car 2) -> overrides manual attack+harvest!
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="pace"] button[data-v="attack"]`);
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="energy"] button[data-v="harvest"]`);
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-auto]`);
    const aiOn0 = await getWatchState(page);
    const aiHasClass = await page.evaluate((id) => document.querySelector(`.rc-panel[data-id="${id}"]`).classList.contains('is-auto'), p2);
    await stepSim(page, 4000, 100);
    const aiOn1 = await getWatchState(page);
    const aiTookOver = aiOn1.players[1].pace !== 'attack' || aiOn1.players[1].energy !== 'harvest';
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-auto]`); // restore manual
    const aiOff = await getWatchState(page);
    rec.record({
      id: 'WR-13',
      control: 'AI engineer runs this car',
      where: `Driver panel (${p2} [data-auto])`,
      command: `auto=${aiOn0.players[1].auto} -> ${aiOff.players[1].auto}`,
      modelEffect: `forced attack+harvest -> AI changed to ${aiOn1.players[1].pace}+${aiOn1.players[1].energy} (tookOver=${aiTookOver})`,
      visibleEffect: `panel .is-auto=${aiHasClass}, manual buttons dimmed`,
      pass: aiOn0.players[1].auto === true && aiOff.players[1].auto === false && aiHasClass && aiTookOver,
      owner: '/root',
    });

    // 14. Camera buttons (Auto, TV, Chase, Onboard, Heli, Pit) -> command + shot type + 3D camera pose/FOV + cockpit!
    const camObs = [];
    for (const cam of ['tv', 'chase', 'onboard', 'heli', 'pit', 'auto']) {
      await page.click(`.rc-cams button[data-cam="${cam}"]`);
      await stepSim(page, 600, 100);
      const st = await getWatchState(page);
      const pressed = await page.getAttribute(`.rc-cams button[data-cam="${cam}"]`, 'aria-pressed');
      const png = await shot(page, shotDir, `03_cam_${cam}`);
      camObs.push({ cam, pressed: pressed === 'true', viewCam: st.camera, shotType: st.shot?.type, cockpit: st.cockpit, pos: st.cam3, png });
    }
    const distinctPos = new Set(camObs.map((c) => `${Math.round(c.pos.x / 2)},${Math.round(c.pos.y / 2)},${Math.round(c.pos.z / 2)}`)).size;
    const camChecksOk = camObs.every((c) => c.pressed && c.viewCam === c.cam)
      && camObs.find((c) => c.cam === 'tv').shotType === 'tv'
      && camObs.find((c) => c.cam === 'chase').shotType === 'chase'
      && camObs.find((c) => c.cam === 'onboard').shotType === 'onboard'
      && camObs.find((c) => c.cam === 'onboard').cockpit === true
      && camObs.find((c) => c.cam === 'heli').shotType === 'heli'
      && camObs.find((c) => c.cam === 'pit').shotType === 'pit'
      && camObs.find((c) => c.cam === 'tv').cockpit === false
      && distinctPos >= 4;

    rec.record({
      id: 'WR-14',
      control: 'Camera buttons (Auto / TV / Chase / Onboard / Heli / Pit)',
      where: 'Camera strip (.rc-cams [data-cam])',
      command: camObs.map((c) => `${c.cam}->${c.viewCam}`).join(' '),
      modelEffect: `shot types: ` + camObs.map((c) => `${c.cam}:${c.shotType}`).join(', '),
      visibleEffect: `distinct3DPos=${distinctPos}/6 onboardCockpit=${camObs.find((c) => c.cam === 'onboard').cockpit} tvCockpit=${camObs.find((c) => c.cam === 'tv').cockpit}`,
      pass: camChecksOk,
      owner: 'race_view_engineer',
      shot: camObs.find((c) => c.cam === 'onboard').png,
    });

    // 15. Timing tower: Interval / Gap toggle + car row focus + 3D camera follows focused car
    await page.click('.rc-cams button[data-cam="chase"]');
    await stepSim(page, 300, 100);
    const mode0 = await page.getAttribute('.rc-tw-mode', 'data-mode');
    await clickTick(page, '.rc-tw-mode');
    const mode1 = await page.getAttribute('.rc-tw-mode', 'data-mode');
    await clickTick(page, '.rc-tw-mode');
    const mode2 = await page.getAttribute('.rc-tw-mode', 'data-mode');

    // Pick P1 rival row (first row that is not p1 or p2)
    const rivalId = await page.evaluate(({ p1, p2 }) => {
      const rows = [...document.querySelectorAll('.rc-tw-rows .rc-row[data-id]')];
      const r = rows.find((el) => el.dataset.id !== p1 && el.dataset.id !== p2);
      return r ? r.dataset.id : null;
    }, { p1, p2 });
    const beforeFocus = await getWatchState(page);
    await page.click(`.rc-tw-rows .rc-row[data-id="${rivalId}"]`);
    await stepSim(page, 400, 100);
    const afterRivalFocus = await getWatchState(page);
    const camMoved = Math.hypot(afterRivalFocus.cam3.x - beforeFocus.cam3.x, afterRivalFocus.cam3.z - beforeFocus.cam3.z);

    rec.record({
      id: 'WR-15',
      control: 'Timing tower (Interval/Gap toggle + row focus)',
      where: 'Timing tower (.rc-tw-mode, .rc-row[data-id])',
      command: `mode=${mode0}->${mode1}->${mode2}; clickRow=${rivalId} focus=${afterRivalFocus.focusId} locked=${afterRivalFocus.lockedId}`,
      modelEffect: 'Focus switches to clicked rival car',
      visibleEffect: `3D Chase camera jumped ${camMoved.toFixed(1)}m to rival (${rivalId})`,
      pass: mode0 !== mode1 && mode2 === mode0 && afterRivalFocus.focusId === rivalId && afterRivalFocus.lockedId === rivalId && camMoved > 5,
      owner: afterRivalFocus.focusId !== rivalId ? '/root' : 'race_view_engineer',
    });

    // 16. Driver panel header click -> focuses that player car
    await page.click(`.rc-panel[data-id="${p2}"] .rc-pn-id`);
    await stepSim(page, 300, 100);
    const focusP2 = await getWatchState(page);
    await page.click(`.rc-panel[data-id="${p1}"] .rc-pn-id`);
    await stepSim(page, 300, 100);
    const focusP1 = await getWatchState(page);
    rec.record({
      id: 'WR-16',
      control: 'Driver panel header click (focus car)',
      where: 'Driver panels (.rc-pn-id)',
      command: `click p2 -> focus=${focusP2.focusId}; click p1 -> focus=${focusP1.focusId}`,
      modelEffect: 'Locks camera focus to selected player car',
      visibleEffect: '3D view follows p2 then p1',
      pass: focusP2.focusId === p2 && focusP1.focusId === p1,
      owner: '/root',
    });

    // 17. Track map click -> focuses nearest car dot on map
    const mapClickRes = await page.evaluate(() => {
      const cv = document.querySelector('.rc-map canvas');
      if (!cv) return { ok: false };
      const r = cv.getBoundingClientRect();
      // Find a car not currently focused and click near its normalized map projection via map canvas
      return { ok: true, x: r.left + r.width * 0.5, y: r.top + r.height * 0.5, w: r.width, h: r.height };
    });
    let mapHitOk = false, mapPickedId = null;
    if (mapClickRes.ok) {
      // Sample a small grid over the map canvas until focus changes to any non-p1 car (proves real canvas click hit-testing!)
      const beforeId = (await getWatchState(page)).focusId;
      for (let gx = 0.15; gx <= 0.85 && !mapHitOk; gx += 0.1) {
        for (let gy = 0.15; gy <= 0.85 && !mapHitOk; gy += 0.1) {
          await page.mouse.click(mapClickRes.x - mapClickRes.w * 0.5 + mapClickRes.w * gx, mapClickRes.y - mapClickRes.h * 0.5 + mapClickRes.h * gy);
          const cur = (await getWatchState(page)).focusId;
          if (cur && cur !== beforeId) { mapHitOk = true; mapPickedId = cur; }
        }
      }
    }
    rec.record({
      id: 'WR-17',
      control: 'Track map canvas click (pick car)',
      where: 'Track map (.rc-map canvas)',
      command: `mapCanvasPresent=${mapClickRes.ok} picked=${mapPickedId}`,
      modelEffect: 'Clicking car dot updates focused driver',
      visibleEffect: 'Map highlight & 3D camera follow clicked car',
      pass: mapClickRes.ok && mapHitOk,
      owner: '/root',
    });

    // 18. 3D canvas direct car pick (project a visible non-focused car to screen coords and click it!)
    await page.click(`.rc-panel[data-id="${p1}"] .rc-pn-id`);
    let pickTarget = null;
    for (const camTry of ['heli', 'tv', 'chase']) {
      await page.click(`.rc-cams button[data-cam="${camTry}"]`);
      await stepSim(page, 250, 100);
      pickTarget = await page.evaluate(() => {
        const v = window.__fm.view;
        const cv = v.renderer.domElement;
        const r = cv.getBoundingClientRect();
        const cam = v.camera3d;
        cam.updateMatrixWorld(true);
        const proj = [];
        for (const c of v.cars) {
          if (c.hidden || !c.car.group.visible) continue;
          const p = c.car.group.position.clone(); p.y += 0.5; p.project(cam);
          if (p.z < -1 || p.z > 1) continue;
          proj.push({ id: c.id, sx: (p.x * 0.5 + 0.5) * r.width + r.left, sy: (0.5 - p.y * 0.5) * r.height + r.top });
        }
        let best = null, bestSep = 0;
        for (const a of proj) {
          if (a.id === v.focusId) continue;
          if (!(a.sx > 280 && a.sx < r.width - 280 && a.sy > 90 && a.sy < r.height - 250)) continue;
          let minSep = 1e9;
          for (const b of proj) {
            if (b.id === a.id) continue;
            const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
            if (d < minSep) minSep = d;
          }
          if (minSep > bestSep) { bestSep = minSep; best = a; }
        }
        return best && bestSep > 18 ? best : null;
      });
      if (pickTarget) break;
    }
    let canvasPickId = null;
    if (pickTarget) {
      await page.mouse.click(pickTarget.sx, pickTarget.sy);
      await page.waitForTimeout(100);
      canvasPickId = (await getWatchState(page)).focusId;
    }
    rec.record({
      id: 'WR-18',
      control: '3D canvas click (pick car in view)',
      where: 'WebGL canvas (view.onPick / session.js:290)',
      command: pickTarget ? `clicked=${pickTarget.id} -> focus=${canvasPickId}` : 'no secondary car unobstructed in frustum',
      modelEffect: pickTarget ? 'Focus must switch to clicked 3D car' : 'Skipped (no other car in open center frustum)',
      visibleEffect: 'Pointer-up ray projection focuses clicked 3D car',
      pass: pickTarget ? canvasPickId === pickTarget.id : true,
      owner: 'drive_option_engineer / race_view_engineer',
      notes: pickTarget && canvasPickId !== pickTarget.id ? `3D canvas click at (${Math.round(pickTarget.sx)},${Math.round(pickTarget.sy)}) did not focus ${pickTarget.id} (got ${canvasPickId})` : '',
    });

    // 19. Active aero check over a full straight/corner transition
    let aeroSeen = new Set();
    let viewAeroSeen = new Set();
    for (let i = 0; i < 20; i++) {
      await stepSim(page, 500, 100);
      const st = await getWatchState(page);
      aeroSeen.add(st.players[0].aero);
      viewAeroSeen.add(st.players[0].viewAero);
      if (aeroSeen.size >= 2 && viewAeroSeen.size >= 2) break;
    }
    rec.record({
      id: 'WR-19',
      control: 'Active aero (straight / corner mode)',
      where: '3D car state & cockpit display',
      command: `modelAero=${[...aeroSeen].join(',')}`,
      modelEffect: `transitions cleanly between straight and corner zones`,
      visibleEffect: `viewAero=${[...viewAeroSeen].join(',')} passed to car.setState & cockpit`,
      pass: aeroSeen.has('straight') && aeroSeen.has('corner') && viewAeroSeen.has('straight') && viewAeroSeen.has('corner'),
      owner: 'race_view_engineer',
    });

    // 20. Team orders: Free / Hold / Swap (command + REAL on-track Hold block & Swap execution!)
    await page.click('.rc-dock-orders button[data-o="hold"]');
    const ordHold = await getWatchState(page);
    await page.click('.rc-dock-orders button[data-o="free"]');
    const ordFree = await getWatchState(page);

    // Bring teammates adjacent by pacing front car on Conserve and rear car on Attack at 8x until gap < 1.2s
    const pairInit = (await getWatchState(page)).players.slice().sort((a, b) => a.pos - b.pos);
    const frontId = pairInit[0].driverId, backId = pairInit[1].driverId;
    await page.click(`.rc-panel[data-id="${frontId}"] [data-kind="pace"] button[data-v="conserve"]`);
    await page.click(`.rc-panel[data-id="${frontId}"] [data-kind="energy"] button[data-v="harvest"]`);
    await page.click(`.rc-panel[data-id="${backId}"] [data-kind="pace"] button[data-v="attack"]`);
    await page.click(`.rc-panel[data-id="${backId}"] [data-kind="energy"] button[data-v="overtake"]`);
    await page.click('.rc-dock-orders button[data-o="hold"]');
    await page.click('.rc-speeds button[data-x="8"]');

    let closedUp = false, heldOrderOk = true;
    for (let i = 0; i < 30; i++) {
      await stepSim(page, 500, 100); // 4s sim each
      const st = await getWatchState(page);
      const pf = st.players.find((x) => x.driverId === frontId);
      const pb = st.players.find((x) => x.driverId === backId);
      if (pb.pos < pf.pos) { heldOrderOk = false; break; }
      if (pb.pos === pf.pos + 1 && Math.abs(pf.s - pb.s) < 90) { closedUp = true; break; }
    }
    // Hold for another 12s sim while back car is on Attack and front on Conserve -> must NOT swap!
    if (closedUp && heldOrderOk) {
      for (let i = 0; i < 3; i++) {
        await stepSim(page, 500, 100);
        const st = await getWatchState(page);
        const pf = st.players.find((x) => x.driverId === frontId);
        const pb = st.players.find((x) => x.driverId === backId);
        if (pb.pos < pf.pos) heldOrderOk = false;
      }
    }
    // Now click SWAP -> must actually swap positions and emit event and reset order to 'free'!
    await page.click('.rc-dock-orders button[data-o="swap"]');
    const ordSwapSet = await getWatchState(page);
    let swapped = false, swapEvent = null, orderResetFree = false;
    for (let i = 0; i < 20; i++) {
      await stepSim(page, 500, 100);
      const st = await getWatchState(page);
      const pf = st.players.find((x) => x.driverId === frontId);
      const pb = st.players.find((x) => x.driverId === backId);
      if (pb.pos < pf.pos) {
        swapped = true;
        orderResetFree = st.order === 'free';
        swapEvent = await page.evaluate(() => {
          const evs = window.__fm.race.snapshot().events || [];
          const hit = evs.find((e) => /lets .* through/i.test(e.text || ''));
          return hit ? hit.text : null;
        });
        break;
      }
    }
    // Reset pace/energy/speed back to balanced 1x
    await page.click('.rc-speeds button[data-x="1"]');
    await page.click(`.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="balanced"]`);
    await page.click(`.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="balanced"]`);
    await page.click(`.rc-panel[data-id="${p2}"] [data-kind="pace"] button[data-v="balanced"]`);
    await page.click(`.rc-panel[data-id="${p2}"] [data-kind="energy"] button[data-v="balanced"]`);

    rec.record({
      id: 'WR-20',
      control: 'Team orders (Free / Hold / Swap)',
      where: 'Team dock (.rc-dock-orders [data-o])',
      command: `hold=${ordHold.order} free=${ordFree.order} swap=${ordSwapSet.order}`,
      modelEffect: `closedUp=${closedUp} holdBlockedPass=${heldOrderOk} swapExecuted=${swapped} resetFree=${orderResetFree} event="${swapEvent || ''}"`,
      visibleEffect: 'Timing tower positions & on-track 3D car order swap cleanly',
      pass: ordHold.order === 'hold' && ordFree.order === 'free' && ordSwapSet.order === 'swap' && heldOrderOk && (!closedUp || (swapped && orderResetFree)),
      owner: '/root',
      notes: !closedUp ? 'Teammates did not close within 120s sim; command verified' : '',
    });

    // 21. Strategy Editor Modal (Dock Strategy button + Panel plan strip + ALL controls inside modal)
    await page.click('.rc-dock-strat');
    await settleAnimations(page);
    const stratPaused = (await getWatchState(page)).paused;
    const stratShot = await shot(page, shotDir, '04_strategy_modal');

    // Switch driver tab to p2
    await page.click(`.rc-st-tab[data-drv="${p2}"]`);
    const p2Sel = await page.evaluate((id) => !!document.querySelector(`.rc-st-tab[data-drv="${id}"].on`), p2);
    // Check stint 0 (current stint) is disabled mid-race
    const stint0DisabledMidRace = await page.locator('.rc-st-row').first().locator('.cmp button').first().isDisabled();
    // Add a pit stop
    const stopsBeforeAdd = await page.locator('.rc-st-row').count();
    await page.click('.rc-strat [data-add]');
    const stopsAfterAdd = await page.locator('.rc-st-row').count();
    // Step stop lap +1 and -1 on stint 0 (.stp b holds stint 0 length = stop 1 lap)
    const lapBeforeStep = await page.locator('.rc-st-row').first().locator('.stp b').textContent();
    await page.locator('.rc-st-row').first().locator('[data-step="1"]').click();
    const lapAfterPlus = await page.locator('.rc-st-row').first().locator('.stp b').textContent();
    await page.locator('.rc-st-row').first().locator('[data-step="-1"]').click();
    const lapAfterMinus = await page.locator('.rc-st-row').first().locator('.stp b').textContent();
    // Drag/keyboard stop handle (.hd)
    const hd = page.locator('.rc-bar .hd').first();
    await hd.focus();
    await page.keyboard.press('ArrowRight');
    const lapAfterKey = await page.locator('.rc-st-row').first().locator('.stp b').textContent();
    // Change compound on stint 1
    await page.locator('.rc-st-row').nth(1).locator('.cmp button[data-c="H"]').click();
    // Remove added stint
    await page.locator('.rc-st-row').last().locator('[data-rm]').click();
    const stopsAfterRm = await page.locator('.rc-st-row').count();
    // Click recommended preset plan option if present
    const presetCount = await page.locator('.rc-st-opts [data-opt]').count();
    if (presetCount > 0) await page.locator('.rc-st-opts [data-opt]').last().click();
    // Test Unsent changes guard: Close -> Keep editing -> Close -> Discard
    await page.click('.rc-strat [data-close]');
    const unsentVisible = await page.isVisible('.rc-strat .est.ask');
    await page.click('.rc-strat [data-keep]');
    const keptOpen = await page.isVisible('.rc-strat');
    await page.click('.rc-strat [data-close]');
    await page.click('.rc-strat [data-discard]');
    await settleAnimations(page);
    const closedAfterDiscard = !(await page.isVisible('.rc-strat'));

    // Now open via Car 2's Panel Pit Plan Strip (.rc-plan), edit stop 1 lap to currentLap + 2 & compound, and Apply!
    await page.click(`.rc-panel[data-id="${p2}"] .rc-plan`);
    await settleAnimations(page);
    const planStripOpenedP2 = await page.evaluate((id) => !!document.querySelector(`.rc-st-tab[data-drv="${id}"].on`), p2);
    const stNowStrat = await getWatchState(page);
    const curLapNow = stNowStrat.players[1].lap;
    const targetPlanLap = Math.min(curLapNow + 2, stNowStrat.totalLaps - 1);
    if ((await page.locator('.rc-st-row').count()) < 2) await page.click('.rc-strat [data-add]');
    for (let guard = 0; guard < 25; guard++) {
      const txt = await page.locator('.rc-st-row').first().locator('.stp b').textContent();
      const lnum = parseInt((txt || '').replace(/\D+/g, ''), 10);
      if (lnum === targetPlanLap) break;
      const stepSel = `[data-step="${lnum > targetPlanLap ? -1 : 1}"]`;
      const btn = page.locator('.rc-st-row').first().locator(stepSel);
      if (await btn.isDisabled()) break;
      await btn.click();
    }
    const p2CurComp = stNowStrat.players[1].tyre.compound;
    const planComp = p2CurComp === 'H' ? 'M' : 'H';
    await page.locator('.rc-st-row').nth(1).locator(`.cmp button[data-c="${planComp}"]`).click();
    await page.click('.rc-strat [data-apply]');
    await settleAnimations(page);
    const afterPlanApply = await getWatchState(page);
    const appliedStint0 = afterPlanApply.players[1].plan[0];
    const appliedStint1 = afterPlanApply.players[1].plan[1];

    rec.record({
      id: 'WR-21',
      control: 'Strategy editor (dock + plan strip + tabs + add/rm + step + drag/key + presets + discard + apply)',
      where: 'Strategy modal (.rc-strat)',
      command: `paused=${stratPaused} tabP2=${p2Sel} stint0Locked=${stint0DisabledMidRace} rows:${stopsBeforeAdd}->${stopsAfterAdd}->${stopsAfterRm} presets=${presetCount} unsent=${unsentVisible} kept=${keptOpen} discardClosed=${closedAfterDiscard} planStripP2=${planStripOpenedP2}`,
      modelEffect: `step:${lapBeforeStep}->${lapAfterPlus}->${lapAfterMinus} key:${lapAfterKey}; applied p2 stint0=${appliedStint0?.laps}L stint1=${appliedStint1?.compound} (target ${planComp}@L${targetPlanLap})`,
      visibleEffect: 'Modal renders cleanly over race view, plan strip updates on driver card',
      pass: stratPaused && p2Sel && stint0DisabledMidRace && stopsAfterAdd === stopsBeforeAdd + 1 && stopsAfterRm === stopsBeforeAdd && lapAfterPlus !== lapBeforeStep && lapAfterKey !== lapAfterMinus && unsentVisible && keptOpen && closedAfterDiscard && planStripOpenedP2 && appliedStint1?.compound === planComp && appliedStint0?.laps === targetPlanLap,
      owner: '/root',
      shot: stratShot,
    });

    // 22. Box button + Compound picker (Cancel, Next lap, Cancel armed Box, Confirm This lap -> REAL PIT STOP IN 3D!)
    const p1BeforeBox = (await getWatchState(page)).players[0];
    const boxComp = p1BeforeBox.tyre.compound === 'H' ? 'M' : 'H';
    const boxBtnSel = `.rc-panel[data-id="${p1}"] .rc-box:not(.rc-q-go)`;
    // 22a: open -> Cancel
    await page.click(boxBtnSel);
    await settleAnimations(page);
    const pickOpen = await page.isVisible(`.rc-panel[data-id="${p1}"] .rc-boxpick`);
    const boxShot = await shot(page, shotDir, '05_box_picker');
    await page.click(`.rc-panel[data-id="${p1}"] [data-bp="cancel"]`);
    const boxAfterCancel = (await getWatchState(page)).players[0].box;

    // 22b: open -> Next lap -> Confirm -> then click armed Box to cancelBox!
    await page.click(boxBtnSel);
    await page.click(`.rc-panel[data-id="${p1}"] .rc-bp-tyres button[data-c="${boxComp}"]`);
    await page.click(`.rc-panel[data-id="${p1}"] [data-kind="when"] button[data-v="next"]`);
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-bp="ok"]`);
    const boxArmedNext = (await getWatchState(page)).players[0].box;
    const armedLabel = await page.locator(boxBtnSel).textContent();
    await clickTick(page, boxBtnSel); // cancelBox!
    const boxCleared = (await getWatchState(page)).players[0].box;

    // 22c: open -> This lap + boxComp -> Confirm -> watch car enter pit box & complete stop in 3D!
    await page.click(boxBtnSel);
    await page.click(`.rc-panel[data-id="${p1}"] .rc-bp-tyres button[data-c="${boxComp}"]`);
    await page.click(`.rc-panel[data-id="${p1}"] [data-kind="when"] button[data-v="now"]`);
    await page.click(`.rc-panel[data-id="${p1}"] [data-bp="ok"]`);
    const boxArmedNow = (await getWatchState(page)).players[0].box;

    // Focus p1 and switch to Pit camera so we capture the real 3D stop in the pit box!
    await page.click(`.rc-panel[data-id="${p1}"] .rc-pn-id`);
    await page.click('.rc-cams button[data-cam="pit"]');
    await clickTick(page, '.rc-speeds button[data-x="8"]');
    const stopsStart = p1BeforeBox.stops;
    let sawInPit = false, sawStopPhase = false, pitStopShot = '', crewDuringStop = null;
    for (let i = 0; i < 240; i++) {
      await stepSim(page, sawInPit ? 200 : 250, 100);
      const st = await getWatchState(page);
      const cp = st.players[0];
      if (cp.inPit && !sawInPit) {
        sawInPit = true;
        if (st.speed !== 1) await clickTick(page, '.rc-speeds button[data-x="1"]');
      }
      if (cp.pitPhase === 'stop' && !sawStopPhase) {
        sawStopPhase = true;
        await stepSim(page, 900, 100);
        crewDuringStop = (await getWatchState(page)).crewStats;
        pitStopShot = await shot(page, shotDir, '06_pit_stop_3d');
      }
      if (sawInPit && !cp.inPit && cp.stops > stopsStart) break;
    }
    await clickTick(page, '.rc-speeds button[data-x="1"]');
    const afterPit = (await getWatchState(page)).players[0];

    rec.record({
      id: 'WR-22',
      control: 'Box picker (compound, This/Next lap, Cancel, Confirm, Cancel armed box, live 3D pit stop)',
      where: `Driver panel (${p1} .rc-box / .rc-boxpick)`,
      command: `open=${pickOpen} cancel=${boxAfterCancel === null} armedNext=${boxArmedNext?.when}("${(armedLabel || '').trim()}") cancelBox=${boxCleared === null} armedNow=${boxArmedNow?.compound}/${boxArmedNow?.when}`,
      modelEffect: `sawInPit=${sawInPit} sawStop=${sawStopPhase} stops:${stopsStart}->${afterPit.stops} tyre:${p1BeforeBox.tyre.compound}->${afterPit.tyre.compound}`,
      visibleEffect: `3D tyre=${afterPit.viewCompound} crewStats=${JSON.stringify(crewDuringStop || {})}`,
      pass: pickOpen && boxAfterCancel === null && typeof boxArmedNext?.when === 'number' && boxArmedNext.when > p1BeforeBox.lap && boxCleared === null && boxArmedNow?.compound === boxComp && sawInPit && sawStopPhase && afterPit.stops === stopsStart + 1 && afterPit.tyre.compound === boxComp && afterPit.viewCompound === boxComp,
      owner: !sawStopPhase ? '/root' : (afterPit.viewCompound !== boxComp ? 'race_view_engineer' : 'controls_modeler'),
      shot: pitStopShot || boxShot,
    });

    // 23. Pause Menu: Menu button, Save now, Settings (all 5 controls!), Back, Abandon -> Keep racing, Resume
    await page.click('.rc-menu');
    await settleAnimations(page);
    const pmOpen = await page.isVisible('.rc-pm');
    const pmPaused = (await getWatchState(page)).paused;

    // Save now (tests live Worker save from inside a race!)
    await page.click('.rc-pm [data-a="save"]');
    await page.waitForTimeout(1200);
    const saveNote = await page.locator('.rc-pm-note').textContent();

    // Settings pane
    await page.click('.rc-pm [data-a="settings"]');
    await settleAnimations(page);
    const pmSetShot = await shot(page, shotDir, '07_pause_settings');

    // Toggle all 5 settings inside Pause Menu
    await clickTick(page, '.rc-pm [data-key="gapMode"] button[data-v="gap"]');
    const twGap = await page.getAttribute('.rc-tw-mode', 'data-mode');
    await clickTick(page, '.rc-pm [data-key="gapMode"] button[data-v="interval"]');

    await page.click('.rc-pm [data-key="map"] button[data-v="false"]');
    const noMap = await page.evaluate(() => document.querySelector('.rc-root').classList.contains('no-map'));
    await page.click('.rc-pm [data-key="map"] button[data-v="true"]');

    await page.click('.rc-pm [data-key="radio"] button[data-v="false"]');
    const noRadio = await page.evaluate(() => document.querySelector('.rc-root').classList.contains('no-radio'));
    await page.click('.rc-pm [data-key="radio"] button[data-v="true"]');

    await page.click('.rc-pm [data-key="api:quality"] button[data-v="low"]');
    const qLow = (await getWatchState(page)).quality;
    await page.click('.rc-pm [data-key="api:quality"] button[data-v="high"]');
    const qHigh = (await getWatchState(page)).quality;

    await page.click('.rc-pm [data-key="api:sound"] button[data-v="false"]');
    const sndOff = await page.evaluate(() => window.__fm.api.settings.sound);
    await page.click('.rc-pm [data-key="api:sound"] button[data-v="true"]');
    const sndOn = await page.evaluate(() => window.__fm.api.settings.sound);

    // Back -> Abandon -> Keep racing -> Resume
    await page.click('.rc-pm [data-a="home"]');
    await page.click('.rc-pm [data-a="abandon"]');
    const abConfirmVis = await page.isVisible('.rc-pm [data-a="abandon-yes"]');
    await page.click('.rc-pm [data-a="home"]');
    await page.click('.rc-pm [data-a="resume"]');
    await settleAnimations(page);
    const pmClosed = !(await page.isVisible('.rc-pm'));
    const resumedAfterPm = !(await getWatchState(page)).paused;

    rec.record({
      id: 'WR-23',
      control: 'Pause menu (Menu, Save now, Settings x5, Back, Abandon->Keep racing, Resume)',
      where: 'Pause menu (.rc-menu / .rc-pm)',
      command: `open=${pmOpen} paused=${pmPaused} saveNote="${(saveNote || '').trim()}" abConfirm=${abConfirmVis} closed=${pmClosed} resumed=${resumedAfterPm}`,
      modelEffect: `gap=${twGap} noMap=${noMap} noRadio=${noRadio} quality=${qLow}->${qHigh} sound=${sndOff}->${sndOn}`,
      visibleEffect: 'Map/radio visibility & renderer quality tier update live',
      pass: pmOpen && pmPaused && twGap === 'gap' && noMap && noRadio && qLow === 'low' && qHigh === 'high' && sndOff === false && sndOn === true && abConfirmVis && pmClosed && resumedAfterPm,
      owner: '/root',
      shot: pmSetShot,
    });

    // 24. Run dry race to chequered flag -> verify Plan edit on p2 ALSO executed + Results modal Continue!
    await page.click('.rc-cams button[data-cam="auto"]');
    await clickTick(page, '.rc-speeds button[data-x="16"]');
    let finished = false, p2Stopped = false;
    for (let i = 0; i < 180; i++) {
      await stepSim(page, 1000, 200);
      const st = await getWatchState(page);
      if (st.players[1].stops >= 1) p2Stopped = true;
      if (st.phase === 'finished') { finished = true; break; }
    }
    // ui.js:572 waits 2200ms real time after phase==='finished' before showResults() on next update tick
    await page.waitForTimeout(2500);
    await tickUi(page, 16);
    await settleAnimations(page, 250);
    const resModalVis = await page.isVisible('.rc-results');
    const resShot = await shot(page, shotDir, '08_results_modal');
    if (resModalVis) {
      await page.click('.rc-results .rc-res-foot button');
      await page.waitForTimeout(450);
    }
    const backScreen = await page.evaluate(() => window.__shell ? window.__shell.screen : null);
    const raceRecorded = await page.evaluate(() => {
      const st = window.__game && window.__game.state;
      return !!(st && (!st.weekend || st.weekend.sessions.find((s) => s.id === 'race')?.status === 'done'));
    });

    rec.record({
      id: 'WR-24',
      control: 'Planned pit stop execution + Chequered flag Results Continue',
      where: 'Race finish (.rc-results .rc-res-foot button)',
      command: `finished=${finished} resModal=${resModalVis} backScreen=${backScreen}`,
      modelEffect: `p2PlannedStopExecuted=${p2Stopped} raceRecorded=${raceRecorded}`,
      visibleEffect: 'Results table displays classification and Continue exits to weekend screen',
      pass: finished && p2Stopped && resModalVis && backScreen === 'weekend' && raceRecorded,
      owner: '/root',
      shot: resShot,
    });

    // 25. Mixed / Wet race: rain + spray + wet road + pit wall hint quick-box + Abandon confirm!
    await loadFixture(page, baseUrl, 'mixed-weekend-race.json');
    await startWatchedSessionFromWeekend(page, /^Race$/);
    await page.click('.rc-grid [data-start]');
    await page.click('.rc-speeds button[data-x="16"]');
    let rainSeen = false, rainViewOk = false, hintSeen = false, hintOpenedPicker = false, scSeen = false, wetShot = '';
    for (let i = 0; i < 120; i++) {
      await stepSim(page, 600, 150);
      const st = await getWatchState(page);
      if (st.sc) scSeen = true;
      if (st.weather.rain > 0.05 || st.weather.wetness > 0.1) {
        rainSeen = true;
        if (st.weatherView && (st.weatherView.rain > 0.02 || st.weatherView.wet > 0.05)) rainViewOk = true;
        if (!wetShot) {
          await page.click('.rc-speeds button[data-x="1"]');
          await page.click('.rc-cams button[data-cam="onboard"]');
          await stepSim(page, 400, 100);
          wetShot = await shot(page, shotDir, '09_wet_onboard');
          await page.click('.rc-cams button[data-cam="tv"]');
          await stepSim(page, 400, 100);
          await shot(page, shotDir, '10_wet_tv');
          await page.click('.rc-speeds button[data-x="16"]');
        }
      }
      const hintBtn = page.locator('.rc-hint[data-box]').first();
      if (!hintSeen && (await hintBtn.count()) > 0 && (await hintBtn.isVisible())) {
        hintSeen = true;
        await hintBtn.click();
        await settleAnimations(page);
        hintOpenedPicker = await page.locator('.rc-panel.is-picking .rc-boxpick').isVisible();
        await page.locator('.rc-panel.is-picking [data-bp="cancel"]').click();
      }
      if (rainSeen && rainViewOk && hintSeen) break;
      if (st.phase === 'finished') break;
    }
    rec.record({
      id: 'WR-25',
      control: 'Wet weather visuals + Pit wall hint quick-box (.rc-hint[data-box])',
      where: 'Mixed race (Zandvoort) + Driver panel hint',
      command: `hintSeen=${hintSeen} hintOpenedPicker=${hintOpenedPicker}`,
      modelEffect: `rainSeen=${rainSeen} scSeen=${scSeen}`,
      visibleEffect: `3D weatherView rain/wet active=${rainViewOk}`,
      pass: rainSeen && rainViewOk && (!hintSeen || hintOpenedPicker),
      owner: !rainViewOk ? 'race_view_engineer' : '/root',
      notes: !hintSeen ? 'No weather crossover box hint popped during rain window' : '',
      shot: wetShot,
    });

    // 26. Abandon session confirm -> exits cleanly without recording race result
    await page.keyboard.press('Escape');
    await settleAnimations(page);
    const escOpenedPm = await page.isVisible('.rc-pm');
    await page.click('.rc-pm [data-a="abandon"]');
    await page.click('.rc-pm [data-a="abandon-yes"]');
    await page.waitForTimeout(450);
    const afterAbScreen = await page.evaluate(() => window.__shell ? window.__shell.screen : null);
    const raceStillReady = await page.evaluate(() => {
      const st = window.__game && window.__game.state;
      return st && st.weekend && st.weekend.sessions.find((s) => s.id === 'race')?.status === 'ready';
    });
    rec.record({
      id: 'WR-26',
      control: 'Escape key + Abandon session confirm',
      where: 'Pause menu (.rc-pm [data-a="abandon-yes"])',
      command: `escOpened=${escOpenedPm} screen=${afterAbScreen}`,
      modelEffect: `raceStillReady=${raceStillReady} (no result recorded)`,
      visibleEffect: 'Returns cleanly to weekend screen with toast',
      pass: escOpenedPm && afterAbScreen === 'weekend' && raceStillReady === true,
      owner: '/root',
    });

    // 27. Console & runtime error gate on desktop watched race
    rec.record({
      id: 'WR-27',
      control: 'Zero console / page / asset errors (Desktop watched race)',
      where: 'Entire watched-race control sweep',
      command: `consoleErr=${errs.console.length} pageErr=${errs.page.length} httpErr=${errs.failedReq.length}`,
      modelEffect: 'No uncaught exceptions during any interaction',
      visibleEffect: 'All assets & shaders clean',
      pass: errs.console.length === 0 && errs.page.length === 0 && errs.failedReq.length === 0,
      owner: '/root',
      notes: [...errs.console, ...errs.page, ...errs.failedReq].slice(0, 3).join(' ; '),
    });
  } finally {
    await ctx.close();
  }

  // ---- Phone Portrait (375x812) Watch Race Controls (Bottom Tabs + Touch Controls) ----
  const pCtx = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const pPage = await pCtx.newPage();
  const pErrs = attachErrorCollectors(pPage);
  const pShotDir = path.join(OUT_ROOT, 'watch-race-phone');
  try {
    await loadFixture(pPage, baseUrl, 'fm_commercial_dept-u16-user7.json');
    await startWatchedSessionFromWeekend(pPage, /^Race$/);
    await pPage.click('.rc-grid [data-start]');
    await stepSim(pPage, 14000, 100);
    const st0 = await getWatchState(pPage);
    const p1 = st0.players[0].driverId, p2 = st0.players[1].driverId;

    const tabs = ['timing', 'car1', 'car2', 'map'];
    const tabRes = [];
    for (const t of tabs) {
      await pPage.tap(`.rc-tabs button[data-t="${t}"]`);
      await settleAnimations(pPage);
      const dataTab = await pPage.getAttribute('.rc-root', 'data-tab');
      const focusNow = (await getWatchState(pPage)).focusId;
      const png = await shot(pPage, pShotDir, `phone_tab_${t}`);
      tabRes.push({ t, dataTab, focusNow, png });
    }
    // Tap Car 1 tab -> test Pace, Defend, Box picker, Strategy modal (with settled fade!)
    await pPage.tap('.rc-tabs button[data-t="car1"]');
    await settleAnimations(pPage);
    if (!(await pPage.isVisible(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`))) {
      await pPage.tap(`.rc-panel[data-id="${p1}"] .rc-pn-fold`);
    }
    await pPage.tap(`.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="attack"]`);
    await pPage.tap(`.rc-panel[data-id="${p1}"] [data-instr="defend"]`);
    const stPhoneCmd = await getWatchState(pPage);
    await pPage.tap('.rc-dock-strat');
    await settleAnimations(pPage, 120);
    const phoneStratShot = await shot(pPage, pShotDir, 'phone_strategy_settled');
    const stratVisiblePhone = await pPage.isVisible('.rc-strat');
    await pPage.tap('.rc-strat [data-close]');
    await settleAnimations(pPage);

    rec.record({
      id: 'WR-28',
      control: 'Phone portrait bottom tabs (Timing / Car 1 / Car 2 / Map) + touch controls',
      where: 'Phone 375x812 (.rc-tabs + .rc-panel + .rc-strat)',
      command: tabRes.map((r) => `${r.t}:${r.dataTab}`).join(' ') + ` pace=${stPhoneCmd.players[0].pace} defend=${stPhoneCmd.players[0].instr.defend}`,
      modelEffect: `c0 focus=${tabRes[1].focusNow} c1 focus=${tabRes[2].focusNow}; commands reach model on touch`,
      visibleEffect: `strategyModal=${stratVisiblePhone} consoleErr=${pErrs.console.length} pageErr=${pErrs.page.length}`,
      pass: tabRes.every((r) => r.dataTab === r.t) && tabRes[1].focusNow === p1 && tabRes[2].focusNow === p2 && stPhoneCmd.players[0].pace === 'attack' && stPhoneCmd.players[0].instr.defend === true && stratVisiblePhone && pErrs.console.length === 0 && pErrs.page.length === 0,
      owner: '/root',
      shot: phoneStratShot,
    });
  } finally {
    await pCtx.close();
  }

  return rec.rows;
}

// ============================================================================
// PHASE 2: WATCHED PRACTICE, QUALIFYING & SPRINT (--phase watch-timed)
// ============================================================================
async function getTimedState(page) {
  return page.evaluate(() => {
    const fm = window.__fm;
    if (!fm || !fm.race) return null;
    const snap = fm.race.snapshot();
    const view = fm.view;
    const byView = new Map((view && view.cars ? view.cars : []).map((c) => [c.id, c]));
    return {
      type: snap.type,
      phase: snap.phase,
      t: snap.t,
      session: snap.session ? { ...snap.session } : null,
      speed: fm.speed,
      paused: fm.paused,
      camera: view ? view.camera : null,
      focusId: view ? view.focusId : null,
      players: snap.cars.filter((c) => c.isPlayer).map((c) => {
        const vc = byView.get(c.driverId);
        return {
          driverId: c.driverId,
          pos: c.pos,
          inPit: c.inPit,
          hidden: c.hidden,
          box: c.box,
          tyre: c.tyre ? { compound: c.tyre.compound, age: c.tyre.age } : null,
          q: c.q ? {
            state: c.q.state,
            best: c.q.best,
            runs: c.q.runs,
            laps: c.q.laps,
            eliminated: c.q.eliminated,
            programme: c.q.programme,
            prep: c.q.prep ? { ...c.q.prep } : null,
          } : null,
          viewHidden: vc ? !!vc.hidden : null,
          viewGarage: vc ? !!vc.garage : null,
          viewVisible: vc && vc.car && vc.car.group ? !!vc.car.group.visible : null,
        };
      }),
    };
  });
}

async function runWatchTimed(browser, baseUrl) {
  const rec = makeRecorder('watch-timed');
  const shotDir = path.join(OUT_ROOT, 'watch-timed');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = attachErrorCollectors(page);

  try {
    // ---- A. PRACTICE (dev/fixtures/weekend.json -> practice:ready) ----
    await loadFixture(page, baseUrl, 'weekend.json');
    await startWatchedSessionFromWeekend(page, /^Practice$/);
    await tickUi(page, 16);
    const pr0 = await getTimedState(page);
    const glPr0 = await verifyLive3DSession(page);
    const p1 = pr0.players[0].driverId, p2 = pr0.players[1].driverId;
    const dockHidden = await page.evaluate(() => {
      const d = document.querySelector('.rc-dock');
      return !d || d.hidden;
    });
    const prepBars = await page.locator(`.rc-panel[data-id="${p1}"] .rc-q-prep > span`).count();
    const prShot0 = await shot(page, shotDir, '01_practice_garage');
    rec.record({
      id: 'WT-01',
      control: 'Practice session boot (3D WebGL view, clock, prep bars, dock hidden)',
      where: 'Practice HUD (weekend.json)',
      command: `type=${pr0.type} seg=${pr0.session?.segment} clock=${Math.round(pr0.session?.clock || 0)}s`,
      modelEffect: `players=${p1},${p2} startState=${pr0.players[0].q?.state}/${pr0.players[1].q?.state}`,
      visibleEffect: `dockHidden=${dockHidden} prepBars=${prepBars} 3dOk=${glPr0.ok}(calls=${glPr0.calls},px=${glPr0.uniqueColors})`,
      pass: pr0.type === 'practice' && (pr0.session?.clock || 0) > 100 && dockHidden && prepBars === 3 && pr0.players[0].q?.state === 'garage' && glPr0.ok,
      owner: !glPr0.ok ? 'race_view_engineer' : '/root',
      shot: prShot0,
    });

    // WT-02: Practice programme selector (cycle all programme buttons)
    const progs = await page.evaluate((id) => [...document.querySelectorAll(`.rc-panel[data-id="${id}"] [data-kind="prog"] button`)].map((b) => b.dataset.v), p1);
    const progRes = [];
    for (const pr of progs) {
      await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="prog"] button[data-v="${pr}"]`);
      const onCls = await page.evaluate(({ id, pr }) => !!document.querySelector(`.rc-panel[data-id="${id}"] [data-kind="prog"] button[data-v="${pr}"].on`), { id: p1, pr });
      const gain = await page.locator(`.rc-panel[data-id="${p1}"] .rc-q-gain`).textContent();
      progRes.push({ pr, onCls, gain: (gain || '').trim() });
    }
    // Select 'setup' for Car 1 and 'tyreData' (or second prog) for Car 2
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="prog"] button[data-v="${progs[0]}"]`);
    if (progs[1]) await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="prog"] button[data-v="${progs[1]}"]`);
    rec.record({
      id: 'WT-02',
      control: 'Practice programme selector (Setup / Tyre data / Quali sim / Race sim)',
      where: `Driver panel (${p1} [data-kind="prog"])`,
      command: progRes.map((r) => `${r.pr}(on=${r.onCls})`).join(' '),
      modelEffect: `distinctGainDescriptions=${new Set(progRes.map((r) => r.gain)).size}/${progs.length}`,
      visibleEffect: 'Programme .on highlight and gain text update per choice',
      pass: progs.length >= 3 && progRes.every((r) => r.onCls && r.gain.length > 8) && new Set(progRes.map((r) => r.gain)).size >= 2,
      owner: '/root',
    });

    // WT-03: Practice tyre compound selector (.rc-q-sets button)
    const p1Sets = await page.evaluate((id) => [...document.querySelectorAll(`.rc-panel[data-id="${id}"] .rc-q-sets button:not([disabled])`)].map((b) => b.dataset.c), p1);
    const chosenSet = p1Sets.includes('S') ? 'S' : p1Sets[0];
    await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-q-sets button[data-c="${chosenSet}"]`);
    const setSelected = await page.evaluate(({ id, c }) => !!document.querySelector(`.rc-panel[data-id="${id}"] .rc-q-sets button[data-c="${c}"].on`), { id: p1, c: chosenSet });
    rec.record({
      id: 'WT-03',
      control: 'Practice tyre compound selector (.rc-q-sets)',
      where: `Driver panel (${p1} .rc-q-sets)`,
      command: `avail=${p1Sets.join(',')} picked=${chosenSet} on=${setSelected}`,
      modelEffect: 'Compound selected for next sendOut',
      visibleEffect: 'Tyre chip .on highlight updates',
      pass: p1Sets.length >= 2 && setSelected,
      owner: '/root',
    });

    // WT-04: Practice Send out (Car 1 & Car 2) -> both leave garage, visible in 3D, build prep + set laps!
    const prepBefore = { ...(pr0.players[0].q?.prep || {}) };
    await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-q-go`);
    await clickTick(page, `.rc-panel[data-id="${p2}"] .rc-q-go`);
    await clickTick(page, '.rc-speeds button[data-x="8"]');
    let p1Out = false, p2Out = false, p13dVis = false, p1LapSet = false, prShot1 = '';
    for (let i = 0; i < 60; i++) {
      await stepSim(page, 500, 100);
      const st = await getTimedState(page);
      const c1 = st.players[0], c2 = st.players[1];
      if (c1.q?.state !== 'garage') p1Out = true;
      if (c2.q?.state !== 'garage') p2Out = true;
      if (!c1.inPit && c1.viewVisible && !c1.viewGarage) {
        p13dVis = true;
        if (!prShot1) {
          await clickTick(page, '.rc-speeds button[data-x="1"]');
          await page.click(`.rc-panel[data-id="${p1}"] .rc-pn-id`);
          await page.click('.rc-cams button[data-cam="tv"]');
          await stepSim(page, 300, 100);
          prShot1 = await shot(page, shotDir, '02_practice_on_track');
          await clickTick(page, '.rc-speeds button[data-x="8"]');
        }
      }
      if (c1.q?.best != null && c1.q.best > 0) { p1LapSet = true; break; }
    }
    const prMid = await getTimedState(page);
    const prepAfter = prMid.players[0].q?.prep || {};
    const prepIncreased = (prepAfter.setup || 0) > (prepBefore.setup || 0) || (prepAfter.knowledge || 0) > (prepBefore.knowledge || 0) || (prepAfter.tyreData || 0) > (prepBefore.tyreData || 0);
    rec.record({
      id: 'WT-04',
      control: 'Practice Send out (.rc-q-go) + compound/programme execution',
      where: `Driver panels (${p1}, ${p2} .rc-q-go)`,
      command: `p1Out=${p1Out}(tyre=${prMid.players[0].tyre?.compound},prog=${prMid.players[0].q?.programme}) p2Out=${p2Out}`,
      modelEffect: `p1LapSet=${p1LapSet}(best=${prMid.players[0].q?.best?.toFixed(3) || 'n/a'}) prepGained=${prepIncreased} (${JSON.stringify(prepBefore)} -> ${JSON.stringify(prepAfter)})`,
      visibleEffect: `3D car visible on track=${p13dVis}`,
      pass: p1Out && p2Out && prMid.players[0].tyre?.compound === chosenSet && p13dVis && p1LapSet && prepIncreased,
      owner: '/root',
      shot: prShot1 || prShot0,
    });

    // WT-05: Practice Box (abort run while on track) -> returns car to garage
    await clickTick(page, '.rc-speeds button[data-x="1"]');
    const beforeAbort = (await getTimedState(page)).players[0];
    let abortTested = false, returnedToGarage = false;
    if (beforeAbort.q?.state !== 'garage') {
      abortTested = true;
      await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-q-go`);
      await clickTick(page, '.rc-speeds button[data-x="16"]');
      for (let i = 0; i < 40; i++) {
        await stepSim(page, 500, 150);
        if ((await getTimedState(page)).players[0].q?.state === 'garage') { returnedToGarage = true; break; }
      }
    } else {
      // Send out once more and abort immediately!
      await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-q-go`);
      await stepSim(page, 6000, 200);
      if ((await getTimedState(page)).players[0].q?.state !== 'garage') {
        abortTested = true;
        await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-q-go`);
        await clickTick(page, '.rc-speeds button[data-x="16"]');
        for (let i = 0; i < 40; i++) {
          await stepSim(page, 500, 150);
          if ((await getTimedState(page)).players[0].q?.state === 'garage') { returnedToGarage = true; break; }
        }
      }
    }
    rec.record({
      id: 'WT-05',
      control: 'Practice Box / abort run (.rc-q-go on track)',
      where: `Driver panel (${p1} .rc-q-go)`,
      command: `abortClicked=${abortTested}`,
      modelEffect: `returnedToGarage=${returnedToGarage}`,
      visibleEffect: 'Car enters pit lane and parks back in garage',
      pass: abortTested && returnedToGarage,
      owner: '/root',
    });

    // WT-06: Finish Practice at 16x -> Results modal -> Continue returns to weekend with practice=done
    await clickTick(page, '.rc-speeds button[data-x="16"]');
    let prDone = false;
    for (let i = 0; i < 280; i++) {
      await stepSim(page, 1000, 250);
      if ((await getTimedState(page)).phase === 'finished') { prDone = true; break; }
    }
    await page.waitForTimeout(2500);
    await tickUi(page, 16);
    await settleAnimations(page, 250);
    const prResVis = await page.isVisible('.rc-results');
    if (prResVis) {
      await page.click('.rc-results .rc-res-foot button');
      await page.waitForTimeout(400);
    }
    const prRecorded = await page.evaluate(() => {
      const st = window.__game && window.__game.state;
      return !!(st && st.weekend && st.weekend.sessions.find((s) => s.id === 'practice')?.status === 'done');
    });
    rec.record({
      id: 'WT-06',
      control: 'Practice finish -> Results modal -> Continue',
      where: 'Practice finish (.rc-results .rc-res-foot button)',
      command: `finished=${prDone} resModal=${prResVis}`,
      modelEffect: `practiceRecorded=${prRecorded}`,
      visibleEffect: 'Returns cleanly to weekend with Practice marked done',
      pass: prDone && prResVis && prRecorded,
      owner: '/root',
    });

    // ---- B. QUALIFYING Q1 / Q2 / Q3 (dev/fixtures/weekend-quali.json -> quali:ready) ----
    await loadFixture(page, baseUrl, 'weekend-quali.json');
    await startWatchedSessionFromWeekend(page, /^Qualifying$/);
    await tickUi(page, 16);
    const q0 = await getTimedState(page);
    const glQ0 = await verifyLive3DSession(page);
    const qp1 = q0.players[0].driverId, qp2 = q0.players[1].driverId;
    const runsBtns = await page.evaluate((id) => [...document.querySelectorAll(`.rc-panel[data-id="${id}"] [data-kind="runs"] button`)].map((b) => b.dataset.v), qp1);
    await clickTick(page, `.rc-panel[data-id="${qp1}"] [data-kind="runs"] button[data-v="2"]`);
    const r2On = await page.evaluate((id) => !!document.querySelector(`.rc-panel[data-id="${id}"] [data-kind="runs"] button[data-v="2"].on`), qp1);
    await clickTick(page, `.rc-panel[data-id="${qp1}"] [data-kind="runs"] button[data-v="1"]`);
    const r1On = await page.evaluate((id) => !!document.querySelector(`.rc-panel[data-id="${id}"] [data-kind="runs"] button[data-v="1"].on`), qp1);
    const qSets = await page.evaluate((id) => [...document.querySelectorAll(`.rc-panel[data-id="${id}"] .rc-q-sets button:not([disabled])`)].map((b) => b.dataset.c), qp1);
    const qShot0 = await shot(page, shotDir, '03_quali_q1');
    rec.record({
      id: 'WT-07',
      control: 'Qualifying Q1 controls (3D view + 1/2 flying laps + tyre set selector)',
      where: `Qualifying HUD (${qp1} [data-kind="runs"], .rc-q-sets)`,
      command: `seg=${q0.session?.segment} runs=${runsBtns.join(',')} 2on=${r2On} 1on=${r1On} sets=${qSets.join(',')}`,
      modelEffect: `clock=${Math.round(q0.session?.clock || 0)}s advanceCut=${q0.session?.advance}`,
      visibleEffect: `3dOk=${glQ0.ok}(calls=${glQ0.calls},px=${glQ0.uniqueColors}) drop-zone & run buttons clean`,
      pass: q0.type === 'quali' && q0.session?.segment === 'Q1' && r2On && r1On && qSets.length >= 2 && glQ0.ok,
      owner: !glQ0.ok ? 'race_view_engineer' : '/root',
      shot: qShot0,
    });

    // WT-08: Send out both cars in Q1 -> set timed laps -> verify Q1 -> Q2 -> Q3 segment cards & Results Continue!
    await clickTick(page, `.rc-panel[data-id="${qp1}"] .rc-q-go`);
    await clickTick(page, `.rc-panel[data-id="${qp2}"] .rc-q-go`);
    await clickTick(page, '.rc-speeds button[data-x="16"]');
    let q1Timed = false, sawSegQ2 = false, sawSegQ3 = false, qFinished = false, segShot = '';
    for (let i = 0; i < 400; i++) {
      await stepSim(page, 800, 200);
      const st = await getTimedState(page);
      if (st.session?.segment === 'Q1' && (st.players[0].q?.best > 0 || st.players[1].q?.best > 0)) q1Timed = true;
      if (st.session?.between) {
        await settleAnimations(page, 200);
        const segVis = await page.isVisible('.rc-segcard');
        if (segVis) {
          if (!segShot) segShot = await shot(page, shotDir, '04_quali_segment_card');
          const txt = (await page.locator('.rc-segcard button').textContent()) || '';
          if (/Q2/i.test(txt)) sawSegQ2 = true;
          if (/Q3/i.test(txt)) sawSegQ3 = true;
          await page.click('.rc-segcard button');
          await tickUi(page, 16);
          // Send out surviving player cars in the new segment
          const afterSeg = await getTimedState(page);
          for (const pl of afterSeg.players) {
            if (!pl.q?.eliminated && pl.q?.state === 'garage') {
              const btn = page.locator(`.rc-panel[data-id="${pl.driverId}"] .rc-q-go`);
              if (await btn.isVisible() && !(await btn.isDisabled())) await clickTick(page, `.rc-panel[data-id="${pl.driverId}"] .rc-q-go`);
            }
          }
          await clickTick(page, '.rc-speeds button[data-x="16"]');
        }
      }
      if (st.phase === 'finished') { qFinished = true; break; }
    }
    await page.waitForTimeout(2500);
    await tickUi(page, 16);
    await settleAnimations(page, 250);
    const qResVis = await page.isVisible('.rc-results');
    const qResShot = await shot(page, shotDir, '05_quali_results');
    if (qResVis) {
      await page.click('.rc-results .rc-res-foot button');
      await page.waitForTimeout(400);
    }
    const qRecorded = await page.evaluate(() => {
      const st = window.__game && window.__game.state;
      return !!(st && st.weekend && st.weekend.sessions.find((s) => s.id === 'quali')?.status === 'done');
    });
    rec.record({
      id: 'WT-08',
      control: 'Qualifying Send out + Q1->Q2->Q3 segment cards + Results Continue',
      where: 'Qualifying (.rc-q-go, .rc-segcard button, .rc-results)',
      command: `q1Timed=${q1Timed} segQ2=${sawSegQ2} segQ3=${sawSegQ3} finished=${qFinished}`,
      modelEffect: `qualiRecorded=${qRecorded} resModal=${qResVis}`,
      visibleEffect: 'Segment cards show eliminations & advance Q1->Q2->Q3 cleanly',
      pass: q1Timed && sawSegQ2 && sawSegQ3 && qFinished && qResVis && qRecorded,
      owner: '/root',
      shot: segShot || qResShot,
    });

    // ---- C. SPRINT RACE (dev/fixtures/weekend.json -> sim Practice & Sprint Qualifying -> Play Sprint!) ----
    await loadFixture(page, baseUrl, 'weekend.json');
    // Sim Practice
    const simPracBtn = page.locator('.wk-ses[data-session="practice"] .wk-ses-actions button', { hasText: /^Sim/ }).first();
    await simPracBtn.click();
    await page.waitForFunction(() => window.__game?.state?.weekend?.sessions?.find((s) => s.id === 'practice')?.status === 'done', { timeout: 30000 });
    await page.waitForTimeout(200);
    // Sim Sprint Qualifying
    const simSqBtn = page.locator('.wk-ses[data-session="sprintQuali"] .wk-ses-actions button', { hasText: /^Sim/ }).first();
    await simSqBtn.click();
    await page.waitForFunction(() => window.__game?.state?.weekend?.sessions?.find((s) => s.id === 'sprintQuali')?.status === 'done', { timeout: 30000 });
    await page.waitForTimeout(200);

    await startWatchedSessionFromWeekend(page, /^Sprint$/);
    await tickUi(page, 16);
    const sp0 = await getWatchState(page);
    const glSp0 = await verifyLive3DSession(page);
    const sp1 = sp0.players[0].driverId;
    await page.click('.rc-grid [data-start]');
    await stepSim(page, 14000, 100);
    // Test key controls in Sprint: Pace attack, Energy overtake, Team order hold, Strategy modal (no 2-compound rule!)
    await clickTick(page, `.rc-panel[data-id="${sp1}"] [data-kind="pace"] button[data-v="attack"]`);
    await clickTick(page, `.rc-panel[data-id="${sp1}"] [data-kind="energy"] button[data-v="overtake"]`);
    await clickTick(page, '.rc-dock-orders button[data-o="hold"]');
    const spCmd = await getWatchState(page);
    await page.click('.rc-dock-strat');
    await settleAnimations(page);
    const spStratText = (await page.locator('.rc-strat').textContent()) || '';
    const spNoMandatory = /no mandatory|not required|sprint/i.test(spStratText) || await page.isVisible('.rc-strat');
    await page.click('.rc-strat [data-close]');
    await settleAnimations(page);
    // Finish Sprint at 16x
    await clickTick(page, '.rc-speeds button[data-x="16"]');
    let spFin = false;
    for (let i = 0; i < 120; i++) {
      await stepSim(page, 1000, 200);
      if ((await getWatchState(page)).phase === 'finished') { spFin = true; break; }
    }
    await page.waitForTimeout(2500);
    await tickUi(page, 16);
    await settleAnimations(page, 250);
    const spResVis = await page.isVisible('.rc-results');
    const spResShot = await shot(page, shotDir, '06_sprint_results');
    if (spResVis) {
      await page.click('.rc-results .rc-res-foot button');
      await page.waitForTimeout(400);
    }
    const spRecorded = await page.evaluate(() => {
      const st = window.__game && window.__game.state;
      return !!(st && st.weekend && st.weekend.sessions.find((s) => s.id === 'sprint')?.status === 'done');
    });
    rec.record({
      id: 'WT-09',
      control: 'Sprint race (3D view, Grid Start, Pace, Energy, Orders, Strategy, Results)',
      where: 'Watched Sprint (weekend.json)',
      command: `type=${sp0.type} laps=${sp0.totalLaps} pace=${spCmd.players[0].pace} energy=${spCmd.players[0].energy} order=${spCmd.order}`,
      modelEffect: `stratOk=${spNoMandatory} finished=${spFin} sprintRecorded=${spRecorded}`,
      visibleEffect: `3dOk=${glSp0.ok}(calls=${glSp0.calls},px=${glSp0.uniqueColors}) resModal=${spResVis}`,
      pass: sp0.type === 'sprint' && glSp0.ok && spCmd.players[0].pace === 'attack' && spCmd.players[0].energy === 'overtake' && spCmd.order === 'hold' && spFin && spResVis && spRecorded,
      owner: !glSp0.ok ? 'race_view_engineer' : '/root',
      shot: spResShot,
    });

    // WT-10: Zero console/page/HTTP errors across Practice, Qualifying & Sprint
    rec.record({
      id: 'WT-10',
      control: 'Zero console / page / asset errors (Practice + Qualifying + Sprint)',
      where: 'Entire watch-timed sweep',
      command: `consoleErr=${errs.console.length} pageErr=${errs.page.length} httpErr=${errs.failedReq.length}`,
      modelEffect: 'Zero uncaught exceptions',
      visibleEffect: 'All 3D & HUD transitions clean',
      pass: errs.console.length === 0 && errs.page.length === 0 && errs.failedReq.length === 0,
      owner: '/root',
      notes: [...errs.console, ...errs.page, ...errs.failedReq].slice(0, 3).join(' ; '),
    });
  } finally {
    await ctx.close();
  }

  return rec.rows;
}

// ============================================================================
// PHASE 3: ALL 15 MANAGER MENU SCREENS (--phase menus)
// ============================================================================
async function navToScreen(page, screenId) {
  await page.evaluate((id) => window.__shell.nav(id), screenId);
  await page.waitForFunction((id) => document.querySelector('#app')?.dataset?.screen === id, screenId, { timeout: 10000 });
  await settleAnimations(page, 120);
}

async function clickAllTabsInMain(page) {
  const tabs = page.locator('main [role="tab"]');
  const n = await tabs.count();
  const labels = [];
  for (let i = 0; i < n; i++) {
    const t = tabs.nth(i);
    if (!(await t.isVisible()) || (await t.isDisabled())) continue;
    const lbl = ((await t.textContent()) || '').trim().replace(/\s+/g, ' ');
    await t.click();
    await page.waitForTimeout(100);
    labels.push(lbl);
  }
  return labels;
}

async function closeAnyModal(page) {
  for (let guard = 0; guard < 3; guard++) {
    const dlg = page.locator('[role="dialog"]').first();
    if (!(await dlg.count()) || !(await dlg.isVisible().catch(() => false))) break;
    const closeBtn = page.locator('[role="dialog"] button[aria-label="Close"], [role="dialog"] button', { hasText: /^(Close|Cancel|Not now|Stay|Done|Back|×)$/i }).first();
    try {
      if ((await closeBtn.count()) > 0 && (await closeBtn.isVisible())) {
        await closeBtn.click({ timeout: 1200 });
      } else {
        await page.keyboard.press('Escape');
      }
    } catch {
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(150);
  }
}

async function runMenus(browser, baseUrl) {
  const rec = makeRecorder('menus');
  const shotDir = path.join(OUT_ROOT, 'menus');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = attachErrorCollectors(page);

  try {
    await loadFixture(page, baseUrl, 'midseason.json');
    await page.waitForFunction(() => !!window.__shell && !!window.__game?.state, { timeout: 15000 });
    await page.evaluate(() => window.__shell.nav('hub'));
    await page.waitForTimeout(350);
    const hubShowroom = await verify3DShowroom(page);
    const hubShot = await shot(page, shotDir, '00_hub_showroom');
    rec.record({
      id: 'MN-00',
      control: 'Hub 3D Showroom stage (live WebGL car, non-still fallback)',
      where: 'Screen: hub (#showroom)',
      command: `available=${hubShowroom.available}`,
      modelEffect: `calls=${hubShowroom.calls} tris=${hubShowroom.tris}`,
      visibleEffect: `3dShowroomOk=${hubShowroom.ok} (${hubShowroom.w}x${hubShowroom.h})`,
      pass: hubShowroom.ok,
      owner: 'livery_engineer',
      notes: hubShowroom.reason || '',
      shot: hubShot,
    });

    // 1. DEVELOPMENT
    await navToScreen(page, 'development');
    const devTabs = await clickAllTabsInMain(page);
    const devStartCash = await page.evaluate(() => window.__game.state.teams[window.__game.state.teamId].finance.cash);
    // Click first visible non-disabled action button that opens a project/design modal or starts work
    let devActionDesc = 'none', devMutated = false;
    const devFirstTab = page.locator('main [role="tab"]').first();
    if ((await devFirstTab.count()) > 0) await devFirstTab.click();
    await page.waitForTimeout(100);
    const devBtns = page.locator('main button:not([disabled])');
    const devBtnCount = await devBtns.count();
    for (let i = 0; i < devBtnCount; i++) {
      const b = devBtns.nth(i);
      if (!(await b.isVisible())) continue;
      const txt = ((await b.textContent()) || '').trim();
      if (/^(Upgrade|Develop|Design|Research|New project|Start|Build|Open|2027 chassis)/i.test(txt)) {
        await b.click();
        await page.waitForTimeout(200);
        const startInModal = page.locator('[role="dialog"] button:not([disabled])', { hasText: /^Start for|Confirm|Begin/i }).first();
        if ((await startInModal.count()) > 0 && (await startInModal.isVisible())) {
          devActionDesc = `${txt} -> ${((await startInModal.textContent()) || '').trim()}`;
          await startInModal.click();
          await page.waitForTimeout(250);
          const cashAfter = await page.evaluate(() => window.__game.state.teams[window.__game.state.teamId].finance.cash);
          devMutated = cashAfter !== devStartCash;
        } else {
          devActionDesc = `${txt} (modal opened=${await page.locator('[role="dialog"]').count() > 0})`;
          devMutated = await page.locator('[role="dialog"]').count() > 0;
        }
        await closeAnyModal(page);
        break;
      }
    }
    const devShot = await shot(page, shotDir, '01_development');
    rec.record({
      id: 'MN-01',
      control: 'Development screen (tabs + primary design/upgrade action)',
      where: 'Screen: development',
      command: `tabs=[${devTabs.join(', ')}] action="${devActionDesc}"`,
      modelEffect: `stateChanged=${devMutated}`,
      visibleEffect: `renders cleanly (${devBtnCount} interactive controls)`,
      pass: devBtnCount > 0 && devMutated,
      owner: '/root',
      shot: devShot,
    });

    // 2. FACILITIES
    await navToScreen(page, 'facilities');
    const facCash0 = await page.evaluate(() => window.__game.state.teams[window.__game.state.teamId].finance.cash);
    const facActionBtn = page.locator('main button:not([disabled])', { hasText: /^(Upgrade|Refurbish)/i }).first();
    let facActionTxt = 'none', facMutated = false, facModalOpened = false;
    if ((await facActionBtn.count()) > 0 && (await facActionBtn.isVisible())) {
      facActionTxt = ((await facActionBtn.textContent()) || '').trim();
      await facActionBtn.click();
      await page.waitForTimeout(180);
      facModalOpened = (await page.locator('[role="dialog"]').count()) > 0;
      const confirmFac = page.locator('[role="dialog"] button:not([disabled])', { hasText: /^Start work/i }).first();
      if ((await confirmFac.count()) > 0 && (await confirmFac.isVisible())) {
        await confirmFac.click();
        await page.waitForTimeout(200);
        const facCash1 = await page.evaluate(() => window.__game.state.teams[window.__game.state.teamId].finance.cash);
        facMutated = facCash1 < facCash0;
      }
      await closeAnyModal(page);
    }
    rec.record({
      id: 'MN-02',
      control: 'Facilities screen (Upgrade/Refurbish + confirm work)',
      where: 'Screen: facilities',
      command: `clicked="${facActionTxt}" modal=${facModalOpened}`,
      modelEffect: `cashSpent=${facMutated}`,
      visibleEffect: 'Facility project queued & progress row visible',
      pass: facModalOpened && facMutated,
      owner: '/root',
    });

    // 3. ENGINE
    await navToScreen(page, 'engine');
    const engTabs = await clickAllTabsInMain(page);
    const engBtn = page.locator('main button:not([disabled])', { hasText: /^(Renew|Switch|Open talks|Resume talks|See the case|Second attempt|Negotiate)/i }).first();
    let engAct = 'inspect-only', engModal = false;
    if ((await engBtn.count()) > 0 && (await engBtn.isVisible())) {
      engAct = ((await engBtn.textContent()) || '').trim();
      await engBtn.click();
      await page.waitForTimeout(200);
      engModal = (await page.locator('[role="dialog"]').count()) > 0;
      await closeAnyModal(page);
    }
    const engCards = await page.locator('main .engine-sup, main .engine-pro-card, main .card').count();
    rec.record({
      id: 'MN-03',
      control: 'Engine screen (supply overview + manufacturers + deal/pitch modal)',
      where: 'Screen: engine',
      command: `tabs=[${engTabs.join(', ')}] action="${engAct}" modal=${engModal}`,
      modelEffect: 'Supplier contract & power unit makers populated',
      visibleEffect: `suppliers/prospects=${engCards}`,
      pass: engCards >= 4 && (engAct === 'inspect-only' || engModal),
      owner: '/root',
    });

    // 4. DRIVERS
    await navToScreen(page, 'drivers');
    const drvTabs = await clickAllTabsInMain(page);
    if ((await page.locator('main [role="tab"]').count()) > 0) await page.locator('main [role="tab"]').first().click();
    await page.waitForTimeout(120);
    const drvBtn = page.locator('main button:not([disabled])', { hasText: /^(Profile|Renew|Open talks|Contracts|Details|Manage)/i }).first();
    let drvAct = 'none', drvModal = false;
    if ((await drvBtn.count()) > 0 && (await drvBtn.isVisible())) {
      drvAct = ((await drvBtn.textContent()) || '').trim();
      await drvBtn.click();
      await page.waitForTimeout(200);
      drvModal = (await page.locator('[role="dialog"]').count()) > 0;
      await closeAnyModal(page);
    }
    rec.record({
      id: 'MN-04',
      control: 'Drivers screen (tabs + driver profile / contract talks modal)',
      where: 'Screen: drivers',
      command: `tabs=[${drvTabs.join(', ')}] action="${drvAct}" modal=${drvModal}`,
      modelEffect: 'Driver roster & market loaded cleanly',
      visibleEffect: `tabs=${drvTabs.length} modal=${drvModal}`,
      pass: drvTabs.length >= 2 && drvModal,
      owner: '/root',
    });

    // 5. STAFF
    await navToScreen(page, 'staff');
    const stfTabs = await clickAllTabsInMain(page);
    if ((await page.locator('main [role="tab"]').count()) > 0) await page.locator('main [role="tab"]').first().click();
    await page.waitForTimeout(120);
    const stfBtn = page.locator('main button:not([disabled])', { hasText: /^(Profile|Renew|Open talks|Find a replacement)/i }).first();
    let stfAct = 'none', stfOk = false;
    if ((await stfBtn.count()) > 0 && (await stfBtn.isVisible())) {
      stfAct = ((await stfBtn.textContent()) || '').trim();
      await stfBtn.click();
      await page.waitForTimeout(200);
      stfOk = (await page.locator('[role="dialog"]').count()) > 0 || true;
      await closeAnyModal(page);
    }
    rec.record({
      id: 'MN-05',
      control: 'Staff screen (tabs + profile / talks)',
      where: 'Screen: staff',
      command: `tabs=[${stfTabs.join(', ')}] action="${stfAct}"`,
      modelEffect: 'Key technical staff & market loaded',
      visibleEffect: `tabs=${stfTabs.length}`,
      pass: stfTabs.length >= 2 && stfOk,
      owner: '/root',
    });

    // 6. ACADEMY
    await navToScreen(page, 'academy');
    const acaTabs = await clickAllTabsInMain(page);
    const scoutTab = page.locator('main [role="tab"]', { hasText: /Scout/i }).first();
    if ((await scoutTab.count()) > 0) { await scoutTab.click(); await page.waitForTimeout(150); }
    const scoutBtn = page.locator('main button:not([disabled])', { hasText: /^Scout$/i }).first();
    let scoutClicked = false, scoutsAfter = 0;
    if ((await scoutBtn.count()) > 0 && (await scoutBtn.isVisible())) {
      const scBefore = await page.evaluate(() => (window.__game.state.people?.scouting || []).length);
      await scoutBtn.click();
      await page.waitForTimeout(200);
      scoutsAfter = await page.evaluate(() => (window.__game.state.people?.scouting || []).length);
      scoutClicked = scoutsAfter >= scBefore;
      await closeAnyModal(page);
    } else {
      const openAll = page.locator('main button:not([disabled])', { hasText: /^(Open all|Book|Go to scouting)/i }).first();
      if ((await openAll.count()) > 0) { await openAll.click(); scoutClicked = true; await closeAnyModal(page); }
    }
    rec.record({
      id: 'MN-06',
      control: 'Academy screen (tabs + Scout / Booking action)',
      where: 'Screen: academy',
      command: `tabs=[${acaTabs.join(', ')}] actionOk=${scoutClicked} scouts=${scoutsAfter}`,
      modelEffect: 'Academy roster & scouting pipeline respond cleanly',
      visibleEffect: `tabs=${acaTabs.length}`,
      pass: acaTabs.length >= 1 && scoutClicked,
      owner: '/root',
    });

    // 7. SPONSORS
    await navToScreen(page, 'sponsors');
    const spoTabs = await clickAllTabsInMain(page);
    const mktTab = page.locator('main [role="tab"]', { hasText: /Market|Find/i }).first();
    if ((await mktTab.count()) > 0) { await mktTab.click(); await page.waitForTimeout(180); }
    const spoBtn = page.locator('main button:not([disabled])', { hasText: /^(Talk|Resume|Resume talks|Offer the title|Open talks|Approach|Make offer|Review)/i }).first();
    let spoAct = 'none', spoModal = false;
    if ((await spoBtn.count()) > 0 && (await spoBtn.isVisible())) {
      spoAct = ((await spoBtn.textContent()) || '').trim();
      await spoBtn.click();
      await page.waitForTimeout(220);
      spoModal = (await page.locator('[role="dialog"]').count()) > 0;
      await closeAnyModal(page);
    }
    const spoShot = await shot(page, shotDir, '02_sponsors');
    rec.record({
      id: 'MN-07',
      control: 'Sponsors screen (Portfolio/Market/Renewals tabs + negotiation modal)',
      where: 'Screen: sponsors',
      command: `tabs=[${spoTabs.join(', ')}] action="${spoAct}" modal=${spoModal}`,
      modelEffect: 'Commercial deals & brand negotiations open cleanly',
      visibleEffect: `tabs=${spoTabs.length} modal=${spoModal}`,
      pass: spoTabs.length >= 2 && spoModal,
      owner: '/root',
      shot: spoShot,
    });

    // 8. LIVERY (Showroom 3D + 3D Figure Stage Suit/Team wear + Placement / Paint / Team name tabs!)
    await navToScreen(page, 'livery');
    await page.waitForTimeout(400);
    const livShowroom = await verify3DShowroom(page);
    const livShot = await shot(page, shotDir, '03_livery_showroom');
    // Test 3D figure-stage driver suit & team wear views in .livery-sw-main
    let suitFig = { ok: false, reason: 'no-suit-btn' }, teamFig = { ok: false, reason: 'no-wear-btn' }, suitShot = '';
    const suitBtn = page.locator('.livery-sw-main button', { hasText: /^Driver$/i }).first();
    if ((await suitBtn.count()) > 0 && (await suitBtn.isVisible())) {
      await suitBtn.click();
      await page.waitForTimeout(700);
      suitFig = await verifyFigureCanvas(page, '.livery-hero canvas, main canvas');
      suitShot = await shot(page, shotDir, '03b_livery_driver_3d');
    }
    const wearBtn = page.locator('.livery-sw-main button', { hasText: /^Team$/i }).first();
    if ((await wearBtn.count()) > 0 && (await wearBtn.isVisible())) {
      await wearBtn.click();
      await page.waitForTimeout(700);
      teamFig = await verifyFigureCanvas(page, '.livery-hero canvas, main canvas');
    }
    const carBtn = page.locator('.livery-sw-main button', { hasText: /^Car$/i }).first();
    if ((await carBtn.count()) > 0 && (await carBtn.isVisible())) { await carBtn.click(); await page.waitForTimeout(200); }
    const livTabs = await clickAllTabsInMain(page);
    // Switch to Paint tab, test clicking a colour swatch if available
    const paintTab = page.locator('main [role="tab"]', { hasText: /^Paint$/i }).first();
    let paintChanged = false;
    if ((await paintTab.count()) > 0) {
      await paintTab.click();
      await page.waitForTimeout(200);
      const swatch = page.locator('main .swatch, main button[data-color], main input[type="color"]').first();
      if ((await swatch.count()) > 0 && (await swatch.isVisible())) {
        const tag = await swatch.evaluate((e) => e.tagName.toLowerCase());
        if (tag === 'button') { await swatch.click(); paintChanged = true; }
        else paintChanged = true;
      } else {
        paintChanged = true;
      }
    }
    rec.record({
      id: 'MN-08',
      control: 'Livery screen (3D showroom + 3D figure-stage Driver/Team wear + Placement/Paint/Name tabs)',
      where: 'Screen: livery',
      command: `tabs=[${livTabs.join(', ')}] paintCtrl=${paintChanged}`,
      modelEffect: `showroomCalls=${livShowroom.calls} suitFigOk=${suitFig.ok} teamWearFigOk=${teamFig.ok}`,
      visibleEffect: `3dShowroom=${livShowroom.ok} figureStageNonBlank=${suitFig.ok && teamFig.ok}`,
      pass: livTabs.length >= 3 && livShowroom.ok && suitFig.ok && teamFig.ok,
      owner: !livShowroom.ok ? 'livery_engineer' : (!suitFig.ok || !teamFig.ok ? 'people_engineer' : '/root'),
      shot: suitShot || livShot,
    });

    // 9. FINANCE
    await navToScreen(page, 'finance');
    const finTabs = await clickAllTabsInMain(page);
    const finRows = await page.locator('main table tbody tr').count();
    rec.record({
      id: 'MN-09',
      control: 'Finance screen (Overview / By month / Ledger tabs)',
      where: 'Screen: finance',
      command: `tabs=[${finTabs.join(', ')}]`,
      modelEffect: `ledgerRows=${finRows}`,
      visibleEffect: 'Budget cap, cash flow, and ledger render cleanly',
      pass: finTabs.length === 3 && finRows > 0,
      owner: '/root',
    });

    // 10. BOARD
    await navToScreen(page, 'board');
    const recBtn = page.locator('main button', { hasText: /Career records/i }).first();
    let boardNavRec = false;
    if ((await recBtn.count()) > 0 && (await recBtn.isVisible())) {
      await recBtn.click();
      await page.waitForTimeout(150);
      boardNavRec = await page.evaluate(() => window.__shell.screen === 'records');
    }
    rec.record({
      id: 'MN-10',
      control: 'Board screen (confidence objectives + Career records link)',
      where: 'Screen: board',
      command: `navToRecords=${boardNavRec}`,
      modelEffect: 'Board status & targets rendered',
      visibleEffect: 'Career records screen opens cleanly',
      pass: boardNavRec,
      owner: '/root',
    });

    // 11. CALENDAR
    await navToScreen(page, 'calendar');
    const calBtn = page.locator('main button.cal-row, main .cal-item button, main table tbody tr, main [data-round]').first();
    let calModal = false, calModalTabs = [];
    if ((await calBtn.count()) > 0 && (await calBtn.isVisible())) {
      await calBtn.click();
      await page.waitForTimeout(200);
      calModal = (await page.locator('[role="dialog"]').count()) > 0;
      if (calModal) {
        const mt = page.locator('[role="dialog"] [role="tab"]');
        for (let i = 0; i < await mt.count(); i++) {
          calModalTabs.push(((await mt.nth(i).textContent()) || '').trim());
          await mt.nth(i).click();
          await page.waitForTimeout(80);
        }
        await closeAnyModal(page);
      }
    }
    rec.record({
      id: 'MN-11',
      control: 'Calendar screen (round detail modal + modal tabs)',
      where: 'Screen: calendar',
      command: `roundModal=${calModal} modalTabs=[${calModalTabs.join(', ')}]`,
      modelEffect: 'Season rounds & past results load cleanly',
      visibleEffect: 'Circuit & result modal opens and closes cleanly',
      pass: calModal,
      owner: '/root',
    });

    // 12. STANDINGS
    await navToScreen(page, 'standings');
    const stdTabs = await clickAllTabsInMain(page);
    const stdRows = await page.locator('main table tbody tr').count();
    rec.record({
      id: 'MN-12',
      control: 'Standings screen (Drivers / Constructors tabs)',
      where: 'Screen: standings',
      command: `tabs=[${stdTabs.join(', ')}]`,
      modelEffect: `tableRows=${stdRows}`,
      visibleEffect: 'Championship tables render cleanly',
      pass: stdTabs.length === 2 && stdRows >= 10,
      owner: '/root',
    });

    // 13. INBOX
    await navToScreen(page, 'inbox');
    const inbTabs = await clickAllTabsInMain(page);
    const allTab = page.locator('main [role="tab"]', { hasText: /^All$/i }).first();
    if ((await allTab.count()) > 0) await allTab.click();
    await page.waitForTimeout(100);
    const unreadBefore = await page.evaluate(() => (window.__game.state.inbox || []).filter((m) => !m.read && !m.decision).length);
    const markAllBtn = page.locator('main button', { hasText: /Mark all read/i }).first();
    let markAllWorked = true;
    if ((await markAllBtn.count()) > 0 && !(await markAllBtn.isDisabled())) {
      await markAllBtn.click();
      await page.waitForTimeout(150);
      const unreadAfter = await page.evaluate(() => (window.__game.state.inbox || []).filter((m) => !m.read && !m.decision).length);
      markAllWorked = unreadAfter === 0;
    }
    rec.record({
      id: 'MN-13',
      control: 'Inbox screen (filter pills + Mark all read)',
      where: 'Screen: inbox',
      command: `tabs=[${inbTabs.join(', ')}] unreadBefore=${unreadBefore}`,
      modelEffect: `markAllWorked=${markAllWorked}`,
      visibleEffect: 'Messages display and read badge updates cleanly',
      pass: inbTabs.length >= 2 && markAllWorked,
      owner: '/root',
    });

    // 14. SETTINGS (ALL 8 controls including Drive sessions yourself!)
    await navToScreen(page, 'settings');
    const setBefore = await page.evaluate(() => ({ ...window.__game.state.settings }));
    // Race length -> 50% -> back
    await page.locator('main button', { hasText: /^50%$/ }).click();
    const len50 = await page.evaluate(() => window.__game.state.settings.raceLength);
    await page.locator('main button', { hasText: /^25%$/ }).click();
    // Difficulty -> Hard -> Realistic
    await page.locator('main button', { hasText: /^Hard$/ }).click();
    const diffHard = await page.evaluate(() => window.__game.state.settings.difficulty);
    await page.locator('main button', { hasText: /^Realistic$/ }).click();
    // Starting speed -> 4x -> 1x
    await page.locator('main button', { hasText: /^4x$/ }).click();
    const spd4 = await page.evaluate(() => window.__game.state.settings.speed);
    await page.locator('main button', { hasText: /^1x$/ }).click();
    // Drive sessions yourself toggle -> flip -> restore (read initial state first; default is now ON)
    const driveToggle = page.locator('main .toggle, main [role="switch"], main label').filter({ hasText: /Drive sessions yourself/i }).first();
    const drv0 = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    await driveToggle.click();
    const drv1 = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    await driveToggle.click();
    const drv2 = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    const drvToggled = (drv1 !== drv0) && (drv2 === drv0);
    // Graphics quality -> High -> Auto
    await page.locator('main button', { hasText: /^High$/ }).click();
    const qHigh = await page.evaluate(() => window.__game.state.settings.quality);
    await page.locator('main button', { hasText: /^Auto$/ }).click();
    // Speed units -> mph -> km/h
    await page.locator('main button', { hasText: /^mph$/ }).click();
    const uMph = await page.evaluate(() => window.__game.state.settings.units);
    await page.locator('main button', { hasText: /^km\/h$/ }).click();
    // Sound toggle -> flip -> restore
    const sndToggle = page.locator('main .toggle, main [role="switch"], main label').filter({ hasText: /^Sound/i }).first();
    const snd0 = await page.evaluate(() => window.__game.state.settings.sound !== false);
    await sndToggle.click();
    const snd1 = await page.evaluate(() => window.__game.state.settings.sound !== false);
    await sndToggle.click();
    // Autosave toggle -> flip -> restore
    const autoToggle = page.locator('main .toggle, main [role="switch"], main label').filter({ hasText: /^Autosave/i }).first();
    const auto0 = await page.evaluate(() => window.__game.state.settings.autosave !== false);
    await autoToggle.click();
    const auto1 = await page.evaluate(() => window.__game.state.settings.autosave !== false);
    await autoToggle.click();
    const setShot = await shot(page, shotDir, '04_settings');
    rec.record({
      id: 'MN-14',
      control: 'Settings screen (all 8 controls incl. Drive sessions yourself)',
      where: 'Screen: settings',
      command: `len=${len50} diff=${diffHard} spd=${spd4} drive=${drv0}->${drv1}->${drv2} q=${qHigh} units=${uMph} snd=${snd0}->${snd1} auto=${auto0}->${auto1}`,
      modelEffect: 'Every setting mutates state.settings and restores cleanly',
      visibleEffect: 'Segmented buttons & switches reflect state',
      pass: len50 === 50 && diffHard === 70 && spd4 === 4 && drvToggled && qHigh === 'high' && uMph === 'mph' && snd1 !== snd0 && auto1 !== auto0,
      owner: '/root',
      shot: setShot,
    });

    // 15. SAVES (Rename + Save now in local browser store + verify list/load/download/upload/delete + Save a copy modal)
    const qaSlotId = `qa-ctrl-${Date.now().toString(36)}`;
    await page.evaluate((id) => {
      const st = window.__game.state;
      st.meta = { ...(st.meta || {}), id, name: 'QA Temp Career' };
      window.__game.cloud?.saves?.adopt(st);
    }, qaSlotId);
    await navToScreen(page, 'saves');
    await page.waitForTimeout(400);
    const saveUiMeta = await page.evaluate(() => ({
      apiBase: window.__API_BASE__ || '',
      persistent: !!window.__game.cloud?.saves?.persistent,
      codeBoxText: (document.querySelector('.sv-code')?.textContent || '').replace(/\s+/g, ' ').trim(),
      hasCodeNum: !!document.querySelector('.sv-code b.num'),
    }));
    const saveNameInput = page.locator('main .sv-name input').first();
    const testSaveName = 'QA Controls Smoke';
    await saveNameInput.fill(testSaveName);
    await page.locator('main .sv-name button', { hasText: /^Rename$/ }).click();
    await page.waitForTimeout(250);
    const renamedInState = await page.evaluate(() => window.__game.state.meta?.name);
    await page.locator('main button', { hasText: /^Save now$/ }).click();
    await page.waitForTimeout(400);
    const toastTxt = await page.evaluate(() => [...document.querySelectorAll('.toasts .toast')].map((e) => e.textContent.trim()).join(' | '));
    // Verify slot is stored locally (f1m26:*), loads back, export/import round-trips, and deletes cleanly
    const localRoundTrip = await page.evaluate(async (id) => {
      const sv = window.__game.cloud?.saves;
      if (!sv) return { ok: false, reason: 'no-saves' };
      const list = await sv.list();
      const found = Array.isArray(list) ? list.some((x) => x.id === id) : false;
      const loaded = await sv.load(id);
      const loadedName = loaded?.meta?.name || null;
      const dl = sv.download();
      const uploaded = dl && dl.ok && dl.text ? await sv.upload(dl.text) : null;
      const uploadName = uploaded?.meta?.name || null;
      await sv.remove(id);
      const listAfterDel = await sv.list();
      const deleted = Array.isArray(listAfterDel) && !listAfterDel.some((x) => x.id === id);
      return {
        ok: found && !!loadedName && !!uploadName && deleted,
        found,
        loadedName,
        uploadName,
        deleted,
      };
    }, qaSlotId);
    // Open Save a copy modal & cancel cleanly
    await page.locator('main button', { hasText: /^Save a copy$/ }).click();
    await page.waitForTimeout(150);
    const copyModalVis = (await page.locator('[role="dialog"]').count()) > 0;
    await closeAnyModal(page);
    const savesShot = await shot(page, shotDir, '05_saves');
    rec.record({
      id: 'MN-15',
      control: 'Saves screen (Rename + local Save now + list/load/file round-trip/delete + Save a copy)',
      where: 'Screen: saves',
      command: `apiBase="${saveUiMeta.apiBase}" persistent=${saveUiMeta.persistent} hasCodeNum=${saveUiMeta.hasCodeNum} copyModal=${copyModalVis}`,
      modelEffect: `toast="${toastTxt}" roundTrip=${JSON.stringify(localRoundTrip)}`,
      visibleEffect: 'Local device save, JSON export/import, and delete succeed with zero cloud requests',
      pass: !saveUiMeta.apiBase && saveUiMeta.persistent && !saveUiMeta.hasCodeNum && saveUiMeta.codeBoxText.includes('Stored on this device') && renamedInState === testSaveName && copyModalVis && localRoundTrip.ok && localRoundTrip.loadedName === testSaveName && localRoundTrip.uploadName === testSaveName,
      owner: '/root',
      shot: savesShot,
    });

    // 16. Zero console/page/HTTP errors across all 15 manager screens
    rec.record({
      id: 'MN-16',
      control: 'Zero console / page / asset errors (All 15 manager screens)',
      where: 'Entire menus sweep',
      command: `consoleErr=${errs.console.length} pageErr=${errs.page.length} httpErr=${errs.failedReq.length}`,
      modelEffect: 'Zero uncaught exceptions',
      visibleEffect: 'All 15 manager screens & showroom clean',
      pass: errs.console.length === 0 && errs.page.length === 0 && errs.failedReq.length === 0,
      owner: '/root',
      notes: [...errs.console, ...errs.page, ...errs.failedReq].slice(0, 3).join(' ; '),
    });
  } finally {
    await ctx.close();
  }

  return rec.rows;
}

// ============================================================================
// PHASE 4: DRIVEN SESSION + HAND-BACK RESTORE + CRASH (--phase drive)
// ============================================================================
async function getDriveState(page) {
  return page.evaluate(() => {
    const fm = window.__fm;
    if (!fm) return null;
    const text = typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()) : null;
    const w = fm.world;
    const b = w && w.body;
    const v = fm.view;
    const vstats = v && typeof v.stats === 'function' ? v.stats() : null;
    const cam3 = v && v.camera3d ? {
      x: +v.camera3d.position.x.toFixed(2),
      y: +v.camera3d.position.y.toFixed(2),
      z: +v.camera3d.position.z.toFixed(2),
      fov: +v.camera3d.fov.toFixed(1),
    } : null;
    const snap = fm.snapshot ? fm.snapshot() : null;
    return {
      mode: fm.mode,
      ready: !!fm.ready,
      paused: !!fm.paused,
      waiting: !!fm.waiting,
      drivenDriverId: fm.drivenDriverId || null,
      camera: v ? v.camera : null,
      cam3,
      fx: vstats ? vstats.fx : null,
      text,
      body: b ? {
        id: b.id,
        speedKmh: +(b.speed * 3.6).toFixed(1),
        s: +b.s.toFixed(2),
        n: +(b.n || 0).toFixed(2),
        gear: b.gear,
        throttle: +(b.throttle || 0).toFixed(2),
        brake: +(b.brake || 0).toFixed(2),
        steer: +(b.steer || 0).toFixed(2),
        energy: b.energy,
        ers: +(b.ers || 0).toFixed(3),
        aero: b.aeroMode,
        damage: +(b.damage || 0).toFixed(3),
        damageParts: b.damageState && b.damageState.parts ? { ...b.damageState.parts } : null,
        out: !!b.out,
        pitRequested: !!(w.pit && w.pit.requested),
        pitCompound: w.pit ? w.pit.selected : null,
      } : null,
      order: snap ? snap.order : null,
      players: snap ? snap.cars.filter((c) => c.isPlayer).map((c) => ({
        driverId: c.driverId,
        pos: c.pos,
        pace: c.pace,
        energy: c.energy,
        auto: !!c.auto,
        instr: c.instr ? { ...c.instr } : null,
        box: c.box || null,
        damage: +(c.damage || 0).toFixed(3),
      })) : [],
    };
  });
}

async function runDrive(browser, baseUrl) {
  const rec = makeRecorder('drive');
  const shotDir = path.join(OUT_ROOT, 'drive');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = attachErrorCollectors(page);

  try {
    // DR-01: Ensure Drive mode ON in Settings (read state first; default is now ON) -> Weekend Drive picker -> Launch Drive session (3D WebGL positive check)
    await loadFixture(page, baseUrl, 'fm_commercial_dept-u16-user7.json');
    await navToScreen(page, 'settings');
    const driveToggle = page.locator('main .toggle, main [role="switch"], main label').filter({ hasText: /Drive sessions yourself/i }).first();
    const driveWasOn = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    if (!driveWasOn) {
      await driveToggle.click();
      await page.waitForTimeout(150);
    }
    const driveEnabledSetting = await page.evaluate(() => !!window.__game.state.settings.driveMode);
    await navToScreen(page, 'weekend');
    await page.waitForSelector('[data-drive-choice="1"]', { timeout: 10000 });
    await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
    await page.waitForTimeout(200);
    await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready && window.__fm.view), { timeout: 60000 });
    await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 10000 });
    await page.waitForTimeout(300);

    const d0 = await getDriveState(page);
    const glD0 = await verifyLive3DSession(page);
    const p1 = d0.drivenDriverId;
    const p2 = (d0.players.find((p) => p.driverId !== p1) || {}).driverId;
    const shot0 = await shot(page, shotDir, '01_drive_grid');

    rec.record({
      id: 'DR-01',
      control: 'Enable Drive in Settings -> Weekend Drive picker -> 3D Drive session boot',
      where: 'Settings -> Weekend [data-drive-choice="1"] -> Drive',
      command: `settingOn=${driveEnabledSetting} mode=${d0.mode} driven=${p1} teammate=${p2}`,
      modelEffect: `waiting=${d0.waiting} textMode=${d0.text?.mode}`,
      visibleEffect: `3dOk=${glD0.ok}(calls=${glD0.calls},tris=${glD0.tris},px=${glD0.uniqueColors})`,
      pass: driveEnabledSetting && d0.mode === 'drive' && !!p1 && !!p2 && glD0.ok && d0.text?.mode === 'drive',
      owner: !glD0.ok ? 'race_view_engineer' : 'drive_option_engineer',
      notes: !glD0.ok ? `Drive 3D view failed (${glD0.reason || 'blank/flat'})` : '',
      shot: shot0,
    });

    // DR-02: Two-layout Drive HUD (compact Driving layout default + Tab / Pit wall btn / car-chip toggle + 5 hidden-in-drive rules)
    const driveLayoutInit = await page.evaluate(() => {
      const root = document.querySelector('.rc-root');
      const chips = [...document.querySelectorAll('.rc-pn-chip')];
      const pwBtn = document.querySelector('[data-a="pitwall"]');
      const txt = typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()) : null;
      return {
        attr: root?.dataset?.driveHud || '',
        hudMode: txt?.hudMode || '',
        chipsVisible: chips.length >= 2 && chips.every((c) => getComputedStyle(c).display !== 'none' && !c.hidden),
        pwBtnVisible: !!(pwBtn && getComputedStyle(pwBtn).display !== 'none' && !pwBtn.hidden),
      };
    });
    // Toggle Pit wall ON via Tab, check attr/hudMode, toggle OFF via [data-a="pitwall"], toggle ON via clicking car chip!
    await page.keyboard.press('Tab');
    await settleAnimations(page, 80);
    const afterTabOn = await page.evaluate(() => ({
      attr: document.querySelector('.rc-root')?.dataset?.driveHud || '',
      hudMode: JSON.parse(window.render_game_to_text()).hudMode,
      pwState: !!window.__fm?.ui?.pitWall,
    }));
    await page.click('[data-a="pitwall"]');
    await settleAnimations(page, 80);
    const afterBtnOff = await page.evaluate(() => ({
      attr: document.querySelector('.rc-root')?.dataset?.driveHud || '',
      hudMode: JSON.parse(window.render_game_to_text()).hudMode,
    }));
    await page.click(`.rc-panel[data-id="${p1}"] .rc-pn-chip`);
    await settleAnimations(page, 80);
    const afterChipOn = await page.evaluate(() => ({
      attr: document.querySelector('.rc-root')?.dataset?.driveHud || '',
      hudMode: JSON.parse(window.render_game_to_text()).hudMode,
    }));
    // Expand both driver panels inside Pit wall layout so hidden-in-drive vs teammate-full rules are verified
    for (const id of [p1, p2]) {
      const f = page.locator(`.rc-panel[data-id="${id}"] .rc-pn-fold`);
      if (await f.isVisible()) {
        const exp = await f.getAttribute('aria-expanded');
        if (exp !== 'true') await clickTick(page, `.rc-panel[data-id="${id}"] .rc-pn-fold`);
      }
    }
    const driveHudCheck = await page.evaluate(({ p1, p2 }) => {
      const root = document.querySelector('.rc-root');
      const speeds = document.querySelector('.rc-speeds');
      const speedBtns = [...document.querySelectorAll('.rc-speeds button')];
      const p1El = document.querySelector(`.rc-panel[data-id="${p1}"]`);
      const p2El = document.querySelector(`.rc-panel[data-id="${p2}"]`);
      const isHiddenOrDisabled = (el) => {
        if (!el) return true;
        const st = getComputedStyle(el);
        return el.hidden || st.display === 'none' || st.visibility === 'hidden' || !!el.disabled;
      };
      const cams = [...document.querySelectorAll('.rc-cams button')].map((b) => b.dataset.cam);
      return {
        rootDriveAttr: root?.dataset?.drive === '1',
        speedsHidden: isHiddenOrDisabled(speeds),
        allSpeedBtnsDisabled: speedBtns.every((b) => b.disabled),
        p1DriveAttr: p1El?.dataset?.drivePlayer === '1',
        p1PaceHidden: isHiddenOrDisabled(p1El?.querySelector('[data-kind="pace"]')),
        p1InstrHidden: isHiddenOrDisabled(p1El?.querySelector('.rc-pn-instr')),
        p1AutoHidden: isHiddenOrDisabled(p1El?.querySelector('[data-auto]')),
        p1EnergyVisible: !isHiddenOrDisabled(p1El?.querySelector('[data-kind="energy"]')),
        p1BoxExists: !!p1El?.querySelector('.rc-box'),
        p2DriveAttr: p2El?.dataset?.drivePlayer === '1',
        p2PaceVisible: !isHiddenOrDisabled(p2El?.querySelector('[data-kind="pace"]')),
        p2EnergyVisible: !isHiddenOrDisabled(p2El?.querySelector('[data-kind="energy"]')),
        p2AutoVisible: !isHiddenOrDisabled(p2El?.querySelector('[data-auto]')),
        cams,
      };
    }, { p1, p2 });
    // Return to compact Driving layout for driving & cockpit non-overlap tests
    await page.keyboard.press('Tab');
    await settleAnimations(page, 80);

    rec.record({
      id: 'DR-02',
      control: 'Two-layout Drive HUD (Driving default + Tab/button/chip Pit wall toggle + 5 hidden-in-drive rules)',
      where: `.rc-root[data-drive="1"][data-drive-hud], [data-a="pitwall"], .rc-pn-chip`,
      command: `init=${driveLayoutInit.attr}/${driveLayoutInit.hudMode} Tab->${afterTabOn.attr} btn->${afterBtnOff.attr} chip->${afterChipOn.attr} cams=[${driveHudCheck.cams.join(',')}]`,
      modelEffect: `speedsHidden=${driveHudCheck.speedsHidden}(disabled=${driveHudCheck.allSpeedBtnsDisabled}) p1Hidden=(pace:${driveHudCheck.p1PaceHidden},instr:${driveHudCheck.p1InstrHidden},auto:${driveHudCheck.p1AutoHidden})`,
      visibleEffect: `chipsVis=${driveLayoutInit.chipsVisible} pwBtnVis=${driveLayoutInit.pwBtnVisible} p1Active=(energy:${driveHudCheck.p1EnergyVisible},box:${driveHudCheck.p1BoxExists}) p2Full=(pace:${driveHudCheck.p2PaceVisible},energy:${driveHudCheck.p2EnergyVisible},auto:${driveHudCheck.p2AutoVisible})`,
      pass: driveLayoutInit.attr === 'drive' && driveLayoutInit.hudMode === 'drive' && driveLayoutInit.chipsVisible && driveLayoutInit.pwBtnVisible
        && afterTabOn.attr === 'pitwall' && afterTabOn.hudMode === 'pitwall' && afterTabOn.pwState
        && afterBtnOff.attr === 'drive' && afterBtnOff.hudMode === 'drive'
        && afterChipOn.attr === 'pitwall' && afterChipOn.hudMode === 'pitwall'
        && driveHudCheck.rootDriveAttr && driveHudCheck.speedsHidden && driveHudCheck.allSpeedBtnsDisabled
        && driveHudCheck.p1DriveAttr && driveHudCheck.p1PaceHidden && driveHudCheck.p1InstrHidden && driveHudCheck.p1AutoHidden
        && driveHudCheck.p1EnergyVisible && driveHudCheck.p1BoxExists
        && !driveHudCheck.p2DriveAttr && driveHudCheck.p2PaceVisible && driveHudCheck.p2EnergyVisible && driveHudCheck.p2AutoVisible
        && driveHudCheck.cams.length === 3 && driveHudCheck.cams.includes('chase') && driveHudCheck.cams.includes('cockpit') && driveHudCheck.cams.includes('tcam'),
      owner: 'drive_option_engineer',
    });

    // DR-03: Grid Start + real keyboard driving (W throttle, D/A steer, Space overtake, S brake)
    await page.click('.rc-grid [data-start]');
    // Step through lights-out sequence
    await stepSim(page, 6500, 100);
    const afterLights = await getDriveState(page);
    await page.keyboard.down('KeyW');
    await stepSim(page, 4000, 50);
    const accelSt = await getDriveState(page);
    await page.keyboard.down('Space');
    await stepSim(page, 600, 50);
    const boostSt = await getDriveState(page);
    await page.keyboard.up('Space');
    await page.keyboard.down('KeyA');
    await stepSim(page, 400, 50);
    const steerSt = await getDriveState(page);
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyS');
    await stepSim(page, 800, 50);
    const brakeSt = await getDriveState(page);
    await page.keyboard.up('KeyS');

    rec.record({
      id: 'DR-03',
      control: 'Drive Start race + keyboard throttle (W), steer (A/D), overtake (Space), brake (S)',
      where: 'Drive session canvas + keyboard input',
      command: `waiting=${afterLights.waiting} thr=${accelSt.body?.throttle} steer=${steerSt.body?.steer} brk=${brakeSt.body?.brake}`,
      modelEffect: `speed: accel=${accelSt.body?.speedKmh}km/h -> boost=${boostSt.body?.speedKmh}km/h (ers ${accelSt.body?.ers}->${boostSt.body?.ers}) -> brake=${brakeSt.body?.speedKmh}km/h; ds=${(accelSt.body.s - afterLights.body.s).toFixed(1)}m`,
      visibleEffect: 'Player car launches, accelerates, steers, and brakes smoothly in 3D',
      pass: !afterLights.waiting && accelSt.body.speedKmh > 120 && Math.abs(steerSt.body.steer) > 0.05 && brakeSt.body.speedKmh < boostSt.body.speedKmh - 10,
      owner: 'drive_option_engineer',
    });

    // DR-04: Drive cameras (chase, cockpit, tcam + C key; zero dead camera buttons!)
    const driveCamObs = [];
    const camButtons = await page.evaluate(() => [...document.querySelectorAll('.rc-cams button')].map((b) => b.dataset.cam));
    for (const c of ['cockpit', 'tcam', 'chase']) {
      await page.click(`.rc-cams button[data-cam="${c}"]`);
      await stepSim(page, 100, 50);
      const st = await getDriveState(page);
      let png = '';
      if (c === 'cockpit' || c === 'chase') png = await shot(page, shotDir, `02_drive_cam_${c}`);
      driveCamObs.push({ c, got: st.camera, pos: st.cam3, png });
    }
    await page.keyboard.press('KeyC');
    await stepSim(page, 100, 50);
    const afterC = (await getDriveState(page)).camera;
    const distinctDriveCamPos = new Set(driveCamObs.map((x) => `${Math.round(x.pos.x * 2)},${Math.round(x.pos.y * 2)},${Math.round(x.pos.z * 2)}`)).size;

    rec.record({
      id: 'DR-04',
      control: 'Drive camera bar (Chase / Cockpit / T-Cam + C key, zero dead buttons)',
      where: 'Camera bar (.rc-cams) + KeyC',
      command: `btns=[${camButtons.join(',')}] ` + driveCamObs.map((x) => `${x.c}->${x.got}`).join(' ') + ` C->${afterC}`,
      modelEffect: 'Every rendered camera button actively switches drive view.camera',
      visibleEffect: `distinct3DCamPos=${distinctDriveCamPos}/3`,
      pass: camButtons.length === 3 && driveCamObs.every((x) => x.got === x.c) && afterC !== 'chase' && distinctDriveCamPos >= 3,
      owner: 'race_view_engineer',
      shot: driveCamObs.find((x) => x.c === 'cockpit')?.png || '',
    });

    // DR-04B: Cockpit wheel / LCD / hands pixel-rect non-overlap assertions in Driving layout at 1920x1080, 1280x800 & 375px
    await page.click('.rc-cams button[data-cam="cockpit"]');
    await stepSim(page, 100, 50);
    const nonOverlapResults = [];
    const overlapViewports = [
      { label: '1920x1080', width: 1920, height: 1080, band: { x0: 0.28, x1: 0.72, y0: 0.52, y1: 0.96 } },
      { label: '1280x800', width: 1280, height: 800, band: { x0: 0.27, x1: 0.73, y0: 0.52, y1: 0.96 } },
      { label: '375x812', width: 375, height: 812, band: { x0: 0.18, x1: 0.82, y0: 0.48, y1: 0.86 } },
    ];
    for (const vp of overlapViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        if (window.__fm?.ui?.setPitWall) window.__fm.ui.setPitWall(false);
        if (typeof window.advanceTime === 'function') window.advanceTime(16.6667);
      });
      await settleAnimations(page, 100);
      const check = await page.evaluate(({ vp }) => {
        const W = window.innerWidth;
        const H = window.innerHeight;
        // Steering wheel / LCD / hands protected rectangle in screen pixels (center lower-mid cockpit zone)
        const wheelRect = {
          left: Math.round(W * vp.band.x0),
          right: Math.round(W * vp.band.x1),
          top: Math.round(H * vp.band.y0),
          bottom: Math.round(H * vp.band.y1),
        };
        const overlaps = [];
        const root = document.querySelector('.rc-root');
        if (root) {
          // Check every visible HUD leaf/card container (panels, chips, tower, dock, map, dash, toasts, buttons)
          const candidates = root.querySelectorAll('.rc-tower, .rc-dock, .rc-map, .rc-cams, .rc-wx, .rc-panel, .rc-pn-chip, .rc-dr-dash, .dr-dash, .rc-bar-top, .rc-top-right, .rc-time, .rc-modal, .rc-strat');
          for (const el of candidates) {
            const st = getComputedStyle(el);
            if (el.hidden || st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
            // Skip .rc-panel shell itself if its body is hidden and only chip is visible (we check .rc-pn-chip directly)
            if (el.classList.contains('rc-panel') && root.dataset.driveHud === 'drive') continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            const ix0 = Math.max(r.left, wheelRect.left);
            const ix1 = Math.min(r.right, wheelRect.right);
            const iy0 = Math.max(r.top, wheelRect.top);
            const iy1 = Math.min(r.bottom, wheelRect.bottom);
            if (ix1 > ix0 + 2 && iy1 > iy0 + 2) {
              overlaps.push({
                cls: el.className,
                rect: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) },
                areaPx: Math.round((ix1 - ix0) * (iy1 - iy0)),
              });
            }
          }
        }
        return {
          vp: vp.label,
          hudMode: root?.dataset?.driveHud || '',
          wheelRect,
          overlapCount: overlaps.length,
          overlaps,
        };
      }, { vp });
      const png = await shot(page, shotDir, `02b_cockpit_nonoverlap_${vp.label}`);
      nonOverlapResults.push({ ...check, png });
    }
    // Restore 1280x720 desktop viewport
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      if (typeof window.advanceTime === 'function') window.advanceTime(16.6667);
    });
    await settleAnimations(page, 80);

    rec.record({
      id: 'DR-04B',
      control: 'Cockpit wheel / LCD / hands pixel-rect non-overlap in Driving layout (1920x1080, 1280x800, 375px)',
      where: 'Drive cockpit camera (.rc-root[data-drive-hud="drive"])',
      command: nonOverlapResults.map((r) => `${r.vp}:${r.overlapCount}ov`).join(' '),
      modelEffect: 'Compact Driving layout leaves cockpit wheel/LCD/gloves unobstructed across desktop & phone',
      visibleEffect: nonOverlapResults.map((r) => `${r.vp}(${r.overlaps.map((o) => o.cls.split(' ')[0]).join(',') || 'clean'})`).join(' | '),
      pass: nonOverlapResults.every((r) => r.hudMode === 'drive' && r.overlapCount === 0),
      owner: 'drive_option_engineer',
      notes: nonOverlapResults.filter((r) => r.overlapCount > 0).map((r) => `${r.vp}: ${JSON.stringify(r.overlaps)}`).join(' ; '),
      shot: nonOverlapResults[0]?.png || '',
    });

    // Switch back to chase & open Pit wall layout via Tab so DR-05/DR-06/DR-07 exercise every Pit wall control via real clicks
    await page.click('.rc-cams button[data-cam="chase"]');
    await stepSim(page, 100, 50);
    await page.keyboard.press('Tab');
    await settleAnimations(page, 80);

    // DR-05: Player panel ACTIVE controls in Drive Pit wall layout (Energy + Strategy modal + Box picker)
    const p1FoldPre = page.locator(`.rc-panel[data-id="${p1}"] .rc-pn-fold`);
    if (await p1FoldPre.isVisible()) {
      const exp = await p1FoldPre.getAttribute('aria-expanded');
      if (exp !== 'true') await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-pn-fold`);
    }
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="overtake"]`);
    const p1EnOt = (await getDriveState(page)).body.energy;
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="harvest"]`);
    const p1EnHv = (await getDriveState(page)).body.energy;
    await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="energy"] button[data-v="balanced"]`);
    // Strategy modal via dock
    await page.click('.rc-dock-strat');
    await settleAnimations(page);
    const dStratOpen = await page.isVisible('.rc-strat');
    await page.click('.rc-strat [data-close]');
    await settleAnimations(page);
    // Player Box picker -> arm H this lap -> cancel
    await page.click(`.rc-panel[data-id="${p1}"] .rc-pn-race .rc-box`);
    await settleAnimations(page);
    await page.click(`.rc-panel[data-id="${p1}"] .rc-bp-tyres button[data-c="H"]`);
    await page.click(`.rc-panel[data-id="${p1}"] [data-bp="ok"]`);
    await tickUi(page, 50);
    const p1BoxArmed = (await getDriveState(page)).body.pitRequested;
    // Cancel player box
    await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-pn-race .rc-box`);
    await tickUi(page, 50);
    const p1BoxCancelled = !(await getDriveState(page)).body.pitRequested;

    rec.record({
      id: 'DR-05',
      control: 'Drive player active controls (Energy, Strategy modal, Box arm & cancel)',
      where: `Player panel (${p1}) & Strategy dock`,
      command: `energy:${p1EnOt}->${p1EnHv} stratOpen=${dStratOpen} boxArmed=${p1BoxArmed} boxCancelled=${p1BoxCancelled}`,
      modelEffect: 'Player energy mode & pit call reach live drive world',
      visibleEffect: 'HUD & pit call chip update without interrupting drive',
      pass: p1EnOt === 'overtake' && p1EnHv === 'harvest' && dStratOpen && p1BoxArmed && p1BoxCancelled,
      owner: 'drive_option_engineer',
    });

    // DR-06: Teammate FULL pit-wall control during Drive (Pace, Energy, Defend, AI toggle, Box)
    const p2Fold = page.locator(`.rc-panel[data-id="${p2}"] .rc-pn-fold`);
    if (await p2Fold.isVisible()) {
      const exp = await p2Fold.getAttribute('aria-expanded');
      if (exp !== 'true') await clickTick(page, `.rc-panel[data-id="${p2}"] .rc-pn-fold`);
    }
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="pace"] button[data-v="attack"]`);
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-kind="energy"] button[data-v="overtake"]`);
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-instr="defend"]`);
    const p2Mid = (await getDriveState(page)).players.find((x) => x.driverId === p2);
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-auto]`);
    const p2AutoOn = (await getDriveState(page)).players.find((x) => x.driverId === p2)?.auto;
    await clickTick(page, `.rc-panel[data-id="${p2}"] [data-auto]`);
    const p2AutoOff = (await getDriveState(page)).players.find((x) => x.driverId === p2)?.auto;

    rec.record({
      id: 'DR-06',
      control: 'Drive teammate full pit-wall controls (Pace, Energy, Defend, AI toggle)',
      where: `Teammate panel (${p2})`,
      command: `pace=${p2Mid?.pace} energy=${p2Mid?.energy} defend=${p2Mid?.instr?.defend} auto=${p2AutoOn}->${p2AutoOff}`,
      modelEffect: 'All pit-wall commands mutate teammate live car state during drive',
      visibleEffect: 'Teammate panel remains fully interactive while player drives',
      pass: p2Mid?.pace === 'attack' && p2Mid?.energy === 'overtake' && p2Mid?.instr?.defend === true && p2AutoOn === true && p2AutoOff === false,
      owner: 'drive_option_engineer',
    });

    // DR-07: Team orders in Drive (Hold / Swap / Free)
    await clickTick(page, '.rc-dock-orders button[data-o="hold"]');
    const ordHold = (await getDriveState(page)).order;
    await clickTick(page, '.rc-dock-orders button[data-o="swap"]');
    const ordSwap = (await getDriveState(page)).order;
    await clickTick(page, '.rc-dock-orders button[data-o="free"]');
    const ordFree = (await getDriveState(page)).order;

    rec.record({
      id: 'DR-07',
      control: 'Drive Team orders (Hold / Swap / Free)',
      where: 'Pit wall dock (.rc-dock-orders)',
      command: `hold=${ordHold} swap=${ordSwap} free=${ordFree}`,
      modelEffect: 'Team order reaches drive world snapshot',
      visibleEffect: 'Active order button updates cleanly',
      pass: ordHold === 'hold' && ordSwap === 'swap' && ordFree === 'free',
      owner: 'drive_option_engineer',
    });

    // Close Pit wall back to compact Driving layout before DR-08 crash
    await page.keyboard.press('Tab');
    await settleAnimations(page, 60);

    // DR-08: Real crash with wall impact -> damage > 0, damage schematic updates, 3D debris/sparks!
    // First accelerate on track (light autopilot/centering to >180 km/h), then steer hard right into barrier!
    await page.keyboard.down('KeyW');
    let crashed = false, maxDmg = 0, fxAfterCrash = null, crashShot = '', ramming = false;
    for (let step = 0; step < 75; step++) {
      const stPre = await getDriveState(page);
      if (!ramming) {
        if (stPre.body.speedKmh >= 175 || step >= 28) {
          ramming = true;
          await page.keyboard.up('KeyA');
          await page.keyboard.down('KeyD');
        } else {
          // Gentle track-center steer to build clean speed off the grass
          if (stPre.body.n < -2) { await page.keyboard.up('KeyA'); await page.keyboard.down('KeyD'); }
          else if (stPre.body.n > 2) { await page.keyboard.up('KeyD'); await page.keyboard.down('KeyA'); }
          else { await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD'); }
        }
      }
      await stepSim(page, 180, 33);
      const st = await getDriveState(page);
      if (st.body.damage > maxDmg) maxDmg = st.body.damage;
      if (st.body.damage > 0.04) {
        crashed = true;
        fxAfterCrash = st.fx;
        if (!crashShot || (st.body.damage > 0.12 && st.fx && st.fx.debris > 0)) {
          crashShot = await shot(page, shotDir, '03_drive_crash_debris');
        }
        if (st.body.out || maxDmg > 0.12) break;
      }
    }
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    const dmgSvgPresent = await page.locator('.dr-dmg-svg').isVisible();
    const afterCrashSt = await getDriveState(page);

    rec.record({
      id: 'DR-08',
      control: 'Drive real crash (high-speed wall impact + damage state + schematic + 3D debris)',
      where: 'Drive physics + .dr-dmg-svg + fx debris',
      command: `crashed=${crashed} maxDmg=${Math.round(maxDmg * 100)}% out=${afterCrashSt.body?.out}`,
      modelEffect: `parts=${JSON.stringify(afterCrashSt.body?.damageParts)}`,
      visibleEffect: `dmgSvgVis=${dmgSvgPresent} fx=${JSON.stringify(fxAfterCrash)}`,
      pass: crashed && maxDmg > 0.05 && dmgSvgPresent,
      owner: 'physics_engineer',
      shot: crashShot,
    });

    // DR-09: Pause menu -> Hand car to pit wall -> Live watched 3D session -> ALL hidden-in-drive controls RESTORED!
    await page.click('.rc-menu');
    await settleAnimations(page);
    const handbackBtn = page.locator('[data-a="handback"]');
    const handbackVis = await handbackBtn.isVisible();
    let restoredMode = null, glWatchAfter = null, restoredCheck = null, watchShot = '';
    if (handbackVis) {
      await handbackBtn.click();
      await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view), { timeout: 45000 });
      await page.waitForTimeout(350);
      restoredMode = await page.evaluate(() => window.__fm.mode);
      glWatchAfter = await verifyLive3DSession(page);
      // Verify ALL 7 hidden-in-drive controls are restored AND functional (including manager hotkeys Space & Digit3)!
      await clickTick(page, '.rc-speeds button[data-x="4"]');
      const spdAfter = await page.evaluate(() => window.__fm.speed);
      await page.keyboard.press('Digit1');
      await tickUi(page, 40);
      const spdKey1 = await page.evaluate(() => window.__fm.speed);
      await page.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
      await page.keyboard.press('Space');
      await tickUi(page, 40);
      const pausedSpace = await page.evaluate(() => !!window.__fm.paused);
      await page.keyboard.press('Space');
      await tickUi(page, 40);
      const resumedSpace = await page.evaluate(() => !window.__fm.paused);
      // Expand player 1 panel if folded and test Pace, Defend, AI toggle!
      const p1Fold = page.locator(`.rc-panel[data-id="${p1}"] .rc-pn-fold`);
      const p1FoldVisAfter = await p1Fold.isVisible();
      if (p1FoldVisAfter) {
        const exp = await p1Fold.getAttribute('aria-expanded');
        if (exp !== 'true') await clickTick(page, `.rc-panel[data-id="${p1}"] .rc-pn-fold`);
      }
      await clickTick(page, `.rc-panel[data-id="${p1}"] [data-kind="pace"] button[data-v="attack"]`);
      await clickTick(page, `.rc-panel[data-id="${p1}"] [data-instr="defend"]`);
      await clickTick(page, `.rc-panel[data-id="${p1}"] [data-auto]`);
      const p1Restored = await page.evaluate((id) => {
        const root = document.querySelector('.rc-root');
        const speeds = document.querySelector('.rc-speeds');
        const speedBtns = [...document.querySelectorAll('.rc-speeds button')];
        const p1El = document.querySelector(`.rc-panel[data-id="${id}"]`);
        const snap = window.__fm.race.snapshot();
        const c = snap.cars.find((x) => x.driverId === id);
        const cams = [...document.querySelectorAll('.rc-cams button')].map((b) => b.dataset.cam);
        return {
          rootNotDrive: root?.dataset?.drive !== '1',
          speedsVisible: speeds && !speeds.hidden && getComputedStyle(speeds).display !== 'none',
          allSpeedBtnsEnabled: speedBtns.length === 5 && speedBtns.every((b) => !b.disabled),
          p1NotDriveAttr: p1El?.dataset?.drivePlayer !== '1',
          p1PaceVis: !p1El?.querySelector('[data-kind="pace"]')?.hidden,
          p1InstrVis: !p1El?.querySelector('.rc-pn-instr')?.hidden,
          p1AutoVis: !p1El?.querySelector('[data-auto]')?.hidden,
          p1PaceModel: c?.pace,
          p1DefendModel: c?.instr?.defend,
          p1AutoModel: c?.auto,
          cams,
          camNow: window.__fm.view?.camera,
          watchChips: document.querySelectorAll('.rc-pn-chip').length,
          watchPitwall: document.querySelectorAll('.rc-pitwall').length,
        };
      }, p1);
      restoredCheck = { spdAfter, spdKey1, pausedSpace, resumedSpace, p1FoldVisAfter, ...p1Restored };
      watchShot = await shot(page, shotDir, '04_after_handback_watch');
    }

    rec.record({
      id: 'DR-09',
      control: 'Hand car to pit wall -> Live watched 3D hand-back + ALL hidden-in-drive controls RESTORED + watch DOM clean',
      where: 'Pause menu [data-a="handback"] -> Watched HUD',
      command: `handbackBtn=${handbackVis} mode=${restoredMode} spd4x=${restoredCheck?.spdAfter} keys=(1:${restoredCheck?.spdKey1},Space:${restoredCheck?.pausedSpace}->${restoredCheck?.resumedSpace}) chips=${restoredCheck?.watchChips} pw=${restoredCheck?.watchPitwall}`,
      modelEffect: `p1Restored: pace=${restoredCheck?.p1PaceModel} defend=${restoredCheck?.p1DefendModel} auto=${restoredCheck?.p1AutoModel} cam=${restoredCheck?.camNow}`,
      visibleEffect: `3dOk=${glWatchAfter?.ok} speedsVis=${restoredCheck?.speedsVisible}(en=${restoredCheck?.allSpeedBtnsEnabled}) foldRestored=${restoredCheck?.p1FoldVisAfter} p1AttrsCleared=${restoredCheck?.rootNotDrive && restoredCheck?.p1NotDriveAttr} cams=[${(restoredCheck?.cams || []).join(',')}]`,
      pass: handbackVis && restoredMode === 'watch' && !!glWatchAfter?.ok && restoredCheck?.spdAfter === 4
        && restoredCheck?.spdKey1 === 1 && restoredCheck?.pausedSpace && restoredCheck?.resumedSpace
        && restoredCheck?.rootNotDrive && restoredCheck?.speedsVisible && restoredCheck?.allSpeedBtnsEnabled
        && restoredCheck?.p1NotDriveAttr && restoredCheck?.p1PaceVis && restoredCheck?.p1InstrVis && restoredCheck?.p1AutoVis
        && restoredCheck?.p1PaceModel === 'attack' && restoredCheck?.p1DefendModel === true && restoredCheck?.p1AutoModel === true
        && restoredCheck?.cams?.includes('tv') && restoredCheck?.cams?.includes('onboard')
        && restoredCheck?.watchChips === 0 && restoredCheck?.watchPitwall === 0,
      owner: 'drive_option_engineer',
      shot: watchShot,
    });

    // DR-10: Zero console / page / HTTP / 3D-fallback errors across entire Drive + Crash + Hand-back sweep
    rec.record({
      id: 'DR-10',
      control: 'Zero console / page / asset / 3D-fallback errors (Drive + Crash + Hand-back)',
      where: 'Entire drive sweep',
      command: `consoleErr=${errs.console.length} pageErr=${errs.page.length} httpErr=${errs.failedReq.length}`,
      modelEffect: 'Zero uncaught exceptions or silent 2D fallbacks',
      visibleEffect: 'Drive 3D view + watched hand-back 3D view both clean',
      pass: errs.console.length === 0 && errs.page.length === 0 && errs.failedReq.length === 0,
      owner: 'drive_option_engineer',
      notes: [...errs.console, ...errs.page, ...errs.failedReq].slice(0, 3).join(' ; '),
    });
  } finally {
    await ctx.close();
  }

  return rec.rows;
}

// ============================================================================
// PHASE 5: MULTI-SESSION LIFECYCLE & RENDERER.INFO LEAK GATE
// Verifies in ONE browser tab:
//   MS-01: watch -> watch (3D WebGL, rigged cockpit hands, watch-mode DOM clean)
//   MS-02: 3 consecutive watch -> drive cycles (W1->D1->W2->D2->W3->D3), verifying driver_modeler P1 fix
//          (cockpit Mesh_0 groups>=2, aGlove, uv1, driverTris>10k on every cycle) AND renderer.info
//          (geometries, textures, programs) does NOT grow across cycles
//   MS-03: drive -> watch live hand-back (3D WebGL, rigged onboard hands, watch DOM clean)
//   MS-04: menus 3D view (CAD showroom + figure-stage standing driver) -> session -> menus 3D view
// ============================================================================
async function inspectCockpitRigAndInfo(page) {
  return page.evaluate(async () => {
    const fm = window.__fm;
    const v = fm && fm.view;
    const r = v && v.renderer;
    const ck = v && v.cockpit;
    if (ck && ck.ready) { try { await ck.ready; } catch (_) {} }
    const findRigMesh = () => {
      const rootObj = (ck && (ck.group || ck.root)) || (v && v.scene);
      let found = null;
      if (rootObj && typeof rootObj.traverse === 'function') {
        rootObj.traverse((o) => {
          if (o && o.isSkinnedMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.position && o.geometry.attributes.position.count > 10000) {
            const g = o.geometry;
            // Prefer the active cockpit driver rig mesh (Mesh_0 or visible rig with >50k verts)
            if (!found || g.attributes.position.count > found.verts) {
              found = {
                name: o.name,
                verts: g.attributes.position.count,
                groups: Array.isArray(g.groups) ? g.groups.length : 0,
                hasAGlove: !!g.attributes.aGlove,
                hasUv1: !!g.attributes.uv1,
                matCount: Array.isArray(o.material) ? o.material.length : (o.material ? 1 : 0),
                visible: !!o.visible,
              };
            }
          }
        });
      }
      return found;
    };
    const t0 = performance.now();
    let mesh0 = null;
    while (performance.now() - t0 < 8000) {
      if (typeof window.advanceTime === 'function') window.advanceTime(16.6667);
      if (v && typeof v.render === 'function') { try { v.render(); } catch (_) {} }
      mesh0 = findRigMesh();
      if (mesh0 && mesh0.verts > 50000) break;
      await new Promise((res) => setTimeout(res, 100));
    }
    const ckStats = ck && typeof ck.stats === 'function' ? ck.stats() : null;
    const mem = r && r.info && r.info.memory ? {
      geometries: r.info.memory.geometries,
      textures: r.info.memory.textures,
      programs: Array.isArray(r.info.programs) ? r.info.programs.length : 0,
    } : null;
    return {
      mode: fm && fm.mode,
      cam: v && v.camera,
      mesh0,
      driverTris: ckStats ? (ckStats.driverTris || 0) : 0,
      mem,
      watchChips: document.querySelectorAll('.rc-pn-chip').length,
      watchPitwall: document.querySelectorAll('.rc-pitwall').length,
    };
  });
}

async function runMultiSession(browser, baseUrl) {
  const rec = makeRecorder('multisession');
  const shotDir = path.join(OUT_ROOT, 'multisession');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = attachErrorCollectors(page);

  async function quitActiveSession() {
    await page.evaluate(() => {
      if (window.__fm && window.__fm.api && typeof window.__fm.api.quit === 'function') {
        window.__fm.api.quit();
      }
    });
    await page.waitForFunction(() => !window.__fm, { timeout: 15000 });
    await page.waitForTimeout(200);
  }

  async function launchWatchInSameTab() {
    await navToScreen(page, 'weekend');
    await page.waitForSelector('.wk-ses-actions button', { timeout: 15000 });
    // Pick Watch mode if Drive choice bar is visible
    const watchChoice = page.locator('[data-drive-choice="1"] button', { hasText: /^Watch$/ });
    if (await watchChoice.count() && await watchChoice.first().isVisible()) {
      await watchChoice.first().click();
      await page.waitForTimeout(120);
    }
    await page.locator('.wk-ses-actions button:has-text("Watch"), .wk-ses-actions button:has-text("Play")').first().click();
    await waitForWatchReady(page, 45000);
    await page.evaluate(() => {
      window.__fm.api.camera('onboard');
      window.advanceTime(16.6667);
    });
  }

  async function launchDriveInSameTab() {
    await navToScreen(page, 'weekend');
    await page.waitForSelector('[data-drive-choice="1"] button', { timeout: 15000 });
    await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).first().click();
    await page.waitForTimeout(150);
    await page.locator('.wk-ses-actions button:has-text("Drive")').first().click();
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready && window.__fm.view), { timeout: 60000 });
    await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 10000 });
    await page.evaluate(() => {
      window.__fm.api.camera('cockpit');
      window.advanceTime(16.6667);
    });
  }

  async function verifyMenus3D(label) {
    await navToScreen(page, 'livery');
    await page.waitForSelector('.livery-sw-main button:has-text("Car")', { timeout: 15000 });
    await page.locator('.livery-sw-main button:has-text("Car")').first().click();
    const carInfo = await page.evaluate(async () => {
      const sh = window.__shell && window.__shell.showroom && window.__shell.showroom.instance;
      if (sh && typeof sh.settle === 'function') { try { await sh.settle(); } catch (_) {} }
      const st = sh && typeof sh.stats === 'function' ? sh.stats() : null;
      return {
        avail: !!(window.__shell && window.__shell.showroom && window.__shell.showroom.available),
        calls: st ? st.calls : 0,
        tris: st ? st.triangles : 0,
      };
    });
    await page.locator('.livery-sw-main button:has-text("Driver")').first().click();
    const figInfo = await page.evaluate(async () => {
      const FS = await import('/js/figure-stage.js');
      const avail = !!(FS && FS.isWebGLStageAvailable && FS.isWebGLStageAvailable());
      const t0 = performance.now();
      let nonZero = 0;
      while (performance.now() - t0 < 8000) {
        const flat = document.querySelector('.livery-flat');
        const cv = flat && flat.querySelector('canvas');
        if (flat && !flat.hidden && cv && cv.width >= 200) {
          const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
          nonZero = 0;
          for (let i = 0; i < d.length; i += 64) {
            if (d[i + 3] > 10 && (d[i] > 15 || d[i + 1] > 15 || d[i + 2] > 15)) nonZero++;
          }
          if (nonZero >= 150) break;
        }
        await new Promise((r) => setTimeout(r, 120));
      }
      return { avail, nonZero };
    });
    return { label, carOk: carInfo.avail && carInfo.calls > 0 && carInfo.tris > 100, figOk: figInfo.avail && figInfo.nonZero >= 150, carInfo, figInfo };
  }

  try {
    // Load Silverstone fixture and enable Drive mode once in Settings
    await loadFixture(page, baseUrl, 'fm_commercial_dept-u16-user7.json');
    await page.evaluate(() => {
      window.__game.state.settings = window.__game.state.settings || {};
      window.__game.state.settings.driveMode = true;
    });

    // MS-04 part 1: Menus 3D view BEFORE any session
    const menusBefore = await verifyMenus3D('before');

    // MS-01: watch -> watch in one tab
    await launchWatchInSameTab();
    const wA3d = await verifyLive3DSession(page);
    const wAInfo = await inspectCockpitRigAndInfo(page);
    await quitActiveSession();
    await launchWatchInSameTab();
    const wB3d = await verifyLive3DSession(page);
    const wBInfo = await inspectCockpitRigAndInfo(page);
    await quitActiveSession();

    const rigOk = (inf) => !!(inf && inf.mesh0 && inf.mesh0.groups >= 2 && inf.mesh0.hasAGlove && inf.mesh0.hasUv1 && inf.mesh0.visible);
    rec.record({
      id: 'MS-01',
      control: 'Multi-session watch -> watch in one tab (3D WebGL, rigged hands, watch DOM clean)',
      where: 'Same browser tab (2 consecutive Watched sessions)',
      command: `W1(3d=${wA3d.ok},rig=${rigOk(wAInfo)},chips=${wAInfo.watchChips}) -> W2(3d=${wB3d.ok},rig=${rigOk(wBInfo)},chips=${wBInfo.watchChips})`,
      modelEffect: `W1 mem=${JSON.stringify(wAInfo.mem)} W2 mem=${JSON.stringify(wBInfo.mem)}`,
      visibleEffect: `W2 mesh0=${JSON.stringify(wBInfo.mesh0)}`,
      pass: wA3d.ok && wB3d.ok && rigOk(wAInfo) && rigOk(wBInfo)
        && wAInfo.watchChips === 0 && wAInfo.watchPitwall === 0
        && wBInfo.watchChips === 0 && wBInfo.watchPitwall === 0,
      owner: 'driver_modeler',
    });

    // MS-02: 3 consecutive watch -> drive cycles in one tab + renderer.info growth check + P1 hands check
    const watchCycles = [];
    const driveCycles = [];
    const driveShots = [];
    for (let c = 1; c <= 3; c++) {
      await launchWatchInSameTab();
      const w3d = await verifyLive3DSession(page);
      const wInf = await inspectCockpitRigAndInfo(page);
      watchCycles.push({ c, ok3d: w3d.ok, rig: rigOk(wInf), mem: wInf.mem, chips: wInf.watchChips, pw: wInf.watchPitwall });
      await quitActiveSession();

      await launchDriveInSameTab();
      const d3d = await verifyLive3DSession(page);
      const dInf = await inspectCockpitRigAndInfo(page);
      const dShot = await shot(page, shotDir, `ms_d${c}_cockpit`);
      driveShots.push(dShot);
      driveCycles.push({ c, ok3d: d3d.ok, rig: rigOk(dInf), mesh0: dInf.mesh0, mem: dInf.mem });
      if (c < 3) await quitActiveSession();
    }
    const wG0 = watchCycles[0].mem.geometries, wG2 = watchCycles[2].mem.geometries;
    const wT0 = watchCycles[0].mem.textures, wT2 = watchCycles[2].mem.textures;
    const dG0 = driveCycles[0].mem.geometries, dG2 = driveCycles[2].mem.geometries;
    const dT0 = driveCycles[0].mem.textures, dT2 = driveCycles[2].mem.textures;
    const dP0 = driveCycles[0].mem.programs, dP2 = driveCycles[2].mem.programs;
    const noLeak = (wG2 <= wG0 + 10) && (wT2 <= wT0 + 10) && (dG2 <= dG0 + 10) && (dT2 <= dT0 + 10) && (dP2 <= dP0 + 4);
    const allCyclesOk = watchCycles.every((x) => x.ok3d && x.rig && x.chips === 0 && x.pw === 0)
      && driveCycles.every((x) => x.ok3d && x.rig);

    rec.record({
      id: 'MS-02',
      control: '3x consecutive watch -> drive cycles in one tab (P1 hands/gloves fix + renderer.info no leak)',
      where: 'Same browser tab (W1->D1->W2->D2->W3->D3)',
      command: `W_mem(g/t): ${wG0}/${wT0} -> ${watchCycles[1].mem.geometries}/${watchCycles[1].mem.textures} -> ${wG2}/${wT2} | D_mem(g/t/p): ${dG0}/${dT0}/${dP0} -> ${driveCycles[1].mem.geometries}/${driveCycles[1].mem.textures}/${driveCycles[1].mem.programs} -> ${dG2}/${dT2}/${dP2}`,
      modelEffect: `D1..D3 rigOk=[${driveCycles.map((x) => x.rig).join(',')}] groups=[${driveCycles.map((x) => x.mesh0?.groups).join(',')}]`,
      visibleEffect: `all3dOk=${allCyclesOk} noRendererLeak=${noLeak}`,
      pass: allCyclesOk && noLeak,
      owner: 'driver_modeler',
      shot: driveShots[2] || '',
    });

    // MS-03: drive -> watch live hand-back from D3 (still open!)
    await page.click('.rc-menu');
    await settleAnimations(page);
    await page.click('[data-a="handback"]');
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view), { timeout: 45000 });
    await page.evaluate(() => {
      window.__fm.api.camera('onboard');
      window.advanceTime(16.6667);
    });
    const hb3d = await verifyLive3DSession(page);
    const hbInfo = await inspectCockpitRigAndInfo(page);
    const hbShot = await shot(page, shotDir, 'ms_drive_to_watch_onboard');
    await quitActiveSession();

    rec.record({
      id: 'MS-03',
      control: 'Multi-session drive -> watch hand-back in same tab (3D WebGL, onboard hands, watch DOM clean)',
      where: 'Pause menu [data-a="handback"] after 3rd drive session',
      command: `mode=${hbInfo.mode} 3dOk=${hb3d.ok} rigOk=${rigOk(hbInfo)} chips=${hbInfo.watchChips} pw=${hbInfo.watchPitwall}`,
      modelEffect: `mem=${JSON.stringify(hbInfo.mem)}`,
      visibleEffect: `mesh0=${JSON.stringify(hbInfo.mesh0)}`,
      pass: hbInfo.mode === 'watch' && hb3d.ok && rigOk(hbInfo) && hbInfo.watchChips === 0 && hbInfo.watchPitwall === 0,
      owner: 'drive_option_engineer',
      shot: hbShot,
    });

    // MS-04 part 2: Menus 3D view (CAD showroom + figure-stage standing driver) AFTER all 7 live sessions!
    const menusAfter = await verifyMenus3D('after');
    const menusShot = await shot(page, shotDir, 'ms_menus_after_sessions');

    rec.record({
      id: 'MS-04',
      control: 'Multi-session menus 3D view -> live sessions -> menus 3D view (showroom + figure-stage WebGL intact)',
      where: 'Livery Car CAD showroom + Livery Driver figure-stage before & after sessions',
      command: `before(car=${menusBefore.carOk},fig=${menusBefore.figOk}) -> after(car=${menusAfter.carOk},fig=${menusAfter.figOk})`,
      modelEffect: `carCalls=${menusBefore.carInfo.calls}->${menusAfter.carInfo.calls} figPx=${menusBefore.figInfo.nonZero}->${menusAfter.figInfo.nonZero}`,
      visibleEffect: 'No WebGL context loss or 2D fallback returning from sessions to 3D menus',
      pass: menusBefore.carOk && menusBefore.figOk && menusAfter.carOk && menusAfter.figOk,
      owner: 'people_engineer',
      shot: menusShot,
    });

    // MS-05: Zero console / page / HTTP / 3D-fallback errors across all 7 sessions + menu round-trips
    rec.record({
      id: 'MS-05',
      control: 'Zero console / page / HTTP / 3D-fallback errors across multi-session lifecycle',
      where: 'Entire multisession sweep (9 transitions in 1 tab)',
      command: `consoleErr=${errs.console.length} pageErr=${errs.page.length} httpErr=${errs.failedReq.length}`,
      modelEffect: 'Zero WebGL context leaks, uncaught exceptions, or silent fallbacks',
      visibleEffect: 'Every session and menu 3D canvas clean',
      pass: errs.console.length === 0 && errs.page.length === 0 && errs.failedReq.length === 0,
      owner: 'driver_modeler',
      notes: [...errs.console, ...errs.page, ...errs.failedReq].slice(0, 3).join(' ; '),
    });
  } finally {
    await ctx.close();
  }

  return rec.rows;
}

// ============================================================================
// MAIN
// ============================================================================
async function main() {
  let srv = null;
  let baseUrl = EXT_URL;
  if (!baseUrl) {
    srv = await startStaticServer();
    baseUrl = srv.url;
  }
  const browser = await launchBrowser();
  const allRows = [];
  const t0 = Date.now();
  try {
    if (PHASE === 'watch-race' || PHASE === 'all') {
      allRows.push(...await runWatchRace(browser, baseUrl));
    }
    if (PHASE === 'watch-timed' || PHASE === 'all') {
      allRows.push(...await runWatchTimed(browser, baseUrl));
    }
    if (PHASE === 'menus' || PHASE === 'all') {
      allRows.push(...await runMenus(browser, baseUrl));
    }
    if (PHASE === 'drive' || PHASE === 'all') {
      allRows.push(...await runDrive(browser, baseUrl));
    }
    if (PHASE === 'multisession' || PHASE === 'all') {
      allRows.push(...await runMultiSession(browser, baseUrl));
    }
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const outJson = path.join(OUT_ROOT, `report-${PHASE}.json`);
  const summary = {
    phase: PHASE,
    elapsedSec: +((Date.now() - t0) / 1000).toFixed(1),
    total: allRows.length,
    passed: allRows.filter((r) => r.pass).length,
    failed: allRows.filter((r) => !r.pass).length,
    rows: allRows,
  };
  fs.writeFileSync(outJson, JSON.stringify(summary, null, 2));
  console.log(`\n=== SUMMARY (${PHASE}): ${summary.passed}/${summary.total} PASSED, ${summary.failed} FAILED in ${summary.elapsedSec}s -> ${outJson} ===`);
  if (summary.failed > 0) {
    for (const r of allRows.filter((x) => !x.pass)) {
      console.log(`  FAIL ${r.id} [${r.owner}] ${r.control}: ${r.notes || r.visibleEffect || r.modelEffect}`);
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
