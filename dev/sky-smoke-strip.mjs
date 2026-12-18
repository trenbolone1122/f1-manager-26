// Deterministic multi-scenario smoke capture tool for js/drive/fx.js.
// Runs ONE browser launch & ONE drive.html page load to capture all BEFORE/AFTER 6-frame motion strips
// plus night floodlit smoke and rain/spray check frames.
//
// Usage:
//   node dev/sky-smoke-strip.mjs --out out/sky/smoke-before --tag BEFORE
//   node dev/sky-smoke-strip.mjs --out out/sky/smoke-after  --tag AFTER
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/sky/smoke-before'));
const TAG = arg('tag', 'BEFORE');
const ONLY_RAW = arg('only', '');
const ONLY = ONLY_RAW ? new Set(ONLY_RAW.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const want = (id) => !ONLY || ONLY.has(id);
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.bin': 'application/octet-stream',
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
await new Promise((r) => server.listen(0, '127.0.0.1', r));

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { const g = execSync('npm root -g').toString().trim(); ({ chromium } = createRequire(g + '/')('playwright-core')); }
const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ').concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
const warnings = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`[error] ${m.text()}`.slice(0, 320));
  else if (m.type() === 'warning') warnings.push(`[warn] ${m.text()}`.slice(0, 320));
});
page.on('pageerror', (e) => errors.push('[pageerror] ' + String(e && e.stack || e).slice(0, 400)));

const url = `http://127.0.0.1:${server.address().port}/drive.html?circuit=spa&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0`;
console.log(`Loading ${url}`);
await page.goto(url, { waitUntil: 'domcontentloaded' });
for (let k = 0; k < 360; k++) {
  const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
  if (st.running) break;
  if (st.err) throw new Error('start error: ' + st.err);
  await page.waitForTimeout(250);
}

// Install deterministic step/reset/stitch helpers in the page
await page.evaluate(() => {
  const d = window.__drive;
  d.freeze = true;
  d.auto = false;
  // Stop live rAF so every frame is strictly deterministic
  if (d.raf) cancelAnimationFrame(d.raf);
  d.raf = 0;

  window.__smokeHelpers = {
    parkRivalsFar(baseS) {
      const w = d.world;
      const p = w.path;
      const L = p.length;
      const rivals = w.cars.filter((c) => !c.isPlayer);
      for (let i = 0; i < rivals.length; i++) {
        const r = rivals[i];
        const sw = p.wrap(baseS + 2200 + i * 45);
        const pt = p.at(sw);
        r.s = sw; r.d = 0;
        r.x = pt.x; r.y = pt.y; r.z = pt.z;
        r.h = pt.h; r.yaw = pt.h;
        r.v = 0; r.speed = 0; r.vx = 0; r.vz = 0;
        r.brake = 0; r.throttle = 0; r.lockup = 0; r.damage = 0;
        r._teleported = true;
        if (r.ai) { r.ai.react = w.raceTime + 999; }
      }
      if (w.rapier) w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
    },
    resetPlayer(s, dd, kmh, yawOff = 0, assists = null) {
      const w = d.world;
      while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
      w.drain();
      const b = w.body;
      if (assists && b.assists) Object.assign(b.assists, assists);
      b.damage = 0; b.damageFront = 0; b.damageRear = 0; b.damageBody = 0; b.damageFloor = 0;
      if (b.damageWheels) b.damageWheels.fill(0);
      if (b.detachedParts) b.detachedParts.length = 0;
      if (w.rapier) {
        const pRec = w.rapier.getCarBody(b.id);
        if (pRec) {
          w.rapier.resetCarParts(pRec);
          if (pRec.ghostActive) {
            pRec.postResetGhost = 0;
            w.rapier.syncAiBeforeStep([], b, 0.01);
          }
        }
        w.rapier.clearDebris();
      }
      b.place(s, dd, kmh / 3.6, yawOff);
      if (w.rapier) {
        w.rapier.syncSpatialWindow(b.x, b.z, true);
        w.rapier.syncAiBeforeStep(w.cars, b, 1 / 120);
      }
      d.view.event({ type: 'reset' });
      d.view.setFreeCam(null);
      d.view.setCamera('chase');
      // Snap chase camera cleanly onto the placed car without advancing particles
      for (let k = 0; k < 28; k++) d.view.update(1 / 30, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });
    },
    stepSim(seconds, ctlFn, camFn = null) {
      const w = d.world;
      const dt = 1 / 60;
      const steps = Math.max(0, Math.round(seconds / dt));
      for (let i = 0; i < steps; i++) {
        const ctl = typeof ctlFn === 'function' ? ctlFn(i * dt, i) : (ctlFn || { steer: 0, throttle: 0, brake: 0 });
        w.step(dt, ctl);
        const evs = w.drain();
        for (const e of evs) { d.view.event(e); }
        if (camFn) camFn(i * dt, i);
        d.view.update(dt, { paused: false, ctl });
      }
      if (camFn) camFn(seconds, steps);
      d.view.render();
    },
    readMetrics() {
      const w = d.world;
      const b = w.body;
      const wh = b.wheels || [];
      const fx = d.view.fx && d.view.fx.stats ? d.view.fx.stats() : {};
      return {
        s: +b.s.toFixed(1),
        d: +b.d.toFixed(1),
        kmh: +(b.speed * 3.6).toFixed(0),
        lock: +Math.max(0, ...wh.map((x) => x.lockIntensity || 0)).toFixed(2),
        spin: +Math.max(0, ...wh.map((x) => x.spinIntensity || 0)).toFixed(2),
        slipA: +Math.max(Math.abs(b.slipAngle || 0), ...wh.map((x) => Math.abs(x.slipAngle || 0))).toFixed(2),
        dmg: +(b.damage || 0).toFixed(2),
        surf: b.surface || 'track',
        puffs: fx.puffs || 0,
        sparks: fx.sparks || 0,
        debris: fx.debris || 0,
        softDepth: !!fx.softDepth,
        smokeCpuMs: fx.smokeCpuMs != null ? fx.smokeCpuMs : null,
        sky: d.view.look && d.view.look.sky ? d.view.look.sky.preset : 'none',
        wet: +w.weather.wet.toFixed(2),
      };
    },
  };
});

const report = [];

async function stitchStrip(frameItems, title, outName) {
  const dataUrls = frameItems.map((it) => ({
    label: it.label,
    src: 'data:image/png;base64,' + fs.readFileSync(it.fpath).toString('base64'),
  }));
  const stripB64 = await page.evaluate(async ({ items, titleStr }) => {
    const cols = 3, rows = 2, tw = 640, th = 360, hdr = 40, cap = 24;
    const cv = document.createElement('canvas');
    cv.width = cols * tw;
    cv.height = hdr + rows * (th + cap);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0c0f14';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#f4f7fb';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(titleStr, 14, 27);
    for (let i = 0; i < items.length; i++) {
      const img = new Image();
      img.src = items[i].src;
      await new Promise((res) => { img.onload = res; });
      const c = i % cols, r = Math.floor(i / cols);
      const x = c * tw, y = hdr + r * (th + cap);
      ctx.drawImage(img, x, y, tw, th);
      ctx.fillStyle = '#151922';
      ctx.fillRect(x, y + th, tw, cap);
      ctx.fillStyle = '#d8e4f8';
      ctx.font = '13px monospace';
      ctx.fillText(items[i].label, x + 8, y + th + 16);
    }
    return cv.toDataURL('image/png').split(',')[1];
  }, { items: dataUrls, titleStr: title });
  const stripPath = path.join(OUT, outName);
  fs.writeFileSync(stripPath, Buffer.from(stripB64, 'base64'));
  console.log(`  Wrote strip: ${outName}`);
  return stripPath;
}

async function runScenario(id, title, times, setupEval, stepEval, heroIdx = 3) {
  if (!want(id)) return;
  console.log(`\n=== ${id}: ${title} ===`);
  await page.evaluate(setupEval);
  const items = [];
  let prevT = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    const dtSpan = t - prevT;
    prevT = t;
    const st = await page.evaluate(({ fnSrc, span, tCur, tStart }) => {
      const fn = eval('(' + fnSrc + ')');
      fn(span, tCur, tStart);
      return window.__smokeHelpers.readMetrics();
    }, { fnSrc: stepEval.toString(), span: dtSpan, tCur: t, tStart: t - dtSpan });

    const tmpPath = path.join(OUT, `${id}_f${i}.png`);
    await page.screenshot({ path: tmpPath });
    if (i === heroIdx) {
      fs.copyFileSync(tmpPath, path.join(OUT, `HERO_${id}.png`));
    }
    const label = `t=${t.toFixed(2)}s | ${st.kmh}km/h | lock ${st.lock} spin ${st.spin} slip ${st.slipA} | dmg ${st.dmg} | puffs ${st.puffs}`;
    console.log(`  [${i + 1}/${times.length}] ${label}`);
    items.push({ fpath: tmpPath, label, t, st });
  }
  const stripName = `STRIP_${id}.png`;
  await stitchStrip(items, `[${TAG}] ${title}`, stripName);
  // Remove intermediate strip frame PNGs to keep output folder tidy (keep HERO + STRIP)
  for (const it of items) { try { fs.unlinkSync(it.fpath); } catch {} }
  report.push({ id, title, strip: stripName, frames: items.map((x) => ({ t: x.t, ...x.st })) });
}

// ---------------------------------------------------------------------------
// SCENARIO 8 FIRST: Real 22-car Spa Race Start into La Source Turn 1
// (Run first while all 22 cars are still on their authentic starting grid!)
// ---------------------------------------------------------------------------
await runScenario(
  '08_t1_22cars',
  '22-Car First Corner Braking (La Source T1, Real Race Start)',
  [7.05, 7.35, 7.70, 8.05, 8.40, 8.80],
  () => {
    const d = window.__drive;
    const w = d.world;
    // Advance through grid lights to green
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
    w.drain();
    d.view.setFreeCam(null);
    d.view.setCamera('chase');
    // Drive real 22-car start from t=0 to t=6.80s on autopilot into La Source braking zone
    const dt = 1 / 60;
    const preSteps = Math.round(6.80 / dt);
    for (let i = 0; i < preSteps; i++) {
      const ctl = w.autoControls();
      w.step(dt, ctl);
      const evs = w.drain();
      for (const e of evs) d.view.event(e);
      // Update view continuously from t=5.4s so smoke/camera settle naturally before capture window
      if (i >= preSteps - 84) d.view.update(dt, { paused: false, ctl });
    }
    d.view.render();
  },
  (span, _tCur, tStart) => {
    const d = window.__drive;
    const w = d.world;
    const dt = 1 / 60;
    const actualSpan = tStart < 0.01 ? (7.05 - 6.80) : span;
    const steps = Math.max(1, Math.round(actualSpan / dt));
    for (let i = 0; i < steps; i++) {
      const ctl = w.autoControls();
      // Slightly firmer braking on player in the middle of the T1 pack so player also kicks up brake dust / smoke
      if (w.raceTime > 7.15 && w.raceTime < 8.45 && w.body.speed > 34) {
        ctl.brake = Math.max(ctl.brake || 0, 0.88);
        ctl.throttle = 0;
      }
      w.step(dt, ctl);
      const evs = w.drain();
      for (const e of evs) d.view.event(e);
      d.view.update(dt, { paused: false, ctl });
    }
    d.view.render();
  },
  3
);

// ---------------------------------------------------------------------------
// SCENARIO 1: Lock-up at 250 km/h into La Source — CHASE
// ---------------------------------------------------------------------------
await runScenario(
  '01_lockup_chase',
  '250 km/h Lock-up into La Source (Chase)',
  [0.20, 0.42, 0.65, 0.90, 1.20, 1.55],
  () => {
    const h = window.__smokeHelpers;
    h.parkRivalsFar(225);
    h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
  },
  (span) => {
    window.__smokeHelpers.stepSim(span, { steer: 0, throttle: 0, brake: 1.0 });
  },
  3
);

// ---------------------------------------------------------------------------
// SCENARIO 2: Lock-up at 250 km/h into La Source — TRACKSIDE
// ---------------------------------------------------------------------------
await runScenario(
  '02_lockup_trackside',
  '250 km/h Lock-up into La Source (Trackside Broadcast)',
  [0.25, 0.48, 0.72, 0.96, 1.22, 1.52],
  () => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    h.parkRivalsFar(225);
    h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
    // Fixed trackside broadcast camera ahead-outside La Source braking zone
    const pt = d.world.path.at(286);
    window.__tsCamPos = [pt.x + pt.nx * -10.5, pt.y + 2.35, pt.z + pt.nz * -10.5];
    const b = d.world.body;
    d.view.setFreeCam({ frame: 'world', pos: window.__tsCamPos, look: [b.x, b.y + 0.65, b.z], fov: 40, near: false });
  },
  (span) => {
    const d = window.__drive;
    window.__smokeHelpers.stepSim(span, { steer: 0, throttle: 0, brake: 1.0 }, () => {
      const b = d.world.body;
      d.view.setFreeCam({ frame: 'world', pos: window.__tsCamPos, look: [b.x, b.y + 0.65, b.z], fov: 40, near: false });
    });
  },
  3
);

// ---------------------------------------------------------------------------
// SCENARIO 3: Launch Wheelspin on the Grid
// ---------------------------------------------------------------------------
await runScenario(
  '03_launch_wheelspin',
  'Standing Launch Wheelspin on the Grid',
  [0.22, 0.45, 0.70, 1.00, 1.35, 1.75],
  () => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    const g0 = d.world.path.gridSlot(0, {});
    h.parkRivalsFar(g0.s);
    h.resetPlayer(g0.s, g0.d, 0, 0, { steering: 0, braking: 0, traction: 0 });
    // Rear-quarter chase angle so both rear tyre contact patches & launch smoke plumes read clearly
    d.view.setFreeCam({ frame: 'car', pos: [-2.6, 1.25, -5.6], look: [0.0, 0.45, 0.8], fov: 50, near: false });
  },
  (span) => {
    window.__smokeHelpers.stepSim(span, { steer: 0, throttle: 1.0, brake: 0 });
  },
  3
);

// ---------------------------------------------------------------------------
// SCENARIO 4: Spin / Slide at Eau Rouge
// ---------------------------------------------------------------------------
await runScenario(
  '04_spin_eau_rouge',
  'High-Slip Spin / Slide at Eau Rouge',
  [0.18, 0.40, 0.62, 0.88, 1.15, 1.45],
  () => {
    const h = window.__smokeHelpers;
    h.parkRivalsFar(1010);
    h.resetPlayer(1010, 0, 175, 0, { steering: 0, braking: 0, traction: 0 });
    window.__spinElapsed = 0;
    window.__spinKicked = false;
  },
  (span) => {
    const w = window.__drive.world;
    const pRec = w.rapier ? w.rapier.getCarBody(w.body.id) : null;
    window.__smokeHelpers.stepSim(span, () => {
      window.__spinElapsed += 1 / 60;
      const el = window.__spinElapsed;
      if (!window.__spinKicked && el >= 0.08) {
        window.__spinKicked = true;
        w.body.r = 1.9;
        if (pRec) pRec.rb.setAngvel({ x: 0, y: 1.9, z: 0 }, true);
      }
      return {
        steer: el < 0.58 ? 1.0 : -0.4,
        throttle: el < 0.90 ? 1.0 : 0.0,
        brake: el >= 0.90 ? 0.85 : 0.0,
      };
    });
  },
  2
);

// ---------------------------------------------------------------------------
// SCENARIO 5: Wall Crash + Damaged Car Smoke
// ---------------------------------------------------------------------------
await runScenario(
  '05_wall_crash',
  'Wall Crash & Damaged Car Smoke',
  [0.45, 0.70, 1.00, 1.40, 1.85, 2.35],
  () => {
    const h = window.__smokeHelpers;
    h.parkRivalsFar(1080);
    h.resetPlayer(1080, 18, 220, 0.55, { steering: 0, braking: 0, traction: 0 });
    window.__crashElapsed = 0;
  },
  (span) => {
    window.__smokeHelpers.stepSim(span, () => {
      window.__crashElapsed += 1 / 60;
      return { steer: 0, throttle: window.__crashElapsed < 0.7 ? 0.4 : 0.0, brake: window.__crashElapsed >= 0.9 ? 0.7 : 0.0 };
    });
  },
  4
);

// ---------------------------------------------------------------------------
// SCENARIO 6: Gravel Excursion
// ---------------------------------------------------------------------------
await runScenario(
  '06_gravel_excursion',
  'Gravel Trap Excursion (Eau Rouge Outer Gravel)',
  [0.18, 0.40, 0.65, 0.95, 1.28, 1.65],
  () => {
    const h = window.__smokeHelpers;
    h.parkRivalsFar(1000);
    h.resetPlayer(1000, -14.5, 130, 0.05, { steering: 0, braking: 0, traction: 0 });
  },
  (span) => {
    window.__smokeHelpers.stepSim(span, { steer: 0.08, throttle: 0.55, brake: 0 });
  },
  3
);

// ---------------------------------------------------------------------------
// SCENARIO 7: Grass Excursion (distinction vs gravel dust & tyre smoke)
// ---------------------------------------------------------------------------
await runScenario(
  '07_grass_excursion',
  'Grass & Turf Excursion (Kemmel Grass Verge)',
  [0.18, 0.40, 0.65, 0.95, 1.28, 1.65],
  () => {
    const h = window.__smokeHelpers;
    h.parkRivalsFar(1800);
    h.resetPlayer(1800, 11.0, 148, 0.0, { steering: 0, braking: 0, traction: 0 });
  },
  (span) => {
    window.__smokeHelpers.stepSim(span, { steer: 0, throttle: 0.72, brake: 0 });
  },
  3
);

if (want('09_night_lockup')) {
  console.log('\n=== 09_night_lockup: Night Floodlit Tyre Smoke ===');
  const nightMetrics = await page.evaluate(async () => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    if (d.view.look && d.view.look.sky) await d.view.look.sky.setPreset('night');
    h.parkRivalsFar(225);
    h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
    h.stepSim(0.92, { steer: 0, throttle: 0, brake: 1.0 });
    return h.readMetrics();
  });
  const nightPath = path.join(OUT, 'FRAME_09_night_lockup.png');
  await page.screenshot({ path: nightPath });
  console.log('  night:', JSON.stringify(nightMetrics));
  report.push({ id: '09_night_lockup', title: 'Floodlit Night Lock-up', file: 'FRAME_09_night_lockup.png', metrics: nightMetrics });
}

if (want('10_rain_spray_check')) {
  console.log('\n=== 10_rain_spray_check: Heavy Rain (No Dry Smoke + Spray Check) ===');
  const rainMetrics = await page.evaluate(async () => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    if (d.view.look && d.view.look.sky) await d.view.look.sky.setPreset('rain_storm');
    d.world.setWeather({ rain: 0.85, wet: 0.90 });
    h.parkRivalsFar(225);
    h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
    h.stepSim(0.90, { steer: 0, throttle: 0, brake: 1.0 });
    return h.readMetrics();
  });
  const rainPath = path.join(OUT, 'FRAME_10_rain_spray_check.png');
  await page.screenshot({ path: rainPath });
  console.log('  rain:', JSON.stringify(rainMetrics));
  report.push({ id: '10_rain_spray_check', title: 'Heavy Rain Spray Check (Zero Dry Smoke)', file: 'FRAME_10_rain_spray_check.png', metrics: rainMetrics });
}

if (want('10B_rain_spray_trackside')) {
  console.log('\n=== 10B_rain_spray_trackside: Heavy Rain Trackside Spray Inspection ===');
  const rainTrackMetrics = await page.evaluate(async () => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    d.world.setWeather({ rain: 0.85, wet: 0.90 });
    h.parkRivalsFar(1450);
    h.resetPlayer(1450, 0, 240, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setFreeCam({ frame: 'car', pos: [-5.4, 2.2, -11.5], look: [0.0, 0.7, -1.5], fov: 46, near: false });
    h.stepSim(1.0, { steer: 0, throttle: 1.0, brake: 0 });
    return h.readMetrics();
  });
  const rainTrackPath = path.join(OUT, 'FRAME_10B_rain_spray_trackside.png');
  await page.screenshot({ path: rainTrackPath });
  console.log('  rain trackside:', JSON.stringify(rainTrackMetrics));
  report.push({ id: '10B_rain_spray_trackside', title: 'Heavy Rain Trackside Spray Inspection', file: 'FRAME_10B_rain_spray_trackside.png', metrics: rainTrackMetrics });
}

if (want('11_cockpit_lockup')) {
  console.log('\n=== 11_cockpit_lockup: Onboard Cockpit 250 km/h Lock-up Clarity ===');
  const cockpitMetrics = await page.evaluate(async () => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    if (d.view.look && d.view.look.sky) await d.view.look.sky.setPreset('day_clear');
    d.world.setWeather({ rain: 0, wet: 0 });
    h.parkRivalsFar(225);
    h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('cockpit');
    h.stepSim(0.88, { steer: 0, throttle: 0, brake: 1.0 });
    return h.readMetrics();
  });
  const cockpitPath = path.join(OUT, 'FRAME_11_cockpit_lockup.png');
  await page.screenshot({ path: cockpitPath });
  console.log('  cockpit:', JSON.stringify(cockpitMetrics));
  report.push({ id: '11_cockpit_lockup', title: 'Cockpit View 250 km/h Lock-up Clarity', file: 'FRAME_11_cockpit_lockup.png', metrics: cockpitMetrics });
}

if (want('02b_light_lockup')) {
  await runScenario(
    '02b_light_lockup',
    '250 km/h Light Lock-up Haze Check (Trackside)',
    [0.25, 0.48, 0.72, 0.96, 1.22, 1.52],
    () => {
      const d = window.__drive;
      const h = window.__smokeHelpers;
      h.parkRivalsFar(225);
      h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
      const pt = d.world.path.at(286);
      window.__tsCamPos = [pt.x + pt.nx * -10.5, pt.y + 2.35, pt.z + pt.nz * -10.5];
      const b = d.world.body;
      d.view.setFreeCam({ frame: 'world', pos: window.__tsCamPos, look: [b.x, b.y + 0.65, b.z], fov: 40, near: false });
    },
    (span) => {
      const d = window.__drive;
      window.__smokeHelpers.stepSim(span, { steer: 0, throttle: 0, brake: 0.62 }, () => {
        const b = d.world.body;
        d.view.setFreeCam({ frame: 'world', pos: window.__tsCamPos, look: [b.x, b.y + 0.65, b.z], fov: 40, near: false });
      });
    },
    3
  );
}

if (want('12_tier_warning_check')) {
  console.log('\n=== 12_tier_warning_check: Low/Med/High Tier Switch + Pre-Compile Guard ===');
  const tierRes = await page.evaluate(() => {
    const d = window.__drive;
    const h = window.__smokeHelpers;
    const out = {};
    for (const q of ['low', 'med', 'high']) {
      if (d.view.setQuality) d.view.setQuality(q);
      h.parkRivalsFar(225);
      h.resetPlayer(225, 0, 250, 0, { steering: 0, braking: 0, traction: 0 });
      h.stepSim(0.65, { steer: 0, throttle: 0, brake: 1.0 });
      out[q] = h.readMetrics();
    }
    return out;
  });
  console.log('  tiers:', JSON.stringify(tierRes));
  report.push({ id: '12_tier_warning_check', title: 'Low/Med/High Warning Check', tiers: tierRes });
}

fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ tag: TAG, errors, warnings, report }, null, 2));
console.log(`\nDone [${TAG}]. Console/page errors: ${errors.length}, warnings: ${warnings.length}`);
for (const e of errors) console.log('  ' + e);
for (const w of warnings) console.log('  ' + w);
await browser.close();
server.close();
