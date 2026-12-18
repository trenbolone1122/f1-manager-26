// F1 26 player car physics and the shared car performance model (gameplay_engineer).
// Pure math: no DOM, no Three.js. Runs under Node for tests.
// Conventions (CONTRACT.md): x east, z south, heading h with forward (sin h, cos h), left normal (cos h, -sin h),
// steering > 0 = left, d > 0 = left of the centreline, curvature k > 0 = left turn.

export const G = 9.81;
const RHO2 = 0.6125;                // half air density
const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const wrapAngle = a => { a %= TAU; if (a > Math.PI) a -= TAU; else if (a < -Math.PI) a += TAU; return a; };

// 2026 car. Numbers are a plausible reading of the 2026 technical rules (768 kg minimum, about 400 kW ICE plus 350 kW MGU-K,
// active aero with a low drag Straight Mode). `makePerf(lambda)` scales grip and power for per-circuit calibration.
export const CAR = {
  mass: 770, fuelPerLapKg: 1.25, length: 5.3, width: 1.9, wheelbase: 3.4, track: 1.62,
  a: 1.84, b: 1.56,                 // CG to front / rear axle (46 % front static)
  cgH: 0.27, Iz: 1150,
  mu: 1.72, muRearBias: 1.06,       // base tyre friction, rear tyres a little grippier (wider)
  alphaPeakF: 0.115, alphaPeakR: 0.10,
  ClA: { corner: 3.5, straight: 1.5 }, CdA: { corner: 1.18, straight: 0.72 }, aeroFront: 0.43,
  rolling: 0.013,
  Pice: 400e3, Pk: 350e3,
  taper: { normal: [80.6, 95.8], overtake: [93.6, 98.6] },   // MGU-K deployment ramps from full to zero between these speeds (m/s)
  brakeMaxG: 6.2, brakeBias: 0.57,
  steerLock: 0.36,
  gearTop: [27, 38, 48, 58, 68, 78, 89, 101],                 // speed at the limiter in each gear (m/s)
  ersFullDrainS: 36,                // seconds of full 350 kW deployment from 100 % (gameplay-scaled energy store)
};

export function makePerf(lambda = 1, opts = {}) {
  return { lambda, mu: CAR.mu * lambda * (opts.grip || 1), power: lambda * (opts.power || 1), mass: CAR.mass + (opts.fuelKg ?? 8), deploy: opts.deploy ?? 0.72 };
}

function taperOf(v, t) { return v <= t[0] ? 1 : v >= t[1] ? 0 : (t[1] - v) / (t[1] - t[0]); }

// Longitudinal model shared by the AI speed profile and the player.
export function dragForce(v, aero) { return RHO2 * CAR.CdA[aero] * v * v; }
export function downforce(v, aero) { return RHO2 * CAR.ClA[aero] * v * v; }
export function drivePower(v, perf, deploy, overtake) {
  return perf.power * (CAR.Pice + CAR.Pk * deploy * taperOf(v, overtake ? CAR.taper.overtake : CAR.taper.normal));
}
// Maximum lateral acceleration at speed v (whole car, both axles at their limit).
export function latAccelMax(v, perf, aero = 'corner') { return perf.mu * 0.985 * (G + downforce(v, aero) / perf.mass); }
export function brakeDecelMax(v, perf, aero = 'corner') {
  const grip = perf.mu * 0.97 * (G + downforce(v, aero) / perf.mass);
  return Math.min(grip, CAR.brakeMaxG * G) + (dragForce(v, aero) + CAR.rolling * perf.mass * G) / perf.mass;
}
export function driveAccelMax(v, perf, aero = 'corner', deploy = perf.deploy, overtake = false) {
  const vv = Math.max(v, 6);
  const Fz = perf.mass * G + downforce(v, aero);
  // rear axle load with weight transfer under acceleration (about 60 % of the car) limits traction
  const trac = perf.mu * CAR.muRearBias * 0.97 * Fz * 0.60;
  const F = Math.min(drivePower(v, perf, deploy, overtake) / vv, trac);
  return (F - dragForce(v, aero) - CAR.rolling * perf.mass * G) / perf.mass;
}

// Friction-circle versions used by the speed profile: latFrac = share of lateral grip already in use (0..1).
// Share of the grip left for driving or braking at a given share of the cornering limit. Tighter than a friction circle:
// a real car (and the rigid body here) loses some to load transfer and to the axle that saturates first.
function combined(latFrac) { return Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, latFrac), 1.45)), 0.69); }
export function driveAccelAt(v, perf, aero, latFrac, deploy = perf.deploy, overtake = false) {
  const vv = Math.max(v, 6);
  const Fz = perf.mass * G + downforce(v, aero);
  const trac = perf.mu * CAR.muRearBias * 0.97 * Fz * 0.60 * combined(latFrac);
  const F = Math.min(drivePower(v, perf, deploy, overtake) / vv, trac);
  return (F - dragForce(v, aero) - CAR.rolling * perf.mass * G) / perf.mass;
}
export function brakeDecelAt(v, perf, latFrac) {
  const grip = perf.mu * 0.97 * (G + downforce(v, 'corner') / perf.mass) * combined(latFrac);
  return Math.min(grip, CAR.brakeMaxG * G) + (dragForce(v, 'corner') + CAR.rolling * perf.mass * G) / perf.mass;
}

// Tyre helpers shared with the AI.
export const DEFAULT_TYRES = { S: { pace: 0, wear: 0.055, cliff: 0.72 }, M: { pace: 0.007, wear: 0.036, cliff: 0.78 }, H: { pace: 0.013, wear: 0.025, cliff: 0.84 },
  I: { pace: 0.08, wear: 0.03, cliff: 0.8 }, W: { pace: 0.14, wear: 0.025, cliff: 0.8 } };
export function tyreSpec(tyreModel, c) {
  const t = (tyreModel && tyreModel[c]) || DEFAULT_TYRES[c] || DEFAULT_TYRES.M, d = DEFAULT_TYRES[c] || DEFAULT_TYRES.M;
  const num = (...v) => { for (const x of v) if (typeof x === 'number' && isFinite(x)) return x; return undefined; };
  return { pace: num(t.pace, t.paceOffset, t.offset, d.pace), wear: num(t.wear, t.wearPerLap, t.deg, d.wear), cliff: num(t.cliff, d.cliff) };
}
export function wearGrip(w, cliff) { return w <= cliff ? 1 - 0.055 * (w / cliff) : 0.945 - 0.22 * Math.min(1, (w - cliff) / Math.max(0.05, 1 - cliff)); }
export function tempGrip(T) { return T < 85 ? 1 - 0.0028 * (85 - T) : T > 110 ? 1 - 0.004 * Math.min(40, T - 110) : 1; }

// Magic-formula style normalised lateral force: peak 1 at |alpha| = peak, about 0.75 when sliding.
function tyreCurve(alpha, peak) {
  const B = 1.7321 / peak;
  return Math.sin(1.5 * Math.atan(B * alpha));
}

const tmpAt = {}, tmpAt2 = {};
let edgeTmp;

/**
 * Player car rigid body in the world XZ plane.
 * opts: { path, perf, tyreModel, assists, compound, fuelLaps, lapLength }
 */
export function createPlayerCar(opts) {
  const path = opts.path;
  const car = {
    isBody: true,
    x: 0, y: 0, z: 0, h: 0, pitch: 0, roll: 0,
    u: 0, w: 0, r: 0,               // local forward / left velocity, yaw rate
    vx: 0, vz: 0, speed: 0,
    s: 0, d: 0, rel: 0,             // track coordinates and heading relative to the track
    steer: 0, steerAngle: 0, throttle: 0, brake: 0,
    gear: 1, rpm: 0.2, shiftT: 0, limiter: false, reverse: false,
    aero: 'corner', aeroManual: false,
    ers: 0.6, deploy: 0, overtakeActive: false,
    slip: 0, lockup: 0, wheelspin: 0, surface: 'track', rumble: 0, offTrack: false, onKerb: false,
    ax: 0, ay: 0,
    tyres: { compound: opts.compound || 'M', wear: [0, 0, 0, 0], temp: [80, 80, 80, 80], age: 0 },
    fuelKg: (opts.fuelLaps ?? 3) * CAR.fuelPerLapKg, damage: 0,
    perf: opts.perf, assists: Object.assign({ steering: 1, braking: 1, traction: 2, gears: 'auto', aero: 'auto' }, opts.assists || {}),
    wallHit: 0, lastImpact: 0,
  };
  let spec = tyreSpec(opts.tyreModel, car.tyres.compound);
  let axF = 0;                       // filtered longitudinal accel for weight transfer
  let stopT = 0;
  const lapLen = opts.lapLength || path.length;
  const wearMul = opts.wearMul || 1;

  car.setCompound = c => { car.tyres.compound = c; car.tyres.wear = [0, 0, 0, 0]; car.tyres.temp = [78, 78, 78, 78]; car.tyres.age = 0; spec = tyreSpec(opts.tyreModel, c); };
  car.place = (s, d, v = 0, hOff = 0) => {
    const p = path.toWorld(s, d), a = path.at(s, tmpAt);
    car.x = p.x; car.z = p.z; car.y = a.y; car.h = a.h + hOff; car.s = ((s % path.length) + path.length) % path.length; car.d = d; car.pitSide = null;
    car.u = v; car.w = 0; car.r = 0; car.speed = Math.abs(v); car.rel = hOff;
    car.vx = Math.sin(car.h) * v; car.vz = Math.cos(car.h) * v;
    car.steer = 0; car.steerAngle = 0; car.reverse = false; stopT = 0; axF = 0;
    car.gear = gearFor(v); car.rpm = rpmFor(v, car.gear);
  };
  function gearFor(v) { let g = 1; while (g < 8 && v > CAR.gearTop[g - 1] * 0.955) g++; return g; }
  function rpmFor(v, g) { return clamp(Math.abs(v) / CAR.gearTop[g - 1], 0.18, 1.02); }
  car.gripNow = () => {
    const t = car.tyres;
    const wAvg = (t.wear[0] + t.wear[1] + t.wear[2] + t.wear[3]) / 4, TAvg = (t.temp[0] + t.temp[1] + t.temp[2] + t.temp[3]) / 4;
    return wearGrip(wAvg, spec.cliff) * tempGrip(TAvg) / (1 + 2.1 * spec.pace) * (1 - 0.10 * car.damage);
  };
  // Grip now relative to the same tyre when fresh and in its window (wear, temperature, damage).
  car.gripRel = () => {
    const t = car.tyres;
    const wAvg = (t.wear[0] + t.wear[1] + t.wear[2] + t.wear[3]) / 4, TAvg = (t.temp[0] + t.temp[1] + t.temp[2] + t.temp[3]) / 4;
    return wearGrip(wAvg, spec.cliff) * tempGrip(TAvg) * (1 - 0.10 * car.damage);
  };
  // Largest useful front wheel angle at this speed: kinematic angle for the grip-limited radius plus the peak slip angle.
  car.steerLimit = (v, level) => {
    const m = car.perf.mass + car.fuelKg;
    const aLat = car.perf.mu * car.gripNow() * (G + downforce(v, 'corner') / m);
    const kMax = aLat / Math.max(v * v, 25);
    const over = level === 0 ? 2.0 : level === 1 ? 1.22 : 1.12;
    return Math.min(CAR.steerLock, CAR.wheelbase * kMax + CAR.alphaPeakF * over);
  };

  /**
   * One fixed step. ctl: { steer -1..1, throttle 0..1, brake 0..1, overtake bool, gearUp, gearDown, aeroToggle (edge flags) }
   * env: { straightZone bool, overtakeArmed bool, limiter m/s|0, slipstream 0..1, lineSteer? rad (assist target), brakeAssistV? m/s, brakeAssistCap? 0..1 (most brake the assist may apply), trafficV? m/s, trafficLift? m/s, trafficBrake? 0..1, launchHold? bool }
   */
  car.step = (dt, ctl, env) => {
    const A = car.assists, perf = car.perf;
    const m = perf.mass + car.fuelKg;
    const sub = 2, h = dt / sub;

    // --- track coordinates and surface under the four wheels
    const pr = path.project(car.x, car.z, car.s);
    car.s = pr.s; car.d = pr.d;
    const pa = path.at(car.s, tmpAt);
    car.rel = wrapAngle(car.h - pa.h);
    const cr = Math.cos(car.rel), sr = Math.sin(car.rel);
    const halfT = CAR.track / 2;
    let gF = 0, gR = 0, dragSurf = 0, dragYaw = 0, rumble = 0, worst = 'track', offN = 0, kerbN = 0;
    for (let i = 0; i < 4; i++) {
      const lon = i < 2 ? CAR.a : -CAR.b, lat = (i % 2 === 0 ? halfT : -halfT);
      const ws = car.s + lon * cr - lat * sr, wd = car.d + lon * sr + lat * cr;
      const sf = path.surface(ws, wd);
      if (i === 0) car.inPitLane = !!sf.pit;
      if (i < 2) gF += sf.grip * 0.5; else gR += sf.grip * 0.5;
      dragSurf += sf.drag * 0.25; dragYaw += sf.drag * (i % 2 === 0 ? 1 : -1) * 0.25;
      if (sf.rumble > rumble) rumble = sf.rumble;
      if (sf.type === 'kerb') kerbN++;
      if (sf.type !== 'track' && sf.type !== 'kerb') { offN++; worst = sf.type; }
    }
    car.surface = offN >= 2 ? worst : kerbN >= 1 ? 'kerb' : 'track';
    car.onKerb = kerbN > 0; car.rumble = rumble * clamp(car.speed / 30, 0, 1);
    car.offTrack = Math.abs(car.d) > pa.halfW + 1.0;

    // --- steering: speed-sensitive rate and lock so a keyboard works at 300 km/h and in a hairpin
    const spd = car.speed;
    let target = clamp(ctl.steer || 0, -1, 1);
    const away = Math.abs(target) > Math.abs(car.steer) && target * car.steer >= 0;
    const rate = away ? lerp(5.0, 2.0, clamp(spd / 85, 0, 1)) : 7.5;
    car.steer += clamp(target - car.steer, -rate * dt, rate * dt);
    const lim = car.steerLimit(spd, A.steering);
    let delta = car.steer * lim;
    if (env.lineSteer != null) {     // steering assist 2 or autopilot: blend toward the line-following angle
      const wgt = env.lineSteerWeight ?? 0.5;
      delta = lerp(delta, clamp(env.lineSteer, -CAR.steerLock, CAR.steerLock), wgt);
    }

    // --- pedals, gears, aero, ERS decisions
    let thr = clamp(ctl.throttle || 0, 0, 1), brk = clamp(ctl.brake || 0, 0, 1);
    const thrIn = thr;
    if (env.launchHold) thr = 0;     // full braking assist holds the car on the grid until the lights go out
    if (env.brakeAssistV != null && A.braking >= 2 && spd > env.brakeAssistV + 1.5) { brk = Math.max(brk, Math.min(env.brakeAssistCap ?? 1, clamp((spd - env.brakeAssistV) / 6, 0.25, 1))); thr = 0; }
    // full braking assist in traffic: lift to keep a gap, then brake, rather than run into the car directly ahead
    if (env.trafficLift != null && A.braking >= 2 && spd > env.trafficLift) thr = Math.min(thr, clamp(1 - (spd - env.trafficLift) / 1.5, 0, 1));
    if (env.trafficV != null && A.braking >= 2 && spd > env.trafficV) {
      thr = Math.min(thr, clamp(1 - (spd - env.trafficV) / 1.5, 0, 1));
      if (spd > env.trafficV + 1) brk = Math.max(brk, clamp((spd - env.trafficV - 1) / 4, 0.12, 1));
    }
    if (env.trafficBrake > 0.05 && A.braking >= 2) { brk = Math.max(brk, env.trafficBrake); thr = 0; }   // mirror a close car ahead that is braking
    // reverse: hold brake at a standstill
    if (!car.reverse) {
      if (spd < 0.6 && brk > 0.5 && thr < 0.1 && !env.noReverse) { stopT += dt; if (stopT > 0.45) car.reverse = true; } else stopT = 0;
    } else if (thr > 0.1 || (brk < 0.1 && car.u > -0.5)) { car.reverse = false; stopT = 0; }
    if (env.limiter && car.u > env.limiter) { thr = 0; if (car.u > env.limiter + 0.6) brk = Math.max(brk, clamp((car.u - env.limiter) / 5, 0.15, 1)); }
    car.limiter = !!env.limiter && car.u > env.limiter - 0.5;

    if (A.gears === 'auto') {
      if (car.shiftT <= 0) {
        if (car.gear < 8 && car.u > CAR.gearTop[car.gear - 1] * 0.962) { car.gear++; car.shiftT = 0.07; car.shifted = 1; }
        else if (car.gear > 1 && car.u < CAR.gearTop[car.gear - 2] * 0.80) { car.gear--; car.shiftT = 0.05; car.shifted = -1; }
      }
    } else {
      if (ctl.gearUp && car.gear < 8) { car.gear++; car.shiftT = 0.07; car.shifted = 1; }
      if (ctl.gearDown && car.gear > 1 && car.u < CAR.gearTop[car.gear - 2] * 1.0) { car.gear--; car.shiftT = 0.05; car.shifted = -1; }
    }
    if (car.shiftT > 0) car.shiftT -= dt;
    car.rpm = car.reverse ? clamp(Math.abs(car.u) / 12, 0.18, 1) : rpmFor(car.u, car.gear);
    let pf = car.rpm >= 1.0 ? 0 : car.rpm < 0.62 ? clamp(0.45 + 0.9 * car.rpm, 0, 1) : 1;   // power available vs revs
    if (car.gear === 1) pf = Math.max(pf, 0.75);
    if (car.shiftT > 0) pf *= 0.35;

    // active aero: Straight Mode only inside a zone, at speed, on power and nearly straight
    if (ctl.aeroToggle) car.aeroManual = !car.aeroManual;
    const zoneOk = !!env.straightZone && brk < 0.05 && Math.abs(delta) < 0.05 && spd > 28 && car.surface !== 'grass' && car.surface !== 'gravel';
    const want = A.aero === 'manual' ? car.aeroManual : thr > 0.6;
    const newAero = zoneOk && want ? 'straight' : 'corner';
    if (newAero !== car.aero) { car.aeroChanged = newAero; car.aero = newAero; }
    if (!env.straightZone) car.aeroManual = false;

    // ERS
    const boost = !!ctl.overtake && car.ers > 0.01 && thr > 0.5;
    const armed = !!env.overtakeArmed;
    let dep = thr > 0.2 ? clamp(car.ers / 0.5, 0, 1) : 0;
    if (boost) dep = 1;
    car.overtakeActive = boost;
    const otTaper = boost && armed;
    const tap = taperOf(spd, otTaper ? CAR.taper.overtake : CAR.taper.normal);
    car.deploy = dep * tap * thr;

    // --- forces (2 substeps)
    const aero = car.aero;
    const grip = car.gripNow();
    const slipstream = env.slipstream || 0;
    let slipAcc = 0, lockAcc = 0, spinAcc = 0, latUse = 0, lonUse = 0;
    for (let k = 0; k < sub; k++) {
      const u = car.u, w = car.w, r = car.r;
      const v2 = u * u + w * w, v = Math.sqrt(v2);
      const DF = downforce(v, aero) * (1 - 0.25 * slipstream) * (1 - 0.12 * car.damage);
      const Fdrag = dragForce(v, aero) * (1 - 0.32 * slipstream) * (1 + 0.1 * car.damage);
      // vertical loads
      const crest = clamp(1 + (env.vcurv || 0) * v2 / G, 0.5, 1.6);
      const W = m * G * crest;
      const dFz = clamp(m * axF * CAR.cgH / CAR.wheelbase, -0.42 * W, 0.42 * W);
      const FzF = Math.max(200, W * CAR.b / CAR.wheelbase + DF * CAR.aeroFront - dFz);
      const FzR = Math.max(200, W * CAR.a / CAR.wheelbase + DF * (1 - CAR.aeroFront) + dFz);
      const muF = perf.mu * grip * gF * (1 - 0.04 * (FzF / (W * 0.5) - 1) * 0.25);
      const muR = perf.mu * CAR.muRearBias * grip * gR * (1 - 0.04 * (FzR / (W * 0.5) - 1) * 0.25);
      const FmaxF = muF * FzF, FmaxR = muR * FzR;

      // slip angles
      const uc = Math.max(Math.abs(u), 5);
      const sgn = u >= -0.5 ? 1 : -1;
      let aR = Math.atan2(w - CAR.b * r, uc) * sgn;
      // countersteer help: steer into a rear slide
      let dlt = delta;
      if (A.steering >= 1 && v > 8) {
        const ex = Math.abs(aR) - CAR.alphaPeakR * 0.8;
        if (ex > 0) dlt = clamp(delta + Math.sign(aR) * ex * (A.steering >= 2 ? 1.3 : 0.9), -CAR.steerLock, CAR.steerLock);
      }
      const aF = (Math.atan2(w + CAR.a * r, uc) - dlt * sgn) * sgn;
      const cF = tyreCurve(aF, CAR.alphaPeakF), cR = tyreCurve(aR, CAR.alphaPeakR);

      // longitudinal demand
      let FxF = 0, FxR = 0, locked = 0, spin = 0;
      const vv = Math.max(Math.abs(u), 5);
      if (car.reverse) {
        FxR = brk > 0.05 ? (u > -8 ? -0.35 * FmaxR * brk : 0) : 0;
        if (thr > 0.05) { const Fb = thr * m * G * 2; FxF = Fb * 0.5; FxR = Fb * 0.5; }
      } else {
        const P = perf.power * (CAR.Pice * pf + CAR.Pk * car.deploy / Math.max(thr, 0.2)) * thr;
        let Fdrive = P / vv;
        if (thr < 0.02 && u > 3) Fdrive = -m * (0.6 + 0.9 * car.rpm);               // engine braking and lift-off harvest
        // traction
        const latCapR = Math.sqrt(Math.max(0, 1 - Math.min(1, cR * cR) * 0.92));
        const tcCap = FmaxR * (A.traction >= 2 ? 0.96 * latCapR : A.traction === 1 ? Math.max(0.6, 1.12 * latCapR) : 9);
        if (Fdrive > tcCap) Fdrive = tcCap;
        if (Fdrive > FmaxR) { spin = clamp((Fdrive - FmaxR) / FmaxR, 0, 1); }
        FxR = Fdrive;
        if (brk > 0) {
          const Fb = brk * CAR.brakeMaxG * G * m;
          let bF = Fb * CAR.brakeBias, bR = Fb * (1 - CAR.brakeBias);
          if (A.braking >= 1) {      // ABS: lateral force keeps priority, brakes use what is left of the friction circle
            const lcF = Math.sqrt(Math.max(0.05, 1 - cF * cF)), lcR = Math.sqrt(Math.max(0.02, 1 - cR * cR * 1.08));
            // rebalance so both axles work at their limit
            const tot = bF + bR, capF = FmaxF * 0.97 * lcF, capR = Math.max(0, FmaxR * 0.94 * lcR + Math.min(0, Fdrive));
            const want = Math.min(tot, capF + capR);
            bF = Math.min(capF, want * capF / (capF + capR)); bR = want - bF;
          } else {
            if (bF > FmaxF) locked = clamp((bF - FmaxF) / FmaxF * 3, 0.3, 1);
          }
          if (u > 0.3) { FxF -= bF; FxR -= bR; } else if (FxR <= 0) { FxF = 0; FxR = 0; }
        }
      }
      // combined slip: friction circle per axle
      let latCF, latCR;
      {
        const rF = Math.abs(FxF) / FmaxF;
        if (rF > 1) { FxF = Math.sign(FxF) * FmaxF * 0.9; latCF = 0.22; } else latCF = Math.sqrt(1 - rF * rF * 0.98);
        const rR = Math.abs(FxR) / FmaxR;
        if (rR > 1) { FxR = Math.sign(FxR) * FmaxR * 0.88; latCR = 0.35; } else latCR = Math.sqrt(1 - rR * rR * 0.98);
      }
      // the lateral force follows the slip curve until it meets what the friction circle leaves after drive or brake force
      const FyF = -clamp(cF, -latCF, latCF) * FmaxF, FyR = -clamp(cR, -latCR, latCR) * FmaxR;
      const cd = Math.cos(dlt), sd = Math.sin(dlt);

      // resistances
      const dirU = u > 0.05 ? 1 : u < -0.05 ? -1 : 0;
      const dS = dragSurf * clamp(v / 14, 0.12, 1);        // surface drag is a deceleration (m/s^2); fades at walking pace so nobody gets beached
      const Fres = (Fdrag + CAR.rolling * W + dS * m) * dirU;
      const Fgrav = -m * G * pa.slope * cr;
      const Fx = FxR + FxF * cd - FyF * sd - Fres + Fgrav;
      const Fy = FyR + FyF * cd + FxF * sd - dS * m * 0.35 * clamp(w, -3, 3) + m * G * pa.slope * sr;
      const Mz = CAR.a * (FyF * cd + FxF * sd) - CAR.b * FyR - dragYaw * clamp(v / 14, 0.12, 1) * m * halfT * dirU;

      const ax = Fx / m, ay = Fy / m;
      car.u += (ax + w * r) * h; car.w += (ay - u * r) * h; car.r += (Mz / CAR.Iz) * h;
      // low speed: settle
      if (Math.abs(car.u) < 2.5) { const f = Math.exp(-6 * h); car.w *= f; car.r *= Math.abs(car.u) < 0.8 ? f : 1; }
      if (!car.reverse && car.u < 0 && brk > 0 && thr < 0.05 && u >= 0) car.u = 0;       // brakes do not push backwards
      if (!car.reverse && thr < 0.02 && Math.abs(car.u) < 0.25 && Math.abs(pa.slope) < 0.03) car.u *= 0.9;
      if (!car.reverse && thr < 0.02 && Math.abs(car.u) < 0.6 && (brk > 0.05 || env.hold)) { car.u = 0; car.w = 0; car.r = 0; }   // brakes hold the car on a slope
      car.h = wrapAngle(car.h + car.r * h);
      const fx = Math.sin(car.h), fz = Math.cos(car.h), lx = fz, lz = -fx;
      car.vx = car.u * fx + car.w * lx; car.vz = car.u * fz + car.w * lz;
      car.x += car.vx * h; car.z += car.vz * h;
      axF += (ax - axF) * Math.min(1, h * 14);
      car.ax = ax; car.ay = ay;
      slipAcc += Math.max(Math.abs(aF) / CAR.alphaPeakF, Math.abs(aR) / CAR.alphaPeakR);
      lockAcc += locked; spinAcc += spin;
      latUse += Math.min(1.5, (Math.abs(cF) + Math.abs(cR)) * 0.5); lonUse += Math.min(1.5, (Math.abs(FxF) / FmaxF + Math.abs(FxR) / FmaxR) * 0.5);
    }
    car.speed = Math.hypot(car.u, car.w);
    car.steerAngle = delta;
    car.throttle = env.launchHold ? thrIn : thr; car.brake = brk;
    if (env.launchHold) car.rpm = Math.max(car.rpm, 0.18 + 0.6 * thrIn);   // revs on the clutch
    const sl = slipAcc / sub;
    car.slip = clamp((sl - 0.9) / 1.2, 0, 1) * clamp(car.speed / 12, 0, 1);
    car.lockup = lockAcc / sub; car.wheelspin = spinAcc / sub;

    // --- ERS energy
    const drain = car.deploy * (armed && boost ? 0.6 : 1) / CAR.ersFullDrainS;
    let harvest = 0;
    if (brk > 0.05 && car.u > 8) harvest = 0.125 * Math.min(1, brk * 1.5) * clamp(car.u / 40, 0.3, 1);
    else if (thr < 0.05 && car.u > 10) harvest = 0.045;
    else if (thr > 0.9 && tap < 0.05) harvest = 0.004;
    car.ers = clamp(car.ers + (harvest - drain) * dt, 0, 1);

    // --- tyres: wear by distance and by how hard they work; temperature follows the work rate
    const use = (latUse * latUse + lonUse * lonUse) / (sub * sub);
    const dist = car.speed * dt;
    const t = car.tyres;
    const wearBase = spec.wear * wearMul / lapLen * dist * (0.45 + 1.25 * use) + (car.lockup * 0.0025 + car.wheelspin * 0.0012 + car.slip * 0.0006) * dt;
    const sideL = clamp(1 - car.ay / 60, 0.6, 1.4), sideR = 2 - sideL;               // left turn (ay > 0) loads the right tyres
    const frontX = 1 + (car.lockup > 0 ? 2 : 0), rearX = 1 + (car.wheelspin > 0 ? 1.5 : 0);
    t.wear[0] = Math.min(1, t.wear[0] + wearBase * sideL * frontX); t.wear[1] = Math.min(1, t.wear[1] + wearBase * sideR * frontX);
    t.wear[2] = Math.min(1, t.wear[2] + wearBase * sideL * rearX * 1.05); t.wear[3] = Math.min(1, t.wear[3] + wearBase * sideR * rearX * 1.05);
    const Tt = 62 + 34 * Math.min(1.4, use) + 0.16 * car.speed + 45 * car.slip;
    for (let i = 0; i < 4; i++) {
      const side = i % 2 === 0 ? sideL : sideR;
      const extra = (i < 2 ? car.lockup * 60 : car.wheelspin * 50);
      const tgt = Tt * (0.9 + 0.1 * side) + extra;
      t.temp[i] += (tgt - t.temp[i]) * dt / (tgt > t.temp[i] ? 9 : 16);
    }
    car.fuelKg = Math.max(0, car.fuelKg - CAR.fuelPerLapKg * dist / lapLen * (0.4 + 0.6 * thr));

    // --- walls (always present; clamp so the car can never pass one) and the pit wall
    car.wallHit = 0;
    if (!env.noWalls) {
      const pr2 = path.project(car.x, car.z, car.s);
      const e = path.edge(pr2.s, edgeTmp || (edgeTmp = {}));
      const half = CAR.width * 0.5 + Math.abs(sr) * (CAR.length * 0.5 - CAR.width * 0.5);
      let over = pr2.d > 0 ? pr2.d + half - e.wallL : -pr2.d + half - e.wallR;
      let side = pr2.d > 0 ? 1 : -1;                     // push direction is -side * left normal
      if (e.pitWallD != null) {
        const pw = e.pitWallD, ps = pw > 0 ? 1 : -1, ad = pr2.d * ps, aw = Math.abs(pw);
        if (car.pitSide == null) car.pitSide = ad > aw ? 1 : 0;
        if (car.pitSide === 0) { const o2 = ad + half - (aw - 0.3); if (o2 > over) { over = o2; side = ps; } }
        else { const o2 = (aw + 0.3) - (ad - half); if (o2 > over) { over = o2; side = -ps; } }
      } else car.pitSide = null;
      if (over > 0) {
        const a2 = path.at(pr2.s, tmpAt2);
        const nx = -side * a2.nx, nz = -side * a2.nz;
        car.x += nx * over; car.z += nz * over;
        const vn = car.vx * nx + car.vz * nz;
        if (vn < 0) {
          const tx = a2.tx, tz = a2.tz;
          let vt = car.vx * tx + car.vz * tz;
          const hit = -vn;
          vt *= Math.max(0, 1 - 0.25 * Math.min(1, hit / 8) - 0.6 * dt);     // scrub along the wall
          const vnew = hit * 0.18;
          car.vx = tx * vt + nx * vnew; car.vz = tz * vt + nz * vnew;
          const fx = Math.sin(car.h), fz = Math.cos(car.h);
          car.u = car.vx * fx + car.vz * fz; car.w = car.vx * fz - car.vz * fx;
          // rotate the nose along the wall, damp the spin
          const along = wrapAngle((vt >= 0 ? a2.h : a2.h + Math.PI) - car.h);
          car.r = car.r * 0.5 + clamp(along, -0.6, 0.6) * Math.min(6, 1.5 + hit * 0.4);
          car.wallHit = hit;
          if (hit > 6) car.damage = Math.min(1, car.damage + (hit - 6) * 0.012);
        }
      }
    }

    // --- pose on the surface
    const pb = path.at(car.s, tmpAt);
    car.y = pb.y + (car.onKerb ? 0.02 : 0);
    car.pitch = -Math.atan(pb.slope) * cr - clamp(axF, -60, 20) * 0.00045;
    car.roll = clamp(car.ay, -60, 60) * 0.0006 + Math.atan(pb.slope) * sr;
    car.speed = Math.hypot(car.vx, car.vz);
    return car;
  };

  // Apply an impulse (N s) at a world point; used by car-to-car contact.
  car.applyImpulse = (jx, jz, px, pz) => {
    const m = car.perf.mass + car.fuelKg;
    car.vx += jx / m; car.vz += jz / m;
    const rx = px - car.x, rz = pz - car.z;
    // yaw (about +Y, positive = left turn): torque_y = rz*Fx - rx*Fz
    car.r += (rz * jx - rx * jz) / (CAR.Iz * 1.6);
    car.r = clamp(car.r, -3.5, 3.5);
    const fx = Math.sin(car.h), fz = Math.cos(car.h);
    car.u = car.vx * fx + car.vz * fz; car.w = car.vx * fz - car.vz * fx;
  };
  return car;
}

// ---------------------------------------------------------------------------------------------
// Oriented box contact between two cars. a, b: { x, z, h, vx, vz } with half extents hl, hw.
// Returns null or { nx, nz (from a to b), depth, px, pz }.
const HL = CAR.length / 2, HW = CAR.width / 2;
export function boxContact(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > 36) return null;
  const axes = [[Math.sin(a.h), Math.cos(a.h)], [Math.cos(a.h), -Math.sin(a.h)], [Math.sin(b.h), Math.cos(b.h)], [Math.cos(b.h), -Math.sin(b.h)]];
  let best = Infinity, bx = 0, bz = 0;
  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0], az = axes[i][1];
    const ra = HL * Math.abs(ax * axes[0][0] + az * axes[0][1]) + HW * Math.abs(ax * axes[1][0] + az * axes[1][1]);
    const rb = HL * Math.abs(ax * axes[2][0] + az * axes[2][1]) + HW * Math.abs(ax * axes[3][0] + az * axes[3][1]);
    const dist = dx * ax + dz * az;
    const pen = ra + rb - Math.abs(dist);
    if (pen <= 0) return null;
    if (pen < best) { best = pen; const sg = dist >= 0 ? 1 : -1; bx = ax * sg; bz = az * sg; }
  }
  return { nx: bx, nz: bz, depth: best, px: a.x + dx * 0.5, pz: a.z + dz * 0.5 };
}
