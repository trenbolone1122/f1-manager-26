#!/usr/bin/env node
/**
 * F1 Manager 26 — Candidate 12 Comprehensive QA Gate (REAL requestAnimationFrame ONLY)
 *
 * Covers all 4 requested Candidate 12 checks:
 *  1. watch  : 45 s watched race at 1x on 8 circuits spread across types
 *              (albert-park, shanghai, sakhir night, zandvoort, monaco, spa, suzuka, yas-marina dusk):
 *              0 errors, real-rAF fps, 1 TV + 1 heli frame each.
 *  2. drive  : Drive race 1 full lap at Spa (high), Monaco (high), and Spa (low via ?q=low):
 *              real-rAF fps, 0 errors, 0 WebGL shader linkProgram calls after window.__fm.ready === true.
 *  3. livery : Liveries interactive Driver view drag, wheel zoom in/out, and 3D slot click pick:
 *              verifies showroom pose() updates on drag/zoom, pick selects suit slot & reticle, 0 errors.
 *  4. pit    : Drive race autopilot pit entry & full stop on Zandvoort:
 *              verifies entry speed, max pit-lane speed, full stop completion, 0 speeding penalty, 0 errors.
 *
 * STRICT RULES:
 *  - Real rAF ONLY (NEVER calls advanceTime / setManual; fails if fm.manual === true).
 *  - Run with --solo via tools/pod.sh whenever FPS is reported as evidence.
 *  - Works against either a local dev server (default) or --url <baseUrl> (e.g. https://f1sim.pplx.app).
 *
 * Usage:
 *   node tools/e2e-cand12-gate.mjs [--only watch,drive,livery,pit]
 *                                  [--circuits albert-park,shanghai,...]
 *                                  [--dur 45] [--out out/qa/cand12]
 *                                  [--url https://f1sim.pplx.app]
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync, execSync } from 'node:child_process';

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

const ROOT = process.cwd();
const ARGS = process.argv.slice(2);
const arg = (flag, def = '') => {
  const i = ARGS.indexOf(flag);
  return i >= 0 && i + 1 < ARGS.length ? ARGS[i + 1] : def;
};

const OUT_DIR = path.resolve(ROOT, arg('--out', 'out/qa/cand12'));
const WATCH_DUR_S = Number(arg('--dur', '45'));
const WATCH_TIER = arg('--q', '').trim().toLowerCase();
const TVCUTS_N = Number(arg('--tvcuts-n', '10'));
const TVCUTS_SPEED = Number(arg('--tvcuts-speed', '2'));
const NO_SHOTS = ARGS.includes('--no-shots');
const EXT_URL = arg('--url', '').replace(/\/+$/, '');
const FIXTURE = arg('--fixture', 'mixed-weekend-race.json');
const ONLY_SECTIONS = new Set(
  arg('--only', 'watch,drive,livery,pit')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
);
const ONLY_CIRCUITS = arg('--circuits', '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const ONLY_DRIVE_IDS = arg('--drive-ids', '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

const WATCH_CIRCUITS = [
  { id: 'albert-park',   name: 'Australian Grand Prix',         cc: 'au', laps: 58, tod: 'day',   kind: 'park',     def: true },
  { id: 'shanghai',      name: 'Chinese Grand Prix',            cc: 'cn', laps: 56, tod: 'day',   kind: 'stadium',  def: true },
  { id: 'sakhir',        name: 'Bahrain Grand Prix',            cc: 'bh', laps: 57, tod: 'night', kind: 'desert',   def: true },
  { id: 'zandvoort',     name: 'Dutch Grand Prix',              cc: 'nl', laps: 72, tod: 'day',   kind: 'coastal',  def: true },
  { id: 'monaco',        name: 'Monaco Grand Prix',             cc: 'mc', laps: 78, tod: 'day',   kind: 'street',   def: true },
  { id: 'spa',           name: 'Belgian Grand Prix',            cc: 'be', laps: 44, tod: 'day',   kind: 'forest',   def: true },
  { id: 'suzuka',        name: 'Japanese Grand Prix',           cc: 'jp', laps: 53, tod: 'day',   kind: 'hills',    def: true },
  { id: 'yas-marina',    name: 'Abu Dhabi Grand Prix',          cc: 'ae', laps: 58, tod: 'dusk',  kind: 'coastal',  def: true },
  // Night circuits
  { id: 'lusail',        name: 'Qatar Grand Prix',              cc: 'qa', laps: 57, tod: 'night', kind: 'desert',   def: false },
  { id: 'jeddah',        name: 'Saudi Arabian Grand Prix',      cc: 'sa', laps: 50, tod: 'night', kind: 'street',   def: false },
  { id: 'marina-bay',    name: 'Singapore Grand Prix',          cc: 'sg', laps: 62, tod: 'night', kind: 'street',   def: false },
  { id: 'las-vegas',     name: 'Las Vegas Grand Prix',          cc: 'us', laps: 50, tod: 'night', kind: 'street',   def: false },
  // Remaining circuits (all 25 supported)
  { id: 'madring',       name: 'Spanish Grand Prix',            cc: 'es', laps: 57, tod: 'day',   kind: 'street',   def: false },
  { id: 'interlagos',    name: 'Sao Paulo Grand Prix',          cc: 'br', laps: 71, tod: 'day',   kind: 'hills',    def: false },
  { id: 'red-bull-ring', name: 'Austrian Grand Prix',           cc: 'at', laps: 71, tod: 'day',   kind: 'hills',    def: false },
  { id: 'miami',         name: 'Miami Grand Prix',              cc: 'us', laps: 57, tod: 'day',   kind: 'street',   def: false },
  { id: 'montreal',      name: 'Canadian Grand Prix',           cc: 'ca', laps: 70, tod: 'day',   kind: 'park',     def: false },
  { id: 'barcelona',     name: 'Barcelona-Catalunya Grand Prix',cc: 'es', laps: 66, tod: 'day',   kind: 'hills',    def: false },
  { id: 'silverstone',   name: 'British Grand Prix',            cc: 'gb', laps: 52, tod: 'day',   kind: 'flat',     def: false },
  { id: 'hungaroring',   name: 'Hungarian Grand Prix',          cc: 'hu', laps: 70, tod: 'day',   kind: 'hills',    def: false },
  { id: 'monza',         name: 'Italian Grand Prix',            cc: 'it', laps: 53, tod: 'day',   kind: 'forest',   def: false },
  { id: 'baku',          name: 'Azerbaijan Grand Prix',         cc: 'az', laps: 51, tod: 'day',   kind: 'street',   def: false },
  { id: 'sepang',        name: 'Bahrain Grand Prix in Malaysia',cc: 'my', laps: 56, tod: 'day',   kind: 'tropical', def: false },
  { id: 'cota',          name: 'United States Grand Prix',      cc: 'us', laps: 56, tod: 'day',   kind: 'hills',    def: false },
  { id: 'mexico-city',   name: 'Mexico City Grand Prix',        cc: 'mx', laps: 71, tod: 'day',   kind: 'stadium',  def: false },
];

const DRIVE_RUNS = [
  { id: 'spa_high',       circuit: { id: 'spa',    name: 'Belgian Grand Prix', cc: 'be', laps: 44 }, tier: 'high', cam: 'cockpit' },
  { id: 'monaco_high',    circuit: { id: 'monaco', name: 'Monaco Grand Prix',  cc: 'mc', laps: 78 }, tier: 'high', cam: 'cockpit' },
  { id: 'miami_high',     circuit: { id: 'miami',  name: 'Miami Grand Prix',   cc: 'us', laps: 57 }, tier: 'high', cam: 'cockpit' },
  { id: 'sakhir_high',    circuit: { id: 'sakhir', name: 'Bahrain Grand Prix', cc: 'bh', laps: 57 }, tier: 'high', cam: 'cockpit' },
  { id: 'spa_low',        circuit: { id: 'spa',    name: 'Belgian Grand Prix', cc: 'be', laps: 44 }, tier: 'low',  cam: 'cockpit' },
  { id: 'spa_high_chase', circuit: { id: 'spa',    name: 'Belgian Grand Prix', cc: 'be', laps: 44 }, tier: 'high', cam: 'chase', startOnly: true },
];

fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const clean = (req.url || '/').split('?')[0];
      if (clean === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      const rel = clean === '/' ? '/index.html' : clean;
      const fp = path.resolve(ROOT, '.' + decodeURIComponent(rel));
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ server: srv, url: `http://127.0.0.1:${srv.address().port}` }));
  });
}

function makeLaunchOpts() {
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat([
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--hide-scrollbars',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ]);
  return {
    channel: 'chrome',
    headless: true,
    args: flags,
  };
}

function attachCollectors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedReqs = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => {
    pageErrors.push(String(e && e.stack ? e.stack : e));
  });
  page.on('requestfailed', (req) => {
    const u = req.url();
    if (/\/api\/|favicon\.ico/i.test(u)) return;
    failedReqs.push(`${req.method()} ${u}: ${req.failure()?.errorText || 'failed'}`);
  });
  page.on('response', (res) => {
    const u = res.url();
    if (res.status() >= 400 && !/\/api\/|favicon\.ico/i.test(u)) {
      failedReqs.push(`${res.status()} ${u}`);
    }
  });
  return { consoleErrors, pageErrors, failedReqs };
}

function quantile(arr, q) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))));
  return s[idx];
}

function summarizeDts(dts, durMs, frames) {
  const avgFps = durMs > 0 ? Number((frames / (durMs / 1000)).toFixed(1)) : 0;
  const p50Ms = Number(quantile(dts, 0.50).toFixed(2));
  const p95Ms = Number(quantile(dts, 0.95).toFixed(2));
  const p99Ms = Number(quantile(dts, 0.99).toFixed(2));
  const maxMs = Number((dts.length ? Math.max(...dts) : 0).toFixed(2));
  const stutters50ms = dts.filter((d) => d > 50).length;
  return { frames, durSec: Number((durMs / 1000).toFixed(1)), avgFps, p50Ms, p95Ms, p99Ms, maxMs, stutters50ms };
}

function readLocalFixture(name) {
  const fp = path.join(ROOT, 'dev', 'fixtures', name);
  return JSON.parse(fs.readFileSync(fp, 'utf8'));
}

async function loadSaveIntoPage(page, baseUrl, { query = '', fixtureName = FIXTURE, driveMode = false, targetCircuit = null, dryWeather = true, nav = 'weekend' } = {}) {
  const localJson = readLocalFixture(fixtureName);
  const targetUrl = `${baseUrl}/index.html${query}`;
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
  await page.waitForFunction(() => window.__ready === true && !!(window.__game && window.__shell), null, { timeout: 35000 });

  return await page.evaluate(({ rawSave, driveMode, targetCircuit, dryWeather, nav }) => {
    let st = structuredClone(rawSave);
    if (window.__game.game && typeof window.__game.game.migrate === 'function') {
      st = window.__game.game.migrate(st);
    }
    st.settings = st.settings || {};
    st.settings.autosave = false;
    st.settings.sound = false;
    st.settings.driveMode = !!driveMode;
    st.settings.speed = 1;

    if (dryWeather && st.weekend && st.weekend.weather) {
      st.weekend.weather.race = 'dry';
      st.weekend.weather.unsettled = false;
      if (st.weekend.weather.sessions) {
        for (const k of Object.keys(st.weekend.weather.sessions)) {
          const ws = st.weekend.weather.sessions[k];
          if (ws && typeof ws === 'object') {
            ws.kind = 'dry';
            ws.rain = 0;
            ws.wetness = 0;
            if (Array.isArray(ws.curve)) ws.curve = ws.curve.map(() => 0);
          }
        }
      }
    }

    if (targetCircuit) {
      const cal = st.calendar || [];
      const existing = cal.find((r) => r.circuit === targetCircuit.id);
      if (existing) {
        st.round = existing.round;
        st.weekend.round = existing.round;
      } else {
        const entry = cal.find((r) => r.round === st.weekend.round) || cal[0];
        if (!entry) throw new Error('no calendar entry');
        entry.circuit = targetCircuit.id;
        entry.id = targetCircuit.id;
        entry.name = targetCircuit.name;
        entry.official = `Formula 1 ${targetCircuit.name} 2026`;
        entry.cc = targetCircuit.cc;
        entry.laps = targetCircuit.laps;
      }
    }

    window.__game.career.begin(st);
    if (nav) window.__shell.nav(nav);
    return { round: st.weekend?.round ?? st.round, circuit: targetCircuit?.id || null };
  }, { rawSave: localJson, driveMode, targetCircuit, dryWeather, nav });
}

async function installRafSampler(page) {
  await page.evaluate(() => {
    const sampler = { active: true, startMs: performance.now(), lastMs: 0, dts: [], frames: 0 };
    window.__qaC12Sampler = sampler;
    function tick(now) {
      if (!sampler.active) return;
      if (sampler.lastMs > 0) sampler.dts.push(now - sampler.lastMs);
      sampler.lastMs = now;
      sampler.frames += 1;
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}

async function collectRafSampler(page) {
  return await page.evaluate(() => {
    const s = window.__qaC12Sampler;
    if (!s) return { frames: 0, durMs: 0, dts: [] };
    s.active = false;
    return { frames: s.frames, durMs: performance.now() - s.startMs, dts: s.dts };
  });
}

// =============================================================================
// SECTION 1: WATCHED RACE 45s ON 8 CIRCUITS (TV + HELI FRAMES + FPS)
// =============================================================================
async function runWatchCircuit(browser, baseUrl, target) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const reasons = [];
  const tierTag = WATCH_TIER ? `_${WATCH_TIER}` : '';
  const queryStr = WATCH_TIER ? `?q=${WATCH_TIER}` : '';

  await page.addInitScript(() => {
    const probe = { linksBeforeReady: 0, linksAfterReady: 0, compilesBeforeReady: 0, compilesAfterReady: 0, afterReadyEvents: [] };
    window.__qaGlProbe = probe;
    function wrap(proto) {
      if (!proto || proto.__qaWrapped) return;
      proto.__qaWrapped = true;
      const origLink = proto.linkProgram;
      const origCompile = proto.compileShader;
      if (typeof origLink === 'function') {
        proto.linkProgram = function wrappedLinkProgram() {
          const fm = window.__fm;
          if (fm && fm.mode === 'watch' && fm.ready === true) {
            probe.linksAfterReady += 1;
            if (probe.afterReadyEvents.length < 20) {
              probe.afterReadyEvents.push({ tMs: Math.round(performance.now()), stack: (new Error().stack || '').split('\n').slice(1, 4).map((l) => l.trim()).join(' <- ') });
            }
          } else {
            probe.linksBeforeReady += 1;
          }
          return origLink.apply(this, arguments);
        };
      }
      if (typeof origCompile === 'function') {
        proto.compileShader = function wrappedCompileShader() {
          const fm = window.__fm;
          if (fm && fm.mode === 'watch' && fm.ready === true) probe.compilesAfterReady += 1;
          else probe.compilesBeforeReady += 1;
          return origCompile.apply(this, arguments);
        };
      }
    }
    if (typeof WebGL2RenderingContext !== 'undefined') wrap(WebGL2RenderingContext.prototype);
    if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
  });

  try {
    await loadSaveIntoPage(page, baseUrl, { query: queryStr, driveMode: false, targetCircuit: target, dryWeather: true, nav: 'weekend' });
    await page.waitForSelector('.wk-head, .wk-act, .page, button', { timeout: 15000 });
    await page.waitForTimeout(300);

    const clicked = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.wk-ses, .wk-item')];
      for (const el of items) {
        if (/^Race\b/i.test((el.textContent || '').trim())) { el.click(); break; }
      }
      const btns = [...document.querySelectorAll('.wk-ses-actions button, button')];
      const play = btns.find((b) => !b.disabled && /^(Watch|Play|Watch race|Play live|Start|Open session)/i.test((b.textContent || '').trim()));
      if (play) { play.click(); return (play.textContent || '').trim(); }
      return null;
    });
    if (!clicked) throw new Error(`Watch button not found for ${target.id}`);

    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view && window.__fm.race), null, { timeout: 90000 });
    await page.waitForSelector('.rc-root', { timeout: 15000 });
    await page.waitForTimeout(400);

    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.setSpeed) fm.api.setSpeed(1);
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (fm.api?.start) fm.api.start();
    });

    await page.waitForFunction(() => {
      const fm = window.__fm;
      const snap = fm?.race?.snapshot?.();
      return !!(snap && snap.phase === 'racing' && (snap.t || 0) > 1.5);
    }, null, { timeout: 35000 });

    await installRafSampler(page);
    const t0 = Date.now();

    const readWatchState = async () => await page.evaluate(() => {
      const fm = window.__fm;
      const snap = fm.race?.snapshot?.() || null;
      const st = fm.view?.stats?.() || null;
      const pl = fm.view?.track?.place || null;
      return {
        circuit: fm.config?.circuitId || null,
        camera: fm.view?.camera || st?.camera || null,
        shot: st?.shot || null,
        speed: fm.speed,
        raceTime: Number((snap?.t || 0).toFixed(2)),
        lap: snap?.lap || 0,
        place: pl ? { id: pl.id, tris: pl.stats?.tris ?? null, calls: pl.stats?.calls ?? null } : null,
        stats: st ? {
          fps: st.fps, calls: st.calls, tris: st.triangles, tier: st.tier,
          pixelRatio: st.pixelRatio, night: st.look?.night ?? null, dusk: st.look?.dusk ?? null,
        } : null,
      };
    });

    // TV camera: switch and wait ~15s into scenic lap section (poll briefly for true trackside 'tv' shot)
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('tv');
      else if (fm.view?.setCamera) fm.view.setCamera('tv');
    });
    await page.waitForTimeout(Math.round(Math.min(15000, WATCH_DUR_S * 1000 * 0.33)));
    const tvWaitEnd = Date.now() + 5000;
    while (Date.now() < tvWaitEnd) {
      const sh = await page.evaluate(() => window.__fm?.view?.stats?.()?.shot || null);
      const stType = typeof sh === 'string' ? sh : sh?.type || null;
      if (stType === 'tv') break;
      await page.waitForTimeout(400);
    }

    const tvState = await readWatchState();
    const tvFile = NO_SHOTS ? null : `watch_${target.id}${tierTag}_tv.jpg`;
    if (tvFile) await page.screenshot({ path: path.join(OUT_DIR, tvFile), type: 'jpeg', quality: 88, animations: 'allow' });

    // Chase camera: low horizon view (shows night sky, floodlight flares, light pools, shadows, grandstand roofs)
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('chase');
      else if (fm.view?.setCamera) fm.view.setCamera('chase');
    });
    await page.waitForTimeout(Math.round(Math.min(11000, WATCH_DUR_S * 1000 * 0.24)));

    const chaseState = await readWatchState();
    const chaseFile = NO_SHOTS ? null : `watch_${target.id}${tierTag}_chase.jpg`;
    if (chaseFile) await page.screenshot({ path: path.join(OUT_DIR, chaseFile), type: 'jpeg', quality: 88, animations: 'allow' });

    // Heli camera: overhead view (shows light pools, shadows, track layout)
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('heli');
      else if (fm.view?.setCamera) fm.view.setCamera('heli');
    });
    await page.waitForTimeout(Math.round(Math.min(10000, WATCH_DUR_S * 1000 * 0.22)));

    const heliState = await readWatchState();
    const heliFile = NO_SHOTS ? null : `watch_${target.id}${tierTag}_heli.jpg`;
    if (heliFile) await page.screenshot({ path: path.join(OUT_DIR, heliFile), type: 'jpeg', quality: 88, animations: 'allow' });

    // Finish full 45s window
    const remaining = Math.max(0, WATCH_DUR_S * 1000 - (Date.now() - t0));
    if (remaining > 0) await page.waitForTimeout(remaining);

    const rawS = await collectRafSampler(page);
    const fin = await page.evaluate(() => {
      const fm = window.__fm;
      const snap = fm?.race?.snapshot?.() || null;
      const st = fm?.view?.stats?.() || null;
      const gl = fm?.view?.renderer?.getContext?.() || null;
      return {
        manual: !!fm?.manual,
        circuit: fm?.config?.circuitId || null,
        raceTime: Number((snap?.t || 0).toFixed(2)),
        lap: snap?.lap || 0,
        ctxLost: gl ? !!gl.isContextLost() : false,
        stats: st ? { fps: st.fps, calls: st.calls, tris: st.triangles, tier: st.tier } : null,
        glProbe: window.__qaGlProbe || null,
      };
    });

    const perf = summarizeDts(rawS.dts, rawS.durMs, rawS.frames);
    const linksAfterReady = fin.glProbe ? fin.glProbe.linksAfterReady : -1;
    if (fin.manual) reasons.push('manual_mode_detected');
    if (fin.ctxLost) reasons.push('webgl_context_lost');
    if (fin.circuit !== target.id) reasons.push(`circuit_mismatch:${fin.circuit}!=${target.id}`);
    if (WATCH_TIER && fin.stats?.tier !== WATCH_TIER) reasons.push(`tier_mismatch:${fin.stats?.tier}!=${WATCH_TIER}`);
    if (linksAfterReady !== 0) reasons.push(`shader_links_after_ready=${linksAfterReady}`);
    if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
    if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
    if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);
    if (perf.frames < 150) reasons.push(`too_few_frames=${perf.frames}`);
    if (fin.raceTime < Math.min(20, WATCH_DUR_S * 0.5)) reasons.push(`race_did_not_advance=${fin.raceTime}s`);

    const pass = reasons.length === 0;
    const row = {
      section: 'watch',
      id: target.id,
      tierRequested: WATCH_TIER || 'default',
      tierActual: fin.stats?.tier || null,
      tod: target.tod,
      kind: target.kind,
      pass,
      reasons,
      perf,
      linksAfterReady,
      glProbe: fin.glProbe,
      finalRaceTimeS: fin.raceTime,
      finalLap: fin.lap,
      tvState,
      chaseState,
      heliState,
      tvFile,
      chaseFile,
      heliFile,
      consoleErrors: col.consoleErrors,
      pageErrors: col.pageErrors,
      failedReqs: col.failedReqs,
    };
    const tvShotLabel = typeof tvState.shot === 'string' ? tvState.shot : tvState.shot?.type || '?';
    const chaseShotLabel = typeof chaseState.shot === 'string' ? chaseState.shot : chaseState.shot?.type || '?';
    const heliShotLabel = typeof heliState.shot === 'string' ? heliState.shot : heliState.shot?.type || '?';
    console.log(
      `[watch ${(target.id + tierTag).padEnd(15)}] ${pass ? 'PASS' : 'FAIL'} | ${perf.avgFps} fps (p50=${perf.p50Ms}ms p95=${perf.p95Ms}ms p99=${perf.p99Ms}ms stut=${perf.stutters50ms}) ` +
      `| tier=${fin.stats?.tier} links=${linksAfterReady} shots=${tvShotLabel}/${chaseShotLabel}/${heliShotLabel} calls=${tvState.stats?.calls} tris=${tvState.stats?.tris} raceT=${fin.raceTime}s ` +
      `| errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
      (reasons.length ? ` | ${reasons.join('; ')}` : '')
    );
    return row;
  } catch (err) {
    const row = {
      section: 'watch', id: target.id, pass: false,
      reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
      consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
    };
    console.log(`[watch ${target.id.padEnd(11)}] FAIL | exception: ${err && err.message ? err.message : err}`);
    return row;
  } finally {
    await ctx.close();
  }
}

// =============================================================================
// SECTION 2: DRIVE RACE 1 FULL LAP (SPA HIGH, MONACO HIGH, SPA LOW) + 0 SHADER LINKS AFTER READY
// =============================================================================
async function runDriveLap(browser, baseUrl, spec) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const reasons = [];

  // Instrument WebGL linkProgram & compileShader BEFORE page load so we catch EVERY post-ready shader link
  await page.addInitScript(() => {
    const probe = {
      linksBeforeReady: 0,
      linksAfterReady: 0,
      compilesBeforeReady: 0,
      compilesAfterReady: 0,
      afterReadyEvents: [],
    };
    window.__qaGlProbe = probe;
    function wrap(proto) {
      if (!proto || proto.__qaWrapped) return;
      proto.__qaWrapped = true;
      const origLink = proto.linkProgram;
      const origCompile = proto.compileShader;
      if (typeof origLink === 'function') {
        proto.linkProgram = function wrappedLinkProgram(program) {
          const fm = window.__fm;
          const isDriveReady = !!(fm && fm.mode === 'drive' && fm.ready === true);
          if (isDriveReady) {
            probe.linksAfterReady += 1;
            if (probe.afterReadyEvents.length < 25) {
              const b = fm.world?.body;
              probe.afterReadyEvents.push({
                kind: 'linkProgram',
                tMs: Math.round(performance.now()),
                raceT: Number((fm.world?.raceTime || 0).toFixed(2)),
                lap: b?.lapsDone ?? 0,
                s: b?.s != null ? Math.round(b.s) : null,
                stack: (new Error().stack || '').split('\n').slice(1, 5).map((l) => l.trim()).join(' <- '),
              });
            }
          } else {
            probe.linksBeforeReady += 1;
          }
          return origLink.apply(this, arguments);
        };
      }
      if (typeof origCompile === 'function') {
        proto.compileShader = function wrappedCompileShader(shader) {
          const fm = window.__fm;
          const isDriveReady = !!(fm && fm.mode === 'drive' && fm.ready === true);
          if (isDriveReady) probe.compilesAfterReady += 1;
          else probe.compilesBeforeReady += 1;
          return origCompile.apply(this, arguments);
        };
      }
    }
    if (typeof WebGL2RenderingContext !== 'undefined') wrap(WebGL2RenderingContext.prototype);
    if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
  });

  try {
    const wantCam = spec.cam || 'cockpit';
    await loadSaveIntoPage(page, baseUrl, {
      query: `?q=${spec.tier}&cam=${wantCam}`,
      driveMode: true,
      targetCircuit: spec.circuit,
      dryWeather: true,
      nav: 'weekend',
    });
    await page.waitForSelector('[data-drive-choice="1"]', { timeout: 15000 });
    await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
    await page.waitForTimeout(200);
    await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();

    // Wait for Drive ready === true
    await page.waitForFunction(
      () => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready === true && window.__fm.world && window.__fm.view),
      null,
      { timeout: 120000 }
    );
    await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 15000 });
    // Wait 2 real animation frames so frame 1 is painted in cockpit view
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const cockpitF1 = await page.evaluate(() => {
      const fm = window.__fm;
      const v = fm?.view;
      const ck = v?.cockpit;
      let totalMeshes = 0, visMeshes = 0, driverVisMeshes = 0;
      const driverNames = [];
      const visInTree = (obj) => {
        let cur = obj;
        while (cur) { if (cur.visible === false) return false; cur = cur.parent; }
        return true;
      };
      if (ck && ck.group) {
        ck.group.traverse((o) => {
          if (!o.isMesh && !o.isSkinnedMesh) return;
          totalMeshes++;
          if (!visInTree(o)) return;
          visMeshes++;
          let cur = o, isDrv = false;
          while (cur && cur !== ck.group) {
            if (/driver|suit|glove|arm|torso|hand|body|sleeve/i.test(cur.name || '')) { isDrv = true; break; }
            cur = cur.parent;
          }
          if (isDrv) {
            driverVisMeshes++;
            if (driverNames.length < 8) driverNames.push(o.name || o.parent?.name || 'mesh');
          }
        });
      }
      return {
        camera: v?.camera || null,
        cockpitAvailable: !!v?.cockpitAvailable,
        hasCockpitGroup: !!(ck && ck.group),
        totalMeshes,
        visMeshes,
        driverVisMeshes,
        driverNames,
      };
    });
    const cockpitF1File = NO_SHOTS ? null : `drive_${spec.id}_${wantCam}_f1.jpg`;
    if (cockpitF1File) {
      await page.screenshot({ path: path.join(OUT_DIR, cockpitF1File), type: 'jpeg', quality: 88, animations: 'allow' });
    }
    if (cockpitF1.camera !== wantCam) {
      reasons.push(`f1_camera_not_${wantCam}:${cockpitF1.camera}`);
      if (wantCam === 'cockpit') {
        const ckBtn = page.locator('.rc-root button', { hasText: /^Cockpit$/ }).first();
        if (await ckBtn.count()) {
          await ckBtn.click();
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          cockpitF1.afterClickCamera = await page.evaluate(() => window.__fm?.view?.camera || null);
          if (!NO_SHOTS) {
            await page.screenshot({ path: path.join(OUT_DIR, `drive_${spec.id}_cockpit_clicked.jpg`), type: 'jpeg', quality: 88, animations: 'allow' });
          }
        }
      }
    }
    if (wantCam === 'cockpit') {
      if (!cockpitF1.cockpitAvailable || !cockpitF1.hasCockpitGroup) reasons.push('cockpit_unavailable_on_f1');
      if (cockpitF1.visMeshes < 2) reasons.push(`cockpit_vis_meshes_low:${cockpitF1.visMeshes}`);
    }

    if (spec.startOnly) {
      await page.waitForTimeout(300);
      const glProbe = await page.evaluate(() => window.__qaGlProbe || null);
      const linksAfterReady = glProbe ? glProbe.linksAfterReady : -1;
      if (linksAfterReady !== 0) reasons.push(`shader_links_after_ready=${linksAfterReady}`);
      if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
      if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
      if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);
      const pass = reasons.length === 0;
      console.log(
        `[drive ${spec.id.padEnd(11)}] ${pass ? 'PASS' : 'FAIL'} | tier=${spec.tier} startOnly wantCam=${wantCam} f1Cam=${cockpitF1.camera} ` +
        `linksAfterReady=${linksAfterReady} (pre=${glProbe?.linksBeforeReady}) | errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
        (reasons.length ? ` | ${reasons.join('; ')}` : '')
      );
      return {
        section: 'drive', id: spec.id, circuit: spec.circuit.id, tierRequested: spec.tier, startOnly: true,
        wantCam, pass, reasons, cockpitF1, cockpitF1File, linksAfterReady, glProbe,
        consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
      };
    }

    await page.waitForTimeout(250);

    // Enable autopilot and launch standing start
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (fm.api?.start) fm.api.start();
    });

    await page.waitForFunction(() => {
      const fm = window.__fm;
      return !!(fm?.world?.body && !fm.waiting && fm.world.phase === 'racing' && (fm.world.body.speed || 0) > 10);
    }, null, { timeout: 35000 });

    await installRafSampler(page);

    let midShotTaken = false;
    let lapDone = false;
    let maxFrac = 0;
    const shotFile = `drive_${spec.id}.jpg`;
    const deadline = Date.now() + 210000; // Spa 1 lap ~105s real time, generous headroom

    while (Date.now() < deadline) {
      const st = await page.evaluate(() => {
        const fm = window.__fm;
        if (!fm || !fm.world || !fm.world.body) return { gone: true };
        const b = fm.world.body;
        const L = fm.world.path?.length || fm.view?.path?.length || 5000;
        const s = b.s ?? 0;
        const frac = (((s % L) + L) % L) / L;
        return {
          gone: false,
          manual: !!fm.manual,
          lapsDone: b.lapsDone || 0,
          frac,
          speedKmh: Math.round((b.speed || 0) * 3.6),
          raceTime: Number((fm.world.raceTime || 0).toFixed(2)),
          out: !!b.out,
        };
      });
      if (st.gone || st.out) break;
      if (st.frac > maxFrac) maxFrac = st.frac;
      if (!NO_SHOTS && !midShotTaken && st.frac >= 0.35 && st.frac <= 0.70) {
        await page.screenshot({ path: path.join(OUT_DIR, shotFile), type: 'jpeg', quality: 88, animations: 'allow' });
        midShotTaken = true;
      }
      if (st.lapsDone >= 1) {
        lapDone = true;
        if (!NO_SHOTS && !midShotTaken) {
          await page.screenshot({ path: path.join(OUT_DIR, shotFile), type: 'jpeg', quality: 88, animations: 'allow' });
          midShotTaken = true;
        }
        break;
      }
      await page.waitForTimeout(400);
    }

    const rawS = await collectRafSampler(page);
    const fin = await page.evaluate(() => {
      const fm = window.__fm;
      const b = fm?.world?.body;
      const st = fm?.view?.stats?.() || null;
      const gl = fm?.view?.renderer?.getContext?.() || null;
      return {
        manual: !!fm?.manual,
        circuit: fm?.config?.circuitId || null,
        lapsDone: b?.lapsDone || 0,
        lastLap: b?.lastLap ?? null,
        raceTime: Number((fm?.world?.raceTime || 0).toFixed(2)),
        out: !!b?.out,
        ctxLost: gl ? !!gl.isContextLost() : false,
        stats: st ? {
          fps: st.fps, calls: st.calls, tris: st.triangles, tier: st.tier,
          pixelRatio: st.pixelRatio, programs: st.programs ?? null,
        } : null,
        glProbe: window.__qaGlProbe || null,
      };
    });

    const perf = summarizeDts(rawS.dts, rawS.durMs, rawS.frames);
    if (fin.manual) reasons.push('manual_mode_detected');
    if (fin.ctxLost) reasons.push('webgl_context_lost');
    if (fin.circuit !== spec.circuit.id) reasons.push(`circuit_mismatch:${fin.circuit}!=${spec.circuit.id}`);
    if (fin.stats?.tier && fin.stats.tier !== spec.tier) reasons.push(`tier_mismatch:${fin.stats.tier}!=${spec.tier}`);
    if (!lapDone || fin.lapsDone < 1) reasons.push(`lap_incomplete(lapsDone=${fin.lapsDone},maxFrac=${maxFrac.toFixed(2)})`);
    if (fin.out) reasons.push('player_retired_on_lap1');
    if ((fin.glProbe?.linksAfterReady || 0) > 0) reasons.push(`shader_links_after_ready=${fin.glProbe.linksAfterReady}`);
    if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
    if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
    if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

    const pass = reasons.length === 0;
    const row = {
      section: 'drive',
      id: spec.id,
      circuit: spec.circuit.id,
      requestedTier: spec.tier,
      actualTier: fin.stats?.tier || null,
      pass,
      reasons,
      perf,
      lapsDone: fin.lapsDone,
      lastLapS: fin.lastLap,
      raceTimeS: fin.raceTime,
      stats: fin.stats,
      glProbe: fin.glProbe,
      cockpitF1,
      cockpitF1File,
      shotFile: midShotTaken ? shotFile : null,
      consoleErrors: col.consoleErrors,
      pageErrors: col.pageErrors,
      failedReqs: col.failedReqs,
    };
    console.log(
      `[drive ${spec.id.padEnd(11)}] ${pass ? 'PASS' : 'FAIL'} | tier=${fin.stats?.tier} ${perf.avgFps} fps (p50=${perf.p50Ms}ms p95=${perf.p95Ms}ms p99=${perf.p99Ms}ms stut=${perf.stutters50ms}) ` +
      `| lap=${fin.lapsDone}(${fin.lastLap ?? fin.raceTime}s) linksAfterReady=${fin.glProbe?.linksAfterReady ?? 'n/a'} (pre=${fin.glProbe?.linksBeforeReady ?? 'n/a'}) ` +
      `| f1Cam=${cockpitF1.camera}(vis=${cockpitF1.visMeshes},drv=${cockpitF1.driverVisMeshes}) ` +
      `| errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
      (reasons.length ? ` | ${reasons.join('; ')}` : '')
    );
    return row;
  } catch (err) {
    const row = {
      section: 'drive', id: spec.id, circuit: spec.circuit.id, requestedTier: spec.tier, pass: false,
      reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
      consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
    };
    console.log(`[drive ${spec.id.padEnd(11)}] FAIL | exception: ${err && err.message ? err.message : err}`);
    return row;
  } finally {
    await ctx.close();
  }
}

// =============================================================================
// SECTION 3: LIVERIES INTERACTIVE DRIVER VIEW (DRAG / ZOOM / PICK)
// =============================================================================
async function runLiveryDriverView(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const reasons = [];

  try {
    await loadSaveIntoPage(page, baseUrl, { driveMode: false, dryWeather: true, nav: 'livery' });
    await page.waitForSelector('.livery-hero', { timeout: 20000 });
    await page.waitForTimeout(500);

    // Click the "Driver" main switcher tab button
    const switched = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.livery-sw button, .livery-hero button')];
      const drv = btns.find((b) => /^Driver$/i.test((b.textContent || '').trim()));
      if (drv) { drv.click(); return true; }
      return false;
    });
    if (!switched) throw new Error('Driver view button not found on Livery screen');

    // Wait for 3D Driver figure to be active and rendering
    await page.waitForFunction(() => {
      const inst = window.__shell?.showroom?.instance;
      const st = inst && typeof inst.stats === 'function' ? inst.stats() : null;
      return !!(st && st.driverActive && !st.loading && (st.frames || 0) > 5);
    }, { timeout: 45000 });
    await page.waitForTimeout(700);

    const shotInit = 'livery_driver_01_initial.jpg';
    await page.screenshot({ path: path.join(OUT_DIR, shotInit), type: 'jpeg', quality: 88, animations: 'allow' });

    const heroBox = await page.locator('.livery-hero').boundingBox();
    if (!heroBox || heroBox.width < 100 || heroBox.height < 100) {
      throw new Error(`Invalid .livery-hero boundingBox: ${JSON.stringify(heroBox)}`);
    }
    const cx = heroBox.x + heroBox.width * 0.5;
    const cy = heroBox.y + heroBox.height * 0.52;

    const poseBefore = await page.evaluate(() => window.__shell.showroom.instance.pose());

    // 1. DRAG to turn
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 140, cy - 28, { steps: 14 });
    await page.mouse.up();
    await page.waitForTimeout(550);
    const poseAfterDrag = await page.evaluate(() => window.__shell.showroom.instance.pose());
    const dragDeltaAz = Math.abs((poseAfterDrag?.cur?.az ?? 0) - (poseBefore?.cur?.az ?? 0));
    const dragDeltaEl = Math.abs((poseAfterDrag?.cur?.el ?? 0) - (poseBefore?.cur?.el ?? 0));

    // 2. ZOOM IN then ZOOM OUT with mouse wheel
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -360);
    await page.waitForTimeout(550);
    const poseAfterZoomIn = await page.evaluate(() => window.__shell.showroom.instance.pose());
    await page.mouse.wheel(0, 360);
    await page.waitForTimeout(550);
    const poseAfterZoomOut = await page.evaluate(() => window.__shell.showroom.instance.pose());

    const distBeforeZoom = poseAfterDrag?.cur?.dist ?? 0;
    const distZoomIn = poseAfterZoomIn?.cur?.dist ?? 0;
    const distZoomOut = poseAfterZoomOut?.cur?.dist ?? 0;
    const zoomInDelta = distBeforeZoom - distZoomIn;
    const zoomOutDelta = distZoomOut - distZoomIn;

    // 3. PICK a 3D suit slot: click 'Front' angle preset first so front suit slots face camera
    await page.evaluate(() => {
      const grp = [...document.querySelectorAll('.livery-sw[aria-label="Angle"] button')];
      const front = grp.find((b) => /^Front$/i.test((b.textContent || '').trim()));
      if (front) front.click();
    });
    await page.waitForTimeout(750);

    const pickTarget = await page.evaluate(() => {
      const inst = window.__shell.showroom.instance;
      const hero = document.querySelector('.livery-hero');
      const r = hero.getBoundingClientRect();
      const candidates = ['suitChest', 'suitChestLower', 'suitAbdomen', 'suitBelt', 'suitLeg', 'suitKnee', 'suitShin'];
      for (const id of candidates) {
        const list = typeof inst.projectSlot === 'function' ? (inst.projectSlot(id) || []) : [];
        const hit = list.find((a) => a && Number.isFinite(a.cx) && Number.isFinite(a.cy) && a.cx > 20 && a.cx < r.width - 20 && a.cy > 60 && a.cy < r.height - 40);
        if (hit) {
          const clientX = r.left + hit.cx;
          const clientY = r.top + hit.cy;
          const probe = typeof inst.pick === 'function' ? inst.pick(clientX, clientY) : null;
          if (!probe || probe.slotId) {
            return {
              slotId: (probe && probe.slotId) || id,
              clientX,
              clientY,
              localX: hit.cx,
              localY: hit.cy,
            };
          }
        }
      }
      return null;
    });

    let pickResult = null;
    if (pickTarget) {
      await page.mouse.click(pickTarget.clientX, pickTarget.clientY);
      await page.waitForTimeout(500);
      pickResult = await page.evaluate(() => {
        const ret = document.querySelector('.livery-reticle');
        const activeRow = document.querySelector('.livery-slot.on');
        const foot = document.querySelector('.livery-hero-foot')?.textContent?.trim() || '';
        const st = window.__shell.showroom.instance.stats();
        return {
          reticleSelected: ret?.dataset?.selected || null,
          reticleVisible: Number(ret?.dataset?.selectedVisible || 0),
          activeRowSlot: activeRow?.dataset?.slot || null,
          footText: foot,
          driverActive: !!st?.driverActive,
          showroomError: st?.error || null,
        };
      });
    }

    const shotAfter = 'livery_driver_02_after_pick.jpg';
    await page.screenshot({ path: path.join(OUT_DIR, shotAfter), type: 'jpeg', quality: 88, animations: 'allow' });

    if (dragDeltaAz < 0.12) reasons.push(`drag_az_too_small=${dragDeltaAz.toFixed(3)}rad`);
    if (zoomInDelta < 0.05) reasons.push(`zoom_in_too_small=${zoomInDelta.toFixed(3)}`);
    if (zoomOutDelta < 0.04) reasons.push(`zoom_out_too_small=${zoomOutDelta.toFixed(3)}`);
    if (!pickTarget) reasons.push('no_projectable_suit_slot_found');
    else if (!pickResult?.reticleSelected && !pickResult?.activeRowSlot) reasons.push('click_pick_did_not_select_slot');
    if (pickResult?.showroomError) reasons.push(`showroom_error=${pickResult.showroomError}`);
    if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
    if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
    if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

    const pass = reasons.length === 0;
    const row = {
      section: 'livery',
      id: 'livery_driver_interactive',
      pass,
      reasons,
      drag: { deltaAzRad: Number(dragDeltaAz.toFixed(3)), deltaElRad: Number(dragDeltaEl.toFixed(3)) },
      zoom: {
        distBefore: Number(distBeforeZoom.toFixed(3)),
        distIn: Number(distZoomIn.toFixed(3)),
        distOut: Number(distZoomOut.toFixed(3)),
        inDelta: Number(zoomInDelta.toFixed(3)),
        outDelta: Number(zoomOutDelta.toFixed(3)),
      },
      pick: { target: pickTarget, result: pickResult },
      shots: [shotInit, shotAfter],
      consoleErrors: col.consoleErrors,
      pageErrors: col.pageErrors,
      failedReqs: col.failedReqs,
    };
    console.log(
      `[livery driver ] ${pass ? 'PASS' : 'FAIL'} | drag dAz=${row.drag.deltaAzRad}rad dEl=${row.drag.deltaElRad}rad ` +
      `| zoom ${row.zoom.distBefore}->${row.zoom.distIn}->${row.zoom.distOut} ` +
      `| pick target=${pickTarget?.slotId || 'none'} selected=${pickResult?.reticleSelected || pickResult?.activeRowSlot || 'none'} (vis=${pickResult?.reticleVisible ?? 0}) ` +
      `| errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
      (reasons.length ? ` | ${reasons.join('; ')}` : '')
    );
    return row;
  } catch (err) {
    const row = {
      section: 'livery', id: 'livery_driver_interactive', pass: false,
      reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
      consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
    };
    console.log(`[livery driver ] FAIL | exception: ${err && err.message ? err.message : err}`);
    return row;
  } finally {
    await ctx.close();
  }
}

// =============================================================================
// SECTION 4: DRIVE AUTOPILOT PIT ENTRY WITH NO PENALTY
// =============================================================================
async function runAutopilotPitEntry(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const reasons = [];

  try {
    await loadSaveIntoPage(page, baseUrl, { driveMode: true, dryWeather: true, nav: 'weekend' });
    await page.waitForSelector('[data-drive-choice="1"]', { timeout: 15000 });
    await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
    await page.waitForTimeout(200);
    await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();

    await page.waitForFunction(
      () => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready === true && window.__fm.world && window.__fm.view),
      null,
      { timeout: 120000 }
    );
    await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 15000 });
    await page.waitForTimeout(400);

    // Enable autopilot, set chase cam for clear pit visuals, start race
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
      const ch = document.querySelector('.rc-cams button[data-cam="chase"]');
      if (ch && !ch.disabled) ch.click();
      else if (fm.view?.setCamera) fm.view.setCamera('chase');
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (fm.api?.start) fm.api.start();
    });

    await page.waitForFunction(() => {
      const fm = window.__fm;
      return !!(fm?.world?.body && !fm.waiting && fm.world.phase === 'racing' && (fm.world.body.speed || 0) > 14);
    }, null, { timeout: 35000 });

    const startMeta = await page.evaluate(() => {
      const fm = window.__fm;
      const b = fm.world.body;
      const pit = fm.world.pit;
      return {
        circuit: fm.config?.circuitId || null,
        driverId: b.id,
        startComp: b.tyres?.compound || 'M',
        pathLen: fm.world.path?.length || 4259,
        pitLimitKmh: Math.round(((pit?.limit ?? fm.world.path?.pit?.limit ?? 22.222)) * 3.6),
      };
    });

    let pitRequested = false;
    let pitEntered = false;
    let pitStopped = false;
    let pitCompleted = false;
    let manualSeen = false;
    let entrySpeedKmh = null;
    let maxLaneSpeedKmh = 0;
    let maxPenaltySeen = 0;
    let maxPenRemSeen = 0;
    let endComp = startMeta.startComp;
    let stopsAtEnd = 0;
    let shotEntry = null;
    let shotStop = null;
    let crewInfo = null;
    const deadline = Date.now() + 200000;

    while (Date.now() < deadline) {
      const st = await page.evaluate(({ pitRequested, pathLen }) => {
        const fm = window.__fm;
        if (!fm || !fm.world || !fm.world.body) return { gone: true };
        const b = fm.world.body;
        const pit = fm.world.pit;
        const s = b.s ?? 0;
        const frac = (((s % pathLen) + pathLen) % pathLen) / pathLen;

        let didReq = pitRequested;
        if (!pitRequested && frac > 0.15 && frac < 0.78 && !pit?.requested) {
          const cur = b.tyres?.compound || 'M';
          const next = cur === 'M' ? 'S' : 'M';
          fm.api.command({ type: 'box', driverId: b.id, compound: next, when: 'now' });
          didReq = true;
        }

        const speedKmh = (b.speed || 0) * 3.6;
        return {
          gone: false,
          manual: !!fm.manual,
          didReq,
          pitReq: !!(pit && pit.requested),
          inPit: !!(pit && pit.active),
          phase: (pit && pit.phase) || '',
          speedKmh,
          penalty: b.penalty || 0,
          penTotal: b.penTotal || 0,
          penRem: pit?.penaltyRemaining || 0,
          stops: b.stops || 0,
          compound: b.tyres?.compound || '',
          out: !!b.out,
        };
      }, { pitRequested, pathLen: startMeta.pathLen });

      if (st.gone || st.out) break;
      if (st.manual) manualSeen = true;
      if (st.didReq || st.pitReq) pitRequested = true;
      if (st.penalty > maxPenaltySeen) maxPenaltySeen = st.penalty;
      if (st.penTotal > maxPenaltySeen) maxPenaltySeen = st.penTotal;
      if (st.penRem > maxPenRemSeen) maxPenRemSeen = st.penRem;

      if (st.inPit) {
        pitEntered = true;
        if (st.phase === 'in') {
          if (entrySpeedKmh === null) entrySpeedKmh = Number(st.speedKmh.toFixed(1));
          if (st.speedKmh > maxLaneSpeedKmh) maxLaneSpeedKmh = Number(st.speedKmh.toFixed(1));
          if (!shotEntry) {
            shotEntry = 'pit_01_entry.jpg';
            await page.screenshot({ path: path.join(OUT_DIR, shotEntry), type: 'jpeg', quality: 88, animations: 'allow' });
          }
        }
        if (st.phase === 'stop') {
          pitStopped = true;
          if (!shotStop) {
            await page.waitForTimeout(450);
            crewInfo = await page.evaluate(() => {
              const cr = window.__fm?.view?.crew;
              if (!cr) return { present: false };
              let visMeshes = 0;
              if (cr.group) {
                cr.group.traverse((o) => {
                  if (!o.isMesh && !o.isSkinnedMesh) return;
                  let cur = o; while (cur) { if (cur.visible === false) return; cur = cur.parent; }
                  visMeshes++;
                });
              }
              return { present: true, visMeshes, stats: cr.stats || null };
            });
            shotStop = 'pit_02_stop.jpg';
            await page.screenshot({ path: path.join(OUT_DIR, shotStop), type: 'jpeg', quality: 88, animations: 'allow' });
          }
        }
      }

      if (pitEntered && !st.inPit && (st.stops >= 1 || st.speedKmh > 65)) {
        pitCompleted = true;
        endComp = st.compound;
        stopsAtEnd = st.stops;
        break;
      }
      await page.waitForTimeout(st.inPit || st.pitReq ? 100 : 350);
    }

    const finEvents = await page.evaluate(() => {
      const fm = window.__fm;
      const b = fm?.world?.body;
      const evs = fm?.world?.career?.events || [];
      const penEvents = evs.filter((e) => e.type === 'penalty' || /speeding|penalty/i.test(e.text || ''));
      return {
        penalty: b?.penalty || 0,
        penTotal: b?.penTotal || 0,
        penEvents: penEvents.map((e) => e.text || JSON.stringify(e)),
      };
    });

    if (manualSeen) reasons.push('manual_mode_detected');
    if (!pitRequested) reasons.push('pit_not_requested');
    if (!pitEntered) reasons.push('pit_not_entered');
    if (!pitStopped) reasons.push('pit_stop_phase_not_reached');
    if (!pitCompleted) reasons.push('pit_did_not_complete');
    if (stopsAtEnd < 1) reasons.push(`stops=${stopsAtEnd}<1`);
    if (endComp === startMeta.startComp) reasons.push(`compound_unchanged=${endComp}`);
    if (maxPenaltySeen > 0 || finEvents.penTotal > 0 || maxPenRemSeen > 0 || finEvents.penEvents.length > 0) {
      reasons.push(`pit_penalty_incurred(penTotal=${finEvents.penTotal}s,maxPen=${maxPenaltySeen}s,penRem=${maxPenRemSeen}s,events=${finEvents.penEvents.join(' | ')})`);
    }
    if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
    if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
    if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

    const pass = reasons.length === 0;
    const row = {
      section: 'pit',
      id: 'drive_autopilot_pit_entry',
      circuit: startMeta.circuit,
      pass,
      reasons,
      pitLimitKmh: startMeta.pitLimitKmh,
      entrySpeedKmh,
      maxLaneSpeedKmh,
      compoundChange: `${startMeta.startComp}->${endComp}`,
      stopsAtEnd,
      penTotalS: finEvents.penTotal,
      maxPenaltySeenS: maxPenaltySeen,
      penaltyEvents: finEvents.penEvents,
      crewInfo,
      shots: [shotEntry, shotStop].filter(Boolean),
      consoleErrors: col.consoleErrors,
      pageErrors: col.pageErrors,
      failedReqs: col.failedReqs,
    };
    console.log(
      `[pit autopilot ] ${pass ? 'PASS' : 'FAIL'} | ${startMeta.circuit} limit=${startMeta.pitLimitKmh}km/h entry=${entrySpeedKmh}km/h maxLane=${maxLaneSpeedKmh}km/h ` +
      `| ${row.compoundChange} stops=${stopsAtEnd} crew=${crewInfo?.present ? `vis=${crewInfo.visMeshes}` : 'none'} penTotal=${finEvents.penTotal}s penEvents=${finEvents.penEvents.length} ` +
      `| errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
      (reasons.length ? ` | ${reasons.join('; ')}` : '')
    );
    return row;
  } catch (err) {
    const row = {
      section: 'pit', id: 'drive_autopilot_pit_entry', pass: false,
      reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
      consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
    };
    console.log(`[pit autopilot ] FAIL | exception: ${err && err.message ? err.message : err}`);
    return row;
  } finally {
    await ctx.close();
  }
}

// =============================================================================
// SECTION 5: STREET-CIRCUIT 10 TV CAMERA CUTS VISUAL AUDIT
// =============================================================================
async function runTvCutsCircuit(browser, baseUrl, target, targetCuts = 10) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const reasons = [];

  try {
    await loadSaveIntoPage(page, baseUrl, { query: '?q=high', driveMode: false, targetCircuit: target, dryWeather: true, nav: 'weekend' });
    await page.waitForSelector('.wk-head, .wk-act, .page, button', { timeout: 15000 });
    await page.waitForTimeout(300);

    const clicked = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.wk-ses, .wk-item')];
      for (const el of items) {
        if (/^Race\b/i.test((el.textContent || '').trim())) { el.click(); break; }
      }
      const btns = [...document.querySelectorAll('.wk-ses-actions button, button')];
      const go = btns.find((b) => !b.disabled && /^(Watch|Play|Start race|Go to race)$/i.test((b.textContent || '').trim()));
      if (go) { go.click(); return (go.textContent || '').trim(); }
      return null;
    });
    if (!clicked) throw new Error('no Watch/Play button found');
    const tBoot0 = Date.now();

    await page.waitForFunction(
      () => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready === true && window.__fm.race && window.__fm.view && !window.__fm.view.flat),
      null,
      { timeout: 90000 }
    );
    const bootMs = Date.now() - tBoot0;
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('tv');
      else if (fm.view?.setCamera) fm.view.setCamera('tv');
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (fm.api?.start) fm.api.start();
    });
    await page.waitForFunction(() => {
      const fm = window.__fm;
      const s = fm?.race?.snapshot?.();
      return !!(s && s.phase === 'racing' && !s.waiting);
    }, null, { timeout: 35000 });

    // Run at configured speed (default 2x; pass --tvcuts-speed 4 --tvcuts-n 15 for full-lap sweep)
    await page.evaluate((spd) => {
      const fm = window.__fm;
      if (fm.api?.setSpeed) fm.api.setSpeed(spd);
      if (fm.api?.camera) fm.api.camera('tv');
    }, TVCUTS_SPEED);

    const cuts = [];
    const imgPaths = [];
    const labels = [];
    const tickMix = {};
    const cutMix = {};
    let lastCamPos = null;
    let lastShotKey = null;
    let lastShotType = null;
    const deadline = Date.now() + 95000;

    while (cuts.length < targetCuts && Date.now() < deadline) {
      const st = await page.evaluate(() => {
        const fm = window.__fm;
        const v = fm?.view;
        const c = v?.camera3d;
        const snap = fm?.race?.snapshot?.();
        const sh = v?.shot || v?.stats?.()?.shot || null;
        const stType = typeof sh === 'string' ? sh : (sh?.type || sh?.kind || null);
        const idx = (sh && typeof sh === 'object') ? (sh.index ?? sh.camIdx ?? sh.id ?? null) : null;
        return {
          t: Number((snap?.t || 0).toFixed(1)),
          lap: snap?.lap || 0,
          shotType: stType,
          shotIdx: idx,
          fov: c ? Number((c.fov || 0).toFixed(1)) : null,
          pos: c ? [Number(c.position.x.toFixed(1)), Number(c.position.y.toFixed(1)), Number(c.position.z.toFixed(1))] : null,
        };
      });

      const tk = st.shotType || 'unknown';
      tickMix[tk] = (tickMix[tk] || 0) + 1;

      if (st.pos) {
        const dist = lastCamPos
          ? Math.hypot(st.pos[0] - lastCamPos[0], st.pos[1] - lastCamPos[1], st.pos[2] - lastCamPos[2])
          : 999;
        const shotKey = (tk === 'heli' || tk === 'chase' || tk === 'onboard')
          ? tk
          : (st.shotIdx != null ? `${tk}:idx:${st.shotIdx}` : `${tk}:${Math.round(st.pos[0] / 8)},${Math.round(st.pos[2] / 8)}`);
        if ((dist > 8.0 || tk !== lastShotType) && shotKey !== lastShotKey) {
          // Let cut settle 300ms then capture
          await page.waitForTimeout(300);
          const st2 = await page.evaluate(() => {
            const fm = window.__fm;
            const v = fm?.view;
            const c = v?.camera3d;
            const snap = fm?.race?.snapshot?.();
            const fid = v?.focusId || snap?.focus || null;
            const fcar = snap?.cars?.find((x) => x.id === fid || x.driverId === fid) || snap?.cars?.[0] || null;
            const sh = v?.shot || v?.stats?.()?.shot || null;
            return {
              t: Number((snap?.t || 0).toFixed(1)),
              lap: snap?.lap || 0,
              focusId: fid,
              focusS: fcar && fcar.s != null ? Math.round(fcar.s) : null,
              shotInfo: typeof sh === 'string' ? sh : (sh ? { type: sh.type || sh.kind || null, id: sh.id ?? sh.index ?? sh.camIdx ?? null, name: sh.name || null, standIn: !!sh.standIn } : null),
              fov: c ? Number((c.fov || 0).toFixed(1)) : null,
              pos: c ? [Number(c.position.x.toFixed(1)), Number(c.position.y.toFixed(1)), Number(c.position.z.toFixed(1))] : null,
            };
          });
          const actualType = (typeof st2.shotInfo === 'string' ? st2.shotInfo : st2.shotInfo?.type) || tk;
          cutMix[actualType] = (cutMix[actualType] || 0) + 1;
          const num = cuts.length + 1;
          const p = path.join(OUT_DIR, `tvcut_${target.id}_${String(num).padStart(2, '0')}.jpg`);
          await page.screenshot({ path: p, type: 'jpeg', quality: 86, animations: 'allow' });
          cuts.push({ cut: num, ...st2, shotType: actualType, shotIdx: st.shotIdx });
          imgPaths.push(p);
          labels.push(`#${num} ${target.id} [${actualType}] t=${st2.t}s s=${st2.focusS ?? '?'} fov=${st2.fov} pos=(${st2.pos?.join(',')})`);
          lastCamPos = st2.pos || st.pos;
          lastShotKey = shotKey;
          lastShotType = actualType;
        }
      }
      await page.waitForTimeout(160);
    }

    // Also verify explicit heli mode renders as heli (not chase failover)
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.setSpeed) fm.api.setSpeed(1);
      if (fm.api?.camera) fm.api.camera('heli');
    });
    await page.waitForTimeout(450);
    const heliCheck = await page.evaluate(() => {
      const v = window.__fm?.view;
      const sh = v?.shot || v?.stats?.()?.shot || null;
      return {
        cam: v?.camera || null,
        shotType: typeof sh === 'string' ? sh : (sh?.type || sh?.kind || null),
        standIn: !!(sh && typeof sh === 'object' && sh.standIn),
      };
    });

    let sheetFile = null;
    if (imgPaths.length > 0) {
      sheetFile = `tvcuts_${target.id}.jpg`;
      const sheetPath = path.join(OUT_DIR, sheetFile);
      const py = `
import sys, json
from PIL import Image, ImageDraw
paths = json.loads(sys.argv[1])
labels = json.loads(sys.argv[2])
outp = sys.argv[3]
cols = 3 if len(paths) > 10 else 2
tw, th, bar = (480, 270, 22) if cols == 3 else (640, 360, 24)
rows = (len(paths) + cols - 1) // cols
canvas = Image.new('RGB', (cols * tw, rows * (th + bar)), (14, 16, 22))
draw = ImageDraw.Draw(canvas)
for i, p in enumerate(paths):
    im = Image.open(p).convert('RGB').resize((tw, th), Image.LANCZOS)
    r, c = divmod(i, cols)
    x0, y0 = c * tw, r * (th + bar)
    draw.rectangle([x0, y0, x0 + tw, y0 + bar], fill=(20, 24, 34))
    draw.text((x0 + 8, y0 + 5), labels[i][:86], fill=(240, 244, 250))
    canvas.paste(im, (x0, y0 + bar))
canvas.save(outp, quality=88)
`;
      execFileSync('python3', ['-c', py, JSON.stringify(imgPaths), JSON.stringify(labels), sheetPath]);
      // Clean up single tiles so pulls stay fast and compact
      for (const p of imgPaths) { try { fs.unlinkSync(p); } catch {} }
    }

    const minFov = cuts.length ? Math.min(...cuts.map((c) => c.fov || 999)) : null;
    const maxFov = cuts.length ? Math.max(...cuts.map((c) => c.fov || 0)) : null;
    if (cuts.length < targetCuts) reasons.push(`only_${cuts.length}_of_${targetCuts}_tv_cuts`);
    if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
    if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
    if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

    const pass = reasons.length === 0;
    const row = {
      section: 'tvcuts',
      id: target.id,
      pass,
      reasons,
      bootMs,
      cutsCount: cuts.length,
      cutMix,
      tickMix,
      heliCheck,
      minFov,
      maxFov,
      sheetFile,
      cuts,
      consoleErrors: col.consoleErrors,
      pageErrors: col.pageErrors,
      failedReqs: col.failedReqs,
    };
    console.log(
      `[tvcuts ${target.id.padEnd(11)}] ${pass ? 'PASS' : 'FAIL'} | cuts=${cuts.length}/${targetCuts} boot=${bootMs}ms ` +
      `cutMix=${JSON.stringify(cutMix)} tickMix=${JSON.stringify(tickMix)} heli=${heliCheck.shotType}${heliCheck.standIn ? '(standIn)' : ''} ` +
      `fov=${minFov}..${maxFov} | sheet=${sheetFile} | errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
      (reasons.length ? ` | ${reasons.join('; ')}` : '')
    );
    return row;
  } catch (err) {
    const row = {
      section: 'tvcuts', id: target.id, pass: false,
      reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
      consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
    };
    console.log(`[tvcuts ${target.id.padEnd(11)}] FAIL | exception: ${err && err.message ? err.message : err}`);
    return row;
  } finally {
    await ctx.close();
  }
}

// =============================================================================
// SECTION 6: PRACTICE SESSION START & TIME TRIAL START IN DRIVE
// =============================================================================
async function runDriveSessions(browser, baseUrl) {
  const out = [];

  // 6a. Practice session start in Drive (from weekend.json where Practice is ready)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const col = attachCollectors(page);
    const reasons = [];
    await page.addInitScript(() => {
      const probe = { linksBeforeReady: 0, linksAfterReady: 0 };
      window.__qaGlProbe = probe;
      function wrap(proto) {
        if (!proto || proto.__qaWrapped) return;
        proto.__qaWrapped = true;
        const origLink = proto.linkProgram;
        if (typeof origLink === 'function') {
          proto.linkProgram = function wrappedLinkProgram() {
            const fm = window.__fm;
            if (fm && fm.mode === 'drive' && fm.ready === true) probe.linksAfterReady += 1;
            else probe.linksBeforeReady += 1;
            return origLink.apply(this, arguments);
          };
        }
      }
      if (typeof WebGL2RenderingContext !== 'undefined') wrap(WebGL2RenderingContext.prototype);
      if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
    });
    try {
      await loadSaveIntoPage(page, baseUrl, {
        query: '?q=high',
        fixtureName: 'weekend.json',
        driveMode: true,
        dryWeather: true,
        nav: 'weekend',
      });
      await page.waitForSelector('[data-drive-choice="1"]', { timeout: 15000 });
      await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
      await page.waitForTimeout(200);
      await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();

      await page.waitForFunction(
        () => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready === true && window.__fm.world && window.__fm.view),
        null,
        { timeout: 120000 }
      );
      await page.waitForTimeout(400);

      // Send car out of practice garage & enable autopilot
      await page.evaluate(() => {
        const fm = window.__fm;
        if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
        const go = document.querySelector('.rc-grid-go');
        if (go) go.click();
        else if (fm.api?.start) fm.api.start();
        const b = fm.world?.body;
        if (fm.api?.command && b) {
          fm.api.command({ type: 'sendOut', driverId: b.id, compound: 'M', programme: 'track', fuelLaps: 10 });
        }
      });

      let maxSpeedKmh = 0;
      const tStart = Date.now();
      while (Date.now() - tStart < 14000) {
        const sp = await page.evaluate(() => Math.round(((window.__fm?.world?.body?.speed) || 0) * 3.6));
        if (sp > maxSpeedKmh) maxSpeedKmh = sp;
        await page.waitForTimeout(300);
      }

      const shotFile = 'session_practice.jpg';
      await page.screenshot({ path: path.join(OUT_DIR, shotFile), type: 'jpeg', quality: 88, animations: 'allow' });
      const fin = await page.evaluate(() => {
        const fm = window.__fm;
        const b = fm?.world?.body;
        return {
          mode: fm?.mode || null,
          type: fm?.config?.type || fm?.world?.mode || null,
          circuit: fm?.config?.circuitId || null,
          speedKmh: Math.round((b?.speed || 0) * 3.6),
          practiceExit: !!fm?.world?.practiceExitActive,
          glProbe: window.__qaGlProbe || null,
        };
      });

      if (fin.type !== 'practice') reasons.push(`not_practice:${fin.type}`);
      if (maxSpeedKmh < 20) reasons.push(`practice_car_did_not_move(max=${maxSpeedKmh}kmh)`);
      if ((fin.glProbe?.linksAfterReady || 0) > 0) reasons.push(`linksAfterReady=${fin.glProbe.linksAfterReady}`);
      if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
      if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
      if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

      const pass = reasons.length === 0;
      const row = {
        section: 'sessions', id: 'drive_practice_start', pass, reasons,
        circuit: fin.circuit, type: fin.type, maxSpeedKmh, glProbe: fin.glProbe, shotFile,
        consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
      };
      console.log(
        `[session practice ] ${pass ? 'PASS' : 'FAIL'} | ${fin.circuit} type=${fin.type} maxSpd=${maxSpeedKmh}km/h ` +
        `linksAfterReady=${fin.glProbe?.linksAfterReady ?? 'n/a'} | errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
        (reasons.length ? ` | ${reasons.join('; ')}` : '')
      );
      out.push(row);
    } catch (err) {
      const row = {
        section: 'sessions', id: 'drive_practice_start', pass: false,
        reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
        consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
      };
      console.log(`[session practice ] FAIL | exception: ${err && err.message ? err.message : err}`);
      out.push(row);
    } finally {
      await ctx.close();
    }
  }

  // 6b. Time trial start in Drive (Title screen -> Time trial -> Start time trial)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const col = attachCollectors(page);
    const reasons = [];
    await page.addInitScript(() => {
      const probe = { linksBeforeReady: 0, linksAfterReady: 0 };
      window.__qaGlProbe = probe;
      function wrap(proto) {
        if (!proto || proto.__qaWrapped) return;
        proto.__qaWrapped = true;
        const origLink = proto.linkProgram;
        if (typeof origLink === 'function') {
          proto.linkProgram = function wrappedLinkProgram() {
            const d = window.__drive;
            if (d && d.running === true && d.world && d.view) probe.linksAfterReady += 1;
            else probe.linksBeforeReady += 1;
            return origLink.apply(this, arguments);
          };
        }
      }
      if (typeof WebGL2RenderingContext !== 'undefined') wrap(WebGL2RenderingContext.prototype);
      if (typeof WebGLRenderingContext !== 'undefined') wrap(WebGLRenderingContext.prototype);
    });
    try {
      await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 35000 });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 35000 });
      await page.waitForTimeout(300);

      await page.locator('button', { hasText: /^Time trial$/i }).first().click();
      await page.waitForSelector('button:has-text("Start time trial")', { timeout: 10000 });
      await Promise.all([
        page.waitForURL(/drive\.html/i, { timeout: 30000 }),
        page.locator('button', { hasText: /^Start time trial$/i }).click(),
      ]);

      await page.waitForFunction(
        () => !!(window.__drive && window.__drive.world && window.__drive.view && window.__drive.running === true),
        null,
        { timeout: 120000 }
      );
      await page.waitForTimeout(300);
      await page.evaluate(() => {
        if (window.__drive) window.__drive.auto = true;
        const go = document.querySelector('.rc-grid-go');
        if (go) go.click();
        else if (window.__drive?.world?.startRace) window.__drive.world.startRace();
      });

      let maxSpeedKmh = 0;
      const tStart = Date.now();
      while (Date.now() - tStart < 12000) {
        const sp = await page.evaluate(() => Math.round(((window.__drive?.world?.body?.speed) || 0) * 3.6));
        if (sp > maxSpeedKmh) maxSpeedKmh = sp;
        await page.waitForTimeout(300);
      }

      const shotFile = 'session_timetrial.jpg';
      await page.screenshot({ path: path.join(OUT_DIR, shotFile), type: 'jpeg', quality: 88, animations: 'allow' });
      const fin = await page.evaluate(() => {
        const d = window.__drive;
        const w = d?.world;
        return {
          mode: w?.mode || null,
          circuit: w?.track?.circuit?.id || null,
          speedKmh: Math.round((w?.body?.speed || 0) * 3.6),
          frames: d?.frame || 0,
          glProbe: window.__qaGlProbe || null,
        };
      });

      if (fin.mode !== 'trial') reasons.push(`not_trial:${fin.mode}`);
      if (maxSpeedKmh < 40) reasons.push(`trial_car_did_not_move(max=${maxSpeedKmh}kmh)`);
      if ((fin.glProbe?.linksAfterReady || 0) > 0) reasons.push(`linksAfterReady=${fin.glProbe.linksAfterReady}`);
      if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
      if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
      if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

      const pass = reasons.length === 0;
      const row = {
        section: 'sessions', id: 'drive_timetrial_start', pass, reasons,
        circuit: fin.circuit, mode: fin.mode, maxSpeedKmh, frames: fin.frames, glProbe: fin.glProbe, shotFile,
        consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
      };
      console.log(
        `[session trial    ] ${pass ? 'PASS' : 'FAIL'} | ${fin.circuit} mode=${fin.mode} maxSpd=${maxSpeedKmh}km/h ` +
        `linksAfterReady=${fin.glProbe?.linksAfterReady ?? 'n/a'} | errs=${col.consoleErrors.length}/${col.pageErrors.length}/${col.failedReqs.length}` +
        (reasons.length ? ` | ${reasons.join('; ')}` : '')
      );
      out.push(row);
    } catch (err) {
      const row = {
        section: 'sessions', id: 'drive_timetrial_start', pass: false,
        reasons: [`exception: ${err && err.message ? err.message : String(err)}`],
        consoleErrors: col.consoleErrors, pageErrors: col.pageErrors, failedReqs: col.failedReqs,
      };
      console.log(`[session trial    ] FAIL | exception: ${err && err.message ? err.message : err}`);
      out.push(row);
    } finally {
      await ctx.close();
    }
  }

  return out;
}

// =============================================================================
// MAIN
// =============================================================================
async function main() {
  const srv = EXT_URL ? null : await startServer();
  const baseUrl = EXT_URL || srv.url;
  const browser = await chromium.launch(makeLaunchOpts());
  const report = {
    createdAt: new Date().toISOString(),
    baseUrl,
    watchDurSec: WATCH_DUR_S,
    watchTier: WATCH_TIER || 'default',
    sections: [...ONLY_SECTIONS],
    watch: [],
    tvcuts: [],
    drive: [],
    livery: null,
    pit: null,
    sessions: [],
  };

  try {
    console.log(`=== QA Gate (REAL rAF, baseUrl=${baseUrl}, q=${WATCH_TIER || 'default'}, out=${path.relative(ROOT, OUT_DIR)}) ===`);

    if (ONLY_SECTIONS.has('watch')) {
      const list = ONLY_CIRCUITS.length
        ? ONLY_CIRCUITS.map((id) => WATCH_CIRCUITS.find((c) => c.id === id)).filter(Boolean)
        : WATCH_CIRCUITS.filter((c) => c.def);
      for (const c of list) {
        report.watch.push(await runWatchCircuit(browser, baseUrl, c));
      }
    }

    if (ONLY_SECTIONS.has('tvcuts')) {
      const ids = ONLY_CIRCUITS.length ? ONLY_CIRCUITS : ['las-vegas', 'monaco', 'baku', 'jeddah'];
      const list = ids.map((id) => WATCH_CIRCUITS.find((c) => c.id === id)).filter(Boolean);
      for (const c of list) {
        report.tvcuts.push(await runTvCutsCircuit(browser, baseUrl, c, TVCUTS_N));
      }
    }

    if (ONLY_SECTIONS.has('drive')) {
      const dlist = ONLY_DRIVE_IDS.length
        ? DRIVE_RUNS.filter((s) => ONLY_DRIVE_IDS.includes(s.id.toLowerCase()))
        : DRIVE_RUNS;
      for (const spec of dlist) {
        report.drive.push(await runDriveLap(browser, baseUrl, spec));
      }
    }

    if (ONLY_SECTIONS.has('livery')) {
      report.livery = await runLiveryDriverView(browser, baseUrl);
    }

    if (ONLY_SECTIONS.has('pit')) {
      report.pit = await runAutopilotPitEntry(browser, baseUrl);
    }

    if (ONLY_SECTIONS.has('sessions')) {
      report.sessions = await runDriveSessions(browser, baseUrl);
    }
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const allItems = [
    ...report.watch,
    ...report.tvcuts,
    ...report.drive,
    ...(report.livery ? [report.livery] : []),
    ...(report.pit ? [report.pit] : []),
    ...report.sessions,
  ];
  const passed = allItems.filter((x) => x.pass).length;
  report.summary = { passed, total: allItems.length, allPass: passed === allItems.length && allItems.length > 0 };

  const jsonPath = path.join(OUT_DIR, 'report.json');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

  console.log(`\n=== Candidate 12 Gate Summary: ${passed}/${allItems.length} PASS -> ${path.relative(ROOT, jsonPath)} ===`);
  process.exit(report.summary.allPass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
