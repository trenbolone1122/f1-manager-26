// Deterministic multi-scenario wet-weather spray capture tool for js/drive/look/spray.js.
// Runs ONE browser launch to capture all required Spa rain=0.8 + Marina Bay night rain=0.8
// 6-frame motion strips, HERO frames, speed ladder (100/200/300 km/h), real 22-car wet start,
// and low/med/high tier zero-warning verification.
//
// Usage:
//   node dev/sky-spray-strip.mjs --out out/sky/spray-pass1 --tag SPRAY_V2
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/sky/spray-pass1'));
const TAG = arg('tag', 'SPRAY_V2');
const ONLY_RAW = arg('only', '');
const ONLY = ONLY_RAW ? new Set(ONLY_RAW.split(',').map((s) => s.trim()).filter(Boolean)) : null;
const want = (id) => !ONLY || ONLY.has(id);
fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'application/ktx2', '.wasm': 'application/wasm',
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

async function loadCircuit(circuit, { rain = 0.8, grid = 14, cam = 'chase', quality = 'high' } = {}) {
  const url = `http://127.0.0.1:${PORT}/drive.html?circuit=${circuit}&mode=race&cam=${cam}&grid=${grid}&diff=80&auto=0&rain=${rain}&go=1&quality=${quality}&governor=0&hud=0`;
  console.log(`Loading ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 400; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
    if (st.running) break;
    if (st.err) throw new Error('start error: ' + st.err);
    await page.waitForTimeout(250);
  }

  // Install deterministic stepping & spray capture helpers
  await page.evaluate((targetRain) => {
    const d = window.__drive;
    d.freeze = true;
    d.auto = false;
    if (d.raf) cancelAnimationFrame(d.raf);
    d.raf = 0;

    // Ensure full wet track moisture at targetRain immediately (standing water on racing line)
    if (d.world && d.world.weather) {
      d.world.weather.rain = targetRain;
      d.world.weather.wet = Math.min(1.0, Math.max(d.world.weather.wet || 0, targetRain * 1.05));
      d.world.weather.line = Math.min(1.0, Math.max(d.world.weather.line || 0, targetRain * 0.96));
    }

    window.__sprayHelpers = {
      setWetness(rain, wet, line) {
        const ww = d.world.weather;
        ww.rain = rain;
        ww.wet = wet;
        ww.line = line;
      },
      parkRivalsFar(baseS) {
        const w = d.world;
        const p = w.path;
        const rivals = w.cars.filter((c) => !c.isPlayer);
        for (let i = 0; i < rivals.length; i++) {
          const r = rivals[i];
          const sw = p.wrap(baseS + 2200 + i * 45);
          const pt = p.at(sw);
          r.s = sw; r.d = 0;
          r.x = pt.x; r.y = pt.y; r.z = pt.z;
          r.h = pt.h; r.yaw = pt.h;
          r.v = 0; r.speed = 0; r.vx = 0; r.vz = 0;
          r.brake = 0; r.throttle = 0;
          r._teleported = true;
          if (r.ai) r.ai.react = w.raceTime + 999;
        }
        if (w.rapier) w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
      },
      placeRivalPack(specs) {
        // specs: [{ s, d, kmh }]
        const w = d.world;
        const p = w.path;
        const rivals = w.cars.filter((c) => !c.isPlayer);
        for (let i = 0; i < rivals.length; i++) {
          const r = rivals[i];
          const sp = specs[i];
          const sw = sp ? p.wrap(sp.s) : p.wrap((specs[0] ? specs[0].s : 1500) + 2400 + i * 45);
          const dd = sp ? sp.d : 0;
          const vMs = sp ? sp.kmh / 3.6 : 0;
          const pt = p.at(sw);
          r.s = sw; r.d = dd;
          r.x = pt.x + pt.nx * dd; r.y = pt.y; r.z = pt.z + pt.nz * dd;
          r.h = pt.h; r.yaw = pt.h;
          r.v = vMs; r.speed = vMs;
          r.vx = Math.sin(pt.h) * vMs; r.vz = Math.cos(pt.h) * vMs;
          r.brake = 0; r.throttle = sp ? 0.85 : 0;
          r._teleported = true;
          if (r.ai) r.ai.react = sp ? 0 : (w.raceTime + 999);
        }
        if (w.rapier) w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
      },
      holdCarsSteady(playerSpec, rivalSpecs, dt) {
        // Keep exact target speed along straightaway (prevents wet wheelspin/braking drift on speed ladder & follow shots)
        const w = d.world;
        const p = w.path;
        const b = w.body;
        if (playerSpec) {
          const vMs = playerSpec.kmh / 3.6;
          playerSpec.s = p.wrap(playerSpec.s + vMs * dt);
          b.place(playerSpec.s, playerSpec.d, vMs, 0);
        }
        if (rivalSpecs && rivalSpecs.length) {
          const rivals = w.cars.filter((c) => !c.isPlayer);
          for (let i = 0; i < rivalSpecs.length && i < rivals.length; i++) {
            const sp = rivalSpecs[i];
            const r = rivals[i];
            const vMs = sp.kmh / 3.6;
            sp.s = p.wrap(sp.s + vMs * dt);
            const pt = p.at(sp.s);
            r.s = sp.s; r.d = sp.d;
            r.x = pt.x + pt.nx * sp.d; r.y = pt.y; r.z = pt.z + pt.nz * sp.d;
            r.h = pt.h; r.yaw = pt.h;
            r.v = vMs; r.speed = vMs;
            r.vx = Math.sin(pt.h) * vMs; r.vz = Math.cos(pt.h) * vMs;
          }
        }
      },
      ensureRacing() {
        const w = d.world;
        while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
        w.drain();
      },
      resetPlayer(s, dd, kmh, cam = 'chase') {
        const w = d.world;
        this.ensureRacing();
        const b = w.body;
        b.damage = 0;
        b.place(s, dd, kmh / 3.6, 0);
        if (w.rapier) {
          w.rapier.syncSpatialWindow(b.x, b.z, true);
          w.rapier.syncAiBeforeStep(w.cars, b, 1 / 120);
        }
        d.view.event({ type: 'reset' });
        d.view.setFreeCam(null);
        d.view.setCamera(cam);
        for (let k = 0; k < 24; k++) d.view.update(1 / 30, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });
      },
      readMetrics() {
        const w = d.world;
        const b = w.body;
        const ws = (d.view.weather && d.view.weather.stats) ? d.view.weather.stats : {};
        const wst = (d.view.weather && d.view.weather.state) ? d.view.weather.state : {};
        return {
          cars: w.cars.length,
          phase: w.phase,
          s: +b.s.toFixed(1),
          kmh: +(b.speed * 3.6).toFixed(0),
          rain: +(wst.rain || 0).toFixed(2),
          wet: +(wst.wet || 0).toFixed(2),
          line: +(wst.line || 0).toFixed(2),
          spray: ws.spray || 0,
          sprayCpuMs: ws.sprayCpuMs != null ? ws.sprayCpuMs : null,
          rainCpuMs: ws.rainCpuMs != null ? ws.rainCpuMs : null,
          cam: d.view.camera,
        };
      },
    };
  }, rain);
}

async function stitchStrip(frames, title, outPath) {
  const b64s = frames.map((f) => 'data:image/png;base64,' + f.buf.toString('base64'));
  const labels = frames.map((f) => f.label);
  const stripB64 = await page.evaluate(async ({ b64s, labels, title }) => {
    const imgs = await Promise.all(b64s.map((src) => new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = rej;
      im.src = src;
    })));
    const cols = 3, rows = Math.ceil(imgs.length / cols);
    const tw = 640, th = 360, capH = 26, hdrH = 38;
    const cv = document.createElement('canvas');
    cv.width = cols * tw;
    cv.height = hdrH + rows * (th + capH);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0c0e13';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#edf2fa';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText(title, 14, 25);
    for (let i = 0; i < imgs.length; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      const x = col * tw, y = hdrH + row * (th + capH);
      ctx.drawImage(imgs[i], x, y, tw, th);
      ctx.fillStyle = '#151923';
      ctx.fillRect(x, y + th, tw, capH);
      ctx.fillStyle = '#d4deec';
      ctx.font = '13px monospace';
      ctx.fillText(labels[i], x + 8, y + th + 17);
    }
    return cv.toDataURL('image/png').split(',')[1];
  }, { b64s, labels, title });
  fs.writeFileSync(outPath, Buffer.from(stripB64, 'base64'));
}

async function snap(label) {
  const buf = await page.screenshot({ type: 'png' });
  return { buf, label };
}

const summary = { tag: TAG, scenarios: {}, errors, warnings };

// ============================================================================
// PART A: SPA-FRANCORCHAMPS (rain = 0.8) — ONE page load for scenarios 01..06 + tier check
// ============================================================================
const needSpa = ['06_spa_wet_start_22cars', '01_spa_follow_cockpit', '02_spa_follow_chase', '03_spa_speed_100', '04_spa_speed_200', '05_spa_speed_300', '08_tier_warning_check'].some(want);

if (needSpa) {
  await loadCircuit('spa', { rain: 0.8, grid: 14, cam: 'chase', quality: 'high' });

  // --------------------------------------------------------------------------
  // 06: REAL 22-CAR WET RACE START (run FIRST while grid is untouched on grid!)
  // --------------------------------------------------------------------------
  if (want('06_spa_wet_start_22cars')) {
    console.log('[06] Real 22-car wet race start at Spa (rain 0.8)...');
    const frames = [];
    // Advance cleanly through start lights until race goes green (phase === 'racing')
    await page.evaluate(() => {
      const d = window.__drive;
      d.view.setFreeCam(null);
      d.view.setCamera('chase');
      window.__sprayHelpers.setWetness(0.8, 0.86, 0.82);
      while (d.world.phase !== 'racing') {
        d.world.step(1 / 60, { steer: 0, throttle: 0.4, brake: 0 });
        d.world.drain();
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.4, brake: 0 } });
      }
    });
    // Capture 6 moments from standing launch through acceleration past 80 -> 210+ km/h with clean AI race start
    const times = [0.8, 2.0, 3.3, 4.8, 6.4, 8.2];
    let prevT = 0;
    for (let fi = 0; fi < times.length; fi++) {
      const dtRun = times[fi] - prevT;
      prevT = times[fi];
      const m = await page.evaluate((secs) => {
        const d = window.__drive;
        const w = d.world;
        const steps = Math.max(1, Math.round(secs * 60));
        for (let i = 0; i < steps; i++) {
          const ctl = w.autoControls(0.94);
          w.step(1 / 60, ctl);
          for (const e of w.drain()) d.view.event(e);
          d.view.update(1 / 60, { paused: false, ctl });
        }
        d.view.render();
        return window.__sprayHelpers.readMetrics();
      }, dtRun);
      frames.push(await snap(`t=${times[fi].toFixed(1)}s | ${m.kmh}km/h | ${m.cars} cars | spray ${m.spray} (${m.sprayCpuMs}ms)`));
      if (fi === 4) fs.writeFileSync(path.join(OUT, 'HERO_06_spa_wet_start_22cars.png'), frames[fi].buf);
    }
    await stitchStrip(frames, `[${TAG}] Spa Rain 0.8 - Real 22-Car Wet Race Start (Chase P14)`, path.join(OUT, 'STRIP_06_spa_wet_start_22cars.png'));
    summary.scenarios['06_spa_wet_start_22cars'] = frames.map((f) => f.label);
  }

  // Helper for Kemmel Straight 250 km/h rival-following shots (cockpit & chase)
  async function runFollowShot(id, camName, title) {
    console.log(`[${id}] Spa Rain 0.8 following rival at 250 km/h (${camName})...`);
    const frames = [];
    const times = [0.25, 0.55, 0.90, 1.25, 1.60, 1.95];
    // Place rival 17m directly ahead + second rival 38m ahead slightly offset, both rolling 250 km/h down Kemmel Straight
    await page.evaluate(({ camName }) => {
      const d = window.__drive;
      const h = window.__sprayHelpers;
      h.setWetness(0.8, 0.88, 0.84);
      h.resetPlayer(1440, 0.0, 250, camName);
      window.__followState = {
        player: { s: 1440, d: 0.0, kmh: 250 },
        rivals: [
          { s: 1457, d: 0.65, kmh: 250 },
          { s: 1479, d: -1.4, kmh: 250 },
        ],
      };
      h.placeRivalPack(window.__followState.rivals);
      // Warm up spray wake for 1.8s at 250 km/h so hanging cloud & rooster tail are fully developed before frame 1
      for (let i = 0; i < 108; i++) {
        h.holdCarsSteady(window.__followState.player, window.__followState.rivals, 1 / 60);
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.85, brake: 0 } });
      }
    }, { camName });

    let prevT = 0;
    for (let fi = 0; fi < times.length; fi++) {
      const dtRun = times[fi] - prevT;
      prevT = times[fi];
      const m = await page.evaluate((secs) => {
        const d = window.__drive;
        const h = window.__sprayHelpers;
        const st = window.__followState;
        const steps = Math.max(1, Math.round(secs * 60));
        for (let i = 0; i < steps; i++) {
          h.holdCarsSteady(st.player, st.rivals, 1 / 60);
          d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.85, brake: 0 } });
        }
        d.view.render();
        return h.readMetrics();
      }, dtRun);
      frames.push(await snap(`t=${times[fi].toFixed(2)}s | ${m.kmh}km/h | gap 17m | spray ${m.spray} (${m.sprayCpuMs}ms)`));
      if (fi === 3) fs.writeFileSync(path.join(OUT, `HERO_${id}.png`), frames[fi].buf);
    }
    await stitchStrip(frames, `[${TAG}] ${title}`, path.join(OUT, `STRIP_${id}.png`));
    summary.scenarios[id] = frames.map((f) => f.label);
  }

  if (want('01_spa_follow_cockpit')) {
    await runFollowShot('01_spa_follow_cockpit', 'cockpit', 'Spa Rain 0.8 - Following Rival at 250 km/h (Cockpit View)');
  }
  if (want('02_spa_follow_chase')) {
    await runFollowShot('02_spa_follow_chase', 'chase', 'Spa Rain 0.8 - Following Rival at 250 km/h (Chase View)');
  }

  // Helper for Trackside speed ladder (100 / 200 / 300 km/h) on Kemmel Straight
  async function runSpeedTrackside(id, kmh) {
    console.log(`[${id}] Spa Rain 0.8 trackside solo pass at ${kmh} km/h...`);
    const frames = [];
    // Identical 6 spatial checkpoints relative to fixed world trackside camera at camS = 1760
    // so 100, 200, and 300 km/h compare directly side-by-side at matching broadcast framing
    const vMs = kmh / 3.6;
    const camS = 1760;
    const checkpoints = [-28, -14, -2, 10, 24, 40];
    const warmSec = 1.6;
    const initS = camS + checkpoints[0] - vMs * warmSec;

    await page.evaluate(({ initS, camS, kmh, warmSec }) => {
      const d = window.__drive;
      const h = window.__sprayHelpers;
      h.setWetness(0.8, 0.88, 0.84);
      h.parkRivalsFar(initS);
      h.resetPlayer(initS, 0, kmh, 'chase');
      const p = d.world.path;
      const cPt = p.at(p.wrap(camS));
      // Trackside photographer height right off tarmac edge (inside barriers & treeline)
      const camPos = { x: cPt.x + cPt.nx * 7.8, y: cPt.y + 2.05, z: cPt.z + cPt.nz * 7.8 };
      const camLook = [d.world.body.x, d.world.body.y + 0.90, d.world.body.z];
      // Set free camera ONCE with mutable camLook array so panning does not re-trigger camCut each frame
      d.view.setFreeCam({
        frame: 'world',
        near: false,
        pos: [camPos.x, camPos.y, camPos.z],
        look: camLook,
        fov: 42,
      });
      window.__speedState = {
        player: { s: initS, d: 0.0, kmh },
        camPos,
        camLook,
      };
      const warmSteps = Math.round(warmSec * 60);
      for (let i = 0; i < warmSteps; i++) {
        h.holdCarsSteady(window.__speedState.player, null, 1 / 60);
        const b = d.world.body;
        const hd = Number.isFinite(b.h) ? b.h : p.at(p.wrap(window.__speedState.player.s)).h;
        const fx = Math.sin(hd), fz = Math.cos(hd);
        camLook[0] = b.x - fx * 2.4;
        camLook[1] = b.y + 0.90;
        camLook[2] = b.z - fz * 2.4;
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.8, brake: 0 } });
      }
    }, { initS, camS, kmh, warmSec });

    let prevDs = checkpoints[0];
    for (let fi = 0; fi < checkpoints.length; fi++) {
      const ds = checkpoints[fi] - prevDs;
      prevDs = checkpoints[fi];
      const dtRun = fi === 0 ? (1 / 60) : Math.max(1 / 60, ds / vMs);
      const m = await page.evaluate((secs) => {
        const d = window.__drive;
        const h = window.__sprayHelpers;
        const st = window.__speedState;
        const p = d.world.path;
        const steps = Math.max(1, Math.round(secs * 60));
        const sub = secs / steps;
        for (let i = 0; i < steps; i++) {
          h.holdCarsSteady(st.player, null, sub);
          const b = d.world.body;
          const hd = Number.isFinite(b.h) ? b.h : p.at(p.wrap(st.player.s)).h;
          const fx = Math.sin(hd), fz = Math.cos(hd);
          st.camLook[0] = b.x - fx * 2.4;
          st.camLook[1] = b.y + 0.90;
          st.camLook[2] = b.z - fz * 2.4;
          d.view.update(sub, { paused: false, ctl: { steer: 0, throttle: 0.8, brake: 0 } });
        }
        d.view.render();
        return h.readMetrics();
      }, dtRun);
      const rel = checkpoints[fi] >= 0 ? `+${checkpoints[fi]}m` : `${checkpoints[fi]}m`;
      frames.push(await snap(`pos ${rel} | ${m.kmh}km/h | wet ${m.wet} | spray ${m.spray} (${m.sprayCpuMs}ms)`));
      if (fi === 3) fs.writeFileSync(path.join(OUT, `HERO_${id}.png`), frames[fi].buf);
    }
    await stitchStrip(frames, `[${TAG}] Spa Rain 0.8 - Trackside Broadcast at ${kmh} km/h`, path.join(OUT, `STRIP_${id}.png`));
    summary.scenarios[id] = frames.map((f) => f.label);
  }

  if (want('03_spa_speed_100')) await runSpeedTrackside('03_spa_speed_100', 100);
  if (want('04_spa_speed_200')) await runSpeedTrackside('04_spa_speed_200', 200);
  if (want('05_spa_speed_300')) await runSpeedTrackside('05_spa_speed_300', 300);

  // --------------------------------------------------------------------------
  // 08: Quality tier switch warning check (low -> med -> high during active spray)
  // --------------------------------------------------------------------------
  if (want('08_tier_warning_check')) {
    console.log('[08] Checking low / med / high quality switches for 0 warnings/errors...');
    const tierRes = await page.evaluate(() => {
      const d = window.__drive;
      const h = window.__sprayHelpers;
      const out = {};
      d.view.setFreeCam(null);
      d.view.setCamera('chase');
      for (const q of ['low', 'med', 'high', 'ultra']) {
        d.view.setQuality(q);
        for (let i = 0; i < 18; i++) {
          h.holdCarsSteady({ s: 1620 + i * 1.1, d: 0, kmh: 240 }, [{ s: 1640 + i * 1.1, d: 0.2, kmh: 240 }], 1 / 60);
          d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.8, brake: 0 } });
          d.view.render();
        }
        out[q] = h.readMetrics();
      }
      return out;
    });
    summary.scenarios['08_tier_warning_check'] = tierRes;
  }
}

// ============================================================================
// PART B: MARINA BAY NIGHT CIRCUIT IN RAIN (rain = 0.8) — same browser launch!
// ============================================================================
if (want('07_night_rain_marina_bay')) {
  await loadCircuit('marina-bay', { rain: 0.8, grid: 14, cam: 'chase', quality: 'high' });
  console.log('[07] Marina Bay Night Circuit in Rain 0.8 (floodlights + rain lights in mist)...');
  const frames = [];
  const times = [0.25, 0.55, 0.90, 1.25, 1.60, 1.95];

  await page.evaluate(() => {
    const d = window.__drive;
    const h = window.__sprayHelpers;
    h.setWetness(0.8, 0.88, 0.84);
    // Raffles Boulevard floodlit straight: s = 1038..1684
    h.resetPlayer(1120, 0.0, 235, 'chase');
    window.__nightState = {
      player: { s: 1120, d: 0.0, kmh: 235 },
      rivals: [
        { s: 1138, d: 0.35, kmh: 235 },
        { s: 1158, d: -1.4, kmh: 235 },
        { s: 1179, d: 1.5, kmh: 235 },
      ],
    };
    h.placeRivalPack(window.__nightState.rivals);
    for (let i = 0; i < 96; i++) {
      h.holdCarsSteady(window.__nightState.player, window.__nightState.rivals, 1 / 60);
      d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.85, brake: 0 } });
    }
  });

  let prevT = 0;
  for (let fi = 0; fi < times.length; fi++) {
    const dtRun = times[fi] - prevT;
    prevT = times[fi];
    const m = await page.evaluate((secs) => {
      const d = window.__drive;
      const h = window.__sprayHelpers;
      const st = window.__nightState;
      const steps = Math.max(1, Math.round(secs * 60));
      for (let i = 0; i < steps; i++) {
        h.holdCarsSteady(st.player, st.rivals, 1 / 60);
        d.view.update(1 / 60, { paused: false, ctl: { steer: 0, throttle: 0.85, brake: 0 } });
      }
      d.view.render();
      return h.readMetrics();
    }, dtRun);
    frames.push(await snap(`t=${times[fi].toFixed(2)}s | ${m.kmh}km/h | Singapore Night | spray ${m.spray} (${m.sprayCpuMs}ms)`));
    if (fi === 3) fs.writeFileSync(path.join(OUT, 'HERO_07_night_rain_marina_bay.png'), frames[fi].buf);
  }
  await stitchStrip(frames, `[${TAG}] Marina Bay Night Rain 0.8 - Floodlights & Crimson Rain Lights in Spray`, path.join(OUT, 'STRIP_07_night_rain_marina_bay.png'));
  summary.scenarios['07_night_rain_marina_bay'] = frames.map((f) => f.label);
}

fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`Done -> ${OUT} | errors=${errors.length} warnings=${warnings.length}`);
if (errors.length) console.log('ERRORS:', errors);
if (warnings.length) console.log('WARNINGS:', warnings);

await browser.close();
server.close();
process.exit(errors.length > 0 ? 1 : 0);
