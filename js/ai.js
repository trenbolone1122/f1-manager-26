// F1 26 racing line, speed profile, per-circuit calibration and the AI drivers (gameplay_engineer).
// Pure math: no DOM, no Three.js. Runs under Node for tests.
// AI cars use a path-following model (s, d, v) on the centreline frame; the player is a rigid body (physics.js).

import { CAR, G, clamp, lerp, wrapAngle, makePerf, latAccelMax, driveAccelAt, brakeDecelAt, driveAccelMax, brakeDecelMax, downforce, boxContact } from './physics.js';
import * as PM from './pitmotion.js';

const RHO2 = 0.6125;
const VCAP = 104;

export function makeRng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  const f = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.range = (lo, hi) => lo + (hi - lo) * f();
  f.gauss = () => { let s = 0; for (let i = 0; i < 4; i++) s += f(); return (s - 2) * 1.732; };
  return f;
}

// ------------------------------------------------------------------------------------------------
// Racing line: minimum-curvature relaxation inside the track limits, coarse to fine.
export function buildRaceLine(path) {
  const n = path.n, ds = path.ds;
  const cx = new Float64Array(n), cz = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n), lim = new Float64Array(n), kc = new Float64Array(n);
  const a = {};
  for (let i = 0; i < n; i++) {
    path.at(i * ds, a);
    cx[i] = a.x; cz[i] = a.z; nx[i] = a.nx; nz[i] = a.nz; kc[i] = a.k;
    lim[i] = Math.max(0.3, a.halfW - 0.85);          // car centre limit: outer wheels just over the white line
  }
  const d = new Float64Array(n);
  const px = i => cx[i] + nx[i] * d[i], pz = i => cz[i] + nz[i] * d[i];
  const eps = 0.012;                                    // a little shortest-path bias so the line does not wander on straights
  for (const stride of [24, 12, 6, 3, 2, 1]) {
    const m = Math.max(8, Math.floor(n / stride));
    const idx = new Int32Array(m);
    for (let j = 0; j < m; j++) idx[j] = Math.round(j * n / m) % n;
    const iters = stride >= 12 ? 240 : stride >= 3 ? 160 : 60;
    for (let it = 0; it < iters; it++) {
      for (let j = 0; j < m; j++) {
        const i = idx[j], i1 = idx[(j + 1) % m], i2 = idx[(j + 2) % m], j1 = idx[(j + m - 1) % m], j2 = idx[(j + m - 2) % m];
        const Ax = px(i1) + px(j1), Az = pz(i1) + pz(j1), Bx = px(i2) + px(j2), Bz = pz(i2) + pz(j2);
        const tx = ((4 + eps) * Ax - Bx) / (6 + 2 * eps), tz = ((4 + eps) * Az - Bz) / (6 + 2 * eps);
        const dn = (tx - cx[i]) * nx[i] + (tz - cz[i]) * nz[i];
        d[i] = clamp(d[i] + (dn - d[i]) * 0.9, -lim[i], lim[i]);
      }
    }
    if (stride > 1) {                                   // interpolate to the in-between points
      for (let j = 0; j < m; j++) {
        const i0 = idx[j], i1 = idx[(j + 1) % m];
        const span = ((i1 - i0) % n + n) % n || n;
        for (let q = 1; q < span; q++) { const i = (i0 + q) % n; d[i] = clamp(lerp(d[i0], d[i1], q / span), -lim[i], lim[i]); }
      }
    }
  }
  return finishLine(path, d, kc);
}

function finishLine(path, d, kc) {
  const n = path.n, ds = path.ds, a = {};
  const X = new Float64Array(n), Z = new Float64Array(n);
  for (let i = 0; i < n; i++) { path.at(i * ds, a); X[i] = a.x + a.nx * d[i]; Z[i] = a.z + a.nz * d[i]; }
  const k = new Float64Array(n), stretch = new Float32Array(n), hOff = new Float32Array(n);
  const W = 2;
  for (let i = 0; i < n; i++) {
    const p = (i - W + n) % n, q = (i + W) % n;
    const ax = X[i] - X[p], az = Z[i] - Z[p], bx = X[q] - X[i], bz = Z[q] - Z[i];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    const ha = Math.atan2(ax, az), hb = Math.atan2(bx, bz);
    k[i] = wrapAngle(hb - ha) / ((la + lb) * 0.5);
    const i1 = (i + 1) % n;
    stretch[i] = Math.hypot(X[i1] - X[i], Z[i1] - Z[i]) / ds;
    path.at(i * ds, a);
    hOff[i] = wrapAngle(Math.atan2(X[i1] - X[(i - 1 + n) % n], Z[i1] - Z[(i - 1 + n) % n]) - a.h);
  }
  // smooth curvature
  let ks = k;
  for (let pass = 0; pass < 3; pass++) { const t = new Float64Array(n); for (let i = 0; i < n; i++) t[i] = 0.25 * ks[(i - 1 + n) % n] + 0.5 * ks[i] + 0.25 * ks[(i + 1) % n]; ks = t; }
  const line = { n, ds, d: Float32Array.from(d), k: Float32Array.from(ks), stretch, hOff, kc: Float32Array.from(kc) };
  line.at = (s, key) => {
    const arr = line[key], L = n * ds;
    s = ((s % L) + L) % L;
    const f = s / ds, i = Math.floor(f) % n, j = (i + 1) % n;
    return arr[i] + (arr[j] - arr[i]) * (f - Math.floor(f));
  };
  return line;
}

// Straight Mode zones as a per-point mask. Uses circuit.straights; if the circuit lists none, long straight runs are detected.
export function buildZones(path, line) {
  const n = path.n, ds = path.ds, L = path.length, mask = new Uint8Array(n);
  const list = (path.circuit.straights || []).filter(z => z && isFinite(z.from) && isFinite(z.to));
  const zones = [];
  if (Array.isArray(path.circuit.straights)) {   // an empty list is deliberate (Monaco has no Straight Mode zone)
    for (const z of list) zones.push({ from: ((z.from % L) + L) % L, to: ((z.to % L) + L) % L });
  } else {
    // detect: |line curvature| small for at least 350 m
    let start = -1;
    const isS = i => Math.abs(line.k[i % n]) < 0.0022;
    let i0 = 0; while (i0 < n && isS(i0)) i0++;
    if (i0 < n) for (let c = 0; c <= n; c++) {
      const i = (i0 + c) % n;
      if (isS(i) && c < n) { if (start < 0) start = c; }
      else if (start >= 0) {
        const len = (c - start) * ds;
        if (len >= 350) zones.push({ from: (((i0 + start) * ds + 70) % L), to: (((i0 + c) * ds - 40) % L + L) % L });
        start = -1;
      }
    }
  }
  for (const z of zones) {
    const len = ((z.to - z.from) % L + L) % L;
    for (let o = 0; o <= len; o += ds) mask[Math.round((z.from + o) / ds) % n] = 1;
  }
  return { mask, zones, inZone: s => mask[Math.round((((s % L) + L) % L) / ds) % n] === 1 };
}

// Speed profile along the racing line for a car with `perf`. v[i] is the speed at centreline point i.
export function buildProfile(path, line, perf, zones) {
  const n = line.n, ds = line.ds;
  const vlim = new Float32Array(n), v = new Float32Array(n), phase = new Int8Array(n);
  const c = RHO2 * CAR.ClA.corner / perf.mass, muE = perf.mu * 0.985;
  for (let i = 0; i < n; i++) {
    const kk = Math.abs(line.k[i]);
    const den = kk - muE * c;
    vlim[i] = den > 1e-5 ? Math.min(VCAP, Math.sqrt(muE * G / den)) : VCAP;
  }
  let i0 = 0; for (let i = 1; i < n; i++) if (vlim[i] < vlim[i0]) i0 = i;
  const slope = new Float32Array(n), a = {};
  for (let i = 0; i < n; i++) slope[i] = path.at(i * ds, a).slope;
  v.set(vlim);
  // forward (acceleration) pass, two laps for wrap consistency
  v[i0] = vlim[i0];
  for (let cnt = 0; cnt < 2 * n; cnt++) {
    const i = (i0 + cnt) % n, j = (i + 1) % n, vi = v[i];
    const latMax = latAccelMax(vi, perf, 'corner');
    const latFrac = Math.min(1, vi * vi * Math.abs(line.k[i]) / latMax);
    const sm = zones.mask[i] && vi > 28 && vi * vi * Math.abs(line.k[i]) < 0.55 * latAccelMax(vi, perf, 'straight');
    const acc = driveAccelAt(vi, perf, sm ? 'straight' : 'corner', latFrac) - G * slope[i];
    const v2 = vi * vi + 2 * acc * ds * line.stretch[i];
    const vj = Math.sqrt(Math.max(v2, 9));
    if (vj < v[j]) { v[j] = vj; phase[j] = 1; } else if (cnt < n) phase[j] = 0;
  }
  // backward (braking) pass
  for (let cnt = 0; cnt < 2 * n; cnt++) {
    const j = ((i0 - cnt) % n + n) % n, i = (j - 1 + n) % n, vj = v[j];
    const latMax = latAccelMax(vj, perf, 'corner');
    const latFrac = Math.min(1, vj * vj * Math.abs(line.k[j]) / latMax);
    const dec = brakeDecelAt(vj, perf, latFrac) * 0.94 + G * slope[i];
    const vi = Math.sqrt(vj * vj + 2 * Math.max(1, dec) * ds * line.stretch[i]);
    if (vi < v[i]) { v[i] = vi; phase[i] = -1; }
  }
  let T = 0;
  for (let i = 0; i < n; i++) T += ds * line.stretch[i] / (0.5 * (v[i] + v[(i + 1) % n]));
  let vmax = 0; for (let i = 0; i < n; i++) if (v[i] > vmax) vmax = v[i];
  const prof = { n, ds, v, vlim, phase, lapTime: T, vmax, perf };
  prof.at = s => { const L = n * ds; s = ((s % L) + L) % L; const f = s / ds, i = Math.floor(f) % n, j = (i + 1) % n; return v[i] + (v[j] - v[i]) * (f - Math.floor(f)); };
  return prof;
}

// Find the grip/power scale that makes the benchmark lap equal circuit.targetLap.
export function calibrate(path, line, zones, targetLap) {
  let lo = 0.5, hi = 2.0, best = null;
  const run = lam => buildProfile(path, line, makePerf(lam), zones);
  if (!(targetLap > 20)) { best = run(1); return { lambda: 1, perf: best.perf, profile: best }; }
  for (let it = 0; it < 22; it++) {
    const mid = 0.5 * (lo + hi);
    best = run(mid);
    if (best.lapTime > targetLap) lo = mid; else hi = mid;
  }
  const lambda = 0.5 * (lo + hi);
  best = run(lambda);
  return { lambda, perf: best.perf, profile: best };
}

// ------------------------------------------------------------------------------------------------
// Pit lane drive, shared by AI cars and the player (while the game drives the pit lane for them).
// car.pit = { phase:'in'|'stop'|'out', box:{s,d}, stopT, hold }. Returns 'in'|'stop'|'out'|'done'.
export const PIT_ROAD_V = 50;   // m/s on the pit road outside the speed-limit lines
// Speed-limit lines for the pit lane, placed so one stop costs about `targetLoss` seconds against staying on track.
// The modelled pit zone is often longer than the real limited stretch; this keeps strategy times honest.
export function pitLimitZone(path, profile, perf, targetLoss, stopT = 2.5) {
  const P = path.pit, L = path.length;
  if (!P || !P.zoneLen) return null;
  const gA = P.limitStartS != null ? P.limitStartS : P.entryS, gB = P.limitEndS != null ? P.limitEndS : P.exitS;
  const gLen = path.delta(gA, gB);
  const b0 = P.boxS(0), b1 = P.boxS(10), mid = path.wrap(b0 + path.delta(b0, b1) / 2);
  // the lines may sit a little way into the entry and exit blends when the stretch between them is too short
  const fwdMax = path.delta(mid, P.exitS) - 12, backMax = path.delta(P.entryS, mid) - 12;
  const minHalf = path.delta(b0, b1) / 2 + 30;
  const idx = s => { let i = Math.floor(path.wrap(s) / profile.ds) % profile.n; if (i < 0) i += profile.n; return i; };
  const tail = 500;
  // time on track from the pit entry to `tail` metres after the pit exit
  let tTrack = 0; { const total = P.zoneLen + tail; for (let o = 0; o < total; o += profile.ds) tTrack += profile.ds / Math.max(5, profile.v[idx(P.entryS + o)]); }
  const lossFor = f => {
    const lim = { a: path.wrap(mid - Math.min(backMax, minHalf + f * Math.max(0, backMax - minHalf))), b: path.wrap(mid + Math.min(fwdMax, minHalf + f * Math.max(0, fwdMax - minHalf))) };
    const box = P.box(5);
    const car = { s: P.entryS, d: P.laneD(P.entryS) ?? 0, v: Math.min(PIT_ROAD_V + 20, profile.v[idx(P.entryS)]), dist: 0, perf, pit: { phase: 'in', box: { s: box.s, d: box.d }, stopT, hold: false, t: 0, lim } };
    let t = 0; const dt = 1 / 60;
    for (let i = 0; i < 60 * 240; i++) { const ph = pitStep(car, dt, path, null); t += dt; if (ph === 'done') break; }
    // back on track: accelerate up to the pace of the benchmark lap
    let run = 0, v = car.v, s = car.s;
    while (run < tail) { const vt = profile.v[idx(s)]; v = Math.min(vt, v + Math.min(11, driveAccelMax(v, perf, 'corner')) * dt); s += v * dt; run += v * dt; t += dt; }
    return { loss: t - tTrack, lim };
  };
  let lo = 0, hi = 1, best = lossFor(1);
  if (best.loss <= targetLoss) return Object.assign(best.lim, { loss: best.loss, geo: gLen });
  const low = lossFor(0);
  if (low.loss >= targetLoss) return Object.assign(low.lim, { loss: low.loss, geo: gLen });
  for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2, r = lossFor(m); if (r.loss > targetLoss) hi = m; else lo = m; best = r; }
  return Object.assign(best.lim, { loss: best.loss, geo: gLen });
}
// Where the pit wall starts and ends, in metres from the pit entry (measured once per circuit).
const wallSpans = new WeakMap();
export function pitWallSpan(path) {
  let w = wallSpans.get(path);
  if (w) return w;
  const P = path.pit, E = {};
  let first = null, last = null;
  if (P.pitWallStartO != null && P.pitWallEndO != null) { first = P.pitWallStartO; last = P.pitWallEndO; }
  else for (let o = 0; o <= P.zoneLen; o += 1) if (path.edge(path.wrap(P.entryS + o), E).pitWallD != null) { if (first == null) first = o; last = o; }
  if (first == null) { first = 22; last = Math.max(32, P.zoneLen - 35); }
  w = { start: first, end: last };
  wallSpans.set(path, w);
  return w;
}
function pitCorridorBounds(path, P, s, phase) {
  const sg = P.sign >= 0 ? 1 : -1;
  const e = path.edge(s, tmpE);
  const wOuter = sg > 0 ? e.wallL : e.wallR;
  const maxAbsD = wOuter - 0.96 - 0.28;
  const wallMargin = 0.55 + 0.96 + 0.28;
  const oNow = path.wrap(s - P.entryS);
  const span = pitWallSpan(path), oStart = span.start, oEnd = span.end;
  let minAbsD = -Infinity;
  if (e.pitWallD != null && oNow >= oStart - 4 && oNow <= oEnd + 4) {
    minAbsD = e.pitWallD * sg + wallMargin;
  } else if (phase === 'in' && oNow < oStart && oNow > oStart - 34) {
    const eAhead = path.edge(path.wrap(P.entryS + oStart + 4), tmpE2);
    if (eAhead.pitWallD != null) {
      const t = clamp((oNow - (oStart - 34)) / 30, 0, 1);
      const u = t * t * (3 - 2 * t);
      minAbsD = lerp(e.halfW - 4.0, eAhead.pitWallD * sg + wallMargin, u);
    }
  }
  if (minAbsD > maxAbsD) minAbsD = maxAbsD;
  // soft: the bound is the run-up to the pit-wall nose, the car steers for it; hard: the wall itself
  return { sg, minAbsD, maxAbsD, soft: !(e.pitWallD != null && oNow >= oStart - 4 && oNow <= oEnd + 4) };
}
// A pit lane that bends with the track (the inside of La Source at Spa, of Rascasse at Monaco) is taken at the speed
// a car can take the bend, braking for it in time. The bend of the lane (1 / radius of its centre line in the world) is
// measured once per circuit, every metre from the pit entry to the pit exit.
const laneBends = new WeakMap();
function laneBendTable(path) {
  let t = laneBends.get(path);
  if (t) return t;
  const P = path.pit, n = Math.max(2, Math.ceil(P.zoneLen) + 1), x = new Float64Array(n), z = new Float64Array(n), A = {};
  let last = 0;
  for (let i = 0; i < n; i++) {
    const s = path.wrap(P.entryS + i), a = path.at(s, A), ld = P.laneD(s), d = ld != null ? ld : last;
    last = d; x[i] = a.x + a.nx * d; z[i] = a.z + a.nz * d;
  }
  t = new Float32Array(n);
  const W = 3;
  for (let i = W; i < n - W; i++) {
    const ax = x[i] - x[i - W], az = z[i] - z[i - W], bx = x[i + W] - x[i], bz = z[i + W] - z[i];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la > 1e-6 && lb > 1e-6) t[i] = Math.abs(Math.atan2(ax * bz - az * bx, ax * bx + az * bz)) / ((la + lb) / 2);
  }
  laneBends.set(path, t);
  return t;
}
/** Bend of the pit lane at s (1 / m); 0 outside the pit lane. */
export function pitLaneBend(path, s) {
  const P = path.pit, o = path.wrap(s - P.entryS);
  if (!(o >= 0 && o <= P.zoneLen)) return 0;
  const t = laneBendTable(path), i = Math.min(t.length - 2, Math.floor(o)), f = o - i;
  return t[i] + (t[i + 1] - t[i]) * f;
}
const LANE_LOOK = [0, 4, 8, 13, 19, 26, 34, 44];
function laneBendCap(path, s) {
  const P = path.pit;
  let cap = 1e9;
  for (let i = 0; i < LANE_LOOK.length; i++) {
    const x = LANE_LOOK[i], ss = path.wrap(s + x), o = path.wrap(ss - P.entryS);
    if (o > P.zoneLen) continue;                              // the run-up to the pit entry is the track
    const kap = pitLaneBend(path, ss);
    if (kap < 1 / 70) continue;
    cap = Math.min(cap, Math.sqrt(PM.BEND_A / kap + 2 * 12 * x));
  }
  return cap;
}
const laneScale = (path, s, d) => Math.max(0.3, 1 - d * path.at(path.wrap(s), tmpS).k);
export function pitStep(car, dt, path, others) {
  const P = path.pit, pit = car.pit, L = path.length;
  const toBox = path.delta(car.s, pit.box.s);                 // metres to the box (positive before it)
  const limitStart = pit.lim ? pit.lim.a : P.limitStartS != null ? P.limitStartS : P.entryS;
  const limitEnd = pit.lim ? pit.lim.b : P.limitEndS != null ? P.limitEndS : P.exitS;
  const toLimit = path.delta(car.s, limitStart), toEnd = path.delta(car.s, limitEnd);
  const inLimit = toLimit <= 0 && toEnd > 0;
  let vMax = inLimit ? P.limit : PIT_ROAD_V;
  if (toLimit > 0) vMax = Math.min(vMax, Math.sqrt(P.limit * P.limit + 2 * 22 * toLimit));
  if (pit.phase === 'in') {
    // brake to a stop on the marks, and take the curve into the box no faster than a car can
    vMax = Math.min(vMax, Math.max(0.4, Math.sqrt(2 * 7.5 * Math.max(0, toBox - 0.02))));
    vMax = Math.min(vMax, Math.sqrt(PM.TURN_V * PM.TURN_V + 2 * 7.5 * Math.max(0, toBox - PM.turnInStart(path, pit.box))));
    if (toBox <= 0.03) {
      pit.phase = 'stop';
      car.s = pit.box.s;
      if (!pit.noLat) car.d = pit.box.d;
      car.v = 0;
      car.dRate = 0;
      pit.t = 0; pit.m = 0; pit.aim = null;
      return 'stop';
    }
  } else if (pit.phase === 'stop') {
    car.s = pit.box.s;
    if (!pit.noLat) car.d = pit.box.d;
    car.v = 0;
    car.dRate = 0;
    pit.t += dt;
    if (pit.t >= pit.stopT && !pit.hold) { pit.phase = 'out'; pit.outS = car.s; pit.outD = car.d; return 'out'; }
    return 'stop';
  } else {
    if (PM.inTurn(path, pit, car.s)) vMax = Math.min(vMax, PM.TURN_V);
    if (path.delta(car.s, P.exitS) <= 0) return 'done';
  }
  if (pit.vCap != null) vMax = Math.min(vMax, pit.vCap);
  vMax = Math.min(vMax, laneBendCap(path, car.s));
  const aim0 = pit.noLat ? car.d : pit.aim != null ? pit.aim : PM.pitAim(path, pit, car.s, car.d);
  // do not run into a car ahead: one in my own corridor, or one in (or pulling out into) the fast lane when I am staying in it past that car
  if (others && !pit.wave) for (const o of others) {          // pit.wave: the race model's way out of a lane that has locked up (js/race/model.js)
    if (o === car || !o.pit) continue;
    const latSep = Math.min(Math.abs(o.d - car.d), Math.abs(o.d - aim0));
    if (o.pit.phase === 'stop' && latSep > 2.6) continue;
    const gapS = path.delta(car.s, o.s);
    if (gapS <= 0 || gapS >= 90) continue;
    // real metres along the lane, not metres of track: on the inside of a bend the lane is far shorter than the track beside it
    const gap = gapS * Math.min(laneScale(path, car.s, car.d), laneScale(path, car.s + gapS * 0.5, (car.d + o.d) * 0.5), laneScale(path, o.s, o.d));
    if (gap >= 32) continue;
    const oLane = P.laneD(o.s);
    const inFast = o.pit.phase === 'out' || (oLane != null && o.pit.phase !== 'stop' && o.pit.phase !== 'creep' && Math.abs(o.d - oLane) < 2.4);
    const sameTrack = latSep < 2.8 || (inFast && (pit.phase === 'out' || toBox > gap + 2));
    if (sameTrack) {
      if (gap < 6.8 && latSep < 2.6) vMax = 0;
      else vMax = Math.min(vMax, Math.sqrt(Math.max(0, o.v * o.v + 2 * 9.5 * Math.max(0, gap - 8.4))));
    }
  }
  let acc = inLimit ? 9 : Math.min(11, driveAccelMax(car.v, car.perf || makePerf(1), 'corner'));
  if (pit.aCap != null) acc = Math.min(acc, pit.aCap);
  if (car.v > vMax) car.v = Math.max(vMax, car.v - 30 * dt); else car.v = Math.min(vMax, car.v + acc * dt);
  const kc = path.at(car.s, tmpA).k;
  const dsStep = car.v * dt / Math.max(0.5, 1 - car.d * kc);
  car.s = (car.s + dsStep + L) % L;
  car.dist += dsStep;
  if (pit.noLat) return pit.phase;                            // the caller steers across the lane itself (js/drive/pit.js)
  // across the lane: the car steers along its path (js/pitmotion.js), it does not slide; standing, it does not move
  const corr = pitCorridorBounds(path, P, car.s, pit.phase);
  const aim1 = corr.sg * clamp(PM.pitAim(path, pit, car.s, car.d) * corr.sg, corr.minAbsD, corr.maxAbsD);
  if (pit.m == null) pit.m = clamp((car.dRate || 0) / Math.max(car.v, 8), -0.3, 0.3);
  pitLat.d = car.d; pitLat.m = pit.m;
  let dNext = PM.steerAcross(pitLat, aim0, aim1, dsStep, PM.inTurn(path, pit, car.s) ? PM.K_TIGHT : PM.laneK(car.v, pitLaneBend(path, car.s)));
  const dIn = corr.sg * clamp(dNext * corr.sg, corr.soft ? -1e9 : corr.minAbsD, corr.maxAbsD);
  if (dIn !== dNext && dsStep > 1e-6) { dNext = dIn; pitLat.m = (dNext - car.d) / dsStep; }
  pit.m = pitLat.m; pit.aim = aim1;
  car.dRate = (dNext - car.d) / Math.max(dt, 1e-6);
  car.d = dNext;
  return pit.phase;
}
const pitLat = { d: 0, m: 0 };
const tmpA = {}, tmpB = {}, tmpS = {}, tmpE = {}, tmpE2 = {};

// ------------------------------------------------------------------------------------------------
// AI field. cars: array of car records shared with session.js (see session.js makeCar).
// driver ratings arrive as 0..1 fractions (or 0..100): work in percent
const pct = v => (v == null ? 85 : v <= 1.5 ? v * 100 : v);
export function createAI({ path, line, profile, perf, zones, rng, difficulty = 50 }) {
  const L = path.length, ds = path.ds, n = path.n;
  const cLen = CAR.length, cWid = CAR.width;
  const idxOf = s => { let i = Math.floor(s / ds) % n; if (i < 0) i += n; return i; };
  const wallOut = { limL: 5, limR: 5, wallL: 6, wallR: 6 };
  const wallOutHaz = { limL: 5, limR: 5, wallL: 6, wallR: 6 };
  const debProj = { s: 0, d: 0 };
  const debEdge = {};
  const debPt = {};
  const MAX_DEBRIS_HAZ = 16;
  const debS = new Float64Array(MAX_DEBRIS_HAZ);
  const debD = new Float64Array(MAX_DEBRIS_HAZ);
  const debW = new Float32Array(MAX_DEBRIS_HAZ);
  const debSev = new Float32Array(MAX_DEBRIS_HAZ);
  let debCount = 0;
  function wallBounds(s, out = wallOut) {
    const e = path.edge(s, tmpE);
    const barL = (e.pitWallD != null && e.pitWallD > 0) ? e.pitWallD : e.wallL;
    const barR = (e.pitWallD != null && e.pitWallD < 0) ? -e.pitWallD : e.wallR;
    out.wallL = Math.max(0.5, barL - 1.12);
    out.wallR = Math.max(0.5, barR - 1.12);
    out.limL = Math.max(0.5, Math.min(e.halfW - 0.85, barL - 1.25));
    out.limR = Math.max(0.5, Math.min(e.halfW - 0.85, barR - 1.25));
    return out;
  }

  // sign of the next real corner ahead of s (+1 left, -1 right, 0 none within range), and the distance to it
  function nextCorner(s, range = 380) {
    const i0 = idxOf(s), m = Math.ceil(range / ds);
    for (let o = 0; o < m; o++) { const k = line.k[(i0 + o) % n]; if (Math.abs(k) > 0.0055) return { sign: k > 0 ? 1 : -1, dist: o * ds }; }
    return { sign: 0, dist: range };
  }

  function initCar(car) {
    car.ai = {
      off: car.d - line.at(car.s, 'd'), tgtOff: 0, offRate: 0, dv: 0,
      think: rng() * 0.12, pass: null, passT: 0, defendT: 0, defended: false, blueT: 0,
      mistakeT: 0, mistakeCool: 6 + rng() * 20, wide: 0, disturbed: 0,
      react: 0.16 + rng() * 0.26 + (1 - pct(car.entry.racecraft) / 100) * 0.25, launch: 0.9 + rng() * 0.12,
      lapNoise: 0, ss: 0, stuckT: 0, ghostT: 0, lift: 1,
      haz: null, hazHoldT: 0, hazSide: 0,
    };
    return car;
  }

  // Free-running target speed at s for this car (no traffic).
  function targetV(car, s, cornerF, bonus) {
    const i = idxOf(s), f = s / ds - Math.floor(s / ds), j = (i + 1) % n;
    const pv = profile.v[i] + (profile.v[j] - profile.v[i]) * f;
    const ph = profile.phase[i];
    const corner = ph === 1 || pv > profile.vmax * 0.93 ? 1 : cornerF;
    return pv * car.speedF * corner + (ph === 1 || pv > 75 ? bonus : 0);
  }

  // Is the lane at lateral position dT occupied near this car? Faster cars further up the road do not count.
  function laneBlocked(car, cars, dT, skip, vRef) {
    for (const c of cars) {
      if (c === car || c === skip || c.status !== 'RUN' && c.status !== 'FIN' || c.pit && !c.pit.onTrack) continue;
      const g = path.delta(car.s, c.s);
      if (g < -9 || g > 32 || Math.abs(c.d - dT) >= 2.0) continue;
      if (g > cLen + 4 && c.v > vRef + 1) continue;
      return true;
    }
    return false;
  }

  // [physics_engineer] Drive-only debris hazard projection (zero-GC, skipped completely outside drive mode).
  function refreshDebrisHazards(ctx, player) {
    debCount = 0;
    const raw = (ctx && ctx.debris) || (player && player.debris);
    if (!raw || raw.length === 0) return;
    const hintDefault = player && Number.isFinite(player.s) ? player.s : undefined;
    for (let i = 0; i < raw.length && debCount < MAX_DEBRIS_HAZ; i++) {
      const item = raw[i];
      if (!item || !item.pos) continue;
      if (item.maxLife > 0 && item.life > item.maxLife * 0.90) continue;
      const kind = item.kind || item.part || '';
      if (kind === 'sign' || kind === 'board' || kind === 'marker') continue;
      const major = kind === 'front_wing' || kind === 'rear_wing' || kind === 'wheel';
      const hx = item.half ? item.half[0] : 0;
      const hz = item.half ? item.half[2] : 0;
      const span = Math.max(hx, hz);
      if (!major && span < 0.30) continue;
      const px = item.pos[0], py = item.pos[1], pz = item.pos[2];
      if (!Number.isFinite(px) || !Number.isFinite(pz)) continue;
      const hint = Number.isFinite(item._aiHintS) ? item._aiHintS : hintDefault;
      path.project(px, pz, hint, debProj);
      item._aiHintS = debProj.s;
      path.edge(debProj.s, debEdge);
      if (Math.abs(debProj.d) > debEdge.halfW + 1.8) continue;
      path.at(debProj.s, debPt);
      if (Number.isFinite(py) && py > debPt.y + 2.4) continue;
      debS[debCount] = debProj.s;
      debD[debCount] = debProj.d;
      debW[debCount] = major ? clamp(Math.max(0.75, span) + 1.45, 2.25, 2.75) : clamp(span + 1.25, 1.65, 2.25);
      debSev[debCount] = major ? 1.0 : 0.55;
      debCount++;
    }
  }

  function step(dt, cars, ctx) {
    const player = ctx.player;
    const driveMode = !!(ctx && (ctx.player || ctx.debris));
    if (driveMode) refreshDebrisHazards(ctx, player);
    else debCount = 0;
    // lights-out launch delays and per-car think timers
    for (const car of cars) {
      if (car.isPlayer || car.status !== 'RUN' && car.status !== 'FIN') continue;
      if (car.pit) continue;
      const ai = car.ai;
      if (ctx.phase === 'grid' || ctx.phase === 'lights') { car.v = 0; car.throttle = 0; car.brake = 1; continue; }
      if (ctx.raceTime < ai.react) { car.v = 0; car.throttle = 0.6; car.brake = 0; continue; }
      // [physics_engineer] Let Rapier drive crash recoil cleanly; recover well within 4.5 s if pinned/stalled
      if (car._inRecoil) {
        if (car.v < 3.5) ai.stuckT += dt; else ai.stuckT = Math.max(0, ai.stuckT - dt * 1.5);
        if (ai.stuckT > 3.0) recoverStuckCar(car, cars, player);
        continue;
      }
      stepCar(car, dt, cars, ctx, player, driveMode);
    }
    resolvePairs(cars, ctx);
    for (const car of cars) if ((!car.isPlayer && !car._inRecoil) || car.auto) poseCar(car, dt);
  }

  // [physics_engineer] Relocate a genuinely stuck/wedged rival to a verified-clear lane away from the player
  // so no rival stays parked on the racing line forever, and never teleports onto or near any car.
  function recoverStuckCar(car, cars, player) {
    const ai = car.ai;
    const isSpotClear = (sTest, dTest) => {
      if (player && Math.abs(path.delta(sTest, player.s)) < 22 && Math.abs(player.d - dTest) < 4.5) return false;
      for (const o of cars) {
        if (o === car || o === player || (o.status !== 'RUN' && o.status !== 'FIN')) continue;
        if (Math.abs(path.delta(sTest, o.s)) < 10 && Math.abs(o.d - dTest) < 3.0) return false;
      }
      return true;
    };
    for (const dsOff of [0, 14, -14, 28, -28, 45, -45, 70, -70, 95]) {
      const sCand = ((car.s + dsOff) % L + L) % L;
      const wb = wallBounds(sCand);
      const dl = line.at(sCand, 'd');
      for (const dOff of [0, 3.0, -3.0, 5.0, -5.0]) {
        const dCand = clamp(dl + dOff, -wb.limR, wb.limL);
        if (!isSpotClear(sCand, dCand)) continue;
        car.s = sCand;
        car.d = dCand;
        car.v = Math.max(car.v, 8);
        car.dRate = 0;
        ai.offRate = 0;
        ai.dv = 0;
        ai.pass = null;
        ai.stuckT = 0;
        car._inRecoil = false;
        car._teleported = true;
        poseCar(car, 0);
        return;
      }
    }
    ai.stuckT = 2.4;
  }

  function stepCar(car, dt, cars, ctx, player, driveMode = false) {
    const ai = car.ai;
    const here = path.at(car.s, tmpA);
    const halfW = here.halfW, kcHere = here.k;
    const wb = wallBounds(car.s);
    const lineD = line.at(car.s, 'd');
    const early = ctx.firstLapCaution;                         // start and first corners
    const cornerness = clamp(Math.abs(line.at(car.s, 'k')) / 0.012, 0, 1);
    // [physics_engineer] Anticipate tight chicanes/hairpins ahead (scaled with approach speed so 320 km/h packs lift & queue BEFORE T1)
    const lookFar = clamp(car.v * 1.45, 48, 145);
    const kAhead = Math.max(
      Math.abs(line.at(car.s, 'k')),
      Math.abs(line.at(car.s + 24, 'k')),
      Math.abs(line.at(car.s + lookFar * 0.5, 'k')),
      Math.abs(line.at(car.s + lookFar, 'k')),
    );
    const chicaneAhead = early ? clamp((kAhead - 0.012) / 0.020, 0, 1) : 0;

    // ---- scan the other cars
    let lead = null, leadGap = 1e9, vAllow = 1e9, ss = 0, sideL = 1e9, sideR = 1e9, behind = null, behindGap = 1e9, blocker = null;
    // [physics_engineer] Drive-only early wreck & debris hazard state (inactive in manager race model)
    let hazKind = null, hazCar = null, hazS = 0, hazD = 0, hazGap = 1e9, hazNeed = 2.6, hazV = 0, hazSev = 0, hazPassCap = 1e9;
    const scanFwd = driveMode ? 155 : 110;
    const myD = car.d;
    for (const o of cars) {
      const retiredWreck = driveMode && ctx.phase === 'racing' && (o.status === 'DNF' || !!o.out) && !o.hidden;
      if (o === car || (!retiredWreck && o.status !== 'RUN' && o.status !== 'FIN')) continue;
      if (o.pit && !o.pit.onTrack) continue;
      const dsg = path.delta(car.s, o.s);                    // > 0: o is ahead
      if (dsg > scanFwd || dsg < -45) continue;
      const dd = o.d - myD, ad = Math.abs(dd);
      // [physics_engineer] Inside tight hairpins, centerline arc length dsg overestimates physical distance by 1/(1 - d*k);
      // measure true 3D longitudinal separation from world coordinates when close.
      let physDsg = dsg;
      const absDsg = Math.abs(dsg);
      if (absDsg < 28 && Number.isFinite(o.x) && Number.isFinite(car.x)) {
        const dxW = o.x - car.x, dzW = o.z - car.z;
        const longW = Math.sqrt(Math.max(0, dxW * dxW + dzW * dzW - dd * dd));
        const physAbs = Math.min(absDsg, Math.max(absDsg * 0.40, longW));
        physDsg = dsg >= 0 ? physAbs : -physAbs;
      }
      const isP = o.isPlayer && !o.auto;
      if (dsg > 0) {
        let isWreck = false;
        if (driveMode && ctx.phase === 'racing') {
          const oRefV = profile.v[idxOf(o.s)];
          const dmg = o.damage || 0;
          const damagedSlow = dmg >= 0.28 && o.v < Math.max(14, oRefV * 0.58);
          const stalledFast = ctx.raceTime > 4.0 && o.v < 3.5 && oRefV > 24.0 && !(early && chicaneAhead > 0.15 && !isP);
          let sideways = false;
          if (isP && o.v < oRefV * 0.75 && Number.isFinite(o.h)) {
            const oTrackH = path.at(o.s, tmpB).h;
            sideways = Math.abs(wrapAngle(o.h - oTrackH)) > 0.65;
          }
          isWreck = !!(o._inRecoil || retiredWreck || damagedSlow || stalledFast || sideways);
        }
        if (dsg > 110 && !isWreck) continue;
        const gap = physDsg - cLen;                           // true bumper-to-bumper physical distance
        // [physics_engineer] Compare lateral offset along our planned racing-line trajectory at o.s so
        // sweeping corner entries / hairpins don't hide a car directly ahead on the same line.
        const adPath = (gap < 48 || isWreck) ? Math.abs(o.d - (line.at(o.s, 'd') + (myD - lineD))) : ad;
        const adEff = Math.min(ad, adPath);
        // [physics_engineer] Drive-only early reaction to a wreck ahead (up to 150 m)
        if (isWreck && gap > -1 && gap < 150) {
          const hazRange = clamp(65 + Math.max(0, car.v - o.v) * 1.75, 65, 150);
          if (gap < hazRange) {
            if (adEff < 3.6 && gap < hazGap) {
              hazKind = 'wreck';
              hazCar = o;
              hazS = o.s;
              hazD = o.d;
              hazGap = gap;
              hazNeed = isP ? 3.25 : 2.95;
              hazV = o.v;
              hazSev = 1.0;
            }
            const wWreck = 2.85 + 0.85 * cornerness;
            if (adEff < wWreck) {
              const minGapW = 7.5 + 0.22 * car.v;
              const obW = brakeDecelMax(Math.max(o.v, 22), perf) * 0.44;
              const roomW = gap - minGapW;
              const vaW = roomW > 0 ? Math.sqrt(o.v * o.v + 2 * obW * roomW) : Math.max(0, o.v + roomW * 2.4);
              if (vaW < vAllow) { vAllow = vaW; blocker = o; if (ctx.debug) ai.dbgWhy = `wreck ${o.code} gap ${gap.toFixed(1)} ad ${adEff.toFixed(1)}`; }
            } else if (adEff < 4.5 && gap < 95) {
              const vPass = Math.max(24, profile.v[idxOf(car.s)] * 0.78);
              if (vPass < hazPassCap) hazPassCap = vPass;
            }
          }
          if (dsg > 110) continue;
        }
        if (adEff < 2.6 && gap < 70 && gap > -1) ss = Math.max(ss, (1 - gap / 70) * (adEff < 1.4 ? 1 : 0.55));
        const movingQueue = o.v > 4 ? Math.max(cornerness, chicaneAhead) : cornerness;
        const wOver = isP
          ? 2.25 + 1.2 * movingQueue
          : (1.95 + (early && o.v > 4 ? 0.35 + 1.45 * chicaneAhead : 0)); // lift & queue into lap-1 chicanes instead of diving 3-wide
        const relDRate = (o.dRate || 0) - (car.dRate || 0);
        const cutIn = gap > 1 && gap < 30 && adEff < wOver + 1.2 && Math.abs(relDRate) > 0.4 && Math.sign(relDRate) === -Math.sign(dd);
        // overlapped cars are kept apart sideways (below and in resolvePairs), not by braking
        if ((adEff < wOver || cutIn) && gap > -1) {
          // following constraint: never arrive faster than can be shed before the gap closes
          // a time gap, wider in corners & lap-1 chicanes where cars converge onto a single apex
          const minGap = (isP ? 2.2 : 1.0) + (early ? 2.2 + 2.0 * (o.v > 4 ? chicaneAhead : 0) : 0) + (0.085 + 0.14 * movingQueue) * car.v;
          const ob = brakeDecelMax(Math.max(o.v, 20), perf) * (isP ? 0.55 : (early && movingQueue > 0.3 ? 0.56 : 0.75));
          let ov = o.v;
          if (isP && o.brake > 0.3) ov = Math.max(0, o.v - 6);                 // the player is on the brakes: expect more
          const room = gap - minGap;
          let va = room > 0 ? Math.sqrt(ov * ov + 2 * ob * room) : Math.max(0, ov + room * (isP ? 2.2 : 1.1));
          // Keep lap-1 chicane queues flowing smoothly when there is still clear bumper room (> 2.2 m) instead of accordion-stopping
          if (early && !isP && chicaneAhead > 0.25 && gap > 2.2 && ov > 4.0) {
            va = Math.max(va, Math.min(ov * 0.88, 9.0));
          }
          if (va < vAllow) { vAllow = va; blocker = o; if (ctx.debug) ai.dbgWhy = `follow ${o.code} gap ${gap.toFixed(1)} ad ${ad.toFixed(1)} cut ${cutIn ? 1 : 0}`; }
          if (gap < leadGap) { leadGap = gap; lead = o; }
        } else if (gap < leadGap && ad < 4.2 && gap < 40) { if (!lead) { lead = o; leadGap = gap; } }
      } else {
        const gapB = -physDsg - cLen;
        if (gapB < behindGap && ad < 3.5) { behindGap = gapB; behind = o; }
      }
      // alongside: limit lateral motion toward the other car
      if (Math.abs(physDsg) < cLen + 1.2) {
        const need = isP ? 2.45 : 2.15;
        if (dd > 0) sideL = Math.min(sideL, dd - need); else sideR = Math.min(sideR, -dd - need);
        const closingIn = (o.dRate || 0) - (car.dRate || 0);            // > 0: o moves left relative to us
        if (ad < need - 0.2 && physDsg > 0.5 && (dd > 0 ? closingIn < -0.3 : closingIn > 0.3) && (isP || car.dist < o.dist)) {
          // being squeezed while slightly behind: lift a little
          if (o.v - 0.5 < vAllow) { vAllow = o.v - 0.5; blocker = o; if (ctx.debug) ai.dbgWhy = `squeeze ${o.code} ad ${ad.toFixed(1)}`; }
        }
      }
    }
    // [physics_engineer] Drive-only early reaction to large track debris (wings, wheels, large carbon chunks)
    if (driveMode && debCount > 0 && ctx.phase === 'racing') {
      const debRange = clamp(45 + car.v * 1.35, 45, 125);
      for (let k = 0; k < debCount; k++) {
        const dsgD = path.delta(car.s, debS[k]);
        if (dsgD <= 0 || dsgD > debRange) continue;
        const dDeb = debD[k];
        const adDeb = Math.abs(dDeb - myD);
        const adDebPath = Math.abs(dDeb - (line.at(debS[k], 'd') + (myD - lineD)));
        const adDebEff = Math.min(adDeb, adDebPath);
        if (adDebEff < debW[k] + 0.75 && dsgD < hazGap) {
          hazKind = 'debris';
          hazCar = null;
          hazS = debS[k];
          hazD = dDeb;
          hazGap = dsgD;
          hazNeed = debW[k];
          hazV = 0;
          hazSev = debSev[k];
        }
        if (debSev[k] >= 0.8 && adDebEff < debW[k] * 0.72 && dsgD < 58) {
          const liftV = Math.max(20, Math.min(car.v * 0.84, profile.v[idxOf(car.s)] * 0.76));
          if (liftV < hazPassCap) hazPassCap = liftV;
        }
      }
    }
    if (driveMode && hazPassCap < vAllow) vAllow = hazPassCap;
    ai.ss += (ss - ai.ss) * Math.min(1, dt * 3);
    if (driveMode && ai.hazHoldT > 0) ai.hazHoldT = Math.max(0, ai.hazHoldT - dt);
    if (driveMode && hazKind && !ai.haz && ai.think > 0.02) ai.think = 0.02;

    // ---- lateral plan (about 8 Hz)
    ai.think -= dt;
    if (ai.think <= 0) {
      ai.think = 0.12;
      let tgt = 0;
      const nc = nextCorner(car.s);
      const free = targetV(car, car.s, 1, ai.ss * 4.5);
      // blue flag: let a lapping car through
      let lapped = false;
      if (behind && behindGap < 28 && behind.dist - car.dist > L * 0.5 && ctx.phase === 'racing') {
        lapped = true; ai.blueT = 1.5;
        const side = behind.d > car.d ? -1 : 1;
        const room = side > 0 ? halfW - 1.1 - car.d : car.d + halfW - 1.1;
        tgt = (car.d + side * Math.min(3.0, Math.max(0, room))) - lineD;
      }
      // [physics_engineer] Drive-only wreck & debris lateral avoidance plan with hysteresis & wall/car clearance
      let hazHandled = false;
      if (driveMode && !lapped) {
        if (hazKind) {
          const wbHaz = wallBounds(hazS, wallOutHaz);
          const minLimL = Math.min(wb.limL, wbHaz.limL);
          const minLimR = Math.min(wb.limR, wbHaz.limR);
          const roomL = minLimL - hazD;
          const roomR = hazD + minLimR;
          const defaultSide = roomL >= roomR ? 1 : -1;
          const prefer = (ai.hazSide !== 0 && ai.hazHoldT > 0) ? ai.hazSide : defaultSide;
          let chosenSide = 0;
          for (const side of [prefer, -prefer]) {
            const dT = hazD + side * hazNeed;
            if (dT > minLimL || dT < -minLimR) continue;
            if (side > 0 && sideL < 0.4) continue;
            if (side < 0 && sideR < 0.4) continue;
            if (!laneBlocked(car, cars, dT, hazCar, hazV)) { chosenSide = side; break; }
          }
          if (chosenSide !== 0) {
            const changed = !ai.haz || ai.hazSide !== chosenSide;
            ai.haz = { kind: hazKind, car: hazCar, s: hazS, d: hazD, side: chosenSide, need: hazNeed, sev: hazSev };
            ai.hazSide = chosenSide;
            if (changed) ai.hazHoldT = 0.85;
            ai.pass = null;
          } else {
            ai.haz = null;
          }
        }
        if (ai.haz) {
          const ho = ai.haz.car;
          const hs = ho ? ho.s : ai.haz.s;
          const hd = ho ? ho.d : ai.haz.d;
          const gHaz = path.delta(car.s, hs);
          const wbHaz = wallBounds(hs, wallOutHaz);
          const dT = clamp(hd + ai.haz.side * ai.haz.need, -Math.min(wb.limR, wbHaz.limR), Math.min(wb.limL, wbHaz.limL));
          const recovered = ho && (ho.pit || (ho.status === 'RUN' && !ho.out && !ho._inRecoil && ho.v > 22 && (ho.damage || 0) < 0.25));
          const blockedNow = gHaz > cLen + 2.0 && (laneBlocked(car, cars, dT, ho, ho ? ho.v : 0) || Math.abs(dT - hd) < ai.haz.need - 0.8);
          if (gHaz < -cLen - 5 || gHaz > 160 || recovered || blockedNow) {
            ai.haz = null;
          } else {
            tgt = dT - lineD;
            hazHandled = true;
          }
        }
      }
      // overtake (and [physics_engineer] immediate evasion of genuinely stalled cars even on lap 1 start,
      // without triggering false overtakes against moving cars braking cleanly into a lap-1 chicane)
      const stoppedAhead = !!(lead && (lead.v < (early && chicaneAhead > 0.2 ? 2.2 : 4.0) || (!early && lead.v < free * 0.45)));
      if (!hazHandled && !lapped && lead && (!early || stoppedAhead)) {
        const gap = leadGap, closing = car.v - lead.v;
        const slow = lead.v < free * 0.8 && free > 15;
        const want = (free > lead.v + 0.6 || slow || stoppedAhead) && gap < (stoppedAhead ? 30 : 14) + Math.max(0, closing) * 1.6;
        const isP = lead.isPlayer && !lead.auto;
        // another car has slotted in between us and the one being passed
        if (ai.pass && ai.pass.car !== lead && leadGap < path.delta(car.s, ai.pass.car.s) - cLen - 2) ai.pass = null;
        if (want && !ai.pass && (cornerness < 0.5 || slow || stoppedAhead)) {
          const need = isP ? 3.0 : 2.6;
          // For stopped cars pick the side with more clear track width; otherwise tactical inside/away-from-drift
          const drift = line.at(car.s + car.v * 2, 'd') - line.at(car.s, 'd');
          const prefer = stoppedAhead
            ? ((halfW - 1.0 - lead.d) >= (lead.d + halfW - 1.0) ? 1 : -1)
            : (nc.sign !== 0 && nc.dist < 70 + car.v * 2.2 ? nc.sign : Math.abs(drift) > 1.2 ? -Math.sign(drift) : (lead.d > 0 ? -1 : 1));
          for (const side of [prefer, -prefer]) {
            if (ai.noSideT > 0 && side === ai.noSide && !stoppedAhead) continue;
            const dT = lead.d + side * need;
            if (dT > wb.limL || dT < -wb.limR) continue;
            if (!laneBlocked(car, cars, dT, lead, lead.v)) { ai.pass = { car: lead, side, need }; ai.passT = 0; ai.passBad = 0; break; }
          }
        }
      }
      if (ai.noSideT > 0) ai.noSideT -= 0.12;
      if (!hazHandled && ai.pass) {
        const o = ai.pass.car, g = path.delta(car.s, o.s);
        const oP = o.isPlayer && !o.auto;
        ai.passT += 0.12;
        const dT = clamp(o.d + ai.pass.side * ai.pass.need, -wb.limR, wb.limL);
        // the chosen lane has filled up with something slower: give up this side for a while
        if (g > cLen + 1.5 && (laneBlocked(car, cars, dT, o, o.v) || Math.abs(dT - o.d) < ai.pass.need - 0.7)) ai.passBad += 0.12; else ai.passBad = 0;
        if (ai.passBad > 0.45) { ai.noSide = ai.pass.side; ai.noSideT = 2.5; ai.pass = null; }
        else if (g < -cLen - (oP ? 6 : 3) || g > 45 || ai.passT > 14 || o.status !== 'RUN' || o.pit) ai.pass = null;
        else tgt = dT - lineD;
      } else if (!hazHandled && !lapped && !early && behind && !ai.defended && behindGap < 12 && behind.v - car.v > 0.8 && nc.sign !== 0 && nc.dist > 90 && cornerness < 0.2
        && Math.abs(behind.d - car.d) < 1.6 && rng() < 0.05 + 0.25 * (pct(car.entry.racecraft) - 70) / 30) {
        // one defensive move to the inside
        ai.defended = true; ai.defendT = 5;
        ai.defOff = clamp(car.d + nc.sign * 2.4, -wb.limR, wb.limL) - lineD;
      }
      if (!hazHandled && ai.defendT > 0 && !ai.pass && !lapped) { ai.defendT -= 0.12; tgt = ai.defOff * clamp(ai.defendT / 1.5, 0, 1); }
      if (cornerness > 0.6 && !behind) ai.defended = false;
      if (!behind || behindGap > 25) ai.defended = false;
      if (ai.wide > 0) tgt += ai.wideSide * ai.wide;
      ai.tgtOff = tgt;
    }
    if (ai.blueT > 0) ai.blueT -= dt;

    // ---- mistakes: an occasional late braking and a wide exit
    ai.mistakeCool -= dt;
    if (ai.mistakeCool <= 0 && ctx.phase === 'racing') {
      ai.mistakeCool = 25 + rng() * 60;
      const p = 0.06 + (100 - pct(car.entry.consistency)) * 0.012;
      const i = idxOf(car.s + 60);
      if (rng() < p && profile.phase[i] === -1 && !early) {
        ai.mistakeT = 2.6; ai.wide = 2.2 + rng() * 1.6;
        const nc = nextCorner(car.s, 250); ai.wideSide = nc.sign !== 0 ? -nc.sign : 1;
        car.lockup = 1;
      }
    }
    let mistakeF = 1;
    if (ai.mistakeT > 0) { ai.mistakeT -= dt; mistakeF = ai.mistakeT > 1.6 ? 1.035 : 0.86; if (ai.mistakeT <= 0) { ai.wide = 0; car.lockup = 0; } else if (ai.mistakeT < 1.6) car.lockup = 0; }
    if (ai.disturbed > 0) { ai.disturbed -= dt; mistakeF *= 0.9; }

    // ---- lateral motion
    let tgtOff = ai.tgtOff;
    let dTgt = lineD + tgtOff;
    if (driveMode && ai.haz) {
      const ho = ai.haz.car;
      const hd = ho ? ho.d : ai.haz.d;
      dTgt = hd + ai.haz.side * ai.haz.need;
    }
    // keep clear of cars alongside AND respect actual track walls / pitwall
    if (sideL < 0) dTgt = Math.min(dTgt, car.d + sideL); else if (sideL < 1e8) dTgt = Math.min(dTgt, car.d + sideL);
    if (sideR < 0) dTgt = Math.max(dTgt, car.d - sideR); else if (sideR < 1e8) dTgt = Math.max(dTgt, car.d - sideR);
    const limL = ai.wide > 0 ? Math.min(halfW + 1.2, wb.wallL) : wb.limL;
    const limR = ai.wide > 0 ? Math.min(halfW + 1.2, wb.wallR) : wb.limR;
    dTgt = clamp(dTgt, -limR, limL);
    const lineRate = (line.at(car.s + car.v * 0.05, 'd') - lineD) / 0.05 * (car.v > 1 ? 1 : 0);
    const evadingSlow = !!(driveMode && ai.haz) || !!(ai.pass && ai.pass.car && ai.pass.car.v < 6) || !!(lead && lead.v < 6 && leadGap < 26);
    const maxRate = evadingSlow
      ? clamp(Math.max(car.v * 0.14, 2.2), 2.2, 4.4)
      : clamp(car.v * 0.05, 0.6, 3.4) * (early ? 0.6 : 1);
    const want = clamp((dTgt - car.d) * (driveMode && ai.haz ? 3.2 : 2.6), -maxRate, maxRate);
    ai.dv *= Math.exp(-2.5 * dt);                             // lateral shove from contact decays
    let total;
    if (driveMode && ai.haz) {
      // [physics_engineer] Slew absolute track-lateral rate directly so fast S-bend line sweeps cannot drag an evading car back into a wreck/debris
      const prevTotal = Number.isFinite(car.dRate) ? car.dRate : 0;
      total = prevTotal + clamp(want - prevTotal, -14 * dt, 14 * dt) + ai.dv;
    } else {
      ai.offRate += clamp(want - ai.offRate, -9 * dt, 9 * dt);
      // total sideways speed includes the drift of the line itself; never close on a car alongside
      total = ai.offRate + ai.dv + lineRate;
    }
    if (sideL < 1e8 && total > 0) total = Math.min(total, Math.max(sideL, -0.4) * 3);
    if (sideR < 1e8 && total < 0) total = Math.max(total, -Math.max(sideR, -0.4) * 3);
    if (sideL < 0 && sideR < 0) total = (sideR - sideL) * 1.5;   // boxed in: sit in the middle
    // [physics_engineer] Prevent rapid racing-line lateral sweeps from carrying an outside car past limL/limR into tapering walls
    if (car.d > limL - 0.3 && total > 0) total = Math.min(total, Math.max(-2.5, (limL - car.d) * 3.5));
    if (car.d < -limR + 0.3 && total < 0) total = Math.max(total, Math.min(2.5, (-limR - car.d) * 3.5));
    const dRate = total - lineRate;
    ai.offRate = dRate - ai.dv;
    // racing line slope: d changes with s along the line as well
    const offNow = car.d - lineD;

    // ---- speed
    const offPen = 1 - 0.045 * clamp(Math.abs(offNow) / 3, 0, 1) * cornerness;
    // dirty air: a car close behind another loses a little grip in the corners
    const cornerF = offPen * (early ? 0.93 : 1) * mistakeF * (ai.blueT > 0 ? 0.94 : 1) * (1 - 0.022 * ai.ss);
    const otBonus = car.otArmed ? 1.6 : 0;
    const bonus = ai.ss * 4.2 + otBonus;
    let vT = targetV(car, car.s, cornerF, bonus);
    // look ahead for braking: v must be sheddable before each point
    let vBrake = 1e9;
    const span = Math.min(320, 30 + car.v * car.v / 22);
    for (let dist = 6; dist <= span; dist += dist < 60 ? 8 : 16) {
      const vt = targetV(car, car.s + dist / Math.max(0.6, line.at(car.s + dist * 0.5, 'stretch')), cornerF, bonus);
      const dec = brakeDecelMax(Math.max(vt, 25), perf) * 0.86 * car.speedF * car.speedF;
      const va = Math.sqrt(vt * vt + 2 * dec * dist);
      if (va < vBrake) vBrake = va;
    }
    let vLimit = Math.min(vT, vBrake, vAllow);
    if (ctx.debug && ctx.log && vAllow < car.v - 4 && vAllow < Math.min(vT, vBrake) && (ai.dbgLogT || 0) < ctx.raceTime - 1) { ai.dbgLogT = ctx.raceTime; ctx.log.push(`${ctx.raceTime.toFixed(1)} ${car.code} v ${(car.v * 3.6).toFixed(0)} allow ${(vAllow * 3.6).toFixed(0)} s ${car.s.toFixed(0)} ${ai.dbgWhy}`); }
    if (ctx.debug) { const vf = Math.min(vT, vBrake); const l = dt * Math.max(0, 1 - car.v / Math.max(1, vf)); if (vAllow < vf) { ai.dbgTraffic = (ai.dbgTraffic || 0) + l; if (blocker) { ai.dbgBy = ai.dbgBy || {}; ai.dbgBy[blocker.code] = (ai.dbgBy[blocker.code] || 0) + l; } } else ai.dbgFree = (ai.dbgFree || 0) + l; }
    if (car.status === 'FIN') vLimit = Math.min(vLimit, Math.max(25, targetV(car, car.s, 1, 0) * 0.62));
    if (ctx.yellowAt && ctx.yellowAt(car.s)) vLimit = Math.min(vLimit, Math.max(30, vT * 0.82));
    const aeroS = zones.mask[idxOf(car.s)] && car.v > 28 && cornerness < 0.15;
    const latFrac = clamp(car.v * car.v * Math.abs(line.at(car.s, 'k')) / latAccelMax(Math.max(car.v, 10), perf), 0, 1);
    let acc = driveAccelAt(car.v, perf, aeroS ? 'straight' : 'corner', latFrac, perf.deploy, car.otArmed) * car.speedF * (car.raceTime0 ? ai.launch : 1);
    acc += ai.ss * 0.3 * (RHO2 * CAR.CdA[aeroS ? 'straight' : 'corner'] * car.v * car.v) / perf.mass;
    acc -= G * here.slope;
    if (ctx.raceTime < 4) acc *= ai.launch;
    const v0 = car.v;
    if (car.v > vLimit + 0.05) {
      const hard = car.v > Math.min(vBrake, vAllow) + 0.05;
      // hard braking shares the tyre with cornering, as it does for the player's car: no straight-line stop in mid corner
      const bMax = brakeDecelMax(car.v, perf);
      const dec = hard ? Math.max(0.4 * bMax, Math.min(bMax, brakeDecelAt(car.v, perf, latFrac))) * 0.97 : Math.max(2.5, -acc + 1.5);
      car.v = Math.max(vLimit, car.v - dec * dt);
    } else car.v = Math.min(vLimit, car.v + Math.max(acc, -8) * dt);
    if (car.v < 0) car.v = 0;
    const aNow = (car.v - v0) / dt;
    car.throttle = aNow > -0.5 && car.v < vLimit + 0.3 ? clamp(0.25 + aNow / Math.max(acc, 1), 0.2, 1) : aNow >= -2.5 ? 0.15 : 0;
    car.brake = aNow < -3 ? clamp(-aNow / 45, 0.1, 1) : 0;
    car.aero = aeroS && car.throttle > 0.6 ? 'straight' : 'corner';

    // [physics_engineer] Stuck recovery (never ghost through solid cars!):
    // first actively steer to an open lane; if still wedged/crawling > 3.6 s (strictly <= 4.5 s), relocate cleanly.
    if (ctx.phase === 'racing' && car.v < 3.5 && ctx.raceTime > 3.5) {
      ai.stuckT += dt;
      if (ai.stuckT > 0.9 && !ai.pass && lead) {
        const roomL = wb.limL - lead.d, roomR = lead.d + wb.limR;
        const side = roomL >= roomR ? 1 : -1;
        ai.pass = { car: lead, side, need: 2.8 };
        ai.passT = 0; ai.passBad = 0;
      }
      if (ai.stuckT > 3.6 || (car.v < 1.2 && ai.stuckT > 2.6)) { recoverStuckCar(car, cars, player); return; }
    } else ai.stuckT = Math.max(0, ai.stuckT - dt * 1.5);
    ai.ghostT = 0;

    // ---- integrate
    const stretch = Math.max(0.5, 1 - car.d * kcHere);
    const dS = car.v * dt / stretch;
    const lineD2 = line.at(car.s + dS, 'd');
    car.s += dS; if (car.s >= L) car.s -= L;
    car.dist += dS;
    if (driveMode && ai.haz) {
      car.d += total * dt;
      car.d = clamp(car.d, -Math.min(halfW + 2.5, wb.wallR), Math.min(halfW + 2.5, wb.wallL));
      car.dRate = total;
    } else {
      car.d += (lineD2 - lineD) + dRate * dt;
      car.d = clamp(car.d, -Math.min(halfW + 2.5, wb.wallR), Math.min(halfW + 2.5, wb.wallL));
      car.dRate = dRate + (lineD2 - lineD) / Math.max(dt, 1e-4);
    }
  }

  // AI vs AI separation in track coordinates (cheap, never tunnels, never shoves a car into a wall).
  function resolvePairs(cars, ctx) {
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      if (a.isPlayer && !a.auto || a.status !== 'RUN' && a.status !== 'FIN' || a.pit && !a.pit.onTrack || a._inRecoil) continue;
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (b.isPlayer && !b.auto || b.status !== 'RUN' && b.status !== 'FIN' || b.pit && !b.pit.onTrack || b._inRecoil) continue;
        const dsg = path.delta(a.s, b.s);
        if (Math.abs(dsg) > cLen * 2.4 + 1.0) continue;
        const dd = b.d - a.d;
        const ptMid = path.at(((a.s + dsg * 0.5) % L + L) % L, tmpA);
        const kMid = Math.abs(ptMid.k);
        const stretchPair = clamp(1 - 0.5 * (a.d + b.d) * ptMid.k, 0.38, 1.45);
        const physAbs = Math.abs(dsg) * stretchPair;
        if (physAbs > cLen + 0.35) continue;
        const needD = cWid + 0.15 + Math.min(0.45, kMid * cLen * 1.15);
        if (Math.abs(dd) > needD) continue;
        const penS = (cLen + 0.35 - physAbs) / stretchPair, penD = needD - Math.abs(dd);
        if ((cLen + 0.35 - physAbs) < penD * 1.5 && physAbs > cLen * 0.6) {
          // nose to tail: the one behind drops back
          const rear = dsg > 0 ? a : b, front = dsg > 0 ? b : a;
          rear.s = (rear.s - penS + L) % L; rear.dist -= penS;
          if (rear.v > front.v) rear.v = Math.max(0, front.v - 0.5);
        } else {
          const sgn = dd >= 0 ? 1 : -1;
          const wbA = wallBounds(a.s);
          const wbB = wallBounds(b.s);
          const a0 = a.d, b0 = b.d;
          const a1 = clamp(a0 - sgn * penD * 0.5, -wbA.wallR, wbA.wallL);
          const movedA = Math.abs(a1 - a0);
          const remB = Math.max(0, penD - movedA);
          const b1 = clamp(b0 + sgn * remB, -wbB.wallR, wbB.wallL);
          const movedB = Math.abs(b1 - b0);
          const remA = Math.max(0, penD - movedA - movedB);
          a.d = remA > 0 ? clamp(a1 - sgn * remA, -wbA.wallR, wbA.wallL) : a1;
          b.d = b1;
          if (a.ai) a.ai.offRate = Math.min(a.ai.offRate, 0) * (dd >= 0 ? 1 : 0) + Math.max(a.ai.offRate, 0) * (dd >= 0 ? 0 : 1);
          if (b.ai) b.ai.offRate = Math.max(b.ai.offRate, 0) * (dd >= 0 ? 1 : 0) + Math.min(b.ai.offRate, 0) * (dd >= 0 ? 0 : 1);
        }
      }
    }
  }

  // World pose and cosmetic outputs for a path-following car.
  const poseOut = { steer: 0, moved: 0 };
  function poseCar(car, dt) {
    const p = path.at(car.s, tmpB);
    car.x = p.x + p.nx * car.d; car.z = p.z + p.nz * car.d; car.y = p.y;
    const k = line.at(car.s, 'k');
    if (car.inPit && car.pit) {
      // in the pit lane the car goes where its nose points: the heading follows the path it drives, it does not turn standing.
      // pitH is kept here: near the player the car is a rigid body whose own yaw (read back into car.h) trails its target.
      const far = car.pitX != null && (car.x - car.pitX) ** 2 + (car.z - car.pitZ) ** 2 > 64;
      if (!car.pitPose || far) { car.pitPose = true; car.pitH = Number.isFinite(car.h) && !far ? car.h : p.h; car.pitSteer = clamp(car.steerAngle || 0, -0.42, 0.42); }
      else if (car.v > 0.05) {
        car.pitH = PM.followHeading(car.pitH, car.x - car.pitX, car.z - car.pitZ, poseOut);
        if (poseOut.moved > 5e-4) car.pitSteer = clamp(poseOut.steer, -0.42, 0.42);
      }
      car.pitX = car.x; car.pitZ = car.z;
      car.h = car.pitH; car.steerAngle = car.pitSteer;
    } else {
      const prevH = car.pitPose ? null : car.roadPoseH;
      car.pitPose = false; car.pitX = null;
      const rel = Math.atan2(car.dRate || 0, Math.max(car.v, 8));
      car.h = p.h + rel;
      // A diagonal run along a straight needs no lock. Measure heading
      // change per metre, including both halves of an actual lane change.
      // Keep the last commanded heading separate from Rapier's contact pose.
      const moving = dt > 0 && car.v > 1 && Number.isFinite(prevH);
      const bend = moving ? wrapAngle(car.h - prevH) / (Math.max(car.v, 5) * dt) : k;
      const rack = car.v > 1 ? clamp(Math.atan(CAR.wheelbase * bend), -0.36, 0.36) : 0;
      const angle = moving ? lerp(car.steerAngle || 0, rack, 1 - Math.exp(-24 * dt)) : rack;
      car.steerAngle = Math.abs(angle) < 0.00035 ? 0 : angle;
      car.roadPoseH = car.h;
    }
    car.pitch = -Math.atan(p.slope);
    car.roll = clamp(car.v * car.v * k, -50, 50) * 0.0006;
    car.vx = Math.sin(car.h) * car.v; car.vz = Math.cos(car.h) * car.v;
    car.vy = (p.slope || 0) * car.v;
    let g = 1; while (g < 8 && car.v > CAR.gearTop[g - 1] * 0.955) g++;
    car.gear = g; car.rpm = clamp(car.v / CAR.gearTop[g - 1], 0.18, 1);
  }

  // Contact between the player's rigid body and a path-following car. Returns closing speed (m/s) or 0.
  function collidePlayer(body, car, pm) {
    const c = boxContact(body, car);
    if (!c) return 0;
    const m = pm, mo = perf.mass + 30;
    const rvx = car.vx - body.vx, rvz = car.vz - body.vz;
    const vn = rvx * c.nx + rvz * c.nz;                       // < 0: approaching
    const p = path.at(car.s, tmpB);
    // separate: split the correction
    const corr = c.depth + 0.01;
    body.x -= c.nx * corr * 0.5; body.z -= c.nz * corr * 0.5;
    const ox = c.nx * corr * 0.5, oz = c.nz * corr * 0.5;
    const dsC = ox * p.tx + oz * p.tz, ddC = ox * p.nx + oz * p.nz;
    car.s = (car.s + dsC + L) % L; car.dist += dsC; car.d += ddC;
    if (vn >= 0) return 0;
    const e = 0.18;
    const j = -(1 + e) * vn / (1 / m + 1 / mo);
    const jx = j * c.nx, jz = j * c.nz;
    body.applyImpulse(-jx, -jz, c.px, c.pz);
    // tangential friction (scrub when rubbing)
    const tx = -c.nz, tz = c.nx, vt = rvx * tx + rvz * tz;
    const jt = clamp(-vt / (1 / m + 1 / mo), -0.25 * j, 0.25 * j);
    body.applyImpulse(-jt * tx, -jt * tz, c.px, c.pz);
    const Jx = jx + jt * tx, Jz = jz + jt * tz;
    const dvLong = (Jx * p.tx + Jz * p.tz) / mo, dvLat = (Jx * p.nx + Jz * p.nz) / mo;
    car.v = Math.max(0, car.v + clamp(dvLong, -25, 25));
    if (car.ai) { car.ai.dv += clamp(dvLat, -6, 6); car.ai.disturbed = Math.max(car.ai.disturbed, Math.min(1.2, -vn * 0.12)); car.ai.pass = null; }
    return -vn;
  }

  return { initCar, step, poseCar, collidePlayer, nextCorner, targetV, idxOf };
}

// ------------------------------------------------------------------------------------------------
// Line-following driver for the player's rigid body: autopilot (tests, cool-down lap) and the steering/braking assists.
export function createAutopilot({ path, line, profile, perf }) {
  const tmp = {}, edgeTmp = {};
  // Share of straight-line braking left over where the lap is also cornering hard (friction circle), as a running sum
  // along the lap: braking distance through a fast kink counts for little, so the driver brakes before it, not in it.
  const pn = profile.n, pds = profile.ds, cum = new Float64Array(pn + 1);
  for (let i = 0; i < pn; i++) {
    const vp = Math.max(8, profile.v[i]), u = vp * vp * Math.abs(line.at(i * pds, 'k')) / latAccelMax(vp, perf);
    cum[i + 1] = cum[i] + Math.sqrt(Math.max(0.03, 1 - Math.min(1, u * u)));
  }
  const cumAt = s => { const L = pn * pds; const laps = Math.floor(s / L); const x = (s - laps * L) / pds; const i = Math.min(pn - 1, Math.floor(x)); return laps * cum[pn] + cum[i] + (cum[i + 1] - cum[i]) * (x - i); };
  return {
    // returns { steerAngle (rad, + left), throttle, brake, vTarget }
    drive(body, speedF = 0.97, minD = -1e9, maxD = 1e9) {
      const v = Math.max(body.speed, 5);
      const eNow = path.edge(body.s, edgeTmp);
      const margin = eNow.halfW - Math.abs(body.d);
      const lineDNow = line.at(body.s, 'd');
      const eLine = body.d - lineDNow;
      const offLine = Math.abs(eLine);
      const kNow = line.at(body.s, 'k');
      const kAhead = line.at(body.s + Math.min(16, 4 + v * 0.14), 'k');

      // Proven stable pure-pursuit lookahead on-track; slightly longer when rejoining from off-track
      const look = margin < 0
        ? clamp(10 + v * 0.28, 12, 32)
        : clamp(4 + v * 0.22, 5, 26);
      const sA = body.s + look;
      let dA = line.at(sA, 'd');
      if (minD <= maxD) dA = clamp(dA, minD, maxD);                   // room for cars alongside
      const pt = path.toWorld(sA, dA, tmp);
      const dx = pt.x - body.x, dz = pt.z - body.z;
      const fx = Math.sin(body.h), fz = Math.cos(body.h);
      const lon = dx * fx + dz * fz, lat = dx * fz - dz * fx;          // target in the car frame (+lat = left)
      const kap = 2 * lat / Math.max(lon * lon + lat * lat, 1);       // pure pursuit curvature

      // [physics_engineer] Vehicle-dynamics steering control:
      // 1) Keep front tyre slip angle near Pacejka peak (prevent terminal understeer plough at 12 deg slip, e.g. RBR T6)
      // 2) Counter-steer smoothly when rear slip exceeds ~5 deg (prevent high-speed trail-braking spin, e.g. Silverstone)
      const uLong = Math.max(body.u || body.speed || 0, 5);
      const wLat = body.w || 0;
      const rYaw = body.r || 0;
      const betaF = Math.atan2(wLat + CAR.a * rYaw, uLong);
      const betaR = Math.atan2(wLat - CAR.b * rYaw, uLong);
      let steerAngle = Math.atan(CAR.wheelbase * kap) + clamp(-wLat / v, -0.2, 0.2) * 0.3;
      const absBetaR = Math.abs(betaR);
      if (v > 8 && absBetaR > 0.075) {
        // Rear stepping out (e.g. downhill lift-off oversteer): taper pure-pursuit turn-in so it never fights counter-steer
        const pursuitGain = clamp(1 - (absBetaR - 0.075) / 0.10, 0, 1);
        steerAngle = Math.atan(CAR.wheelbase * kap) * pursuitGain
          + clamp(-wLat / v, -0.2, 0.2) * 0.3 * pursuitGain
          + Math.sign(betaR) * clamp((absBetaR - 0.075) * 1.65, 0, 0.38);
      }
      // Optimal front slip-angle ceiling at cornering speeds (> 18 m/s) so pure pursuit never over-drives front tyres past peak grip
      let frontSaturated = false;
      if (v > 18 && absBetaR < 0.12) {
        const alphaCap = 0.116; // ~6.65 deg (right at F1 front tyre peak grip)
        const relSteer = steerAngle - betaF;
        if (Math.abs(relSteer) > alphaCap) {
          frontSaturated = true;
          steerAngle = betaF + Math.sign(relSteer) * alphaCap;
        }
      }

      // speed: profile with wet-aware aero cornering limit & lookahead braking
      // In high-downforce corners, v_wet^2 * (|k| - muRel * mu0 * cL/m) = muRel * mu0 * G,
      // so fast sweepers drop much more than sqrt(muRel) when grip falls in the wet!
      const aq = body.aquaplane || 0;
      const gripScale = Math.min(1, speedF * speedF);
      const cornerGrip = gripScale * Math.max(0.45, 1 - 0.55 * aq);
      const mu0 = perf.mu * (gripScale < 0.93 ? 0.90 : 0.96);
      const cLm = RHO2 * CAR.ClA.corner / perf.mass;
      const targetAt = sQ => {
        let vt = profile.at(sQ) * speedF;
        if (cornerGrip < 0.93) {
          const kAbs = Math.abs(line.at(sQ, 'k'));
          const denom = kAbs - cornerGrip * mu0 * cLm;
          if (denom > 1e-5) {
            const vAeroWet = Math.sqrt((cornerGrip * mu0 * G) / denom);
            if (vAeroWet < vt) vt = vAeroWet;
          }
        }
        return vt;
      };
      let vT = targetAt(body.s), vB = 1e9;
      const span = Math.min(380, 35 + v * v / Math.max(5, 18 * cornerGrip)), c0 = cumAt(body.s);
      for (let dist = 6; dist <= span; dist += dist < 60 ? 8 : 16) {
        const vt = targetAt(body.s + dist);
        const dec = brakeDecelMax(Math.max(vt, 25), perf) * 0.84 * cornerGrip;
        const va = Math.sqrt(vt * vt + 2 * dec * Math.min(dist, (cumAt(body.s + dist) - c0) * pds + 4));
        if (va < vB) vB = va;
      }
      let vLim = Math.min(vT, vB);

      // [physics_engineer] Off-track, wash-out, and oversteer pedal discipline:
      // - Understeering wide with saturated fronts: lift throttle so weight shifts onto front tyres
      // - Rear sliding past ~4.8 deg while braking: release brake immediately so rear tyres regain lateral grip
      // - Off-track (margin < 0): shed speed gently so rejoining stays smooth and parallel
      const driftingOut = (body.d * (body.dRate || 0)) > 0.35;
      const understeerWash = frontSaturated && offLine > 1.2 && Math.max(Math.abs(kNow), Math.abs(kAhead)) > 0.005;
      const washingWide = (margin < 0.35 && offLine > 0.85 && driftingOut && Math.max(Math.abs(kNow), Math.abs(kAhead)) > 0.004) || understeerWash;
      let throttle = 0, brake = 0;
      if (margin < 0.0) {
        const vOff = Math.max(22, vLim * clamp(0.80 + margin * 0.05, 0.48, 0.80));
        if (body.speed > vOff + 1.0 && absBetaR < 0.09) brake = clamp((body.speed - vOff) / 4.5, 0.08, 0.45);
        else throttle = clamp((vOff - body.speed) / 1.5, 0, 0.55);
      } else if (body.speed > vLim + 0.3) {
        brake = clamp((body.speed - vLim) / 1.6, 0.2, 1);
        // no more brake than the tyres have left while the car is loaded up sideways
        const latCap = Math.max(3, latAccelMax(v, perf) * cornerGrip);
        const u = v * v * Math.abs(kNow) / latCap;
        if (u > 0.55) brake = Math.min(brake, Math.max(0.06, Math.sqrt(Math.max(0, 1 - Math.min(1, u * u))) * 0.95));
        // If rear slip angle is building under trail-braking, bleed off brake immediately to prevent spin
        if (v > 8 && absBetaR > 0.068) brake *= clamp(1 - (absBetaR - 0.068) / 0.028, 0, 1);
      } else {
        const slideMul = v > 8 && absBetaR > 0.082 ? clamp(1 - (absBetaR - 0.082) / 0.055, 0.0, 1) : 1;
        const washMul = washingWide ? 0.0 : (offLine > 3.5 ? 0.6 : 1);
        throttle = clamp((vLim - body.speed) / 0.7 + 0.15, 0, 1) * washMul * slideMul;
      }
      return { steerAngle, throttle, brake, vTarget: vLim };
    },
  };
}
