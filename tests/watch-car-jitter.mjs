// Real-time watched-race car jitter, teleport & visibility audit (NO advanceTime).
// Runs dev/fm_race_engineer-session.html on real requestAnimationFrame across:
//   1. Race start pack (1x)
//   2. DRS-train / pack battle (1x, 2x, 4x)
//   3. Safety car queue (1x, 2x)
//   4. Pit lane & double-stack (1x, 2x)
//   5. Lapped traffic (1x, 4x)
//
// Logs every car every frame: rendered pose (x,y,z,h), visibility, LOD,
// pre-separator pose (simS, simD, simX, simZ), and separator correction (sepS, sepD).
// Reports for close pairs (< 8 m): >= 1.5 Hz high-pass lateral/longitudinal jitter (mm) & heading (deg),
// separator sign flips/s and fast reversals (< 1 s), frame jumps > speed*dt + 0.3 m, > 5 m teleports,
// visibility flips, hidden running cars, overlap stats, FPS, and saves a worst-case frame strip PNG.
//
// Usage:
//   node tests/watch-car-jitter.mjs --circuit spa --tag before --strip 1
//   node tests/watch-car-jitter.mjs --circuit monaco --tag before --strip 1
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
const OUT = path.resolve(arg('out', 'out/race_view_engineer/car_jitter'));
const DO_STRIP = arg('strip', '1') === '1';
const QUALITY = arg('q', 'high');
const SEED = +arg('seed', '3');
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
  if (m.type() === 'error') {
    const msg = `[console.error] ${m.text().slice(0, 400)}`;
    errors.push(msg);
    console.error('  ', msg);
  }
});
page.on('pageerror', e => {
  const msg = `[pageerror] ${String(e && e.stack || e).slice(0, 600)}`;
  errors.push(msg);
  console.error('  ', msg);
});
page.on('response', r => {
  if (r.status() >= 200 && r.status() < 300) okUrls.add(r.url());
  if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url().slice(0, 200)}`);
});
page.on('requestfailed', r => {
  const txt = r && r.failure ? r.failure().errorText : '';
  if (txt === 'net::ERR_ABORTED' && (okUrls.has(r.url()) || /\.(glb|ktx2|wasm)(\?|$)/i.test(r.url()) || /basis_transcoder\.js/i.test(r.url()))) return;
  errors.push(`[requestfailed] ${r.url().slice(0, 200)} ${txt}`);
});

// ------------------------------------------------------------------ analysis helpers
const rms = a => (a.length ? Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length) : 0);
const percentile = (a, p) => {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)))];
};
const wrapAngle = a => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};
const wrapDelta = (a, b, L) => {
  let d = b - a;
  if (d > L * 0.5) d -= L;
  else if (d < -L * 0.5) d += L;
  return d;
};

// 4th-order zero-phase Butterworth >= 1.5 Hz high-pass filter with linear detrending.
// Sharp -24 dB/oct roll-off isolates genuine >= 1.5 Hz shaking/jitter without leaking
// slow (< 1.0 Hz) track curvature or racing-line cornering into the high-pass band.
function highPass15Hz(ts, ys) {
  const n = ys.length;
  if (n < 20) return [];
  const dur = Math.max(1e-3, ts[n - 1] - ts[0]);
  const fs = (n - 1) / dur;
  if (fs < 8) return [];
  let mean = 0;
  for (let i = 0; i < n; i++) mean += ys[i];
  mean /= n;
  const mid = (n - 1) * 0.5;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const x = i - mid;
    num += x * (ys[i] - mean);
    den += x * x;
  }
  const slope = den > 0 ? num / den : 0;
  const det = new Float64Array(n);
  for (let i = 0; i < n; i++) det[i] = ys[i] - mean - slope * (i - mid);

  const K = Math.tan(Math.PI * 1.5 / fs);
  const K2 = K * K;
  const s2 = Math.SQRT2;
  const norm = 1 / (1 + s2 * K + K2);
  const b0 = norm, b1 = -2 * norm, b2 = norm;
  const a1 = 2 * (K2 - 1) * norm, a2 = (1 - s2 * K + K2) * norm;

  const filterPass = inp => {
    const out = new Float64Array(n);
    let x1 = inp[0], x2 = inp[0], y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const x0 = inp[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      out[i] = y0;
      x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    }
    return out;
  };
  const f1 = filterPass(det);
  const rev = new Float64Array(n);
  for (let i = 0; i < n; i++) rev[i] = f1[n - 1 - i];
  const f2 = filterPass(rev);
  const trim = Math.min(8, Math.floor(n / 6));
  const out = [];
  for (let i = trim; i < n - trim; i++) out.push(f2[n - 1 - i]);
  return out;
}

function analyzeScenario(frames, pathLen, simSpeed) {
  if (!frames || frames.length < 10) {
    return { frames: frames ? frames.length : 0, error: 'too few frames' };
  }
  const nF = frames.length;
  const nC = frames[0].cars.length;
  const dts = [];
  for (let i = 1; i < nF; i++) dts.push((frames[i].t - frames[i - 1].t) * 1000);
  const totalWallSec = Math.max(1e-3, frames[nF - 1].t - frames[0].t);
  const meanDtMs = dts.reduce((a, b) => a + b, 0) / Math.max(1, dts.length);

  // Per-frame pairwise close flag (< 8 m in rendered XZ among running cars)
  const closeFlag = Array.from({ length: nC }, () => new Uint8Array(nF));
  let closePairSamples = 0;
  let minPairDistM = Infinity;
  for (let f = 0; f < nF; f++) {
    const cs = frames[f].cars;
    for (let i = 0; i < nC; i++) {
      const a = cs[i];
      if (a.snapOut || a.snapHidden) continue;
      for (let j = i + 1; j < nC; j++) {
        const b = cs[j];
        if (b.snapOut || b.snapHidden) continue;
        const dist = Math.hypot(a.x - b.x, a.z - b.z);
        if (dist < minPairDistM) minPairDistM = dist;
        if (dist < 8.0) {
          closeFlag[i][f] = 1;
          closeFlag[j][f] = 1;
          closePairSamples++;
        }
      }
    }
  }

  const closeLatHpMm = [];
  const closeLonHpMm = [];
  const closeHeadHpDeg = [];
  const closeYawHpDeg = [];
  const closeSepLatHpMm = [];
  const closeSepLonHpMm = [];
  const closeSimLatHpMm = [];
  const closeSimLonHpMm = [];
  const loneLatHpMm = [];
  const loneLonHpMm = [];
  const loneHeadHpDeg = [];

  let sepLatSignFlips = 0;
  let sepLonSignFlips = 0;
  let sepFastRevLat = 0; // opposite-sign sepD correction within < 1.0 s
  let sepFastRevLon = 0; // opposite-sign sepS correction within < 1.0 s
  let closeCarActiveSec = 0;

  let jumpCount = 0;      // frame move > v*speed*dt + 0.3 m
  let bigJump5mCount = 0; // teleport > 5.0 m beyond allowed speed*dt
  let maxJumpExcessM = 0;
  let maxMoveM = 0;
  let worstJumps = [];

  let visFlipRunningCount = 0;
  let hiddenRunningFrames = 0;
  let lodRigHiddenFrames = 0;
  const hiddenRunningEvents = [];
  let maxAbsSepLatM = 0;
  let maxAbsSepLonM = 0;

  for (let i = 0; i < nC; i++) {
    const id = frames[0].cars[i].id;
    let prevRunningVis = null;
    let lastSepDDir = 0, lastSepDTime = -99;
    let lastSepSDir = 0, lastSepSTime = -99;

    // Build contiguous close (< 8 m) and lone (>= 8 m) runs for 4th-order zero-phase >= 1.5 Hz high-pass
    const runT = [], runD = [], runS = [], runH = [], runYaw = [], runSepD = [], runSepS = [], runSimD = [], runSimS = [];
    const runLoneT = [], runLoneD = [], runLoneS = [], runLoneH = [];
    const flushCloseRun = () => {
      if (runT.length >= 20) {
        const hpD = highPass15Hz(runT, runD);
        const hpS = highPass15Hz(runT, runS);
        const hpH = highPass15Hz(runT, runH);
        const hpY = highPass15Hz(runT, runYaw);
        const hpSepD = highPass15Hz(runT, runSepD);
        const hpSepS = highPass15Hz(runT, runSepS);
        const hpSimD = highPass15Hz(runT, runSimD);
        const hpSimS = highPass15Hz(runT, runSimS);
        for (let k = 0; k < hpD.length; k++) {
          closeLatHpMm.push(Math.abs(hpD[k]) * 1000);
          closeLonHpMm.push(Math.abs(hpS[k]) * 1000);
          closeHeadHpDeg.push(Math.abs(hpH[k]) * (180 / Math.PI));
          closeYawHpDeg.push(Math.abs(hpY[k]) * (180 / Math.PI));
          closeSepLatHpMm.push(Math.abs(hpSepD[k]) * 1000);
          closeSepLonHpMm.push(Math.abs(hpSepS[k]) * 1000);
          closeSimLatHpMm.push(Math.abs(hpSimD[k]) * 1000);
          closeSimLonHpMm.push(Math.abs(hpSimS[k]) * 1000);
        }
      }
      runT.length = 0; runD.length = 0; runS.length = 0; runH.length = 0; runYaw.length = 0;
      runSepD.length = 0; runSepS.length = 0; runSimD.length = 0; runSimS.length = 0;
    };
    const flushLoneRun = () => {
      if (runLoneT.length >= 20) {
        const hpD = highPass15Hz(runLoneT, runLoneD);
        const hpS = highPass15Hz(runLoneT, runLoneS);
        const hpH = highPass15Hz(runLoneT, runLoneH);
        for (let k = 0; k < hpD.length; k++) {
          loneLatHpMm.push(Math.abs(hpD[k]) * 1000);
          loneLonHpMm.push(Math.abs(hpS[k]) * 1000);
          loneHeadHpDeg.push(Math.abs(hpH[k]) * (180 / Math.PI));
        }
      }
      runLoneT.length = 0; runLoneD.length = 0; runLoneS.length = 0; runLoneH.length = 0;
    };

    let unwS = frames[0].cars[i].s;
    let unwSimS = frames[0].cars[i].simS;
    let unwH = frames[0].cars[i].h;

    for (let f = 0; f < nF; f++) {
      const c = frames[f].cars[i];
      const prev = f > 0 ? frames[f - 1].cars[i] : null;
      const t = frames[f].t;
      const wallDt = f > 0 ? Math.max(1e-4, t - frames[f - 1].t) : 0;
      const updDt = frames[f].updDt > 0 ? frames[f].updDt : wallDt;

      if (Math.abs(c.sepD) > maxAbsSepLatM) maxAbsSepLatM = Math.abs(c.sepD);
      if (Math.abs(c.sepS) > maxAbsSepLonM) maxAbsSepLonM = Math.abs(c.sepS);

      const running = !c.snapOut && !c.snapHidden;
      if (running) {
        if (!c.vis || c.cHidden) {
          hiddenRunningFrames++;
          if (hiddenRunningEvents.length < 15) {
            hiddenRunningEvents.push({
              f, simT: +frames[f].simT.toFixed(2), id, vis: c.vis, cHidden: c.cHidden,
              rigVis: c.rigVis, lod: c.lod, distCam: +c.distCam.toFixed(1), inPit: c.inPit,
              sepS: +c.sepS.toFixed(2), sepD: +c.sepD.toFixed(2),
            });
          }
        }
        if (c.vis && c.rigVis === false) lodRigHiddenFrames++;
        if (prevRunningVis !== null && c.vis !== prevRunningVis) visFlipRunningCount++;
        prevRunningVis = c.vis;
      } else {
        prevRunningVis = null;
      }

      if (prev) {
        unwS += wrapDelta(prev.s, c.s, pathLen);
        unwSimS += wrapDelta(prev.simS, c.simS, pathLen);
        unwH += wrapAngle(c.h - prev.h);
      }

      // Frame-to-frame jump & separator sign-flip checks on running cars
      if (prev && running && !prev.snapOut && !prev.snapHidden && wallDt > 0) {
        const moveM = Math.hypot(c.x - prev.x, c.z - prev.z);
        const curv = 1 + Math.max(Math.abs(c.k || 0) * Math.abs(c.d || 0), Math.abs(prev.k || 0) * Math.abs(prev.d || 0));
        const maxV = Math.max(c.v, prev.v, 0.5) * curv;
        const dtAllow = Math.max(wallDt, updDt);
        // Include 1.35x deadband clock-catchup ceiling so normal phase-lock slews aren't flagged as teleports
        const allowM = maxV * simSpeed * dtAllow * 1.38 + 0.30;
        if (moveM > maxMoveM) maxMoveM = moveM;
        if (moveM > allowM) {
          jumpCount++;
          const excess = moveM - allowM;
          if (excess > maxJumpExcessM) maxJumpExcessM = excess;
          if (moveM > 5.0 && excess > 2.0) bigJump5mCount++;
          if (worstJumps.length < 25 || excess > worstJumps[worstJumps.length - 1].excessM) {
            worstJumps.push({
              f, simT: +frames[f].simT.toFixed(2), id, moveM: +moveM.toFixed(3), allowM: +allowM.toFixed(3),
              excessM: +excess.toFixed(3), dVisS: +wrapDelta(prev.s, c.s, pathLen).toFixed(3),
              dVisD: +(c.d - prev.d).toFixed(3), dSimS: +wrapDelta(prev.simS, c.simS, pathLen).toFixed(3),
              dSimD: +(c.simD - prev.simD).toFixed(3), dSepS: +(c.sepS - prev.sepS).toFixed(3),
              dSepD: +(c.sepD - prev.sepD).toFixed(3), sepS: +c.sepS.toFixed(2), sepD: +c.sepD.toFixed(2),
              v: +c.v.toFixed(1), inPit: c.inPit, close: !!closeFlag[i][f], vis: c.vis,
            });
            worstJumps.sort((a, b) => b.excessM - a.excessM);
            if (worstJumps.length > 20) worstJumps.length = 20;
          }
        }

        if (closeFlag[i][f]) {
          closeCarActiveSec += wallDt;
          const dSepD = c.sepD - prev.sepD;
          const dSepS = c.sepS - prev.sepS;
          // Count meaningful separator correction reversals (> 2 mm lateral, > 5 mm longitudinal)
          if (Math.abs(dSepD) > 0.002) {
            const dir = dSepD > 0 ? 1 : -1;
            if (lastSepDDir !== 0 && dir !== lastSepDDir) {
              sepLatSignFlips++;
              if (t - lastSepDTime < 1.0) sepFastRevLat++;
            }
            lastSepDDir = dir;
            lastSepDTime = t;
          }
          if (Math.abs(dSepS) > 0.005) {
            const dir = dSepS > 0 ? 1 : -1;
            if (lastSepSDir !== 0 && dir !== lastSepSDir) {
              sepLonSignFlips++;
              if (t - lastSepSTime < 1.0) sepFastRevLon++;
            }
            lastSepSDir = dir;
            lastSepSTime = t;
          }
        } else {
          lastSepDDir = 0;
          lastSepSDir = 0;
        }
      }

      if (running && closeFlag[i][f]) {
        flushLoneRun();
        runT.push(t);
        runD.push(c.d);
        runS.push(unwS);
        runH.push(unwH);
        runYaw.push(c.yaw);
        runSepD.push(c.sepD);
        runSepS.push(c.sepS);
        runSimD.push(c.simD);
        runSimS.push(unwSimS);
      } else if (running) {
        flushCloseRun();
        runLoneT.push(t);
        runLoneD.push(c.d);
        runLoneS.push(unwS);
        runLoneH.push(unwH);
      } else {
        flushCloseRun();
        flushLoneRun();
      }
    }
    flushCloseRun();
    flushLoneRun();
  }

  return {
    frames: nF,
    simSpeed,
    wallSec: +totalWallSec.toFixed(2),
    fps: +(1000 / Math.max(1, meanDtMs)).toFixed(1),
    dtMs: {
      min: +(dts.length ? Math.min(...dts) : 0).toFixed(1),
      mean: +meanDtMs.toFixed(1),
      max: +(dts.length ? Math.max(...dts) : 0).toFixed(1),
    },
    closePairs: {
      pairFrameSamples: closePairSamples,
      activeCarSec: +closeCarActiveSec.toFixed(2),
      minPairDistM: Number.isFinite(minPairDistM) ? +minPairDistM.toFixed(3) : null,
      sepLatHp15Mm: {
        rms: +rms(closeSepLatHpMm).toFixed(1),
        p95: +percentile(closeSepLatHpMm, 0.95).toFixed(1),
        peak: +(closeSepLatHpMm.length ? Math.max(...closeSepLatHpMm) : 0).toFixed(1),
      },
      sepLonHp15Mm: {
        rms: +rms(closeSepLonHpMm).toFixed(1),
        p95: +percentile(closeSepLonHpMm, 0.95).toFixed(1),
        peak: +(closeSepLonHpMm.length ? Math.max(...closeSepLonHpMm) : 0).toFixed(1),
      },
      yawHp15Deg: {
        rms: +rms(closeYawHpDeg).toFixed(3),
        p95: +percentile(closeYawHpDeg, 0.95).toFixed(3),
        peak: +(closeYawHpDeg.length ? Math.max(...closeYawHpDeg) : 0).toFixed(3),
      },
      latHp15Mm: {
        rms: +rms(closeLatHpMm).toFixed(1),
        p95: +percentile(closeLatHpMm, 0.95).toFixed(1),
        peak: +(closeLatHpMm.length ? Math.max(...closeLatHpMm) : 0).toFixed(1),
      },
      lonHp15Mm: {
        rms: +rms(closeLonHpMm).toFixed(1),
        p95: +percentile(closeLonHpMm, 0.95).toFixed(1),
        peak: +(closeLonHpMm.length ? Math.max(...closeLonHpMm) : 0).toFixed(1),
      },
      headHp15Deg: {
        rms: +rms(closeHeadHpDeg).toFixed(3),
        p95: +percentile(closeHeadHpDeg, 0.95).toFixed(3),
        peak: +(closeHeadHpDeg.length ? Math.max(...closeHeadHpDeg) : 0).toFixed(3),
      },
      preSepLatHp15Mm: {
        rms: +rms(closeSimLatHpMm).toFixed(1),
        peak: +(closeSimLatHpMm.length ? Math.max(...closeSimLatHpMm) : 0).toFixed(1),
      },
      preSepLonHp15Mm: {
        rms: +rms(closeSimLonHpMm).toFixed(1),
        peak: +(closeSimLonHpMm.length ? Math.max(...closeSimLonHpMm) : 0).toFixed(1),
      },
      loneCarLatHp15Mm: {
        rms: +rms(loneLatHpMm).toFixed(1),
        peak: +(loneLatHpMm.length ? Math.max(...loneLatHpMm) : 0).toFixed(1),
      },
      loneCarHeadHp15Deg: {
        rms: +rms(loneHeadHpDeg).toFixed(3),
        peak: +(loneHeadHpDeg.length ? Math.max(...loneHeadHpDeg) : 0).toFixed(3),
      },
      sepFlipsPerCarSec: {
        lat: +(closeCarActiveSec > 0 ? sepLatSignFlips / closeCarActiveSec : 0).toFixed(2),
        lon: +(closeCarActiveSec > 0 ? sepLonSignFlips / closeCarActiveSec : 0).toFixed(2),
        latCount: sepLatSignFlips,
        lonCount: sepLonSignFlips,
        fastRevLatLt1s: sepFastRevLat,
        fastRevLonLt1s: sepFastRevLon,
      },
    },
    jumps: {
      beyondSpeedDtPlus03m: jumpCount,
      gt5mInOneFrame: bigJump5mCount,
      maxJumpExcessM: +maxJumpExcessM.toFixed(3),
      maxFrameMoveM: +maxMoveM.toFixed(3),
      topEvents: worstJumps.slice(0, 8),
    },
    visibility: {
      runningVisFlips: visFlipRunningCount,
      hiddenRunningFrames,
      lodRigHiddenFrames,
      sampleEvents: hiddenRunningEvents.slice(0, 6),
    },
    separatorPeakM: {
      lat: +maxAbsSepLatM.toFixed(3),
      lon: +maxAbsSepLonM.toFixed(3),
    },
  };
}

// ------------------------------------------------------------------ boot race
const url = `http://127.0.0.1:${port}/dev/fm_race_engineer-session.html?circuit=${encodeURIComponent(CIRCUIT)}&laps=12&cars=22&weather=dry&q=${encodeURIComponent(QUALITY)}&autostart=1&seed=${SEED}`;
console.log(`[car-jitter] booting ${CIRCUIT} (${TAG}) -> ${url}`);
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

const pathLen = await page.evaluate(() => window.__fm.view.path.length);

// Install per-frame all-car sampler around view.render() + ring-buffered worst-case 10-frame strip capturer
await page.evaluate(() => {
  const fm = window.__fm;
  const view = fm.view;
  const origUpdate = view.update.bind(view);
  const origRender = view.render.bind(view);
  let lastUpdDt = 0;
  view.update = function (snap, dt) {
    lastUpdDt = typeof dt === 'number' && dt > 0 ? dt : 0;
    return origUpdate(snap, dt);
  };
  let activeFrames = null;
  let stripCfg = null;
  const atTmp = {};

  function getRigVisible(car) {
    if (!car || !car.group) return false;
    if (!car.group.visible) return false;
    // Check active LOD chassis root visibility if exposed
    const ch = car.chassis;
    if (ch && ch.visible === false) return false;
    return true;
  }

  function grabAllCars() {
    const snap = fm.race.snapshot();
    const bySnap = new Map();
    for (const sc of snap.cars) bySnap.set(sc.driverId, sc);
    const cam = view.camera3d;
    const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z;
    const cars = [];
    for (let i = 0; i < view.cars.length; i++) {
      const c = view.cars[i];
      const sc = bySnap.get(c.id) || {};
      const g = c.car.group;
      const sp = view.path.at(c.simS != null ? c.simS : c.s, atTmp);
      const simX = sp.x + sp.nx * (c.simD != null ? c.simD : c.d);
      const simZ = sp.z + sp.nz * (c.simD != null ? c.simD : c.d);
      cars.push({
        id: c.id,
        pos: c.pos,
        x: g.position.x,
        y: g.position.y,
        z: g.position.z,
        h: g.rotation.y,
        s: c.s,
        d: c.d,
        k: c.k || 0,
        yaw: c.yaw || 0,
        v: c.v || 0,
        vis: !!g.visible,
        rigVis: getRigVisible(c.car),
        lod: c.lod,
        cHidden: !!c.hidden,
        cOut: !!c.out,
        snapOut: !!sc.out,
        snapHidden: !!sc.hidden,
        inPit: !!sc.inPit,
        pitPhase: sc.pitPhase || '',
        lapsDown: sc.lapsDown || 0,
        simS: c.simS != null ? c.simS : c.s,
        simD: c.simD != null ? c.simD : c.d,
        simX,
        simZ,
        sepS: c.sepS || 0,
        sepD: c.sepD || 0,
        sepSVel: c.sepSVel || 0,
        sepDVel: c.sepDVel || 0,
        sepSide: c.sepSide || 0,
        distCam: Math.hypot(g.position.x - cx, g.position.y - cy, g.position.z - cz),
      });
    }
    return {
      t: performance.now() / 1000,
      updDt: lastUpdDt,
      simT: snap.t,
      phase: snap.phase,
      flag: snap.flag,
      scOut: !!(snap.sc && snap.sc.out),
      cars,
    };
  }

  function blitThumb(srcCanvas) {
    const tc = document.createElement('canvas');
    tc.width = 384; tc.height = 216;
    tc.getContext('2d').drawImage(srcCanvas, 0, 0, tc.width, tc.height);
    return tc;
  }

  view.render = function () {
    origRender();
    const frame = (activeFrames || stripCfg) ? grabAllCars() : null;
    if (activeFrames && frame) activeFrames.push(frame);
    if (stripCfg && !stripCfg.done && frame) {
      const src = view.renderer.domElement;
      const thumb = blitThumb(src);
      let label = `t=${frame.simT.toFixed(2)}s`;
      let triggeredNow = false;
      if (stripCfg.prevFrame) {
        const dt = Math.max(1e-4, frame.t - stripCfg.prevFrame.t);
        let worstEx = 0, worstCar = null, worstMove = 0, worstDSepS = 0, worstDSepD = 0;
        for (let i = 0; i < frame.cars.length; i++) {
          const c = frame.cars[i], p = stripCfg.prevFrame.cars[i];
          if (c.snapOut || c.snapHidden || p.snapOut || p.snapHidden) continue;
          const mv = Math.hypot(c.x - p.x, c.z - p.z);
          const allow = Math.max(c.v, p.v, 0.5) * stripCfg.speed * dt + 0.30;
          const ex = mv - allow;
          const dSepS = Math.abs(c.sepS - p.sepS);
          const dSepD = Math.abs(c.sepD - p.sepD);
          if (ex > worstEx || (!c.vis && p.vis)) {
            worstEx = Math.max(worstEx, ex);
            worstCar = c;
            worstMove = mv;
            worstDSepS = c.sepS - p.sepS;
            worstDSepD = c.sepD - p.sepD;
          }
          if (!stripCfg.triggered && (ex > 1.2 || dSepS > 1.5 || (!c.vis && p.vis))) {
            triggeredNow = true;
          }
        }
        if (worstCar) {
          label = `t=${frame.simT.toFixed(2)} ${worstCar.id.slice(0, 6)} mv=${worstMove.toFixed(1)}m dS=${worstDSepS.toFixed(1)} dD=${worstDSepD.toFixed(2)}`;
        }
      }
      if (!stripCfg.triggered) {
        stripCfg.pre.push({ thumb, label, simT: frame.simT });
        if (stripCfg.pre.length > 4) stripCfg.pre.shift();
        if (triggeredNow || (stripCfg.forceAtSimT != null && frame.simT >= stripCfg.forceAtSimT)) {
          stripCfg.triggered = true;
          stripCfg.triggerReason = triggeredNow ? 'jump_or_vis_event' : 'dense_pack_fallback';
          stripCfg.frames = stripCfg.pre.slice();
        }
      } else {
        stripCfg.frames.push({ thumb, label, simT: frame.simT });
        if (stripCfg.frames.length >= 10) {
          stripCfg.done = true;
        }
      }
      stripCfg.prevFrame = frame;
    }
  };

  window.__startCarCapture = () => {
    view.resetOverlapStats();
    activeFrames = [];
  };
  window.__stopCarCapture = () => {
    const out = activeFrames || [];
    activeFrames = null;
    const overlap = view.getOverlapStats();
    const restOv = (() => {
      // Measure overlap specifically among slow/stopped cars (< 1 m/s)
      const slow = view.cars.filter(c => !c.hidden && (c.v || 0) < 1.0);
      return slow.length;
    })();
    return { frames: out, overlap, slowCount: restOv };
  };
  window.__armStrip = (speed, forceAtSimT) => {
    stripCfg = { speed, forceAtSimT, pre: [], frames: [], triggered: false, done: false, prevFrame: null, triggerReason: '' };
  };
  window.__finishStrip = () => {
    if (!stripCfg) return null;
    const list = stripCfg.frames.length ? stripCfg.frames : stripCfg.pre;
    if (!list.length) return null;
    const cols = 5, rows = Math.ceil(list.length / cols), tw = 384, th = 216;
    const c = document.createElement('canvas');
    c.width = cols * tw; c.height = rows * th;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < list.length; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      const ox = col * tw, oy = row * th;
      ctx.drawImage(list[i].thumb, ox, oy);
      ctx.fillStyle = 'rgba(8,10,16,0.80)';
      ctx.fillRect(ox, oy, tw, 20);
      ctx.fillStyle = '#ffe566';
      ctx.font = '600 11px monospace';
      ctx.fillText(`f${String(i).padStart(2, '0')} ${list[i].label}`, ox + 4, oy + 14);
    }
    const reason = stripCfg.triggerReason || 'partial';
    stripCfg = null;
    return { png: c.toDataURL('image/png'), count: list.length, reason };
  };
});

async function runWindow(name, speed, durMs, cameraMode = 'chase') {
  await page.evaluate(({ speed, cameraMode }) => {
    window.__fm.api.setSpeed(speed);
    if (cameraMode) window.__fm.api.camera(cameraMode);
  }, { speed, cameraMode });
  await page.waitForTimeout(350);
  await page.evaluate(() => window.__startCarCapture());
  await page.waitForTimeout(durMs);
  const res = await page.evaluate(() => window.__stopCarCapture());
  const metrics = analyzeScenario(res.frames, pathLen, speed);
  metrics.overlap = res.overlap;
  const cp = metrics.closePairs || {};
  console.log(
    `  ${CIRCUIT} ${name.padEnd(11)} | f=${String(metrics.frames).padStart(3)} fps=${String(metrics.fps).padStart(4)}` +
    ` | sepLat=${String(cp.sepLatHp15Mm?.rms).padStart(4)}/${String(cp.sepLatHp15Mm?.peak).padStart(5)}mm` +
    ` | totLat=${String(cp.latHp15Mm?.rms).padStart(5)}/${String(cp.latHp15Mm?.peak).padStart(6)}mm` +
    ` (sim=${cp.preSepLatHp15Mm?.rms}/${cp.preSepLatHp15Mm?.peak}, lone=${cp.loneCarLatHp15Mm?.rms})` +
    ` | yaw=${String(cp.yawHp15Deg?.peak).padStart(5)}deg` +
    ` | sepRev<1s=${cp.sepFlipsPerCarSec?.fastRevLatLt1s}/${cp.sepFlipsPerCarSec?.fastRevLonLt1s}` +
    ` | jmp=${metrics.jumps?.beyondSpeedDtPlus03m} (>5m:${metrics.jumps?.gt5mInOneFrame}, maxEx=${metrics.jumps?.maxJumpExcessM}m)` +
    ` | visFlip=${metrics.visibility?.runningVisFlips} hid=${metrics.visibility?.hiddenRunningFrames}` +
    ` | ovRest=${res.overlap?.restMaxOverlapM}m ovMax=${res.overlap?.maxOverlapM}m`
  );
  return metrics;
}

const report = {
  tag: TAG,
  circuit: CIRCUIT,
  quality: QUALITY,
  seed: SEED,
  scenarios: {},
  strip: null,
  errors: [],
};

// 1. RACE START PACK (1x real-time from lights-out through Turn 1 braking zone)
await page.evaluate(() => {
  const fm = window.__fm;
  const s = fm.race.snapshot();
  const p6 = s.cars.find(c => c.pos === 6) || s.cars[5] || s.cars[0];
  if (p6) fm.api.focus(p6.driverId);
  fm.api.camera('chase');
  fm.api.setSpeed(1);
  if (fm.waiting) fm.api.start();
});
// Wait until lights go out (phase === 'racing') so we measure pure race-start pack motion
for (let i = 0; i < 120; i++) {
  const ph = await page.evaluate(() => window.__fm.race.snapshot().phase);
  if (ph === 'racing' || ph === 'race') break;
  await page.waitForTimeout(150);
}
if (DO_STRIP) {
  const startSimT = await page.evaluate(() => window.__fm.race.snapshot().t || 0);
  const fallbackT = startSimT + (CIRCUIT === 'spa' ? 11.5 : 8.5);
  await page.evaluate(t => window.__armStrip(1, t), fallbackT);
}
report.scenarios.start_1x = await runWindow('start_1x', 1, 16000, 'chase');

if (DO_STRIP) {
  const st = await page.evaluate(() => window.__finishStrip());
  if (st && st.png) {
    const outPng = path.join(OUT, `strip-${CIRCUIT}-${TAG}.png`);
    fs.writeFileSync(outPng, Buffer.from(st.png.replace(/^data:image\/png;base64,/, ''), 'base64'));
    report.strip = { file: path.relative(ROOT, outPng), frames: st.count, reason: st.reason };
    console.log(`[car-jitter] saved strip ${report.strip.file} (${st.count} frames, ${st.reason})`);
  }
}

// 2. DRS-TRAIN / CLOSE PACK BATTLE (1x, 2x, 4x)
await page.evaluate(() => {
  // Focus on whichever running car currently has the closest neighbor
  const fm = window.__fm;
  const cars = fm.view.cars.filter(c => !c.out && !c.hidden);
  let best = cars[0], bestD = 1e9;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const d = Math.hypot(cars[i].x - cars[j].x, cars[i].z - cars[j].z);
      if (d < bestD) { bestD = d; best = cars[i]; }
    }
  }
  if (best) fm.api.focus(best.id);
});
report.scenarios.battle_1x = await runWindow('battle_1x', 1, 5000, 'chase');
report.scenarios.battle_2x = await runWindow('battle_2x', 2, 5000, 'chase');
report.scenarios.battle_4x = await runWindow('battle_4x', 4, 5000, 'chase');

// 3. SAFETY CAR QUEUE (deploy real SC, bunch top 6 behind SC in real rAF, then measure 1x & 2x)
await page.evaluate(() => {
  const fm = window.__fm;
  const R = fm.race.R;
  if (!R.sc && typeof R.deploySC === 'function') R.deploySC('Audit SC', true);
  if (R.sc && R.roadLead) {
    const L = R.L;
    R.sc.s = (R.roadLead.s + 22) % L;
    R.sc.tau = R.trk.tauOfS(R.sc.s);
    R.sc.d = R.trk.lineD(R.sc.s);
    R.sc.wait = false;
    R.sc.ghost = false;
    R.sc.picked = true;
    R.sc.bunched = true;
    const queue = R.cars.filter(c => !c.out && !c.inPit && !c.finished).sort((a, b) => a.pos - b.pos).slice(0, 6);
    queue.forEach((c, idx) => {
      c.s = (R.sc.s - 10 - idx * 8.5 + L) % L;
      c.tau = R.trk.tauOfS(c.s);
      c.d = R.trk.lineD(c.s);
      c.v = Math.min(c.v || 28, 30);
    });
    fm.api.focus(R.roadLead.driverId);
  }
  fm.api.setSpeed(2);
  fm.api.camera('heli');
});
await page.waitForTimeout(2200);
report.scenarios.sc_1x = await runWindow('sc_1x', 1, 5000, 'heli');
report.scenarios.sc_2x = await runWindow('sc_2x', 2, 4500, 'heli');

// 4. PIT LANE & DOUBLE STACK (clear SC, box 4 cars incl. teammates near pit entry, measure 1x & 2x)
await page.evaluate(() => {
  const fm = window.__fm;
  const R = fm.race.R;
  if (R.sc) {
    const idx = R.ring.indexOf(R.sc);
    if (idx >= 0) R.ring.splice(idx, 1);
    R.sc = null;
  }
  R.flag = 'green';
  R.phase = 'racing';
  for (const c of R.cars) if (!c.finished && !c.out) c.cap = 1;
  const entryS = R.P.entryS;
  const running = R.cars.filter(c => !c.out && !c.inPit && !c.finished);
  // Pick a team with 2 running cars and position them + 2 rivals before pit entry for real double-stack
  const byTeam = new Map();
  for (const c of running) {
    if (!byTeam.has(c.teamId)) byTeam.set(c.teamId, []);
    byTeam.get(c.teamId).push(c);
  }
  let pair = null;
  for (const arr of byTeam.values()) if (arr.length >= 2) { pair = arr.slice(0, 2); break; }
  const pick = pair ? pair.concat(running.filter(c => !pair.includes(c)).slice(0, 2)) : running.slice(0, 4);
  const L = R.L;
  pick.forEach((c, idx) => {
    const s = (entryS - 110 - idx * 14 + L) % L;
    c.s = s;
    c.tau = R.trk.tauOfS(s);
    c.d = R.P.sign * Math.max(1.5, R.trk.halfW(s) - 2.2);
    c.v = Math.min(c.v || 35, 38);
    c.box = { compound: c.tyre.compound === 'H' ? 'M' : 'H', when: 'now', manual: true };
  });
  if (pick[0]) fm.api.focus(pick[0].driverId);
  fm.api.setSpeed(2);
  fm.api.camera('pit');
});
// Wait in real time until at least 1 car enters pit lane
for (let i = 0; i < 60; i++) {
  const inPit = await page.evaluate(() => window.__fm.race.snapshot().cars.some(c => c.inPit));
  if (inPit) break;
  await page.waitForTimeout(150);
}
report.scenarios.pit_1x = await runWindow('pit_1x', 1, 6000, 'pit');
report.scenarios.pit_2x = await runWindow('pit_2x', 2, 5000, 'pit');

// 5. LAPPED TRAFFIC (position 2 slower lapped backmarkers just ahead of the leader, measure 1x & 4x)
await page.evaluate(() => {
  const fm = window.__fm;
  const R = fm.race.R;
  const running = R.cars.filter(c => !c.out && !c.inPit && !c.finished).sort((a, b) => a.pos - b.pos);
  if (running.length >= 4) {
    const lead = running[0];
    const b1 = running[running.length - 1];
    const b2 = running[running.length - 2];
    const L = R.L;
    b1.lapsDone = Math.max(0, lead.lapsDone - 1);
    b2.lapsDone = Math.max(0, lead.lapsDone - 1);
    b1.s = (lead.s + 22) % L; b1.tau = R.trk.tauOfS(b1.s); b1.d = R.trk.lineD(b1.s); b1.v = Math.max(15, lead.v * 0.78); b1.slowT = 6; b1.slowF = 0.80;
    b2.s = (lead.s + 44) % L; b2.tau = R.trk.tauOfS(b2.s); b2.d = R.trk.lineD(b2.s); b2.v = Math.max(15, lead.v * 0.80); b2.slowT = 6; b2.slowF = 0.82;
    fm.api.focus(lead.driverId);
  }
  fm.api.setSpeed(1);
  fm.api.camera('chase');
});
await page.waitForTimeout(500);
report.scenarios.lapped_1x = await runWindow('lapped_1x', 1, 5000, 'chase');
report.scenarios.lapped_4x = await runWindow('lapped_4x', 4, 4500, 'chase');

report.errors = errors;
const outJson = path.join(OUT, `car-jitter-${CIRCUIT}-${TAG}.json`);
fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
console.log(`[car-jitter] wrote ${path.relative(ROOT, outJson)} (errors=${errors.length})`);

await browser.close();
server.close();
if (errors.length) {
  console.error('[car-jitter] errors:\n' + errors.join('\n'));
  process.exitCode = 1;
}
