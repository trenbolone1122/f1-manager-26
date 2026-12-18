// Real-GPU proof capture & telemetry check for the rain/visor braking-reversal fix.
// Captures cockpit and T-cam frames/strips under out/look_engineer/rainfix/ across:
//   1. Standstill
//   2. Accelerating from rest
//   3. Steady ~250 km/h
//   4. Heavy braking 300 -> 80 km/h (4-frame strip + per-frame monotonicity check)
//   5. Reversing
// Also verifies manager index.html startup and wet watch-mode pause + 16x stability.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(ROOT, 'out/look_engineer/rainfix');
fs.mkdirSync(OUT, { recursive: true });

const W = 1280;
const H = 720;

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch (_) {
  const g = execSync('npm root -g').toString().trim();
  ({ chromium } = createRequire(g + '/')('playwright-core'));
}

const FLAGS = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
  .split(' ')
  .filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });

function attachLogs(page, arr) {
  page.on('console', m => {
    const t = m.type();
    if (t === 'error' || t === 'warning') arr.push(`[${t}] ${m.text()}`.slice(0, 1000));
  });
  page.on('pageerror', e => arr.push('[pageerror] ' + String(e && e.stack || e).slice(0, 1200)));
  page.on('response', r => { if (r.status() >= 400) arr.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`); });
  page.on('requestfailed', r => arr.push(`[requestfailed] ${r.url().slice(0, 200)} ${r.failure() ? r.failure().errorText : ''}`));
}

const report = { drive: {}, watch: {}, index: {}, gl: null };

async function readDriveTelemetry(page) {
  return page.evaluate(() => {
    const d = window.__drive;
    const b = d.world.body;
    const w = d.view.weather;
    const rainDbg = w && w.modules && w.modules.rain && w.modules.rain.debugState ? w.modules.rain.debugState() : null;
    const lensDbg = w && w.modules && w.modules.lens && w.modules.lens.debugState ? w.modules.lens.debugState() : null;
    const fx = Math.sin(b.h || 0), fz = Math.cos(b.h || 0);
    const rainVelFwd = rainDbg ? (rainDbg.camVel[0] * fx + rainDbg.camVel[2] * fz) : 0;
    let beadMotion = null;
    if (d.view.player && d.view.player.car && d.view.player.car.group) {
      d.view.player.car.group.traverse((o) => {
        if (!beadMotion && o.material && o.material.userData) {
          const u = (o.material.userData.paintUniforms && o.material.userData.paintUniforms.uWaterMotion)
            || (o.material.userData.waterBeadUniforms && o.material.userData.waterBeadUniforms.uWaterMotion);
          if (u && u.value) beadMotion = [u.value.x, u.value.y, u.value.z, u.value.w];
        }
      });
    }
    return {
      t: Number(d.world.time.toFixed(3)),
      s: Math.round(b.s),
      kmh: Number((b.speed * 3.6).toFixed(1)),
      uKmh: Number(((b.u || 0) * 3.6).toFixed(1)),
      gear: b.gear,
      reverse: !!b.reverse,
      throttle: Number((b.throttle || 0).toFixed(2)),
      brake: Number((b.brake || 0).toFixed(2)),
      cam: d.view.camera,
      lens: lensDbg ? {
        aeroPhase: Number(lensDbg.aeroPhase.toFixed(4)),
        gravPhase: Number(lensDbg.gravPhase.toFixed(4)),
        flowDir: Number(lensDbg.flowDir.toFixed(3)),
        aeroRate: Number(lensDbg.aeroRate.toFixed(3)),
        vSmooth: Number(lensDbg.vSmooth.toFixed(2)),
        speedNorm: Number(lensDbg.speedNorm.toFixed(3)),
      } : null,
      rain: rainDbg ? {
        velFwd: Number(rainVelFwd.toFixed(2)),
        camVel: rainDbg.camVel.map(v => Number(v.toFixed(2))),
      } : null,
      beadMotion: beadMotion ? beadMotion.map(v => Number(v.toFixed(4))) : null,
    };
  });
}

async function stitchStrip(page, tileFiles, labels, outFile) {
  const dataUrls = tileFiles.map(f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64'));
  const stitchedB64 = await page.evaluate(async ({ urls, labels, tw, th }) => {
    const imgs = await Promise.all(urls.map(src => new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = src;
    })));
    const cw = tw * 2, ch = th * 2;
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const g = c.getContext('2d');
    g.fillStyle = '#090b10';
    g.fillRect(0, 0, cw, ch);
    const pos = [[0, 0], [tw, 0], [0, th], [tw, th]];
    for (let i = 0; i < imgs.length && i < 4; i++) {
      const [x, y] = pos[i];
      g.drawImage(imgs[i], x, y, tw, th);
      g.fillStyle = 'rgba(8, 10, 16, 0.78)';
      g.fillRect(x + 10, y + 10, tw - 20, 34);
      g.fillStyle = '#f2f5fa';
      g.font = '600 16px monospace';
      g.fillText(labels[i] || '', x + 20, y + 32);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, { urls: dataUrls, labels, tw: 640, th: 360 });
  fs.writeFileSync(outFile, Buffer.from(stitchedB64, 'base64'));
}

async function runDriveProof() {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const logs = [];
  attachLogs(page, logs);
  const url = `http://127.0.0.1:${port}/drive.html?go=1&mute=1&capture=1&circuit=monza&mode=trial&rain=0.95&quality=high`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let started = false;
  for (let k = 0; k < 300; k++) {
    const st = await page.evaluate(() => ({ running: !!(window.__drive && window.__drive.running), err: window.__drive && window.__drive.error }));
    if (st.running) { started = true; break; }
    if (st.err) { logs.push('[start error] ' + st.err); break; }
    await page.waitForTimeout(300);
  }
  if (!started) throw new Error('drive.html did not start: ' + logs.join('; '));

  report.gl = await page.evaluate(() => {
    const r = window.__drive.view.renderer, gl = r.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), webgl2: r.capabilities.isWebGL2 };
  });

  // Ensure heavy rain + manual control + racing phase + strong standing water
  await page.evaluate(() => {
    const d = window.__drive;
    d.auto = false;
    d.world.setWeather({ rain: 0.95, wet: 0.92 });
    if (d.world.body && d.world.body.tyres) d.world.body.tyres.compound = 'W';
  });

  async function placeCar(s, vMs, cam) {
    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyS');
    await page.evaluate(({ s, vMs, cam }) => {
      const d = window.__drive;
      d.freeze = false;
      d.auto = false;
      d.world.setWeather({ rain: 0.95, wet: 0.92 });
      d.world.body.place(s, 0, vMs);
      if (d.view.camera !== cam) d.view.setCamera(cam);
    }, { s, vMs, cam });
  }

  const cams = ['cockpit', 'tcam'];
  report.drive.regimes = {};

  for (const cam of cams) {
    report.drive.regimes[cam] = {};

    // 1. STANDSTILL
    await placeCar(250, 0, cam);
    await page.waitForTimeout(1400);
    const st0 = await readDriveTelemetry(page);
    await page.waitForTimeout(450);
    const st1 = await readDriveTelemetry(page);
    await page.screenshot({ path: path.join(OUT, `${cam}-standstill.png`), type: 'png' });
    report.drive.regimes[cam].standstill = { before: st0, after: st1 };
    console.log(`[${cam}] standstill: u=${st1.uKmh} km/h flowDir=${st1.lens?.flowDir} dGrav=${(st1.lens.gravPhase - st0.lens.gravPhase).toFixed(3)} rainVelFwd=${st1.rain?.velFwd}`);

    // 2. ACCELERATING FROM REST
    await placeCar(120, 0, cam);
    await page.waitForTimeout(250);
    await page.keyboard.down('KeyW');
    const accelSamples = [];
    for (let i = 0; i < 16; i++) {
      await page.waitForTimeout(150);
      accelSamples.push(await readDriveTelemetry(page));
      if (accelSamples[accelSamples.length - 1].kmh >= 155) break;
    }
    const accelSnap = await readDriveTelemetry(page);
    await page.screenshot({ path: path.join(OUT, `${cam}-accel.png`), type: 'png' });
    await page.keyboard.up('KeyW');
    report.drive.regimes[cam].accel = { snap: accelSnap, samples: accelSamples.length };
    console.log(`[${cam}] accel: kmh=${accelSnap.kmh} flowDir=${accelSnap.lens?.flowDir} aeroPhase=${accelSnap.lens?.aeroPhase} rainVelFwd=${accelSnap.rain?.velFwd}`);

    // 3. STEADY ~250 KM/H
    await placeCar(110, 70.0, cam);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(350);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(450);
    // Re-top cleanly right around 250 km/h
    await page.evaluate(() => {
      const b = window.__drive.world.body;
      b.place(250, 0, 69.5);
    });
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(220);
    await page.keyboard.up('KeyW');
    const steadySnap = await readDriveTelemetry(page);
    await page.screenshot({ path: path.join(OUT, `${cam}-steady250.png`), type: 'png' });
    report.drive.regimes[cam].steady250 = steadySnap;
    console.log(`[${cam}] steady250: kmh=${steadySnap.kmh} flowDir=${steadySnap.lens?.flowDir} aeroRate=${steadySnap.lens?.aeroRate} rainVelFwd=${steadySnap.rain?.velFwd}`);

    // 4. HEAVY BRAKING 300 -> 80 KM/H (4-frame strip + strict RAF monotonicity recording)
    await placeCar(90, 86.0, cam); // 309.6 km/h
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(750); // build motion & visor streaks at ~300+ km/h
    await page.keyboard.up('KeyW');

    // Start in-page per-RAF-frame monotonicity recorder
    await page.evaluate(() => {
      const d = window.__drive;
      window.__brakeRec = { active: true, samples: [] };
      const sample = () => {
        if (!window.__brakeRec || !window.__brakeRec.active) return;
        const b = d.world.body;
        const w = d.view.weather;
        const lens = w && w.modules && w.modules.lens && w.modules.lens.debugState ? w.modules.lens.debugState() : null;
        const rain = w && w.modules && w.modules.rain && w.modules.rain.debugState ? w.modules.rain.debugState() : null;
        const fx = Math.sin(b.h || 0), fz = Math.cos(b.h || 0);
        const rainVelFwd = rain ? (rain.camVel[0] * fx + rain.camVel[2] * fz) : 0;
        window.__brakeRec.samples.push({
          t: d.world.time,
          kmh: b.speed * 3.6,
          uKmh: (b.u || 0) * 3.6,
          brake: b.brake || 0,
          aeroPhase: lens ? lens.aeroPhase : 0,
          gravPhase: lens ? lens.gravPhase : 0,
          flowDir: lens ? lens.flowDir : 0,
          aeroRate: lens ? lens.aeroRate : 0,
          rainVelFwd,
        });
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    await page.keyboard.down('KeyS');
    const targets = [275, 210, 145, 85];
    const tileFiles = [];
    const tileLabels = [];
    const brakeShots = [];
    let nextIdx = 0;

    for (let iter = 0; iter < 220 && nextIdx < targets.length; iter++) {
      const cur = await readDriveTelemetry(page);
      if (cur.kmh <= targets[nextIdx] || iter === 219) {
        const f = path.join(OUT, `${cam}-brake-${nextIdx + 1}.png`);
        await page.screenshot({ path: f, type: 'png' });
        tileFiles.push(f);
        tileLabels.push(
          `#${nextIdx + 1} ${cur.kmh} km/h | aero=${cur.lens?.aeroPhase.toFixed(2)} | dir=${cur.lens?.flowDir > 0 ? '+1' : cur.lens?.flowDir} | rainFwd=${cur.rain?.velFwd} m/s`
        );
        brakeShots.push(cur);
        nextIdx++;
      }
      await page.waitForTimeout(30);
    }
    await page.keyboard.up('KeyS');

    const brakeAudit = await page.evaluate(() => {
      if (window.__brakeRec) window.__brakeRec.active = false;
      const ss = (window.__brakeRec && window.__brakeRec.samples) || [];
      let reversals = 0;
      let minDeltaAero = Infinity;
      let minRainVelFwd = Infinity;
      let minFlowDir = Infinity;
      let maxKmh = 0;
      let minKmh = Infinity;
      for (let i = 1; i < ss.length; i++) {
        const s0 = ss[i - 1], s1 = ss[i];
        if (s1.kmh < 70) continue; // inside 300 -> 80 braking window
        maxKmh = Math.max(maxKmh, s1.kmh);
        minKmh = Math.min(minKmh, s1.kmh);
        const dA = s1.aeroPhase - s0.aeroPhase;
        if (dA < -1e-6) reversals++;
        minDeltaAero = Math.min(minDeltaAero, dA);
        minRainVelFwd = Math.min(minRainVelFwd, s1.rainVelFwd);
        minFlowDir = Math.min(minFlowDir, s1.flowDir);
      }
      return {
        totalSamples: ss.length,
        maxKmh: Number(maxKmh.toFixed(1)),
        minKmh: Number((minKmh === Infinity ? 0 : minKmh).toFixed(1)),
        reversals,
        minDeltaAero: Number((minDeltaAero === Infinity ? 0 : minDeltaAero).toFixed(6)),
        minRainVelFwd: Number((minRainVelFwd === Infinity ? 0 : minRainVelFwd).toFixed(2)),
        minFlowDir: Number((minFlowDir === Infinity ? 0 : minFlowDir).toFixed(3)),
      };
    });

    await stitchStrip(page, tileFiles, tileLabels, path.join(OUT, `${cam}-brake-strip.png`));
    report.drive.regimes[cam].braking = { shots: brakeShots, audit: brakeAudit };
    console.log(`[${cam}] braking 300->80: samples=${brakeAudit.totalSamples} range=${brakeAudit.maxKmh}->${brakeAudit.minKmh} km/h reversals=${brakeAudit.reversals} minDeltaAero=${brakeAudit.minDeltaAero} minFlowDir=${brakeAudit.minFlowDir} minRainFwd=${brakeAudit.minRainVelFwd}`);

    // 5. REVERSING (genuine reverse gear via holding KeyS from standstill)
    await placeCar(620, 0, cam);
    await page.waitForTimeout(250);
    await page.keyboard.down('KeyS');
    let revPre = null;
    for (let iter = 0; iter < 90; iter++) {
      await page.waitForTimeout(80);
      const cur = await readDriveTelemetry(page);
      if (cur.uKmh <= -12 && !revPre) revPre = cur;
      if (cur.uKmh <= -28) break;
    }
    const revSnap = await readDriveTelemetry(page);
    await page.screenshot({ path: path.join(OUT, `${cam}-reverse.png`), type: 'png' });
    await page.keyboard.up('KeyS');
    report.drive.regimes[cam].reverse = { pre: revPre, snap: revSnap };
    console.log(`[${cam}] reverse: u=${revSnap.uKmh} km/h rev=${revSnap.reverse} flowDir=${revSnap.lens?.flowDir} aeroRate=${revSnap.lens?.aeroRate} rainVelFwd=${revSnap.rain?.velFwd}`);
  }

  report.drive.logCount = logs.length;
  report.drive.logs = logs;
  await page.close();
}

async function runIndexAndWatchCheck() {
  // A. Verify manager index.html boots with zero console errors (Rule 1)
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const logs = [];
    attachLogs(page, logs);
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    const title = await page.title();
    report.index = { title, logCount: logs.length, logs };
    console.log(`[index.html] title="${title}" logs=${logs.length}`);
    await page.close();
  }

  // B. Verify wet watch mode (1x, pause freeze, 16x stability + post uTime override)
  {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const logs = [];
    attachLogs(page, logs);
    await page.goto(`http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=spa&laps=6&weather=rain&autostart=1`, { waitUntil: 'domcontentloaded' });
    let ready = false;
    for (let k = 0; k < 240; k++) {
      const ok = await page.evaluate(() => !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat));
      if (ok) { ready = true; break; }
      await page.waitForTimeout(250);
    }
    if (!ready) {
      report.watch = { ready: false, logCount: logs.length, logs };
      await page.close();
      return;
    }

    // Start, switch to onboard, advance to racing speed
    await page.evaluate(() => {
      const fm = window.__fm;
      if (fm.waiting) fm.api.start();
      fm.api.camera('onboard');
      fm.api.setSpeed(1);
    });
    for (let i = 0; i < 60; i++) {
      await page.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(100); });
    }
    await page.waitForTimeout(350);

    // Pause check
    await page.evaluate(() => window.__fm.api.pause());
    await page.waitForTimeout(200);
    const pauseA = await page.evaluate(() => {
      const w = window.__fm.view.weather;
      const lens = w && w.modules && w.modules.lens && w.modules.lens.debugState ? w.modules.lens.debugState() : null;
      return { lensAero: lens ? lens.aeroPhase : null, lensGrav: lens ? lens.gravPhase : null };
    });
    await page.waitForTimeout(450);
    const pauseB = await page.evaluate(() => {
      const w = window.__fm.view.weather;
      const lens = w && w.modules && w.modules.lens && w.modules.lens.debugState ? w.modules.lens.debugState() : null;
      return { lensAero: lens ? lens.aeroPhase : null, lensGrav: lens ? lens.gravPhase : null };
    });

    // Resume at 16x check
    await page.evaluate(() => {
      window.__fm.api.resume();
      window.__fm.api.setSpeed(16);
    });
    for (let i = 0; i < 25; i++) {
      await page.evaluate(() => { if (typeof window.advanceTime === 'function') window.advanceTime(50); });
      await page.waitForTimeout(20);
    }
    const watch16x = await page.evaluate(() => {
      const v = window.__fm.view;
      const w = v.weather;
      const rain = w && w.modules && w.modules.rain && w.modules.rain.debugState ? w.modules.rain.debugState() : null;
      const lens = w && w.modules && w.modules.lens && w.modules.lens.debugState ? w.modules.lens.debugState() : null;
      return {
        stats: v.stats(),
        rainVelMag: rain ? Number(Math.hypot(rain.camVel[0], rain.camVel[1], rain.camVel[2]).toFixed(2)) : null,
        lensFlowDir: lens ? Number(lens.flowDir.toFixed(3)) : null,
        lensAeroPhase: lens ? Number(lens.aeroPhase.toFixed(3)) : null,
      };
    });
    await page.screenshot({ path: path.join(OUT, 'watch-rain-16x.png'), type: 'png' });

    report.watch = {
      ready: true,
      pauseFrozen: pauseA.lensAero === pauseB.lensAero && pauseA.lensGrav === pauseB.lensGrav,
      pauseA,
      pauseB,
      watch16x,
      logCount: logs.length,
      logs,
    };
    console.log(`[watch] ready=true pauseFrozen=${report.watch.pauseFrozen} 16x rainVelMag=${watch16x.rainVelMag} m/s flowDir=${watch16x.lensFlowDir} logs=${logs.length}`);
    await page.close();
  }
}

try {
  await runDriveProof();
  await runIndexAndWatchCheck();
} finally {
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  await browser.close();
  server.close();
}

const totalErrors = (report.drive.logCount || 0) + (report.index.logCount || 0) + (report.watch.logCount || 0);
console.log('DONE. GL:', report.gl, 'totalErrors/warnings:', totalErrors);
for (const src of ['drive', 'index', 'watch']) {
  for (const l of (report[src].logs || []).slice(0, 20)) console.log(`  [${src}] ${l}`);
}
