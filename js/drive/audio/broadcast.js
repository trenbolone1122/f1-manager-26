// Physical car speeds drive pitch, even during fast forward. The view's vx/vz
// are presentation velocities (already scaled by race speed), so don't use them.
import { raceGearRpm, RPM_IDLE, RPM_SPAN, RPM_LIMITER } from './engine.js';
import { micCutoff } from './recorded-engine.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
const sat = x => clamp(x, 0, 1);
const isLive = c => c && !c.hidden && !c.out && !(c.garage && c.gar >= 0.99);

function tachometer(a, c, speed, grid, lights) {
  if (c.rpm > 100 && c.gear > 0) {
    a.gear = c.gear; a.rpm = c.rpm;
  } else raceGearRpm(speed, c.inPit, c.out, a.gear, a);
  let throttle = sat(c.throttle ?? (speed > 3 ? 0.7 : 0));
  if (grid) {
    // Raise the revs on the clutch as the lights accumulate, then let it bite.
    throttle = lights ? 0.18 + 0.15 * lights : 0;
    a.rpm = RPM_IDLE + throttle * 6200;
  } else if (c.pitPhase === 'stop' && c.pit?.dur > 0 && speed < 1) {
    const prep = sat(1 - (c.pit.dur - c.pit.t) / 0.34);
    throttle = 0.38 * prep; a.rpm = 4850 + 2650 * prep;
  } else if (a.gear === 1 && speed < 14) {
    a.rpm = Math.max(a.rpm, RPM_IDLE + throttle * 5600 * (1 - speed / 14));
  }
  a.throttle = throttle;
  a.rpmRaw = a.rpm;
  a.rpm = sat((a.rpmRaw - RPM_IDLE) / RPM_SPAN);
}

export function createBroadcastField(cars) {
  const pool = cars.map(c => ({ id: c.id }));
  const near = [];
  const field = { near, update, focus: null, wash: 0, washPan: 0 };

  function update(snapshot, options) {
    const cam = options.camera, sh = options.shot || {};
    const f = isLive(options.focus) ? options.focus : null;
    const onboard = !!(sh.onboard && f), chase = sh.type === 'chase' && !!f;
    const heli = sh.type === 'heli' && !!f, riding = onboard || chase;
    const grid = snapshot.phase === 'grid', lights = clamp(snapshot.lights || 0, 0, 5);
    const speed = Math.max(1, options.speed || 1);
    const ff = 1 / (1 + 0.16 * Math.log2(speed));
    const motion = 1 / Math.sqrt(Math.max(1, speed / 2));
    const e = cam.matrixWorld.elements, pos = cam.position;
    const mx = onboard ? f.x : pos.x, my = onboard ? f.y + 0.8 : pos.y, mz = onboard ? f.z : pos.z;
    const tracking = riding || heli;
    const vx = tracking ? Math.sin(f.h || 0) * f.v : 0;
    const vz = tracking ? Math.cos(f.h || 0) * f.v : 0;
    const wet = Math.max(snapshot.weather?.line || 0, (snapshot.weather?.wetness || 0) * 0.6);
    near.length = 0;
    field.focus = null; field.wash = 0; field.washPan = 0;
    field.ff = ff; field.onboard = onboard; field.wet = wet;
    field.mx = mx; field.mz = mz;

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (!isLive(c)) continue;
      const main = c === f;
      const dx = c.x - mx, dy = c.y - my, dz = c.z - mz;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // Long lenses and aerial shots borrow a track feed. Keep their focus
      // audible, but keep actual distance and direction for the fly-by.
      const dist = heli ? d * 0.42 : d > 45 && !riding ? 45 + 0.46 * (d - 45) : d;
      if (!main && dist > 170) continue;
      const a = pool[i], speedMS = Math.max(0, c.v || 0);
      tachometer(a, c, speedMS, grid, lights);
      const x = Math.sin(c.h || 0), z = Math.cos(c.h || 0);
      const inv = 1 / Math.max(d, 2);
      const closing = main && tracking ? 0 : -(dx * (speedMS * x - vx) + dz * (speedMS * z - vz)) * inv;
      const screen = (dx * e[0] + dy * e[1] + dz * e[2]) * inv;
      const pass = tracking ? 0 : -0.55 * (x * e[0] + z * e[2]) * closing / Math.max(18, speedMS);
      a.pan = main && riding ? 0 : clamp(screen + pass, -0.93, 0.93);
      a.closing = clamp(closing * motion, -95, 80);
      a.doppler = 343 / (343 - a.closing);
      a.dist = dist;
      const proximity = Math.pow(30 / (30 + dist), 0.78);
      if (main) {
        a.speed = speedMS;
        a.overtake = !!c.om || c.energy === 'overtake';
        const pit = c.inPit && speedMS > 15.8 && speedMS < 23 && Math.abs(c.acc || 0) < 1.8;
        a.limiter = pit ? 'pit' : a.rpmRaw >= RPM_LIMITER && a.throttle > 0.5;
        a.level = ff * (onboard ? 1 : chase ? 0.9 : heli ? 0.41 : 0.12 + 0.88 * proximity);
        a.cutoff = onboard ? micCutoff(sh.kind || 'cockpit') : chase ? micCutoff('chase')
          : heli ? 2900 : 1250 + 8500 * proximity;
        a.air = riding ? (onboard ? 1 : 0.73) : heli ? 0.05 : 0.46 * proximity;
        a.suppressShift = !!options.cut || speed > 4 || grid || speedMS < 4;
        field.focus = a;
      } else {
        a.level = ff * (riding ? 0.77 : 1) * (c.inPit ? 0.65 : 1);
        let at = near.length;
        while (at && near[at - 1].dist > dist) at--;
        if (at < 4) {
          for (let j = Math.min(near.length, 3); j > at; j--) near[j] = near[j - 1];
          near[at] = a;
        }
      }
      if (wet > 0.1 && speedMS > 20 && !c.inPit) {
        const w = Math.pow(11 / (11 + dist), 1.3) * sat(speedMS / 70);
        if (w > field.wash) { field.wash = w; field.washPan = a.pan; }
      }
    }
    return field;
  }
  return field;
}
