// End-to-end browser verification for Career Drive mode (drive_option_engineer).
// Runs on the GPU pod with real WebGL rendering, real keyboard presses, and fixture careers.
// Usage:
//   node tests/drive-bridge-e2e.mjs --suite m2 --out out/drive_option_engineer
//   node tests/drive-bridge-e2e.mjs --suite m3 --out out/drive_option_engineer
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
const OUT = path.resolve(arg('out', path.join(ROOT, 'out/drive_option_engineer')));
const SUITE = arg('suite', 'm2');
const WAIT_SCALE = Math.max(0.5, Number(arg('wait-scale', process.env.E2E_TIMEOUT_SCALE || '1')) || 1);
const scaledMs = (ms) => Math.round(ms * WAIT_SCALE);
fs.mkdirSync(OUT, { recursive: true });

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
catch (e) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

const results = [];
let failed = 0;
function check(cond, msg) {
  results.push({ ok: !!cond, msg });
  if (cond) console.log('  PASS ' + msg);
  else { failed++; console.error('  FAIL ' + msg); }
}
const readFixture = (name) => fs.readFileSync(path.join(ROOT, 'dev/fixtures', name), 'utf8');

async function attachPage(context, { width = 1280, height = 800 } = {}) {
  const page = await context.newPage();
  if (width && height) await page.setViewportSize({ width, height });
  const logs = [];
  const requests = [];
  await page.route('**/api/**', (r) => {
    const isList = r.request().method() === 'GET' && /\/api\/(saves|find)(\?|$)/.test(r.request().url());
    return r.fulfill({ status: 200, contentType: 'application/json', body: isList ? '[]' : '{"ok":true}' });
  });
  page.on('request', (r) => requests.push(r.url()));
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
  return { page, logs, requests };
}

async function waitForManagerReady(page, logs = null, timeoutMs = scaledMs(90000)) {
  try {
    await page.waitForFunction(() => window.__ready === true && !!window.__game, null, { timeout: timeoutMs });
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
    throw new Error(`Timed out waiting for manager boot after ${timeoutMs}ms; boot=${JSON.stringify(boot)} logs=${JSON.stringify(logs ? logs.slice(0, 6) : [])}`, { cause: err });
  }
}

async function openManager(page, logs = null) {
  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await waitForManagerReady(page, logs);
}

async function loadFixtureInApp(page, fixtureName, mutateFn = null) {
  const txt = readFixture(fixtureName);
  await page.evaluate(({ text, fnSrc }) => {
    const { game, career } = window.__game;
    const st = game.deserialize(text);
    if (fnSrc) {
      const fn = new Function('st', 'game', fnSrc);
      fn(st, game);
    }
    career.begin(st);
  }, { text: txt, fnSrc: mutateFn });
  await page.waitForTimeout(300);
}

async function readText(page) {
  const raw = await page.evaluate(() => (typeof window.render_game_to_text === 'function' ? window.render_game_to_text() : null));
  return raw ? JSON.parse(raw) : null;
}

async function waitForDriveReady(page, timeoutMs = scaledMs(120000), logs = null) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await readText(page);
    if (s && s.screen === 'drive_session' && s.ready) return s;
    await page.waitForTimeout(250);
  }
  const last = await readText(page).catch(() => null);
  const dom = await page.evaluate(() => {
    const ld = document.querySelector('.rc-loading');
    const fill = ld && ld.querySelector('.rc-loading-fill');
    const dot = ld && ld.querySelector('.rc-loading-dot');
    const sub = dot && dot.nextElementSibling;
    return {
      fmMode: window.__fm && window.__fm.mode,
      fmReady: window.__fm && window.__fm.ready,
      loadingPct: fill ? fill.style.width : null,
      loadingLabel: sub ? sub.textContent : null,
      err: document.querySelector('#session') ? document.querySelector('#session').textContent.slice(0, 200) : '',
    };
  }).catch(() => null);
  throw new Error(`Timed out waiting for drive_session ready after ${Date.now() - t0}ms; last=${JSON.stringify(last)} dom=${JSON.stringify(dom)} logs=${JSON.stringify(logs ? logs.slice(0, 6) : [])}`);
}

async function waitForWatchReady(page, timeoutMs = scaledMs(90000), logs = null) {
  try {
    await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready === true), null, { timeout: timeoutMs });
  } catch (err) {
    const dom = await page.evaluate(() => {
      const ld = document.querySelector('.rc-loading');
      const fill = ld && ld.querySelector('.rc-loading-fill');
      const dot = ld && ld.querySelector('.rc-loading-dot');
      const sub = dot && dot.nextElementSibling;
      return {
        fmMode: window.__fm && window.__fm.mode,
        fmReady: window.__fm && window.__fm.ready,
        loadingPct: fill ? fill.style.width : null,
        loadingLabel: sub ? sub.textContent : null,
      };
    }).catch(() => null);
    throw new Error(`Timed out waiting for watch session ready after ${timeoutMs}ms; dom=${JSON.stringify(dom)} logs=${JSON.stringify(logs ? logs.slice(0, 6) : [])}`, { cause: err });
  }
}

async function waitForPhase(page, phase, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await readText(page);
    if (s && s.phase === phase) return s;
    await page.waitForTimeout(150);
  }
  return await readText(page);
}

async function snap(page, name) {
  const full = path.join(OUT, name);
  await page.screenshot({ path: full });
  console.log('  SNAP ' + path.relative(ROOT, full));
}

async function navRail(page, label) {
  const btn = page.locator('.rail button.rail-link', { hasText: label }).first();
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
  await page.waitForTimeout(250);
}

// ========================================================================= M2
async function runM2() {
  console.log('=== SUITE M2: Career Driven Race ===');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const { page, logs, requests } = await attachPage(ctx);
  try {
    await openManager(page, logs);
    await loadFixtureInApp(page, 'mixed-weekend-race.json');
    await page.waitForSelector('ol.wk-list li[data-session="race"]', { timeout: 10000 });

    const defaultInfo = await page.evaluate(() => ({
      driveMode: window.__game.state.settings.driveMode,
      driveOffer: window.__game.state.settings.driveOffer,
      choiceCount: document.querySelectorAll('[data-drive-choice="1"]').length,
      driveCss: !!document.getElementById('f1-drive-css'),
      round: window.__game.state.round,
      date: window.__game.state.date,
    }));
    const beforeRound = defaultInfo.round;
    const beforeDate = defaultInfo.date;
    const driveReqsBefore = requests.filter((u) => /\/js\/drive\/(session|world|view|hud|pit)\.js|\/css\/drive\.css/.test(u));
    check(defaultInfo.driveMode === true && defaultInfo.driveOffer >= 2, `M2: driveMode defaults to true on loaded fixture (driveMode=${defaultInfo.driveMode}, driveOffer=${defaultInfo.driveOffer})`);
    check(defaultInfo.choiceCount > 0, `M2: weekend screen shows Drive choice by default (count=${defaultInfo.choiceCount})`);
    check(driveReqsBefore.length === 0 && !defaultInfo.driveCss, `M2: zero drive session JS/CSS loaded before starting a driven session (got ${driveReqsBefore.length})`);

    // Disable setting on Settings screen and verify Drive UI hides completely
    await navRail(page, 'Settings');
    const toggle = page.locator('label.toggle', { hasText: 'Drive sessions yourself' }).first();
    await toggle.waitFor({ state: 'visible', timeout: 8000 });
    const toggleBox = toggle.locator('input[type="checkbox"]');
    check(await toggleBox.isChecked(), 'M2: Settings toggle starts checked when driveMode is true');
    await toggle.click();
    await page.waitForTimeout(200);
    const offFlag = await page.evaluate(() => window.__game.state.settings.driveMode);
    check(offFlag === false && !(await toggleBox.isChecked()), 'M2: Settings toggle disables driveMode');

    await navRail(page, 'Race weekend');
    const offChoiceCount = await page.evaluate(() => document.querySelectorAll('[data-drive-choice="1"]').length);
    check(offChoiceCount === 0, `M2: weekend screen hides all Drive UI when setting is off (count=${offChoiceCount})`);
    await snap(page, '01_m2_setting_off_weekend.png');

    // Re-enable setting on Settings screen
    await navRail(page, 'Settings');
    await toggle.waitFor({ state: 'visible', timeout: 8000 });
    await toggle.click();
    await page.waitForTimeout(200);
    const onFlag = await page.evaluate(() => window.__game.state.settings.driveMode);
    check(onFlag === true && (await toggleBox.isChecked()), 'M2: Settings toggle re-enables driveMode');
    await snap(page, '02_m2_settings_on.png');

    // Back to Race weekend: check Watch default (segmented selection + primary launch action), then switch to Drive + Car 2 (Hamilton)
    await navRail(page, 'Race weekend');
    const raceRow = page.locator('li.wk-ses[data-session="race"]');
    await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 8000 });
    const defaultModeRadio = (await raceRow.locator('[data-drive-choice="1"] [role="radiogroup"]').first().locator('button[role="radio"][aria-checked="true"]').textContent()).trim();
    const launchActions = raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump)');
    const defaultBtnTxt = (await launchActions.locator('button.btn-primary').first().textContent()).trim();
    const strategyJumpTxt = (await raceRow.locator('.wk-ses-actions.wk-strategy-jump button').first().textContent()).trim();
    check(defaultModeRadio === 'Watch' && defaultBtnTxt === 'Watch' && strategyJumpTxt === 'Race strategy',
      `M2: Watch is default on weekend screen (mode="${defaultModeRadio}", launch="${defaultBtnTxt}", jump="${strategyJumpTxt}")`);
    await snap(page, '03_m2_weekend_watch_default.png');

    await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
    await page.waitForTimeout(150);
    const driveModeRadio = (await raceRow.locator('[data-drive-choice="1"] [role="radiogroup"]').first().locator('button[role="radio"][aria-checked="true"]').textContent()).trim();
    const carBtns = raceRow.locator('[data-drive-choice="1"] button[role="radio"]');
    const carBtnCount = await carBtns.count();
    const jumpCountInDrive = await raceRow.locator('.wk-ses-actions.wk-strategy-jump').count();
    check(driveModeRadio === 'Drive' && carBtnCount >= 4 && jumpCountInDrive === 0,
      `M2: Drive reveals 2-car selector and hides Race strategy jump (mode="${driveModeRadio}", buttons=${carBtnCount}, jump=${jumpCountInDrive})`);
    await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Hamilton' }).click();
    await page.waitForTimeout(150);
    await snap(page, '04_m2_weekend_drive_car2.png');

    const startBtnTxt = (await launchActions.locator('button.btn-primary').first().textContent()).trim();
    check(startBtnTxt === 'Drive', `M2: primary action switches to Drive (got "${startBtnTxt}")`);
    const beforeState = await page.evaluate(() => ({ round: window.__game.state.round, date: window.__game.state.date }));
    await launchActions.locator('button', { hasText: 'Drive' }).click();

    // Wait for 3D session inside #session
    const stReady = await waitForDriveReady(page, scaledMs(120000), logs);
    const mountCheck = await page.evaluate(() => ({
      url: location.pathname,
      appHidden: document.getElementById('app').style.visibility === 'hidden',
      sessionVisible: !document.getElementById('session').hidden,
      hasCss: !!document.getElementById('f1-drive-css'),
      hasRcRoot: !!document.querySelector('.rc-root'),
      hasTopbar: !!document.querySelector('.rc-top'),
      carsCount: (window.__fm && window.__fm.world && window.__fm.world.cars && window.__fm.world.cars.length) || 0,
      waiting: !!(window.__fm && window.__fm.waiting),
      bodyNotLocked: !document.body.classList.contains('drive-page'),
    }));
    check(mountCheck.url.endsWith('/index.html') && mountCheck.appHidden && mountCheck.sessionVisible, 'M2: driven race mounts inside #session with no page navigation');
    check(stReady.view === '3d', `M2: 3D WebGL view active (view=${stReady.view})`);
    check(stReady.player && stReady.player.driverId === 'hamilton', `M2: selected Car 2 Hamilton is player car (got ${stReady.player && stReady.player.driverId})`);
    check(mountCheck.carsCount === 22, `M2: full 22-car grid built (got ${mountCheck.carsCount})`);
    check(mountCheck.hasRcRoot && mountCheck.hasTopbar && mountCheck.hasCss && mountCheck.bodyNotLocked, 'M2: unified HUD, topbar, drive CSS present and body not locked');

    // Dismiss pre-race Starting grid card via real Start race click
    if (mountCheck.waiting) {
      const startBtn = page.locator('.rc-grid button.rc-btn.primary').first();
      await startBtn.waitFor({ state: 'visible', timeout: scaledMs(15000) });
      await startBtn.click();
      await page.waitForTimeout(250);
    }

    await snap(page, '05_m2_race_lights.png');
    await waitForPhase(page, 'racing', 16000);

    // Real key presses: throttle until ~2.5s of sim time, steer, pit request, camera switch
    await page.keyboard.down('KeyW');
    let driving = await readText(page);
    const tAcc0 = Date.now();
    while (Date.now() - tAcc0 < 12000) {
      await page.waitForTimeout(250);
      driving = await readText(page);
      if (driving.t >= 2.5 && driving.player.speedKmh > 120) break;
    }
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(250);
    await page.keyboard.up('KeyA');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(250);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    check(driving.player.speedKmh > 120, `M2: real W key accelerates player car (${driving.player.speedKmh} km/h, gear ${driving.player.gear}, t=${driving.t}s)`);

    // Pit request via real F key
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(350);
    const pitOn = await readText(page);
    check(pitOn.player.pitRequested === true, 'M2: real F key arms pit request');
    await snap(page, '06_m2_race_driving_pit.png');
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(200);

    // Camera switch via real C key
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(450);
    const cam1 = await readText(page);
    check(cam1.camera === 'cockpit', `M2: real C key switches to cockpit camera (got ${cam1.camera})`);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1000);
    await page.keyboard.up('KeyW');
    await snap(page, '07_m2_race_cockpit.png');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(200);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(200);

    // SC / VSC HUD delta banner check while racing on track (regression for world.scDelta object crash + sign)
    await page.evaluate(() => window.__fm.world.triggerFlag('vsc', 'Debris on track'));
    await page.waitForTimeout(220);
    const vscHud = await page.evaluate(() => {
      const box = document.querySelector('.dr-delta');
      return {
        on: !!(box && box.classList.contains('on')),
        over: !!(box && box.classList.contains('over')),
        lbl: box && box.querySelector('[data-k="deltaLbl"]') ? box.querySelector('[data-k="deltaLbl"]').textContent : '',
        val: box && box.querySelector('[data-k="deltaVal"]') ? box.querySelector('[data-k="deltaVal"]').textContent : '',
      };
    });
    check(vscHud.on && !vscHud.over && /VSC delta/i.test(vscHud.lbl) && /^[+-]\d+\.\d{2} s$/.test(vscHud.val),
      `M2: VSC delta HUD renders cleanly without throwing (lbl="${vscHud.lbl}", val="${vscHud.val}", over=${vscHud.over})`);
    await page.evaluate(() => window.__fm.world.triggerFlag('sc', 'Stopped car'));
    await page.waitForTimeout(220);
    const scHud = await page.evaluate(() => {
      const box = document.querySelector('.dr-delta');
      return {
        on: !!(box && box.classList.contains('on')),
        lbl: box && box.querySelector('[data-k="deltaLbl"]') ? box.querySelector('[data-k="deltaLbl"]').textContent : '',
        val: box && box.querySelector('[data-k="deltaVal"]') ? box.querySelector('[data-k="deltaVal"]').textContent : '',
      };
    });
    check(scHud.on && /Safety car delta/i.test(scHud.lbl) && /^[+-]\d+\.\d{2} s$/.test(scHud.val),
      `M2: Safety car delta HUD renders cleanly (lbl="${scHud.lbl}", val="${scHud.val}")`);
    await snap(page, '07b_m2_race_sc_delta.png');
    await page.evaluate(() => window.__fm.world.triggerFlag('green'));
    await page.waitForTimeout(180);
    const scOff = await page.evaluate(() => {
      const box = document.querySelector('.dr-delta');
      return !!(box && box.classList.contains('on'));
    });
    check(!scOff, 'M2: SC/VSC delta HUD hides cleanly on green flag');

    // Pause menu via real Escape key + toggle closed + reopen + Controls & Settings panes
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const pausedState = await readText(page);
    check(pausedState.paused === true && pausedState.modal === 'menu', `M2: real Esc key opens pause menu (modal=${pausedState.modal})`);
    await snap(page, '08_m2_pause_session.png');

    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const unpausedByEsc = await readText(page);
    check(unpausedByEsc.paused === false, 'M2: second Esc key closes pause menu cleanly');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    await page.locator('.rc-pm button[data-a="controls"]').click();
    await page.waitForTimeout(200);
    await snap(page, '09_m2_pause_controls.png');

    await page.locator('.rc-pm button[data-a="home"]').click();
    await page.waitForTimeout(150);
    await page.locator('.rc-pm button[data-a="settings"]').click();
    await page.waitForTimeout(200);
    await snap(page, '10_m2_pause_settings.png');

    await page.locator('.rc-pm button[data-a="home"]').click();
    await page.waitForTimeout(150);
    await page.locator('.rc-pm button[data-a="resume"]').click();
    await page.waitForTimeout(250);
    const resumed = await readText(page);
    check(resumed.paused === false, 'M2: Resume driving closes pause overlay');

    // Hand back to pit wall -> finish watched race -> Continue -> back to Weekend screen -> Finish weekend -> Hub
    await page.keyboard.press('Escape');
    await page.waitForSelector('.rc-pm button[data-a="handback"]', { timeout: 6000 });
    await page.locator('.rc-pm button[data-a="handback"]').click();
    await waitForWatchReady(page, scaledMs(90000), logs);
    const resObj = await page.evaluate(() => {
      const r = window.__fm.race;
      let g = 0;
      while (!r.done && g++ < 25000) r.step(0.5);
      window.advanceTime(2500);
      if (window.__fm.ui && window.__fm.ui.showResults) window.__fm.ui.showResults();
      return r.result();
    });
    check(!!resObj && resObj.completed === true, 'M2: race result produced with completed=true');
    check(Array.isArray(resObj.classification) && resObj.classification.length === 22, `M2: classification has 22 cars (got ${resObj && resObj.classification && resObj.classification.length})`);
    check(!!(resObj.fastestLap && resObj.fastestLap.time > 0), 'M2: fastestLap recorded');
    await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 12000 });
    await snap(page, '11_m2_race_result_overlay.png');

    // Continue -> back to Weekend screen -> Finish weekend -> Hub
    await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
    await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 10000 });
    await page.waitForTimeout(400);
    const afterRace = await page.evaluate(() => {
      const st = window.__game.state;
      const raceS = st.weekend && st.weekend.sessions.find((s) => s.id === 'race');
      return {
        screen: document.getElementById('app').dataset.screen,
        raceStatus: raceS && raceS.status,
        hasResult: !!(raceS && raceS.result && raceS.result.classification.length === 22),
      };
    });
    check(afterRace.screen === 'weekend' && afterRace.raceStatus === 'done' && afterRace.hasResult, 'M2: career recorded driven race result on weekend screen');
    await snap(page, '12_m2_weekend_after_race.png');

    // Finish the weekend and verify career advances
    await page.locator('button', { hasText: 'Finish the weekend' }).click();
    await page.waitForFunction(() => document.getElementById('app').dataset.screen === 'hub', null, { timeout: 10000 });
    await page.waitForTimeout(350);
    const afterFin = await page.evaluate(() => {
      const st = window.__game.state;
      const seasonRes = (st.results && st.results[st.season]) || [];
      return {
        screen: document.getElementById('app').dataset.screen,
        weekendClosed: !st.weekend,
        round: st.round,
        date: st.date,
        resultsCount: seasonRes.length,
        lastRaceWinner: seasonRes.length ? seasonRes[seasonRes.length - 1].sessions.race.classification[0].driverId : null,
      };
    });
    check(afterFin.screen === 'hub' && afterFin.weekendClosed && afterFin.round === beforeState.round + 1 && afterFin.date > beforeState.date && !!afterFin.lastRaceWinner,
      `M2: Finish weekend advanced career cleanly (round ${beforeState.round} -> ${afterFin.round}, date ${beforeState.date} -> ${afterFin.date}, winner ${afterFin.lastRaceWinner})`);
    await snap(page, '13_m2_hub_after_weekend.png');

    check(logs.length === 0, `M2: zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 3).join(' | ')})`);
  } finally {
    await ctx.close();
  }
}

// ========================================================================= M3
async function assertDrivingRects(page, label, camMode) {
  const res = await page.evaluate((cam) => {
    const host = document.querySelector('.rc-host');
    const hr = host ? host.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const W = hr.width, H = hr.height;
    // Cockpit wheel/LCD/hands: bottom-centre 55% x 45%; Chase car silhouette: centre 36% x 38%
    const zone = cam === 'cockpit'
      ? { name: 'cockpit-wheel', x0: hr.left + 0.225 * W, x1: hr.left + 0.775 * W, y0: hr.top + 0.55 * H, y1: hr.top + H }
      : { name: 'chase-car', x0: hr.left + 0.32 * W, x1: hr.left + 0.68 * W, y0: hr.top + 0.46 * H, y1: hr.top + 0.84 * H };
    const sels = [
      ['top', '.rc-top'],
      ['tower', '.rc-tower'],
      ['time', '.rc-time'],
      ['side', '.rc-side'],
      ['car1', '.rc-panel[data-tab="car1"]'],
      ['car2', '.rc-panel[data-tab="car2"]'],
      ['tele', '.dr-tele'],
      ['banners', '.rc-banners'],
    ];
    const hits = [];
    const oob = [];
    const rects = {};
    for (const [name, sel] of sels) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) {
        if (name !== 'banners') oob.push(`${name}:collapsed(${Math.round(r.width)}x${Math.round(r.height)})`);
        continue;
      }
      rects[name] = { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
      if (name !== 'banners' && (r.left < hr.left - 1 || r.right > hr.left + W + 1 || r.top < hr.top - 1 || r.bottom > hr.top + H + 1)) {
        oob.push(`${name}:oob(${rects[name].l},${rects[name].t}..${rects[name].r},${rects[name].b})`);
      }
      const ix = Math.max(0, Math.min(r.right, zone.x1) - Math.max(r.left, zone.x0));
      const iy = Math.max(0, Math.min(r.bottom, zone.y1) - Math.max(r.top, zone.y0));
      if (ix > 0.5 && iy > 0.5) {
        hits.push({ name, ix: Math.round(ix), iy: Math.round(iy), rect: rects[name] });
      }
    }
    for (const [bname, bsel] of [['pitwallBtn', '[data-a="pitwall"]'], ['pauseBtn', '.rc-pause'], ['menuBtn', '.rc-menu']]) {
      const b = document.querySelector(bsel);
      const br = b ? b.getBoundingClientRect() : null;
      if (!b || b.hidden || !br || br.width < 24 || br.height < 20 || br.left < hr.left - 1 || br.right > hr.left + W + 1 || br.top < hr.top - 1 || br.bottom > hr.top + H + 1) {
        oob.push(`${bname}:${br ? `${Math.round(br.left)},${Math.round(br.top)}..${Math.round(br.right)},${Math.round(br.bottom)}` : 'missing'}`);
      }
    }
    const pairHits = [];
    const keys = Object.keys(rects).filter((k) => k !== 'banners');
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = rects[keys[i]], b = rects[keys[j]];
        const ix = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l));
        const iy = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
        if (ix > 1 && iy > 1) pairHits.push(`${keys[i]}<->${keys[j]}(${ix}x${iy})`);
      }
    }
    const root = document.querySelector('.rc-root');
    const stage = document.querySelector('.rc-stage');
    const sr = stage ? stage.getBoundingClientRect() : null;
    return {
      W: Math.round(W),
      H: Math.round(H),
      hudMode: root ? root.dataset.driveHud : '',
      layout: root ? root.dataset.layout : '',
      stageH: sr ? Math.round(sr.height) : 0,
      zone: { name: zone.name, x0: Math.round(zone.x0), x1: Math.round(zone.x1), y0: Math.round(zone.y0), y1: Math.round(zone.y1) },
      rects,
      hits,
      oob,
      pairHits,
    };
  }, camMode);
  check(res.hudMode === 'drive' && res.hits.length === 0 && res.pairHits.length === 0 && res.oob.length === 0,
    `${label}: 0 HUD overlaps & in-bounds (${res.W}x${res.H} ${res.layout}, stageH=${res.stageH}, zoneHits=${JSON.stringify(res.hits)}, hudHits=${JSON.stringify(res.pairHits)}, oob=${JSON.stringify(res.oob)})`);
  return res;
}

async function assertTowerClean(page, label, { maxRows = 22, minRows = 3 } = {}) {
  const res = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('.rc-tower .rc-row')).filter((el) => {
      if (el.hidden) return false;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        code: (el.querySelector('.c-code')?.textContent || '').trim(),
        pos: (el.querySelector('.c-pos')?.textContent || '').trim(),
        top: r.top,
        bottom: r.bottom,
        h: r.height,
      };
    }).sort((a, b) => a.top - b.top);
    const overlaps = [];
    const gaps = [];
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1], cur = rows[i];
      const delta = cur.top - prev.bottom;
      if (delta < -0.5) overlaps.push(`${prev.pos}:${prev.code}/${cur.pos}:${cur.code}(${delta.toFixed(1)}px)`);
      else if (delta > 2 && Math.abs(delta - 13) > 2) gaps.push(`${prev.pos}:${prev.code}->${cur.pos}:${cur.code}(+${delta.toFixed(1)}px)`);
    }
    return { count: rows.length, overlaps, gaps, first: rows[0]?.pos, last: rows[rows.length - 1]?.pos };
  });
  check(res.count >= minRows && res.count <= maxRows && res.overlaps.length === 0 && res.gaps.length === 0,
    `${label}: timing tower clean (${res.count} rows P${res.first}..P${res.last}, overlaps=${res.overlaps.length}, gaps=${res.gaps.length}${res.overlaps.length ? ' ' + res.overlaps.slice(0, 3).join(',') : ''}${res.gaps.length ? ' gaps=' + res.gaps.slice(0, 3).join(',') : ''})`);
  return res;
}

async function stitchStrip(browser, panels, outFile) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 460 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const items = panels.map((x) => ({
    label: x.label,
    src: 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, x.file)).toString('base64'),
  }));
  await p.setContent(`<!doctype html><html><body style="margin:0;background:#0a0a10;font-family:system-ui,sans-serif;color:#fff;display:flex;gap:8px;padding:8px;box-sizing:border-box;">
    ${items.map((it) => `<div style="flex:1;display:flex;flex-direction:column;gap:4px;">
      <div style="font:700 13px/1.2 system-ui,sans-serif;color:#f5f5fa;background:#161622;padding:6px 10px;border-radius:4px;border-left:3px solid #e10600;">${it.label}</div>
      <img src="${it.src}" style="width:100%;height:auto;display:block;border-radius:4px;border:1px solid rgba(255,255,255,.15);" />
    </div>`).join('')}
  </body></html>`, { waitUntil: 'load' });
  await p.waitForTimeout(100);
  await p.screenshot({ path: path.join(OUT, outFile), fullPage: true });
  await ctx.close();
}

async function runM3() {
  console.log('=== SUITE M3: Two-layout Drive HUD, Pit wall mechanics, Tower steady-state, Wet braking telemetry, Damage & 100% Wreck ===');

  // --- Part 1: Dry Race (1280x800 + 1920x1080) Driving layout -> Tab Pit wall -> mechanics -> Crash damage -> Hand-back 1x/16x ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'weekend-quali.json', 'st.settings.driveMode = true;');
      await page.evaluate(() => { window.__noReloadToken = 'm3_alive_token'; });
      const qRow = page.locator('li.wk-ses[data-session="quali"]');
      await qRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Sim' }).click();
      await page.waitForTimeout(300);

      const raceRow = page.locator('li.wk-ses[data-session="race"]');
      await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 10000 });
      await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await page.waitForTimeout(120);
      await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();

      const r0 = await waitForDriveReady(page, scaledMs(120000), logs);
      check(r0.mode === 'drive' && r0.view === '3d', `M3: Driven race boots in 3D inside #session (mode=${r0.mode}, view=${r0.view})`);
      check(r0.waiting === true, 'M3: Driven race opens on pre-race Grid Card (waiting=true)');

      const domContract = await page.evaluate(() => {
        const root = document.querySelector('.rc-root');
        const panels = Array.from(document.querySelectorAll('.rc-panel'));
        const playerPanel = document.querySelector('.rc-panel[data-drive-player="1"]');
        const matePanel = panels.find((p) => p !== playerPanel);
        const speeds = document.querySelector('.rc-speeds');
        const pitBtn = document.querySelector('[data-a="pitwall"]');
        const cams = Array.from(document.querySelectorAll('[data-cam]')).map((b) => b.dataset.cam);
        return {
          hasDriveAttr: !!(root && root.dataset.drive === '1'),
          defaultHudMode: root ? root.dataset.driveHud : '',
          hasPitWallBtn: !!(pitBtn && !pitBtn.hidden),
          panelCount: panels.length,
          hasPlayerPanel: !!playerPanel,
          hasMatePanel: !!matePanel,
          playerPaceHidden: !!(playerPanel && playerPanel.querySelector('[data-kind="pace"]').hidden),
          playerInstrHidden: !!(playerPanel && playerPanel.querySelector('.rc-pn-instr').hidden),
          playerAutoHidden: !!(playerPanel && playerPanel.querySelector('[data-auto]').hidden),
          playerEnergyVisible: !!(playerPanel && !playerPanel.querySelector('[data-kind="energy"]').hidden),
          matePaceVisible: !!(matePanel && !matePanel.querySelector('[data-kind="pace"]').hidden),
          mateInstrVisible: !!(matePanel && !matePanel.querySelector('.rc-pn-instr').hidden),
          mateAutoVisible: !!(matePanel && !matePanel.querySelector('[data-auto]').hidden),
          speedsHidden: !!(speeds && speeds.hidden),
          cams,
        };
      });
      check(domContract.hasDriveAttr && domContract.defaultHudMode === 'drive' && domContract.hasPitWallBtn,
        `M3: Defaults to Driving layout with Pit wall toggle button (hud=${domContract.defaultHudMode}, pitBtn=${domContract.hasPitWallBtn})`);
      check(domContract.playerPaceHidden && domContract.playerInstrHidden && domContract.playerAutoHidden && domContract.speedsHidden,
        'M3: Redundant player controls & 1x..16x speeds stay hidden in drive mode');
      check(domContract.playerEnergyVisible && domContract.matePaceVisible && domContract.mateInstrVisible && domContract.mateAutoVisible,
        'M3: Player Energy + full Team-mate panel controls wired in same DOM');
      check(JSON.stringify(domContract.cams) === JSON.stringify(['chase', 'cockpit', 'tcam']),
        `M3: Drive camera bar exposes drive cameras (${domContract.cams.join(',')})`);

      // Start race and advance through lights into green-flag racing
      await page.locator('.rc-grid button.rc-btn.primary').click();
      await page.waitForTimeout(120);
      await page.evaluate(() => {
        window.__fm.api.toggleAuto(true);
        for (let i = 0; i < 12; i++) {
          window.advanceTime(1000);
          if (window.__fm.world.phase === 'racing') break;
        }
        for (let i = 0; i < 6; i++) window.advanceTime(1000);
      });
      const rGreen = await readText(page);
      check(rGreen.phase === 'racing' && rGreen.hudMode === 'drive', `M3: Green flag in Driving layout (phase=${rGreen.phase}, hudMode=${rGreen.hudMode})`);

      // Driving layout pixel-rect + mini tower verification at 1280x800 (Chase & Cockpit) and 1920x1080 (Cockpit)
      await assertDrivingRects(page, 'M3 [1280x800 Chase Driving]', 'chase');
      await assertTowerClean(page, 'M3 [1280x800 Mini Tower]', { minRows: 5, maxRows: 7 });
      await snap(page, 'm3-01a-dry-drive-chase-1280.png');

      await page.locator('.rc-cams button[data-cam="cockpit"]').click();
      await page.evaluate(() => { window.advanceTime(120); });
      await assertDrivingRects(page, 'M3 [1280x800 Cockpit Driving]', 'cockpit');
      await snap(page, 'm3-01b-dry-drive-cockpit-1280.png');

      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForTimeout(180);
      await page.evaluate(() => { window.advanceTime(120); });
      await assertDrivingRects(page, 'M3 [1920x1080 Cockpit Driving]', 'cockpit');
      await assertTowerClean(page, 'M3 [1920x1080 Mini Tower]', { minRows: 5, maxRows: 7 });
      await snap(page, 'm3-01c-dry-drive-cockpit-1920.png');

      // Back to 1280x800, toggle Pit wall via Tab, verify remembered across camera switch + Esc Pause/Resume
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(180);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(150);
      const pwState1 = await readText(page);
      await page.locator('.rc-cams button[data-cam="chase"]').click();
      await page.keyboard.press('Escape');
      await page.waitForSelector('.rc-pm button[data-a="resume"]', { timeout: 4000 });
      await page.locator('.rc-pm button[data-a="resume"]').click();
      await page.waitForTimeout(150);
      const pwState2 = await readText(page);
      check(pwState1.hudMode === 'pitwall' && pwState2.hudMode === 'pitwall',
        `M3: Tab toggles Pit wall layout and remembers choice across camera/pause (${pwState1.hudMode} -> ${pwState2.hudMode})`);

      // Click EVERY manager mechanic through Pit wall layout while driving!
      await page.locator('[data-o="hold"]').click();
      if (!(await page.isVisible('.rc-panel[data-drive-player="1"] [data-kind="energy"] button[data-v="overtake"]'))) {
        const pMini = page.locator('.rc-panel[data-drive-player="1"] .rc-pn-fold');
        if (await pMini.isVisible()) await pMini.click();
      }
      await page.locator('.rc-panel[data-drive-player="1"] [data-kind="energy"] button[data-v="overtake"]').click();
      const matePanelSel = '.rc-panel:not([data-drive-player="1"])';
      if (!(await page.isVisible(`${matePanelSel} [data-instr="defend"]`))) {
        await page.locator(`${matePanelSel} .rc-pn-fold`).click();
      }
      const mateAutoOn = await page.locator(`${matePanelSel} [data-auto]`).getAttribute('aria-pressed');
      if (mateAutoOn === 'true') await page.locator(`${matePanelSel} [data-auto]`).click();
      await page.locator(`${matePanelSel} [data-kind="pace"] button[data-v="push"]`).click();
      await page.locator(`${matePanelSel} [data-instr="defend"]`).click();

      const mateBefore = await page.evaluate(() => {
        const w = window.__fm.world;
        const pid = window.__fm.drivenDriverId;
        const mate = w.cars.find((c) => c.isTeamPlayer && c.id !== pid);
        return { id: mate.id, comp: mate.compound, stops: mate.stops || 0 };
      });
      const targetComp = mateBefore.comp === 'H' ? 'M' : 'H';
      await page.locator(`${matePanelSel} .rc-pn-race .rc-box`).click();
      await page.waitForTimeout(120);
      await page.locator(`${matePanelSel} .rc-bp-tyres button[data-c="${targetComp}"]`).click();
      await page.locator(`${matePanelSel} [data-bp="ok"]`).click();
      await page.waitForTimeout(120);

      const matePitCheck = await page.evaluate(() => {
        const w = window.__fm.world;
        const pid = window.__fm.drivenDriverId;
        const mate = w.cars.find((c) => c.isTeamPlayer && c.id !== pid);
        const pitEntryS = w.track.path.pit ? w.track.path.pit.entryS : 0;
        mate.s = w.track.path.wrap(pitEntryS - 160);
        mate.v = 55;
        let sawInPit = false;
        window.__skipRender = true;
        for (let i = 0; i < 45; i++) {
          window.advanceTime(1000);
          if (mate.inPit) sawInPit = true;
          if (sawInPit && !mate.inPit && mate.stops >= 1) break;
        }
        window.__skipRender = false;
        window.advanceTime(32);
        return {
          sawInPit,
          stops: mate.stops,
          compound: mate.compound,
          pace: mate.pace,
          defend: !!(mate.instr && mate.instr.defend),
          order: w.snapshot().order,
          playerEnergy: w.body.energy,
        };
      });
      check(matePitCheck.order === 'hold' && matePitCheck.playerEnergy === 'overtake' && matePitCheck.pace === 'push' && matePitCheck.defend,
        `M3: Clicked Pit wall mechanics live while driving (order=${matePitCheck.order}, pEnergy=${matePitCheck.playerEnergy}, mPace=${matePitCheck.pace}, defend=${matePitCheck.defend})`);
      check(matePitCheck.sawInPit && matePitCheck.stops >= 1 && matePitCheck.compound === targetComp,
        `M3: Team-mate obeyed Box click and completed pit stop onto ${targetComp} (inPit=${matePitCheck.sawInPit}, stops=${matePitCheck.stops}, comp=${matePitCheck.compound})`);
      await assertTowerClean(page, 'M3 [Pit Wall Full Tower After Mate Pit Reorder]', { minRows: 20, maxRows: 24 });
      await snap(page, 'm3-02a-dry-pitwall-chase-1280.png');

      await page.locator('.rc-cams button[data-cam="cockpit"]').click();
      await page.evaluate(() => { window.advanceTime(80); });
      await snap(page, 'm3-02b-dry-pitwall-cockpit-1280.png');
      await page.locator('.rc-cams button[data-cam="chase"]').click();

      // Click Pit wall button to return to Driving layout
      await page.locator('[data-a="pitwall"]').click();
      await page.waitForTimeout(120);
      const backToDrive = await readText(page);
      check(backToDrive.hudMode === 'drive', `M3: Pit wall button toggles cleanly back to Driving layout (${backToDrive.hudMode})`);

      // --- Non-fatal crash test -> verify damage schematic + persistence through live hand-back ---
      const dmgBefore = await page.evaluate(() => {
        const b = window.__fm.world.body;
        const frontEl = document.querySelector('.dr-dmg-svg [data-dp="front"]');
        return { ver: b.damageState ? b.damageState.version : 0, dmg: b.damage || 0, fill: frontEl ? frontEl.style.fill : '' };
      });
      const dmgAfter = await page.evaluate(() => {
        const w = window.__fm.world;
        window.__fm.api.toggleAuto(false);
        w.body.place(120, 0, 56, 0.34);
        window.__skipRender = true;
        for (let i = 0; i < 240; i++) {
          w.step(1 / 60, { steer: 0.85, throttle: 0.7, brake: 0 });
          if (w.body.damageState && w.body.damageState.version > 0 && w.body.damage > 0.24) break;
          if (w.body.out) break;
        }
        window.__skipRender = false;
        window.advanceTime(32);
        const b = w.body;
        const fills = {};
        document.querySelectorAll('.dr-dmg-svg [data-dp]').forEach((el) => { fills[el.dataset.dp] = el.style.fill; });
        return {
          ver: b.damageState ? b.damageState.version : 0,
          rawDmg: b.damage || 0,
          dmgPct: Math.round((b.damage || 0) * 100),
          fills,
          out: !!b.out,
          playerId: window.__fm.drivenDriverId,
        };
      });
      const anyColored = Object.values(dmgAfter.fills).some((f) => f && f !== dmgBefore.fill);
      check(dmgAfter.ver > dmgBefore.ver && dmgAfter.rawDmg > 0.15 && !dmgAfter.out && anyColored,
        `M3: Crash updates body.damageState (ver=${dmgAfter.ver}, dmg=${dmgAfter.dmgPct}%, out=${dmgAfter.out}) and recolors SVG schematic`);
      await snap(page, 'm3-03-drive-crash-damage.png');

      // --- Pause menu + Controls help (verify Tab / Pit wall binding shown) ---
      await page.keyboard.press('Escape');
      await page.waitForSelector('.rc-pm button[data-a="controls"]', { timeout: 6000 });
      await page.locator('.rc-pm button[data-a="controls"]').click();
      await page.waitForSelector('.rc-pm-controls', { timeout: 4000 });
      await page.waitForTimeout(200);
      const ctlInfo = await page.evaluate(() => {
        const txt = document.querySelector('.rc-pm-controls')?.textContent || '';
        return {
          rows: document.querySelectorAll('.rc-pm-ctlrow').length,
          hasPitWall: /Pit wall overlay/i.test(txt) && /Tab/i.test(txt),
          hasGamepadL3: /Left stick click/i.test(txt),
          teleHidden: !!document.querySelector('.dr-tele.is-hidden'),
        };
      });
      check(ctlInfo.rows >= 9 && ctlInfo.hasPitWall && ctlInfo.hasGamepadL3 && ctlInfo.teleHidden,
        `M3: Controls help updated with Pit wall Tab & gamepad L3 (${ctlInfo.rows} rows, pitWall=${ctlInfo.hasPitWall}, L3=${ctlInfo.hasGamepadL3})`);
      await snap(page, 'm3-04-drive-controls-help.png');

      // --- Hand back to pit wall -> verify damage persists + tower clean at 1x AND 16x ---
      await page.locator('.rc-pm button[data-a="home"]').click();
      await page.waitForSelector('.rc-pm button[data-a="handback"]', { timeout: 4000 });
      await page.locator('.rc-pm button[data-a="handback"]').click();
      await waitForWatchReady(page, scaledMs(90000), logs);
      await page.waitForTimeout(300);

      const watchCheck = await page.evaluate((pid) => {
        const root = document.querySelector('.rc-root');
        const snap = window.__fm.snapshot();
        const pCar = snap.cars.find((c) => c.driverId === pid || c.id === pid);
        const speedBtns = Array.from(document.querySelectorAll('.rc-speeds button')).map((b) => b.textContent.trim());
        const activeCamBtn = document.querySelector('[data-cam].on');
        return {
          noReload: window.__noReloadToken === 'm3_alive_token',
          mode: window.__fm.mode,
          driveAttrGone: !(root && root.dataset.drive) && !(root && root.dataset.driveHud),
          watchedDamage: pCar ? pCar.damage : 0,
          watchedDamagePct: pCar ? Math.round((pCar.damage || 0) * 100) : 0,
          speedBtns,
          activeCam: activeCamBtn ? activeCamBtn.dataset.cam : null,
        };
      }, dmgAfter.playerId);
      check(watchCheck.noReload && watchCheck.mode === 'watch' && watchCheck.driveAttrGone,
        `M3: Hand-back switches to full watched HUD with zero reload (mode=${watchCheck.mode})`);
      check(Math.abs(watchCheck.watchedDamage - dmgAfter.rawDmg) < 0.02 && watchCheck.watchedDamagePct >= 15,
        `M3: Driven crash damage persisted through hand-back (${dmgAfter.dmgPct}% -> ${watchCheck.watchedDamagePct}%)`);
      await assertTowerClean(page, 'M3 [Watched Hand-Back Tower at 1x]', { minRows: 20, maxRows: 24 });

      // Switch to 16x and advance through pit-stop reorders, verifying tower has 0 overlaps mid-16x!
      await page.locator('.rc-speeds button', { hasText: '16x' }).click();
      await page.evaluate(() => {
        for (let i = 0; i < 6; i++) window.advanceTime(1000);
      });
      await page.waitForTimeout(100);
      await assertTowerClean(page, 'M3 [Watched Hand-Back Tower at 16x]', { minRows: 20, maxRows: 24 });
      await snap(page, 'm3-05-handback-watched-16x.png');

      // Finish watched race into career result
      await page.evaluate(() => {
        const race = window.__fm.race;
        let guard = 0;
        while (!race.done && guard++ < 25000) race.step(0.5);
        window.advanceTime(3000);
        if (window.__fm.ui && window.__fm.ui.showResults) window.__fm.ui.showResults();
      });
      await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 10000 });
      await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
      await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 10000 });
      check(logs.length === 0, `M3 (Part 1 dry/handback): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part 1b: 375x667 Touch viewport (Driving layout unobstructed + Pit wall toggle) ---
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => {
      navigator.getGamepads = () => [{ id: 'Bluetooth Gamepad', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) }];
    });
    const { page, logs } = await attachPage(ctx, { width: 375, height: 667 });
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'mixed-weekend-race.json', 'st.settings.driveMode = true;');
      const raceRow = page.locator('li.wk-ses[data-session="race"]');
      await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();
      await waitForDriveReady(page, scaledMs(120000), logs);
      await page.locator('.rc-grid button.rc-btn.primary').click();
      await page.evaluate(() => {
        window.__fm.api.toggleAuto(true);
        for (let i = 0; i < 12; i++) {
          window.advanceTime(1000);
          if (window.__fm.world.phase === 'racing') break;
        }
        window.advanceTime(1000);
      });
      await assertDrivingRects(page, 'M3 [375x667 Touch Chase Driving]', 'chase');
      await assertTowerClean(page, 'M3 [375x667 Touch Mini Tower]', { minRows: 3, maxRows: 5 });

      await page.locator('.rc-cams button[data-cam="cockpit"]').click();
      await page.evaluate(() => { window.advanceTime(120); });
      await assertDrivingRects(page, 'M3 [375x667 Touch Cockpit Driving]', 'cockpit');
      await snap(page, 'm3-06a-touch-375-cockpit.png');

      await page.locator('[data-a="pitwall"]').tap();
      await page.waitForTimeout(160);
      const pwTouch = await readText(page);
      check(pwTouch.hudMode === 'pitwall', `M3 [375x667 Touch]: Pit wall tap opens split-screen tabs (hudMode=${pwTouch.hudMode})`);
      await snap(page, 'm3-06b-touch-375-pitwall.png');
      check(logs.length === 0, `M3 (Part 1b 375px touch): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part 2: Real Driven Wet Race (Driving layout) — Rain braking telemetry (>240 -> <100 km/h) + 3-frame strip ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'wet-weekend-race.json', 'st.settings.driveMode = true;');
      const raceRow = page.locator('li.wk-ses[data-session="race"]');
      await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();
      await waitForDriveReady(page, scaledMs(120000), logs);

      await page.locator('.rc-grid button.rc-btn.primary').click();
      await page.locator('.rc-cams button[data-cam="cockpit"]').click();
      const wetInit = await page.evaluate(() => {
        const w = window.__fm.world;
        for (let i = 0; i < 12; i++) {
          window.advanceTime(1000);
          if (w.phase === 'racing') break;
        }
        for (let i = 0; i < 4; i++) window.advanceTime(1000);
        w.setWeather({ rain: 0.9, wet: 0.9 });
        w.body.place(55, 0, 74, 0);
        w.body.dist = 55;
        for (let i = 0; i < 4; i++) {
          w.setWeather({ rain: 0.9, wet: 0.9 });
          window.advanceTime(50);
        }
        const lens = window.__fm.view.weather.modules.lens.debugState();
        const rain = window.__fm.view.weather.modules.rain.debugState();
        const h = w.body.h;
        const rainVelFwd = rain.camVel[0] * Math.sin(h) + rain.camVel[2] * Math.cos(h);
        return {
          kmh: Math.round(w.body.speed * 3.6),
          u: Number(w.body.u.toFixed(1)),
          flowDir: lens.flowDir,
          aeroRate: Number(lens.aeroRate.toFixed(3)),
          aeroPhase: Number(lens.aeroPhase.toFixed(4)),
          rainVelFwd: Number(rainVelFwd.toFixed(2)),
          camera: window.__fm.view.camera,
        };
      });
      await assertDrivingRects(page, 'M3 [Wet Cockpit Driving Layout]', 'cockpit');
      await snap(page, 'm3-07-wet-t0.png');

      await page.keyboard.down('KeyS');
      const samples = [{ step: 0, kmh: wetInit.kmh, u: wetInit.u, flowDir: wetInit.flowDir, aeroRate: wetInit.aeroRate, aeroPhase: wetInit.aeroPhase, dAeroPhase: 0, rainVelFwd: wetInit.rainVelFwd }];
      let midCaptured = false;
      let prevAero = wetInit.aeroPhase;
      for (let s = 1; s <= 40; s++) {
        const rec = await page.evaluate((pAero) => {
          const w = window.__fm.world;
          w.setWeather({ rain: 0.9, wet: 0.9 });
          window.advanceTime(60);
          const lens = window.__fm.view.weather.modules.lens.debugState();
          const rain = window.__fm.view.weather.modules.rain.debugState();
          const h = w.body.h;
          const rainVelFwd = rain.camVel[0] * Math.sin(h) + rain.camVel[2] * Math.cos(h);
          return {
            kmh: Math.round(w.body.speed * 3.6),
            u: Number(w.body.u.toFixed(1)),
            flowDir: lens.flowDir,
            aeroRate: Number(lens.aeroRate.toFixed(3)),
            aeroPhase: Number(lens.aeroPhase.toFixed(4)),
            dAeroPhase: Number((lens.aeroPhase - pAero).toFixed(4)),
            rainVelFwd: Number(rainVelFwd.toFixed(2)),
          };
        }, prevAero);
        prevAero = rec.aeroPhase;
        samples.push({ step: s, ...rec });
        if (!midCaptured && rec.kmh <= 175) {
          midCaptured = true;
          await snap(page, 'm3-07-wet-t1.png');
        }
        if (rec.kmh <= 90) break;
      }
      await page.keyboard.up('KeyS');
      if (!midCaptured) await snap(page, 'm3-07-wet-t1.png');
      await snap(page, 'm3-07-wet-t2.png');

      const startRec = samples[0];
      const midRec = samples.find((x) => x.kmh <= 175) || samples[Math.floor(samples.length / 2)];
      const endRec = samples[samples.length - 1];
      const minFlowDir = Math.min(...samples.map((x) => x.flowDir));
      const minDAero = Math.min(...samples.map((x) => x.dAeroPhase));
      const minRainVel = Math.min(...samples.map((x) => x.rainVelFwd));
      const maxRainVel = Math.max(...samples.map((x) => x.rainVelFwd));
      fs.writeFileSync(path.join(OUT, 'rain_braking_telemetry.json'), JSON.stringify({
        startKmh: startRec.kmh,
        endKmh: endRec.kmh,
        minFlowDir,
        minDAeroPhase: minDAero,
        minRainVelFwd: minRainVel,
        maxRainVelFwd: maxRainVel,
        samples,
      }, null, 2));

      check(startRec.kmh >= 240 && endRec.kmh < 100 && minFlowDir >= 0 && minDAero >= 0 && minRainVel >= 0,
        `M3: Wet braking telemetry (${startRec.kmh} -> ${endRec.kmh} km/h, ${samples.length} steps, minFlowDir=${minFlowDir}, minDAero=${minDAero}, rainVelFwd=[${minRainVel}..${maxRainVel}] m/s)`);

      await stitchStrip(browser, [
        { file: 'm3-07-wet-t0.png', label: `t0: ${startRec.kmh} km/h | flowDir=${startRec.flowDir} | rainVelFwd=${startRec.rainVelFwd} m/s` },
        { file: 'm3-07-wet-t1.png', label: `t1: ${midRec.kmh} km/h | flowDir=${midRec.flowDir} | dAero=+${midRec.dAeroPhase} | rainVelFwd=${midRec.rainVelFwd} m/s` },
        { file: 'm3-07-wet-t2.png', label: `t2: ${endRec.kmh} km/h | flowDir=${endRec.flowDir} | dAero=+${endRec.dAeroPhase} | rainVelFwd=${endRec.rainVelFwd} m/s` },
      ], 'm3-07-wet-braking-strip.png');

      // Wet Chase (Driving layout) and Wet Cockpit (Pit wall layout)
      await page.locator('.rc-cams button[data-cam="chase"]').click();
      await page.evaluate(() => {
        const w = window.__fm.world;
        w.setWeather({ rain: 0.9, wet: 0.9 });
        w.body.place(120, 0, 52, 0);
        window.advanceTime(120);
      });
      await assertDrivingRects(page, 'M3 [Wet Chase Driving Layout]', 'chase');
      await snap(page, 'm3-07b-wet-drive-chase-1280.png');

      await page.locator('.rc-cams button[data-cam="cockpit"]').click();
      await page.keyboard.press('Tab');
      await page.waitForTimeout(150);
      await page.evaluate(() => { window.advanceTime(80); });
      await snap(page, 'm3-07c-wet-pitwall-cockpit-1280.png');
      check(logs.length === 0, `M3 (Part 2 wet braking): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part 3: 100% Wreck Terminal Crash -> Auto-Retire -> Career Accident DNF ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'mixed-weekend-race.json', 'st.settings.driveMode = true;');
      const raceRow = page.locator('li.wk-ses[data-session="race"]');
      await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();
      await waitForDriveReady(page, scaledMs(120000), logs);
      await page.locator('.rc-grid button.rc-btn.primary').click();

      const wreck = await page.evaluate(() => {
        const w = window.__fm.world;
        for (let i = 0; i < 12; i++) {
          window.advanceTime(1000);
          if (w.phase === 'racing') break;
        }
        window.__fm.api.toggleAuto(false);
        const st0 = window.__game.state;
        const startMoney = st0.teams && st0.teams[st0.teamId] && st0.teams[st0.teamId].finance ? st0.teams[st0.teamId].finance.cash : 0;
        window.__skipRender = true;
        let hits = 0;
        for (let attempt = 0; attempt < 6 && !w.body.out; attempt++) {
          hits++;
          w.body.place(120 + attempt * 18, 0, 92, 0.58);
          for (let i = 0; i < 120; i++) {
            w.step(1 / 60, { steer: 0.9, throttle: 1, brake: 0 });
            if (w.body.out) break;
          }
        }
        window.__skipRender = false;
        window.advanceTime(60);
        const b = w.body;
        const wheelGone = !!(b.damageState && b.damageState.detached && Array.isArray(b.damageState.detached.wheels) && b.damageState.detached.wheels.some(Boolean));
        return {
          hits,
          out: !!b.out,
          reason: b.reason,
          damagePct: Math.round((b.damage || 0) * 100),
          wheelGone,
          phase: w.phase,
          startMoney,
          playerId: window.__fm.drivenDriverId,
        };
      });
      await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 10000 });
      await page.waitForTimeout(240);
      await snap(page, 'm3-08-wreck-100-dnf-results.png');
      await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
      await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 10000 });
      const careerDNF = await page.evaluate(({ pid, startMoney }) => {
        const s = window.__game.state.weekend.sessions.find((x) => x.id === 'race');
        const row = s && s.result && s.result.classification ? s.result.classification.find((r) => r.driverId === pid) : null;
        const st1 = window.__game.state;
        const endMoney = st1.teams && st1.teams[st1.teamId] && st1.teams[st1.teamId].finance ? st1.teams[st1.teamId].finance.cash : 0;
        return {
          sessionStatus: s && s.status,
          driverStatus: row && row.status,
          driverReason: row && row.reason,
          driverPoints: row && row.points,
          totalClassified: s && s.result && s.result.classification ? s.result.classification.length : 0,
          moneyDelta: endMoney - startMoney,
        };
      }, { pid: wreck.playerId, startMoney: wreck.startMoney });
      check(wreck.out && wreck.reason === 'Accident' && (wreck.damagePct >= 98 || wreck.wheelGone),
        `M3: Real high-speed wreck auto-retires car (hits=${wreck.hits}, dmg=${wreck.damagePct}%, wheelGone=${wreck.wheelGone}, reason=${wreck.reason})`);
      check(careerDNF.sessionStatus === 'done' && careerDNF.driverStatus === 'DNF' && careerDNF.driverReason === 'Accident' && careerDNF.driverPoints === 0 && careerDNF.totalClassified >= 20,
        `M3: Wrecked car recorded as Accident DNF in career (status=${careerDNF.driverStatus}, reason=${careerDNF.driverReason}, pts=${careerDNF.driverPoints}, rows=${careerDNF.totalClassified}, repairDelta=${careerDNF.moneyDelta})`);
      check(logs.length === 0, `M3 (Part 3 100% wreck): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part 4: Driven Qualifying (Driving layout + Tab Pit wall) + Standalone drive.html ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'weekend-quali.json', 'st.settings.driveMode = true;');
      const qRow = page.locator('li.wk-ses[data-session="quali"]');
      await qRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await qRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();
      const qReady = await waitForDriveReady(page, scaledMs(120000), logs);
      await page.evaluate(() => {
        window.__fm.api.toggleAuto(true);
        window.advanceTime(2000);
      });
      await assertDrivingRects(page, 'M3 [Quali Driving Layout]', 'chase');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(140);
      const qHud = await page.evaluate(() => {
        const root = document.querySelector('.rc-root');
        const clock = document.querySelector('.rc-head');
        const qGo = document.querySelector('.rc-q-go');
        return {
          hasDriveAttr: !!(root && root.dataset.drive === '1'),
          hudMode: root ? root.dataset.driveHud : '',
          headTxt: clock ? clock.textContent.trim() : '',
          hasQBtn: !!(qGo && qGo.getBoundingClientRect().width > 0),
        };
      });
      check(qReady.type === 'quali' && qHud.hasDriveAttr && qHud.hudMode === 'pitwall' && qHud.hasQBtn && /Q1/.test(qHud.headTxt),
        `M3: Driven Qualifying opens Driving layout and Tab reveals timed Pit wall (${qHud.hudMode}, head="${qHud.headTxt.slice(0, 32)}")`);
      await snap(page, 'm3-09-drive-quali-pitwall.png');
      check(logs.length === 0, `M3 (Part 4 quali): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx, { width: 1280, height: 720 });
    try {
      await page.goto(`${BASE}/drive.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#dm-go', { timeout: scaledMs(30000) });
      await page.selectOption('#dm-mode', 'race');
      await page.click('#dm-go');
      await page.waitForFunction(() => !!(window.__drive && window.__drive.running), null, { timeout: scaledMs(90000) });
      const okDrive = await page.evaluate(() => ({
        hasWorld: !!window.__drive.world,
        hasDmgSvg: !!document.querySelector('.dh-dmg-svg'),
        bodyDrivePage: document.body.classList.contains('drive-page'),
      }));
      check(okDrive.hasWorld && okDrive.hasDmgSvg && okDrive.bodyDrivePage,
        `M3: Standalone drive.html intact (dmgSvg=${okDrive.hasDmgSvg})`);
      check(logs.length === 0, `M3 (Part 4 drive.html): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part 5a: Pure WATCHED race (driveMode=false, css/drive.css never loaded) -> 0 stray slim chips ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'mixed-weekend-race.json', 'st.settings.driveMode = false;');
      const raceRow = page.locator('li.wk-ses[data-session="race"]');
      await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Play' }).click();
      await waitForWatchReady(page, scaledMs(120000), logs);
      await page.waitForSelector('.rc-grid button.rc-btn.primary', { timeout: 15000 });
      await page.locator('.rc-grid button.rc-btn.primary').click();
      await page.waitForTimeout(200);
      await page.evaluate(() => {
        for (let i = 0; i < 12; i++) {
          window.advanceTime(1000);
          const s = window.__fm.snapshot();
          if (s && s.phase === 'racing') break;
        }
        for (let i = 0; i < 4; i++) window.advanceTime(1000);
      });
      const watchAudit = await page.evaluate(() => {
        const root = document.querySelector('.rc-root');
        const panels = Array.from(document.querySelectorAll('.rc-panel'));
        const driveCssLoaded = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((l) => /drive\.css/.test(l.href || ''));
        return {
          chipCount: document.querySelectorAll('.rc-pn-chip').length,
          pitWallCount: document.querySelectorAll('.rc-pitwall').length,
          hasDriveAttr: !!(root && root.dataset.drive),
          hasDriveHudAttr: !!(root && root.dataset.driveHud),
          panelCount: panels.length,
          panelHeadsTop: panels.map((p) => {
            const pr = p.getBoundingClientRect();
            const hr = p.querySelector('.rc-pn-head')?.getBoundingClientRect();
            return hr ? Math.round(hr.top - pr.top) : -1;
          }),
          driveCssLoaded,
        };
      });
      check(watchAudit.chipCount === 0 && watchAudit.pitWallCount === 0 && !watchAudit.hasDriveAttr && !watchAudit.hasDriveHudAttr && !watchAudit.driveCssLoaded,
        `M3: Pure watched race has 0 stray chips / 0 drive UI (chips=${watchAudit.chipCount}, pitWall=${watchAudit.pitWallCount}, driveCss=${watchAudit.driveCssLoaded}, headOffset=${JSON.stringify(watchAudit.panelHeadsTop)})`);
      await assertTowerClean(page, 'M3 [Pure Watched Race Tower]', { minRows: 20, maxRows: 24 });
      await snap(page, 'm3-10-watched-race-clean.png');
      check(logs.length === 0, `M3 (Part 5a watched race): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part 5b: Pick Car 2 (Hamilton #44) on weekend screen -> Drive -> Finish -> Career result written for Hamilton ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'weekend-quali.json', 'st.settings.driveMode = true;');
      const qRow = page.locator('li.wk-ses[data-session="quali"]');
      await qRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Sim' }).click();
      await page.waitForTimeout(300);

      const raceRow = page.locator('li.wk-ses[data-session="race"]');
      await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 10000 });
      await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await page.waitForTimeout(120);
      // Select Car 2 (Hamilton #44) explicitly on the weekend screen
      const hamChoiceBtn = raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Hamilton' });
      await hamChoiceBtn.waitFor({ state: 'visible', timeout: 5000 });
      await hamChoiceBtn.click();
      await page.waitForTimeout(120);
      await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();

      const hReady = await waitForDriveReady(page, scaledMs(120000), logs);
      await page.locator('.rc-grid button.rc-btn.primary').click();
      await page.waitForTimeout(120);
      await page.evaluate(() => {
        window.__fm.api.toggleAuto(true);
        for (let i = 0; i < 12; i++) {
          window.advanceTime(1000);
          if (window.__fm.world.phase === 'racing') break;
        }
        for (let i = 0; i < 5; i++) window.advanceTime(1000);
      });
      await page.locator('.rc-cams button[data-cam="cockpit"]').click();
      await page.evaluate(() => { window.advanceTime(120); });

      const hamIdentity = await page.evaluate(() => {
        const w = window.__fm.world;
        const pPanel = document.querySelector('.rc-panel[data-drive-player="1"]');
        const mPanel = document.querySelector('.rc-panel:not([data-drive-player="1"])');
        const drv = w.driver || {};
        return {
          drivenDriverId: window.__fm.drivenDriverId,
          carNumber: drv.num != null ? drv.num : (drv.number != null ? drv.number : null),
          carCode: drv.code || null,
          playerPanelId: pPanel ? pPanel.dataset.id : null,
          matePanelId: mPanel ? mPanel.dataset.id : null,
        };
      });
      check(hReady.mode === 'drive' && hamIdentity.drivenDriverId === 'hamilton' && Number(hamIdentity.carNumber) === 44 && hamIdentity.playerPanelId === 'hamilton' && hamIdentity.matePanelId === 'leclerc',
        `M3: Weekend Car 2 pick drives Hamilton #44 (id=${hamIdentity.drivenDriverId}, num=${hamIdentity.carNumber}, code=${hamIdentity.carCode}, playerPanel=${hamIdentity.playerPanelId}, mate=${hamIdentity.matePanelId})`);
      await assertDrivingRects(page, 'M3 [Hamilton #44 Cockpit Driving]', 'cockpit');
      await snap(page, 'm3-11-drive-hamilton-44-cockpit.png');

      // Finish Hamilton's driven race cleanly (hand back -> fast-forward -> Continue) and verify career result written for Hamilton
      await page.keyboard.press('Escape');
      await page.waitForSelector('.rc-pm button[data-a="handback"]', { timeout: 6000 });
      await page.locator('.rc-pm button[data-a="handback"]').click();
      await waitForWatchReady(page, scaledMs(90000), logs);
      await page.evaluate(() => {
        window.__fm.api.setSpeed(16);
        window.__fm.api.resume();
        window.__skipRender = true;
        for (let i = 0; i < 600; i++) {
          const s = window.__fm.snapshot();
          if (s && s.phase === 'finished') break;
          window.advanceTime(1000);
        }
        window.__skipRender = false;
        window.advanceTime(100);
      });
      await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 20000 });
      await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
      await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 10000 });
      const hamCareer = await page.evaluate(() => {
        const st = window.__game.state;
        const wk = st.weekend;
        const raceSes = wk && wk.sessions ? (Array.isArray(wk.sessions) ? wk.sessions.find((s) => s.id === 'race' || s.type === 'race') : wk.sessions.race) : null;
        const res = raceSes && raceSes.result ? raceSes.result : null;
        const hamRow = res && res.classification ? res.classification.find((r) => r.driverId === 'hamilton') : null;
        const lecRow = res && res.classification ? res.classification.find((r) => r.driverId === 'leclerc') : null;
        return {
          sessionStatus: raceSes ? raceSes.status : null,
          completed: !!(res && res.completed),
          rows: res && res.classification ? res.classification.length : 0,
          ham: hamRow ? { pos: hamRow.pos, status: hamRow.status, points: hamRow.points, laps: hamRow.laps, grid: hamRow.grid } : null,
          lec: lecRow ? { pos: lecRow.pos, status: lecRow.status, points: lecRow.points } : null,
        };
      });
      check(hamCareer.sessionStatus === 'done' && hamCareer.completed && hamCareer.rows >= 20 && !!hamCareer.ham && hamCareer.ham.pos >= 1 && hamCareer.ham.laps > 0,
        `M3: Hamilton #44 career race result written cleanly (status=${hamCareer.sessionStatus}, HAM P${hamCareer.ham?.pos} ${hamCareer.ham?.status} ${hamCareer.ham?.points}pts ${hamCareer.ham?.laps}L, LEC P${hamCareer.lec?.pos}, rows=${hamCareer.rows})`);
      check(logs.length === 0, `M3 (Part 5b Hamilton #44): zero console/page/HTTP errors (got ${logs.length}: ${logs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }
}

async function runBootCheck() {
  console.log('=== SUITE BOOT: Loading bar animation & smooth monotonic progress (watched + driven) ===');
  for (const mode of ['watch', 'drive']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await loadFixtureInApp(page, 'mixed-weekend-race.json', `st.settings.driveMode = ${mode === 'drive' ? 'true' : 'false'};`);
      const row = page.locator('li.wk-ses[data-session="race"]');
      if (mode === 'drive') {
        await row.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 10000 });
        await row.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
        await page.waitForTimeout(100);
        await row.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();
      } else {
        await row.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Play' }).click();
      }
      const samples = [];
      const t0 = Date.now();
      while (Date.now() - t0 < scaledMs(120000)) {
        const s = await page.evaluate(() => {
          const ld = document.querySelector('.rc-loading');
          const fill = ld && ld.querySelector('.rc-loading-fill');
          const dot = ld && ld.querySelector('.rc-loading-dot');
          const sub = dot && dot.nextElementSibling;
          const fillAnim = fill ? getComputedStyle(fill, '::after').animationName : '';
          const dotAnim = dot ? getComputedStyle(dot).animationName : '';
          return {
            loading: !!ld,
            pct: fill ? parseInt(fill.style.width || '0', 10) : null,
            label: sub ? sub.textContent : null,
            fillAnim,
            dotAnim,
            ready: !!(window.__fm && window.__fm.ready),
            mode: window.__fm ? window.__fm.mode : null,
          };
        });
        if (s.loading) {
          const prev = samples[samples.length - 1];
          if (!prev || prev.pct !== s.pct || prev.label !== s.label) samples.push({ dt: Date.now() - t0, ...s });
        }
        if (s.ready && !s.loading) { samples.push({ dt: Date.now() - t0, ...s }); break; }
        await page.waitForTimeout(80);
      }
      let mono = true;
      let last = -1;
      const pcts = [];
      for (const x of samples) {
        if (x.pct != null) {
          if (x.pct < last) mono = false;
          last = x.pct;
          pcts.push(x.pct);
        }
      }
      const distinctPcts = new Set(pcts).size;
      const animOk = samples.some((x) => x.loading && x.fillAnim.includes('rc-load-sheen') && x.dotAnim.includes('rc-load-pulse'));
      const doneOk = !!(samples.length && samples[samples.length - 1].ready && !samples[samples.length - 1].loading);
      check(mono && animOk && doneOk && distinctPcts >= 2,
        `BOOT (${mode}): loader animated continuously and progressed monotonically (${pcts.join('->')}%, stages=${samples.filter((x) => x.loading).map((x) => x.label).slice(0, 6).join(' | ')}, ready=${doneOk}, anim=${animOk})`);
      const errsOnly = logs.filter((x) => !x.startsWith('[warning]'));
      check(errsOnly.length === 0, `BOOT (${mode}): zero console/page/HTTP errors (got ${errsOnly.length}: ${errsOnly.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }
}

// ========================================================================= PRACTICE
async function runPractice() {
  console.log('=== SUITE PRACTICE: Driven Practice (Normal + Sprint Weekends) ===');

  async function checkCameraStability(page, tag) {
    const cams = ['chase', 'cockpit', 'tcam'];
    for (const cam of cams) {
      await page.evaluate((c) => {
        if (window.__fm && window.__fm.api && window.__fm.api.camera) window.__fm.api.camera(c);
      }, cam);
      await page.waitForTimeout(160);
      const samples = await page.evaluate(async () => {
        const out = [];
        for (let i = 0; i < 8; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          const v = window.__fm && window.__fm.view;
          const b = window.__fm && window.__fm.world && window.__fm.world.body;
          const c = v && (v.camera3d || (typeof v.getCamera === 'function' && v.getCamera()));
          if (c && b) {
            out.push({
              cx: c.position.x, cy: c.position.y, cz: c.position.z,
              bx: b.x, by: b.y, bz: b.z,
              fov: c.fov,
              finite: Number.isFinite(c.position.x) && Number.isFinite(c.position.y) && Number.isFinite(c.position.z) && Number.isFinite(c.quaternion.w),
            });
          }
        }
        return out;
      });
      const allFinite = samples.length >= 6 && samples.every((s) => s.finite);
      let maxOffsetDelta = 0;
      for (let i = 1; i < samples.length; i++) {
        const p0 = samples[i - 1], p1 = samples[i];
        const o0x = p0.cx - p0.bx, o0y = p0.cy - p0.by, o0z = p0.cz - p0.bz;
        const o1x = p1.cx - p1.bx, o1y = p1.cy - p1.by, o1z = p1.cz - p1.bz;
        const d = Math.hypot(o1x - o0x, o1y - o0y, o1z - o0z);
        if (d > maxOffsetDelta) maxOffsetDelta = d;
      }
      check(allFinite && maxOffsetDelta < 4.5,
        `${tag}: camera "${cam}" stays finite and stable (samples=${samples.length}, maxRelJump=${maxOffsetDelta.toFixed(3)}m)`);
      await snap(page, `${tag.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_cam_${cam}.png`);
    }
    await page.evaluate(() => {
      if (window.__fm && window.__fm.api && window.__fm.api.camera) window.__fm.api.camera('chase');
    });
  }

  // --- Part A: Normal weekend FP1 start to finish (garage -> pit exit -> clean laps -> box -> end practice -> applied) ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await page.evaluate(() => {
        const { game, career } = window.__game;
        const st = game.newGame({ manager: { name: 'Normal Test', cc: 'gb', background: 'engineer' }, teamId: 'ferrari', seed: 7 });
        const normIdx = st.calendar.findIndex((r) => !r.sprint);
        st.phase = 'season';
        st.round = normIdx;
        st.date = st.calendar[normIdx].date;
        st.weekend = null;
        for (const m of st.inbox || []) { m.read = true; m.decision = false; }
        game.advance(st);
        career.begin(st);
      });
      await page.waitForTimeout(350);
      await navRail(page, 'Race weekend');
      await page.waitForSelector('ol.wk-list li.wk-ses.ready', { timeout: 10000 });

      const wkBefore = await page.evaluate(() => {
        const st = window.__game.state;
        const wk = window.__game.game.weekend(st);
        const nextS = wk && wk.sessions ? wk.sessions.find((s) => s.id === wk.next) : null;
        const pId = (st.teams[st.teamId].drivers || [])[0];
        return {
          sprint: !!(wk && wk.entry && wk.entry.sprint),
          nextId: wk && wk.next,
          nextType: nextS && nextS.type,
          driverId: pId,
          prepBefore: st.weekend && st.weekend.prep && st.weekend.prep[pId] ? { ...st.weekend.prep[pId] } : { setup: 0, knowledge: 0, tyres: 0 },
        };
      });
      check(!wkBefore.sprint && wkBefore.nextType === 'practice',
        `PRACTICE (normal): weekend opens on normal practice session (id=${wkBefore.nextId}, type=${wkBefore.nextType})`);

      const row = page.locator('ol.wk-list li.wk-ses.ready').first();
      await row.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await page.waitForTimeout(150);
      await row.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();

      const stReady = await waitForDriveReady(page, scaledMs(120000), logs);
      await page.waitForTimeout(350);
      const garageCheck = await page.evaluate(() => {
        const root = document.querySelector('.rc-root');
        const p1 = document.querySelector('.rc-panel[data-tab="car1"]');
        return {
          mode: window.__fm && window.__fm.world && window.__fm.world.mode,
          pitWallOpen: !!(root && root.dataset.driveHud === 'pitwall'),
          fuelBtns: p1 ? p1.querySelectorAll('[data-kind="fuel"] button').length : 0,
          goText: (p1 && p1.querySelector('.rc-q-go b') && p1.querySelector('.rc-q-go b').textContent) || '',
        };
      });
      check(stReady.type === 'practice' && garageCheck.mode === 'practice',
        `PRACTICE (normal): driven practice mounted in 3D (type=${stReady.type}, mode=${garageCheck.mode})`);
      check(stReady.player && stReady.player.practice && stReady.player.practice.state === 'garage',
        `PRACTICE (normal): starts parked in team garage (state=${stReady.player && stReady.player.practice && stReady.player.practice.state})`);
      check(garageCheck.pitWallOpen && garageCheck.fuelBtns === 3 && /Leave garage/i.test(garageCheck.goText),
        `PRACTICE (normal): Pit Wall auto-opened in garage with fuel choices (${garageCheck.fuelBtns}) and "${garageCheck.goText}"`);
      await snap(page, 'p01_normal_garage_pitwall.png');

      // Pick Setup programme + Med (8L) fuel on Car 1 panel and click Leave garage
      const p1Panel = page.locator('.rc-panel[data-tab="car1"]');
      const medFuel = p1Panel.locator('[data-kind="fuel"] button[data-v="8"]');
      await medFuel.waitFor({ state: 'visible', timeout: 5000 });
      await medFuel.click();
      const setupProg = p1Panel.locator('[data-kind="prog"] button[data-v="setup"]');
      await setupProg.waitFor({ state: 'visible', timeout: 5000 });
      await setupProg.click();
      await p1Panel.locator('.rc-q-go').click();
      await page.waitForTimeout(450);

      const exitCheck = await page.evaluate(() => {
        const root = document.querySelector('.rc-root');
        return {
          pitWallOpen: !!(root && root.dataset.driveHud === 'pitwall'),
          exiting: !!(window.__fm && window.__fm.world && window.__fm.world.practiceExitActive),
          speedKmh: Math.round(((window.__fm && window.__fm.world && window.__fm.world.body.speed) || 0) * 3.6),
        };
      });
      check(!exitCheck.pitWallOpen && (exitCheck.exiting || exitCheck.speedKmh > 10),
        `PRACTICE (normal): Leave garage closes Pit Wall and rolls down pit lane (exiting=${exitCheck.exiting}, speed=${exitCheck.speedKmh} km/h)`);
      await snap(page, 'p02_normal_pit_exit.png');

      // Step smoothly through pit exit onto track, then verify camera stability across chase / cockpit / tcam
      await page.evaluate(() => {
        const w = window.__fm.world;
        let g = 0;
        while (w.practiceExitActive && g++ < 60 * 30) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
        for (let i = 0; i < 60 * 6; i++) w.step(1 / 60, w.autoControls(0.95));
        window.__fm.api.toggleAuto(true);
      });
      await page.waitForTimeout(250);
      await checkCameraStability(page, 'p03_normal');

      // Drive 2 clean flying laps (with real rivals running) and check practice findings grow
      const lapStats = await page.evaluate(() => {
        const w = window.__fm.world;
        const pid = w.body.id;
        let g = 0;
        let after1 = null;
        while (w.practice.cars.get(pid).cleanLaps < 2 && g++ < 60 * 380) {
          w.step(1 / 60, w.autoControls(0.95));
          if (!after1 && w.practice.cars.get(pid).cleanLaps === 1) {
            after1 = { ...w.practice.cars.get(pid).prep };
          }
        }
        const pq = w.practice.cars.get(pid);
        const rivalTimes = Array.from(w.practice.cars.values()).filter((c) => c.driverId !== pid && c.best != null).length;
        return {
          cleanLaps: pq.cleanLaps,
          best: pq.best,
          after1,
          prep: { ...pq.prep },
          rivalTimes,
        };
      });
      check(lapStats.cleanLaps >= 2 && lapStats.best > 40,
        `PRACTICE (normal): completed ${lapStats.cleanLaps} clean laps (best=${lapStats.best && lapStats.best.toFixed(3)}s)`);
      check(lapStats.after1 && lapStats.prep.setup > lapStats.after1.setup && lapStats.prep.setup > wkBefore.prepBefore.setup && lapStats.prep.knowledge > wkBefore.prepBefore.knowledge,
        `PRACTICE (normal): more clean laps earned more prep (setup ${wkBefore.prepBefore.setup.toFixed(2)} -> ${lapStats.after1 && lapStats.after1.setup.toFixed(2)} -> ${lapStats.prep.setup.toFixed(2)}, knowledge=${lapStats.prep.knowledge.toFixed(2)})`);
      check(lapStats.rivalTimes >= 8, `PRACTICE (normal): rivals completed timed runs on track (${lapStats.rivalTimes} rivals with lap times)`);

      // Open Pit Wall and click Return to pits
      await page.keyboard.press('Tab');
      await page.waitForSelector('.rc-root[data-drive-hud="pitwall"] .rc-panel[data-tab="car1"] .rc-q-go', { timeout: 5000 });
      const retTxt = (await p1Panel.locator('.rc-q-go b').textContent() || '').trim();
      check(/Return to pits/i.test(retTxt), `PRACTICE (normal): Pit Wall shows "${retTxt}" while on track`);
      await p1Panel.locator('.rc-q-go').click();
      await page.waitForTimeout(200);
      const boxState = await page.evaluate(() => {
        const w = window.__fm.world;
        const pq = w.practice.cars.get(w.body.id);
        return { state: pq.state, pitReq: !!(w.pit && w.pit.requested) };
      });
      check(boxState.state === 'in' && boxState.pitReq,
        `PRACTICE (normal): Return to pits puts car in boxing state (state=${boxState.state}, pitReq=${boxState.pitReq})`);

      // Pause -> End practice early -> confirm -> Results -> Continue back to Weekend screen
      await page.keyboard.press('Escape');
      await page.waitForSelector('.rc-pm button[data-a="retire"]', { timeout: 6000 });
      const endLbl = (await page.locator('.rc-pm button[data-a="retire"]').textContent() || '').trim();
      check(/End practice early/i.test(endLbl), `PRACTICE (normal): pause menu offers "${endLbl}"`);
      await page.locator('.rc-pm button[data-a="retire"]').click();
      await page.waitForSelector('.rc-pm button[data-a="retire-yes"]', { timeout: 4000 });
      await page.locator('.rc-pm button[data-a="retire-yes"]').click();
      await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 15000 });
      await snap(page, 'p04_normal_practice_results.png');
      await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
      await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 12000 });
      await page.waitForTimeout(350);

      const wkAfter = await page.evaluate((pid) => {
        const st = window.__game.state;
        const wk = window.__game.game.weekend(st);
        const s0 = st.weekend && st.weekend.sessions && st.weekend.sessions[0];
        return {
          s0Status: s0 && s0.status,
          nextId: wk && wk.next,
          prep: st.weekend && st.weekend.prep && st.weekend.prep[pid] ? { ...st.weekend.prep[pid] } : null,
        };
      }, wkBefore.driverId);
      check(wkAfter.s0Status === 'done' && wkAfter.nextId === 'quali',
        `PRACTICE (normal): practice result applied cleanly (status=${wkAfter.s0Status}, next=${wkAfter.nextId})`);
      check(wkAfter.prep && wkAfter.prep.setup >= Math.round(lapStats.prep.setup * 1000) / 1000 - 0.002 && wkAfter.prep.knowledge > wkBefore.prepBefore.knowledge,
        `PRACTICE (normal): weekend.prep applied from driven laps (setup=${wkAfter.prep && wkAfter.prep.setup}, knowledge=${wkAfter.prep && wkAfter.prep.knowledge}, tyreData=${wkAfter.prep && wkAfter.prep.tyreData})`);
      await snap(page, 'p05_normal_weekend_applied.png');

      const errs = logs.filter((x) => !x.startsWith('[warning]'));
      check(errs.length === 0, `PRACTICE (normal): zero console/page/HTTP errors (got ${errs.length}: ${errs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }

  // --- Part B: Sprint weekend single Practice + Hand back to pit wall -> watched finish -> applied ---
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const { page, logs } = await attachPage(ctx);
    try {
      await openManager(page, logs);
      await page.evaluate(() => {
        const { game, career } = window.__game;
        const st = game.newGame({ manager: { name: 'Sprint Test', cc: 'gb', background: 'engineer' }, teamId: 'mclaren', seed: 11 });
        const spIdx = st.calendar.findIndex((r) => r.sprint);
        st.phase = 'season';
        st.round = spIdx;
        st.date = st.calendar[spIdx].date;
        st.weekend = null;
        for (const m of st.inbox || []) { m.read = true; m.decision = false; }
        game.advance(st);
        career.begin(st);
      });
      await page.waitForTimeout(350);
      await navRail(page, 'Race weekend');
      await page.waitForSelector('ol.wk-list li.wk-ses.ready', { timeout: 10000 });

      const spInfo = await page.evaluate(() => {
        const st = window.__game.state;
        const wk = window.__game.game.weekend(st);
        const nextS = wk && wk.sessions ? wk.sessions.find((s) => s.id === wk.next) : null;
        const pId = (st.teams[st.teamId].drivers || [])[0];
        return {
          sprint: !!(wk && wk.entry && wk.entry.sprint),
          circuit: wk && wk.entry && wk.entry.circuit,
          nextId: wk && wk.next,
          nextType: nextS && nextS.type,
          driverId: pId,
          prepBefore: st.weekend && st.weekend.prep && st.weekend.prep[pId] ? { ...st.weekend.prep[pId] } : { setup: 0, knowledge: 0, tyres: 0 },
        };
      });
      check(spInfo.sprint && spInfo.nextType === 'practice',
        `PRACTICE (sprint): sprint weekend opens on single practice session (circuit=${spInfo.circuit}, id=${spInfo.nextId})`);

      const row = page.locator('ol.wk-list li.wk-ses.ready').first();
      await row.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
      await page.waitForTimeout(150);
      await row.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();

      const stReady = await waitForDriveReady(page, scaledMs(120000), logs);
      await page.waitForTimeout(300);
      check(stReady.type === 'practice' && stReady.player && stReady.player.practice && stReady.player.practice.state === 'garage',
        `PRACTICE (sprint): sprint practice starts in garage on ${spInfo.circuit}`);

      // Leave garage, complete 1 clean flying lap, verify camera stability
      await page.locator('.rc-panel[data-tab="car1"] .rc-q-go').click();
      await page.waitForTimeout(300);
      const spLap = await page.evaluate(() => {
        const w = window.__fm.world;
        const pid = w.body.id;
        let g = 0;
        while (w.practiceExitActive && g++ < 60 * 30) w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
        while (w.practice.cars.get(pid).cleanLaps < 1 && g++ < 60 * 300) w.step(1 / 60, w.autoControls(0.95));
        window.__fm.api.toggleAuto(true);
        const pq = w.practice.cars.get(pid);
        return { cleanLaps: pq.cleanLaps, best: pq.best, prep: { ...pq.prep } };
      });
      check(spLap.cleanLaps >= 1 && spLap.prep.setup > spInfo.prepBefore.setup,
        `PRACTICE (sprint): completed ${spLap.cleanLaps} clean lap on ${spInfo.circuit} (best=${spLap.best && spLap.best.toFixed(3)}s, setup ${spInfo.prepBefore.setup.toFixed(2)} -> ${spLap.prep.setup.toFixed(2)})`);
      await checkCameraStability(page, 'p06_sprint');

      // Hand car to pit wall -> watched practice continues and finishes cleanly
      await page.keyboard.press('Escape');
      await page.waitForSelector('.rc-pm button[data-a="handback"]', { timeout: 6000 });
      await page.locator('.rc-pm button[data-a="handback"]').click();
      await waitForWatchReady(page, scaledMs(90000), logs);
      await page.waitForTimeout(300);
      await snap(page, 'p07_sprint_handback_watch.png');

      const handInfo = await page.evaluate((pid) => {
        const r = window.__fm.race;
        const hc = r && r.R && r.R.cars.find((c) => c.driverId === pid);
        const preservedSetup = hc && hc.q && hc.q.prep ? hc.q.prep.setup : 0;
        let g = 0;
        while (!r.done && g++ < 25000) r.step(0.5);
        window.advanceTime(2500);
        if (window.__fm.ui && window.__fm.ui.showResults) window.__fm.ui.showResults();
        return { mode: window.__fm.mode, preservedSetup, done: !!r.done };
      }, spInfo.driverId);
      check(handInfo.mode === 'watch' && handInfo.done && handInfo.preservedSetup >= spLap.prep.setup - 0.002,
        `PRACTICE (sprint): hand-back preserved driven prep (${handInfo.preservedSetup.toFixed(3)}) and watched practice finished`);

      await page.waitForSelector('.rc-results .rc-res-foot button.rc-btn.primary', { timeout: 12000 });
      await page.locator('.rc-results .rc-res-foot button.rc-btn.primary').click();
      await page.waitForFunction(() => document.getElementById('session').hidden === true, null, { timeout: 12000 });
      await page.waitForTimeout(350);

      const spAfter = await page.evaluate((pid) => {
        const st = window.__game.state;
        const wk = window.__game.game.weekend(st);
        const s0 = st.weekend && st.weekend.sessions && st.weekend.sessions[0];
        return {
          s0Status: s0 && s0.status,
          nextId: wk && wk.next,
          prep: st.weekend && st.weekend.prep && st.weekend.prep[pid] ? { ...st.weekend.prep[pid] } : null,
        };
      }, spInfo.driverId);
      check(spAfter.s0Status === 'done' && spAfter.nextId === 'sprintQuali',
        `PRACTICE (sprint): sprint practice applied and unlocked Sprint Qualifying (next=${spAfter.nextId})`);
      check(spAfter.prep && spAfter.prep.setup >= Math.round(spLap.prep.setup * 1000) / 1000 - 0.002,
        `PRACTICE (sprint): sprint weekend.prep retained driven findings (setup=${spAfter.prep && spAfter.prep.setup}, knowledge=${spAfter.prep && spAfter.prep.knowledge})`);
      await snap(page, 'p08_sprint_weekend_applied.png');

      const errs = logs.filter((x) => !x.startsWith('[warning]'));
      check(errs.length === 0, `PRACTICE (sprint): zero console/page/HTTP errors (got ${errs.length}: ${errs.slice(0, 2).join(' | ')})`);
    } finally { await ctx.close(); }
  }
}

// ========================================================================= TRIAL
async function runTrial() {
  console.log('=== SUITE TRIAL: Time Trial UI (Title + Hub) + Ghost + Device PB Persistence ===');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const { page, logs } = await attachPage(ctx);
  try {
    // 1. Title screen entry -> open modal -> pick Monza + McLaren -> launch drive.html
    await openManager(page, logs);
    const titleBtn = page.locator('.title-actions button', { hasText: 'Time trial' });
    await titleBtn.waitFor({ state: 'visible', timeout: 8000 });
    check(await titleBtn.isVisible(), 'TRIAL: Title screen exposes Time trial entry');
    await snap(page, 't01_title_screen.png');

    await titleBtn.click();
    await page.waitForSelector('.tt-modal', { timeout: 6000 });
    const modalInfo = await page.evaluate(() => {
      const sels = Array.from(document.querySelectorAll('.tt-modal select'));
      return {
        circuitOpts: sels[0] ? sels[0].options.length : 0,
        teamOpts: sels[1] ? sels[1].options.length : 0,
        pbTxt: (document.querySelector('.tt-pb') || {}).textContent || '',
      };
    });
    check(modalInfo.circuitOpts >= 20 && modalInfo.teamOpts >= 10,
      `TRIAL: modal lists circuits (${modalInfo.circuitOpts}) and team cars (${modalInfo.teamOpts})`);
    await snap(page, 't02_title_trial_modal.png');

    const selects = page.locator('.tt-modal select');
    await selects.nth(0).selectOption('monza');
    await selects.nth(1).selectOption('mclaren');
    await page.waitForTimeout(150);

    await Promise.all([
      page.waitForURL(/drive\.html/, { timeout: 15000 }),
      page.locator('button', { hasText: 'Start time trial' }).click(),
    ]);
    await page.waitForFunction(() => !!(window.__drive && window.__drive.running && window.__drive.world), null, { timeout: scaledMs(90000) });
    await page.waitForTimeout(350);

    const driveInfo = await page.evaluate(() => {
      const d = window.__drive;
      return {
        mode: d.world.mode,
        circuit: d.world.track.circuit.id,
        teamId: d.world.body.teamId,
        carsCount: d.world.cars.length,
        hasStore: !!d.trialStore,
      };
    });
    check(driveInfo.mode === 'trial' && driveInfo.circuit === 'monza' && driveInfo.teamId === 'mclaren' && driveInfo.carsCount === 1,
      `TRIAL: drive.html launched solo Time Trial (circuit=${driveInfo.circuit}, team=${driveInfo.teamId})`);

    // Step to final 300 m of Lap 1, then let real drive/main.js RAF loop cross S/F and persist PB via save-store.js
    await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      const L = w.track.path.length;
      let g = 0;
      while (!(w.timing.lap >= 1 && w.body.s > L - 320) && g++ < 60 * 160) {
        w.step(1 / 60, w.autoControls(0.95));
        w.drain();
      }
      d.auto = true;
    });
    await page.waitForFunction(() => !!(window.__drive && window.__drive.trialStore && window.__drive.trialStore.get('monza')), null, { timeout: 25000 });
    await page.waitForTimeout(350);
    const lapRes = await page.evaluate(() => {
      const saved = window.__drive.trialStore.get('monza');
      return { saved: saved ? { time: saved.time, teamId: saved.teamId, traceLen: saved.trace ? saved.trace.length : 0 } : null };
    });
    check(lapRes.saved && lapRes.saved.time > 50 && lapRes.saved.teamId === 'mclaren' && lapRes.saved.traceLen >= 20,
      `TRIAL: clean Monza lap persisted by live drive/main.js loop (time=${lapRes.saved && lapRes.saved.time.toFixed(3)}s, team=${lapRes.saved && lapRes.saved.teamId}, trace=${lapRes.saved && lapRes.saved.traceLen})`);
    await snap(page, 't03_trial_mclaren_monza.png');

    // Reload drive.html and confirm PB & 3D ghost car activate on lap 1
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window.__drive && window.__drive.running && window.__drive.world), null, { timeout: scaledMs(90000) });
    await page.waitForTimeout(300);
    const seededBest = await page.evaluate(() => window.__drive.world.timing.best);
    await page.evaluate(() => {
      const d = window.__drive;
      const w = d.world;
      for (let i = 0; i < 60 * 8; i++) w.step(1 / 60, w.autoControls(0.95));
      d.auto = true;
    });
    await page.waitForFunction(() => !!(window.__drive && window.__drive.world && window.__drive.world.ghost && window.__drive.world.ghost.active), null, { timeout: 15000 });
    await page.waitForTimeout(350);
    const ghostCheck = await page.evaluate(() => {
      const w = window.__drive.world;
      return {
        ghostActive: !!(w.ghost && w.ghost.active),
        ghostS: w.ghost ? w.ghost.s : 0,
        timingDelta: w.timing.delta,
      };
    });
    check(seededBest != null && Math.abs(seededBest - lapRes.saved.time) < 0.01,
      `TRIAL: reloaded session seeded device best lap (${seededBest && seededBest.toFixed(3)}s)`);
    check(ghostCheck.ghostActive && ghostCheck.ghostS > 10,
      `TRIAL: saved ghost activates and advances along track (active=${ghostCheck.ghostActive}, s=${ghostCheck.ghostS.toFixed(1)}m)`);
    await snap(page, 't04_trial_ghost_active.png');

    // Return to manager via Pause -> Back to manager
    await page.keyboard.press('Escape');
    await page.waitForSelector('button[data-a="back"]', { timeout: 6000 });
    await Promise.all([
      page.waitForURL(/index\.html/, { timeout: 15000 }),
      page.locator('button[data-a="back"]').click(),
    ]);
    await waitForManagerReady(page, logs);

    // 2. Hub entry: start a career -> verify Time trial button on Hub -> modal displays Monza PB -> launch & return to Hub
    await page.evaluate(async () => {
      const { game, career, shell } = window.__game;
      const st = game.newGame({ manager: { name: 'Trial Hub', cc: 'gb', background: 'engineer' }, teamId: 'ferrari', seed: 22 });
      career.begin(st);
      if (shell && shell.hooks && shell.hooks.save && shell.hooks.save.now) await shell.hooks.save.now();
    });
    await page.waitForTimeout(450);

    const hubBtn = page.locator('.hub-actions button', { hasText: 'Time trial' });
    await hubBtn.waitFor({ state: 'visible', timeout: 8000 });
    check(await hubBtn.isVisible(), 'TRIAL: Hub exposes Time trial entry');
    await snap(page, 't05_hub_screen.png');

    await hubBtn.click();
    await page.waitForSelector('.tt-modal', { timeout: 6000 });
    await page.locator('.tt-modal select').nth(0).selectOption('monza');
    await page.waitForTimeout(150);
    const hubPbTxt = (await page.locator('.tt-pb').textContent() || '').trim();
    check(/Device best/i.test(hubPbTxt) && /McLaren/i.test(hubPbTxt),
      `TRIAL: Hub Time trial modal displays persisted device PB ("${hubPbTxt}")`);
    await snap(page, 't06_hub_trial_modal_pb.png');

    // Launch from Hub and return via Back to manager -> resumes Hub seamlessly
    await Promise.all([
      page.waitForURL(/drive\.html.*from=hub/, { timeout: 15000 }),
      page.locator('button', { hasText: 'Start time trial' }).click(),
    ]);
    await page.waitForFunction(() => !!(window.__drive && window.__drive.running && window.__drive.world), null, { timeout: scaledMs(90000) });
    await page.keyboard.press('Escape');
    await page.waitForSelector('button[data-a="back"]', { timeout: 6000 });
    await Promise.all([
      page.waitForURL(/index\.html\?resume=/, { timeout: 15000 }),
      page.locator('button[data-a="back"]').click(),
    ]);
    await waitForManagerReady(page, logs);
    await page.waitForTimeout(300);
    const resumedScreen = await page.evaluate(() => window.__game && window.__game.shell && window.__game.shell.screen);
    check(resumedScreen === 'hub', `TRIAL: Back to manager from Hub-launched time trial resumes Hub (screen=${resumedScreen})`);

    const errs = logs.filter((x) => !x.startsWith('[warning]'));
    check(errs.length === 0, `TRIAL: zero console/page/HTTP errors (got ${errs.length}: ${errs.slice(0, 2).join(' | ')})`);
  } finally { await ctx.close(); }
}

async function runPitAuto() {
  console.log('\n=== SUITE PIT-AUTO: Autopilot Pit-Entry Speeding Regression (Dry Zandvoort Race) ===');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const { page, logs } = await attachPage(ctx);
  try {
    await openManager(page, logs);
    await loadFixtureInApp(page, 'mixed-weekend-race.json', "game.setWeekendWeather(st, 'dry'); st.settings.driveMode = true;");
    await page.waitForTimeout(200);

    await navRail(page, 'Race weekend');
    const raceRow = page.locator('li.wk-ses[data-session="race"]');
    await raceRow.locator('[data-drive-choice="1"]').waitFor({ state: 'visible', timeout: 8000 });
    await raceRow.locator('[data-drive-choice="1"] button[role="radio"]', { hasText: 'Drive' }).click();
    await page.waitForTimeout(150);
    await raceRow.locator('.wk-ses-actions:not(.wk-strategy-jump) button', { hasText: 'Drive' }).click();

    await waitForDriveReady(page, scaledMs(120000), logs);
    const startBtn = page.locator('.rc-grid button.rc-btn.primary').first();
    await startBtn.waitFor({ state: 'visible', timeout: scaledMs(15000) });
    await startBtn.click();
    await page.waitForTimeout(200);

    await page.evaluate(() => {
      window.__fm.api.toggleAuto(true);
      window.__skipRender = true;
      for (let i = 0; i < 20; i++) {
        window.advanceTime(500);
        if (window.__fm.world.phase === 'racing') break;
      }
      window.__skipRender = false;
      window.advanceTime(16);
    });

    await page.keyboard.press('KeyF');
    await page.evaluate(() => { window.__skipRender = false; window.advanceTime(64); });
    const armed = await page.evaluate(() => !!(window.__fm.world.pit && window.__fm.world.pit.requested));
    check(armed, 'PIT-AUTO: Box Now armed via F key under autopilot');

    let entryInfo = null;
    let limInfo = null;
    let boxInfo = null;
    let maxLimKmh = 0;
    let pitBoxBanner = '';
    let finalSt = null;

    for (let tick = 0; tick < 900; tick++) {
      const st = await page.evaluate(() => {
        const w = window.__fm.world;
        const pth = w.track.path;
        const P = pth.pit;
        const toEntry = pth.delta(w.body.s, P.entryS);
        const nearPit = (w.pit && w.pit.active) || (toEntry >= -40 && toEntry < 360);
        const stepMs = (w.pit && w.pit.phase === 'out') ? 200 : (nearPit ? 80 : 400);
        window.__skipRender = !nearPit || (w.pit && w.pit.phase === 'out');
        window.advanceTime(stepMs);
        if (w.pit && w.pit.inLimiter) {
          window.__maxLimKmh = Math.max(window.__maxLimKmh || 0, w.body.speed * 3.6);
        }
        const pitEl = document.querySelector('.dr-pit');
        const snapNow = w.snapshot();
        const evs = snapNow.events || [];
        return {
          t: +(snapNow.t || 0).toFixed(2),
          lap: w.body.lap,
          s: +w.body.s.toFixed(1),
          toEntry: +pth.delta(w.body.s, P.entryS).toFixed(1),
          toLim: +pth.delta(w.body.s, P.limitStartS).toFixed(1),
          kmh: +(w.body.speed * 3.6).toFixed(1),
          limKmh: +((w.pit ? w.pit.limit : P.limit) * 3.6).toFixed(1),
          pitActive: !!(w.pit && w.pit.active),
          pitPhase: w.pit ? w.pit.phase : 'idle',
          inLimiter: !!(w.pit && w.pit.inLimiter),
          maxLimKmh: +(window.__maxLimKmh || 0).toFixed(1),
          stops: w.body.stops || 0,
          penalty: w.body.penalty || 0,
          pitBanner: pitEl ? pitEl.textContent.trim() : '',
          speedPens: evs.filter((e) => e.type === 'penalty' && /Speeding/i.test(e.text)).map((e) => e.text),
        };
      });
      maxLimKmh = Math.max(maxLimKmh, st.maxLimKmh);
      if (st.pitActive && !entryInfo) {
        entryInfo = st;
        await page.evaluate(() => { window.__skipRender = false; window.advanceTime(0); });
        await snap(page, 'p01_auto_pit_entry.png');
        console.log('  INFO entry:', JSON.stringify(st));
      }
      if (st.inLimiter && !limInfo) {
        limInfo = st;
        console.log('  INFO limiter:', JSON.stringify(st));
      }
      if (st.pitPhase === 'stop' && !boxInfo) {
        boxInfo = st;
        pitBoxBanner = st.pitBanner;
        await page.evaluate(() => { window.__skipRender = false; window.advanceTime(0); });
        await snap(page, 'p02_auto_pit_box.png');
        console.log('  INFO box:', JSON.stringify(st));
      }
      if (st.stops >= 1 && !st.pitActive) {
        finalSt = st;
        await page.evaluate(() => { window.__skipRender = false; window.advanceTime(0); });
        await snap(page, 'p03_auto_pit_exit.png');
        console.log('  INFO exit:', JSON.stringify(st));
        break;
      }
    }

    check(!!entryInfo && !!boxInfo && !!finalSt,
      `PIT-AUTO: autopilot completed full pit entry -> box stop -> exit (entry=${!!entryInfo}, box=${!!boxInfo}, exit=${!!finalSt})`);
    if (entryInfo) {
      check(entryInfo.kmh <= entryInfo.limKmh + 5,
        `PIT-AUTO: autopilot slowed before pit capture (${entryInfo.kmh} km/h vs ${entryInfo.limKmh} km/h limit)`);
    }
    if (limInfo) {
      check(limInfo.kmh <= limInfo.limKmh + 2,
        `PIT-AUTO: pit-limiter crossing within speed limit (${limInfo.kmh} km/h vs ${limInfo.limKmh} km/h limit)`);
    }
    if (finalSt) {
      check(maxLimKmh <= finalSt.limKmh + 1.5,
        `PIT-AUTO: max speed inside pit limiter stayed at/under limit (max=${maxLimKmh} km/h vs ${finalSt.limKmh} km/h)`);
      check(finalSt.speedPens.length === 0 && finalSt.penalty === 0,
        `PIT-AUTO: zero speeding penalties applied (penalty=${finalSt.penalty}s, events=${finalSt.speedPens.length})`);
      check(!/Serving penalty/i.test(pitBoxBanner),
        `PIT-AUTO: no penalty hold banner in pit box (banner="${pitBoxBanner}")`);
    }

    const errs = logs.filter((x) => !x.startsWith('[warning]'));
    check(errs.length === 0, `PIT-AUTO: zero console/page/HTTP errors (got ${errs.length}: ${errs.slice(0, 2).join(' | ')})`);
  } finally { await ctx.close(); }
}

try {
  if (SUITE === 'm2') await runM2();
  else if (SUITE === 'm3') await runM3();
  else if (SUITE === 'boot') await runBootCheck();
  else if (SUITE === 'practice') await runPractice();
  else if (SUITE === 'trial') await runTrial();
  else if (SUITE === 'pit-auto') await runPitAuto();
  else if (SUITE === 'all-verify') { await runM2(); await runPractice(); await runTrial(); await runPitAuto(); }
  else { await runM2(); await runM3(); }
} catch (err) {
  failed++;
  console.error('FATAL:', err && err.stack || err);
} finally {
  fs.writeFileSync(path.join(OUT, `summary_${SUITE}.json`), JSON.stringify({ suite: SUITE, failed, results }, null, 2));
  await browser.close().catch(() => {});
  server.close();
}
console.log(`\nSUITE ${SUITE.toUpperCase()}: ${results.filter((r) => r.ok).length}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
