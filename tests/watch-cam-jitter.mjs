// Real-time watched-race camera jitter measurement harness (NO advanceTime).
// Runs dev/fm_race_engineer-session.html on real requestAnimationFrame with injected
// uneven frame times (alternating ~12 / 21 ms + occasional ~40 ms hitches) at 1x, 2x, 4x
// across heli, tv, chase, onboard, pit, and auto modes.
//
// Usage:
//   node tests/watch-cam-jitter.mjs --circuit spa --tag before --strip 1 --pit-active 1
//   node tests/watch-cam-jitter.mjs --circuit monaco --tag before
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
const CIRCUIT = arg('circuit', 'spa');
const TAG = arg('tag', 'before');
const OUT = path.resolve(arg('out', 'out/race_view_engineer/cam_shake'));
const SPEEDS = arg('speeds', '1,2,4').split(',').map(Number).filter(n => n > 0);
const MODES = arg('modes', 'heli,tv,chase,onboard,pit,auto').split(',').filter(Boolean);
const DUR_SEC = +arg('dur', '4.0');
const DO_STRIP = arg('strip', '0') === '1';
const DO_PIT_ACTIVE = arg('pit-active', '0') === '1';
const DO_PROOF = arg('proof', '0') === '1';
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

// Real-time rAF uneven frame-time injector:
// Runs 100% on real Chrome requestAnimationFrame and real performance.now() wall clock.
// On 60 Hz rAF (~16.67 ms), delaying odd ticks by ~4.3 ms yields alternating ~21 ms / ~12.3 ms
// frame intervals, and every 22nd tick delays ~23.5 ms to inject a real ~40 ms hitch.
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
    while (performance.now() < end) { /* busy spin to create genuine uneven wall-clock rAF intervals */ }
  }

  function flush() {
    scheduled = false;
    if (window.__jitterInject) {
      tick++;
      const since = performance.now() - lastFire;
      if (tick % 22 === 17) {
        // Inject ~40 ms hitch
        const need = Math.max(0, 40.0 - since);
        if (need > 0.5) spinMs(Math.min(need, 28));
      } else if (tick % 2 === 1) {
        // Odd frame: delay to ~21 ms after previous even frame (next even frame will then be ~12.3 ms!)
        const need = Math.max(0, 21.0 - since);
        if (need > 0.4) spinMs(Math.min(need, 8.5));
      }
    }
    const now = performance.now();
    const dt = now - lastFire;
    lastFire = now;
    if (window.__jitterInject) {
      window.__rafDts.push(dt);
      if (window.__rafDts.length > 600) window.__rafDts.shift();
    }
    const batch = queue;
    queue = [];
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      if (!active.has(item.id)) continue;
      active.delete(item.id);
      item.cb(now);
    }
  }

  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    active.set(id, true);
    queue.push({ id, cb });
    if (!scheduled) {
      scheduled = true;
      origRAF(flush);
    }
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    active.delete(id);
    origCAF(id);
  };
});

// ------------------------------------------------------------------ metric math
function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function wrapDeg(d) { return d - 360 * Math.round(d / 360); }
function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}
function rms(arr) {
  if (!arr.length) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
  return Math.sqrt(s / arr.length);
}

// Solve 3x3 symmetric linear system for local quadratic fit y(tau) = c0 + c1*tau + c2*tau^2
// and return c0 (the smooth trend value evaluated at tau = 0).
function localQuadValue(ts, ys, idx, halfWin) {
  const n = ts.length;
  const lo = Math.max(0, idx - halfWin);
  const hi = Math.min(n - 1, idx + halfWin);
  const t0 = ts[idx];
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  let b0 = 0, b1 = 0, b2 = 0;
  for (let j = lo; j <= hi; j++) {
    const x = ts[j] - t0;
    const x2 = x * x;
    const y = ys[j];
    s0 += 1;
    s1 += x;
    s2 += x2;
    s3 += x2 * x;
    s4 += x2 * x2;
    b0 += y;
    b1 += x * y;
    b2 += x2 * y;
  }
  if (s0 < 3) return ys[idx];
  // Gaussian elimination with partial pivoting on 3x3
  const M = [
    [s0, s1, s2, b0],
    [s1, s2, s3, b1],
    [s2, s3, s4, b2],
  ];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (Math.abs(M[piv][col]) < 1e-18) return ys[idx];
    if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
    const diag = M[col][col];
    for (let c = col; c < 4; c++) M[col][c] /= diag;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c < 4; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M[0][3];
}

function analyzeSamples(samples) {
  if (!samples || samples.length < 8) {
    return { frames: samples ? samples.length : 0, error: 'too few samples' };
  }
  // Split into contiguous non-cut segments
  const segs = [];
  let cur = [];
  let cuts = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const prev = i > 0 ? samples[i - 1] : null;
    const isCut = !!(s.cut || (prev && (
      s.shotType !== prev.shotType ||
      s.shotKind !== prev.shotKind ||
      s.camIdx !== prev.camIdx ||
      s.focusId !== prev.focusId
    )));
    if (isCut) {
      cuts++;
      if (cur.length >= 6) segs.push(cur);
      cur = [s];
    } else {
      cur.push(s);
    }
  }
  if (cur.length >= 6) segs.push(cur);

  const angAccAll = [];
  const detrendStepAll = [];
  const linResidAll = [];
  const hitchStepAll = [];
  const altStepAll = [];
  const zoomRateAll = [];
  const dtsMs = [];
  let totalSec = 0;
  let rev015 = 0;
  let rev005 = 0;
  let rev050 = 0;
  let zoomRevLt05s = 0;
  let minZoomRevGap = Infinity;
  let validFrames = 0;
  let fovMin = Infinity, fovMax = -Infinity;
  let minDistToCar = Infinity;

  for (let i = 1; i < samples.length; i++) {
    const dtMs = (samples[i].t - samples[i - 1].t) * 1000;
    if (dtMs > 0 && dtMs < 500) dtsMs.push(dtMs);
  }
  for (const s of samples) {
    if (s.fov < fovMin) fovMin = s.fov;
    if (s.fov > fovMax) fovMax = s.fov;
    const d = Math.hypot(s.camPos[0] - s.carWorld[0], s.camPos[1] - s.carWorld[1], s.camPos[2] - s.carWorld[2]);
    if (d < minDistToCar) minDistToCar = d;
  }

  for (const seg of segs) {
    // Drop first frame of each segment if it directly follows a cut boundary (clean settle)
    const startIdx = seg.length > 8 ? 1 : 0;
    const sub = seg.slice(startIdx);
    const n = sub.length;
    if (n < 5) continue;
    validFrames += n;
    totalSec += Math.max(0, sub[n - 1].t - sub[0].t);

    // 1. 3D angular velocity & acceleration of view direction (deg/s^2)
    const omegas = []; // entry k corresponds to transition sub[k] -> sub[k+1]
    const segDts = [];
    for (let i = 0; i < n - 1; i++) {
      const dt = sub[i + 1].t - sub[i].t;
      if (dt <= 1e-5) { omegas.push([0, 0, 0]); segDts.push(1 / 60); continue; }
      const a = sub[i].fwd, b = sub[i + 1].fwd;
      const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
      const angDeg = Math.acos(dot) * (180 / Math.PI);
      const cx = a[1] * b[2] - a[2] * b[1];
      const cy = a[2] * b[0] - a[0] * b[2];
      const cz = a[0] * b[1] - a[1] * b[0];
      const cl = Math.hypot(cx, cy, cz);
      if (cl > 1e-12 && angDeg > 1e-9) {
        const scale = angDeg / (cl * dt);
        omegas.push([cx * scale, cy * scale, cz * scale]);
      } else {
        omegas.push([0, 0, 0]);
      }
      segDts.push(dt);
    }
    for (let i = 0; i < omegas.length - 1; i++) {
      const dtAvg = 0.5 * (segDts[i] + segDts[i + 1]);
      if (dtAvg <= 1e-5) continue;
      const dwx = omegas[i + 1][0] - omegas[i][0];
      const dwy = omegas[i + 1][1] - omegas[i][1];
      const dwz = omegas[i + 1][2] - omegas[i][2];
      angAccAll.push(Math.hypot(dwx, dwy, dwz) / dtAvg);
    }

    // 2. Camera yaw reversals per second
    let sign015 = 0, sign005 = 0, sign050 = 0;
    for (let i = 0; i < n - 1; i++) {
      const dt = sub[i + 1].t - sub[i].t;
      if (dt <= 1e-5) continue;
      const y0 = Math.atan2(sub[i].fwd[0], sub[i].fwd[2]) * (180 / Math.PI);
      const y1 = Math.atan2(sub[i + 1].fwd[0], sub[i + 1].fwd[2]) * (180 / Math.PI);
      const vy = wrapDeg(y1 - y0) / dt;
      if (Math.abs(vy) > 0.15) {
        const sg = vy > 0 ? 1 : -1;
        if (sign015 && sg !== sign015) rev015++;
        sign015 = sg;
      }
      if (Math.abs(vy) > 0.05) {
        const sg = vy > 0 ? 1 : -1;
        if (sign005 && sg !== sign005) rev005++;
        sign005 = sg;
      }
      if (Math.abs(vy) > 0.50) {
        const sg = vy > 0 ? 1 : -1;
        if (sign050 && sg !== sign050) rev050++;
        sign050 = sg;
      }
    }

    // 2b. Wall-clock FOV zoom rate (deg/s) & zoom direction reversals within 0.5 s
    let lastZDir = 0, lastZMoveT = -Infinity;
    for (let i = 0; i < n - 1; i++) {
      const dt = sub[i + 1].t - sub[i].t;
      if (dt <= 1e-5) continue;
      const dfov = sub[i + 1].fov - sub[i].fov;
      const rate = Math.abs(dfov) / dt;
      zoomRateAll.push(rate);
      if (Math.abs(dfov) > 1e-4) {
        const dir = dfov > 0 ? 1 : -1;
        if (lastZDir !== 0 && dir !== lastZDir) {
          const gap = sub[i + 1].t - lastZMoveT;
          if (gap < minZoomRevGap) minZoomRevGap = gap;
          if (gap < 0.5) zoomRevLt05s++;
        }
        lastZDir = dir;
        lastZMoveT = sub[i + 1].t;
      }
    }

    // 3. Focus car screen position de-trended jitter (px at 1920x1080)
    const ts = sub.map(s => s.t);
    const sxs = sub.map(s => s.carPx[0]);
    const sys = sub.map(s => s.carPx[1]);
    const valid = sub.map(s => s.carInFront
      && Number.isFinite(s.carPx[0]) && Number.isFinite(s.carPx[1])
      && Math.abs(s.carPx[0]) <= 3840 && Math.abs(s.carPx[1]) <= 2160);
    const winValid = (idx) => {
      const lo = Math.max(0, idx - 4), hi = Math.min(n - 1, idx + 4);
      for (let j = lo; j <= hi; j++) if (!valid[j]) return false;
      return true;
    };
    const resX = new Array(n).fill(0);
    const resY = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (!winValid(i)) { valid[i] = false; continue; }
      const tx = localQuadValue(ts, sxs, i, 4);
      const ty = localQuadValue(ts, sys, i, 4);
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) { valid[i] = false; continue; }
      resX[i] = sxs[i] - tx;
      resY[i] = sys[i] - ty;
    }
    // Trim 2 edge frames of segment where one-sided quadratic fit is looser
    const iLo = Math.min(2, n - 1), iHi = Math.max(iLo, n - 2);
    for (let i = iLo + 1; i < iHi; i++) {
      if (!valid[i] || !valid[i - 1]) continue;
      const step = Math.hypot(resX[i] - resX[i - 1], resY[i] - resY[i - 1]);
      detrendStepAll.push(step);
      const dtMs = (ts[i] - ts[i - 1]) * 1000;
      const prevDtMs = i >= 2 ? (ts[i - 1] - ts[i - 2]) * 1000 : dtMs;
      if (dtMs > 30 || prevDtMs > 30) hitchStepAll.push(step);
      else if (Math.abs(dtMs - prevDtMs) > 5) altStepAll.push(step);
    }
    // Direct 3-point uneven-dt linear interpolation residual (cross-check)
    for (let i = 1; i < n - 1; i++) {
      if (!valid[i - 1] || !valid[i] || !valid[i + 1]) continue;
      const span = ts[i + 1] - ts[i - 1];
      if (span <= 1e-5) continue;
      const u = (ts[i] - ts[i - 1]) / span;
      const px = sxs[i - 1] + u * (sxs[i + 1] - sxs[i - 1]);
      const py = sys[i - 1] + u * (sys[i + 1] - sys[i - 1]);
      linResidAll.push(Math.hypot(sxs[i] - px, sys[i] - py));
    }
  }

  return {
    frames: samples.length,
    validFrames,
    segments: segs.length,
    cuts,
    durationSec: +totalSec.toFixed(2),
    dtMs: {
      min: +Math.min(...dtsMs).toFixed(1),
      mean: +(dtsMs.reduce((a, b) => a + b, 0) / Math.max(1, dtsMs.length)).toFixed(1),
      p50: +percentile(dtsMs, 0.5).toFixed(1),
      p95: +percentile(dtsMs, 0.95).toFixed(1),
      max: +Math.max(...dtsMs).toFixed(1),
      hitchesGt30ms: dtsMs.filter(d => d > 30).length,
      shortLt15ms: dtsMs.filter(d => d < 15).length,
      long18to30ms: dtsMs.filter(d => d >= 18 && d <= 30).length,
    },
    angAccDegS2: {
      rms: +rms(angAccAll).toFixed(2),
      p95: +percentile(angAccAll, 0.95).toFixed(2),
      peak: +(angAccAll.length ? Math.max(...angAccAll) : 0).toFixed(2),
    },
    carScreenJitterPx: {
      rms: +rms(detrendStepAll).toFixed(3),
      p95: +percentile(detrendStepAll, 0.95).toFixed(3),
      peak: +(detrendStepAll.length ? Math.max(...detrendStepAll) : 0).toFixed(3),
      linResidPeak: +(linResidAll.length ? Math.max(...linResidAll) : 0).toFixed(3),
      altDtPeak: +(altStepAll.length ? Math.max(...altStepAll) : 0).toFixed(3),
      hitchPeak: +(hitchStepAll.length ? Math.max(...hitchStepAll) : 0).toFixed(3),
    },
    yawReversalsPerSec: {
      thr015: +(totalSec > 0 ? rev015 / totalSec : 0).toFixed(2),
      thr005: +(totalSec > 0 ? rev005 / totalSec : 0).toFixed(2),
      thr050: +(totalSec > 0 ? rev050 / totalSec : 0).toFixed(2),
      count015: rev015,
    },
    fovRange: [+fovMin.toFixed(2), +fovMax.toFixed(2)],
    zoomRateDegS: {
      peak: +(zoomRateAll.length ? Math.max(...zoomRateAll) : 0).toFixed(2),
      p95: +percentile(zoomRateAll, 0.95).toFixed(2),
      reversalsLt05s: zoomRevLt05s,
      minRevGapSec: Number.isFinite(minZoomRevGap) ? +minZoomRevGap.toFixed(3) : null,
    },
    minCamCarDistM: +minDistToCar.toFixed(2),
    programsStart: samples[0].programs,
    programsEnd: samples[samples.length - 1].programs,
    newShaderLinks: Math.max(0, samples[samples.length - 1].programs - samples[0].programs),
    onboardCockpitActiveFrames: samples.filter(s => s.cockpitActive).length,
  };
}

// ------------------------------------------------------------------ boot race
const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=${encodeURIComponent(CIRCUIT)}&laps=12&cars=22&weather=dry&q=${encodeURIComponent(QUALITY)}&autostart=1&seed=3`;
console.log(`[jitter] booting ${CIRCUIT} (${TAG}) -> ${url}`);
await page.goto(url, { waitUntil: 'domcontentloaded' });

let ready = false;
for (let i = 0; i < 240; i++) {
  const st = await page.evaluate(() => ({
    ready: !!(window.__fm && window.__fm.ready && window.__fm.view && !window.__fm.view.flat),
    err: window.__sessionError || null,
  }));
  if (st.err) throw new Error('Session error during boot: ' + st.err);
  if (st.ready) { ready = true; break; }
  await page.waitForTimeout(250);
}
if (!ready) throw new Error('Timed out waiting for race session ready');

// Wait in real time until lights are out and cars are at full racing speed (simT >= 10 s).
// Briefly set 4x to get through the 5-light start + launch in ~3.5 real seconds, then restore 1x.
await page.evaluate(() => { window.__fm.api.setSpeed(4); window.__fm.api.camera('heli'); });
for (let i = 0; i < 120; i++) {
  const st = await page.evaluate(() => {
    const s = window.__fm.race.snapshot();
    return { t: s.t, phase: s.phase };
  });
  if (st.phase === 'race' && st.t >= 12) break;
  await page.waitForTimeout(150);
}
await page.evaluate(() => { window.__fm.api.setSpeed(1); });
await page.waitForTimeout(400);

// Install per-frame sampler around view.render() + optional 20-frame strip capturer
await page.evaluate(() => {
  const fm = window.__fm;
  const view = fm.view;
  const origRender = view.render.bind(view);
  let activeSamples = null;
  let stripState = null;

  // Helpers using camera matrices directly (no THREE import needed in page)
  function projectPoint(cam, wx, wy, wz, W, H) {
    const m = cam.matrixWorldInverse.elements;
    const p = cam.projectionMatrix.elements;
    const vx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
    const vy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
    const vz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
    const vw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
    const cx = p[0] * vx + p[4] * vy + p[8] * vz + p[12] * vw;
    const cy = p[1] * vx + p[5] * vy + p[9] * vz + p[13] * vw;
    const cz = p[2] * vx + p[6] * vy + p[10] * vz + p[14] * vw;
    const cw = p[3] * vx + p[7] * vy + p[11] * vz + p[15] * vw;
    if (cw <= 1e-5) return { x: NaN, y: NaN, z: 2, inFront: false };
    const nx = cx / cw, ny = cy / cw, nz = cz / cw;
    return { x: (nx * 0.5 + 0.5) * W, y: (0.5 - ny * 0.5) * H, z: nz, inFront: nz > -1 && nz < 1 };
  }

  function sampleNow() {
    const cam = view.camera3d;
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const cx = e[12], cy = e[13], cz = e[14];
    let fx = -e[8], fy = -e[9], fz = -e[10];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;

    const focusId = view.focusId;
    const fc = view.cars.find(c => c.id === focusId) || view.cars[0];
    const shot = view.shot || {};
    let tx = fc ? fc.car.group.position.x : 0;
    let ty = (fc ? fc.car.group.position.y : 0) + 0.55;
    let tz = fc ? fc.car.group.position.z : 0;

    // For onboard mode, project the car's own front nose tip (in front of cockpit eye)
    // so the screen position stays cleanly in front of the camera and measures cockpit-to-car stability.
    if (shot.type === 'onboard' && fc && fc.car && fc.car.group) {
      fc.car.group.updateMatrixWorld();
      const gm = fc.car.group.matrixWorld.elements;
      const lx = 0, ly = 0.50, lz = 2.6;
      tx = gm[0] * lx + gm[4] * ly + gm[8] * lz + gm[12];
      ty = gm[1] * lx + gm[5] * ly + gm[9] * lz + gm[13];
      tz = gm[2] * lx + gm[6] * ly + gm[10] * lz + gm[14];
    }

    const dist = Math.hypot(tx - cx, ty - cy, tz - cz);
    const proj = projectPoint(cam, tx, ty, tz, 1920, 1080);
    const snap = fm.race.snapshot();
    const progs = view.renderer && view.renderer.info && view.renderer.info.programs ? view.renderer.info.programs.length : 0;

    return {
      t: performance.now() / 1000,
      simT: snap.t,
      camPos: [cx, cy, cz],
      fwd: [fx, fy, fz],
      aim: [cx + fx * dist, cy + fy * dist, cz + fz * dist],
      fov: cam.fov,
      viewOff: cam.view && cam.view.enabled ? [cam.view.offsetX, cam.view.offsetY] : [0, 0],
      carWorld: [tx, ty, tz],
      carPx: [proj.x, proj.y],
      carInFront: proj.inFront,
      carV: fc ? fc.v : 0,
      carS: fc ? fc.s : 0,
      shotType: shot.type || '',
      shotKind: shot.kind || '',
      camIdx: shot.cam != null ? shot.cam : -1,
      focusId: focusId || '',
      cut: !!(view.director && view.director.cut),
      cockpitActive: !!(view.stats && view.stats().cockpit),
      programs: progs,
    };
  }

  view.render = function wrappedRender() {
    origRender();
    if (activeSamples) {
      activeSamples.push(sampleNow());
    }
    if (stripState && stripState.done < stripState.count) {
      const s = sampleNow();
      const idx = stripState.done;
      const col = idx % stripState.cols;
      const row = Math.floor(idx / stripState.cols);
      const glCanvas = view.renderer.domElement;
      const tw = stripState.tileW, th = stripState.tileH;
      stripState.ctx.drawImage(glCanvas, 0, 0, glCanvas.width, glCanvas.height, col * tw, row * th, tw, th);

      // Draw crisp crosshair at tile center and reticle at focus car screen position
      const ox = col * tw, oy = row * th;
      const ctx = stripState.ctx;
      ctx.strokeStyle = 'rgba(255,255,255,0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox + tw / 2 - 12, oy + th / 2); ctx.lineTo(ox + tw / 2 + 12, oy + th / 2);
      ctx.moveTo(ox + tw / 2, oy + th / 2 - 12); ctx.lineTo(ox + tw / 2, oy + th / 2 + 12);
      ctx.stroke();
      if (s.carInFront) {
        const rx = ox + (s.carPx[0] / 1920) * tw;
        const ry = oy + (s.carPx[1] / 1080) * th;
        ctx.strokeStyle = '#00ffd5';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx - 8, ry - 8, 16, 16);
      }

      // Label bar
      const prev = stripState.meta[stripState.meta.length - 1];
      const dtMs = prev ? (s.t - prev.t) * 1000 : 16.7;
      const yaw = Math.atan2(s.fwd[0], s.fwd[2]) * 180 / Math.PI;
      ctx.fillStyle = 'rgba(8,10,16,0.78)';
      ctx.fillRect(ox, oy, tw, 20);
      ctx.fillStyle = '#f4f7fb';
      ctx.font = '600 11px monospace';
      ctx.fillText(
        `f${String(idx).padStart(2, '0')} dt:${dtMs.toFixed(0).padStart(2, ' ')}ms yaw:${yaw.toFixed(1)} fov:${s.fov.toFixed(1)} car:(${s.carPx[0].toFixed(0)},${s.carPx[1].toFixed(0)})`,
        ox + 4, oy + 14
      );

      // Zoomed crop around focus car (fixed crop box anchored to frame 0 car position so jitter shows directly!)
      if (!stripState.zoomCenter) {
        stripState.zoomCenter = [
          Math.max(240, Math.min(glCanvas.width - 240, (s.carPx[0] / 1920) * glCanvas.width)),
          Math.max(135, Math.min(glCanvas.height - 135, (s.carPx[1] / 1080) * glCanvas.height)),
        ];
      }
      const [zx, zy] = stripState.zoomCenter;
      const zcw = 480, zch = 270;
      const sx0 = Math.max(0, Math.min(glCanvas.width - zcw, zx - zcw / 2));
      const sy0 = Math.max(0, Math.min(glCanvas.height - zch, zy - zch / 2));
      stripState.zctx.drawImage(glCanvas, sx0, sy0, zcw, zch, col * tw, row * th, tw, th);
      stripState.zctx.strokeStyle = 'rgba(255,220,60,0.45)';
      stripState.zctx.beginPath();
      stripState.zctx.moveTo(ox + tw / 2, oy); stripState.zctx.lineTo(ox + tw / 2, oy + th);
      stripState.zctx.moveTo(ox, oy + th / 2); stripState.zctx.lineTo(ox + tw, oy + th / 2);
      stripState.zctx.stroke();
      stripState.zctx.fillStyle = 'rgba(8,10,16,0.78)';
      stripState.zctx.fillRect(ox, oy, tw, 18);
      stripState.zctx.fillStyle = '#ffe566';
      stripState.zctx.font = '600 11px monospace';
      stripState.zctx.fillText(`f${String(idx).padStart(2, '0')} dt:${dtMs.toFixed(0)}ms car:(${s.carPx[0].toFixed(1)},${s.carPx[1].toFixed(1)})`, ox + 4, oy + 13);

      stripState.meta.push(s);
      stripState.done++;
      if (stripState.done >= stripState.count && stripState.resolve) {
        const fn = stripState.resolve;
        stripState.resolve = null;
        fn();
      }
    }
  };

  window.__startCapture = () => { activeSamples = []; };
  window.__stopCapture = () => { const out = activeSamples || []; activeSamples = null; return out; };
  window.__captureStrip = (count = 20) => new Promise(resolve => {
    const cols = 5, rows = Math.ceil(count / cols), tileW = 384, tileH = 216;
    const c = document.createElement('canvas'); c.width = cols * tileW; c.height = rows * tileH;
    const zc = document.createElement('canvas'); zc.width = cols * tileW; zc.height = rows * tileH;
    stripState = {
      count, done: 0, cols, rows, tileW, tileH,
      canvas: c, ctx: c.getContext('2d'),
      zcanvas: zc, zctx: zc.getContext('2d'),
      zoomCenter: null, meta: [],
      resolve: () => {
        const res = {
          full: c.toDataURL('image/png'),
          zoom: zc.toDataURL('image/png'),
          meta: stripState.meta,
        };
        stripState = null;
        resolve(res);
      },
    };
  });
});

// Enable real-time uneven frame-time injection (alternating ~12 / 21 ms + ~40 ms hitches)
await page.evaluate(() => { window.__jitterInject = true; });

const report = {
  tag: TAG,
  circuit: CIRCUIT,
  quality: QUALITY,
  viewport: [W, H],
  durSec: DUR_SEC,
  speeds: SPEEDS,
  modes: MODES,
  runs: {},
  pitActive: null,
  errors: [],
};

// Focus on a midfield/lead battle car so pack centroid & canopy avoidance are actively exercised
const focusInfo = await page.evaluate(() => {
  const s = window.__fm.race.snapshot();
  const pick = s.cars.find(c => c.pos === 3 && !c.out) || s.cars[0];
  if (pick) window.__fm.api.focus(pick.driverId);
  return { focusId: pick ? pick.driverId : null, pos: pick ? pick.pos : 0, simT: s.t };
});
console.log(`[jitter] focused ${focusInfo.focusId} (P${focusInfo.pos}) at simT=${focusInfo.simT.toFixed(1)}s`);

for (const spd of SPEEDS) {
  for (const mode of MODES) {
    const key = `${mode}_${spd}x`;
    await page.evaluate(({ mode, spd }) => {
      window.__fm.api.setSpeed(spd);
      window.__fm.api.camera(mode);
    }, { mode, spd });
    // Let camera cut settle for 350 ms in real time before measuring
    await page.waitForTimeout(350);
    await page.evaluate(() => window.__startCapture());
    await page.waitForTimeout(Math.round(DUR_SEC * 1000));
    const samples = await page.evaluate(() => window.__stopCapture());
    const stats = analyzeSamples(samples);
    report.runs[key] = stats;
    console.log(
      `  ${CIRCUIT} ${key.padEnd(11)} | frames=${String(stats.frames).padStart(3)} dt=${stats.dtMs?.min}/${stats.dtMs?.mean}/${stats.dtMs?.max}ms` +
      ` | angAcc rms=${String(stats.angAccDegS2?.rms).padStart(7)} pk=${String(stats.angAccDegS2?.peak).padStart(8)} deg/s²` +
      ` | carPx pk=${String(stats.carScreenJitterPx?.peak).padStart(6)} (lin=${String(stats.carScreenJitterPx?.linResidPeak).padStart(5)})` +
      ` | yawRev/s=${String(stats.yawReversalsPerSec?.thr015).padStart(5)} | zoomPk=${String(stats.zoomRateDegS?.peak).padStart(5)} zRev=${stats.zoomRateDegS?.reversalsLt05s} | cuts=${stats.cuts} | newSh=${stats.newShaderLinks}`
    );

    // Capture 20-frame real-time strip of heli at 1x on Spa
    if (DO_STRIP && mode === 'heli' && spd === 1) {
      const strip = await page.evaluate(() => window.__captureStrip(20));
      const fullPath = path.join(OUT, `heli-strip-${CIRCUIT}-${TAG}.png`);
      const zoomPath = path.join(OUT, `heli-zoom-${CIRCUIT}-${TAG}.png`);
      fs.writeFileSync(fullPath, Buffer.from(strip.full.replace(/^data:image\/png;base64,/, ''), 'base64'));
      fs.writeFileSync(zoomPath, Buffer.from(strip.zoom.replace(/^data:image\/png;base64,/, ''), 'base64'));
      report.strip = {
        full: path.relative(ROOT, fullPath),
        zoom: path.relative(ROOT, zoomPath),
        stats: analyzeSamples(strip.meta),
      };
      console.log(`  [strip] saved ${report.strip.full} & ${report.strip.zoom}`);
    }
  }
}

// Optional live pit-lane moving-car test: box the focus car right before pit entry and measure pit cam at 1x
if (DO_PIT_ACTIVE) {
  const pitSetup = await page.evaluate(() => {
    const fm = window.__fm;
    const R = fm.race.R;
    const path = fm.view.path;
    const pit = path.pit;
    const focusId = fm.view.focusId;
    const rc = R.cars.find(c => c.driverId === focusId) || R.cars[0];
    if (!rc || !pit) return { ok: false };
    // Place car 110 m before pit entry and command a box on current lap
    rc.s = path.wrap(pit.entryS - 110);
    rc.v = 36;
    rc.lapsDone = Math.max(1, rc.lapsDone);
    rc.box = { compound: 'H', lap: rc.lapsDone, frontWing: false };
    fm.api.setSpeed(1);
    fm.api.camera('pit');
    return { ok: true, driverId: rc.driverId, entryS: pit.entryS };
  });
  if (pitSetup.ok) {
    // Wait until car enters pit lane
    for (let i = 0; i < 60; i++) {
      const inPit = await page.evaluate(() => {
        const s = window.__fm.race.snapshot();
        const c = s.cars.find(x => x.driverId === window.__fm.view.focusId);
        return !!(c && c.inPit);
      });
      if (inPit) break;
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__startCapture());
    await page.waitForTimeout(5500);
    const pitSamples = await page.evaluate(() => window.__stopCapture());
    report.pitActive = analyzeSamples(pitSamples);
    console.log(
      `  ${CIRCUIT} pit_active  | frames=${report.pitActive.frames} | angAcc rms=${report.pitActive.angAccDegS2?.rms} pk=${report.pitActive.angAccDegS2?.peak}` +
      ` | carPx pk=${report.pitActive.carScreenJitterPx?.peak} | yawRev/s=${report.pitActive.yawReversalsPerSec?.thr015} | cuts=${report.pitActive.cuts}`
    );
  }
}

// Optional visual & driver-visibility + null-cockpit lockout verification captures
if (DO_PROOF) {
  await page.evaluate(() => { window.__jitterInject = false; window.__fm.api.setSpeed(1); });
  const proof = {};
  // 1. Player car cockpit onboard + T-cam + exterior chase + rival close-up
  const focusIds = await page.evaluate(() => {
    const view = window.__fm.view;
    const player = view.cars.find(c => c.isTeamPlayer && !c.out) || view.cars[0];
    const rival = view.cars.find(c => !c.isTeamPlayer && !c.out) || view.cars[1];
    return { playerId: player ? player.id : null, rivalId: rival ? rival.id : null };
  });
  const snapPng = async (name) => {
    const p = path.join(OUT, `${name}-${CIRCUIT}-${TAG}.png`);
    await page.screenshot({ path: p });
    return path.relative(ROOT, p);
  };
  if (focusIds.playerId) {
    // Cockpit onboard
    await page.evaluate((id) => { window.__fm.api.focus(id); window.__fm.api.camera('onboard'); }, focusIds.playerId);
    await page.waitForTimeout(350);
    proof.cockpitMeta = await page.evaluate(() => {
      const v = window.__fm.view;
      return {
        camera: v.camera, shot: v.shot, fov: Number(v.camera3d.fov.toFixed(2)),
        cockpit: v.stats().cockpit, onboardAvailable: v.onboardAvailable,
      };
    });
    proof.cockpitPng = await snapPng('proof-cockpit');

    // Close chase behind player car (must show exterior driver body + helmet)
    await page.evaluate((id) => { window.__fm.api.focus(id); window.__fm.api.camera('chase'); }, focusIds.playerId);
    await page.waitForTimeout(450);
    proof.chaseMeta = await page.evaluate(() => {
      const v = window.__fm.view;
      const pc = v.cars.find(c => c.id === v.focusId);
      let driverMeshes = 0;
      if (pc && pc.car && pc.car.group) {
        pc.car.group.traverse(o => {
          if (o && o.isMesh && o.visible && /driver|helmet|suit|visor|glov|head/i.test(o.name || (o.parent && o.parent.name) || '')) driverMeshes++;
        });
      }
      return { fov: Number(v.camera3d.fov.toFixed(2)), driverMeshes };
    });
    proof.chasePng = await snapPng('proof-chase-player');
  }
  if (focusIds.rivalId) {
    await page.evaluate((id) => { window.__fm.api.focus(id); window.__fm.api.camera('chase'); }, focusIds.rivalId);
    await page.waitForTimeout(450);
    proof.rivalMeta = await page.evaluate(() => {
      const v = window.__fm.view;
      const rc = v.cars.find(c => c.id === v.focusId);
      let driverMeshes = 0;
      if (rc && rc.car && rc.car.group) {
        rc.car.group.traverse(o => {
          if (o && o.isMesh && o.visible && /driver|helmet|suit|visor|glov|head/i.test(o.name || (o.parent && o.parent.name) || '')) driverMeshes++;
        });
      }
      return { focusId: v.focusId, fov: Number(v.camera3d.fov.toFixed(2)), driverMeshes };
    });
    proof.rivalPng = await snapPng('proof-chase-rival');
  }
  // Clean 60 fps + 0 new shader links check (no synthetic spin-wait hitch injection)
  proof.steady60 = await page.evaluate(async () => {
    const v = window.__fm.view;
    window.__jitterInject = false;
    window.__fm.api.setSpeed(1);
    const progsStart = v.renderer.info.programs ? v.renderer.info.programs.length : 0;
    const modes = ['heli', 'tv', 'chase', 'onboard', 'pit'];
    const dts = [];
    for (const m of modes) {
      window.__fm.api.camera(m);
      let last = performance.now();
      const end = last + 800;
      while (performance.now() < end) {
        const now = await new Promise(r => requestAnimationFrame(r));
        const d = now - last;
        last = now;
        if (d > 2 && d < 100) dts.push(d);
      }
    }
    const progsEnd = v.renderer.info.programs ? v.renderer.info.programs.length : 0;
    const meanDt = dts.length ? dts.reduce((a, b) => a + b, 0) / dts.length : 0;
    return {
      frames: dts.length,
      meanDtMs: Number(meanDt.toFixed(2)),
      fps: meanDt > 0 ? Number((1000 / meanDt).toFixed(1)) : 0,
      programsStart: progsStart,
      programsEnd: progsEnd,
      newShaderLinks: progsEnd - progsStart,
      quality: v.quality,
    };
  });
  // Null-cockpit onboard lockout test via real director/view API & HUD button sync
  proof.nullCockpitCheck = await page.evaluate(async () => {
    const v = window.__fm.view;
    // Simulate driver missing at runtime via director + setCamera + HUD button check
    v.director.setOnboardAvailable(false, 'Test: cockpit driver missing');
    const rejected = v.setCamera('onboard');
    const btn = document.querySelector('button[data-cam="onboard"]');
    const out = {
      onboardAvailable: v.onboardAvailable,
      rejectedCamera: rejected,
      shotType: v.shot && v.shot.type,
      btnDisabled: btn ? !!btn.disabled : null,
      btnTitle: btn ? btn.title : null,
      camerasIncludesOnboard: v.cameras.includes('onboard'),
    };
    return out;
  });
  report.proof = proof;
  console.log(`  [proof] cockpit fov=${proof.cockpitMeta?.fov} chase fov=${proof.chaseMeta?.fov} nullLockout=${JSON.stringify(proof.nullCockpitCheck)}`);
}

report.errors = errors;
const outJson = path.join(OUT, `jitter-${CIRCUIT}-${TAG}.json`);
fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
console.log(`[jitter] wrote ${path.relative(ROOT, outJson)} (errors=${errors.length})`);

await browser.close();
server.close();
if (errors.length) {
  console.error('[jitter] browser errors:', errors.slice(0, 10));
}
