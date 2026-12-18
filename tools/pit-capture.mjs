// Batched GPU capture & live real-keyboard pit-stop verification at Spa in the rain (Softs -> Wets).
// Usage: node tools/pit-capture.mjs [--out out/pit-capture]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/pit-capture'));
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'drive.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`.slice(0, 400)); });
page.on('pageerror', e => errors.push(`[pageerror] ${String(e && e.stack || e).slice(0, 500)}`));
page.on('response', r => { if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`); });

const url = `http://127.0.0.1:${server.address().port}/drive.html?compound=S`;
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#dm-go', { timeout: 30000 });

// 0. Menu check & screenshot (verify Box this lap | F appears in key list)
const menuCheck = await page.evaluate(() => {
  const txt = document.body.innerText || '';
  return { hasBoxKey: /Box this lap/i.test(txt) };
});
await page.screenshot({ path: path.join(OUT, '00_menu.png') });
console.log('00_menu captured:', menuCheck);

// Select Spa, Race, Rain and start real race
await page.selectOption('#dm-circuit', 'spa');
await page.selectOption('#dm-mode', 'race');
await page.selectOption('#dm-weather', 'rain');
await page.selectOption('#dm-quality', 'high');
await page.click('#dm-go');

let started = false;
for (let k = 0; k < 300; k++) {
  const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), error: window.__drive && window.__drive.error }));
  if (st.running) { started = true; break; }
  if (st.error) { errors.push('[start error] ' + st.error); break; }
  await page.waitForTimeout(250);
}
console.log('session running:', started, Date.now() - t0, 'ms');
if (!started) throw new Error('Drive session failed to start: ' + errors.join('; '));

// Wait for real race lights-out start
for (let k = 0; k < 300; k++) {
  const ph = await page.evaluate(() => window.__drive.world.phase);
  if (ph === 'racing') break;
  await page.waitForTimeout(100);
}

// Launch cleanly with real keyboard W until 3.0 s sim time elapses (handles wet slick wheelspin cleanly)
const startSimT = await page.evaluate(() => window.__drive.world.time);
await page.keyboard.down('KeyW');
for (let k = 0; k < 200; k++) {
  const st = await page.evaluate(() => ({ t: window.__drive.world.time, kmh: window.__drive.world.body.speed * 3.6 }));
  if (st.t - startSimT >= 3.0 || st.kmh >= 120) break;
  await page.waitForTimeout(80);
}
await page.keyboard.up('KeyW');

const raceStartSnap = await page.evaluate(() => {
  const d = window.__drive, b = d.world.body;
  return { phase: d.world.phase, kmh: Math.round(b.speed * 3.6), gear: b.gear, compound: b.tyres.compound, rain: d.world.weather.rain };
});
console.log('real race start verified:', raceStartSnap);

// Helper: read pit & car state
const readState = () => page.evaluate(() => {
  const d = window.__drive, w = d.world, b = w.body, p = w.pit;
  const badgeEl = document.querySelector('.dh-pit-badge');
  const panelEl = document.querySelector('.dh-pit-panel');
  const tyresEl = document.querySelector('.dh-tyres');
  const msgEl = document.querySelector('.dh-msg');
  const dashEl = document.querySelector('.dh-dash');
  const dashStyle = dashEl ? getComputedStyle(dashEl) : null;
  const dashRect = dashEl ? dashEl.getBoundingClientRect() : null;
  const ds = p && p.box ? w.path.delta(b.s, p.box.s) : null;
  const dd = p && p.box ? b.d - p.box.d : null;
  return {
    t: +w.time.toFixed(2),
    worldPhase: w.phase,
    cam: d.view.camera,
    kmh: Math.round(b.speed * 3.6),
    s: +b.s.toFixed(1),
    d: +b.d.toFixed(2),
    y: +b.y.toFixed(3),
    compound: b.tyres.compound,
    wear: Array.from(b.tyres.wear).map(v => +v.toFixed(3)),
    valid: w.timing.valid,
    damage: +b.damage.toFixed(3),
    pit: p ? {
      phase: p.phase,
      active: p.active,
      requested: p.requested,
      inLimiter: p.inLimiter,
      canChoose: p.canChoose,
      recommended: p.recommended,
      selected: p.selected,
      confirmed: p.confirmed,
      stopElapsed: +p.stopElapsed.toFixed(3),
      stopsCompleted: p.stopsCompleted,
      jackLift: +p.visual.jackLift.toFixed(4),
      wheelOut: p.visual.wheelOut.map(v => +v.toFixed(3)),
      swapStage: p.visual.swapStage,
      displayCompound: p.visual.displayCompound,
      boxErr: ds != null ? +Math.hypot(ds, dd).toFixed(3) : null,
    } : null,
    dom: {
      badgeMode: badgeEl ? (badgeEl.dataset.mode || '') : '',
      badgeText: badgeEl ? badgeEl.innerText.replace(/\s+/g, ' ').trim() : '',
      panelVisible: !!(panelEl && panelEl.classList.contains('on')),
      panelText: panelEl ? panelEl.innerText.replace(/\s+/g, ' ').trim() : '',
      tyresText: tyresEl ? tyresEl.innerText.replace(/\s+/g, ' ').trim() : '',
      msgText: msgEl && msgEl.classList.contains('on') ? msgEl.innerText.trim() : '',
      dashOnboard: !!(dashEl && dashEl.classList.contains('onboard')),
      dashDisplay: dashStyle ? dashStyle.display : '',
      dashHidden: !!(dashStyle && dashStyle.display === 'none' && dashRect && dashRect.width === 0),
    },
  };
});

// Helper: capture BOTH chase and cockpit views cleanly at the exact current frozen instant
async function capturePair(prefix, label) {
  await page.evaluate(() => { window.__drive.freeze = true; });
  await page.evaluate(() => { window.__drive.view.setCamera('chase'); });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const chaseSnap = await readState();
  await page.screenshot({ path: path.join(OUT, `${prefix}_chase.png`) });

  await page.evaluate(() => { window.__drive.view.setCamera('cockpit'); });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  const cockpitSnap = await readState();
  await page.screenshot({ path: path.join(OUT, `${prefix}_cockpit.png`) });

  // Restore chase for live driving visibility
  await page.evaluate(() => { window.__drive.view.setCamera('chase'); window.__drive.freeze = false; });
  console.log(`captured ${prefix} (${label}):`, JSON.stringify({
    phase: chaseSnap.pit.phase, kmh: chaseSnap.kmh, comp: chaseSnap.compound, dispComp: chaseSnap.pit.displayCompound,
    wear: chaseSnap.wear[0], dmg: chaseSnap.damage, lift: chaseSnap.pit.jackLift, whOut: chaseSnap.pit.wheelOut,
    boxErr: chaseSnap.pit.boxErr, badge: `${chaseSnap.dom.badgeMode}:${chaseSnap.dom.badgeText}`,
    panel: chaseSnap.dom.panelVisible, tyres: chaseSnap.dom.tyresText,
  }));
  return { label, chase: chaseSnap, cockpit: cockpitSnap };
}

// Stage player exiting Spa Bus Stop approaching pit entry in rain on worn Softs (S)
await page.evaluate(() => {
  const d = window.__drive, w = d.world, P = w.path.pit;
  w.weather.rain = 0.76;
  w.weather.wet = 0.78;
  // s = entryS - 24 (s = 6792): exiting Bus Stop right onto the pit-entry approach
  const s0 = w.path.wrap(P.entryS - 24);
  const d0 = w.line.at(s0, 'd');
  w.body.place(s0, d0, 21, 0);
  if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  // Move rivals cleanly out on track (Lap 2 traffic ahead of pit exit)
  let rIdx = 0;
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    const toCar = w.path.delta(s0, c.s);
    if (toCar > -120 && toCar < 260) {
      c.s = w.path.wrap(P.exitS + 520 + rIdx * 55);
      c.d = w.line.at(c.s, 'd');
      c.v = Math.min(50, (w.track.profile.at(c.s) || 45) * 0.85);
      w.ai.poseCar(c, 0);
      rIdx++;
    }
  }
  w.body.setCompound('S');
  for (let i = 0; i < 4; i++) {
    w.body.tyres.wear[i] = 0.66 + i * 0.02;
    w.body.tyres.temp[i] = 104;
    if (w.body.wheels && w.body.wheels[i]) {
      w.body.wheels[i].wear = 0.66 + i * 0.02;
      w.body.wheels[i].flatSpot = 0.16;
      w.body.wheels[i].tempSurface = 104;
      w.body.wheels[i].tempCore = 100;
    }
  }
  w.timing.valid = true;
  d.view.setCamera('chase');
});
await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

const frames = {};

// 1. Real keyboard F -> Request shown ("BOX THIS LAP")
await page.keyboard.press('KeyF');
for (let k = 0; k < 40; k++) {
  const st = await readState();
  if (st.pit.requested && st.dom.badgeMode === 'armed') break;
  await page.waitForTimeout(30);
}
frames.request = await capturePair('01_request', 'BOX THIS LAP request shown');

// Drive forward with real keyboard W + slight left A (following Bus Stop exit curve) until pit automation engages
await page.keyboard.down('KeyW');
await page.keyboard.down('KeyA');
for (let k = 0; k < 120; k++) {
  const st = await readState();
  if (st.pit.active) break;
  await page.waitForTimeout(40);
}
await page.keyboard.up('KeyA');
await page.keyboard.up('KeyW');

// 2. Wait until inside pit lane under speed limiter with tyre-choice panel open
for (let k = 0; k < 350; k++) {
  const st = await readState();
  if (st.pit.phase === 'in' && st.pit.canChoose && st.dom.panelVisible && (st.pit.inLimiter || (st.pit.boxErr != null && st.pit.boxErr < 45))) break;
  await page.waitForTimeout(40);
}
frames.pitlane = await capturePair('02_pitlane_panel', 'Pit lane with tyre choice panel');

// Real keyboard tyre selection: ArrowLeft (to INTER) -> Digit5 (back to WET) -> Enter (confirm)
await page.keyboard.press('ArrowLeft');
for (let k = 0; k < 30; k++) {
  const sel = await page.evaluate(() => window.__drive.world.pit.selected);
  if (sel === 'I') break;
  await page.waitForTimeout(30);
}
const afterLeft = await page.evaluate(() => window.__drive.world.pit.selected);
await page.keyboard.press('Digit5');
for (let k = 0; k < 30; k++) {
  const sel = await page.evaluate(() => window.__drive.world.pit.selected);
  if (sel === 'W') break;
  await page.waitForTimeout(30);
}
await page.keyboard.press('Enter');
for (let k = 0; k < 30; k++) {
  const c = await page.evaluate(() => window.__drive.world.pit.confirmed);
  if (c) break;
  await page.waitForTimeout(30);
}
const afterConfirm = await page.evaluate(() => ({
  selected: window.__drive.world.pit.selected,
  confirmed: window.__drive.world.pit.confirmed,
}));
console.log('keyboard tyre selection:', { afterLeft, ...afterConfirm });

// 3. Wait until stopped in box on jacks mid-swap (stopElapsed ~1.16 s: 5 cm jack lift + fresh blue wets sliding off/onto front & rear hubs)
for (let k = 0; k < 500; k++) {
  const st = await readState();
  if (st.pit.phase === 'stop' && st.pit.stopElapsed >= 1.15) break;
  await page.waitForTimeout(20);
}
frames.midswap = await capturePair('03_box_midswap', 'Stopped in box on jacks mid-swap');

// 4. Wait until released from box and driving out in pit fast lane with fresh blue-wall Wets
for (let k = 0; k < 400; k++) {
  const st = await readState();
  if (st.pit.phase === 'out' && st.kmh >= 65 && st.pit.inLimiter) break;
  await page.waitForTimeout(40);
}
const outSimT = await page.evaluate(() => window.__drive.world.time);
for (let k = 0; k < 100; k++) {
  const tNow = await page.evaluate(() => window.__drive.world.time);
  if (tNow - outSimT >= 0.8) break;
  await page.waitForTimeout(40);
}
frames.leaving = await capturePair('04_leaving_wets', 'Leaving pit lane with blue-wall wets');

// 5. Wait until past pit exit ("GO" cue) and accelerate back onto Spa track with real keyboard W
for (let k = 0; k < 800; k++) {
  const st = await readState();
  if (!st.pit.active && st.pit.stopsCompleted >= 1) break;
  await page.waitForTimeout(60);
}
const exitSimT = await page.evaluate(() => window.__drive.world.time);
await page.keyboard.down('KeyW');
for (let k = 0; k < 120; k++) {
  const tNow = await page.evaluate(() => window.__drive.world.time);
  if (tNow - exitSimT >= 0.9) break;
  await page.waitForTimeout(40);
}
await page.keyboard.up('KeyW');
frames.backOnTrack = await capturePair('05_track_return', 'Back on track with fresh blue-wall wets');

// 6. Dry-weather crossover check in live browser: dry weather must NEVER recommend W or I (must recommend slick S/M/H)
await page.evaluate(() => {
  const d = window.__drive, w = d.world, P = w.path.pit;
  w.setWeather({ rain: 0, wet: 0 });
  w.weather.line = 0;
  // Park safely well before pit entry while reentryCooldown finishes
  const sWait = w.path.wrap(P.entryS - 240);
  w.body.place(sWait, w.line.at(sWait, 'd'), 0, 0);
  if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  w.body.setCompound('W');
  w.timing.valid = true;
  d.view.setCamera('chase');
});
const dryStartT = await page.evaluate(() => window.__drive.world.time);
for (let k = 0; k < 120; k++) {
  const tNow = await page.evaluate(() => window.__drive.world.time);
  if (tNow - dryStartT >= 2.2) break;
  await page.waitForTimeout(40);
}
await page.evaluate(() => {
  const d = window.__drive, w = d.world, P = w.path.pit;
  const s0 = w.path.wrap(P.entryS - 24);
  w.body.place(s0, w.line.at(s0, 'd'), 21, 0);
  if (w.rapier) w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
  let rIdx = 0;
  for (const c of w.cars) {
    if (c.isPlayer) continue;
    const toCar = w.path.delta(s0, c.s);
    if (toCar > -120 && toCar < 260) {
      c.s = w.path.wrap(P.exitS + 520 + rIdx * 55);
      c.d = w.line.at(c.s, 'd');
      c.v = Math.min(50, (w.track.profile.at(c.s) || 45) * 0.85);
      w.ai.poseCar(c, 0);
      rIdx++;
    }
  }
});
await page.keyboard.press('KeyF');
await page.keyboard.down('KeyW');
await page.keyboard.down('KeyA');
for (let k = 0; k < 180; k++) {
  const st = await readState();
  if (st.pit.active) break;
  await page.waitForTimeout(40);
}
await page.keyboard.up('KeyA');
await page.keyboard.up('KeyW');
for (let k = 0; k < 350; k++) {
  const st = await readState();
  if (st.pit.phase === 'in' && st.pit.canChoose && st.dom.panelVisible && st.pit.inLimiter) break;
  await page.waitForTimeout(40);
}
frames.dryPitlane = await capturePair('06_dry_pitlane_panel', 'Dry-weather pit lane panel (REC slick, not W)');

const allPairs = Object.values(frames);
const cockpitDashHiddenAll = allPairs.every(f => f.cockpit && f.cockpit.dom && f.cockpit.dom.dashHidden === true);
const chaseDashVisibleAll = allPairs.every(f => f.chase && f.chase.dom && f.chase.dom.dashHidden === false);

const summary = {
  url,
  elapsedMs: Date.now() - t0,
  menuCheck,
  raceStartSnap,
  keyboardChoice: { afterLeft, ...afterConfirm },
  errors,
  errorCount: errors.length,
  checks: {
    hasBoxKeyInMenu: menuCheck.hasBoxKey,
    realRaceLaunched: raceStartSnap.phase === 'racing' && raceStartSnap.kmh >= 45,
    requestBadgeShown: frames.request.chase.pit.requested && frames.request.chase.dom.badgeMode === 'armed',
    panelShownInPitLane: frames.pitlane.chase.dom.panelVisible && frames.pitlane.chase.pit.recommended === 'W',
    keyboardPickedWet: afterLeft === 'I' && afterConfirm.selected === 'W' && afterConfirm.confirmed === true,
    boxStopExact: frames.midswap.chase.pit.phase === 'stop' && frames.midswap.chase.pit.boxErr <= 0.30,
    jackLiftActive: frames.midswap.chase.pit.jackLift >= 0.048,
    wheelsMidSwap: Math.max(...frames.midswap.chase.pit.wheelOut) >= 0.25,
    leavingOnBlueWets: frames.leaving.chase.compound === 'W' && frames.leaving.chase.wear[0] < 0.01 && frames.leaving.chase.pit.inLimiter,
    exitedBackOnTrack: !frames.backOnTrack.chase.pit.active && frames.backOnTrack.chase.pit.stopsCompleted === 1 && frames.backOnTrack.chase.compound === 'W' && frames.backOnTrack.chase.valid,
    dryPitRecNotWet: frames.dryPitlane.chase.dom.panelVisible && ['S', 'M', 'H'].includes(frames.dryPitlane.chase.pit.recommended),
    cockpitDashHiddenAll,
    chaseDashVisibleAll,
    zeroConsoleErrors: errors.length === 0,
  },
  frames,
};

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(summary, null, 2));
console.log('\n=== CHECKS ===');
console.log(JSON.stringify(summary.checks, null, 2));
console.log('errors:', errors.length);
for (const e of errors) console.log('  ERR:', e);

await browser.close();
server.close();

const failed = Object.entries(summary.checks).filter(([, v]) => !v).map(([k]) => k);
if (failed.length) {
  console.error('FAILED CHECKS:', failed.join(', '));
  process.exit(1);
}
console.log('ALL PIT-CAPTURE GPU CHECKS PASSED.');
