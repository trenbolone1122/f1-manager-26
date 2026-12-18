#!/usr/bin/env node
/**
 * F1 Manager 26 — Independent Car-Proximity Stability & Visibility Gate (QA)
 *
 * Reproduces and gates the watched-race close-proximity defect:
 *   "when cars are near each other they start shaking and jittering and then
 *    they suddenly become invisible and go somewhere else"
 *
 * STRICT RULES:
 *  - Real rAF ONLY (NEVER calls advanceTime / setManual; fails if fm.manual === true).
 *  - Every rendered frame, reads EVERY car's rendered world pose and visibility
 *    directly from the Three.js scene graph (group.matrixWorld + visibility chain +
 *    descendant visible meshes), NOT from the simulation state.
 *  - Covers watched race at 1x, 2x, 4x from standing start through lap 2 (close pack),
 *    plus a forced Safety Car queue (sc@2x) and pit lane activity (pit@2x).
 *  - Fails on ANY of (ALL metrics computed strictly from rendered scene-graph transforms frame to frame, ZERO live sim sc.v):
 *      1. Any visibility flip or invisible frame on a running car (0 allowed).
 *      2. Any running car jumping > v_rendered * dt + 0.30 m (or backward > 0.30 m) in a single rendered frame.
 *      3. High-pass (>= 1.5 Hz) rendered lateral jitter >= 60 mm at 1x (>= 120 mm at 2x/4x) OR
 *         rendered heading whip >= 1.0 deg at 1x (>= 2.0 deg at 2x/4x) for cars within 8.0 m of another car/SC.
 *      4. Any rendered car-body OBB overlap (> 0.02 m SAT penetration on physical hull) on any frame (0 allowed).
 *  - Saves a compact annotated JPEG frame strip of the worst moment per scenario under
 *    out/qa/proximity/.
 *
 * Usage:
 *   node tools/e2e-car-proximity.mjs [--speeds 1,2,4] [--scenarios start,sc,pit]
 *                                    [--fixture weekend-race.json]
 *                                    [--out out/qa/proximity] [--url <baseUrl>]
 *   node tools/e2e-car-proximity.mjs --self-test
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { getTrack } from '../js/race/tracks.js';

const ARGS = process.argv.slice(2);
function arg(name, def = '') {
  const i = ARGS.indexOf(name);
  return i >= 0 && i + 1 < ARGS.length ? ARGS[i + 1] : def;
}
function hasFlag(name) {
  return ARGS.includes(name);
}

const SELF_TEST = hasFlag('--self-test');
const SPEEDS = arg('--speeds', '1,2,4').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
const SCENARIOS = arg('--scenarios', 'start,sc,pit').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const FIXTURE = arg('--fixture', 'mixed-weekend-race.json');
const CIRCUIT_OVERRIDE = arg('--circuit', '').trim().toLowerCase();
const OUT_DIR = path.resolve(process.cwd(), arg('--out', 'out/qa/proximity'));
const EXT_URL = arg('--url', '').replace(/\/+$/, '');
const HEADED = hasFlag('--headed');
const ROOT = process.cwd();

const VIEW_W = 1280;
const VIEW_H = 720;

// Physical rendered car & Safety Car OBB half-extents (meters, matching actual GLB mesh bounds in js/race/view.js)
// car_body.glb + car_wheels.glb: z in [-2.395, +2.999] (len 5.394, centerZ +0.302), x in [-0.954, +0.954] (wid 1.908)
// safetycar.glb:                 z in [-2.300, +2.300] (len 4.600, centerZ  0.000), x in [-1.034, +1.034] (wid 2.068)
const CAR_HL = 2.70;
const CAR_HW = 0.96;
const CAR_CZ = 0.30;
const SC_HL = 2.30;
const SC_HW = 1.03;
const SC_CZ = 0.00;

// Gate thresholds (per lead spec — ALL computed from rendered transforms frame to frame ONLY)
const MAX_TELEPORT_PAD_M = 0.30;          // no single-frame jump beyond v_rendered * dt + 0.30 m (or backward > 0.30 m)
const MAX_CAR_SPEED_MPS = 115.0;          // physical F1 ceiling (~414 km/h)
const PROXIMITY_RADIUS_M = 8.0;
const MAX_LAT_JITTER_1X_MM = 60.0;        // < 60 mm at 1x
const MAX_LAT_JITTER_FAST_MM = 120.0;     // < 120 mm at 2x and 4x
const MAX_HDG_JITTER_1X_DEG = 1.0;        // < 1.0 deg at 1x
const MAX_HDG_JITTER_FAST_DEG = 2.0;      // < 2.0 deg at 2x and 4x
const OVERLAP_DEPTH_THRESH_M = 0.02;      // 2 cm grazing tolerance; 0 body-overlap frames allowed

function latLimitForSpeed(speedMult = 1) {
  return speedMult <= 1 ? MAX_LAT_JITTER_1X_MM : MAX_LAT_JITTER_FAST_MM;
}
function hdgLimitForSpeed(speedMult = 1) {
  return speedMult <= 1 ? MAX_HDG_JITTER_1X_DEG : MAX_HDG_JITTER_FAST_DEG;
}

// High-pass >= 1.5 Hz filter parameters:
// Gaussian-weighted local degree-2 polynomial smoother has exact transfer function
// K2(f) = (1 + a) * exp(-a), where a = 0.5 * (2*pi*f*sigma)^2.
// Choosing sigma = 0.2354 s places the high-pass -3 dB point (1 - K2 = 0.7071) at
// EXACTLY f_c = 1.50 Hz, with 0.00 mm bias on constant-curvature corners and >96.8%
// rejection of 0.5 Hz lane-change weaves.
const HP_SIGMA_S = 0.2354;
const HP_HALF_WIN_S = 0.72;

// -----------------------------------------------------------------------------
// Pure Math & Signal Processing (exported via --self-test)
// -----------------------------------------------------------------------------

function wrapAngleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function unwrapAngles(arr) {
  if (!arr.length) return [];
  const out = new Array(arr.length);
  out[0] = arr[0];
  for (let i = 1; i < arr.length; i++) {
    out[i] = out[i - 1] + wrapAngleDiff(arr[i], arr[i - 1]);
  }
  return out;
}

/**
 * C1-smooth static track centerline heading via symmetric +/- 1.2 m chord over
 * TrackPath's cubic-Hermite positions. Avoids the 0.2-0.9 deg piecewise-linear knot
 * kinks present in path.at(s).h across tight chicanes and Monaco's hairpin.
 */
function trackChordHeading(trackPath, s) {
  const aF = trackPath.at(trackPath.wrap(s + 1.2));
  const aB = trackPath.at(trackPath.wrap(s - 1.2));
  const dx = aF.x - aB.x;
  const dz = aF.z - aB.z;
  return dx * dx + dz * dz > 1e-8 ? Math.atan2(dx, dz) : trackPath.at(s).h;
}

function safeLineD(trackCtx, s) {
  return trackCtx.lineD(trackCtx.path.wrap(s));
}

function safePitD(trackPath, s) {
  if (!trackPath.pit || typeof trackPath.pit.laneD !== 'function') return null;
  const v = trackPath.pit.laneD(trackPath.wrap(s));
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Project a rendered scene-graph car pose (x, z, h) onto static track geometry only
 * (zero sim/separator internals):
 *  - (sRend, dRend) from TrackPath.project(x, z, hintS)
 *  - refD: static racing line trk.lineD(wrap(sRend)) on track, or static pit fast-lane
 *    path.pit.laneD(wrap(sRend)) when in the pit lane
 *  - yawRend = wrapAngleDiff(h, trackChordHeading(path, sRend))
 *  - refYaw: static slip-free heading tangent atan((refD(s+1.2) - refD(s-1.2)) / 2.4)
 *    along the racing line (or pit lane when inPit)
 */
function projectRenderedToTrack(trackCtx, x, z, h, inPit, hintS) {
  const trackPath = trackCtx.path;
  const pr = trackPath.project(x, z, hintS);
  let refD = 0;
  let refYaw = 0;
  if (inPit) {
    const pitD = safePitD(trackPath, pr.s);
    refD = pitD !== null ? pitD : 0;
    const pF = safePitD(trackPath, pr.s + 1.2);
    const pB = safePitD(trackPath, pr.s - 1.2);
    refYaw = pF !== null && pB !== null ? Math.atan((pF - pB) / 2.4) : 0;
  } else {
    refD = safeLineD(trackCtx, pr.s);
    const lF = safeLineD(trackCtx, pr.s + 1.2);
    const lB = safeLineD(trackCtx, pr.s - 1.2);
    refYaw = Math.atan((lF - lB) / 2.4);
  }
  const hTrack = trackChordHeading(trackPath, pr.s);
  return {
    s: pr.s,
    d: pr.d,
    refD,
    yaw: wrapAngleDiff(h, hTrack),
    refYaw,
  };
}

function percentile(values, p) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)));
  return s[idx];
}

/**
 * Exact 2D Separating Axis Theorem minimum penetration depth between two OBBs
 * in the XZ plane with forward center offsets aCZ / bCZ matching the GLB hulls.
 * Heading h has forward = (sin h, cos h), right = (cos h, -sin h).
 * Returns penetration depth in meters (> 0 if overlapping, 0 if separated/touching).
 */
function obbPenetrationXZ(ax, az, ah, aHL, aHW, bx, bz, bh, bHL, bHW, aCZ = 0, bCZ = 0) {
  const aFx = Math.sin(ah), aFz = Math.cos(ah);
  const bFx = Math.sin(bh), bFz = Math.cos(bh);
  const dx = (bx + bFx * bCZ) - (ax + aFx * aCZ);
  const dz = (bz + bFz * bCZ) - (az + aFz * aCZ);
  const maxR = Math.hypot(aHL, aHW) + Math.hypot(bHL, bHW);
  if (dx * dx + dz * dz >= maxR * maxR) return 0;

  const aRx = Math.cos(ah), aRz = -Math.sin(ah);
  const bRx = Math.cos(bh), bRz = -Math.sin(bh);

  const axes = [
    [aFx, aFz],
    [aRx, aRz],
    [bFx, bFz],
    [bRx, bRz],
  ];

  let minPen = Infinity;
  for (let k = 0; k < 4; k++) {
    const ux = axes[k][0], uz = axes[k][1];
    const dist = Math.abs(dx * ux + dz * uz);
    const rA = aHL * Math.abs(aFx * ux + aFz * uz) + aHW * Math.abs(aRx * ux + aRz * uz);
    const rB = bHL * Math.abs(bFx * ux + bFz * uz) + bHW * Math.abs(bRx * ux + bRz * uz);
    const pen = rA + rB - dist;
    if (pen <= 0) return 0;
    if (pen < minPen) minPen = pen;
  }
  return Number.isFinite(minPen) ? minPen : 0;
}

/**
 * Evaluate Gaussian-weighted local quadratic (degree-2) smoother at t0.
 * Fits y(u) = c0 + c1*u + c2*u^2 (u = t - t0) via 3x3 normal equations and returns c0.
 * Exact (zero bias) for any linear or quadratic trajectory (including steady circular arcs).
 */
function localQuadraticAt(times, vals, centerIdx, sigma = HP_SIGMA_S, halfWin = HP_HALF_WIN_S) {
  const t0 = times[centerIdx];
  const inv2s2 = 0.5 / (sigma * sigma);

  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  let b0 = 0, b1 = 0, b2 = 0;
  let count = 0;
  let minU = 0, maxU = 0;

  // Walk backwards from centerIdx
  for (let j = centerIdx; j >= 0; j--) {
    const u = times[j] - t0;
    if (u < -halfWin) break;
    const w = Math.exp(-u * u * inv2s2);
    const u2 = u * u;
    const v = vals[j];
    s0 += w; s1 += w * u; s2 += w * u2; s3 += w * u2 * u; s4 += w * u2 * u2;
    b0 += w * v; b1 += w * u * v; b2 += w * u2 * v;
    if (u < minU) minU = u;
    count++;
  }
  // Walk forwards from centerIdx + 1
  for (let j = centerIdx + 1; j < times.length; j++) {
    const u = times[j] - t0;
    if (u > halfWin) break;
    const w = Math.exp(-u * u * inv2s2);
    const u2 = u * u;
    const v = vals[j];
    s0 += w; s1 += w * u; s2 += w * u2; s3 += w * u2 * u; s4 += w * u2 * u2;
    b0 += w * v; b1 += w * u * v; b2 += w * u2 * v;
    if (u > maxU) maxU = u;
    count++;
  }

  // Require sufficient two-sided support so window edges do not distort high-pass residuals
  if (count < 7 || -minU < halfWin * 0.65 || maxU < halfWin * 0.65) return null;

  // Solve symmetric 3x3 normal matrix via Cramer's rule for c0
  const m00 = s0, m01 = s1, m02 = s2;
  const m11 = s2, m12 = s3, m22 = s4;
  const det =
    m00 * (m11 * m22 - m12 * m12) -
    m01 * (m01 * m22 - m12 * m02) +
    m02 * (m01 * m12 - m11 * m02);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;

  const num0 =
    b0 * (m11 * m22 - m12 * m12) -
    m01 * (b1 * m22 - m12 * b2) +
    m02 * (b1 * m12 - m11 * b2);
  return num0 / det;
}

/**
 * High-pass (>= 1.5 Hz) residual at centerIdx via Gaussian-weighted local degree-2
 * polynomial fit with optional Frisch-Waugh-Lovell projection onto a static track
 * reference waveform refVals (y(u) ~ c0 + c1*u + c2*u^2 + alpha * ref(u), alpha in [0, 1.15]).
 *
 * Eliminates geometric false positives across fast S-chicanes for ALL clean lines
 * (solo racing line alpha=1, defending straight d=0 alpha=0, side-by-side half-apex alpha=0.5,
 * and slip-free heading yaw = atan(d(lineD)/ds)) while preserving full sensitivity to
 * real >= 1.5 Hz separator oscillation, shudder, heading whip, and single-frame snaps.
 */
function localQuadraticResidualAt(times, vals, centerIdx, refVals = null, sigma = HP_SIGMA_S, halfWin = HP_HALF_WIN_S) {
  const t0 = times[centerIdx];
  const inv2s2 = 0.5 / (sigma * sigma);

  let lo = centerIdx;
  while (lo > 0 && t0 - times[lo - 1] <= halfWin) lo--;
  let hi = centerIdx;
  while (hi + 1 < times.length && times[hi + 1] - t0 <= halfWin) hi++;

  const count = hi - lo + 1;
  if (count < 7 || (t0 - times[lo]) < halfWin * 0.65 || (times[hi] - t0) < halfWin * 0.65) return null;

  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0;
  let by0 = 0, by1 = 0, by2 = 0;
  let br0 = 0, br1 = 0, br2 = 0;
  for (let j = lo; j <= hi; j++) {
    const u = times[j] - t0;
    const w = Math.exp(-u * u * inv2s2);
    const u2 = u * u;
    const yv = vals[j];
    s0 += w; s1 += w * u; s2 += w * u2; s3 += w * u2 * u; s4 += w * u2 * u2;
    by0 += w * yv; by1 += w * u * yv; by2 += w * u2 * yv;
    if (refVals) {
      const rv = refVals[j];
      br0 += w * rv; br1 += w * u * rv; br2 += w * u2 * rv;
    }
  }

  // Symmetric 3x3 normal matrix inverse (shared by vals and refVals)
  const m00 = s0, m01 = s1, m02 = s2;
  const m11 = s2, m12 = s3, m22 = s4;
  const c00 = m11 * m22 - m12 * m12;
  const c01 = m12 * m02 - m01 * m22;
  const c02 = m01 * m12 - m11 * m02;
  const det = m00 * c00 + m01 * c01 + m02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const invDet = 1 / det;

  const cy0 = (c00 * by0 + c01 * by1 + c02 * by2) * invDet;
  if (!refVals) return vals[centerIdx] - cy0;

  const c11 = m00 * m22 - m02 * m02;
  const c12 = m01 * m02 - m00 * m12;
  const c22 = m00 * m11 - m01 * m01;

  const cy1 = (c01 * by0 + c11 * by1 + c12 * by2) * invDet;
  const cy2 = (c02 * by0 + c12 * by1 + c22 * by2) * invDet;

  const cr0 = (c00 * br0 + c01 * br1 + c02 * br2) * invDet;
  const cr1 = (c01 * br0 + c11 * br1 + c12 * br2) * invDet;
  const cr2 = (c02 * br0 + c12 * br1 + c22 * br2) * invDet;

  let num = 0;
  let den = 0;
  for (let j = lo; j <= hi; j++) {
    const u = times[j] - t0;
    const w = Math.exp(-u * u * inv2s2);
    const ey = vals[j] - (cy0 + cy1 * u + cy2 * u * u);
    const er = refVals[j] - (cr0 + cr1 * u + cr2 * u * u);
    num += w * ey * er;
    den += w * er * er;
  }
  const alpha = den > 1e-12 ? Math.max(0, Math.min(1.15, num / den)) : 0;
  return (vals[centerIdx] - cy0) - alpha * (refVals[centerIdx] - cr0);
}

/**
 * Analyze captured per-frame scene-graph records for all 5 rendered-transform criteria.
 * EVERY metric uses ONLY rendered Three.js world transforms frame-to-frame (ZERO live sim sc.v).
 *
 * Frame schema:
 * {
 *   idx, wallMs, dtReal, simT, phase, flag, camType,
 *   cars: [
 *     { id, running, inPit, visible, reason, x, y, z, h }
 *   ],
 *   sc: { visible, x, y, z, h } | null
 * }
 */
function analyzeFrames(frames, speedMult = 1, trackCtx = null) {
  const latLimitMm = latLimitForSpeed(speedMult);
  const hdgLimitDeg = hdgLimitForSpeed(speedMult);

  const invisibleEvents = [];
  let visibilityFlipCount = 0;
  const teleportEvents = [];
  const overlapViolations = [];
  let overlapFrameCount = 0;
  const latJitterSamples = [];
  const hdgJitterSamples = [];

  let peakLatJitterMm = 0;
  let worstLatEvent = null;
  let peakHdgJitterDeg = 0;
  let worstHdgEvent = null;
  let maxTeleportExcessM = 0;
  let worstTeleportEvent = null;
  let maxOverlapDepthM = 0;
  let maxOverlapDurS = 0;
  let worstOverlapEvent = null;

  // Per-car timeline & per-pair overlap trackers
  const carHistory = new Map(); // id -> array of sample records
  const pairOverlap = new Map(); // "a|b" -> { durWall, durSim, frames, maxDepth, startWallS, worstFrameIdx, worstWallS, worstSimT, entry }
  const prevByCar = new Map();   // id -> { x, y, z, h, v1, v2 }
  const prevVisByCar = new Map(); // id -> boolean

  let runningFramesEvaluated = 0;
  let proximityFramesCount = 0;
  let minPairCenterDistM = Infinity;

  for (let fi = 0; fi < frames.length; fi++) {
    const f = frames[fi];
    const prevF = fi > 0 ? frames[fi - 1] : null;
    const wallDt = prevF ? Math.max(0, (f.wallMs - prevF.wallMs) / 1000) : 0;
    const stepDt = (Number.isFinite(f.dtReal) && f.dtReal > 0) ? f.dtReal : wallDt;
    const simDt = prevF ? Math.max(0, f.simT - prevF.simT) : 0;

    // Wait until session is actually past initial pre-render frame
    const activePhase = f.phase === 'racing' || f.phase === 'grid' || f.simT > 0.05;
    if (!activePhase) continue;
    runningFramesEvaluated++;

    const cars = f.cars || [];
    const visRunning = [];

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!c.running) {
        prevByCar.delete(c.id);
        prevVisByCar.delete(c.id);
        continue;
      }

      // 1. Visibility & visibility-flip check (0 invisible frames, 0 visibility flips allowed)
      const prevVis = prevVisByCar.get(c.id);
      if (prevVis !== undefined && prevVis !== !!c.visible) {
        visibilityFlipCount++;
      }
      prevVisByCar.set(c.id, !!c.visible);

      if (!c.visible) {
        invisibleEvents.push({
          frameIdx: f.idx,
          wallS: +(f.wallMs / 1000).toFixed(3),
          simT: +f.simT.toFixed(3),
          carId: c.id,
          inPit: !!c.inPit,
          reason: c.reason || 'hidden',
          x: Number.isFinite(c.x) ? +c.x.toFixed(2) : null,
          y: Number.isFinite(c.y) ? +c.y.toFixed(2) : null,
          z: Number.isFinite(c.z) ? +c.z.toFixed(2) : null,
        });
        prevByCar.set(c.id, null);
        continue;
      }

      visRunning.push(c);
    }

    // Compute nearest-other-car distance (including visible safety car) for every visible running car
    const obstacles = visRunning.map((c) => ({
      id: c.id, x: c.x, y: c.y, z: c.z, h: c.h, hl: CAR_HL, hw: CAR_HW, cz: CAR_CZ, isSc: false,
    }));
    if (f.sc && f.sc.visible && Number.isFinite(f.sc.x)) {
      obstacles.push({
        id: 'safety-car', x: f.sc.x, y: f.sc.y, z: f.sc.z, h: f.sc.h, hl: SC_HL, hw: SC_HW, cz: SC_CZ, isSc: true,
      });
    }

    const nearestMap = new Map();
    const activeOverlapPairs = new Set();

    for (let i = 0; i < obstacles.length; i++) {
      const a = obstacles[i];
      let bestD = Infinity;
      let bestId = null;
      for (let j = 0; j < obstacles.length; j++) {
        if (i === j) continue;
        const b = obstacles[j];
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        if (d < bestD) { bestD = d; bestId = b.id; }

        // 4. Physical body OBB overlap check (once per unordered pair; 0 body overlaps allowed!)
        if (j > i && d < 7.2) {
          if (d < minPairCenterDistM) minPairCenterDistM = d;
          const pen = obbPenetrationXZ(a.x, a.z, a.h, a.hl, a.hw, b.x, b.z, b.h, b.hl, b.hw, a.cz, b.cz);
          if (pen > maxOverlapDepthM) maxOverlapDepthM = pen;
          const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
          if (pen > OVERLAP_DEPTH_THRESH_M) {
            overlapFrameCount++;
            activeOverlapPairs.add(key);
            let st = pairOverlap.get(key);
            if (!st) {
              const entry = {
                pair: key,
                frames: 0,
                maxDepthM: +pen.toFixed(3),
                durWallS: 0,
                durSimS: 0,
                frameIdx: f.idx,
                wallS: +(f.wallMs / 1000).toFixed(3),
                simT: +f.simT.toFixed(3),
              };
              overlapViolations.push(entry);
              st = {
                pair: key,
                frames: 0,
                durWall: 0,
                durSim: 0,
                maxDepth: pen,
                worstFrameIdx: f.idx,
                worstWallS: f.wallMs / 1000,
                worstSimT: f.simT,
                entry,
              };
              pairOverlap.set(key, st);
            }
            st.frames += 1;
            st.durWall += wallDt > 0 ? wallDt : (1 / 60);
            st.durSim += simDt;
            if (pen > st.maxDepth) {
              st.maxDepth = pen;
              st.worstFrameIdx = f.idx;
              st.worstWallS = f.wallMs / 1000;
              st.worstSimT = f.simT;
            }
            st.entry.frames = st.frames;
            st.entry.maxDepthM = +st.maxDepth.toFixed(3);
            st.entry.durWallS = +st.durWall.toFixed(3);
            st.entry.durSimS = +st.durSim.toFixed(3);
            st.entry.frameIdx = st.worstFrameIdx;
            st.entry.wallS = +st.worstWallS.toFixed(3);
            st.entry.simT = +st.worstSimT.toFixed(3);
            if (st.durWall > maxOverlapDurS || (worstOverlapEvent && st.maxDepth > worstOverlapEvent.maxDepthM) || !worstOverlapEvent) {
              if (st.durWall > maxOverlapDurS) maxOverlapDurS = st.durWall;
              if (!worstOverlapEvent || st.maxDepth > worstOverlapEvent.maxDepthM) {
                worstOverlapEvent = { ...st.entry };
              }
            }
          }
        }
      }
      if (!a.isSc) nearestMap.set(a.id, { dist: bestD, id: bestId });
    }

    // Close overlap episodes for pairs no longer overlapping
    for (const [k] of pairOverlap.entries()) {
      if (!activeOverlapPairs.has(k)) {
        pairOverlap.delete(k);
      }
    }

    // 2. Pure rendered-transform jump/teleport check + append to per-car history for high-pass jitter analysis
    for (let i = 0; i < visRunning.length; i++) {
      const c = visRunning[i];
      const near = nearestMap.get(c.id) || { dist: Infinity, id: null };
      if (near.dist <= PROXIMITY_RADIUS_M) proximityFramesCount++;

      const prev = prevByCar.get(c.id);
      let isTeleport = false;
      let nextV1 = prev ? prev.v1 : null;
      let nextV2 = prev ? prev.v2 : null;

      if (prev && prevF && stepDt > 0) {
        const dx = c.x - prev.x;
        const dy = c.y - prev.y;
        const dz = c.z - prev.z;
        const disp = Math.hypot(dx, dy, dz);
        const maxPhysV = MAX_CAR_SPEED_MPS * speedMult;

        // Forward dot against previous rendered heading catches sudden backward jumps
        const fwdDot = dx * Math.sin(prev.h) + dz * Math.cos(prev.h);
        const backExcess = -fwdDot - MAX_TELEPORT_PAD_M;

        // Rendered speed estimate STRICTLY from preceding clean rendered transforms (ZERO live sim sc.v)
        const hasPriorV = prev.v1 !== null;
        const vEst = hasPriorV
          ? Math.min(maxPhysV, Math.max(prev.v1, prev.v2 !== null ? prev.v2 : prev.v1))
          : maxPhysV;
        const allowed = vEst * stepDt + MAX_TELEPORT_PAD_M;
        const fwdExcess = disp - allowed;
        const excess = Math.max(fwdExcess, backExcess);

        if (excess > 0) {
          isTeleport = true;
          const kind = backExcess > fwdExcess ? 'backward' : 'jump';
          const ev = {
            frameIdx: f.idx,
            wallS: +(f.wallMs / 1000).toFixed(3),
            simT: +f.simT.toFixed(3),
            dtReal: +stepDt.toFixed(4),
            carId: c.id,
            inPit: !!c.inPit,
            kind,
            dispM: +disp.toFixed(3),
            allowedM: +allowed.toFixed(3),
            excessM: +excess.toFixed(3),
            renderedSpeedMps: +vEst.toFixed(2),
            nearestId: near.id,
            nearestDistM: Number.isFinite(near.dist) ? +near.dist.toFixed(2) : null,
            from: [+prev.x.toFixed(2), +prev.y.toFixed(2), +prev.z.toFixed(2)],
            to: [+c.x.toFixed(2), +c.y.toFixed(2), +c.z.toFixed(2)],
          };
          teleportEvents.push(ev);
          if (excess > maxTeleportExcessM) {
            maxTeleportExcessM = excess;
            worstTeleportEvent = ev;
          }
        } else if (stepDt >= 0.004) {
          const curV = Math.min(maxPhysV, disp / stepDt);
          nextV2 = prev.v1;
          nextV1 = curV;
        }
      }

      prevByCar.set(c.id, { x: c.x, y: c.y, z: c.z, h: c.h, v1: nextV1, v2: nextV2 });

      let hist = carHistory.get(c.id);
      if (!hist) { hist = []; carHistory.set(c.id, hist); }
      hist.push({
        frameIdx: f.idx,
        wallS: f.wallMs / 1000,
        simT: f.simT,
        x: c.x,
        y: c.y,
        z: c.z,
        h: c.h,
        inPit: !!c.inPit,
        nearestDist: near.dist,
        nearestId: near.id,
        breakHere: isTeleport || (prevF && wallDt > 0.25),
      });
    }
  }

  // 3. High-pass (>= 1.5 Hz) lateral & heading jitter for cars within 8.0 m of another car (pure rendered transforms)
  const useTrackFrame = !!(trackCtx && trackCtx.path && typeof trackCtx.path.project === 'function' && typeof trackCtx.lineD === 'function');
  for (const [carId, hist] of carHistory.entries()) {
    // Split into contiguous segments (broken at invisibility gaps, teleports, long frame stalls,
    // and pit-lane entry/exit transitions when track-frame reference switches between lineD and pit.laneD)
    const segs = [];
    let cur = [];
    for (let i = 0; i < hist.length; i++) {
      const pt = hist[i];
      const prev = cur.length > 0 ? cur[cur.length - 1] : null;
      const pitSwitch = useTrackFrame && prev && pt.inPit !== prev.inPit;
      if (prev && (pt.breakHere || pitSwitch || pt.frameIdx - prev.frameIdx > 2)) {
        if (cur.length >= 9) segs.push(cur);
        cur = [];
      }
      cur.push(pt);
    }
    if (cur.length >= 9) segs.push(cur);

    for (const seg of segs) {
      const times = seg.map((p) => p.wallS);
      let latCoord;
      let latRef = null;
      let yawSig;
      let yawRef = null;
      let sRendArr = null;
      let dRendArr = null;

      if (useTrackFrame) {
        // Project pure rendered group.matrixWorld poses onto static track spline geometry
        // (zero sim/separator internals) and pass static racing-line / pit-lane reference
        // waveforms into Frisch-Waugh-Lovell local-quadratic high-pass residual (alpha in [0, 1.15]):
        // 0.00 mm / 0.000 deg bias across S-chicanes for solo racing lines (alpha=1),
        // straight defending lines (alpha=0), half-apex traffic lines (alpha=0.5),
        // slip-free yaw = atan(d(lineD)/ds), and smooth pit-lane bends.
        latCoord = new Array(seg.length);
        latRef = new Array(seg.length);
        const rawYaw = new Array(seg.length);
        yawRef = new Array(seg.length);
        sRendArr = new Array(seg.length);
        dRendArr = new Array(seg.length);
        let sHint = undefined;
        for (let i = 0; i < seg.length; i++) {
          const pt = seg[i];
          const proj = projectRenderedToTrack(trackCtx, pt.x, pt.z, pt.h, pt.inPit, sHint);
          sHint = proj.s;
          sRendArr[i] = proj.s;
          dRendArr[i] = proj.d;
          latCoord[i] = proj.d;
          latRef[i] = proj.refD;
          rawYaw[i] = proj.yaw;
          yawRef[i] = proj.refYaw;
        }
        yawSig = unwrapAngles(rawYaw);
      } else {
        // Fallback for trackless synthetic flat-plane unit tests
        const hs = unwrapAngles(seg.map((p) => p.h));
        const hLPs = new Array(seg.length);
        for (let i = 0; i < seg.length; i++) {
          const lp = localQuadraticAt(times, hs, i);
          hLPs[i] = lp !== null ? lp : hs[i];
        }
        latCoord = new Array(seg.length);
        latCoord[0] = 0;
        for (let i = 1; i < seg.length; i++) {
          const dx = seg[i].x - seg[i - 1].x;
          const dz = seg[i].z - seg[i - 1].z;
          const hMid = 0.5 * (hLPs[i - 1] + hLPs[i]);
          const dLat = dx * Math.cos(hMid) - dz * Math.sin(hMid);
          latCoord[i] = latCoord[i - 1] + dLat;
        }
        yawSig = hs;
      }

      for (let i = 0; i < seg.length; i++) {
        const pt = seg[i];
        if (!(pt.nearestDist <= PROXIMITY_RADIUS_M)) continue;

        const latResid = localQuadraticResidualAt(times, latCoord, i, latRef);
        const hdgResid = localQuadraticResidualAt(times, yawSig, i, yawRef);
        if (latResid === null || hdgResid === null) continue;

        const latMm = Math.abs(latResid) * 1000;
        const hdgDeg = Math.abs(hdgResid) * (180 / Math.PI);

        latJitterSamples.push(latMm);
        hdgJitterSamples.push(hdgDeg);

        if (latMm > peakLatJitterMm) {
          peakLatJitterMm = latMm;
          const simSig = speedMult > 1 ? HP_SIGMA_S / speedMult : HP_SIGMA_S;
          const simHalf = speedMult > 1 ? HP_HALF_WIN_S / speedMult : HP_HALF_WIN_S;
          const latSimResid = localQuadraticResidualAt(times, latCoord, i, latRef, simSig, simHalf);
          const traceLo = Math.max(0, i - 15);
          const traceHi = Math.min(seg.length - 1, i + 15);
          const trace = [];
          for (let k = traceLo; k <= traceHi; k++) {
            const tk = seg[k];
            trace.push({
              f: tk.frameIdx,
              w: +tk.wallS.toFixed(3),
              t: +tk.simT.toFixed(2),
              s: sRendArr ? +sRendArr[k].toFixed(1) : null,
              d: dRendArr ? +dRendArr[k].toFixed(3) : +latCoord[k].toFixed(3),
              refD: latRef ? +latRef[k].toFixed(3) : null,
              nd: +tk.nearestDist.toFixed(2),
            });
          }
          worstLatEvent = {
            carId,
            frameIdx: pt.frameIdx,
            wallS: +pt.wallS.toFixed(3),
            simT: +pt.simT.toFixed(3),
            latJitterMm: +latMm.toFixed(2),
            latSimWindowMm: latSimResid !== null ? +(Math.abs(latSimResid) * 1000).toFixed(2) : null,
            hdgJitterDeg: +hdgDeg.toFixed(3),
            nearestId: pt.nearestId,
            nearestDistM: +pt.nearestDist.toFixed(2),
            inPit: pt.inPit,
            ...(sRendArr ? { sRend: +sRendArr[i].toFixed(1), dRend: +dRendArr[i].toFixed(2) } : {}),
            trace,
          };
        }
        if (hdgDeg > peakHdgJitterDeg) {
          peakHdgJitterDeg = hdgDeg;
          worstHdgEvent = {
            carId,
            frameIdx: pt.frameIdx,
            wallS: +pt.wallS.toFixed(3),
            simT: +pt.simT.toFixed(3),
            latJitterMm: +latMm.toFixed(2),
            hdgJitterDeg: +hdgDeg.toFixed(3),
            nearestId: pt.nearestId,
            nearestDistM: +pt.nearestDist.toFixed(2),
            inPit: pt.inPit,
            ...(sRendArr ? { sRend: +sRendArr[i].toFixed(1), dRend: +dRendArr[i].toFixed(2) } : {}),
          };
        }
      }
    }
  }

  const invPass = invisibleEvents.length === 0 && visibilityFlipCount === 0;
  const tpPass = teleportEvents.length === 0;
  const latPass = peakLatJitterMm < latLimitMm;
  const hdgPass = peakHdgJitterDeg < hdgLimitDeg;
  const ovPass = overlapFrameCount === 0 && overlapViolations.length === 0;
  const pass = invPass && tpPass && latPass && hdgPass && ovPass && runningFramesEvaluated >= 30;

  const reasons = [];
  if (runningFramesEvaluated < 30) reasons.push(`too few frames (${runningFramesEvaluated})`);
  if (!invPass) reasons.push(`visibility: invisible=${invisibleEvents.length} car-frames, flips=${visibilityFlipCount}`);
  if (!tpPass) reasons.push(`teleports=${teleportEvents.length} (max excess +${maxTeleportExcessM.toFixed(2)}m > v*dt+0.30m)`);
  if (!latPass) reasons.push(`latJitter=${peakLatJitterMm.toFixed(1)}mm >= ${latLimitMm}mm`);
  if (!hdgPass) reasons.push(`hdgJitter=${peakHdgJitterDeg.toFixed(3)}deg >= ${hdgLimitDeg}deg`);
  if (!ovPass) reasons.push(`overlaps=${overlapViolations.length} episodes / ${overlapFrameCount} pair-frames (max ${maxOverlapDepthM.toFixed(2)}m, dur ${maxOverlapDurS.toFixed(2)}s)`);

  return {
    pass,
    reasons,
    jitterFrame: useTrackFrame ? `track-spline(${trackCtx.id})` : 'world-path',
    limits: {
      latJitterMm: latLimitMm,
      hdgJitterDeg: hdgLimitDeg,
      teleportPadM: MAX_TELEPORT_PAD_M,
      overlapDepthM: OVERLAP_DEPTH_THRESH_M,
      overlapFramesAllowed: 0,
    },
    framesTotal: frames.length,
    runningFramesEvaluated,
    proximityCarFrames: proximityFramesCount,
    jitterSamplesEvaluated: latJitterSamples.length,
    minPairCenterDistM: Number.isFinite(minPairCenterDistM) ? +minPairCenterDistM.toFixed(2) : null,
    invisibleCount: invisibleEvents.length,
    visibilityFlipCount,
    invisibleCars: [...new Set(invisibleEvents.map((e) => e.carId))],
    invisibleSample: invisibleEvents.slice(0, 12),
    teleportCount: teleportEvents.length,
    maxTeleportExcessM: +maxTeleportExcessM.toFixed(3),
    worstTeleport: worstTeleportEvent,
    teleportSample: teleportEvents.slice(0, 12),
    peakLatJitterMm: +peakLatJitterMm.toFixed(2),
    p95LatJitterMm: +percentile(latJitterSamples, 0.95).toFixed(2),
    worstLatJitter: worstLatEvent,
    peakHdgJitterDeg: +peakHdgJitterDeg.toFixed(3),
    p95HdgJitterDeg: +percentile(hdgJitterSamples, 0.95).toFixed(3),
    worstHdgJitter: worstHdgEvent,
    maxOverlapDepthM: +maxOverlapDepthM.toFixed(3),
    maxOverlapDurS: +maxOverlapDurS.toFixed(3),
    overlapFrameCount,
    overlapViolationCount: overlapViolations.length,
    worstOverlap: worstOverlapEvent,
    overlapViolations: overlapViolations.slice(0, 12),
  };
}

// -----------------------------------------------------------------------------
// --self-test: Mathematical & Detector Verification
// -----------------------------------------------------------------------------

function runSelfTest() {
  const results = [];
  function check(name, cond, detail) {
    results.push({ name, pass: !!cond, detail });
    console.log(`[self-test] ${cond ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
  }

  // Helper to build synthetic 2-car parallel circular corner (pure rendered transforms, ZERO simSpeed)
  function makeSyntheticFrames({
    fps = 60,
    durS = 3.0,
    R = 100.0,
    v = 70.0,
    speedMult = 1.0,
    sepM = 3.0,
    latShakeMm = 0,
    latFreqHz = 4.0,
    hdgShakeDeg = 0,
    hdgFreqHz = 4.0,
    teleportAt = -1,
    teleportDelta = [0, 0],
    invisibleAt = -1,
    overlapSepM = null,
    overlapAt = -1,
  } = {}) {
    const n = Math.floor(fps * durS);
    const omega = (v / R) * speedMult;
    const frames = [];
    for (let i = 0; i < n; i++) {
      const t = i / fps;
      const theta = omega * t;
      const latOff = (latShakeMm / 1000) * Math.sin(2 * Math.PI * latFreqHz * t);
      const hdgOff = (hdgShakeDeg * Math.PI / 180) * Math.sin(2 * Math.PI * hdgFreqHz * t);
      const rA = R + latOff;
      let ax = rA * Math.sin(theta);
      let az = rA * Math.cos(theta);
      const ah = Math.atan2(Math.cos(theta), -Math.sin(theta)) + hdgOff;
      if (i === teleportAt) {
        const fx = Math.sin(ah), fz = Math.cos(ah);
        const rx = Math.cos(ah), rz = -Math.sin(ah);
        ax += fx * teleportDelta[0] + rx * teleportDelta[1];
        az += fz * teleportDelta[0] + rz * teleportDelta[1];
      }

      const useSep = (overlapAt >= 0 ? (i === overlapAt ? overlapSepM : sepM) : (overlapSepM != null ? overlapSepM : sepM));
      const rB = R + useSep;
      const bx = rB * Math.sin(theta);
      const bz = rB * Math.cos(theta);
      const bh = Math.atan2(Math.cos(theta), -Math.sin(theta));

      frames.push({
        idx: i,
        wallMs: t * 1000,
        dtReal: 1 / fps,
        simT: t * speedMult,
        phase: 'racing',
        flag: 'green',
        camType: 'auto',
        sc: null,
        cars: [
          {
            id: 'carA', running: true, inPit: false,
            visible: i !== invisibleAt, reason: i === invisibleAt ? 'groupHidden' : '',
            x: ax, y: 0.2, z: az, h: ah,
          },
          {
            id: 'carB', running: true, inPit: false,
            visible: true, reason: '',
            x: bx, y: 0.2, z: bz, h: bh,
          },
        ],
      });
    }
    return frames;
  }

  // 1. Clean 5G corner side-by-side (3.0m center separation => 1.08m gap) -> MUST PASS with 0.00 mm jitter
  const clean = analyzeFrames(makeSyntheticFrames({ sepM: 3.0 }), 1);
  check('clean_5g_corner_pass', clean.pass && clean.peakLatJitterMm < 0.05 && clean.peakHdgJitterDeg < 0.01,
    `pass=${clean.pass} lat=${clean.peakLatJitterMm}mm hdg=${clean.peakHdgJitterDeg}deg ov=${clean.maxOverlapDepthM}m`);

  // 1b. Clean 4x hairpin corner (R=30m, v=30m/s, speedMult=4 => 4 rad/s wall yaw!) -> MUST PASS with 0.00 mm jitter!
  const clean4x = analyzeFrames(makeSyntheticFrames({ R: 30, v: 30, speedMult: 4, sepM: 3.0 }), 4);
  check('clean_4x_hairpin_pass', clean4x.pass && clean4x.peakLatJitterMm < 0.05 && clean4x.peakHdgJitterDeg < 0.01,
    `pass=${clean4x.pass} lat=${clean4x.peakLatJitterMm}mm hdg=${clean4x.peakHdgJitterDeg}deg`);

  // 1c. Smooth 5.5G heavy braking + 10Hz quantized simT (the renderClock lag case!) -> ZERO false teleports!
  {
    const fps = 60, n = 180, speedMult = 2;
    const brakeFrames = [];
    let s = 0;
    for (let i = 0; i < n; i++) {
      const t = i / fps;
      // Car decelerating at 55 m/s^2 sim (5.6G) from 80 m/s to 20 m/s, then accelerating at 18 m/s^2 sim
      const simT = t * speedMult;
      const vSim = simT < 1.1 ? Math.max(20, 80 - 55 * simT) : Math.min(85, 20 + 18 * (simT - 1.1));
      if (i > 0) s += (vSim * speedMult) / fps;
      brakeFrames.push({
        idx: i, wallMs: t * 1000, dtReal: 1 / fps, simT: Math.floor(simT * 10) / 10,
        phase: 'racing', flag: 'green', camType: 'auto', sc: null,
        cars: [
          { id: 'carA', running: true, inPit: false, visible: true, reason: '', x: 0, y: 0.2, z: s, h: 0 },
          { id: 'carB', running: true, inPit: false, visible: true, reason: '', x: 3.0, y: 0.2, z: s, h: 0 },
        ],
      });
    }
    const br = analyzeFrames(brakeFrames, speedMult);
    check('heavy_braking_accel_render_lag_zero_false_tp', br.pass && br.teleportCount === 0,
      `pass=${br.pass} tp=${br.teleportCount} lat=${br.peakLatJitterMm}mm`);
  }

  // 1d. Smooth standing start at 4x (0 -> 80 m/s at 18 m/s^2 sim) -> ZERO false teleports!
  {
    const fps = 60, n = 150, speedMult = 4;
    const launchFrames = [];
    let s = 0;
    for (let i = 0; i < n; i++) {
      const t = i / fps;
      const simT = t * speedMult;
      const vSim = t < 0.2 ? 0 : Math.min(80, 18 * (simT - 0.2 * speedMult));
      if (i > 0) s += (vSim * speedMult) / fps;
      launchFrames.push({
        idx: i, wallMs: t * 1000, dtReal: 1 / fps, simT,
        phase: t < 0.2 ? 'grid' : 'racing', flag: 'green', camType: 'auto', sc: null,
        cars: [
          { id: 'carA', running: true, inPit: false, visible: true, reason: '', x: 0, y: 0.2, z: s, h: 0 },
          { id: 'carB', running: true, inPit: false, visible: true, reason: '', x: 3.0, y: 0.2, z: s, h: 0 },
        ],
      });
    }
    const ln = analyzeFrames(launchFrames, speedMult);
    check('standing_start_4x_zero_false_tp', ln.pass && ln.teleportCount === 0,
      `pass=${ln.pass} tp=${ln.teleportCount}`);
  }

  // 2. Smooth 0.4 Hz overtake weave (300 mm amplitude) -> MUST PASS (low-frequency weave rejected!)
  const weave = analyzeFrames(makeSyntheticFrames({ sepM: 3.2, latShakeMm: 300, latFreqHz: 0.4 }), 1);
  check('smooth_0p4hz_weave_rejected', weave.pass && weave.peakLatJitterMm < 20,
    `pass=${weave.pass} lat=${weave.peakLatJitterMm}mm (300mm@0.4Hz attenuated >93%)`);

  // 3. Speed-tiered lateral jitter: 80 mm @ 3 Hz FAILS at 1x (>= 60 mm), PASSES at 2x (< 120 mm); 150 mm FAILS at 2x
  const shakeLat1x = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, latShakeMm: 80, latFreqHz: 3.0, speedMult: 1 }), 1);
  check('lat_jitter_80mm_fails_1x', !shakeLat1x.pass && shakeLat1x.peakLatJitterMm > 70,
    `pass=${shakeLat1x.pass} lat=${shakeLat1x.peakLatJitterMm}mm (limit 60mm)`);
  const shakeLat2xOk = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, latShakeMm: 80, latFreqHz: 3.0, speedMult: 2 }), 2);
  check('lat_jitter_80mm_passes_2x', shakeLat2xOk.pass && shakeLat2xOk.peakLatJitterMm > 70 && shakeLat2xOk.peakLatJitterMm < 120,
    `pass=${shakeLat2xOk.pass} lat=${shakeLat2xOk.peakLatJitterMm}mm (limit 120mm)`);
  const shakeLat2xFail = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, latShakeMm: 150, latFreqHz: 3.0, speedMult: 2 }), 2);
  check('lat_jitter_150mm_fails_2x', !shakeLat2xFail.pass && shakeLat2xFail.peakLatJitterMm > 135,
    `pass=${shakeLat2xFail.pass} lat=${shakeLat2xFail.peakLatJitterMm}mm (limit 120mm)`);

  // 4. Speed-tiered heading whip: 1.3 deg @ 4 Hz FAILS at 1x (>= 1.0 deg), PASSES at 2x (< 2.0 deg); 2.4 deg FAILS at 2x
  const shakeHdg1x = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, hdgShakeDeg: 1.3, hdgFreqHz: 4.0, speedMult: 1 }), 1);
  check('hdg_whip_1p3deg_fails_1x', !shakeHdg1x.pass && shakeHdg1x.peakHdgJitterDeg > 1.1,
    `pass=${shakeHdg1x.pass} hdg=${shakeHdg1x.peakHdgJitterDeg}deg (limit 1.0deg)`);
  const shakeHdg2xOk = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, hdgShakeDeg: 1.3, hdgFreqHz: 4.0, speedMult: 2 }), 2);
  check('hdg_whip_1p3deg_passes_2x', shakeHdg2xOk.pass && shakeHdg2xOk.peakHdgJitterDeg > 1.1 && shakeHdg2xOk.peakHdgJitterDeg < 2.0,
    `pass=${shakeHdg2xOk.pass} hdg=${shakeHdg2xOk.peakHdgJitterDeg}deg (limit 2.0deg)`);
  const shakeHdg2xFail = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, hdgShakeDeg: 2.4, hdgFreqHz: 4.0, speedMult: 2 }), 2);
  check('hdg_whip_2p4deg_fails_2x', !shakeHdg2xFail.pass && shakeHdg2xFail.peakHdgJitterDeg > 2.1,
    `pass=${shakeHdg2xFail.pass} hdg=${shakeHdg2xFail.peakHdgJitterDeg}deg (limit 2.0deg)`);

  // 5. Same 90 mm shake when cars are > 8 m apart (12 m) -> ignored by <= 8 m gate
  const farShake = analyzeFrames(makeSyntheticFrames({ sepM: 12.0, latShakeMm: 90, latFreqHz: 3.0 }), 1);
  check('far_cars_gt_8m_ignored', farShake.pass && farShake.jitterSamplesEvaluated === 0,
    `pass=${farShake.pass} jitterSamples=${farShake.jitterSamplesEvaluated}`);

  // 6a. Single-frame forward jump (+0.55 m beyond v*dt) -> MUST FAIL (> 0.30 m pad)
  const tpFwd = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, teleportAt: 90, teleportDelta: [0.55, 0] }), 1);
  check('detect_forward_jump_gt_0p30m', !tpFwd.pass && tpFwd.teleportCount >= 1 && tpFwd.maxTeleportExcessM > 0.20,
    `pass=${tpFwd.pass} teleports=${tpFwd.teleportCount} maxExcess=${tpFwd.maxTeleportExcessM}m`);

  // 6b. Single-frame backward jump (-0.45 m opposite heading) -> MUST FAIL
  const tpBack = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, teleportAt: 90, teleportDelta: [-1.70, 0] }), 1);
  check('detect_backward_jump', !tpBack.pass && tpBack.teleportCount >= 1 && tpBack.teleportSample[0]?.kind === 'backward',
    `pass=${tpBack.pass} teleports=${tpBack.teleportCount} firstKind=${tpBack.teleportSample[0]?.kind}`);

  // 7. Single-frame invisibility + visibility flip -> MUST FAIL (0 flips, 0 invisible allowed)
  const inv = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, invisibleAt: 75 }), 1);
  check('detect_invisible_and_flip', !inv.pass && inv.invisibleCount === 1 && inv.visibilityFlipCount === 2,
    `pass=${inv.pass} invisible=${inv.invisibleCount} flips=${inv.visibilityFlipCount}`);

  // 8a. Single-frame body overlap (1.82 m side-by-side => 2*0.96 - 1.82 = 0.10 m overlap on 1 frame!) -> MUST FAIL (0 allowed!)
  const ov1 = analyzeFrames(makeSyntheticFrames({ sepM: 3.0, overlapAt: 80, overlapSepM: 1.82 }), 1);
  check('detect_single_frame_body_overlap', !ov1.pass && ov1.overlapFrameCount === 1 && ov1.overlapViolationCount === 1 && ov1.maxOverlapDepthM >= 0.09,
    `pass=${ov1.pass} frames=${ov1.overlapFrameCount} episodes=${ov1.overlapViolationCount} depth=${ov1.maxOverlapDepthM}m`);

  // 8b. Clean side-by-side 3 cm wheel-to-wheel clearance (1.95 m center sep => 0.00 m overlap) -> MUST PASS
  const nearClean = analyzeFrames(makeSyntheticFrames({ sepM: 1.95 }), 1);
  check('clean_3cm_clearance_passes', nearClean.pass && nearClean.overlapFrameCount === 0 && nearClean.maxOverlapDepthM === 0,
    `pass=${nearClean.pass} ovFrames=${nearClean.overlapFrameCount} depth=${nearClean.maxOverlapDepthM}m`);

  // 9. Real-circuit static track-frame + FWL zero-bias & jitter sensitivity tests
  function makeTrackPairFrames(circuitId, {
    speedMult = 1,
    durS = 25,
    startS = 0,
    lineScale = 1.0,
    baseOffsetM = 0,
    slipFreeYaw = true,
    latShakeMm = 0,
    latFreqHz = 3.0,
    hdgShakeDeg = 0,
    hdgFreqHz = 4.0,
    snapAtS = -1,
    snapLatM = 0,
    snapYawDeg = 0,
    pitLane = false,
  } = {}) {
    const trk = getTrack(circuitId);
    const tp = trk.path;
    const fps = 60;
    const n = Math.floor(durS * fps);
    const frames = [];
    let s = pitLane ? tp.wrap(tp.pit.entryS + 15) : startS;
    const pitTotal = pitLane ? ((tp.delta(tp.pit.entryS, tp.pit.exitS) + tp.length) % tp.length) - 30 : 0;
    let pitDist = 0;
    for (let i = 0; i < n; i++) {
      const t = i / fps;
      if (pitLane && pitDist > pitTotal) break;
      const sLead = s;
      const sTrail = s;
      const mkCar = (id, sc, latBaseOff, applyShake) => {
        const a = tp.at(sc);
        const refDNow = pitLane ? (safePitD(tp, sc) ?? 0) : safeLineD(trk, sc);
        let refYawNow = 0;
        if (slipFreeYaw) {
          if (pitLane) {
            const pF = safePitD(tp, sc + 1.2);
            const pB = safePitD(tp, sc - 1.2);
            refYawNow = pF !== null && pB !== null ? Math.atan((pF - pB) / 2.4) : 0;
          } else {
            refYawNow = Math.atan((safeLineD(trk, sc + 1.2) - safeLineD(trk, sc - 1.2)) / 2.4);
          }
        }
        const baseD = lineScale * refDNow + baseOffsetM + latBaseOff;
        const dShake = applyShake && latShakeMm ? (latShakeMm / 1000) * Math.sin(2 * Math.PI * latFreqHz * t) : 0;
        const dSnap = applyShake && snapAtS >= 0 && t >= snapAtS ? snapLatM : 0;
        const hShake = applyShake && hdgShakeDeg ? (hdgShakeDeg * Math.PI / 180) * Math.sin(2 * Math.PI * hdgFreqHz * t) : 0;
        const hSnap = applyShake && snapAtS >= 0 && Math.abs(t - snapAtS) < 0.04 ? (snapYawDeg * Math.PI / 180) : 0;
        const d = baseD + dShake + dSnap;
        const x = a.x + a.nx * d;
        const z = a.z + a.nz * d;
        const h = trackChordHeading(tp, sc) + lineScale * refYawNow + hShake + hSnap;
        return { id, running: true, inPit: pitLane, visible: true, reason: '', x, y: a.y, z, h };
      };
      frames.push({
        idx: i,
        wallMs: t * 1000,
        dtReal: 1 / fps,
        simT: t * speedMult,
        phase: 'racing',
        flag: 'green',
        camType: 'tv',
        sc: null,
        cars: [mkCar('carA', sLead, 0, true), mkCar('carB', sTrail, 2.8, false)],
      });
      const v = pitLane ? 22.2 : trk.vAt(s);
      const ds = (v * speedMult) / fps;
      s = tp.wrap(s + ds);
      pitDist += ds;
    }
    return { trk, frames };
  }

  for (const spd of [1, 2, 4]) {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: spd, durS: spd === 1 ? 45 : 30, startS: 400, lineScale: 1.0, slipFreeYaw: true });
    const res = analyzeFrames(frames, spd, trk);
    check(`zandvoort_racingline_slipfree_${spd}x_zero_bias`,
      res.pass && res.jitterSamplesEvaluated > 200 && res.peakLatJitterMm < 1.0 && res.peakHdgJitterDeg < 0.05,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg samples=${res.jitterSamplesEvaluated}${res.reasons.length ? ' [' + res.reasons.join('; ') + ']' : ''}`);
  }
  for (const spd of [1, 2, 4]) {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: spd, durS: spd === 1 ? 45 : 30, startS: 400, lineScale: 0.0, slipFreeYaw: true });
    const res = analyzeFrames(frames, spd, trk);
    check(`zandvoort_straight_d0_${spd}x_zero_bias`,
      res.pass && res.jitterSamplesEvaluated > 200 && res.peakLatJitterMm < 1.0 && res.peakHdgJitterDeg < 0.05,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg${res.reasons.length ? ' [' + res.reasons.join('; ') + ']' : ''}`);
  }
  for (const spd of [1, 4]) {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: spd, durS: spd === 1 ? 45 : 30, startS: 400, lineScale: 0.5, baseOffsetM: 1.5, slipFreeYaw: true });
    const res = analyzeFrames(frames, spd, trk);
    check(`zandvoort_halfapex_${spd}x_zero_bias`,
      res.pass && res.jitterSamplesEvaluated > 200 && res.peakLatJitterMm < 1.0 && res.peakHdgJitterDeg < 0.05,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg${res.reasons.length ? ' [' + res.reasons.join('; ') + ']' : ''}`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('monaco', { speedMult: 4, durS: 25, startS: 0, lineScale: 1.0, slipFreeYaw: true });
    const res = analyzeFrames(frames, 4, trk);
    check('monaco_hairpin_4x_zero_bias',
      res.pass && res.jitterSamplesEvaluated > 200 && res.peakLatJitterMm < 1.0 && res.peakHdgJitterDeg < 0.05,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg${res.reasons.length ? ' [' + res.reasons.join('; ') + ']' : ''}`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('suzuka', { speedMult: 4, durS: 25, startS: 0, lineScale: 1.0, slipFreeYaw: true });
    const res = analyzeFrames(frames, 4, trk);
    check('suzuka_crossover_4x_zero_bias',
      res.pass && res.jitterSamplesEvaluated > 200 && res.peakLatJitterMm < 1.0 && res.peakHdgJitterDeg < 0.05,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg${res.reasons.length ? ' [' + res.reasons.join('; ') + ']' : ''}`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: 1, durS: 18, startS: 450, lineScale: 1.0, latShakeMm: 80, latFreqHz: 3.0, hdgShakeDeg: 1.3, hdgFreqHz: 4.0 });
    const res = analyzeFrames(frames, 1, trk);
    check('zandvoort_chicane_real_jitter_lineD_caught',
      !res.pass && res.peakLatJitterMm > 70 && res.peakHdgJitterDeg > 1.1,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: 1, durS: 18, startS: 450, lineScale: 0.0, latShakeMm: 80, latFreqHz: 3.0, hdgShakeDeg: 1.3, hdgFreqHz: 4.0 });
    const res = analyzeFrames(frames, 1, trk);
    check('zandvoort_chicane_real_jitter_d0_caught',
      !res.pass && res.peakLatJitterMm > 70 && res.peakHdgJitterDeg > 1.1,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: 1, durS: 18, startS: 450, lineScale: 1.0, snapAtS: 9.0, snapLatM: 0.25, snapYawDeg: 3.0 });
    const res = analyzeFrames(frames, 1, trk);
    check('zandvoort_chicane_snap_caught',
      !res.pass && res.peakLatJitterMm > 100 && res.peakHdgJitterDeg > 2.0,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: 2, durS: 15, pitLane: true, slipFreeYaw: true });
    const res = analyzeFrames(frames, 2, trk);
    check('zandvoort_pitlane_2x_zero_bias',
      res.pass && res.jitterSamplesEvaluated > 100 && res.peakLatJitterMm < 1.0 && res.peakHdgJitterDeg < 0.05,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm hdg=${res.peakHdgJitterDeg}deg${res.reasons.length ? ' [' + res.reasons.join('; ') + ']' : ''}`);
  }
  {
    const { trk, frames } = makeTrackPairFrames('zandvoort', { speedMult: 2, durS: 15, pitLane: true, latShakeMm: 150, latFreqHz: 3.0 });
    const res = analyzeFrames(frames, 2, trk);
    check('zandvoort_pitlane_2x_jitter_caught',
      !res.pass && res.peakLatJitterMm > 135,
      `pass=${res.pass} lat=${res.peakLatJitterMm}mm`);
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nSelf-test summary: ${passed}/${results.length} PASS`);
  process.exit(passed === results.length ? 0 : 1);
}

// -----------------------------------------------------------------------------
// Static HTTP server + Playwright helpers
// -----------------------------------------------------------------------------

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
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = urlPath === '/' ? '/index.html' : urlPath;
      const fp = path.join(ROOT, rel);
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function loadChromium() {
  try { return (await import('playwright-core')).chromium; }
  catch {
    try {
      const g = execSync('npm root -g').toString().trim();
      return createRequire(g + '/')('playwright-core').chromium;
    } catch {
      try { return (await import('playwright')).chromium; }
      catch {
        console.error('Playwright not found. Run on GPU pod or install playwright-core.');
        process.exit(2);
      }
    }
  }
}

async function launchBrowser() {
  const chromium = await loadChromium();
  const flags = (process.env.CHROME_FLAGS || '--use-angle=gl-egl --ignore-gpu-blocklist --enable-gpu-rasterization')
    .split(/\s+/).filter(Boolean)
    .concat(['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--hide-scrollbars']);
  return chromium.launch({ channel: 'chrome', headless: !HEADED, args: flags });
}

async function loadFixtureAndStartWatchRace(page, baseUrl, fixtureName) {
  const fixturePath = path.join(ROOT, 'dev', 'fixtures', fixtureName);
  const fixtureData = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__ready === true && !!window.__shell && !!window.__game, { timeout: 30000 });

  await page.evaluate(async ({ fixtureData, circuitOverride }) => {
    let st = fixtureData;
    if (window.__game.game && typeof window.__game.game.migrate === 'function') {
      st = window.__game.game.migrate(st);
    }
    if (st.settings) {
      st.settings.autosave = false;
      st.settings.sound = false;
      st.settings.driveMode = false;
    }
    if (st.weekend && st.weekend.weather) {
      st.weekend.weather.race = 'dry';
      st.weekend.weather.unsettled = false;
      st.weekend.weather.rain = 0;
      st.weekend.weather.wetness = 0;
      if (st.weekend.weather.sessions) {
        for (const k of Object.keys(st.weekend.weather.sessions)) {
          const ws = st.weekend.weather.sessions[k];
          if (ws && typeof ws === 'object') {
            ws.kind = 'dry';
            ws.rain = 0;
            ws.wetness = 0;
            if (Array.isArray(ws.curve)) ws.curve = ws.curve.map(() => 0);
          }
        }
      }
    }
    if (circuitOverride) {
      const cal = st.calendar || [];
      const existing = cal.find((r) => r.circuit === circuitOverride);
      if (existing) {
        st.round = existing.round;
        st.weekend.round = existing.round;
      } else {
        const entry = cal.find((r) => r.round === st.weekend.round) || cal[0];
        if (entry) {
          entry.circuit = circuitOverride;
          entry.id = circuitOverride;
        }
      }
    }
    window.__game.career.begin(st);
    window.__shell.nav('weekend');
  }, { fixtureData, circuitOverride: CIRCUIT_OVERRIDE });
  await page.waitForSelector('.wk-head, .wk-act, .page', { timeout: 15000 });
  await page.waitForTimeout(300);

  // Launch Race in Watch mode
  const clicked = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.wk-ses, .wk-item')];
    for (const el of items) {
      if (/^Race\b/i.test((el.textContent || '').trim())) { el.click(); break; }
    }
    const btns = [...document.querySelectorAll('button')];
    const play = btns.find((b) => !b.disabled && /^(Watch|Play|Watch race|Play live|Start|Open session)/i.test((b.textContent || '').trim()));
    if (play) { play.click(); return true; }
    return false;
  });
  if (!clicked) throw new Error(`Could not launch Watch Race from fixture ${fixtureName}`);

  await page.waitForFunction(() => !!(window.__fm && window.__fm.mode === 'watch' && window.__fm.ready && window.__fm.view && window.__fm.race), { timeout: 65000 });
  await page.waitForSelector('.rc-root', { timeout: 15000 });
  await page.waitForTimeout(400);
}

/**
 * Install the real-rAF scene-graph recorder inside view.render AND a rolling
 * worst-moment thumbnail ring buffer (so we capture exact frames around any
 * invisibility, teleport, jitter spike, or deep overlap even when WebGL
 * preserveDrawingBuffer is false).
 */
async function installSceneGraphRecorder(page, {
  targetLaps = 2,
  maxWallMs = 175000,
  minWallMs = 15000,
  stopOnLaps = true,
  speedMult = 1,
}) {
  return page.evaluate(({ targetLaps, maxWallMs, minWallMs, stopOnLaps, speedMult }) => {
    const fm = window.__fm;
    const view = fm.view;
    const race = fm.race;
    const origRender = view.render.bind(view);
    const origUpdate = typeof view.update === 'function' ? view.update.bind(view) : null;
    let lastUpdateDt = 0;

    // Offscreen 320x180 thumbnail canvas (captured inside wrappedRender right after origRender!)
    const TW = 320, TH = 180;
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = TW;
    thumbCanvas.height = TH;
    const thumbCtx = thumbCanvas.getContext('2d');

    const frames = [];
    const ring = [];            // rolling last 12 thumbnail captures
    const RING_MAX = 12;
    let bestEvent = null;       // { score, label, pre: [...], post: [...], wantPost: 4 }
    let activePostCapture = null;
    let idx = 0;
    const t0 = performance.now();

    // Online lightweight trackers to trigger exact worst-moment frame strip capture (pure rendered transforms!)
    const prevPose = new Map();
    const prevVel = new Map();
    let lastWallMs = 0;

    function obbPenOnline(ax, az, ah, aHL, aHW, aCZ, bx, bz, bh, bHL, bHW, bCZ) {
      const aFx = Math.sin(ah), aFz = Math.cos(ah);
      const bFx = Math.sin(bh), bFz = Math.cos(bh);
      const dx = (bx + bFx * bCZ) - (ax + aFx * aCZ);
      const dz = (bz + bFz * bCZ) - (az + aFz * aCZ);
      const maxR = Math.hypot(aHL, aHW) + Math.hypot(bHL, bHW);
      if (dx * dx + dz * dz >= maxR * maxR) return 0;
      const aRx = Math.cos(ah), aRz = -Math.sin(ah);
      const bRx = Math.cos(bh), bRz = -Math.sin(bh);
      const axes = [[aFx, aFz], [aRx, aRz], [bFx, bFz], [bRx, bRz]];
      let minPen = Infinity;
      for (let k = 0; k < 4; k++) {
        const ux = axes[k][0], uz = axes[k][1];
        const dist = Math.abs(dx * ux + dz * uz);
        const rA = aHL * Math.abs(aFx * ux + aFz * uz) + aHW * Math.abs(aRx * ux + aRz * uz);
        const rB = bHL * Math.abs(bFx * ux + bFz * uz) + bHW * Math.abs(bRx * ux + bRz * uz);
        const pen = rA + rB - dist;
        if (pen <= 0) return 0;
        if (pen < minPen) minPen = pen;
      }
      return Number.isFinite(minPen) ? minPen : 0;
    }

    function grabThumb(meta) {
      try {
        const glCanvas = view.renderer && view.renderer.domElement;
        if (!glCanvas || !thumbCtx) return null;
        thumbCtx.drawImage(glCanvas, 0, 0, TW, TH);
        return {
          dataUrl: thumbCanvas.toDataURL('image/jpeg', 0.72),
          meta,
        };
      } catch {
        return null;
      }
    }

    function inspectCarSceneGraph(carEntry) {
      const g = carEntry && carEntry.car && carEntry.car.group;
      if (!g) return { visible: false, reason: 'noGroup', x: NaN, y: NaN, z: NaN, h: NaN };

      // Read already-rendered matrixWorld from scene graph
      const m = g.matrixWorld && g.matrixWorld.elements;
      if (!m) return { visible: false, reason: 'noMatrix', x: NaN, y: NaN, z: NaN, h: NaN };
      const x = m[12], y = m[13], z = m[14];
      const fx = m[8], fz = m[10];
      const h = Math.atan2(fx, fz);
      const sx = Math.hypot(m[0], m[1], m[2]);
      const sy = Math.hypot(m[4], m[5], m[6]);
      const sz = Math.hypot(m[8], m[9], m[10]);

      // Ancestor visibility + scene attachment
      let ancVis = true;
      let cur = g;
      let root = g;
      while (cur) {
        if (cur.visible === false) { ancVis = false; break; }
        root = cur;
        cur = cur.parent;
      }
      const inScene = !!(root && root.isScene);

      // Descendant visible mesh check (with non-empty geometry)
      let visMeshes = 0;
      if (ancVis && inScene) {
        const stack = [g];
        while (stack.length) {
          const node = stack.pop();
          if (node.visible === false) continue;
          if (node.isMesh && node.geometry && node.geometry.attributes && node.geometry.attributes.position && node.geometry.attributes.position.count > 0) {
            visMeshes++;
            break; // at least 1 visible rendered mesh confirmed
          }
          const ch = node.children;
          if (ch) for (let k = 0; k < ch.length; k++) stack.push(ch[k]);
        }
      }

      let reason = '';
      if (!inScene) reason = 'detached';
      else if (!ancVis) reason = 'groupHidden';
      else if (visMeshes === 0) reason = 'zeroMeshes';
      else if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(h)) reason = 'nanPose';
      else if (sx < 0.2 || sy < 0.2 || sz < 0.2) reason = `tinyScale(${sx.toFixed(2)})`;
      else if (y < -100 || y > 500) reason = `outOfBoundsY(${y.toFixed(1)})`;

      return {
        visible: reason === '',
        reason,
        x, y, z, h,
      };
    }

    const state = {
      done: false,
      stopReason: '',
      frames,
      manualSeen: false,
      getBestStrip: () => bestEvent,
      stop(reason = 'manual') {
        if (this.done) return;
        this.done = true;
        this.stopReason = reason;
        view.render = origRender;
        if (origUpdate) view.update = origUpdate;
      },
    };
    window.__proxRec = state;

    if (origUpdate) {
      view.update = function wrappedUpdate(snapshot, dtReal) {
        if (Number.isFinite(dtReal) && dtReal >= 0) lastUpdateDt = dtReal;
        return origUpdate.apply(this, arguments);
      };
    }

    view.render = function wrappedRender() {
      const ret = origRender.apply(this, arguments);
      if (state.done) return ret;
      try {
        if (fm.manual) state.manualSeen = true;
        const now = performance.now();
        const wallMs = now - t0;
        const wallDt = idx > 0 ? Math.max(0, (wallMs - lastWallMs) / 1000) : 0;
        lastWallMs = wallMs;
        const stepDt = lastUpdateDt > 0 ? lastUpdateDt : wallDt;
        const snap = race.snapshot();
        const simT = snap.t || 0;

        const snapMap = new Map();
        const scList = snap.cars || [];
        let leaderLapsDone = 0;
        for (let i = 0; i < scList.length; i++) {
          const s = scList[i];
          snapMap.set(s.driverId, s);
          if (!s.out && (s.lapsDone || 0) > leaderLapsDone) leaderLapsDone = s.lapsDone || 0;
        }

        const viewCars = view.cars || [];
        const recCars = new Array(viewCars.length);

        let frameScore = 0;
        let frameTag = '';

        for (let i = 0; i < viewCars.length; i++) {
          const vc = viewCars[i];
          const sc = snapMap.get(vc.id) || {};
          const running = !sc.out && !sc.hidden;
          const sg = inspectCarSceneGraph(vc);
          recCars[i] = {
            id: vc.id,
            running,
            inPit: !!sc.inPit,
            visible: sg.visible,
            reason: sg.reason,
            x: sg.x, y: sg.y, z: sg.z, h: sg.h,
          };

          if (running && (snap.phase === 'racing' || simT > 0.05)) {
            if (!sg.visible) {
              const s = 10000;
              if (s > frameScore) { frameScore = s; frameTag = `INVIS ${vc.id} (${sg.reason})`; }
            } else {
              const p = prevPose.get(vc.id);
              let nextV1 = p ? p.v1 : null;
              let nextV2 = p ? p.v2 : null;
              if (p && stepDt > 0) {
                const dx = sg.x - p.x, dy = sg.y - p.y, dz = sg.z - p.z;
                const disp = Math.hypot(dx, dy, dz);
                const maxPhysV = 115 * speedMult;
                const fwdDot = dx * Math.sin(p.h) + dz * Math.cos(p.h);
                const vEst = p.v1 !== null
                  ? Math.min(maxPhysV, Math.max(p.v1, p.v2 !== null ? p.v2 : p.v1))
                  : maxPhysV;
                const allow = vEst * stepDt + 0.30;
                const excess = Math.max(disp - allow, -fwdDot - 0.30);
                if (excess > 0) {
                  const s = 5000 + excess * 200;
                  if (s > frameScore) { frameScore = s; frameTag = `TP ${vc.id} +${excess.toFixed(2)}m`; }
                } else {
                  if (stepDt >= 0.004) {
                    nextV2 = p.v1;
                    nextV1 = Math.min(maxPhysV, disp / stepDt);
                  }
                  // Online acceleration/jerk proxy to catch strong shaking visually
                  const pv = prevVel.get(vc.id);
                  if (pv) {
                    const jx = dx - pv.vx, jz = dz - pv.vz;
                    const latJerkMm = Math.abs(jx * Math.cos(sg.h) - jz * Math.sin(sg.h)) * 1000;
                    if (latJerkMm > 35) {
                      const s = 500 + latJerkMm * 4;
                      if (s > frameScore) { frameScore = s; frameTag = `JERK ${vc.id} ${latJerkMm.toFixed(0)}mm`; }
                    }
                  }
                  prevVel.set(vc.id, { vx: dx, vz: dz });
                }
              }
              prevPose.set(vc.id, { x: sg.x, y: sg.y, z: sg.z, h: sg.h, v1: nextV1, v2: nextV2 });
            }
          }
        }

        // Check safety car node in scene graph
        let scRec = null;
        const scObj = view.scene && view.scene.getObjectByName && view.scene.getObjectByName('safety-car');
        if (scObj && scObj.visible && scObj.matrixWorld) {
          const m = scObj.matrixWorld.elements;
          scRec = { visible: true, x: m[12], y: m[13], z: m[14], h: Math.atan2(m[8], m[10]) };
        }

        // Quick online SAT OBB overlap trigger (every 2nd frame for strip capture)
        if (idx % 2 === 0 && (snap.phase === 'racing' || simT > 0.05)) {
          for (let i = 0; i < recCars.length; i++) {
            const a = recCars[i];
            if (!a.running || !a.visible) continue;
            for (let j = i + 1; j < recCars.length; j++) {
              const b = recCars[j];
              if (!b.running || !b.visible) continue;
              const d = Math.hypot(b.x - a.x, b.z - a.z);
              if (d < 7.2) {
                const pen = obbPenOnline(a.x, a.z, a.h, 2.70, 0.96, 0.30, b.x, b.z, b.h, 2.70, 0.96, 0.30);
                if (pen > 0.02) {
                  const s = 3500 + pen * 1500;
                  if (s > frameScore) { frameScore = s; frameTag = `OV ${a.id}/${b.id} pen=${pen.toFixed(2)}m`; }
                }
              }
            }
            if (scRec && scRec.visible) {
              const d = Math.hypot(scRec.x - a.x, scRec.z - a.z);
              if (d < 7.0) {
                const pen = obbPenOnline(a.x, a.z, a.h, 2.70, 0.96, 0.30, scRec.x, scRec.z, scRec.h, 2.30, 1.03, 0.00);
                if (pen > 0.02) {
                  const s = 3500 + pen * 1500;
                  if (s > frameScore) { frameScore = s; frameTag = `OV ${a.id}/SC pen=${pen.toFixed(2)}m`; }
                }
              }
            }
          }
        }

        const dirShot = view.director && view.director.shot;
        frames.push({
          idx,
          wallMs,
          dtReal: stepDt,
          simT,
          phase: snap.phase || '',
          flag: snap.flag || '',
          camType: (dirShot && dirShot.type) || view.camera || '',
          cars: recCars,
          sc: scRec,
        });

        // Manage rolling thumbnail capture + worst-moment frame strip
        const meta = {
          idx,
          wallS: +(wallMs / 1000).toFixed(2),
          simT: +simT.toFixed(2),
          lap: snap.lap || 0,
          flag: snap.flag || '',
          tag: frameTag || `lap${snap.lap || 0} t=${simT.toFixed(1)}s`,
        };
        const shouldSampleRing = idx % 4 === 0;
        if (activePostCapture && activePostCapture.post.length < activePostCapture.wantPost && idx % 2 === 0) {
          const th = grabThumb(meta);
          if (th) activePostCapture.post.push(th);
          if (activePostCapture.post.length >= activePostCapture.wantPost) activePostCapture = null;
        } else if (frameScore > 0 && (!bestEvent || frameScore > bestEvent.score * 1.05)) {
          const curThumb = grabThumb(meta);
          if (curThumb) {
            bestEvent = {
              score: frameScore,
              label: frameTag,
              pre: ring.slice(-3),
              hit: curThumb,
              post: [],
              wantPost: 4,
            };
            activePostCapture = bestEvent;
          }
        } else if (shouldSampleRing) {
          const th = grabThumb(meta);
          if (th) {
            ring.push(th);
            if (ring.length > RING_MAX) ring.shift();
            // Fallback strip if no anomaly ever fires (capture dense pack around t=8..14s)
            if (!bestEvent && simT > 10 && ring.length >= 8) {
              bestEvent = {
                score: 1,
                label: 'pack_nominal',
                pre: ring.slice(-8, -4),
                hit: ring[ring.length - 4],
                post: ring.slice(-3),
                wantPost: 3,
              };
            }
          }
        }

        idx++;

        // Completion condition (snap.lap is 1-indexed, so lap >= targetLaps + 1 means targetLaps completed!)
        const reachedLaps = stopOnLaps && ((snap.lap || 0) >= targetLaps + 1 || leaderLapsDone >= targetLaps) && wallMs >= minWallMs;
        const finished = snap.phase === 'finished' || snap.done;
        if (reachedLaps) state.stop(`laps>=${targetLaps}`);
        else if (finished) state.stop('race_finished');
        else if (wallMs >= maxWallMs) state.stop('max_wall_ms');
      } catch (err) {
        state.stop(`err:${err.message}`);
      }
      return ret;
    };

    return true;
  }, { targetLaps, maxWallMs, minWallMs, stopOnLaps, speedMult });
}

/**
 * Stitch the captured worst-moment thumbnails into one small annotated JPEG strip (2x4 grid).
 */
async function saveWorstStripJpeg(page, stripObj, outPath, titleLine) {
  if (!stripObj) return '';
  const tiles = [...(stripObj.pre || []), stripObj.hit, ...(stripObj.post || [])].filter(Boolean).slice(0, 8);
  if (!tiles.length) return '';

  const jpegB64 = await page.evaluate(async ({ tiles, titleLine }) => {
    const TW = 320, TH = 180;
    const cols = Math.min(4, tiles.length);
    const rows = Math.ceil(tiles.length / cols);
    const pad = 6;
    const hdr = 28;
    const capH = 22;
    const W = cols * TW + (cols + 1) * pad;
    const H = hdr + rows * (TH + capH + pad) + pad;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#0d0f14';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(titleLine, pad, 19);

    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = pad + col * (TW + pad);
      const y = hdr + pad + row * (TH + capH + pad);

      const img = await new Promise((resolve) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = tile.dataUrl;
      });
      if (img) ctx.drawImage(img, x, y, TW, TH);

      ctx.fillStyle = '#181c26';
      ctx.fillRect(x, y + TH, TW, capH);
      ctx.fillStyle = '#e6edf3';
      ctx.font = '11px monospace';
      const m = tile.meta || {};
      const txt = `f#${m.idx} t=${m.simT}s w=${m.wallS}s | ${m.tag || ''}`.slice(0, 44);
      ctx.fillText(txt, x + 5, y + TH + 15);
    }

    return canvas.toDataURL('image/jpeg', 0.78).split(',')[1];
  }, { tiles, titleLine });

  if (!jpegB64) return '';
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(jpegB64, 'base64'));
  return path.relative(ROOT, outPath);
}

// -----------------------------------------------------------------------------
// Scenario Runner
// -----------------------------------------------------------------------------

async function runScenario(browser, baseUrl, spec) {
  const ctx = await browser.newContext({ viewport: { width: VIEW_W, height: VIEW_H }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

  try {
    await loadFixtureAndStartWatchRace(page, baseUrl, FIXTURE);

    // Install recorder BEFORE lights out so standing start + pack launch are captured!
    await installSceneGraphRecorder(page, {
      targetLaps: spec.targetLaps ?? 2,
      maxWallMs: spec.maxWallMs,
      minWallMs: spec.minWallMs ?? 12000,
      stopOnLaps: spec.stopOnLaps !== false,
      speedMult: spec.speed,
    });

    // Click Start race
    await page.evaluate(() => {
      const go = document.querySelector('.rc-grid-go');
      if (go) go.click();
      else if (window.__fm?.api?.start) window.__fm.api.start();
    });
    await page.waitForFunction(() => {
      const s = window.__fm?.race?.snapshot?.();
      return s && !window.__fm.waiting && (s.phase === 'racing' || s.t > 0.5);
    }, { timeout: 25000 });

    // Set target watch speed via UI button, and use TV camera on start scenarios so worst strip shows external pack
    await page.evaluate(({ spd, kind }) => {
      const b = document.querySelector(`.rc-speeds button[data-s="${spd}"]`);
      if (b && !b.disabled) b.click();
      else if (window.__fm?.api?.setSpeed) window.__fm.api.setSpeed(spd);
      if (kind === 'start') {
        const tv = document.querySelector('.rc-cams button[data-cam="tv"]');
        if (tv && !tv.disabled) tv.click();
      }
    }, { spd: spec.speed, kind: spec.kind });

    // Optional mid-run triggers for SC queue & Pit lane scenarios
    if (spec.kind === 'sc') {
      await page.waitForTimeout(4500); // let cars launch cleanly onto lap 1
      const scRes = await page.evaluate(() => {
        const R = window.__fm?.race?.R;
        if (R && typeof R.deploySC === 'function') {
          R.deploySC('Safety car (QA proximity queue)');
          // Switch to heli or chase on P2/P3 so the SC queue is framed
          const b = document.querySelector('.rc-cams button[data-cam="heli"]');
          if (b && !b.disabled) b.click();
          return { deployed: true, flag: window.__fm.race.snapshot().flag };
        }
        return { deployed: false };
      });
      console.log(`[${spec.id}] SC trigger: ${JSON.stringify(scRes)}`);
    } else if (spec.kind === 'pit') {
      await page.waitForTimeout(4500);
      const pitRes = await page.evaluate(() => {
        const fm = window.__fm;
        const snap = fm.race.snapshot();
        const R = fm.race.R;
        const boxed = [];
        // Box BOTH player cars + 4 nearby AI cars via sim box command so pit lane has real multi-car queue!
        const cars = (snap.cars || []).filter((c) => !c.out).slice(0, 8);
        for (const c of cars) {
          const nextComp = c.tyre?.compound === 'M' ? 'S' : 'M';
          if (c.isPlayer) {
            fm.api.command({ type: 'box', driverId: c.driverId, compound: nextComp, when: 'now' });
            boxed.push(c.driverId);
          } else if (R && R.byId && R.byId[c.driverId]) {
            R.byId[c.driverId].box = { compound: nextComp, when: 'now' };
            boxed.push(c.driverId);
          }
        }
        return { boxed };
      });
      console.log(`[${spec.id}] Pit multi-car box trigger: ${JSON.stringify(pitRes)}`);
    }

    // Wait for real-rAF recorder to reach completion
    const waitDeadline = Date.now() + spec.maxWallMs + 25000;
    while (Date.now() < waitDeadline) {
      const st = await page.evaluate(() => ({
        done: !!window.__proxRec?.done,
        frames: window.__proxRec?.frames?.length || 0,
        simT: window.__fm?.race?.snapshot?.()?.t || 0,
        lap: window.__fm?.race?.snapshot?.()?.lap || 0,
        flag: window.__fm?.race?.snapshot?.()?.flag || '',
        inPitCount: (window.__fm?.race?.snapshot?.()?.cars || []).filter((c) => c.inPit).length,
      }));
      if (spec.kind === 'pit' && st.inPitCount > 0) {
        await page.evaluate(() => {
          const b = document.querySelector('.rc-cams button[data-cam="pit"]');
          if (b && !b.disabled) b.click();
        }).catch(() => {});
      }
      if (st.done) break;
      await page.waitForTimeout(1000);
    }

    // Extract recorded frames + worst strip + static circuitId
    const payload = await page.evaluate(() => {
      const rec = window.__proxRec;
      if (rec && !rec.done) rec.stop('timeout');
      const fm = window.__fm;
      const circuitId = fm?.config?.circuitId || fm?.race?.track?.id || '';
      return {
        circuitId,
        stopReason: rec?.stopReason || '',
        manualSeen: !!rec?.manualSeen,
        frames: rec?.frames || [],
        bestStrip: rec?.getBestStrip ? rec.getBestStrip() : null,
      };
    });

    const trackCtx = payload.circuitId ? getTrack(payload.circuitId) : null;
    const analysis = analyzeFrames(payload.frames, spec.speed, trackCtx);
    if (payload.manualSeen) {
      analysis.pass = false;
      analysis.reasons.unshift('manual_mode_detected');
    }

    const durWallS = payload.frames.length >= 2
      ? (payload.frames[payload.frames.length - 1].wallMs - payload.frames[0].wallMs) / 1000
      : 0;
    const fps = durWallS > 0 ? payload.frames.length / durWallS : 0;

    // Save compact annotated JPEG strip of the worst moment
    const stripFile = path.join(OUT_DIR, `worst_strip_${spec.id.replace(/[^a-z0-9_-]+/gi, '_')}.jpg`);
    const titleLine = `${spec.id} | ${analysis.pass ? 'PASS' : 'FAIL'} | inv=${analysis.invisibleCount}(f=${analysis.visibilityFlipCount}) tp=${analysis.teleportCount} lat=${analysis.peakLatJitterMm}/${analysis.limits.latJitterMm}mm hdg=${analysis.peakHdgJitterDeg}/${analysis.limits.hdgJitterDeg}deg ov=${analysis.overlapFrameCount}fr(${analysis.maxOverlapDepthM}m)`;
    const stripRel = await saveWorstStripJpeg(page, payload.bestStrip, stripFile, titleLine);

    const row = {
      id: spec.id,
      circuit: payload.circuitId,
      kind: spec.kind,
      speed: spec.speed,
      stopReason: payload.stopReason,
      durWallS: +durWallS.toFixed(1),
      fps: +fps.toFixed(1),
      consoleErrors: consoleErrors.slice(0, 10),
      strip: stripRel,
      ...analysis,
    };

    console.log(
      `[${spec.id.padEnd(10)}] ${row.pass ? 'PASS' : 'FAIL'} | frames=${row.framesTotal} (${row.fps}fps, ${row.durWallS}s, ${row.stopReason})` +
      ` | inv=${row.invisibleCount}(flip=${row.visibilityFlipCount}) tp=${row.teleportCount}(+${row.maxTeleportExcessM}m)` +
      ` | lat=${row.peakLatJitterMm}/${row.limits.latJitterMm}mm(p95=${row.p95LatJitterMm}) hdg=${row.peakHdgJitterDeg}/${row.limits.hdgJitterDeg}deg(p95=${row.p95HdgJitterDeg})` +
      ` | ov=${row.overlapFrameCount}fr/${row.overlapViolationCount}ep(max=${row.maxOverlapDepthM}m,${row.maxOverlapDurS}s)` +
      (row.strip ? ` | ${row.strip}` : '') +
      (row.reasons.length ? ` | ${row.reasons.join('; ')}` : '')
    );

    return row;
  } finally {
    await ctx.close();
  }
}

async function main() {
  if (SELF_TEST) {
    runSelfTest();
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  let srv = null;
  let baseUrl = EXT_URL;
  if (!baseUrl) {
    srv = await startStaticServer();
    baseUrl = srv.url;
  }

  // Build requested scenarios
  const plan = [];
  if (SCENARIOS.includes('start')) {
    for (const spd of SPEEDS) {
      // Standing start through lap 2 (~145s sim time for 2 laps at Zandvoort)
      const maxWallMs = spd === 1 ? 175000 : (spd === 2 ? 95000 : 55000);
      plan.push({ id: `start_${spd}x`, kind: 'start', speed: spd, targetLaps: 2, maxWallMs, minWallMs: 12000, stopOnLaps: true });
    }
  }
  if (SCENARIOS.includes('sc')) {
    // Forced Safety Car queue at 2x (~50s wall = ~100s sim so cars queue behind SC!)
    plan.push({ id: 'sc_2x', kind: 'sc', speed: 2, targetLaps: 4, maxWallMs: 55000, minWallMs: 45000, stopOnLaps: false });
  }
  if (SCENARIOS.includes('pit')) {
    // Multi-car pit stop queue at 2x (~55s wall = ~110s sim covering full lap into pit lane & pit exit!)
    plan.push({ id: 'pit_2x', kind: 'pit', speed: 2, targetLaps: 3, maxWallMs: 65000, minWallMs: 50000, stopOnLaps: false });
  }

  const browser = await launchBrowser();
  const rows = [];
  try {
    for (const spec of plan) {
      rows.push(await runScenario(browser, baseUrl, spec));
    }
  } finally {
    await browser.close();
    if (srv) srv.server.close();
  }

  const passed = rows.filter((r) => r.pass).length;
  const failed = rows.length - passed;
  const report = {
    fixture: FIXTURE,
    thresholds: {
      pureRenderedTransformsOnly: true,
      carHull: { halfL: CAR_HL, halfW: CAR_HW, centerZ: CAR_CZ },
      scHull: { halfL: SC_HL, halfW: SC_HW, centerZ: SC_CZ },
      teleportPadM: MAX_TELEPORT_PAD_M,
      proximityRadiusM: PROXIMITY_RADIUS_M,
      hpCutoffHz: 1.5,
      maxLatJitter1xMm: MAX_LAT_JITTER_1X_MM,
      maxLatJitterFastMm: MAX_LAT_JITTER_FAST_MM,
      maxHdgJitter1xDeg: MAX_HDG_JITTER_1X_DEG,
      maxHdgJitterFastDeg: MAX_HDG_JITTER_FAST_DEG,
      overlapDepthM: OVERLAP_DEPTH_THRESH_M,
      overlapFramesAllowed: 0,
      visibilityFlipsAllowed: 0,
    },
    passed,
    failed,
    total: rows.length,
    rows,
  };
  const reportPath = path.join(OUT_DIR, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nSummary: ${passed}/${rows.length} PASS, ${failed} FAIL | report=${path.relative(ROOT, reportPath)}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('e2e-car-proximity fatal:', err);
  process.exit(2);
});
