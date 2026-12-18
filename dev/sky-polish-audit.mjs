// Comprehensive final-polish audit for:
//   1. Tyre smoke across 7 player scenarios (grid launch, R-reset launch, braking lock-up,
//      spin, wall-scrape, night floodlit smoke, rain smoke + tiny-slip control)
//   2. Mid-session N-key rain ON -> heavy -> OFF smooth transition (live rAF frame-time hitch
//      + per-frame sky/light/wet/spray/reflection pop detector)
//   3. Sakhir & Lusail night straight mast-spacing pooling & high-speed flicker check
//
// Runs ONE browser launch on GPU pod (`# playwright`), writing compact JPEG contact sheets
// and full JSON telemetry.
//
// Usage:
//   node dev/sky-polish-audit.mjs --out out/sky/polish-before --tag BEFORE
//   node dev/sky-polish-audit.mjs --out out/sky/polish-after  --tag AFTER
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => {
  const eq = process.argv.find((a) => a.startsWith('--' + k + '='));
  if (eq) return eq.slice(k.length + 3);
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? process.argv[i + 1] : d;
};
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/sky/polish-before'));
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
const PORT = server.address().port;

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

async function loadDrive(qs, freezeAfter = true) {
  const url = `http://127.0.0.1:${PORT}/drive.html?${qs}`;
  console.log(`\nLoading ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 400; k++) {
    const st = await page.evaluate(() => ({
      running: !!(window.__drive && window.__drive.running),
      err: window.__drive && window.__drive.error,
    }));
    if (st.running) break;
    if (st.err) throw new Error('start error: ' + st.err);
    await page.waitForTimeout(200);
  }
  await page.waitForTimeout(250);
  await page.evaluate((doFreeze) => {
    const d = window.__drive;
    if (doFreeze) {
      d.freeze = true;
      d.auto = false;
      if (d.raf) cancelAnimationFrame(d.raf);
      d.raf = 0;
    }
    window.__audit = {
      parkRivalsFar(baseS) {
        const w = d.world, p = w.path;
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
          if (r.ai) r.ai.react = w.raceTime + 999;
        }
        if (w.rapier) w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
      },
      placePlayer(s, dd, kmh, yawOff = 0, assists = null) {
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
        if (w.rapier) w.rapier.syncSpatialWindow(b.x, b.z, true);
        d.view.event({ type: 'reset' });
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
        d.view.render();
      },
      stepSim(sec, ctlOrFn, afterStep = null) {
        const w = d.world;
        const dt = 1 / 60;
        const steps = Math.max(1, Math.round(sec / dt));
        for (let i = 0; i < steps; i++) {
          const ctl = typeof ctlOrFn === 'function' ? ctlOrFn(i * dt, i, steps) : ctlOrFn;
          w.step(dt, ctl);
          const evs = w.drain();
          for (const e of evs) d.view.event(e);
          if (afterStep) afterStep(i * dt, ctl);
          d.view.update(dt, { paused: false, ctl });
        }
        d.view.render();
      },
      readMetrics() {
        const w = d.world, b = w.body;
        const st = d.view.stats();
        const fx = st.fx || {};
        const ws = b.wheels || [];
        const wheelR = [0.355, 0.355, 0.365, 0.365];
        const vFwd = b.u != null ? b.u : (b.vx * Math.sin(b.h) + b.vz * Math.cos(b.h));
        let maxVSlipSpin = 0, maxVSlipLock = 0, maxKappa = 0;
        for (let i = 0; i < ws.length; i++) {
          const vt = (ws[i].omega || 0) * wheelR[i];
          const dv = vt - vFwd;
          if (dv > maxVSlipSpin) maxVSlipSpin = dv;
          if (-dv > maxVSlipLock) maxVSlipLock = -dv;
          if (Math.abs(ws[i].slipRatio || 0) > maxKappa) maxKappa = Math.abs(ws[i].slipRatio || 0);
        }
        return {
          kmh: Math.round((b.speed || 0) * 3.6),
          vFwd: +vFwd.toFixed(2),
          vSpinMax: +maxVSlipSpin.toFixed(2),
          vLockMax: +maxVSlipLock.toFixed(2),
          kappaMax: +maxKappa.toFixed(2),
          lock: +(b.lockup || 0).toFixed(2),
          spin: +(b.wheelspin || 0).toFixed(2),
          slipA: +Math.abs(b.slipAngle || 0).toFixed(2),
          dmg: +(b.damage || 0).toFixed(2),
          puffs: fx.puffs || 0,
          sparks: fx.sparks || 0,
          debris: fx.debris || 0,
          wet: +(w.weather.wet || 0).toFixed(2),
          rain: +(w.weather.rain || 0).toFixed(2),
          wWet: st.weather ? +(st.weather.wet || 0).toFixed(2) : 0,
          wRain: st.weather ? +(st.weather.rain || 0).toFixed(2) : 0,
          spray: st.weather ? (st.weather.spray || 0) : 0,
          sky: st.look && st.look.sky ? st.look.sky : 'none',
          calls: st.calls || 0,
        };
      },
    };
  }, freezeAfter);
}

async function captureTile(label) {
  const buf = await page.screenshot({ type: 'jpeg', quality: 88 });
  return { label, src: 'data:image/jpeg;base64,' + buf.toString('base64') };
}

async function stitchGrid(tiles, cols, rows, title, outName) {
  const b64 = await page.evaluate(async ({ items, cols, rows, titleStr }) => {
    const tw = 640, th = 360, hdr = 42, cap = 24;
    const cv = document.createElement('canvas');
    cv.width = cols * tw;
    cv.height = hdr + rows * (th + cap);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0c0f14';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#f4f7fb';
    ctx.font = 'bold 19px monospace';
    ctx.fillText(titleStr, 14, 28);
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
      ctx.font = '12.5px monospace';
      ctx.fillText(items[i].label, x + 8, y + th + 16);
    }
    return cv.toDataURL('image/jpeg', 0.88).split(',')[1];
  }, { items: tiles, cols, rows, titleStr: title });
  const outPath = path.join(OUT, outName);
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
  console.log(`  Wrote ${outName}`);
  return outName;
}

const summary = { tag: TAG, scenarios: {}, errors: [], warnings: [] };

async function runSpinScenario() {
  console.log('\n=== 04_spin_day ===');
  const spinTiles = [];
  const spinLog = [];
  await page.evaluate(() => {
    const d = window.__drive, w = d.world, b = w.body;
    window.__audit.parkRivalsFar(120);
    // Place on wide Spa S/F straight (d = -2.2) and apply true sideways velocity + yaw rate via Rapier body b.id
    window.__audit.placePlayer(120, -2.2, 150, 0, { steering: 0, braking: 0, traction: 0 });
    const pRec = w.rapier && w.rapier.getCarBody(b.id);
    const trackH = b.h;
    const spd0 = 150 / 3.6;
    const yawKick = 0.62;
    const newH = trackH + yawKick;
    b.h = newH;
    b.u = spd0 * Math.cos(yawKick);
    b.w = -spd0 * Math.sin(yawKick);
    b.r = 3.1;
    if (pRec && pRec.rb) {
      pRec.rb.setRotation({ x: 0, y: Math.sin(newH * 0.5), z: 0, w: Math.cos(newH * 0.5) }, true);
      pRec.rb.setLinvel({ x: Math.sin(trackH) * spd0, y: 0, z: Math.cos(trackH) * spd0 }, true);
      pRec.rb.setAngvel({ x: 0, y: 3.1, z: 0 }, true);
    }
    d.view.setCamera('chase');
  });
  const spinSteps = [
    [0.14, { steer: 0.45, throttle: 0.80, brake: 0.0 }, 't=0.14s'],
    [0.14, { steer: 0.30, throttle: 0.60, brake: 0.0 }, 't=0.28s'],
    [0.16, { steer: 0.15, throttle: 0.30, brake: 0.08 }, 't=0.44s'],
    [0.16, { steer: 0.0, throttle: 0.0, brake: 0.16 }, 't=0.60s'],
    [0.18, { steer: 0.0, throttle: 0.0, brake: 0.24 }, 't=0.78s'],
    [0.20, { steer: 0.0, throttle: 0.0, brake: 0.32 }, 't=0.98s'],
  ];
  for (const [dt, ctl, tag] of spinSteps) {
    const m = await page.evaluate(({ s, c }) => {
      window.__audit.stepSim(s, c);
      const mm = window.__audit.readMetrics();
      mm.d = +(window.__drive.world.body.d || 0).toFixed(2);
      return mm;
    }, { s: dt, c: ctl });
    spinLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h d=${m.d} slpA ${m.slipA} sp ${m.spin} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    spinTiles.push(await captureTile(lbl));
  }
  await stitchGrid(spinTiles, 3, 2, `[${TAG}] 04 Spin (150 km/h On-Asphalt Spin)`, '04_spin_day.jpg');
  summary.scenarios['04_spin_day'] = spinLog;
}

if (ONLY && ONLY.has('spin_only') && !ONLY.has('smoke_day')) {
  await loadDrive('circuit=spa&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0', true);
  await runSpinScenario();
}

// ===========================================================================
// PART 1: SPA DAYTIME SMOKE SCENARIOS (A1..A5, A7)
// ===========================================================================
if (want('smoke_day')) {
  await loadDrive('circuit=spa&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0', true);

  // --- 01: Race launch off the grid (default assists vs TC-off real wheelspin) ---
  console.log('\n=== 01_grid_launch ===');
  const gridTiles = [];
  const gridLog = [];
  // Row 1: Real grid launch with default assists (clean launch, low/moderate wheelspin)
  await page.evaluate(() => {
    const d = window.__drive, w = d.world;
    d.view.setFreeCam(null); d.view.setCamera('chase');
    while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0.4, brake: 0 });
    w.drain();
    d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.4, brake: 0 } });
    d.view.render();
  });
  for (const [dt, tag] of [[0.25, 'def t=0.25s'], [0.45, 'def t=0.70s'], [0.60, 'def t=1.30s']]) {
    const m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: 0, throttle: 1.0, brake: 0 });
      return window.__audit.readMetrics();
    }, dt);
    gridLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    gridTiles.push(await captureTile(lbl));
  }
  // Row 2: TC-off aggressive launch from standing grid slot (real rear wheelspin!)
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.parkRivalsFar(120);
    window.__audit.placePlayer(120, 0, 0, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('chase');
  });
  for (const [dt, tag] of [[0.30, 'TC0 t=0.30s'], [0.45, 'TC0 t=0.75s'], [0.60, 'TC0 t=1.35s']]) {
    const m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: 0, throttle: 1.0, brake: 0 });
      return window.__audit.readMetrics();
    }, dt);
    gridLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    gridTiles.push(await captureTile(lbl));
  }
  await stitchGrid(gridTiles, 3, 2, `[${TAG}] 01 Grid Launch: Top=Default Assists | Bottom=TC-Off Wheelspin`, '01_grid_launch.jpg');
  summary.scenarios['01_grid_launch'] = gridLog;

  // --- 02: Launch after an R reset (CRITICAL BUG CHECK!) ---
  console.log('\n=== 02_reset_launch ===');
  const resetTiles = [];
  const resetLog = [];
  // Drive to 170 km/h, hit REAL world.resetPlayer(), check at rest, gentle launch, default-TC launch, TC-off launch
  await page.evaluate(() => {
    const d = window.__drive, w = d.world;
    window.__audit.parkRivalsFar(320);
    window.__audit.placePlayer(320, 0, 170, 0, { steering: 0.4, braking: 0.5, traction: 0.6 });
    window.__audit.stepSim(0.4, { steer: 0, throttle: 1.0, brake: 0 });
    // Trigger exact R-key reset path
    w.resetPlayer();
    for (const e of w.drain()) d.view.event(e);
    d.view.setCamera('chase');
    d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
    d.view.render();
  });
  // Frame 1: Immediately after R reset, no throttle (must be 0 puffs!)
  let m = await page.evaluate(() => {
    window.__audit.stepSim(0.10, { steer: 0, throttle: 0, brake: 0 });
    return window.__audit.readMetrics();
  });
  resetLog.push({ tag: 'R+0.10s idle', ...m });
  console.log('  R+0.10s idle:', JSON.stringify(m));
  resetTiles.push(await captureTile(`R+0.10s idle | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`));

  // Frame 2: R+0.45s default-TC full throttle launch (no burnout -> should be 0 / near-0 smoke!)
  m = await page.evaluate(() => {
    window.__audit.stepSim(0.35, { steer: 0, throttle: 1.0, brake: 0 });
    return window.__audit.readMetrics();
  });
  resetLog.push({ tag: 'R+0.45s defTC thr1', ...m });
  console.log('  R+0.45s defTC thr1:', JSON.stringify(m));
  resetTiles.push(await captureTile(`R+0.45s defTC thr1 | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`));

  // Frame 3: R+1.05s default-TC full throttle continuing
  m = await page.evaluate(() => {
    window.__audit.stepSim(0.60, { steer: 0, throttle: 1.0, brake: 0 });
    return window.__audit.readMetrics();
  });
  resetLog.push({ tag: 'R+1.05s defTC thr1', ...m });
  console.log('  R+1.05s defTC thr1:', JSON.stringify(m));
  resetTiles.push(await captureTile(`R+1.05s defTC thr1 | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`));

  // Row 2: R reset with TC=0 -> gentle launch (thr=0.45, no spin -> 0 puffs!), then full-throttle burnout!
  await page.evaluate(() => {
    const d = window.__drive, w = d.world;
    window.__audit.placePlayer(360, 0, 160, 0, { steering: 0, braking: 0, traction: 0 });
    w.resetPlayer();
    for (const e of w.drain()) d.view.event(e);
    d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0, brake: 0 } });
    d.view.render();
  });
  // Frame 4: R+0.45s TC0 gentle launch thr=0.45 (no real wheelspin -> must NOT puff!)
  m = await page.evaluate(() => {
    window.__audit.stepSim(0.45, { steer: 0, throttle: 0.45, brake: 0 });
    return window.__audit.readMetrics();
  });
  resetLog.push({ tag: 'R+0.45s TC0 thr0.45', ...m });
  console.log('  R+0.45s TC0 thr0.45:', JSON.stringify(m));
  resetTiles.push(await captureTile(`R+0.45s TC0 thr0.45 | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`));

  // Frame 5: R+0.45s TC0 full throttle dump (if wheels genuinely spin -> proportional smoke)
  await page.evaluate(() => {
    const d = window.__drive, w = d.world;
    w.resetPlayer();
    for (const e of w.drain()) d.view.event(e);
  });
  m = await page.evaluate(() => {
    window.__audit.stepSim(0.45, { steer: 0, throttle: 1.0, brake: 0 });
    return window.__audit.readMetrics();
  });
  resetLog.push({ tag: 'R+0.45s TC0 thr1.0', ...m });
  console.log('  R+0.45s TC0 thr1.0:', JSON.stringify(m));
  resetTiles.push(await captureTile(`R+0.45s TC0 thr1.0 | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`));

  // Frame 6: R+1.10s TC0 full throttle continuing
  m = await page.evaluate(() => {
    window.__audit.stepSim(0.65, { steer: 0, throttle: 1.0, brake: 0 });
    return window.__audit.readMetrics();
  });
  resetLog.push({ tag: 'R+1.10s TC0 thr1.0', ...m });
  console.log('  R+1.10s TC0 thr1.0:', JSON.stringify(m));
  resetTiles.push(await captureTile(`R+1.10s TC0 thr1.0 | ${m.kmh}km/h vSp ${m.vSpinMax} kap ${m.kappaMax} | puffs ${m.puffs}`));

  await stitchGrid(resetTiles, 3, 2, `[${TAG}] 02 R-Reset Launch: Top=Idle & Default-TC | Bottom=TC0 Gentle vs Full`, '02_reset_launch.jpg');
  summary.scenarios['02_reset_launch'] = resetLog;

  // --- 03: Braking lock-up (chase + tcam + tiny-slip control!) ---
  console.log('\n=== 03_lockup_day ===');
  const lockTiles = [];
  const lockLog = [];
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.parkRivalsFar(210);
    window.__audit.placePlayer(210, 0, 260, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('chase');
  });
  for (const [dt, tag] of [[0.30, 'chase t=0.30s'], [0.35, 'chase t=0.65s'], [0.40, 'chase t=1.05s']]) {
    m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: 0, throttle: 0, brake: 1.0 });
      return window.__audit.readMetrics();
    }, dt);
    lockLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h vLk ${m.vLockMax} lk ${m.lock} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    lockTiles.push(await captureTile(lbl));
  }
  // Row 2: tcam onboard lock-up (2 frames) + tiny-slip moderate brake control (must be 0 tyre smoke!)
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.placePlayer(210, 0, 260, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('tcam');
  });
  for (const [dt, tag] of [[0.45, 'tcam t=0.45s'], [0.45, 'tcam t=0.90s']]) {
    m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: 0, throttle: 0, brake: 1.0 });
      return window.__audit.readMetrics();
    }, dt);
    lockLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h vLk ${m.vLockMax} lk ${m.lock} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    lockTiles.push(await captureTile(lbl));
  }
  // Tiny-slip control: light braking (brake=0.18, ABS on) -> genuine tiny slip, MUST be 0 tyre smoke!
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.placePlayer(210, 0, 220, 0, { steering: 0, braking: 0.5, traction: 0.6 });
    d.view.setCamera('chase');
  });
  m = await page.evaluate(() => {
    window.__audit.stepSim(0.60, { steer: 0.06, throttle: 0, brake: 0.18 });
    return window.__audit.readMetrics();
  });
  lockLog.push({ tag: 'tiny-slip brk0.18', ...m });
  console.log('  tiny-slip brk0.18:', JSON.stringify(m));
  lockTiles.push(await captureTile(`tiny-slip brk0.18 | ${m.kmh}km/h vLk ${m.vLockMax} lk ${m.lock} | puffs ${m.puffs}`));
  await stitchGrid(lockTiles, 3, 2, `[${TAG}] 03 Braking Lock-up: Top=Chase | Bottom=Onboard TCam + Tiny-Slip Control`, '03_lockup_day.jpg');
  summary.scenarios['03_lockup_day'] = lockLog;

  // --- 04: Spin (genuine on-asphalt 145 km/h spin straight across wide Spa S/F tarmac, zero grass/wall) ---
  await runSpinScenario();

  // --- 05: Wall-scrape (grazing flush concrete street barrier at Monaco Beau Rivage s=360, outside pit lane) ---
  console.log('\n=== 05_wall_scrape ===');
  await loadDrive('circuit=monaco&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0', true);
  const wallTiles = [];
  const wallLog = [];
  await page.evaluate(() => {
    const d = window.__drive, w = d.world;
    window.__audit.parkRivalsFar(360);
    // Monaco Beau Rivage (s=360, well past pit exitS=290): flush concrete barriers on both sides, zero grass/gravel
    const e = w.path.edge(360);
    const wallR = (e && e.wallR != null) ? e.wallR : 5.2;
    const startD = -(Math.max(2.0, wallR - 1.05));
    window.__audit.placePlayer(360, startD, 155, -0.055, { steering: 0, braking: 0, traction: 0.6 });
    d.view.setCamera('chase');
  });
  for (const [dt, tag] of [
    [0.14, 't=0.14s'], [0.18, 't=0.32s'], [0.22, 't=0.54s'],
    [0.24, 't=0.78s'], [0.28, 't=1.06s'], [0.32, 't=1.38s'],
  ]) {
    m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: -0.10, throttle: 0.72, brake: 0 });
      return window.__audit.readMetrics();
    }, dt);
    wallLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h dmg ${m.dmg} | puffs ${m.puffs} spk ${m.sparks} deb ${m.debris}`;
    console.log(' ', lbl);
    wallTiles.push(await captureTile(lbl));
  }
  await stitchGrid(wallTiles, 3, 2, `[${TAG}] 05 Wall-Scrape (155 km/h Monaco Concrete Barrier Graze)`, '05_wall_scrape.jpg');
  summary.scenarios['05_wall_scrape'] = wallLog;

  // Reload Spa for rain_smoke (same baseline as 01-04)
  await loadDrive('circuit=spa&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0', true);

  // --- 06: Rain smoke (damp -> light rain -> heavy rain: far less / zero smoke on wet tarmac!) ---
  console.log('\n=== 06_rain_smoke ===');
  const rainSmokeTiles = [];
  const rainSmokeLog = [];
  const wetCases = [
    // Row 1: Damp tarmac (wet=0.16, rain=0.0): lock-up + spin vs Light rain (wet=0.45, rain=0.30) lock-up
    { rain: 0.00, wet: 0.16, mode: 'lock',  dt: 0.55, tag: 'damp (0.16) lock 0.55s' },
    { rain: 0.00, wet: 0.16, mode: 'spin',  dt: 0.80, tag: 'damp (0.16) spin 0.80s' },
    { rain: 0.30, wet: 0.45, mode: 'lock',  dt: 0.55, tag: 'light-rain (0.45) lock' },
    // Row 2: Heavy rain (rain=0.65, wet=0.72): braking lock-up (2 frames) + TC0 launch spin (1 frame)
    { rain: 0.65, wet: 0.72, mode: 'lock',  dt: 0.55, tag: 'rain (0.72) lock 0.55s' },
    { rain: 0.65, wet: 0.72, mode: 'lock2', dt: 0.45, tag: 'rain (0.72) lock 1.00s' },
    { rain: 0.65, wet: 0.72, mode: 'spin',  dt: 0.80, tag: 'rain (0.72) spin 0.80s' },
  ];
  for (const wc of wetCases) {
    m = await page.evaluate((c) => {
      const d = window.__drive, w = d.world;
      w.setWeather({ rain: c.rain, wet: c.wet });
      // Settle weather smoother cleanly before the manoeuvre
      if (c.mode === 'lock') {
        window.__audit.parkRivalsFar(210);
        window.__audit.placePlayer(210, 0, 240, 0, { steering: 0, braking: 0, traction: 0 });
        d.view.setCamera('chase');
        for (let k = 0; k < 45; k++) d.view.update(1 / 15, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });
        window.__audit.stepSim(c.dt, { steer: 0, throttle: 0, brake: 1.0 });
      } else if (c.mode === 'lock2') {
        window.__audit.stepSim(c.dt, { steer: 0, throttle: 0, brake: 1.0 });
      } else {
        window.__audit.placePlayer(210, 0, 0, 0, { steering: 0, braking: 0, traction: 0 });
        d.view.setCamera('chase');
        for (let k = 0; k < 45; k++) d.view.update(1 / 15, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });
        window.__audit.stepSim(c.dt, { steer: 0, throttle: 1.0, brake: 0 });
      }
      return window.__audit.readMetrics();
    }, wc);
    rainSmokeLog.push({ tag: wc.tag, ...m });
    const lbl = `${wc.tag} | wet ${m.wet} ${m.kmh}km/h | puffs ${m.puffs} spr ${m.spray}`;
    console.log(' ', lbl);
    rainSmokeTiles.push(await captureTile(lbl));
  }
  await stitchGrid(rainSmokeTiles, 3, 2, `[${TAG}] 06 Rain Smoke: Top=Damp (0.16) & Light Rain (0.45) | Bottom=Rain (0.72)`, '06_rain_smoke.jpg');
  summary.scenarios['06_rain_smoke'] = rainSmokeLog;
}

// ===========================================================================
// PART 2: LIVE N-KEY RAIN TOGGLE ON -> HEAVY -> OFF (POP + HITCH AUDIT!)
// ===========================================================================
if (want('rain_toggle')) {
  console.log('\n=== 07_rain_toggle_n (LIVE rAF KeyN ON -> HEAVY -> OFF) ===');
  await loadDrive('circuit=spa&mode=race&cam=chase&grid=12&diff=80&auto=1&rain=0&go=1&quality=high&governor=0&hud=0', false);
  // Wait for race lights out + cruising speed (~180+ km/h) so spray & wet road are obvious
  await page.waitForTimeout(3200);

  // Install live rAF hitch & per-frame state recorder
  await page.evaluate(() => {
    const d = window.__drive;
    window.__rainRec = { frames: [], active: true, lastT: performance.now(), marks: [] };
    function tick(now) {
      if (!window.__rainRec.active) return;
      const dtMs = now - window.__rainRec.lastT;
      window.__rainRec.lastT = now;
      const w = d.world;
      const st = d.view.stats();
      const skyObj = d.view.look && d.view.look.sky;
      const sunL = d.view.scene ? d.view.scene.children.find((o) => o.isDirectionalLight) : null;
      const hemiL = d.view.scene ? d.view.scene.children.find((o) => o.isHemisphereLight) : null;
      const fog = d.view.scene && d.view.scene.fog;
      const rd = d.view.roadMirrorDebug ? d.view.roadMirrorDebug() : null;
      window.__rainRec.frames.push({
        t: +now.toFixed(1),
        dtMs: +dtMs.toFixed(2),
        worldRain: +(w.weather.rain || 0).toFixed(3),
        worldWet: +(w.weather.wet || 0).toFixed(3),
        stateRain: st.weather ? +(st.weather.rain || 0).toFixed(3) : 0,
        stateWet: st.weather ? +(st.weather.wet || 0).toFixed(3) : 0,
        overcast: st.weather ? +(st.weather.overcast || 0).toFixed(3) : 0,
        spray: st.weather ? (st.weather.spray || 0) : 0,
        drops: st.weather ? (st.weather.drops || 0) : 0,
        sky: typeof skyObj === 'string' ? skyObj : (st.look && st.look.sky ? st.look.sky : ''),
        sunI: sunL ? +sunL.intensity.toFixed(3) : null,
        hemiI: hemiL ? +hemiL.intensity.toFixed(3) : null,
        fogFar: fog ? Math.round(fog.far) : null,
        flash: st.weather ? +(st.weather.lightningFlash || 0).toFixed(3) : 0,
        mirrorOn: rd ? !!rd.active : null,
        calls: st.calls || 0,
      });
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });

  const nTiles = [];
  async function snapN(tag) {
    const info = await page.evaluate((label) => {
      const rec = window.__rainRec;
      const f = rec.frames[rec.frames.length - 1] || {};
      rec.marks.push({ label, frameIdx: rec.frames.length - 1, ...f });
      return f;
    }, tag);
    const lbl = `${tag} | wW:${info.worldWet} sW:${info.stateWet} r:${info.stateRain} spr:${info.spray} ${info.dtMs}ms`;
    console.log(' ', lbl);
    nTiles.push(await captureTile(lbl));
  }

  // F0: Dry baseline (let rAF record at least 2 clean dry frames first)
  await page.waitForTimeout(50);
  await snapN('00 Dry');
  // Press N #1: 0 -> 0.3 light rain
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(80);  await snapN('01 N1 +0.08s');
  await page.waitForTimeout(420); await snapN('02 N1 +0.50s');
  await page.waitForTimeout(900); await snapN('03 N1 +1.40s');
  await page.waitForTimeout(1400); await snapN('04 N1 +2.80s');
  // Press N #2 & #3 -> 0.65 -> 0.95 heavy rain
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(120);
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(120); await snapN('05 N3 +0.24s');
  await page.waitForTimeout(1100); await snapN('06 N3 +1.34s');
  await page.waitForTimeout(1600); await snapN('07 N3 +2.94s');
  // Press N #4 -> OFF (0.95 -> 0.0)
  await page.keyboard.press('KeyN');
  await page.waitForTimeout(80);  await snapN('08 OFF +0.08s');
  await page.waitForTimeout(450); await snapN('09 OFF +0.53s');
  await page.waitForTimeout(1200); await snapN('10 OFF +1.73s');
  await page.waitForTimeout(1800); await snapN('11 OFF +3.53s');

  const nStats = await page.evaluate(() => {
    window.__rainRec.active = false;
    const F = window.__rainRec.frames;
    const dts = F.slice(2).map((x) => x.dtMs).sort((a, b) => a - b);
    const maxDt = dts.length ? dts[dts.length - 1] : 0;
    const p95Dt = dts.length ? dts[Math.floor(dts.length * 0.95)] : 0;
    const p99Dt = dts.length ? dts[Math.floor(dts.length * 0.99)] : 0;
    const hitches = F.slice(2).filter((x) => x.dtMs > 30).map((x) => ({ dtMs: x.dtMs, wWet: x.worldWet, sWet: x.stateWet, sRain: x.stateRain, calls: x.calls }));
    let maxJumpWorldWet = 0, maxJumpStateWet = 0, maxJumpSun = 0, maxJumpHemi = 0, maxJumpSunNoFlash = 0, maxJumpHemiNoFlash = 0, maxJumpFog = 0;
    for (let i = 3; i < F.length; i++) {
      maxJumpWorldWet = Math.max(maxJumpWorldWet, Math.abs(F[i].worldWet - F[i - 1].worldWet));
      maxJumpStateWet = Math.max(maxJumpStateWet, Math.abs(F[i].stateWet - F[i - 1].stateWet));
      const hasFlash = (F[i].flash || 0) > 0.005 || (F[i - 1].flash || 0) > 0.005;
      if (F[i].sunI != null && F[i - 1].sunI != null) {
        const ds = Math.abs(F[i].sunI - F[i - 1].sunI);
        maxJumpSun = Math.max(maxJumpSun, ds);
        if (!hasFlash) maxJumpSunNoFlash = Math.max(maxJumpSunNoFlash, ds);
      }
      if (F[i].hemiI != null && F[i - 1].hemiI != null) {
        const dh = Math.abs(F[i].hemiI - F[i - 1].hemiI);
        maxJumpHemi = Math.max(maxJumpHemi, dh);
        if (!hasFlash) maxJumpHemiNoFlash = Math.max(maxJumpHemiNoFlash, dh);
      }
      if (F[i].fogFar != null && F[i - 1].fogFar != null) maxJumpFog = Math.max(maxJumpFog, Math.abs(F[i].fogFar - F[i - 1].fogFar));
    }
    return {
      totalFrames: F.length,
      maxDtMs: +maxDt.toFixed(1),
      p95DtMs: +p95Dt.toFixed(1),
      p99DtMs: +p99Dt.toFixed(1),
      hitchesOver30ms: hitches.length,
      topHitches: hitches.slice(0, 10),
      maxJumpWorldWet: +maxJumpWorldWet.toFixed(3),
      maxJumpStateWet: +maxJumpStateWet.toFixed(3),
      maxJumpSun: +maxJumpSun.toFixed(3),
      maxJumpHemi: +maxJumpHemi.toFixed(3),
      maxJumpSunNoFlash: +maxJumpSunNoFlash.toFixed(3),
      maxJumpHemiNoFlash: +maxJumpHemiNoFlash.toFixed(3),
      maxJumpFog,
      marks: window.__rainRec.marks,
    };
  });
  console.log('  N-key telemetry:', JSON.stringify({
    frames: nStats.totalFrames,
    maxDtMs: nStats.maxDtMs, p95DtMs: nStats.p95DtMs, p99DtMs: nStats.p99DtMs,
    hitchesOver30ms: nStats.hitchesOver30ms,
    maxJumpWorldWet: nStats.maxJumpWorldWet, maxJumpStateWet: nStats.maxJumpStateWet,
    maxJumpSun: nStats.maxJumpSun, maxJumpHemi: nStats.maxJumpHemi,
    maxJumpSunNoFlash: nStats.maxJumpSunNoFlash, maxJumpHemiNoFlash: nStats.maxJumpHemiNoFlash,
    maxJumpFog: nStats.maxJumpFog,
    topHitches: nStats.topHitches.slice(0, 5),
  }));
  await stitchGrid(nTiles, 4, 3, `[${TAG}] 07 Mid-Session N-Key Rain ON -> Heavy -> OFF (maxDt=${nStats.maxDtMs}ms hitches=${nStats.hitchesOver30ms})`, '07_rain_toggle_n.jpg');
  summary.scenarios['07_rain_toggle_n'] = nStats;
}

// ===========================================================================
// PART 3: SAKHIR NIGHT SMOKE + SAKHIR/LUSAIL MAST POOLING & HIGH-SPEED STRIP
// ===========================================================================
if (want('night')) {
  // --- 08: Sakhir Night Floodlit Smoke + Sakhir Pooling ---
  await loadDrive('circuit=sakhir&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0', true);

  console.log('\n=== 08_night_smoke (Sakhir Floodlights) ===');
  const nightSmokeTiles = [];
  const nightSmokeLog = [];
  // Row 1: 255 km/h lock-up chase (2 frames) + tcam (1 frame)
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.parkRivalsFar(320);
    window.__audit.placePlayer(320, 0, 255, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('chase');
  });
  for (const [dt, tag] of [[0.45, 'night lock chase 0.45s'], [0.45, 'night lock chase 0.90s']]) {
    const m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: 0, throttle: 0, brake: 1.0 });
      return window.__audit.readMetrics();
    }, dt);
    nightSmokeLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h lk ${m.lock} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    nightSmokeTiles.push(await captureTile(lbl));
  }
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.placePlayer(320, 0, 255, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('tcam');
  });
  {
    const m = await page.evaluate(() => {
      window.__audit.stepSim(0.65, { steer: 0, throttle: 0, brake: 1.0 });
      return window.__audit.readMetrics();
    });
    nightSmokeLog.push({ tag: 'night lock tcam 0.65s', ...m });
    const lbl = `night lock tcam 0.65s | ${m.kmh}km/h lk ${m.lock} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    nightSmokeTiles.push(await captureTile(lbl));
  }
  // Row 2: TC-off wheelspin launch (2 frames) + R-reset clean launch at night (1 frame)
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.placePlayer(320, 0, 0, 0, { steering: 0, braking: 0, traction: 0 });
    d.view.setCamera('chase');
  });
  for (const [dt, tag] of [[0.45, 'night TC0 spin 0.45s'], [0.55, 'night TC0 spin 1.00s']]) {
    const m = await page.evaluate((s) => {
      window.__audit.stepSim(s, { steer: 0, throttle: 1.0, brake: 0 });
      return window.__audit.readMetrics();
    }, dt);
    nightSmokeLog.push({ tag, ...m });
    const lbl = `${tag} | ${m.kmh}km/h vSp ${m.vSpinMax} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    nightSmokeTiles.push(await captureTile(lbl));
  }
  // R-reset clean launch at night with default TC
  await page.evaluate(() => {
    const d = window.__drive, w = d.world;
    window.__audit.placePlayer(320, 0, 150, 0, { steering: 0.4, braking: 0.5, traction: 0.6 });
    w.resetPlayer();
    for (const e of w.drain()) d.view.event(e);
    d.view.setCamera('chase');
  });
  {
    const m = await page.evaluate(() => {
      window.__audit.stepSim(0.55, { steer: 0, throttle: 1.0, brake: 0 });
      return window.__audit.readMetrics();
    });
    nightSmokeLog.push({ tag: 'night R-reset defTC', ...m });
    const lbl = `night R-reset defTC | ${m.kmh}km/h vSp ${m.vSpinMax} | puffs ${m.puffs}`;
    console.log(' ', lbl);
    nightSmokeTiles.push(await captureTile(lbl));
  }
  await stitchGrid(nightSmokeTiles, 3, 2, `[${TAG}] 08 Night Floodlit Smoke (Sakhir): Lock-up, Wheelspin & R-Reset`, '08_night_smoke.jpg');
  summary.scenarios['08_night_smoke'] = nightSmokeLog;

  // --- 09: Sakhir & Lusail Straight Pooling + High-Speed 300 km/h Flicker Check ---
  console.log('\n=== 09_sakhir_lusail_pool ===');
  const poolTiles = [];
  const poolLog = [];
  // Sakhir: main straight tcam static + 300 km/h 3-step fast-motion strip (0.06s = ~5m/step across 36m mast cycle)
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.parkRivalsFar(280);
    window.__audit.placePlayer(280, 0, 300, 0, { steering: 0.4, braking: 0.5, traction: 0.6 });
    d.view.setCamera('tcam');
    d.view.update(1 / 60, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });
    d.view.render();
  });
  for (let i = 0; i < 4; i++) {
    if (i > 0) {
      await page.evaluate(() => window.__audit.stepSim(0.06, { steer: 0, throttle: 1.0, brake: 0 }));
    }
    const info = await page.evaluate(() => {
      const b = window.__drive.world.body;
      return { s: +b.s.toFixed(1), kmh: Math.round(b.speed * 3.6) };
    });
    const lbl = `Sakhir tcam s=${info.s}m (${info.kmh}km/h) f${i}`;
    console.log(' ', lbl);
    poolLog.push({ circuit: 'sakhir', ...info });
    poolTiles.push(await captureTile(lbl));
  }

  // Load Lusail for bottom row
  await loadDrive('circuit=lusail&mode=race&cam=tcam&grid=12&diff=80&auto=0&rain=0&go=1&quality=high&governor=0&hud=0', true);
  await page.evaluate(() => {
    const d = window.__drive;
    window.__audit.parkRivalsFar(460);
    window.__audit.placePlayer(460, 0, 300, 0, { steering: 0.4, braking: 0.5, traction: 0.6 });
    d.view.setCamera('tcam');
  });
  for (let i = 0; i < 4; i++) {
    if (i > 0) {
      await page.evaluate(() => window.__audit.stepSim(0.06, { steer: 0, throttle: 1.0, brake: 0 }));
    }
    const info = await page.evaluate(() => {
      const b = window.__drive.world.body;
      return { s: +b.s.toFixed(1), kmh: Math.round(b.speed * 3.6) };
    });
    const lbl = `Lusail tcam s=${info.s}m (${info.kmh}km/h) f${i}`;
    console.log(' ', lbl);
    poolLog.push({ circuit: 'lusail', ...info });
    poolTiles.push(await captureTile(lbl));
  }
  await stitchGrid(poolTiles, 4, 2, `[${TAG}] 09 Sakhir (Top) & Lusail (Bottom) Night Straight Pooling @ 300 km/h`, '09_sakhir_lusail_pool.jpg');
  summary.scenarios['09_sakhir_lusail_pool'] = poolLog;
}

// ===========================================================================
// PART 4: NIGHT STORM FOG + WET ROAD DIAGNOSTIC (Las Vegas & Sakhir rain=0.95)
// ===========================================================================
if (want('night_storm')) {
  console.log('\n=== 10_night_storm_diag (Las Vegas & Sakhir rain=0.95) ===');
  const nsTiles = [];
  const nsLog = [];
  for (const [cid, sPos] of [['las-vegas', 650], ['sakhir', 150]]) {
    await loadDrive(`circuit=${cid}&mode=race&cam=chase&grid=12&diff=80&auto=0&rain=0.95&go=1&quality=high&governor=0&hud=0`, true);
    await page.evaluate((s) => {
      const d = window.__drive;
      window.__audit.parkRivalsFar(s);
      window.__audit.placePlayer(s, 0, 165, 0, { steering: 0.4, braking: 0.5, traction: 0.6 });
      d.view.setCamera('chase');
      window.__audit.stepSim(0.35, { steer: 0, throttle: 0.5, brake: 0 });
    }, sPos);
    const diag = await page.evaluate(() => {
      const d = window.__drive, sc = d.view.scene, sky = d.view.look && d.view.look.sky;
      let gnd = null;
      sc.traverse((o) => {
        if (!gnd && o.material && o.material.userData && o.material.userData.roadUpgraded) gnd = o.material;
      });
      const u = gnd && gnd.userData && gnd.userData.uniforms;
      const c2a = (c) => c ? [+c.r.toFixed(4), +c.g.toFixed(4), +c.b.toFixed(4)] : null;
      return {
        preset: sky ? sky.preset : null,
        nightFactor: sky ? +sky.nightFactor.toFixed(3) : null,
        storm: sky ? +sky.rainStorm.toFixed(3) : null,
        sceneFog: c2a(sc && sc.fog && sc.fog.color),
        skyFog: c2a(sky && sky.fog && sky.fog.color),
        fogNearFar: sc && sc.fog ? [Math.round(sc.fog.near), Math.round(sc.fog.far)] : null,
        uSkyHoriz: c2a(u && u.uSkyHoriz && u.uSkyHoriz.value),
        uSkyZenith: c2a(u && u.uSkyZenith && u.uSkyZenith.value),
        uPool: u && u.uPool ? +u.uPool.value.toFixed(3) : null,
        uMirrorOn: u && u.uMirrorOn ? +u.uMirrorOn.value.toFixed(3) : null,
        uFallbackOn: u && u.uFallbackOn ? +u.uFallbackOn.value.toFixed(3) : null,
        uWetLampCount: u && u.uWetLampCount ? u.uWetLampCount.value : null,
        uProbeInv: u && u.uProbeInv ? +u.uProbeInv.value.toFixed(3) : null,
        envMapI: gnd ? +gnd.envMapIntensity.toFixed(3) : null,
        flash: d.view.weather ? +d.view.weather.state.lightningFlash.toFixed(3) : 0,
      };
    });
    console.log(`  [${cid} normal]`, JSON.stringify(diag));
    nsLog.push({ cid, mode: 'normal', ...diag });
    nsTiles.push(await captureTile(`${cid} LIVE | lamps=${diag.uWetLampCount} mir=${diag.uMirrorOn} fog=${diag.sceneFog}`));

    // Panel 2: uWetLampCount = 0 (isolate road.js evalWetLightStreaks)
    const noLampInfo = await page.evaluate(() => {
      const d = window.__drive, sc = d.view.scene;
      let gnd = null;
      sc.traverse((o) => { if (!gnd && o.material && o.material.userData && o.material.userData.roadUpgraded) gnd = o.material; });
      const u = gnd && gnd.userData && gnd.userData.uniforms;
      const prev = u ? u.uWetLampCount.value : 0;
      if (u) u.uWetLampCount.value = 0;
      d.view.render();
      if (u) u.uWetLampCount.value = prev;
      return { prev };
    });
    nsTiles.push(await captureTile(`${cid} uWetLampCount=0 (was ${noLampInfo.prev})`));

    // Panel 3: uWetLampCount = 0 AND uFallbackOn = 0 (pure planar mirror)
    await page.evaluate(() => {
      const d = window.__drive, sc = d.view.scene;
      let gnd = null;
      sc.traverse((o) => { if (!gnd && o.material && o.material.userData && o.material.userData.roadUpgraded) gnd = o.material; });
      const u = gnd && gnd.userData && gnd.userData.uniforms;
      const pL = u ? u.uWetLampCount.value : 0, pF = u ? u.uFallbackOn.value : 1;
      if (u) { u.uWetLampCount.value = 0; u.uFallbackOn.value = 0; }
      d.view.render();
      if (u) { u.uWetLampCount.value = pL; u.uFallbackOn.value = pF; }
    });
    nsTiles.push(await captureTile(`${cid} pure planar mirror (no lamps, no env fallback)`));

    // Panel 4: forced lightning flash (flash=0.9) to verify fixed skyline fog!
    const flashInfo = await page.evaluate(() => {
      const d = window.__drive, sc = d.view.scene, w = d.view.weather;
      const c2a = (c) => c ? [+c.r.toFixed(4), +c.g.toFixed(4), +c.b.toFixed(4)] : null;
      if (w && w.lightning && typeof w.lightning.trigger === 'function') w.lightning.trigger(0, 900);
      window.__audit.stepSim(1 / 60, { steer: 0, throttle: 0.5, brake: 0 });
      return { fog: c2a(sc && sc.fog && sc.fog.color), flash: w ? +w.state.lightningFlash.toFixed(3) : 0 };
    });
    console.log(`  [${cid} flash]`, JSON.stringify(flashInfo));
    nsTiles.push(await captureTile(`${cid} lightning flash=${flashInfo.flash} | fog=${flashInfo.fog}`));
  }
  await stitchGrid(nsTiles, 4, 2, `[${TAG}] 10 Night Storm Diagnostic: Live | NoLamps | PureMirror | LightningFlash`, '10_night_storm_diag.jpg');
  summary.scenarios['10_night_storm_diag'] = nsLog;
}

summary.errors = errors;
summary.warnings = warnings;
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`\nDone [${TAG}]. Errors: ${errors.length}, Warnings: ${warnings.length}`);
for (const e of errors) console.log('  ' + e);
for (const w of warnings) console.log('  ' + w);
await browser.close();
server.close();
