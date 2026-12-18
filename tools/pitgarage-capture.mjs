// Captures exact 1920x1080 BEFORE/AFTER verification frames for the Blender pit-garage upgrade:
//   (a) watch_pit_ferrari.png     — Watched race, Pit camera, active Ferrari pit stop
//   (b) drive_cockpit_pitlane.png — Driven race, Cockpit view driving past the garages in pit lane
//   (c) livery_garage_ferrari.png — Livery screen Garage view for Ferrari
//   (d) livery_garage_mclaren.png — Livery screen Garage view for McLaren
//
// Usage on GPU pod:
//   tools/pod.sh run prop_modeler "node tools/pitgarage-capture.mjs --tag before"
//   tools/pod.sh run prop_modeler "node tools/pitgarage-capture.mjs --tag after"
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const argVal = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : d;
};
const TAG = argVal('tag', 'before');
const SHOTS_ARG = argVal('shots', 'all');
const wantShot = (k) => SHOTS_ARG === 'all' || SHOTS_ARG.split(',').includes(k);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/prop_modeler', TAG);
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream',
  '.ktx2': 'application/octet-stream', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const indexHtmlRaw = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
let port = 0;

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (urlPath.startsWith('/api/')) {
    const body = urlPath.includes('/saves')
      ? JSON.stringify({ ok: true, saves: [] })
      : JSON.stringify({ ok: true });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(body);
  }
  if (urlPath === '/' || urlPath === '/index.html') {
    const html = indexHtmlRaw.replace(
      /window\.__API_BASE__\s*=\s*['"][^'"]*['"]/,
      `window.__API_BASE__ = 'http://127.0.0.1:${port}'`,
    );
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
    return res.end(html);
  }
  const rel = urlPath.replace(/^\/+/, '');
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

await new Promise((r) => server.listen(0, '127.0.0.1', r));
port = server.address().port;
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

const waitScreen = (page, name, timeout = 15000) =>
  page.waitForFunction((n) => document.getElementById('app')?.dataset.screen === n, name, { timeout });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const metricsPath = path.join(OUT, 'metrics.json');
const existingMetrics = (SHOTS_ARG !== 'all' && fs.existsSync(metricsPath))
  ? JSON.parse(fs.readFileSync(metricsPath, 'utf8'))
  : null;
const report = {
  tag: TAG,
  viewport: '1920x1080',
  timestamp: new Date().toISOString(),
  shots: existingMetrics ? { ...existingMetrics.shots } : {},
  errors: [],
};

async function newTrackedPage() {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  const warns = [];
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(`console.error: ${m.text()}`);
    else if (m.type() === 'warning' && /\[pitgarage\]|\[kit2d\]|\[stage\]|\[figure-stage\]/i.test(m.text())) warns.push(m.text());
  });
  page.on('response', (r) => { if (r.status() >= 400) errs.push(`http ${r.status()} ${r.url()}`); });
  await page.addInitScript(() => {
    const diag = { phase: 'boot', totalLinks: 0, postReadyLinks: 0, postTags: {}, postSamples: [] };
    window.__garageShaderDiag = diag;
    const proto = WebGL2RenderingContext.prototype;
    const origLink = proto.linkProgram;
    proto.linkProgram = function (prog) {
      diag.totalLinks++;
      if (diag.phase !== 'boot') {
        diag.postReadyLinks++;
        try {
          const shs = this.getAttachedShaders(prog) || [];
          const src = shs.map((s) => this.getShaderSource(s) || '').join('\n');
          const tag = src.includes('vGarMask') ? 'GARAGE_MAIN'
            : src.includes('GarageEmissive') ? 'GARAGE_EM'
            : src.includes('aInstA') ? 'KIT_INST'
            : src.includes('USE_SKINNING') ? 'SKINNED'
            : src.includes('USE_CLEARCOAT') ? 'CLEARCOAT'
            : src.includes('USE_ENVMAP') ? 'ENVMAP_PBR'
            : ((src.match(/#define\s+USE_\w+/g) || []).slice(0, 4).join(',') || 'PLAIN');
          const kTag = `${diag.phase}:${tag}`;
          diag.postTags[kTag] = (diag.postTags[kTag] || 0) + 1;
          if (diag.postSamples.length < 12) {
            const st = (new Error().stack || '').split('\n').slice(1, 6).map((l) => l.trim()).join(' | ');
            diag.postSamples.push({ tag, phase: diag.phase, stack: st.slice(0, 260) });
          }
        } catch (_) {}
      }
      return origLink.call(this, prog);
    };
  });
  return { ctx, page, errs, warns };
}

async function bootCareerToWeekend(page, { teamId = 'ferrari', driveMode = false, quality = 'High' } = {}) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title');

  await page.getByRole('button', { name: 'New career' }).click();
  await waitScreen(page, 'newgame');
  await page.locator('.ng input[placeholder="First and last name"]').fill('Alex Vance');
  await page.getByRole('button', { name: 'Choose a team' }).click();
  await page.locator(`button.ng-team[data-team="${teamId}"]`).click();
  await page.getByRole('button', { name: 'Career settings' }).click();
  const len25 = page.locator('.ng button', { hasText: '25%' });
  if (await len25.count()) await len25.first().click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await waitScreen(page, 'hub');

  // Settings: quality (+ optional Drive mode)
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
    if (!(await inp.count()) || !(await inp.first().isChecked())) {
      await driveToggle.click();
    }
  }
  const qBtn = page.locator('button', { hasText: new RegExp(`^${quality}$`, 'i') });
  if (await qBtn.count()) await qBtn.first().click();
  await page.waitForTimeout(120);
  await page.locator('button.top-team').click();
  await waitScreen(page, 'hub');
}

async function advanceToRaceReady(page) {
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
}

try {
  // ------------------------------------------------------------------
  // 1. Livery Screen Garage View — Ferrari & McLaren (1920x1080)
  // ------------------------------------------------------------------
  for (const teamId of ['ferrari', 'mclaren']) {
    if (!wantShot(`livery_${teamId}`) && !wantShot('livery')) continue;
    const { ctx, page, errs, warns } = await newTrackedPage();
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await page.evaluate((tid) => {
      window.__game.career.create({ teamId: tid, name: 'Garage Verify' });
      window.__shell.nav('livery');
    }, teamId);
    await waitScreen(page, 'livery');
    await page.waitForSelector('.livery-sw-main button', { timeout: 15000 });
    await page.locator('.livery-sw-main button', { hasText: /^Garage$/i }).first().click();
    // Wait for async 3D WebGL stage + GLB preload + render blit to finish
    await page.waitForFunction(() => {
      const cvs = [...document.querySelectorAll('.livery-hero canvas')].filter((c) => !c.hidden && c.width > 100 && c.height > 100);
      for (const c of cvs) {
        try {
          const ctx2d = c.getContext('2d');
          if (!ctx2d) continue;
          const d = ctx2d.getImageData(Math.floor(c.width * 0.25), Math.floor(c.height * 0.25), Math.floor(c.width * 0.5), Math.floor(c.height * 0.5)).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 64) sum += d[i] + d[i + 1] + d[i + 2];
          const avg = sum / Math.max(1, (d.length / 64) * 3);
          if (avg > 28) return true;
        } catch (_) {}
      }
      return false;
    }, null, { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const outPath = path.join(OUT, `livery_garage_${teamId}.png`);
    await page.screenshot({ path: outPath });
    if (teamId === 'ferrari') {
      const livDiag = await page.evaluate(async () => {
        const gmod = await import('./js/drive/world/kit/garage-glb.js');
        const pack = gmod.getPitGarageGlb();
        const bb = pack && pack.lod0 && pack.lod0.main ? pack.lod0.main.geometry.boundingBox : null;
        return {
          loaded: !!pack,
          tris: pack && pack.tris,
          mainBB: bb ? { min: bb.min.toArray().map((n) => +n.toFixed(3)), max: bb.max.toArray().map((n) => +n.toFixed(3)) } : null,
        };
      });
      console.log('[capture:livery_diag]', JSON.stringify(livDiag));
    }
    report.shots[`livery_garage_${teamId}`] = {
      path: outPath,
      errors: errs,
      warns,
    };
    report.errors.push(...errs.map((e) => `[livery_${teamId}] ${e}`));
    console.log(`[capture:${TAG}] saved livery_garage_${teamId}.png (errors=${errs.length}, warns=${JSON.stringify(warns)})`);

    if (teamId === 'ferrari') {
      const boardBtn = page.locator('.livery-sw-main button', { hasText: /^Board$/i }).first();
      if (await boardBtn.count()) {
        await boardBtn.click();
        await page.waitForTimeout(1000);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const boardPath = path.join(OUT, 'livery_board_ferrari.png');
        await page.screenshot({ path: boardPath });
        report.shots.livery_board_ferrari = { path: boardPath, errors: errs.slice(), warns: warns.slice() };
        console.log(`[capture:${TAG}] saved livery_board_ferrari.png (errors=${errs.length}, warns=${JSON.stringify(warns)})`);
      }
    }
    await ctx.close();
  }

  // ------------------------------------------------------------------
  // 2. Watched Race — Pit Camera — Active Ferrari Stop (1920x1080)
  // ------------------------------------------------------------------
  if (wantShot('watch')) {
    const { ctx, page, errs } = await newTrackedPage();
    await bootCareerToWeekend(page, { teamId: 'ferrari', driveMode: false, quality: 'High' });
    await advanceToRaceReady(page);

    const raceRow = page.locator('ol.wk-list li.wk-ses.ready[data-session="race"]').first();
    await raceRow.waitFor({ state: 'visible', timeout: 10000 });
    await raceRow.locator('.wk-ses-actions button', { hasText: /^(Play|Watch)$/i }).first().click();

    await page.waitForFunction(() => {
      const fm = window.__fm;
      if (!fm || fm.mode !== 'watch' || !fm.ready || !fm.view || fm.view.flat) return false;
      const st = fm.view.stats && fm.view.stats();
      return !!(st && st.crew && st.crew.glb === true);
    }, null, { timeout: 90000 });

    // Mark post-ready phase so any late shader compilation is caught
    await page.evaluate(() => { window.__garageShaderDiag.phase = 'ready'; });

    const startBtn = page.locator('.rc-grid [data-start]');
    if (await startBtn.count() && await startBtn.first().isVisible()) {
      await startBtn.first().click({ timeout: 5000 }).catch(() => page.evaluate(() => window.__fm.api?.start?.()));
    }
    await page.waitForFunction(() => !JSON.parse(window.render_game_to_text()).waiting, null, { timeout: 15000 });

    const d1 = await page.evaluate(() => {
      const pCars = window.__fm.snapshot().cars.filter((c) => c.isPlayer);
      return { id: pCars[0].driverId, comp: pCars[0].tyre.compound };
    });

    const targetComp = d1.comp === 'H' ? 'M' : 'H';
    const panel1 = page.locator('.rc-panel').first();
    await panel1.locator('.rc-pn-race .rc-box').click();
    const picker = panel1.locator('.rc-boxpick');
    await picker.waitFor({ state: 'visible', timeout: 6000 });
    await picker.locator(`.rc-bp-tyres button[data-c="${targetComp}"]`).click();
    await picker.locator('[data-bp="ok"]').click();

    await page.locator('.rc-cams button[data-cam="pit"]').click();
    await page.evaluate((id) => window.__fm.api.focus(id), d1.id);

    await page.locator('.rc-speeds button[data-x="16"]').click();
    await page.evaluate((id) => {
      for (let i = 0; i < 600; i++) {
        window.advanceTime(50);
        const c = window.__fm.snapshot().cars.find((x) => x.driverId === id);
        if (c && c.inPit) break;
      }
    }, d1.id);
    await page.locator('.rc-speeds button[data-x="1"]').click();
    await page.evaluate((id) => {
      for (let i = 0; i < 2000; i++) {
        window.advanceTime(16.67);
        const c = window.__fm.snapshot().cars.find((x) => x.driverId === id);
        if (c && c.pitPhase === 'stop' && c.pit && c.pit.dur > 0 && c.pit.t >= 0.95) break;
      }
    }, d1.id);
    await page.evaluate(() => { window.advanceTime(16.67); window.advanceTime(16.67); });

    const watchStats = await page.evaluate(() => {
      const fm = window.__fm;
      const st = fm.view.stats();
      return {
        circuit: fm.config.circuitId,
        calls: st.calls,
        triangles: st.triangles,
        programs: st.programs,
        props: st.props || null,
        quality: fm.view.perf && fm.view.perf.governor && fm.view.perf.governor.state ? fm.view.perf.governor.state() : null,
        shaderLinksTotal: window.__garageShaderDiag.totalLinks,
        postReadyShaderLinks: window.__garageShaderDiag.postReadyLinks,
        postReadyTags: window.__garageShaderDiag.postTags,
        postReadySamples: window.__garageShaderDiag.postSamples,
      };
    });
    const outPath = path.join(OUT, 'watch_pit_ferrari.png');
    await page.screenshot({ path: outPath });
    report.shots.watch_pit_ferrari = { path: outPath, stats: watchStats, errors: errs };
    report.errors.push(...errs.map((e) => `[watch_pit] ${e}`));
    await ctx.close();
    console.log(`[capture:${TAG}] saved watch_pit_ferrari.png`, JSON.stringify(watchStats));
  }

  // ------------------------------------------------------------------
  // 3. Driven Race — Cockpit View Driving Past Pit Garages (1920x1080)
  // ------------------------------------------------------------------
  if (wantShot('drive')) {
    const { ctx, page, errs } = await newTrackedPage();
    await bootCareerToWeekend(page, { teamId: 'ferrari', driveMode: true, quality: 'High' });
    await advanceToRaceReady(page);

    const raceRow = page.locator('ol.wk-list li.wk-ses.ready[data-session="race"]').first();
    await raceRow.waitFor({ state: 'visible', timeout: 10000 });
    const driveChoice = raceRow.locator('[data-drive-choice] button', { hasText: /^Drive$/i });
    if (await driveChoice.count()) await driveChoice.first().click();
    await raceRow.locator('.wk-ses-actions button', { hasText: /^Drive$/i }).first().click();

    try {
      await page.waitForFunction(() => {
        const fm = window.__fm;
        return !!(fm && fm.mode === 'drive' && fm.ready && fm.view && !fm.view.flat);
      }, null, { timeout: 60000 });
    } catch (e) {
      const diag = await page.evaluate(() => {
        const fm = window.__fm;
        return {
          hasFm: !!fm, mode: fm && fm.mode, ready: fm && fm.ready,
          flat: fm && fm.view && fm.view.flat,
          stats: fm && fm.view && fm.view.stats ? fm.view.stats() : null,
          url: location.href,
        };
      }).catch(() => null);
      console.error('[capture:drive_timeout]', JSON.stringify({ diag, errs }));
      throw e;
    }

    await page.evaluate(() => { window.__garageShaderDiag.phase = 'pre_start'; });

    const startBtn = page.locator('.rc-grid [data-start]');
    if (await startBtn.count() && await startBtn.first().isVisible()) {
      await startBtn.first().click({ timeout: 5000 }).catch(() => page.evaluate(() => window.__fm.api?.start?.()));
    }
    await page.waitForFunction(() => !JSON.parse(window.render_game_to_text()).waiting, null, { timeout: 15000 });
    await page.evaluate(() => { window.__garageShaderDiag.phase = 'racing_grid'; });

    // Let session.js run its own native real-time rAF loop (manual=false) so the adaptive
    // governor sees genuine single-render-per-rAF 60 fps timings with zero synthetic stalls.
    await page.waitForFunction(
      () => {
        const fm = window.__fm;
        if (!fm || !fm.world || fm.world.phase !== 'racing' || fm.world.time <= 6.8) return false;
        const snap = fm.snapshot && fm.snapshot();
        return !!(snap && snap.phase === 'racing');
      },
      null,
      { timeout: 25000 },
    );
    await page.waitForTimeout(250); // allow HUD panel to paint enabled Box button before pitwall pauses sim
    await page.evaluate(() => { window.__garageShaderDiag.phase = 'pitwall_ui'; });

    // Request pit stop via HUD so car drives cleanly down pit lane past all garages
    const startComp = await page.evaluate(() => window.__fm.world.body.tyres.compound);
    const targetComp = startComp === 'H' ? 'M' : 'H';
    const pitWallBtn = page.locator('.rc-pitwall');
    await pitWallBtn.waitFor({ state: 'visible', timeout: 8000 });
    await pitWallBtn.click();
    const car1Panel = page.locator('.rc-panel').first();
    const boxBtn = car1Panel.locator('.rc-pn-race .rc-box:not([disabled])');
    await boxBtn.waitFor({ state: 'visible', timeout: 15000 });
    await boxBtn.click();
    const picker = car1Panel.locator('.rc-boxpick');
    await picker.waitFor({ state: 'visible', timeout: 8000 });
    await picker.locator(`.rc-bp-tyres button[data-c="${targetComp}"]`).click();
    await picker.locator('[data-bp="ok"]').click();
    await page.waitForTimeout(80);
    await pitWallBtn.click();
    await page.waitForTimeout(80);

    // Switch to Cockpit camera via real HUD button
    await page.evaluate(() => { window.__garageShaderDiag.phase = 'switch_cockpit'; });
    const cockpitBtn = page.locator('.rc-cams button[data-cam="cockpit"]');
    await cockpitBtn.waitFor({ state: 'visible', timeout: 5000 });
    await cockpitBtn.click();

    // Place car 35 m ahead of pit entry with throttle held so live rAF drives smoothly into pit lane alongside the garages
    await page.evaluate(() => { window.__garageShaderDiag.phase = 'pit_drive'; });
    await page.keyboard.down('KeyW');
    await page.evaluate(() => {
      const w = window.__fm.world;
      const path = w.track.path;
      const P = path.pit;
      const sApproach = path.wrap(P.entryS - 35);
      const a = path.at(sApproach, {});
      const v0 = 36;
      if (typeof w.body.setKinematicPose === 'function') {
        w.body.setKinematicPose({
          s: sApproach, d: 0,
          x: a.x, y: a.y, z: a.z,
          h: a.h, pitch: 0, roll: 0,
          speed: v0, vx: Math.sin(a.h) * v0, vz: Math.cos(a.h) * v0,
          yOffset: 0, inPitLane: false, steerAngle: 0, throttle: 0.7, brake: 0,
          limiter: false, gear: 3, rpm: 0.72,
        });
      }
    });
    try {
      await page.waitForFunction(() => {
        const w = window.__fm && window.__fm.world;
        if (!w || !w.pit || !w.body) return false;
        const path = w.track.path;
        const P = path.pit;
        const boxS = (typeof w.pit.boxS === 'number') ? w.pit.boxS : P.boxS(2);
        const ph = w.pit.phase;
        if (ph === 'in') {
          const rem = path.wrap(boxS - w.body.s);
          return rem <= 46 && rem >= 14 && (w.body.speed || 0) > 6;
        }
        if (ph === 'out' && (w.body.speed || 0) > 6) {
          const past = path.wrap(w.body.s - boxS);
          return past >= 14 && past <= 65;
        }
        return false;
      }, null, { timeout: 60000 });
    } catch (e) {
      const diag = await page.evaluate(() => {
        const w = window.__fm && window.__fm.world;
        const P = w && w.track && w.track.path && w.track.path.pit;
        return w ? { phase: w.phase, pitPhase: w.pit && w.pit.phase, boxS: w.pit && w.pit.boxS, entryS: P && P.entryS, s: w.body && w.body.s, d: w.body && w.body.d, speed: w.body && w.body.speed, inPit: w.body && w.body.inPitLane, pitWanted: w.pit && w.pit.wanted } : null;
      }).catch(() => null);
      console.error('[capture:pit_drive_timeout]', JSON.stringify(diag));
      throw e;
    } finally {
      await page.keyboard.up('KeyW');
    }
    // Freeze clock right before screenshot so cockpit frame is captured cleanly at exact garage distance
    await page.evaluate(() => { window.__fm.manual = true; });
    await page.waitForTimeout(40);

    const driveStats = await page.evaluate(() => {
      const fm = window.__fm;
      const st = fm.view.stats();
      return {
        circuit: fm.config.circuitId,
        camera: fm.view.camera,
        pitPhase: fm.world.pit.phase,
        speedKph: Math.round((fm.world.body.speed || 0) * 3.6),
        calls: st.calls,
        triangles: st.triangles,
        programs: st.programs,
        props: st.props || null,
        quality: fm.view.perf && fm.view.perf.governor && fm.view.perf.governor.state ? fm.view.perf.governor.state() : null,
        shaderLinksTotal: window.__garageShaderDiag.totalLinks,
        postReadyShaderLinks: window.__garageShaderDiag.postReadyLinks,
        postReadyTags: window.__garageShaderDiag.postTags,
        postReadySamples: window.__garageShaderDiag.postSamples,
      };
    });
    const outPath = path.join(OUT, 'drive_cockpit_pitlane.png');
    await page.screenshot({ path: outPath });
    report.shots.drive_cockpit_pitlane = { path: outPath, stats: driveStats, errors: errs };
    report.errors.push(...errs.map((e) => `[drive_cockpit] ${e}`));
    await ctx.close();
    console.log(`[capture:${TAG}] saved drive_cockpit_pitlane.png`, JSON.stringify(driveStats));
  }

  fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify(report, null, 2));
  if (report.errors.length) {
    console.error('[capture errors]', report.errors);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
