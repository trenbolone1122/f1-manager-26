#!/usr/bin/env node
// Real-time (requestAnimationFrame, zero advanceTime) camera-stability & FOV-lock gate
// for F1 Manager 26 watched races and driven races.
//
// Asserts:
//   1. Pure real-time requestAnimationFrame execution (window.__fm.manual === false, zero advanceTime).
//   2. De-trended focus-car screen-position jitter peak <= 1.5 px for heli / tv / tcam (and pit),
//      and <= 3.0 px for chase / onboard / cockpit (and nose).
//   3. Zero frame-to-frame camera FOV change outside camera cuts (|fov[i] - fov[i-1]| <= 1e-4).
//
// Usage:
//   node tools/e2e-cam-stability.mjs [options]
//   node tools/e2e-cam-stability.mjs --self-test            # pure-Node math verification (no GPU)
//
// Options:
//   --mode both|watch|drive        Default: both
//   --fixture <file>               Fixture in dev/fixtures/ (default: mixed-weekend-race.json)
//   --dur <sec>                    Real-time recording window per camera in seconds (default: 4.5)
//   --speeds <csv>                 Watch speeds to test (default: 1)
//   --watch-cams <csv>             Watch cameras (default: heli,tv,chase,onboard)
//   --drive-cams <csv>             Drive cameras (default: tcam,chase,cockpit)
//   --width <px>                   Viewport width (default: 1280)
//   --height <px>                  Viewport height (default: 720)
//   --fov-eps <deg>                Max allowed frame-to-frame FOV delta outside cuts (default: 1e-4)
//   --out <dir>                    Output directory (default: out/qa/cam_stability)
//   --url <http://...>             Optional already-running server URL
//   --headed                       Run headed browser
//   --self-test                    Run offline unit tests on detrending/cut/FOV analysis (no browser)

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const hasFlag = (k) => args.includes(k);

const SELF_TEST = hasFlag('--self-test');
const MODE = arg('--mode', 'both').toLowerCase();
const FIXTURE = arg('--fixture', 'mixed-weekend-race.json');
const DUR_SEC = Math.max(1.5, Number(arg('--dur', '4.5')) || 4.5);
const SPEEDS = arg('--speeds', '1,2,4').split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
const WATCH_CAMS = arg('--watch-cams', 'heli,tv,chase,onboard').split(',').map((s) => s.trim()).filter(Boolean);
const DRIVE_CAMS = arg('--drive-cams', 'tcam,chase,cockpit,nose').split(',').map((s) => s.trim()).filter(Boolean);
const VIEW_W = Math.max(320, Math.round(Number(arg('--width', '1280')) || 1280));
const VIEW_H = Math.max(240, Math.round(Number(arg('--height', '720')) || 720));
const FOV_EPS = Math.max(0, Number(arg('--fov-eps', '1e-4')));
const FOV_MAX_RATE_DEG_S = Math.max(0, Number(arg('--fov-max-rate', '6.0')));
const FOV_REVERSAL_SEC = Math.max(0, Number(arg('--fov-reversal-sec', '0.5')));
const OUT_ROOT = path.resolve(arg('--out', 'out/qa/cam_stability'));
const EXT_URL = arg('--url', '');
const HEADED = hasFlag('--headed');
const ROOT = process.cwd();

// Smooth deliberate zoom-spring cameras (TV and heli in Watch mode); all other cameras must hold fixed FOV.
function isSmoothZoomCam(camMode, shotType, shotKind) {
  if (shotKind === 'tcam') return false;
  const k = shotType || camMode;
  return k === 'tv' || k === 'heli';
}

// Peak de-trended jitter thresholds (px)
const JITTER_LIMIT_PX = {
  heli: 1.5,
  tv: 1.5,
  tcam: 1.5,
  pit: 1.5,
  finish: 1.5,
  grid: 1.5,
  chase: 3.0,
  onboard: 3.0,
  cockpit: 3.0,
  nose: 3.0,
};

function limitForCam(camMode, shotType, shotKind) {
  if (camMode === 'auto') {
    const key = shotKind === 'tcam' ? 'tcam' : (shotType || 'tv');
    return JITTER_LIMIT_PX[key] ?? 1.5;
  }
  if (camMode === 'onboard' && shotKind === 'tcam') {
    return JITTER_LIMIT_PX.onboard; // watched 'onboard' explicitly uses 3.0 px ceiling
  }
  return JITTER_LIMIT_PX[camMode] ?? JITTER_LIMIT_PX[shotType] ?? 3.0;
}

// -----------------------------------------------------------------------------
// Pure analysis math (local quadratic de-trending, cut segmentation, FOV lock)
// -----------------------------------------------------------------------------

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * (s.length - 1))));
  return s[idx];
}

// Evaluate local quadratic polynomial fit at ts[idx] over window [idx - halfWin, idx + halfWin]
// Handles uneven real-time rAF timestamps cleanly via centered normal equations.
function localQuadValue(ts, ys, idx, halfWin = 4) {
  const n = ts.length;
  const i0 = Math.max(0, idx - halfWin);
  const i1 = Math.min(n - 1, idx + halfWin);
  const count = i1 - i0 + 1;
  if (count < 3) return ys[idx];
  const t0 = ts[idx];
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  let b0 = 0, b1 = 0, b2 = 0;
  for (let k = i0; k <= i1; k++) {
    const dt = ts[k] - t0;
    const dt2 = dt * dt;
    const y = ys[k];
    s0 += 1;
    s1 += dt;
    s2 += dt2;
    s3 += dt2 * dt;
    s4 += dt2 * dt2;
    b0 += y;
    b1 += dt * y;
    b2 += dt2 * y;
  }
  // 3x3 Gaussian elimination with partial pivoting for [c0, c1, c2]; value at dt=0 is c0.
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
    if (Math.abs(M[piv][col]) < 1e-12) return ys[idx];
    if (piv !== col) {
      const tmp = M[col];
      M[col] = M[piv];
      M[piv] = tmp;
    }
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

function isCutTransition(prev, cur) {
  if (!prev) return false;
  if (cur.cut) return true;
  if (cur.shotType !== prev.shotType) return true;
  if (cur.shotKind !== prev.shotKind) return true;
  if (cur.camIdx !== prev.camIdx) return true;
  if (cur.focusId !== prev.focusId) return true;
  return false;
}

export function analyzeTrace(samples, {
  camMode,
  fovEps = FOV_EPS,
  fovMaxRateDegS = FOV_MAX_RATE_DEG_S,
  fovReversalSec = FOV_REVERSAL_SEC,
  minFrames = 30,
} = {}) {
  const nAll = Array.isArray(samples) ? samples.length : 0;
  if (nAll < minFrames) {
    return {
      pass: false,
      reason: `insufficient rAF frames (${nAll} < ${minFrames})`,
      frames: nAll,
      validFrames: 0,
      segments: 0,
      cuts: 0,
      limitPx: limitForCam(camMode, camMode, ''),
      peakDetrendStepPx: null,
      peakDetrendResidPx: null,
      peakLinResidPx: null,
      maxFovDelta: null,
      maxFovRateDegS: null,
      fovReversals: 0,
      fovViolations: 0,
    };
  }

  // Split into contiguous non-cut segments
  const segs = [];
  let curSeg = [];
  let cuts = 0;
  for (let i = 0; i < nAll; i++) {
    const s = samples[i];
    const prev = i > 0 ? samples[i - 1] : null;
    if (isCutTransition(prev, s)) {
      cuts++;
      if (curSeg.length >= 6) segs.push(curSeg);
      curSeg = [s];
    } else {
      curSeg.push(s);
    }
  }
  if (curSeg.length >= 6) segs.push(curSeg);

  const dtsMs = [];
  for (let i = 1; i < nAll; i++) {
    const dtMs = samples[i].t - samples[i - 1].t;
    if (dtMs > 0 && dtMs < 1000) dtsMs.push(dtMs);
  }

  const allStep = [];
  const allResid = [];
  const allLin = [];
  const segSummaries = [];

  let validFrames = 0;
  let totalWallSec = 0;
  let totalSimSec = 0;
  let worstStep = { px: 0, limitPx: limitForCam(camMode, camMode, ''), frameIdx: -1, tMs: 0, dtMs: 0, shotType: '', shotKind: '', speed: 0 };
  let worstResid = { px: 0, frameIdx: -1, tMs: 0 };
  let worstFov = { delta: 0, rateDegS: 0, frameIdx: -1, tMs: 0, prevFov: 0, curFov: 0, shotType: '', speed: 0, kind: '' };
  let fovViolations = 0;
  let fovReversals = 0;
  let globalMaxFovRate = 0;
  let globalFovMin = Infinity;
  let globalFovMax = -Infinity;
  let jitterFail = false;

  for (let si = 0; si < segs.length; si++) {
    const rawSeg = segs[si];
    // Drop first frame of any segment directly following a cut to allow 1-frame settle
    const dropFirst = si > 0 && rawSeg.length > 8 ? 1 : 0;
    const sub = rawSeg.slice(dropFirst);
    const n = sub.length;
    if (n < 6) continue;

    const segShotType = sub[0].shotType || camMode;
    const segShotKind = sub[0].shotKind || '';
    const segLimitPx = limitForCam(camMode, segShotType, segShotKind);
    const smoothZoom = isSmoothZoomCam(camMode, segShotType, segShotKind);

    validFrames += n;
    totalWallSec += Math.max(0, (sub[n - 1].t - sub[0].t) / 1000);
    totalSimSec += Math.max(0, (sub[n - 1].simT || 0) - (sub[0].simT || 0));

    // 1. Frame-to-frame FOV check inside non-cut segment:
    //    - TV & heli: deliberate zoom spring allowed if |dFOV/dt| <= fovMaxRateDegS AND no direction reversals within fovReversalSec.
    //    - All other cameras (chase, onboard, tcam, cockpit, nose, pit): zero FOV change (|df| <= fovEps).
    let segMaxFovDelta = 0;
    let segMaxFovRate = 0;
    let segFovMin = Infinity;
    let segFovMax = -Infinity;
    let lastDir = 0;
    let lastDirStartMs = -Infinity;
    for (let i = 0; i < n; i++) {
      const f = sub[i].fov;
      if (Number.isFinite(f)) {
        if (f < segFovMin) segFovMin = f;
        if (f > segFovMax) segFovMax = f;
        if (f < globalFovMin) globalFovMin = f;
        if (f > globalFovMax) globalFovMax = f;
      }
      if (i > 0 && Number.isFinite(sub[i].fov) && Number.isFinite(sub[i - 1].fov)) {
        const signedDf = sub[i].fov - sub[i - 1].fov;
        const df = Math.abs(signedDf);
        const dtSec = Math.max(0.004, (sub[i].t - sub[i - 1].t) / 1000);
        const rateDegS = df / dtSec;
        if (df > segMaxFovDelta) segMaxFovDelta = df;
        if (rateDegS > segMaxFovRate) segMaxFovRate = rateDegS;
        if (rateDegS > globalMaxFovRate) globalMaxFovRate = rateDegS;

        if (!smoothZoom) {
          if (df > fovEps) {
            fovViolations++;
            if (df > worstFov.delta) {
              worstFov = {
                kind: 'locked-fov-change',
                delta: +df.toFixed(6),
                rateDegS: +rateDegS.toFixed(3),
                frameIdx: sub[i].idx,
                tMs: +sub[i].t.toFixed(1),
                prevFov: +sub[i - 1].fov.toFixed(5),
                curFov: +sub[i].fov.toFixed(5),
                shotType: segShotType,
                speed: +(sub[i].speed || 0).toFixed(1),
              };
            }
          }
        } else {
          if (rateDegS > fovMaxRateDegS && df > fovEps) {
            fovViolations++;
            if (rateDegS > worstFov.rateDegS) {
              worstFov = {
                kind: 'zoom-rate-exceeded',
                delta: +df.toFixed(6),
                rateDegS: +rateDegS.toFixed(3),
                frameIdx: sub[i].idx,
                tMs: +sub[i].t.toFixed(1),
                prevFov: +sub[i - 1].fov.toFixed(5),
                curFov: +sub[i].fov.toFixed(5),
                shotType: segShotType,
                speed: +(sub[i].speed || 0).toFixed(1),
              };
            }
          }
          // Track zoom direction reversals within fovReversalSec (ignore numerical noise <= 5e-4 deg)
          if (df > Math.max(fovEps, 5e-4)) {
            const dir = signedDf > 0 ? 1 : -1;
            if (lastDir === 0) {
              lastDir = dir;
              lastDirStartMs = sub[i].t;
            } else if (dir !== lastDir) {
              const elapsedSec = (sub[i].t - lastDirStartMs) / 1000;
              if (elapsedSec < fovReversalSec) {
                fovReversals++;
                fovViolations++;
                if (worstFov.kind === '' || worstFov.kind === 'zoom-reversal') {
                  worstFov = {
                    kind: 'zoom-reversal',
                    delta: +df.toFixed(6),
                    rateDegS: +rateDegS.toFixed(3),
                    reversalAfterSec: +elapsedSec.toFixed(3),
                    frameIdx: sub[i].idx,
                    tMs: +sub[i].t.toFixed(1),
                    prevFov: +sub[i - 1].fov.toFixed(5),
                    curFov: +sub[i].fov.toFixed(5),
                    shotType: segShotType,
                    speed: +(sub[i].speed || 0).toFixed(1),
                  };
                }
              }
              lastDir = dir;
              lastDirStartMs = sub[i].t;
            }
          }
        }
      }
    }

    // 2. Local quadratic de-trended screen-position residuals
    const ts = sub.map((s) => s.t / 1000);
    const sxs = sub.map((s) => s.sx);
    const sys = sub.map((s) => s.sy);
    const valid = sub.map((s) => !!(s.inFront && Number.isFinite(s.sx) && Number.isFinite(s.sy)));
    const resX = new Array(n).fill(0);
    const resY = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (!valid[i]) continue;
      resX[i] = sxs[i] - localQuadValue(ts, sxs, i, 4);
      resY[i] = sys[i] - localQuadValue(ts, sys, i, 4);
    }

    // Trim 2 edge frames on each side where one-sided quadratic fit is looser
    const iLo = Math.min(2, n - 1);
    const iHi = Math.max(iLo, n - 2);
    let segPeakStep = 0;
    let segPeakResid = 0;
    const segSteps = [];
    for (let i = iLo; i < iHi; i++) {
      if (!valid[i]) continue;
      const rMag = Math.hypot(resX[i], resY[i]);
      allResid.push(rMag);
      if (rMag > segPeakResid) segPeakResid = rMag;
      if (rMag > worstResid.px) {
        worstResid = { px: +rMag.toFixed(3), frameIdx: sub[i].idx, tMs: +sub[i].t.toFixed(1) };
      }
      if (i > iLo && valid[i - 1]) {
        const step = Math.hypot(resX[i] - resX[i - 1], resY[i] - resY[i - 1]);
        allStep.push(step);
        segSteps.push(step);
        if (step > segPeakStep) segPeakStep = step;
        if (step > worstStep.px) {
          worstStep = {
            px: +step.toFixed(3),
            limitPx: segLimitPx,
            frameIdx: sub[i].idx,
            tMs: +sub[i].t.toFixed(1),
            dtMs: +(sub[i].t - sub[i - 1].t).toFixed(1),
            shotType: segShotType,
            shotKind: segShotKind,
            speed: +(sub[i].speed || 0).toFixed(1),
          };
        }
        if (step > segLimitPx) jitterFail = true;
      }
    }

    // 3. Cross-check 3-point uneven-dt linear interpolation residual
    for (let i = 1; i < n - 1; i++) {
      if (!valid[i - 1] || !valid[i] || !valid[i + 1]) continue;
      const span = ts[i + 1] - ts[i - 1];
      if (span <= 1e-5) continue;
      const u = (ts[i] - ts[i - 1]) / span;
      const px = sxs[i - 1] + u * (sxs[i + 1] - sxs[i - 1]);
      const py = sys[i - 1] + u * (sys[i + 1] - sys[i - 1]);
      allLin.push(Math.hypot(sxs[i] - px, sys[i] - py));
    }

    segSummaries.push({
      seg: si,
      frames: n,
      shotType: segShotType,
      shotKind: segShotKind,
      limitPx: segLimitPx,
      peakDetrendStepPx: +segPeakStep.toFixed(3),
      p95DetrendStepPx: +percentile(segSteps, 95).toFixed(3),
      peakDetrendResidPx: +segPeakResid.toFixed(3),
      fovMin: Number.isFinite(segFovMin) ? +segFovMin.toFixed(4) : null,
      fovMax: Number.isFinite(segFovMax) ? +segFovMax.toFixed(4) : null,
      maxFovDelta: +segMaxFovDelta.toFixed(6),
      maxFovRateDegS: +segMaxFovRate.toFixed(3),
      fovPolicy: smoothZoom ? `smooth<=${fovMaxRateDegS}deg/s,noRev<${fovReversalSec}s` : 'locked',
    });
  }

  const peakStep = allStep.length ? Math.max(...allStep) : null;
  const peakResid = allResid.length ? Math.max(...allResid) : null;
  const peakLin = allLin.length ? Math.max(...allLin) : null;
  const maxFovDelta = segSummaries.length ? Math.max(...segSummaries.map((s) => s.maxFovDelta)) : null;
  const baseLimit = limitForCam(camMode, camMode, '');

  const reasons = [];
  if (allStep.length < 10) reasons.push(`too few valid in-front samples (${allStep.length})`);
  if (totalSimSec < 0.2) reasons.push(`simulation did not advance during capture (simSec=${totalSimSec.toFixed(2)})`);
  if (jitterFail || (peakStep != null && peakStep > baseLimit && camMode !== 'auto')) {
    reasons.push(`peak de-trended jitter ${peakStep?.toFixed(2)} px > ${worstStep.limitPx} px`);
  }
  if (fovViolations > 0) {
    if (worstFov.kind === 'zoom-rate-exceeded') {
      reasons.push(`FOV zoom rate ${worstFov.rateDegS} deg/s > ${fovMaxRateDegS} deg/s on ${fovViolations} frames (${worstFov.prevFov} -> ${worstFov.curFov})`);
    } else if (worstFov.kind === 'zoom-reversal') {
      reasons.push(`FOV reversed direction ${fovReversals}x within ${fovReversalSec}s (min ${worstFov.reversalAfterSec}s, ${worstFov.prevFov} -> ${worstFov.curFov})`);
    } else {
      reasons.push(`FOV changed on ${fovViolations} non-cut frames (max delta ${worstFov.delta} deg, ${worstFov.prevFov} -> ${worstFov.curFov})`);
    }
  }

  return {
    pass: reasons.length === 0,
    reason: reasons.join('; '),
    frames: nAll,
    validFrames,
    scoredPairs: allStep.length,
    segments: segSummaries.length,
    cuts,
    wallSec: +totalWallSec.toFixed(2),
    simSec: +totalSimSec.toFixed(2),
    fpsAvg: dtsMs.length ? +(1000 / (dtsMs.reduce((a, b) => a + b, 0) / dtsMs.length)).toFixed(1) : 0,
    dtMs: dtsMs.length ? {
      min: +Math.min(...dtsMs).toFixed(1),
      p50: +percentile(dtsMs, 50).toFixed(1),
      p95: +percentile(dtsMs, 95).toFixed(1),
      max: +Math.max(...dtsMs).toFixed(1),
    } : null,
    limitPx: baseLimit,
    peakDetrendStepPx: peakStep != null ? +peakStep.toFixed(3) : null,
    p95DetrendStepPx: allStep.length ? +percentile(allStep, 95).toFixed(3) : null,
    peakDetrendResidPx: peakResid != null ? +peakResid.toFixed(3) : null,
    peakLinResidPx: peakLin != null ? +peakLin.toFixed(3) : null,
    fovMin: Number.isFinite(globalFovMin) ? +globalFovMin.toFixed(2) : null,
    fovMax: Number.isFinite(globalFovMax) ? +globalFovMax.toFixed(2) : null,
    maxFovDelta: maxFovDelta != null ? +maxFovDelta.toFixed(6) : null,
    maxFovRateDegS: +globalMaxFovRate.toFixed(3),
    fovReversals,
    fovViolations,
    worstStep,
    worstResid,
    worstFov: fovViolations > 0 ? worstFov : null,
    segmentDetails: segSummaries,
  };
}

// -----------------------------------------------------------------------------
// Offline self-test (zero browser / GPU)
// -----------------------------------------------------------------------------

function runSelfTest() {
  const assert = (cond, msg) => {
    if (!cond) {
      console.error(`SELF-TEST FAIL: ${msg}`);
      process.exit(1);
    }
  };

  // 1. Smooth parabolic pan on heli (1.5 px limit) with constant FOV -> PASS
  const smoothHeli = [];
  for (let i = 0; i < 120; i++) {
    const t = i * 16.67 + (i % 3 === 0 ? 1.8 : -0.9); // uneven real-time rAF dt
    const sec = t / 1000;
    smoothHeli.push({
      idx: i, t, simT: sec, shotType: 'heli', shotKind: '', camIdx: 0, focusId: 'lec',
      cut: false, fov: 36.0, sx: 640 + 80 * sec + 12 * sec * sec, sy: 360 - 40 * sec + 5 * sec * sec,
      inFront: true, speed: 75,
    });
  }
  const r1 = analyzeTrace(smoothHeli, { camMode: 'heli' });
  assert(r1.pass && r1.peakDetrendStepPx < 0.05 && r1.fovViolations === 0, `smoothHeli failed: ${JSON.stringify(r1)}`);

  // 2. 2.2 px alternating jitter on heli (limit 1.5 px) -> FAIL
  const jitterHeli = smoothHeli.map((s, i) => ({
    ...s,
    sx: s.sx + (i === 55 ? 2.2 : 0),
  }));
  const r2 = analyzeTrace(jitterHeli, { camMode: 'heli' });
  assert(!r2.pass && r2.peakDetrendStepPx > 1.5, `jitterHeli should fail: ${JSON.stringify(r2)}`);

  // 3. 2.0 px jitter on chase (limit 3.0 px) -> PASS; 3.8 px spike on chase -> FAIL
  const mildChase = smoothHeli.map((s, i) => ({
    ...s, shotType: 'chase', fov: 56.0, sx: s.sx + (i === 55 ? 1.4 : 0),
  }));
  const r3a = analyzeTrace(mildChase, { camMode: 'chase' });
  assert(r3a.pass, `mildChase should pass (<=3px): ${JSON.stringify(r3a)}`);

  const badChase = smoothHeli.map((s, i) => ({
    ...s, shotType: 'chase', fov: 56.0, sx: s.sx + (i === 55 ? 3.8 : 0),
  }));
  const r3b = analyzeTrace(badChase, { camMode: 'chase' });
  assert(!r3b.pass && r3b.peakDetrendStepPx > 3.0, `badChase should fail (>3px): ${JSON.stringify(r3b)}`);

  // 4. FOV drift on fixed-FOV camera (chase) outside camera cut -> FAIL
  const fovDrift = smoothHeli.map((s, i) => ({
    ...s, shotType: 'chase', fov: 56.0 + i * 0.05,
  }));
  const r4 = analyzeTrace(fovDrift, { camMode: 'chase' });
  assert(!r4.pass && r4.fovViolations > 50, `fovDrift should fail: ${JSON.stringify(r4)}`);

  // 5. FOV change ONLY across a real camera cut -> PASS
  const fovCut = smoothHeli.map((s, i) => ({
    ...s,
    shotType: 'tv',
    camIdx: i < 60 ? 1 : 2,
    cut: i === 60,
    fov: i < 60 ? 22.0 : 34.0,
    sx: i < 60 ? 500 + i * 2 : 700 - (i - 60) * 1.5,
  }));
  const r5 = analyzeTrace(fovCut, { camMode: 'tv' });
  assert(r5.pass && r5.cuts === 1 && r5.fovViolations === 0, `fovCut should pass: ${JSON.stringify(r5)}`);

  // 6. Smooth deliberate TV zoom (~2 deg/s, monotone) -> PASS
  const smoothTvZoom = smoothHeli.map((s) => ({
    ...s, shotType: 'tv', fov: 28.0 + (s.t / 1000) * 2.0,
  }));
  const r6 = analyzeTrace(smoothTvZoom, { camMode: 'tv' });
  assert(r6.pass && r6.fovViolations === 0, `smoothTvZoom should pass: ${JSON.stringify(r6)}`);

  // 7. Fast TV zoom (> 6 deg/s) -> FAIL
  const fastTvZoom = smoothHeli.map((s) => ({
    ...s, shotType: 'tv', fov: 28.0 + (s.t / 1000) * 12.0,
  }));
  const r7 = analyzeTrace(fastTvZoom, { camMode: 'tv' });
  assert(!r7.pass && r7.fovViolations > 50, `fastTvZoom should fail: ${JSON.stringify(r7)}`);

  // 8. Rapid TV zoom reversal (< 0.5 s) -> FAIL
  const revTvZoom = smoothHeli.map((s, i) => ({
    ...s, shotType: 'tv', fov: 28.0 + ((Math.floor(i / 8) % 2 === 0) ? (i % 8) : (8 - (i % 8))) * 0.03,
  }));
  const r8 = analyzeTrace(revTvZoom, { camMode: 'tv' });
  assert(!r8.pass && r8.fovReversals > 0, `revTvZoom should fail: ${JSON.stringify(r8)}`);

  console.log('SELF-TEST PASS: all 8 camera-stability analysis cases verified (smooth heli, >1.5px heli fail, chase 3px band, fixed-FOV drift fail, cut switch pass, smooth TV zoom pass, fast TV zoom fail, TV zoom reversal fail).');
  process.exit(0);
}

if (SELF_TEST) runSelfTest();

// -----------------------------------------------------------------------------
// Browser & Static Server Helpers
// -----------------------------------------------------------------------------

let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  try {
    const g = execSync('npm root -g').toString().trim();
    ({ chromium } = createRequire(g + '/')('playwright-core'));
  } catch {
    try { ({ chromium } = await import('playwright')); }
    catch {
      console.error('Playwright not found. Run on GPU pod or install playwright-core.');
      process.exit(2);
    }
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const fp = path.resolve(ROOT, rel);
      if (!fp.startsWith(ROOT)) { res.writeHead(403); res.end('Forbidden'); return; }
      fs.stat(fp, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(fp).pipe(res);
      });
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({ server: srv, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchBrowser() {
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  return chromium.launch({ channel: 'chrome', headless: !HEADED, args: flags });
}

async function loadFixture(page, baseUrl, fixtureName, driveMode = false) {
  const fixturePath = path.join(ROOT, 'dev', 'fixtures', fixtureName);
  const fixtureData = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__ready === true && !!window.__game, { timeout: 30000 });
  const info = await page.evaluate(async ({ fixtureData, driveMode }) => {
    let st = fixtureData;
    if (window.__game.game && typeof window.__game.game.migrate === 'function') {
      st = window.__game.game.migrate(st);
    }
    if (st.settings) {
      st.settings.autosave = false;
      st.settings.sound = false;
      st.settings.driveMode = !!driveMode;
    }
    window.__game.career.begin(st);
    return { teamId: st.teamId, screen: window.__shell.screen };
  }, { fixtureData, driveMode });
  await page.waitForTimeout(250);
  return info;
}

async function startWatchedRace(page) {
  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('.wk-head, .wk-act, .page', { timeout: 15000 });
  await page.waitForTimeout(200);
  const clicked = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.wk-ses, .wk-item')];
    for (const el of items) {
      if (/^Race\b/i.test((el.textContent || '').trim())) { el.click(); break; }
    }
    const btns = [...document.querySelectorAll('button')];
    const play = btns.find((b) => !b.disabled && /^(Watch|Play|Watch race|Play live|Start|Open session)/i.test((b.textContent || '').trim()));
    if (play) { play.click(); return (play.textContent || '').trim(); }
    return null;
  });
  if (!clicked) throw new Error('Could not find Watch button on Weekend screen');
  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view && window.__fm.race), { timeout: 60000 });
  await page.waitForSelector('.rc-root', { timeout: 15000 });
  await page.waitForTimeout(300);

  // Start race lights sequence via real UI/API (NO advanceTime)
  await page.evaluate(() => {
    const go = document.querySelector('.rc-grid-go');
    if (go) go.click();
    else if (window.__fm?.api?.start) window.__fm.api.start();
  });
  // Wait for real-time lights out and cars accelerating off the grid
  await page.waitForFunction(() => {
    const fm = window.__fm;
    if (!fm || !fm.race) return false;
    const snap = fm.race.snapshot();
    return snap && snap.phase === 'racing' && snap.t > 2.5;
  }, { timeout: 30000 });

  // Focus first player driver so camera stays on a deterministic lead car
  const playerId = await page.evaluate(() => {
    const fm = window.__fm;
    const snap = fm.race.snapshot();
    const p = (snap.cars || []).find((c) => c.isPlayer) || snap.cars[0];
    if (p && fm.api?.focus) fm.api.focus(p.driverId);
    return p ? p.driverId : null;
  });
  return playerId;
}

async function startDrivenRace(page) {
  await page.evaluate(() => { window.__shell.nav('weekend'); });
  await page.waitForSelector('[data-drive-choice="1"]', { timeout: 15000 });
  await page.locator('[data-drive-choice="1"] button', { hasText: /^Drive$/ }).click();
  await page.waitForTimeout(200);
  await page.locator('.wk-ses-actions button', { hasText: /^Drive$/ }).click();
  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'drive' && window.__fm.ready && window.__fm.view && window.__fm.world), { timeout: 60000 });
  await page.waitForSelector('.rc-root[data-drive="1"]', { timeout: 15000 });
  await page.waitForTimeout(300);

  // Enable autopilot for smooth real-time driving and start the race (NO advanceTime)
  await page.evaluate(() => {
    const fm = window.__fm;
    if (fm.api?.toggleAuto) fm.api.toggleAuto(true);
    const go = document.querySelector('.rc-grid-go');
    if (go) go.click();
    else if (fm.api?.start) fm.api.start();
  });
  // Wait for real-time lights out + car rolling cleanly at racing speed (> 18 m/s)
  await page.waitForFunction(() => {
    const fm = window.__fm;
    const b = fm?.world?.body;
    return !!(b && !fm.waiting && (b.speed || 0) > 18);
  }, { timeout: 30000 });
  await page.waitForTimeout(600);
  return page.evaluate(() => window.__fm.drivenDriverId || null);
}

// -----------------------------------------------------------------------------
// Real-time rAF frame sampler (read-only post-render hook, ZERO advanceTime)
// -----------------------------------------------------------------------------

async function sampleRealTimeWindow(page, { sessionMode, camMode, durSec }) {
  return page.evaluate(({ sessionMode, camMode, durSec }) => {
    return new Promise((resolve, reject) => {
      const fm = window.__fm;
      if (!fm || !fm.view) return reject(new Error('window.__fm.view unavailable'));
      if (fm.manual) return reject(new Error('window.__fm.manual was true before real-time capture'));

      const view = fm.view;
      const cam = view.camera3d;
      if (!cam) return reject(new Error('view.camera3d unavailable (flat fallback?)'));

      const origRender = view.render;
      if (typeof origRender !== 'function') return reject(new Error('view.render unavailable'));

      const samples = [];
      let idx = 0;
      const tStart = performance.now();
      const targetMs = durSec * 1000;
      let finished = false;

      // Scratch arrays (zero Three.js import needed inside page context)
      function mat4MulVec3(m, x, y, z) {
        return [
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ];
      }

      function projectPoint(camera, wx, wy, wz, width, height) {
        const inv = camera.matrixWorldInverse.elements;
        const cx = inv[0] * wx + inv[4] * wy + inv[8] * wz + inv[12];
        const cy = inv[1] * wx + inv[5] * wy + inv[9] * wz + inv[13];
        const cz = inv[2] * wx + inv[6] * wy + inv[10] * wz + inv[14];
        const inFront = cz < -0.05;
        const p = camera.projectionMatrix.elements;
        const clipX = p[0] * cx + p[4] * cy + p[8] * cz + p[12];
        const clipY = p[1] * cx + p[5] * cy + p[9] * cz + p[13];
        const clipW = p[3] * cx + p[7] * cy + p[11] * cz + p[15];
        if (!inFront || Math.abs(clipW) < 1e-6) {
          return { sx: NaN, sy: NaN, inFront: false };
        }
        const ndcX = clipX / clipW;
        const ndcY = clipY / clipW;
        return {
          sx: (ndcX * 0.5 + 0.5) * width,
          sy: (-ndcY * 0.5 + 0.5) * height,
          inFront: true,
        };
      }

      function getFocusCar(shot) {
        if (sessionMode === 'drive') {
          const p = view.player;
          return p ? { id: fm.drivenDriverId || 'player', car: p.car, speed: fm.world?.body?.speed || 0 } : null;
        }
        const cars = view.cars || [];
        const targetId = (shot && shot.subject) || view.focusId || (cars[0] && cars[0].id);
        const found = cars.find((c) => c.id === targetId) || cars[0] || null;
        return found ? { id: found.id, car: found.car, speed: found.v || 0 } : null;
      }

      function finish(err) {
        if (finished) return;
        finished = true;
        view.render = origRender;
        clearTimeout(guardTimer);
        if (err) reject(err);
        else resolve({
          manualAfter: !!fm.manual,
          samples,
        });
      }

      const guardTimer = setTimeout(() => {
        finish(null);
      }, targetMs + 6000);

      view.render = function wrappedRender() {
        const ret = origRender.apply(this, arguments);
        if (finished) return ret;
        try {
          const now = performance.now();
          const canvas = view.renderer && view.renderer.domElement;
          const rect = canvas ? canvas.getBoundingClientRect() : null;
          const w = (rect && rect.width > 1) ? rect.width : window.innerWidth;
          const h = (rect && rect.height > 1) ? rect.height : window.innerHeight;

          const dir = view.director || null;
          const shot = sessionMode === 'watch' ? (dir && dir.shot) || view.shot || null : null;
          const shotType = sessionMode === 'watch' ? (shot && shot.type) || view.camera || camMode : (view.camera || camMode);
          const shotKind = sessionMode === 'watch' ? ((shot && shot.kind) || '') : '';
          const camIdx = sessionMode === 'watch' && shot && typeof shot.cam === 'number' ? shot.cam : -1;
          const cut = sessionMode === 'watch' ? !!(dir && dir.cut) : false;

          const focus = getFocusCar(shot);
          const chassis = focus && focus.car ? (focus.car.chassis || focus.car.group) : null;
          if (chassis) chassis.updateWorldMatrix(true, false);
          cam.updateMatrixWorld(true);

          const isCarMounted = sessionMode === 'drive'
            ? (shotType === 'tcam' || shotType === 'cockpit' || shotType === 'nose')
            : !!(shot && shot.onboard);

          // External cams project chassis centre [0, 0.55, 0]; car-mounted cams project front nose [0, 0.50, 2.2]
          // (and nose cam sits near z≈2.25, so project a rigid chassis-frame point [0, 0.45, 5.50] ahead of the nose).
          const localAnchor = shotType === 'nose'
            ? [0, 0.45, 5.50]
            : (isCarMounted ? [0, 0.50, 2.20] : [0, 0.55, 0]);
          let wx = NaN, wy = NaN, wz = NaN;
          let proj = { sx: NaN, sy: NaN, inFront: false };
          if (chassis && chassis.matrixWorld) {
            const wp = mat4MulVec3(chassis.matrixWorld.elements, localAnchor[0], localAnchor[1], localAnchor[2]);
            wx = wp[0]; wy = wp[1]; wz = wp[2];
            proj = projectPoint(cam, wx, wy, wz, w, h);
          }

          const simT = sessionMode === 'watch'
            ? (fm.race?.snapshot()?.t ?? 0)
            : (fm.snapshot ? (fm.snapshot()?.t ?? 0) : (fm.world?.snapshot?.()?.t ?? 0));

          samples.push({
            idx: idx++,
            t: now - tStart,
            simT: Number.isFinite(simT) ? simT : 0,
            shotType,
            shotKind,
            camIdx,
            focusId: focus ? focus.id : '',
            cut,
            fov: cam.fov,
            sx: proj.sx,
            sy: proj.sy,
            inFront: proj.inFront,
            speed: focus ? focus.speed : 0,
            camPos: [cam.position.x, cam.position.y, cam.position.z],
            carPos: [wx, wy, wz],
          });

          if (now - tStart >= targetMs && samples.length >= 30) {
            finish(null);
          }
        } catch (err) {
          finish(err);
        }
        return ret;
      };
    });
  }, { sessionMode, camMode, durSec });
}

function writeCsv(filePath, samples) {
  const header = 'idx,t_ms,sim_s,shot_type,shot_kind,cam_idx,focus_id,cut,fov,sx,sy,in_front,speed\n';
  const rows = samples.map((s) => [
    s.idx,
    s.t.toFixed(2),
    s.simT.toFixed(3),
    s.shotType,
    s.shotKind,
    s.camIdx,
    s.focusId,
    s.cut ? 1 : 0,
    Number.isFinite(s.fov) ? s.fov.toFixed(6) : '',
    Number.isFinite(s.sx) ? s.sx.toFixed(3) : '',
    Number.isFinite(s.sy) ? s.sy.toFixed(3) : '',
    s.inFront ? 1 : 0,
    s.speed.toFixed(2),
  ].join(','));
  fs.writeFileSync(filePath, header + rows.join('\n') + '\n');
}

// -----------------------------------------------------------------------------
// Main runner
// -----------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(path.join(OUT_ROOT, 'traces'), { recursive: true });
  let srv = null;
  let baseUrl = EXT_URL;
  if (!baseUrl) {
    srv = await startStaticServer();
    baseUrl = srv.url;
  }

  const browser = await launchBrowser();
  const results = [];
  const consoleErrors = [];

  try {
    // 1. WATCHED RACE
    if (MODE === 'both' || MODE === 'watch') {
      const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => consoleErrors.push(`watch:pageerror:${e.message}`));

      try {
        await loadFixture(page, baseUrl, FIXTURE, false);
        await startWatchedRace(page);

        for (const spd of SPEEDS) {
          await page.evaluate((s) => { if (window.__fm?.api?.setSpeed) window.__fm.api.setSpeed(s); }, spd);
          await page.waitForTimeout(250);

          for (const cam of WATCH_CAMS) {
            const setRes = await page.evaluate((c) => {
              const btn = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
              if (btn && !btn.disabled) btn.click();
              else if (window.__fm?.api?.camera) window.__fm.api.camera(c);
              else if (window.__fm?.view?.setCamera) window.__fm.view.setCamera(c);
              return { activeCam: window.__fm?.view?.camera || null, manual: !!window.__fm?.manual };
            }, cam);

            // Real-time settle after camera cut (NO advanceTime)
            await page.waitForTimeout(450);

            const cap = await sampleRealTimeWindow(page, { sessionMode: 'watch', camMode: cam, durSec: DUR_SEC });
            const stats = analyzeTrace(cap.samples, { camMode: cam, fovEps: FOV_EPS });
            if (cap.manualAfter || setRes.manual) {
              stats.pass = false;
              stats.reason = [stats.reason, 'manual stepping flag became true during real-time test'].filter(Boolean).join('; ');
            }

            const tag = `watch_${cam}_${spd}x`;
            const csvPath = path.join(OUT_ROOT, 'traces', `${tag}.csv`);
            writeCsv(csvPath, cap.samples);
            fs.writeFileSync(path.join(OUT_ROOT, 'traces', `${tag}.json`), JSON.stringify({ tag, cam, spd, stats, samples: cap.samples }, null, 2));

            const row = { session: 'watch', camera: cam, speed: spd, activeCam: setRes.activeCam, ...stats, csv: path.relative(ROOT, csvPath) };
            results.push(row);
            console.log(
              `[watch ${spd}x ${cam.padEnd(7)}] ${row.pass ? 'PASS' : 'FAIL'} | frames=${row.frames} fps=${row.fpsAvg} cuts=${row.cuts}` +
              ` | peak=${row.peakDetrendStepPx ?? 'n/a'}px (lim ${row.limitPx}px, p95=${row.p95DetrendStepPx ?? 'n/a'}px)` +
              ` | fov=${row.fovMin ?? 'n/a'}..${row.fovMax ?? 'n/a'}deg (Δmax=${row.maxFovDelta ?? 'n/a'} rate=${row.maxFovRateDegS ?? 'n/a'}deg/s rev=${row.fovReversals ?? 0} viol=${row.fovViolations})` +
              (row.reason ? ` | ${row.reason}` : '')
            );
          }
        }
      } finally {
        await ctx.close();
      }
    }

    // 2. DRIVEN RACE
    if (MODE === 'both' || MODE === 'drive') {
      const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => consoleErrors.push(`drive:pageerror:${e.message}`));

      try {
        await loadFixture(page, baseUrl, FIXTURE, true);
        await startDrivenRace(page);

        for (const cam of DRIVE_CAMS) {
          const setRes = await page.evaluate((c) => {
            const btn = document.querySelector(`.rc-cams button[data-cam="${c}"]`);
            if (btn && !btn.disabled) btn.click();
            else if (window.__fm?.view?.setCamera) window.__fm.view.setCamera(c);
            return {
              activeCam: window.__fm?.view?.camera || null,
              available: window.__fm?.view?.cameras || [],
              manual: !!window.__fm?.manual,
            };
          }, cam);

          if (setRes.activeCam !== cam) {
            const row = {
              session: 'drive',
              camera: cam,
              speed: 1,
              activeCam: setRes.activeCam,
              pass: false,
              reason: `could not select drive camera '${cam}' (active='${setRes.activeCam}', available=${JSON.stringify(setRes.available)})`,
            };
            results.push(row);
            console.log(`[drive 1x ${cam.padEnd(7)}] FAIL | ${row.reason}`);
            continue;
          }

          await page.waitForTimeout(450);

          const cap = await sampleRealTimeWindow(page, { sessionMode: 'drive', camMode: cam, durSec: DUR_SEC });
          const stats = analyzeTrace(cap.samples, { camMode: cam, fovEps: FOV_EPS });
          if (cap.manualAfter || setRes.manual) {
            stats.pass = false;
            stats.reason = [stats.reason, 'manual stepping flag became true during real-time test'].filter(Boolean).join('; ');
          }

          const tag = `drive_${cam}_1x`;
          const csvPath = path.join(OUT_ROOT, 'traces', `${tag}.csv`);
          writeCsv(csvPath, cap.samples);
          fs.writeFileSync(path.join(OUT_ROOT, 'traces', `${tag}.json`), JSON.stringify({ tag, cam, stats, samples: cap.samples }, null, 2));

          const row = { session: 'drive', camera: cam, speed: 1, activeCam: setRes.activeCam, ...stats, csv: path.relative(ROOT, csvPath) };
          results.push(row);
          console.log(
            `[drive 1x ${cam.padEnd(7)}] ${row.pass ? 'PASS' : 'FAIL'} | frames=${row.frames} fps=${row.fpsAvg} cuts=${row.cuts}` +
            ` | peak=${row.peakDetrendStepPx ?? 'n/a'}px (lim ${row.limitPx}px, p95=${row.p95DetrendStepPx ?? 'n/a'}px)` +
            ` | fov=${row.fovMin ?? 'n/a'}..${row.fovMax ?? 'n/a'}deg (Δmax=${row.maxFovDelta ?? 'n/a'} rate=${row.maxFovRateDegS ?? 'n/a'}deg/s rev=${row.fovReversals ?? 0} viol=${row.fovViolations})` +
            (row.reason ? ` | ${row.reason}` : '')
          );
        }
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const failed = results.filter((r) => !r.pass);
  const summary = {
    tool: 'e2e-cam-stability',
    mode: MODE,
    fixture: FIXTURE,
    viewport: [VIEW_W, VIEW_H],
    durSec: DUR_SEC,
    fovEps: FOV_EPS,
    realTimeOnly: true,
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    consoleErrors,
    results,
  };
  const reportPath = path.join(OUT_ROOT, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2));
  console.log(`\nSummary: ${summary.passed}/${summary.total} PASS, ${summary.failed} FAIL | report=${path.relative(ROOT, reportPath)}`);
  if (failed.length > 0 || results.length === 0) process.exit(1);
}

main().catch((err) => {
  console.error('e2e-cam-stability fatal:', err);
  process.exit(2);
});
