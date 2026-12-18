// Watched sessions: a car in the pit lane is shown heading the way it moves.
//
// js/race/view.js place() takes a pit-lane car's heading from PM.shownHeading (js/pitmotion.js): it follows the car's
// own movement, rear axle first, instead of the lane's direction plus a small yaw while the car slides across the lane
// into its box. This test runs the real race model (js/race/model.js), shows every pit-lane car the way the view does
// (its 10 Hz positions through the view's own history curve, 60 frames a second), and measures what a viewer would see:
//   rearSlip   m/s the rear axle moves sideways (a car cannot)
//   spinStill  rad the car turns while it stands
//   steer      rad of front-wheel angle the shown motion needs
// It also measures the same frames shown the old way, and fails if the old way would have passed (the test must see the bug).
// Run: node tests/watch-pit-motion.mjs [--verbose]
import { createRace, config } from './fm_race_engineer-helpers.mjs';
import * as PM from '../js/pitmotion.js';
import { pushCarHistory, evalCarHistory, applySmoothWallCorridor } from '../js/race/view.js';

const VERBOSE = process.argv.includes('--verbose');
const FPS = 60, DT = 1 / FPS, REAR = PM.CAR.rear, WB = PM.CAR.wheelbase;
// rearSlip: the view draws a curve through the model's 10 Hz positions; where a car brakes to a stop in the middle of its
// curve into a box that curve is a few centimetres off the car's path for a tenth of a second (0.4 m/s at worst).
// steer: the shown heading may turn as fast as 0.62 rad of front-wheel angle allows (js/pitmotion.js K_FOLLOW)
const LIMIT = { rearSlip: 0.5, spinStill: 0.012, steer: 0.63 };
const OLD_MIN = 3;      // m/s of rear slip the old way must show in every case, or the case does not see the bug
const GAUSS = [0.036, 0.112, 0.218, 0.268, 0.218, 0.112, 0.036];
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function meter() {
  const R = { rearSlip: 0, spinStill: 0, steer: 0, frames: 0, at: {} };
  let p = null;
  return {
    R,
    cut() { p = null; },
    add(x, z, h, v, where) {
      if (p) {
        const hm = p.h + wrapPi(h - p.h) / 2, lx = Math.cos(hm), lz = -Math.sin(hm), fx = Math.sin(hm), fz = Math.cos(hm);
        const rx = (x - p.x) - REAR * (Math.sin(h) - Math.sin(p.h)), rz = (z - p.z) - REAR * (Math.cos(h) - Math.cos(p.h));
        const lat = Math.abs(rx * lx + rz * lz) / DT, fwd = (rx * fx + rz * fz) / DT, r = wrapPi(h - p.h) / DT;
        R.frames++;
        if (lat > R.rearSlip) { R.rearSlip = lat; R.at.rearSlip = where; }
        if (Math.max(v, p.v) < 0.25) R.spinStill += Math.abs(wrapPi(h - p.h));
        if (fwd > 1.5) { const need = Math.abs(Math.atan(WB * r / fwd)); if (need > R.steer) { R.steer = need; R.at.steer = where; } }
      }
      p = { x, z, h, v };
    },
  };
}

// One session: every pit-lane car, frame by frame. pick(o) says whether the car is to be measured now.
function watch(cfg, { seconds, setup, pick }) {
  const race = createRace(cfg), path = race.track.path, P = path.pit, A = {}, AF = {}, AB = {}, H = {}, HT = {};
  const bndNow = { min: -5, max: 5, wMin: -5, wMax: 5 }, bndFwd = { min: -5, max: 5, wMin: -5, wMax: 5 }, edgeTmp = path._newEdge ? path._newEdge() : {};
  const cars = new Map();
  const now = meter(), old = meter();
  let pits = 0;
  if (setup) setup(race);
  let tPushed = -1, clock = race.t;      // the model steps at 10 Hz; the view's clock runs on between its steps
  for (let f = 0; f < seconds * FPS && !race.done; f++) {
    race.step(DT);
    clock += DT;
    const snap = race.snapshot(), tRender = clock - 0.4;      // the view shows the cars 0.34 s or more behind the model
    for (const o of snap.cars) {
      let c = cars.get(o.driverId);
      if (!c) cars.set(o.driverId, c = { id: o.driverId, pose: { on: false, h: 0, x: 0, z: 0, steer: 0 }, now: meter(), old: meter(), was: false, yawOld: 0, dPrev: null, corrMin: NaN, corrMax: NaN });
      if (snap.t !== tPushed) pushCarHistory(c, snap.t, o.s, o.d, o.v, o.inPit, o.out);
      if (c.histLen < 3 || !evalCarHistory(c, tRender, path, H)) continue;
      // across the track the view smooths the 10 Hz positions (7 taps) and keeps the car inside the walls: the same here
      const oldestT = c.hist[(c.histHead - (c.histLen - 1) + c.hist.length) % c.hist.length].t, newestT = c.hist[c.histHead].t;
      const hEff = Math.min(0.045, Math.max(0, (newestT - tRender) / 3), Math.max(0, (tRender - oldestT) / 3));
      let d = H.d;
      if (hEff > 1e-4) { d = 0; for (let k = 0; k < 7; k++) { evalCarHistory(c, tRender + (k - 3) * hEff, path, HT); d += GAUSS[k] * HT.d; } }
      d = H.out ? d : applySmoothWallCorridor(path, c, H.s, d, H.v, H.inPit, o.inPit, DT, bndNow, bndFwd, edgeTmp);
      // the old way's yaw (a spring towards atan(sideways speed / max(8, v)), never more than 0.16 rad) runs all the time, as it did
      const dVel = c.dPrev == null ? 0 : (d - c.dPrev) / DT; c.dPrev = d;
      const gate = clamp((H.v - 0.5) / 3.5, 0, 1), yawT = clamp(Math.atan2(dVel, Math.max(8, H.v)), -0.16, 0.16) * gate * gate * (3 - 2 * gate);
      c.yawOld += (yawT - c.yawOld) * (1 - Math.exp(-2.15 * 2 * DT));
      const on = H.inPit && !H.out && pick(o, race);
      if (!on) { if (c.was) { c.now.cut(); c.old.cut(); c.pose.on = false; } c.was = false; continue; }
      if (!c.was) pits++;
      c.was = true;
      const a = path.at(H.s, A), aF = path.at(H.s + 1.2, AF), aB = path.at(H.s - 1.2, AB);
      const x = a.x + a.nx * d, z = a.z + a.nz * d, baseH = Math.atan2(aF.x - aB.x, aF.z - aB.z);
      const where = `${o.driverId} ${o.pitPhase} v ${H.v.toFixed(1)}, ${path.wrap(H.s - P.entryS).toFixed(0)} m into the pit lane, t ${tRender.toFixed(1)}`;
      // the new way: as js/race/view.js place() does (it starts from the yaw the car had on the track)
      const h = PM.shownHeading(c.pose, x, z, baseH, c.yawOld, 4 + H.v * 0.06);
      c.now.add(x, z, h, H.v, where);
      c.old.add(x, z, baseH + c.yawOld, H.v, where);
    }
    tPushed = snap.t;
  }
  for (const c of cars.values()) for (const [m, into] of [[c.now, now], [c.old, old]]) {
    for (const k of ['rearSlip', 'steer']) if (m.R[k] > into.R[k]) { into.R[k] = m.R[k]; into.R.at[k] = m.R.at[k]; }
    into.R.spinStill = Math.max(into.R.spinStill, m.R.spinStill); into.R.frames += m.R.frames;
  }
  return { now: now.R, old: old.R, pits };
}

const CASES = [];
for (const circuitId of ['monza', 'spa', 'monaco', 'marina-bay']) {
  CASES.push({ name: `${circuitId} race, pit stops`, run: () => watch(config({ circuitId, laps: 6, seed: 3 }), {
    seconds: 330,
    setup(race) { race.step(20); for (const id of ['leclerc', 'hamilton']) race.command({ type: 'box', driverId: id, compound: 'H' }); },
    pick: () => true,
  }) });
}
for (const circuitId of ['silverstone', 'suzuka']) {
  // practice: out of the garage and back. The move between the garage and the pit box is not a drive (see the note the
  // test prints): a car is measured from 3 s after it left its garage until it stops in front of it
  const left = new Map();
  CASES.push({ name: `${circuitId} practice, runs`, run: () => watch((() => { const c = config({ type: 'practice', circuitId, seed: 2 }); delete c.laps; return c; })(), {
    seconds: 420,
    setup(race) { for (const id of ['leclerc', 'hamilton']) race.command({ type: 'programme', driverId: id, programme: 'qualiSim' }); },
    pick(o, race) {
      const g = !o.q || o.q.state === 'garage';
      if (g) { left.delete(o.driverId); return false; }
      if (!left.has(o.driverId)) left.set(o.driverId, race.t);
      return race.t - left.get(o.driverId) > 3;
    },
  }) });
}

let failed = 0;
for (const cs of CASES) {
  const r = cs.run(), bad = [];
  for (const k of Object.keys(LIMIT)) if (r.now[k] > LIMIT[k]) bad.push(`${k} ${r.now[k].toFixed(3)} > ${LIMIT[k]}${r.now.at[k] ? ' (' + r.now.at[k] + ')' : ''}`);
  if (!r.pits || r.now.frames < 200) bad.push(`only ${r.pits} pit visit(s), ${r.now.frames} frames: nothing was measured`);
  if (r.old.rearSlip <= OLD_MIN) bad.push(`the old way shows ${r.old.rearSlip.toFixed(2)} m/s of rear slip here: this case does not see the bug`);
  if (bad.length) failed++;
  console.log(`${bad.length ? 'FAIL' : 'ok  '} ${cs.name.padEnd(30)} ${bad.join('; ')}`);
  if (bad.length || VERBOSE) console.log(`       ${r.pits} pit visits, ${r.now.frames} frames. Now: rear slip ${r.now.rearSlip.toFixed(2)} m/s, spin standing ${r.now.spinStill.toFixed(3)} rad, steer ${r.now.steer.toFixed(2)} rad. Before: rear slip ${r.old.rearSlip.toFixed(2)} m/s (${r.old.at.rearSlip || ''})`);
}
console.log(failed ? `watch-pit-motion: ${failed} of ${CASES.length} case(s) FAILED` : `watch-pit-motion: all ${CASES.length} cases: pit-lane cars are shown heading the way they move`);
console.log('note: in watched practice and qualifying the move between the garage and the pit box (1.6 s) is still a slide, it is not covered here');
process.exit(failed ? 1 : 0);
