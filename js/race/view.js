// F1 Manager 26: the 3D race view (watch mode). Owner: race_view_engineer.
//
// createRaceView(container, { circuit, teams, drivers, cars: [{ driverId, teamId }], playerDrivers, quality }) -> Promise<view>
//   circuit: circuit id, a manifest entry of js/circuits/index.js or a loaded circuit object
//   teams: { [teamId]: TeamVisual } ; drivers: { [driverId]: driverInfo } (both optional, season data is the fallback)
// view = { path, update(snapshot, dtReal), render(), resize(), setFocus(driverId), setCamera(name), camera, onPick(fn),
//          setQuality(q), stats(), dispose(),
//          extras: focusId, shot, quality, setSafeArea({ left, right, top, bottom } | { x, y, width, height } | null),
//          setVolumes(v), renderer, scene, track, director }
//
// Built on the shared Drive/Race stage (js/race/stage.js): procedural sky, road shader with wet reflections,
// floodlit night/dusk tracks, procedural props/nature, CAD cars with multi-LOD and manager TeamVisual liveries,
// modelled driver cockpit onboard, pit crews, safety car, weather, sim-time-keyed smoke/skid marks, and
// hitch-free session warmup. Driven strictly by RaceSnapshot; cars are dead-reckoned between snapshots.
import * as THREE from 'three';
import { circuitById } from '../circuits/index.js';
import { createCar, preloadCarAssets } from '../car.js';
import { TEAMS, teamById, driverById } from '../data/season.js';
import { createDirector, CAMERA_MODES, springSet, springStep } from './director.js';
import { resolveQuality } from '../scenery/quality.js';
import { boxIndexOf } from '../scenery/teamlook.js';
import { createStage, wrapCockpitDownClamp, L_WORLD, L_NEAR, FALLBACK_TIER } from './stage.js';
import { createWatchFX } from './watchfx.js';
import { yieldPaint } from '../drive/perf/index.js';
import { raceGearRpm as synthGearRpm } from '../drive/audio/engine.js';
import { retryImport } from '../retry-import.js';
import * as PM from '../pitmotion.js';
import { createPitFloor, carOnFloor } from '../pitfloor.js';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const safe = (fn, ...a) => { try { return fn && fn(...a); } catch (e) { console.warn('[race view]', e); return undefined; } };
const nextFrame = () => new Promise(r => setTimeout(r, 0));
const WB = PM.CAR.wheelbase;

export { resolveQuality };

const CRASH_REASONS = new Set(['Accident', 'Collision', 'Crash']);
const CAR_HIST_CAP = 28;
const GAUSS_TAPS = [-3, -2, -1, 0, 1, 2, 3];
const GAUSS_WTS = [0.036, 0.112, 0.218, 0.268, 0.218, 0.112, 0.036];

export function createCarHistory() {
  const hist = new Array(CAR_HIST_CAP);
  for (let i = 0; i < CAR_HIST_CAP; i++) hist[i] = { t: 0, s: 0, d: 0, v: 0, inPit: false, out: false };
  return hist;
}

export function resetCarHistory(c, t, s, d, v, inPit = false, outFlag = false) {
  if (!c.hist) c.hist = createCarHistory();
  const slot = c.hist[0];
  slot.t = t; slot.s = s; slot.d = d; slot.v = v; slot.inPit = !!inPit; slot.out = !!outFlag;
  c.histHead = 0;
  c.histLen = 1;
}

export function pushCarHistory(c, t, s, d, v, inPit = false, outFlag = false) {
  if (!c.hist) { resetCarHistory(c, t, s, d, v, inPit, outFlag); return; }
  if (c.histLen > 0) {
    const last = c.hist[c.histHead];
    if (t < last.t - 1e-6) { resetCarHistory(c, t, s, d, v, inPit, outFlag); return; }
    if (Math.abs(t - last.t) <= 1e-6) {
      last.s = s; last.d = d; last.v = v; last.inPit = !!inPit; last.out = !!outFlag;
      return;
    }
  }
  const head = c.histLen === 0 ? 0 : (c.histHead + 1) % CAR_HIST_CAP;
  const slot = c.hist[head];
  slot.t = t; slot.s = s; slot.d = d; slot.v = v; slot.inPit = !!inPit; slot.out = !!outFlag;
  c.histHead = head;
  if (c.histLen < CAR_HIST_CAP) c.histLen++;
}

function histAt(c, idx) {
  return c.hist[(c.histHead - (c.histLen - 1 - idx) + CAR_HIST_CAP) % CAR_HIST_CAP];
}

// C1 Fritsch-Carlson monotone cubic Hermite evaluator for (s, d, v, latVel, acc, inPit, out) at continuous renderClock.
// Zero allocations, zero snapshot-boundary popping, strictly monotone (never overshoots pit box or apex).
export function evalCarHistory(c, tEval, path, out) {
  const n = c.histLen | 0;
  if (n <= 0 || !c.hist) return false;
  if (n === 1) {
    const p0 = c.hist[c.histHead];
    const dtExtra = clamp(tEval - p0.t, 0, 0.12);
    out.s = path.wrap(p0.s + p0.v * dtExtra);
    out.d = p0.d;
    out.v = p0.v;
    out.latVel = 0;
    out.acc = 0;
    out.inPit = !!p0.inPit;
    out.out = !!p0.out;
    return true;
  }
  const oldest = histAt(c, 0);
  if (tEval <= oldest.t) {
    out.s = oldest.s; out.d = oldest.d; out.v = oldest.v; out.latVel = 0; out.acc = 0;
    out.inPit = !!oldest.inPit; out.out = !!oldest.out;
    return true;
  }
  const newest = histAt(c, n - 1);
  if (tEval >= newest.t) {
    const prev = histAt(c, n - 2);
    const dtExtra = clamp(tEval - newest.t, 0, 0.12);
    const hPrev = Math.max(1e-4, newest.t - prev.t);
    const acc = clamp((newest.v - prev.v) / hPrev, -45, 25);
    out.s = path.wrap(newest.s + newest.v * dtExtra + 0.25 * acc * dtExtra * dtExtra);
    out.d = newest.d;
    out.v = Math.max(0, newest.v + 0.5 * acc * dtExtra);
    out.latVel = 0;
    out.acc = acc;
    out.inPit = !!newest.inPit;
    out.out = !!newest.out;
    return true;
  }
  let k = n - 2;
  while (k > 0 && histAt(c, k).t > tEval) k--;
  const p0 = histAt(c, k);
  const p1 = histAt(c, k + 1);
  const h = Math.max(1e-6, p1.t - p0.t);
  const u = clamp((tEval - p0.t) / h, 0, 1);
  const u2 = u * u, u3 = u2 * u;
  const h01 = -2 * u3 + 3 * u2;
  const h10 = u3 - 2 * u2 + u;
  const h11 = u3 - u2;
  const dh01 = 6 * u * (1 - u);
  const dh10 = 3 * u2 - 4 * u + 1;
  const dh11 = 3 * u2 - 2 * u;

  // Longitudinal s: C1 Fritsch-Carlson monotone cubic Hermite from adjacent knot secants
  // (avoids per-knot velocity ripple when snapshot v differs slightly from chord ds/h)
  const ds = path.delta(p0.s, p1.s);
  let m0 = 0, m1 = 0;
  if (ds > 1e-5) {
    const sec = ds / h;
    if (k > 0) {
      const pm = histAt(c, k - 1);
      const hm = Math.max(1e-4, p0.t - pm.t);
      const dsPrev = path.delta(pm.s, p0.s);
      const secPrev = dsPrev > 1e-5 ? dsPrev / hm : 0;
      if (secPrev > 1e-5) {
        const w1 = 2 * h + hm, w2 = h + 2 * hm;
        m0 = (w1 + w2) / (w1 / secPrev + w2 / sec);
      }
    } else {
      m0 = p0.v > 1e-5 ? Math.min(p0.v, sec * 2.0) : sec;
    }
    if (k + 2 < n) {
      const pn = histAt(c, k + 2);
      const hn = Math.max(1e-4, pn.t - p1.t);
      const dsNext = path.delta(p1.s, pn.s);
      const secNext = dsNext > 1e-5 ? dsNext / hn : 0;
      if (secNext > 1e-5) {
        const w1 = 2 * hn + h, w2 = hn + 2 * h;
        m1 = (w1 + w2) / (w1 / sec + w2 / secNext);
      }
    } else {
      m1 = p1.v > 1e-5 ? Math.min(p1.v, sec * 2.0) : sec;
    }
    const a = m0 / sec, b = m1 / sec, r2 = a * a + b * b;
    if (r2 > 9) { const tau = 3 / Math.sqrt(r2); m0 *= tau; m1 *= tau; }
    // Prevent mid-interval Hermite speed humps when an adjacent knot brakes abruptly (e.g. catching SC queue):
    // midpoint speed is 1.5*sec - 0.25*(m0 + m1); pull reduced end-slope toward sec so peak speed stays <= 1.04*sec.
    if (sec > 15 && m0 > 0.5 && m1 > 0.5 && m0 + m1 < 1.84 * sec) {
      const need = 1.84 * sec - (m0 + m1);
      const d0 = Math.max(0, sec - m0), d1 = Math.max(0, sec - m1), dSum = d0 + d1;
      if (dSum > 1e-6) {
        const kPull = Math.min(1, need / dSum);
        m0 += d0 * kPull;
        m1 += d1 * kPull;
      }
    }
  }
  out.s = path.wrap(p0.s + h01 * ds + h10 * h * m0 + h11 * h * m1);
  out.v = Math.max(0, (dh01 * ds) / h + dh10 * m0 + dh11 * m1);
  out.acc = clamp(((6 - 12 * u) * (ds / h) + (6 * u - 4) * m0 + (6 * u - 2) * m1) / h, -55, 30);

  // Lateral d: C1 Fritsch-Carlson monotone cubic Hermite (weighted harmonic mean for non-uniform knot spacing)
  const dd = p1.d - p0.d;
  const secD = dd / h;
  let md0 = 0, md1 = 0;
  if (Math.abs(secD) > 1e-6) {
    if (k > 0) {
      const pm = histAt(c, k - 1);
      const hm = Math.max(1e-4, p0.t - pm.t);
      const secPrev = (p0.d - pm.d) / hm;
      if (secPrev * secD > 0) {
        const w1 = 2 * h + hm, w2 = h + 2 * hm;
        md0 = (w1 + w2) / (w1 / secPrev + w2 / secD);
      }
    } else {
      md0 = secD;
    }
    if (k + 2 < n) {
      const pn = histAt(c, k + 2);
      const hn = Math.max(1e-4, pn.t - p1.t);
      const secNext = (pn.d - p1.d) / hn;
      if (secD * secNext > 0) {
        const w1 = 2 * hn + h, w2 = hn + 2 * h;
        md1 = (w1 + w2) / (w1 / secD + w2 / secNext);
      }
    } else {
      md1 = secD;
    }
    const ad = md0 / secD, bd = md1 / secD, rd2 = ad * ad + bd * bd;
    if (rd2 > 9) { const tau = 3 / Math.sqrt(rd2); md0 *= tau; md1 *= tau; }
  }
  out.d = p0.d + h01 * dd + h10 * h * md0 + h11 * h * md1;
  out.latVel = (dh01 * dd) / h + dh10 * md0 + dh11 * md1;
  out.inPit = !!(p0.inPit || p1.inPit);
  out.out = !!(p0.out || p1.out);
  return true;
}

// The latest sim input is several tenths ahead of the picture. Fit a quadratic in world space
// over the same centred samples that smooth d. A diagonal straight has yaw but zero curvature.
export function sampleCarMotion(c, t, path, mid, tap, at) {
  c.roadK = null;
  if (c.histLen < 3) return mid.d;
  const h = Math.min(0.045, (histAt(c, c.histLen - 1).t - t) / 3, (t - histAt(c, 0).t) / 3);
  if (!(h > 1e-4)) return mid.d;
  const onRoad = !mid.inPit && !mid.out && mid.v > 2 && h >= 0.025;
  let d = 0, dx = 0, dz = 0, ddx = 0, ddz = 0;
  for (let i = 0; i < GAUSS_TAPS.length; i++) {
    const j = GAUSS_TAPS[i];
    if (j) evalCarHistory(c, t + j * h, path, tap);
    const p = j ? tap : mid;
    d += GAUSS_WTS[i] * p.d;
    if (!onRoad) continue;
    path.at(p.s, at);
    const x = at.x + at.nx * p.d, z = at.z + at.nz * p.d;
    dx += j * x; dz += j * z;
    ddx += (j * j - 4) * x; ddz += (j * j - 4) * z;
  }
  if (onRoad) {
    // Seven equally spaced samples: sum(j²) = 28, sum((j² - 4)²) / 2 = 42.
    dx /= 28; dz /= 28;
    const ds = Math.hypot(dx, dz);
    if (ds > 2 * h) {
      c.roadVX = dx / h; c.roadVZ = dz / h;
      c.roadK = clamp((dz * ddx - dx * ddz) / (42 * ds * ds * ds), -0.12, 0.12);
    }
  }
  return d;
}

// Road-wheel radians. The measured arc already includes the offset from the centreline,
// lane changes and turn-in. Add a small load-dependent front/rear slip difference.
export function resolveCarSteer({ roadK = null, speed = 0, steerIn = null, k = 0, d = 0, prevSteer = 0, dt = 0, wheelbase = WB } = {}) {
  const measured = roadK != null;
  const curv = measured ? roadK : k / Math.max(0.4, 1 - d * k);
  const geom = Math.atan(wheelbase * curv);
  let target = geom + clamp(curv * speed * speed * 0.00085, -0.034, 0.034);
  if (!measured && Number.isFinite(steerIn)) target = geom * 0.55 + clamp(steerIn, -1, 1) * 0.21 * 0.45;
  if (measured && Math.abs(curv) < 0.00015) target *= Math.abs(curv) / 0.00015;
  target = clamp(target, -PM.CAR.lock, PM.CAR.lock);
  if (!(dt > 0)) return target;
  const alpha = 1 - Math.exp(-19 * Math.min(dt, 0.12));
  return prevSteer + (target - prevSteer) * alpha;
}

// Convert model.js normalized tyre temperature (0..1) into Celsius for cockpit OLED display; pass through values already in C.
export function normalizeTyreTempC(raw) {
  if (raw == null || !Number.isFinite(raw)) return 92;
  if (raw <= 5) return Math.round(45 + clamp(raw, 0, 1.3) * 60);
  return Math.round(clamp(raw, 20, 160));
}

// Solid oriented vehicle footprints (metres, matching actual GLB mesh bounds + small clearance buffer).
// car_body.glb + car_wheels.glb span z in [-2.395, +2.999] (len 5.394, centerZ +0.302) and x in [-0.954, +0.954] (wid 1.908).
// safetycar.glb spans z in [-2.30, +2.30] (len 4.60, centerZ 0) and x in [-1.034, +1.034] (wid 2.068).
export const CAR_FOOTPRINT = Object.freeze({
  length: 5.60,
  width: 2.00,
  halfL: 2.80,
  halfW: 1.00,
  centerZ: 0.30,
  marginL: 0.22,       // solver target clearance longitudinally -> 6.04 m nose-to-tail
  marginW: 0.12,       // solver target clearance laterally -> 2.24 m wheel-to-wheel
  contactHalfL: 2.71,  // physical hull half-length for staged contact incidents (touch, not overlap)
  contactHalfW: 0.96,  // physical hull half-width for staged contact incidents
});

export const SC_FOOTPRINT = Object.freeze({
  length: 4.80,
  width: 2.12,
  halfL: 2.40,
  halfW: 1.06,
  centerZ: 0.0,
  marginL: 0.30,
  marginW: 0.16,
});

// Exact 2D Separating Axis Theorem (SAT) penetration depth between two oriented rectangles in XZ.
// Heading h uses TrackPath convention: forward = (sin h, cos h), left normal = (cos h, -sin h).
// Returns 0 when separated, or minimum penetration depth in metres (> 0) when overlapping. Zero allocations.
export function obbOverlap2D(ax, az, ah, ahl, ahw, acz, bx, bz, bh, bhl, bhw, bcz) {
  const fax = Math.sin(ah), faz = Math.cos(ah);
  const fbx = Math.sin(bh), fbz = Math.cos(bh);
  const dx = (bx + fbx * bcz) - (ax + fax * acz);
  const dz = (bz + fbz * bcz) - (az + faz * acz);
  // Broadphase bounding-circle reject
  const maxR = ahl + ahw + bhl + bhw;
  if (dx * dx + dz * dz >= maxR * maxR) return 0;

  const lax = faz, laz = -fax;
  const lbx = fbz, lbz = -fbx;

  // Dot products between orthonormal bases: cFF = fa.fb, cFL = fa.lb, cLF = la.fb, cLL = la.lb
  const cFF = Math.abs(fax * fbx + faz * fbz);
  const cFL = Math.abs(fax * lbx + faz * lbz);
  const cLF = Math.abs(lax * fbx + laz * fbz);
  const cLL = Math.abs(lax * lbx + laz * lbz);

  // Axis 0: A forward
  let ov = (ahl + bhl * cFF + bhw * cFL) - Math.abs(dx * fax + dz * faz);
  if (ov <= 0) return 0;
  let minOv = ov;

  // Axis 1: A left
  ov = (ahw + bhl * cLF + bhw * cLL) - Math.abs(dx * lax + dz * laz);
  if (ov <= 0) return 0;
  if (ov < minOv) minOv = ov;

  // Axis 2: B forward
  ov = (bhl + ahl * cFF + ahw * cLF) - Math.abs(dx * fbx + dz * fbz);
  if (ov <= 0) return 0;
  if (ov < minOv) minOv = ov;

  // Axis 3: B left
  ov = (bhw + ahl * cFL + ahw * cLL) - Math.abs(dx * lbx + dz * lbz);
  if (ov <= 0) return 0;
  if (ov < minOv) minOv = ov;

  return minOv;
}

// Compute legal lateral bounds [min, max] and physical barrier bounds [wMin, wMax] at track position s.
// Mutates outBounds { min, max, wMin, wMax } in place with zero allocations.
export function computeTrackBounds(path, s, inPit, simD, outBounds, edgeScratch) {
  const e = path && typeof path.edge === 'function' ? path.edge(s, edgeScratch) : null;
  if (!e) {
    outBounds.min = -5.0;
    outBounds.max = 5.0;
    outBounds.wMin = -5.0;
    outBounds.wMax = 5.0;
    return outBounds;
  }
  const hw = Number.isFinite(e.halfW) && e.halfW > 0 ? e.halfW : 6.0;
  if (inPit) {
    const sg = (path.pit && path.pit.sign) || (simD >= 0 ? 1 : -1);
    const pad = CAR_FOOTPRINT.halfW + 0.10;
    const wallMax = (Number.isFinite(e.wallL) && e.wallL > 0 ? e.wallL : 16) - pad;
    const wallMin = -((Number.isFinite(e.wallR) && e.wallR > 0 ? e.wallR : 16) - pad);
    const outer = sg > 0 ? wallMax : wallMin;
    const inner = (e.pitWallD != null && Number.isFinite(e.pitWallD))
      ? (e.pitWallD + sg * (0.30 + pad))
      : (sg > 0 ? -((e.wallR || hw + 2) - pad) : ((e.wallL || hw + 2) - pad));
    let lo = inner < outer ? inner : outer;
    let hi = inner < outer ? outer : inner;
    // Allow smooth pit-entry/pit-exit throat traversal when simD is still crossing from track into pit lane
    if (Number.isFinite(simD)) {
      if (simD < lo) lo = Math.max(simD, wallMin);
      if (simD > hi) hi = Math.min(simD, wallMax);
    }
    if (lo > hi) { lo = simD; hi = simD; }
    outBounds.min = lo;
    outBounds.max = hi;
    outBounds.wMin = lo;
    outBounds.wMax = hi;
    return outBounds;
  }
  const kL = Math.min(e.kerbL || 0, 0.45);
  const kR = Math.min(e.kerbR || 0, 0.45);
  const pad = CAR_FOOTPRINT.halfW + 0.14;
  let wallMax = (Number.isFinite(e.wallL) && e.wallL > 0 ? e.wallL : hw + 2) - pad;
  let wallMin = -((Number.isFinite(e.wallR) && e.wallR > 0 ? e.wallR : hw + 2) - pad);
  const clampPitWall = (pw) => {
    if (pw != null && Number.isFinite(pw)) {
      if (pw > 0) wallMax = Math.min(wallMax, pw - 0.38 - pad);
      else wallMin = Math.max(wallMin, pw + 0.38 + pad);
    }
  };
  clampPitWall(e.pitWallD);
  // Also guard the 5.6 m car hull against pit-wall start/end caps and adjacent outer barriers within +/- 5 m
  if (typeof path.wrap === 'function') {
    const eBack = path.edge(path.wrap(s - 5.0), edgeScratch);
    if (eBack) {
      clampPitWall(eBack.pitWallD);
      if (Number.isFinite(eBack.wallL) && eBack.wallL > 0) wallMax = Math.min(wallMax, eBack.wallL - pad);
      if (Number.isFinite(eBack.wallR) && eBack.wallR > 0) wallMin = Math.max(wallMin, -(eBack.wallR - pad));
    }
    const eFwd = path.edge(path.wrap(s + 5.0), edgeScratch);
    if (eFwd) {
      clampPitWall(eFwd.pitWallD);
      if (Number.isFinite(eFwd.wallL) && eFwd.wallL > 0) wallMax = Math.min(wallMax, eFwd.wallL - pad);
      if (Number.isFinite(eFwd.wallR) && eFwd.wallR > 0) wallMin = Math.max(wallMin, -(eFwd.wallR - pad));
    }
  }
  if (wallMin > wallMax) {
    const wMid = 0.5 * (wallMin + wallMax);
    wallMin = wMid;
    wallMax = wMid;
  }
  const trackMax = Math.min(hw + kL - CAR_FOOTPRINT.halfW, wallMax);
  const trackMin = Math.max(-(hw + kR - CAR_FOOTPRINT.halfW), wallMin);
  let dMax = trackMax;
  let dMin = trackMin;
  if (Number.isFinite(simD)) {
    // Respect sim lateral lines up to physical barriers/pit wall so wide corners never squeeze passing cars together
    if (simD > dMax) dMax = Math.min(simD, wallMax);
    if (simD < dMin) dMin = Math.max(simD, wallMin);
  }
  if (dMin > dMax) {
    const mid = 0.5 * (dMin + dMax);
    dMin = mid;
    dMax = mid;
  }
  outBounds.min = dMin;
  outBounds.max = dMax;
  outBounds.wMin = wallMin;
  outBounds.wMax = wallMax;
  return outBounds;
}

// C3-continuous rational soft barrier: identity in [lo+s, hi-s], strictly inside (lo, hi),
// with matching 0th, 1st, 2nd, and 3rd derivatives at the shoulder (zero acceleration or jerk kink).
export function softClamp(x, lo, hi, sh = 1.35) {
  const span = hi - lo;
  if (span <= 0.05) return 0.5 * (lo + hi);
  const s = Math.min(sh, span * 0.42);
  if (x < lo + s) {
    const t = (lo + s - x) / s;
    const g = t / Math.cbrt(1 + t * t * t);
    return lo + s * (1 - g);
  }
  if (x > hi - s) {
    const t = (x - (hi - s)) / s;
    const g = t / Math.cbrt(1 + t * t * t);
    return hi - s * (1 - g);
  }
  return x;
}

// Smooth C3 physical wall-keeping corridor with forward pit-wall / barrier lookahead and slew limits.
// Keeps cars strictly inside walls without single-frame release or entry snaps (e.g. Monaco Sainte Devote, Spa pit exit).
export function applySmoothWallCorridor(path, c, s, rawSm, v, inPitNow, inPitSim, stepDt, bndNow, bndFwd, edgeTmp) {
  computeTrackBounds(path, s, inPitNow, rawSm, bndNow, edgeTmp);
  const wMinNow = bndNow.wMin;
  const wMaxNow = bndNow.wMax;
  let safeMin = wMinNow;
  let safeMax = wMaxNow;
  if (!inPitNow && !inPitSim && v > 2) {
    const farDs = Math.min(58, Math.max(42, v * 1.1));
    for (let li = 0; li < 3; li++) {
      const ds = li === 0 ? 14 : (li === 1 ? 28 : farDs);
      computeTrackBounds(path, path.wrap(s + ds), false, rawSm, bndFwd, edgeTmp);
      const cMin = Math.max(safeMin, bndFwd.wMin);
      const cMax = Math.min(safeMax, bndFwd.wMax);
      if (cMin <= cMax - 2.0) { safeMin = cMin; safeMax = cMax; }
    }
  }
  if (!Number.isFinite(c.corrMin) || !Number.isFinite(c.corrMax)) {
    c.corrMin = safeMin;
    c.corrMax = safeMax;
    c.prevInPitCorr = !!inPitNow;
  } else {
    c.prevInPitCorr = !!inPitNow;
    const corrDt = Math.min(0.12, Math.max(0, stepDt));
    const pitOpen = !!(inPitNow || inPitSim);
    const aTight = 1 - Math.exp(-4.5 * corrDt);
    const aWide = 1 - Math.exp(-(pitOpen ? 6.0 : 2.2) * corrDt);
    const wideRate = pitOpen ? 6.5 : 1.8;
    const dMin = safeMin - c.corrMin;
    c.corrMin += dMin > 0
      ? Math.min(3.5 * corrDt, dMin * aTight)
      : Math.max(-wideRate * corrDt, dMin * aWide);
    const dMax = safeMax - c.corrMax;
    c.corrMax += dMax < 0
      ? Math.max(-3.5 * corrDt, dMax * aTight)
      : Math.min(wideRate * corrDt, dMax * aWide);
    if (c.corrMin > c.corrMax - 0.5) {
      const mid = 0.5 * (safeMin + safeMax);
      c.corrMin = Math.min(safeMin, mid - 0.25);
      c.corrMax = Math.max(safeMax, mid + 0.25);
    }
  }
  let smD = softClamp(rawSm, c.corrMin, c.corrMax, 1.35);
  if (smD < wMinNow) smD = wMinNow;
  else if (smD > wMaxNow) smD = wMaxNow;
  return smD;
}

// Smooth, order-preserving, zero-allocation visual OBB separation pass for watch mode.
// Live motion uses a continuous smoothstep repulsion velocity field with sticky pair-side hysteresis,
// quiet-time direction-reversal lock (> 1 s), rear-clearance longitudinal gating, and soft bound feathering
// (0 teleports, 0 fast sign flips, < 15 mm RMS / < 60 mm peak jitter, 0 wall breaches). Exact OBB projection
// runs strictly at rest (grid, stationary pit/wreck pairs), fresh staged contact, or stateless checks.
export function createCarSeparator(path, opts = {}) {
  const MAX_V = 36;
  const solidHL = opts.halfL != null ? opts.halfL : CAR_FOOTPRINT.halfL;
  const solidHW = opts.halfW != null ? opts.halfW : CAR_FOOTPRINT.halfW;
  const solidCZ = opts.centerZ != null ? opts.centerZ : CAR_FOOTPRINT.centerZ;
  const marginL = opts.marginL != null ? opts.marginL : CAR_FOOTPRINT.marginL;
  const marginW = opts.marginW != null ? opts.marginW : CAR_FOOTPRINT.marginW;
  const contactHL = opts.contactHalfL != null ? opts.contactHalfL : CAR_FOOTPRINT.contactHalfL;
  const contactHW = opts.contactHalfW != null ? opts.contactHalfW : CAR_FOOTPRINT.contactHalfW;

  const smooth01 = (a, b, x) => {
    const u = clamp((x - a) / (b - a), 0, 1);
    return u * u * (3 - 2 * u);
  };

  const vRef = new Array(MAX_V).fill(null);
  const vIsSc = new Uint8Array(MAX_V);
  const vAnchored = new Uint8Array(MAX_V);
  const vInPit = new Uint8Array(MAX_V);
  const vOut = new Uint8Array(MAX_V);
  const vStaticMoved = new Uint8Array(MAX_V);
  const vLonMoved = new Uint8Array(MAX_V);
  const vLatMoved = new Uint8Array(MAX_V);
  const vOrder = new Int32Array(MAX_V);
  const vPos = new Float64Array(MAX_V);
  const vSpd = new Float64Array(MAX_V);
  const vSimS = new Float64Array(MAX_V);
  const vSimD = new Float64Array(MAX_V);
  const vS = new Float64Array(MAX_V);
  const vD = new Float64Array(MAX_V);
  const vPrevD = new Float64Array(MAX_V);
  const vDMin = new Float64Array(MAX_V);
  const vDMax = new Float64Array(MAX_V);
  const vWMin = new Float64Array(MAX_V);
  const vWMax = new Float64Array(MAX_V);
  const vSafeMin = new Float64Array(MAX_V);
  const vSafeMax = new Float64Array(MAX_V);
  const vFreeMin = new Float64Array(MAX_V);
  const vFreeMax = new Float64Array(MAX_V);
  const vRearGap = new Float64Array(MAX_V);
  const vDesD = new Float64Array(MAX_V);
  const vDesS = new Float64Array(MAX_V);
  const vHoldD = new Float64Array(MAX_V);
  const vHoldS = new Float64Array(MAX_V);
  const vYaw = new Float64Array(MAX_V);
  const vCrashYaw = new Float64Array(MAX_V);
  const vX = new Float64Array(MAX_V);
  const vZ = new Float64Array(MAX_V);
  const vH = new Float64Array(MAX_V);
  const vCx = new Float64Array(MAX_V);
  const vCz = new Float64Array(MAX_V);
  const vFx = new Float64Array(MAX_V);
  const vFz = new Float64Array(MAX_V);
  const vLx = new Float64Array(MAX_V);
  const vLz = new Float64Array(MAX_V);
  const vTx = new Float64Array(MAX_V);
  const vTz = new Float64Array(MAX_V);
  const vNx = new Float64Array(MAX_V);
  const vNz = new Float64Array(MAX_V);
  const vK = new Float64Array(MAX_V);
  const vHl = new Float64Array(MAX_V);
  const vHw = new Float64Array(MAX_V);
  const vCzOff = new Float64Array(MAX_V);
  const vSHl = new Float64Array(MAX_V);
  const vSHw = new Float64Array(MAX_V);

  const pairSign = new Map();
  const activePairs = new Set();
  const atTmp = {};
  const bndTmp = { min: -5, max: 5, wMin: -5, wMax: 5 };
  const edgeTmp = path && typeof path._newEdge === 'function' ? path._newEdge() : {};

  const stats = {
    frames: 0,
    currentMaxM: 0,
    maxOverlapM: 0,
    restMaxOverlapM: 0,
    maxOriginCenteredM: 0,
    overlapFrames: 0,
    overlapPairs: 0,
    worstPair: '',
    worstSimT: 0,
    maxSepLatM: 0,
    maxSepLonM: 0,
    lateralResolutions: 0,
    longitudinalResolutions: 0,
  };

  function isContactPair(a, b) {
    if (!a || !b) return false;
    if (a.contactWith && a.contactWith === b.id) return true;
    if (b.contactWith && b.contactWith === a.id) return true;
    if ((a.out && a.reason === 'Collision' && (a.crashT || 0) < 2.0) ||
        (b.out && b.reason === 'Collision' && (b.crashT || 0) < 2.0)) {
      return !!(a.out !== b.out || (a.out && b.out));
    }
    return false;
  }

  function refreshObb(i) {
    if (vIsSc[i]) {
      const h = vH[i];
      const fx = Math.sin(h), fz = Math.cos(h);
      vFx[i] = fx; vFz[i] = fz;
      vLx[i] = fz; vLz[i] = -fx;
      vCx[i] = vX[i] + fx * vCzOff[i];
      vCz[i] = vZ[i] + fz * vCzOff[i];
      const a = path.at(vS[i], atTmp);
      vTx[i] = a.tx; vTz[i] = a.tz;
      vNx[i] = a.nx; vNz[i] = a.nz;
      vK[i] = a.k || 0;
      return;
    }
    const a = path.at(vS[i], atTmp);
    const d = vD[i];
    const x = a.x + a.nx * d;
    const z = a.z + a.nz * d;
    const h = a.h + vYaw[i] + vCrashYaw[i];
    const fx = Math.sin(h), fz = Math.cos(h);
    vX[i] = x; vZ[i] = z; vH[i] = h;
    vFx[i] = fx; vFz[i] = fz;
    vLx[i] = fz; vLz[i] = -fx;
    vTx[i] = a.tx; vTz[i] = a.tz;
    vNx[i] = a.nx; vNz[i] = a.nz;
    vK[i] = a.k || 0;
    vCx[i] = x + fx * vCzOff[i];
    vCz[i] = z + fz * vCzOff[i];
  }

  function pairOverlap(i, j, useSolverMargin) {
    let ahl, ahw, bhl, bhw;
    if (useSolverMargin) {
      if (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) {
        ahl = contactHL; ahw = contactHW; bhl = contactHL; bhw = contactHW;
      } else {
        ahl = vSHl[i]; ahw = vSHw[i]; bhl = vSHl[j]; bhw = vSHw[j];
      }
    } else {
      if (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) {
        ahl = contactHL; ahw = contactHW; bhl = contactHL; bhw = contactHW;
      } else {
        ahl = vHl[i]; ahw = vHw[i]; bhl = vHl[j]; bhw = vHw[j];
      }
    }
    const dx = vCx[j] - vCx[i];
    const dz = vCz[j] - vCz[i];
    const maxR = ahl + ahw + bhl + bhw;
    if (dx * dx + dz * dz >= maxR * maxR) return 0;

    const fax = vFx[i], faz = vFz[i], lax = vLx[i], laz = vLz[i];
    const fbx = vFx[j], fbz = vFz[j], lbx = vLx[j], lbz = vLz[j];
    const cFF = Math.abs(fax * fbx + faz * fbz);
    const cFL = Math.abs(fax * lbx + faz * lbz);
    const cLF = Math.abs(lax * fbx + laz * fbz);
    const cLL = Math.abs(lax * lbx + laz * lbz);

    let ov = (ahl + bhl * cFF + bhw * cFL) - Math.abs(dx * fax + dz * faz);
    if (ov <= 0) return 0;
    let minOv = ov;

    ov = (ahw + bhl * cLF + bhw * cLL) - Math.abs(dx * lax + dz * laz);
    if (ov <= 0) return 0;
    if (ov < minOv) minOv = ov;

    ov = (bhl + ahl * cFF + ahw * cLF) - Math.abs(dx * fbx + dz * fbz);
    if (ov <= 0) return 0;
    if (ov < minOv) minOv = ov;

    ov = (bhw + ahl * cFL + ahw * cLL) - Math.abs(dx * lbx + dz * lbz);
    if (ov <= 0) return 0;
    if (ov < minOv) minOv = ov;

    return minOv;
  }

  // Exact SAT overlap + unit Minimum Translation Vector pointing from car i toward car j
  const satTmp = { ov: 0, ax: 0, az: 0 };
  function pairOverlapSkin(i, j, padL, padW, out) {
    let ahl, ahw, bhl, bhw;
    if (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) {
      ahl = contactHL + padL; ahw = contactHW + padW; bhl = contactHL + padL; bhw = contactHW + padW;
    } else {
      ahl = vHl[i] + padL; ahw = vHw[i] + padW; bhl = vHl[j] + padL; bhw = vHw[j] + padW;
    }
    const dx = vCx[j] - vCx[i];
    const dz = vCz[j] - vCz[i];
    const maxR = ahl + ahw + bhl + bhw;
    if (dx * dx + dz * dz >= maxR * maxR) return 0;

    const fax = vFx[i], faz = vFz[i], lax = vLx[i], laz = vLz[i];
    const fbx = vFx[j], fbz = vFz[j], lbx = vLx[j], lbz = vLz[j];
    const cFF = Math.abs(fax * fbx + faz * fbz);
    const cFL = Math.abs(fax * lbx + faz * lbz);
    const cLF = Math.abs(lax * fbx + laz * fbz);
    const cLL = Math.abs(lax * lbx + laz * lbz);

    let proj = dx * fax + dz * faz;
    let ov = (ahl + bhl * cFF + bhw * cFL) - Math.abs(proj);
    if (ov <= 0) return 0;
    let minOv = ov, ax = proj >= 0 ? fax : -fax, az = proj >= 0 ? faz : -faz;

    proj = dx * lax + dz * laz;
    ov = (ahw + bhl * cLF + bhw * cLL) - Math.abs(proj);
    if (ov <= 0) return 0;
    if (ov < minOv) { minOv = ov; ax = proj >= 0 ? lax : -lax; az = proj >= 0 ? laz : -laz; }

    proj = dx * fbx + dz * fbz;
    ov = (bhl + ahl * cFF + ahw * cLF) - Math.abs(proj);
    if (ov <= 0) return 0;
    if (ov < minOv) { minOv = ov; ax = proj >= 0 ? fbx : -fbx; az = proj >= 0 ? fbz : -fbz; }

    proj = dx * lbx + dz * lbz;
    ov = (bhw + ahl * cFL + ahw * cLL) - Math.abs(proj);
    if (ov <= 0) return 0;
    if (ov < minOv) { minOv = ov; ax = proj >= 0 ? lbx : -lbx; az = proj >= 0 ? lbz : -lbz; }

    if (out) { out.ov = minOv; out.ax = ax; out.az = az; }
    return minOv;
  }

  // Gauss-Seidel minimum-translation-vector (MTV) exact-OBB non-penetration barrier for moving frames:
  // only intervenes when two physical OBB footprints actually touch, resolving residual overlap
  // along the shortest separating axis without multi-metre jumps or pushing into adjacent cars.
  function runNonPenetrationBarrier(nAct, scWaiting) {
    let totalMoves = 0;
    const SKIN = 0.002;
    for (let iter = 0; iter < 6; iter++) {
      let moved = false;
      for (let oi = 0; oi < nAct; oi++) {
        const i = vOrder[oi];
        for (let oj = oi + 1; oj < nAct; oj++) {
          const j = vOrder[oj];
          if (vAnchored[i] && vAnchored[j]) continue;
          const ov0 = pairOverlapSkin(i, j, SKIN, SKIN, satTmp);
          if (ov0 <= 1e-4) continue;

          let lead, trail, leadCanMove;
          if (vAnchored[i]) {
            lead = i; trail = j; leadCanMove = false;
          } else if (vAnchored[j]) {
            lead = j; trail = i; leadCanMove = false;
          } else {
            const dsSim = path.delta(vSimS[j], vSimS[i]);
            const iAhead = Math.abs(dsSim) >= 0.35 ? (dsSim > 0) : (vPos[i] <= vPos[j]);
            lead = iAhead ? i : j;
            trail = iAhead ? j : i;
            leadCanMove = true;
          }

          // MTV pointing from lead -> trail
          const signLT = (trail === j) ? 1 : -1;
          const mx = satTmp.ax * signLT;
          const mz = satTmp.az * signLT;
          const mtvN = mx * vNx[trail] + mz * vNz[trail];
          const mtvT = mx * vTx[trail] + mz * vTz[trail];

          const samePitQueue = vInPit[lead] && vInPit[trail] && Math.abs(vD[lead] - vD[trail]) < 2.3;
          const behindActiveSc = vIsSc[lead] && !scWaiting;
          const allowLat = !samePitQueue && !behindActiveSc && !vOut[trail] && !vInPit[trail] && !vInPit[lead];
          const pushNeed = ov0 + 0.004;

          let resolved = false;
          const canPushLat = (idx, dir) => {
            const ref = vRef[idx];
            if (!ref) return true;
            return ref.sepDDir === 0 || ref.sepDDir === dir || (ref.sepDQuiet || 0) >= 1.08;
          };
          const trailLonLocked = vRef[trail] && vRef[trail].sepSDir > 0 && (vRef[trail].sepSQuiet || 0) < 1.08;
          if (allowLat && (Math.abs(mtvN) >= Math.abs(mtvT) * 0.55 || (trailLonLocked && Math.abs(mtvN) >= 0.15))) {
            const latDir = mtvN >= 0 ? 1 : -1;
            const mtvNLead = -(mx * vNx[lead] + mz * vNz[lead]);
            const leadLatDir = Math.abs(mtvNLead) >= 0.20 ? (mtvNLead >= 0 ? 1 : -1) : 0;
            const tLimHi = Math.min(vWMax[trail], vFreeMax[trail]);
            const tLimLo = Math.max(vWMin[trail], vFreeMin[trail]);
            const lLimHi = Math.min(vWMax[lead], vFreeMax[lead]);
            const lLimLo = Math.max(vWMin[lead], vFreeMin[lead]);
            const tRoom = canPushLat(trail, latDir)
              ? Math.max(0, latDir > 0 ? (tLimHi - vD[trail]) : (vD[trail] - tLimLo))
              : 0;
            const lRoom = (leadCanMove && leadLatDir !== 0 && !vOut[lead] && canPushLat(lead, leadLatDir))
              ? Math.max(0, leadLatDir > 0 ? (lLimHi - vD[lead]) : (vD[lead] - lLimLo))
              : 0;
            const totRoom = tRoom + lRoom;
            const latNeed = pushNeed / Math.max(0.55, Math.abs(mtvN));
            if (totRoom > 0.004) {
              const effPush = Math.min(latNeed, totRoom, 0.08);
              const tShare = lRoom > 0.01 ? clamp(tRoom / totRoom, 0.50, 1.0) : 1.0;
              const tMove = Math.min(tRoom, effPush * tShare);
              const lMove = Math.min(lRoom, Math.max(0, effPush - tMove));
              const prevTD = vD[trail], prevLD = vD[lead];
              if (tMove > 1e-4) {
                vD[trail] = clamp(prevTD + latDir * tMove, vWMin[trail], vWMax[trail]);
                refreshObb(trail);
              }
              if (lMove > 1e-4) {
                vD[lead] = clamp(prevLD + leadLatDir * lMove, vWMin[lead], vWMax[lead]);
                refreshObb(lead);
              }
              const ovAfter = pairOverlapSkin(i, j, SKIN, SKIN);
              if (ovAfter < ov0 - 1e-4) {
                if (tMove > 1e-4) {
                  vLatMoved[trail] = 1;
                  if (vRef[trail]) {
                    if (vRef[trail].sepDVel * latDir < 0) vRef[trail].sepDVel = 0;
                    vRef[trail].sepDDir = latDir;
                    vRef[trail].sepDQuiet = 0;
                    vRef[trail].lastPushDAge = 0;
                  }
                }
                if (lMove > 1e-4) {
                  vLatMoved[lead] = 1;
                  if (vRef[lead]) {
                    if (vRef[lead].sepDVel * leadLatDir < 0) vRef[lead].sepDVel = 0;
                    vRef[lead].sepDDir = leadLatDir;
                    vRef[lead].sepDQuiet = 0;
                    vRef[lead].lastPushDAge = 0;
                  }
                }
                if (tMove + lMove >= latNeed - 0.004 || ovAfter <= 1e-4) {
                  resolved = true;
                  stats.lateralResolutions++;
                }
                moved = true;
                totalMoves++;
              } else {
                vD[trail] = prevTD; refreshObb(trail);
                vD[lead] = prevLD; refreshObb(lead);
              }
            }
          }

          if (!resolved) {
            const scaleS = Math.max(0.35, 1 - vK[trail] * vD[trail]);
            const projCos = Math.max(0.55, Math.abs(mtvT));
            const dsBack = clamp((pushNeed / projCos) / scaleS, 0.006, 0.11);
            vS[trail] = path.wrap(vS[trail] - dsBack);
            computeTrackBounds(path, vS[trail], vInPit[trail] === 1, vSimD[trail], bndTmp, edgeTmp);
            vDMin[trail] = bndTmp.min; vDMax[trail] = bndTmp.max; vWMin[trail] = bndTmp.wMin; vWMax[trail] = bndTmp.wMax;
            if (!vOut[trail]) vD[trail] = clamp(vD[trail], vWMin[trail], vWMax[trail]);
            refreshObb(trail);
            vLonMoved[trail] = 1;
            if (vRef[trail]) {
              if (vRef[trail].sepSVel > 0) vRef[trail].sepSVel = 0;
              vRef[trail].sepSDir = -1;
              vRef[trail].sepSQuiet = 0;
              vRef[trail].lastPushSAge = 0;
            }
            stats.longitudinalResolutions++;
            moved = true;
            totalMoves++;
          }
        }
      }
      if (!moved) break;
    }
    return totalMoves;
  }

  // Exact OBB projection used strictly for rest/grid/stateless single-frame enforcement (never during smooth moving playback)
  function runStaticProjection(nAct, maxIters, scWaiting, restOnly) {
    let totalMoves = 0;
    const latPasses = Math.min(10, Math.floor(maxIters * 0.45));
    for (let iter = 0; iter < maxIters; iter++) {
      let moved = false;
      for (let oi = 0; oi < nAct; oi++) {
        const i = vOrder[oi];
        for (let oj = oi + 1; oj < nAct; oj++) {
          const j = vOrder[oj];
          if (vAnchored[i] && vAnchored[j]) continue;
          const contact = !vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j]);
          if (restOnly) {
            const bothAtRest = vSpd[i] < 0.25 && vSpd[j] < 0.25;
            const freshContact = contact && (!vRef[i]._sepSeen || !vRef[j]._sepSeen);
            if (!bothAtRest && !freshContact) continue;
          }
          const ov = pairOverlap(i, j, true);
          if (ov <= 1e-4) continue;

          let lead, trail, leadCanMove, trailOrderPos;
          if (vAnchored[i]) {
            lead = i; trail = j; leadCanMove = false; trailOrderPos = oj;
          } else if (vAnchored[j]) {
            lead = j; trail = i; leadCanMove = false; trailOrderPos = oi;
          } else {
            const dsSim = path.delta(vSimS[j], vSimS[i]);
            let iAhead;
            if (Math.abs(dsSim) >= 0.35) iAhead = dsSim > 0;
            else iAhead = vPos[i] <= vPos[j];
            lead = iAhead ? i : j;
            trail = iAhead ? j : i;
            trailOrderPos = iAhead ? oj : oi;
            leadCanMove = true;
          }

          const hlL = contact ? contactHL : vSHl[lead];
          const hwL = contact ? contactHW : vSHw[lead];
          const hlT = contact ? contactHL : vSHl[trail];
          const hwT = contact ? contactHW : vSHw[trail];
          const samePitQueue = vInPit[lead] && vInPit[trail] && Math.abs(vD[lead] - vD[trail]) < 2.1;
          const behindActiveSc = vIsSc[lead] && !scWaiting;
          const tryLat = iter < latPasses && !samePitQueue && !behindActiveSc && !vOut[trail];

          let resolvedLat = false;
          if (tryLat) {
            const nx = vNx[trail], nz = vNz[trail];
            const rLeadN = hlL * Math.abs(vFx[lead] * nx + vFz[lead] * nz) + hwL * Math.abs(vLx[lead] * nx + vLz[lead] * nz);
            const rTrailN = hlT * Math.abs(vFx[trail] * nx + vFz[trail] * nz) + hwT * Math.abs(vLx[trail] * nx + vLz[trail] * nz);
            const projN = (vCx[trail] - vCx[lead]) * nx + (vCz[trail] - vCz[lead]) * nz;
            const sepNeed = rLeadN + rTrailN + 0.025;
            const needLeft = sepNeed - projN;
            const needRight = sepNeed + projN;
            const dsCur = Math.abs(path.delta(vS[trail], vS[lead]));
            const leadShare = (leadCanMove && !vInPit[lead] && !vOut[lead] && dsCur < 4.0) ? 0.30 : 0.0;
            const tRoomL = Math.max(0, vDMax[trail] - vD[trail]);
            const tRoomR = Math.max(0, vD[trail] - vDMin[trail]);
            const lRoomR = leadCanMove ? Math.max(0, vD[lead] - vDMin[lead]) * leadShare : 0;
            const lRoomL = leadCanMove ? Math.max(0, vDMax[lead] - vD[lead]) * leadShare : 0;
            const allowL = projN >= -0.45 && needLeft > 0 && needLeft <= tRoomL + lRoomR;
            const allowR = projN <= 0.45 && needRight > 0 && needRight <= tRoomR + lRoomL;
            if (allowL || allowR) {
              const pref = vRef[trail] && vRef[trail].sepSide ? vRef[trail].sepSide : (projN >= 0 ? 1 : -1);
              let dir = 0;
              if (allowL && allowR) {
                if (pref > 0 && needLeft <= needRight + 0.40) dir = 1;
                else if (pref < 0 && needRight <= needLeft + 0.40) dir = -1;
                else dir = needLeft <= needRight ? 1 : -1;
              } else {
                dir = allowL ? 1 : -1;
              }
              const need = dir > 0 ? needLeft : needRight;
              const tMove = Math.min(need, dir > 0 ? tRoomL : tRoomR);
              const lMove = Math.max(0, need - tMove);
              const prevTD = vD[trail], prevLD = vD[lead];
              const candTD = clamp(prevTD + dir * tMove, vDMin[trail], vDMax[trail]);
              const candLD = (lMove > 1e-4 && leadCanMove) ? clamp(prevLD - dir * lMove, vDMin[lead], vDMax[lead]) : prevLD;
              vD[trail] = candTD; refreshObb(trail);
              if (candLD !== prevLD) { vD[lead] = candLD; refreshObb(lead); }
              let clean = pairOverlap(i, j, true) <= 1e-4;
              if (clean) {
                for (let ok = 0; ok < trailOrderPos; ok++) {
                  const k = vOrder[ok];
                  if (k === trail || k === lead) continue;
                  if (pairOverlap(trail, k, true) > 1e-4) { clean = false; break; }
                }
              }
              if (clean) {
                if (vRef[trail]) vRef[trail].sepSide = dir;
                vStaticMoved[trail] = 1;
                if (candLD !== prevLD) vStaticMoved[lead] = 1;
                resolvedLat = true;
                stats.lateralResolutions++;
                moved = true;
                totalMoves++;
              } else {
                vD[trail] = prevTD; refreshObb(trail);
                if (candLD !== prevLD) { vD[lead] = prevLD; refreshObb(lead); }
              }
            }
          }

          if (!resolvedLat) {
            const tx = vTx[trail], tz = vTz[trail];
            const rLeadT = hlL * Math.abs(vFx[lead] * tx + vFz[lead] * tz) + hwL * Math.abs(vLx[lead] * tx + vLz[lead] * tz);
            const rTrailT = hlT * Math.abs(vFx[trail] * tx + vFz[trail] * tz) + hwT * Math.abs(vLx[trail] * tx + vLz[trail] * tz);
            const projT = (vCx[lead] - vCx[trail]) * tx + (vCz[lead] - vCz[trail]) * tz;
            let physBack = (rLeadT + rTrailT + 0.05) - projT;
            if (!(physBack > 0.05) || physBack > 10.0) physBack = Math.max(ov + 0.12, 0.25);
            const scaleS = Math.max(0.22, 1 - vK[trail] * vD[trail]);
            const dsBack = clamp(physBack / scaleS, 0.08, 16.0);
            vS[trail] = path.wrap(vS[trail] - dsBack);
            computeTrackBounds(path, vS[trail], vInPit[trail] === 1, vSimD[trail], bndTmp, edgeTmp);
            vDMin[trail] = bndTmp.min;
            vDMax[trail] = bndTmp.max;
            vWMin[trail] = bndTmp.wMin;
            vWMax[trail] = bndTmp.wMax;
            if (!vOut[trail]) vD[trail] = clamp(vD[trail], vWMin[trail], vWMax[trail]);
            refreshObb(trail);
            vStaticMoved[trail] = 1;
            stats.longitudinalResolutions++;
            moved = true;
            totalMoves++;
          }
        }
      }
      if (!moved) break;
    }
    return totalMoves;
  }

  function step(list, dtReal, stepOpts) {
    if (!path || !list || !list.length) return 0;
    const dts = stepOpts && stepOpts.dts != null ? stepOpts.dts : (dtReal > 0 ? dtReal : 0);
    const paused = !!(stepOpts && stepOpts.paused);
    const stateless = !!(stepOpts && stepOpts.stateless);
    const isGrid = !!(stepOpts && stepOpts.phase === 'grid');
    const scObj = stepOpts && stepOpts.sc ? stepOpts.sc : null;
    const scWaiting = !!(stepOpts && stepOpts.scWaiting);

    // Paused live playback freezes all displayed car coordinates identically (0 drift)
    if (paused && !stateless && !isGrid) return 0;

    // 1. Collect active visible vehicles (cars + optional visible safety car)
    let nAct = 0;
    if (scObj && scObj.visible && nAct < MAX_V) {
      vRef[nAct] = scObj;
      vIsSc[nAct] = 1;
      vAnchored[nAct] = 1;
      vInPit[nAct] = 0;
      vOut[nAct] = 0;
      vStaticMoved[nAct] = 0;
      vLonMoved[nAct] = 0;
      vLatMoved[nAct] = 0;
      vPos[nAct] = -100;
      vSpd[nAct] = scObj.v != null ? Math.abs(scObj.v) : 30;
      vSimS[nAct] = path.wrap(scObj.s || 0);
      vSimD[nAct] = scObj.d || 0;
      vS[nAct] = vSimS[nAct];
      vD[nAct] = vSimD[nAct];
      vPrevD[nAct] = vSimD[nAct];
      vYaw[nAct] = 0;
      vCrashYaw[nAct] = 0;
      vX[nAct] = scObj.x || 0;
      vZ[nAct] = scObj.z || 0;
      vH[nAct] = scObj.h || 0;
      vHl[nAct] = SC_FOOTPRINT.halfL;
      vHw[nAct] = SC_FOOTPRINT.halfW;
      vCzOff[nAct] = SC_FOOTPRINT.centerZ;
      vSHl[nAct] = SC_FOOTPRINT.halfL + SC_FOOTPRINT.marginL;
      vSHw[nAct] = SC_FOOTPRINT.halfW + SC_FOOTPRINT.marginW;
      vDMin[nAct] = vD[nAct];
      vDMax[nAct] = vD[nAct];
      vWMin[nAct] = vD[nAct];
      vWMax[nAct] = vD[nAct];
      vRearGap[nAct] = 20;
      vDesD[nAct] = 0;
      vDesS[nAct] = 0;
      vHoldD[nAct] = 0;
      vHoldS[nAct] = 0;
      refreshObb(nAct);
      vOrder[nAct] = nAct;
      nAct++;
    }

    for (let k = 0; k < list.length && nAct < MAX_V; k++) {
      const c = list[k];
      if (!c || c.hidden) continue;
      const simS = path.wrap(c.simS != null ? c.simS : (c.s || 0));
      const simD = c.simD != null ? c.simD : (c.d || 0);
      if (c.sepS == null) c.sepS = 0;
      if (c.sepD == null) c.sepD = 0;
      if (c.sepSVel == null) c.sepSVel = 0;
      if (c.sepDVel == null) c.sepDVel = 0;
      if (c.sepDDir == null) c.sepDDir = 0;
      if (c.sepDQuiet == null) c.sepDQuiet = 10;
      if (c.sepSDir == null) c.sepSDir = 0;
      if (c.sepSQuiet == null) c.sepSQuiet = 10;
      if (c.lastPushDAge == null) c.lastPushDAge = 10;
      if (c.lastPushSAge == null) c.lastPushSAge = 10;
      if (!c.sepSide) c.sepSide = simD >= 0.25 ? 1 : (simD <= -0.25 ? -1 : ((k & 1) ? 1 : -1));

      const carInPit = c.inPitNow != null ? !!c.inPitNow : !!c.inPit;
      const carOut = c.outNow != null ? !!c.outNow : !!c.out;
      const pitServiced = !!(carInPit && c.pitPhase === 'stop' && c.pit && c.pit.dur > 0);
      const inGarage = !!(c.garage || c.gm || (c.gar || 0) > 0.05);
      const stoppedOut = !!(carOut && !c.hidden);
      const anchored = isGrid || pitServiced || inGarage || stoppedOut;

      vRef[nAct] = c;
      vIsSc[nAct] = 0;
      vAnchored[nAct] = anchored ? 1 : 0;
      vInPit[nAct] = carInPit ? 1 : 0;
      vOut[nAct] = carOut ? 1 : 0;
      vStaticMoved[nAct] = 0;
      vLonMoved[nAct] = 0;
      vLatMoved[nAct] = 0;
      vPos[nAct] = Number.isFinite(c.pos) ? c.pos : (k + 1);
      vSpd[nAct] = Math.abs(c.v || 0);
      vSimS[nAct] = simS;
      vSimD[nAct] = simD;
      vPrevD[nAct] = Number.isFinite(c.d) ? c.d : simD;
      vYaw[nAct] = c.yaw || 0;
      vCrashYaw[nAct] = c.crashYaw || 0;
      vHl[nAct] = solidHL;
      vHw[nAct] = solidHW;
      vCzOff[nAct] = solidCZ;
      vSHl[nAct] = solidHL + marginL;
      vSHw[nAct] = solidHW + marginW;
      vRearGap[nAct] = 20;
      vDesD[nAct] = 0;
      vDesS[nAct] = 0;
      vHoldD[nAct] = 0;
      vHoldS[nAct] = 0;

      if (anchored) {
        c.sepS = 0; c.sepD = 0; c.sepSVel = 0; c.sepDVel = 0;
        vS[nAct] = simS;
        vD[nAct] = simD;
        vDMin[nAct] = simD;
        vDMax[nAct] = simD;
        vWMin[nAct] = simD;
        vWMax[nAct] = simD;
        vSafeMin[nAct] = simD;
        vSafeMax[nAct] = simD;
      } else {
        vS[nAct] = path.wrap(simS + c.sepS);
        computeTrackBounds(path, vS[nAct], carInPit, simD, bndTmp, edgeTmp);
        vDMin[nAct] = bndTmp.min;
        vDMax[nAct] = bndTmp.max;
        vWMin[nAct] = bndTmp.wMin;
        vWMax[nAct] = bndTmp.wMax;
        let safeMin = bndTmp.wMin;
        let safeMax = bndTmp.wMax;
        if (!carInPit && !c.inPit && !carOut) {
          const farDs = Math.min(54, Math.max(42, vSpd[nAct] * 1.1));
          for (let li = 0; li < 3; li++) {
            const ds = li === 0 ? 14 : (li === 1 ? 28 : farDs);
            computeTrackBounds(path, path.wrap(vS[nAct] + ds), false, simD, bndTmp, edgeTmp);
            const cMin = Math.max(safeMin, bndTmp.wMin);
            const cMax = Math.min(safeMax, bndTmp.wMax);
            if (cMin <= cMax - 2.0) { safeMin = cMin; safeMax = cMax; }
          }
        }
        vSafeMin[nAct] = safeMin;
        vSafeMax[nAct] = safeMax;
        vD[nAct] = clamp(simD + c.sepD, vWMin[nAct], vWMax[nAct]);
      }
      refreshObb(nAct);
      vOrder[nAct] = nAct;
      nAct++;
    }

    if (!nAct) return 0;

    // 2. Zero-alloc insertion sort of vOrder: anchored first, then race pos ascending (front-to-back)
    for (let a = 1; a < nAct; a++) {
      const key = vOrder[a];
      const keyAnc = vAnchored[key], keyPos = vPos[key];
      let b = a - 1;
      while (b >= 0) {
        const cur = vOrder[b];
        const curAnc = vAnchored[cur], curPos = vPos[cur];
        if (curAnc > keyAnc || (curAnc === keyAnc && curPos <= keyPos)) break;
        vOrder[b + 1] = cur;
        b--;
      }
      vOrder[b + 1] = key;
    }

    // Prevent two retired wrecks from anchoring on top of each other
    for (let oi = 0; oi < nAct; oi++) {
      const i = vOrder[oi];
      if (!vOut[i]) continue;
      for (let oj = oi + 1; oj < nAct; oj++) {
        const j = vOrder[oj];
        if (!vOut[j]) continue;
        if (pairOverlap(i, j, true) > 1e-4) vAnchored[j] = 0;
      }
    }

    let moves = 0;

    // Mode A: Stateless single-shot check (enforceVisualSpacing) or grid formation
    if (stateless || isGrid) {
      if (stateless) moves = runStaticProjection(nAct, 28, scWaiting, false);
      else moves = runStaticProjection(nAct, 12, scWaiting, true);
      for (let oi = 0; oi < nAct; oi++) {
        const i = vOrder[oi];
        if (vIsSc[i]) continue;
        const c = vRef[i];
        c.sepS = vAnchored[i] ? 0 : path.delta(vSimS[i], vS[i]);
        c.sepD = vAnchored[i] ? 0 : (vD[i] - vSimD[i]);
        c.s = vS[i];
        c.d = vD[i];
        c.yaw = vYaw[i];
        c._sepSeen = true;
      }
      return moves;
    }

    // Mode B: Smooth continuous velocity-field separator with sticky pair hysteresis,
    // rear-clearance gating, quiet-time direction-reversal lock, and wall-clock yaw filtering.
    const wallDt = clamp(dtReal > 0 ? dtReal : dts, 0, 0.05);
    const speedRatio = wallDt > 1e-5 ? clamp(dts / wallDt, 1, 16) : 1;

    if (wallDt > 0 && dts > 0) {
      const scOutActive = !!(scObj && scObj.visible && !scWaiting);

      // 3a. Measure rear longitudinal clearance and neighbor-bounded lateral corridor so
      //     smooth separation never pushes a car into an adjacent third car.
      for (let i = 0; i < nAct; i++) {
        vFreeMin[i] = vWMin[i];
        vFreeMax[i] = vWMax[i];
        const refI = vRef[i];
        if (vOut[i]) {
          if (refI) refI.outAge = Math.min(1, (refI.outAge || 0) + dts / 0.65);
          continue;
        }
        if (refI && refI.outAge) refI.outAge = 0;
        const latLookS = 6.4;
        for (let j = 0; j < nAct; j++) {
          if (i === j || vOut[j] || vInPit[i] !== vInPit[j]) continue;
          const dsBehind = path.delta(vS[j], vS[i]);
          const absDdIJ = Math.abs(vD[i] - vD[j]);
          if (dsBehind > 0.3 && dsBehind < 10.0 && absDdIJ < 2.25) {
            if (dsBehind < vRearGap[i]) vRearGap[i] = dsBehind;
          }
          if (Math.abs(dsBehind) < latLookS) {
            if (vD[j] > vD[i] + 1.05) {
              const lim = vD[j] - 2.16;
              if (lim < vFreeMax[i]) vFreeMax[i] = lim;
            } else if (vD[j] < vD[i] - 1.05) {
              const lim = vD[j] + 2.16;
              if (lim > vFreeMin[i]) vFreeMin[i] = lim;
            }
          }
        }
      }

      // 3b. Continuous smoothstep repulsion velocity field across close pairs (curvature- & OBB-aware)
      activePairs.clear();
      for (let oi = 0; oi < nAct; oi++) {
        const i = vOrder[oi];
        for (let oj = oi + 1; oj < nAct; oj++) {
          const j = vOrder[oj];
          if (vAnchored[i] && vAnchored[j]) continue;
          if (vInPit[i] !== vInPit[j]) continue;

          const ds = path.delta(vS[j], vS[i]);
          const absDs = Math.abs(ds);
          const oneOut = (vOut[i] !== vOut[j]) && !vIsSc[i] && !vIsSc[j];
          const wreckWin = 34.0 * clamp(speedRatio, 1, 2.6);
          const maxLonWin = oneOut ? wreckWin : 34.0;
          if (absDs > maxLonWin) continue;
          const kMid = 0.5 * (vK[i] + vK[j]);
          const absK = Math.abs(kMid);
          const effDs = absDs * clamp(1 - kMid * 0.5 * (vD[i] + vD[j]), 0.52, 1.35);
          const dd = vD[i] - vD[j];
          const absDd = Math.abs(dd);
          if (absDd > 3.8) continue;
          // Hold longitudinal offset steady whenever another car sits within 32 m in the same corridor
          // so a trailing car never creeps forward into closing traffic only to immediately brake back
          if (!oneOut && effDs > 17.5) {
            if (effDs <= 32.0 && absDd < 3.6) {
              const lonHold = smooth01(32.0, 18.0, effDs) * smooth01(3.6, 2.2, absDd);
              if (lonHold > vHoldS[i]) vHoldS[i] = lonHold;
              if (lonHold > vHoldS[j]) vHoldS[j] = lonHold;
            }
            continue;
          }
          if (absDd > 3.1) continue;

          const idA = vIsSc[i] ? '__sc__' : (vRef[i].id || ('c' + i));
          const idB = vIsSc[j] ? '__sc__' : (vRef[j].id || ('c' + j));
          const key = idA < idB ? (idA + '|' + idB) : (idB + '|' + idA);
          activePairs.add(key);

          // Stopped retired car ahead: steer oncoming running car smoothly into the open side of the road early
          if (oneOut) {
            const wreck = vOut[i] ? i : j;
            const runner = vOut[i] ? j : i;
            if (!vAnchored[runner] && vD[wreck] >= vWMin[runner] - 2.15 && vD[wreck] <= vWMax[runner] + 2.15) {
              const sAhead = path.delta(vS[runner], vS[wreck]);
              const wAge = vRef[wreck] ? (vRef[wreck].outAge || 0) : 1;
              const ageW = wAge * wAge * (3 - 2 * wAge);
              if (sAhead > 0 && sAhead < wreckWin && ageW > 1e-3) {
                const roomL = Math.max(0, vWMax[runner] - (vD[wreck] + 2.35));
                const roomR = Math.max(0, (vD[wreck] - 2.35) - vWMin[runner]);
                const wreckPull = (vRef[wreck] && Math.abs(vRef[wreck].simDVelSim || 0) > 0.35)
                  ? Math.sign(vRef[wreck].simDVelSim) : 0;
                const passDir = (wreckPull < 0 && roomL > 0.4) ? 1
                  : (wreckPull > 0 && roomR > 0.4) ? -1
                  : (roomL >= roomR ? 1 : -1);
                const tgtD = clamp(vD[wreck] + passDir * 2.55, vWMin[runner], vWMax[runner]);
                const needD = tgtD - vD[runner];
                const prox = smooth01(wreckWin, 9.0, sAhead) * smooth01(0, 3.5, sAhead) * ageW;
                if (passDir * needD > 0.08 && prox > 0) {
                  vHoldD[runner] = Math.max(vHoldD[runner], prox);
                  vDesD[runner] += clamp(needD * 1.8 * clamp(speedRatio, 1, 2.2), -3.6, 3.6) * prox;
                }
              }
            }
            if (effDs > 7.8) continue;
          }

          // Sticky per-pair passing side with wide hysteresis (0.70 m + clear gap) to eliminate side flipping
          const rawLat = idA < idB ? dd : -dd;
          let sg = pairSign.get(key);
          if (!sg) {
            sg = rawLat >= 0 ? 1 : -1;
            pairSign.set(key, sg);
          } else if (Math.abs(rawLat) > 0.70 && (effDs > 6.1 || absDd > 2.2)) {
            sg = rawLat >= 0 ? 1 : -1;
            pairSign.set(key, sg);
          }
          const dirI = idA < idB ? sg : -sg;

          // Exact OBB skin probes: anticipates near-touch smoothly so cars ease apart without barrier snaps.
          const predOvLon = pairOverlapSkin(i, j, 0.05, 0.04);
          const predOvLat = pairOverlapSkin(i, j, 0.08, 0.12);

          // Determine lead vs trail for longitudinal easing & SC/pit ordering
          let lead, trail;
          if (vAnchored[i]) { lead = i; trail = j; }
          else if (vAnchored[j]) { lead = j; trail = i; }
          else {
            const dsSim = path.delta(vSimS[j], vSimS[i]);
            const iAhead = Math.abs(dsSim) >= 0.35 ? (dsSim > 0) : (vPos[i] <= vPos[j]);
            lead = iAhead ? i : j;
            trail = iAhead ? j : i;
          }

          const holdS = smooth01(14.0, 6.8, effDs);
          const holdD = smooth01(2.95, 1.98, absDd);
          const hold = Math.max(holdS * holdD, predOvLat > 0 ? 1 : 0);
          if (hold > vHoldD[i]) vHoldD[i] = hold;
          if (hold > vHoldD[j]) vHoldD[j] = hold;
          if (hold > vHoldS[i]) vHoldS[i] = hold;
          if (hold > vHoldS[j]) vHoldS[j] = hold;

          const sProx = smooth01(6.15, 5.55, effDs);
          const dProx = smooth01(2.26, 1.98, absDd);
          const contact = !vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j]);
          const latTarget = contact ? (contactHW * 2 + 0.04) : 2.24;
          const lonTarget = contact ? (contactHL * 2 + 0.06) : 5.74;
          const latDef = Math.max(0, latTarget - absDd, predOvLat > 0 ? predOvLat * 0.9 : 0);
          const lonDef = Math.max(0, lonTarget - effDs, predOvLon > 0 ? predOvLon * 1.15 : 0);

          const samePitQueue = vInPit[lead] && vInPit[trail] && absDd < 2.4;
          const behindActiveSc = vIsSc[lead] && !scWaiting;
          const allowLat = !samePitQueue && !behindActiveSc && !scOutActive && !vInPit[i] && !vInPit[j] && !(vOut[i] && vOut[j]);

          if (allowLat && latDef > 0 && (predOvLat > 0 || (sProx > 0 && absDd < latTarget))) {
            const iLock = vRef[i] && vRef[i].sepDDir !== 0 && vRef[i].sepDDir !== dirI && (vRef[i].sepDQuiet || 0) < 1.08;
            const jLock = vRef[j] && vRef[j].sepDDir !== 0 && vRef[j].sepDDir !== -dirI && (vRef[j].sepDQuiet || 0) < 1.08;
            const roomI = (vAnchored[i] || iLock) ? 0 : Math.max(0, dirI > 0 ? (vFreeMax[i] - vD[i]) : (vD[i] - vFreeMin[i]));
            const roomJ = (vAnchored[j] || jLock) ? 0 : Math.max(0, (-dirI) > 0 ? (vFreeMax[j] - vD[j]) : (vD[j] - vFreeMin[j]));
            const totRoom = roomI + roomJ;
            if (totRoom > 0.06) {
              const roomGain = smooth01(0.06, 0.70, totRoom);
              const mag = 3.2 * latDef * Math.max(sProx, predOvLat > 0 ? 0.85 : 0) * roomGain;
              const shI = roomI / totRoom;
              const shJ = roomJ / totRoom;
              if (!vAnchored[i] && !iLock) vDesD[i] += dirI * mag * shI;
              if (!vAnchored[j] && !jLock) vDesD[j] -= dirI * mag * shJ;
            }
          }

          if (lonDef > 0 && predOvLon > 0 && !vAnchored[trail] && !vOut[trail]) {
            const rearShareBase = smooth01(6.05, 7.60, vRearGap[trail]);
            const rearShare = Math.max(0.35, rearShareBase);
            const bothLatLocked = allowLat && (vRef[i] && vRef[i].sepDDir !== 0 && vRef[i].sepDDir !== dirI && (vRef[i].sepDQuiet || 0) < 1.08)
              && (vRef[j] && vRef[j].sepDDir !== 0 && vRef[j].sepDDir !== -dirI && (vRef[j].sepDQuiet || 0) < 1.08);
            const sameLaneGain = (allowLat && !bothLatLocked) ? (0.35 + 0.65 * smooth01(2.22, 0.80, absDd)) : 1.0;
            vDesS[trail] -= 2.8 * lonDef * Math.max(dProx * sProx, 0.85) * rearShare * sameLaneGain;
          }
        }
      }

      // Prune stale pair-side memory once pairs separate beyond 8.6 m x 3.1 m
      if (pairSign.size > activePairs.size) {
        for (const k of pairSign.keys()) {
          if (!activePairs.has(k)) pairSign.delete(k);
        }
      }

      // 4. Advance (c.sepD, c.sepS) via smooth 1st-order velocity tracking, C1 bound feathering,
      //    quiet return-to-zero, and >= 1.08 s quiet-time reversal lock (zero fast sign flips or snaps).
      const alphaD = 1 - Math.exp(-3.8 * wallDt);
      const alphaS = 1 - Math.exp(-3.6 * wallDt);
      const maxSepD = 2.15;
      const maxSepS = 2.80;

      for (let oi = 0; oi < nAct; oi++) {
        const i = vOrder[oi];
        if (vIsSc[i] || vAnchored[i]) continue;
        const c = vRef[i];

        if (Math.abs(vDesD[i]) > 0.05) { c.lastPushDAge = 0; stats.lateralResolutions++; }
        else c.lastPushDAge = Math.min(20, c.lastPushDAge + wallDt);

        if (Math.abs(vDesS[i]) > 0.05) { c.lastPushSAge = 0; stats.longitudinalResolutions++; }
        else c.lastPushSAge = Math.min(20, c.lastPushSAge + wallDt);

        const retGateD = smooth01(1.35, 1.85, c.lastPushDAge) * (1 - vHoldD[i]);
        const retGateS = smooth01(1.85, 2.45, c.lastPushSAge) * (1 - vHoldS[i]);
        let vdTgt = clamp(vDesD[i] - retGateD * 0.75 * c.sepD, -2.6, 2.6);
        let vsTgt = clamp(vDesS[i] - retGateS * 0.80 * c.sepS, -3.2, 2.4);

        // Soft bound feathering & lookahead corridor recovery prevent abrupt velocity cliffs
        // at pit-wall starts/ends (e.g. Monaco Sainte Devote) or max offset limits.
        const loCapS = Math.min(-maxSepS, c.sepS - 0.15);
        let loSepD = Math.max(-maxSepD, vSafeMin[i] - vSimD[i]);
        let hiSepD = Math.min(maxSepD, vSafeMax[i] - vSimD[i]);
        if (loSepD > hiSepD) {
          const mid = clamp(0.5 * (loSepD + hiSepD), -maxSepD, maxSepD);
          loSepD = mid; hiSepD = mid;
        }
        if (c.sepD < loSepD) {
          const rec = Math.min(2.4, (loSepD - c.sepD) * 2.6);
          if (vdTgt < rec) vdTgt = rec;
        } else if (c.sepD > hiSepD) {
          const rec = -Math.min(2.4, (c.sepD - hiSepD) * 2.6);
          if (vdTgt > rec) vdTgt = rec;
        }
        if (vdTgt > 0) vdTgt *= smooth01(0.0, 0.75, hiSepD - c.sepD);
        else if (vdTgt < 0) vdTgt *= smooth01(0.0, 0.75, c.sepD - loSepD);

        if (vsTgt < 0) vsTgt *= smooth01(0.0, 0.65, c.sepS - loCapS);
        else if (vsTgt > 0) vsTgt *= smooth01(0.0, 0.35, 0.0 - c.sepS);

        // Quiet-time reversal lock: never flip separator drift direction within 1.08 s of active motion
        const wd = vdTgt > 0.04 ? 1 : (vdTgt < -0.04 ? -1 : 0);
        if (wd !== 0 && c.sepDDir !== 0 && wd !== c.sepDDir && c.sepDQuiet < 1.08) vdTgt = 0;
        const ws = vsTgt > 0.06 ? 1 : (vsTgt < -0.06 ? -1 : 0);
        if (ws !== 0 && c.sepSDir !== 0 && ws !== c.sepSDir && c.sepSQuiet < 1.08) vsTgt = 0;

        c.sepDVel += (vdTgt - c.sepDVel) * alphaD;
        c.sepSVel += (vsTgt - c.sepSVel) * alphaS;
        if (c.sepDDir !== 0 && c.sepDQuiet < 1.08 && c.sepDVel * c.sepDDir < 0) c.sepDVel = 0;
        if (c.sepSDir !== 0 && c.sepSQuiet < 1.08 && c.sepSVel * c.sepSDir < 0) c.sepSVel = 0;

        // Smooth exponential velocity ceiling approaching bounds (zero hard-clamp slope cliffs)
        if (c.sepDVel > 0) {
          const cap = Math.max(0, hiSepD - c.sepD) * 2.2;
          if (c.sepDVel > cap) c.sepDVel += (cap - c.sepDVel) * Math.min(1, wallDt * 8.0);
        } else if (c.sepDVel < 0) {
          const cap = -Math.max(0, c.sepD - loSepD) * 2.2;
          if (c.sepDVel < cap) c.sepDVel += (cap - c.sepDVel) * Math.min(1, wallDt * 8.0);
        }
        if (c.sepSVel < 0) {
          const cap = -Math.max(0, c.sepS - loCapS) * 2.2;
          if (c.sepSVel < cap) c.sepSVel += (cap - c.sepSVel) * Math.min(1, wallDt * 8.0);
        } else if (c.sepSVel > 0) {
          const cap = Math.max(0, 0.0 - c.sepS) * 2.2;
          if (c.sepSVel > cap) c.sepSVel += (cap - c.sepSVel) * Math.min(1, wallDt * 8.0);
        }

        if (Math.abs(c.sepDVel) > 0.04) { c.sepDDir = c.sepDVel > 0 ? 1 : -1; c.sepDQuiet = 0; }
        else c.sepDQuiet = Math.min(20, c.sepDQuiet + wallDt);

        if (Math.abs(c.sepSVel) > 0.08) { c.sepSDir = c.sepSVel > 0 ? 1 : -1; c.sepSQuiet = 0; }
        else c.sepSQuiet = Math.min(20, c.sepSQuiet + wallDt);

        c.sepD = clamp(c.sepD + c.sepDVel * wallDt, Math.min(-maxSepD, c.sepD - 0.1), Math.max(maxSepD, c.sepD + 0.1));
        c.sepS = clamp(c.sepS + c.sepSVel * wallDt, loCapS, 0);

        vS[i] = path.wrap(vSimS[i] + c.sepS);
        computeTrackBounds(path, vS[i], vInPit[i] === 1, vSimD[i], bndTmp, edgeTmp);
        vDMin[i] = bndTmp.min;
        vDMax[i] = bndTmp.max;
        vWMin[i] = bndTmp.wMin;
        vWMax[i] = bndTmp.wMax;
        // Clamp rendered d strictly inside physical barriers without feeding wall cliffs back into smooth c.sepD
        vD[i] = clamp(vSimD[i] + c.sepD, vWMin[i], vWMax[i]);
        refreshObb(i);
      }

      // 4b. Exact OBB projection for stationary/rest pairs (and fresh staged contact pairs)
      moves = runStaticProjection(nAct, 16, scWaiting, true);

      // 5. Resolve heading before the last OBB pass so the body that is drawn is the one we separate.
      for (let oi = 0; oi < nAct; oi++) {
        const i = vOrder[oi];
        if (vIsSc[i]) continue;
        const c = vRef[i];
        const vSim = c.v || 0;
        const spdGate = smooth01(0.5, 4.0, vSim);
        const sepLatSim = (c.sepDVel || 0) / speedRatio;
        if (!c.yawS) c.yawS = { x: vYaw[i], v: 0 };
        // in the pit lane the car's heading comes from the way it moves (place(), js/pitmotion.js): it is kept here as it is
        if (vInPit[i] && !vOut[i] && c.pitPose && c.pitPose.on) { springSet(c.yawS, vYaw[i]); refreshObb(i); continue; }
        if (c.roadK != null && !vInPit[i] && !vOut[i]) {
          const along = c.roadVX * vTx[i] + c.roadVZ * vTz[i] + c.sepSVel / speedRatio;
          const side = c.roadVX * vNx[i] + c.roadVZ * vNz[i] + sepLatSim + (c.wallVel || 0);
          // The rear axle trails the centre. Under load a small slip angle builds towards the apex.
          const rear = Math.atan(PM.CAR.rear * c.roadK);
          const slip = clamp(c.roadK * along * along * 0.0006, -0.024, 0.024);
          const yaw = Math.atan2(side, Math.max(2, along)) - rear + slip;
          vYaw[i] = springSet(c.yawS, clamp(yaw, -0.44, 0.44) * spdGate);
        } else {
          // Startup, seek or a cut with no history yet.
          const lateral = c.simDVelSim != null ? c.simDVelSim : (c.latVel || 0);
          const yaw = clamp(Math.atan2(lateral + sepLatSim, Math.max(8, vSim)), -0.16, 0.16) * spdGate;
          vYaw[i] = springStep(c.yawS, yaw, 2.15, wallDt);
        }
        refreshObb(i);
      }

      // 5b. Minimal-displacement exact-OBB non-penetration barrier after final yaw:
      // guarantees 0.0000 m solid-footprint interpenetration on every moving frame (starts, hairpins, 1x-4x)
      moves += runNonPenetrationBarrier(nAct, scWaiting);
    }

    // 6. Write resolved display coordinates back to car records without wall-clamp feedback
    for (let oi = 0; oi < nAct; oi++) {
      const i = vOrder[oi];
      if (vIsSc[i]) continue;
      const c = vRef[i];
      if (vAnchored[i]) {
        c.sepS = 0;
        c.sepD = 0;
      } else {
        if (vStaticMoved[i] || vLonMoved[i]) c.sepS = path.delta(vSimS[i], vS[i]);
        if (vStaticMoved[i] || vLatMoved[i]) c.sepD = vD[i] - vSimD[i];
      }
      c.s = vS[i];
      c.d = vD[i];
      c.yaw = vYaw[i];
      c._sepSeen = true;
      const absLat = Math.abs(c.sepD);
      const absLon = Math.abs(c.sepS);
      if (absLat > stats.maxSepLatM) stats.maxSepLatM = absLat;
      if (absLon > stats.maxSepLonM) stats.maxSepLonM = absLon;
    }

    return moves;
  }

  // Exact read-only OBB overlap audit over the FINAL rendered poses (c.x, c.z, c.h + safetyCar).
  function measure(list, scObj, simT) {
    let nAct = 0;
    if (scObj && scObj.visible && nAct < MAX_V) {
      vRef[nAct] = scObj;
      vIsSc[nAct] = 1;
      vSpd[nAct] = scObj.v != null ? Math.abs(scObj.v) : 30;
      vX[nAct] = scObj.x || 0;
      vZ[nAct] = scObj.z || 0;
      vH[nAct] = scObj.h || 0;
      vHl[nAct] = SC_FOOTPRINT.halfL;
      vHw[nAct] = SC_FOOTPRINT.halfW;
      vCzOff[nAct] = SC_FOOTPRINT.centerZ;
      const fx = Math.sin(vH[nAct]), fz = Math.cos(vH[nAct]);
      vFx[nAct] = fx; vFz[nAct] = fz;
      vLx[nAct] = fz; vLz[nAct] = -fx;
      vCx[nAct] = vX[nAct] + fx * vCzOff[nAct];
      vCz[nAct] = vZ[nAct] + fz * vCzOff[nAct];
      nAct++;
    }
    for (let k = 0; k < list.length && nAct < MAX_V; k++) {
      const c = list[k];
      if (!c || c.hidden) continue;
      vRef[nAct] = c;
      vIsSc[nAct] = 0;
      vSpd[nAct] = Math.abs(c.v || 0);
      vX[nAct] = c.x || 0;
      vZ[nAct] = c.z || 0;
      vH[nAct] = c.h || 0;
      vHl[nAct] = solidHL;
      vHw[nAct] = solidHW;
      vCzOff[nAct] = solidCZ;
      const fx = Math.sin(vH[nAct]), fz = Math.cos(vH[nAct]);
      vFx[nAct] = fx; vFz[nAct] = fz;
      vLx[nAct] = fz; vLz[nAct] = -fx;
      vCx[nAct] = vX[nAct] + fx * vCzOff[nAct];
      vCz[nAct] = vZ[nAct] + fz * vCzOff[nAct];
      nAct++;
    }

    let frameMax = 0;
    let frameMaxOrig = 0;
    let pairHits = 0;
    for (let i = 0; i < nAct; i++) {
      for (let j = i + 1; j < nAct; j++) {
        const ov = pairOverlap(i, j, false);
        if (ov > 1e-4) {
          pairHits++;
          if (ov > frameMax) frameMax = ov;
          if (vSpd[i] < 1.0 && vSpd[j] < 1.0 && ov > stats.restMaxOverlapM) {
            stats.restMaxOverlapM = ov;
          }
          if (ov > stats.maxOverlapM) {
            stats.maxOverlapM = ov;
            stats.worstSimT = simT || 0;
            const nA = vIsSc[i] ? 'safety-car' : (vRef[i].id || ('car' + i));
            const nB = vIsSc[j] ? 'safety-car' : (vRef[j].id || ('car' + j));
            stats.worstPair = nA + ' vs ' + nB;
          }
        }
        const ahl = (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) ? contactHL : vHl[i];
        const ahw = (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) ? contactHW : vHw[i];
        const bhl = (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) ? contactHL : vHl[j];
        const bhw = (!vIsSc[i] && !vIsSc[j] && isContactPair(vRef[i], vRef[j])) ? contactHW : vHw[j];
        const ov0 = obbOverlap2D(vX[i], vZ[i], vH[i], ahl, ahw, 0, vX[j], vZ[j], vH[j], bhl, bhw, 0);
        if (ov0 > frameMaxOrig) frameMaxOrig = ov0;
      }
    }

    stats.frames++;
    stats.currentMaxM = frameMax;
    if (frameMaxOrig > stats.maxOriginCenteredM) stats.maxOriginCenteredM = frameMaxOrig;
    if (pairHits > 0) {
      stats.overlapFrames++;
      stats.overlapPairs += pairHits;
    }
    return frameMax;
  }

  function resetStats() {
    stats.frames = 0;
    stats.currentMaxM = 0;
    stats.maxOverlapM = 0;
    stats.restMaxOverlapM = 0;
    stats.maxOriginCenteredM = 0;
    stats.overlapFrames = 0;
    stats.overlapPairs = 0;
    stats.worstPair = '';
    stats.worstSimT = 0;
    stats.maxSepLatM = 0;
    stats.maxSepLonM = 0;
    stats.lateralResolutions = 0;
    stats.longitudinalResolutions = 0;
  }

  function getStats() {
    return {
      frames: stats.frames,
      currentMaxM: Math.round(stats.currentMaxM * 10000) / 10000,
      maxOverlapM: Math.round(stats.maxOverlapM * 10000) / 10000,
      restMaxOverlapM: Math.round(stats.restMaxOverlapM * 10000) / 10000,
      maxOriginCenteredM: Math.round(stats.maxOriginCenteredM * 10000) / 10000,
      overlapFrames: stats.overlapFrames,
      overlapPairs: stats.overlapPairs,
      worstPair: stats.worstPair,
      worstSimT: Math.round(stats.worstSimT * 100) / 100,
      maxSepLatM: Math.round(stats.maxSepLatM * 1000) / 1000,
      maxSepLonM: Math.round(stats.maxSepLonM * 1000) / 1000,
      lateralResolutions: stats.lateralResolutions,
      longitudinalResolutions: stats.longitudinalResolutions,
    };
  }

  return { step, measure, resetStats, getStats, stats };
}

// Stateless compatibility wrapper for single-frame spacing checks (delegates to the exact OBB separator).
export function enforceVisualSpacing(list, path, opts = {}) {
  if (!list || list.length < 2 || !path) return 0;
  const sep = createCarSeparator(path, opts);
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c) continue;
    c.simS = c.s;
    c.simD = c.d;
    c.sepS = 0;
    c.sepD = 0;
    c.sepSVel = 0;
    c.sepDVel = 0;
  }
  return sep.step(list, opts.dt || 0, {
    dts: 0,
    paused: true,
    stateless: true,
    phase: opts.phase || 'racing',
    sc: opts.sc || null,
    scWaiting: !!opts.scWaiting,
  });
}

// Build a structured visual damage state (compatible with js/drive/vehicle.js + js/drive/look/damage.js setDamage)
// for staged watch-mode crash incidents, placing 4 explicit car-local paint/carbon scuff spots across the
// nosecone, impact sidepod flank, rear engine cover, and upper nose shoulder.
export function buildCrashDamageState(c) {
  const side = (c && c.d || 0) >= 0 ? 1 : -1;
  const seed = c && Number.isFinite(c.crashSeed) ? c.crashSeed : 0.5;
  const isCollision = !!(c && c.reason === 'Collision');
  // Track +d maps to car local +X (FL = cornerIdx 0, FR = cornerIdx 1)
  const impactFront = side > 0 ? 0 : 1;
  const xSign = side > 0 ? 1 : -1;
  const wheelBend = [
    { camber: 0, toe: 0 },
    { camber: 0, toe: 0 },
    { camber: 0, toe: 0 },
    { camber: 0, toe: 0 },
  ];
  wheelBend[impactFront].camber = side * (0.36 + 0.10 * seed);
  wheelBend[impactFront].toe = side * (0.30 + 0.10 * seed);
  const otherFront = 1 - impactFront;
  wheelBend[otherFront].toe = side * 0.12;
  const wheelDmg = [0.18, 0.18, 0.08, 0.08];
  wheelDmg[impactFront] = 0.88;
  const primaryKind = isCollision ? 3 : 1; // 1: WALL scrape, 2: TYRE_BARRIER, 3: CAR_CONTACT
  const flankKind = isCollision ? 3 : 2;
  const ver = c ? ((c.damageSeq = Math.max(100, (c.damageSeq || 0) + 1))) : 100;
  return {
    version: ver,
    overall: 0.86,
    frontWing: 0.94,
    rearWing: 0.28,
    sidepod: 0.78,
    floor: 0.52,
    parts: {
      front: 0.94,
      rear: 0.28,
      body: 0.78,
      floor: 0.52,
      wheels: wheelDmg,
    },
    spots: [
      { x: xSign * 0.16, y: 0.34, z: 2.34, radius: 0.62, depth: 0.94, scuff: 0.98, kind: primaryKind },
      { x: xSign * 0.68, y: 0.44, z: 0.34, radius: 0.60, depth: 0.82, scuff: 0.94, kind: flankKind },
      { x: -xSign * 0.58, y: 0.44, z: 0.48, radius: 0.56, depth: 0.76, scuff: 0.92, kind: flankKind },
      { x: -xSign * 0.22, y: 0.46, z: 1.54, radius: 0.54, depth: 0.78, scuff: 0.92, kind: primaryKind },
    ],
    wingState: {
      frontDroop: 0.28,
      frontTilt: side * 0.28,
      rearDroop: 0.08,
      rearTilt: -side * 0.10,
    },
    detached: {
      frontWing: seed > 0.62,
      rearWing: false,
      wheels: [false, false, false, false],
    },
    wheelBend,
  };
}

function hashId(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export async function createRaceView(container, opts = {}) {
  if (!container) throw new Error('createRaceView needs a container');
  let circuit = opts.circuit;
  if (typeof circuit === 'string') {
    const e = circuitById[circuit];
    if (!e) throw new Error('Unknown circuit ' + circuit);
    circuit = e;
  }
  if (circuit && !circuit.pts && typeof circuit.load === 'function') circuit = await circuit.load();
  if (!circuit || !circuit.pts) throw new Error('createRaceView needs a circuit');

  let teams = opts.teams || {};
  const drivers = opts.drivers || {};
  // A team founded in the career (e.g. 'team12') takes the twelfth garage and pit box.
  for (const sp of opts.cars || []) {
    if (sp && sp.teamId && !teams[sp.teamId] && boxIndexOf(sp.teamId) >= TEAMS.length) {
      teams = { ...teams, [sp.teamId]: teamById[sp.teamId] || { id: sp.teamId } };
    }
  }
  const playerIds = new Set(opts.playerDrivers || []);
  const undo = [];
  let disposed = false;

  const part = async (file, make) => {
    try {
      const m = await retryImport(file, import.meta.url);
      if (!disposed) return await make(m);
    } catch (e) {
      console.warn('[race view] ' + file, e);
    }
    return null;
  };

  // Preload fallback procedural assets alongside stage creation
  const [vehMod, lodMod] = await Promise.all([
    retryImport('../drive/vehicle.js', import.meta.url).catch(e => { console.warn('[race view] vehicle.js', e); return null; }),
    retryImport('../drive/perf/lod.js', import.meta.url).catch(() => null),
    preloadCarAssets().catch(() => {}),
  ]);

  // ---------------------------------------------------------------- shared stage (renderer, track, sky, post, perf)
  const reportProgress = (pct, label) => {
    if (typeof opts.onProgress === 'function') safe(opts.onProgress, pct, label);
  };
  const stage = await createStage(container, {
    circuit,
    teams,
    quality: opts.quality,
    sky: opts.sky,
    night: opts.night,
    rain0: opts.rain0 || 0,
    look: opts.look,
    nolook: opts.nolook,
    shadows: opts.shadows,
    shadowType: opts.shadowType,
    casters: opts.casters,
    samples: opts.samples,
    post: opts.post,
    perf: opts.perf,
    perfOverlay: opts.perfOverlay,
    governor: opts.governor,
    renderScale: opts.renderScale,
    onProgress: opts.onProgress,
    ariaLabel: 'Race view',
    fov: 40,
    near: 0.5,
    far: 9000,
  });
  if (disposed) { stage.dispose(); throw new Error('cancelled'); }

  // Load CAD vehicle GLB/LODs after createStage so initDrivePerf has registered KTX2/Meshopt loaders
  reportProgress(56, 'Loading car models');
  await yieldPaint();
  let vehReady = false;
  if (vehMod && typeof vehMod.loadVehicleAssets === 'function') {
    try {
      await vehMod.loadVehicleAssets();
      vehReady = true;
    } catch (e) {
      console.warn('[race view] loadVehicleAssets', e);
    }
  }
  reportProgress(62, 'Preparing grid cars');
  await yieldPaint();
  if (disposed) { stage.dispose(); throw new Error('cancelled'); }

  const { renderer, canvas, scene, camera, track, path, env, sun, scn, tunnelAt, sky, post, perf, size, buildQuality, initNight } = stage;

  // ---------------------------------------------------------------- cars (22 or 24 with team12)
  const teamIdx = boxIndexOf;
  const makeCar = vehReady && vehMod && vehMod.createVehicle ? vehMod.createVehicle : createCar;
  const cockpitDownClamp = { value: 0.0 };
  const cockpitDownFloor = { value: 0.70 };
  const list = [];
  const specs = opts.cars && opts.cars.length ? opts.cars : [];
  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    const baseTeam = teamById[sp.teamId] || null;
    const overTeam = teams[sp.teamId] || null;
    const team = overTeam ? (baseTeam ? { ...baseTeam, ...overTeam } : overTeam) : baseTeam;
    const driver = drivers[sp.driverId] || driverById[sp.driverId];
    const car = makeCar({
      teamId: sp.teamId,
      driverId: sp.driverId,
      team,
      driver,
      renderer,
      quality: buildQuality,
      sunShadow: !initNight && buildQuality !== 'low' && opts.shadows !== false && opts.casters !== 'track' && opts.casters !== 'none',
      player: playerIds.has(sp.driverId),
      includeDriver: true,
    });
    car.group.rotation.order = 'YXZ';
    // Patch shared team bodywork materials once before warmup so onboard cockpit cuts never compile shaders mid-lap;
    // register handle in undo so dispose() restores every patched material before a second session mounts.
    const dcHandle = wrapCockpitDownClamp(car.group, cockpitDownClamp, cockpitDownFloor, { clone: false });
    undo.push(() => dcHandle.dispose());
    const g = path.gridSlot(i, {});
    scene.add(car.group);
    const isTeamPlayer = playerIds.has(sp.driverId);
    list.push({
      id: sp.driverId,
      teamId: sp.teamId,
      team,
      driver,
      car,
      isPlayer: isTeamPlayer,
      isTeamPlayer,
      idx: i,
      s: g.s, d: g.d, v: 0, x: 0, y: 0, z: 0, h: 0, slope: 0, k: 0, yaw: 0, acc: 0, brake: 0, throttle: 0, steer: 0,
      latVel: 0, vx: 0, vy: 0, vz: 0, roadK: null, roadVX: 0, roadVZ: 0, wallD: 0, wallVel: 0, gear: 1, rpm: 0,
      yawS: { x: 0, v: 0 }, accS: { x: 0, v: 0 },
      hist: createCarHistory(), histHead: -1, histLen: 0,
      simS: g.s, simD: g.d, prevSimD: g.d, simDVelSim: 0,
      corrMin: NaN, corrMax: NaN, prevInPitCorr: false,
      inPitNow: false, outNow: false,
      sepS: 0, sepD: 0, sepSVel: 0, sepDVel: 0,
      sepSide: g.d >= 0 ? 1 : -1, sepDDir: 0, sepDQuiet: 10, sepSDir: 0, sepSQuiet: 10,
      lastPushDAge: 10, lastPushSAge: 10, _sepSeen: false,
      contactWith: null,
      ts: g.s, td: g.d, tv: 0, tt: 0, fresh: false, init: false, lod: -1, sunOn: true,
      pos: i + 1, incidentPrePos: i + 1, interval: null, gap: 0, inPit: false, pitPhase: null, pit: null, box: false, penalty: 0,
      out: false, reason: null, hidden: false, finished: false, lapsDown: 0,
      compound: 'M', wear: 0, tyreTemp: 92, aero: 'corner', lap: 0, wet: 0, om: false,
      pace: 'normal', energy: 'neutral', instr: null,
      battery: 0.7, fuel: 100,
      brakeIn: null, damage: 0, damageState: null, synthDamage: null, debrisSpawned: false,
      contactDamageObj: null, lastContactDmg: 0, lastDamage: null, lastDamageVer: -1,
      timed: false, garage: false, gar: 0,
      crashT: 0, crashYaw: 0, crashRoll: 0, crashPitch: 0, crashSeed: hashId(sp.driverId),
      smokeKind: null,
    });
    if (i % 2 === 1) {
      const carPct = 62 + Math.round(((i + 1) / Math.max(1, specs.length)) * 9);
      reportProgress(carPct, `Preparing grid cars (${i + 1}/${specs.length})`);
      await yieldPaint();
      if (disposed) break;
    }
  }
  if (disposed) {
    for (const c of list) safe(() => c.car.dispose());
    stage.dispose();
    throw new Error('cancelled');
  }
  const byId = new Map(list.map(c => [c.id, c]));

  // Wait for async car GLB + team livery textures before warmup so all liveries are uploaded before lights out
  await Promise.allSettled(list.map(c => {
    const waits = [];
    if (c.car.ready) waits.push(c.car.ready);
    if (c.car.liveryReady) waits.push(c.car.liveryReady);
    return waits.length ? Promise.allSettled(waits) : Promise.resolve();
  }));
  if (disposed) {
    for (const c of list) safe(() => c.car.dispose());
    stage.dispose();
    throw new Error('cancelled');
  }

  const A = {}, AF = {}, AB = {};
  const simBndTmp = { min: -5, max: 5, wMin: -5, wMax: 5 };
  const simBndFwd = { min: -5, max: 5, wMin: -5, wMax: 5 };
  const simEdgeTmp = path && path._newEdge ? path._newEdge() : {};
  const GARAGE_IN = track.plan && track.plan.pitBuilding && path.pit && path.pit.zoneLen > 0 ? 3.65 : 0;
  const GE = path._newEdge ? path._newEdge() : {};
  const wrapAng = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  // ---- garages (watched practice and qualifying). A car drives out of its door in one arc into the fast lane and is
  // rolled back in on its rear wheels from where it stopped on the apron: js/pitmotion.js. Its rear axle never slides.
  const GPa = {}, GPf = {}, GPb = {}, GPo = {}, GPfl = {};
  let pitFloor = null;
  const pitFloorNow = () => {
    const inst = scn && scn.propLayout && scn.propLayout.instances;
    if (!pitFloor && inst) pitFloor = createPitFloor(inst);
    return pitFloor;
  };
  /** The garage of a car that stands on the apron at (s0, d0): its door is GARAGE_AHEAD back along the lane. */
  function garageFrameAt(s0, d0) {
    const sg = path.pit.sign, sc = Math.max(0.5, 1 - d0 * (path.at(s0, GPa).k || 0));
    const sG = path.wrap(s0 - PM.GARAGE_AHEAD / sc);
    const e = path.edge(sG, GE), wall = Math.abs(sg > 0 ? e.wallL : e.wallR);
    if (!(wall > 0 && wall < 60)) return null;
    const dG = sg * (wall + GARAGE_IN);
    return { s0, d0, sg, sc, sG, dG, depth: sg * (dG - d0) };
  }
  /** Puts the car at s, d with its nose `yaw` off the lane (PI / 2: straight out of the garage). */
  function garageWorld(c, f, s, d, yaw, inside) {
    const a = path.at(s, GPa), aF = path.at(s + 1.2, GPf), aB = path.at(s - 1.2, GPb);
    const cdx = aF.x - aB.x, cdz = aF.z - aB.z, ch = Math.hypot(cdx, cdz);
    const h0 = ch > 1e-4 ? Math.atan2(cdx, cdz) : a.h;
    const turn = wrapAng(Math.atan2(-f.sg * a.nx, -f.sg * a.nz) - h0);      // out of the garage is a quarter turn off the lane, towards it
    c.x = a.x + a.nx * d; c.z = a.z + a.nz * d;
    c.h = h0 + (turn < 0 ? -yaw : yaw);
    // its wheels stand on the apron, the garage floor and its mat, which are higher than the lane (js/pitfloor.js)
    const fl = carOnFloor(pitFloorNow(), c.x, c.z, c.h, a.y, GPfl);
    c.y = a.y + fl.lift; c.garPitch = fl.pitch;
    c.gar = inside;
    return turn < 0 ? -1 : 1;
  }
  function garagePose(c) {
    const m = c.gm;
    let f = m ? m.f : c.gf;
    if (!m && !(f && f.s0 === c.s && f.d0 === c.d)) f = c.gf = garageFrameAt(c.s, c.d);
    if (!f) return;
    if (!m) { garageWorld(c, f, f.sG, f.dG, Math.PI / 2, 1); return; }      // parked
    if (m.kind === 'leave' && m.w >= m.path.len) {
      // in the fast lane, closing on where the model's car is
      const s = path.wrap(f.sG + (m.path.ahead + m.w - m.path.len) / f.sc), lane = path.pit.laneD(s);
      garageWorld(c, f, s, lane != null ? lane : c.d, 0, 0);
      m.steer = 0;
      return;
    }
    const o = m.path.at(m.w, GPo);
    const t = garageWorld(c, f, path.wrap(f.sG + o.x / f.sc), f.dG - f.sg * o.y, o.yaw, clamp(1 - o.y / Math.max(1, f.depth), 0, 1));
    m.steer = (m.kind === 'leave' ? -t : t) * o.steer;
  }
  function garageDone(c, inside) {
    c.gf = inside && c.gm ? c.gm.f : null; c.gm = null; c.gar = inside ? 1 : 0;
    if (!inside) { c.yaw = 0; if (c.yawS) springSet(c.yawS, 0); if (c.pitPose) c.pitPose.on = false; }
  }
  /** One frame of a car on its way out of or back into its garage. dts: seconds of the session. */
  function garageMove(c, dts) {
    if (!GARAGE_IN) { c.gar = 0; c.gm = null; return; }
    let m = c.gm;
    if (!m) {
      if (c.garage && c.gar < 1) {
        // back from a run: once the car that is shown stands on its marks it is rolled back into its garage
        if (!(c.v < 0.05) || !c.inPitNow) return;
        const f = garageFrameAt(c.simS, c.simD);
        if (!f) { c.gar = 1; return; }
        m = c.gm = { kind: 'push', f, path: PM.garagePush(f.depth), w: 0, v: 0, t: 0, steer: 0 };
      } else if (!c.garage && c.gar >= 1) {
        const f = garageFrameAt(c.simS, c.simD);
        if (!f) { c.gar = 0; return; }
        const lane = path.pit.laneD(path.wrap(f.sG + (PM.LEAVE_R + PM.CAR.rear) / f.sc));
        const lp = PM.garageLeave(lane != null ? f.sg * (f.dG - lane) : f.depth + 4.5);
        m = c.gm = { kind: 'leave', f, path: lp, w: 0, v: 0, t: 0, steer: 0, base: lp.len - lp.ahead + PM.GARAGE_AHEAD, len: lp.len, late: false };
      } else return;
    }
    if (m.kind === 'push') {
      m.t += dts;
      const u = Math.min(1, m.t / PM.PUSH_TIME), w = m.path.len * PM.ease5(u);
      m.v = dts > 0 ? -(w - m.w) / dts : 0; m.w = w;
      if (u >= 1) garageDone(c, true);
      return;
    }
    if (c.garage) {
      // called back before it had gone: it reverses in again
      m.v = Math.max(-1.5, m.v - 6 * dts); m.w += m.v * dts;
      if (m.w <= 0) garageDone(c, true);
      return;
    }
    // it sets off so that it reaches the fast lane as the model's car does: that car moves off its marks in pitGo seconds,
    // and the cars are shown a little later than the model has them
    if (m.w <= 0 && c.pitGo != null && c.pitGo + Math.max(0, lastT - renderClock) > PM.LEAVE_LEAD) return;
    m.t += dts;
    const wm = m.base + path.delta(m.f.s0, c.simS) * m.f.sc;
    let gap = 0;
    const n = Math.max(1, Math.ceil(dts / 0.02)), h = dts / n;
    for (let i = 0; i < n; i++) gap = PM.leaveStep(m, wm, c.v, h);
    const lane = path.pit.laneD(c.simS);
    const joined = m.w >= m.path.len && Math.abs(gap) < 0.06 && (lane == null || Math.abs(c.simD - lane) < 0.05);
    if (joined || m.t > 16 || !c.inPitNow || dts > 0.21) garageDone(c, false);
  }
  function place(c, simRate = 0) {
    const a = path.at(c.s, A);
    c.x = a.x + a.nx * c.d; c.y = a.y; c.z = a.z + a.nz * c.d;
    // Symmetric chord over C1 cubic-Hermite track positions gives C1-smooth heading & slope across 5 m knots
    const aF = path.at(c.s + 1.2, AF), aB = path.at(c.s - 1.2, AB);
    const cdx = aF.x - aB.x, cdy = aF.y - aB.y, cdz = aF.z - aB.z;
    const chLen = Math.hypot(cdx, cdz);
    const baseH = chLen > 1e-4 ? Math.atan2(cdx, cdz) : a.h;
    const baseSlope = chLen > 1e-4 ? cdy / chLen : a.slope;
    // In the pit lane a car goes where its nose points: its heading follows the way it moves (rear axle, no slip),
    // it is not the lane's direction plus a small yaw while the car slides across
    const inGar = !!(GARAGE_IN && (c.gm || c.gar > 0.001));
    if ((c.inPitNow != null ? c.inPitNow : c.inPit) && !c.out && !inGar) {
      const st = c.pitPose || (c.pitPose = { on: false, h: 0, x: 0, z: 0, steer: 0, moved: 0 });
      c.yaw = wrapAng(PM.shownHeading(st, c.x, c.z, baseH, c.yaw, 4 + Math.abs(c.v || 0) * Math.max(1, simRate) * 0.06) - baseH);
    } else if (c.pitPose && c.pitPose.on) {
      c.pitPose.on = false;
      if (c.yawS) springSet(c.yawS, c.yaw);      // back on the track: the yaw spring carries on from here
    }
    c.h = (c.roadK != null ? a.h : baseH) + c.yaw + c.crashYaw;
    c.slope = baseSlope; c.k = a.k;
    if (inGar) garagePose(c);
    if (inGar && c.gm && simRate > 0) {
      const vv = simRate * c.gm.v;
      c.vx = Math.sin(c.h) * vv; c.vy = 0; c.vz = Math.cos(c.h) * vv;
    } else if (simRate > 0 && c.roadK != null) {
      const side = simRate * c.wallVel + c.sepDVel;
      c.vx = c.roadVX * simRate + a.tx * c.sepSVel + a.nx * side;
      c.vy = baseSlope * c.v * simRate;
      c.vz = c.roadVZ * simRate + a.tz * c.sepSVel + a.nz * side;
    } else if (simRate > 0 && !inGar) {
      const vs = simRate * (c.v || 0);
      const vl = simRate * (c.latVel || 0) + (c.sepDVel || 0);
      c.vx = a.tx * vs + a.nx * vl;
      c.vy = baseSlope * vs;
      c.vz = a.tz * vs + a.nz * vl;
    } else {
      c.vx = 0; c.vy = 0; c.vz = 0;
    }
    const g = c.car.group;
    g.position.set(c.x, c.y, c.z);
    g.rotation.set(-Math.atan(baseSlope) * (1 - (c.gar || 0)) + (inGar ? c.garPitch || 0 : 0) + c.crashPitch, c.h, c.crashRoll);
  }
  for (const c of list) place(c, 0);

  // ---------------------------------------------------------------- director + pre-look sight survey
  const director = createDirector({ camera, path, scenery: scn, cars: list, teamIndex: teamIdx, playerIds: [...playerIds] });
  const sight = await part('../scenery/sight.js', m => m.createSightTester(renderer, scene, track.group));
  if (sight) {
    reportProgress(72, 'Checking camera sightlines');
    await yieldPaint();
    safe(() => {
      director.survey(sight);
      // Finish the full trackside sight survey once during load (against complete track.group before props replace
      // legacy stands) so the opening frames never stall on synchronous readPixels
      if (!window.__skipRender) director.surveyAll();
    });
  }

  // ---------------------------------------------------------------- Drive look layers (road, props, nature, probe, sunShadow)
  const watchWorldProxy = {
    path,
    weather: { rain: opts.rain0 || 0, wet: opts.rain0 ? 0.5 : 0, line: 0 },
  };
  await stage.buildLook({ world: watchWorldProxy });
  if (disposed) {
    for (const c of list) safe(() => c.car.dispose());
    stage.dispose();
    throw new Error('cancelled');
  }
  const { road, props, nature, carProbe, sunShadow } = stage;

  // Attach shared anatomical F1 contact-AO shadow quads to every car (tiered with sun shadow so cars never float)
  if (sunShadow && typeof sunShadow.addContactShadow === 'function') {
    for (let i = 0; i < list.length; i++) {
      sunShadow.addContactShadow(list[i].car.group, { yOffset: 0.016 });
    }
  }
  // Refine trackside TV cameras analytically against procedural prop colliders, barriers/catch-fences, stands, and trees
  // (pure 2D spatial-hash collider math: zero render-mesh traversal, zero material or bounding-volume mutations)
  const treeList = (nature && typeof nature.getTreePlacements === 'function') ? nature.getTreePlacements() : [];
  if (typeof director.refineWithScene === 'function') {
    safe(() => director.refineWithScene({ scenery: scn, props, trees: treeList }));
  } else if (typeof director.setTrees === 'function') {
    safe(() => director.setTrees(treeList));
  }

  // ---------------------------------------------------------------- LOD manager (tuned for long TV lenses & full 24-car grid)
  const initCarLod = perf ? perf.settings.carLod : null;
  const maxVisibleForTier = (t, cfgLod) => {
    const base = cfgLod && cfgLod.maxVisible != null ? cfgLod.maxVisible : 24;
    if (t === 'low' || t === 'phone') return base;
    return Math.max(base, 24, list.length);
  };
  const lodMgr = lodMod && lodMod.createCarLodManager
    ? lodMod.createCarLodManager({
        thresholds: initCarLod
          ? { lod0: initCarLod.lod0, lod1: initCarLod.lod1, lod2: initCarLod.lod2 }
          : { lod0: FALLBACK_TIER[stage.quality].lod0 || 24, lod1: FALLBACK_TIER[stage.quality].lod1, lod2: 260 },
        maxShadowCars: initCarLod ? initCarLod.maxShadowCars : (stage.quality === 'high' ? 8 : stage.quality === 'med' ? 5 : 0),
        shadowMaxLod: initCarLod ? initCarLod.shadowMaxLod : 1,
        maxVisible: maxVisibleForTier(stage.tier, initCarLod),
      })
    : null;
  const lodUpdateOpts = { fovScale: 1, tunnelAt, shadowsEnabled: true, lodMul: 1, maxFar: 4500 };

  function syncLodConfig() {
    if (!lodMgr) return;
    const c = perf ? perf.settings.carLod : null;
    const q = stage.quality;
    lodMgr.configure({
      thresholds: c
        ? { lod0: c.lod0, lod1: c.lod1, lod2: c.lod2 }
        : { lod0: FALLBACK_TIER[q].lod0 || 24, lod1: FALLBACK_TIER[q].lod1, lod2: 260 },
      maxShadowCars: c ? c.maxShadowCars : (q === 'high' ? 8 : q === 'med' ? 5 : 0),
      shadowMaxLod: c ? c.shadowMaxLod : 1,
      maxVisible: maxVisibleForTier(stage.tier, c),
    });
  }

  // ---------------------------------------------------------------- optional race subsystems (pit crew, weather, safety car, sparks, audio, cockpit, watchFX)
  const ctx = {
    scene, camera, renderer, path, track, scn, env, sky,
    quality: buildQuality,
    teams, drivers, teamIdx,
    cars: list,
    isNight: initNight,
    hasPitKit: !!props,
    carLook: list[0] && list[0].car && list[0].car.look || null,
    post,
  };
  const mirrorCfg = perf && perf.settings ? perf.settings.cockpitMirror : null;
  const mirrorSize = mirrorCfg ? (mirrorCfg.enabled ? mirrorCfg.size : 0) : FALLBACK_TIER[stage.quality].mirror;
  reportProgress(83, 'Loading pit crew and cockpit');
  await yieldPaint();
  const firstCar = list.length > 0 && opts.cockpit !== false ? (list.find(c => c.isTeamPlayer) || list[0]) : null;
  const [crew, weather, safetyCar, sparks, sound, contact, cockpitLoaded] = await Promise.all([
    part('./pitcrew.js', m => m.createPitCrew(ctx)),
    part('../scenery/rain.js', m => { const w = m.createWeather(ctx); ctx.weatherState = w.state; return w; }),
    part('../scenery/safetycar.js', m => m.createSafetyCar(ctx)),
    part('../scenery/sparks.js', m => m.createSparks(ctx)),
    part('../audio.js', m => m.createBroadcastSound(ctx)),
    sunShadow ? Promise.resolve(null) : part('../scenery/contact.js', m => m.createContactShadows(ctx)),
    firstCar
      ? part('../drive/cockpit/index.js', m => m.createCockpit({
          car: firstCar.car,
          world: watchWorldProxy,
          renderer,
          scene,
          quality: buildQuality,
          env,
          mirrorSize,
        }))
      : Promise.resolve(null),
  ]);
  if (disposed) {
    if (cockpitLoaded) safe(() => cockpitLoaded.dispose());
    for (const p of [sound, sparks, safetyCar, weather, crew, contact, sight]) if (p) safe(() => p.dispose());
    for (const c of list) safe(() => c.car.dispose());
    stage.dispose();
    throw new Error('cancelled');
  }
  if (safetyCar && safetyCar.group) {
    safetyCar.group.name = 'safety-car';
    if (sunShadow && typeof sunShadow.addContactShadow === 'function') {
      sunShadow.addContactShadow(safetyCar.group, { yOffset: 0.016, scaleX: 1.02, scaleZ: 0.85 });
    }
  }
  const watchFx = createWatchFX({ scene, path, quality: buildQuality, isNight: initNight });

  // ---------------------------------------------------------------- shared real cockpit for onboard camera
  function hasVisibleDriverRig(ck, requireActive = false) {
    if (!ck || !ck.group || !ck.driver || !ck.driver.group) return false;
    if (ck.driver.group.visible === false) return false;
    if (requireActive && (!ck.group.visible || !ck.group.parent)) return false;
    let meshes = 0;
    let activeMeshes = 0;
    ck.driver.group.traverse(o => {
      if (!o || !o.isMesh) return;
      meshes++;
      if (requireActive) {
        let vis = true;
        for (let p = o; p && p !== ck.group; p = p.parent) {
          if (p.visible === false) { vis = false; break; }
        }
        if (vis) activeMeshes++;
      }
    });
    if (meshes <= 0) return false;
    return requireActive ? activeMeshes > 0 : true;
  }

  let cockpit = cockpitLoaded || null;
  let cockpitCar = null;
  let cockpitActive = false;
  let onboardDisabledReason = null;
  if (cockpit && firstCar) {
    if (cockpit.ready) {
      const [rdy] = await Promise.allSettled([cockpit.ready]);
      if (rdy && rdy.status === 'rejected') {
        console.warn('[race view] Cockpit driver ready rejected; disabling onboard camera', rdy.reason);
        safe(() => cockpit.dispose());
        cockpit = null;
        onboardDisabledReason = 'Onboard camera unavailable: cockpit driver failed to load';
      }
    }
    if (cockpit && !hasVisibleDriverRig(cockpit, false)) {
      console.warn('[race view] Cockpit missing driver rig; disabling onboard camera');
      safe(() => cockpit.dispose());
      cockpit = null;
      onboardDisabledReason = 'Onboard camera unavailable: cockpit driver rig missing';
    }
    if (cockpit) {
      if (lodMod && lodMod.budgetCockpitShadows) lodMod.budgetCockpitShadows(cockpit.group);
      cockpit.group.visible = false;
      cockpitCar = firstCar;
      if (mirrorSize === 0 && typeof cockpit.disableMirrors === 'function') {
        safe(() => cockpit.disableMirrors('tier-low'));
      }
      if (typeof cockpit.setMirrorBudget === 'function') safe(() => cockpit.setMirrorBudget(stage.mirrorBudget));
    }
  } else if (!cockpit) {
    onboardDisabledReason = opts.cockpit === false
      ? 'Onboard camera disabled (no cockpit driver loaded)'
      : 'Onboard camera unavailable: cockpit driver failed to load';
  }
  director.setOnboardAvailable(!!cockpit, onboardDisabledReason);

  let onboardBtnSynced = false;
  const syncedOnboardBtns = [];
  function syncOnboardButtons() {
    if (typeof document === 'undefined') return;
    const root = (container && container.parentElement) || document;
    const btns = root && root.querySelectorAll ? root.querySelectorAll('button[data-cam="onboard"]') : [];
    if (!btns || !btns.length) return;
    const avail = director.onboardAvailable && !!cockpit;
    const reason = director.onboardDisabledReason || onboardDisabledReason || 'Onboard camera unavailable: driver missing';
    for (let i = 0; i < btns.length; i++) {
      const btn = btns[i];
      if (!avail) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.title = reason;
        btn.dataset.disabledReason = reason;
        btn.style.opacity = '0.42';
        btn.style.cursor = 'not-allowed';
        if (!syncedOnboardBtns.includes(btn)) syncedOnboardBtns.push(btn);
      } else if (btn.disabled && btn.dataset.disabledReason) {
        btn.disabled = false;
        btn.removeAttribute('aria-disabled');
        btn.removeAttribute('title');
        delete btn.dataset.disabledReason;
        btn.style.opacity = '';
        btn.style.cursor = '';
      }
    }
    onboardBtnSynced = true;
  }
  syncOnboardButtons();
  undo.push(() => {
    for (let i = 0; i < syncedOnboardBtns.length; i++) {
      const btn = syncedOnboardBtns[i];
      if (!btn) continue;
      btn.disabled = false;
      btn.removeAttribute('aria-disabled');
      btn.removeAttribute('title');
      delete btn.dataset.disabledReason;
      btn.style.opacity = '';
      btn.style.cursor = '';
    }
    syncedOnboardBtns.length = 0;
  });

  if (disposed) {
    if (cockpit) safe(() => cockpit.dispose());
    safe(() => watchFx.dispose());
    for (const p of [sound, sparks, safetyCar, weather, crew, contact, sight]) if (p) safe(() => p.dispose());
    for (const c of list) safe(() => c.car.dispose());
    stage.dispose();
    throw new Error('cancelled');
  }

  function setLayerTree(root, layer) {
    if (!root) return;
    root.traverse(o => {
      if (!o.isMesh) return;
      if (layer === L_NEAR && (o.name === 'contact-shadow' || o.userData.worldOnly)) {
        o.layers.set(L_WORLD);
        return;
      }
      o.layers.set(layer);
    });
  }

  function setExteriorDriverHidden(carEntry, hidden) {
    if (!carEntry || !carEntry.car) return;
    const c = carEntry.car;
    if (typeof c.setCockpitActive === 'function') {
      c.setCockpitActive(hidden);
      return;
    }
    const hm = typeof c.helmet === 'function' ? c.helmet() : null;
    if (hm) hm.visible = !hidden;
    if (c.steering && c.steering.group) c.steering.group.visible = !hidden;
  }

  function detachCockpit() {
    if (!cockpit) return;
    if (cockpitCar) {
      setLayerTree(cockpitCar.car.group, L_WORLD);
      setExteriorDriverHidden(cockpitCar, false);
    }
    cockpit.group.visible = false;
    cockpit.setView('chase');
    cockpitActive = false;
    cockpitDownClamp.value = 0.0;
  }

  function attachCockpitTo(carEntry) {
    if (!cockpit || !carEntry || !hasVisibleDriverRig(cockpit, false)) {
      if (cockpitActive) detachCockpit();
      director.setOnboardAvailable(false, 'Onboard camera unavailable: cockpit driver missing');
      onboardBtnSynced = false;
      syncOnboardButtons();
      return false;
    }
    if (cockpitCar && cockpitCar !== carEntry) {
      setLayerTree(cockpitCar.car.group, L_WORLD);
      setExteriorDriverHidden(cockpitCar, false);
    }
    const targetParent = carEntry.car.chassis || carEntry.car.group;
    if (cockpitCar !== carEntry || cockpit.group.parent !== targetParent) {
      if (typeof cockpit.attach === 'function') {
        safe(() => cockpit.attach(carEntry.car, { team: carEntry.team, driver: carEntry.driver }));
      } else {
        targetParent.add(cockpit.group);
        const steerNode = cockpit.group.getObjectByName('drive-steer');
        if (steerNode && carEntry.car.steering && carEntry.car.steering.pos) {
          steerNode.position.fromArray(carEntry.car.steering.pos);
        }
      }
      cockpitCar = carEntry;
    }
    // Cockpit onboard forces LOD0 on the attached car
    if (carEntry.lod !== 0) {
      carEntry.lod = 0;
      carEntry.car.setLOD(0);
    }
    cockpit.group.visible = true;
    cockpit.setView('cockpit');
    if (!hasVisibleDriverRig(cockpit, true)) {
      detachCockpit();
      director.setOnboardAvailable(false, 'Onboard camera unavailable: cockpit driver not visible');
      onboardBtnSynced = false;
      syncOnboardButtons();
      return false;
    }
    setExteriorDriverHidden(carEntry, true);
    setLayerTree(carEntry.car.group, L_NEAR);
    setLayerTree(cockpit.group, L_NEAR);
    cockpitActive = true;
    cockpitDownClamp.value = 1.0;
    return true;
  }

  // Two-pass near/world render ONLY when the real cockpit onboard camera is active; leaves TV/chase/heli/pit
  // camera frustum and director safe-area view offset completely untouched.
  post.draw = (sc, cam) => {
    if (post.setCarMask) post.setCarMask({ nearPassMode: cockpitActive });
    if (!cockpitActive) {
      renderer.render(sc, cam);
      return;
    }
    const near0 = cam.near, far0 = cam.far, fog0 = sc.fog;
    const ac = renderer.autoClear, sh = renderer.shadowMap.autoUpdate;
    cam.layers.set(L_WORLD);
    if (cam.near !== 0.5 || cam.far !== 9000) {
      cam.near = 0.5;
      cam.far = 9000;
      cam.updateProjectionMatrix();
    }
    renderer.render(sc, cam);
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.clearDepth();
    sc.fog = null;
    cam.layers.set(L_NEAR);
    cam.near = 0.03;
    cam.far = 60;
    cam.updateProjectionMatrix();
    renderer.render(sc, cam);
    sc.fog = fog0;
    cam.layers.set(L_WORLD);
    cam.near = near0;
    cam.far = far0;
    cam.updateProjectionMatrix();
    renderer.autoClear = ac;
    renderer.shadowMap.autoUpdate = sh;
  };

  // Dynamic carProbe envMap binding for the currently focused car (zero shader recompile because scene.environment
  // and carProbe.envMap are both CubeUV PMREM textures)
  let probeCar = null;
  function syncProbeTarget(carEntry) {
    if (!carProbe || !carEntry) return;
    if (probeCar === carEntry) return;
    if (probeCar && probeCar.car && probeCar.car.group) {
      probeCar.car.group.traverse(o => {
        if (!o.isMesh || !o.material || o.name === 'MirrorGlass_L' || o.name === 'MirrorGlass_R') return;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        for (let i = 0; i < ms.length; i++) {
          if (ms[i] && 'envMap' in ms[i] && ms[i].envMap === carProbe.envMap) ms[i].envMap = null;
        }
      });
    }
    probeCar = carEntry;
    safe(() => carProbe.applyTo(carEntry.car.group));
  }

  let focusEntry = list[0] || null;
  stage.bindActors({
    cars: list,
    weather,
    cockpit,
    sparks,
    contact,
    crew,
    watchFx,
    safetyCar,
    getFocusCar: () => focusEntry,
    isCockpitView: () => cockpitActive,
    getCamName: () => (director.shot ? director.shot.type : director.camera),
    onTierChange: (q) => {
      syncLodConfig();
      if (safetyCar && typeof safetyCar.setQuality === 'function') safe(() => safetyCar.setQuality(q));
      for (const c of list) c.lod = -1;
    },
    onResize: () => director.resized(),
  });
  stage.lightLayers();

  // ---------------------------------------------------------------- snapshot ingestion & C1 Hermite playback
  let lastT = null, simClock = 0, renderClock = 0, renderRate = 1, hitchMul = 1, snapStepEma = 0.1, speed = 1, paused = false, snapRef = null, frameN = 0;
  const histOut = { s: 0, d: 0, v: 0, latVel: 0, acc: 0, inPit: false, out: false };
  const histTapOut = { s: 0, d: 0, v: 0, latVel: 0, acc: 0, inPit: false, out: false };
  let wetNow = opts.rain0 ? 0.5 : 0, rainNow = opts.rain0 || 0, lineNow = 0;
  let lastFocusId = null;
  const info = { phase: 'grid', lights: 0, speed: 1, paused: false, lap: 0, totalLaps: 0, events: null, timed: false, safetyCar: null, flag: 'green', order: 'free' };

  const separator = createCarSeparator(path);
  const scProbe = { visible: false, s: 0, d: 0, x: 0, z: 0, h: 0 };

  function makeCrashDamageState(c) {
    return buildCrashDamageState(c);
  }

  function syncContactDamageObj(c, dmg) {
    if (dmg <= 0.05) return null;
    if (!c.contactDamageObj) {
      const xSign = (c.d || 0) >= 0 ? 1 : -1;
      c.damageSeq = (c.damageSeq || 0) + 1;
      c.contactDamageObj = {
        version: c.damageSeq,
        overall: dmg,
        frontWing: dmg,
        rearWing: dmg * 0.25,
        sidepod: dmg * 0.72,
        floor: dmg * 0.4,
        parts: { front: dmg, rear: dmg * 0.25, body: dmg * 0.72, floor: dmg * 0.4, wheels: [0, 0, 0, 0] },
        spots: [
          { x: xSign * 0.24, y: 0.34, z: 2.28, radius: 0.36 + dmg * 0.26, depth: dmg * 0.85, scuff: 0.45 + dmg * 0.52, kind: 3 },
          { x: xSign * 0.66, y: 0.42, z: 0.42, radius: 0.36 + dmg * 0.24, depth: dmg * 0.72, scuff: 0.45 + dmg * 0.50, kind: 3 },
        ],
        wingState: { frontDroop: dmg > 0.3 ? (dmg - 0.3) * 0.35 : 0, frontTilt: 0, rearDroop: 0, rearTilt: 0 },
      };
      c.lastContactDmg = dmg;
      return c.contactDamageObj;
    }
    if (Math.abs(dmg - c.lastContactDmg) > 0.04) {
      const o = c.contactDamageObj;
      c.damageSeq = (c.damageSeq || o.version || 0) + 1;
      o.version = c.damageSeq;
      o.overall = dmg;
      o.frontWing = dmg;
      o.rearWing = dmg * 0.25;
      o.sidepod = dmg * 0.72;
      o.floor = dmg * 0.4;
      o.parts.front = dmg;
      o.parts.rear = dmg * 0.25;
      o.parts.body = dmg * 0.72;
      o.parts.floor = dmg * 0.4;
      o.spots[0].radius = 0.34 + dmg * 0.26;
      o.spots[0].depth = dmg * 0.85;
      o.spots[0].scuff = 0.40 + dmg * 0.55;
      o.spots[1].radius = 0.34 + dmg * 0.24;
      o.spots[1].depth = dmg * 0.70;
      o.spots[1].scuff = 0.42 + dmg * 0.52;
      o.wingState.frontDroop = dmg > 0.3 ? (dmg - 0.3) * 0.35 : 0;
      c.lastContactDmg = dmg;
    }
    return c.contactDamageObj;
  }

  function ingest(snap) {
    snapRef = snap;
    speed = snap.speed == null ? 1 : snap.speed;
    paused = !!snap.paused;
    info.phase = snap.phase || 'racing';
    info.lights = snap.lights || 0;
    info.speed = speed;
    info.paused = paused;
    info.lap = snap.lap || 0;
    info.totalLaps = snap.totalLaps || 0;
    info.events = snap.events || null;
    info.flag = snap.flag || (snap.sc && snap.sc.out ? snap.sc.type : (info.phase === 'finished' ? 'chequered' : 'green'));
    info.order = snap.order || 'free';
    info.timed = !!(snap.cars && snap.cars[0] && snap.cars[0].q);
    const t = snap.t || 0;
    const fresh = lastT === null || t !== lastT;
    const dtSnap = (lastT !== null && t > lastT) ? (t - lastT) : 0;
    const jump = fresh && (lastT === null || t < lastT - 1e-4 || Math.abs(t - renderClock) > Math.max(2.0, 0.75 * speed));
    if (fresh) {
      if (!jump && dtSnap > 0.01 && dtSnap < 1.5) snapStepEma += (dtSnap - snapStepEma) * 0.25;
      lastT = t;
      if (jump) {
        renderClock = t;
        simClock = t;
      }
    }
    for (const sc of snap.cars || []) {
      const c = byId.get(sc.driverId);
      if (!c) continue;
      if (fresh || !c.init) {
        c.ts = sc.s; c.td = sc.d || 0; c.tv = sc.v || 0; c.tt = t; c.fresh = true;
        c.brakeIn = typeof sc.brake === 'boolean' ? (sc.brake ? 1 : 0) : (typeof sc.brake === 'number' ? clamp(sc.brake, 0, 1) : null);
      }
      const prevPos = c.pos;
      c.pos = sc.pos; c.interval = sc.interval; c.gap = sc.gap || 0;
      c.inPit = !!sc.inPit; c.pitPhase = sc.pitPhase || null; c.pit = sc.pit || null;
      c.box = !!sc.box; c.penalty = sc.penalty || 0;
      const wasOut = c.out;
      c.out = !!sc.out;
      if (!c.out && Number.isFinite(sc.pos)) c.incidentPrePos = sc.pos;
      else if (c.out && !wasOut && Number.isFinite(prevPos)) c.incidentPrePos = prevPos;
      c.reason = sc.reason || (c.out ? (c.reason || 'Mechanical') : null);
      // A running car is never hidden; only retired cars may be cleared once out
      c.hidden = !!(sc.hidden && c.out);
      c.finished = !!sc.finished;
      c.lapsDown = sc.lapsDown || 0;
      c.contactWith = sc.contactWith || null;
      if (sc.tyre) {
        if (sc.tyre.compound) c.compound = sc.tyre.compound;
        if (sc.tyre.wear != null) c.wear = clamp(sc.tyre.wear, 0, 1);
        if (sc.tyre.temp != null) c.tyreTemp = normalizeTyreTempC(sc.tyre.temp);
      }
      c.aero = sc.aero || 'corner';
      c.lap = sc.lap || 0;
      c.om = !!sc.om;
      c.attacking = sc.attacking || null;
      c.pace = sc.pace || 'normal';
      c.energy = sc.energy || 'neutral';
      c.instr = sc.instr || null;
      if (sc.battery != null) c.battery = clamp(sc.battery, 0, 1);
      if (sc.fuel != null) c.fuel = sc.fuel;
      c.damage = sc.damage != null ? clamp(sc.damage, 0, 1) : 0;
      c.damageState = (sc.damageState && typeof sc.damageState === 'object') ? sc.damageState : null;
      if (sc.isPlayer != null) {
        c.isTeamPlayer = !!sc.isPlayer || playerIds.has(c.id);
        c.isPlayer = c.isTeamPlayer;
      }
      c.timed = !!sc.q;
      c.garage = !!(sc.q && sc.q.state === 'garage' && sc.inPit);
      c.pitGo = typeof sc.pitGo === 'number' ? sc.pitGo : null;
      if (c.out && !wasOut) {
        c.crashT = 0;
        const isCrash = CRASH_REASONS.has(c.reason) || c.damage >= 0.45;
        c.smokeKind = isCrash ? 'crash' : 'mech';
        c.synthDamage = isCrash ? makeCrashDamageState(c) : null;
        c.debrisStage = 0;
      } else if (!c.out) {
        c.crashT = 0; c.crashYaw = 0; c.crashPitch = 0; c.crashRoll = 0; c.smokeKind = null;
        c.synthDamage = null; c.debrisStage = 0;
      }
      if (c.out && c.hidden) {
        safe(() => watchFx.clearDebrisFor(c.id));
      }
      if (jump || !c.init) {
        const s0 = path.wrap(c.ts), d0 = c.td, v0 = c.tv;
        resetCarHistory(c, t, s0, d0, v0, c.inPit, c.out);
        c.simS = s0; c.simD = d0; c.prevSimD = d0; c.simDVelSim = 0;
        c.corrMin = NaN; c.corrMax = NaN; c.prevInPitCorr = !!c.inPit;
        c.inPitNow = !!c.inPit; c.outNow = !!c.out;
        c.sepS = 0; c.sepD = 0; c.sepSVel = 0; c.sepDVel = 0;
        c.sepDDir = 0; c.sepDQuiet = 10; c.sepSDir = 0; c.sepSQuiet = 10;
        c.lastPushDAge = 10; c.lastPushSAge = 10; c._sepSeen = false;
        c.s = s0; c.d = d0; c.v = v0; c.latVel = 0; c.acc = 0; c.yaw = 0;
        c.roadK = null; c.wallVel = c.wallD = c.steer = 0;
        c.vx = 0; c.vy = 0; c.vz = 0;
        springSet(c.yawS, 0);
        springSet(c.accS, 0);
        c.init = true; c.gar = c.garage ? 1 : 0; c.gm = null; c.gf = null;
        if (c.out && !c.hidden && (CRASH_REASONS.has(c.reason) || c.damage >= 0.45)) {
          c.smokeKind = 'crash';
          if (!c.synthDamage) c.synthDamage = makeCrashDamageState(c);
          if (c.v < 1) {
            const side = c.d >= 0 ? 1 : -1;
            c.crashYaw = side * (0.30 + 0.24 * c.crashSeed);
            c.crashRoll = -side * 0.04;
            c.crashPitch = 0.03;
          }
        }
      } else if (fresh) {
        pushCarHistory(c, t, path.wrap(c.ts), c.td, c.tv, c.inPit, c.out);
      }
    }
  }

  function moveCars(dt) {
    const wallDt = clamp(dt, 0, 0.05);
    const dts = paused ? 0 : wallDt * speed;
    if (dts > 0 && lastT !== null) {
      const hasHist = list.length > 0 && list[0].histLen >= 2;
      if (!hasHist) {
        renderClock = lastT;
        renderRate = 1.0;
        hitchMul = 1.0;
      } else {
        // Smooth-rate deadband phase-lock with >= 0.34 s lookahead cushion so the 7-tap zero-phase Gaussian
        // lateral smoother always has symmetric past + future knots inside c.hist without frame-rate jumps.
        const snapStep = Math.max(0.1, snapStepEma);
        const lagLo = Math.min(0.62, Math.max(0.34, snapStep * 3.2) + 0.05 * speed);
        const lagHi = lagLo + Math.max(0.30, snapStep * 2.5) + 0.08 * speed;
        const lag = lastT - renderClock;
        let targetRate = 1.0;
        if (lag < lagLo) targetRate = clamp(1.0 - (lagLo - lag) * 0.65, 0.85, 1.0);
        else if (lag > lagHi) {
          const maxCatch = speed >= 3 ? (lag > lagHi + 4.0 ? 1.015 : 1.003) : (lag > lagHi + 2.5 ? 1.06 : 1.015);
          targetRate = clamp(1.0 + (lag - lagHi) * 0.15, 1.0, maxCatch);
        }
        renderRate += (targetRate - renderRate) * Math.min(1, wallDt * 3.0);
        // At 4x+, slightly damp sim-time advance on multi-frame browser hitches (dt > 22 ms) and recover smoothly
        // so high corner-exit acceleration (a_rend = speed^2 * a_sim) cannot outrun the previous-frame speed estimate.
        const hitchTgt = (speed >= 3 && wallDt > 0.022) ? clamp(1.0 - (wallDt - 0.022) * 0.95, 0.972, 1.0) : 1.0;
        if (hitchTgt < hitchMul) hitchMul = hitchTgt;
        else hitchMul = Math.min(1.0, hitchMul + wallDt * 0.25);
        renderClock += dts * renderRate * hitchMul;
        if (renderClock > lastT + 0.10) renderClock = lastT + 0.10;
      }
      simClock = renderClock;
    }

    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const inPitStop = !!(c.inPit && c.pitPhase === 'stop' && c.pit && c.pit.dur > 0 && c.tv < 0.2);
      let accTarget = 0;
      if (inPitStop && c.histLen <= 1) {
        c.v = 0;
        c.latVel = 0;
        c.simS = path.wrap(c.ts);
        c.simD = c.td;
        c.prevSimD = c.simD;
        c.simDVelSim = 0;
        c.corrMin = NaN;
        c.corrMax = NaN;
        c.prevInPitCorr = !!c.inPit;
        c.inPitNow = !!c.inPit;
        c.outNow = !!c.out;
      } else if (c.histLen > 0 && evalCarHistory(c, renderClock, path, histOut)) {
        c.simS = histOut.s;
        c.v = histOut.v;
        accTarget = histOut.acc;
        const inPitNow = !!histOut.inPit;
        const outNow = !!(histOut.out || c.out);
        c.inPitNow = inPitNow;
        c.outNow = outNow;

        // Zero-phase 7-tap Gaussian lateral smoother over c.hist: eliminates 10 Hz sim V-corners
        // with zero corner lag while staying strictly inside [oldestT, newestT].
        const rawSm = dts > 0 && info.phase !== 'grid'
          ? sampleCarMotion(c, renderClock, path, histOut, histTapOut, A) : histOut.d;

        // Smooth C1 physical wall-keeping corridor with forward pit-wall / barrier lookahead
        if (!outNow && dts > 0 && info.phase !== 'grid') {
          c.simD = applySmoothWallCorridor(path, c, histOut.s, rawSm, histOut.v, inPitNow, c.inPit, Math.max(wallDt, dts), simBndTmp, simBndFwd, simEdgeTmp);
        } else {
          c.simD = rawSm;
          c.corrMin = NaN;
          c.corrMax = NaN;
        }

        c.simDVelSim = (dts > 0 && wallDt > 1e-4) ? clamp((c.simD - c.prevSimD) / Math.max(1e-4, dts), -16, 16) : 0;
        if (dts > 0) {
          const wall = c.simD - rawSm;
          c.wallVel = clamp((wall - c.wallD) / dts, -2, 2);
          c.wallD = wall;
        }
        c.prevSimD = c.simD;
        c.latVel = histOut.latVel;
      } else {
        c.latVel = 0;
        c.simDVelSim = 0;
      }
      if (dts > 0) {
        c.acc = springStep(c.accS, accTarget, 8.0, dt);
        if (c.gm || (c.garage ? c.gar < 1 : c.gar > 0)) garageMove(c, dts);
        // Staged crash settle: smoothly yaw and sag stopped crashed cars off-line (no fake physics)
        if (c.out && !c.hidden) {
          c.crashT += dts;
          if (c.smokeKind === 'crash') {
            const side = c.simD >= 0 ? 1 : -1;
            const settle = clamp(1 - c.v / 20, 0, 1);
            const targetYaw = side * (0.28 + 0.24 * c.crashSeed) * settle;
            const targetRoll = -side * 0.035 * settle;
            const targetPitch = 0.025 * settle;
            const kc = 1 - Math.exp(-3.5 * dts);
            c.crashYaw += (targetYaw - c.crashYaw) * kc;
            c.crashRoll += (targetRoll - c.crashRoll) * kc;
            c.crashPitch += (targetPitch - c.crashPitch) * kc;
          }
        }
      }
    }

    // Sync live safety car pose (if deployed and visible) into solid OBB separator
    const scGrp = safetyCar && safetyCar.group;
    const scSt = safetyCar && safetyCar.state;
    if (scGrp && scGrp.visible && scSt) {
      scProbe.visible = true;
      scProbe.s = scSt.s || 0;
      scProbe.d = scSt.d || 0;
      scProbe.v = scSt.v != null ? scSt.v : 30;
      scProbe.x = scSt.x != null ? scSt.x : scGrp.position.x;
      scProbe.z = scSt.z != null ? scSt.z : scGrp.position.z;
      scProbe.h = scSt.h != null ? scSt.h : scGrp.rotation.y;
    } else {
      scProbe.visible = false;
    }
    const scWaiting = !!(snapRef && snapRef.sc && snapRef.sc.waiting);

    // Smooth, critically-damped, lateral-first OBB separation pass (zero allocations)
    separator.step(list, dt, {
      dts,
      paused,
      phase: info.phase,
      sc: scProbe.visible ? scProbe : null,
      scWaiting,
    });

    const simRate = paused ? 0 : speed;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      place(c, simRate);
      if (c.out && !c.hidden && c.smokeKind === 'crash' && c.init) {
        if (!c.debrisStage) {
          c.debrisStage = 1;
          safe(() => watchFx.spawnDebris(c.id, c.x, c.y, c.z, c.h, c.team && c.team.color, c.idx + 1));
        } else if (c.debrisStage === 1 && c.v < 2.5) {
          // Scatter broken front-wing & carbon pieces right around the resting nose and tarmac verge
          c.debrisStage = 2;
          const nx = c.x + Math.sin(c.h) * 1.4, nz = c.z + Math.cos(c.h) * 1.4;
          const pt = path.at(path.wrap(c.s || 0), A);
          const side = (c.d || 0) >= 0 ? 1 : -1;
          safe(() => watchFx.spawnDebris(c.id, nx, c.y, nz, c.h, c.team && c.team.color, c.idx + 37, {
            compact: true,
            tarmacX: -(pt.nx || 0) * side,
            tarmacZ: -(pt.nz || 0) * side,
          }));
        }
      }
    }

    // Record exact post-place rendered OBB overlap stats for test hook & telemetry
    separator.measure(list, scProbe.visible ? scProbe : null, simClock);
  }

  // Reusable zero-GC car state and cockpit telemetry objects
  const carState = {
    steer: 0, speed: 0, signedSpeed: 0, throttle: 0, brake: 0, aero: 'corner',
    compound: 'M', tyreWear: 0, tyreFlatSpot: null, pitVisual: null,
    gear: 1, flash: false, rainLight: false, wet: 0, rain: 0, damage: 0,
    simSpeed: 1, paused: false,
  };
  const ckTemps = [92, 92, 92, 92];
  const ckWears = [0, 0, 0, 0];
  const ckBody = {
    steerAngle: 0, speed: 0, gear: 1, reverse: false, rpm: 6000, aero: 'corner',
    ers: 0.7, overtakeActive: false,
    tyres: { compound: 'M', temp: ckTemps, wear: ckWears },
    fuelKg: 100, limiter: false, offTrack: false, throttle: 0, brake: 0, ax: 0, ay: 0,
  };
  const ckTiming = { lap: 0, totalLaps: 0, pos: 1, cur: 0, last: null, best: null, delta: null, valid: true };
  const ckWorld = { phase: 'grid', mode: 'race', timing: ckTiming };
  const ckState = { body: ckBody, world: ckWorld, wet: 0, rain: 0 };

  function dressCars(dt) {
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    const pc = perf ? perf.settings.carLod : null;
    const lm = perf && perf.governor.effective && perf.governor.effective.lodMul || 1;
    const farDist = perf ? (perf.settings.drawDistance || (pc && pc.far) || 1500) : FALLBACK_TIER[stage.quality].far;
    const lensRaw = Math.tan(camera.fov * Math.PI / 360) / 0.4;
    const isLongLens = camera.fov < 35;
    // Keep telephoto TV cars in LOD0/LOD1 so hero and nearby pack cars keep real cast sun shadows without pulling the whole grid to LOD0
    const lens = isLongLens ? Math.max(lensRaw, 0.56) : lensRaw;
    const teleLodMul = isLongLens ? clamp(camera.fov / 24, 0.78, 1) : 1;
    const shot = director.shot;
    const onId = shot && shot.onboard ? shot.subject : null;
    const subjId = shot ? shot.subject : null;
    const shadowsEnabled = renderer.shadowMap.enabled && (!sun || sun.castShadow) && opts.casters !== 'track' && opts.casters !== 'none';

    if (lodMgr) {
      // Promote only the active camera subject (onboard or close hero) as LOD0 hero so offscreen player cars cull cleanly
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        let hero = c.id === onId;
        if (!hero && c.id === subjId) {
          const eff = Math.hypot(c.x - cx, c.y - cy, c.z - cz) * lens;
          hero = eff < (pc ? Math.max(pc.lod0 * 1.6, 42) : 42);
        }
        c.isPlayer = hero;
      }
      lodUpdateOpts.fovScale = lens;
      lodUpdateOpts.shadowFocus = subjectPos;
      lodUpdateOpts.tunnelAt = tunnelAt;
      lodUpdateOpts.shadowsEnabled = shadowsEnabled;
      lodUpdateOpts.lodMul = lm * teleLodMul;
      lodUpdateOpts.maxFar = farDist * 4;
      lodMgr.update(list, cx, cy, cz, lodUpdateOpts);
      for (let i = 0; i < list.length; i++) list[i].isPlayer = list[i].isTeamPlayer;
    } else {
      const T = FALLBACK_TIER[stage.quality];
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const g = c.car.group;
        if (c.hidden) { g.visible = false; continue; }
        const dist = Math.hypot(c.x - cx, c.y - cy, c.z - cz), eff = dist * lens;
        const vis = eff < T.far * 4 && dist < 4500;
        g.visible = vis;
        if (!vis) continue;
        const lod = c.id === onId || eff < T.lod0 || (c.id === subjId && eff < 60) ? 0 : eff < T.lod1 ? 1 : 2;
        if (lod !== c.lod) { c.lod = lod; c.car.setLOD(lod); }
        if (tunnelAt) {
          const on = !tunnelAt(c.s) && shadowsEnabled;
          if (on !== c.sunOn) { c.sunOn = on; c.car.setSunShadow(on); }
        }
      }
    }

    const carDt = paused ? 0 : Math.min(dt * Math.min(speed, 8), 0.25);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const g = c.car.group;
      if (!g.visible) continue;
      const eff = Math.hypot(c.x - cx, c.y - cy, c.z - cz) * lens;
      if (c.gm) {
        // out of or into its garage: the wheels show the arc it is on
        c.steer = carDt > 0 ? c.steer + ((c.gm.steer || 0) - c.steer) * (1 - Math.exp(-9.5 * Math.min(carDt, 0.12))) : (c.gm.steer || 0);
      } else if (c.pitPose && c.pitPose.on) {
        // in the pit lane the front wheels show the turn the car is making
        const want = clamp(c.pitPose.steer || 0, -PM.CAR.lock, PM.CAR.lock);
        c.steer = carDt > 0 ? c.steer + (want - c.steer) * (1 - Math.exp(-9.5 * Math.min(carDt, 0.12))) : want;
      } else if (!paused) c.steer = resolveCarSteer({
        roadK: c.roadK,
        speed: c.v,
        k: c.v > 2 ? c.k : 0,
        d: c.d,
        prevSteer: c.steer,
        dt: carDt,
        wheelbase: WB,
      });
      const decelBrake = clamp(-c.acc / 34, 0, 1);
      const liftCoast = !!(c.instr && c.instr.liftCoast);
      const brake = c.brakeIn != null
        ? (c.brakeIn > 0.5 ? Math.max(0.55, decelBrake) : (liftCoast ? 0 : decelBrake * 0.45))
        : (liftCoast && decelBrake < 0.35 ? 0 : decelBrake);
      c.brake = clamp(brake, 0, 1);
      const coasting = liftCoast && c.acc < -1.5 && c.brake < 0.2;
      c.throttle = (c.out || coasting) ? 0 : clamp(c.acc / 9 + (c.v > 20 && c.acc > -1 ? 0.6 : 0), 0, 1);
      const ps = crew && c.inPit ? crew.carState(c) : null;
      if (ps) {
        if (ps.lift) g.position.y = c.y + ps.lift;
        if (ps.pitch) g.rotation.x += ps.pitch;
      }
      const pv = ps && ps.pitVisual ? ps.pitVisual : null;
      const comp = (pv && pv.overrideTyres && pv.displayCompound) || (ps && ps.compound) || c.compound;
      const wear = (pv && pv.overrideTyres && pv.displayWear != null) ? pv.displayWear : c.wear;
      const dmg = c.out && c.smokeKind === 'crash' ? Math.max(c.damage, 0.78) : c.damage;
      const gr = synthGearRpm(c.v, c.inPit, c.out, c.gear, c);
      const speedNow = c.gm ? Math.abs(c.gm.v) : (c.out && c.v < 0.5 ? 0 : c.v);
      // Rear ERS harvest / derate / pit-limiter flashing light (distinct from steady wet rain light)
      const harvesting = !c.out && !c.inPit && speedNow > 25 && (
        c.energy === 'harvest' ||
        (c.battery < 0.08 && speedNow > 55) ||
        (coasting && c.battery < 0.95)
      );
      const pitLim = !!(c.inPit && speedNow > 1);

      carState.steer = c.steer;
      carState.speed = speedNow;
      carState.signedSpeed = c.gm ? c.gm.v : speedNow;
      carState.throttle = c.throttle;
      carState.brake = c.brake;
      carState.aero = c.aero;
      carState.compound = comp;
      carState.tyreWear = wear;
      carState.tyreFlatSpot = (pv && pv.displayFlatSpot) || null;
      carState.pitVisual = pv;
      carState.gear = gr.gear;
      carState.flash = harvesting || pitLim;
      carState.rainLight = wetNow > 0.25 || pitLim || harvesting;
      carState.wet = wetNow;
      carState.rain = rainNow;
      const dmgObj = c.damageState || c.synthDamage || syncContactDamageObj(c, dmg);
      carState.damage = dmgObj;
      carState.simSpeed = speed;
      carState.paused = paused;
      c.car.setState(carState);
      const dmgVer = dmgObj && typeof dmgObj.version === 'number' ? dmgObj.version : -1;
      const dmgChanged = dmgObj !== c.lastDamage || dmgVer !== c.lastDamageVer;
      if (dmgChanged && typeof c.car.setDamage === 'function') c.car.setDamage(dmgObj || null);
      if (eff < 420 || comp !== c.lastComp || dmgChanged) {
        c.lastComp = comp;
        c.lastDamage = dmgObj;
        c.lastDamageVer = dmgVer;
        c.car.update(carDt);
        // Critically damp chassis pitch/roll in real frame time so onboard cameras never step on alternating dt/hitches
        const ch = c.car.chassis;
        if (ch && ch.rotation) {
          if (!c.pitchS) {
            c.pitchS = { x: ch.rotation.x, v: 0 };
            c.rollS = { x: ch.rotation.z, v: 0 };
          } else if (dt > 0) {
            ch.rotation.x = springStep(c.pitchS, ch.rotation.x, 7.0, dt);
            ch.rotation.z = springStep(c.rollS, ch.rotation.z, 7.0, dt);
          } else {
            ch.rotation.x = springSet(c.pitchS, ch.rotation.x);
            ch.rotation.z = springSet(c.rollS, ch.rotation.z);
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------- frame loop
  const subjectPos = new THREE.Vector3();
  const stat = { cut: 0, stepped: 0 };
  let emaDt = 1 / 60, lastNow = 0, slowT = 0, fastT = 0, prScale = 1, picked = null;
  let autoTier = !(opts.quality === 'phone' || opts.quality === 'low' || opts.quality === 'med' || opts.quality === 'high' || opts.quality === 'ultra');
  let warmupReport = null;
  let lastDt = 1 / 60;
  const probeUpdateOpts = { dt: 1 / 60, syncMatrix: false };
  const frameMeta = { calls: 0, triangles: 0, quality: '', renderScale: 1, pixelRatio: 1, size: [0, 0], camera: '', worldTime: 0, paused: false, lods: [0, 0, 0, 0] };

  function update(snapshot, dtReal) {
    if (disposed) return;
    const dt = clamp(dtReal == null ? 1 / 60 : dtReal, 0, 0.1);
    lastDt = dt;
    const simDt = paused ? 0 : Math.min(dt * speed, 0.12);
    const slowSimDt = paused ? 0 : Math.min(dt * Math.min(speed, 4), 0.1);
    frameN++;
    if (perf) {
      stage.perfLive = !view.fixedResolution;
      perf.meter.beginFrame();
    }
    if (snapshot) ingest(snapshot);

    const w = snapshot && snapshot.weather;
    rainNow = w ? clamp(w.rain || 0, 0, 1) : (opts.rain0 || 0);
    wetNow = w ? clamp(Math.max(w.wetness || 0, rainNow * 0.5), 0, 1) : (opts.rain0 ? 0.5 : 0);
    lineNow = w && w.line != null
      ? clamp(w.line, 0, 1)
      : (w && w.dryingLine != null
        ? clamp(w.dryingLine, 0, 1)
        : (weather && weather.state && weather.state.line != null ? weather.state.line : wetNow));
    watchWorldProxy.weather.rain = rainNow;
    watchWorldProxy.weather.wet = wetNow;
    watchWorldProxy.weather.line = lineNow;

    if (!onboardBtnSynced) syncOnboardButtons();

    // Update safety car before moveCars so its live OBB is solid to trailing cars in SC queues
    if (safetyCar) safe(() => safetyCar.update(dt, snapshot, { speed, paused }));
    const scg = safetyCar && safetyCar.group;
    info.safetyCar = scg && scg.visible ? scg.position : null;

    moveCars(dt);

    director.update(dt, info);
    if (director.cut) {
      stat.cut++;
      if (perf) perf.governor.notifyTransition('camera');
    }
    let shot = director.shot;
    // Strict owner rule: never render an onboard / cockpit shot unless the cockpit driver rig is loaded & visible
    if (shot && shot.onboard && (!director.onboardAvailable || !cockpit || !hasVisibleDriverRig(cockpit, false))) {
      if (cockpitActive) detachCockpit();
      director.setOnboardAvailable(false, 'Onboard camera unavailable: cockpit driver missing');
      onboardBtnSynced = false;
      syncOnboardButtons();
      director.update(0, info);
      shot = director.shot;
    }
    let subjCar = (shot && shot.subject && byId.get(shot.subject)) || byId.get(director.focusId) || list[0] || null;
    let f = subjCar;
    focusEntry = f;
    if (info.phase === 'grid' && list.length >= 2) {
      // Center sun shadow box over the front grid rows so every visible grid car casts crisp shadows
      const g0 = list[0], g1 = list[Math.min(3, list.length - 1)];
      subjectPos.set((g0.x + g1.x) * 0.5, (g0.y + g1.y) * 0.5, (g0.z + g1.z) * 0.5);
    } else if (f) {
      subjectPos.set(f.x, f.y, f.z);
    }

    // Real cockpit onboard attachment & live telemetry sync
    let wantCockpit = !!(cockpit && f && !f.hidden && shot && shot.onboard && shot.kind === 'cockpit');
    if (wantCockpit) {
      if (!cockpitActive || cockpitCar !== f) attachCockpitTo(f);
      if (!cockpitActive || cockpitCar !== f || !hasVisibleDriverRig(cockpit, true)) {
        if (cockpitActive) detachCockpit();
        director.setOnboardAvailable(false, 'Onboard camera unavailable: cockpit driver not visible');
        onboardBtnSynced = false;
        syncOnboardButtons();
        director.update(0, info);
        shot = director.shot;
        subjCar = (shot && shot.subject && byId.get(shot.subject)) || byId.get(director.focusId) || list[0] || null;
        f = subjCar;
        focusEntry = f;
        wantCockpit = false;
      }
    }
    if (wantCockpit) {
      const gr = synthGearRpm(f.v, f.inPit, f.out, f.gear, f);
      ckBody.steerAngle = f.steer;
      ckBody.speed = f.v;
      ckBody.gear = gr.gear;
      ckBody.reverse = false;
      ckBody.rpm = gr.rpm;
      ckBody.aero = f.aero;
      ckBody.ers = f.battery;
      ckBody.energy = f.energy === 'neutral' ? 'balanced' : f.energy;
      ckBody.pace = f.pace === 'normal' ? 'balanced' : f.pace;
      ckBody.overtakeActive = !!(f.om || f.energy === 'overtake');
      ckBody.tyres.compound = f.compound;
      const tT = normalizeTyreTempC(f.tyreTemp), tW = f.wear || 0;
      for (let k = 0; k < 4; k++) { ckTemps[k] = tT; ckWears[k] = tW; }
      ckBody.fuelKg = f.fuel;
      ckBody.limiter = !!(f.inPit && f.v > 0.5);
      ckBody.offTrack = !!f.out;
      ckBody.throttle = f.throttle;
      ckBody.brake = f.brake;
      ckBody.ax = f.acc;
      ckBody.ay = clamp(f.v * f.v * (f.roadK ?? f.k ?? 0), -45, 45);
      ckTiming.lap = Math.max(0, (f.lap || 1) - 1);
      ckTiming.totalLaps = info.totalLaps || 0;
      ckTiming.pos = f.pos || 1;
      ckTiming.cur = simClock;
      ckWorld.phase = info.phase;
      ckWorld.flag = info.flag;
      ckWorld.mode = info.timed ? 'trial' : 'race';
      ckState.wet = wetNow;
      ckState.rain = rainNow;
      safe(() => cockpit.update(slowSimDt, ckState));
    } else if (cockpitActive) {
      detachCockpit();
    }

    if (crew) safe(() => crew.update(dt, snapshot, { speed, paused, camera, simTime: simClock }));
    dressCars(dt);
    // Sync onboard camera pose AFTER dressCars() so eye/T-cam matches final frame-N chassis world matrix
    if (shot && shot.onboard) director.syncOnboard();
    camera.updateMatrixWorld(true);
    stage.syncStaticMatrices();

    // Grounding contact shadow patches when sunShadow is unavailable
    if (contact) {
      const ov = weather && weather.state ? (weather.state.overcast || 0) : rainNow * 0.7;
      safe(() => contact.update(Math.max(renderer.shadowMap.enabled && sun && sun.castShadow ? 0 : 1, stage.nightFactor(), ov)));
    }

    if (info.phase === 'grid' || info.lights) safe(() => track.setStartLights(info.lights | 0));
    else safe(() => track.setStartLights(0));
    safe(() => track.update(slowSimDt, camera));

    if (weather) safe(() => weather.update(dt, snapshot, { speed, paused, camera, shot, focus: f }));
    const visRain = weather && weather.state ? weather.state.rain : rainNow;
    const visWet = weather && weather.state ? weather.state.wet : wetNow;
    const visLine = weather && weather.state && weather.state.line != null ? weather.state.line : lineNow;
    const nightNow = stage.nightFactor();

    // Sim-time-keyed smoke plumes, tyre skid marks, crash debris, and trackside FIA LED marshal flag panels
    safe(() => watchFx.update(dt, {
      cars: list,
      speed,
      paused,
      camera,
      flag: info.flag,
      phase: info.phase,
      sc: snapRef && snapRef.sc || null,
    }));

    if (sparks) safe(() => sparks.update(dt, { speed, paused, camera }));

    // Sky, road, nature, props look layers keyed to simulation time (exact drive-stage signatures)
    if (sky) safe(() => sky.update(slowSimDt, camera));
    // Run sun shadow frustum update AFTER track.update() and sky.update() so env.update()'s 220m legacy sun push
    // never changes the projection after selecting shadow casters.
    stage.updateSunTarget(subjectPos);
    if (road) safe(() => road.update(slowSimDt, { camera, wet: visWet, rain: visRain, line: visLine, time: simClock, night: nightNow }));
    if (nature) safe(() => nature.update(slowSimDt, camera));
    if (props) safe(() => props.update(slowSimDt, camera));

    // Post-processing state: lens rain beads keyed to simulation time so they freeze on pause and run cleanly at 16x
    const lensDrops = shot && shot.onboard && visRain > 0.02
      ? clamp(visRain * 0.75 + visWet * 0.25, 0, 1)
      : (visRain > 0.15 ? clamp((visRain - 0.15) * 0.45, 0, 0.4) : 0);
    safe(() => {
      if (post.set) post.set({ drops: lensDrops, time: simClock });
      if (post.setSpeed) post.setSpeed(cockpitActive && f ? f.v : 0);
      if (post.setWet) post.setWet(Math.max(visWet, visLine, visRain * 0.5));
      if (post.setNight) post.setNight(nightNow);
    });

    // Dynamic reflection probe target follows focused car
    if (carProbe && f) {
      lastFocusId = f.id;
      syncProbeTarget(f);
    }

    if (sound) safe(() => sound.update(dt, snapshot, { speed, paused, camera, shot, focus: f, info, cut: director.cut }));

    // Fallback dynamic resolution when perf governor is disabled
    const now = performance.now();
    if (lastNow && !window.__skipRender) {
      const fdt = Math.min(0.25, (now - lastNow) / 1000);
      emaDt += (fdt - emaDt) * 0.05;
      if (!perf && !view.fixedResolution) {
        const floor = prScale > 0.75 ? 1 / 42 : 1 / 31;
        if (emaDt > floor) { slowT += fdt; fastT = 0; }
        else if (emaDt < 1 / 56) { fastT += fdt; slowT = 0; }
        else { slowT = 0; fastT = 0; }
        if (slowT > 2.5 && prScale > 0.5) { prScale = Math.max(0.5, prScale - 0.125); slowT = 0; stage.resize(); }
        else if (slowT > 4 && autoTier && stage.quality !== 'low') {
          slowT = 0; stat.stepped++;
          stage.applyTier(stage.quality === 'high' ? 'med' : 'low');
          prScale = 0.75; stage.resize();
        } else if (fastT > 14 && prScale < 1) { prScale = Math.min(1, prScale + 0.125); fastT = 0; stage.resize(); }
      }
    }
    lastNow = now;
    if (perf) perf.meter.markUpdateEnd();
  }

  function render() {
    if (disposed || window.__skipRender) return;
    if (perf) perf.meter.beginGpu();
    stage.mirrorPassOptsCockpit.frameIndex = frameN;
    stage.mirrorPassOptsRoad.frameIndex = frameN;
    stage.syncStaticMatrices();
    const prevMatrixAuto = scene.matrixWorldAutoUpdate;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld(true);
    scene.matrixWorldAutoUpdate = false;
    try {
      if (carProbe && focusEntry && (!perf || perf.governor.shouldUpdateProbe())) {
        probeUpdateOpts.dt = paused ? 0 : Math.min(lastDt * Math.min(speed, 4), 0.1);
        safe(() => carProbe.update(camera, focusEntry.car.group, probeUpdateOpts));
      }
      // stage.mirrorBudget is a shed level (0 = full quality), never an on/off switch; the tier decides on/off.
      if (cockpitActive && cockpit && cockpitCar && (!perf || perf.governor.shouldRunMirror('cockpit'))) {
        if (typeof cockpit.attach === 'function' && typeof cockpit.renderMirrors === 'function') {
          safe(() => cockpit.renderMirrors(renderer, scene, camera, stage.mirrorPassOptsCockpit));
        } else if (cockpit.tub && cockpit.tub.renderMirrors) {
          safe(() => cockpit.tub.renderMirrors(renderer, scene, camera, cockpitCar.car, stage.mirrorPassOptsCockpit));
        }
      }
      if (weather && weather.renderCover && wetNow > 0.01) {
        safe(() => weather.renderCover(renderer, scene, camera));
      }
      const isRoadWet = wetNow > 0.015;
      if (road && road.renderMirror && isRoadWet && (!perf || perf.governor.shouldRunMirror('road'))) {
        safe(() => road.renderMirror(renderer, scene, camera, stage.mirrorPassOptsRoad));
      } else if (road && road.disableMirror) {
        safe(() => road.disableMirror());
      }
      // Telephoto standoff fog compensation: keep clear-weather long-lens TV/grid cameras visually consistent with chase/onboard
      let fogShift = 0, prevFogNear = 0, prevFogFar = 0;
      if (!cockpitActive && scene.fog && 'near' in scene.fog && camera.fov < 35 && rainNow < 0.35 && focusEntry) {
        const distToFocus = Math.hypot(camera.position.x - focusEntry.x, camera.position.y - focusEntry.y, camera.position.z - focusEntry.z);
        fogShift = clamp(distToFocus - 24, 0, 280);
        if (fogShift > 2) {
          prevFogNear = scene.fog.near;
          prevFogFar = scene.fog.far;
          scene.fog.near = prevFogNear + fogShift;
          scene.fog.far = prevFogFar + fogShift * 1.45;
        }
      }
      try {
        post.render(scene, camera);
      } finally {
        if (fogShift > 2 && scene.fog && 'near' in scene.fog) {
          scene.fog.near = prevFogNear;
          scene.fog.far = prevFogFar;
        }
      }
    } finally {
      scene.matrixWorldAutoUpdate = prevMatrixAuto;
    }
    if (perf) {
      perf.meter.endGpu();
      const ls = lodMgr ? lodMgr.getStats() : { lod0: 0, lod1: 0, lod2: 0, lod3: 0 };
      frameMeta.calls = post.lastCalls || renderer.info.render.calls;
      frameMeta.triangles = post.lastTris || renderer.info.render.triangles;
      frameMeta.quality = perf.tier;
      frameMeta.renderScale = stage.renderScale;
      frameMeta.pixelRatio = size.pr;
      frameMeta.camera = director.shot ? director.shot.type : director.camera;
      frameMeta.worldTime = simClock;
      frameMeta.size[0] = size.w; frameMeta.size[1] = size.h;
      frameMeta.paused = paused;
      frameMeta.lods[0] = ls.lod0; frameMeta.lods[1] = ls.lod1; frameMeta.lods[2] = ls.lod2; frameMeta.lods[3] = ls.lod3;
      perf.meter.endFrame(frameMeta);
      if (stage.perfLive) perf.tickGovernor(lastDt, paused, typeof document !== 'undefined' && document.hidden);
    }
  }

  // ---------------------------------------------------------------- picking: tap a car to follow it
  const pickFns = [];
  const v3 = new THREE.Vector3();
  let downAt = null;
  const onDown = e => { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = e => {
    if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 12 || performance.now() - downAt.t > 600) {
      downAt = null; return;
    }
    downAt = null;
    camera.updateMatrixWorld();
    const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = Math.max(40, r.width * 0.04);
    for (const c of list) {
      if (c.hidden || !c.car.group.visible) continue;
      v3.set(c.x, c.y + 0.5, c.z).project(camera);
      if (v3.z > 1 || v3.z < -1) continue;
      const px = (v3.x * 0.5 + 0.5) * r.width, py = (0.5 - v3.y * 0.5) * r.height, d = Math.hypot(px - mx, py - my);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) {
      director.setFocus(best.id);
      for (const fn of pickFns) safe(fn, best.id);
    }
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  undo.push(() => { canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp); });

  const view = {
    path, track, renderer, scene, camera3d: camera, director, cars: list, post, perf, stage,
    fixedResolution: false,
    get camera() { return director.camera; },
    get focusId() { return director.focusId; },
    get lockedId() { return director.locked; },
    get shot() { return director.shot; },
    get quality() { return stage.quality; },
    get tier() { return stage.tier; },
    get onboardAvailable() { return !!(director.onboardAvailable && cockpit); },
    get onboardDisabledReason() { return director.onboardDisabledReason || onboardDisabledReason || null; },
    get cameras() { return (director.onboardAvailable && cockpit) ? CAMERA_MODES : CAMERA_MODES.filter(m => m !== 'onboard'); },
    update,
    render,
    resize: stage.resize,
    setFocus(id) { director.setFocus(id || null); },
    setCamera(name) {
      if (name === 'onboard' && (!director.onboardAvailable || !cockpit || !hasVisibleDriverRig(cockpit, false))) {
        director.setOnboardAvailable(false, onboardDisabledReason || 'Onboard camera unavailable: cockpit driver missing');
        onboardBtnSynced = false;
        syncOnboardButtons();
        return director.camera;
      }
      return director.setCamera(name);
    },
    setSafeArea(o) {
      if (o && (o.width != null || o.height != null)) {
        const w = Math.max(2, container.clientWidth || 2), h = Math.max(2, container.clientHeight || 2), x = +o.x || 0, y = +o.y || 0;
        const rw = o.width == null ? w - x : +o.width, rh = o.height == null ? h - y : +o.height;
        o = { left: x / w, top: y / h, right: 1 - (x + rw) / w, bottom: 1 - (y + rh) / h };
      }
      director.setSafeArea(o);
    },
    get safeArea() { return director.safeArea; },
    onPick(fn) {
      if (typeof fn === 'function') pickFns.push(fn);
      return () => { const i = pickFns.indexOf(fn); if (i >= 0) pickFns.splice(i, 1); };
    },
    setQuality(q) {
      autoTier = !(q === 'phone' || q === 'low' || q === 'med' || q === 'high' || q === 'ultra');
      return stage.setQuality(q);
    },
    setVolumes(v) { if (sound) safe(() => sound.setVolumes(v)); },
    getOverlapStats() { return separator.getStats(); },
    resetOverlapStats() { separator.resetStats(); },
    stats() {
      const r = renderer.info.render, m = renderer.info.memory;
      const lodCounts = [0, 1, 2].map(l => list.filter(c => c.car.group.visible && (l === 2 ? c.lod >= 2 : c.lod === l)).length);
      return {
        fps: perf && perf.meter ? Math.round(perf.meter.fps || (1 / emaDt)) : Math.round(1 / emaDt),
        frameMs: Math.round(emaDt * 10000) / 10,
        calls: post.lastCalls || r.calls,
        triangles: post.lastTris || r.triangles,
        geometries: m.geometries,
        textures: m.textures,
        quality: stage.quality,
        tier: stage.tier,
        built: buildQuality,
        stepped: stat.stepped,
        pixelRatio: Math.round(stage.pixelRatio() * 100) / 100,
        size: [size.w, size.h],
        cars: list.length,
        lods: lodCounts,
        camera: director.camera,
        shot: director.shot,
        cuts: stat.cut,
        cockpit: cockpitActive,
        onboardAvailable: !!(director.onboardAvailable && cockpit),
        onboardDisabledReason: director.onboardDisabledReason || onboardDisabledReason || null,
        crew: crew && crew.stats,
        weather: weather && { ...weather.stats, rain: weather.state.rain, wet: weather.state.wet },
        watchFx: watchFx.stats(),
        overlap: separator.getStats(),
        sparks: sparks && sparks.stats.sparks,
        trackCams: director.cams.length,
        survey: director.surveyState,
        post: post.info ? post.info() : null,
        look: {
          sky: !!sky,
          road: !!road,
          props: !!props,
          nature: !!nature,
          probe: !!carProbe,
          sunShadow: !!sunShadow,
          night: stage.nightFactor(),
        },
        warmup: warmupReport,
        track: { tris: track.stats.tris, meshes: track.stats.meshes, buildMs: track.stats.buildMs },
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      safe(() => stage.clearSharedBindings(list.map(c => c.car.group).concat(cockpit && cockpit.group ? [cockpit.group] : [])));
      for (const fn of undo.splice(0).reverse()) safe(fn);
      if (cockpit) safe(() => cockpit.dispose());
      safe(() => watchFx.dispose());
      for (const p of [sound, sparks, safetyCar, weather, crew, contact, sight]) if (p) safe(() => p.dispose());
      for (const c of list) safe(() => c.car.dispose());
      stage.dispose();
    },
  };

  // First placement so the camera and warmup have valid poses before lights out
  update(null, 0);

  function warmCockpit() {
    // Also compile safety car and watchFx (smoke, skid marks, LED flag panels) shaders before lights out
    const scGrp = safetyCar && safetyCar.group;
    const prevScVis = scGrp ? scGrp.visible : false;
    if (scGrp && !prevScVis && focusEntry) {
      scGrp.position.set(focusEntry.x, focusEntry.y, focusEntry.z);
      scGrp.visible = true;
    }
    safe(() => watchFx.setWarmup(true));
    if (cockpit && hasVisibleDriverRig(cockpit, false) && focusEntry) {
      const prevMode = director.camera;
      if (attachCockpitTo(focusEntry)) {
        director.setCamera('onboard');
        director.update(0, info);
        director.syncOnboard();
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        safe(() => post.render(scene, camera));
        safe(() => watchFx.setWarmup(false));
        if (scGrp) scGrp.visible = prevScVis;
        detachCockpit();
        director.setCamera(prevMode);
        director.update(0, info);
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        safe(() => post.render(scene, camera));
      } else {
        scene.updateMatrixWorld(true);
        camera.updateMatrixWorld(true);
        safe(() => post.render(scene, camera));
        safe(() => watchFx.setWarmup(false));
        if (scGrp) scGrp.visible = prevScVis;
      }
    } else {
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      safe(() => post.render(scene, camera));
      safe(() => watchFx.setWarmup(false));
      if (scGrp) scGrp.visible = prevScVis;
    }
  }

  // Hitch-free warmup of all textures, shaders, car LODs, wet road, pit crew, safety car, watchFX, and cockpit near-pass
  if (perf) perf.setScene(scene);
  if (perf && opts.warmup !== false && !window.__skipRender) {
    if (carProbe && focusEntry) syncProbeTarget(focusEntry);
    const warmupProgress = opts.onWarmupProgress || ((ev) => {
      if (ev) reportProgress(86 + Math.round(Math.max(0, Math.min(1, ev.pct || 0)) * 13), ev.label || 'Warming shaders');
    });
    reportProgress(86, 'Warming shaders');
    await yieldPaint();
    warmupReport = await perf.warmup({
      scene,
      camera,
      post,
      road,
      weather,
      cockpit,
      carProbe,
      cars: list,
      player: focusEntry,
      warmCockpit,
      onProgress: warmupProgress,
      isCancelled: () => disposed,
    });
    if (disposed) { view.dispose(); throw new Error('cancelled'); }
    // Ensure cockpit stays detached cleanly after warmup if initial shot is not cockpit onboard
    if (cockpit && !(director.shot && director.shot.onboard && director.shot.kind === 'cockpit')) {
      detachCockpit();
    }
    stage.perfLive = !view.fixedResolution;
    // Re-evaluate initial frame cleanly with warmed resources
    update(null, 0);
  } else if (carProbe && focusEntry && !window.__skipRender) {
    syncProbeTarget(focusEntry);
    safe(() => carProbe.warmup(camera, focusEntry.car.group));
  }

  separator.resetStats();
  return view;
}

export default { createRaceView };
