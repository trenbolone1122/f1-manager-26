// Real-time driven-race camera shake, FOV, frame-pacing jitter, and driver-visibility harness.
// Runs drive.html on real requestAnimationFrame (NO advanceTime) with autopilot at Zandvoort / Monaco,
// measuring both natural rAF and injected uneven frame times (alternating ~12 / 21 ms + ~40 ms hitches).
//
// Usage:
//   node tests/drive-cam-jitter.mjs --circuit zandvoort --tag before --strip 1 --driver-check 1
//   node tests/drive-cam-jitter.mjs --circuit monaco --tag before --strip 1
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d;
};

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CIRCUIT = arg('circuit', 'zandvoort');
const TAG = arg('tag', 'before');
const OUT = path.resolve(arg('out', 'out/drive_option_engineer/cam_shake'));
const CAMS = arg('cams', 'chase,cockpit,tcam,nose,free').split(',').filter(Boolean);
const NAT_SEC = +arg('nat', '6.5');
const JIT_SEC = +arg('jit', '4.5');
const DO_STRIP = arg('strip', '0') === '1';
const DO_DRIVER = arg('driver-check', '0') === '1';
const QUALITY = arg('q', 'high');
const W = 1920, H = 1080;

fs.mkdirSync(OUT, { recursive: true });

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (req.method === 'HEAD') {
    return fs.stat(f, (e, st) => {
      if (e || !st.isFile()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
      res.end();
    });
  }
  fs.readFile(f, (e, data) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-length': data.length, 'cache-control': 'no-store' });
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
  .split(' ').filter(Boolean)
  .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: FLAGS });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

const errors = [];
const okUrls = new Set();
page.on('console', m => {
  if (m.type() === 'error') errors.push(`[console.error] ${m.text().slice(0, 400)}`);
});
page.on('pageerror', e => errors.push(`[pageerror] ${String(e && e.stack || e).slice(0, 600)}`));
page.on('response', r => {
  if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
  if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`);
});
page.on('requestfailed', r => {
  const txt = r && r.failure ? r.failure().errorText : '';
  if (txt === 'net::ERR_ABORTED' && (okUrls.has(r.url()) || /\.(glb|ktx2|wasm)(\?|$)/i.test(r.url()) || /basis_transcoder\.js/i.test(r.url()))) return;
  errors.push(`[requestfailed] ${r.url().slice(0, 200)} ${txt}`);
});

// Real-time wall-clock uneven rAF injector (no fake timers, no advanceTime).
// On 60 Hz rAF (~16.67 ms), delaying odd ticks by ~4.3 ms produces alternating ~21 / 12.3 ms
// intervals, and every 20th tick delays to ~40 ms to inject a genuine frame hitch.
await page.addInitScript(() => {
  const origRAF = window.requestAnimationFrame.bind(window);
  const origCAF = window.cancelAnimationFrame.bind(window);
  let nextId = 1;
  let scheduled = false;
  let queue = [];
  const active = new Map();
  let tick = 0;
  let lastFire = performance.now();
  window.__jitterInject = false;
  window.__rafDts = [];

  function spinMs(ms) {
    const end = performance.now() + ms;
    while (performance.now() < end) { /* genuine busy wait for wall-clock rAF jitter */ }
  }

  function flush() {
    scheduled = false;
    if (window.__jitterInject) {
      tick++;
      const since = performance.now() - lastFire;
      if (tick % 20 === 15) {
        const target = 40.0;
        if (since < target) spinMs(Math.min(28, target - since));
      } else if (tick % 2 === 1) {
        const target = 21.0;
        if (since < target) spinMs(Math.min(8, target - since));
      }
    }
    const now = performance.now();
    const dt = now - lastFire;
    lastFire = now;
    if (window.__rafDts.length < 4000) window.__rafDts.push(dt);
    const batch = queue;
    queue = [];
    for (let i = 0; i < batch.length; i++) {
      const id = batch[i];
      const cb = active.get(id);
      if (!cb) continue;
      active.delete(id);
      cb(now);
    }
  }

  window.requestAnimationFrame = function(cb) {
    const id = nextId++;
    active.set(id, cb);
    queue.push(id);
    if (!scheduled) {
      scheduled = true;
      origRAF(flush);
    }
    return id;
  };
  window.cancelAnimationFrame = function(id) {
    active.delete(id);
    return origCAF(id);
  };
});

async function saveStrip(pngBuffers, labels, outPath, cellW = 640, cellH = 360) {
  const b64s = pngBuffers.map(b => b.toString('base64'));
  const dataUrl = await page.evaluate(async ({ b64s, labels, cellW, cellH }) => {
    const cols = Math.min(3, b64s.length);
    const rows = Math.ceil(b64s.length / cols);
    const c = document.createElement('canvas');
    c.width = cols * cellW;
    c.height = rows * cellH;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0e1015';
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < b64s.length; i++) {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64s[i]; });
      const col = i % cols, row = Math.floor(i / cols);
      const x = col * cellW, y = row * cellH;
      ctx.drawImage(img, x, y, cellW, cellH);
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, cellW - 2, cellH - 2);
      if (labels[i]) {
        ctx.fillStyle = 'rgba(10,12,16,0.78)';
        ctx.fillRect(x + 8, y + 8, 320, 26);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 14px monospace';
        ctx.fillText(labels[i], x + 16, y + 26);
      }
    }
    return c.toDataURL('image/png');
  }, { b64s, labels, cellW, cellH });
  const raw = Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
  fs.writeFileSync(outPath, raw);
}

const url = `http://127.0.0.1:${port}/drive.html?circuit=${CIRCUIT}&mode=race&laps=5&auto=1&go=1&quality=${QUALITY}&mute=1`;
console.log(`[${CIRCUIT}/${TAG}] Loading ${url}`);
await page.goto(url, { waitUntil: 'domcontentloaded' });

// Wait until session is running AND lights are out AND car is up to full racing speed (> 45 m/s = 162 km/h)
await page.waitForFunction(() => !!(
  window.__drive &&
  window.__drive.running &&
  window.__drive.view &&
  window.__drive.world &&
  window.__drive.world.phase === 'racing' &&
  window.__drive.world.body &&
  window.__drive.world.body.speed > 42
), null, { timeout: 120000 });
await page.waitForTimeout(1000);

// Install per-frame instrumentation right after view.render()
await page.evaluate(() => {
  const d = window.__drive;
  const view = d.view;
  const world = d.world;
  const cam = view.getCamera();
  const THREE_VEC = cam.position.constructor;
  const THREE_MAT = cam.matrixWorld.constructor;
  const THREE_QUAT = cam.quaternion.constructor;

  const invCar = new THREE_MAT();
  const invCh = new THREE_MAT();
  const qCar = new THREE_QUAT();
  const qCh = new THREE_QUAT();
  const qCam = new THREE_QUAT();
  const qLocCar = new THREE_QUAT();
  const qLocCh = new THREE_QUAT();
  const pLocCar = new THREE_VEC();
  const pLocCh = new THREE_VEC();
  const tmpV = new THREE_VEC();
  const pvMat = new THREE_MAT();

  // Car-local reference points (in chassis space, metres)
  const PT_REAR   = new THREE_VEC(0, 0.85, -2.05);
  const PT_CENTER = new THREE_VEC(0, 0.55,  0.20);
  const PT_WHEEL  = new THREE_VEC(0, 0.602, 0.632);
  const PT_HALO   = new THREE_VEC(0, 0.90,  0.72);
  const PT_NOSE   = new THREE_VEC(0, 0.40,  2.25);
  const PT_NEDGE  = new THREE_VEC(0.22, 0.36, 2.58);
  const PT_AHEAD  = new THREE_VEC(0, 0.55, 12.0);

  function projectPoint(localPt, matWorld, out) {
    tmpV.copy(localPt).applyMatrix4(matWorld);
    tmpV.applyMatrix4(pvMat);
    if (tmpV.z <= -1 || tmpV.z >= 1 || !Number.isFinite(tmpV.x) || !Number.isFinite(tmpV.y)) {
      out[0] = NaN; out[1] = NaN;
      return;
    }
    out[0] = (tmpV.x * 0.5 + 0.5) * 1920;
    out[1] = (0.5 - tmpV.y * 0.5) * 1080;
  }

  window.__camLog = [];
  window.__camRec = false;
  window.__camLabel = '';
  let prevT = 0;

  const origRender = view.render;
  view.render = function() {
    const res = origRender.apply(this, arguments);
    if (!window.__camRec) { prevT = performance.now(); return res; }
    const now = performance.now();
    const dtMs = prevT ? (now - prevT) : 16.67;
    prevT = now;

    const g = view.player.car.group;
    const ch = view.player.car.chassis || g;
    const b = world.body;
    const cf = b.crashFeel || null;

    invCar.copy(g.matrixWorld).invert();
    invCh.copy(ch.matrixWorld).invert();

    pLocCar.copy(cam.position).applyMatrix4(invCar);
    pLocCh.copy(cam.position).applyMatrix4(invCh);

    g.getWorldQuaternion(qCar);
    ch.getWorldQuaternion(qCh);
    cam.getWorldQuaternion(qCam);

    qLocCar.copy(qCar).invert().multiply(qCam).normalize();
    qLocCh.copy(qCh).invert().multiply(qCam).normalize();

    pvMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const sRear = [NaN, NaN], sCenter = [NaN, NaN], sWheel = [NaN, NaN], sHalo = [NaN, NaN], sNose = [NaN, NaN], sNEdge = [NaN, NaN], sAhead = [NaN, NaN];
    projectPoint(PT_REAR,   ch.matrixWorld, sRear);
    projectPoint(PT_CENTER, ch.matrixWorld, sCenter);
    projectPoint(PT_WHEEL,  ch.matrixWorld, sWheel);
    projectPoint(PT_HALO,   ch.matrixWorld, sHalo);
    projectPoint(PT_NOSE,   ch.matrixWorld, sNose);
    projectPoint(PT_NEDGE,  ch.matrixWorld, sNEdge);
    projectPoint(PT_AHEAD,  ch.matrixWorld, sAhead);

    window.__camLog.push({
      t: now,
      dtMs,
      jitter: !!window.__jitterInject,
      label: window.__camLabel,
      cam: view.camera,
      fov: cam.fov,
      speed: b.speed || 0,
      ax: b.ax || 0,
      ay: b.ay || 0,
      brake: b.brake || 0,
      steer: b.steerAngle || 0,
      surface: b.surface || 'track',
      onKerb: !!b.onKerb,
      rumble: b.rumble || 0,
      trauma: cf ? (cf.trauma || 0) : 0,
      cfJolt: cf ? Math.hypot(cf.joltX || 0, cf.joltY || 0, cf.joltZ || 0) : 0,
      alpha: world.alpha,
      s: b.s || 0,
      pCar: [pLocCar.x, pLocCar.y, pLocCar.z],
      qCar: [qLocCar.x, qLocCar.y, qLocCar.z, qLocCar.w],
      pCh: [pLocCh.x, pLocCh.y, pLocCh.z],
      qCh: [qLocCh.x, qLocCh.y, qLocCh.z, qLocCh.w],
      sRear, sCenter, sWheel, sHalo, sNose, sNEdge, sAhead,
      chPitch: ch.rotation ? ch.rotation.x : 0,
      chRoll: ch.rotation ? ch.rotation.z : 0,
      programs: view.renderer.info.programs ? view.renderer.info.programs.length : 0,
    });
    return res;
  };
});

const programsBefore = await page.evaluate(() => window.__drive.view.renderer.info.programs.length);

async function selectCam(camName) {
  await page.evaluate((name) => {
    const v = window.__drive.view;
    if (name === 'free') {
      v.setFreeCam({ pos: [0.0, 1.35, -3.2], look: [0.0, 0.65, 0.8], fov: 50, frame: 'car' });
    } else {
      v.setFreeCam(null);
      v.setCamera(name);
    }
  }, camName);
  await page.waitForTimeout(350);
}

const stripShots = { chase: [], tcam: [] };
const stripLabels = { chase: [], tcam: [] };

for (const camName of CAMS) {
  await selectCam(camName);
  await page.evaluate((lbl) => {
    window.__jitterInject = false;
    window.__camLabel = lbl;
    window.__camRec = true;
  }, `${camName}:nat`);

  if (DO_STRIP && (camName === 'chase' || camName === 'tcam')) {
    const startMs = Date.now();
    const totalMs = NAT_SEC * 1000;
    const nFrames = 6;
    const stepMs = Math.max(350, Math.floor((totalMs - 700) / nFrames));
    await page.waitForTimeout(450);
    for (let k = 0; k < nFrames; k++) {
      const buf = await page.screenshot({ type: 'png' });
      const info = await page.evaluate(() => {
        const v = window.__drive.view, b = window.__drive.world.body;
        return { fov: v.getCamera().fov, kmh: Math.round((b.speed || 0) * 3.6), cam: v.camera };
      });
      stripShots[camName].push(buf);
      stripLabels[camName].push(`${TAG} ${info.cam} #${k + 1} ${info.kmh}km/h fov=${info.fov.toFixed(1)}`);
      if (k < nFrames - 1) await page.waitForTimeout(stepMs);
    }
    const elapsed = Date.now() - startMs;
    if (elapsed < totalMs) await page.waitForTimeout(totalMs - elapsed);
  } else {
    await page.waitForTimeout(NAT_SEC * 1000);
  }

  await page.evaluate((lbl) => {
    window.__jitterInject = true;
    window.__camLabel = lbl;
  }, `${camName}:jit`);
  await page.waitForTimeout(JIT_SEC * 1000);

  await page.evaluate(() => { window.__camRec = false; window.__jitterInject = false; });
}

if (DO_STRIP) {
  for (const cn of ['chase', 'tcam']) {
    if (stripShots[cn].length) {
      const p = path.join(OUT, `${CIRCUIT}_${TAG}_${cn}_strip.png`);
      await saveStrip(stripShots[cn], stripLabels[cn], p);
      console.log(`  Wrote strip: ${p}`);
    }
  }
}

let driverReport = null;
if (DO_DRIVER) {
  await page.evaluate(() => { window.__jitterInject = false; window.__camRec = false; });
  driverReport = {};

  const inspectDriverState = async () => page.evaluate(() => {
    const v = window.__drive.view;
    const ck = v.cockpit;
    const drv = ck && ck.driver ? ck.driver : null;
    const visibleMeshes = (root) => {
      if (!root) return [];
      const out = [];
      root.traverse(o => {
        if (!o.isMesh) return;
        let vis = true;
        for (let cur = o; cur; cur = cur.parent) { if (!cur.visible) { vis = false; break; } }
        if (vis) out.push(o.name || o.type);
      });
      return out;
    };
    const legScales = [];
    if (drv && drv.group) {
      drv.group.traverse(o => {
        if (o.isBone && /^(Left|Right)UpLeg$/.test(o.name)) {
          legScales.push({ name: o.name, scale: Number(o.scale.x.toFixed(4)) });
        }
      });
    }
    const rivals = [];
    for (const c of v.cars) {
      if (c.isPlayer || !c.car.group.visible) continue;
      const dMeshes = [];
      c.car.group.traverse(o => {
        if (!o.isMesh) return;
        if (!/Driver|Helmet/i.test(o.name) && !(o.userData && o.userData.driverBody)) return;
        let vis = true;
        for (let cur = o; cur; cur = cur.parent) { if (!cur.visible) { vis = false; break; } }
        if (vis) dMeshes.push(o.name);
      });
      rivals.push({ id: c.id, lod: c.lod, driverMeshes: dMeshes });
    }
    return {
      camera: v.camera,
      cockpitAvailable: v.cockpitAvailable,
      playerDriverMeshes: drv ? visibleMeshes(drv.group) : [],
      helmetVisible: !!(drv && drv.helmet && drv.helmet.visible),
      legScales,
      rivalsTotalVisible: rivals.length,
      rivalsWithDriver: rivals.filter(r => r.driverMeshes.length > 0).length,
      rivalsMissingDriver: rivals.filter(r => r.driverMeshes.length === 0).map(r => `${r.id}(lod${r.lod})`),
    };
  });

  await page.evaluate(() => { window.__drive.freeze = true; window.__drive.running = false; if (window.__drive.raf) cancelAnimationFrame(window.__drive.raf); });
  for (const cn of ['chase', 'tcam', 'nose']) {
    await selectCam(cn);
    await page.evaluate(() => { window.__drive.view.update(0.016, { paused: true }); window.__drive.view.render(); });
    driverReport[cn] = await inspectDriverState();
    fs.writeFileSync(path.join(OUT, `${CIRCUIT}_${TAG}_drv_${cn}.png`), await page.screenshot({ type: 'png' }));
  }
  await page.evaluate(() => {
    window.__drive.view.setFreeCam({ pos: [1.35, 1.15, 1.55], look: [0, 0.65, 0.25], fov: 46, frame: 'car' });
    window.__drive.view.update(0.016, { paused: true });
    window.__drive.view.render();
  });
  driverReport.freeFront = await inspectDriverState();
  fs.writeFileSync(path.join(OUT, `${CIRCUIT}_${TAG}_drv_free_front.png`), await page.screenshot({ type: 'png' }));

  await selectCam('cockpit');
  for (const [lkName, ctl] of [
    ['cockpit_fwd',   { lookX: 0, lookBack: false }],
    ['cockpit_left',  { lookX: 1, lookBack: false }],
    ['cockpit_right', { lookX: -1, lookBack: false }],
    ['cockpit_back',  { lookX: 0, lookBack: true }],
  ]) {
    await page.evaluate((c) => {
      for (let i = 0; i < 40; i++) window.__drive.view.update(0.02, { paused: false, ctl: c });
      window.__drive.view.render();
    }, ctl);
    driverReport[lkName] = await inspectDriverState();
    fs.writeFileSync(path.join(OUT, `${CIRCUIT}_${TAG}_drv_${lkName}.png`), await page.screenshot({ type: 'png' }));
  }
  // Check looking down from cockpit eye into the lap/footwell (legs must remain intact, never empty seat/legless body)
  await page.evaluate(() => {
    window.__drive.view.setFreeCam({ pos: [0, 0.74, 0.30], look: [0, 0.32, 0.85], fov: 74, frame: 'car', view: 'cockpit', helmet: false });
    window.__drive.view.update(0.016, { paused: true });
    window.__drive.view.render();
  });
  driverReport.cockpit_down = await inspectDriverState();
  fs.writeFileSync(path.join(OUT, `${CIRCUIT}_${TAG}_drv_cockpit_down.png`), await page.screenshot({ type: 'png' }));
  await page.evaluate(() => { window.__drive.view.setFreeCam(null); });
}

const rawLog = await page.evaluate(() => window.__camLog);
const programsAfter = await page.evaluate(() => window.__drive.view.renderer.info.programs.length);
const statsEnd = await page.evaluate(() => window.__drive.view.stats());

await browser.close();
server.close();

// ---------------------------------------------------------------- Analysis
// 1) Time-weighted Gaussian low-pass trend (sigmaSec = 0.35s => cutoff ~0.45 Hz).
//    Subtracting this keeps ALL real shake from ~1 Hz up to Nyquist (30 Hz):
//    multi-sine noise(t,k) buzz/rumble (3-10 Hz), chassis bounce, and uneven-dt jitter!
function gaussianTrend(ts, vals, idx, sigmaSec) {
  const n = vals.length;
  const t0 = ts[idx];
  const inv2s2 = 0.5 / (sigmaSec * sigmaSec);
  const maxDtMs = sigmaSec * 3000;
  let wSum = 0, vSum = 0;
  for (let k = idx; k >= 0; k--) {
    const dtMs = t0 - ts[k];
    if (dtMs > maxDtMs) break;
    const v = vals[k];
    if (!Number.isFinite(v)) continue;
    const dtS = dtMs * 0.001;
    const w = Math.exp(-dtS * dtS * inv2s2);
    wSum += w; vSum += w * v;
  }
  for (let k = idx + 1; k < n; k++) {
    const dtMs = ts[k] - t0;
    if (dtMs > maxDtMs) break;
    const v = vals[k];
    if (!Number.isFinite(v)) continue;
    const dtS = dtMs * 0.001;
    const w = Math.exp(-dtS * dtS * inv2s2);
    wSum += w; vSum += w * v;
  }
  return wSum > 0 ? vSum / wSum : NaN;
}

// 2) 5-point time-weighted quadratic fit residual at center point i.
//    Exact 0 for smooth polynomial motion even with uneven 12/21/40 ms dt;
//    isolates alternating-frame / hitch jitter cleanly.
function quadDetrendResidual(ts, vals, idx) {
  const n = vals.length;
  const i0 = Math.max(0, Math.min(n - 5, idx - 2));
  if (i0 + 4 >= n) return 0;
  const t0 = ts[idx];
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  let b0 = 0, b1 = 0, b2 = 0;
  for (let k = i0; k <= i0 + 4; k++) {
    const v = vals[k];
    if (!Number.isFinite(v)) return NaN;
    const u = (ts[k] - t0) * 0.001;
    const u2 = u * u;
    s0 += 1; s1 += u; s2 += u2; s3 += u2 * u; s4 += u2 * u2;
    b0 += v; b1 += v * u; b2 += v * u2;
  }
  const M = [[s0, s1, s2, b0], [s1, s2, s3, b1], [s2, s3, s4, b2]];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-18) return 0;
    if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
    const d = M[col][col];
    for (let c = col; c < 4; c++) M[col][c] /= d;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c < 4; c++) M[r][c] -= f * M[col][c];
    }
  }
  return vals[idx] - M[0][3];
}

function quatAngleDeg(a, b) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (dot < 0) dot = -dot;
  if (dot > 1) dot = 1;
  return 2 * Math.acos(dot) * (180 / Math.PI);
}

function unwrapQuats(qs) {
  const out = [qs[0].slice()];
  for (let i = 1; i < qs.length; i++) {
    const p = out[i - 1], c = qs[i];
    const dot = p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] * c[3];
    out.push(dot < 0 ? [-c[0], -c[1], -c[2], -c[3]] : c.slice());
  }
  return out;
}

function summarize(arr) {
  const valid = arr.filter(Number.isFinite);
  if (!valid.length) return { n: 0, rms: null, peak: null, p95: null };
  let sumSq = 0, peak = 0;
  for (const v of valid) { sumSq += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
  const sorted = valid.map(Math.abs).sort((a, b) => a - b);
  return {
    n: valid.length,
    rms: Number(Math.sqrt(sumSq / valid.length).toFixed(4)),
    peak: Number(peak.toFixed(4)),
    p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(4)),
  };
}

function analyzeSegment(frames, camName) {
  if (frames.length < 20) return { n: frames.length, note: 'too few frames' };
  // Drop first 8 frames after switch and avoid edge effects on Gaussian trend
  const fs = frames.slice(8);
  const ts = fs.map(f => f.t);
  const dts = fs.map(f => f.dtMs);

  const px = fs.map(f => f.pCar[0]), py = fs.map(f => f.pCar[1]), pz = fs.map(f => f.pCar[2]);
  const cx = fs.map(f => f.pCh[0]),  cy = fs.map(f => f.pCh[1]),  cz = fs.map(f => f.pCh[2]);
  const qCarU = unwrapQuats(fs.map(f => f.qCar));
  const qChU = unwrapQuats(fs.map(f => f.qCh));
  const qCarC = [0, 1, 2, 3].map(c => qCarU.map(q => q[c]));
  const qChC  = [0, 1, 2, 3].map(c => qChU.map(q => q[c]));

  // Screen reference points per camera
  const ptKeys = camName === 'chase' || camName === 'free'
    ? ['sRear', 'sCenter', 'sNose']
    : camName === 'tcam'
      ? ['sHalo', 'sNose', 'sWheel']
      : camName === 'cockpit'
        ? ['sWheel', 'sHalo', 'sNose']
        : ['sNEdge', 'sAhead'];
  const ptSeries = ptKeys.map(k => ({
    x: fs.map(f => f[k] ? f[k][0] : NaN),
    y: fs.map(f => f[k] ? f[k][1] : NaN),
  }));

  const fovDeltas = [];
  for (let i = 1; i < fs.length; i++) fovDeltas.push(Math.abs(fs[i].fov - fs[i - 1].fov));

  const mkBucket = () => ({
    // High-pass (>= ~1 Hz, sigma=0.35s) car-frame & chassis-frame displacement/rotation
    posMm: [], rotDeg: [], chPosMm: [], chRotDeg: [],
    // 5-pt quadratic frame-pacing jitter (catches 12/21/40 ms alternating stutter)
    qPosMm: [], qRotDeg: [],
    // Screen jitter (px at 1920x1080): both 5-pt quadratic (alternating-dt) and high-pass (sigma=0.25s)
    scrQuadPx: [], scrHpPx: [],
  });
  const regimes = { smooth: mkBucket(), kerb: mkBucket(), brake: mkBucket(), all: mkBucket() };
  const smoothDev = { posMm: [], rotDeg: [] };

  // Smooth straight mean for steady-state drift check (outside kerbs, braking, hard corners, impacts)
  const smoothIdxs = [];
  const margin = 12; // ~0.2s edge margin
  for (let i = margin; i < fs.length - margin; i++) {
    const f = fs[i];
    if (f.speed > 20 && f.surface === 'track' && !f.onKerb && f.rumble < 0.05 && f.brake < 0.05 && Math.abs(f.ay) < 12 && f.trauma < 0.001) {
      smoothIdxs.push(i);
    }
  }
  const meanPos = [0, 0, 0], meanQ = [0, 0, 0, 0];
  if (smoothIdxs.length > 0) {
    for (const i of smoothIdxs) {
      meanPos[0] += px[i]; meanPos[1] += py[i]; meanPos[2] += pz[i];
      for (let c = 0; c < 4; c++) meanQ[c] += qCarU[i][c];
    }
    meanPos[0] /= smoothIdxs.length; meanPos[1] /= smoothIdxs.length; meanPos[2] /= smoothIdxs.length;
    const ql = Math.hypot(meanQ[0], meanQ[1], meanQ[2], meanQ[3]) || 1;
    for (let c = 0; c < 4; c++) meanQ[c] /= ql;
  }

  for (let i = margin; i < fs.length - margin; i++) {
    const f = fs[i];
    // High-pass (>= 1 Hz) displacement in car frame
    const gx = px[i] - gaussianTrend(ts, px, i, 0.35);
    const gy = py[i] - gaussianTrend(ts, py, i, 0.35);
    const gz = pz[i] - gaussianTrend(ts, pz, i, 0.35);
    const hpPosMm = Math.hypot(gx, gy, gz) * 1000;

    const cgx = cx[i] - gaussianTrend(ts, cx, i, 0.35);
    const cgy = cy[i] - gaussianTrend(ts, cy, i, 0.35);
    const cgz = cz[i] - gaussianTrend(ts, cz, i, 0.35);
    const hpChPosMm = Math.hypot(cgx, cgy, cgz) * 1000;

    const qBase = [0, 1, 2, 3].map(c => gaussianTrend(ts, qCarC[c], i, 0.35));
    const qBl = Math.hypot(qBase[0], qBase[1], qBase[2], qBase[3]) || 1;
    const hpRotDeg = quatAngleDeg(qCarU[i], [qBase[0] / qBl, qBase[1] / qBl, qBase[2] / qBl, qBase[3] / qBl]);

    const cqBase = [0, 1, 2, 3].map(c => gaussianTrend(ts, qChC[c], i, 0.35));
    const cqBl = Math.hypot(cqBase[0], cqBase[1], cqBase[2], cqBase[3]) || 1;
    const hpChRotDeg = quatAngleDeg(qChU[i], [cqBase[0] / cqBl, cqBase[1] / cqBl, cqBase[2] / cqBl, cqBase[3] / cqBl]);

    // 5-pt quadratic frame-to-frame pacing jitter
    const qpx = quadDetrendResidual(ts, px, i);
    const qpy = quadDetrendResidual(ts, py, i);
    const qpz = quadDetrendResidual(ts, pz, i);
    const qPosMm = Math.hypot(qpx, qpy, qpz) * 1000;

    const qf = [0, 1, 2, 3].map(c => qCarU[i][c] - quadDetrendResidual(ts, qCarC[c], i));
    const qfl = Math.hypot(qf[0], qf[1], qf[2], qf[3]) || 1;
    const qRotDeg = quatAngleDeg(qCarU[i], [qf[0] / qfl, qf[1] / qfl, qf[2] / qfl, qf[3] / qfl]);

    // Worst visible car point screen jitter (both quadratic frame-pacing AND high-pass shake)
    let scrQuad = NaN, scrHp = NaN;
    for (const ps of ptSeries) {
      const qx = quadDetrendResidual(ts, ps.x, i);
      const qy = quadDetrendResidual(ts, ps.y, i);
      if (Number.isFinite(qx) && Number.isFinite(qy)) {
        const d = Math.hypot(qx, qy);
        if (!Number.isFinite(scrQuad) || d > scrQuad) scrQuad = d;
      }
      const hx = ps.x[i] - gaussianTrend(ts, ps.x, i, 0.25);
      const hy = ps.y[i] - gaussianTrend(ts, ps.y, i, 0.25);
      if (Number.isFinite(hx) && Number.isFinite(hy)) {
        const d = Math.hypot(hx, hy);
        if (!Number.isFinite(scrHp) || d > scrHp) scrHp = d;
      }
    }

    const pushTo = (b) => {
      b.posMm.push(hpPosMm); b.rotDeg.push(hpRotDeg);
      b.chPosMm.push(hpChPosMm); b.chRotDeg.push(hpChRotDeg);
      b.qPosMm.push(qPosMm); b.qRotDeg.push(qRotDeg);
      b.scrQuadPx.push(scrQuad); b.scrHpPx.push(scrHp);
    };
    pushTo(regimes.all);

    const isKerb = f.onKerb || f.surface === 'kerb' || f.rumble > 0.15;
    const isBrake = f.brake > 0.25 && f.speed > 18;
    const isSmooth = f.speed > 20 && f.surface === 'track' && !f.onKerb && f.rumble < 0.05 && f.brake < 0.05 && Math.abs(f.ay) < 12 && f.trauma < 0.001;

    if (isKerb) pushTo(regimes.kerb);
    if (isBrake) pushTo(regimes.brake);
    if (isSmooth) {
      pushTo(regimes.smooth);
      smoothDev.posMm.push(Math.hypot(px[i] - meanPos[0], py[i] - meanPos[1], pz[i] - meanPos[2]) * 1000);
      smoothDev.rotDeg.push(quatAngleDeg(qCarU[i], meanQ));
    }
  }

  const packBucket = (b) => ({
    posMm: summarize(b.posMm),
    rotDeg: summarize(b.rotDeg),
    chPosMm: summarize(b.chPosMm),
    chRotDeg: summarize(b.chRotDeg),
    qPosMm: summarize(b.qPosMm),
    qRotDeg: summarize(b.qRotDeg),
    scrQuadPx: summarize(b.scrQuadPx),
    scrHpPx: summarize(b.scrHpPx),
  });

  const fovs = fs.map(f => f.fov);
  const spds = fs.map(f => f.speed * 3.6);
  const dtSorted = dts.slice().sort((a, b) => a - b);
  return {
    n: fs.length,
    kmh: { min: Math.round(Math.min(...spds)), max: Math.round(Math.max(...spds)) },
    dtMs: {
      min: Number(dtSorted[0].toFixed(2)),
      p50: Number(dtSorted[Math.floor(dtSorted.length * 0.5)].toFixed(2)),
      p95: Number(dtSorted[Math.floor(dtSorted.length * 0.95)].toFixed(2)),
      max: Number(dtSorted[dtSorted.length - 1].toFixed(2)),
    },
    fov: {
      min: Number(Math.min(...fovs).toFixed(3)),
      max: Number(Math.max(...fovs).toFixed(3)),
      delta: summarize(fovDeltas),
    },
    all: packBucket(regimes.all),
    smooth: Object.assign(packBucket(regimes.smooth), {
      devFromMeanMm: summarize(smoothDev.posMm),
      devFromMeanDeg: summarize(smoothDev.rotDeg),
    }),
    kerb: packBucket(regimes.kerb),
    brake: packBucket(regimes.brake),
  };
}

const byLabel = new Map();
for (const row of rawLog) {
  if (!byLabel.has(row.label)) byLabel.set(row.label, []);
  byLabel.get(row.label).push(row);
}

const report = {
  circuit: CIRCUIT,
  tag: TAG,
  quality: QUALITY,
  errors,
  programsBefore,
  programsAfter,
  programsLinkedDuringRun: programsAfter - programsBefore,
  fpsEnd: statsEnd ? statsEnd.fps : null,
  cameras: {},
  driverReport,
};

for (const camName of CAMS) {
  report.cameras[camName] = {
    nat: analyzeSegment(byLabel.get(`${camName}:nat`) || [], camName),
    jit: analyzeSegment(byLabel.get(`${camName}:jit`) || [], camName),
  };
}

const jsonPath = path.join(OUT, `${CIRCUIT}_${TAG}_report.json`);
fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

console.log(`\n=== DRIVE CAM JITTER REPORT [${CIRCUIT} / ${TAG}] ===`);
console.log(`Errors: ${errors.length} | Programs: ${programsBefore} -> ${programsAfter} (+${programsAfter - programsBefore}) | End FPS: ${report.fpsEnd}`);
if (errors.length) console.log('  ERRORS:', errors.slice(0, 5));
for (const camName of CAMS) {
  const c = report.cameras[camName];
  for (const mode of ['nat', 'jit']) {
    const m = c[mode];
    if (!m || m.note) { console.log(`  ${camName.padEnd(7)} [${mode}] ${m ? m.note : 'empty'}`); continue; }
    const sm = m.smooth, kb = m.kerb, br = m.brake, al = m.all;
    console.log(
      `  ${camName.padEnd(7)} [${mode}] ${m.kmh.min}-${m.kmh.max}km/h dt=${m.dtMs.min}/${m.dtMs.p50}/${m.dtMs.max}ms ` +
      `FOV=${m.fov.min}-${m.fov.max} (dMax=${m.fov.delta.peak}) | ` +
      `SMOOTH(n=${sm.posMm.n}): pos=${sm.posMm.rms}/${sm.posMm.peak}mm rot=${sm.rotDeg.rms}/${sm.rotDeg.peak}deg (dev=${sm.devFromMeanMm.rms}mm/${sm.devFromMeanDeg.rms}deg) scrQ=${sm.scrQuadPx.rms}/${sm.scrQuadPx.peak}px scrHP=${sm.scrHpPx.rms}/${sm.scrHpPx.peak}px | ` +
      `ALL scrQ=${al.scrQuadPx.rms}/${al.scrQuadPx.peak}px scrHP=${al.scrHpPx.rms}/${al.scrHpPx.peak}px | ` +
      `KERB(n=${kb.posMm.n}): ${kb.posMm.rms}/${kb.posMm.peak}mm ${kb.rotDeg.rms}/${kb.rotDeg.peak}deg | ` +
      `BRAKE(n=${br.posMm.n}): ${br.posMm.rms}/${br.posMm.peak}mm ${br.rotDeg.rms}/${br.rotDeg.peak}deg`
    );
  }
}
if (driverReport) {
  console.log('\n--- DRIVER VISIBILITY ---');
  for (const [k, v] of Object.entries(driverReport)) {
    console.log(`  ${k.padEnd(14)}: helmet=${v.helmetVisible} legs=${JSON.stringify(v.legScales)} playerMeshes=[${v.playerDriverMeshes.join(',')}] rivals=${v.rivalsWithDriver}/${v.rivalsTotalVisible} missing=[${v.rivalsMissingDriver.join(',')}]`);
  }
}
console.log(`Report written to ${jsonPath}`);
