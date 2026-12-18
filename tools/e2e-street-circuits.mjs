#!/usr/bin/env node
// Candidate 9 Street-Circuit Watched Race QA Gate (REAL requestAnimationFrame ONLY).
// Runs a 60s watched race at 1x on Monaco, Jeddah, Baku, Marina Bay, and Las Vegas.
// Records real rAF FPS, frame pacing, console/page/network errors, and captures
// one TV camera JPEG + one Heli camera JPEG per circuit.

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

const ROOT = process.cwd();
const args = process.argv.slice(2);
const arg = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};

const OUT_DIR = path.resolve(ROOT, arg('--out', 'out/qa/cand9_street'));
const DUR_SEC = Number(arg('--dur', '60'));
const ONLY = arg('--only', '').split(',').map((s) => s.trim()).filter(Boolean);
const FIXTURE = arg('--fixture', 'mixed-weekend-race.json');
const EXT_URL = arg('--url', '').replace(/\/+$/, '');

const CIRCUITS = [
  { id: 'monaco',     name: 'Monaco Grand Prix',        cc: 'mc', laps: 78 },
  { id: 'jeddah',     name: 'Saudi Arabian Grand Prix', cc: 'sa', laps: 50 },
  { id: 'baku',       name: 'Azerbaijan Grand Prix',    cc: 'az', laps: 51 },
  { id: 'marina-bay', name: 'Singapore Grand Prix',     cc: 'sg', laps: 62 },
  { id: 'las-vegas',  name: 'Las Vegas Grand Prix',     cc: 'us', laps: 50 },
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

async function runCircuit(browser, baseUrl, target) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const col = attachCollectors(page);
  const reasons = [];

  try {
    const fixtureData = JSON.parse(fs.readFileSync(path.join(ROOT, 'dev', 'fixtures', FIXTURE), 'utf8'));
    await page.goto(baseUrl + '/index.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__ready === true && !!(window.__game && window.__shell), { timeout: 30000 });

    const loaded = await page.evaluate(async ({ fixtureData, target }) => {
      let st = fixtureData;
      if (window.__game.game && typeof window.__game.game.migrate === 'function') {
        st = window.__game.game.migrate(st);
      }
      st.settings = st.settings || {};
      st.settings.autosave = false;
      st.settings.sound = false;
      st.settings.driveMode = false;
      st.settings.speed = 1;

      // Force dry weather so circuit surroundings / landmarks / floodlights / crowd are clearly visible
      if (st.weekend && st.weekend.weather) {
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

      // Point active weekend round to target street circuit (reuse real round if on calendar, else patch entry)
      const cal = st.calendar || [];
      const existing = cal.find((r) => r.circuit === target.id);
      if (existing) {
        st.round = existing.round;
        st.weekend.round = existing.round;
      } else {
        const entry = cal.find((r) => r.round === st.weekend.round) || cal[0];
        if (!entry) throw new Error('no calendar entry');
        entry.circuit = target.id;
        entry.id = target.id;
        entry.name = target.name;
        entry.official = `Formula 1 ${target.name} 2026`;
        entry.cc = target.cc;
        entry.laps = target.laps;
      }

      window.__game.career.begin(st);
      window.__shell.nav('weekend');
      return { round: st.weekend.round, circuit: target.id };
    }, { fixtureData, target });

    await page.waitForSelector('.wk-head, .wk-act, .page, button', { timeout: 15000 });
    await page.waitForTimeout(300);

    // Click Race row then Watch / Play on the active Race session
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

    // Wait for Watch session 3D view ready
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view && window.__fm.race), { timeout: 90000 });
    await page.waitForSelector('.rc-root', { timeout: 15000 });
    await page.waitForTimeout(400);

    // Ensure 1x speed and click Race start ("Lights out" / ".rc-grid-go")
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.setSpeed) fm.api.setSpeed(1);
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (fm.api?.start) fm.api.start();
    });

    // Wait until cars are actually rolling off the grid (real rAF, ZERO advanceTime)
    await page.waitForFunction(() => {
      const fm = window.__fm;
      if (!fm || !fm.race) return false;
      const snap = fm.race.snapshot();
      return !!(snap && snap.phase === 'racing' && (snap.t || 0) > 1.5);
    }, { timeout: 35000 });

    // Start real-rAF frame-time sampler in page
    await page.evaluate(() => {
      const sampler = {
        active: true,
        startMs: performance.now(),
        lastMs: 0,
        dts: [],
        frames: 0,
      };
      window.__qaStreetSampler = sampler;
      function tick(now) {
        if (!sampler.active) return;
        if (sampler.lastMs > 0) {
          sampler.dts.push(now - sampler.lastMs);
        }
        sampler.lastMs = now;
        sampler.frames += 1;
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });

    const t0 = Date.now();

    // Ensure TV camera active, let race progress ~22s real time into scenic lap section, capture TV frame
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('tv');
      else if (fm.view?.setCamera) fm.view.setCamera('tv');
    });
    await page.waitForTimeout(Math.round(Math.min(22000, DUR_SEC * 1000 * 0.38)));

    const tvState = await page.evaluate(() => {
      const fm = window.__fm;
      const snap = fm.race?.snapshot ? fm.race.snapshot() : null;
      const st = fm.view?.stats ? fm.view.stats() : null;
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
          pixelRatio: st.pixelRatio, night: st.look?.night ?? null,
        } : null,
      };
    });
    const tvFile = `${target.id}_tv.jpg`;
    await page.screenshot({ path: path.join(OUT_DIR, tvFile), type: 'jpeg', quality: 88, animations: 'allow' });

    // Switch to Heli camera, wait ~14s real time, capture Heli frame
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('heli');
      else if (fm.view?.setCamera) fm.view.setCamera('heli');
    });
    await page.waitForTimeout(Math.round(Math.min(14000, DUR_SEC * 1000 * 0.25)));

    const heliState = await page.evaluate(() => {
      const fm = window.__fm;
      const snap = fm.race?.snapshot ? fm.race.snapshot() : null;
      const st = fm.view?.stats ? fm.view.stats() : null;
      return {
        circuit: fm.config?.circuitId || null,
        camera: fm.view?.camera || st?.camera || null,
        shot: st?.shot || null,
        speed: fm.speed,
        raceTime: Number((snap?.t || 0).toFixed(2)),
        lap: snap?.lap || 0,
        stats: st ? {
          fps: st.fps, calls: st.calls, tris: st.triangles, tier: st.tier,
          pixelRatio: st.pixelRatio, night: st.look?.night ?? null,
        } : null,
      };
    });
    const heliFile = `${target.id}_heli.jpg`;
    await page.screenshot({ path: path.join(OUT_DIR, heliFile), type: 'jpeg', quality: 88, animations: 'allow' });

    // Switch back to TV and wait until full 60s real-time window completes
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.api?.camera) fm.api.camera('tv');
      else if (fm.view?.setCamera) fm.view.setCamera('tv');
    });
    const remainingMs = Math.max(0, DUR_SEC * 1000 - (Date.now() - t0));
    if (remainingMs > 0) await page.waitForTimeout(remainingMs);

    const sample = await page.evaluate(() => {
      const s = window.__qaStreetSampler;
      s.active = false;
      const elapsedSec = (performance.now() - s.startMs) / 1000;
      const fm = window.__fm;
      const snap = fm.race?.snapshot ? fm.race.snapshot() : null;
      const pl = fm.view?.track?.place || null;
      return {
        elapsedSec,
        frames: s.frames,
        dts: s.dts,
        circuit: fm.config?.circuitId || null,
        raceTimeEnd: snap?.t || 0,
        phase: snap?.phase || '',
        flat: !!(fm.view && fm.view.flat),
        place: pl ? { id: pl.id, tris: pl.stats?.tris ?? null, calls: pl.stats?.calls ?? null } : null,
      };
    });

    const dts = sample.dts || [];
    const avgDtMs = dts.length ? dts.reduce((a, b) => a + b, 0) / dts.length : 0;
    const avgFps = sample.elapsedSec > 0 ? sample.frames / sample.elapsedSec : 0;
    const p50Dt = quantile(dts, 0.5);
    const p95Dt = quantile(dts, 0.95);
    const maxDt = dts.length ? Math.max(...dts) : 0;
    const p95Fps = p95Dt > 0 ? 1000 / p95Dt : 0;

    if (sample.circuit !== target.id) reasons.push(`circuit_mismatch:${sample.circuit}!=${target.id}`);
    if (sample.flat) reasons.push('fell_back_to_2d_flat_view');
    if (!sample.place || sample.place.id !== target.id) reasons.push(`place_not_loaded:${sample.place?.id || 'null'}`);
    if (sample.elapsedSec < DUR_SEC * 0.95) reasons.push(`short_wall_run:${sample.elapsedSec.toFixed(1)}s`);
    if (sample.raceTimeEnd < 40) reasons.push(`race_did_not_advance:${sample.raceTimeEnd.toFixed(1)}s`);
    if (tvState.camera !== 'tv') reasons.push(`tv_cam_got:${tvState.camera}`);
    if (heliState.camera !== 'heli') reasons.push(`heli_cam_got:${heliState.camera}`);
    if (col.consoleErrors.length) reasons.push(`consoleErrors=${col.consoleErrors.length}`);
    if (col.pageErrors.length) reasons.push(`pageErrors=${col.pageErrors.length}`);
    if (col.failedReqs.length) reasons.push(`failedReqs=${col.failedReqs.length}`);

    return {
      circuit: target.id,
      name: target.name,
      pass: reasons.length === 0,
      reasons,
      place: sample.place,
      wallSec: Number(sample.elapsedSec.toFixed(2)),
      simSec: Number(sample.raceTimeEnd.toFixed(2)),
      frames: sample.frames,
      avgFps: Number(avgFps.toFixed(1)),
      p50DtMs: Number(p50Dt.toFixed(2)),
      p95DtMs: Number(p95Dt.toFixed(2)),
      maxDtMs: Number(maxDt.toFixed(1)),
      p95Fps: Number(p95Fps.toFixed(1)),
      avgDtMs: Number(avgDtMs.toFixed(2)),
      tv: { frame: path.relative(ROOT, path.join(OUT_DIR, tvFile)), ...tvState },
      heli: { frame: path.relative(ROOT, path.join(OUT_DIR, heliFile)), ...heliState },
      errors: {
        consoleErrors: col.consoleErrors,
        pageErrors: col.pageErrors,
        failedReqs: col.failedReqs,
      },
    };
  } finally {
    await ctx.close();
  }
}

async function main() {
  const srv = EXT_URL ? null : await startServer();
  const url = EXT_URL || srv.url;
  const browser = await chromium.launch(makeLaunchOpts());
  const rows = [];
  try {
    const list = ONLY.length ? CIRCUITS.filter((c) => ONLY.includes(c.id)) : CIRCUITS;
    for (const c of list) {
      const r = await runCircuit(browser, url, c);
      rows.push(r);
      const calls = r.tv?.stats?.calls ?? '?';
      const tris = r.tv?.stats?.tris ? Math.round(r.tv.stats.tris / 1000) + 'k' : '?';
      console.log(
        `[street ${r.circuit.padEnd(10)}] ${r.pass ? 'PASS' : 'FAIL'} | ` +
        `wall=${r.wallSec}s sim=${r.simSec}s fps=${r.avgFps} (p95dt=${r.p95DtMs}ms max=${r.maxDtMs}ms) ` +
        `calls=${calls} tris=${tris} err=${r.errors.consoleErrors.length}/${r.errors.pageErrors.length}/${r.errors.failedReqs.length}` +
        (r.reasons.length ? ' | ' + r.reasons.join('; ') : '')
      );
    }
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const passed = rows.filter((r) => r.pass).length;
  const failed = rows.length - passed;
  const report = {
    tool: 'e2e-street-circuits',
    durSec: DUR_SEC,
    realTimeOnly: true,
    passed,
    failed,
    total: rows.length,
    rows,
  };
  const reportPath = path.join(OUT_DIR, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nSummary: ${passed}/${rows.length} PASS, ${failed} FAIL | report=${path.relative(ROOT, reportPath)}`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
