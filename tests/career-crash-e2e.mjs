// Real-keyboard end-to-end verification for career driven crashes and demo crash framing.
// Runs on the GPU pod with one browser launch, real WebGL rendering, and real keyboard events.
// Usage:
//   node tests/career-crash-e2e.mjs --out out/physics_engineer/career-crash --demo out/physics_engineer/demo-crash
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d = '') => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', path.join(ROOT, 'out/physics_engineer/career-crash')));
const DEMO = path.resolve(arg('demo', path.join(ROOT, 'out/physics_engineer/demo-crash')));
const WAIT_SCALE = Math.max(0.5, Number(arg('wait-scale', process.env.E2E_TIMEOUT_SCALE || '1')) || 1);
const scaledMs = (ms) => Math.round(ms * WAIT_SCALE);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DEMO, { recursive: true });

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
  '.avif': 'image/avif',
  '.ktx2': 'image/ktx2',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent((req.url || '/').split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

let failed = 0;
function check(cond, msg) {
  if (cond) console.log('  PASS ' + msg);
  else { failed++; console.error('  FAIL ' + msg); }
}

const readFixture = (name) => fs.readFileSync(path.join(ROOT, 'dev/fixtures', name), 'utf8');

async function attachPage(context, { width = 1280, height = 720 } = {}) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  const logs = [];
  await page.route('**/api/**', (r) => {
    const isList = r.request().method() === 'GET' && /\/api\/(saves|find)(\?|$)/.test(r.request().url());
    return r.fulfill({ status: 200, contentType: 'application/json', body: isList ? '[]' : '{"ok":true}' });
  });
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' || t === 'warning') {
      const txt = m.text();
      if (/GPU stall|GL Driver Message|AudioContext/.test(txt)) return;
      logs.push(`[${t}] ${txt}`.slice(0, 400));
    }
  });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + String(e && e.stack || e).slice(0, 500)));
  page.on('response', (r) => {
    if (r.status() >= 400 && !/\/api\//.test(r.url())) logs.push(`[http ${r.status()}] ${r.url()}`);
  });
  return { page, logs };
}

async function openManager(page, logs = null) {
  const timeout = scaledMs(90000);
  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  try {
    await page.waitForFunction(() => window.__ready === true && !!window.__game, null, { timeout });
  } catch (err) {
    const boot = await page.evaluate(() => {
      const b = document.getElementById('boot');
      return {
        ready: !!window.__ready,
        hasGame: !!window.__game,
        progress: b ? b.dataset.progress || null : null,
        phase: b && b.querySelector('.boot-phase') ? b.querySelector('.boot-phase').textContent : null,
        bootError: b && b.querySelector('.boot-error') ? b.querySelector('.boot-error').textContent : null,
      };
    }).catch(() => null);
    throw new Error(`Timed out waiting for manager boot after ${timeout}ms; boot=${JSON.stringify(boot)} logs=${JSON.stringify(logs ? logs.slice(0, 6) : [])}`, { cause: err });
  }
}

async function loadFixtureInApp(page, fixtureName) {
  const txt = readFixture(fixtureName);
  await page.evaluate((text) => {
    const { game, career } = window.__game;
    const st = game.deserialize(text);
    career.begin(st);
  }, txt);
  await page.waitForTimeout(250);
}

async function navRail(page, label) {
  const btn = page.locator('.rail button.rail-link', { hasText: label }).first();
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
  await page.waitForTimeout(200);
}

async function enableDriveAndLaunchHamilton(page, logs = null) {
  await navRail(page, 'Settings');
  const toggle = page.locator('label.toggle', { hasText: 'Drive sessions yourself' }).first();
  await toggle.waitFor({ state: 'visible', timeout: 8000 });
  const box = toggle.locator('input[type="checkbox"]');
  if (!(await box.isChecked())) await toggle.click();
  await page.waitForTimeout(150);

  await navRail(page, 'Race weekend');
  const raceRow = page.locator('li.wk-ses[data-session="race"]');
  await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 8000 });
  await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
  await page.waitForTimeout(120);
  await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Hamilton' }).click();
  await page.waitForTimeout(120);
  await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();

  const driveTimeout = scaledMs(120000);
  try {
    await page.waitForFunction(() => {
      if (typeof window.render_game_to_text !== 'function') return false;
      const s = JSON.parse(window.render_game_to_text());
      return s && s.screen === 'drive_session' && s.ready === true;
    }, null, { timeout: driveTimeout });
  } catch (err) {
    const diag = await page.evaluate(() => {
      const ld = document.querySelector('.rc-loading');
      const fill = ld && ld.querySelector('.rc-loading-fill');
      const dot = ld && ld.querySelector('.rc-loading-dot');
      const sub = dot && dot.nextElementSibling;
      let textState = null;
      try { textState = typeof window.render_game_to_text === 'function' ? JSON.parse(window.render_game_to_text()) : null; } catch (_) {}
      return {
        textState,
        loadingPct: fill ? fill.style.width : null,
        loadingLabel: sub ? sub.textContent : null,
        fmMode: window.__fm && window.__fm.mode,
        fmReady: window.__fm && window.__fm.ready,
      };
    }).catch(() => null);
    throw new Error(`Timed out waiting for drive_session ready after ${driveTimeout}ms; diag=${JSON.stringify(diag)} logs=${JSON.stringify(logs ? logs.slice(0, 6) : [])}`, { cause: err });
  }

  const gridStartBtn = page.locator('.rc-grid button.rc-btn.primary');
  await gridStartBtn.waitFor({ state: 'visible', timeout: scaledMs(15000) });
  await gridStartBtn.click();
  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) {
      window.advanceTime(500);
      if (window.__fm && window.__fm.world && window.__fm.world.phase === 'racing') break;
    }
  });
}

async function sampleDriveTelemetry(page, baseY) {
  return await page.evaluate((y0) => {
    const w = window.__fm.world;
    const b = w.body;
    const ds = b.damageState || {};
    const pt = w.path && w.path.at ? w.path.at(b.s) : null;
    const surfY = pt && Number.isFinite(pt.y) ? pt.y : y0;
    const liftCm = Math.max(0, (b.y - surfY) * 100);
    const yawRate = Math.abs(b.r || 0);
    return {
      t: Number((w.raceTime || 0).toFixed(3)),
      phase: w.phase,
      kmh: Math.round((b.speed || 0) * 3.6),
      dmg: Number((b.damage || 0).toFixed(4)),
      dmgPct: Math.round((b.damage || 0) * 100),
      ver: ds.version || 0,
      fwDet: !!(ds.detached && ds.detached.frontWing),
      rwDet: !!(ds.detached && ds.detached.rearWing),
      spots: Array.isArray(ds.spots) ? ds.spots.length : 0,
      debris: Array.isArray(b.debris) ? b.debris.length : 0,
      out: !!b.out,
      reason: b.reason || '',
      liftCm: Number(liftCm.toFixed(2)),
      rollDeg: Number((Math.abs(b.roll || 0) * 57.2958).toFixed(2)),
      pitchDeg: Number((Math.abs(b.pitch || 0) * 57.2958).toFixed(2)),
      yawRate: Number(yawRate.toFixed(3)),
      modal: window.__fm.ui && window.__fm.ui.modal ? window.__fm.ui.modal : '',
    };
  }, baseY);
}

async function stitchStrip(panels, outFile, title) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 320 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const items = panels.map((x) => ({
    label: x.label,
    src: 'data:image/png;base64,' + fs.readFileSync(x.path).toString('base64'),
  }));
  await p.setContent(`<!doctype html><html><body style="margin:0;background:#0a0a10;font-family:system-ui,sans-serif;color:#eee;padding:10px;box-sizing:border-box;">
    <div style="font:700 15px/1.2 monospace;margin-bottom:8px;color:#fff;">${title}</div>
    <div style="display:flex;gap:8px;">
      ${items.map((it) => `<div style="flex:1;display:flex;flex-direction:column;gap:4px;">
        <img src="${it.src}" style="width:100%;height:auto;display:block;border-radius:3px;border:1px solid rgba(255,255,255,.15);" />
        <div style="font:600 12px/1.2 monospace;color:#d6dce8;">${it.label}</div>
      </div>`).join('')}
    </div>
  </body></html>`, { waitUntil: 'load' });
  await p.waitForTimeout(80);
  await p.screenshot({ path: outFile, fullPage: true });
  await ctx.close();
  console.log('  STRIP ' + path.relative(ROOT, outFile));
}

// ========================================================================= PART A: Career Moderate Crash -> Hand-back -> Career Result
async function runPartA() {
  console.log('=== PART A: Career Moderate Crash -> Pit-Wall Hand-Back -> Career Result ===');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const { page, logs } = await attachPage(ctx);
  try {
    await openManager(page, logs);
    await loadFixtureInApp(page, 'mixed-weekend-race.json');
    const beforeState = await page.evaluate(() => ({
      round: window.__game.state.round,
      date: window.__game.state.date,
    }));

    await enableDriveAndLaunchHamilton(page, logs);
    await page.evaluate(() => { window.__noReloadToken = 'career_crash_alive'; });
    const baseInfo = await page.evaluate(() => {
      const fills = {};
      document.querySelectorAll('.dr-dmg-svg [data-dp]').forEach((el) => { fills[el.dataset.dp] = el.style.fill; });
      return { y0: window.__fm.world.body.y, fills, driverId: window.__fm.drivenDriverId };
    });
    check(baseInfo.driverId === 'hamilton', `Part A: entered career driven race as Hamilton (got ${baseInfo.driverId})`);

    // Real keyboard input: hold W for 6.2s from lights out, then release and coast into Zandvoort Turn 1 Tarzan.
    await page.keyboard.down('KeyW');
    for (let i = 0; i < 62; i++) {
      await page.evaluate(() => window.advanceTime(100));
    }
    await page.keyboard.up('KeyW');

    let peakLift = 0, peakRoll = 0, peakPitch = 0, peakYaw = 0, peakDebris = 0, hitSpeed = 0, hitT = -1;
    let prevKmh = 0;
    const stripPanels = [];
    const preFramePath = path.join(DEMO, 'zand_01_pre.png');
    let savedPre = false;
    let impactStep = -1;

    for (let step = 0; step < 65; step++) {
      await page.evaluate(() => window.advanceTime(100));
      const s = await sampleDriveTelemetry(page, baseInfo.y0);
      if (s.liftCm > peakLift) peakLift = s.liftCm;
      if (s.rollDeg > peakRoll) peakRoll = s.rollDeg;
      if (s.pitchDeg > peakPitch) peakPitch = s.pitchDeg;
      if (s.yawRate > peakYaw) peakYaw = s.yawRate;
      if (s.debris > peakDebris) peakDebris = s.debris;

      if (hitT < 0 && s.t >= 9.2 && !savedPre) {
        await page.screenshot({ path: preFramePath });
        stripPanels.push({ path: preFramePath, label: `t=${s.t.toFixed(1)}s | ${s.kmh}km/h | pre-impact` });
        savedPre = true;
      }
      if (hitT < 0 && s.dmg >= 0.25) {
        hitT = s.t;
        hitSpeed = prevKmh;
        impactStep = step;
        const p0 = path.join(DEMO, 'zand_02_hit.png');
        await page.screenshot({ path: p0 });
        stripPanels.push({ path: p0, label: `t=${s.t.toFixed(1)}s | ${s.kmh}km/h | dmg ${s.dmgPct}% deb ${s.debris}` });
      }
      if (impactStep >= 0) {
        const dtSteps = step - impactStep;
        if (dtSteps === 2 || dtSteps === 5 || dtSteps === 9) {
          const idx = stripPanels.length + 1;
          const pf = path.join(DEMO, `zand_0${idx}.png`);
          await page.screenshot({ path: pf });
          stripPanels.push({ path: pf, label: `t=${s.t.toFixed(1)}s | ${s.kmh}km/h | dmg ${s.dmgPct}% deb ${s.debris}` });
          if (dtSteps === 2) {
            fs.copyFileSync(pf, path.join(DEMO, 'zandvoort_tarzan_hero.png'));
            fs.copyFileSync(pf, path.join(OUT, '01_moderate_crash_drive.png'));
          }
        }
        if (dtSteps >= 11) break;
      }
      prevKmh = s.kmh;
    }

    const postCrash = await sampleDriveTelemetry(page, baseInfo.y0);
    const svgCheck = await page.evaluate((beforeFills) => {
      const fills = {};
      document.querySelectorAll('.dr-dmg-svg [data-dp]').forEach((el) => { fills[el.dataset.dp] = el.style.fill; });
      const changed = Object.keys(fills).some((k) => fills[k] && fills[k] !== beforeFills[k]);
      return { fills, changed };
    }, baseInfo.fills);

    if (stripPanels.length >= 4) {
      await stitchStrip(stripPanels.slice(0, 5), path.join(DEMO, 'STRIP_zandvoort_tarzan.png'),
        `Zandvoort Turn 1 Tarzan (Ferrari Hamilton P4, W 0-6.2s then coast, impact ${hitSpeed} km/h -> dmg ${postCrash.dmgPct}%)`);
    }

    check(hitT > 0 && postCrash.dmg >= 0.40 && postCrash.dmg < 0.98 && !postCrash.out,
      `Part A: real-keyboard crash into Tarzan produced moderate non-fatal damage (hitT=${hitT}s, hitSpeed=${hitSpeed}km/h, dmg=${postCrash.dmgPct}%, out=${postCrash.out})`);
    check(postCrash.ver > 0 && postCrash.fwDet && peakDebris >= 4 && svgCheck.changed,
      `Part A: damageState updated (ver=${postCrash.ver}, FW=${postCrash.fwDet}, spots=${postCrash.spots}, peakDebris=${peakDebris}) and SVG schematic recolored`);
    check(peakLift < 15 && peakRoll < 15 && peakPitch < 15 && peakYaw <= 4.5,
      `Part A: crash remained grounded (lift=${peakLift}cm, roll=${peakRoll}d, pitch=${peakPitch}d, yaw=${peakYaw})`);

    // Hand back to pit wall via real Escape -> handback button
    await page.keyboard.press('Escape');
    await page.waitForSelector('.rc-pm button[data-a="handback"]', { timeout: 6000 });
    await page.locator('.rc-pm button[data-a="handback"]').click();
    await page.waitForFunction(() => window.__fm && window.__fm.mode === 'watch' && window.__fm.ready === true, null, { timeout: scaledMs(90000) });
    await page.waitForTimeout(250);

    const watchNow = await page.evaluate(() => {
      const snap = window.__fm.snapshot();
      const pCar = snap.cars.find((c) => c.driverId === 'hamilton' || c.id === 'hamilton');
      const panelTxt = Array.from(document.querySelectorAll('.rc-panel')).map((el) => el.textContent || '').join(' | ');
      return {
        noReload: window.__noReloadToken === 'career_crash_alive',
        mode: window.__fm.mode,
        lap: pCar ? pCar.lap : 0,
        damage: pCar ? pCar.damage : 0,
        damagePct: pCar ? Math.round((pCar.damage || 0) * 100) : 0,
        status: pCar ? pCar.status : '',
        panelShowsDamage: /Damage\s+\d+%/i.test(panelTxt),
      };
    });
    await page.screenshot({ path: path.join(OUT, '02_moderate_handback_watch.png') });
    check(watchNow.noReload && watchNow.mode === 'watch',
      `Part A: hand-back transitioned to watched race zero-reload (mode=${watchNow.mode})`);
    check(Math.abs(watchNow.damage - postCrash.dmg) < 0.03 && watchNow.panelShowsDamage,
      `Part A: driven crash damage persisted into watched race (${postCrash.dmgPct}% -> ${watchNow.damagePct}%, panelShowsDamage=${watchNow.panelShowsDamage})`);

    // Advance watched race by ~20s at 1x to confirm car continues damaged on track, then run through pit/laps
    await page.evaluate(() => {
      for (let i = 0; i < 20; i++) window.advanceTime(1000);
    });
    const watchMid = await page.evaluate(() => {
      const snap = window.__fm.snapshot();
      const pCar = snap.cars.find((c) => c.driverId === 'hamilton' || c.id === 'hamilton');
      return {
        lap: pCar ? pCar.lap : 0,
        damage: pCar ? pCar.damage : 0,
        damagePct: pCar ? Math.round((pCar.damage || 0) * 100) : 0,
        status: pCar ? pCar.status : '',
        stops: pCar ? pCar.stops : 0,
      };
    });
    await page.screenshot({ path: path.join(OUT, '03_moderate_handback_after_20s.png') });
    check(watchMid.damage >= postCrash.dmg * 0.8 && watchMid.status !== 'DNF',
      `Part A: damaged car continues running on pit wall after 20s (lap=${watchMid.lap}, dmg=${watchMid.damagePct}%, status=${watchMid.status})`);

    // Run watched race to chequered flag and write career result
    await page.evaluate(() => {
      const race = window.__fm.race;
      let guard = 0;
      while (!race.done && guard++ < 25000) race.step(0.5);
      window.advanceTime(2500);
      if (window.__fm.ui && window.__fm.ui.showResults) window.__fm.ui.showResults();
    });
    await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 10000 });
    await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
    await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 10000 });
    await page.waitForTimeout(300);

    const wkAfter = await page.evaluate(() => {
      const st = window.__game.state;
      const raceS = st.weekend && st.weekend.sessions.find((s) => s.id === 'race');
      const ham = raceS && raceS.result && raceS.result.classification.find((r) => r.driverId === 'hamilton');
      return {
        screen: document.getElementById('app').dataset.screen,
        raceStatus: raceS && raceS.status,
        count: raceS && raceS.result ? raceS.result.classification.length : 0,
        ham: ham ? { pos: ham.pos, status: ham.status, reason: ham.reason || '', points: ham.points } : null,
      };
    });
    check(wkAfter.screen === 'weekend' && wkAfter.raceStatus === 'done' && wkAfter.count === 22 && !!wkAfter.ham,
      `Part A: weekend recorded handed-back race result (HAM ${JSON.stringify(wkAfter.ham)}, cars=${wkAfter.count})`);

    await page.locator('button', { hasText: 'Finish the weekend' }).click();
    await page.waitForFunction(() => document.getElementById('app').dataset.screen === 'hub', null, { timeout: 10000 });
    await page.waitForTimeout(250);
    const hubAfter = await page.evaluate(() => {
      const st = window.__game.state;
      const res = (st.results && st.results[st.season]) || [];
      const last = res[res.length - 1];
      const ham = last && last.sessions && last.sessions.race && last.sessions.race.classification.find((r) => r.driverId === 'hamilton');
      return {
        screen: document.getElementById('app').dataset.screen,
        round: st.round,
        date: st.date,
        ham: ham ? { pos: ham.pos, status: ham.status, points: ham.points } : null,
      };
    });
    await page.screenshot({ path: path.join(OUT, '04_moderate_career_hub.png') });
    check(hubAfter.screen === 'hub' && hubAfter.round === beforeState.round + 1 && !!hubAfter.ham,
      `Part A: career advanced cleanly with Zandvoort result written (round ${beforeState.round} -> ${hubAfter.round}, HAM=${JSON.stringify(hubAfter.ham)})`);
    check(logs.length === 0, `Part A: zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 3).join(' | ')})`);
  } finally {
    await ctx.close();
  }
}

// ========================================================================= PART B: Career Terminal Crash -> Auto-Retire DNF -> Career Result + Repair Cost
async function runPartB() {
  console.log('=== PART B: Career Terminal Crash -> Auto-Retire (Accident DNF) -> Career Result ===');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const { page, logs } = await attachPage(ctx);
  try {
    await openManager(page, logs);
    await loadFixtureInApp(page, 'mixed-weekend-race.json');
    const before = await page.evaluate(() => {
      const st = window.__game.state;
      const team = st.teams[st.teamId];
      return {
        round: st.round,
        teamId: st.teamId,
        cash: team.finance ? team.finance.cash : null,
        ledgerLen: team.finance && Array.isArray(team.finance.ledger) ? team.finance.ledger.length : 0,
      };
    });

    await enableDriveAndLaunchHamilton(page, logs);
    const y0 = await page.evaluate(() => window.__fm.world.body.y);

    // Real keyboard input: hold W straight from lights out into Zandvoort Turn 1 Tarzan at ~306 km/h.
    await page.keyboard.down('KeyW');
    let peakLift = 0, peakRoll = 0, peakPitch = 0, peakYaw = 0, peakDebris = 0, hitSpeed = 0, prevKmh = 0;
    let retired = null;
    for (let step = 0; step < 120; step++) {
      await page.evaluate(() => window.advanceTime(100));
      const s = await sampleDriveTelemetry(page, y0);
      if (s.liftCm > peakLift) peakLift = s.liftCm;
      if (s.rollDeg > peakRoll) peakRoll = s.rollDeg;
      if (s.pitchDeg > peakPitch) peakPitch = s.pitchDeg;
      if (s.yawRate > peakYaw) peakYaw = s.yawRate;
      if (s.debris > peakDebris) peakDebris = s.debris;
      if (!hitSpeed && s.dmg >= 0.25) hitSpeed = prevKmh;
      if (s.out) {
        retired = s;
        break;
      }
      prevKmh = s.kmh;
    }
    await page.keyboard.up('KeyW');

    // Wait for Results modal to open automatically after auto-retirement
    await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 15000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, '05_terminal_retire_results.png') });

    const modalInfo = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('.rc-results tbody tr, .rc-res-table tr')).map((r) => r.textContent.replace(/\s+/g, ' ').trim());
      const hamRow = rows.find((t) => /HAM|Hamilton/i.test(t)) || '';
      const resObj = window.__fm && window.__fm.api && window.__fm.api.result ? window.__fm.api.result() : null;
      const hamRes = resObj && resObj.classification ? resObj.classification.find((r) => r.driverId === 'hamilton') : null;
      return { hamRow, hamRes };
    });

    check(!!retired && retired.out === true && retired.reason === 'Accident' && retired.dmg >= 0.98,
      `Part B: terminal crash auto-retired player per sim rules (t=${retired && retired.t}s, hitSpeed=${hitSpeed}km/h, dmg=${retired && retired.dmgPct}%, reason=${retired && retired.reason}, FW=${retired && retired.fwDet})`);
    check(peakLift < 15 && peakRoll < 15 && peakPitch < 15 && peakYaw <= 4.5,
      `Part B: terminal crash remained grounded (lift=${peakLift}cm, roll=${peakRoll}d, pitch=${peakPitch}d, yaw=${peakYaw}, peakDebris=${peakDebris})`);
    check(!!modalInfo.hamRes && modalInfo.hamRes.status === 'DNF' && modalInfo.hamRes.reason === 'Accident' && modalInfo.hamRes.points === 0,
      `Part B: Results modal opened automatically with Hamilton Accident DNF (${JSON.stringify(modalInfo.hamRes)})`);

    // Continue -> Weekend screen -> verify DNF stored -> Finish weekend -> verify career + repair bill
    await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
    await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 10000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, '06_terminal_weekend_dnf.png') });

    const wkAfter = await page.evaluate(() => {
      const st = window.__game.state;
      const raceS = st.weekend && st.weekend.sessions.find((s) => s.id === 'race');
      const ham = raceS && raceS.result && raceS.result.classification.find((r) => r.driverId === 'hamilton');
      return {
        screen: document.getElementById('app').dataset.screen,
        raceStatus: raceS && raceS.status,
        ham: ham ? { status: ham.status, reason: ham.reason, points: ham.points, pos: ham.pos } : null,
      };
    });
    check(wkAfter.screen === 'weekend' && wkAfter.raceStatus === 'done' && wkAfter.ham && wkAfter.ham.status === 'DNF' && wkAfter.ham.reason === 'Accident' && wkAfter.ham.points === 0,
      `Part B: weekend session recorded Hamilton DNF Accident (${JSON.stringify(wkAfter.ham)})`);

    await page.locator('button', { hasText: 'Finish the weekend' }).click();
    await page.waitForFunction(() => document.getElementById('app').dataset.screen === 'hub', null, { timeout: 10000 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT, '07_terminal_career_hub.png') });

    const hubAfter = await page.evaluate((prevLedgerLen) => {
      const st = window.__game.state;
      const team = st.teams[st.teamId];
      const res = (st.results && st.results[st.season]) || [];
      const last = res[res.length - 1];
      const ham = last && last.sessions && last.sessions.race && last.sessions.race.classification.find((r) => r.driverId === 'hamilton');
      const ledger = (team.finance && team.finance.ledger) || [];
      const newEntries = ledger.slice(prevLedgerLen);
      const repairEntry = ledger.find((e) => /Crash damage:\s*Hamilton/i.test(e.label || '')) || null;
      const inbox = (st.inbox || []).slice(-6);
      const raceMsg = inbox.find((m) => /retired \(accident\)/i.test(m.body || '')) || null;
      return {
        round: st.round,
        cash: team.finance ? team.finance.cash : null,
        ham: ham ? { status: ham.status, reason: ham.reason, points: ham.points } : null,
        repairEntry,
        newEntriesCount: newEntries.length,
        raceMsgTitle: raceMsg ? raceMsg.title : '',
        raceMsgBody: raceMsg ? raceMsg.body : '',
      };
    }, before.ledgerLen);

    check(hubAfter.round === before.round + 1 && hubAfter.ham && hubAfter.ham.status === 'DNF' && hubAfter.ham.reason === 'Accident' && hubAfter.ham.points === 0,
      `Part B: career advanced with Hamilton Accident DNF written to season results (round ${before.round} -> ${hubAfter.round}, HAM=${JSON.stringify(hubAfter.ham)})`);
    check(!!hubAfter.repairEntry && /retired \(accident\)/i.test(hubAfter.raceMsgBody),
      `Part B: crash repair bill charged (${JSON.stringify(hubAfter.repairEntry)}) and race inbox logged retirement ("${hubAfter.raceMsgTitle}")`);
    check(logs.length === 0, `Part B: zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 3).join(' | ')})`);
  } finally {
    await ctx.close();
  }
}

// ========================================================================= PART C: Demo Crash Candidate B (Spa Turn 1 La Source, pure KeyW in real-time drive.html)
async function runPartC() {
  console.log('=== PART C: Demo Crash Candidate B (Spa Turn 1 La Source, real-time KeyW straight) ===');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const { page, logs } = await attachPage(ctx);
  try {
    await page.goto(`${BASE}/drive.html?circuit=spa&mode=race&laps=3&grid=1&go=1&quality=high`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__drive && window.__drive.running && window.__drive.world && window.__drive.view, null, { timeout: scaledMs(90000) });
    await page.waitForFunction(() => window.__drive.world.phase === 'racing', null, { timeout: scaledMs(30000) });

    const y0 = await page.evaluate(() => window.__drive.world.body.y);
    await page.keyboard.down('KeyW');

    let peakLift = 0, peakRoll = 0, peakPitch = 0, peakYaw = 0, peakDebris = 0, hitSpeed = 0, hitT = -1, prevKmh = 0;
    const stripPanels = [];
    let savedPre = false;
    let lastSnapAt = -1;
    const tWall0 = Date.now();

    while (Date.now() - tWall0 < 30000) {
      await page.waitForTimeout(70);
      const s = await page.evaluate((baseY) => {
        const w = window.__drive.world;
        const b = w.body;
        const ds = b.damageState || {};
        const pt = w.path && w.path.at ? w.path.at(b.s) : null;
        const surfY = pt && Number.isFinite(pt.y) ? pt.y : baseY;
        const liftCm = Math.max(0, (b.y - surfY) * 100);
        const yawRate = Math.abs(b.r || 0);
        return {
          t: Number((w.raceTime || 0).toFixed(3)),
          kmh: Math.round((b.speed || 0) * 3.6),
          dmg: Number((b.damage || 0).toFixed(4)),
          dmgPct: Math.round((b.damage || 0) * 100),
          fwDet: !!(ds.detached && ds.detached.frontWing),
          spots: Array.isArray(ds.spots) ? ds.spots.length : 0,
          debris: Array.isArray(b.debris) ? b.debris.length : 0,
          out: !!b.out,
          liftCm: Number(liftCm.toFixed(2)),
          rollDeg: Number((Math.abs(b.roll || 0) * 57.2958).toFixed(2)),
          pitchDeg: Number((Math.abs(b.pitch || 0) * 57.2958).toFixed(2)),
          yawRate: Number(yawRate.toFixed(3)),
        };
      }, y0);

      if (s.liftCm > peakLift) peakLift = s.liftCm;
      if (s.rollDeg > peakRoll) peakRoll = s.rollDeg;
      if (s.pitchDeg > peakPitch) peakPitch = s.pitchDeg;
      if (s.yawRate > peakYaw) peakYaw = s.yawRate;
      if (s.debris > peakDebris) peakDebris = s.debris;

      if (!savedPre && s.t >= 8.2 && hitT < 0) {
        const pf = path.join(DEMO, 'spa_01_pre.png');
        await page.screenshot({ path: pf });
        stripPanels.push({ path: pf, label: `t=${s.t.toFixed(1)}s | ${s.kmh}km/h | pre-impact` });
        savedPre = true;
      }
      if (hitT < 0 && s.dmg >= 0.25) {
        hitT = s.t;
        hitSpeed = prevKmh;
        lastSnapAt = s.t;
        const pf = path.join(DEMO, 'spa_02_hit.png');
        await page.screenshot({ path: pf });
        stripPanels.push({ path: pf, label: `t=${s.t.toFixed(1)}s | ${s.kmh}km/h | dmg ${s.dmgPct}% deb ${s.debris}` });
      } else if (hitT > 0 && stripPanels.length < 5 && s.t - lastSnapAt >= 0.22) {
        lastSnapAt = s.t;
        const idx = stripPanels.length + 1;
        const pf = path.join(DEMO, `spa_0${idx}.png`);
        await page.screenshot({ path: pf });
        stripPanels.push({ path: pf, label: `t=${s.t.toFixed(1)}s | ${s.kmh}km/h | dmg ${s.dmgPct}% deb ${s.debris}` });
        if (idx === 3) fs.copyFileSync(pf, path.join(DEMO, 'spa_lasource_hero.png'));
      }
      if (hitT > 0 && s.t >= hitT + 1.15) break;
      prevKmh = s.kmh;
    }
    await page.keyboard.up('KeyW');

    const finalS = await page.evaluate((baseY) => {
      const w = window.__drive.world;
      const b = w.body;
      const ds = b.damageState || {};
      return {
        t: Number((w.raceTime || 0).toFixed(2)),
        kmh: Math.round((b.speed || 0) * 3.6),
        dmgPct: Math.round((b.damage || 0) * 100),
        fwDet: !!(ds.detached && ds.detached.frontWing),
        debris: Array.isArray(b.debris) ? b.debris.length : 0,
        out: !!b.out,
      };
    }, y0);

    if (stripPanels.length >= 4) {
      await stitchStrip(stripPanels.slice(0, 5), path.join(DEMO, 'STRIP_spa_lasource.png'),
        `Spa Turn 1 La Source (drive.html P1, hold W straight, impact ${hitSpeed} km/h -> dmg ${finalS.dmgPct}%)`);
    }

    check(hitT > 0 && finalS.dmgPct >= 50 && finalS.fwDet && peakDebris >= 6,
      `Part C: Spa La Source real-time KeyW crash verified (hitT=${hitT}s, hitSpeed=${hitSpeed}km/h, dmg=${finalS.dmgPct}%, FW=${finalS.fwDet}, peakDebris=${peakDebris})`);
    check(peakLift < 15 && peakRoll < 15 && peakPitch < 15 && peakYaw <= 4.5,
      `Part C: Spa La Source crash remained grounded (lift=${peakLift}cm, roll=${peakRoll}d, pitch=${peakPitch}d, yaw=${peakYaw})`);
    check(logs.length === 0, `Part C: zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 3).join(' | ')})`);
  } finally {
    await ctx.close();
  }
}

try {
  await runPartA();
  await runPartB();
  await runPartC();
} finally {
  await browser.close();
  server.close();
}

console.log(`\nSummary: ${failed === 0 ? 'ALL PASSED' : failed + ' FAILED'}`);
process.exit(failed === 0 ? 0 : 1);
