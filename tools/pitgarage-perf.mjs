// Solo GPU performance benchmark for the Blender pit-garage bay across Low and High tiers
// in both watched race (pit camera) and driven race (pit straight alongside the garages).
// Filename matches *perf.mjs so tools/pod.sh runs it in the exclusive solo GPU slot.
// Outputs out/prop_modeler/perf.json and prints one concise perf line per tier/mode.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/prop_modeler');
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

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

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return +sorted[idx].toFixed(2);
}

async function waitScreen(page, screen, timeout = 25000) {
  await page.waitForFunction(
    (s) => document.getElementById('app')?.dataset.screen === s,
    screen,
    { timeout },
  );
}

async function newTrackedPage() {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message || e}`));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().endsWith('/favicon.ico')) errs.push(`http ${res.status()}: ${res.url()}`);
  });
  await page.addInitScript(() => {
    const diag = { phase: 'boot', totalLinks: 0, postReadyLinks: 0 };
    window.__garagePerfDiag = diag;
    const proto = WebGL2RenderingContext.prototype;
    const origLink = proto.linkProgram;
    proto.linkProgram = function (...a) {
      diag.totalLinks++;
      if (diag.phase !== 'boot') diag.postReadyLinks++;
      return origLink.apply(this, a);
    };
  });
  return { ctx, page, errs };
}

async function bootCareerToRace(page, { driveMode, quality }) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await page.getByRole('button', { name: 'New career' }).click();
  await waitScreen(page, 'newgame');
  await page.locator('.ng input[placeholder="First and last name"]').fill('Alex Vance');
  await page.getByRole('button', { name: 'Choose a team' }).click();
  await page.locator('button.ng-team[data-team="ferrari"]').click();
  await page.getByRole('button', { name: 'Career settings' }).click();
  const len25 = page.locator('.ng button', { hasText: '25%' });
  if (await len25.count()) await len25.first().click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await waitScreen(page, 'hub');

  const directSettings = page.locator('.rail-link, .rail-ico', { hasText: /^Settings$/i });
  if (await directSettings.count() && await directSettings.first().isVisible()) {
    await directSettings.first().click();
  } else {
    await page.locator('.rail-menu').click();
    await page.locator('button.drawer-link', { hasText: /^Settings$/i }).first().click();
  }
  await waitScreen(page, 'settings');
  if (driveMode) {
    const driveToggle = page.locator('label.toggle', { hasText: 'Drive sessions yourself' });
    await driveToggle.waitFor({ state: 'visible', timeout: 8000 });
    const inp = driveToggle.locator('input[type="checkbox"]');
    if (!(await inp.count()) || !(await inp.first().isChecked())) await driveToggle.click();
  }
  const qBtn = page.locator('button', { hasText: new RegExp(`^${quality}$`, 'i') });
  if (await qBtn.count()) await qBtn.first().click();
  await page.waitForTimeout(120);
  await page.locator('button.top-team').click();
  await waitScreen(page, 'hub');

  for (let i = 0; i < 40; i++) {
    const scr = await page.evaluate(() => document.getElementById('app')?.dataset.screen || '');
    if (scr === 'weekend' && await page.locator('ol.wk-list li.wk-ses.ready').count() > 0) break;
    if (scr === 'inbox') {
      const openMsg = page.locator('.msg-open');
      if (!(await openMsg.count() && await openMsg.first().isVisible())) {
        const unread = page.locator('.inbox-list .msg.unread');
        if (await unread.count()) { await unread.first().click(); await page.waitForTimeout(80); }
      }
    }
    await page.locator('.continue-btn').click();
    await page.waitForTimeout(150);
  }
  await waitScreen(page, 'weekend');

  for (let guard = 0; guard < 8; guard++) {
    const readyRow = page.locator('ol.wk-list li.wk-ses.ready').first();
    if (!(await readyRow.count())) break;
    const sesId = (await readyRow.getAttribute('data-session')) || '';
    if (sesId === 'race') break;
    await readyRow.locator('.wk-ses-actions button', { hasText: /^Sim/i }).first().click();
    await page.waitForFunction((prev) => {
      const r = document.querySelector('ol.wk-list li.wk-ses.ready');
      return r && r.getAttribute('data-session') !== prev;
    }, sesId, { timeout: 20000 });
  }

  const raceRow = page.locator('ol.wk-list li.wk-ses.ready[data-session="race"]').first();
  await raceRow.waitFor({ state: 'visible', timeout: 10000 });
  if (driveMode) {
    const driveChoice = raceRow.locator('[data-drive-choice] button', { hasText: /^Drive$/i });
    if (await driveChoice.count()) await driveChoice.first().click();
    await raceRow.locator('.wk-ses-actions button', { hasText: /^Drive$/i }).first().click();
  } else {
    await raceRow.locator('.wk-ses-actions button', { hasText: /^(Play|Watch)$/i }).first().click();
  }
}

async function sampleRaf(page, frames = 150) {
  return page.evaluate(async (N) => {
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    const dts = [];
    let prev = performance.now();
    for (let i = 0; i < N; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      dts.push(now - prev);
      prev = now;
    }
    const fm = window.__fm;
    const view = fm && fm.view;
    const st = view && view.stats ? view.stats() : null;
    const r = view && view.renderer;
    const render = st
      ? { calls: st.calls, tris: st.triangles }
      : (r && r.info ? { calls: r.info.render.calls, tris: r.info.render.triangles } : null);
    const gov = view && view.perf && view.perf.governor && view.perf.governor.state ? view.perf.governor.state() : null;
    const garageMeshes = [];
    if (view && view.scene) {
      view.scene.traverse((obj) => {
        if (!obj.isMesh || !obj.visible) return;
        const nm = obj.name || '';
        if (!/garage|pit_end/i.test(nm)) return;
        const count = obj.isInstancedMesh ? obj.count : 1;
        if (count <= 0) return;
        const geo = obj.geometry;
        const trisPer = geo && geo.index ? (geo.index.count / 3) : (geo && geo.attributes && geo.attributes.position ? geo.attributes.position.count / 3 : 0);
        garageMeshes.push({ name: nm, instances: count, trisPer: Math.round(trisPer), totalTris: Math.round(trisPer * count), drawCalls: 1 });
      });
    }
    return { dts, render, gov, garageMeshes, diag: window.__garagePerfDiag };
  }, frames);
}

const results = [];
try {
  // 1. Watched race — Pit camera looking right along the garage complex (Low & High)
  for (const tier of ['Low', 'High']) {
    const { ctx, page, errs } = await newTrackedPage();
    await bootCareerToRace(page, { driveMode: false, quality: tier });
    await page.waitForFunction(() => {
      const fm = window.__fm;
      return !!(fm && fm.mode === 'watch' && fm.ready && fm.view && !fm.view.flat);
    }, null, { timeout: 90000 });
    await page.evaluate(() => { window.__garagePerfDiag.phase = 'ready'; });
    const startBtn = page.locator('.rc-grid [data-start]');
    if (await startBtn.count() && await startBtn.first().isVisible()) {
      await startBtn.first().click({ timeout: 5000 }).catch(() => page.evaluate(() => window.__fm.api?.start?.()));
    }
    await page.waitForFunction(() => !JSON.parse(window.render_game_to_text()).waiting, null, { timeout: 15000 });
    await page.locator('.rc-cams button[data-cam="pit"]').click();
    await page.waitForTimeout(300);

    const sample = await sampleRaf(page, 150);
    const sorted = sample.dts.slice().sort((a, b) => a - b);
    const avgMs = +(sample.dts.reduce((a, b) => a + b, 0) / sample.dts.length).toFixed(2);
    const fps = +(1000 / avgMs).toFixed(1);
    const row = {
      case: `watch-pit-${tier.toLowerCase()}`,
      mode: 'watch',
      tier: tier.toLowerCase(),
      fps,
      avgMs,
      p50Ms: pct(sorted, 0.50),
      p95Ms: pct(sorted, 0.95),
      p99Ms: pct(sorted, 0.99),
      calls: sample.render?.calls ?? null,
      tris: sample.render?.tris ?? null,
      cpuP75Ms: sample.gov?.cpuP75 ?? null,
      gpuP75Ms: sample.gov?.gpuP75 ?? null,
      tierDrops: sample.gov?.tierDrops ?? null,
      shedLevel: sample.gov?.shedLevel ?? null,
      garageMeshes: sample.garageMeshes,
      postReadyShaderLinks: sample.diag.postReadyLinks,
      errors: errs.length,
    };
    results.push(row);
    console.log(`[perf] ${row.case}: ${row.fps} fps (avg ${row.avgMs} ms, p95 ${row.p95Ms} ms, cpuP75 ${row.cpuP75Ms} ms, gpuP75 ${row.gpuP75Ms} ms) | calls=${row.calls} tris=${row.tris} | tierDrops=${row.tierDrops} shed=${row.shedLevel} postReadyLinks=${row.postReadyShaderLinks} errs=${row.errors}`);
    await ctx.close();
  }

  // 2. Driven race — Pit-straight / pit-lane view looking down the full garage row (Low & High)
  for (const tier of ['Low', 'High']) {
    const { ctx, page, errs } = await newTrackedPage();
    await bootCareerToRace(page, { driveMode: true, quality: tier });
    await page.waitForFunction(() => {
      const fm = window.__fm;
      return !!(fm && fm.mode === 'drive' && fm.ready && fm.view && !fm.view.flat);
    }, null, { timeout: 90000 });
    await page.evaluate(() => { window.__garagePerfDiag.phase = 'ready'; });
    const startBtn = page.locator('.rc-grid [data-start]');
    if (await startBtn.count() && await startBtn.first().isVisible()) {
      await startBtn.first().click({ timeout: 5000 }).catch(() => page.evaluate(() => window.__fm.api?.start?.()));
    }
    await page.waitForFunction(() => !JSON.parse(window.render_game_to_text()).waiting, null, { timeout: 15000 });

    // Place player on the pit straight right alongside the pit garages (s = pit.s0 + 18 m, looking down all garages)
    await page.evaluate(() => {
      const fm = window.__fm;
      const w = fm.world;
      const path = w.track.path;
      const P = path.pit;
      const targetS = path.wrap(P.s0 + 18);
      const a = path.at(targetS, {});
      const v0 = 38;
      if (typeof w.body.setKinematicPose === 'function') {
        w.body.setKinematicPose({
          s: targetS, d: 0,
          x: a.x, y: a.y, z: a.z,
          h: a.h, pitch: 0, roll: 0,
          speed: v0, vx: Math.sin(a.h) * v0, vz: Math.cos(a.h) * v0,
          yOffset: 0, inPitLane: false, steerAngle: 0, throttle: 0.7, brake: 0,
          limiter: false, gear: 4, rpm: 0.72,
        });
      }
      if (fm.view && fm.view.setCamera) fm.view.setCamera('cockpit');
    });
    await page.waitForTimeout(300);

    const sample = await sampleRaf(page, 150);
    const sorted = sample.dts.slice().sort((a, b) => a - b);
    const avgMs = +(sample.dts.reduce((a, b) => a + b, 0) / sample.dts.length).toFixed(2);
    const fps = +(1000 / avgMs).toFixed(1);
    const row = {
      case: `drive-pitstraight-${tier.toLowerCase()}`,
      mode: 'drive',
      tier: tier.toLowerCase(),
      fps,
      avgMs,
      p50Ms: pct(sorted, 0.50),
      p95Ms: pct(sorted, 0.95),
      p99Ms: pct(sorted, 0.99),
      calls: sample.render?.calls ?? null,
      tris: sample.render?.tris ?? null,
      cpuP75Ms: sample.gov?.cpuP75 ?? null,
      gpuP75Ms: sample.gov?.gpuP75 ?? null,
      tierDrops: sample.gov?.tierDrops ?? null,
      shedLevel: sample.gov?.shedLevel ?? null,
      garageMeshes: sample.garageMeshes,
      postReadyShaderLinks: sample.diag.postReadyLinks,
      errors: errs.length,
    };
    results.push(row);
    console.log(`[perf] ${row.case}: ${row.fps} fps (avg ${row.avgMs} ms, p95 ${row.p95Ms} ms, cpuP75 ${row.cpuP75Ms} ms, gpuP75 ${row.gpuP75Ms} ms) | calls=${row.calls} tris=${row.tris} | tierDrops=${row.tierDrops} shed=${row.shedLevel} postReadyLinks=${row.postReadyShaderLinks} errs=${row.errors}`);
    await ctx.close();
  }
} finally {
  fs.writeFileSync(path.join(OUT, 'perf.json'), JSON.stringify({ results }, null, 2));
  await browser.close();
  server.close();
}
