// F1 Manager 26 race model (fm_race_engineer). Pure logic: runs in the browser and under Node, no DOM, no Three.js.
//
//   createRace(config) -> race   race.step(dt), race.snapshot(), race.command(cmd), race.result(), race.done
//   simulateSession(config)      runs the same model to the end with an AI race engineer on the player's cars too
//
// One model for every session. Cars move along the real racing line of the circuit in benchmark-time coordinates
// (js/race/tracks.js): a car with lap-time factor k covers the benchmark lap in k * targetLap, exactly, at any step size,
// so lap times agree with sim.lapTime. Cars never overlap: a car may not come closer than SG metres behind a car in its
// lane, and may not move sideways into a car alongside. Overtaking needs a pace advantage and a place to do it.
// Strategy lives in js/race/pitwall.js, qualifying and practice in js/race/timed.js, weather in js/race/weather.js.
import * as SIM from '../sim.js';
import * as STRAT from '../strategy.js';
import * as AI from '../ai.js';
import { CAR, makePerf, driveAccelMax } from '../physics.js';
import { getTrack, boxIndexOf } from './tracks.js';
import * as WX from './weather.js';
import * as PW from './pitwall.js';
import * as TS from './timed.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const r3 = (x) => Math.round(x * 1000) / 1000;
export const H = 0.1;            // fixed internal time step, seconds
export const SG = 6.1;           // closest two cars in the same lane may be, centre to centre (a car is 5.3 m long)
export const DG = 2.2;           // closest two cars side by side may be, centre to centre (a car is 1.9 m wide)
const PASS_SEP = 2.65;
export const PACE = {
  attack:   { k: -0.0045, wear: 1.45, risk: 1.5, rel: 1.25 },
  push:     { k: -0.0022, wear: 1.20, risk: 1.2, rel: 1.10 },
  balanced: { k: 0,       wear: 1.00, risk: 1.0, rel: 1.00 },
  conserve: { k: 0.0040,  wear: 0.72, risk: 0.7, rel: 0.85 },
};
export const ENERGY = {
  overtake: { k: -0.0030, rate: -0.26 },     // battery share per lap
  balanced: { k: 0,       rate: 0.04 },
  harvest:  { k: 0.0045,  rate: 0.22 },
};
const DEAD_COST = 0.11, WEAR_END = 1.3;       // as in js/strategy.js: a worn-out tyre costs a tenth of the lap
const SC_RATE = 0.66, SC_SLOW = 0.5, SC_DELTA = 0.8, VSC_RATE = 0.65, COOL_RATE = 0.6;      // safety car pace, its pace while the field closes up, the delta the cars drive to
const PERF = makePerf(1);

/** Lap-time fraction lost to the tyre itself: compound, age and the cliff (the shape of strategy.planLapCost). */
export function tyreK(compound, eff) {
  const tm = SIM.tyreModel[compound] || SIM.tyreModel.M;
  let k = (WX.isSlick(compound) ? tm.pace : 0) + tm.deg * eff;
  if (eff > tm.life) k += DEAD_COST * Math.pow(Math.min(1, (eff - tm.life) / ((WEAR_END - 1) * tm.life)), 1.5);
  return k;
}
export const wetSkillOf = (e) => clamp(0.5 * (e.racecraft == null ? 0.85 : e.racecraft) + 0.5 * (e.consistency == null ? 0.85 : e.consistency), 0.5, 1);

export function defaultLaps(config) {
  if (config.laps) return config.laps;
  const info = SIM.circuitInfo(config.circuitId); const pct = ((config.settings && config.settings.raceLength) || 100) / 100;
  return config.type === 'sprint' ? Math.max(3, Math.round((info.sprintLaps || info.laps / 3) * pct)) : Math.max(5, Math.round(info.laps * pct));
}

export function createRace(config) {
  const type = config.type || 'race';
  if (!['race', 'sprint', 'quali', 'sprintQuali', 'practice'].includes(type)) throw new Error(`race model: unknown session type "${type}"`);
  const timed = type === 'quali' || type === 'sprintQuali' || type === 'practice';
  const sprint = type === 'sprint';
  const trk = getTrack(config.circuitId);
  const { info, L, T0, path } = trk; const P = path.pit;
  // Guard the final <0.02 s bin of trk.sOfTau where tracks.js clamps to T0 and stalls ~0.25 m before wrapping to 0
  const tauTail0 = Math.floor(T0 / 0.02) * 0.02;
  const sTail0 = trk.sOfTau(tauTail0);
  const sOfTauSafe = (tau) => (tau > tauTail0 && T0 > tauTail0 + 1e-6)
    ? sTail0 + (L - sTail0) * ((tau - tauTail0) / (T0 - tauTail0))
    : trk.sOfTau(tau);
  const seed = SIM.hashSeed(config.seed == null ? 1 : config.seed, type, config.circuitId);
  const rng = SIM.makeRng(seed);
  const N = timed ? 0 : Math.max(1, Math.round(defaultLaps(config)));
  const ws = timed ? 1 : SIM.wearScaleFor(info, N, sprint);
  const realLaps = sprint ? (info.sprintLaps || info.laps / 3) : info.laps;
  const dur = timed ? TS.sessionLength(type) : Math.round(N * info.lap * 1.07 + 60);
  // weather: the weekend's (config.weather from weekend.js), or drawn here from the seed and the circuit's climate
  let weather = config.weather;
  if (!weather || !weather.actual) {
    const sid = config.sessionId || type;
    const ww = WX.weekendWeather({ circuitId: config.circuitId, date: config.round && config.round.date, seed: config.weekendSeed == null ? (config.seed == null ? 1 : config.seed) : config.weekendSeed, sessions: [{ id: sid, type, dur }] });
    const gen = WX.sessionWeather(ww, sid, { dur });
    weather = weather ? { ...gen, ...weather, actual: gen.actual } : gen;
  }
  const wx = WX.createWeather(weather, { dur, compress: timed ? 1 : clamp(realLaps / N, 1, 8) });

  const R = {
    config, type, timed, sprint, trk, info, L, T0, path, P, N, ws, rng, wx, weather, dur, seed,
    live: !!config.live, t: 0, tGo: timed ? 0 : null, phase: 'grid', flag: 'green', lights: timed ? null : 0, lap: 1,
    cars: [], byId: {}, ring: [], sc: null, vsc: null, yellow: null, restartLap: -1,
    events: [], radio: [], allEvents: [], stops: [], fastest: null, overtakes: 0, safetyCars: 0, evId: 0,
    order: 'free', ranking: [], done: false, chequered: false, tCheq: 0, finishCount: 0, leader: null,
    declaredWet: false, usedRain: false, heavyT: 0, redT: 0, red: false, stepId: 0, acc: 0, tickAcc: 0,
    session: { type, segment: timed ? '' : (sprint ? 'Sprint' : 'Race'), index: 0, clock: 0, advance: 0, between: false },
    sDecide: path.wrap(P.entryS - 420), boxOf: (c) => P.box(c.teamIdx), fwd, event, say, tyreKOf, setTyres, startPass, retire, deploySC, deployVSC,
  };
  function fwd(a, b) { let x = b - a; if (x < 0) x += L; else if (x >= L) x -= L; return x; }

  // ------------------------------------------------------------------ events and radio
  function event(typ, text, driverId) {
    const ev = { id: ++R.evId, t: r3(R.t), lap: R.lap, type: typ, text }; if (driverId) ev.driverId = driverId;
    R.allEvents.push(ev); R.events.unshift(ev); if (R.events.length > 30) R.events.length = 30; return ev;
  }
  function say(c, key, text, kind = 'info', cool = 30) {
    if (!c.isPlayer) return false;
    if (key) { if (c.said[key] != null && R.t - c.said[key] < cool) return false; c.said[key] = R.t; }
    R.radio.unshift({ id: ++R.evId, t: r3(R.t), lap: R.lap, driverId: c.driverId, text, kind }); if (R.radio.length > 30) R.radio.length = 30; return true;
  }

  // ------------------------------------------------------------------ cars
  const players = new Set(config.playerDrivers || []);
  const entries = config.entries || [];
  const byEntry = new Map(entries.map(e => [e.driverId, e]));
  const gridIds = []; { const seen = new Set(); for (const id of config.grid || []) if (byEntry.has(id) && !seen.has(id)) { seen.add(id); gridIds.push(id); } for (const e of entries.slice().sort((a, b) => a.paceQ - b.paceQ)) if (!seen.has(e.driverId)) { seen.add(e.driverId); gridIds.push(e.driverId); } }
  const gridPosOf = Object.fromEntries(gridIds.map((id, i) => [id, i + 1]));
  const dist = sprint ? 0.4 : 1;
  entries.forEach((e, idx) => {
    const prep = (config.prep && config.prep[e.driverId]) || {};
    const pv = (x) => (x == null ? 0.5 : clamp(x, 0, 1));
    const crng = SIM.makeRng(SIM.hashSeed(seed, 'car', e.driverId));
    const c = {
      idx, e, driverId: e.driverId, teamId: e.teamId, name: e.last || e.name || e.driverId, isPlayer: players.has(e.driverId), auto: !players.has(e.driverId) || !!config.autoPlayer,
      teamIdx: boxIndexOf(e.teamId), rng: crng,
      s: 0, d: 0, v: 0, tau: 0, lapsDone: -1, prog: 0, lane: null, off: 0, offT: 0,
      k: 1.02, kBase: 0, kNoise: 0, day: timed ? 0 : clamp(crng.gauss(), -2, 2) * SIM.MODEL.RACE_DAY + (crng() < SIM.MODEL.OFF_DAY * (sprint ? 0.5 : 1) && !players.has(e.driverId) ? crng.range(0.002, 0.008) : 0),
      sigma: 0.0012 + (1 - e.consistency) * 0.005, prepK: -0.0024 * (pv(prep.setup) - 0.5) - 0.0012 * (pv(prep.knowledge) - 0.5), prepWear: 1 - 0.08 * (pv(prep.tyreData) - 0.5),
      wetSkill: wetSkillOf(e), pitSkill: e.pit == null ? 0.6 : clamp(e.pit, 0, 1), stratSkill: e.strategy == null ? 0.6 : clamp(e.strategy, 0, 1),
      pace: 'balanced', energy: 'balanced', battery: 1, om: false, fuel: 1, cap: 1, rw: 1, rn: 0,
      tyre: { compound: 'M', age: 0, eff: 0, temp: 0.75, fresh: true }, used: [], rate: STRAT.wearRate(info, ws, e.wearK || 1),
      plan: [], stint: 0, stintStart: 0, box: null, instr: { defend: false, noFight: false, kerbs: true, liftCoast: false },
      inPit: false, pit: null, stops: 0, pass: null, yieldTo: null, failCool: 0, freeT: 0, slowT: 0, slowF: 1, yieldT: 0,
      runTarget: null, runTime: 0, runGap: 0, closing: 0, prevS: null, prevD: null, relDRate: 0,
      damage: 0, penalty: 0, penTotal: 0, strikes: 0, out: false, ghost: false, hidden: false, reason: '', outT: 0, outLap: 0, outProg: 0,
      finished: false, finishT: 0, lapStartT: 0, lastLap: null, bestLap: null, lapValid: false, secT: [0, 0, 0], sectors: [null, null, null], secBest: [null, null, null], secState: [0, 0, 0],
      pos: gridPosOf[e.driverId], gridPos: gridPosOf[e.driverId], gap: 0, interval: 0, lapsDown: 0, ahead: null, gapAhead: 1e9, behind: null, gapBehind: 1e9,
      mech: null, pm: clamp(SIM.MODEL.MECH_BASE + (1 - e.reliability) * SIM.MODEL.MECH_K, 0.003, 0.5) * dist, pc: clamp(SIM.MODEL.CRASH_BASE + (1 - e.consistency) * 0.08 + (1 - e.racecraft) * 0.04, 0.008, 0.2) * info.crash * dist,
      react: 0.18 + Math.abs(crng.gauss()) * 0.07 + (1 - e.racecraft) * 0.3, launchQ: clamp(1 + crng.gauss() * 0.06 + (e.racecraft - 0.85) * 0.2, 0.82, 1.12),
      said: {}, st: { lastLap: -9, wetLag: crng.range(0, 1), covered: -9, rivalPit: null, mode: '' }, advice: null, q: null, perf: PERF, dist: 0, dRate: 0, stepId: 0, lastSpot: -1, pitLap: -9, aero: 'corner', brake: false, steer: 0,
    };
    c.mech = crng() < c.pm ? { at: crng.range(0.04, 0.97), clock: 0, warned: false } : null;
    R.cars.push(c); R.byId[c.driverId] = c;
  });
  // Reliability is drawn car by car, so a rare race would lose five or six cars to failures. No more than three in one race: the latest ones are spared.
  { const due = R.cars.filter(c => c.mech).sort((a, b) => a.mech.at - b.mech.at); for (const c of due.slice(3)) c.mech = null; }
  const cars = R.cars;

  // ------------------------------------------------------------------ tyres and pace
  function tyreKOf(c) { return tyreK(c.tyre.compound, c.tyre.eff); }
  function setTyres(c, compound, usedLaps = 0) {
    c.tyre.compound = compound; c.tyre.age = 0; c.tyre.eff = usedLaps; c.tyre.temp = timed ? 0.55 : 0.4; c.tyre.fresh = usedLaps === 0;
    c.used.push(compound); if (!WX.isSlick(compound)) R.usedRain = true;
  }
  // The lap-time factor of a car in clear air, now.
  function paceK(c) {
    const e = c.e, w = wx.line, cmp = c.tyre.compound;
    if (timed) return TS.paceK(R, c);
    let k = 1 + e.paceR + SIM.MODEL.RACE_TRIM - SIM.fitK(info, e) + c.day + c.prepK + c.kNoise;
    k += tyreK(cmp, c.tyre.eff) + (1 - c.tyre.temp) * 0.014;
    if (w > 0.002 || !WX.isSlick(cmp)) k += WX.wetLoss(cmp, w) * (1 + (0.88 - c.wetSkill) * 1.3);
    k += c.fuel * SIM.MODEL.FUEL + PACE[c.pace].k + c.damage * 0.012;
    const en = ENERGY[c.energy]; k += c.energy === 'overtake' && c.battery < 0.04 ? 0.001 : en.k;
    if (!c.instr.kerbs) k += 0.0012; if (c.instr.liftCoast) k += 0.0022; if (c.instr.defend && c.gapBehind < 70) k += 0.0012;
    return k;
  }
  R.paceK = paceK;

  // ------------------------------------------------------------------ passing
  const SLOW_K = 1.018 + 0.03 * (1 - info.overtake);      // a car this much slower in clear air gets passed wherever there is room
  // On a long straight follow through the exit first. Commit with time to pull out and brake,
  // rather than using up the entire attempt while accelerating out of the previous corner.
  const spots = trk.spots.map(spot => {
    const run = Math.min(spot.run, 725);
    return { ...spot, commit: timed ? spot.s0 : path.wrap(spot.sBrake - run), reach: 13 + run * 0.04,
      approach: Math.min(spot.run, 950) };
  });
  const room = (s, d) => Math.abs(d) <= trk.halfW(s) - 1.05;
  function startPass(c, o, kind, side) {
    if (c.pass || c.inPit || o.inPit) return false;
    const contest = kind === 'race' && !timed;
    if (contest && (R.flag !== 'green' || c.out || o.out || c.finished || o.finished || o.isSC ||
      c.laneForPit || o.laneForPit || c.yieldTo || o.yieldTo || o.pass || c.lapsDone < 0 ||
      c.pos <= o.pos || Math.abs(c.prog - o.prog) > T0 * 0.5 ||
      (o.teamId === c.teamId && c.isPlayer && R.order === 'hold'))) return false;
    let sd = side || (trk.lineD(c.s) > 0 ? -1 : 1);
    if (!room(o.s, o.d + sd * PASS_SEP)) { sd = -sd; if (!room(o.s, o.d + sd * PASS_SEP)) return false; }
    const gap = fwd(c.s, o.s);
    if (contest && (gap > 46 || c.finished || (c.box && boxDue(c) && fwd(c.s, P.entryS) < 450) ||
      (o.box && boxDue(o) && fwd(o.s, P.entryS) < 450))) return false;
    const giveWay = !contest || o.instr.noFight || (o.teamId === c.teamId && c.isPlayer && R.order === 'swap');
    const boost = contest ? 0 : kind === 'race' ? clamp(0.035 + (gap + SG) / 900, 0.03, 0.075) : 0.02;
    c.pass = { o, side: sd, kind, contest, giveWay, boost, tow: 0, started: R.t,
      until: R.t + (kind === 'race' ? 11 : 14), wasBehind: c.pos > o.pos };
    o.yieldTo = c; return true;
  }
  function endPass(c, done) {
    const p = c.pass; if (!p) return; c.pass = null; if (p.o.yieldTo === c) p.o.yieldTo = null;
    if (!done) { c.failCool = R.t + 5; return; }
    const o = p.o;
    if (p.kind === 'race' && !o.isSC && p.wasBehind && Math.abs(c.lapsDone - o.lapsDone) <= 1 && !o.out) {
      R.overtakes++; o.failCool = Math.max(o.failCool, R.t + 9);
      if (c.pos <= 11 || c.isPlayer || o.isPlayer) event('overtake', `${c.name} passes ${o.name} for P${Math.min(c.pos, o.pos)}`, c.driverId);
      if (o.isPlayer) say(o, 'lost', `${c.name} is through. Stay with him.`, 'warn', 20);
    }
  }
  // A place where one car can go round another without a braking zone: straight enough and wide enough.
  const passable = (s) => Math.abs(trk.lineK(s)) < 0.0035 && Math.abs(trk.lineK(path.wrap(s + 70))) < 0.007 && trk.halfW(s) >= 4.9;
  function attempt(c, spot) {
    const o = c.ahead;
    if (!o || o.isSC || R.flag !== 'green' || c.pass || o.pass || o.inPit || c.inPit || R.t < c.failCool || c.lapsDone < 0 || c.out || o.out) return;
    if (c.gapAhead > 0.95 * Math.max(30, c.v)) return;
    if (!timed && (c.yieldTo || o.yieldTo || c.laneForPit || o.laneForPit || c.pos <= o.pos ||
        fwd(c.s, o.s) > spot.reach)) return;
    if (R.yellow && fwd(R.yellow.s0, c.s) < R.yellow.len) return;
    const mate = o.teamId === c.teamId;
    if (mate && c.isPlayer && R.order === 'hold') return;
    if (mate && c.isPlayer && R.order === 'swap' && c.pos > o.pos) { if (startPass(c, o, 'race', spot.side)) { R.order = 'free'; event('info', `${o.name} lets ${c.name} through`, c.driverId); } return; }
    // a move needs a real pace advantage: Overtake Mode is worth about a quarter of a second, unless the car ahead has it too
    let delta = (o.k - c.k) * T0 + (c.om ? 0.28 : 0) - (o.om ? 0.2 : 0);
    if (c.lapsDone <= 0 || R.restartLap === c.lapsDone) delta += 0.22;      // bunched up, cold tyres, people out of position
    if (delta < 0.04) return;
    let x = info.overtake * spot.share * 1.5 * (0.02 + 0.85 * Math.min(delta - 0.04, 2.5)) * clamp(1 + 2.5 * (c.e.racecraft - o.e.racecraft), 0.5, 1.6);
    if (!timed) x *= clamp(1.6 - (fwd(c.s, o.s) - SG) / 29, 0.45, 1.5);
    if (o.instr.defend) x *= 0.62; if (o.instr.noFight || c.lapsDone > o.lapsDone) x *= 1.8;
    if (c.lapsDone <= 0 || R.restartLap === c.lapsDone) x *= 1.7;
    if (c.pace === 'attack') x *= 1.2; else if (c.pace === 'conserve') x *= 0.6;
    const p = 1 - Math.exp(-Math.max(0.003, x)), u = c.rng();
    const wet = WX.wetRisk(c.tyre.compound, wx.line);
    if (c.rng() < 0.00045 * info.crash * wet * (c.lapsDone <= 0 ? 3 : 1)) { contact(c, o); return; }
    if (u < p && startPass(c, o, 'race', spot.side)) return;
    // Choosing to stay in the tow isn't a lock-up. Only an actual failed
    // manoeuvre (endPass) should put a rival on cooldown.
    if (!timed && !c.isPlayer) return;
    c.failCool = R.t + 3; c.tyre.eff += 0.1; c.slowT = 0.6; c.slowF = 0.99;
  }

  // In a train the opening often comes *after* the nominal commitment point.
  // Re-evaluate twice per second without rolling extra dice. Only use a sustained
  // run on the same opponent with enough remaining straight to get alongside.
  function readRun(c, o, dt) {
    const gap = path.delta(c.s, o.s);
    if (c.runTarget !== o || gap < SG || gap > 46 || o.pass || o.yieldTo || c.yieldTo ||
        c.pos <= o.pos || c.laneForPit || o.laneForPit || o.inPit || o.out || o.finished) {
      c.runTarget = o; c.runTime = 0; c.runGap = gap; c.closing = 0;
      return;
    }
    c.closing += (clamp((c.runGap - gap) / dt, -5, 5) - c.closing) * 0.36;
    c.runGap = gap; c.runTime += dt;
    if (c.runTime < 1.5 || c.v < 52 || c.brake || o.brake || R.t < c.failCool ||
        c.pace === 'conserve' || info.overtake < 0.12 || !passable(c.s)) return;
    const skill = clamp(c.e.racecraft - o.e.racecraft, -0.25, 0.25);
    const edge = (o.k - c.k) * T0;
    if (edge < -0.05 || (edge < 0.14 && c.closing < 0.75)) return;
    for (const spot of spots) {
      const left = fwd(c.s, spot.sBrake);
      if (left > spot.approach || left < Math.max(200, 3.2 * c.v) || spot.q < 0.28) continue;
      const deployment = c.energy === 'overtake' && c.battery > 0.18;
      const gain = left * (0.017 + (deployment ? 0.014 : 0) + clamp(o.k - c.k, 0, 0.014));
      const margin = 2 + (o.instr.defend ? 3 : 0) + 5 * wx.line + 4 * (1 - info.overtake) - 6 * skill;
      if (gap + margin > gain + SG + clamp(c.closing, 0, 3) * 1.5) return;
      // Prefer the inside, but not if a third car already occupies the lane.
      for (let side = spot.side, i = 0; i < 2; i++, side = -side) {
        const d = o.d + side * PASS_SEP;
        if (!room(c.s, d) || !room(o.s, d)) continue;
        let clear = true;
        for (const other of ring) {
          if (other === c || other === o || other.ghost) continue;
          const dx = path.delta(c.s, other.s);
          if (dx > -SG && dx < gap + SG * 2 && Math.abs(other.d - d) < DG) { clear = false; break; }
        }
        if (clear && startPass(c, o, 'race', side)) return;
      }
      return;
    }
  }

  // ------------------------------------------------------------------ movement
  const ring = R.ring;
  function sortRing() {
    for (let i = 1; i < ring.length; i++) { const x = ring[i]; let j = i - 1; while (j >= 0 && ring[j].s > x.s) { ring[j + 1] = ring[j]; j--; } ring[j + 1] = x; }
    for (let i = 0; i < ring.length; i++) ring[i].ri = i;
  }
  function accelOf(c) { return clamp(driveAccelMax(c.v, PERF, 'corner'), 1.5, 12) * (1 - 0.35 * wx.line) * (c.lapsDone < 0 ? c.launchQ : 1); }

  const atTmp = { halfW: 0 };
  // Per-race scratch, consumed immediately. Keep the integration order exact
  // without constructing a closure and two arrays for every car and substep.
  const pad = { pos: 0, vel: 0 };
  function stepPad(cur, vel, tgt, urg, dgCur, bendHold, wn, attacking, h, maxPadSum) {
    const needUrg = cur < dgCur + 0.15 ? urg : 0;
    const hold = tgt <= cur ? bendHold : bendHold + (1 - bendHold) * needUrg;
    const effTgt = cur + (tgt - cur) * hold;
    let acc = wn * wn * (effTgt - cur) - 2 * wn * vel;
    const accLimit = attacking ? 2.8 : 1.45, speedLimit = attacking ? 1.85 : 1.10;
    acc = clamp(acc, -accLimit, accLimit);
    let nv = clamp(vel + acc * h, -speedLimit, speedLimit);
    const nx = clamp(cur + nv * h, 0, maxPadSum);
    if ((nx <= 0 && nv < 0) || (nx >= maxPadSum && nv > 0)) nv = 0;
    pad.pos = nx; pad.vel = nv;
  }
  function moveTrack(c, h) {
    const s0 = c.s, vb = trk.vAt(s0), n = ring.length;
    const k0 = path.curvatureAt(s0) || 0;
    const k1 = path.curvatureAt(s0 + 16) || 0;
    const k2 = path.curvatureAt(s0 + 32) || 0;
    let kCur = Math.abs(k1) > Math.abs(k0) ? k1 : k0;
    if (Math.abs(k2) > Math.abs(kCur)) kCur = k2;
    const ak = Math.abs(kCur);
    const kRamp = clamp((ak - 0.014) / 0.014, 0, 1);
    const tightK = kCur * kRamp * kRamp * (3 - 2 * kRamp);
    const ak0 = Math.abs(k0);
    const dgRamp = clamp((ak0 - 0.038) / 0.032, 0, 1);
    const dgCur = DG + 0.36 * dgRamp * dgRamp * (3 - 2 * dgRamp);
    let ratio = c.isSC ? c.rate : 1 / c.k;
    // Keep the tow and deployment local to the run. No distance-based catch-up, free
    // speed through the apex or compulsory lift from a driver defending the position.
    const attacking = c.pass && c.pass.contest;
    let cap = c.cap, burst = 0;
    if (attacking) {
      const o = c.pass.o;
      const straight = clamp((0.008 - Math.abs(trk.lineK(s0))) / 0.006, 0, 1) * clamp((c.v - 32) / 30, 0, 1);
      const before = o.stepId === R.stepId && o.prevS != null ? o.prevS : o.s;
      const tow = clamp((path.delta(s0, before) + SG) / 12, 0, 1);
      // Carry the speed already gained when pulling alongside, rather than braking
      // instantly as the noses cross. The normal traction and top-speed caps still apply.
      c.pass.tow = Math.max(tow, c.pass.tow * Math.exp(-h / 1.35));
      const deploy = c.energy === 'overtake' && c.battery > 0.04 ? 0.014 : 0;
      // Losing the tow costs drag reduction, not motor power. Spending charge
      // to finish a move is available to the manager's drivers on the same terms.
      if (deploy && R.flag === 'green' && cap >= 1 && c.battery > 0.12 && !c.brake && R.t - c.pass.started < 10)
        burst = straight * (1 - 0.6 * wx.line) * (1 - c.pass.tow);
      const draft = straight * c.pass.tow;
      ratio *= 1 + draft * (0.023 + deploy + clamp((o.k - c.k) * 0.75, 0, 0.011)) + burst * deploy;
      // The ordinary following tow also exceeds the clear-air benchmark. Do not
      // lose it just for pulling out, and never relax a flag or pit speed limit.
      if (R.flag === 'green' && cap >= 1) cap += 0.012 * draft + burst * deploy;
    } else if (c.pass) ratio *= 1 + c.pass.boost;
    // The benchmark clock assumes a common racing line. When two cars actually
    // overlap in a bend the outside car travels a longer arc per metre of s.
    // Apply this symmetrically: the defender can win by keeping the inside.
    const rival = attacking ? c.pass.o : c.yieldTo && c.yieldTo.pass && c.yieldTo.pass.contest ? c.yieldTo : null;
    if (rival && Math.abs(k0) > 0.002) {
      const moved = rival.stepId === R.stepId && rival.prevS != null;
      const gap = Math.abs(path.delta(s0, moved ? rival.prevS : rival.s));
      const overlap = clamp((SG + 4 - gap) / 5, 0, 1);
      const outside = k0 * ((moved ? rival.prevD : rival.d) - c.d);
      ratio /= 1 + clamp(outside, 0, 0.055) * overlap;
    }
    if (c.slowT > 0) { ratio *= c.slowF; c.slowT -= h; }
    if (c.yieldTo && c.yieldTo.pass && c.yieldTo.pass.o === c && c.yieldTo.pass.giveWay && fwd(c.yieldTo.s, s0) < 14) {
      ratio *= timed && c.yieldTo.pass.kind === 'race' ? 0.985 : 0.955;
    }
    c.rw = ratio;
    if (ratio > cap) ratio = cap;
    let vDes = vb * ratio;
    if (vDes > c.v) {
      let dv = accelOf(c) * h;
      // The line already includes calibrated power, slope and straight-line aero. At pace, allow
      // its speed gain over the distance actually covered, never a jump to the target speed.
      // Launch, slow exits, close traffic and reduced grip keep the normal traction limit.
      if (c.prevS != null && c.lapsDone >= 0 && c.v >= 0.93 * vDes && cap >= 1 &&
          !c.isSC && !c.laneForPit && !c.pass && !c.yieldTo && c.slowT <= 0 &&
          (!c.ahead || c.gapAhead > SG + 0.3 * c.v) && wx.line <= 0.002 && wx.rain <= 0.002) {
        dv = Math.max(dv, (vb - trk.vAt(c.prevS)) * ratio);
      }
      vDes = Math.min(vDes, c.v + dv);
    }
    else if (vDes < c.v - 62 * h) vDes = c.v - 62 * h;          // the profile brakes at up to 6 g at speed
    if (c.box && boxDue(c)) { const f = fwd(s0, P.entryS); if (f < 330) { const ve = pitEntryV(c), vm = Math.sqrt(ve * ve + 36 * f); if (vDes > vm) vDes = vm; } }
    // cars ahead in my lane: follow, never touch. Cars alongside without the right to pass: fall in behind.
    let maxAdv = 1e9, first = null, gapF = 1e9;
    const tg = R.flag === 'sc' ? 0.32 : c.lapsDone < 0 ? 0.3 : 0.2;
    for (let j = 1; j < n; j++) {
      const o = ring[(c.ri + j) % n]; if (o === c) break;
      const gap = fwd(s0, o.s); if (gap > 160 || gap < 0) break;
      if (o.ghost) continue;
      const oDAtT = (o.stepId === R.stepId && o.prevD != null) ? o.prevD : o.d;
      const arcScale = tightK ? clamp(1 - tightK * 0.5 * (c.d + o.d), 0.56, 1.0) : 1.0;
      const sgEff = arcScale < 0.96 ? Math.min(SG * 1.65, SG / arcScale) : SG;
      let lat;
      if (o.isSC && !(c.pass && c.pass.o === o)) {
        lat = 0;      // nobody goes round the safety car unless waved by
      } else if (gap > sgEff && pitCrossing(c, o, oDAtT, s0, gap)) {
        lat = 0;      // it is turning across my line into the pit lane: the car ahead until it has left the road
      } else {
        const latRaw = Math.abs(oDAtT - c.d);
        if (gap > sgEff + 1.0 && c.lane == null && o.lane == null) {
          const oSAtT = (o.stepId === R.stepId && o.prevS != null) ? o.prevS : o.s;
          const latLine = Math.abs((oDAtT - trk.lineD(oSAtT)) - (c.d - trk.lineD(s0)));
          const uPath = clamp((gap - (sgEff + 1.0)) / 4.0, 0, 1);
          lat = Math.min(latRaw, latRaw * (1 - uPath) + latLine * uPath);
        } else {
          lat = latRaw;
        }
      }
      const latLane = (gap > 2.8 ? dgCur : DG) - 0.14;
      if (lat < latLane) {
        if (!first) { first = o; gapF = gap; }
        // A driver committed to pulling out may tuck closer, but the hard gap still applies.
        const follow = attacking && c.pass.o === o ? 0.135 : tg;
        const vF = o.v + (gap - (sgEff + 0.7 + follow * o.v)) * 1.4;
        if (vF < vDes) vDes = vF < 0 ? 0 : vF;
        if (gap - sgEff < maxAdv) maxAdv = gap - sgEff;
      } else if (R.flag === 'sc' && lat < 7 && !c.pass && !(o.pass && o.pass.o === c) && !o.inPit && c.lapsDone >= 0) {
        // single file behind the safety car: drop back behind the car alongside, then tuck in
        const vF = o.v + (gap - (sgEff + 0.7 + tg * o.v)) * 1.4;
        if (vF < vDes) vDes = Math.max(vF, o.v * 0.6);
      } else if (gap < sgEff + 1.5 && lat < 6 && c.lane == null && !(c.pass && c.pass.o === o) && !(o.pass && o.pass.o === c) && !o.inPit) vDes *= 0.965;
    }
    c.ahead = first; c.gapAhead = gapF;
    // slipstream on the straights
    // the tow on the straights, dirty air in the corners
    if (first && !attacking && c.cap >= 1 && !first.isSC && vDes >= vb * ratio - 0.01 && maxAdv > 3) {
      const kk = Math.abs(trk.lineK(s0));
      if (kk < 0.002 && vb > 62) {
        const draft = !timed && !c.pass && R.flag === 'green' ? 0.012 : 0.0065;
        if (gapF < 90) vDes *= 1 + draft * (1 - gapF / 90);
      }
      else if (kk > 0.004 && gapF < 1.1 * c.v && !c.pass) vDes *= 1 - 0.0045 * (1 - gapF / (1.1 * c.v + 1));
    }
    const rr = vDes / vb;
    let tauN = c.tau + h * rr; if (tauN >= T0) tauN -= T0;
    let sN = sOfTauSafe(tauN); if (sN >= L) sN -= L;
    let adv = sN - s0; if (adv < 0) adv += L; if (adv > L / 2) adv = 0;
    if (adv > maxAdv) { adv = maxAdv > 0 ? maxAdv : 0; sN = s0 + adv; if (sN >= L) sN -= L; tauN = trk.tauOfS(sN); c.v = adv / h; } else c.v = vDes;
    c.rn = c.v / vb;
    // lateral (direction-independent affine corridor flow + C2 smooth lane pads + hard non-penetration & wall clamp)
    const hw0 = trk.halfW(s0), lim0 = hw0 - 1.05, lMax0 = Math.max(0.5, hw0 - 0.80);
    const kLocRaw = path.curvatureAt(sN, atTmp) || 0;
    const hw = Math.min(trk.halfW(sN), atTmp.halfW || trk.halfW(sN)), lim = hw - 1.05, lMax = Math.max(0.5, hw - 0.80);
    const rawLine0 = clamp(trk.lineD(s0), -lMax0, lMax0);
    const rawLine1 = clamp(trk.lineD(sN), -lMax, lMax);
    const rawLineMove = rawLine1 - rawLine0;
    const dgLane = Math.max(dgCur + 1.15, 3.35);
    const kLocRamp = clamp((Math.abs(kLocRaw) - 0.014) / 0.014, 0, 1);
    const kLoc = kLocRaw * kLocRamp * kLocRamp * (3 - 2 * kLocRamp);
    // Compute hard non-penetration corridor [loHard, hiHard], C1 kinematic braking envelope [loSoft, hiSoft], and side-lane budgets
    let loHard = -lim, hiHard = lim;
    let loSoft = -lim, hiSoft = lim;
    let needL = 0, needR = 0, urgL = 0, urgR = 0;
    const corRamp = 18.0;
    for (let j = 1; j < n; j++) {         // both directions round the ring
      const a = ring[(c.ri + j) % n], b = ring[(c.ri - j + n) % n]; let more = false;
      for (let q = 0; q < 2; q++) {
        const o = q ? b : a; if (o === c || o.ghost) continue;
        let ds = o.s - sN; if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
        if (ds > 75 || ds < -75) continue; more = true;
        const arcP = kLoc ? clamp(1 - kLoc * 0.5 * (c.d + o.d), 0.62, 1.0) : 1.0;
        const sgP = arcP < 0.96 ? Math.min(SG * 1.48, SG / arcP) : SG;
        const oStepAdv = (o.stepId !== R.stepId && !o.inPit) ? o.v * h : 0;
        const dsExp = (ds < 0 && oStepAdv > 0) ? Math.min(0, ds + oStepAdv) : ds;
        const absDs = Math.abs(ds);
        const inHard = absDs < sgP + 0.35 || Math.abs(dsExp) < sgP + 0.35;
        const oDAtT = (o.stepId === R.stepId && o.prevD != null) ? o.prevD : o.d;
        const sep0 = Math.abs(oDAtT - c.d);
        const isPassPair = (c.pass && c.pass.o === o) || (o.pass && o.pass.o === c);
        const side = (c.pass && c.pass.o === o)
          ? c.pass.side
          : (o.pass && o.pass.o === c)
            ? -o.pass.side
            : (c.d >= oDAtT ? 1 : -1);
        // Smooth corridor lane-sharing weight (time-to-contact lookahead when closing so lead cars yield their line BEFORE turn-in)
        const closeV = ds < 0 ? Math.max(0, o.v - c.v) : Math.max(0, c.v - o.v);
        const corWin = sgP + 6.5 + clamp(closeV * 1.8, 0, 32);
        let wLong = absDs < corWin ? 1 : clamp(1 - (absDs - corWin) / corRamp, 0, 1);
        if (wLong > 0 && wLong < 1) wLong = wLong * wLong * (3 - 2 * wLong);
        if (c.pass && c.pass.o === o && ds > -8 && ds < 44) {
          const uP = clamp(c.pass.contest ? (44 - ds) / 22 : (36 - ds) / 24, 0, 1);
          wLong = Math.max(wLong, uP * uP * (3 - 2 * uP));
        } else if (o.pass && o.pass.o === c && ds < 8 && ds > -36) {
          const uP = clamp((36 + ds) / 24, 0, 1);
          wLong = Math.max(wLong, uP * uP * (3 - 2 * uP));
        }
        let wLat = 1;
        if (!isPassPair && absDs >= sgP + 1.5) {
          let sepEff = sep0;
          if (c.lane == null && o.lane == null) {
            const oSAtT = (o.stepId === R.stepId && o.prevS != null) ? o.prevS : o.s;
            const sepLine = Math.abs((oDAtT - trk.lineD(oSAtT)) - (c.d - rawLine0));
            const uP = clamp((absDs - (sgP + 1.5)) / 4.0, 0, 1);
            sepEff = sep0 * (1 - uP) + Math.min(sep0, sepLine) * uP;
          }
          const uL = clamp((sepEff - 1.15) / 0.90, 0, 1);
          wLat = uL * uL * (3 - 2 * uL);
        }
        const wCor = wLong * wLat;
        if (wCor > 1e-4) {
          const recW = clamp(1 - (absDs - (sgP + 1.5)) / 5.0, 0, 1);
          const recSm = recW * recW * (3 - 2 * recW);
          const urgRaw = clamp(1 - (absDs - (sgP + 4.5)) / 5.5, 0, 1);
          const urgSm = urgRaw * urgRaw * (3 - 2 * urgRaw) * wLat;
          const recCap = dgCur + 0.25;
          if (side > 0) {
            const req = wCor * (dgLane + recSm * Math.min(o.padL || 0, recCap));
            if (req > needL) needL = req;
            if (urgSm > urgL) urgL = urgSm;
          } else {
            const req = wCor * (dgLane + recSm * Math.min(o.padR || 0, recCap));
            if (req > needR) needR = req;
            if (urgSm > urgR) urgR = urgSm;
          }
        }
        const minDsB = Math.min(absDs, Math.abs(dsExp));
        if (!inHard && minDsB >= sgP + 7.2) continue;
        // Project o's same-tick lateral position when o has not stepped yet (behind c in ring)
        let oDExp = o.d;
        if (o.stepId !== R.stepId && !o.inPit) {
          const oLb = o.laneBlend != null ? o.laneBlend : (o.lane != null ? 1 : 0);
          const oLSm = oLb * oLb * (3 - 2 * oLb);
          const oPadL = o.padL || 0, oPadR = o.padR || 0;
          const oHw0 = trk.halfW(o.s), oLMax0 = Math.max(0.5, oHw0 - 0.80);
          const oSExp = path.wrap(o.s + oStepAdv);
          const oHw1 = trk.halfW(oSExp), oLMax1 = Math.max(0.5, oHw1 - 0.80);
          const oAlpha = clamp(0.5 * Math.max(0, 2 * (oHw1 - 1.05) - oPadL - oPadR) / oLMax1, 0, 1);
          const oLineStep = (clamp(trk.lineD(oSExp), -oLMax1, oLMax1) - clamp(trk.lineD(o.s), -oLMax0, oLMax0)) * oAlpha * (1 - oLSm);
          const oRel = Number.isFinite(o.relDRate) ? o.relDRate * h : 0;
          oDExp = clamp(o.d + oLineStep + oRel, -lim, lim);
        }
        const physSide = c.d >= oDAtT ? 1 : -1;
        const fence = clamp(oDExp + physSide * dgCur * 1.0001, -lim, lim);
        if (sep0 >= dgCur) {
          // C1 kinematic stopping envelope relative to o's lateral velocity (prevents hard-fence impulse bounces in corners)
          const closeS = ds > 0 ? Math.max(0, c.v - o.v) : Math.max(0, o.v - c.v);
          const brakeSpan = 3.8 + clamp(closeS * 0.55, 0, 3.0);
          const wBrakeRaw = minDsB <= sgP + 0.5 ? 1 : clamp(1 - (minDsB - (sgP + 0.5)) / brakeSpan, 0, 1);
          const wBrake = wBrakeRaw * wBrakeRaw * (3 - 2 * wBrakeRaw);
          if (wBrake > 0.02) {
            const oVLat = (oDExp - oDAtT) / h;
            const gap = Math.max(0, sep0 - (dgCur + 0.04));
            const maxCloseV = Math.sqrt(2 * 0.55 * gap) / Math.max(0.08, wBrake);
            if (physSide > 0) {
              const softF = clamp(c.d + (oVLat - maxCloseV) * h, -lim, lim);
              if (softF > loSoft) loSoft = softF;
            } else {
              const softC = clamp(c.d + (oVLat + maxCloseV) * h, -lim, lim);
              if (softC < hiSoft) hiSoft = softC;
            }
          }
          if (inHard) {
            if (physSide > 0) { if (fence > loHard) loHard = fence; }
            else { if (fence < hiHard) hiHard = fence; }
          }
        } else if (absDs < sgP + 0.6 && sep0 >= 0.4) {
          const stepOut = clamp(c.d + physSide * Math.min(0.06, dgCur - sep0), -lim, lim);
          const minOut = physSide > 0 ? Math.min(fence, stepOut) : Math.max(fence, stepOut);
          if (physSide > 0) { if (minOut > loHard) loHard = minOut; }
          else { if (minOut < hiHard) hiHard = minOut; }
        }
      }
      if (!more && j > 3) break;
    }
    // Bound combined side pads within track width and track them via critically-damped C2 state (zero apex/pass-end kinks)
    const maxPadSum = Math.max(0, 2 * lim - 0.30);
    if (needL + needR > maxPadSum && needL + needR > 1e-4) {
      const sc = maxPadSum / (needL + needR);
      needL *= sc; needR *= sc;
    }
    if (c.padL == null) { c.padL = needL; c.padR = needR; c.padLV = 0; c.padRV = 0; }
    else {
      const wn = attacking ? 2.2 : 1.25;
      const lineRate = Math.abs(rawLineMove) / h;
      const bendHold = 1 / (1 + (lineRate / 1.6) * (lineRate / 1.6));
      stepPad(c.padL, c.padLV || 0, needL, urgL, dgCur, bendHold, wn, attacking, h, maxPadSum);
      c.padL = pad.pos; c.padLV = pad.vel;
      stepPad(c.padR, c.padRV || 0, needR, urgR, dgCur, bendHold, wn, attacking, h, maxPadSum);
      c.padR = pad.pos; c.padRV = pad.vel;
      if (c.padL + c.padR > maxPadSum && c.padL + c.padR > 1e-4) {
        const sc = maxPadSum / (c.padL + c.padR);
        c.padL *= sc; c.padR *= sc;
      }
    }
    const corLo = -lim + c.padL;
    const corHi =  lim - c.padR;
    const corMid = 0.5 * (corLo + corHi);
    const corAlpha = clamp(0.5 * Math.max(0, corHi - corLo) / lMax, 0, 1);
    c.lineAlpha = corAlpha;
    const flowTgt0 = corMid + corAlpha * clamp(rawLine0 + c.off, -lMax0, lMax0);
    const flowTgt = corMid + corAlpha * clamp(rawLine1 + c.off, -lMax, lMax);
    let lineMove = rawLineMove * corAlpha;
    const rawLine0C = clamp(rawLine0, -lMax0, lMax0);
    if (lineMove < 0) {
      const remLine = Math.max(0, (rawLine0C + lMax0) * corAlpha), cRoom = Math.max(0, c.d + lim0);
      if (remLine > 1e-3 && cRoom < remLine) lineMove *= clamp(cRoom / remLine, 0, 1);
    } else if (lineMove > 0) {
      const remLine = Math.max(0, (lMax0 - rawLine0C) * corAlpha), cRoom = Math.max(0, lim0 - c.d);
      if (remLine > 1e-3 && cRoom < remLine) lineMove *= clamp(cRoom / remLine, 0, 1);
    }
    if (c.laneBlend == null) c.laneBlend = c.lane != null ? 1 : 0;
    if (c.lane != null) {
      c.laneRel = 0;
      c.laneBlend = Math.min(1, c.laneBlend + h / 1.4);
    } else {
      if (c.laneRel == null) c.laneRel = 1;
      else if (c.laneRel < 1) c.laneRel = Math.min(1, c.laneRel + h / 3.6);
      c.laneBlend = Math.max(0, c.laneBlend - h / 1.8);
    }
    const relSm = c.laneRel >= 1 ? 1 : c.laneRel * c.laneRel * (3 - 2 * c.laneRel);
    const laneSm = c.laneBlend * c.laneBlend * (3 - 2 * c.laneBlend);
    const baseMove = lineMove * (1 - laneSm);
    const base = clamp(c.d + baseMove, -lim, lim);
    const flowClamped = clamp(flowTgt, corLo, corHi);
    const tgt = c.lane != null ? (flowClamped + (clamp(c.lane, -lim, lim) - flowClamped) * laneSm) : flowClamped;
    const maxLatRate = c.pass ? 2.2 : 1.7;
    const rateLim = clamp(0.036 * c.v, 0.45, maxLatRate);
    // Proportional C1 approach with kinematic wall-stopping envelope (eliminates corner and wall-contact kinks)
    const wallLimNeg = -Math.sqrt(2 * 2.2 * Math.max(0, base + lim));
    const wallLimPos =  Math.sqrt(2 * 2.2 * Math.max(0, lim - base));
    const wantRate = clamp((tgt - base) * (c.lane == null ? (attacking ? 0.95 : 0.55) * relSm : 0.75 * Math.max(relSm, laneSm)), Math.max(-rateLim, wallLimNeg), Math.min(rateLim, wallLimPos));
    let dN = clamp(base + wantRate * h, -lim, lim);
    const softLoW = Math.min(loSoft, base + wallLimPos * h);
    const softHiW = Math.max(hiSoft, base + wallLimNeg * h);
    if (softLoW <= softHiW) dN = clamp(dN, softLoW, softHiW);
    // Cap lateral acceleration relative to racing-line flow (baseMove) with bounded state so hard fences never wind up a rebound
    const prevRelStep = (c.relDRate || 0) * h;
    const rawRelStep = (dN - c.d) - baseMove;
    const aMaxStep = (c.lane == null ? (0.45 + (attacking ? 1.3 : 0.45) * relSm) : 1.05) * h * h;
    const relStep = clamp(rawRelStep, prevRelStep - aMaxStep, prevRelStep + aMaxStep);
    dN = clamp(c.d + baseMove + relStep, -lim, lim);
    // Enforce hard non-penetration corridor (safety always wins over smoothing; if squeezed from both sides, center in gap)
    if (loHard <= hiHard) dN = clamp(dN, loHard, hiHard);
    else dN = clamp(0.5 * (loHard + hiHard), -lim, lim);
    if (dN !== c.d) {
      for (let j = 1; j < n; j++) {
        const o = ring[(c.ri + j) % n], o2 = ring[(c.ri - j + n) % n]; let more = false;
        for (let q = 0; q < 2; q++) {
          const x = q ? o2 : o; if (x === c || x.ghost || x.stepId !== R.stepId) continue;
          let ds = x.s - sN; if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
          if (ds > 30 || ds < -30) continue; more = true;
          const arcX = kLoc ? clamp(1 - kLoc * 0.5 * (c.d + x.d), 0.62, 1.0) : 1.0;
          const sgX = arcX < 0.96 ? Math.min(SG * 1.48, SG / arcX) : SG;
          const xDAtT = x.prevD != null ? x.prevD : x.d;
          if (Math.abs(ds) < sgX && Math.abs(x.d - dN) < dgCur && Math.abs(xDAtT - c.d) >= dgCur) {
            const xSide = c.d >= xDAtT ? 1 : -1;
            const pushed = clamp(x.d + xSide * dgCur * 1.0001, -lim, lim);
            dN = loHard <= hiHard ? clamp(pushed, loHard, hiHard) : pushed;
          }
        }
        if (!more && j > 3) break;
      }
    }
    if (dN > lim) dN = lim; else if (dN < -lim) dN = -lim;
    c.dRate = (dN - c.d) / h; c.relDRate = clamp(((dN - c.d) - baseMove) / h, -maxLatRate, maxLatRate);
    // Normalized steering for snapshot readers. Crossing the road at a steady angle is not a turn.
    c.steer = clamp(trk.lineK(sN) * CAR.wheelbase / CAR.steerLock, -1, 1);
    c.brake = vb < trk.vAt(path.wrap(s0 - 12)) - 0.9 && c.v > 20; c.aero = Math.abs(trk.lineK(sN)) < 0.003 && c.v > 55 && !c.brake && wx.line < 0.5 ? 'straight' : 'corner';
    c.prevD = c.d; c.prevS = s0; c.s = sN; c.d = dN; c.tau = tauN;
    if (c.isSC) return;
    const wrapped = sN < s0;
    // pass progress
    if (c.pass && !c.pass.contest) {
      const o = c.pass.o, ah = fwd(o.s, sN);
      const gone = (o.out && !o.isSC) || o.inPit;
      if (gone || (ah >= SG + 2.5 && ah < 300)) endPass(c, !gone); else if (R.t > c.pass.until || R.flag !== 'green' && c.pass.kind === 'race') endPass(c, false);
    }
    // overtaking spots, sector lines, the strategy call, the pit entry
    if (!timed || c.q.state === 'flying') { for (const spot of spots) { const f = fwd(s0, spot.commit); if (f < adv && f >= 0 && adv > 0) attempt(c, spot); } }
    for (let i = 0; i < 2; i++) { const f = fwd(s0, trk.sectors[i]); if (f < adv) sectorLine(c, i, R.t - h + h * (adv > 0 ? f / adv : 0)); }
    { const f = fwd(s0, R.sDecide); if (f < adv && c.lapsDone >= 0 && !c.finished) { if (timed) TS.decide(R, c); else PW.decide(R, c); } }
    if (c.box && boxDue(c)) {
      const f = fwd(s0, P.entryS);
      if (f < adv) { enterPit(c); if (wrapped) onLine(c, R.t); return; }
      if (f < 230) { c.lane = P.sign * (trk.halfW(sN) - 2.2); c.laneForPit = true; }
    } else if (c.laneForPit) { c.lane = null; c.laneForPit = false; }
    if (wrapped) onLine(c, R.t - h + h * (adv > 0 ? (L - s0) / adv : 0));
    // wear and energy with distance
    const lapShare = adv / L;
    if (lapShare > 0) {
      const scF = R.flag === 'sc' || R.flag === 'vsc' ? 0.3 : 1, close = first && gapF < 60 ? 1 - gapF / 60 : 0;
      c.tyre.eff += lapShare * c.rate * c.prepWear * PACE[c.pace].wear * WX.wetWear(c.tyre.compound, wx.line) * scF * (1 + 0.1 * close) * (c.instr.kerbs ? 1 : 0.94) * (c.instr.liftCoast ? 0.93 : 1) * (c.instr.defend && c.gapBehind < 70 ? 1.06 : 1);
      c.tyre.age += lapShare;
      const en = ENERGY[c.energy]; c.battery = clamp(c.battery + lapShare * (en.rate + (c.energy === 'balanced' ? (0.6 - c.battery) * 0.5 : 0) + (c.instr.liftCoast ? 0.05 : 0) + (scF < 1 ? 0.2 : 0)), 0, 1);
      if (burst) c.battery = Math.max(0, c.battery - burst * lapShare * 0.45);
      c.om = c.energy === 'overtake' && c.battery > 0.04 && c.gapAhead < 1.0 * Math.max(30, c.v);
      const warm = R.flag === 'sc' || R.flag === 'vsc' ? 0.62 : 1;
      c.tyre.temp += (warm - c.tyre.temp) * Math.min(1, lapShare * (WX.isSlick(c.tyre.compound) ? 4.5 - 2.5 * Math.min(1, wx.line * 3) : 6));
      if (c.mech) c.mech.clock += lapShare / Math.max(1, N || 20) * PACE[c.pace].rel * (c.instr.kerbs ? 1.04 : 0.9);
    }
  }
  const boxDue = (c) => c.box.when === 'now' || (typeof c.box.when === 'number' && c.lapsDone + 1 >= c.box.when);
  // A car on its way into the pit lane crosses the road to the pit side, slower than the cars racing on. To a car behind that
  // is on that side of it, or will be by the pit entry, it is the car ahead until it has left the road: nobody drives through it.
  function pitCrossing(c, o, oD, s0, gap) {
    if (!P) return false;
    if (o.inPit ? !(o.pit && o.pit.phase === 'in' && fwd(P.entryS, o.s) < 90) : !(o.laneForPit && gap < 60)) return false;
    if (Math.abs(oD) > trk.halfW(o.s) + 1.0) return false;          // on the pit road already
    const sg = P.sign >= 0 ? 1 : -1;
    let mine = sg * c.d;
    if (c.lane == null) mine = Math.max(mine, sg * (trk.lineD(path.wrap(o.s + 25)) + c.d - trk.lineD(s0)));
    return mine > sg * oD - DG;
  }
  // The speed the pit road allows at the entry line: the limit line and the car's own box may be close.
  function pitEntryV(c) {
    const box = R.boxOf(c), toBox = fwd(P.entryS, box.s), toLim = Math.max(0, path.delta(P.entryS, trk.pitLim.a));
    return Math.min(AI.PIT_ROAD_V, Math.sqrt(P.limit * P.limit + 44 * toLim), Math.sqrt(18 * Math.max(0.5, toBox - 0.15)));
  }

  function sectorLine(c, i, tc) {
    if (c.lapsDone < 0) return;
    // practice and qualifying: only a flying lap has sectors (never the out lap, the in lap or the time spent in the garage)
    if (timed && c.q && c.q.state !== 'flying') { c.secT[i] = tc; return; }
    const prev = i === 0 ? c.lapStartT : c.secT[0]; c.secT[i] = tc;
    setSector(c, i, tc - prev);
  }
  const overall = [null, null, null];
  R.setSector = setSector;
  function setSector(c, i, time) {
    if (i === 0) { c.sectors[1] = c.sectors[2] = null; c.secState[1] = c.secState[2] = 0; }
    c.sectors[i] = r3(time); c.secState[i] = 0;
    if (!c.lapValid) return;
    if (c.secBest[i] == null || time < c.secBest[i]) { c.secBest[i] = time; c.secState[i] = 1; }
    if (overall[i] == null || time < overall[i]) { overall[i] = time; c.secState[i] = 2; }
  }

  // ------------------------------------------------------------------ the line
  function onLine(c, tc) {
    c.lapsDone++;
    if (timed) { TS.onLine(R, c, tc); c.lapStartT = tc; return; }
    if (c.lapsDone >= 1) {
      const lt = tc - c.lapStartT; setSector(c, 2, tc - c.secT[1]); c.lastLap = r3(lt);
      if (c.lapValid) {
        if (c.bestLap == null || lt < c.bestLap) c.bestLap = r3(lt);
        if (!R.fastest || lt < R.fastest.time) {
          const first = !R.fastest; R.fastest = { driverId: c.driverId, time: r3(lt), lap: c.lapsDone };
          if (!first && c.lapsDone > 2) { event('fastest', `Fastest lap: ${c.name}, ${fmtLap(lt)}`, c.driverId); }
        }
      }
    }
    c.lapStartT = tc; c.lapValid = !c.inPit && R.flag === 'green' && c.lapsDone >= 1;
    c.fuel = clamp(1 - c.lapsDone / N, 0, 1);
    c.kNoise = c.rng.gauss() * c.sigma;
    if (R.chequered) { finish(c, tc); return; }
    if (c.lapsDone >= N) { R.chequered = true; R.tCheq = tc; R.flag = 'chequered'; event('flag', `Chequered flag: ${c.name} takes it`, c.driverId); finish(c, tc); return; }
    if (c === R.leader) { R.lap = Math.min(N, c.lapsDone + 1); if (R.sc) scLeaderLap(); if (R.lap === N) { event('info', 'Final lap'); if (R.sc && !R.sc.ending) event('sc', 'The race will finish behind the safety car'); } }
    PW.lapStart(R, c);
  }
  function finish(c, tc) { c.finished = true; c.finishT = tc - R.tGo; c.finishOrder = ++R.finishCount; c.cap = COOL_RATE; c.box = null; if (c.pass) endPass(c, false); }
  const fmtLap = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return m ? `${m}:${s < 10 ? '0' : ''}${s.toFixed(3)}` : s.toFixed(3); };
  R.fmtLap = fmtLap;

  // ------------------------------------------------------------------ pit lane
  function enterPit(c) {
    const box = R.boxOf(c);
    c.inPit = true; c.lane = null; c.laneForPit = false; if (c.pass) endPass(c, false);
    c.pitDRate = clamp(c.dRate || 0, -2.5, 2.5);
    c.pit = { phase: 'in', box: { s: box.s, d: box.d }, real: { s: box.s, d: box.d }, stopT: 1e9, hold: false, t: 0, lim: trk.pitLim, outS: 0, to: c.box.compound, dur: 0, queue: false, tIn: R.t, served: false, lap: c.lapsDone + 1, timedIn: timed };
    c.lapValid = false; c.pitLap = c.lapsDone;
    // double stack: wait behind the team-mate until the box is free (clear of teammate's rear jackman & box i-1)
    const m = cars.find(o => o !== c && o.teamId === c.teamId && o.inPit && o.pit && o.pit.phase !== 'out' && !timed);
    if (m) { c.pit.queue = true; c.pit.box = { s: path.wrap(box.s - 8.2), d: box.d }; }
  }
  function serviceTime(c) {
    const r = c.rng; let tS = 2.05 + (1 - c.pitSkill) * 1.5 + Math.abs(r.gauss()) * 0.22, note = '';
    if (r() < 0.025 + (1 - c.pitSkill) * 0.1) { const x = r.range(1.2, 6.5); tS += x; note = 'slow'; }
    if (c.damage > 0.15) { tS += 6.5; note = note || 'wing'; }
    if (c.penalty > 0) { tS += c.penalty; c.pit.servedPen = c.penalty; c.penalty = 0; }
    return { tS, note };
  }
  const pitCars = [];
  const pitEdgeTmp = {};
  function clampPitD(s, d) {
    const P = path.pit;
    if (!P) return d;
    const sg = P.sign >= 0 ? 1 : -1;
    const e = path.edge(s, pitEdgeTmp);
    const wOuter = sg > 0 ? e.wallL : e.wallR;
    const maxAbsD = wOuter - 0.96 - 0.28;
    const oNow = path.wrap(s - P.entryS);
    const oStart = P.pitWallStartO != null ? P.pitWallStartO : 22;
    const oEnd = P.pitWallEndO != null ? P.pitWallEndO : Math.max(oStart + 10, P.zoneLen - 35);
    let minAbsD = -Infinity;
    if (e.pitWallD != null && oNow >= oStart - 4 && oNow <= oEnd + 4) {
      minAbsD = e.pitWallD * sg + 0.55 + 0.96 + 0.28;
    }
    if (minAbsD > maxAbsD) minAbsD = maxAbsD;
    return sg * clamp(d * sg, minAbsD, maxAbsD);
  }
  // Double stack: the car that is ahead on the way to the box is served first. A car held up at the pit entry can be passed
  // there by its team-mate; the two then swap places in the queue, otherwise each would wait for the other for ever.
  function restack(c) {
    const pit = c.pit; if (!pit.queue) return;
    const m = cars.find(o => o !== c && o.teamId === c.teamId && o.inPit && o.pit && !o.pit.queue && o.pit.phase === 'in');
    if (!m || fwd(c.s, pit.real.s) > fwd(m.s, m.pit.real.s) - 1) return;          // the team-mate is ahead of me, as it should be
    pit.queue = false; pit.box = { s: pit.real.s, d: pit.real.d }; pit.stopT = 1e9;
    if (pit.phase === 'stop') { pit.phase = 'creep'; pit.hold = false; }          // already waiting short of the box: move up to it
    m.pit.queue = true; m.pit.box = { s: path.wrap(m.pit.real.s - 8.2), d: m.pit.real.d };
  }
  function movePit(c, h) {
    const pit = c.pit, s0 = c.s, d0 = c.d, v0 = c.v;
    if (timed && TS.pitHold(R, c)) { c.v = 0; return; }
    if (!timed && (pit.phase === 'in' || pit.phase === 'stop')) restack(c);
    if (pit.phase === 'creep') {          // from the queue spot into the box
      const to = path.delta(c.s, pit.real.s), stepLen = Math.min(5 * h, Math.max(0, to));
      c.s = path.wrap(c.s + stepLen); c.v = stepLen / h;
      const u = clamp(1 - (to - stepLen) / 8.2, 0, 1);
      c.d = pit.real.d + (pit.waitOffset || 0) * (1 - u * u * (3 - 2 * u));
      if (to <= 0.05) { c.s = pit.real.s; c.d = pit.real.d; c.v = 0; pit.phase = 'stop'; pit.t = 0; pit.box = pit.real; beginService(c); }
    } else {
      const before = pit.phase;
      for (let i = 0; i < 2; i++) {
        const ph = AI.pitStep(c, h / 2, path, pitCars);
        if (ph === 'done') {
          if (c.s < s0 - L / 2) onLine(c, R.t);
          leavePit(c);
          const remH = (2 - i) * (h / 2);
          if (remH > 1e-6) moveTrack(c, remH);
          return;
        }
        if (before !== 'stop' && pit.phase === 'stop') {
          if (pit.queue) {
            // The waiting spot is not a service mark. On a tight approach
            // preserve the actual offset instead of snapping a stationary
            // car sideways. Align while covering the last 8.2 m to the box.
            if (Math.abs(d0 - pit.real.d) > 0.05) {
              pit.box.d = clampPitD(pit.box.s, d0);
              pit.waitOffset = pit.box.d - pit.real.d;
            }
            pit.stopT = 1e9; pit.hold = true;
          } else beginService(c);
          break;
        }
        if (before === 'stop' && pit.phase === 'out') { release(c); break; }
      }
      if (pit.phase === 'stop') {
        c.d = pit.box.d;
        c.pitDRate = 0;
        if (pit.queue) {
          const m = cars.find(o => o !== c && o.teamId === c.teamId && o.inPit && o.pit && (o.pit.phase === 'stop' || o.pit.phase === 'in' || (o.pit.phase === 'out' && fwd(pit.real.s, o.s) < SG + 1)));
          if (!m) { pit.queue = false; pit.phase = 'creep'; pit.hold = false; }
        } else if (!timed || pit.leaving) {
          // safe release: nobody coming down the fast lane, nobody turning into the next box
          let hold = false;
          if (pit.t >= pit.stopT - 0.25) for (const o of cars) {
            if (o === c || !o.inPit || !o.pit || o.pit.phase === 'stop' || o.pit.phase === 'creep') continue;
            const b = fwd(o.s, c.s);
            if (o.pit.phase === 'in' && o.pit.box) {
              const toBox = fwd(o.s, o.pit.box.s);
              if (toBox < b - 3) continue;                                              // stops before it gets here
              if (fwd(c.s, o.pit.box.s) < 26 && toBox < 70) { hold = true; break; }       // about to swing across my way out
            }
            if (b < 8 + o.v * 1.15 || fwd(c.s, o.s) < 8) { hold = true; break; }
          }
          if (hold && (pit.held || 0) > 7) hold = false;
          pit.hold = hold; if (hold && pit.t > pit.stopT) pit.held = (pit.held || 0) + h;
        }
      }
    }
    // Smooth lateral tracking in pit lane while honouring corridor walls and avoiding side-by-side contact
    if (c.inPit) {
      if (pit.phase === 'stop') {
        c.d = pit.box.d;
        c.pitDRate = 0;
        c.dRate = 0;
      } else {
        // Track AI.pitStep's zero-overshoot cubic lateral path while guarding side-by-side cars and pit walls
        const vCap = 18.0;
        let wantV = clamp((c.d - d0) / h, -vCap, vCap);
        if (!(pit.force > R.t)) {
          for (const o of ring) {
            if (o === c || o.ghost) continue;
            let ds = o.s - c.s; if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
            if (Math.abs(ds) >= SG + 0.5) continue;
            const sep = d0 - o.d;
            if (Math.abs(sep) < DG - 0.05) continue;
            const dir = sep >= 0 ? 1 : -1;
            const gap = Math.max(0, Math.abs(sep) - (DG + 0.04));
            const maxToward = Math.sqrt(2 * 18.0 * gap);
            if (dir > 0 && wantV < -maxToward) wantV = -maxToward;
            else if (dir < 0 && wantV > maxToward) wantV = maxToward;
          }
        }
        c.d = clampPitD(c.s, d0 + wantV * h);
        c.pitDRate = (c.d - d0) / h;
        c.dRate = c.pitDRate;
      }
    }
    // never into another car: go straight on without the sideways move, or sideways without going on, or wait
    if (c.inPit && !(pit.force > R.t)) {
      const s1 = c.s, d1 = c.d;
      const hits = (s, d) => { for (const o of ring) { if (o === c || o.ghost) continue; let ds = o.s - s; if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L; if (Math.abs(ds) < SG && Math.abs(o.d - d) < DG) { const was = path.delta(s0, o.s); if (Math.abs(was) < SG && Math.abs(o.d - d0) < DG && Math.abs(o.d - d) >= Math.abs(o.d - d0) - 1e-6 && Math.abs(ds) >= Math.abs(was) - 1e-6) continue; return true; } } return false; };
      let blocked = false;
      if (hits(s1, d1)) {
        if (pit.phase !== 'stop' && !hits(s1, d0)) { c.d = d0; c.pitDRate = 0; c.dRate = 0; }
        else if (!hits(s0, d1)) { c.s = s0; c.v = Math.min(v0, 2); }
        else { c.s = s0; c.d = d0; c.pitDRate = 0; c.dRate = 0; c.v = Math.min(v0, 2); blocked = true; }
      }
      // a real knot (it should not happen): after a long wait one car is waved through
      if (blocked) { pit.stuck = (pit.stuck || 0) + h; if (pit.stuck > 10) { pit.force = R.t + 2.5; pit.stuck = 0; R.pitKnots = (R.pitKnots | 0) + 1; } } else if (pit.stuck) pit.stuck = Math.max(0, pit.stuck - h * 0.5);
    }
    // a car that stands in the lane for 45 s with nothing being done to it (it should not happen) stops giving way, so
    // that the lane can never lock up for good; the knot rule above then deals with it
    if (c.inPit && (pit.phase === 'in' || pit.phase === 'out') && c.v < 0.05) { pit.idle = (pit.idle || 0) + h; if (pit.idle > 45 && !pit.wave) { pit.wave = true; R.pitKnots = (R.pitKnots | 0) + 1; } }
    else if (c.inPit && c.v > 1 && pit.idle) { pit.idle = 0; pit.wave = false; }
    c.prevD = d0; c.prevS = s0;
    if (c.s < s0 - L / 2) onLine(c, R.t);
    c.aero = 'corner'; c.brake = c.v < v0 - 0.3; c.steer = 0;
  }
  function beginService(c) {
    const pit = c.pit;
    if (timed) { TS.inGarage(R, c); return; }
    const { tS, note } = serviceTime(c); pit.stopT = tS; pit.dur = tS; pit.note = note; pit.hold = false;
  }
  function release(c) {
    const pit = c.pit; if (timed) { pit.outS = path.wrap(c.s - 8); return; }      // out of the garage: swing round the car parked ahead
    const from = c.tyre.compound, to = pit.to || PW.pickCompound(R, c);
    const stat = r3(pit.stopT + (pit.held || 0));
    setTyres(c, to); c.stops++; if (c.damage > 0.15) c.damage = 0;
    c.st.chose = c.box && c.box.manual ? WX.classOf(to) : null; c.st.fitLine = wx.line;          // a tyre the player asked for, and the track it was fitted on
    if (c.nurse) { c.nurse = false; if (!c.manualPace && !c.auto && c.pace === 'conserve') c.pace = 'balanced'; }          // the one-set plan is over: back to the normal pace
    R.stops.push({ driverId: c.driverId, lap: pit.lap, time: stat, from, to, why: c.box && c.box.manual ? 'call' : c.st.why || 'call', held: r3(pit.held || 0), note: pit.note || '' });
    const extra = pit.servedPen ? `, ${pit.servedPen} s penalty served` : pit.note === 'slow' ? ', slow stop' : pit.note === 'wing' ? ', new front wing' : '';
    event('pit', `${c.name} pits: ${STRAT.compoundName(to)}s, ${stat.toFixed(1)} s${extra}`, c.driverId);
    if (pit.note === 'slow') say(c, null, `Slow stop, ${stat.toFixed(1)} seconds. Sorry about that.`, 'warn');
    if ((pit.held || 0) < 0.05 && c.rng() < 0.012) { c.penalty += 5; c.penTotal += 5; event('penalty', `${c.name}: 5 s penalty, unsafe release`, c.driverId); say(c, null, 'Five second penalty for an unsafe release.', 'warn'); }
    c.box = null; PW.pitted(R, c, pit.lap, to);
  }
  function leavePit(c) {
    c.inPit = false; c.pit = null; c.tau = trk.tauOfS(c.s); c.lapValid = false;
    c.relDRate = clamp(c.pitDRate || c.dRate || 0, -2.0, 2.0); c.pitDRate = 0;
    if (timed) TS.onTrack(R, c);
  }

  // ------------------------------------------------------------------ incidents
  function retire(c, reason, text) {
    if (c.out) return; c.out = true; c.ghost = true; c.reason = reason; c.outT = R.t; c.outLap = Math.max(0, c.lapsDone); c.outProg = c.prog; c.box = null;
    if (c.pass) endPass(c, false); if (c.yieldTo) { if (c.yieldTo.pass && c.yieldTo.pass.o === c) c.yieldTo.pass = null; c.yieldTo = null; }
    for (const o of cars) if (o.pass && o.pass.o === c) endPass(o, false);
    c.side = (trk.lineD(c.s) >= 0 ? 1 : -1); if (c.inPit) { c.inPit = false; c.pit = null; c.hidden = true; }
    event(reason === 'Mechanical' ? 'retire' : 'crash', `${c.name} is out. ${text}`, c.driverId);
    say(c, null, reason === 'Mechanical' ? 'Stop the car. Stop the car. We have lost it.' : 'Are you OK? That is the end of our race.', 'urgent');
  }
  function damageTo(c, amt, why) { c.damage = clamp(c.damage + amt, 0, 1); if (c.damage > 0.15) say(c, 'dmg', `${why} Front wing damage, we are losing downforce. Box to change it or stay out.`, 'warn', 60); }
  function contact(c, o) {
    const r = c.rng, u = r();
    if (u < 0.16) { retire(c, 'Collision', `Contact with ${o.name}.`); if (r() < 0.35) retire(o, 'Collision', `Contact with ${c.name}.`); else { damageTo(o, r.range(0.15, 0.6), 'Contact.'); o.slowT = 3; o.slowF = 0.8; } neutralise(c, true); }
    else { damageTo(c, r.range(0.1, 0.7), 'Contact.'); c.slowT = r.range(1.5, 5); c.slowF = 0.78; if (r() < 0.5) { damageTo(o, r.range(0.05, 0.4), 'Contact.'); o.slowT = r.range(1, 3); o.slowF = 0.85; } event('incident', `Contact between ${c.name} and ${o.name}`, c.driverId); }
    if (r() < 0.3) { const p = r() < 0.2 ? 10 : 5; c.penalty += p; c.penTotal += p; event('penalty', `${c.name}: ${p} s penalty, causing a collision`, c.driverId); say(c, null, `${p} second penalty for causing a collision.`, 'warn'); }
    c.failCool = R.t + 6;
  }
  // After a car stops on track: safety car, virtual safety car or a local yellow.
  function neutralise(c, crash) {
    if (timed) { TS.incident(R, c); return; }
    if (R.chequered) return;
    const left = N - R.lap, u = rng();
    R.yellow = { s0: path.wrap(c.s - 500), len: 800, until: R.t + 45 };
    if (R.sc || R.vsc) return;
    if (left >= 2 && R.safetyCars < 3 && u < (crash ? info.sc : info.sc * 0.3) * (1 + wx.line)) deploySC('Safety car deployed');
    else if (left >= 1 && u < (crash ? info.sc + 0.3 : info.sc * 0.5 + 0.2)) deployVSC();
    else { R.flag = 'yellow'; event('flag', `Yellow flag: ${c.name} has stopped`); }
  }
  function deployVSC() {
    if (R.sc || R.vsc || R.chequered) return;
    R.vsc = { until: R.t + rng.range(40, 95) / clamp(realLaps / N, 1, 3) + 20, ending: false }; R.flag = 'vsc'; R.phase = 'vsc'; R.neutralId = (R.neutralId | 0) + 1;
    event('vsc', 'Virtual safety car deployed');
    for (const c of cars) { if (c.pass) endPass(c, false); c.lapValid = false; say(c, 'vsc', 'Virtual safety car. Keep to the delta.', 'warn', 5); }
    PW.neutralised(R, 'vsc');
  }
  function deploySC(text, now) {
    if (R.sc || R.chequered) return;
    if (R.vsc) R.vsc = null;
    const sc = { isSC: true, s: path.wrap(P.exitS + 30), d: 0, v: 20, tau: 0, rate: SC_RATE, cap: 1, k: 1 / SC_RATE, ri: 0, lane: null, off: 0, pass: null, yieldTo: null, slowT: 0, slowF: 1, lapsDone: 0, stepId: 0, ghost: false, inPit: false, out: true, rw: 1, rn: 0,
      leaderLaps: 0, need: clamp(Math.round(N * 0.05), 1, 3), ending: false, picked: false, tOut: R.t, e: { racecraft: 1 }, wait: !now, bunched: false, tJoin: R.t };
    sc.tau = trk.tauOfS(sc.s);
    if (now) {          // a rolling start: straight out ahead of the field, not onto a car
      sc.d = trk.lineD(sc.s);
      for (let tries = 0; tries < 40; tries++) { if (!cars.some(o => !o.ghost && Math.abs(path.delta(o.s, sc.s)) < 30)) break; sc.s = path.wrap(sc.s + 25); sc.d = trk.lineD(sc.s); sc.tau = trk.tauOfS(sc.s); }
    } else { sc.ghost = true; sc.v = 0; sc.d = P.sign * (trk.halfW(sc.s) - 1.15); }          // lights on at the pit exit until the leader comes round
    R.sc = sc; ring.push(sc); R.flag = 'sc'; R.phase = 'sc'; R.safetyCars++; R.neutralId = (R.neutralId | 0) + 1;
    event('sc', text || 'Safety car deployed');
    for (const c of cars) { if (c.pass) endPass(c, false); c.lapValid = false; say(c, 'sc', 'Safety car, safety car. Keep the delta positive.', 'warn', 5); }
    PW.neutralised(R, 'sc');
  }
  function scLeaderLap() { const sc = R.sc; if (!sc.picked || sc.wait) return; sc.leaderLaps++; scEnd(); }
  function scEnd() {
    const sc = R.sc; if (!sc || sc.ending || !sc.picked) return;
    const clear = !cars.some(c => c.out && !c.hidden) && wx.rain < 0.85;
    if (sc.leaderLaps >= sc.need && (sc.bunched || sc.leaderLaps >= sc.need + 2) && clear && N - R.lap >= 1) { sc.ending = true; event('sc', 'Safety car in this lap'); for (const c of cars) say(c, 'scin', 'Safety car in this lap. Get the tyres ready.', 'info', 5); }
  }
  function green(text) { R.flag = 'green'; R.phase = 'racing'; R.restartLap = R.leader ? R.leader.lapsDone : 0; event('flag', text || 'Green flag'); for (const c of cars) if (!c.finished) c.cap = 1; }

  // ------------------------------------------------------------------ start
  function placeGrid() {
    gridIds.forEach((id, i) => {
      const c = R.byId[id], g = path.gridSlot(i);
      c.s = g.s; c.d = g.d; c.lane = g.d; c.tau = trk.tauOfS(c.s); c.v = 0; c.lapsDone = -1; c.gridPos = c.pos = i + 1;
      ring.push(c);
    });
    R.ranking.length = 0; for (const id of gridIds) R.ranking.push(id);
    // tyres and plans
    const wet = wx.line >= WX.CROSSOVER.slickInter;
    if (wet) { R.declaredWet = true; }
    for (const c of cars) PW.initPlan(R, c, wet);
    // the player's two cars start from the same recommended plan: the one further back stops a lap later, so the default is not a double stack
    // (a stop for a change of weather is the exception: both cars need the other tyre on the same lap)
    const own = cars.filter(c => c.isPlayer).sort((a, b) => a.gridPos - b.gridPos);
    if (own.length === 2 && own[0].plan.length > 1 && (!wet || WX.classOf(own[0].plan[0].compound) === WX.classOf(own[0].plan[1].compound)) && own[1].plan.length > 1 && own[0].plan[0].laps === own[1].plan[0].laps && own[1].plan[1].laps > 2) { own[1].plan[0].laps++; own[1].plan[1].laps--; }
    // Only the manager opts into carrying grid calls into Sim. An untouched car still gets
    // the automatic engineer in Sim; an explicit manual plan runs as it does in Watch.
    if (R.live || config.raceControls) for (const c of own) {
      const saved = config.plans?.[c.driverId], control = config.raceControls?.[c.driverId];
      const planned = saved && PW.setPlan(R, c, saved);
      if (control || (planned && config.raceControls)) PW.control(c, !!control?.auto, control?.pace);
    }
    if (wet) event('weather', 'The track is wet. The race is declared wet: no mandatory second compound.');
    if (wx.rain >= 0.8 && !timed) { R.rolling = true; }
  }
  const T_LIGHTS = 3;           // seconds before the first light
  function startLogic() {
    if (R.tGo != null) return;
    const tl = R.t - T_LIGHTS;
    R.lights = tl < 0 ? 0 : Math.min(5, 1 + Math.floor(tl));
    if (R.goAt == null && R.lights === 5) R.goAt = R.t + 0.6 + rng() * 1.4;
    if (R.goAt != null && R.t >= R.goAt) {
      R.lights = null; R.tGo = R.t; R.phase = 'racing';
      for (const c of cars) { c.goT = R.t + c.react * (1 + 0.5 * wx.line); c.lapStartT = R.t; }
      event('start', R.rolling ? 'Rolling start behind the safety car' : 'Lights out');
      if (R.rolling) { deploySC('Safety car start: heavy rain', true); R.sc.need = Math.max(1, R.sc.need - 1); }
    }
  }

  // ------------------------------------------------------------------ the step
  function substep(h) {
    R.t += h; R.stepId++;
    if (timed) TS.clock(R, h); else startLogic();
    sortRing();
    const n = ring.length; if (!n) return;
    // start after the largest gap so that every car sees the cars ahead of it already moved
    let big = -1, at = 0; for (let i = 0; i < n; i++) { const g = fwd(ring[i].s, ring[(i + 1) % n].s) || (n === 1 ? L : 0); if (g > big) { big = g; at = i; } }
    pitCars.length = 0; for (const c of cars) if (c.inPit && !c.ghost) pitCars.push(c);
    for (let q = 0; q < n; q++) {
      const c = ring[(at - q + n) % n]; c.stepId = R.stepId;
      if (c.isSC) { moveSC(c, h); continue; }
      if (c.out) { coast(c, h); continue; }
      if (c.inPit) { movePit(c, h); continue; }
      if (R.tGo == null || (c.goT != null && R.t < c.goT)) { c.v = 0; continue; }
      if (c.lane != null && !c.laneForPit && !timed) startLane(c);
      moveTrack(c, h);
    }
    // Compare both centres at the SAME time. Once the attacker noses ahead it moves first
    // in the ring; comparing against the other car's old position would award up to 10 m.
    if (!timed) for (const c of cars) if (c.pass && c.pass.contest) {
      const p = c.pass, o = p.o;
      const lead = path.delta(o.s, c.s);
      if (R.flag !== 'green' || o.out || o.inPit || o.finished || c.laneForPit || o.laneForPit) endPass(c, false);
      else if (lead >= SG) endPass(c, true);
      else if (lead < -48 || (R.t > p.until && (lead < -SG || R.t > p.until + 10))) endPass(c, false);
    }
    R.tickAcc += h; if (R.tickAcc >= 0.5 - 1e-9) { tick(R.tickAcc); R.tickAcc = 0; }
  }
  // Off the grid: hold a lane (left, middle, right) to the first braking zone, take a free lane round a slow starter.
  function startLane(c) {
    const gone = fwd(path.gridSlot(c.gridPos - 1).s, c.s);
    const t1 = trk.spots.length ? fwd(0, trk.spots[0].sBrake) : 300;
    if (gone > 24 || (c.lapsDone >= 0 && fwd(0, c.s) > Math.min(Math.max(10, t1 - 120), 260)) || c.lapsDone > 0 || R.t - R.tGo > 25 || R.rolling) { c.lane = null; return; }
    if (gone < 12 || !c.ahead || c.gapAhead > 22 || c.ahead.v > c.v - 0.5) return;
    const a = Math.min(trk.halfW(c.s) * 0.48, trk.halfW(c.s) - 1.9);
    for (const cand of c.lane > 0.5 ? [0, -a] : c.lane < -0.5 ? [0, a] : (c.rng() < 0.5 ? [a, -a] : [-a, a])) {
      let free = true;
      for (const o of ring) { if (o === c) continue; let ds = o.s - c.s; if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L; if (ds > -9 && ds < 28 && Math.abs(o.d - cand) < DG + 0.3 || ds > -9 && ds < 28 && o.lane != null && Math.abs(o.lane - cand) < DG) { free = false; break; } }
      if (free) { c.lane = cand; return; }
    }
  }
  function coast(c, h) {
    if (c.hidden) return;
    c.v = Math.max(0, c.v - 14 * h); c.s = path.wrap(c.s + c.v * h);
    const tgt = c.side * (trk.halfW(c.s) + 3.2); c.d += clamp(tgt - c.d, -3.5 * h, 3.5 * h);
    if (c.v <= 0 && R.t - c.outT > (R.sc ? 50 : 35)) { c.hidden = true; }
  }
  function moveSC(sc, h) {
    const lead = R.roadLead;
    if (sc.wait) {
      // After a mass stop the leader may be approaching through the pit exit. By
      // the time it counts as roadLead it is only 30 m away, too late to pull out.
      const approaching = R.leader?.pit?.phase === 'out' ? R.leader : lead;
      const f = approaching ? fwd(approaching.s, sc.s) : -1, late = R.t - sc.tOut > T0 / SC_DELTA * 1.3;
      const inWindow = approaching && f > 150 + 2 * approaching.v && f < 650;
      const clearRoad = !cars.some(o => o !== approaching && !o.ghost && !o.inPit && (fwd(o.s, sc.s) < (late ? 30 : Math.min(f, 120 + 2.2 * o.v)) || fwd(sc.s, o.s) < 25));
      if (inWindow && clearRoad) { sc.wait = false; sc.ghost = false; sc.tJoin = R.t; }
      else return;
    }
    // slow until the field has closed up behind, then the safety car pace
    if (!sc.bunched && sc.picked && (R.t - sc.tJoin > T0 * 2.2 || !cars.some(o => !o.out && !o.inPit && !o.finished && fwd(o.s, sc.s) > 60 + 16 * (o.pos || 1) + 14 * 22))) sc.bunched = true;
    if (sc.bunched && !sc.ending && N < realLaps * 0.4 && R.t - sc.tJoin > 45 && fwd(sc.s, P.entryS) > L * 0.3) { sc.leaderLaps = Math.max(sc.leaderLaps, sc.need); scEnd(); }
    sc.rate = sc.ending ? SC_RATE + 0.04 : sc.bunched ? SC_RATE : SC_SLOW;
    moveTrack(sc, h);
    if (lead && !sc.picked && fwd(lead.s, sc.s) < 120) sc.picked = true;
    // in at the end of the lap: green from the line. On the last lap it peels off as well and the field takes the flag in order
    if ((sc.ending || (R.lap >= N && sc.picked && !sc.wait)) && fwd(sc.s, P.entryS) < 12) { ring.splice(ring.indexOf(sc), 1); R.sc = null; R.scIn = true; R.scInLap = R.leader ? R.leader.lapsDone : 0; event('sc', 'Safety car in the pit lane'); }
  }

  // ------------------------------------------------------------------ twice a second: order, flags, hazards, engineers
  const sorted = [];
  function tick(dt) {
    wx.step(dt);
    // order
    sorted.length = 0;
    for (const c of cars) { if (c.inPit) c.tau = trk.tauOfS(c.s); if (!c.out) c.prog = c.lapsDone * T0 + c.tau; sorted.push(c); }
    if (timed) TS.rank(R, sorted);
    else sorted.sort((a, b) => (a.finished ? 0 : a.out ? 2 : 1) - (b.finished ? 0 : b.out ? 2 : 1) || (a.finished ? a.finishOrder - b.finishOrder : a.out ? b.outProg - a.outProg : b.prog - a.prog));
    let lead = null, prev = null;
    R.roadLead = null; for (let i = 0; i < sorted.length; i++) { const c = sorted[i]; if (!c.inPit && !c.out && !c.finished) { R.roadLead = c; break; } }          // the first car on the road: the one the safety car leads
    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i]; c.pos = i + 1; R.ranking[i] = c.driverId;
      if (timed) continue;
      if (!lead) { lead = c; c.gap = 0; c.interval = 0; c.lapsDown = 0; } else if (!c.out) {
        const kk = c.k * (R.flag === 'sc' ? 1 / SC_DELTA : R.flag === 'vsc' ? 1 / VSC_RATE : 1);
        if (c.finished && lead.finished) { c.lapsDown = lead.lapsDone - c.lapsDone; c.gap = r3(c.finishT - lead.finishT); c.interval = prev ? r3(c.finishT - prev.finishT) : 0; }
        else { const dp = (lead.finished ? lead.lapsDone * T0 : lead.prog) - c.prog; c.gap = r3(Math.max(0, dp) * kk); c.interval = r3(Math.max(0, (prev.finished ? prev.lapsDone * T0 : prev.prog) - c.prog) * kk); c.lapsDown = Math.max(0, Math.floor(dp / T0)); }
      }
      prev = c;
    }
    R.leader = lead && !lead.out ? lead : null;
    if (timed) { TS.tick(R, dt); for (const c of cars) if (!c.out) c.k = paceK(c); return; }
    // neighbours in the order, for the engineers
    for (let i = 0; i < sorted.length; i++) { const c = sorted[i]; c.carAhead = i > 0 && !sorted[i - 1].out ? sorted[i - 1] : null; c.carBehind = i < sorted.length - 1 && !sorted[i + 1].out ? sorted[i + 1] : null; c.gapBehind = c.carBehind ? Math.max(0, c.prog - c.carBehind.prog) * c.v : 1e9; }
    if (R.tGo == null) { for (const c of cars) c.k = paceK(c); return; }
    flags(dt);
    const racing = R.flag === 'green' || R.flag === 'yellow';
    for (const c of cars) {
      if (c.out || c.finished) continue;
      // speed caps under the flags
      c.cap = R.flag === 'vsc' ? VSC_RATE : R.flag === 'sc' ? (R.sc && R.sc.picked && fwd(c.s, R.sc.s) < 400 + 12 * (c.pos || 1) ? 1 : SC_DELTA) : R.red ? 0.5 : 1;
      if (R.flag === 'sc' && !R.sc) c.cap = SC_DELTA;          // safety car in: the leader brings them to the line
      if (R.yellow && racing && fwd(R.yellow.s0, c.s) < R.yellow.len) c.cap = 0.9;
      PW.drive(R, c, dt);                 // modes for AI and auto cars, radio and advice for the player's
      hazards(c, dt, racing);
      c.k = paceK(c);
      // going round slow cars, lapped cars and the safety car
      const o = c.ahead;
      if (!c.isPlayer && o && !o.isSC && !c.pass && !c.inPit && c.gapAhead < 57 && R.flag === 'green')
        readRun(c, o, dt);
      else c.runTarget = null;
      if (o && !c.pass && !c.inPit && c.gapAhead < Math.max(18, 0.8 * c.v)) {
        const waved = o.isSC && R.sc && !R.sc.wait && c !== R.roadLead && R.roadLead && fwd(c.s, o.s) < fwd(R.roadLead.s, o.s) && !R.sc.ending;
        const lapping = !o.isSC && racing && c.prog - o.prog > T0 * 0.5;
        // Coming out of a slow corner below benchmark speed is normal, not an invitation
        // to go around. Require a real closing rate, a clear road ahead, or a pace problem.
        const slow = !o.isSC && R.flag === 'green' && (o.k > c.k * SLOW_K ||
          (o.rn < c.rw * 0.84 && o.gapAhead > 40 && c.v > 38 && c.v > o.v + 4 && !o.brake) ||
          (o.slowT > 0.7 && o.slowF < 0.97));
        if (waved || lapping || slow) {
          c.freeT += dt; if (lapping) { o.yieldT = R.t + 2; if (c.freeT > 4) say(o, 'blue', `Blue flags. Let ${c.name} through.`, 'info', 25); }
          if ((c.freeT > (slow || waved ? 0.6 : 0.4)) && (passable(c.s) || waved || o.v < 25) && R.t >= c.failCool - 2) startPass(c, o, lapping || waved ? 'free' : 'race');
        } else c.freeT = 0;
      } else c.freeT = 0;
    }
    // the end
    if (R.chequered && !R.done) {
      const running = cars.filter(c => !c.out && !c.finished);
      if (!running.length || R.t - R.tCheq > T0 * 1.9 + 40) endRace();
    }
    if (!cars.some(c => !c.out) && !R.done) endRace();
  }
  function flags(dt) {
    if (R.yellow && R.t > R.yellow.until) { R.yellow = null; if (R.flag === 'yellow') { R.flag = 'green'; event('flag', 'Track clear'); } }
    if (R.vsc) {
      if (!R.vsc.ending && R.t > R.vsc.until - 8) { R.vsc.ending = true; event('vsc', 'Virtual safety car ending'); }
      if (R.t > R.vsc.until) { R.vsc = null; green('Green flag'); }
    }
    if (R.scIn && R.leader && R.flag === 'sc' && !R.chequered && R.leader.lapsDone > R.scInLap) { R.scIn = false; green('Green flag: racing resumes'); }
    // weather rules
    if (!R.declaredWet && wx.line >= WX.CROSSOVER.slickInter && R.tGo != null) { R.declaredWet = true; event('weather', 'Race control: wet track. No mandatory second compound.'); }
    if (R.wxTrend !== wx.trend) {
      if (wx.trend === 'worsening' && wx.rain < 0.05) event('weather', 'Rain is reaching the circuit'); else if (wx.trend === 'easing' && wx.rain < 0.04 && wx.wetness > 0.1) event('weather', 'The rain has stopped. The track is drying.');
      R.wxTrend = wx.trend;
    }
    if (wx.rain >= 0.85) { R.heavyT += dt; if (R.heavyT > 15 && !R.sc && !R.chequered && N - R.lap >= 1 && R.tGo != null) deploySC('Safety car: heavy rain'); } else R.heavyT = Math.max(0, R.heavyT - dt);
    if (wx.rain >= 0.96 && wx.wetness > 0.9) { R.redT += dt; if (R.redT > 50 && !R.red && !R.chequered) redFlag(); } else R.redT = Math.max(0, R.redT - dt * 0.5);
  }
  // Too much water. Past three quarters distance the result stands; before that the field waits behind the safety car.
  function redFlag() {
    const lead = R.leader; if (!lead) return;
    if (lead.lapsDone >= 0.75 * N) {
      R.red = true; R.flag = 'red'; R.phase = 'red'; event('red', 'Red flag: the race will not be resumed. The result stands.');
      R.chequered = true; R.tCheq = R.t; R.redEnd = true;
      for (const c of sorted) if (!c.out && !c.finished) finish(c, R.t + (c.pos - 1) * 0.001 + (lead.prog - c.prog) * c.k);
      endRace();
    } else if (!R.redSaid) { R.redSaid = true; event('red', 'Race control: conditions are at the limit. The field stays behind the safety car.'); }
  }
  function hazards(c, dt, racing) {
    const r = c.rng, lapDt = dt / (T0 * c.k), md = PACE[c.pace], wet = WX.wetRisk(c.tyre.compound, wx.line) / (0.4 + 0.7 * c.wetSkill);
    if (c.inPit) return;
    // mechanical: drawn before the race, brought forward by pushing and by the kerbs
    if (c.mech) {
      const prog = c.mech.clock;
      if (!c.mech.warned && prog > c.mech.at - 1.6 / N) { c.mech.warned = true; say(c, null, 'We can see a problem in the data. Nurse it if you can.', 'warn'); }
      if (prog >= c.mech.at) { retire(c, 'Mechanical', r.pick(['Power unit failure.', 'Gearbox failure.', 'Hydraulics failure.', 'Loss of power.', 'Brake failure.', 'Cooling problem.'])); neutralise(c, false); return; }
    }
    if (!racing) return;
    const first = c.lapsDone <= 0;
    // accident
    const pLap = first ? c.pc * 0.25 : c.pc * 0.75 / Math.max(1, N - 1);
    if (r() < pLap * lapDt * md.risk * wet) {
      const near = c.ahead && c.gapAhead < 40 && !c.ahead.isSC ? c.ahead : c.carBehind && c.gapBehind < 40 ? c.carBehind : null;
      if (near && r() < 0.3) contact(c, near); else { retire(c, 'Accident', wx.line > 0.3 ? r.pick(wx.line > 0.6 ? ['Aquaplaned into the barrier.', 'Lost it on the standing water and hit the wall.', 'Slid off on a wet kerb and into the barrier.', 'Spun on the wet track and hit the wall.'] : ['Slid off on a wet kerb and into the barrier.', 'Lost the rear on the wet track and hit the wall.', 'Off on the damp line and into the gravel.']) : r.pick(['Into the barrier.', 'Lost the rear and hit the wall.', 'Off into the gravel and stuck.'])); neutralise(c, true); }
      return;
    }
    // mistake: a lock-up, a slide, a moment on the wet
    if (c.slowT <= 0 && r() < (0.003 + (1 - c.e.consistency) * 0.03) * lapDt * md.risk * Math.pow(wet, 0.8) * (c.tyre.eff > (SIM.tyreModel[c.tyre.compound] || {}).life ? 2 : 1)) {
      const loss = 0.5 + r() * r() * 4.5; c.slowT = Math.min(6, loss * 2); c.slowF = 1 - loss / (c.slowT + loss); c.tyre.eff += 0.15;      // slowF for slowT seconds loses `loss` seconds
      if (loss > 2.2) { event('incident', `${c.name} ${wx.line > 0.25 ? 'slides off on the wet track' : r.pick(['locks up and runs wide', 'has a moment and loses time', 'runs wide'])}`, c.driverId); say(c, 'mist', 'Bring it back. Tyres are fine.', 'info', 40); }
    }
    // track limits
    if (r() < 0.024 * lapDt * md.risk * (c.instr.kerbs ? 1 : 0.2) * (2 - c.e.consistency)) {
      c.strikes++; if (c.auto && c.strikes >= 3) c.instr.kerbs = false;
      if (c.strikes === 3) { event('flag', `Black and white flag for ${c.name}: track limits`, c.driverId); say(c, null, 'Black and white flag. One more and it is a penalty. Stay off the kerbs.', 'warn'); }
      else if (c.strikes >= 4) { c.strikes = 2; c.penalty += 5; c.penTotal += 5; event('penalty', `${c.name}: 5 s penalty, track limits`, c.driverId); say(c, null, 'Five second penalty for track limits.', 'warn'); }
    }
  }

  // ------------------------------------------------------------------ result
  function endRace() {
    if (R.done) return; R.done = true; R.phase = 'finished'; if (!R.red) R.flag = 'chequered';
    R.final = buildResult(true);
    const w = R.final.classification[0], wc = w && w.status === 'FIN' ? R.byId[w.driverId] : null;
    if (wc) { event('finish', `${wc.name} wins the ${sprint ? 'Sprint' : (config.round && config.round.name) || 'race'}`, wc.driverId); R.final.events = R.allEvents.map(e => ({ ...e })); }
  }
  function buildResult(completed) {
    if (timed) return TS.result(R, completed);
    const lead = sorted.find(c => c.finished) || sorted.find(c => !c.out) || sorted[0];
    const twoRule = !sprint && !R.declaredWet && !R.usedRain;
    const row = (c) => ({ driverId: c.driverId, teamId: c.teamId, pos: 0, grid: c.gridPos, laps: Math.max(0, Math.min(N, c.lapsDone)), time: 0, gap: 0, best: c.bestLap, pits: c.stops, tyres: c.used.slice(), status: 'FIN', penalty: c.penTotal, points: 0 });
    const fin = [], dnf = [], dsq = [];
    for (const c of sorted) {
      const r = row(c);
      if (c.out) { r.status = 'DNF'; r.reason = c.reason; r.gap = 'DNF'; r.time = r3(Math.max(0, c.outT - (R.tGo || 0))); r.laps = c.outLap; dnf.push(r); continue; }
      const tm = c.finished ? c.finishT : (R.t - (R.tGo || 0)) + Math.max(0, ((lead.finished ? lead.lapsDone * T0 : lead.prog) - c.prog)) * c.k;
      r.time = r3(tm + c.penalty); r._adj = c.penalty;
      if (completed && twoRule && new Set(c.used.filter(WX.isSlick)).size < 2) { r.status = 'DSQ'; r.reason = 'Disqualified'; r.gap = 'DSQ'; dsq.push(r); continue; }
      fin.push(r);
    }
    fin.sort((a, b) => b.laps - a.laps || a.time - b.time);
    const pts = sprint ? SIM.POINTS.sprint : SIM.POINTS.race;
    fin.forEach((r, i) => { r.pos = i + 1; r.points = completed ? (pts[i] || 0) : 0; r.gap = i === 0 ? 0 : r.laps === fin[0].laps ? r3(r.time - fin[0].time) : `+${fin[0].laps - r.laps} LAP${fin[0].laps - r.laps > 1 ? 'S' : ''}`; delete r._adj; });
    dnf.forEach((r, i) => { r.pos = fin.length + i + 1; });
    dsq.forEach((r, i) => { r.pos = fin.length + dnf.length + i + 1; delete r._adj; });
    const wetEver = R.declaredWet || R.usedRain;
    return {
      type, circuitId: info.id, completed: !!completed, laps: N, classification: fin.concat(dnf, dsq), fastestLap: R.fastest ? { ...R.fastest } : null,
      events: R.allEvents.map(e => ({ ...e })), stops: R.stops.map(s => ({ ...s })), overtakes: R.overtakes, safetyCars: R.safetyCars,
      conditions: !wetEver ? 'dry' : wx.everDry ? 'mixed' : 'wet', weather: { summary: weather.summary || '', declaredWet: R.declaredWet },
    };
  }

  // ------------------------------------------------------------------ commands
  function command(cmd) {
    if (!cmd || R.done) return false;
    if (cmd.type === 'order') { if (['free', 'hold', 'swap'].includes(cmd.kind)) { R.order = cmd.kind; return true; } return false; }
    if (cmd.type === 'nextSegment') return timed ? TS.nextSegment(R) : false;
    const c = R.byId[cmd.driverId]; if (!c || !c.isPlayer || c.out) return false;
    switch (cmd.type) {
      case 'pace': if (!PACE[cmd.mode]) return false; c.pace = cmd.mode; c.manualPace = true; break;
      case 'energy': if (!ENERGY[cmd.mode]) return false; c.energy = cmd.mode; c.manualEnergy = true; break;
      case 'auto': PW.control(c, !!cmd.on); break;
      case 'instruction': if (!(cmd.kind in c.instr)) return false; c.instr[cmd.kind] = !!cmd.on; break;
      case 'sendOut': return timed ? TS.sendOut(R, c, cmd) : false;
      case 'programme': return timed ? TS.programme(R, c, cmd) : false;
      case 'box': {
        if (timed) return TS.callIn(R, c);
        if (c.finished || R.chequered && c.lapsDone >= N - 1) return false;
        const comp = SIM.tyreModel[cmd.compound] ? cmd.compound : PW.pickCompound(R, c);
        let when = cmd.when == null ? 'now' : cmd.when; if (when === 'next') when = c.lapsDone + 2; if (typeof when === 'number') when = clamp(Math.round(when), Math.max(1, c.lapsDone + 1), N - 1);
        if (typeof when === 'number' && when <= c.lapsDone + 1) when = 'now';
        if (c.inPit) return false;
        c.box = { compound: comp, when, manual: true }; PW.boxCalled(R, c);
        break;
      }
      case 'cancelBox': if (c.inPit) return false; c.box = null; c.laneForPit && (c.lane = null, c.laneForPit = false); c.st.skipLap = c.lapsDone; break;
      case 'plan':
        if (!PW.setPlan(R, c, cmd.stints)) return false;
        if (typeof cmd.auto === 'boolean') PW.control(c, cmd.auto, cmd.pace);
        break;
      default: return false;
    }
    c.k = timed ? c.k : paceK(c);
    return true;
  }

  // ------------------------------------------------------------------ snapshot
  const snap = {
    type, phase: 'grid', flag: 'green', t: 0, lap: 1, totalLaps: N, speed: 1, paused: false, lights: 0, order: 'free', ranking: R.ranking, wearScale: ws,
    session: R.session, weather: { rain: 0, wetness: 0, line: 0, trend: 'steady', declaredWet: false, forecast: [], summary: weather.summary || '' },
    cars: cars.map(c => ({ driverId: c.driverId, teamId: c.teamId, isPlayer: c.isPlayer, tyre: { compound: 'M', age: 0, wear: 0, temp: 1 }, instr: c.instr, sectors: c.sectors, secState: c.secState, pit: null, box: null, plan: [], advice: null, q: null })),
    events: R.events, radio: R.radio, fastest: null, sc: null,
  };
  const scSnap = { type: 'sc', s: 0, d: 0, v: 0, out: false, waiting: false, ending: false, lapsLeft: 0 };
  function snapshot() {
    snap.phase = R.done ? 'finished' : R.phase; snap.flag = R.flag; snap.t = r3(R.t); snap.lap = timed ? 0 : R.lap; snap.lights = R.lights; snap.order = R.order;
    const w = snap.weather; w.rain = r3(wx.rain); w.wetness = r3(wx.wetness); w.line = r3(wx.line); w.trend = wx.trend; w.declaredWet = R.declaredWet; w.forecast = wx.forecast;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i], o = snap.cars[i], tm = SIM.tyreModel[c.tyre.compound];
      o.pos = c.pos; o.gridPos = c.gridPos; o.s = c.s; o.d = c.d; o.v = c.v; o.lap = timed ? Math.max(0, c.lapsDone) : clamp(c.lapsDone + 1, 1, N);
      o.gap = c.gap; o.interval = c.interval; o.lapsDown = c.lapsDown; o.lastLap = c.lastLap; o.bestLap = c.bestLap;
      o.tyre.compound = c.tyre.compound; o.tyre.age = Math.floor(c.tyre.age + 0.02); o.tyre.wear = clamp(c.tyre.eff * tm.wear, 0, 1); o.tyre.temp = c.tyre.temp;
      if (c.isPlayer && !timed) {
        o.tyre.eff = c.tyre.eff; o.tyre.rate = c.rate * c.prepWear; o.tyre.history = c.st.wearHistory;
        o.tyre.progress = clamp(c.lapsDone + c.s / L, 0, N);
        o.tyre.defending = c.instr.defend && c.gapBehind < 70;
        o.managerPace = c.st.managerModes?.pace;
      }
      o.stops = c.stops; o.inPit = c.inPit; o.pitPhase = c.inPit && c.pit ? (c.pit.phase === 'creep' ? 'in' : c.pit.phase) : null;
      o.pitGo = timed && c.inPit && c.pit && c.pit.leaving && c.pit.phase === 'stop' ? Math.max(0, c.pit.stopT - c.pit.t) : null;      // s until a car called out of its garage moves off
      if (c.inPit && c.pit && !timed && c.pit.phase !== 'out' && (c.pit.to || c.pit.phase === 'stop')) {      // on the way in: the compound the crew brings out; during the stop: its progress
        const work = c.pit.phase === 'stop' && !c.pit.queue; o.pit = o.pit || { t: 0, dur: 0, to: 'M' };
        o.pit.t = work ? c.pit.t : 0; o.pit.dur = work ? c.pit.dur : 0; o.pit.to = c.pit.to || o.pit.to;
      } else o.pit = null;
      o.out = c.out; o.hidden = c.hidden; o.reason = c.reason; o.finished = c.finished; o.pace = c.pace; o.energy = c.energy; o.battery = c.battery; o.fuel = c.fuel; o.damage = c.damage; o.penalty = c.penalty;
      o.attacking = c.pass?.contest ? c.pass.o.driverId : null;
      o.aero = c.aero; o.om = c.om; o.brake = c.brake; o.steer = c.steer; o.plan = c.plan; o.stint = c.stint; o.box = c.box ? { compound: c.box.compound, when: c.box.when } : null; o.auto = c.auto; o.advice = c.advice; o.q = c.q ? c.q.pub : null;
    }
    snap.fastest = R.fastest;
    if (R.sc) { const sc = R.sc; scSnap.type = 'sc'; scSnap.s = sc.s; scSnap.d = sc.d; scSnap.v = sc.v; scSnap.out = true; scSnap.waiting = !!sc.wait; scSnap.ending = sc.ending; scSnap.lapsLeft = Math.max(0, sc.need - sc.leaderLaps); snap.sc = scSnap; }
    else if (R.vsc) { scSnap.type = 'vsc'; scSnap.out = false; scSnap.ending = R.vsc.ending; scSnap.lapsLeft = 0; snap.sc = scSnap; } else snap.sc = null;
    return snap;
  }

  // ------------------------------------------------------------------ set up and API
  if (timed) TS.init(R); else placeGrid();
  for (const c of cars) c.k = paceK(c);
  tick(0);
  const race = {
    R, config, type, timed, totalLaps: N, track: trk,
    get done() { return R.done; }, get t() { return R.t; },
    step(dt) {
      if (!(dt > 0)) return;
      R.acc += dt; let n = Math.floor(R.acc / H + 1e-9); R.acc -= n * H; if (n > 3000) n = 3000;
      for (let i = 0; i < n; i++) { if (R.done && R.t - (R.tEnd || (R.tEnd = R.t)) > 30) break; substep(H); if (R.ff) { R.ff = false; let g = 0; while (!R.done && TS.fastForwarding(R) && g++ < 200000) substep(H); } }
    },
    snapshot, command,
    result() { return R.final || buildResult(false); },
    /** Finishes the session now with the AI engineer on the player's cars (used when the player leaves early and wants a result). */
    finish() { for (const c of cars) if (c.isPlayer) c.auto = true; R.live = false; let g = 0; while (!R.done && g++ < 4000000) substep(H); return R.final; },
  };
  return race;
}

/** Runs a whole session with the AI race engineer on every car. Synchronous. */
export function simulateSession(config) {
  const race = createRace({ ...config, autoPlayer: true, live: false });
  let guard = 0;
  while (!race.done && guard++ < 400000) race.step(60);
  return race.result();
}
