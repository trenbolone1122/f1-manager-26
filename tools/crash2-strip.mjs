// GPU capture tool for driven-crash visual & physical verification (7 scenarios in ONE browser launch).
// Usage:
//   node tools/crash2-strip.mjs --out out/physics_engineer/crash2/before
//   node tools/crash2-strip.mjs --out out/physics_engineer/crash2/after --compare out/physics_engineer/crash2/before
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const OUT = path.resolve(arg('out', 'out/physics_engineer/crash2/before'));
const COMPARE_BEFORE = arg('compare', '') ? path.resolve(arg('compare', '')) : '';
const TAG = arg('tag', path.basename(OUT).toUpperCase());
fs.mkdirSync(OUT, { recursive: true });

const CASES = [
  { id: '01_front_80',       kind: 'front_wall',    s: 1920, side:  1, gapFromWall: 4.0, yawOff:  0.70, speedKmh:  80, steer: 0,    throttle: 0.05 },
  { id: '02_front_160',      kind: 'front_wall',    s: 1920, side:  1, gapFromWall: 5.4, yawOff:  0.72, speedKmh: 160, steer: 0,    throttle: 0.05 },
  { id: '03_front_250',      kind: 'front_wall',    s: 1920, side:  1, gapFromWall: 7.0, yawOff:  0.72, speedKmh: 250, steer: 0,    throttle: 0.05 },
  { id: '04_side_scrape',    kind: 'side_scrape',   s: 1920, side: -1, gapFromWall: 2.3, yawOff: -0.18, speedKmh: 200, steer: 0,    throttle: 0.15 },
  { id: '05_wheel_to_wheel', kind: 'wheel_to_wheel',s: 1920, d: -0.15, yawOff: 0.07, speedKmh: 185, rivalGap: 0.25, rivalD: 1.92, rivalSpdKmh: 185, steer: 0.24, steerEndF: 3, throttle: 0.72 },
  { id: '06_tbone',          kind: 'tbone',         s: 1920, d:  0.00, yawOff: 0.00, speedKmh: 160, rivalGap: 13.5, rivalD: 0.00, rivalSpdKmh: 0,   steer: 0,    throttle: 0.05 },
  { id: '07_wing_runover',   kind: 'wing_runover',  s: 1920, d:  0.00, yawOff: 0.00, speedKmh: 115, wingGap: 11.5, steer: 0, throttle: 0.35 },
];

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

// Pause rAF auto-step and advance past race start lights deterministically
await page.evaluate(() => {
  const d = window.__drive;
  d.freeze = true;
  d.auto = false;
  const w = d.world;
  while (w.phase !== 'racing') w.step(1 / 60, { steer: 0, throttle: 0, brake: 0 });
  w.drain();
});

const report = [];
for (let ci = 0; ci < CASES.length; ci++) {
  const spec = CASES[ci];
  console.log(`\n=== Case ${ci + 1}/${CASES.length}: ${spec.id} (${TAG}) ===`);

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

    function clearPlayerDamage() {
      w.body.damage = 0;
      w.body.damageFront = 0; w.body.damageRear = 0; w.body.damageFloor = 0; w.body.damageBody = 0;
      if (w.body.damageWheels) w.body.damageWheels.fill(0);
      if (w.body.detachedParts) w.body.detachedParts.length = 0;
      const pRec = w.rapier.getCarBody(w.body.id);
      if (pRec) {
        w.rapier.resetCarParts(pRec);
        if (pRec.ghostActive) {
          pRec.postResetGhost = 0;
          w.rapier.syncAiBeforeStep([], w.body, 0.01);
        }
      }
      if (w.body.damageState) {
        const ds = w.body.damageState;
        ds.overall = 0;
        if (ds.parts) {
          ds.parts.front = 0; ds.parts.rear = 0; ds.parts.floor = 0; ds.parts.body = 0;
          if (ds.parts.wheels) ds.parts.wheels.fill(0);
        }
        if (ds.detached) {
          ds.detached.frontWing = false; ds.detached.rearWing = false;
          if (ds.detached.wheels) ds.detached.wheels.fill(false);
        }
        if (ds.wheelBend) for (const wb of ds.wheelBend) { wb.toe = 0; wb.camber = 0; wb.sag = 0; wb.wobble = 0; }
        if (ds.wingState) { ds.wingState.frontDroop = 0; ds.wingState.frontTilt = 0; ds.wingState.rearDroop = 0; ds.wingState.rearTilt = 0; }
        if (ds.spots) for (const sp of ds.spots) { sp.x = 0; sp.y = 0; sp.z = 0; sp.radius = 0; sp.depth = 0; sp.scuff = 0; sp.kind = 0; }
        ds.version = (ds.version | 0) + 1;
      }
      if (d.view && d.view.fx && typeof d.view.fx.reset === 'function') d.view.fx.reset();
    }

    clearPlayerDamage();
    w.rapier.clearDebris();
    if (w.solids && w.solids.removeTag) w.solids.removeTag('crash2_tmp');

    const rivals = w.cars.filter((c) => !c.isPlayer);
    const usesRival = sp.kind === 'wheel_to_wheel' || sp.kind === 'tbone';
    for (let i = 0; i < rivals.length; i++) {
      if (usesRival && i === 0) continue;
      placeRival(rivals[i], (sp.s + 1400 + i * 35) % spaLen, 0, 0);
    }

    const edge = p.edge(sp.s);
    if (sp.kind === 'front_wall' || sp.kind === 'side_scrape') {
      const dd = sp.side > 0 ? (edge.wallL - sp.gapFromWall) : -(edge.wallR - sp.gapFromWall);
      w.body.place(sp.s, dd, v0, sp.yawOff || 0);
    } else if (sp.kind === 'wheel_to_wheel') {
      w.body.place(sp.s, sp.d, v0, sp.yawOff || 0);
      placeRival(rivals[0], (sp.s + sp.rivalGap) % spaLen, sp.rivalD, sp.rivalSpdKmh / 3.6, 0);
    } else if (sp.kind === 'tbone') {
      w.body.place(sp.s, sp.d, v0, sp.yawOff || 0);
      placeRival(rivals[0], (sp.s + sp.rivalGap) % spaLen, sp.rivalD, 0, Math.PI * 0.5);
    } else if (sp.kind === 'wing_runover') {
      // Stage 1: genuinely knock off a front wing via a real 150 km/h barrier impact
      const ptHit = p.at(sp.s + 6);
      const yawHit = Math.atan2(ptHit.tx, ptHit.tz);
      w.solids.add([{
        id: 'crash2_knock_wall',
        kind: 'concrete',
        shape: 'box',
        pos: [ptHit.x, ptHit.y + 1.0, ptHit.z],
        half: [10.0, 1.5, 0.7],
        quat: [0, Math.sin(yawHit * 0.5), 0, Math.cos(yawHit * 0.5)],
      }], { tag: 'crash2_tmp' });
      w.body.place(sp.s, 0, 150 / 3.6, 0);
      w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
      for (let i = 0; i < 45; i++) {
        w.step(1 / 120, { steer: 0, throttle: 0, brake: 0 });
        w.drain();
      }
      w.solids.removeTag('crash2_tmp');
      // Keep the detached front_wing debris alive on track directly ahead of player
      const wingPt = p.at(sp.s + sp.wingGap);
      // Reposition the detached wing body cleanly onto asphalt ahead of the oncoming car
      const snap = w.debris || [];
      const hasWing = snap.some((db) => db.part === 'front_wing');
      if (!hasWing) {
        w.rapier.spawnDebris({
          kind: 'front_wing',
          part: 'front_wing',
          pos: [wingPt.x, wingPt.y + 0.16, wingPt.z],
          vel: [wingPt.tx * 2.0, 0.4, wingPt.tz * 2.0],
          half: [0.85, 0.10, 0.35],
          maxLife: 15.0,
        });
      }
      // Move any live front_wing (or first debris) onto the racing line right ahead
      if (w.rapier.placeDebrisForTest) {
        w.rapier.placeDebrisForTest('front_wing', [wingPt.x, wingPt.y + 0.14, wingPt.z], [wingPt.tx * 1.5, 0, wingPt.tz * 1.5]);
      } else {
        w.rapier.clearDebris();
        w.rapier.spawnDebris({
          kind: 'front_wing',
          part: 'front_wing',
          pos: [wingPt.x, wingPt.y + 0.14, wingPt.z],
          vel: [wingPt.tx * 1.2, 0.0, wingPt.tz * 1.2],
          exactVel: true,
          half: [0.85, 0.10, 0.35],
          maxLife: 15.0,
        });
      }
      // Place player car back at s=1920 driving straight at 115 km/h over the knocked-off wing
      clearPlayerDamage();
      w.body.place(sp.s, 0, v0, 0);
    }

    w.rapier.syncSpatialWindow(w.body.x, w.body.z, true);
    w.rapier.syncAiBeforeStep(w.cars, w.body, 1 / 120);
    w.drain();

    // Snap chase camera cleanly onto newly placed car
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
    const st = await page.evaluate(({ doStep, steer, throttle }) => {
      const d = window.__drive;
      const w = d.world;
      const pRec = w.rapier.getCarBody(w.body.id);
      let peakLift = 0, peakRoll = 0, peakPitch = 0, peakYaw = 0, peakVy = 0;
      if (doStep) {
        for (let k = 0; k < 12; k++) {
          w.step(1 / 120, { steer: steer || 0, throttle: throttle || 0, brake: 0 });
          const evs = w.drain();
          for (const e of evs) { d.hud.event(e); d.view.event(e); }
          if ((k & 1) === 1) {
            d.view.update(1 / 60, { paused: false, ctl: { steer: steer || 0, throttle: throttle || 0, brake: 0 } });
          }
          const pt = w.path.at(w.body.s);
          peakLift = Math.max(peakLift, Math.max(0, w.body.y - pt.y));
          peakRoll = Math.max(peakRoll, Math.abs(w.body.roll) * 180 / Math.PI);
          peakPitch = Math.max(peakPitch, Math.abs(w.body.pitch) * 180 / Math.PI);
          peakYaw = Math.max(peakYaw, Math.max(Math.abs(w.body.r), pRec ? Math.abs(pRec.rb.angvel().y) : 0));
          if (pRec) peakVy = Math.max(peakVy, pRec.rb.linvel().y);
        }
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
        winVy: +peakVy.toFixed(2),
        dmg: +w.body.damage.toFixed(2),
        debris: w.debris ? w.debris.length : 0,
        detached: [...(w.body.detachedParts || [])],
        hits: window.__stripHits || 0,
      };
    }, {
      doStep: f > 0,
      steer: (spec.steerEndF && f > spec.steerEndF) ? 0 : (spec.steer || 0),
      throttle: spec.throttle || 0,
    });

    const fname = `${spec.id}_t${String(f).padStart(2, '0')}.png`;
    const fpath = path.join(OUT, fname);
    await page.screenshot({ path: fpath });
    frameFiles.push({ fname, fpath, tSec, st });
    frames.push({ t: tSec, ...st, file: fname });
    console.log(`  t=${tSec.toFixed(1)}s  ${String(st.kmh).padStart(5)}km/h  lift=${String(st.winLiftCm).padStart(4)}cm  R=${String(st.winRollDeg).padStart(4)}d  P=${String(st.winPitchDeg).padStart(4)}d  yaw=${st.winYawRadS.toFixed(2)}  dmg=${st.dmg.toFixed(2)}  deb=${st.debris}  det=[${st.detached.join(',')}]`);
  }

  // Stitch 4x3 labelled contact sheet
  const dataUrls = frameFiles.map((ff) => ({
    label: `t=${ff.tSec.toFixed(1)}s | ${ff.st.kmh}km/h | lift ${ff.st.winLiftCm}cm | R${ff.st.winRollDeg} P${ff.st.winPitchDeg} | dmg ${Math.round(ff.st.dmg * 100)}% | deb ${ff.st.debris}`,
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
      ctx.font = '11px monospace';
      ctx.fillText(items[i].label, x + 6, y + th + 15);
    }
    return cv.toDataURL('image/png').split(',')[1];
  }, { items: dataUrls, title: `${spec.id} [${TAG}] (Spa 0.1s strip)` });

  const stripPath = path.join(OUT, `STRIP_${spec.id}.png`);
  fs.writeFileSync(stripPath, Buffer.from(stripB64, 'base64'));
  console.log(`  Wrote strip: ${stripPath}`);

  // Optional side-by-side BEFORE vs AFTER comparison sheet on key frames (t=0.1, 0.2, 0.4, 0.7, 1.0)
  if (COMPARE_BEFORE) {
    const keyIdx = [1, 2, 4, 7, 10];
    const pairs = [];
    for (const fi of keyIdx) {
      const bf = path.join(COMPARE_BEFORE, `${spec.id}_t${String(fi).padStart(2, '0')}.png`);
      const af = frameFiles[fi].fpath;
      if (fs.existsSync(bf) && fs.existsSync(af)) {
        pairs.push({
          tSec: +(fi * 0.1).toFixed(1),
          beforeSrc: 'data:image/png;base64,' + fs.readFileSync(bf).toString('base64'),
          afterSrc: 'data:image/png;base64,' + fs.readFileSync(af).toString('base64'),
          afterLabel: frameFiles[fi].st,
        });
      }
    }
    if (pairs.length > 0) {
      const cmpB64 = await page.evaluate(async ({ pairs, title }) => {
        const cols = pairs.length, tw = 420, th = 236, hdr = 38, rowLbl = 22;
        const cv = document.createElement('canvas');
        cv.width = cols * tw;
        cv.height = hdr + 2 * (th + rowLbl);
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#0e1015';
        ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.fillStyle = '#f2f4f8';
        ctx.font = 'bold 18px monospace';
        ctx.fillText(title, 14, 25);
        for (let i = 0; i < pairs.length; i++) {
          const p = pairs[i];
          const x = i * tw;
          for (let r = 0; r < 2; r++) {
            const img = new Image();
            img.src = r === 0 ? p.beforeSrc : p.afterSrc;
            await new Promise((res) => { img.onload = res; });
            const y = hdr + r * (th + rowLbl);
            ctx.drawImage(img, x, y, tw, th);
            ctx.fillStyle = r === 0 ? '#241b1b' : '#16241b';
            ctx.fillRect(x, y + th, tw, rowLbl);
            ctx.fillStyle = r === 0 ? '#f4c7c7' : '#c7f4d4';
            ctx.font = '12px monospace';
            const tag = r === 0
              ? `BEFORE t=${p.tSec.toFixed(1)}s`
              : `AFTER  t=${p.tSec.toFixed(1)}s | ${p.afterLabel.kmh}km/h | dmg ${Math.round(p.afterLabel.dmg * 100)}% | deb ${p.afterLabel.debris}`;
            ctx.fillText(tag, x + 6, y + th + 15);
          }
        }
        return cv.toDataURL('image/png').split(',')[1];
      }, { pairs, title: `${spec.id} - BEFORE (top) vs AFTER (bottom)` });
      const cmpOut = path.resolve(OUT, '..', `COMPARE_${spec.id}.png`);
      fs.writeFileSync(cmpOut, Buffer.from(cmpB64, 'base64'));
      console.log(`  Wrote comparison: ${cmpOut}`);
    }
  }

  report.push({ id: spec.id, spec, frames, strip: path.basename(stripPath) });
}

fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ tag: TAG, errors, cases: report }, null, 2));
console.log(`\nDone. Console/page errors: ${errors.length}`);
if (errors.length) console.error(errors.join('\n'));

await browser.close();
server.close();
if (errors.length) process.exit(1);
