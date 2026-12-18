// Dev capture tool: reproduces the worst crashes from the 320-crash Spa matrix inside the real WebGL game
// in ONE browser launch and captures frames every 0.1 s (0.0 s .. 1.0 s) plus a contact strip PNG per case.
// Usage: node tools/crash-strip.mjs --out out/physics/worst_crashes [--meta /tmp/worst_crashes.json]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/physics/worst_crashes'));
fs.mkdirSync(OUT, { recursive: true });

const metaPath = arg('meta', '');
let cases = null;
if (metaPath && fs.existsSync(metaPath)) {
  const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  if (Array.isArray(m.top3) && m.top3.length >= 3) {
    cases = m.top3.slice(0, 3);
    if (m.worstGain && !cases.some((c) => c.id === m.worstGain.id)) cases.push(m.worstGain);
  }
}
if (!cases) {
  // Exact top 3 worst distinct cases (+ worst 3-car pile-up) from seeded 320-crash Spa matrix
  cases = [
    { id: 315, kind: 'kerb_landing_2w', s: 6742.256194868045, d: -5.996180070973932, side: -1, yawOff: 0.038756701424717904, dropRollRad: 0.1172077049757354, speedKmh: 286.33252921502196, steer: 0 },
    { id: 89, kind: 'kerb_speed', s: 6762.7405270838535, d: 6.426823147091229, side: 1, yawOff: 0.0226751996204257, speedKmh: 267.57152583432054, steer: 0 },
    { id: 26, kind: 'wall_headon', s: 1093.0076941233128, d: 29.894682894110616, side: 1, yawOff: 0.8583060674834997, speedKmh: 278.4353190537903, steer: 0 },
    { id: 285, kind: 'pileup_3car', s: 2025.2054262440652, d: 0, rivalD: 0.3800994437187911, rivalD2: -0.18152643456123774, gap: 19.347463559770564, yawOff: -0.015376227628439668, speedKmh: 304.81793009483766, rivalSpdKmh: 14.594849854341444, steer: 0 },
  ];
}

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
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[error] ${m.text()}`.slice(0, 300)); });
page.on('pageerror', (e) => errors.push('[pageerror] ' + String(e && e.stack || e).slice(0, 400)));

const url = `http://127.0.0.1:${server.address().port}/drive.html?circuit=spa&mode=race&cam=chase&auto=0&rain=0&go=1&quality=high`;
await page.goto(url, { waitUntil: 'domcontentloaded' });
for (let k = 0; k < 300; k++) {
  const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
  if (st.running) break;
  if (st.err) throw new Error('start error: ' + st.err);
  await page.waitForTimeout(300);
}

// Freeze automatic rAF simulation and advance past grid lights deterministically
await page.evaluate(() => {
  const d = window.__drive;
  d.freeze = true;
  d.auto = false;
  const w = d.world;
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  w.drain();
});

const report = [];
for (let ci = 0; ci < cases.length; ci++) {
  const spec = cases[ci];
  const label = `c${ci + 1}_${spec.kind}_${Math.round(spec.speedKmh)}kmh`;
  console.log(`\n=== Case ${ci + 1}/${cases.length}: ${label} (seed #${spec.id}) ===`);

  await page.evaluate((sp) => {
    const d = window.__drive;
    const w = d.world;
    const p = w.path;
    const spaLen = p.length;
    const v0 = sp.speedKmh / 3.6;

    function placeRival(rival, s, dd, v = 0, hOff = 0) {
      const sw = p.wrap(s);
      const pt = p.at(sw);
      rival.s = sw;
      rival.d = dd;
      rival.x = pt.x + pt.nx * dd;
      rival.y = pt.y;
      rival.z = pt.z + pt.nz * dd;
      rival.h = pt.h + hOff;
      rival.yaw = rival.h;
      rival.v = v;
      rival.speed = v;
      rival.vx = Math.sin(rival.h) * v;
      rival.vz = Math.cos(rival.h) * v;
      rival.dRate = 0;
      rival._inRecoil = false;
      rival._teleported = true;
      if (rival.ai) { rival.ai.stuckT = 0; rival.ai.pass = null; rival.ai.dv = 0; rival.ai.offRate = 0; rival.ai.react = w.raceTime + 60; }
    }

    w.body.damage = 0;
    w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageBody = 0;
    w.body.damageWheels.fill(0);
    w.body.detachedParts.length = 0;
    const pRec = w.rapier.getCarBody(w.body.id);
    if (pRec) {
      w.rapier.resetCarParts(pRec);
      if (pRec.ghostActive) {
        pRec.postResetGhost = 0;
        w.rapier.syncAiBeforeStep([], w.body, 0.01);
      }
    }
    w.rapier.clearDebris();

    const rivals = w.cars.filter((c) => !c.isPlayer);
    const rA = rivals[0], rB = rivals[1];
    const isCar = sp.kind === 'rival_behind' || sp.kind === 'rival_side' || sp.kind === 'rival_ahead' || sp.kind === 'pileup_3car';
    for (let i = 0; i < rivals.length; i++) {
      if (isCar && (i === 0 || (sp.kind === 'pileup_3car' && i === 1))) continue;
      placeRival(rivals[i], (sp.s + 1400 + i * 35) % spaLen, 0, 0);
    }

    w.body.place(sp.s, sp.d, v0, sp.yawOff || 0);
    if (sp.kind === 'pileup_3car') {
      placeRival(rA, (sp.s + sp.gap) % spaLen, sp.rivalD, (sp.rivalSpdKmh || 0) / 3.6);
      placeRival(rB, (sp.s + sp.gap + 6.5) % spaLen, sp.rivalD2, 0);
    } else if (sp.kind === 'rival_behind' || sp.kind === 'rival_side') {
      placeRival(rA, (sp.s + sp.gap) % spaLen, sp.rivalD, (sp.rivalSpdKmh || 0) / 3.6);
    } else if (sp.kind === 'rival_ahead') {
      placeRival(rA, (sp.s + sp.gap) % spaLen, sp.rivalD, (sp.rivalSpdKmh || 0) / 3.6, Math.PI);
    }

    w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
    w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);

    if (sp.kind === 'kerb_landing_2w' && pRec) {
      const t = pRec.rb.translation();
      pRec.rb.setTranslation({ x: t.x, y: t.y + 0.10, z: t.z }, true);
      const tilt = sp.side * sp.dropRollRad;
      const cy = Math.cos(w.body.h * 0.5), sy = Math.sin(w.body.h * 0.5);
      const cr = Math.cos(tilt * 0.5), sr = Math.sin(tilt * 0.5);
      pRec.rb.setRotation({ x: sy * sr, y: sy * cr, z: cy * sr, w: cy * cr }, true);
      w.body.y = t.y + 0.10;
      w.body.roll = tilt;
    }

    // Snap chase camera cleanly onto the newly placed car
    for (let k = 0; k < 25; k++) d.view.update(1 / 30, { paused: true, ctl: { steer: 0, throttle: 0, brake: 0 } });
    d.view.render();
    d.hud.update(0.016, { camera: d.view.camera, paused: false, auto: false });
    window.__stripHits = 0;
    if (window.__stripUnsub) window.__stripUnsub();
    window.__stripUnsub = w.onContact(() => { window.__stripHits++; });
  }, spec);

  const frameFiles = [];
  const frames = [];
  for (let f = 0; f <= 10; f++) {
    const tSec = +(f * 0.1).toFixed(1);
    const st = await page.evaluate(({ doStep, steer }) => {
      const d = window.__drive;
      const w = d.world;
      const pRec = w.rapier.getCarBody(w.body.id);
      let peakLift = 0, peakRoll = 0, peakPitch = 0, peakYaw = 0;
      if (doStep) {
        for (let k = 0; k < 12; k++) {
          w.step(1 / 120, { steer: steer || 0, throttle: 0, brake: 0 });
          const evs = w.drain();
          for (const e of evs) { d.hud.event(e); d.view.event(e); }
          const pt = w.path.at(w.body.s);
          peakLift = Math.max(peakLift, Math.max(0, w.body.y - pt.y));
          peakRoll = Math.max(peakRoll, Math.abs(w.body.roll) * 180 / Math.PI);
          peakPitch = Math.max(peakPitch, Math.abs(w.body.pitch) * 180 / Math.PI);
          peakYaw = Math.max(peakYaw, Math.max(Math.abs(w.body.r), pRec ? Math.abs(pRec.rb.angvel().y) : 0));
        }
        d.view.update(0.1, { paused: false, ctl: { steer: steer || 0, throttle: 0, brake: 0 } });
      } else {
        const pt = w.path.at(w.body.s);
        peakLift = Math.max(0, w.body.y - pt.y);
        peakRoll = Math.abs(w.body.roll) * 180 / Math.PI;
        peakPitch = Math.abs(w.body.pitch) * 180 / Math.PI;
        peakYaw = Math.abs(w.body.r);
      }
      d.view.render();
      d.hud.update(0.1, { camera: d.view.camera, paused: false, auto: false });
      const pt = w.path.at(w.body.s);
      return {
        kmh: +(w.body.speed * 3.6).toFixed(1),
        liftCm: +(Math.max(0, w.body.y - pt.y) * 100).toFixed(1),
        winLiftCm: +(peakLift * 100).toFixed(1),
        rollDeg: +(w.body.roll * 180 / Math.PI).toFixed(1),
        winRollDeg: +peakRoll.toFixed(1),
        pitchDeg: +(w.body.pitch * 180 / Math.PI).toFixed(1),
        winPitchDeg: +peakPitch.toFixed(1),
        yawRadS: +w.body.r.toFixed(2),
        winYawRadS: +peakYaw.toFixed(2),
        dmg: +w.body.damage.toFixed(2),
        hits: window.__stripHits || 0,
      };
    }, { doStep: f > 0, steer: spec.steer || 0 });

    const fname = `${label}_t${String(f).padStart(2, '0')}.png`;
    const fpath = path.join(OUT, fname);
    await page.screenshot({ path: fpath });
    frameFiles.push({ fname, fpath, tSec, st });
    frames.push({ t: tSec, ...st, file: fname });
    console.log(`  t=${tSec.toFixed(1)}s  ${String(st.kmh).padStart(5)} km/h  lift=${String(st.winLiftCm).padStart(4)}cm  roll=${String(st.winRollDeg).padStart(4)}deg  pitch=${String(st.winPitchDeg).padStart(4)}deg  yaw=${st.winYawRadS.toFixed(2)}r/s  dmg=${st.dmg.toFixed(2)}  hits=${st.hits}`);
  }

  // Stitch a compact 4x3 labelled contact sheet (0.0s .. 1.0s) in-browser so every 0.1 s step can be read at a glance
  const dataUrls = frameFiles.map((ff) => ({
    label: `t=${ff.tSec.toFixed(1)}s | ${ff.st.kmh} km/h | lift ${ff.st.winLiftCm}cm | R ${ff.st.winRollDeg}d P ${ff.st.winPitchDeg}d | yaw ${ff.st.winYawRadS}`,
    src: 'data:image/png;base64,' + fs.readFileSync(ff.fpath).toString('base64'),
  }));
  const stripB64 = await page.evaluate(async ({ items, title }) => {
    const cols = 4, rows = 3, tw = 480, th = 270, hdr = 36, cap = 22;
    const cv = document.createElement('canvas');
    cv.width = cols * tw;
    cv.height = hdr + rows * (th + cap);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#0e1015';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.fillStyle = '#f2f4f8';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(title, 14, 24);
    for (let i = 0; i < items.length; i++) {
      const img = new Image();
      img.src = items[i].src;
      await new Promise((res) => { img.onload = res; });
      const c = i % cols, r = Math.floor(i / cols);
      const x = c * tw, y = hdr + r * (th + cap);
      ctx.drawImage(img, x, y, tw, th);
      ctx.fillStyle = '#181c24';
      ctx.fillRect(x, y + th, tw, cap);
      ctx.fillStyle = '#d7e2f5';
      ctx.font = '12px monospace';
      ctx.fillText(items[i].label, x + 6, y + th + 15);
    }
    return cv.toDataURL('image/png').split(',')[1];
  }, { items: dataUrls, title: `${label} (seed #${spec.id}, Spa 0.1s strip)` });
  const stripPath = path.join(OUT, `STRIP_${label}.png`);
  fs.writeFileSync(stripPath, Buffer.from(stripB64, 'base64'));
  console.log(`  Wrote strip: ${stripPath}`);

  report.push({ label, spec, frames, strip: path.basename(stripPath) });
}

fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ errors, report }, null, 2));
console.log(`\nErrors: ${errors.length}`);
for (const e of errors) console.log('  ' + e);
await browser.close();
server.close();
