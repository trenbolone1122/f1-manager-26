// Full-resolution GPU verification & compact JPEG contact-sheet generator for the
// Crew Definition Pass (near-LOD 15.4k-tri static mechanics + menu Nomex suit atlas
// + far-LOD budget + live unblocked 60 fps rAF + zero mid-stop shader links).
// Captures Ferrari, McLaren, and Mercedes (dark team) across:
//   - Driven Chase (dry + rain)
//   - Driven Cockpit (dry + rain)
//   - 3 m Mechanic Close-up (dry + rain)
//   - Watched Pit camera (dry + rain)
// Outputs 4 compact JPEG sheets + JSON report under out/controls_modeler/crew_def/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/controls_modeler/crew_def');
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
    const body = urlPath.includes('/saves') ? JSON.stringify({ ok: true, saves: [] }) : JSON.stringify({ ok: true });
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

const assert = (cond, msg) => { if (!cond) throw new Error('ASSERT FAILED: ' + msg); };
const waitScreen = (page, name, timeout = 15000) =>
  page.waitForFunction((n) => document.getElementById('app')?.dataset.screen === n, name, { timeout });

const TEAMS = [
  { id: 'ferrari', label: 'Ferrari' },
  { id: 'mclaren', label: 'McLaren' },
  { id: 'mercedes', label: 'Mercedes' },
];

async function waitRafFrames(page, n) {
  await page.evaluate((count) => new Promise((resolve) => {
    let left = count;
    const step = () => { if (--left <= 0) resolve(); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }), n);
}

async function bootCareerToWeekend(page, teamId, enableDrive) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await waitScreen(page, 'title');

  await page.getByRole('button', { name: 'New career' }).click();
  await waitScreen(page, 'newgame');
  await page.locator('.ng input[placeholder="First and last name"]').fill('Jordan Vale');
  await page.getByRole('button', { name: 'Choose a team' }).click();
  await page.locator(`button.ng-team[data-team="${teamId}"]`).click();
  await page.getByRole('button', { name: 'Career settings' }).click();
  const len25 = page.locator('.ng button', { hasText: '25%' });
  if (await len25.count()) await len25.first().click();
  await page.getByRole('button', { name: 'Start career' }).click();
  await waitScreen(page, 'hub');

  // Settings: High quality (+ Drive toggle when enableDrive is true)
  const directSettings = page.locator('.rail-link, .rail-ico', { hasText: /^Settings$/i });
  if (await directSettings.count() && await directSettings.first().isVisible()) {
    await directSettings.first().click();
  } else {
    await page.locator('.rail-menu').click();
    await page.locator('button.drawer-link', { hasText: /^Settings$/i }).first().click();
  }
  await waitScreen(page, 'settings');
  if (enableDrive) {
    const driveToggle = page.locator('label.toggle', { hasText: 'Drive sessions yourself' });
    await driveToggle.waitFor({ state: 'visible', timeout: 8000 });
    const driveChk = driveToggle.locator('input[type="checkbox"]');
    if (!(await driveChk.isChecked())) await driveToggle.click();
  }
  const highBtn = page.locator('button', { hasText: /^High$/i });
  if (await highBtn.count()) await highBtn.first().click();
  await page.locator('button.top-team').click();
  await waitScreen(page, 'hub');

  // Advance calendar to race weekend
  for (let i = 0; i < 40; i++) {
    const scr = await page.evaluate(() => document.getElementById('app')?.dataset.screen || '');
    if (scr === 'weekend' && await page.locator('ol.wk-list li.wk-ses.ready').count() > 0) break;
    if (scr === 'inbox') {
      const openMsg = page.locator('.msg-open');
      if (!(await openMsg.count() && await openMsg.first().isVisible())) {
        const unread = page.locator('.inbox-list .msg.unread');
        if (await unread.count()) { await unread.first().click(); await page.waitForTimeout(100); }
      }
    }
    await page.locator('.continue-btn').click();
    await page.waitForTimeout(160);
  }
  await waitScreen(page, 'weekend');

  // Sim P1/P2/P3/Quali -> Race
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

async function attachErrorAndLinkHooks(page, errors) {
  await page.addInitScript(() => {
    window.__glLinkCount = 0;
    window.__glLinkLog = [];
    const orig = WebGL2RenderingContext.prototype.linkProgram;
    WebGL2RenderingContext.prototype.linkProgram = function (prog, ...rest) {
      window.__glLinkCount++;
      let isPitcrew = false;
      let tag = '';
      try {
        const sh = this.getAttachedShaders(prog) || [];
        const src = sh.map(s => this.getShaderSource(s) || '').join('\n');
        const hits = [];
        for (const k of ['aCrewCol', 'iAlpha', 'iTeam', 'tSuit']) {
          if (src.includes(k)) hits.push(k);
        }
        isPitcrew = hits.length > 0;
        const m = src.match(/#define SHADER_NAME ([^\n]+)/);
        tag = (m ? m[1] : '') + (hits.length ? ' PITCREW[' + hits.join(',') + ']' : '');
      } catch {}
      window.__glLinkLog.push({ n: window.__glLinkCount, isPitcrew, tag });
      return orig.call(this, prog, ...rest);
    };
  });
  page.on('pageerror', (e) => { console.error('[pageerror]', e.message); errors.page.push(e.message); });
  page.on('console', (m) => {
    if (m.type() === 'error') { console.error('[console.error]', m.text()); errors.console.push(m.text()); }
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.http.push(`${r.status()} ${r.url()}`);
  });
}

async function runDrivenTeam(browser, team, errors) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await attachErrorAndLinkHooks(page, errors);

  try {
    await bootCareerToWeekend(page, team.id, true);
    const raceRow = page.locator('ol.wk-list li.wk-ses.ready[data-session="race"]').first();
    await raceRow.waitFor({ state: 'visible', timeout: 10000 });
    const driveChoice = raceRow.locator('[data-drive-choice] button', { hasText: /^Drive$/i });
    if (await driveChoice.count()) await driveChoice.first().click();
    await raceRow.locator('.wk-ses-actions button', { hasText: /^Drive$/i }).first().click();

    await page.waitForFunction(() => {
      const fm = window.__fm;
      if (!fm || fm.mode !== 'drive' || !fm.ready || !fm.view || fm.view.flat) return false;
      const st = fm.view.stats && fm.view.stats();
      return !!(st && st.crew && st.crew.glb === true && st.crew.hasNearGlb === true && st.crew.suitAtlas);
    }, null, { timeout: 90000 });

    // Start race from grid modal -> let REAL UNBLOCKED rAF advance past lights to racing
    const startBtn = page.locator('.rc-grid [data-start]');
    if (await startBtn.count() && await startBtn.first().isVisible()) {
      await startBtn.first().click();
    }
    await page.waitForFunction(() => {
      const fm = window.__fm;
      return !!(fm && fm.world && fm.world.phase === 'racing' && fm.world.time > 4.2);
    }, null, { timeout: 25000 });
    await waitRafFrames(page, 20);

    // Ensure chase view via HUD and record baseline link count
    const chaseBtn = page.locator('.rc-cams button[data-cam="chase"]');
    if (await chaseBtn.count()) await chaseBtn.click();
    await waitRafFrames(page, 6);

    const preStop = await page.evaluate(() => {
      const fm = window.__fm;
      const st = fm.view.stats();
      return {
        circuit: fm.config.circuitId,
        startCompound: fm.world.body.tyres.compound,
        glLinksBefore: window.__glLinkCount,
        tier: fm.view.tier,
        renderScale: st.renderScale,
        shed: st.shed,
        shadowEn: !!(fm.view.renderer && fm.view.renderer.shadowMap && fm.view.renderer.shadowMap.enabled),
        hasNearGlb: !!(st.crew && st.crew.hasNearGlb),
        suitAtlas: st.crew && st.crew.suitAtlas,
      };
    });

    // Box via real HUD
    const targetCompound = preStop.startCompound === 'H' ? 'M' : 'H';
    const pitWallBtn = page.locator('.rc-pitwall');
    await pitWallBtn.waitFor({ state: 'visible', timeout: 8000 });
    await pitWallBtn.click();
    const car1Panel = page.locator('.rc-panel').first();
    await car1Panel.locator('.rc-pn-race .rc-box').click();
    const picker = car1Panel.locator('.rc-boxpick');
    await picker.waitFor({ state: 'visible', timeout: 8000 });
    await picker.locator(`.rc-bp-tyres button[data-c="${targetCompound}"]`).click();
    await picker.locator('[data-bp="ok"]').click();
    await pitWallBtn.click();
    await waitRafFrames(page, 4);

    // Place player 85 m before pit entry (force clean Dry weather + zero start penalty) and run LIVE UNBLOCKED rAF into active stop
    await page.evaluate(() => {
      const fm = window.__fm;
      const w = fm.world;
      w.setWeather({ rain: 0, wet: 0, line: 0 });
      if (fm.view.weather && fm.view.weather.state) {
        fm.view.weather.state.rain = 0;
        fm.view.weather.state.wet = 0;
        fm.view.weather.state.overcast = 0;
      }
      if (w.pit && typeof w.pit.setPenalty === 'function') w.pit.setPenalty(0);
      const path = w.track.path;
      const P = path.pit;
      const s0 = path.wrap(P.entryS - 85);
      const a = path.at(s0, {});
      const v0 = 44;
      w.body.setKinematicPose({
        s: s0, d: 0, x: a.x, y: a.y, z: a.z, h: a.h, pitch: 0, roll: 0,
        speed: v0, vx: Math.sin(a.h) * v0, vz: Math.cos(a.h) * v0,
        yOffset: 0, inPitLane: false, steerAngle: 0, throttle: 0.7, brake: 0,
        limiter: false, gear: 4, rpm: 0.72,
      });
    });

    // Sample LIVE unblocked rAF FPS, tier, renderScale, draw calls, tris, and still-pose lock
    // across pit entry -> docking -> mid-stop (workElapsed >= 0.90 s)
    const liveBench = await page.evaluate(() => new Promise((resolve, reject) => {
      const fm = window.__fm;
      const w = fm.world;
      const stopDts = [];
      let prevT = performance.now();
      let maxCalls = 0, maxCrewTris = 0, maxNearTris = 0, maxFarTris = 0;
      let maxNearFigs = 0, maxTotalFigs = 0;
      let minScale = 99, maxShed = 0;
      let prevFigs = null, poseChanges = 0, posChanges = 0, walkInstances = 0;
      const crewGroup = (fm.view.crew && fm.view.crew.group) || fm.view.scene.getObjectByName('pit-lane');
      const snapFigs = () => {
        const out = [];
        let walks = 0;
        if (crewGroup) {
          crewGroup.traverse((o) => {
            if (!o.isInstancedMesh || !o.visible || o.count <= 0) return;
            if (!o.name.startsWith('crewN-') && !o.name.startsWith('crew0-') && !o.name.startsWith('crew1-')) return;
            const poseId = o.name.replace(/^crew(?:N|[01])-/, '');
            const arr = o.instanceMatrix.array;
            for (let k = 0; k < o.count; k++) {
              const sx = Math.hypot(arr[k * 16], arr[k * 16 + 1], arr[k * 16 + 2]);
              if (sx < 0.01) continue;
              if (poseId.includes('Walk')) walks++;
              out.push({ poseId, x: arr[k * 16 + 12], y: arr[k * 16 + 13], z: arr[k * 16 + 14] });
            }
          });
        }
        out.sort((a, b) => (a.x - b.x) || (a.z - b.z) || a.poseId.localeCompare(b.poseId));
        return { out, walks };
      };
      const tStart = performance.now();
      const tick = () => {
        const now = performance.now();
        const dtMs = now - prevT;
        prevT = now;
        const ph = w.pit.phase;
        const st = fm.view.stats();
        if (ph === 'in' || ph === 'stop') {
          if (dtMs > 1 && dtMs < 200) stopDts.push(dtMs);
          if (st.calls > maxCalls) maxCalls = st.calls;
          if (st.renderScale < minScale) minScale = st.renderScale;
          if (st.shed > maxShed) maxShed = st.shed;
          if (st.crew) {
            if (st.crew.totalCrewTris > maxCrewTris) maxCrewTris = st.crew.totalCrewTris;
            if (st.crew.nearTris > maxNearTris) maxNearTris = st.crew.nearTris;
            if (st.crew.farTris > maxFarTris) maxFarTris = st.crew.farTris;
            if (st.crew.nearFigures > maxNearFigs) maxNearFigs = st.crew.nearFigures;
            if (st.crew.figures > maxTotalFigs) maxTotalFigs = st.crew.figures;
          }
        }
        if (ph === 'stop' && w.pit.workElapsed >= 0.25) {
          const cur = snapFigs();
          walkInstances += cur.walks;
          if (prevFigs) {
            if (cur.out.length === prevFigs.length) {
              for (let k = 0; k < cur.out.length; k++) {
                if (cur.out[k].poseId !== prevFigs[k].poseId) poseChanges++;
                const d = Math.hypot(cur.out[k].x - prevFigs[k].x, cur.out[k].y - prevFigs[k].y, cur.out[k].z - prevFigs[k].z);
                if (d > 1e-4) posChanges++;
              }
            } else {
              poseChanges++;
            }
          }
          prevFigs = cur.out;
        }
        if (ph === 'stop' && w.pit.workElapsed >= 0.92) {
          fm.api.pause();
          const sorted = stopDts.slice().sort((a, b) => a - b);
          const avgMs = stopDts.reduce((a, b) => a + b, 0) / Math.max(1, stopDts.length);
          const p50Ms = sorted[Math.floor(sorted.length * 0.5)] || avgMs;
          const p95Ms = sorted[Math.floor(sorted.length * 0.95)] || avgMs;
          resolve({
            samples: stopDts.length,
            avgFps: Number((1000 / Math.max(1, avgMs)).toFixed(1)),
            p50Fps: Number((1000 / Math.max(1, p50Ms)).toFixed(1)),
            p95Ms: Number(p95Ms.toFixed(1)),
            tier: fm.view.tier,
            renderScale: st.renderScale,
            minScale,
            maxShed,
            shadowEn: !!(fm.view.renderer && fm.view.renderer.shadowMap && fm.view.renderer.shadowMap.enabled),
            callsNow: st.calls,
            maxCalls,
            trisNow: st.triangles,
            crew: st.crew,
            maxCrewTris,
            maxNearTris,
            maxFarTris,
            maxNearFigs,
            maxTotalFigs,
            poseChanges,
            posChanges,
            walkInstances,
            workElapsed: Number(w.pit.workElapsed.toFixed(3)),
            pitSign: w.path && w.path.pit ? w.path.pit.sign : 1,
          });
          return;
        }
        if (now - tStart > 35000) {
          reject(new Error(`Timeout waiting for driven pit stop (phase=${ph}, s=${w.body.s.toFixed(1)})`));
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));

    // Capture Dry Driven Chase (full 1280x720) + measure exact isolated pitcrew draw calls & scene draw-call breakdown
    await waitRafFrames(page, 4);
    const chaseDry = await page.screenshot({ type: 'png' });
    const drawCallAudit = await page.evaluate(() => new Promise((resolve) => {
      const fm = window.__fm;
      const crewGroup = (fm.view.crew && fm.view.crew.group) || fm.view.scene.getObjectByName('pit-lane');
      const callsWithCrew = fm.view.stats().calls;
      const crewStats = fm.view.stats().crew;
      // Count visible meshes per top-level scene child to pinpoint non-crew draw call sources
      const byTop = {};
      for (const ch of fm.view.scene.children) {
        if (!ch.visible) continue;
        let visMeshes = 0;
        ch.traverse((o) => {
          if (!o.visible) return;
          if (o.isInstancedMesh && o.count > 0) visMeshes++;
          else if (o.isMesh && !o.isInstancedMesh) visMeshes++;
        });
        if (visMeshes > 0) byTop[ch.name || ch.type || 'anon'] = (byTop[ch.name || ch.type || 'anon'] || 0) + visMeshes;
      }
      if (!crewGroup) {
        resolve({ callsWithCrew, callsWithoutCrew: callsWithCrew, pitcrewCalls: 0, crewStats, byTop });
        return;
      }
      crewGroup.visible = false;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const callsWithoutCrew = fm.view.stats().calls;
        crewGroup.visible = true;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          resolve({
            callsWithCrew,
            callsWithoutCrew,
            pitcrewCalls: callsWithCrew - callsWithoutCrew,
            crewStats,
            byTop,
          });
        }));
      }));
    }));

    // Capture Dry Driven Cockpit (full 1280x720)
    await page.locator('.rc-cams button[data-cam="cockpit"]').click();
    await waitRafFrames(page, 6);
    const cockpitDryStats = await page.evaluate(() => {
      const fm = window.__fm; const st = fm.view.stats();
      return { calls: st.calls, tier: fm.view.tier, renderScale: st.renderScale, crew: st.crew };
    });
    const cockpitDry = await page.screenshot({ type: 'png' });

    // Capture Dry 3 m Mechanic Close-up (car-local free camera ~3.0 m from front-right kneeling gunner + tyre-on + jackman)
    // Pick the garage side (pitSign) or opposite side facing the mechanic's chest/helmet!
    await page.evaluate(() => {
      const fm = window.__fm;
      const sg = (fm.world.path && fm.world.path.pit) ? fm.world.path.pit.sign : 1;
      // Mechanics on side = +sg face inward (-sg), so placing camera slightly forward/inboard around nose looks right at their front!
      const side = sg;
      fm.view.setFreeCam({
        pos: [-side * 0.55, 1.38, 3.85],
        look: [side * 1.48, 0.92, 1.85],
        fov: 38,
        frame: 'car',
      });
    });
    await waitRafFrames(page, 6);
    const closeupDry = await page.screenshot({ type: 'png' });

    // Switch live weather to Rain -> unpause briefly for 20 frames so rain streaks & wet specular settle -> pause!
    await page.evaluate(() => {
      const fm = window.__fm;
      fm.view.setFreeCam(null);
      fm.world.setWeather({ rain: 0.68, wet: 0.80, line: 0.80 });
      fm.api.resume();
    });
    await waitRafFrames(page, 22);
    await page.evaluate(() => { window.__fm.api.pause(); });
    await page.locator('.rc-cams button[data-cam="chase"]').click();
    await waitRafFrames(page, 6);
    const chaseRainStats = await page.evaluate(() => {
      const fm = window.__fm; const st = fm.view.stats();
      return { calls: st.calls, tier: fm.view.tier, renderScale: st.renderScale, wet: st.weather && st.weather.wet, rain: st.weather && st.weather.rain, crew: st.crew };
    });
    const chaseRain = await page.screenshot({ type: 'png' });

    await page.locator('.rc-cams button[data-cam="cockpit"]').click();
    await waitRafFrames(page, 6);
    const cockpitRain = await page.screenshot({ type: 'png' });

    await page.evaluate(() => {
      const fm = window.__fm;
      const sg = (fm.world.path && fm.world.path.pit) ? fm.world.path.pit.sign : 1;
      const side = sg;
      fm.view.setFreeCam({
        pos: [-side * 0.55, 1.38, 3.85],
        look: [side * 1.48, 0.92, 1.85],
        fov: 38,
        frame: 'car',
      });
    });
    await waitRafFrames(page, 6);
    const closeupRain = await page.screenshot({ type: 'png' });

    // Resume and let stop finish cleanly to verify midStopShaderLinks === 0 & real release!
    await page.evaluate(() => {
      window.__fm.view.setFreeCam(null);
      window.__fm.api.resume();
    });
    await page.waitForFunction(() => {
      const w = window.__fm && window.__fm.world;
      return !!(w && w.pit && w.pit.stopsCompleted >= 1 && w.pit.phase === 'out');
    }, null, { timeout: 15000 });
    await waitRafFrames(page, 6);

    const postStop = await page.evaluate((beforeLinks) => {
      const fm = window.__fm;
      const newLinks = window.__glLinkLog.slice(beforeLinks);
      return {
        stopsCompleted: fm.world.pit.stopsCompleted,
        finalCompound: fm.world.body.tyres.compound,
        glLinksAfter: window.__glLinkCount,
        midStopTotalShaderLinks: newLinks.length,
        midStopPitcrewShaderLinks: newLinks.filter(l => l.isPitcrew).length,
        midStopNewLinks: newLinks,
      };
    }, preStop.glLinksBefore);

    return {
      team: team.id,
      preStop,
      liveBench,
      drawCallAudit,
      cockpitDryStats,
      chaseRainStats,
      postStop,
      shots: { chaseDry, cockpitDry, closeupDry, chaseRain, cockpitRain, closeupRain },
    };
  } finally {
    await ctx.close();
  }
}

async function runWatchedTeam(browser, team, errors) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await attachErrorAndLinkHooks(page, errors);

  try {
    await bootCareerToWeekend(page, team.id, false);
    const raceRow = page.locator('ol.wk-list li.wk-ses.ready[data-session="race"]').first();
    await raceRow.waitFor({ state: 'visible', timeout: 10000 });
    await raceRow.locator('.wk-ses-actions button', { hasText: /^(Play|Watch)$/i }).first().click();

    await page.waitForFunction(() => {
      const fm = window.__fm;
      if (!fm || fm.mode !== 'watch' || !fm.ready || !fm.view || fm.view.flat) return false;
      const st = fm.view.stats && fm.view.stats();
      return !!(st && st.crew && st.crew.glb === true && st.crew.hasNearGlb === true && st.crew.suitAtlas);
    }, null, { timeout: 90000 });

    const startBtn = page.locator('.rc-grid [data-start]');
    if (await startBtn.count() && await startBtn.first().isVisible()) {
      await startBtn.first().click();
    }
    await page.waitForFunction(() => {
      const b = document.querySelector('.rc-panel .rc-pn-race .rc-box');
      return !!(b && !b.disabled);
    }, null, { timeout: 20000 });
    await waitRafFrames(page, 10);

    const init = await page.evaluate(() => {
      const fm = window.__fm;
      const pCars = fm.snapshot().cars.filter(c => c.isPlayer);
      return {
        driverId: pCars[0].driverId,
        comp: pCars[0].tyre.compound,
        glLinksBefore: window.__glLinkCount,
      };
    });

    // Box car 1 via HUD + switch to Pit camera
    const targetComp = init.comp === 'H' ? 'M' : 'H';
    const panel1 = page.locator('.rc-panel').first();
    await panel1.locator('.rc-pn-race .rc-box').click();
    const picker = panel1.locator('.rc-boxpick');
    await picker.waitFor({ state: 'visible', timeout: 6000 });
    await picker.locator(`.rc-bp-tyres button[data-c="${targetComp}"]`).click();
    await picker.locator('[data-bp="ok"]').click();

    await page.locator('.rc-cams button[data-cam="pit"]').click();
    await page.evaluate((id) => window.__fm.api.focus(id), init.driverId);

    // Run at 16x on live rAF until car enters pit lane, then drop to 1x
    await page.locator('.rc-speeds button[data-x="16"]').click();
    await page.waitForFunction((id) => {
      const c = window.__fm.snapshot().cars.find(x => x.driverId === id);
      return !!(c && c.inPit);
    }, init.driverId, { timeout: 25000 });
    await page.locator('.rc-speeds button[data-x="1"]').click();

    // Force clean Dry weather before Watched Pit Dry capture (career weekend weather is randomized)
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.race && fm.race.R && fm.race.R.wx) {
        fm.race.R.wx.rain = 0; fm.race.R.wx.wetness = 0; fm.race.R.wx.line = 0;
      }
      if (fm.view.weather && fm.view.weather.state) {
        fm.view.weather.state.rain = 0;
        fm.view.weather.state.wet = 0;
        fm.view.weather.state.overcast = 0;
      }
    });

    // Wait on live rAF until mid-stop (c.pit.t >= 0.85 s), sampling live FPS & telemetry
    const watchMetrics = await page.evaluate((driverId) => new Promise((resolve, reject) => {
      const fm = window.__fm;
      const dts = [];
      let prevT = performance.now();
      let maxCalls = 0, maxCrewTris = 0, maxNearFigs = 0;
      const tStart = performance.now();
      const tick = () => {
        const now = performance.now();
        const dtMs = now - prevT; prevT = now;
        if (dtMs > 1 && dtMs < 200) dts.push(dtMs);
        if (fm.race && fm.race.R && fm.race.R.wx) {
          fm.race.R.wx.rain = 0; fm.race.R.wx.wetness = 0; fm.race.R.wx.line = 0;
        }
        const st = fm.view.stats();
        if (st.calls > maxCalls) maxCalls = st.calls;
        if (st.crew) {
          if (st.crew.totalCrewTris > maxCrewTris) maxCrewTris = st.crew.totalCrewTris;
          if (st.crew.nearFigures > maxNearFigs) maxNearFigs = st.crew.nearFigures;
        }
        const c = fm.snapshot().cars.find(x => x.driverId === driverId);
        if (c && c.pitPhase === 'stop' && c.pit && c.pit.t >= 0.85) {
          fm.api.pause();
          const avgMs = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);
          const effectiveScale = Number.isFinite(st.renderScale)
            ? st.renderScale
            : Number(((fm.view.renderer ? fm.view.renderer.getPixelRatio() : 1) / (window.devicePixelRatio || 1)).toFixed(2));
          resolve({
            avgFps: Number((1000 / Math.max(1, avgMs)).toFixed(1)),
            tier: fm.view.tier,
            renderScale: effectiveScale,
            shed: st.shed || 0,
            callsNow: st.calls,
            maxCalls,
            crew: st.crew,
            maxCrewTris,
            maxNearFigs,
            pitT: Number(c.pit.t.toFixed(2)),
            pitDur: Number(c.pit.dur.toFixed(2)),
          });
          return;
        }
        if (now - tStart > 30000) {
          reject(new Error(`Timeout waiting for watched pit stop for ${driverId}`));
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }), init.driverId);

    await waitRafFrames(page, 6);
    const pitDry = await page.screenshot({ type: 'png' });
    const drawCallAudit = await page.evaluate(() => new Promise((resolve) => {
      const fm = window.__fm;
      const crewGroup = (fm.view.crew && fm.view.crew.group) || fm.view.scene.getObjectByName('pit-lane');
      const callsWithCrew = fm.view.stats().calls;
      const crewStats = fm.view.stats().crew;
      if (!crewGroup) {
        resolve({ callsWithCrew, callsWithoutCrew: callsWithCrew, pitcrewCalls: 0, crewStats });
        return;
      }
      crewGroup.visible = false;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const callsWithoutCrew = fm.view.stats().calls;
        crewGroup.visible = true;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          resolve({
            callsWithCrew,
            callsWithoutCrew,
            pitcrewCalls: callsWithCrew - callsWithoutCrew,
            crewStats,
          });
        }));
      }));
    }));

    // Switch live watched weather to Rain (unpause 20 frames at 1x so rain/wet ramp cleanly, then pause)
    await page.evaluate(() => {
      const fm = window.__fm;
      const wx = fm.race.R.wx;
      wx.rain = 0.68; wx.wetness = 0.80; wx.line = 0.80;
      if (fm.view.weather && fm.view.weather.state) {
        fm.view.weather.state.rain = 0.68;
        fm.view.weather.state.wet = 0.80;
        fm.view.weather.state.overcast = 0.72;
      }
      fm.api.resume();
    });
    await waitRafFrames(page, 18);
    await page.evaluate(() => {
      const fm = window.__fm;
      const wx = fm.race.R.wx;
      wx.rain = 0.68; wx.wetness = 0.80; wx.line = 0.80;
      fm.api.pause();
    });
    await waitRafFrames(page, 6);
    const pitRainStats = await page.evaluate((beforeLinks) => {
      const fm = window.__fm; const st = fm.view.stats();
      const newLinks = window.__glLinkLog.slice(beforeLinks);
      return {
        calls: st.calls,
        tier: fm.view.tier,
        renderScale: st.renderScale,
        crew: st.crew,
        midStopPitcrewShaderLinks: newLinks.filter(l => l.isPitcrew).length,
      };
    }, init.glLinksBefore);
    const pitRain = await page.screenshot({ type: 'png' });

    return { team: team.id, watchMetrics, drawCallAudit, pitRainStats, shots: { pitDry, pitRain } };
  } finally {
    await ctx.close();
  }
}

async function buildContactSheetJpeg(browser, outPath, title, tiles) {
  // tiles: Array<{ label: string, buf: Buffer }> (6 tiles -> 3 rows x 2 cols, each 960x540 -> 1968x1710 JPEG)
  const ctx = await browser.newContext({ viewport: { width: 1968, height: 1710 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  try {
    const dataUrls = tiles.map(t => ({ label: t.label, url: 'data:image/png;base64,' + t.buf.toString('base64') }));
    const jpgDataUrl = await page.evaluate(async ({ title, items }) => {
      const W = 960, H = 540, PAD = 16, HEAD = 48;
      const CW = PAD * 3 + W * 2;
      const CH = HEAD + PAD * 4 + H * 3;
      const cv = document.createElement('canvas');
      cv.width = CW; cv.height = CH;
      const g = cv.getContext('2d');
      g.fillStyle = '#0e1117';
      g.fillRect(0, 0, CW, CH);
      g.fillStyle = '#f3f6fb';
      g.font = 'bold 22px system-ui, -apple-system, sans-serif';
      g.fillText(title, PAD, 32);

      const imgs = await Promise.all(items.map(it => new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = it.url;
      })));
      for (let i = 0; i < imgs.length; i++) {
        const col = i % 2, row = Math.floor(i / 2);
        const x = PAD + col * (W + PAD);
        const y = HEAD + PAD + row * (H + PAD);
        g.drawImage(imgs[i], x, y, W, H);
        g.strokeStyle = 'rgba(255,255,255,0.22)';
        g.lineWidth = 2;
        g.strokeRect(x, y, W, H);
        // Clean corner badge
        const txt = items[i].label;
        g.font = 'bold 17px system-ui, -apple-system, sans-serif';
        const tw = g.measureText(txt).width;
        g.fillStyle = 'rgba(10,14,20,0.78)';
        g.fillRect(x + 8, y + 8, tw + 18, 28);
        g.fillStyle = '#ffffff';
        g.fillText(txt, x + 17, y + 28);
      }
      return cv.toDataURL('image/jpeg', 0.82);
    }, { title, items: dataUrls });

    const b64 = jpgDataUrl.replace(/^data:image\/jpeg;base64,/, '');
    fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
    return fs.statSync(outPath).size;
  } finally {
    await ctx.close();
  }
}

const errors = { console: [], page: [], http: [] };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

try {
  const drivenResults = [];
  const watchedResults = [];

  for (const team of TEAMS) {
    console.log(`[crew-def] Driven verification: ${team.label}...`);
    const dr = await runDrivenTeam(browser, team, errors);
    drivenResults.push(dr);
    console.log(`[crew-def] Driven ${team.label}: fps=${dr.liveBench.avgFps} (p50=${dr.liveBench.p50Fps}) tier=${dr.liveBench.tier} scale=${dr.liveBench.renderScale} calls=${dr.liveBench.callsNow} (max=${dr.liveBench.maxCalls}) pitcrewCalls=${dr.drawCallAudit.pitcrewCalls} pools=${dr.liveBench.crew.activePosePools}p+${dr.liveBench.crew.activeEqPools}e nearFigs=${dr.liveBench.maxNearFigs} crewTris=${dr.liveBench.maxCrewTris} pitLinks=${dr.postStop.midStopPitcrewShaderLinks} poseChg=${dr.liveBench.poseChanges}`);
    if (team.id === 'ferrari') console.log(`[crew-def] Driven Ferrari scene visible mesh breakdown:`, JSON.stringify(dr.drawCallAudit.byTop));

    console.log(`[crew-def] Watched Pit verification: ${team.label}...`);
    const wr = await runWatchedTeam(browser, team, errors);
    watchedResults.push(wr);
    console.log(`[crew-def] Watched ${team.label}: fps=${wr.watchMetrics.avgFps} tier=${wr.watchMetrics.tier} scale=${wr.watchMetrics.renderScale} calls=${wr.watchMetrics.callsNow} (max=${wr.watchMetrics.maxCalls}) pitcrewCalls=${wr.drawCallAudit.pitcrewCalls} pools=${wr.watchMetrics.crew.activePosePools}p+${wr.watchMetrics.crew.activeEqPools}e nearFigs=${wr.watchMetrics.maxNearFigs} crewTris=${wr.watchMetrics.maxCrewTris} pitLinks=${wr.pitRainStats.midStopPitcrewShaderLinks}`);
  }

  // Assemble 4 compact JPEG contact sheets
  const sheets = {};
  sheets.drivenDryBytes = await buildContactSheetJpeg(
    browser,
    path.join(OUT, 'sheet_driven_dry.jpg'),
    'Crew Definition — Driven Chase & Cockpit (Dry, High, 1.0x Scale)',
    drivenResults.flatMap((r, i) => [
      { label: `${TEAMS[i].label} — Driven Chase (Dry)`, buf: r.shots.chaseDry },
      { label: `${TEAMS[i].label} — Driven Cockpit (Dry)`, buf: r.shots.cockpitDry },
    ]),
  );
  sheets.drivenRainBytes = await buildContactSheetJpeg(
    browser,
    path.join(OUT, 'sheet_driven_rain.jpg'),
    'Crew Definition — Driven Chase & Cockpit (Rain, High, 1.0x Scale)',
    drivenResults.flatMap((r, i) => [
      { label: `${TEAMS[i].label} — Driven Chase (Rain)`, buf: r.shots.chaseRain },
      { label: `${TEAMS[i].label} — Driven Cockpit (Rain)`, buf: r.shots.cockpitRain },
    ]),
  );
  sheets.watchedPitBytes = await buildContactSheetJpeg(
    browser,
    path.join(OUT, 'sheet_watched_pit.jpg'),
    'Crew Definition — Watched Pit Camera (Dry & Rain, High, 1.0x Scale)',
    watchedResults.flatMap((r, i) => [
      { label: `${TEAMS[i].label} — Watched Pit (Dry)`, buf: r.shots.pitDry },
      { label: `${TEAMS[i].label} — Watched Pit (Rain)`, buf: r.shots.pitRain },
    ]),
  );
  sheets.closeup3mBytes = await buildContactSheetJpeg(
    browser,
    path.join(OUT, 'sheet_closeup_3m.jpg'),
    'Crew Definition — 3 m Mechanic Inspection Close-up (Dry & Rain, High, 1.0x Scale)',
    drivenResults.flatMap((r, i) => [
      { label: `${TEAMS[i].label} — 3 m Close-up (Dry)`, buf: r.shots.closeupDry },
      { label: `${TEAMS[i].label} — 3 m Close-up (Rain)`, buf: r.shots.closeupRain },
    ]),
  );

  // Validate hard budgets
  for (const r of drivenResults) {
    assert(r.liveBench.tier === 'high', `${r.team} driven dropped tier: ${r.liveBench.tier}`);
    assert(r.liveBench.renderScale >= 0.99, `${r.team} driven dropped renderScale: ${r.liveBench.renderScale}`);
    assert(r.liveBench.maxShed === 0, `${r.team} driven shedLevel=${r.liveBench.maxShed}`);
    assert(r.liveBench.maxNearFigs >= 14 && r.liveBench.maxNearFigs <= 19, `${r.team} driven nearFigs=${r.liveBench.maxNearFigs}`);
    assert(r.liveBench.maxCrewTris <= 350000, `${r.team} driven crewTris=${r.liveBench.maxCrewTris} > 350000`);
    assert(r.liveBench.crew.midFigures === 0, `${r.team} driven posePools0 leaked ${r.liveBench.crew.midFigures} figs`);
    assert(r.drawCallAudit.pitcrewCalls <= 32, `${r.team} driven pitcrewCalls=${r.drawCallAudit.pitcrewCalls} > 32`);
    assert(r.liveBench.poseChanges === 0 && r.liveBench.posChanges === 0 && r.liveBench.walkInstances === 0,
      `${r.team} driven still-pose violation: pose=${r.liveBench.poseChanges} pos=${r.liveBench.posChanges} walk=${r.liveBench.walkInstances}`);
    assert(r.postStop.midStopPitcrewShaderLinks === 0,
      `${r.team} driven pitcrew shader links=${r.postStop.midStopPitcrewShaderLinks}`);
  }
  for (const r of watchedResults) {
    assert(r.watchMetrics.tier === 'high', `${r.team} watched dropped tier: ${r.watchMetrics.tier}`);
    assert(r.watchMetrics.renderScale >= 0.99, `${r.team} watched dropped renderScale: ${r.watchMetrics.renderScale}`);
    assert(r.watchMetrics.maxNearFigs >= 14 && r.watchMetrics.maxNearFigs <= 19, `${r.team} watched nearFigs=${r.watchMetrics.maxNearFigs}`);
    assert(r.watchMetrics.maxCrewTris <= 350000, `${r.team} watched crewTris=${r.watchMetrics.maxCrewTris} > 350000`);
    assert(r.watchMetrics.crew.midFigures === 0, `${r.team} watched posePools0 leaked ${r.watchMetrics.crew.midFigures} figs`);
    assert(r.drawCallAudit.pitcrewCalls <= 32, `${r.team} watched pitcrewCalls=${r.drawCallAudit.pitcrewCalls} > 32`);
    assert(r.pitRainStats.midStopPitcrewShaderLinks === 0,
      `${r.team} watched pitcrew shader links=${r.pitRainStats.midStopPitcrewShaderLinks}`);
  }
  assert(errors.console.length === 0 && errors.page.length === 0 && errors.http.length === 0,
    `Unexpected errors: console=${errors.console.length} page=${errors.page.length} http=${errors.http.length}`);

  const report = {
    ok: true,
    sheets,
    driven: drivenResults.map(({ shots, ...rest }) => rest),
    watched: watchedResults.map(({ shots, ...rest }) => rest),
    errors,
  };
  fs.writeFileSync(path.join(OUT, 'crew_def_report.json'), JSON.stringify(report, null, 2));
  console.log('CREW_DEF_VERIFY_PASS', JSON.stringify({
    sheets,
    driven: report.driven.map(d => ({
      team: d.team,
      fps: d.liveBench.avgFps,
      p50Fps: d.liveBench.p50Fps,
      tier: d.liveBench.tier,
      scale: d.liveBench.renderScale,
      calls: d.liveBench.callsNow,
      maxCalls: d.liveBench.maxCalls,
      pitcrewCalls: d.drawCallAudit.pitcrewCalls,
      posePools: d.liveBench.crew.activePosePools,
      eqPools: d.liveBench.crew.activeEqPools,
      nearFigs: d.liveBench.maxNearFigs,
      nearTris: d.liveBench.maxNearTris,
      farTris: d.liveBench.maxFarTris,
      totalCrewTris: d.liveBench.maxCrewTris,
      pitLinks: d.postStop.midStopPitcrewShaderLinks,
      totalLinks: d.postStop.midStopTotalShaderLinks,
    })),
    watched: report.watched.map(w => ({
      team: w.team,
      fps: w.watchMetrics.avgFps,
      tier: w.watchMetrics.tier,
      scale: w.watchMetrics.renderScale,
      calls: w.watchMetrics.callsNow,
      maxCalls: w.watchMetrics.maxCalls,
      pitcrewCalls: w.drawCallAudit.pitcrewCalls,
      posePools: w.watchMetrics.crew.activePosePools,
      eqPools: w.watchMetrics.crew.activeEqPools,
      nearFigs: w.watchMetrics.maxNearFigs,
      totalCrewTris: w.watchMetrics.maxCrewTris,
      pitLinks: w.pitRainStats.midStopPitcrewShaderLinks,
    })),
  }));
} finally {
  await browser.close();
  server.close();
}
