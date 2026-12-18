// Drive mode pit stop mechanics & HUD UI.
// Pure simulation logic (zero DOM / zero Three.js at module top-level, runs cleanly under Node).
// Browser HUD calls createPitUI(hudEl, world) to mount the compact status pill and tyre-choice panel.
import * as AI from '../ai.js';
import * as PM from '../pitmotion.js';
import { PIT } from '../trackpath.js';
import { boxIndexOf } from '../race/tracks.js';
import { clamp, wrapAngle } from './physics/config.js';

export const PIT_COMPOUNDS = Object.freeze([
  Object.freeze({ id: 'S', name: 'SOFT',   short: 'S', color: '#ff3b30', key: '1' }),
  Object.freeze({ id: 'M', name: 'MEDIUM', short: 'M', color: '#ffd60a', key: '2' }),
  Object.freeze({ id: 'H', name: 'HARD',   short: 'H', color: '#f2f2f7', key: '3' }),
  Object.freeze({ id: 'I', name: 'INTER',  short: 'I', color: '#30d158', key: '4' }),
  Object.freeze({ id: 'W', name: 'WET',    short: 'W', color: '#0a84ff', key: '5' }),
]);

const COMPOUND_IDS = PIT_COMPOUNDS.map(c => c.id);
const COMPOUND_BY_ID = Object.fromEntries(PIT_COMPOUNDS.map(c => [c.id, c]));

// Fresh pit-lane blanket temperatures (°C) applied when a brand-new set is bolted on.
const FRESH_PIT_TEMP = Object.freeze({ S: 72, M: 70, H: 70, I: 62, W: 54 });

// Stop choreography timings (seconds) — total stationary time = 2.40 s.
// Every rigid move (jack lift/drop, old wheels off, new wheels on) is >= 0.30 s, eased,
// and plateau-free (outEnd === swapCommitT === inStart, unequal outDur !== inDur).
export const STOP_TIMING = Object.freeze({
  total: 2.40,
  jackUpStart: 0.00,
  jackUpEnd: 0.30,     // 0.30 s front & rear lift
  frontOutStart: 0.42,
  frontOutEnd: 1.05,   // 0.63 s front axle slide out
  rearOutStart: 0.50,
  rearOutEnd: 1.05,    // 0.55 s rear axle slide out
  swapCommitT: 1.05,   // all four wheels at outer handoff -> swap to fresh compound & 0 wear
  frontInStart: 1.05,
  frontInEnd: 1.62,    // 0.57 s front axle slide in
  rearInStart: 1.05,
  rearInEnd: 1.70,     // 0.65 s rear axle slide in
  jackDownStart: 2.02,
  jackDownEnd: 2.32,   // 0.30 s front & rear drop
});

const CAR_HALF_W = 0.95;
const WALL_MARGIN = 0.22;
const smooth01 = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

/** Recommend a compound from live weather, mode, current compound, and remaining laps. */
export function recommendCompound({ weather, mode = 'race', current = 'S', lapsLeft = 3 } = {}) {
  const rain = weather ? (weather.rain || 0) : 0;
  // Weight racing-line water primarily (matching world.js wEff) so a drying line transitions cleanly back to inters/slicks
  const wet = weather
    ? (weather.line != null ? Math.max(weather.line, (weather.wet || 0) * 0.85) : (weather.wet || 0))
    : 0;
  // Match world.js tyreFor thresholds (0.62 full wet, 0.27 inter) while reacting cleanly to active heavy/moderate rain
  if (wet > 0.62 || rain >= 0.65) return 'W';
  if (wet > 0.27 || rain >= 0.14) return 'I';
  if (mode === 'trial') return 'S';
  if (current === 'S') return lapsLeft > 3 ? 'M' : 'S';
  if (current === 'M') return lapsLeft <= 3 ? 'S' : 'H';
  if (current === 'H') return 'M';
  return lapsLeft <= 3 ? 'S' : 'M';
}

/**
 * Create the player pit-stop controller for one Drive session.
 * Pure JS (no DOM / no Three.js), fixed-step safe at 120 Hz.
 */
export function createPitController({
  path, line = null, body, cars = [], weather, mode = 'race', teamId,
  profile = null, perf = null, timing = null, emit = null, rapierWorld = null,
  stopSec = null,
} = {}) {
  const baseStopSec = Number.isFinite(stopSec) ? clamp(stopSec, 1.85, 4.20) : STOP_TIMING.total;
  const P = path && path.pit;
  const available = !!(P && P.zoneLen > 0);
  const L = path ? path.length : 1;
  const sg = available ? P.sign : -1;
  const boxIndex = boxIndexOf(teamId);

  // Precompute pit-wall start/end offsets along the pit zone so entry/exit ramps never clip the wall nose.
  let pitWallStartO = available ? P.ramp : 0;
  let pitWallEndO = available ? Math.max(P.ramp, P.zoneLen - P.ramp) : 0;
  let box = { s: 0, d: 0, h: 0, x: 0, y: 0, z: 0, o: 0 };
  if (available) {
    let firstW = null, lastW = null;
    for (let o = 0; o <= P.zoneLen; o += 1) {
      const e = path.edge(path.wrap(P.entryS + o));
      if (e.pitWallD != null) {
        if (firstW == null) firstW = o;
        lastW = o;
      }
    }
    if (firstW != null) pitWallStartO = firstW;
    if (lastW != null) pitWallEndO = lastW;

    const b = P.box(boxIndex, {});
    const ba = path.at(b.s, {});
    box = {
      s: b.s,
      d: b.d,
      h: b.h,
      x: ba.x + ba.nx * b.d,
      y: ba.y,
      z: ba.z + ba.nz * b.d,
      o: path.wrap(b.s - P.entryS),
    };
  }

  const limitStartS = available ? (P.limitStartS != null ? P.limitStartS : P.entryS) : 0;
  const limitEndS = available ? (P.limitEndS != null ? P.limitEndS : P.exitS) : 0;
  const limitSpeed = available ? (P.limit || (80 / 3.6)) : (80 / 3.6);
  const exitCapV = available && profile && typeof profile.at === 'function'
    ? Math.max(limitSpeed + 1.5, Math.min(limitSpeed + 5.5, profile.at(P.exitS) * 0.72))
    : Math.min(limitSpeed + 5.5, AI.PIT_ROAD_V);

  // Scratch buffers (zero per-tick allocations)
  const tmpAt = {};
  const tmpAt2 = {};
  const tmpAtF = {};
  const tmpAtR = {};
  const tmpProj = {};
  const tmpCorner = {};
  const tmpEdge = {};
  const tmpEdgeAhead = {};

  // Visual animation channels read by view.js / vehicle.js every frame
  const visual = {
    active: false,
    jackLift: 0,
    jackPitch: 0,
    wheelOut: [0, 0, 0, 0],
    wheelSpinOff: [0, 0, 0, 0],
    displayCompound: body && body.tyres ? body.tyres.compound : 'S',
    displayWear: [0, 0, 0, 0],
    displayFlatSpot: [0, 0, 0, 0],
    swapStage: 'none',
    overrideTyres: false,
  };

  // Reused proxy car passed to AI.pitStep()
  const pitProxy = {
    s: 0, d: 0, v: 0, dist: 0, dRate: 0,
    perf: perf || (body && body.perf) || { mass: 778, power: 1, drag: 1, df: 1, mu: 1.72 },
    pit: {
      phase: 'in',
      box: { s: box.s, d: box.d },
      stopT: baseStopSec,
      hold: false,
      t: 0,
      lim: null,
      outS: box.s,
      outD: box.d,
      onTrack: true,
      noLat: true,          // this controller steers the car across the lane itself (corridor, merge lane, rivals)
    },
  };
  // Across the lane the car steers along a path it can drive (js/pitmotion.js): where it is, its slope, its last aim
  const lat = { d: 0, m: 0, aim: 0 };
  const follow = { steer: 0, moved: 0 };
  let poseX = 0, poseZ = 0, poseInit = false;
  // The run-up to the pit-wall nose: the car has to be in the lane before the wall starts. Where it arrives well off the
  // lane (it ran wide in the rain) it slows as far as it takes for a path a car can drive to bring it across in time.
  // Returns the speed that allows; no limit when the car makes it as it is.
  const MAN_SLOPE = 0.5;
  function manoeuvreCap() {
    const o = path.wrap(pitProxy.s - P.entryS);
    const toNose = (o > P.zoneLen ? path.delta(pitProxy.s, P.entryS) : -o) + pitWallStartO - 6;
    if (!(toNose > 0)) return 1e9;
    const laneNose = P.laneD(path.wrap(P.entryS + pitWallStartO));
    if (laneNose == null) return 1e9;
    const a = Math.max(0, (laneNose - pitProxy.d) * sg - 0.5), away = Math.max(0, -(lat.m || 0) * sg), D = 0.85 * toNose;
    // metres of travel a path no tighter than k takes: stop moving away, then across and straight again
    const need = (k) => {
      const ks = 0.7 * k, a2 = a + away * away / (2 * ks);
      return away / k + (a2 <= MAN_SLOPE * MAN_SLOPE / ks ? 2 * Math.sqrt(a2 / ks) : a2 / MAN_SLOPE + MAN_SLOPE / ks);
    };
    const kc = path.at(pitProxy.s, tmpAt).k, kB = Math.abs(kc) / Math.max(0.2, 1 - pitProxy.d * kc);
    if (need(PM.laneK(pitProxy.v, kB)) <= D) return 1e9;
    let lo = 0.004, hi = PM.K_TIGHT;
    if (need(hi) <= D) for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (need(mid) <= D) hi = mid; else lo = mid; }
    const k = hi * 1.1;
    return Math.max(6, Math.min(0.6 / k, k + kB > 0.0115 ? Math.sqrt(16 / (k + kB - 0.011)) : 1e9));
  }
  const APPROACH_LOOK = [0, 5, 11, 18, 26], APPROACH_GRIP = 24;      // m ahead; m/s2 sideways on the run-up to the pit entry
  function steerTo(aim, sBefore) {
    const ds = Math.max(0, path.delta(sBefore, pitProxy.s)), d0 = pitProxy.d;
    const corr = corridorBounds(pitProxy.s, phase === 'approach' ? 'in' : phase);
    const aim1 = sg * clamp(aim * sg, corr.minAbsD, corr.maxAbsD);
    lat.d = d0;
    const kBend = AI.pitLaneBend(path, pitProxy.s);
    let dNext = PM.steerAcross(lat, lat.aim, aim1, ds, phase !== 'approach' && PM.inTurn(path, pitProxy.pit, pitProxy.s) ? PM.K_TIGHT : PM.laneK(pitProxy.v, kBend));
    const dIn = sg * clamp(dNext * sg, corr.soft ? -1e9 : corr.minAbsD, corr.maxAbsD);
    if (dIn !== dNext && ds > 1e-6) { dNext = dIn; lat.m = (dNext - d0) / ds; }
    lat.aim = aim1;
    pitProxy.d = dNext;
    pitProxy.dRate = lat.m * pitProxy.v;
  }

  let requested = false;
  let phase = 'idle';       // 'idle' | 'approach' | 'in' | 'stop' | 'out'
  let recommended = 'S';
  let selected = 'S';
  let confirmed = false;
  let fitted = false;
  let userTouchedChoice = false;
  let stopElapsed = 0;
  let workElapsed = 0;
  let penaltySec = 0;
  let penaltyRemaining = 0;
  let stopPenaltyTotal = 0;
  let penaltyEmitted = false;
  let boxHold = false;
  let holdTraffic = false;
  let holdElapsed = 0;
  let inLimiter = false;
  let stopsCompleted = 0;
  let lastStopTime = 0;
  let goBannerT = 0;
  let reentryCooldown = 0;
  let smoothHeading = 0;
  let smoothSteer = 0;
  let prevHeadingInit = false;
  let inLanePrev = false;

  // Snapshot of the worn set taken when entering the pit box so old tyres stay visible while sliding out
  let preSwapCompound = 'S';
  const preSwapWear = [0, 0, 0, 0];
  const preSwapFlat = [0, 0, 0, 0];

  function fire(data) {
    if (typeof emit === 'function') emit('pit', data);
  }

  function lapsRemaining() {
    if (!timing || !Number.isFinite(timing.totalLaps)) return 3;
    return Math.max(1, timing.totalLaps - Math.max(1, timing.lap || 1) + 1);
  }

  function refreshRecommendation() {
    const cur = (body && body.tyres && body.tyres.compound) || 'S';
    recommended = recommendCompound({ weather, mode, current: cur, lapsLeft: lapsRemaining() });
    if (!userTouchedChoice && !confirmed && !fitted) selected = recommended;
    return recommended;
  }

  function resetVisual() {
    visual.active = false;
    visual.jackLift = 0;
    visual.jackPitch = 0;
    visual.wheelOut[0] = 0; visual.wheelOut[1] = 0; visual.wheelOut[2] = 0; visual.wheelOut[3] = 0;
    visual.wheelSpinOff[0] = 0; visual.wheelSpinOff[1] = 0; visual.wheelSpinOff[2] = 0; visual.wheelSpinOff[3] = 0;
    visual.swapStage = 'none';
    visual.overrideTyres = false;
    if (body && body.tyres) {
      visual.displayCompound = body.tyres.compound;
      for (let i = 0; i < 4; i++) {
        visual.displayWear[i] = body.tyres.wear[i] || 0;
        visual.displayFlatSpot[i] = (body.wheels && body.wheels[i] && body.wheels[i].flatSpot) || 0;
      }
    }
  }

  function beginChoiceSession() {
    fitted = false;
    refreshRecommendation();
    if (!userTouchedChoice) {
      confirmed = false;
      selected = recommended;
    }
  }

  function snapshotPreSwapTyres() {
    preSwapCompound = (body && body.tyres && body.tyres.compound) || 'S';
    for (let i = 0; i < 4; i++) {
      preSwapWear[i] = (body && body.tyres && body.tyres.wear[i]) || 0;
      preSwapFlat[i] = (body && body.wheels && body.wheels[i] && body.wheels[i].flatSpot) || 0;
    }
    visual.displayCompound = preSwapCompound;
    for (let i = 0; i < 4; i++) {
      visual.displayWear[i] = preSwapWear[i];
      visual.displayFlatSpot[i] = preSwapFlat[i];
    }
    visual.overrideTyres = true;
  }

  function applyFreshTyres(compoundId) {
    const comp = COMPOUND_BY_ID[compoundId] ? compoundId : recommended;
    if (typeof body.pitStop === 'function') {
      body.pitStop(comp, true);
    } else if (typeof body.setCompound === 'function') {
      body.setCompound(comp);
    }
    const freshT = FRESH_PIT_TEMP[comp] != null ? FRESH_PIT_TEMP[comp] : 70;
    if (body.tyres) {
      body.tyres.compound = comp;
      for (let i = 0; i < 4; i++) {
        body.tyres.wear[i] = 0;
        body.tyres.temp[i] = freshT;
      }
    }
    if (body.wheels) {
      for (let i = 0; i < 4; i++) {
        const wh = body.wheels[i];
        if (!wh) continue;
        wh.wear = 0;
        wh.flatSpot = 0;
        wh.puncture = false;
        wh.tempSurface = freshT;
        wh.tempCore = freshT - 2;
        wh.aquaplane = 0;
      }
    }
    body.compound = comp;
    body.tyreWear = 0;
    body.tyreTemp = freshT;
    body.tyreAge = 0;
    body.flatSpotMax = 0;

    visual.displayCompound = comp;
    for (let i = 0; i < 4; i++) {
      visual.displayWear[i] = 0;
      visual.displayFlatSpot[i] = 0;
    }
    fitted = true;
    fire({ state: 'tyres', compound: comp });
  }

  function syncBodyPitHandle() {
    if (phase === 'idle') {
      body.pit = null;
      return;
    }
    const o = path.wrap(pitProxy.s - P.entryS);
    const inZone = o <= P.zoneLen;
    // Behind concrete pit wall => onTrack = false so rivals flying down main straight don't brake for us.
    // On entry/exit merge ramps (outside the concrete pit wall) => onTrack = true so rivals actively avoid us.
    const behindWall = inZone && o >= pitWallStartO - 3 && o <= pitWallEndO + 3;
    pitProxy.pit.onTrack = !behindWall;
    pitProxy.pit.phase = phase === 'approach' ? 'in' : phase;
    body.pit = pitProxy.pit;
  }

  function enterAutomated(initialPhase) {
    phase = initialPhase;
    requested = false;
    stopElapsed = 0;
    workElapsed = 0;
    stopPenaltyTotal = penaltySec;
    penaltyRemaining = penaltySec;
    penaltyEmitted = false;
    holdTraffic = false;
    holdElapsed = 0;
    inLimiter = false;
    prevHeadingInit = true;
    smoothHeading = body.h;
    smoothSteer = body.steerAngle || 0;
    poseX = body.x; poseZ = body.z; poseInit = Number.isFinite(body.x) && Number.isFinite(body.z);
    lat.d = body.d; lat.aim = body.d;
    lat.m = initialPhase === 'out' ? 0 : clamp(Math.tan(clamp(body.rel || 0, -0.3, 0.3)), -0.3, 0.3);

    pitProxy.s = body.s;
    pitProxy.d = body.d;
    pitProxy.v = Math.max(0, body.speed || 0);
    pitProxy.dist = body.dist || 0;
    pitProxy.dRate = body.dRate || 0;
    pitProxy.pit.phase = initialPhase === 'out' ? 'out' : 'in';
    pitProxy.pit.box.s = box.s;
    pitProxy.pit.box.d = box.d;
    pitProxy.pit.stopT = baseStopSec + penaltySec;
    pitProxy.pit.hold = false;
    pitProxy.pit.t = 0;
    pitProxy.pit.outS = initialPhase === 'out' ? body.s : box.s;
    pitProxy.pit.outD = initialPhase === 'out' ? body.d : box.d;

    beginChoiceSession();
    resetVisual();
    syncBodyPitHandle();
    inLanePrev = (initialPhase !== 'approach');
    fire({ state: 'enter', phase: initialPhase, recommended, boxIndex });
  }

  function isInLimitZone(s) {
    const toLim = path.delta(s, limitStartS);
    const toEnd = path.delta(s, limitEndS);
    return toLim <= 0 && toEnd > 0;
  }

  function corridorBounds(s, phaseNow) {
    const e = path.edge(s, tmpEdge);
    const outer = sg > 0 ? e.wallL : e.wallR;
    const opp = sg > 0 ? e.wallR : e.wallL;
    let maxAbsD = outer - CAR_HALF_W - WALL_MARGIN;
    let minAbsD = -(opp - CAR_HALF_W - WALL_MARGIN);
    let soft = false;       // true on the run-up to the pit-wall nose: the car steers for the bound, it is not pushed by it

    if (e.pitWallD != null) {
      // Keep >= 0.55 m past pit-wall centreline so the car also clears start_gantry_tower leg (hw + 1.984 m) on all 25 circuits
      minAbsD = Math.abs(e.pitWallD) + Math.max(PIT.wallHalf, 0.55) + CAR_HALF_W + WALL_MARGIN;
    } else if (phaseNow === 'in') {
      // Look ahead toward the concrete pit-wall nose so the car clears it smoothly well before arrival
      const o = path.wrap(s - P.entryS);
      if (o < pitWallStartO && o > pitWallStartO - 28) {
        const sWall = path.wrap(P.entryS + pitWallStartO + 1);
        const ew = path.edge(sWall, tmpEdgeAhead);
        if (ew.pitWallD != null) {
          const need = Math.abs(ew.pitWallD) + Math.max(PIT.wallHalf, 0.55) + CAR_HALF_W + WALL_MARGIN;
          const blend = smooth01((o - (pitWallStartO - 28)) / 22);
          const laneNow = Math.abs(P.laneD(s) ?? (e.halfW - 1.5));
          minAbsD = lerp(laneNow - 1.0, need, blend);
          soft = true;
        }
      }
    }
    if (minAbsD > maxAbsD) minAbsD = maxAbsD;
    return { minAbsD, maxAbsD, soft, edge: e };
  }

  function isFastLaneClear() {
    if (!cars || cars.length <= 1) return true;
    const laneAtBox = P.laneD(box.s);
    if (laneAtBox == null) return true;
    for (let i = 0; i < cars.length; i++) {
      const o = cars[i];
      if (!o || o === body || o.isPlayer) continue;
      if (o.status !== 'RUN' && o.status !== 'FIN') continue;
      // Ignore a teammate queuing behind us in the working lane (not fast-lane traffic)
      if (o.teamId === teamId && o.pit && o.pit.phase === 'in' && (o.v || 0) < 2.5 && path.delta(o.s, box.s) > 0) continue;
      // A rival about to swing across our way out into a box just ahead
      if (o.pit && o.pit.phase === 'in' && o.pit.box) {
        const boxAhead = path.delta(box.s, o.pit.box.s), toOBox = path.delta(o.s, o.pit.box.s);
        if (boxAhead >= 0 && boxAhead < 26 && toOBox >= 0 && toOBox < 70) return false;
      }
      // Check if rival is inside the pit lane fast-lane corridor near our box
      const oAd = o.d * sg;
      const laneAd = laneAtBox * sg;
      if (Math.abs(oAd - laneAd) > 3.2) continue;
      const eO = path.edge(o.s, tmpEdgeAhead);
      if (eO.pitWallD != null && oAd < Math.abs(eO.pitWallD)) continue;
      const gap = path.delta(o.s, box.s); // positive if rival is behind our box approaching us
      const closingMargin = 22 + Math.max(0, o.v || 0) * 1.1;
      if (gap > -10 && gap < closingMargin) return false;
    }
    return true;
  }

  function updateStopChoreography(t) {
    const T = STOP_TIMING;
    // The car stays on its wheels for the whole stop: no jack lift and no wheel leaves its hub.
    // The fresh set (compound and wear) shows from swapCommitT.
    visual.jackLift = 0;
    visual.jackPitch = 0;
    for (let i = 0; i < 4; i++) { visual.wheelOut[i] = 0; visual.wheelSpinOff[i] = 0; }

    // 3. Stage tag for HUD & tests
    if (holdTraffic) visual.swapStage = 'hold';
    else if (t < T.jackUpEnd) visual.swapStage = 'jack_up';
    else if (t < T.rearOutStart) visual.swapStage = 'front_out';
    else if (t < T.swapCommitT) visual.swapStage = 'rear_out';
    else if (t < T.frontInEnd) visual.swapStage = 'front_in';
    else if (t < T.rearInEnd) visual.swapStage = 'rear_in';
    else if (t < T.jackDownStart) visual.swapStage = 'torque';
    else if (t < T.total) visual.swapStage = 'jack_down';
    else visual.swapStage = 'none';
    visual.active = visual.swapStage !== 'none';

    // 4. Commit brand-new compound & 0 wear once all four old wheels reach outer handoff
    if (!fitted && t >= T.swapCommitT) {
      applyFreshTyres(selected);
    }
  }

  const tmpPlane = { y: 0, pitch: 0, roll: 0 };
  function sampleRoadPlane(s, x, z, h, yCenter) {
    // Sample all 4 chassis corners on the track ribbon to fit exact road pitch, roll, and twist clearance
    // so curved uphill/downhill pit lanes (e.g. Red Bull Ring T1, Monaco Sainte Devote) never touch the terrain trimesh.
    const fx = Math.sin(h), fz = Math.cos(h);
    const lx = Math.cos(h), lz = -Math.sin(h);
    const HALF_L = 2.45, HALF_W = 0.95;
    const yFL = path.at(path.project(x + fx * HALF_L + lx * HALF_W, z + fz * HALF_L + lz * HALF_W, s, tmpProj).s, tmpCorner).y;
    const yFR = path.at(path.project(x + fx * HALF_L - lx * HALF_W, z + fz * HALF_L - lz * HALF_W, s, tmpProj).s, tmpCorner).y;
    const yRL = path.at(path.project(x - fx * HALF_L + lx * HALF_W, z - fz * HALF_L + lz * HALF_W, s, tmpProj).s, tmpCorner).y;
    const yRR = path.at(path.project(x - fx * HALF_L - lx * HALF_W, z - fz * HALF_L - lz * HALF_W, s, tmpProj).s, tmpCorner).y;
    const yFront = 0.5 * (yFL + yFR);
    const yRear = 0.5 * (yRL + yRR);
    const yLeft = 0.5 * (yFL + yRL);
    const yRight = 0.5 * (yFR + yRR);
    const pitchRoad = -Math.atan2(yFront - yRear, 2 * HALF_L);
    const rollRoad = Math.atan2(yLeft - yRight, 2 * HALF_W);
    const sinP = Math.sin(pitchRoad), sinR = Math.sin(rollRoad);
    const yAvg = 0.25 * (yFL + yFR + yRL + yRR);
    const exFL = yFL - (yAvg - HALF_L * sinP + HALF_W * sinR);
    const exFR = yFR - (yAvg - HALF_L * sinP - HALF_W * sinR);
    const exRL = yRL - (yAvg + HALF_L * sinP + HALF_W * sinR);
    const exRR = yRR - (yAvg + HALF_L * sinP - HALF_W * sinR);
    tmpPlane.y = Math.max(yCenter, yAvg + Math.max(0, exFL, exFR, exRL, exRR));
    tmpPlane.pitch = pitchRoad;
    tmpPlane.roll = rollRoad;
    return tmpPlane;
  }

  function applyPoseToBody(dt, s, d, v, dRate, yOffset, pitchExtra, brakeFlag, throttleFlag) {
    const a = path.at(s, tmpAt);
    const x = a.x + a.nx * d;
    const z = a.z + a.nz * d;

    // The car goes where its nose points: the heading follows the path the car drives (rear axle never sideways,
    // never more than the steering lock), and a standing car does not turn.
    const mx = x - poseX, mz = z - poseZ;
    if (!prevHeadingInit || !poseInit || mx * mx + mz * mz > 64) { if (!prevHeadingInit) smoothHeading = a.h; prevHeadingInit = true; poseInit = true; follow.moved = 0; }
    else smoothHeading = PM.followHeading(smoothHeading, mx, mz, follow);
    poseX = x; poseZ = z;

    const pl = sampleRoadPlane(s, x, z, smoothHeading, a.y);
    const y = pl.y;
    const rel = wrapAngle(smoothHeading - a.h);
    const pitch = pl.pitch + (pitchExtra || 0);
    const roll = pl.roll;
    const vx = Math.sin(smoothHeading) * v;
    const vz = Math.cos(smoothHeading) * v;

    // The front wheels show the angle the path needs
    if (follow.moved > 5e-4) smoothSteer += (clamp(follow.steer, -0.40, 0.40) - smoothSteer) * Math.min(1, dt * 24);
    else if (phase === 'stop') smoothSteer += (0 - smoothSteer) * Math.min(1, dt * 6);

    const gear = v < 1.0 ? 1 : v < 18 ? 1 : v < 28 ? 2 : v < 42 ? 3 : 4;
    const rpm = phase === 'stop'
      ? 0.24
      : inLimiter
        ? clamp(0.56 + (v / Math.max(limitSpeed, 1)) * 0.14, 0.26, 0.72)
        : clamp(0.28 + (v / 55) * 0.58, 0.26, 0.90);

    const isLane = phase !== 'approach';
    if (typeof body.setKinematicPose === 'function') {
      body.setKinematicPose({
        s, d, x, y, z, h: smoothHeading, pitch, roll,
        speed: v, vx, vz, yOffset: yOffset || 0,
        inPitLane: isLane,
        steerAngle: smoothSteer,
        throttle: throttleFlag,
        brake: brakeFlag,
        limiter: inLimiter,
        gear, rpm,
      });
    } else {
      // Fallback if physics_engineer's setKinematicPose has not been added yet
      body.sPrev = body.s;
      body.s = path.wrap(s);
      body.d = d;
      body.x = x;
      body.y = y + (yOffset || 0);
      body.z = z;
      body.h = smoothHeading;
      body.rel = rel;
      body.pitch = pitch;
      body.roll = roll;
      body.roadPitch = pitch;
      body.roadRoll = roll;
      body.bodyHeave = yOffset || 0;
      body.vx = vx;
      body.vy = v * (a.slope || 0);
      body.vz = vz;
      body.u = v;
      body.w = 0;
      body.r = 0;
      body.speed = v;
      body.v = v;
      body.dRate = dRate;
      body.steerAngle = smoothSteer;
      body.steer = clamp(smoothSteer / 0.38, -1, 1);
      body.throttle = throttleFlag;
      body.brake = brakeFlag;
      body.limiter = inLimiter;
      body.gear = gear;
      body.rpm = rpm;
      body.aero = 'corner';
      body.offTrack = false;
      body.onTrack = !isLane;
      body.inPitLane = isLane;
      body.surface = isLane ? 'asphalt' : 'track';
      body.pitSide = isLane ? 1 : 0;
      if (body.wheels) {
        for (let i = 0; i < 4; i++) {
          const wh = body.wheels[i];
          const R = 0.3595;
          wh.omega = v / R;
          wh.spinAngle += wh.omega * dt;
          wh.steerAngle = i < 2 ? smoothSteer : 0;
        }
      }
      if (rapierWorld && typeof rapierWorld.syncSpatialWindow === 'function') {
        rapierWorld.syncSpatialWindow(x, z, false);
      }
    }
    body.rel = rel;
    body.roadPitch = pitch;
    body.roadRoll = roll;
    body.v = v;
    body.dRate = dRate;
    body.steer = clamp(smoothSteer / 0.38, -1, 1);
    body.offTrack = false;
    body.inPitLane = isLane;
    body.limiter = inLimiter;
    body.bodyHeave = yOffset || 0;
  }

  /**
   * Called at the start of every fixed physics tick before body.step().
   * Returns true if automated pit driving owns the car on this tick.
   */
  function preStep(dt, worldPhase = 'racing') {
    if (goBannerT > 0) goBannerT = Math.max(0, goBannerT - dt);
    if (reentryCooldown > 0) reentryCooldown = Math.max(0, reentryCooldown - dt);

    if (!available) return false;
    if (worldPhase !== 'racing' && worldPhase !== 'finished') return false;
    if (phase !== 'idle') {
      // Release automation cleanly if the car was externally teleported (e.g. body.place in tests/debug)
      if (Math.abs(path.delta(pitProxy.s, body.s)) > 20 || Math.abs(pitProxy.d - body.d) > 20) {
        onReset();
        return false;
      }
      if (!fitted) refreshRecommendation();
      return true;
    }
    if (reentryCooldown > 0) return false;

    // 1. Armed "BOX THIS LAP" request -> capture smoothly ahead of pit entry with dynamic braking distance
    if (requested) {
      const v0 = Math.max(0, body.speed || 0);
      const brakeDist = v0 > limitSpeed ? (v0 * v0 - limitSpeed * limitSpeed) / (2 * 34) : 0;
      const captureDist = clamp(brakeDist - P.ramp + 26, 14, 130);
      const toEntry = path.delta(body.s, P.entryS);
      const o = path.wrap(body.s - P.entryS);

      if (toEntry >= 0 && toEntry <= captureDist) {
        enterAutomated('approach');
        return true;
      }
      // Also catch if player pressed F just past entryS while still safely before the concrete pit wall nose
      if (o >= 0 && o <= Math.max(12, pitWallStartO - 14)) {
        enterAutomated('in');
        return true;
      }
    }

    // 2. Physical entry: player deliberately steered into the separated pit-entry lane
    //    without pressing F. Require forward lane-aligned motion (not sideways crash/spin)
    //    and strictly inside the actual pit-lane envelope (never capturing cars on the
    //    racing surface/kerbs or crashed out in wide track runoff).
    const o = path.wrap(body.s - P.entryS);
    const rel = body.rel || 0;
    const latSlip = Math.abs(body.w || 0);
    if (
      o >= 0 && o < P.zoneLen - 15
      && (body.speed || 0) > 1.0
      && (body.u == null || body.u > 0.5)
      && Math.abs(rel) < 0.45
      && latSlip < 4.5
    ) {
      const e = path.edge(body.s, tmpEdge);
      const laneD = e.pitLaneD != null ? e.pitLaneD : P.laneD(body.s);
      if (laneD != null) {
        const ad = body.d * sg;
        const laneAd = laneD * sg;
        const pitKerb = sg > 0 ? (e.kerbL || 0) : (e.kerbR || 0);
        // (a) Behind the physical pit wall, bounded to the pit fast/working lane envelope
        const pastPitWall = e.pitWallD != null
          && ad > Math.abs(e.pitWallD) + 0.35
          && ad <= laneAd + PIT.laneHalf * 3 + 0.5;
        // (b) Inside the separated pit-entry chute (once the fast lane clears the main
        //     racing surface, matching ribbon.js's pit-entry boundary line, strictly past
        //     track+kerb and inside the entry lane outer edge, and not heading sharply
        //     back onto the main track)
        const chuteOpen = laneAd - PIT.laneHalf >= e.halfW - 0.15;
        const chuteInner = Math.max(e.halfW + pitKerb + 1.15, laneAd - PIT.laneHalf);
        const chuteOuter = laneAd + PIT.laneHalf + 0.65;
        const onEntryChute = e.pitWallD == null
          && o < pitWallStartO + 8
          && chuteOpen
          && ad >= chuteInner
          && ad <= chuteOuter
          && rel * sg >= -0.10;
        if (pastPitWall || onEntryChute) {
          const toBox = path.delta(body.s, box.s);
          // If still ahead of our team's box with enough room to turn in cleanly -> full pit stop; else safe drive-through exit
          if (toBox > PM.turnInStart(path, box) + 6 && toBox < P.zoneLen) {
            enterAutomated('in');
            return true;
          }
          if (pastPitWall) {
            enterAutomated('out');
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Advance one 120 Hz fixed tick of automated pit driving.
   * Reuses AI.pitStep() for pit-lane progression and adds corridor safety, strict limiter,
   * exact <= 0.05 m box docking, 5 cm jack lift, and 0.35 s/axle wheel swap.
   */
  function step(dt) {
    if (!available || phase === 'idle') return;
    if (!fitted) refreshRecommendation();

    const prevV = pitProxy.v;

    if (phase === 'approach') {
      // Smooth pre-entry blend on the track approaching P.entryS: shift toward entry lane & brake smoothly for limiter
      const toEntry = path.delta(pitProxy.s, P.entryS);
      const toLimit = path.delta(pitProxy.s, limitStartS);
      const vTarget = toLimit > 0
        ? Math.min(AI.PIT_ROAD_V + 30, Math.sqrt(limitSpeed * limitSpeed + 2 * 34 * Math.max(0, toLimit - 2)))
        : limitSpeed;
      // a pit entry out of a tight corner (Yas Marina): no faster than the car can take the corner while it moves across for the lane
      let vGrip = 1e9;
      for (let i = 0; i < APPROACH_LOOK.length; i++) {
        const x = APPROACH_LOOK[i], kx = path.at(path.wrap(pitProxy.s + x), tmpAt).k;
        const kCar = Math.abs(kx) / Math.max(0.2, 1 - pitProxy.d * kx);
        if (kCar > 1 / 80) vGrip = Math.min(vGrip, Math.sqrt(APPROACH_GRIP / (kCar + 0.012) + 2 * 10 * x));
      }
      const vAim = Math.min(vTarget, manoeuvreCap());
      if (pitProxy.v > vAim) pitProxy.v = Math.max(vAim, pitProxy.v - 42 * dt);
      else pitProxy.v = Math.min(vAim, pitProxy.v + 9 * dt);
      if (pitProxy.v > vGrip) pitProxy.v = Math.max(vGrip, Math.min(pitProxy.v, prevV) - 16 * dt);

      const dEntry = P.laneD(P.entryS);
      const e = path.edge(pitProxy.s, tmpEdge);
      const maxTrkL = e.wallL - CAR_HALF_W - WALL_MARGIN;
      const maxTrkR = e.wallR - CAR_HALF_W - WALL_MARGIN;
      const dT = clamp(dEntry != null ? dEntry : sg * (e.halfW - 2.2), -maxTrkR, maxTrkL);
      const kc = path.at(pitProxy.s, tmpAt).k;
      const dsStep = pitProxy.v * dt / Math.max(0.5, 1 - pitProxy.d * kc);
      const d0 = pitProxy.d;
      lat.d = d0;
      // steerAcross works in metres of track; on the inside of a corner the car's own path is shorter, so the same change of d is a tighter turn
      const sc = clamp(1 - d0 * kc, 0.2, 1);
      pitProxy.d = clamp(PM.steerAcross(lat, dT, dT, dsStep, PM.laneK(pitProxy.v, Math.abs(kc) / Math.max(0.2, 1 - d0 * kc)) * sc * sc), -maxTrkR, maxTrkL);
      if (dsStep > 1e-6) lat.m = (pitProxy.d - d0) / dsStep;
      lat.aim = dT;
      pitProxy.dRate = lat.m * pitProxy.v;
      pitProxy.s = path.wrap(pitProxy.s + dsStep);
      pitProxy.dist += dsStep;

      inLimiter = false;
      syncBodyPitHandle();
      applyPoseToBody(dt, pitProxy.s, pitProxy.d, pitProxy.v, pitProxy.dRate, 0, 0, pitProxy.v < prevV - 0.01 ? 0.85 : 0, pitProxy.v > prevV + 0.01 ? 0.35 : 0);

      if (toEntry <= dsStep + 0.5 || path.wrap(pitProxy.s - P.entryS) < P.zoneLen * 0.5) {
        phase = 'in';
        pitProxy.pit.phase = 'in';
        inLanePrev = true;
        fire({ state: 'lane', recommended });
      }
      return;
    }

    if (phase === 'in') {
      const toBoxBefore = path.delta(pitProxy.s, box.s);
      const toLimitBefore = path.delta(pitProxy.s, limitStartS);
      inLimiter = isInLimitZone(pitProxy.s);

      // Call shared AI.pitStep() for longitudinal profile & traffic spacing
      const sBefore = pitProxy.s;
      const dBefore = pitProxy.d;
      const vBefore = pitProxy.v;
      pitProxy.pit.phase = 'in';
      const aiPh = AI.pitStep(pitProxy, dt, path, cars);

      // 1. Enforce strict speed-limiter braking on high-speed entries (e.g., Monza 305 kph, Las Vegas 338 kph)
      const toLim = path.delta(pitProxy.s, limitStartS);
      const limActive = isInLimitZone(pitProxy.s);
      inLimiter = limActive;
      let vCap = limActive ? limitSpeed : AI.PIT_ROAD_V;
      if (!limActive && toLim > 0) {
        vCap = Math.min(vCap, Math.sqrt(limitSpeed * limitSpeed + 2 * 38 * Math.max(0, toLim - 2)));
      }
      vCap = Math.min(vCap, manoeuvreCap());
      const toBoxBeforeStep = path.delta(sBefore, box.s);
      const toBox = path.delta(pitProxy.s, box.s);
      if (boxHold && toBoxBeforeStep > 0 && toBoxBeforeStep < 45) {
        const gapQueue = Math.max(0, toBoxBeforeStep - 8.2);
        vCap = gapQueue <= 0.15 ? 0 : Math.min(vCap, Math.sqrt(2 * 9.5 * gapQueue));
      } else if (toBox > 0 && toBox < 45) {
        vCap = Math.min(vCap, Math.max(0.8, Math.sqrt(2 * 9.5 * Math.max(0, toBox - 0.04))));
      }
      if (pitProxy.v > vCap || (boxHold && toBoxBeforeStep > 0 && toBox < 8.2)) {
        const sAfterAI = pitProxy.s;
        pitProxy.v = vCap <= 0 ? 0 : Math.max(vCap, vBefore - 44 * dt);
        if (limActive && pitProxy.v > limitSpeed) pitProxy.v = limitSpeed;
        // Re-integrate s cleanly with corrected speed
        const kc = path.at(sBefore, tmpAt).k;
        let dsFix = pitProxy.v * dt / Math.max(0.5, 1 - dBefore * kc);
        if (boxHold && toBoxBeforeStep > 0 && toBoxBeforeStep - dsFix < 8.1) {
          dsFix = Math.max(0, toBoxBeforeStep - 8.1);
          pitProxy.v = 0;
        }
        pitProxy.s = path.wrap(sBefore + dsFix);
        pitProxy.dist += dsFix - path.delta(sBefore, sAfterAI);
      }

      // 2. Across the lane: along the fast lane, then the curve into the box (a path the car can drive), inside the pit corridor
      const toBoxNow = path.delta(pitProxy.s, box.s);
      steerTo(PM.pitAim(path, pitProxy.pit, pitProxy.s, pitProxy.d), sBefore);

      // 3. Exact box docking: stop strictly within <= 0.05 m of box.s and box.d
      const arrived = (!boxHold && aiPh === 'stop') || toBoxNow <= 0.03;
      if (arrived) {
        pitProxy.s = box.s;
        if (Math.abs(pitProxy.d - box.d) < 0.05) pitProxy.d = box.d;
        lat.m = 0; lat.aim = pitProxy.d;
        pitProxy.v = 0;
        pitProxy.dRate = 0;
        phase = 'stop';
        pitProxy.pit.phase = 'stop';
        pitProxy.pit.t = 0;
        stopElapsed = 0;
        workElapsed = 0;
        stopPenaltyTotal = penaltySec;
        penaltyRemaining = penaltySec;
        penaltyEmitted = false;
        pitProxy.pit.stopT = baseStopSec + stopPenaltyTotal;
        holdTraffic = false;
        holdElapsed = 0;
        inLimiter = true;
        // Lock highlighted choice on arrival in box
        confirmed = true;
        snapshotPreSwapTyres();
        visual.swapStage = boxHold ? 'hold' : (penaltyRemaining > 0 ? 'penalty' : 'jack_up');
        visual.active = true;
        syncBodyPitHandle();
        applyPoseToBody(dt, pitProxy.s, pitProxy.d, 0, 0, 0, 0, 1, 0);
        fire({ state: 'stop', compound: selected, boxIndex, penaltySec: stopPenaltyTotal });
        return;
      }

      syncBodyPitHandle();
      const braking = pitProxy.v < prevV - 0.02 ? clamp((prevV - pitProxy.v) / (dt * 25), 0.15, 1) : 0;
      const throttling = pitProxy.v > prevV + 0.01 ? 0.35 : (inLimiter ? 0.18 : 0.25);
      applyPoseToBody(dt, pitProxy.s, pitProxy.d, pitProxy.v, pitProxy.dRate, 0, 0, braking, throttling);
      return;
    }

    if (phase === 'stop') {
      stopElapsed += dt;
      pitProxy.s = box.s;
      pitProxy.v = 0;
      pitProxy.dRate = 0;
      inLimiter = true;

      // Optional double-stack box hold (teammate occupying the pit box) or FIA time penalty
      // wait before the crew touches the car. Both default to false / 0.
      const waitingBox = boxHold && workElapsed <= 0;
      const servingPenalty = !waitingBox && penaltyRemaining > 0;
      if (waitingBox) {
        visual.jackLift = 0;
        visual.jackPitch = 0;
        visual.wheelOut[0] = 0; visual.wheelOut[1] = 0; visual.wheelOut[2] = 0; visual.wheelOut[3] = 0;
        visual.wheelSpinOff[0] = 0; visual.wheelSpinOff[1] = 0; visual.wheelSpinOff[2] = 0; visual.wheelSpinOff[3] = 0;
        visual.swapStage = 'hold';
        visual.active = true;
        pitProxy.pit.hold = true;
        syncBodyPitHandle();
        applyPoseToBody(dt, pitProxy.s, pitProxy.d, 0, 0, 0, 0, 1, 0);
        return;
      }
      if (servingPenalty) {
        penaltyRemaining = Math.max(0, penaltyRemaining - dt);
        visual.jackLift = 0;
        visual.jackPitch = 0;
        visual.wheelOut[0] = 0; visual.wheelOut[1] = 0; visual.wheelOut[2] = 0; visual.wheelOut[3] = 0;
        visual.wheelSpinOff[0] = 0; visual.wheelSpinOff[1] = 0; visual.wheelSpinOff[2] = 0; visual.wheelSpinOff[3] = 0;
        visual.swapStage = 'penalty';
        visual.active = true;
        pitProxy.pit.hold = true;
        if (penaltyRemaining <= 0 && !penaltyEmitted) {
          penaltyEmitted = true;
          const served = stopPenaltyTotal;
          penaltySec = 0;
          fire({ state: 'penaltyServed', seconds: served });
        }
        syncBodyPitHandle();
        applyPoseToBody(dt, pitProxy.s, pitProxy.d, 0, 0, 0, 0, 1, 0);
        return;
      }

      workElapsed += dt;

      // Check release once stationary tyre-swap work finishes (baseStopSec) and no hold remains
      const readyToRelease = workElapsed >= baseStopSec && fitted && !boxHold;
      if (readyToRelease) {
        const clear = isFastLaneClear();
        if (clear || holdElapsed >= 4.0) {
          holdTraffic = false;
          pitProxy.pit.hold = false;
          pitProxy.pit.t = stopElapsed;
          // Advance AI.pitStep cleanly into 'out'
          AI.pitStep(pitProxy, dt, path, null);
          pitProxy.pit.phase = 'out';
          pitProxy.pit.outS = box.s;
          pitProxy.pit.outD = pitProxy.d;
          lat.m = 0; lat.aim = pitProxy.d;
          phase = 'out';
          lastStopTime = stopElapsed;
          stopsCompleted++;
          resetVisual();
          syncBodyPitHandle();
          applyPoseToBody(dt, pitProxy.s, pitProxy.d, 0.2, 0, 0, 0, 0, 0.5);
          fire({ state: 'release', compound: selected, stopTime: lastStopTime });
          return;
        }
        holdTraffic = true;
        holdElapsed += dt;
        pitProxy.pit.hold = true;
      } else {
        holdTraffic = false;
        pitProxy.pit.hold = true;
      }

      updateStopChoreography(workElapsed * (STOP_TIMING.total / baseStopSec));
      if (boxHold && workElapsed >= baseStopSec) {
        visual.swapStage = 'hold';
        visual.active = true;
      }
      syncBodyPitHandle();
      applyPoseToBody(dt, pitProxy.s, pitProxy.d, 0, 0, visual.jackLift, visual.jackPitch, 1, 0);
      return;
    }

    if (phase === 'out') {
      const sBefore = pitProxy.s;
      const dBefore = pitProxy.d;
      pitProxy.pit.phase = 'out';
      pitProxy.pit.hold = false;
      const aiPh = AI.pitStep(pitProxy, dt, path, cars);

      inLimiter = isInLimitZone(pitProxy.s);
      // Enforce strict limiter inside limit zone and safe merge speed cap at pit exit
      if (inLimiter && pitProxy.v > limitSpeed) pitProxy.v = limitSpeed;
      if (!inLimiter && pitProxy.v > exitCapV) pitProxy.v = exitCapV;

      // Across the lane: the curve out of the box (a path the car can drive), then the fast lane
      let dTarget = PM.pitAim(path, pitProxy.pit, pitProxy.s, pitProxy.d);
      const turning = PM.inTurn(path, pitProxy.pit, pitProxy.s);

      // On the post-wall exit merge ramp, smoothly blend off the pit apron toward a safe track merge lane
      // (biased gently toward the racing line while keeping >= 2.4 m from both walls and yielding for rivals).
      const oNow = path.wrap(pitProxy.s - P.entryS);
      if (oNow > pitWallEndO + 4 && !turning) {
        const eNow = path.edge(pitProxy.s, tmpEdge);
        const mergeSpan = Math.max(18, P.zoneLen - (pitWallEndO + 4));
        const mu = smooth01((oNow - (pitWallEndO + 4)) / mergeSpan);
        const ld = line && typeof line.at === 'function' ? line.at(pitProxy.s, 'd') : 0;
        const limL = Math.max(0, Math.min(eNow.halfW - 2.2, eNow.wallL - 2.6));
        const limR = Math.max(0, Math.min(eNow.halfW - 2.2, eNow.wallR - 2.6));
        const safeInner = clamp(ld * 0.68, -limR, limL);
        dTarget = lerp(dTarget, safeInner, mu);
      }
      if (oNow > pitWallEndO && cars && cars.length > 1) {
        for (let i = 0; i < cars.length; i++) {
          const o = cars[i];
          if (!o || o === body || o.isPlayer || (o.status !== 'RUN' && o.status !== 'FIN')) continue;
          if (o.pit) continue;      // a car that is in the pit lane too (behind or ahead in the same lane) is kept apart by speed, not by swerving
          const g = path.delta(pitProxy.s, o.s);
          if (g > -12 && g < 14 && Math.abs(o.d - dTarget) < 2.8) {
            dTarget = sg * Math.max(dTarget * sg, o.d * sg + 2.8);
          }
        }
      }

      // Re-sync s cleanly if pitProxy.v was capped by exitCapV
      const dsMoved = path.delta(sBefore, pitProxy.s);
      if (dsMoved < 0) pitProxy.s = sBefore;
      steerTo(dTarget, sBefore);

      // Handback at pit exit line!
      const toExit = path.delta(pitProxy.s, P.exitS);
      if (aiPh === 'done' || toExit <= 0.1 || oNow >= P.zoneLen - 0.1) {
        const aExit = path.at(pitProxy.s, tmpAt2);
        const vExit = clamp(pitProxy.v, 14, exitCapV);
        const xExit = aExit.x + aExit.nx * pitProxy.d;
        const zExit = aExit.z + aExit.nz * pitProxy.d;
        const hExit = PM.followHeading(smoothHeading, xExit - poseX, zExit - poseZ, follow);      // the car keeps the heading it drives with
        const plExit = sampleRoadPlane(pitProxy.s, xExit, zExit, hExit, aExit.y);
        phase = 'idle';
        userTouchedChoice = false;
        confirmed = false;
        inLimiter = false;
        goBannerT = 2.6;
        reentryCooldown = 2.5;
        resetVisual();
        body.pit = null;

        // Clean handback into live player physics with zero residual yaw/offset
        if (typeof body.setKinematicPose === 'function') {
          body.setKinematicPose({
            s: pitProxy.s, d: pitProxy.d,
            x: xExit, y: plExit.y, z: zExit,
            h: hExit, pitch: plExit.pitch, roll: plExit.roll,
            speed: vExit, vx: Math.sin(hExit) * vExit, vz: Math.cos(hExit) * vExit,
            yOffset: 0, inPitLane: false, steerAngle: smoothSteer, throttle: 0.4, brake: 0,
            limiter: false, gear: vExit < 28 ? 2 : 3, rpm: 0.72,
          });
        } else {
          applyPoseToBody(dt, pitProxy.s, pitProxy.d, vExit, 0, 0, 0, 0, 0.4);
          body.inPitLane = false;
          body.onTrack = true;
          body.pitSide = 0;
        }
        body.inPitLane = false;
        body.offTrack = false;
        body.limiter = false;
        fire({ state: 'exit', compound: (body.tyres && body.tyres.compound) || selected });
        return;
      }

      syncBodyPitHandle();
      const thr = inLimiter ? 0.25 : 0.85;
      applyPoseToBody(dt, pitProxy.s, pitProxy.d, pitProxy.v, pitProxy.dRate, 0, 0, 0, thr);
    }
  }

  /** Drive out of the box the car is standing in (the start of a practice run): the same way out as after a stop. */
  function leaveBox() {
    if (!available || phase !== 'idle') return false;
    enterAutomated('out');
    return true;
  }

  function toggleRequest(worldPhase = 'racing') {
    if (!available) return false;
    if (phase !== 'idle' || worldPhase === 'finished') return requested;
    requested = !requested;
    refreshRecommendation();
    fire({ state: requested ? 'requested' : 'cancelled', recommended });
    return requested;
  }

  function setRequest(on) {
    if (!available || phase !== 'idle') return requested;
    const next = !!on;
    if (next !== requested) {
      requested = next;
      refreshRecommendation();
      fire({ state: requested ? 'requested' : 'cancelled', recommended });
    }
    return requested;
  }

  function canChooseTyres() {
    return phase === 'in' || (phase === 'stop' && !fitted);
  }

  function selectDelta(dir) {
    if (!canChooseTyres()) return selected;
    const idx = COMPOUND_IDS.indexOf(selected);
    const next = (idx + (dir > 0 ? 1 : -1) + COMPOUND_IDS.length) % COMPOUND_IDS.length;
    selected = COMPOUND_IDS[next];
    userTouchedChoice = true;
    confirmed = false;
    fire({ state: 'select', compound: selected });
    return selected;
  }

  function selectCompound(code) {
    if (phase !== 'idle' && phase !== 'approach' && !canChooseTyres()) return selected;
    const c = String(code || '').toUpperCase();
    if (!COMPOUND_BY_ID[c]) return selected;
    selected = c;
    userTouchedChoice = true;
    confirmed = false;
    fire({ state: 'select', compound: selected });
    return selected;
  }

  function confirmSelection() {
    if (phase !== 'idle' && phase !== 'approach' && !canChooseTyres()) return false;
    confirmed = true;
    userTouchedChoice = true;
    fire({ state: 'confirmed', compound: selected });
    return true;
  }

  function setPenalty(sec) {
    const s = Math.max(0, Number(sec) || 0);
    penaltySec = s;
    if (phase !== 'stop') {
      stopPenaltyTotal = s;
      penaltyRemaining = s;
      penaltyEmitted = false;
    } else if (workElapsed <= 0 && !penaltyEmitted) {
      stopPenaltyTotal = s;
      penaltyRemaining = s;
      pitProxy.pit.stopT = baseStopSec + s;
      visual.swapStage = boxHold ? 'hold' : (s > 0 ? 'penalty' : 'jack_up');
      visual.active = true;
    }
    return penaltySec;
  }

  function setBoxHold(on) {
    boxHold = !!on;
    return boxHold;
  }

  function onReset() {
    const wasActive = phase !== 'idle';
    phase = 'idle';
    requested = false;
    userTouchedChoice = false;
    confirmed = false;
    inLimiter = false;
    holdTraffic = false;
    holdElapsed = 0;
    stopElapsed = 0;
    workElapsed = 0;
    stopPenaltyTotal = 0;
    penaltyRemaining = 0;
    penaltyEmitted = false;
    boxHold = false;
    goBannerT = 0;
    reentryCooldown = 3.0;
    body.pit = null;
    body.inPitLane = false;
    body.limiter = false;
    body.pitSide = null;
    resetVisual();
    if (wasActive) fire({ state: 'aborted' });
  }

  if (available) refreshRecommendation();

  return {
    get available() { return available; },
    get requested() { return requested; },
    get active() { return phase !== 'idle'; },
    get phase() { return phase; },
    get inLane() { return phase === 'in' || phase === 'stop' || phase === 'out'; },
    get panelOpen() { return phase === 'in' || phase === 'stop'; },
    get canChoose() { return canChooseTyres(); },
    get boxIndex() { return boxIndex; },
    get box() { return box; },
    get limit() { return limitSpeed; },
    get limitKmh() { return Math.round(limitSpeed * 3.6); },
    get inLimiter() { return inLimiter; },
    get recommended() { return phase === 'idle' ? refreshRecommendation() : recommended; },
    get selected() { return selected; },
    get fromCompound() { return preSwapCompound || (body && body.tyres && body.tyres.compound) || 'M'; },
    get confirmed() { return confirmed; },
    get fitted() { return fitted; },
    get stopElapsed() { return stopElapsed; },
    get workElapsed() { return workElapsed; },
    get baseStopDuration() { return baseStopSec; },
    get stopDuration() { return baseStopSec + (phase === 'stop' ? stopPenaltyTotal : penaltySec); },
    get penaltySec() { return penaltySec; },
    get penaltyRemaining() { return penaltyRemaining; },
    get boxHold() { return boxHold; },
    get holdTraffic() { return holdTraffic; },
    get stopsCompleted() { return stopsCompleted; },
    get lastStopTime() { return lastStopTime; },
    get goBannerT() { return goBannerT; },
    visual,
    isInPitSafeZone() {
      if (phase !== 'idle' || body.inPitLane) return true;
      if (!available) return false;
      const o = path.wrap(body.s - P.entryS);
      if (o < 0 || o > P.zoneLen) return false;
      const e = path.edge(body.s, tmpEdge);
      const laneD = e.pitLaneD != null ? e.pitLaneD : P.laneD(body.s);
      if (laneD == null) return false;
      const ad = body.d * sg;
      const laneAd = laneD * sg;
      return ad > e.halfW - 1.5 && ad <= laneAd + PIT.laneHalf * 3 + 0.5;
    },
    toggleRequest,
    setRequest,
    setPenalty,
    setBoxHold,
    selectDelta,
    selectCompound,
    confirmSelection,
    preStep,
    step,
    leaveBox,
    onReset,
  };
}

/**
 * Mount the compact pit-stop status badge + live non-pausing tyre-choice panel inside the Drive HUD.
 * Only touches DOM when called by js/drive/hud.js in the browser.
 */
export function createPitUI(hudEl, world) {
  const pit = world && world.pit;
  if (!pit || !pit.available || typeof document === 'undefined') {
    return { update() {}, event() {}, dispose() {} };
  }

  const mk = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };

  // 1. Compact pit status badge (always visible above tyres panel so [F] BOX & "BOX THIS LAP" stay legible)
  const badge = mk('div', 'dh-pit-badge', '<kbd>F</kbd><span data-p="btxt">BOX THIS LAP</span>');
  hudEl.appendChild(badge);
  const badgeTxt = badge.querySelector('[data-p="btxt"]');

  // 2. Compact live tyre-choice panel (top-centre, unobstructed view of car & wheels in both chase and cockpit)
  const panel = mk('div', 'dh-pit-panel');
  panel.innerHTML = `
    <div class="dh-pit-top">
      <div class="dh-pit-title"><span class="dh-pit-dot"></span><b data-p="head">PIT LANE · SELECT TYRES</b></div>
      <div class="dh-pit-cur" data-p="cur">NOW SOFT · 0% WORN</div>
      <div class="dh-pit-lim" data-p="lim">LIMIT ${pit.limitKmh} KM/H</div>
    </div>
    <div class="dh-pit-opts">
      ${PIT_COMPOUNDS.map(c => `
        <button type="button" class="dh-pit-opt" data-comp="${c.id}" style="--cc:${c.color}">
          <span class="dh-pit-key">${c.key}</span>
          <i class="dh-pit-ring"><b>${c.short}</b></i>
          <span class="dh-pit-name">${c.name}</span>
          <em class="dh-pit-tag">REC</em>
        </button>`).join('')}
    </div>
    <div class="dh-pit-foot">
      <span data-p="hint">&larr;/&rarr; or 1-5 select &middot; Enter / Space confirm</span>
      <b data-p="stat"></b>
    </div>`;
  hudEl.appendChild(panel);

  const headEl = panel.querySelector('[data-p="head"]');
  const curEl = panel.querySelector('[data-p="cur"]');
  const limEl = panel.querySelector('[data-p="lim"]');
  const hintEl = panel.querySelector('[data-p="hint"]');
  const statEl = panel.querySelector('[data-p="stat"]');
  const optBtns = [...panel.querySelectorAll('.dh-pit-opt')];

  const onPanelClick = (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.dh-pit-opt') : null;
    if (!btn || !pit.canChoose) return;
    pit.selectCompound(btn.dataset.comp);
    pit.confirmSelection();
  };
  panel.addEventListener('click', onPanelClick);

  const last = {};
  const setTxt = (k, node, val) => { if (last[k] !== val) { last[k] = val; node.textContent = val; } };

  function update() {
    const b = world.body;
    const ph = pit.phase;
    const req = pit.requested;

    // Status pill
    let bMode = 'idle';
    let bText = 'BOX THIS LAP';
    if (ph === 'approach' || ph === 'in') {
      bMode = 'pit';
      bText = pit.inLimiter ? `PIT LIMITER · ${pit.limitKmh}` : 'PIT ENTRY';
    } else if (ph === 'stop') {
      bMode = 'stop';
      bText = pit.boxHold
        ? 'HOLD · DOUBLE STACK'
        : pit.penaltyRemaining > 0
          ? `PENALTY · ${pit.penaltyRemaining.toFixed(1)}s`
          : pit.holdTraffic
            ? 'HOLD · TRAFFIC'
            : `IN BOX · ${pit.stopElapsed.toFixed(1)}s`;
    } else if (ph === 'out') {
      bMode = 'go';
      bText = pit.inLimiter ? `PIT EXIT · ${pit.limitKmh}` : 'PIT EXIT · GO';
    } else if (req) {
      bMode = 'armed';
      bText = 'BOX THIS LAP';
    } else if (pit.goBannerT > 0) {
      bMode = 'go';
      bText = 'GO · PIT EXIT';
    }
    if (last.bMode !== bMode) { last.bMode = bMode; badge.dataset.mode = bMode; }
    setTxt('bText', badgeTxt, bText);

    // Compact tyre-choice panel (visible while in pit lane & box; hides once released)
    const open = pit.panelOpen;
    if (last.open !== open) { last.open = open; panel.classList.toggle('on', open); }
    if (!open) return;

    const compId = (b && b.tyres && b.tyres.compound) || 'S';
    const curComp = COMPOUND_BY_ID[compId] || PIT_COMPOUNDS[0];
    const avgWear = b && b.tyres && b.tyres.wear
      ? Math.round(((b.tyres.wear[0] + b.tyres.wear[1] + b.tyres.wear[2] + b.tyres.wear[3]) * 0.25) * 100)
      : 0;
    const wearLabel = avgWear <= 1 ? 'FRESH' : `${avgWear}% WORN`;
    setTxt('cur', curEl, `NOW ${curComp.name} · ${wearLabel}`);
    setTxt('lim', limEl, pit.inLimiter ? `LIMITER ${pit.limitKmh} KM/H` : `BOX ${pit.boxIndex + 1}`);

    const headText = ph === 'stop'
      ? (pit.boxHold
        ? 'HOLD · TEAMMATE IN BOX'
        : pit.penaltyRemaining > 0
          ? `SERVING ${Math.ceil(pit.penaltyRemaining)}s TIME PENALTY`
          : pit.holdTraffic
            ? 'HOLD · FAST LANE TRAFFIC'
            : pit.fitted
              ? `FITTED ${COMPOUND_BY_ID[pit.selected]?.name || ''}`
              : 'IN THE BOX · CHANGING TYRES')
      : 'PIT LANE · SELECT TYRES';
    setTxt('head', headEl, headText);

    const sel = pit.selected, rec = pit.recommended, conf = pit.confirmed;
    for (let i = 0; i < optBtns.length; i++) {
      const btn = optBtns[i];
      const id = btn.dataset.comp;
      const isSel = id === sel;
      const isRec = id === rec;
      const isConf = isSel && conf;
      const k = 'o' + i;
      const sig = `${isSel ? 1 : 0}${isRec ? 1 : 0}${isConf ? 1 : 0}`;
      if (last[k] !== sig) {
        last[k] = sig;
        btn.classList.toggle('sel', isSel);
        btn.classList.toggle('rec', isRec);
        btn.classList.toggle('conf', isConf);
      }
    }

    const selName = (COMPOUND_BY_ID[sel] && COMPOUND_BY_ID[sel].name) || sel;
    const hintText = ph === 'stop'
      ? (pit.boxHold
        ? 'Waiting for pit box to clear...'
        : pit.penaltyRemaining > 0
          ? 'Crew hands off until penalty clears'
          : pit.holdTraffic
            ? 'Waiting for fast lane clear...'
            : `Stop ${pit.stopElapsed.toFixed(1)}s / ${pit.stopDuration.toFixed(1)}s`)
      : '←/→ or 1-5 select · Enter / Space confirm';
    setTxt('hint', hintEl, hintText);

    const statText = ph === 'stop'
      ? (pit.penaltyRemaining > 0
        ? `PENALTY ${pit.penaltyRemaining.toFixed(1)}s`
        : pit.fitted ? `${selName} FITTED` : `FITTING ${selName}`)
      : (conf ? `CONFIRMED · ${selName}` : `READY · ${selName}`);
    setTxt('stat', statEl, statText);
    if (last.confCls !== (conf || ph === 'stop')) {
      last.confCls = conf || ph === 'stop';
      statEl.classList.toggle('conf', last.confCls);
    }
  }

  function dispose() {
    panel.removeEventListener('click', onPanelClick);
    badge.remove();
    panel.remove();
  }

  return { update, dispose };
}
