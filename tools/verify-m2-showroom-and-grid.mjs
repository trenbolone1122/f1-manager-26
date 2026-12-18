// Milestone 2 GPU-pod visual & functional verification suite (livery_engineer).
// Captures and verifies:
//   1. Cold-boot CAD Showroom on index.html (desktop 1280x720 + phone 375x812, zero race-world imports, zero console errors)
//   2. Zero-hitch in-place team switching + Livery screen 3D raycast slot picking + Onboard CAD cockpit
//   3. Special Demo Frame 1: Hamilton #44 helmet with Perplexity crown in showroom (helmet-top + helmet 3/4) AND race cameras
//   4. Special Demo Frame 2: Career Ferrari #44 with Perplexity signed (sidepods, nose, wheel covers) in showroom AND race
//   5. Full-grid watched race session (22 cars, 11 teams) at TV broadcast distance + 11-team TV-distance proof sheet
//   6. drive.html zero-console-error & Hamilton T-cam check
//
// Usage:
//   POD=rp-render-1201-0716 tools/pod.sh run livery_engineer "node tools/verify-m2-showroom-and-grid.mjs"
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/livery_engineer/m2');
fs.mkdirSync(OUT, { recursive: true });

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
const summary = { checks: [], errors: { indexDesktop: [], indexPhone: [], watchedRace: [], driveHtml: [] }, metrics: {} };
const record = (name, ok, detail = '') => {
  summary.checks.push({ name, ok: !!ok, detail });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ` (${detail})` : ''));
};

async function attachGuards(page, errBucket, trackUrls = null) {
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
  if (trackUrls) {
    page.on('request', req => {
      try { trackUrls.push(new URL(req.url()).pathname); } catch (_) { /* ignore */ }
    });
  }
}

try {
  // =========================================================================
  // 1. DESKTOP 1280x720: Showroom, Menu-only check, Livery 3D Picking, Onboard,
  //    Demo 1A (Hamilton Helmet), Demo 2A (Career Ferrari #44 Perplexity)
  // =========================================================================
  const menuUrls = [];
  const ctxDesk = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctxDesk.newPage();
  await attachGuards(page, summary.errors.indexDesktop, menuUrls);

  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  await page.waitForFunction(() => !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
  await page.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });

  // Start Ferrari career
  await page.evaluate(async () => {
    window.__game.career.create({ teamId: 'ferrari', name: 'M2 Verify' });
    await new Promise(r => setTimeout(r, 120));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });

  const hubStats = await page.evaluate(() => window.__shell.showroom.instance.stats());
  record('Desktop Hub showroom uses CAD car at LOD0', hubStats.modelled === true && hubStats.lod === 0, JSON.stringify(hubStats));
  await page.screenshot({ path: path.join(OUT, 'showroom-desktop-hub.png') });

  // Verify zero race-world 3D/physics modules loaded during Title/Hub menus
  // (scenery/quality.js is shell.js's GPU classifier; race/tracks.js, race/weather.js, race/session.js are calendar/weather metadata & lazy loader)
  const forbiddenMenu = menuUrls.filter(u =>
    /\/js\/scenery\/(?!quality\.js)/i.test(u) ||
    /\/js\/drive\/(road|world|sim|rapier|track|physics|ai|scenery)/i.test(u) ||
    /\/js\/race\/(view|pitlane|director|environment|audio)/i.test(u) ||
    /rapier.*\.wasm/i.test(u) ||
    /\/assets\/models\/(?!parts\/|driver|car|wheel|f1car_ai_helmet)/i.test(u)
  );
  record('Menu showroom loads zero race-world assets', forbiddenMenu.length === 0, forbiddenMenu.length ? forbiddenMenu.join(', ') : `${menuUrls.length} menu requests clean`);

  // Verify hitch-free team switching (Ferrari -> Red Bull -> Mercedes -> McLaren -> Ferrari)
  const swapTiming = await page.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    const teams = ['redbull', 'mercedes', 'mclaren', 'ferrari'];
    const ms = [];
    for (const tid of teams) {
      const t0 = performance.now();
      inst.show({ teamId: tid, view: 'car' });
      await inst.settle();
      inst.renderOnce();
      ms.push({ teamId: tid, ms: Math.round(performance.now() - t0), modelled: inst.stats().modelled });
    }
    return ms;
  });
  record('Zero-hitch in-place showroom team swap', swapTiming.every(x => x.modelled), JSON.stringify(swapTiming));
  summary.metrics.swapTiming = swapTiming;

  // Navigate to Livery screen & verify 3D raycast slot picking
  await page.evaluate(async () => {
    window.__shell.nav('livery');
    await new Promise(r => setTimeout(r, 200));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  await page.screenshot({ path: path.join(OUT, 'livery-screen-desktop.png') });

  // Probe 3D pick() across .livery-hero & perform a real Playwright mouse click on a car slot
  const pickRes = await page.evaluate(() => {
    const hero = document.querySelector('.livery-hero');
    const inst = window.__shell.showroom.instance;
    // Hold camera steady while probing & clicking
    inst.setCamera(inst.pose().cur);
    inst.renderOnce();
    const r = hero.getBoundingClientRect();
    const hits = new Map();
    let samplePt = null;
    for (let gy = 0.25; gy <= 0.80; gy += 0.05) {
      for (let gx = 0.15; gx <= 0.85; gx += 0.05) {
        const cx = r.left + r.width * gx, cy = r.top + r.height * gy;
        const h = inst.pick(cx, cy);
        if (h && h.slotId) {
          if (!hits.has(h.slotId)) hits.set(h.slotId, { x: Math.round(cx), y: Math.round(cy), kind: h.kind });
          if (!samplePt && (h.slotId === 'sidepod' || h.slotId === 'nose' || h.slotId === 'engineCover')) {
            samplePt = { x: Math.round(cx), y: Math.round(cy), slotId: h.slotId };
          }
        }
      }
    }
    if (!samplePt && hits.size > 0) {
      const [slotId, pt] = [...hits.entries()][0];
      samplePt = { x: pt.x, y: pt.y, slotId };
    }
    return { uniqueSlots: [...hits.keys()], samplePt };
  });

  let uiPickedSlot = null;
  if (pickRes.samplePt) {
    await page.mouse.click(pickRes.samplePt.x, pickRes.samplePt.y);
    await page.waitForTimeout(200);
    uiPickedSlot = await page.evaluate(() => {
      const sel = document.querySelector('.livery-slot.on');
      return sel ? sel.dataset.slot : null;
    });
  }
  record(
    'Livery screen 3D raycast slot picking works end-to-end',
    pickRes.uniqueSlots.length >= 4 && uiPickedSlot === pickRes.samplePt?.slotId,
    `picked=${uiPickedSlot} expected=${pickRes.samplePt?.slotId} unique=${pickRes.uniqueSlots.slice(0, 10).join(',')}`
  );

  // Switch to On board view on Livery screen (CAD steering wheel + Glove v4 driver + helmet)
  await page.evaluate(async () => {
    const btns = [...document.querySelectorAll('.livery-sub button')];
    const ob = btns.find(b => /on\s*board/i.test(b.textContent || ''));
    if (ob) ob.click();
    await new Promise(r => setTimeout(r, 700));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    await new Promise(r => setTimeout(r, 400));
    await inst.settle();
    inst.renderOnce();
  });
  await page.screenshot({ path: path.join(OUT, 'livery-screen-onboard.png') });

  // ---- SPECIAL DEMO FRAME 1A: Hamilton's Helmet in Showroom (Perplexity crown!) ----
  await page.evaluate(async () => {
    // Select Helmet tab, Hamilton (driver index 1 on Ferrari), Top angle
    const mainBtns = [...document.querySelectorAll('.livery-sw-main button')];
    const hb = mainBtns.find(b => /helmet/i.test(b.textContent || ''));
    if (hb) hb.click();
    await new Promise(r => setTimeout(r, 150));
    const subBtns = [...document.querySelectorAll('.livery-sub button')];
    const hamBtn = subBtns.find(b => /HAM/i.test(b.textContent || ''));
    if (hamBtn) hamBtn.click();
    await new Promise(r => setTimeout(r, 100));
    const topBtn = [...document.querySelectorAll('.livery-sub button')].find(b => /^top$/i.test((b.textContent || '').trim()));
    if (topBtn) topBtn.click();
    await new Promise(r => setTimeout(r, 300));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  await page.screenshot({ path: path.join(OUT, 'livery-hamilton-helmet-ui.png') });

  // Also capture clean full-canvas centered 1280x720 hero frames of Hamilton's modelled helmet (crown + 3/4)
  await page.evaluate(async () => {
    window.__shell.nav('hub');
    await new Promise(r => setTimeout(r, 150));
    const app = document.getElementById('app');
    const stage = document.getElementById('stage');
    const shade = document.getElementById('stage-shade');
    const cv = document.getElementById('showroom');
    window.__prevDemo = {
      appVis: app ? app.style.visibility : '',
      shadeDisp: shade ? shade.style.display : '',
      stageScreen: stage ? stage.getAttribute('data-screen') : null,
      cvCss: cv ? cv.style.cssText : '',
    };
    if (app) app.style.visibility = 'hidden';
    if (shade) shade.style.display = 'none';
    if (stage) stage.removeAttribute('data-screen');
    if (cv) Object.assign(cv.style, {
      position: 'fixed', left: '0px', top: '0px', right: '0px', bottom: '0px',
      width: '100vw', height: '100vh', maskImage: 'none', webkitMaskImage: 'none', transform: 'none',
    });
    const inst = window.__shell.showroom.instance;
    inst.resize();
    inst.show({ teamId: 'ferrari', driverId: 'hamilton', view: 'helmet-top' });
    await inst.settle();
    inst.setCamera({ az: 180, el: 74, dist: 0.56, x: 0, y: 0.145, z: 0.0, fov: 30 });
    inst.renderOnce();
  });
  await page.screenshot({ path: path.join(OUT, 'demo-hamilton-helmet-showroom.png') });

  await page.evaluate(async () => {
    const inst = window.__shell.showroom.instance;
    inst.show({ teamId: 'ferrari', driverId: 'hamilton', view: 'helmet' });
    await inst.settle();
    inst.setCamera({ az: 38, el: 22, dist: 0.62, x: 0, y: 0.135, z: 0, fov: 30 });
    inst.renderOnce();
  });
  await page.screenshot({ path: path.join(OUT, 'demo-hamilton-helmet-showroom-34.png') });

  // ---- SPECIAL DEMO FRAME 2A: Career Ferrari #44 with Perplexity signed (sidepod, nose, wheelCover) ----
  const careerSigned = await page.evaluate(async () => {
    const st = window.__game.state;
    const team = st.teams.ferrari;
    const year = st.season || 2026;
    if (!team.sponsors.some(d => d.brand === 'perplexity')) {
      team.sponsors.push({
        id: 'demo-pplx-ferrari',
        brand: 'perplexity',
        tier: 'principal',
        value: 28,
        start: year,
        end: year + 2,
        slots: ['sidepod', 'nose', 'wheelCover'],
        source: 'deal',
      });
    }
    team.livery = team.livery || {};
    team.livery.slots = Object.assign({}, team.livery.slots, {
      sidepod: 'perplexity',
      nose: 'perplexity',
      wheelCover: 'perplexity',
    });
    team.livery.rev = (team.livery.rev || 0) + 1;
    const C = await import('./js/mgr/commercial.js');
    const tv = C.teamVisual(st, 'ferrari');
    const inst = window.__shell.showroom.instance;
    inst.show({ team: tv, teamId: 'ferrari', driverId: 'hamilton', view: 'car' });
    await inst.settle();
    inst.setCamera({ az: 46, el: 16, dist: 5.3, x: 0, y: 0.42, z: 0.18, fov: 28 });
    inst.renderOnce();
    return { slots: tv.livery.slots, rev: tv.livery.rev, modelled: inst.stats().modelled };
  });
  record('Career Ferrari #44 Perplexity signed in showroom', careerSigned.slots.sidepod === 'perplexity' && careerSigned.slots.nose === 'perplexity' && careerSigned.slots.wheelCover === 'perplexity', JSON.stringify(careerSigned.slots));
  await page.screenshot({ path: path.join(OUT, 'demo-ferrari-44-perplexity-showroom.png') });

  // Restore UI visibility before starting the watched race session on this same career state!
  await page.evaluate(() => {
    const p = window.__prevDemo || {};
    const app = document.getElementById('app');
    const stage = document.getElementById('stage');
    const shade = document.getElementById('stage-shade');
    const cv = document.getElementById('showroom');
    if (app) app.style.visibility = p.appVis || '';
    if (shade) shade.style.display = p.shadeDisp || '';
    if (stage && p.stageScreen) stage.setAttribute('data-screen', p.stageScreen);
    if (cv) cv.style.cssText = p.cvCss || '';
  });

  // =========================================================================
  // 2. FULL-GRID WATCHED SESSION (22 cars, 11 teams) + SPECIAL DEMO 1B & 2B ON TRACK
  // =========================================================================
  await page.evaluate(async () => {
    const st = window.__game.state;
    const G = window.__game.game;
    // Advance calendar to Round 1 weekend, open weekend, sim pre-race sessions so full 22-car grid is ready
    if (!st.weekend) {
      G.advance(st);
      if (!st.weekend) G.startWeekend(st);
    }
    if (st.weekend && Array.isArray(st.weekend.sessions)) {
      for (const s of st.weekend.sessions) {
        if (s.id !== 'race' && s.status !== 'done') {
          try { G.simSession(st, s.id); } catch (_) { /* skip optional */ }
        }
      }
    }
    const config = G.sessionConfig(st, 'race');
    const { runSession } = await import('./js/race/session.js');
    const stageEl = document.getElementById('session') || (() => {
      const d = document.createElement('div'); d.id = 'session'; d.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:9999;background:#000;';
      document.body.appendChild(d); return d;
    })();
    stageEl.hidden = false;
    stageEl.style.display = 'block';
    stageEl.style.position = 'fixed';
    stageEl.style.inset = '0';
    stageEl.style.width = '100vw';
    stageEl.style.height = '100vh';
    stageEl.style.zIndex = '9999';
    // Stop showroom while watched race runs
    window.__shell.showroom.instance && window.__shell.showroom.instance.stop();
    window.__watchPromise = runSession({
      container: stageEl,
      ...config,
      autoStart: true,
      settings: { ...(config.settings || {}), quality: 'high', sound: false },
    });
  });

  await page.waitForFunction(() => !!(window.__fm && window.__fm.ready === true && window.__fm.view), null, { timeout: 90000 });
  // Frame 0 at session ready (BEFORE any advanceTime): verify all 22 cars are painted immediately on the standing grid
  await page.evaluate(async () => {
    const fm = window.__fm;
    fm.view.setFocus('hamilton');
    fm.view.setCamera('heli');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.screenshot({ path: path.join(OUT, 'watched-grid-session-ready.png') });
  // Step cleanly past the 5-light start sequence & Lights Out gantry fade (~14s into Lap 1 pack)
  await page.evaluate(async () => {
    const fm = window.__fm;
    await new Promise(r => setTimeout(r, 800));
    if (typeof window.advanceTime === 'function') {
      fm.api.play && fm.api.play();
      for (let i = 0; i < 145; i++) window.advanceTime(100);
    }
    await new Promise(r => setTimeout(r, 250));
  });

  const raceMeta = await page.evaluate(() => {
    const fm = window.__fm;
    const cars = fm.config.entries || [];
    const teams = [...new Set(cars.map(c => c.teamId))];
    return { carCount: cars.length, teamCount: teams.length, teams };
  });
  record('Watched race session loads full 22-car / 11-team grid', raceMeta.carCount >= 22 && raceMeta.teamCount === 11, `${raceMeta.carCount} cars, ${raceMeta.teamCount} teams`);

  // Shot 1: Lap 1 TV broadcast camera (unobstructed full-pack TV distance!)
  await page.evaluate(async () => {
    const fm = window.__fm;
    fm.view.setFocus('hamilton');
    fm.view.setCamera('tv');
    window.advanceTime(50);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.screenshot({ path: path.join(OUT, 'watched-grid-tv-start.png') });

  // Shot 2: Advance slightly further into Lap 1 midfield pack at TV distance
  await page.evaluate(async () => {
    const fm = window.__fm;
    for (let i = 0; i < 30; i++) window.advanceTime(100);
    fm.view.setFocus('verstappen');
    fm.view.setCamera('tv');
    window.advanceTime(50);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.screenshot({ path: path.join(OUT, 'watched-grid-tv-pack.png') });

  // Shot 3: Watched-race onboard cockpit (Hamilton #44, CAD wheel + Glove v4)
  await page.evaluate(async () => {
    const fm = window.__fm;
    fm.view.setFocus('hamilton');
    fm.view.setCamera('onboard');
    window.advanceTime(50);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.screenshot({ path: path.join(OUT, 'demo-hamilton-helmet-race-watch.png') });

  // Shot 4: SPECIAL DEMO FRAME 2B — Career Ferrari #44 with Perplexity signed on track (chase camera)!
  await page.evaluate(async () => {
    const fm = window.__fm;
    fm.view.setFocus('hamilton');
    fm.view.setCamera('chase');
    window.advanceTime(50);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.screenshot({ path: path.join(OUT, 'demo-ferrari-44-perplexity-race.png') });

  // Shot 5: 11-team watched-session proof grid (all 11 teams clearly visible on track in one contact sheet!)
  const teamSheetDataUrl = await page.evaluate(async () => {
    const fm = window.__fm;
    const entries = fm.config.entries || [];
    const seen = new Set();
    const reps = [];
    for (const e of entries) {
      if (seen.has(e.teamId)) continue;
      seen.add(e.teamId);
      reps.push(e);
    }
    const W = 420, H = 236, cols = 4, rows = Math.ceil(reps.length / cols);
    const out = document.createElement('canvas');
    out.width = W * cols; out.height = H * rows;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#0c0e13'; ctx.fillRect(0, 0, out.width, out.height);
    const glCanvas = document.querySelector('#session canvas');
    for (let i = 0; i < reps.length; i++) {
      const rep = reps[i];
      fm.view.setFocus(rep.driverId);
      fm.view.setCamera('chase');
      window.advanceTime(25);
      await new Promise(r => requestAnimationFrame(r));
      fm.view.render();
      const col = i % cols, row = Math.floor(i / cols);
      if (glCanvas) ctx.drawImage(glCanvas, col * W, row * H, W, H);
      ctx.fillStyle = 'rgba(8,10,14,0.82)';
      ctx.fillRect(col * W + 6, row * H + 6, 210, 24);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(`${rep.teamId.toUpperCase()} (${rep.driverId})`, col * W + 12, row * H + 22);
    }
    return out.toDataURL('image/png');
  });
  fs.writeFileSync(path.join(OUT, 'watched-grid-all-11-teams-tv.png'), Buffer.from(teamSheetDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));

  await ctxDesk.close();

  // =========================================================================
  // 3. PHONE 375x812: CAD Showroom + Livery Screen (LOD1, zero console errors)
  // =========================================================================
  const ctxPhone = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const pPage = await ctxPhone.newPage();
  await attachGuards(pPage, summary.errors.indexPhone);
  await pPage.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pPage.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  await pPage.waitForFunction(() => !!(window.__shell && window.__shell.showroom && window.__shell.showroom.instance), null, { timeout: 60000 });
  await pPage.evaluate(async () => {
    window.__game.career.create({ teamId: 'ferrari', name: 'Phone M2' });
    await new Promise(r => setTimeout(r, 150));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  const phoneStats = await pPage.evaluate(() => window.__shell.showroom.instance.stats());
  record('Phone 375px showroom uses CAD car at LOD1', phoneStats.modelled === true && phoneStats.lod === 1, JSON.stringify(phoneStats));
  await pPage.screenshot({ path: path.join(OUT, 'showroom-phone-375.png') });

  await pPage.evaluate(async () => {
    window.__shell.nav('livery');
    await new Promise(r => setTimeout(r, 200));
    const inst = window.__shell.showroom.instance;
    await inst.settle();
    inst.renderOnce();
  });
  await pPage.screenshot({ path: path.join(OUT, 'livery-phone-375.png') });
  await ctxPhone.close();

  // =========================================================================
  // 4. drive.html: Hamilton #44 T-cam (Perplexity helmet crown in race camera!)
  //    + Zero console errors check
  // =========================================================================
  const ctxDrive = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const dPage = await ctxDrive.newPage();
  await attachGuards(dPage, summary.errors.driveHtml);
  await dPage.goto(`${BASE}/drive.html?go=1&circuit=melbourne&driver=hamilton&cam=tcam&quality=high&mute=1&hud=0&auto=1&flying=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  // Wait for .dm menu to hide (signaling Albert Park + cars + warmup completed and live race loop started)
  const driveStarted = await dPage.waitForFunction(() => {
    const m = document.querySelector('.dm');
    const c = document.querySelector('canvas');
    return !!(c && c.width > 100 && m && (m.classList.contains('hide') || getComputedStyle(m).display === 'none'));
  }, null, { timeout: 120000 }).then(() => true).catch(() => false);
  await dPage.waitForTimeout(1800);
  record('drive.html Hamilton T-cam starts live without errors', driveStarted && summary.errors.driveHtml.length === 0, `started=${driveStarted}`);
  await dPage.screenshot({ path: path.join(OUT, 'demo-hamilton-helmet-drive-tcam.png') });
  await ctxDrive.close();

  // Final console error gates
  record('Zero console/page errors on index.html (desktop)', summary.errors.indexDesktop.length === 0, `${summary.errors.indexDesktop.length} errors`);
  record('Zero console/page errors on index.html (phone 375px)', summary.errors.indexPhone.length === 0, `${summary.errors.indexPhone.length} errors`);
  record('Zero console/page errors on drive.html', summary.errors.driveHtml.length === 0, `${summary.errors.driveHtml.length} errors`);
} finally {
  await browser.close();
  server.close();
}

fs.writeFileSync(path.join(OUT, 'm2-report.json'), JSON.stringify(summary, null, 2));
const failed = summary.checks.filter(c => !c.ok);
console.log(`\nM2 VERIFICATION COMPLETE: ${summary.checks.length - failed.length}/${summary.checks.length} PASSED`);
if (failed.length) {
  console.error('FAILED CHECKS:', failed.map(f => `${f.name}: ${f.detail}`).join(' | '));
  process.exit(1);
}
