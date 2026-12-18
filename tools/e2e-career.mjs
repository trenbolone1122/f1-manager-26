// End-to-end career regression test for F1 Manager 26 (qa_engineer).
// Drives the real UI and public test hooks (render_game_to_text, advanceTime, __fm)
// from Title -> New career -> Team -> Hub -> First race weekend (every session watched,
// race strategy calls: pace, plan edit, box with compound) -> Results -> Finish weekend ->
// Advance -> Local Save + Rename + Download file -> Reload -> Continue & Load ->
// Previous save -> Delete -> Upload file -> Continue -> Fresh context (empty) ->
// Storage-blocked context (in-memory fallback, 0 errors).
// Fails on any request to *.workers.dev or cdn.jsdelivr.net.
//
// Usage:
//   node tools/e2e-career.mjs --viewport 1280x720 --out out/qa/e2e/desktop
//   node tools/e2e-career.mjs --viewport 375x812  --out out/qa/e2e/phone
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d = '') => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};
const hasFlag = (k) => process.argv.includes('--' + k);

const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const VP_RAW = arg('viewport', '1280x720');
const vpMatch = /^(\d+)x(\d+)$/.exec(VP_RAW);
if (!vpMatch) { console.error(`Invalid --viewport "${VP_RAW}", expected WxH`); process.exit(2); }
const WIDTH = Number(vpMatch[1]);
const HEIGHT = Number(vpMatch[2]);
const TAG = WIDTH < 700 ? 'phone' : WIDTH === 1280 && HEIGHT === 720 ? 'desktop' : `${WIDTH}x${HEIGHT}`;
const OUT = path.resolve(arg('out', path.join(ROOT, 'out/qa/e2e', TAG)));
const TEAM = arg('team', 'ferrari');
const HEADED = hasFlag('headed');
const RUN_ID = (Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 4)).toUpperCase();
const MANAGER_NAME = `Jordan Vale ${RUN_ID}`;
const FORBIDDEN_HOST_RE = /\.workers\.dev|cdn\.jsdelivr\.net/i;

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) {
  if (f.endsWith('.png') || f.endsWith('.json')) fs.unlinkSync(path.join(OUT, f));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
};

const RESERVED_PORT = (p) => (p >= 8000 && p <= 8003) || (p >= 8765 && p <= 8781);
async function freePort() {
  for (let i = 0; i < 20; i++) {
    const p = await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.unref();
      s.on('error', reject);
      s.listen(0, '127.0.0.1', () => {
        const port = s.address().port;
        s.close(() => resolve(port));
      });
    });
    if (!RESERVED_PORT(p)) return p;
  }
  throw new Error('Could not allocate an unreserved ephemeral port');
}

let frameIdx = 0;
const stepLog = [];
const tStart = Date.now();
function logStep(name, detail = {}) {
  const dt = ((Date.now() - tStart) / 1000).toFixed(1) + 's';
  const entry = { t: dt, step: name, ...detail };
  stepLog.push(entry);
  const summary = Object.keys(detail).length ? ' ' + JSON.stringify(detail) : '';
  console.log(`[${dt.padStart(6)}] ${name}${summary}`);
}

async function snap(page, slug) {
  frameIdx += 1;
  const file = `${String(frameIdx).padStart(2, '0')}_${slug}.png`;
  const full = path.join(OUT, file);
  await page.screenshot({ path: full });
  return file;
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function waitAnyScreen(page, screens, timeout = 20000) {
  await page.waitForFunction(
    (list) => {
      const app = document.getElementById('app');
      return !!app && list.includes(app.dataset.screen || '');
    },
    screens,
    { timeout },
  );
  return getScreen(page);
}

async function waitScreen(page, screen, timeout = 20000) {
  return waitAnyScreen(page, [screen], timeout);
}

async function getScreen(page) {
  return page.evaluate(() => {
    const app = document.getElementById('app');
    return app ? app.dataset.screen || '' : '';
  });
}

async function readTopbar(page) {
  return page.evaluate(() => {
    const txt = (sel) => {
      const el = document.querySelector(sel);
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
    };
    const teamBtn = document.querySelector('.top-team');
    return {
      screen: (document.getElementById('app') || {}).dataset?.screen || '',
      shell: document.documentElement.dataset.shell || '',
      teamTitle: teamBtn ? teamBtn.getAttribute('title') || '' : '',
      teamSub: txt('.top-team-name small'),
      date: txt('.top-date b'),
      next: txt('.top-next-name'),
      continueLabel: txt('.continue-btn'),
    };
  });
}

async function navToScreen(page, label) {
  const shell = await page.evaluate(() => document.documentElement.dataset.shell || 'full');
  if (shell === 'phone') {
    const direct = page.locator('.tabbar button.tabbar-link', { hasText: label });
    if (await direct.count()) {
      await direct.first().click();
      return;
    }
    await page.locator('.tabbar button.tabbar-link', { hasText: 'More' }).click();
    const sheetBtn = page.locator('.sheet button.sheet-link', { hasText: label });
    await sheetBtn.first().waitFor({ state: 'visible', timeout: 8000 });
    await sheetBtn.first().click();
    return;
  }
  if (shell === 'compact') {
    const direct = page.locator('.rail button.rail-link', { hasText: label });
    if (await direct.count() && await direct.first().isVisible()) {
      await direct.first().click();
      return;
    }
    await page.locator('.rail .rail-menu').click();
    const drawerBtn = page.locator('.drawer button.drawer-link', { hasText: label });
    await drawerBtn.first().waitFor({ state: 'visible', timeout: 8000 });
    await drawerBtn.first().click();
    return;
  }
  const railBtn = page.locator('.rail button.rail-link', { hasText: label });
  await railBtn.first().waitFor({ state: 'visible', timeout: 8000 });
  await railBtn.first().click();
}

async function readGameText(page) {
  const raw = await page.evaluate(() => (typeof window.render_game_to_text === 'function' ? window.render_game_to_text() : null));
  return raw ? JSON.parse(raw) : null;
}

async function advanceSessionMs(page, ms) {
  await page.evaluate((m) => {
    if (typeof window.advanceTime === 'function') window.advanceTime(m);
  }, ms);
}

async function ensureCar1Panel(page) {
  const state = await readGameText(page);
  if (state && state.layout === 'port') {
    const tab = page.locator('.rc-tabs button[data-t="car1"]');
    if (await tab.count()) await tab.first().click();
  }
  const panel = page.locator('section.rc-panel[data-tab="car1"]');
  await panel.waitFor({ state: 'visible', timeout: 10000 });
  const folded = await panel.evaluate((el) => el.classList.contains('is-folded'));
  if (folded) {
    await panel.locator('.rc-pn-fold').click();
  }
  return panel;
}

async function setSessionSpeed(page, speed) {
  const btn = page.locator(`.rc-speeds button[data-x="${speed}"]`);
  if (await btn.count() && await btn.first().isEnabled()) {
    await btn.first().click();
  }
}

async function waitForResultsModal(page, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const g = await readGameText(page);
    if (g && g.modal === 'results') {
      await page.waitForTimeout(350); // let 200ms rc-fade complete before capture
      return g;
    }
    await advanceSessionMs(page, 100);
    await page.waitForTimeout(200);
  }
  const g = await readGameText(page);
  throw new Error(`Results modal did not open (phase=${g && g.phase}, modal=${g && g.modal})`);
}

async function assertLive3DShowroom(page, label) {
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
    const cv = document.getElementById('showroom');
    const stage = document.getElementById('stage');
    if (!sr || !sr.available) return { ok: false, reason: 'showroom-unavailable' };
    if (stage && stage.classList.contains('still')) return { ok: false, reason: 'still-photo-fallback' };
    if (!cv || cv.width < 100 || cv.height < 100) return { ok: false, reason: 'no-showroom-canvas' };
    if (cv.getContext('2d') !== null) return { ok: false, reason: 'showroom-canvas-is-2d' };
    const calls = (st && st.calls) || 0;
    const tris = (st && st.triangles) || 0;
    return { ok: calls > 0 && tris > 100, available: !!sr.available, calls, tris, w: cv.width, h: cv.height };
  });
  assert(info.ok, `Showroom 3D guard failed (${label}): ${JSON.stringify(info)}`);
  return info;
}

async function assertLive3DSession(page, sesId) {
  const info = await page.evaluate(() => {
    const g = typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()) : null;
    const fm = window.__fm;
    const v = fm && fm.view;
    if (!v || v.flat) return { ok: false, reason: !v ? 'no-view' : 'flat-2d-fallback', view: g && g.view };
    const renderer = v.renderer;
    const cv = renderer && renderer.domElement;
    if (!cv || cv.width < 150 || cv.height < 150) return { ok: false, reason: 'no-webgl-canvas' };
    if (cv.getContext('2d') !== null) return { ok: false, reason: 'canvas-is-2d' };
    if (typeof v.render === 'function') v.render();
    const vs = typeof v.stats === 'function' ? v.stats() : null;
    const calls = (vs && vs.calls) || (renderer.info && renderer.info.render && renderer.info.render.calls) || 0;
    const tris = (vs && vs.triangles) || (renderer.info && renderer.info.render && renderer.info.render.triangles) || 0;
    const gl = renderer.getContext ? renderer.getContext() : null;
    let unique = 0, nonBlack = 0;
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
      unique = seen.size;
    }
    const watchChips = document.querySelectorAll('.rc-pn-chip').length;
    const watchPitwall = document.querySelectorAll('.rc-pitwall').length;
    return {
      ok: !!g && g.view === '3d' && calls > 0 && tris > 100 && unique >= 4 && nonBlack >= 5 && watchChips === 0 && watchPitwall === 0,
      view: g && g.view,
      calls,
      tris,
      unique,
      nonBlack,
      watchChips,
      watchPitwall,
    };
  });
  assert(info.ok, `Live 3D session guard failed (${sesId}): ${JSON.stringify(info)}`);
  return info;
}

async function runTimedSession(page, sesId) {
  await page.waitForFunction(
    () => typeof window.render_game_to_text === 'function' && JSON.parse(window.render_game_to_text()).ready === true,
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(400);
  const s0 = await readGameText(page);
  const glInfo = await assertLive3DSession(page, sesId);
  const fLive = await snap(page, `${sesId}_live`);
  logStep(`session ${sesId} live`, { view: s0.view, calls: glInfo.calls, unique: glInfo.unique, layout: s0.layout, segment: s0.session && s0.session.segment, frame: fLive });

  const trySendOut = async () => {
    const panel = await ensureCar1Panel(page);
    const go = panel.locator('.rc-q-go');
    if (await go.count() && await go.first().isVisible() && await go.first().isEnabled()) {
      await go.first().click();
      return true;
    }
    return false;
  };

  await trySendOut();
  await setSessionSpeed(page, 16);

  let segCount = 0;
  for (let i = 0; i < 600; i++) {
    const g = await readGameText(page);
    if (!g) throw new Error(`Lost session state during ${sesId}`);
    if (g.phase === 'finished') break;
    if (g.modal === 'segment') {
      segCount += 1;
      const segBtn = page.locator('.rc-segcard button');
      await segBtn.first().waitFor({ state: 'visible', timeout: 5000 });
      await segBtn.first().click();
      await page.waitForTimeout(150);
      await trySendOut();
      await setSessionSpeed(page, 16);
      continue;
    }
    await advanceSessionMs(page, 3000);
  }

  const fin = await waitForResultsModal(page);
  assert(fin.phase === 'finished', `${sesId} did not finish`);
  const fRes = await snap(page, `${sesId}_results`);
  logStep(`session ${sesId} results`, {
    segmentsAdvanced: segCount,
    p1: fin.order && fin.order[0],
    players: (fin.players || []).map((p) => `${p.driver}:P${p.pos}`),
    frame: fRes,
  });

  const cont = page.locator('.rc-res-foot button');
  await cont.first().waitFor({ state: 'visible', timeout: 8000 });
  await cont.first().click();
  await page.waitForFunction(() => {
    const s = document.getElementById('session');
    return !s || s.hidden;
  }, null, { timeout: 15000 });
  await waitScreen(page, 'weekend', 15000);
}

async function runRaceSession(page, sesId) {
  await page.waitForFunction(
    () => typeof window.render_game_to_text === 'function' && JSON.parse(window.render_game_to_text()).ready === true,
    null,
    { timeout: 90000 },
  );
  await page.waitForTimeout(400);

  const g0 = await readGameText(page);
  const glInfo = await assertLive3DSession(page, sesId);
  const fGrid = await snap(page, `${sesId}_grid`);
  logStep(`session ${sesId} grid`, { view: g0.view, calls: glInfo.calls, unique: glInfo.unique, layout: g0.layout, totalLaps: g0.totalLaps, waiting: g0.waiting, frame: fGrid });

  const startBtn = page.locator('.rc-grid [data-start]');
  if (await startBtn.count() && await startBtn.first().isVisible()) {
    await startBtn.first().click();
  }

  // Advance past lights out into active racing
  for (let i = 0; i < 60; i++) {
    const g = await readGameText(page);
    if (g && g.phase === 'racing' && g.t > 20) break;
    await advanceSessionMs(page, 1000);
  }
  const gLive = await readGameText(page);
  assert(gLive && gLive.phase === 'racing', `Race did not enter racing phase (got ${gLive && gLive.phase})`);
  const fLive = await snap(page, `${sesId}_live`);
  logStep(`session ${sesId} racing`, { lap: gLive.lap, totalLaps: gLive.totalLaps, t: Math.round(gLive.t), frame: fLive });

  // Strategy call 1: Pace mode -> Push
  const panel1 = await ensureCar1Panel(page);
  const paceBtn = panel1.locator('[data-kind="pace"] button[data-v="push"]');
  await paceBtn.waitFor({ state: 'visible', timeout: 8000 });
  await paceBtn.click();
  await advanceSessionMs(page, 250);
  const gPace = await readGameText(page);
  const p1Driver = gPace.players[0].driver;
  assert(gPace.players[0].pace === 'push', `Expected pace=push for ${p1Driver}, got ${gPace.players[0].pace}`);
  const fPace = await snap(page, `${sesId}_call_pace`);
  logStep(`strategy call: pace`, { driver: p1Driver, pace: gPace.players[0].pace, frame: fPace });

  // Strategy call 2: Plan edit via Strategy Editor modal
  const planBefore = JSON.stringify(gPace.players[0].plan);
  const planBtn = panel1.locator('.rc-plan');
  if (await planBtn.count() && await planBtn.first().isVisible()) {
    await planBtn.first().click();
  } else {
    await page.locator('.rc-dock-strat').click();
  }
  await page.locator('.rc-strat').waitFor({ state: 'visible', timeout: 8000 });

  let editAction = '';
  const stepUp = page.locator('.rc-strat [data-step="1"]:not([disabled])');
  const stepDown = page.locator('.rc-strat [data-step="-1"]:not([disabled])');
  const altOpt = page.locator('.rc-strat .rc-st-opts button.opt:not(.is-on)');
  const addStop = page.locator('.rc-strat [data-add]:not([disabled])');
  if (await stepUp.count()) {
    await stepUp.first().click();
    editAction = 'stop_lap+1';
  } else if (await stepDown.count()) {
    await stepDown.first().click();
    editAction = 'stop_lap-1';
  } else if (await altOpt.count()) {
    await altOpt.first().click();
    editAction = 'pitwall_alt_plan';
  } else if (await addStop.count()) {
    await addStop.first().click();
    editAction = 'add_pit_stop';
  } else {
    throw new Error('No enabled plan edit control found in strategy editor');
  }
  const fPlan = await snap(page, `${sesId}_plan_edit`);
  const applyBtn = page.locator('.rc-strat [data-apply]:not([disabled])');
  await applyBtn.waitFor({ state: 'visible', timeout: 5000 });
  await applyBtn.click();
  await page.locator('.rc-strat').waitFor({ state: 'hidden', timeout: 8000 });
  await advanceSessionMs(page, 250);
  const gPlan = await readGameText(page);
  const p1AfterPlan = gPlan.players.find((p) => p.driver === p1Driver) || gPlan.players[0];
  const planAfter = JSON.stringify(p1AfterPlan.plan);
  assert(planAfter !== planBefore, `Plan did not change after ${editAction}: ${planBefore}`);
  logStep(`strategy call: plan edit`, { driver: p1Driver, editAction, plan: p1AfterPlan.plan, frame: fPlan });

  // Strategy call 3: Box with a chosen compound
  await ensureCar1Panel(page);
  const curTyre = p1AfterPlan.tyre;
  const wet = gPlan.weather && (gPlan.weather.wetness > 0.25 || gPlan.weather.rain > 0.15);
  const targetCompound = wet ? 'I' : (curTyre === 'H' ? 'M' : 'H');
  const boxBtn = panel1.locator('.rc-pn-race .rc-box');
  await boxBtn.waitFor({ state: 'visible', timeout: 8000 });
  await boxBtn.click();
  const picker = panel1.locator('.rc-boxpick');
  await picker.waitFor({ state: 'visible', timeout: 8000 });
  const tyreBtn = picker.locator(`.rc-bp-tyres button[data-c="${targetCompound}"]`);
  await tyreBtn.waitFor({ state: 'visible', timeout: 5000 });
  await tyreBtn.click();
  const fBox = await snap(page, `${sesId}_call_box`);
  await picker.locator('[data-bp="ok"]').click();
  await advanceSessionMs(page, 250);
  const gBox = await readGameText(page);
  const p1Box = gBox.players.find((p) => p.driver === p1Driver) || gBox.players[0];
  assert(!!p1Box.box, `Expected box call active for ${p1Driver}, got ${JSON.stringify(p1Box.box)}`);
  logStep(`strategy call: box`, { driver: p1Driver, fromTyre: curTyre, targetCompound, box: p1Box.box, frame: fBox });

  // Speed up and advance to the chequered flag
  await setSessionSpeed(page, 16);
  for (let i = 0; i < 600; i++) {
    const g = await readGameText(page);
    if (!g) throw new Error(`Lost session state during ${sesId}`);
    if (g.phase === 'finished') break;
    await advanceSessionMs(page, 2000);
  }

  const fin = await waitForResultsModal(page);
  assert(fin.phase === 'finished', `${sesId} did not finish`);
  const p1Fin = fin.players.find((p) => p.driver === p1Driver) || fin.players[0];
  assert(p1Fin.stops >= 1 || p1Fin.out, `Expected armed pit stop for ${p1Driver} to complete (stops=${p1Fin.stops}, out=${p1Fin.out})`);
  const fRes = await snap(page, `${sesId}_results`);
  logStep(`session ${sesId} results`, {
    winner: fin.order && fin.order[0],
    p1: `${p1Fin.driver}:P${p1Fin.pos} stops=${p1Fin.stops} tyre=${p1Fin.tyre}${p1Fin.out ? ' OUT' : ''}`,
    players: (fin.players || []).map((p) => `${p.driver}:P${p.pos}${p.out ? '(OUT)' : ''}`),
    frame: fRes,
  });

  const cont = page.locator('.rc-res-foot button');
  await cont.first().waitFor({ state: 'visible', timeout: 8000 });
  await cont.first().click();
  await page.waitForFunction(() => {
    const s = document.getElementById('session');
    return !s || s.hidden;
  }, null, { timeout: 15000 });
  await waitScreen(page, 'weekend', 15000);
}

// ------------------------------------------------------------------ main
let staticServer = null;
let browser = null;
let activePage = null;
let tmpDir = null;

const consoleErrors = [];
const consoleWarnings = [];
const pageErrors = [];
const httpErrors = [];
const requestFailures = [];
const forbiddenRequests = [];
const abortedRequests = [];

function attachPageMonitors(page, label = 'main') {
  page.on('console', (m) => {
    const t = m.type();
    const txt = m.text();
    if (/\[session\] 3D view not available|\[drive-session\] 3D view unavailable|\[figure-stage\] WebGL init failed|\[shell\] showroom failed/i.test(txt)) {
      consoleErrors.push(`[${label}:3D-FALLBACK] ${txt.slice(0, 400)}`);
      return;
    }
    if (t === 'error') consoleErrors.push(`[${label}] ${txt.slice(0, 400)}`);
    else if (t === 'warning') consoleWarnings.push(`[${label}] ${txt.slice(0, 300)}`);
  });
  page.on('pageerror', (e) => pageErrors.push(`[${label}] ${String(e && e.stack || e).slice(0, 600)}`));
  page.on('request', (req) => {
    const url = req.url();
    if (FORBIDDEN_HOST_RE.test(url)) {
      const msg = `[${label}] FORBIDDEN_HOST: ${url.slice(0, 220)}`;
      forbiddenRequests.push(msg);
      requestFailures.push(msg);
    }
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('favicon')) {
      httpErrors.push(`[${label}] ${r.status()} ${r.url().slice(0, 220)}`);
    }
  });
  page.on('requestfailed', (req) => {
    const reason = (req.failure() && req.failure().errorText) || '';
    if (/ERR_ABORTED/i.test(reason)) {
      abortedRequests.push(`[${label}] ${reason} ${req.url().slice(0, 220)}`);
      return;
    }
    requestFailures.push(`[${label}] ${reason} ${req.url().slice(0, 220)}`);
  });
}

async function main() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1m-e2e-'));
  const staticPort = await freePort();
  staticServer = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    const rel = (urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, ''));
    const full = path.resolve(ROOT, rel);
    if (!full.startsWith(ROOT)) { res.writeHead(403); return res.end('forbidden'); }
    fs.readFile(full, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, {
        'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(data);
    });
  });
  await new Promise((r) => staticServer.listen(staticPort, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${staticPort}/`;
  logStep('static server ready', { url: baseUrl, viewport: `${WIDTH}x${HEIGHT}` });

  let chromium;
  try { ({ chromium } = await import('playwright-core')); }
  catch (e) {
    const g = execSync('npm root -g').toString().trim();
    ({ chromium } = createRequire(g + '/')('playwright-core'));
  }
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  browser = await chromium.launch({ channel: 'chrome', headless: !HEADED, args: flags });
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await context.newPage();
  activePage = page;
  attachPageMonitors(page, 'main');

  // 1. Title
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title', 15000);
  await page.waitForTimeout(500);
  const titleGl = await assertLive3DShowroom(page, 'title');
  const titleMeta = await page.evaluate(() => ({
    apiBase: window.__API_BASE__ || '',
    persistent: !!(window.__game && window.__game.cloud && window.__game.cloud.saves && window.__game.cloud.saves.persistent),
  }));
  assert(!titleMeta.apiBase, `Unexpected window.__API_BASE__: "${titleMeta.apiBase}"`);
  assert(titleMeta.persistent === true, 'Expected local saves.persistent === true in normal browser context');
  const fTitle = await snap(page, 'title');
  logStep('title loaded', { ...titleMeta, gl: titleGl, frame: fTitle });

  // 2. New career -> Manager
  await page.getByRole('button', { name: 'New career' }).click();
  await waitScreen(page, 'newgame', 10000);
  const nameInput = page.locator('.ng input[placeholder="First and last name"]');
  await nameInput.waitFor({ state: 'visible', timeout: 8000 });
  await nameInput.fill(MANAGER_NAME);
  const fMgr = await snap(page, 'new_career_manager');
  logStep('new career: manager', { manager: MANAGER_NAME, frame: fMgr });
  await page.getByRole('button', { name: 'Choose a team' }).click();

  // 3. Pick a team
  const teamBtn = page.locator(`button.ng-team[data-team="${TEAM}"]`);
  await teamBtn.waitFor({ state: 'visible', timeout: 8000 });
  await teamBtn.click();
  await page.waitForTimeout(200);
  const fTeam = await snap(page, 'pick_team');
  logStep('new career: pick team', { team: TEAM, frame: fTeam });
  await page.getByRole('button', { name: 'Career settings' }).click();

  // 4. Career settings (25% race length) -> Start career
  const len25 = page.locator('.ng button', { hasText: '25%' });
  if (await len25.count()) await len25.first().click();
  await page.waitForTimeout(150);
  const fSet = await snap(page, 'career_settings');
  logStep('new career: settings', { raceLength: '25%', frame: fSet });
  await page.getByRole('button', { name: 'Start career' }).click();

  // 5. Hub
  await waitScreen(page, 'hub', 15000);
  await page.waitForTimeout(600);
  const topHub = await readTopbar(page);
  const fHub = await snap(page, 'hub');
  logStep('hub opened', { ...topHub, frame: fHub });

  // 6. Advance to the first race weekend
  let advanceClicks = 0;
  for (let i = 0; i < 40; i++) {
    const scr = await getScreen(page);
    if (scr === 'weekend' && await page.locator('ol.wk-list li.wk-ses.ready').count() > 0) break;
    if (scr === 'inbox') {
      // On phone portrait the decision list may need tapping the first unread decision
      const openMsg = page.locator('.msg-open');
      if (!(await openMsg.count() && await openMsg.first().isVisible())) {
        const unread = page.locator('.inbox-list .msg.unread');
        if (await unread.count()) {
          await unread.first().click();
          await page.waitForTimeout(150);
        }
      }
    }
    const contBtn = page.locator('.continue-btn');
    await contBtn.waitFor({ state: 'visible', timeout: 10000 });
    await contBtn.click();
    advanceClicks += 1;
    await page.waitForTimeout(250);
  }
  await waitScreen(page, 'weekend', 10000);
  assert(await page.locator('ol.wk-list li.wk-ses.ready').count() > 0, 'Weekend opened with no ready session');
  const wkHead = await page.locator('.page-head h1, .page-title').first().textContent().catch(() => '');
  const fWk = await snap(page, 'weekend_arrived');
  logStep('first race weekend', { event: (wkHead || '').trim(), advanceClicks, frame: fWk });

  // 7. Run EVERY session in the weekend watched
  const sessionsRun = [];
  for (let guard = 0; guard < 8; guard++) {
    const readyRow = page.locator('ol.wk-list li.wk-ses.ready').first();
    if (!(await readyRow.count())) break;
    const sesId = (await readyRow.getAttribute('data-session')) || `ses${guard + 1}`;
    // Ensure Watch mode if Drive/Watch segmented toggle is shown
    const watchOpt = readyRow.locator('[data-drive-choice] button', { hasText: /^Watch$/i });
    if (await watchOpt.count()) await watchOpt.first().click();
    const playBtn = readyRow.locator('.wk-ses-actions button', { hasText: /^(Play|Watch)$/i });
    await playBtn.first().waitFor({ state: 'visible', timeout: 8000 });
    await playBtn.first().click();
    await page.waitForFunction(() => {
      const s = document.getElementById('session');
      return !!s && !s.hidden;
    }, null, { timeout: 20000 });

    if (sesId === 'race' || sesId === 'sprint') {
      await runRaceSession(page, sesId);
    } else {
      await runTimedSession(page, sesId);
    }
    sessionsRun.push(sesId);
  }
  assert(sessionsRun.includes('race'), `Expected race in watched sessions, ran: ${sessionsRun.join(', ')}`);

  // 8. Finish the weekend
  const finBtn = page.getByRole('button', { name: 'Finish the weekend' });
  await finBtn.waitFor({ state: 'visible', timeout: 10000 });
  const fWkDone = await snap(page, 'weekend_done');
  logStep('weekend all sessions done', { sessionsRun, frame: fWkDone });
  await finBtn.click();
  await waitScreen(page, 'hub', 15000);
  await page.waitForTimeout(400);

  // 9. Advance after the race weekend
  const topPostRace = await readTopbar(page);
  await page.locator('.continue-btn').click();
  await page.waitForTimeout(350);
  // If an inbox decision stopped us, handle it and return to hub
  if (await getScreen(page) === 'inbox') {
    const unread = page.locator('.inbox-list .msg.unread');
    if (await unread.count() && !(await page.locator('.msg-open').isVisible().catch(() => false))) {
      await unread.first().click();
      await page.waitForTimeout(150);
    }
    await navToScreen(page, 'Home');
    await waitScreen(page, 'hub', 10000);
  }
  const topBeforeSave = await readTopbar(page);
  assert(topBeforeSave.date !== topHub.date, `Date did not progress from ${topHub.date}`);
  const fAdv = await snap(page, 'post_race_advanced');
  logStep('advanced after race', { before: topPostRace.date, after: topBeforeSave.date, next: topBeforeSave.next, frame: fAdv });

  // 10. Save explicitly on the Saves screen, create backup via rename, and download save file
  await navToScreen(page, 'Saves');
  await waitScreen(page, 'saves', 10000);
  const saveUiCheck = await page.evaluate(() => ({
    codeBoxText: (document.querySelector('.sv-code')?.textContent || '').replace(/\s+/g, ' ').trim(),
    hasCodeNum: !!document.querySelector('.sv-code b.num'),
    hasFindCareer: [...document.querySelectorAll('button')].some((b) => /Find career|Load code/i.test(b.textContent || '')),
    hasUploadBtn: [...document.querySelectorAll('button')].some((b) => /Upload a file/i.test(b.textContent || '')),
    origName: window.__game.state?.meta?.name || '',
  }));
  assert(saveUiCheck.codeBoxText.includes('Stored on this device'), `Expected "Stored on this device", got: "${saveUiCheck.codeBoxText}"`);
  assert(!saveUiCheck.hasCodeNum, 'Expected no .sv-code b.num save-code element');
  assert(!saveUiCheck.hasFindCareer, 'Expected "Find career" / "Load code" removed');
  assert(saveUiCheck.hasUploadBtn, 'Expected "Upload a file" button on Saves screen');

  const saveNowBtn = page.locator('.sv-current button', { hasText: /^Save now$/ });
  await saveNowBtn.waitFor({ state: 'visible', timeout: 10000 });
  await saveNowBtn.click();
  await page.waitForFunction(() => {
    const dot = document.querySelector('.save-state .save-dot');
    return !!dot && dot.classList.contains('saved');
  }, null, { timeout: 15000 });
  await page.waitForFunction(
    () => !document.body.textContent.includes('Looking for saved careers.') && document.querySelectorAll('ol.sv-slots li.sv-slot').length >= 1,
    null,
    { timeout: 10000 },
  );
  const origSlotText = (await page.locator('ol.sv-slots li.sv-slot').first().textContent()).replace(/\s+/g, ' ').trim();
  assert(!/\bCode\s+[A-Z0-9-]{6,}/.test(origSlotText), `Slot row still shows a save code: "${origSlotText}"`);
  assert(origSlotText.includes(MANAGER_NAME), `Saved slot missing manager "${MANAGER_NAME}": "${origSlotText}"`);

  // Rename career so a distinct prior snapshot is archived in prevKey for Previous save testing
  const origCareerName = saveUiCheck.origName;
  const renamedCareerName = `${origCareerName.slice(0, 31)} v2`;
  const renameInput = page.locator('.sv-current .sv-name input').first();
  await renameInput.fill(renamedCareerName);
  await page.locator('.sv-current .sv-name button', { hasText: /^Rename$/ }).click();
  await page.waitForFunction(
    (exp) => window.__game.state?.meta?.name === exp && !!document.querySelector('.save-state .save-dot.saved'),
    renamedCareerName,
    { timeout: 15000 },
  );
  await page.waitForFunction(
    (exp) => [...document.querySelectorAll('ol.sv-slots li.sv-slot')].some((el) => (el.textContent || '').includes(exp)),
    renamedCareerName,
    { timeout: 10000 },
  );

  // Download save file to tmpDir
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('.sv-current button', { hasText: /^Download file$/ }).click(),
  ]);
  const exportPath = path.join(tmpDir, download.suggestedFilename() || 'career-export.json');
  await download.saveAs(exportPath);
  const exportedRaw = fs.readFileSync(exportPath, 'utf8');
  const exportedJson = JSON.parse(exportedRaw);
  assert(exportedJson.game === 'f1-manager-26', `Unexpected exported save game: ${exportedJson.game}`);
  assert(exportedJson.meta?.name === renamedCareerName, `Exported name mismatch: ${exportedJson.meta?.name} vs ${renamedCareerName}`);

  await page.locator('.sv-code').first().scrollIntoViewIfNeeded().catch(() => {});
  const fSaved = await snap(page, 'saves_saved');
  logStep('saved career locally + downloaded file', {
    origCareerName,
    renamedCareerName,
    exportBytes: exportedRaw.length,
    date: topBeforeSave.date,
    frame: fSaved,
  });

  // 11. Reload in same browser context -> Title Continue works AND Load career lists & loads it
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title', 15000);
  await page.locator('.title-resume').waitFor({ state: 'visible', timeout: 10000 });
  const resumeText = (await page.locator('.title-resume').textContent()).replace(/\s+/g, ' ').trim();
  assert(resumeText.includes(renamedCareerName), `Continue button missing renamed career "${renamedCareerName}": "${resumeText}"`);
  const fReload = await snap(page, 'reloaded_title');
  logStep('reloaded page (same context)', { resumeText, frame: fReload });

  // 11a. Continue career from Title
  await page.locator('.title-resume').click();
  const contScreen = await waitAnyScreen(page, ['hub', 'weekend'], 15000);
  await page.waitForTimeout(350);
  const topFromContinue = await readTopbar(page);
  const nameFromContinue = await page.evaluate(() => window.__game.state?.meta?.name || '');
  assert(topFromContinue.teamTitle === topBeforeSave.teamTitle, `Continue team mismatch: ${topFromContinue.teamTitle} vs ${topBeforeSave.teamTitle}`);
  assert(topFromContinue.teamSub.includes(MANAGER_NAME), `Continue manager mismatch: ${topFromContinue.teamSub}`);
  assert(topFromContinue.date === topBeforeSave.date, `Continue date mismatch: ${topFromContinue.date} vs ${topBeforeSave.date}`);
  assert(nameFromContinue === renamedCareerName, `Continue career name mismatch: ${nameFromContinue} vs ${renamedCareerName}`);
  logStep('title Continue career restored', { contScreen, name: nameFromContinue, date: topFromContinue.date });

  // 11b. Reload -> Load career screen lists it and Load button works
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title', 15000);
  await page.getByRole('button', { name: 'Load career' }).click();
  await waitScreen(page, 'saves', 10000);
  await page.waitForFunction(
    () => !document.body.textContent.includes('Looking for saved careers.') && document.querySelectorAll('ol.sv-slots li.sv-slot').length >= 1,
    null,
    { timeout: 10000 },
  );
  const listedSlot = page.locator('ol.sv-slots li.sv-slot').first();
  const listedText = (await listedSlot.textContent()).replace(/\s+/g, ' ').trim();
  assert(listedText.includes(renamedCareerName) && listedText.includes(MANAGER_NAME), `Listed slot mismatch: "${listedText}"`);
  const fFound = await snap(page, 'save_listed');
  await listedSlot.getByRole('button', { name: /^Load$/ }).click();
  const loadScreen = await waitAnyScreen(page, ['hub', 'weekend'], 15000);
  await page.waitForTimeout(350);
  const topFromLoad = await readTopbar(page);
  assert(topFromLoad.teamTitle === topBeforeSave.teamTitle, `Load team mismatch: ${topFromLoad.teamTitle} vs ${topBeforeSave.teamTitle}`);
  assert(topFromLoad.date === topBeforeSave.date, `Load date mismatch: ${topFromLoad.date} vs ${topBeforeSave.date}`);
  logStep('Load career slot restored', { loadScreen, listedText, frame: fFound });

  // 12. Previous save rolls back to pre-rename state; then Delete + Upload a file restores v2
  await navToScreen(page, 'Saves');
  await waitScreen(page, 'saves', 10000);
  const currentSlot = page.locator('ol.sv-slots li.sv-slot.current').first();
  await currentSlot.waitFor({ state: 'visible', timeout: 10000 });
  await currentSlot.getByRole('button', { name: /^Previous save$/ }).click();
  const prevDlg = page.locator('[role="dialog"]').first();
  await prevDlg.waitFor({ state: 'visible', timeout: 8000 });
  await prevDlg.getByRole('button', { name: /^Load$/ }).click();
  await waitAnyScreen(page, ['hub', 'weekend'], 15000);
  await page.waitForTimeout(350);
  const nameAfterPrev = await page.evaluate(() => window.__game.state?.meta?.name || '');
  assert(nameAfterPrev === origCareerName, `Previous save did not restore "${origCareerName}", got "${nameAfterPrev}"`);
  logStep('Previous save restored backup', { restoredName: nameAfterPrev, prevFrom: renamedCareerName });

  // Reload to Title -> Load career (no career in play -> Delete button available) -> Delete -> Upload file
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title', 15000);
  await page.getByRole('button', { name: 'Load career' }).click();
  await waitScreen(page, 'saves', 10000);
  await page.waitForFunction(
    () => !document.body.textContent.includes('Looking for saved careers.') && document.querySelectorAll('ol.sv-slots li.sv-slot').length >= 1,
    null,
    { timeout: 10000 },
  );
  await page.locator('ol.sv-slots li.sv-slot').first().getByRole('button', { name: /^Delete$/ }).click();
  const delDlg = page.locator('[role="dialog"]').first();
  await delDlg.waitFor({ state: 'visible', timeout: 8000 });
  await delDlg.getByRole('button', { name: /^Delete$/ }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('ol.sv-slots li.sv-slot').length === 0 && document.body.textContent.includes('No career is saved in this browser'),
    null,
    { timeout: 10000 },
  );
  logStep('deleted local save', { slotsRemaining: 0 });

  // Upload previously downloaded file to restore
  const fileInput = page.locator('.sv-load input[type="file"]').first();
  await fileInput.setInputFiles(exportPath);
  const restoredScreen = await waitAnyScreen(page, ['hub', 'weekend'], 15000);
  await page.waitForTimeout(400);
  const topRestored = await readTopbar(page);
  const nameAfterUpload = await page.evaluate(() => window.__game.state?.meta?.name || '');
  assert(topRestored.teamTitle === topBeforeSave.teamTitle, `Uploaded team mismatch: ${topRestored.teamTitle} vs ${topBeforeSave.teamTitle}`);
  assert(topRestored.teamSub.includes(MANAGER_NAME), `Uploaded manager mismatch: ${topRestored.teamSub}`);
  assert(topRestored.date === topBeforeSave.date, `Uploaded date mismatch: ${topRestored.date} vs ${topBeforeSave.date}`);
  assert(nameAfterUpload === renamedCareerName, `Uploaded career name mismatch: ${nameAfterUpload} vs ${renamedCareerName}`);
  const fRestored = await snap(page, 'restored_career');
  logStep('uploaded save file restored career', { restoredScreen, name: nameAfterUpload, ...topRestored, frame: fRestored });

  // 13. Continue after restore and confirm the career progresses cleanly
  let continueDetail = {};
  if (topRestored.continueLabel === 'Race weekend') {
    await page.locator('.top-team').click();
    await waitScreen(page, 'hub', 10000);
    await page.locator('.continue-btn').click();
    await waitScreen(page, 'weekend', 10000);
    const readyRow = page.locator('ol.wk-list li.wk-ses.ready').first();
    await readyRow.waitFor({ state: 'visible', timeout: 10000 });
    const simSesId = (await readyRow.getAttribute('data-session')) || 'session';
    const simBtn = readyRow.locator('.wk-ses-actions button', { hasText: /^(Sim|Simulate)$/i });
    await simBtn.first().click();
    await page.waitForFunction(
      (id) => !!document.querySelector(`ol.wk-list li.wk-ses.done[data-session="${id}"]`),
      simSesId,
      { timeout: 30000 },
    );
    continueDetail = { mode: 'weekend_session_sim', session: simSesId, date: topRestored.date, next: topRestored.next };
  } else {
    let postRestoreContinueClicks = 0;
    let topAfterContinue = topRestored;
    for (let i = 0; i < 6; i++) {
      const scr = await getScreen(page);
      if (scr === 'inbox') {
        const unread = page.locator('.inbox-list .msg.unread');
        if (await unread.count() && !(await page.locator('.msg-open').isVisible().catch(() => false))) {
          await unread.first().click();
          await page.waitForTimeout(150);
        }
      }
      await page.locator('.continue-btn').click();
      postRestoreContinueClicks += 1;
      await page.waitForTimeout(300);
      topAfterContinue = await readTopbar(page);
      if (topAfterContinue.date !== topRestored.date) break;
    }
    assert(topAfterContinue.date !== topRestored.date, `Continue after restore did not advance date from ${topRestored.date}`);
    continueDetail = { mode: 'calendar_advance', clicks: postRestoreContinueClicks, from: topRestored.date, to: topAfterContinue.date, screen: topAfterContinue.screen };
  }
  const fCont = await snap(page, 'after_continue');
  logStep('continued after restore', { ...continueDetail, frame: fCont });

  // 14. Fresh browser context shows NO careers and correct cross-device hint
  const freshCtx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  const freshPage = await freshCtx.newPage();
  attachPageMonitors(freshPage, 'fresh');
  await freshPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await freshPage.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(freshPage, 'title', 15000);
  await freshPage.locator('.title-hint:not([hidden])').waitFor({ state: 'visible', timeout: 10000 });
  const freshTitle = await freshPage.evaluate(() => ({
    hasContinue: !!document.querySelector('.title-resume'),
    hint: (document.querySelector('.title-hint')?.textContent || '').trim(),
  }));
  assert(!freshTitle.hasContinue, 'Fresh context unexpectedly showed Continue career');
  assert(
    freshTitle.hint.includes('Played on another device? Load career takes its save file.'),
    `Unexpected fresh Title hint: "${freshTitle.hint}"`,
  );
  await freshPage.getByRole('button', { name: 'Load career' }).click();
  await waitScreen(freshPage, 'saves', 10000);
  await freshPage.waitForFunction(
    () => !document.body.textContent.includes('Looking for saved careers.') && document.body.textContent.includes('No career is saved in this browser'),
    null,
    { timeout: 10000 },
  );
  const freshSlots = await freshPage.locator('ol.sv-slots li.sv-slot').count();
  assert(freshSlots === 0, `Fresh context expected 0 slots, got ${freshSlots}`);
  await freshCtx.close();
  logStep('fresh context shows no careers', { ...freshTitle, freshSlots });

  // 15. Storage-blocked context (localStorage throws) boots and plays in-memory with 0 errors
  const blockedCtx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  await blockedCtx.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Blocked by sandboxed iframe', 'SecurityError'); },
    });
  });
  const blockedPage = await blockedCtx.newPage();
  attachPageMonitors(blockedPage, 'blocked-storage');
  await blockedPage.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await blockedPage.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(blockedPage, 'title', 15000);
  const blockedPersistent = await blockedPage.evaluate(() => window.__game?.cloud?.saves?.persistent);
  assert(blockedPersistent === false, `Expected saves.persistent === false when localStorage throws, got ${blockedPersistent}`);
  await blockedPage.getByRole('button', { name: 'New career' }).click();
  await waitScreen(blockedPage, 'newgame', 10000);
  await blockedPage.locator('.ng input[placeholder="First and last name"]').fill('In-Memory Principal');
  await blockedPage.getByRole('button', { name: 'Choose a team' }).click();
  await blockedPage.locator(`button.ng-team[data-team="${TEAM}"]`).click();
  await blockedPage.getByRole('button', { name: 'Career settings' }).click();
  await blockedPage.getByRole('button', { name: 'Start career' }).click();
  await waitScreen(blockedPage, 'hub', 15000);
  await navToScreen(blockedPage, 'Saves');
  await waitScreen(blockedPage, 'saves', 10000);
  const blockedHasWarn = await blockedPage.evaluate(() => document.body.textContent.includes('This preview has no browser storage'));
  assert(blockedHasWarn, 'Expected in-memory storage notice on Saves screen when localStorage is blocked');
  await blockedPage.locator('.sv-current button', { hasText: /^Save now$/ }).click();
  await blockedPage.waitForFunction(
    () => !!document.querySelector('.save-state .save-dot.saved') && document.querySelectorAll('ol.sv-slots li.sv-slot').length === 1,
    null,
    { timeout: 10000 },
  );
  await blockedCtx.close();
  logStep('storage-blocked context boots & saves in memory', { persistent: blockedPersistent, hasWarn: blockedHasWarn });

  const report = {
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && httpErrors.length === 0 && requestFailures.length === 0 && forbiddenRequests.length === 0,
    viewport: `${WIDTH}x${HEIGHT}`,
    storage: 'local',
    manager: MANAGER_NAME,
    team: TEAM,
    sessionsRun,
    steps: stepLog,
    errors: { consoleErrors, pageErrors, httpErrors, requestFailures, forbiddenRequests },
    abortedRequests,
    warnings: consoleWarnings,
  };
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(report, null, 2));

  console.log('\n=== E2E SUMMARY ===');
  console.log(`Viewport: ${WIDTH}x${HEIGHT} | Storage: local (in-memory fallback verified)`);
  console.log(`Frames saved: ${frameIdx} in ${OUT}`);
  console.log(`Errors: console=${consoleErrors.length} page=${pageErrors.length} http=${httpErrors.length} reqFail=${requestFailures.length} forbidden=${forbiddenRequests.length} | warnings=${consoleWarnings.length}`);

  if (!report.ok) {
    for (const e of consoleErrors) console.error('  [console.error]', e);
    for (const e of pageErrors) console.error('  [pageerror]', e);
    for (const e of httpErrors) console.error('  [http]', e);
    for (const e of requestFailures) console.error('  [reqfail]', e);
    for (const e of forbiddenRequests) console.error('  [forbidden]', e);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (err) {
  console.error('E2E FAILED:', err && err.stack || err);
  if (activePage) {
    try { await activePage.screenshot({ path: path.join(OUT, '99_failure.png') }); } catch (e) { /* ignore */ }
  }
  for (const e of consoleErrors) console.error('  [console.error]', e);
  for (const e of pageErrors) console.error('  [pageerror]', e);
  for (const e of httpErrors) console.error('  [http]', e);
  for (const e of requestFailures) console.error('  [reqfail]', e);
  for (const e of forbiddenRequests) console.error('  [forbidden]', e);
  process.exitCode = 1;
} finally {
  if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
  if (staticServer) { try { staticServer.close(); } catch (e) { /* ignore */ } }
  if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
}
