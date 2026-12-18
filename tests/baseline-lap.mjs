// Baseline: the existing player rigid body driven by the existing autopilot for one flying lap.
import { getTrack } from '../js/race/tracks.js';
import { createPlayerCar } from '../js/physics.js';
import { createAutopilot } from '../js/ai.js';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['spa', 'monza'];
for (const id of ids) {
  const T = getTrack(id), { path, line, profile, perf, zones } = T;
  const car = createPlayerCar({ path, perf, compound: 'S', fuelLaps: 3, assists: { steering: 1, braking: 1, traction: 2, gears: 'auto', aero: 'auto' } });
  const ap = createAutopilot({ path, line, profile, perf });
  car.place(path.length - 250, line.at(path.length - 250, 'd'), 60);
  const dt = 1 / 120; let t = 0, lapStart = null, lastS = car.s, laps = [], vmax = 0, off = 0, bad = false;
  while (t < 400 && laps.length < 2) {
    const a = ap.drive(car, 1.0);
    const lim = car.steerLimit(car.speed, 1);
    car.step(dt, { steer: Math.max(-1, Math.min(1, a.steerAngle / Math.max(lim, 1e-3))), throttle: a.throttle, brake: a.brake, overtake: true }, { straightZone: zones.inZone(car.s), overtakeArmed: false });
    t += dt; vmax = Math.max(vmax, car.speed); if (car.offTrack) off += dt;
    if (!isFinite(car.x) || !isFinite(car.h)) { bad = true; break; }
    if (car.s < lastS - path.length / 2) { if (lapStart != null) laps.push(t - lapStart); lapStart = t; }
    lastS = car.s;
  }
  console.log(id, 'len', Math.round(path.length), 'target', T.circuit.targetLap, 'autopilot laps', laps.map(x => x.toFixed(2)).join(', '), 'vmax km/h', (vmax * 3.6).toFixed(0), 'offTrack s', off.toFixed(1), 'damage', car.damage.toFixed(2), bad ? 'NaN!' : 'ok');
}
